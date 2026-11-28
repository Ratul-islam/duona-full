import { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../utils/AppError.js";
import { sendSuccess } from "../../utils/responses.js";
import { normalizeDeviceId } from "../../utils/schemas.js";
import { getPathById } from "../path/path.services.js";
import { getPathLeaderboard } from "../path/pathStatus.service.js";
import { Session } from "./sessions.model.js";
import { Path } from "../path/path.model.js";
import { publishToDevice } from "../mqtt/mqttClient.js";
import type { SessionStatus } from "./sessions.model.js";
import {
  PLAYING_STATUSES,
  PREGAME_STATUSES,
  broadcastSessionToPlayer,
  endAndNotify,
  findActiveSession,
  getAllSessionService,
  getLeaderboardByTotalScore,
  getLeaderboardRankOf,
  presetCommand,
  requireActiveSession,
  requireBoardOnline,
  requireRouteFits,
  sendBoardCommand,
  sendGameCommand,
  startSession,
} from "./sessions.services.js";
import { getModulesForDevice, requireModulesOnline, sensorsOf } from "../device/devices.service.js";
import { stepsForArena } from "../path/routeLayout.service.js";

// Errors are thrown as AppError and formatted by the global error handler.
// Game commands never take a board from the request: they act on the caller's own live session.

export type StartRoute = { Body: { deviceId: string; deviceSecret?: string } };
export type LoadPathRoute = { Body: { pathId: string } };
export type HistoryRoute = { Querystring: { limit?: number } };
export type LeaderboardRoute = { Querystring: { page?: number; limit?: number; type?: string; fitsHoles?: number; grade?: number } };

export async function startGameSession(request: FastifyRequest<StartRoute>, reply: FastifyReply) {
  const { deviceId, deviceSecret } = request.body;
  const { session, alreadyConnected } = await startSession(request.user.id, normalizeDeviceId(deviceId), deviceSecret);
  return sendSuccess(reply, { message: alreadyConnected ? "already connected" : "connected", data: { session } });
}

export async function getUserActiveSession(request: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, { data: await findActiveSession(request.user.id) });
}

/** Refuses a game command the session's current state doesn't allow, with a reason the player can act on. */
function requireStatus(status: SessionStatus, allowed: SessionStatus[], action: string) {
  if (allowed.includes(status)) return;
  if (status === "connecting") throw new AppError("Still connecting to the arena. Try again in a moment.", 409, "SESSION_CONNECTING");
  if (PLAYING_STATUSES.includes(status) && !allowed.some((s) => PLAYING_STATUSES.includes(s))) {
    throw new AppError(`A game is already running. End it before you ${action}.`, 409, "GAME_IN_PROGRESS");
  }
  throw new AppError(`There's no game running to ${action}.`, 409, "GAME_NOT_RUNNING");
}

export async function loadPath(request: FastifyRequest<LoadPathRoute>, reply: FastifyReply) {
  const userId = request.user.id;
  const session = await requireActiveSession(userId);

  const path = await getPathById(request.body.pathId);
  const isMine = path && String((path.userId as any)?._id ?? path.userId) === userId;
  if (!path || (!path.isPublic && !isMine)) throw new AppError("Route not found", 404, "PATH_NOT_FOUND");
  if (session.control === "manual") throw new AppError("The arena is in manual mode.", 409, "DEVICE_MANUAL_MODE");
  // Swapping the route mid-game would leave the board lighting holes from the old one.
  requireStatus(session.status, PREGAME_STATUSES, "load another route");
  requireBoardOnline(session.deviceId);
  requireModulesOnline(session.deviceId);
  requireRouteFits(path as any, session.deviceId);
  // On its own arena: its peg boards must still be where they were (steps renumbered if boards were added).
  const steps = await stepsForArena(path._id, session.deviceId._id);

  sendGameCommand(session.deviceId.macAddress, session._id, presetCommand({ name: path.name, path: steps }));

  await Session.updateOne({ _id: session._id, isActive: true }, { $set: { pathId: path._id, status: "preset_loaded" } });
  await broadcastSessionToPlayer(session._id);
  return sendSuccess(reply, { message: "path sent" });
}

export async function startGame(request: FastifyRequest, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  requireStatus(session.status, PREGAME_STATUSES, "start a new one");
  requireBoardOnline(session.deviceId);
  requireModulesOnline(session.deviceId);
  // The owner may have switched off or remapped a module since the route was loaded.
  if (session.pathId) {
    const path = await Path.findById(session.pathId._id).select("path holeCount").lean();
    if (path) {
      requireRouteFits(path as any, session.deviceId);
      await stepsForArena(path._id, session.deviceId._id);
    }
  }
  sendGameCommand(session.deviceId.macAddress, session._id, { type: "start_game" });
  return sendSuccess(reply, { message: "start game" });
}

