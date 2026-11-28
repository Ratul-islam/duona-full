import mongoose, { Types } from "mongoose";
import { Session } from "../session/sessions.model.js";
import { Path } from "./path.model.js";

/**
 * Every attempt at the routes a player created, private ones included, so a coach can follow each student's
 * progress: who played, when, for how long, and how it went. An attempt is a game that got under way
 * (finished or abandoned part way); connecting without starting isn't one. Only the creator sees this.
 */

type Page = { page?: number; limit?: number };

const pageOf = ({ page, limit }: Page) => {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const l = Math.min(50, Math.max(1, Math.floor(Number(limit) || 20)));
  return { page: p, limit: l, skip: (p - 1) * l };
};

const toAttempt = (s: any) => ({
  _id: s._id,
  player: s.userId ? { _id: s.userId._id, firstName: s.userId.firstName, lastName: s.userId.lastName } : null,
  path: s.pathId && typeof s.pathId === "object" && "name" in s.pathId ? { _id: s.pathId._id, name: s.pathId.name, isPublic: !!s.pathId.isPublic } : undefined,
  status: s.status,
  completed: s.status === "completed",
  endReason: s.endReason ?? null,
  score: s.score ?? 0,
  correct: s.correct ?? 0,
  wrong: s.wrong ?? 0,
  // The board's own game time, for finished games.
  time: s.time ?? null,
  // Wall-clock time from start to end, for every attempt (finished or not).
  durationMs: s.endedAt && s.startedAt ? Math.max(0, new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) : null,
  startedAt: s.startedAt,
  endedAt: s.endedAt ?? null,
});

async function attemptsPage(match: Record<string, unknown>, paging: Page, withPath: boolean) {
  const { page, limit, skip } = pageOf(paging);
  let query = Session.find(match)
    .sort({ startedAt: -1 })
    .skip(skip)
    .limit(limit)
    .populate({ path: "userId", select: "firstName lastName" });
  if (withPath) query = query.populate({ path: "pathId", select: "name isPublic" });
  const [rows, total] = await Promise.all([query.lean(), Session.countDocuments(match)]);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    attempts: rows.map(toAttempt),
    meta: { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
  };
}

/** Per player: attempts, completions, best score, best (lowest) time, first and last play. */
async function playerSummaries(pathId: Types.ObjectId) {
  const rows = await Session.aggregate([
    { $match: { pathId, countedInLeaderboard: true } },
    {
      $group: {
        _id: "$userId",
        attempts: { $sum: 1 },
        completions: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
        bestScore: { $max: { $cond: [{ $eq: ["$status", "completed"] }, "$score", null] } },
        bestTime: { $min: { $cond: [{ $and: [{ $eq: ["$status", "completed"] }, { $gt: ["$time", 0] }] }, "$time", null] } },
        firstPlayedAt: { $min: "$startedAt" },
        lastPlayedAt: { $max: "$startedAt" },
      },
    },
    { $sort: { lastPlayedAt: -1 } },
    { $limit: 200 },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "user" } },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
  ]);
  return rows.map((r) => ({
    player: { _id: r._id, firstName: r.user?.firstName ?? null, lastName: r.user?.lastName ?? null },
    attempts: r.attempts,
    completions: r.completions,
    bestScore: r.bestScore ?? null,
    bestTime: r.bestTime ?? null,
    firstPlayedAt: r.firstPlayedAt,
    lastPlayedAt: r.lastPlayedAt,
  }));
}

const validId = (id?: string) => (id && mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null);

/** One of the creator's routes: its players and their attempts (optionally one player's). Null if it isn't theirs. */
export async function getPathHistory(creatorId: string, pathId: string, opts: Page & { playerId?: string }) {
  const id = validId(pathId);
  const path = id ? await Path.findOne({ _id: id, userId: creatorId }).select("name isPublic createdAt").lean() : null;
  if (!path) return null;

  const match: Record<string, unknown> = { pathId: path._id, countedInLeaderboard: true };
  const player = validId(opts.playerId);
  if (player) match.userId = player;

  const [players, page] = await Promise.all([playerSummaries(path._id), attemptsPage(match, opts, false)]);
  return { path: { _id: path._id, name: path.name, isPublic: !!path.isPublic }, players, ...page };
}

