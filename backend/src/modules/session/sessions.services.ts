import { PipelineStage, Types } from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { Device, DeviceDoc, IDevice } from "../device/devices.model.js";
import { requireModulesOnline, verifyDeviceSecret } from "../device/devices.service.js";
import { publishToDevice } from "../mqtt/mqttClient.js";
import { Path, holesNeeded } from "../path/path.model.js";
import { countSessionTowardLeaderboard } from "../path/pathStatus.service.js";
import { stepsForArenaOrNull } from "../path/routeLayout.service.js";
import { UserModel } from "../user/user.model.js";
import { wsBroadcastToUser } from "../ws/ws.hub.js";
import { isCoachOf } from "../coach/coach.service.js";
import {
  ACTIVE_STATUSES,
  EndReason,
  ISession,
  PLAYING_STATUSES,
  PREGAME_STATUSES,
  Session,
  SessionDoc,
} from "./sessions.model.js";
import { waitForSessionAck } from "./sessionAcks.js";

const ACK_TIMEOUT_MS = 15_000;
// A session nobody has touched for this long no longer holds its board.
export const STALE_SESSION_MS = 2 * 60 * 60 * 1000;

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

const boardUnavailable = () =>
  new AppError("Can't reach the arena service right now. Please try again shortly.", 503, "BOARD_SERVICE_UNAVAILABLE");

/** Publishes a command to a board, or fails the request if the broker is down. */
export function sendBoardCommand(macAddress: string, payload: object) {
  if (!publishToDevice(macAddress, payload)) throw boardUnavailable();
}

/**
 * A game command for the board. It names the session, so a board that restarted (and forgot it) can pick
 * it up again, and one running a different game can tell this isn't for it.
 */
export function sendGameCommand(macAddress: string, sessionId: Types.ObjectId | string, payload: { type: string } & object) {
  sendBoardCommand(macAddress, { ...payload, session_id: String(sessionId), ts: Date.now() });
}

/** What the board needs to load a route. */
export function presetCommand(path: { path: unknown[]; name?: string | null }) {
  return {
    type: "preset",
    path: path.path,
    name: path.name ?? "",
    preset_size: JSON.stringify(path.path.length),
  };
}

export function requireBoardOnline(device: { isOnline?: boolean }) {
  if (!device.isOnline) {
    throw new AppError("The arena is offline. Check that it's switched on and connected to Wi-Fi.", 409, "DEVICE_OFFLINE");
  }
}

type DeviceSummary = Pick<IDevice, "_id" | "macAddress" | "name" | "isOnline" | "holeCount" | "offlineModules">;
type SessionWithDevice = Omit<ISession, "deviceId"> & { deviceId: DeviceSummary };

// ---------- Lookups ----------

/** The player's live session, with its board. */
export async function findActiveSession(userId: string) {
  return Session.findOne({ userId, isActive: true })
    .populate<{ deviceId: DeviceSummary }>("deviceId", "macAddress name isOnline holeCount offlineModules")
    .populate<{ pathId: { _id: Types.ObjectId; name?: string; path: unknown[]; holeCount?: number } | null }>(
      "pathId",
      "name path isPublic holeCount"
    );
}

export async function requireActiveSession(userId: string) {
  const session = await findActiveSession(userId);
  if (!session || !session.deviceId) {
    throw new AppError("You're not connected to an arena. Scan one to play.", 404, "NO_ACTIVE_SESSION");
  }
  return session;
}

// ---------- Live updates ----------

/** What the player app shows for its board: the board plus its current session. */
export function toLiveStatus(session: SessionWithDevice) {
  const device = session.deviceId;
  const { deviceId: _, ...rest } = session;
  return {
    _id: device._id,
    deviceId: device._id,
    macAddress: device.macAddress,
    // The player app still reads the board's MAC address from `deviceSecret`.
    deviceSecret: device.macAddress,
    name: device.name,
    isOnline: device.isOnline,
    // Active holes on the board: the player app shows only routes that fit.
    holeCount: device.holeCount ?? 0,
    // Its modules (by number) that aren't answering the board: no game until they're back.
    offlineModules: device.offlineModules ?? [],
    isAvailable: !session.isActive,
    userId: session.userId,
    path: session.pathId,
    sessionId: { ...rest, deviceId: device._id, deviceSecret: device.macAddress },
  };
}

/**
 * toLiveStatus, with the loaded route's steps in the board's numbering now (peg boards may have been added or
 * renumbered since the route was made), so the app draws it where the board lights it.
 */
