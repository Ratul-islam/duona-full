import mongoose, { Types } from "mongoose";
import { AppError } from "../../utils/AppError.js";
import { Session } from "../session/sessions.model.js";
import { Path, effectiveGrade } from "./path.model.js";
import { PathRating } from "./pathRating.model.js";

/**
 * When a public route counts as "verified": heavily repeated (completed by many different players) and
 * highly rated by enough of them. Re-checked whenever it's completed or rated, so it can also be lost.
 */
export const VERIFIED = { minAscents: 10, minRatings: 5, minAvg: 4 } as const;

const asId = (id: Types.ObjectId | string) => new mongoose.Types.ObjectId(String(id));
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Recounts a route's ratings, difficulty grades and ascents, whether it's verified, and the grade it shows. */
export async function refreshPathStanding(pathId: Types.ObjectId | string) {
  const id = asId(pathId);
  const [[ratings], [grades], ascentPlayers] = await Promise.all([
    PathRating.aggregate<{ avg: number; count: number }>([
      { $match: { pathId: id, stars: { $gte: 1 } } },
      { $group: { _id: null, avg: { $avg: "$stars" }, count: { $sum: 1 } } },
    ]),
    PathRating.aggregate<{ avg: number; count: number }>([
      { $match: { pathId: id, difficulty: { $gte: 1 } } },
      { $group: { _id: null, avg: { $avg: "$difficulty" }, count: { $sum: 1 } } },
    ]),
    Session.distinct("userId", { pathId: id, status: "completed" }),
  ]);
  const ratingAvg = ratings ? round1(ratings.avg) : 0;
  const ratingCount = ratings?.count ?? 0;
  const communityDifficulty = grades ? round1(grades.avg) : 0;
  const difficultyVotes = grades?.count ?? 0;
  const ascentCount = ascentPlayers.length;

  const path = await Path.findById(id).select("isPublic difficulty").lean();
  if (!path) return null;
  const verified =
    !!path.isPublic && ascentCount >= VERIFIED.minAscents && ratingCount >= VERIFIED.minRatings && ratingAvg >= VERIFIED.minAvg;
  const grade = effectiveGrade(path.difficulty, communityDifficulty, difficultyVotes);

  return Path.findByIdAndUpdate(
    id,
    {
      $set: { ratingAvg, ratingCount, ascentCount, verified, communityDifficulty, difficultyVotes, ...(grade ? { grade } : {}) },
      ...(grade ? {} : { $unset: { grade: 1 } }),
    },
    { new: true }
  ).lean();
}

/** Whether this player has played the route (a game that got under way, finished or not). */
const hasPlayed = (pathId: Types.ObjectId, userId: string) =>
  Session.exists({ pathId, userId, countedInLeaderboard: true });

/**
 * What a player sees about a route's rating: the totals, their own stars, and whether they may rate it.
 * Only public routes are rated, by players who've played them, and not by the route's creator.
 */
export async function ratingFor(path: { _id: Types.ObjectId; isPublic?: boolean; userId: unknown }, userId: string) {
  const isMine = String((path.userId as any)?._id ?? path.userId) === String(userId);
  const [mine, played] = await Promise.all([
    PathRating.findOne({ pathId: path._id, userId }).select("stars difficulty").lean(),
    isMine || !path.isPublic ? null : hasPlayed(path._id, userId),
  ]);
  return {
    myRating: mine?.stars ?? null,
    myDifficulty: mine?.difficulty ?? null,
    canRate: !!path.isPublic && !isMine && !!played,
  };
}

async function rateablePath(pathId: string, userId: string) {
  const path = mongoose.Types.ObjectId.isValid(pathId) ? await Path.findById(pathId).select("isPublic userId").lean() : null;
  const isMine = path && String(path.userId) === String(userId);
  if (!path || (!path.isPublic && !isMine)) throw new AppError("No such path exists", 404, "PATH_NOT_FOUND");
  if (!path.isPublic) throw new AppError("Only public routes can be rated.", 409, "PATH_NOT_PUBLIC");
  if (isMine) throw new AppError("You can't rate your own route.", 403, "OWN_PATH");
  return path;
}

type MyTake = { stars: number | null; difficulty: number | null };

/** Sets (or changes) a player's stars and/or difficulty grade for a route. */
export async function ratePath(pathId: string, userId: string, input: { stars?: number; difficulty?: number }) {
  const $set: { stars?: number; difficulty?: number } = {};
  if (input.stars !== undefined) $set.stars = input.stars;
  if (input.difficulty !== undefined) $set.difficulty = input.difficulty;
  if (!Object.keys($set).length) throw new AppError("Give stars or a difficulty.", 400, "VALIDATION_ERROR");

  const path = await rateablePath(pathId, userId);
  if (!(await hasPlayed(path._id, userId))) {
    throw new AppError("Play this route before rating it.", 403, "NOT_PLAYED");
  }
  const mine = await PathRating.findOneAndUpdate({ pathId: path._id, userId }, { $set }, { upsert: true, new: true }).lean();
  return { path: await refreshPathStanding(path._id), mine: { stars: mine?.stars ?? null, difficulty: mine?.difficulty ?? null } as MyTake };
}

/** Takes back a player's stars; their difficulty grade stays (the whole rating goes if there's none). */
export async function unratePath(pathId: string, userId: string) {
  const path = await rateablePath(pathId, userId);
  const mine = await PathRating.findOneAndUpdate({ pathId: path._id, userId }, { $unset: { stars: 1 } }, { new: true }).lean();
  if (mine && !mine.difficulty) await PathRating.deleteOne({ _id: mine._id });
  return { path: await refreshPathStanding(path._id), mine: { stars: null, difficulty: mine?.difficulty ?? null } as MyTake };
}

/** The rating fields the app shows with a route. */
export const ratingSummary = (path: any) => ({
  ratingAvg: path?.ratingAvg ?? 0,
  ratingCount: path?.ratingCount ?? 0,
  ascentCount: path?.ascentCount ?? 0,
  verified: !!path?.verified,
  difficulty: path?.difficulty ?? null,
  communityDifficulty: path?.communityDifficulty ?? 0,
  difficultyVotes: path?.difficultyVotes ?? 0,
  grade: path?.grade ?? null,
});
