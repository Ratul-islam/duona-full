import mongoose, { Types } from "mongoose";
import { AppError } from "../../utils/AppError.js";
import { sensorsOf } from "../device/devices.service.js";
import { Module } from "../module/module.model.js";
import { Path, holesNeeded } from "./path.model.js";

/**
 * Whether a route still lines up with its arena.
 *
 * A route's steps name holes by the arena's own numbering: active peg boards in index order, each peg board's
 * holes by hole number (the numbering the board firmware and the player app use). That numbering shifts when peg
 * boards are added, removed or renumbered, and says nothing about where the holes physically are. So when a route
 * is saved, each hole it uses is anchored: which physical peg board (hardware id), which hole on it, and where it
 * was. Before the route is played on its own arena it's checked against the arena now:
 *  - a peg board it uses is gone, switched off or that hole isn't mapped any more: not playable;
 *  - one of its holes has moved more than a fifth of its peg board's size (a turn counts): not playable;
 *  - otherwise (peg boards added, or renumbered without moving): playable, with its steps renumbered to match.
 * On another arena only the hole count matters, as before. Anchors are never sent to the apps (hardware ids).
 */

export type PathStep = [number, number];

export type HoleAnchor = { g: number; hw: string; hole: number; x: number; y: number; tol: number };

/** One playable hole of an arena now, in the arena's numbering (`g`). */
export type BoardHole = { g: number; hw: string; board: number; hole: number; x: number; y: number; tol: number };

/** How far a hole may move before the route counts as changed: a fifth of its peg board's size (at least half a cell). */
const MOVE_FRACTION = 1 / 5;
const MIN_TOLERANCE = 0.5;

/** The arena's playable holes now, numbered the way the board numbers them. */
export async function boardHoles(deviceId: Types.ObjectId | string): Promise<BoardHole[]> {
  const modules = await Module.find({ masterDeviceId: deviceId, isActive: { $ne: false } })
    .select("hardwareId index holePositions")
    .sort({ index: 1 })
    .lean();
  const out: BoardHole[] = [];
  for (const m of modules) {
    const positions = m.holePositions ?? [];
    if (!positions.length) continue;
    const xs = positions.map((h) => h.x);
    const ys = positions.map((h) => h.y);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const tol = Math.max(MIN_TOLERANCE, size * MOVE_FRACTION);
    for (const hole of sensorsOf(positions)) {
      const at = positions.find((h) => h.index === hole)!;
      out.push({ g: out.length, hw: m.hardwareId, board: m.index, hole, x: at.x, y: at.y, tol });
    }
  }
  return out;
}

/** Anchors for the holes a route uses, from the arena's layout now (holes the arena doesn't have are skipped). */
export function anchorsFor(steps: unknown[], holes: BoardHole[]): HoleAnchor[] {
  const used = new Set<number>();
  for (const step of steps) if (Array.isArray(step) && Number.isInteger(Number(step[0]))) used.add(Number(step[0]));
  return [...used]
    .sort((a, b) => a - b)
    .flatMap((g) => {
      const h = holes[g];
      return h ? [{ g, hw: h.hw, hole: h.hole, x: h.x, y: h.y, tol: h.tol }] : [];
    });
}

/** Anchors a route to its arena's layout now (when it's created or its steps change). */
export async function anchorRoute(deviceId: Types.ObjectId | string, steps: unknown[]) {
  return anchorsFor(steps, await boardHoles(deviceId));
}

export type Playability =
  | { playable: true; steps: PathStep[] }
  | { playable: false; code: "ROUTE_DOESNT_FIT" | "ROUTE_LAYOUT_CHANGED"; reason: string };

type RouteForCheck = { _id: Types.ObjectId; deviceId?: unknown; path: unknown[]; holeCount?: number; anchors?: HoleAnchor[] | null };

const sameId = (a: unknown, b: unknown) => !!a && !!b && String((a as any)?._id ?? a) === String((b as any)?._id ?? b);

/**
 * Whether a route can be played on an arena now, and its steps in that arena's numbering. `holes` may be passed
 * in when checking many routes on one arena.
 */
