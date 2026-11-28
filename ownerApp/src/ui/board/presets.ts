import type { IHolePosition } from "../../masterDevice/msterDevice.types";
import { MAX_CELLS } from "./Board";

/**
 * The standard hole layouts of a module (board-preset-layout.png). Each lists hole N's position in grid cells,
 * x = column, y = row (down), from the top-left of the layout. Hole N is sensor N, so the numbers match the
 * drawing. A newly paired module starts with "horizontal" (the backend has the same one, in boardPresets.ts).
 *
 * The angled layout is the whole module turned by an angle the owner picks (counter-clockwise, as in the
 * drawing), so its holes keep their exact spacing: positions are fractions of a cell, not snapped to the grid.
 */
export type BoardPresetId = "horizontal" | "vertical" | "angled";

export type BoardPreset = {
  id: BoardPresetId;
  name: string;
  description: string;
  cells: readonly [number, number][];
};

const HORIZONTAL: readonly [number, number][] = [
  [0, 3], [2, 3], [4, 3],
  [1, 2], [3, 2], [5, 2],
  [0, 1], [2, 1], [4, 1],
  [1, 0], [3, 0], [5, 0],
];

export const DEFAULT_ANGLE = 60;
export const MIN_ANGLE = 5;
export const MAX_ANGLE = 85;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The horizontal layout turned `angle` degrees counter-clockwise as one rigid board, moved back to the top-left. */
export function rotatedCells(angle: number): [number, number][] {
  const t = (angle * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  // Rows count down the screen; turn in "y up" so counter-clockwise looks counter-clockwise.
  const turned = HORIZONTAL.map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos] as [number, number]);
  const minX = Math.min(...turned.map(([x]) => x));
  const minY = Math.min(...turned.map(([, y]) => y));
  return turned.map(([x, y]) => [round2(x - minX), round2(y - minY)]);
}

export const BOARD_PRESETS: readonly BoardPreset[] = [
  {
    id: "horizontal",
    name: "Horizontal",
    description: "The standard layout. Holes 1–3 along the bottom.",
    cells: HORIZONTAL,
  },
  {
    id: "vertical",
    name: "Vertical",
    description: "Turned 90° counter-clockwise. Hole 1 at the bottom right.",
    cells: rotatedCells(90),
  },
  {
    id: "angled",
    name: "Angled",
    description: "The whole peg board turned to any angle. Holes keep their exact spacing.",
    cells: rotatedCells(DEFAULT_ANGLE),
  },
];

export const DEFAULT_PRESET_ID: BoardPresetId = "horizontal";

/** A preset with its cells for this angle (only the angled one depends on it). */
export function presetAt(preset: BoardPreset, angle = DEFAULT_ANGLE): BoardPreset {
  return preset.id === "angled" ? { ...preset, cells: rotatedCells(angle) } : preset;
}

const size = (cells: readonly [number, number][]) => ({
  w: Math.max(...cells.map(([x]) => x)) + 1,
  h: Math.max(...cells.map(([, y]) => y)) + 1,
});

const at = (cells: readonly [number, number][], x0: number, y0: number): IHolePosition[] =>
  cells.map(([x, y], index) => ({ index, x: round2(x0 + x), y: round2(y0 + y) }));

/**
 * Puts a preset on the board's shared grid without touching other modules' holes (one empty cell all round),
 * keeping the whole board small enough to draw. Tries `anchor` first (where the module's holes are now, so
 * switching presets keeps it in place), then top to bottom, column by column, so modules stack downward and
 * the board stays narrow on a phone (the same order the backend uses for new modules). Null if there's no room.
 */
export function placePreset(
  preset: BoardPreset,
  others: { x: number; y: number }[],
  anchor?: { x: number; y: number } | null
): IHolePosition[] | null {
  const { w, h } = size(preset.cells);
  const room = MAX_CELLS - 4; // boardBounds keeps 2 empty cells each side
  const box = others.reduce(
    (b, o) => ({ x0: Math.min(b.x0, o.x), y0: Math.min(b.y0, o.y), x1: Math.max(b.x1, o.x), y1: Math.max(b.y1, o.y) }),
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  );
  const fits = (x0: number, y0: number) =>
    Math.max(box.x1, x0 + w - 1) - Math.min(box.x0, x0) < room &&
    Math.max(box.y1, y0 + h - 1) - Math.min(box.y0, y0) < room &&
    !others.some((o) => o.x > x0 - 1.5 && o.x < x0 + w + 0.5 && o.y > y0 - 1.5 && o.y < y0 + h + 0.5);

  if (anchor) {
    const ax = Math.round(anchor.x);
    const ay = Math.round(anchor.y);
    if (fits(ax, ay)) return at(preset.cells, ax, ay);
  }
  const baseX = Math.floor(Math.min(0, box.x0));
  const baseY = Math.floor(Math.min(0, box.y0));
  for (let x0 = baseX; x0 < baseX + room; x0++) {
    for (let y0 = baseY; y0 < baseY + room; y0++) if (fits(x0, y0)) return at(preset.cells, x0, y0);
  }
  return null;
}

/** Top-left corner of a set of holes. */
export function holesOrigin(holes: { x: number; y: number }[]) {
  if (!holes.length) return null;
  return { x: Math.min(...holes.map((h) => h.x)), y: Math.min(...holes.map((h) => h.y)) };
}

/** A recognised layout: the preset, its angle (angled only) and how to name it. */
export type PresetMatch = BoardPreset & { angle?: number; label: string };

const sameShape = (holes: IHolePosition[], cells: readonly [number, number][]) => {
  const origin = holesOrigin(holes)!;
  const byIndex = new Map(holes.map((h) => [h.index, h]));
  return cells.every(([x, y], i) => {
    const hole = byIndex.get(i);
    return hole !== undefined && Math.abs(hole.x - origin.x - x) < 0.06 && Math.abs(hole.y - origin.y - y) < 0.06;
  });
};

/** Which preset these holes are laid out in (anywhere on the grid, any angle for "angled"), or null for a custom layout. */
export function matchPreset(holes: IHolePosition[] | undefined): PresetMatch | null {
  if (!holes || holes.length !== 12) return null;
  for (const p of BOARD_PRESETS) {
    if (p.id !== "angled" && sameShape(holes, p.cells)) return { ...p, label: p.name };
  }
  // Angled: holes 1 and 3 sit 4 cells apart along the bottom edge, so that edge gives the angle.
  const a = holes.find((h) => h.index === 0);
  const b = holes.find((h) => h.index === 2);
  if (!a || !b) return null;
  const angle = Math.round((Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI);
  if (angle < MIN_ANGLE || angle > MAX_ANGLE || !sameShape(holes, rotatedCells(angle))) return null;
  const angled = BOARD_PRESETS.find((p) => p.id === "angled")!;
  return { ...angled, cells: rotatedCells(angle), angle, label: `Angled ${angle}°` };
}
