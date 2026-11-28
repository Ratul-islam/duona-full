import { FastifyReply, FastifyRequest } from "fastify";
import mongoose from "mongoose";
import { AppError } from "../../utils/AppError.js";
import { sendSuccess } from "../../utils/responses.js";
import { toPublicDevice } from "../mqtt/mqtt.handler.js";
import { publishToDevice } from "../mqtt/mqttClient.js";
import { Path } from "../path/path.model.js";
import { Session } from "../session/sessions.model.js";
import {
  clearBoardForOwner,
  endAndNotify,
  findActiveSession,
  requireBoardOnline,
  sendBoardCommand,
  liveStatus,
} from "../session/sessions.services.js";
import {
  addModuleToDevice,
  getDeviceByMacAddress,
  getDevicesByOwner,
  getModulesForDevice,
  getNextAvailableIndex,
  pushLayout,
  readBoardQr,
  releaseDevice,
  rotateBoardQr,
  removeModule,
  searchBoards,
  updateBoardInfo,
  requireModule,
  requireOwnedDevice,
  saveModuleHolePositions,
  saveModuleArrangement,
  sensorsOf,
  setPairingMode,
  setPegThresholds,
  setPegPadding,
  setSyncStatus,
  toggleModuleState,
  toPlayerModule,
} from "./devices.service.js";
import { Module } from "../module/module.model.js";
import { Device } from "./devices.model.js";
import {
  buildHasVersion,
  firmwareBinary,
  firmwareUrl,
  lastCheckedAt,
  latestFirmware,
  otaConfigured,
  recheckSoon,
  updateAvailable,
  canInstall,
  type FirmwareRelease,
  type FirmwareTarget,
} from "../firmware/firmware.service.js";

// Errors are thrown as AppError and formatted by the global error handler.

type DeviceParams = { Params: { macAddress: string } };
type ModuleParams = { Params: { macAddress: string; hardwareId: string } };

export type DeviceRoute = DeviceParams;
export type FirmwareInfoRoute = DeviceParams & { Querystring: { refresh?: string } };
export type ModuleRoute = ModuleParams;
export type RenameRoute = DeviceParams & { Body: { name?: string; gym?: string; city?: string; country?: string; isListed?: boolean } };
export type BoardSearchRoute = { Querystring: { q?: string; page?: number; limit?: number } };
export type PegThresholdsRoute = DeviceParams & { Body: { right: number; left: number; rightUp?: boolean } };
export type PegPaddingRoute = DeviceParams & { Body: { padding: number } };
export type FirmwareUpdateRoute = DeviceParams & { Body: { target: "master" | "module"; hardwareId?: string } };
export type PairingRoute = DeviceParams & { Body: { enable: boolean } };
export type RegisterModuleRoute = DeviceParams & { Body: { hardwareId: string; moduleType: string } };
export type ModuleStateRoute = ModuleParams & { Body: { isActive: boolean } };
export type HoleRoute = { Params: { macAddress: string; hardwareId: string; index: number } };
export type HolePositionsRoute = ModuleParams & {
  Body: { holePositions: { index: number; x: number; y: number }[]; slaveIdx?: number };
};
export type ArrangementRoute = DeviceParams & {
  Body: { modules: { hardwareId: string; holePositions: { index: number; x: number; y: number }[] }[] };
};
export type TroubleshootRoute = ModuleParams & { Body: { type: "led" | "sensor" | "exit"; slaveIdx: number } };

/** The board named in the URL, if the signed-in owner owns it (404 otherwise). */
const owned = (request: FastifyRequest<any>) =>
  requireOwnedDevice((request.params as { macAddress: string }).macAddress, request.user.id);

/** `?force=true`: the owner confirmed ending a player's game to go ahead (see clearBoardForOwner). */
const forced = (request: FastifyRequest<any>) => {
  const force = (request.query as Record<string, unknown> | undefined)?.force;
  return force === "true" || force === "1" || force === true;
};

