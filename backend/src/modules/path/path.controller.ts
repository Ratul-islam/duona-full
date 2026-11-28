import { FastifyReply, FastifyRequest } from "fastify";
import { createPath, deletePathService, getAllPath, getPathById, updatePathService, type PathStep } from "./path.services.js";
import { sendSuccess } from "../../utils/responses.js";
import { AppError } from "../../utils/AppError.js";
import { countSessionsByPath, getSessionsByPathPaginated } from "../session/sessions.services.js";
import { getDeviceByMacAddress, getModulesForDevice, toPlayerModule } from "../device/devices.service.js";
import { Device } from "../device/devices.model.js";
import { Session } from "../session/sessions.model.js";
import { ratePath, ratingFor, ratingSummary, unratePath } from "./pathRating.service.js";
import { getCreatorHistory, getMyPrivateProgress, getPathHistory } from "./pathHistory.service.js";
import { layoutForPlayers, playabilityOnOwnArenas } from "./routeLayout.service.js";
import { Path } from "./path.model.js";

// Errors are thrown as AppError and formatted by the global error handler.

export type CreatePathRoute = {
  Body: { name: string; path: PathStep[]; macAddress?: string; deviceId?: string; isPublic?: boolean; difficulty?: number };
};
export type UpdatePathRoute = { Body: { pathId: string; name?: string; path?: PathStep[]; isPublic?: boolean; difficulty?: number } };
export type PathIdBodyRoute = { Body: { pathId: string } };
export type PathDetailsRoute = { Params: { pathId: string }; Querystring: { page?: number; limit?: number } };
export type ListPathsRoute = { Querystring: { page?: number; limit?: number; fitsHoles?: number } };
export type RatePathRoute = { Params: { pathId: string }; Body: { stars?: number; difficulty?: number } };
export type PathIdParamsRoute = { Params: { pathId: string } };
export type PathHistoryRoute = { Params: { pathId: string }; Querystring: { page?: number; limit?: number; playerId?: string } };
export type CreatorHistoryRoute = { Querystring: { page?: number; limit?: number; playerId?: string; pathId?: string } };

const pathNotFound = () => new AppError("No such path exists", 404, "PATH_NOT_FOUND");

export const savePath = async (request: FastifyRequest<CreatePathRoute>, reply: FastifyReply) => {
  const { name, path, macAddress, deviceId, isPublic, difficulty } = request.body;

  // A route is made for a board you've played on (the one you're connected to, or one from before), or any board
  // its owner lets players find (the board search, by id). Routes can be made away from the board, even offline
  // and uploaded later. Unknown boards get the same answer, so ids can't be probed here.
  const device = macAddress
    ? await getDeviceByMacAddress(macAddress)
    : deviceId
      ? await Device.findById(deviceId).select("_id isListed")
      : null;
  const allowed =
    device &&
    (device.isListed !== false || (await Session.exists({ deviceId: device._id, userId: request.user.id })));
  if (!device || !allowed) throw new AppError("This arena isn't available for routes.", 404, "DEVICE_NOT_FOUND");

  const created = await createPath(request.user.id, device._id, name.trim(), path, isPublic, difficulty);
  return sendSuccess(reply, { statusCode: 201, message: "path created successfully", data: created });
};

/**
 * A path and its best runs. Other players only see public paths. The owner of the path also gets the
 * board it was made for (`macAddress`), which the route editor needs.
 */
export const getPathDetails = async (request: FastifyRequest<PathDetailsRoute>, reply: FastifyReply) => {
  const userId = request.user.id;
  const page = request.query.page ?? 1;
  const limit = request.query.limit ?? 10;
  const skip = (page - 1) * limit;

  const path = await getPathById(request.params.pathId);
  if (!path) throw pathNotFound();

  const isMine = String((path.userId as any)?._id ?? path.userId) === String(userId);
  if (!path.isPublic && !isMine) throw pathNotFound();

  // The board's MAC only for a board the author has played on (a board found in the search stays anonymous).
  const [matches, total, device, rating, playability] = await Promise.all([
    getSessionsByPathPaginated(path._id, { skip, limit }),
    countSessionsByPath(path._id),
    isMine && (await Session.exists({ deviceId: path.deviceId, userId }))
      ? Device.findById(path.deviceId).select("macAddress").lean()
      : null,
    ratingFor(path as any, userId),
    // Whether it still lines up with its arena (peg boards moved or removed since it was made).
    playabilityOnOwnArenas([path._id]),
  ]);
  const playable = playability.get(String(path._id));

  const totalPages = Math.ceil(total / limit);
  return sendSuccess(reply, {
    data: {
      path: {
        ...path.toObject(),
        ...(isMine ? { macAddress: device?.macAddress } : {}),
        playable: playable?.playable ?? true,
        unplayableReason: playable?.reason ?? null,
      },
      rating: { ...ratingSummary(path), ...rating, isMine },
      matches,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
    },
  });
};