export async function liveStatus(session: SessionWithDevice) {
  const status = toLiveStatus(session);
  const route = status.path as { _id?: Types.ObjectId; path?: unknown[] } | null | undefined;
  if (route?._id && Array.isArray(route.path)) {
    const steps = await stepsForArenaOrNull(route._id, status.deviceId);
    if (steps) status.path = { ...route, path: steps } as any;
  }
  return status;
}

/** Pushes the session's latest state to its player's open sockets. */
export async function broadcastSessionToPlayer(sessionId: Types.ObjectId | string) {
  const session = await Session.findById(sessionId)
    .populate<{ deviceId: DeviceSummary }>("deviceId", "macAddress name isOnline holeCount offlineModules")
    // The route's name too: a coach's next session arrives over the socket with its route already loaded.
    .populate("pathId", "name holeCount")
    .lean<SessionWithDevice>();
  if (!session?.deviceId) return;

  wsBroadcastToUser(String(session.userId), { type: "device_update", data: await liveStatus(session), ts: Date.now() });
}

// ---------- Lifecycle ----------

type FinalStatus = "completed" | "abandoned" | "connection_failed";

/**
 * Ends a live session and frees its board. Does nothing if it had already ended. Returns whether this call
 * ended it. A route's play counts include completed games and games abandoned part way through; a session
 * that ended before its game started isn't a play.
 */
export async function finishSession(
  sessionId: Types.ObjectId | string,
  status: FinalStatus,
  fields: Partial<ISession> = {},
  reason?: EndReason
) {
  const endReason = reason ?? (status === "completed" ? "finished" : undefined);
  const before = await Session.findOneAndUpdate(
    { _id: sessionId, isActive: true },
    { $set: { ...fields, status, isActive: false, endedAt: new Date(), ...(endReason ? { endReason } : {}) } },
    { new: false }
  ).lean();
  if (!before) return false;
  if (status === "completed" || (status === "abandoned" && PLAYING_STATUSES.includes(before.status))) {
    await countSessionTowardLeaderboard(before._id);
  }
  return true;
}

/** Ends a session and tells its player, with the reason. */
export async function endAndNotify(sessionId: Types.ObjectId | string, status: FinalStatus, reason: EndReason) {
  if (await finishSession(sessionId, status, {}, reason)) await broadcastSessionToPlayer(sessionId);
}

/**
 * Before an owner action that would disturb a game in progress (tests, layout or module changes): refuses
 * with GAME_IN_PROGRESS, so the owner app can ask, or with `force` ends the player's game first. The board
 * gets `end_game` before the owner's command, and handles them in that order.
 */
export async function clearBoardForOwner(device: Pick<DeviceDoc, "_id" | "macAddress">, force: boolean) {
  const live = await Session.findOne({ deviceId: device._id, isActive: true, status: { $in: PLAYING_STATUSES } }).lean();
  if (!live) return;
  if (!force) {
    throw new AppError(
      "A player is in a game on this arena right now. If you continue, their game ends.",
      409,
      "GAME_IN_PROGRESS"
    );
  }
  publishToDevice(device.macAddress, { type: "end_game", session_id: String(live._id), ts: Date.now() });
  await endAndNotify(live._id, "abandoned", "owner_ended");
}

/**
 * A board reporting (after connecting) which session it's holding, if any. Brings it and the backend back
 * in line:
 * - the backend's live session isn't on the board, and its game had started: that game is lost (the board
 *   restarted), so it ends and the player is told;
 * - the session hadn't started yet: the board is given it (and its route) again, and the player carries on;
 * - the board still has a session the backend already ended (e.g. while the board was offline): the board
 *   is told to drop it.
 */
export async function reconcileBoardSession(device: Pick<DeviceDoc, "_id" | "macAddress">, boardSessionId: string | null) {
  const live = await Session.findOne({ deviceId: device._id, isActive: true });
  const dropOnBoard = (id: string) => publishToDevice(device.macAddress, { type: "end_game", session_id: id, ts: Date.now() });

  if (!live) {
    if (boardSessionId) dropOnBoard(boardSessionId);
    return;
  }
  const liveId = String(live._id);
  if (boardSessionId === liveId) return;
  // Still waiting for the board to answer the start; that has its own timeout.
  if (live.status === "connecting") return;

  if (PLAYING_STATUSES.includes(live.status)) {
    if (boardSessionId) dropOnBoard(boardSessionId);
    await endAndNotify(live._id, "abandoned", "board_restarted");
    return;
  }

  // Connected but not started: hand the session (and route) back to the board.
  publishToDevice(device.macAddress, { type: "start_session", session_id: liveId, ts: Date.now() });
  if (live.pathId) {
    const path = await Path.findById(live.pathId).lean();
    // Its arena changed under it (peg boards moved or removed): the board isn't given it.
    const steps = path ? await stepsForArenaOrNull(path._id, device._id) : null;
    if (path && steps) publishToDevice(device.macAddress, { ...presetCommand({ ...path, path: steps }), session_id: liveId, ts: Date.now() });
  }
}

