import mongoose from "mongoose";
import type { FastifyBaseLogger } from "fastify";
import { DEVICE_ID_PATTERN, normalizeDeviceId } from "../../utils/schemas.js";
import { Device, DeviceDoc, IDevice } from "../device/devices.model.js";
import {
  deviceSecretMatches,
  isPairingActive,
  markDeviceSeen,
  releaseDevice,
  markModulesOffline,
  setModulesOnline,
  pegPaddingOf,
  pegThresholdsOf,
  pushLayout,
  registerDevice,
  toggleModuleState,
  updateDeviceStatus,
  updateSyncStatus,
} from "../device/devices.service.js";
import { Module } from "../module/module.model.js";
import { publishToDevice } from "./mqttClient.js";
import { normalizeVersion } from "../firmware/firmware.service.js";
import { resolveSessionAck } from "../session/sessionAcks.js";
import { EndReason, Session, SessionStatus } from "../session/sessions.model.js";
import { broadcastSessionToPlayer, continueAsCoach, endAndNotify, finishSession, reconcileBoardSession } from "../session/sessions.services.js";
import { wsBroadcastToUser } from "../ws/ws.hub.js";

// The message contract is documented in docs/mqtt.md.

const TOPIC = /^devices\/([^/]+)\/([^/]+)$/;
const DEVICE_ID = new RegExp(DEVICE_ID_PATTERN);
const HARDWARE_ID = /^[\x21-\x7E]{1,64}$/;

// Commands the backend publishes on `cmd`. We subscribe to `cmd` too, so our own commands come back; skip them.
// Game commands carry a session id, so without this they'd be read as the board's own session events
// (a `pause_game` echo would mark the game paused before the board had done anything).
const BACKEND_COMMANDS = new Set([
  "start_session", "preset", "start_game", "pause_game", "resume_game", "end_game", "turnOnHole",
  "irTroubleshoot", "startPairing", "stopPairing", "identify_module", "registerModule", "set_module_state",
  "removeModule", "identifyHole", "syncHole", "troubleshootAllModule", "troubleshootLed", "troubleshootSensor",
  "exit", "Sync_layout", "unclaimed", "registered", "reg_rejected", "self_test", "set_peg_thresholds", "set_peg_padding", "ota_update",
]);

/** What the player is told when the board can't do what was asked (`game_error` reasons from the firmware). */
const GAME_ERRORS: Record<string, string> = {
  no_holes: "The arena has no playable holes. Ask the arena's owner to map its holes.",
  busy: "The arena is busy with a game. End it first.",
  manual_mode: "The arena is in manual mode, so it can't be controlled from the app.",
  no_session: "The arena lost track of this game. Scan the arena again.",
  updating: "The arena is installing an update. Try again in a few minutes.",
  power_save: "The arena is in power saving mode. Hold its power button for 5 seconds to wake it up.",
};

/** `session_cancelled` reasons from the board -> the session's end reason. */
const BOARD_CANCEL_REASONS: Record<string, EndReason> = {
  power_save: "board_power_save",
  board_reset: "board_reset",
};

const OTA_STATES = new Set(["downloading", "sending", "installing", "done", "failed"]);

type HandlerOptions = { retained?: boolean };

type Msg = Record<string, any>;

const shortString = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;

/** A score-like number from the board: a whole number in [0, max], or undefined if it isn't one. */
function count(value: unknown, max = 1_000_000) {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(0, Math.round(n)));
}

/** The game score: a whole number that can go below zero (wrong holes and wrong hands cost points). */
function signedScore(value: unknown) {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(1_000_000, Math.max(-1_000_000, Math.round(n)));
}