/**
 * The owner's board, ready for a command that would disturb a game in progress. `online`: the command only
 * makes sense live (tests, blinking); changes that are stored (layout, modules) reach an offline board when
 * it reconnects.
 */
async function boardForChange(request: FastifyRequest<any>, { online }: { online: boolean }) {
  const device = await owned(request);
  if (online) requireBoardOnline(device);
  await clearBoardForOwner(device, forced(request));
  return device;
}

export async function listDevices(request: FastifyRequest, reply: FastifyReply) {
  const devices = await getDevicesByOwner(request.user.id);
  return sendSuccess(reply, { data: { count: devices.length, devices } });
}

export async function getDevice(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  return sendSuccess(reply, { data: toPublicDevice(await owned(request)) });
}

export async function removeDevice(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const device = await owned(request);
  const live = await Session.findOne({ deviceId: device._id, isActive: true }).lean();
  if (live) await endAndNotify(live._id, "abandoned", "board_removed");
  // An offline board misses this; it's turned away when it next reports in (see ReleasedDevice).
  publishToDevice(device.macAddress, { type: "unclaimed" });
  await releaseDevice(device);
  return sendSuccess(reply, { message: "Arena removed from your account" });
}

export async function updateDeviceInfo(request: FastifyRequest<RenameRoute>, reply: FastifyReply) {
  const device = await updateBoardInfo(await owned(request), request.body);
  return sendSuccess(reply, { data: toPublicDevice(device), message: "Arena updated" });
}

/**
 * How far a sensor must move to count as a right-hand (up) or left-hand (down) peg. Takes effect on the
 * board straight away, even mid-game; an offline board gets it when it reconnects.
 */
/**
 * How far above the left value still counts as left (sensor test). Takes effect on the board straight away,
 * even mid-game; an offline board gets it when it reconnects.
 */
export async function updatePegPadding(request: FastifyRequest<PegPaddingRoute>, reply: FastifyReply) {
  const device = await setPegPadding(await owned(request), request.body.padding);
  return sendSuccess(reply, {
    data: toPublicDevice(device),
    message: device.isOnline ? "Padding saved" : "Padding saved. The controller gets it when it's back online.",
  });
}

export async function updatePegThresholds(request: FastifyRequest<PegThresholdsRoute>, reply: FastifyReply) {
  const device = await setPegThresholds(await owned(request), request.body);
  return sendSuccess(reply, {
    data: toPublicDevice(device),
    message: device.isOnline ? "Sensitivity saved" : "Sensitivity saved. The arena gets it when it's back online.",
  });
}

// ---------- Firmware updates (OTA) ----------

/** The latest release for a target, or null if GitHub can't be reached right now (`checked` says which). */
async function latestOrNull(target: FirmwareTarget) {
  try {
    return { release: await latestFirmware(target), checked: true };
  } catch {
    return { release: null, checked: false };
  }
}

/**
 * What the board and each of its modules run, and the newest published firmware for each. A version is null
 * for firmware from before versions were reported; those have to be flashed over USB once.
 */
export async function getFirmware(request: FastifyRequest<FirmwareInfoRoute>, reply: FastifyReply) {
  const device = await owned(request);
  // "Check for updates": look at GitHub again instead of the list from a few minutes ago.
  if (request.query.refresh === "true" || request.query.refresh === "1") recheckSoon();
  const [master, slave, modules] = await Promise.all([
    latestOrNull("master"),
    latestOrNull("slave"),
    getModulesForDevice(device._id),
  ]);
  const info = (current: string | undefined, latest: FirmwareRelease | null) => ({
    current: current ?? null,
    latest: latest?.version ?? null,
    notes: latest?.notes ?? null,
    updateAvailable: updateAvailable(current, latest),
    // Also when its version is unknown: the owner can try over the air (or flash over USB).
    installable: canInstall(current, latest),
  });
  return sendSuccess(reply, {
    data: {
      enabled: otaConfigured(),
      checked: master.checked && slave.checked,
      checkedAt: lastCheckedAt(),
      master: info(device.firmwareVersion, master.release),
      modules: modules.map((m) => ({ hardwareId: m.hardwareId, index: m.index, ...info(m.firmwareVersion, slave.release) })),
    },
  });
}