/** Holes a route needs, whether or not it was saved with a count. */
export const routeHoles = (path: { holeCount?: number; path: unknown[] }) =>
  typeof path.holeCount === "number" && path.holeCount > 0 ? path.holeCount : holesNeeded(path.path);

export function requireRouteFits(path: { holeCount?: number; path: unknown[] }, device: { holeCount?: number }) {
  const needed = routeHoles(path);
  const available = device.holeCount ?? 0;
  if (needed > available) {
    throw new AppError(
      `This route needs ${needed} holes, but the arena has ${available} active holes right now.`,
      409,
      "ROUTE_DOESNT_FIT"
    );
  }
}

export { PLAYING_STATUSES, PREGAME_STATUSES };

/**
 * Connects a player to a board: checks the board's QR secret, takes the board's lock, tells the board,
 * and waits for it to acknowledge. The lock is a unique index, so only one of two racing players wins.
 */
export async function startSession(userId: string, macAddress: string, deviceSecret?: string) {
  const device = await Device.findOne({ macAddress });
  if (!device) throw new AppError("Arena not found. Check the QR code.", 404, "DEVICE_NOT_FOUND");
  await verifyDeviceSecret(device._id, deviceSecret, env.REQUIRE_DEVICE_SECRET);

  const onBoard = await Session.findOne({ deviceId: device._id, isActive: true });
  if (onBoard) {
    if (String(onBoard.userId) === userId) return { session: onBoard, alreadyConnected: true };
    if (Date.now() - onBoard.updatedAt.getTime() < STALE_SESSION_MS) {
      throw new AppError("Someone is already playing on this arena.", 409, "DEVICE_BUSY");
    }
    await endAndNotify(onBoard._id, "abandoned", "stale");
  }

  // Fail now rather than after the 15 s wait for an answer that can't come.
  requireBoardOnline(device);
  // A module that isn't answering would leave part of every route unplayable.
  requireModulesOnline(device);

  // Scanning a new board moves the player off the one they were on.
  const elsewhere = await Session.findOne({ userId, isActive: true }).populate<{ deviceId: DeviceSummary }>(
    "deviceId",
    "macAddress"
  );
  if (elsewhere) {
    if (elsewhere.deviceId?.macAddress) {
      publishToDevice(elsewhere.deviceId.macAddress, { type: "end_game", session_id: String(elsewhere._id), ts: Date.now() });
    }
    await finishSession(elsewhere._id, "abandoned", {}, "replaced");
  }

  const coach = await isCoachOf(device.admin, userId);
  let session: SessionDoc;
  try {
    session = await Session.create({ userId, deviceId: device._id, control: "online", status: "connecting", coach });
  } catch (err) {
    if (isDuplicateKey(err)) throw new AppError("Someone is already playing on this arena.", 409, "DEVICE_BUSY");
    throw err;
  }

  const acknowledged = waitForSessionAck(String(session._id), device.macAddress, ACK_TIMEOUT_MS);
  if (!publishToDevice(device.macAddress, { type: "start_session", session_id: session._id, ts: Date.now() })) {
    await finishSession(session._id, "connection_failed", {}, "not_acknowledged");
    throw boardUnavailable();
  }

  if (!(await acknowledged)) {
    await finishSession(session._id, "connection_failed", {}, "not_acknowledged");
    throw new AppError("The arena didn't respond. Make sure it's switched on and online.", 504, "DEVICE_TIMEOUT");
  }

  // The board may already have moved the session on (e.g. to in_game); only step it forward from connecting.
  await Session.updateOne({ _id: session._id, status: "connecting" }, { $set: { status: "starting" } });
  await broadcastSessionToPlayer(session._id);
  return { session: await Session.findById(session._id), alreadyConnected: false };
}

/**
 * A coach stays on the board when a game ends (finished, timed out, or stopped with End game): a new session
 * starts at once on the same board with the same route loaded, ready to start again or to load another route.
 * The finished game is its own session, so results, history and leaderboards work as for anyone else.
 * Not after the player asked to disconnect, nor when the route no longer fits the board (then they stay
 * connected without a route). Returns the new session, or null if there isn't one.
 */