export function toPublicDevice(device: IDevice) {
  return {
    _id: device._id,
    name: device.name,
    macAddress: device.macAddress,
    admin: device.admin,
    isOnline: device.isOnline,
    lastSeenAt: device.lastSeenAt,
    isPairingMode: device.isPairingMode,
    syncStatus: device.syncStatus,
    holeCount: device.holeCount ?? 0,
    pegThresholds: pegThresholdsOf(device),
    pegPadding: pegPaddingOf(device),
    firmwareVersion: device.firmwareVersion ?? null,
    gym: device.gym ?? "",
    city: device.city ?? "",
    country: device.country ?? "",
    isListed: device.isListed !== false,
    createdAt: device.createdAt,
    updatedAt: device.updatedAt,
  };
}

/**
 * The firmware version from a `board_state` sent by a board that isn't registered yet. Boards send `board_state`
 * just before `device_reg` on every connect, so a newly set-up board's version would otherwise be lost until its
 * next reconnect (the owner app showing "version unknown"). Applied when the board registers (handleRegistration).
 */
const PENDING_VERSION_MS = 60_000;
const pendingVersions = new Map<string, { fw: string; at: number }>();

function rememberPendingVersion(deviceId: string, fw: string) {
  const now = Date.now();
  for (const [id, p] of pendingVersions) if (now - p.at > PENDING_VERSION_MS) pendingVersions.delete(id);
  if (pendingVersions.size < 1000) pendingVersions.set(deviceId, { fw, at: now });
}

function takePendingVersion(deviceId: string): string | null {
  const pending = pendingVersions.get(deviceId);
  pendingVersions.delete(deviceId);
  return pending && Date.now() - pending.at <= PENDING_VERSION_MS ? pending.fw : null;
}

/** Which of a board's modules answer it, to its owner (`module_status`). */
function broadcastModuleStatus(device: { admin: unknown; macAddress: string }, modules: unknown[] | null) {
  if (!modules) return;
  wsBroadcastToUser(String(device.admin), {
    type: "module_status",
    deviceId: device.macAddress,
    data: { modules },
    ts: Date.now(),
  });
}

function broadcastToOwner(device: DeviceDoc | null) {
  if (!device) return;
  wsBroadcastToUser(String(device.admin), { type: "device_update", data: toPublicDevice(device), ts: Date.now() });
}

/** The board's live session, if any, pushed to its player (e.g. the board just went offline or came back). */
async function notifyPlayerOfBoard(device: DeviceDoc) {
  const live = await Session.findOne({ deviceId: device._id, isActive: true }).select("_id").lean();
  if (live) await broadcastSessionToPlayer(live._id);
}