/**
 * The layout of the board a route was made on, as it was when the route was saved, so the app can draw the
 * route. Anyone who can see the route may see it; the board's id (MAC address) is not included.
 */
export const getPathBoard = async (request: FastifyRequest<PathDetailsRoute>, reply: FastifyReply) => {
  const path = await getPathById(request.params.pathId);
  if (!path) throw pathNotFound();
  const isMine = String((path.userId as any)?._id ?? path.userId) === String(request.user.id);
  if (!path.isPublic && !isMine) throw pathNotFound();

  // The layout it was made on (so it's drawn as made, even after the arena was rearranged); routes from before
  // layouts were kept get the arena as it is now.
  const saved = await Path.findById(path._id).select("+layout").lean<{ layout?: unknown[] }>();
  if (saved?.layout?.length) return sendSuccess(reply, { data: layoutForPlayers(saved.layout) });
  const modules = await getModulesForDevice(path.deviceId as any);
  return sendSuccess(reply, { data: modules.map(toPlayerModule) });
};

export const getPath = async (request: FastifyRequest<ListPathsRoute>, reply: FastifyReply) => {
  const { page, limit, fitsHoles } = request.query;
  const result = await getAllPath(request.user.id, { page, limit, fitsHoles });

  return sendSuccess(reply, {
    message: "paths fetched successfully",
    data: { list: result.data, meta: result.meta },
  });
};

export const deletePath = async (request: FastifyRequest<PathIdBodyRoute>, reply: FastifyReply) => {
  const deleted = await deletePathService(request.user.id, request.body.pathId);
  if (!deleted) throw pathNotFound();
  return sendSuccess(reply, { message: "path deleted successfully" });
};

export const updatePath = async (request: FastifyRequest<UpdatePathRoute>, reply: FastifyReply) => {
  const { pathId, name, path, isPublic, difficulty } = request.body;

  const $set: { name?: string; path?: PathStep[]; isPublic?: boolean; difficulty?: number } = {};
  if (typeof name === "string") {
    const trimmed = name.trim();
    if (!trimmed) throw new AppError("Name cannot be empty", 400, "VALIDATION_ERROR");
    $set.name = trimmed;
  }
  if (path) $set.path = path;
  if (typeof isPublic === "boolean") $set.isPublic = isPublic;
  if (typeof difficulty === "number") $set.difficulty = difficulty;
  if (Object.keys($set).length === 0) throw new AppError("No valid fields to update", 400, "VALIDATION_ERROR");

  const updated = await updatePathService(request.user.id, pathId, { $set });
  if (!updated) throw pathNotFound();

  return sendSuccess(reply, { message: "path updated successfully", data: updated });
};

/**
 * Rates a public route 1-5 stars and/or grades its difficulty 1-5 (or changes either). Players must have played
 * it; creators can't rate their own.
 */
export const ratePathHandler = async (request: FastifyRequest<RatePathRoute>, reply: FastifyReply) => {
  const { stars, difficulty } = request.body;
  const { path, mine } = await ratePath(request.params.pathId, request.user.id, { stars, difficulty });
  return sendSuccess(reply, {
    message: "Rating saved",
    data: { ...ratingSummary(path), myRating: mine.stars, myDifficulty: mine.difficulty, canRate: true },
  });
};

/** Takes back the player's stars (their difficulty grade, if any, stays). */
export const unratePathHandler = async (request: FastifyRequest<PathIdParamsRoute>, reply: FastifyReply) => {
  const { path, mine } = await unratePath(request.params.pathId, request.user.id);
  return sendSuccess(reply, {
    message: "Rating removed",
    data: { ...ratingSummary(path), myRating: null, myDifficulty: mine.difficulty, canRate: true },
  });
};

/** Everyone's attempts at one of your routes (private ones too), with a summary per player. Creator only. */
export const getPathHistoryHandler = async (request: FastifyRequest<PathHistoryRoute>, reply: FastifyReply) => {
  const history = await getPathHistory(request.user.id, request.params.pathId, request.query);
  if (!history) throw pathNotFound();
  return sendSuccess(reply, { data: history });
};

/** Your own games on each of your private routes: how many, best and latest scores, and the trend. */
export const getMyProgressHandler = async (request: FastifyRequest, reply: FastifyReply) => {
  return sendSuccess(reply, { data: await getMyPrivateProgress(request.user.id) });
};

/** Attempts across all the routes you created, newest first. */
export const getCreatorHistoryHandler = async (request: FastifyRequest<CreatorHistoryRoute>, reply: FastifyReply) => {
  return sendSuccess(reply, { data: await getCreatorHistory(request.user.id, request.query) });
};