export async function continueAsCoach(endedId: Types.ObjectId | string) {
  const ended = await Session.findById(endedId).lean();
  if (!ended || ended.isActive || ended.leaveRequested) return null;
  const device = await Device.findById(ended.deviceId).select("macAddress admin isOnline holeCount").lean();
  if (!device?.isOnline) return null;
  // Checked now, not at connect time: the owner may have removed them since.
  if (!(await isCoachOf(device.admin, ended.userId))) return null;

  let path = ended.pathId ? await Path.findById(ended.pathId).lean() : null;
  if (path && routeHoles(path as any) > (device.holeCount ?? 0)) path = null;
  // Its arena changed under it (peg boards moved or removed): stay connected without it.
  const steps = path ? await stepsForArenaOrNull(path._id, device._id) : null;
  if (!steps) path = null;

  let session: SessionDoc;
  try {
    session = await Session.create({
      userId: ended.userId,
      deviceId: device._id,
      control: ended.control || "online",
      status: path ? "preset_loaded" : "starting",
      coach: true,
      ...(path ? { pathId: path._id } : {}),
    });
  } catch (err) {
    // The board or the player already has another live session.
    if (isDuplicateKey(err)) return null;
    throw err;
  }

  // The board answers start_session with session_ack and the route with preset_loaded; nothing waits for them.
  publishToDevice(device.macAddress, { type: "start_session", session_id: String(session._id), ts: Date.now() });
  if (path && steps) publishToDevice(device.macAddress, { ...presetCommand({ ...(path as any), path: steps }), session_id: String(session._id), ts: Date.now() });
  await broadcastSessionToPlayer(session._id);
  return session;
}

// ---------- History and leaderboards ----------

export const getAllSessionService = async (userId: Types.ObjectId | string, limit: number) => {
  const games = await Session.find({ userId, status: "completed" })
    .populate("pathId")
    .sort({ endedAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  return games;
};

/** Another player's recent games, for their profile. A route the viewer can't see shows as a label, without its steps. */
export const getGamesVisibleTo = async (viewerId: string, userId: Types.ObjectId | string, limit: number) => {
  const games = await getAllSessionService(userId, limit);
  return games.map((game) => {
    const path = game.pathId as unknown as { isPublic?: boolean; userId?: Types.ObjectId } | null | undefined;
    if (!path || path.isPublic || String(path.userId) === viewerId) return game;
    return { ...game, pathId: { name: "Private route" } };
  });
};

type LeaderboardParams = {
  page?: number;
  limit?: number;
};

export const getLeaderboardByTotalScore = async ({ page = 1, limit = 10 }: LeaderboardParams) => {
  const safePage = Math.max(1, Math.floor(page));
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const skip = (safePage - 1) * safeLimit;

  const pipeline: PipelineStage[] = [
    { $match: { status: "completed" } },
    {
      $group: {
        _id: "$userId",
        totalScore: { $sum: "$score" },
        gamesPlayed: { $sum: 1 },
        totalCorrect: { $sum: "$correct" },
        totalWrong: { $sum: "$wrong" },
        lastPlayedAt: { $max: "$endedAt" },
      },
    },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "user" } },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
    { $sort: { totalScore: -1, lastPlayedAt: -1 } },
    {
      $facet: {
        data: [{ $skip: skip }, { $limit: safeLimit }],
        totalCount: [{ $count: "count" }],
      },
    },
  ];

  const [result] = await Session.aggregate(pipeline);

  const total = result?.totalCount?.[0]?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));

  return {
    data: (result?.data ?? []).map((row: any, index: number) => ({
      userId: row._id,
      username: row.user?.firstName,
      totalScore: row.totalScore ?? 0,
      gamesPlayed: row.gamesPlayed ?? 0,
      totalCorrect: row.totalCorrect ?? 0,
      totalWrong: row.totalWrong ?? 0,
      lastPlayedAt: row.lastPlayedAt ?? null,
      rank: skip + index + 1,
    })),
    meta: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
      hasNext: safePage < totalPages,
      hasPrev: safePage > 1,
    },
  };
};

/**
 * One player's place in the games leaderboard (the same order as getLeaderboardByTotalScore), or null if they
 * haven't finished a game. Lets the app show where you stand when you're not on the page it has loaded.
 */