export async function handleMqttMessage(topic: string, raw: unknown, log?: FastifyBaseLogger, opts: HandlerOptions = {}) {
  const match = TOPIC.exec(topic);
  if (!match || !raw || typeof raw !== "object") return;
  const deviceId = normalizeDeviceId(match[1]);
  const channel = match[2];
  if (!DEVICE_ID.test(deviceId)) return;
  const msg = raw as Msg;

  // Our own commands echoing back, and anything else on `cmd` that isn't a session event from the board.
  if (channel === "cmd" && (BACKEND_COMMANDS.has(msg.type) || msg.session_id === undefined)) return;

  if (msg.type === "device_reg") return handleRegistration(deviceId, msg, log);

  if (msg.type === "presence") {
    const device = await updateDeviceStatus(deviceId, msg.online !== false);
    broadcastToOwner(device);
    // Offline: its modules can't be reached either. (Online: the board reports them itself, in module_status.)
    if (device && msg.online === false) broadcastModuleStatus(device, await markModulesOffline(device._id));
    // The player sees "board offline" (and, after the grace period, the sweeper ends their game).
    if (device) await notifyPlayerOfBoard(device);
    return;
  }

  // Everything below is about a board we know. Unknown boards are ignored until they register.
  const device = await Device.findOne({ macAddress: deviceId });
  if (!device) {
    // A board about to register: keep its version for the device_reg that follows.
    if (msg.type === "board_state" && !opts.retained) {
      const fw = normalizeVersion(msg.fw);
      if (fw) rememberPendingVersion(deviceId, fw);
    }
    return;
  }
  const cameOnline = await markDeviceSeen(deviceId);
  broadcastToOwner(cameOnline);
  if (cameOnline) await notifyPlayerOfBoard(cameOnline);

  // Sent by the board after every (re)connect: which session it holds and what it's doing. It has its own
  // branch because it carries a session id but isn't a session event.
  if (msg.type === "board_state") {
    if (opts.retained) return;
    // Its firmware version (after an update, this is how the owner app learns it worked).
    const fw = normalizeVersion(msg.fw);
    if (fw && fw !== device.firmwareVersion) {
      device.firmwareVersion = fw;
      await device.save();
      broadcastToOwner(device);
    }
    const boardSession = typeof msg.session_id === "string" && mongoose.Types.ObjectId.isValid(msg.session_id) ? msg.session_id : null;
    await reconcileBoardSession(device, boardSession);
    // Changes made while it was offline (modules, layouts) reach it now. Never mid-game: the board would
    // change which sensors it reads under the player.
    if (msg.state !== "running" && msg.state !== "paused") await pushLayout(device);
    return;
  }

  if (msg.session_id !== undefined) {
    const sessionId = String(msg.session_id);
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
    resolveSessionAck(sessionId, device.macAddress);
    return handleSessionEvent(device, sessionId, msg, log);
  }

  switch (msg.type) {
    case "Sync_result": {
      // "busy" means the board has a game running and didn't apply it - not a failure, and the board doesn't
      // retry on its own. Leave syncStatus as PENDING_SYNC (the owner can resync once the game ends; a resync
      // request older than SYNC_REPLY_MS is still swept to SYNC_FAILED) instead of showing a false "failed".
      if (msg.status === "busy") {
        wsBroadcastToUser(String(device.admin), {
          type: "sync_busy",
          deviceId: device.macAddress,
          data: { message: "The arena is busy with a game. Sync it again once the game ends." },
          ts: Date.now(),
        });
        return;
      }
      broadcastToOwner(await updateSyncStatus(deviceId, msg.status === "success" ? "SYNCED" : "SYNC_FAILED"));
      return;
    }

    case "modulesDiscovered": {
      if (!isPairingActive(device)) return;
      const ids: unknown[] = Array.isArray(msg.hardwareIds) ? msg.hardwareIds : [msg.hardwareIds ?? msg.hardwareId];
      const types: unknown[] | null = Array.isArray(msg.moduleType) ? msg.moduleType : null;

      for (const [i, id] of ids.entries()) {
        if (typeof id !== "string" || !HARDWARE_ID.test(id)) continue;
        // Already registered modules aren't new; don't offer them again.
        if (await Module.exists({ hardwareId: id })) continue;
        wsBroadcastToUser(String(device.admin), {
          type: "module_discovered",
          deviceId: device.macAddress,
          data: { hardwareId: id, moduleType: shortString(types ? types[i] : msg.moduleType, 40) ?? "unknown" },
          ts: Date.now(),
        });
      }
      return;
    }

    // The modules in pairing mode right now (BOOT held 3 s), whenever that changes while the board is in pairing mode.
    // One is the module to add; more means the owner has to switch pairing mode off on the others first.
    case "pairing_candidates": {
      if (!isPairingActive(device)) return;
      const raw: unknown[] = Array.isArray(msg.hardwareIds) ? msg.hardwareIds.slice(0, 20) : [];
      const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && HARDWARE_ID.test(id)))];
      // Modules already added (to this board or another) aren't new.
      const registered = new Set((await Module.find({ hardwareId: { $in: ids } }, { hardwareId: 1 }).lean()).map((m) => m.hardwareId));
      wsBroadcastToUser(String(device.admin), {
        type: "pairing_candidates",
        deviceId: device.macAddress,
        data: { hardwareIds: ids.filter((id) => !registered.has(id)), moduleType: shortString(msg.moduleType, 40) ?? "unknown" },
        ts: Date.now(),
      });
      return;
    }

    case "self_test_result": {
      wsBroadcastToUser(String(device.admin), {
        type: "self_test_result",
        deviceId: device.macAddress,
        data: { modules: sanitizeSelfTest(msg.modules) },
        ts: Date.now(),
      });
      return;
    }

    // A module's firmware version, reported when it pairs with the board (and after the board reconnects).
    case "module_fw": {
      const fw = normalizeVersion(msg.fw);
      if (typeof msg.hardwareId !== "string" || !HARDWARE_ID.test(msg.hardwareId) || !fw) return;
      const res = await Module.updateOne(
        { masterDeviceId: device._id, hardwareId: msg.hardwareId, firmwareVersion: { $ne: fw } },
        { $set: { firmwareVersion: fw } }
      );
      if (res.modifiedCount) {
        wsBroadcastToUser(String(device.admin), {
          type: "firmware_changed",
          deviceId: device.macAddress,
          data: { hardwareId: msg.hardwareId, firmwareVersion: fw },
          ts: Date.now(),
        });
      }
      return;
    }

    // The board's reset button held 5 s: it forgets its owner and Wi-Fi, so it leaves its owner's account here
    // too (its player's game ends, the owner app drops it). Only the board itself may: it sends its QR secret.
    case "factory_reset": {
      if (!(await deviceSecretMatches(device._id, msg.deviceSecret))) {
        log?.warn({ deviceId }, "factory_reset with the wrong secret; ignored");
        return;
      }
      await releaseByReset(device);
      return;
    }

    // Which modules answer the board: after every connect, and whenever one stops or starts answering.
    case "module_status": {
      const list: unknown[] = Array.isArray(msg.modules) ? msg.modules.slice(0, 64) : [];
      const reports = list.flatMap((m: any) =>
        m && typeof m === "object" && typeof m.hardwareId === "string" && HARDWARE_ID.test(m.hardwareId) && typeof m.online === "boolean"
          ? [{ hardwareId: m.hardwareId as string, online: m.online as boolean }]
          : []
      );
      if (!reports.length) return;
      const statuses = await setModulesOnline(device._id, reports);
      broadcastModuleStatus(device, statuses);
      // The player on this board sees which modules are down (and can't start until they're back).
      if (statuses) await notifyPlayerOfBoard(device);
      return;
    }

    // Progress of an update the owner started (see firmware updates in docs/mqtt.md).
    case "ota_progress": {
      const state = shortString(msg.state, 20);
      if (!state || !OTA_STATES.has(state)) return;
      wsBroadcastToUser(String(device.admin), {
        type: "ota_progress",
        deviceId: device.macAddress,
        data: {
          target: msg.target === "module" ? "module" : "master",
          hardwareId: typeof msg.hardwareId === "string" && HARDWARE_ID.test(msg.hardwareId) ? msg.hardwareId : null,
          version: shortString(msg.version, 32) ?? null,
          state,
          percent: count(msg.percent, 100) ?? 0,
          error: shortString(msg.error, 80) ?? null,
          // A failed update reported after the restart: the version it's running instead.
          running: shortString(msg.running, 32) ?? null,
        },
        ts: Date.now(),
      });
      return;
    }

    case "irSensorData": {
      wsBroadcastToUser(String(device.admin), {
        type: "sensore_troubleshoot_data",
        deviceId: device.macAddress,
        data: msg.data,
        ts: Date.now(),
      });
      return;
    }

    case "Module_state_changed": {
      if (typeof msg.hardwareId !== "string" || typeof msg.isActive !== "boolean") return;
      try {
        await toggleModuleState(device._id, msg.hardwareId, msg.isActive);
      } catch {
        return; // not one of this board's modules
      }
      wsBroadcastToUser(String(device.admin), {
        type: "module_state_changed",
        deviceId: device.macAddress,
        data: { hardwareId: msg.hardwareId, isActive: msg.isActive },
        ts: Date.now(),
      });
      return;
    }
  }
}

