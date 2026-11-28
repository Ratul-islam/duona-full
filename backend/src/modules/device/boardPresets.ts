import type { IHolePosition } from "../module/module.model.js";

/**
 * The standard hole layout of a module (board-preset-layout.png, horizontal orientation): hole N's grid cell,
 * x = column, y = row (down). The owner app has the same layouts (ownerApp/src/ui/board/presets.ts), plus the
 * vertical and angled ones; a newly paired module starts with this one.
 */
export const DEFAULT_MODULE_LAYOUT: readonly [number, number][] = [
  [0, 3], [2, 3], [4, 3],
  [1, 2], [3, 2], [5, 2],
  [0, 1], [2, 1], [4, 1],
  [1, 0], [3, 0], [5, 0],
];

/** Board grids are at most this many cells across (the owner app's MAX_CELLS). */
const MAX_CELLS = 30;

/**
 * Puts a layout on the board's shared grid where it doesn't touch any other module's holes (one empty cell
 * all round), keeping the board small enough for the app to draw: top to bottom, column by column, so modules
 * stack downward and the board stays narrow on a phone (the owner app's placePreset does the same). Positions
 * are relative and may be negative. Falls back to below everything if nothing fits.
 */
export function placeLayout(shape: readonly [number, number][], others: { x: number; y: number }[]): IHolePosition[] {
  const w = Math.max(...shape.map(([x]) => x)) + 1;
  const h = Math.max(...shape.map(([, y]) => y)) + 1;
  const taken = others.map((o) => ({ x: Math.round(o.x), y: Math.round(o.y) }));
  const room = MAX_CELLS - 4; // the app keeps 2 empty cells each side
  const box = taken.reduce(
    (b, o) => ({ x0: Math.min(b.x0, o.x), y0: Math.min(b.y0, o.y), x1: Math.max(b.x1, o.x), y1: Math.max(b.y1, o.y) }),
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  );
  const fits = (x0: number, y0: number) =>
    Math.max(box.x1, x0 + w - 1) - Math.min(box.x0, x0) < room &&
    Math.max(box.y1, y0 + h - 1) - Math.min(box.y0, y0) < room &&
    !taken.some((o) => o.x >= x0 - 1 && o.x <= x0 + w && o.y >= y0 - 1 && o.y <= y0 + h);

  const at = (x0: number, y0: number) => shape.map(([x, y], index) => ({ index, x: x0 + x, y: y0 + y }));
  const baseX = Math.min(0, box.x0);
  const baseY = Math.min(0, box.y0);
  for (let x0 = baseX; x0 < baseX + room; x0++) {
    for (let y0 = baseY; y0 < baseY + room; y0++) if (fits(x0, y0)) return at(x0, y0);
  }
  return at(Math.min(0, box.x0), Number.isFinite(box.y1) ? box.y1 + 2 : 0);
}
