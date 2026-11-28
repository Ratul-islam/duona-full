import { Types } from "mongoose";
import { Session } from "../session/sessions.model.js";
import { PathStats } from "./pathStatus.model.js";
import { PipelineStage } from "mongoose";
import { refreshPathStanding } from "./pathRating.service.js";


/**
 * Adds a finished session (completed or abandoned) to its path's play counts, once. The conditional update
 * makes it idempotent, so no transaction (and no replica set) is needed.
 */
export async function countSessionTowardLeaderboard(sessionId: Types.ObjectId | string) {
  const s = await Session.findOneAndUpdate(
    {
      _id: sessionId,
      pathId: { $exists: true, $ne: null },
      status: { $in: ["completed", "abandoned"] },
      countedInLeaderboard: { $ne: true },
    },
    { $set: { countedInLeaderboard: true } },
    { new: true }
  ).lean();
  if (!s) return;

  const inc: Record<string, number> = { plays: 1 };
  if (s.status === "completed") inc.completed = 1;
  if (s.status === "abandoned") inc.abandoned = 1;

  await PathStats.updateOne(
    { pathId: s.pathId },
    { $inc: inc, $set: { lastPlayedAt: new Date() } },
    { upsert: true }
  );
  // A completion can make the route verified (ascents count toward it).
  if (s.status === "completed" && s.pathId) await refreshPathStanding(s.pathId);
}


type LeaderboardParams = {
  page?: number;
  limit?: number;
  type?: string;
  fitsHoles?: number;
  /** Only routes graded this difficulty (1-5). */
  grade?: number;
};

export const getPathLeaderboard = async ({
  page = 1,
  limit = 10,
  fitsHoles,
  grade,
}: LeaderboardParams) => {


  const safePage = Math.max(1, Math.floor(page));
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const skip = (safePage - 1) * safeLimit;

  const [result] = await PathStats.aggregate([
    {
      $match: {
        pathId: { $ne: null },
      },
    },
    {
      $lookup: {
        from: "paths",
        localField: "pathId",
        foreignField: "_id",
        as: "path",
      },
    },
    {
      $unwind: "$path",
    },
    // Never sent to the apps (they name the arena's hardware).
    { $project: { "path.anchors": 0, "path.layout": 0 } },
    {
      $match: {
        "path.isPublic": true,
        ...(fitsHoles !== undefined ? { "path.holeCount": { $lte: fitsHoles } } : {}),
        ...(grade !== undefined ? { "path.grade": grade } : {}),
      },
    },
    {
      $sort: {
        plays: -1,
        lastPlayedAt: -1,
      },
    },
    {
      $facet: {
        data: [{ $skip: skip }, { $limit: safeLimit }],
        totalCount: [{ $count: "count" }],
      },
    },
  ]);
  const total = result?.totalCount?.[0]?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));

  return {
    data: (result?.data ?? []).map((row: any, index: number) => ({
      pathId: row.path,
      plays: row.plays ?? 0,
      completed: row.completed ?? 0,
      abandoned: row.abandoned ?? 0,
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