/** Attempts across every route the player created, newest first (optionally one route or one player). */
export async function getCreatorHistory(creatorId: string, opts: Page & { playerId?: string; pathId?: string }) {
  const onePath = validId(opts.pathId);
  const pathIds = (await Path.find({ userId: creatorId, ...(onePath ? { _id: onePath } : {}) }).select("_id").lean()).map((p) => p._id);
  const match: Record<string, unknown> = { pathId: { $in: pathIds }, countedInLeaderboard: true };
  const player = validId(opts.playerId);
  if (player) match.userId = player;
  return attemptsPage(match, opts, true);
}

/** How many of a route's latest games the progress view shows (oldest first). */
const RECENT_GAMES = 12;

/**
 * The player's own games on each of their private routes (private routes are only theirs to play), so they can
 * see how they're getting on: attempts, completions, best and latest scores, accuracy, and their latest games
 * oldest first (the trend). Routes not played yet are included, with no games. Most recently played first.
 */
export async function getMyPrivateProgress(userId: string) {
  const me = validId(userId);
  if (!me) return { routes: [], totals: { routes: 0, played: 0, attempts: 0, completions: 0 } };

  const paths = await Path.find({ userId: me, isPublic: false })
    .select("name path holeCount difficulty grade createdAt")
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  const ids = paths.map((p) => p._id);

  const rows = ids.length
    ? await Session.aggregate([
        { $match: { userId: me, pathId: { $in: ids }, countedInLeaderboard: true } },
        { $sort: { startedAt: 1 } },
        {
          $group: {
            _id: "$pathId",
            attempts: { $sum: 1 },
            completions: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
            bestScore: { $max: { $cond: [{ $eq: ["$status", "completed"] }, "$score", null] } },
            bestTime: { $min: { $cond: [{ $and: [{ $eq: ["$status", "completed"] }, { $gt: ["$time", 0] }] }, "$time", null] } },
            correct: { $sum: "$correct" },
            wrong: { $sum: "$wrong" },
            firstPlayedAt: { $min: "$startedAt" },
            lastPlayedAt: { $max: "$startedAt" },
            games: {
              $push: {
                _id: "$_id",
                status: "$status",
                endReason: "$endReason",
                score: "$score",
                correct: "$correct",
                wrong: "$wrong",
                time: "$time",
                startedAt: "$startedAt",
                endedAt: "$endedAt",
              },
            },
          },
        },
        { $project: { attempts: 1, completions: 1, bestScore: 1, bestTime: 1, correct: 1, wrong: 1, firstPlayedAt: 1, lastPlayedAt: 1, recent: { $slice: ["$games", -RECENT_GAMES] } } },
      ])
    : [];
  const byPath = new Map(rows.map((r) => [String(r._id), r]));

  const routes = paths
    .map((p) => {
      const r = byPath.get(String(p._id));
      const recent = (r?.recent ?? []).map((g: any) => ({
        _id: g._id,
        completed: g.status === "completed",
        endReason: g.endReason ?? null,
        score: g.score ?? 0,
        correct: g.correct ?? 0,
        wrong: g.wrong ?? 0,
        time: g.time ?? null,
        startedAt: g.startedAt,
      }));
      const hits = (r?.correct ?? 0) + (r?.wrong ?? 0);
      return {
        path: { _id: p._id, name: p.name, steps: Array.isArray(p.path) ? p.path.length : 0, holeCount: p.holeCount ?? 0, grade: p.grade ?? p.difficulty ?? null, createdAt: p.createdAt },
        attempts: r?.attempts ?? 0,
        completions: r?.completions ?? 0,
        bestScore: r?.bestScore ?? null,
        bestTime: r?.bestTime ?? null,
        // Correct holes out of all the holes hit, 0-100; null before any were hit.
        accuracy: hits ? Math.round(((r?.correct ?? 0) / hits) * 100) : null,
        lastScore: recent.length ? recent[recent.length - 1].score : null,
        firstPlayedAt: r?.firstPlayedAt ?? null,
        lastPlayedAt: r?.lastPlayedAt ?? null,
        recent,
      };
    })
    .sort((a, b) => {
      const ta = a.lastPlayedAt ? new Date(a.lastPlayedAt).getTime() : 0;
      const tb = b.lastPlayedAt ? new Date(b.lastPlayedAt).getTime() : 0;
      return tb - ta;
    });

  return {
    routes,
    totals: {
      routes: routes.length,
      played: routes.filter((r) => r.attempts > 0).length,
      attempts: routes.reduce((n, r) => n + r.attempts, 0),
      completions: routes.reduce((n, r) => n + r.completions, 0),
    },
  };
}