export async function routePlayability(
  route: RouteForCheck,
  deviceId: Types.ObjectId | string,
  holes?: BoardHole[]
): Promise<Playability> {
  const current = holes ?? (await boardHoles(deviceId));
  const steps = (route.path ?? []).filter(Array.isArray) as PathStep[];
  const needed = typeof route.holeCount === "number" && route.holeCount > 0 ? route.holeCount : holesNeeded(steps);
  const onItsArena = sameId(route.deviceId, deviceId);

  // Another arena (or a route from before anchors, until it's anchored): only the hole count matters.
  if (!onItsArena || !route.anchors?.length) {
    if (needed > current.length) {
      return {
        playable: false,
        code: "ROUTE_DOESNT_FIT",
        reason: `This route needs ${needed} holes, but the arena has ${current.length} active holes right now.`,
      };
    }
    return { playable: true, steps };
  }

  const renumber = new Map<number, number>();
  for (const a of route.anchors) {
    const now = current.find((h) => h.hw === a.hw && h.hole === a.hole);
    if (!now) {
      return {
        playable: false,
        code: "ROUTE_LAYOUT_CHANGED",
        reason: "A peg board this route uses has been removed, switched off or remapped, so it can't be played. Its creator can open it and save it again.",
      };
    }
    if (Math.hypot(now.x - a.x, now.y - a.y) > a.tol + 1e-6) {
      return {
        playable: false,
        code: "ROUTE_LAYOUT_CHANGED",
        reason: `Peg board ${now.board} has moved since this route was made, so it can't be played. Its creator can open it and save it again.`,
      };
    }
    renumber.set(a.g, now.g);
  }
  // A step on a hole the arena didn't have when it was anchored can't be checked: only allow it if it still exists.
  for (const [g] of steps) {
    if (!renumber.has(g) && g >= current.length) {
      return { playable: false, code: "ROUTE_DOESNT_FIT", reason: `This route needs ${needed} holes, but the arena has ${current.length} active holes right now.` };
    }
  }
  return { playable: true, steps: steps.map(([g, hand]) => [renumber.get(g) ?? g, hand] as PathStep) };
}

/** A route with its anchors (they aren't selected by default). Routes from before anchors get them now, on their arena. */
export async function loadRouteForCheck(pathId: Types.ObjectId | string): Promise<RouteForCheck | null> {
  if (!mongoose.Types.ObjectId.isValid(String(pathId))) return null;
  const route = await Path.findById(pathId).select("+anchors deviceId path holeCount").lean<RouteForCheck>();
  if (!route) return null;
  if (!route.anchors?.length && route.deviceId) {
    // Anchored to the layout as it is now: from here on, moving its peg boards is noticed.
    const anchors = await anchorRoute(route.deviceId as Types.ObjectId, route.path ?? []);
    if (anchors.length) {
      await Path.updateOne({ _id: route._id, $or: [{ anchors: { $exists: false } }, { anchors: { $size: 0 } }] }, { $set: { anchors } });
      route.anchors = anchors;
    }
  }
  return route;
}

/** The route's steps for this arena, or a 409 saying why it can't be played. */
export async function requirePlayable(pathId: Types.ObjectId | string, deviceId: Types.ObjectId | string): Promise<PathStep[]> {
  const route = await loadRouteForCheck(pathId);
  if (!route) throw new AppError("Route not found", 404, "PATH_NOT_FOUND");
  const result = await routePlayability(route, deviceId);
  if (!result.playable) throw new AppError(result.reason, 409, result.code);
  return result.steps;
}

/** Playability of several routes on their own arenas (for route lists): two reads, plus one layout read per arena. */
export async function playabilityOnOwnArenas(routeIds: (Types.ObjectId | string)[]) {
  const out = new Map<string, { playable: boolean; reason: string | null }>();
  const ids = routeIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id)));
  if (!ids.length) return out;
  const routes = await Path.find({ _id: { $in: ids } }).select("+anchors deviceId path holeCount").lean<RouteForCheck[]>();
  const holesByArena = new Map<string, BoardHole[]>();
  for (const route of routes) {
    if (!route.deviceId) continue;
    const key = String((route.deviceId as any)?._id ?? route.deviceId);
    if (!holesByArena.has(key)) holesByArena.set(key, await boardHoles(key));
    const holes = holesByArena.get(key)!;
    if (!route.anchors?.length) {
      const anchors = anchorsFor(route.path ?? [], holes);
      if (anchors.length) {
        await Path.updateOne({ _id: route._id, $or: [{ anchors: { $exists: false } }, { anchors: { $size: 0 } }] }, { $set: { anchors } });
        route.anchors = anchors;
      }
    }
    const result = await routePlayability(route, key, holes);
    out.set(String(route._id), result.playable ? { playable: true, reason: null } : { playable: false, reason: result.reason });
  }
  return out;
}

/**
 * The route's steps in this arena's numbering for the board, or a 409 if its arena changed under it. Only the
 * layout is checked here: on another arena the steps are as saved and the hole count is checked by the caller
 * (requireRouteFits, against the board's own count).
 */
export async function stepsForArena(pathId: Types.ObjectId | string, deviceId: Types.ObjectId | string): Promise<PathStep[]> {
  const route = await loadRouteForCheck(pathId);
  if (!route) throw new AppError("Route not found", 404, "PATH_NOT_FOUND");
  const steps = (route.path ?? []).filter(Array.isArray) as PathStep[];
  if (!sameId(route.deviceId, deviceId) || !route.anchors?.length) return steps;
  const result = await routePlayability(route, deviceId);
  if (!result.playable) throw new AppError(result.reason, 409, result.code);
  return result.steps;
}

/** As stepsForArena, but null when it can't be played (for background work that mustn't throw). */
export async function stepsForArenaOrNull(pathId: Types.ObjectId | string, deviceId: Types.ObjectId | string) {
  try {
    return await stepsForArena(pathId, deviceId);
  } catch {
    return null;
  }
}