/**
 * Installs the newest firmware on the board itself (`master`) or on one module. The board downloads the file
 * from this server and checks its SHA-256; a module gets it through the board over ESP-NOW. Progress arrives
 * on the owner's socket as `ota_progress`. A running game is ended first (`?force=true` after asking).
 */
export async function startFirmwareUpdate(request: FastifyRequest<FirmwareUpdateRoute>, reply: FastifyReply) {
  if (!otaConfigured()) throw new AppError("Firmware updates aren't set up on the server.", 503, "OTA_NOT_CONFIGURED");
  const { target, hardwareId } = request.body;
  const device = await owned(request);

  // A version that's unknown (firmware that never reported one) can still be tried: if that firmware can't update
  // over the air it ignores the command, and the owner app says to flash it over USB.
  let current: string | undefined;
  if (target === "module") {
    if (!hardwareId) throw new AppError("Which peg board?", 400, "MODULE_REQUIRED");
    current = (await requireModule(device, hardwareId)).firmwareVersion;
  } else {
    current = device.firmwareVersion;
  }

  const { release, checked } = await latestOrNull(target === "master" ? "master" : "slave");
  if (!checked) throw new AppError("Can't check for updates right now. Please try again shortly.", 502, "FIRMWARE_CHECK_FAILED");
  if (!release) throw new AppError("There's no firmware to install yet.", 404, "FIRMWARE_NOT_FOUND");
  if (!canInstall(current, release)) throw new AppError("Already up to date.", 409, "FIRMWARE_UP_TO_DATE");

  requireBoardOnline(device);
  // Downloaded from GitHub now: the board's download is then instant, and the SHA-256 is known to send with it.
  // Before ending anyone's game, so a failed download doesn't end it for nothing.
  const binary = await firmwareBinary(release, "app");
  if (!buildHasVersion(binary.data, release.version)) {
    throw new AppError(
      `The ${release.version} firmware file doesn't contain the version "${release.version}", so after installing it the ${target === "master" ? "board" : "module"} would still report its old version. Set FW_VERSION to "${release.version}" in the sketch, rebuild, and attach the new .bin to the release (or fix the link in version.json).`,
      409,
      "FIRMWARE_VERSION_MISMATCH"
    );
  }
  // No game: a board installing an update can't run one.
  await clearBoardForOwner(device, forced(request));
  sendBoardCommand(device.macAddress, {
    type: "ota_update",
    target,
    ...(target === "module" ? { hardwareId } : {}),
    version: release.version,
    url: firmwareUrl(release),
    size: binary.size,
    sha256: binary.sha256,
  });
  return sendSuccess(reply, { message: `Installing ${release.version}`, data: { version: release.version } });
}

/** The QR code players scan to play on the board. `qr` is null until there's one the server can show. */
export async function getBoardQr(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const data = await readBoardQr(await owned(request));
  reply.header("Cache-Control", "no-store");
  return sendSuccess(reply, { data });
}

/** Replaces the board's QR code with a new one; older codes stop working. */
export async function newBoardQr(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const data = await rotateBoardQr(await owned(request));
  reply.header("Cache-Control", "no-store");
  return sendSuccess(reply, { data, message: "New QR code created. Older codes for this arena no longer work." });
}