export const getLeaderboardRankOf = async (userId: string) => {
  if (!Types.ObjectId.isValid(userId)) return null;
  const id = new Types.ObjectId(userId);
  const [result] = await Session.aggregate([
    { $match: { status: "completed" } },
    {
      $group: {
        _id: "$userId",
        totalScore: { $sum: "$score" },
        gamesPlayed: { $sum: 1 },
        totalCorrect: { $sum: "$correct" },
        totalWrong: { $sum: "$wrong" },
        lastPlayedAt: { $max: "$endedAt" },
      },
    },
    { $sort: { totalScore: -1, lastPlayedAt: -1 } },
    { $group: { _id: null, ids: { $push: "$_id" }, rows: { $push: "$$ROOT" } } },
    { $project: { _id: 0, index: { $indexOfArray: ["$ids", id] }, rows: 1 } },
    { $project: { index: 1, row: { $cond: [{ $gte: ["$index", 0] }, { $arrayElemAt: ["$rows", "$index"] }, null] } } },
  ]);
  if (!result?.row) return null;
  const user = await UserModel.findById(id).select("firstName").lean();
  const row = result.row;
  return {
    userId: String(row._id),
    username: user?.firstName,
    totalScore: row.totalScore ?? 0,
    gamesPlayed: row.gamesPlayed ?? 0,
    totalCorrect: row.totalCorrect ?? 0,
    totalWrong: row.totalWrong ?? 0,
    lastPlayedAt: row.lastPlayedAt ?? null,
    rank: result.index + 1,
  };
};

export const getUserStatsService = async (userId: string) => {
  const empty = { gamesPlayed: 0, totalScore: 0, totalCorrect: 0, totalWrong: 0, bestScore: 0, lastPlayedAt: null };
  if (!Types.ObjectId.isValid(userId)) return empty;

  const [row] = await Session.aggregate([
    { $match: { userId: new Types.ObjectId(userId), status: "completed" } },
    {
      $group: {
        _id: "$userId",
        gamesPlayed: { $sum: 1 },
        totalScore: { $sum: "$score" },
        totalCorrect: { $sum: "$correct" },
        totalWrong: { $sum: "$wrong" },
        bestScore: { $max: "$score" },
        lastPlayedAt: { $max: "$endedAt" },
      },
    },
    { $project: { _id: 0, gamesPlayed: 1, totalScore: 1, totalCorrect: 1, totalWrong: 1, bestScore: 1, lastPlayedAt: 1 } },
  ]);

  return row || empty;
};

/** Completed runs of a path, best first. Other players' email addresses are never included. */
export const getSessionsByPathPaginated = async (pathId: Types.ObjectId, opts: { skip: number; limit: number }) => {
  return Session.find({ pathId, status: "completed" })
    .sort({ score: -1, time: 1 })
    .skip(opts.skip)
    .limit(opts.limit)
    .populate({ path: "userId", select: "firstName lastName" })
    .lean();
};

/** Counts the same runs getSessionsByPathPaginated lists, so page counts line up. */
export const countSessionsByPath = async (pathId: Types.ObjectId) => {
  return Session.countDocuments({ pathId, status: "completed" });
};

export { ACTIVE_STATUSES };

// ---------- Sweeper ----------

/** Offline for this long, a board's session ends (short Wi-Fi drops don't end a game). */
export const OFFLINE_GRACE_MS = 2 * 60 * 1000;
/** After the player ends a running game, the board has this long to report the final score. */
export const END_REPLY_MS = 10_000;
/** A start the board never answered, left behind (e.g. the backend restarted while waiting). */
const CONNECTING_MAX_MS = 60_000;

/**
 * Ends sessions that can't go on, and tells their players why. Runs every few seconds (see plugins/sweeper)
 * and works from what's stored, so nothing is lost if the backend restarts.
 */
export async function sweepSessions(now = Date.now()) {
  const live = await Session.find({ isActive: true })
    .select("_id status createdAt updatedAt endRequestedAt deviceId")
    .populate<{ deviceId: Pick<IDevice, "_id" | "isOnline" | "lastSeenAt"> | null }>("deviceId", "isOnline lastSeenAt")
    .lean();

  for (const session of live) {
    const device = session.deviceId;
    if (!device) {
      await endAndNotify(session._id, "abandoned", "board_removed");
    } else if (session.status === "connecting") {
      if (now - new Date(session.createdAt).getTime() > CONNECTING_MAX_MS) {
        await endAndNotify(session._id, "connection_failed", "not_acknowledged");
      }
    } else if (session.endRequestedAt && now - new Date(session.endRequestedAt).getTime() > END_REPLY_MS) {
      await endAndNotify(session._id, "abandoned", "board_no_response");
    } else if (!device.isOnline && now - new Date(device.lastSeenAt ?? 0).getTime() > OFFLINE_GRACE_MS) {
      await endAndNotify(session._id, "abandoned", "board_offline");
    } else if (now - new Date(session.updatedAt).getTime() > STALE_SESSION_MS) {
      await endAndNotify(session._id, "abandoned", "stale");
    }
  }
}
