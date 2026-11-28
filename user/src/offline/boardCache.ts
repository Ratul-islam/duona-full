import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type { HardwareModule } from "../ui/routes/pathBoard";
import { readJson, writeJson } from "./storage";

/**
 * A board routes can be made for, with its layout: one the player has played on (it has its MAC address), or
 * one found in the board search (its id only). Kept on the phone so routes can be made offline too.
 */
export type PlayedBoard = {
  _id?: string;
  name: string;
  macAddress?: string;
  gym?: string;
  city?: string;
  country?: string;
  /** Found in the board search rather than played on. */
  searched?: boolean;
  isOnline?: boolean;
  holeCount: number;
  lastPlayedAt?: string;
  modules: HardwareModule[];
};

// Per account, so a shared phone never shows one player's boards to another.
const fileName = (userId: string) => `played-boards-${userId || "anon"}`;

const sameMac = (a?: string, b?: string) => !!a && !!b && a.toUpperCase() === b.toUpperCase();
/** The same board: same MAC, or (boards from the search) the same id. */
const sameBoard = (a: Pick<PlayedBoard, "macAddress" | "_id">, b: Pick<PlayedBoard, "macAddress" | "_id">) =>
  sameMac(a.macAddress, b.macAddress) || (!!a._id && !!b._id && String(a._id) === String(b._id));

const holesOf = (modules: HardwareModule[]) =>
  modules.filter((m: any) => m?.isActive !== false).reduce((n, m) => n + (m.holePositions?.length ?? 0), 0);

export function cachedBoards(userId: string): PlayedBoard[] {
  const list = readJson<PlayedBoard[]>(fileName(userId), []);
  return Array.isArray(list) ? list : [];
}

export function cachedBoard(userId: string, macAddress: string) {
  return cachedBoards(userId).find((b) => sameMac(b.macAddress, macAddress)) ?? null;
}

/** Keeps (or refreshes) one board's layout, e.g. the board the player is connected to, or one picked in the search. */
export function rememberBoard(userId: string, board: Omit<PlayedBoard, "holeCount"> & { holeCount?: number }) {
  if ((!board.macAddress && !board._id) || !board.modules?.length) return;
  const rest = cachedBoards(userId).filter((b) => !sameBoard(b, board));
  const prev = cachedBoards(userId).find((b) => sameBoard(b, board));
  const next: PlayedBoard = {
    ...prev,
    ...board,
    name: board.name || prev?.name || "Arena",
    holeCount: board.holeCount ?? holesOf(board.modules),
    lastPlayedAt: board.lastPlayedAt ?? new Date().toISOString(),
  };
  writeJson(fileName(userId), [next, ...rest].slice(0, 30));
}

/**
 * The boards the player has played on, most recent first: from the server (and kept for offline use), or the
 * kept copy when the server can't be reached (`offline: true`).
 */
export async function fetchPlayedBoards(userId: string): Promise<{ boards: PlayedBoard[]; offline: boolean }> {
  try {
    const { data } = await api.get(ENDPOINTS.DEVICE.PLAYED);
    const list: PlayedBoard[] = Array.isArray(data?.data) ? data.data : [];
    // Boards picked in the search stay kept as well (for offline use).
    const searched = cachedBoards(userId).filter((b) => b.searched && !list.some((p) => sameBoard(p, b)));
    writeJson(fileName(userId), [...list, ...searched].slice(0, 30));
    return { boards: list, offline: false };
  } catch {
    return { boards: cachedBoards(userId).filter((b) => !b.searched), offline: true };
  }
}

const matches = (b: PlayedBoard, q: string) => {
  const text = [b.name, b.gym, b.city, b.country].filter(Boolean).join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
};

/**
 * Every board players can make routes for, searched by board name, gym, city or country. Offline: the boards
 * kept on the phone that match (`offline: true`).
 */
export async function searchBoards(
  userId: string,
  q: string
): Promise<{ boards: PlayedBoard[]; total: number; offline: boolean }> {
  try {
    const { data } = await api.get(ENDPOINTS.DEVICE.SEARCH, { params: { q: q.trim() || undefined, limit: 30 } });
    const list: PlayedBoard[] = (Array.isArray(data?.data?.boards) ? data.data.boards : []).map((b: PlayedBoard) => ({ ...b, searched: true }));
    return { boards: list, total: Number(data?.data?.meta?.total ?? list.length), offline: false };
  } catch {
    const kept = cachedBoards(userId).filter((b) => matches(b, q));
    return { boards: kept, total: kept.length, offline: true };
  }
}