export async function togglePairingMode(
  request: FastifyRequest<PairingRoute>,
  reply: FastifyReply
) {
  const { enable } = request.body;
  const board = await owned(request);
  // An offline board can't look for modules; say so instead of scanning forever.
  if (enable) requireBoardOnline(board);
  const device = await setPairingMode(board, enable);
  sendBoardCommand(device.macAddress, { type: enable ? "startPairing" : "stopPairing" });
  return sendSuccess(reply, {
    message: `Pairing mode ${enable ? "enabled" : "disabled"}`,
    data: { isPairingMode: device.isPairingMode, pairingExpiresAt: device.pairingExpiresAt },
  });
}

/**
 * Blinks a module's lights so the owner can find it, and returns the index it would be registered under.
 * `?blink=false` only returns the index: the owner app asks for it as soon as a module is found, and a blink the
 * owner didn't ask for lights every LED on the module at once.
 */
export async function identifyModule(request: FastifyRequest<ModuleParams>, reply: FastifyReply) {
  const device = await owned(request);
  const blink = (request.query as Record<string, unknown> | undefined)?.blink !== "false";
  if (blink) {
    requireBoardOnline(device);
    // A module that's just been discovered isn't part of any game; one already on the board might be.
    if (await Module.exists({ masterDeviceId: device._id, hardwareId: request.params.hardwareId })) {
      await clearBoardForOwner(device, forced(request));
    }
    sendBoardCommand(device.macAddress, { type: "identify_module", hardwareId: request.params.hardwareId });
  }
  const suggestedIndex = await getNextAvailableIndex(device._id);
  return sendSuccess(reply, { message: blink ? "Identify command sent" : "Next index", data: { suggestedIndex } });
}

export async function registerModule(
  request: FastifyRequest<RegisterModuleRoute>,
  reply: FastifyReply
) {
  const device = await owned(request);
  const { hardwareId, moduleType } = request.body;
  // The server picks the index (the next free one); a client-sent index is ignored.
  const newModule = await addModuleToDevice(device, { hardwareId, moduleType });
  publishToDevice(device.macAddress, { type: "registerModule", hardwareId, index: newModule.index });
  // It comes with the standard hole layout: send the board the sensors to read, as a saved layout would.
  const sent = publishToDevice(device.macAddress, {
    type: "syncHole",
    hardwareId,
    layout: sensorsOf(newModule.holePositions),
    slaveIdx: newModule.index - 1,
  });
  if (sent) await setSyncStatus(device, "PENDING_SYNC");
  return sendSuccess(reply, { statusCode: 201, data: newModule, message: "Peg board registered" });
}

export async function setModuleState(
  request: FastifyRequest<ModuleStateRoute>,
  reply: FastifyReply
) {
  const device = await boardForChange(request, { online: false });
  const { hardwareId } = request.params;
  const { isActive } = request.body;
  const updatedModule = await toggleModuleState(device._id, hardwareId, isActive);
  sendBoardCommand(device.macAddress, { type: "set_module_state", hardwareId, isActive });
  return sendSuccess(reply, { message: `Peg board ${isActive ? "enabled" : "disabled"}`, data: updatedModule });
}

export async function syncLayout(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const device = await owned(request);
  if (!device.isOnline) {
    throw new AppError("The arena is offline. It syncs automatically as soon as it's back online.", 409, "DEVICE_OFFLINE");
  }
  await clearBoardForOwner(device, forced(request));
  if (!(await pushLayout(device))) {
    throw new AppError("Can't reach the arena service right now. Please try again shortly.", 503, "BOARD_SERVICE_UNAVAILABLE");
  }
  return sendSuccess(reply, { message: "Sync command sent to the arena" });
}

/** Lights one hole's LED and leaves it on (until another hole is lit or the test ends). For the LED test. */
export async function lightHole(
  request: FastifyRequest<HoleRoute>,
  reply: FastifyReply
) {
  const device = await boardForChange(request, { online: true });
  const { hardwareId, index } = request.params;
  await requireModule(device, hardwareId);
  sendBoardCommand(device.macAddress, { type: "turnOnHole", hardwareId, index });
  return sendSuccess(reply, { message: `Hole ${index} lit` });
}