const sensorList = (value: unknown) =>
  Array.isArray(value) ? value.filter((n) => Number.isInteger(n) && n >= 0 && n < 64).slice(0, 64) : [];

/** The board's self-test report, reduced to the fields the owner app shows. */
function sanitizeSelfTest(modules: unknown) {
  if (!Array.isArray(modules)) return [];
  return modules.slice(0, 64).flatMap((m: any) => {
    if (!m || typeof m !== "object" || typeof m.hardwareId !== "string" || !HARDWARE_ID.test(m.hardwareId)) return [];
    return [
      {
        hardwareId: m.hardwareId,
        index: count(m.index, 1000) ?? 0,
        active: m.active !== false,
        responding: m.responding === true,
        ok: sensorList(m.ok),
        covered: sensorList(m.covered),
        missing: sensorList(m.missing),
        mapped: sensorList(m.mapped),
      },
    ];
  });
}

/**
 * A board reset with its reset button (SW8 held 5 s): any game on it ends, it leaves its owner's account with its
 * peg boards and hole maps, and the owner app is told (`device_removed`).
 */
async function releaseByReset(device: DeviceDoc) {
  const live = await Session.findOne({ deviceId: device._id, isActive: true }).select("_id").lean();
  if (live) await endAndNotify(live._id, "abandoned", "board_reset");
  const owner = String(device.admin);
  await releaseDevice(device);
  wsBroadcastToUser(owner, { type: "device_removed", deviceId: device.macAddress, data: { reason: "factory_reset" }, ts: Date.now() });
}

