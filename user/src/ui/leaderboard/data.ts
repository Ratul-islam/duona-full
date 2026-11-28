import { sessionService, type GamesLeaderboardItem, type LeaderboardMeta } from "@/src/session/session.services";

/** A route's row in the routes leaderboard. `pathId` is the populated route. */
export type RouteLeaderboardItem = {
  pathId:
    | string
    | {
        _id: string;
        name?: string;
        savesCount?: number;
        holeCount?: number;
        ratingAvg?: number;
        ratingCount?: number;
        verified?: boolean;
        /** Difficulty shown, 1-5 (players' grade or the setter's). */
        grade?: number | null;
        difficulty?: number | null;
      };
  name?: string;
  plays: number;
  completed?: number;
  abandoned?: number;
  lastPlayedAt?: string | null;
  rank: number;
};

const EMPTY_META: LeaderboardMeta = { page: 1, limit: 0, total: 0, totalPages: 1, hasNext: false, hasPrev: false };

/**
 * The backend answers `{ status, message, data: { data: rows, meta, me? } }`. Older builds sent the rows one level
 * up, so both shapes are read.
 */
function unwrap<T>(res: any): { rows: T[]; meta: LeaderboardMeta; me: any } {
  if (res?.status === "error") throw new Error(res?.message || "Couldn't load the leaderboard.");
  const payload = res?.data ?? res;
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return { rows: rows as T[], meta: payload?.meta ?? res?.meta ?? EMPTY_META, me: payload?.me ?? null };
}

/** Players by total points, plus the signed-in player's own place (`me`, null before their first finished game). */
export async function fetchPlayers(page: number, limit: number) {
  const { rows, meta, me } = unwrap<GamesLeaderboardItem>(await sessionService.getLeaderboard({ type: "games", page, limit }));
  return { rows, meta, me: (me as GamesLeaderboardItem | null) ?? null };
}

/**
 * Public routes by plays; `fitsHoles` limits them to routes a board with that many holes can play, `grade` to
 * one difficulty (1-5).
 */
export async function fetchRoutes(page: number, limit: number, fitsHoles?: number, grade?: number) {
  const { rows, meta } = unwrap<RouteLeaderboardItem>(await sessionService.getLeaderboard({ type: "path", page, limit, fitsHoles, grade }));
  return { rows, meta };
}

export function routeIdOf(r: RouteLeaderboardItem) {
  return typeof r.pathId === "string" ? r.pathId : r.pathId?._id;
}

export function routeNameOf(r: RouteLeaderboardItem) {
  if (typeof r.pathId === "object" && r.pathId?.name) return r.pathId.name;
  return r.name || "Untitled route";
}

export function accuracyOf(correct?: number, wrong?: number) {
  const total = (correct || 0) + (wrong || 0);
  return total > 0 ? Math.round(((correct || 0) / total) * 100) : 0;
}

export function initialsOf(name?: string) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
}

/** "Today", "Yesterday", "3d ago", "Mar 4". */
export function playedAgo(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A run's length in whole seconds: "45s", "3:07". */
export function runTime(seconds?: number) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const t = Math.round(seconds);
  return t < 60 ? `${t}s` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
