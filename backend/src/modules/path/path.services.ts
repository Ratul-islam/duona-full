import mongoose, { Types } from "mongoose"
import { Path, effectiveGrade, holesNeeded } from "./path.model.js"
import { Session } from "../session/sessions.model.js"
import { AppError } from "../../utils/AppError.js"
import { anchorRoute, playabilityOnOwnArenas, reanchorRoute } from "./routeLayout.service.js"

export type PathStep = [number, 0 | 1]

export const createPath = async (
  userId: string,
  deviceId: Types.ObjectId,
  name: string,
  path: PathStep[],
  isPublic?: boolean,
  difficulty?: number
) => {
  const { anchors, layout } = await anchorRoute(deviceId, path)
  const created = await Path.create({
    userId,
    deviceId,
    name,
    path,
    holeCount: holesNeeded(path),
    ...(anchors.length ? { anchors } : {}),
    layout,
    isPublic,
    ...(isPublic ? { publishedAt: new Date() } : {}),
    ...(difficulty ? { difficulty, grade: effectiveGrade(difficulty) } : {}),
  })
  // Anchors stay on the server (they name the arena's hardware).
  const plain = created.toObject() as Record<string, unknown>
  delete plain.anchors
  delete plain.layout
  return plain
}

type GetAllPathOptions = {
  page?: number;
  limit?: number;
  /** Only routes a board with this many active holes can play. */
  fitsHoles?: number;
};

export const getAllPath = async (userId: string, options: GetAllPathOptions = {}) => {
  const page = Math.max(1, Number(options.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
  const skip = (page - 1) * limit;

  const query: Record<string, any> = { userId };

  if (options.fitsHoles !== undefined) {
    query.holeCount = { $lte: options.fitsHoles };
  }

  const [data, total, publicTotal] = await Promise.all([
    Path.find(query)
      .sort({ createdAt: -1 })
      .populate("deviceId", "macAddress name")
      .skip(skip)
      .limit(limit)
      .lean(),
    Path.countDocuments(query),
    // How many of them are public (the My Routes summary).
    Path.countDocuments({ ...query, isPublic: true }),
  ]);

  // A board's MAC only for boards the player has played on: boards found in the board search stay anonymous.
  const [playedIds, playability] = await Promise.all([
    Session.distinct("deviceId", { userId }),
    // Whether each route still lines up with its arena (peg boards moved or removed since it was made).
    playabilityOnOwnArenas(data.map((row) => row._id)),
  ]);
  const played = new Set(playedIds.map(String));
  for (const row of data as any[]) {
    const p = playability.get(String(row._id));
    row.playable = p?.playable ?? true;
    row.unplayableReason = p?.reason ?? null;
    if (row.deviceId && typeof row.deviceId === "object" && !played.has(String(row.deviceId._id))) {
      row.deviceId = { _id: row.deviceId._id, name: row.deviceId.name };
    }
  }

  return {
    data,
    meta: {
      page,
      limit,
      total,
      publicTotal,
      hasMore: skip + data.length < total,
    },
  };
};

export const getPathById = async (id: string) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return null
  return Path.findById(id).populate({ path: "userId", select: "firstName lastName _id" })
}

export const getPathAllByUserId = async (id: string, sameUser?: boolean) => {
  return sameUser ? Path.find({ userId: id }) : Path.find({ userId: id, isPublic: true })
}

export const deletePathService = async (userId: string, pathId: string) => {
  if (!mongoose.Types.ObjectId.isValid(pathId)) return null
  return Path.findOneAndDelete({ userId, _id: pathId })
}

type UpdatePathOps = {
  $set?: {
    name?: string;
    path?: PathStep[];
    isPublic?: boolean;
    difficulty?: number;
  };
};

export const updatePathService = async (userId: string, pathId: string, ops: UpdatePathOps) => {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  if (!mongoose.Types.ObjectId.isValid(pathId)) return null;

  const hasSet = ops.$set && Object.keys(ops.$set).length > 0;
  if (!hasSet) return null;

  const $set: Record<string, unknown> = { ...ops.$set };
  if (ops.$set?.path) {
    $set.holeCount = holesNeeded(ops.$set.path);
    // New steps: anchored on the layout the route was made on (the one the editor shows).
    const route = await Path.findOne({ _id: pathId, userId }).select("deviceId +layout").lean<{ deviceId?: unknown; layout?: unknown[] }>();
    if (route?.deviceId) Object.assign($set, await reanchorRoute(route as { deviceId: unknown; layout?: unknown[] }, ops.$set.path));
  }

  const filter: Record<string, unknown> = {
    _id: new mongoose.Types.ObjectId(pathId),
    userId: new mongoose.Types.ObjectId(userId),
  };
  if (ops.$set?.isPublic === false) {
    // Public is for good: players have rated and played it. A route that's already private stays as it is.
    const current = await Path.findOne(filter).select("isPublic").lean();
    if (current?.isPublic) throw new AppError("A public route can't be made private again.", 409, "PATH_ALREADY_PUBLIC");
  }

  let updated = await Path.findOneAndUpdate(filter, { $set }, { new: true }).lean();
  // The creator's grade changed: so may the one shown (unless enough players have graded it).
  if (updated && ops.$set?.difficulty !== undefined) {
    const grade = effectiveGrade(updated.difficulty, updated.communityDifficulty, updated.difficultyVotes);
    if (grade !== updated.grade) updated = await Path.findByIdAndUpdate(updated._id, { $set: { grade } }, { new: true }).lean();
  }
  // The first time it goes public.
  if (updated?.isPublic && !updated.publishedAt) {
    return Path.findByIdAndUpdate(updated._id, { $set: { publishedAt: new Date() } }, { new: true }).lean();
  }
  return updated;
};