/**
 * A board reporting in with its owner's id (`userId`), which registers a new board to that owner. Without
 * one it's a known board coming online. A board owned by another account is never moved.
 */
async function handleRegistration(deviceId: string, msg: Msg, log?: FastifyBaseLogger) {
  const ownerId = shortString(msg.userId, 64);
  if (!ownerId) {
    broadcastToOwner(await markDeviceSeen(deviceId));
    return;
  }

  // Reset with its button while offline (`reset: true`), then set up again: it leaves its old owner first, so the
  // new owner can have it. Only the board itself may: its QR secret must match.
  if (msg.reset === true) {
    const existing = await Device.findOne({ macAddress: deviceId });
    if (existing && String(existing.admin) !== ownerId) {
      if (await deviceSecretMatches(existing._id, msg.deviceSecret)) await releaseByReset(existing);
      else log?.warn({ deviceId }, "device_reg reset: true with the wrong secret; not released");
    }
  }

  const result = await registerDevice({
    macAddress: deviceId,
    ownerId,
    deviceSecret: shortString(msg.deviceSecret, 256),
    name: shortString(msg.name, 60),
    fresh: typeof msg.fresh === "boolean" ? msg.fresh : undefined,
  });

  if (result.status === "released") {
    // Its owner removed it while it was offline: tell it again, so it returns to Bluetooth setup.
    log?.warn({ deviceId }, "A removed board reported in; telling it it's unclaimed");
    publishToDevice(deviceId, { type: "unclaimed" });
    return;
  }
  // Turned away: the board says so on its display, so whoever set it up knows it isn't linked.
  if (result.status === "owned_by_other") {
    log?.warn({ deviceId }, "Board registered to another account; device_reg ignored");
    publishToDevice(deviceId, { type: "reg_rejected", reason: "owned_by_other" });
    return;
  }
  if (result.status === "unknown_owner") {
    log?.warn({ deviceId }, "device_reg names an owner that doesn't exist; ignored");
    publishToDevice(deviceId, { type: "reg_rejected", reason: "unknown_owner" });
    return;
  }
  // Its firmware version: in device_reg itself (newer firmware), or from the board_state it sent just before.
  const fw = normalizeVersion(msg.fw) ?? takePendingVersion(deviceId);
  if (fw && fw !== result.device.firmwareVersion) {
    result.device.firmwareVersion = fw;
    await result.device.save();
  }
  // Lets the board stop saying it's freshly set up.
  publishToDevice(result.device.macAddress, { type: "registered" });
  broadcastToOwner(result.device);
  // A new (or re-added) board: replace whatever modules it remembers with what this account has.
  if (result.created) await pushLayout(result.device);
}