export async function pauseGame(request: FastifyRequest, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  requireStatus(session.status, ["in_game"], "pause");
  requireBoardOnline(session.deviceId);
  sendGameCommand(session.deviceId.macAddress, session._id, { type: "pause_game" });
  return sendSuccess(reply, { message: "pause game" });
}

export async function resumeGame(request: FastifyRequest, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  requireStatus(session.status, ["paused"], "resume");
  requireBoardOnline(session.deviceId);
  requireModulesOnline(session.deviceId);
  sendGameCommand(session.deviceId.macAddress, session._id, { type: "resume_game" });
  return sendSuccess(reply, { message: "Resume game" });
}

/**
 * Ends the player's session. A running game is ended by the board, which replies with the final score
 * (`session_end`); if it doesn't within a few seconds, the sweeper ends it without one. Before the game has
 * started, or when the board is offline and can't reply, the session ends here and now.
 */
export async function endGame(request: FastifyRequest, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  const board = session.deviceId;

  if (!board.isOnline || !PLAYING_STATUSES.includes(session.status)) {
    // Best effort, so the board doesn't keep holding a session nobody has.
    publishToDevice(board.macAddress, { type: "end_game", session_id: String(session._id), ts: Date.now() });
    await endAndNotify(session._id, "abandoned", "ended_by_player");
    return sendSuccess(reply, { message: board.isOnline ? "Game ended" : "Game ended (the arena is offline)" });
  }

  sendGameCommand(board.macAddress, session._id, { type: "end_game" });
  await Session.updateOne({ _id: session._id, isActive: true }, { $set: { endRequestedAt: new Date() } });
  return sendSuccess(reply, { message: "End game" });
}

/**
 * Leaves the board, game or not. The same as ending the game, except that a coach isn't reconnected afterwards
 * (for everyone else, ending a game already disconnects).
 */
export async function disconnect(request: FastifyRequest, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  await Session.updateOne({ _id: session._id, isActive: true }, { $set: { leaveRequested: true } });
  return endGame(request, reply);
}

export async function getAllCompletedSession(request: FastifyRequest<HistoryRoute>, reply: FastifyReply) {
  const data = await getAllSessionService(request.user.id, request.query.limit ?? 20);
  return sendSuccess(reply, { data });
}

export async function leaderboardController(request: FastifyRequest<LeaderboardRoute>, reply: FastifyReply) {
  const { page = 1, limit = 10, type = "games", fitsHoles, grade } = request.query;
  if (type.toLowerCase() === "games") {
    // `me`: the signed-in player's own row (null before their first finished game), wherever they rank.
    const [result, me] = await Promise.all([getLeaderboardByTotalScore({ page, limit }), getLeaderboardRankOf(request.user.id)]);
    return sendSuccess(reply, { data: { ...result, me } });
  }
  return sendSuccess(reply, { data: await getPathLeaderboard({ page, limit, fitsHoles, grade }) });
}

export type IdentifyHoleRoute = { Body: { hole: number } };

/**
 * Blinks one hole on the board you're connected to, so you can see which one you're adding to a route. `hole`
 * is the route's hole number (from 0): counted across the board's active modules in module order, then by
 * hole number, as routes count them. Not while a game is running (the board is lighting the route then).
 */
export async function identifyRouteHole(request: FastifyRequest<IdentifyHoleRoute>, reply: FastifyReply) {
  const session = await requireActiveSession(request.user.id);
  requireStatus(session.status, ["connecting", ...PREGAME_STATUSES], "light a hole");
  requireBoardOnline(session.deviceId);

  const modules = await getModulesForDevice(session.deviceId._id as any);
  const holes = modules
    .filter((m) => m.isActive !== false)
    .flatMap((m) => sensorsOf(m.holePositions).map((index) => ({ hardwareId: m.hardwareId, index })));
  const target = holes[request.body.hole];
  if (!target) throw new AppError("This arena has no such hole.", 404, "HOLE_NOT_FOUND");

  sendBoardCommand(session.deviceId.macAddress, { type: "identifyHole", hardwareId: target.hardwareId, index: target.index });
  return sendSuccess(reply, { message: "Hole lit" });
}