export async function identifyHole(
  request: FastifyRequest<HoleRoute>,
  reply: FastifyReply
) {
  const device = await boardForChange(request, { online: true });
  const { hardwareId, index } = request.params;
  await requireModule(device, hardwareId);
  sendBoardCommand(device.macAddress, { type: "identifyHole", hardwareId, index });
  return sendSuccess(reply, { message: `Blinking hole ${index}` });
}

export async function saveHolePositions(
  request: FastifyRequest<HolePositionsRoute>,
  reply: FastifyReply
) {
  const { hardwareId } = request.params;
  const { holePositions } = request.body;

  const indexes = new Set(holePositions.map((hole) => hole.index));
  if (indexes.size !== holePositions.length) {
    throw new AppError("Each hole index can only appear once.", 400, "VALIDATION_ERROR");
  }

  const device = await boardForChange(request, { online: false });
  const updatedModule = await saveModuleHolePositions(device, hardwareId, holePositions);
  if (!device.isOnline) {
    // It gets the new layout with the full sync it's sent when it reconnects.
    return sendSuccess(reply, {
      message: "Saved. The arena is offline, so it gets the new layout when it's back online.",
      data: updatedModule,
    });
  }

  const slaveIdx = request.body.slaveIdx ?? updatedModule.index;
  const sent = publishToDevice(device.macAddress, {
    type: "syncHole",
    // The board looks the module up by hardwareId first, so this still works if module indexes have gaps.
    hardwareId,
    // The sensors to read: the holes' own numbers, in order (not just how many there are).
    layout: sensorsOf(holePositions),
    slaveIdx: slaveIdx - 1,
  });
  if (sent) await setSyncStatus(device, "PENDING_SYNC");
  return sendSuccess(reply, { message: "Saved and sent to the arena", data: updatedModule });
}

/**
 * Moves and turns the board's modules: each module's holes at their new positions, all saved together. The
 * holes themselves can't change here (the same hole numbers as now), so the board's sensors don't change and
 * nothing is sent to it, even mid-game.
 */
export async function saveArrangement(request: FastifyRequest<ArrangementRoute>, reply: FastifyReply) {
  const device = await owned(request);
  const modules = await saveModuleArrangement(device, request.body.modules);
  return sendSuccess(reply, { message: "Arrangement saved", data: modules });
}

export async function getHolePositions(request: FastifyRequest<ModuleParams>, reply: FastifyReply) {
  const device = await owned(request);
  const module = await requireModule(device, request.params.hardwareId);
  return sendSuccess(reply, { data: module.holePositions });
}

/**
 * The board's modules (to draw it): for its owner, for the player playing on it, and for players who can
 * see a route made for it (their own, or a public one). Anyone else gets a 404.
 */
export async function getDeviceModules(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const { macAddress } = request.params;
  const user = request.user;

  if (user.role === "owner") {
    const { _id } = await requireOwnedDevice(macAddress, user.id);
    return sendSuccess(reply, { data: await getModulesForDevice(_id) });
  }

  const device = await getDeviceByMacAddress(macAddress);
  // A board they've played on (now or before: routes can be made away from the board), or one a route they
  // can see was made for.
  const allowed =
    device &&
    ((await Session.exists({ deviceId: device._id, userId: user.id })) ||
      (await Path.exists({ deviceId: device._id, $or: [{ isPublic: true }, { userId: user.id }] })));
  if (!device || !allowed) throw new AppError("Device not found", 404, "DEVICE_NOT_FOUND");
  const modules = await getModulesForDevice(device._id);
  return sendSuccess(reply, { data: modules.map(toPlayerModule) });
}