// Which statuses each board event may move a session out of.
const FROM: Record<string, SessionStatus[]> = {
  session_started: ["connecting", "starting", "preset_loaded"],
  pause_game: ["in_game"],
  resume_game: ["paused"],
  preset_loaded: ["connecting", "starting", "preset_loaded"],
};
const TO: Record<string, SessionStatus> = {
  session_started: "in_game",
  pause_game: "paused",
  resume_game: "in_game",
  preset_loaded: "preset_loaded",
};

/**
 * Applies a board's report about a session. The session must be live and running on *this* board, so a
 * board can never touch another board's games, and a finished game can't be changed afterwards.
 */
async function handleSessionEvent(device: DeviceDoc, sessionId: string, msg: Msg, log?: FastifyBaseLogger) {
  const session = await Session.findOne({ _id: sessionId, deviceId: device._id, isActive: true });
  if (!session) {
    log?.warn({ deviceId: device.macAddress, sessionId, type: msg.type }, "Ignoring event for a session not live on this board");
    return;
  }

  const live = { _id: session._id, isActive: true };
  // The game ended on the board the normal way: a coach stays connected for the next one.
  let gameOver = false;

  switch (msg.type) {
    case "timeout":
      gameOver = await finishSession(session._id, "abandoned", {}, "timeout");
      break;

    // The board cleared the game itself (front panel: power saving, or the reset button).
    case "session_cancelled": {
      const reason = BOARD_CANCEL_REASONS[String(msg.reason)] ?? "board_reset";
      await finishSession(session._id, "abandoned", {}, reason);
      break;
    }

    case "session_end":
      gameOver = await finishSession(session._id, "completed", {
        time: count(msg.time, 1_000_000_000),
        score: signedScore(msg.final_score ?? msg.score) ?? 0,
        correct: count(msg.correct) ?? 0,
        wrong: count(msg.wrong) ?? 0,
      });
      break;

    case "score_update":
      await Session.updateOne(live, {
        $set: { score: signedScore(msg.score) ?? 0, correct: count(msg.correct) ?? 0, wrong: count(msg.wrong) ?? 0 },
      });
      // A score means play has started (the board's start report may have been lost); a paused game stays paused.
      await Session.updateOne(
        { ...live, status: { $in: ["connecting", "starting", "preset_loaded"] } },
        { $set: { status: "in_game", startedAt: new Date() } }
      );
      break;

    case "game_error": {
      const reason = shortString(msg.reason, 40) ?? "unknown";
      wsBroadcastToUser(String(session.userId), {
        type: "game_error",
        data: { reason, message: GAME_ERRORS[reason] ?? "The arena couldn't do that. Please try again." },
        ts: Date.now(),
      });
      return;
    }

    case "board_mode": {
      const mode = shortString(msg.mode, 20);
      if (!mode) return;
      await Session.updateOne(live, { $set: { control: mode } });
      break;
    }

    default: {
      const to = TO[msg.type];
      if (!to) return;
      // `startedAt` is when play began on the board, not when the player connected.
      const set = msg.type === "session_started" ? { status: to, startedAt: new Date() } : { status: to };
      await Session.updateOne({ ...live, status: { $in: FROM[msg.type] } }, { $set: set });
    }
  }

  await broadcastSessionToPlayer(session._id);
  // Checks the owner's coach list now, so a player made a coach mid-session stays on from this game on.
  if (gameOver) await continueAsCoach(session._id);
}