export async function deleteModule(request: FastifyRequest<ModuleRoute>, reply: FastifyReply) {
  const device = await boardForChange(request, { online: false });
  const { hardwareId } = request.params;
  await removeModule(device, hardwareId);
  publishToDevice(device.macAddress, { type: "removeModule", hardwareId });
  return sendSuccess(reply, { message: "Peg board removed" });
}

/**
 * Starts the board's self-test: every module is checked for a few seconds (does it answer, which sensors
 * read, which look blocked, an LED chase) and the board reports back with `self_test_result`, which the
 * owner app receives on its socket.
 */
export async function troubleshootAllModules(request: FastifyRequest<DeviceParams>, reply: FastifyReply) {
  const device = await boardForChange(request, { online: true });
  sendBoardCommand(device.macAddress, { type: "self_test" });
  return sendSuccess(reply, { message: "Self-test started" });
}

export async function troubleshootModule(
  request: FastifyRequest<TroubleshootRoute>,
  reply: FastifyReply
) {
  const { hardwareId } = request.params;
  const { type, slaveIdx } = request.body;
  // Stopping a test is always allowed (and harmless if the board is offline).
  const device = type === "exit" ? await owned(request) : await boardForChange(request, { online: true });
  await requireModule(device, hardwareId);

  const command = type === "exit" ? "exit" : type === "led" ? "troubleshootLed" : "troubleshootSensor";
  sendBoardCommand(device.macAddress, { type: command, slaveIdx: slaveIdx - 1, hardwareId });
  return sendSuccess(reply, { message: `Troubleshooting peg board ${hardwareId}` });
}

/** Boards players can make routes for, searched by name, gym, city or country (no MAC addresses). */
export async function searchBoardsHandler(request: FastifyRequest<BoardSearchRoute>, reply: FastifyReply) {
  return sendSuccess(reply, { data: await searchBoards(request.query) });
}

/** How many boards the played-boards list holds (most recently played first). */
const PLAYED_BOARDS_LIMIT = 20;

/**
 * The boards a player has played on, most recently first, each with its layout (to draw it) and whether it's
 * online: the boards they can make routes for without being connected.
 */
export async function getPlayedBoards(request: FastifyRequest, reply: FastifyReply) {
  const userId = request.user.id;
  const recent = await Session.aggregate<{ _id: any; lastPlayedAt: Date }>([
    { $match: { userId: new mongoose.Types.ObjectId(userId) } },
    { $group: { _id: "$deviceId", lastPlayedAt: { $max: "$startedAt" } } },
    { $sort: { lastPlayedAt: -1 } },
    { $limit: PLAYED_BOARDS_LIMIT },
  ]);
  if (!recent.length) return sendSuccess(reply, { data: [] });

  const ids = recent.map((r) => r._id);
  const [devices, modules] = await Promise.all([
    Device.find({ _id: { $in: ids } }).select("name macAddress isOnline holeCount").lean(),
    Module.find({ masterDeviceId: { $in: ids } }).sort({ index: 1 }).lean(),
  ]);
  const byId = new Map(devices.map((d) => [String(d._id), d]));
  const data = recent.flatMap((r) => {
    const d = byId.get(String(r._id));
    if (!d) return []; // removed since
    return [
      {
        _id: d._id,
        name: d.name,
        macAddress: d.macAddress,
        isOnline: !!d.isOnline,
        holeCount: d.holeCount ?? 0,
        lastPlayedAt: r.lastPlayedAt,
        modules: modules.filter((m) => String(m.masterDeviceId) === String(d._id)).map(toPlayerModule),
      },
    ];
  });
  return sendSuccess(reply, { data });
}

/** The player's board and live session, or null when they aren't connected. */
export async function getConnectedDevice(request: FastifyRequest, reply: FastifyReply) {
  const session = await findActiveSession(request.user.id);
  if (!session?.deviceId) return sendSuccess(reply, { data: null, message: "Not connected" });
  return sendSuccess(reply, { data: await liveStatus(session.toObject() as any) });
}
