/**
 * Geometry for drawing and arranging a board made of modules (no React here). The player app draws boards
 * with the same maths (user/src/ui/routes/boardGeometry.ts), so a board looks the same in both apps.
 *
 * Positions are board cells (x right, y down), as the owner app saves them. Each module is drawn on a plate:
 * the smallest rectangle around its holes, turned with the module when it's mounted at an angle.
 */

export type Pt = { x: number; y: number };

/** A module's plate: centre, size (holes only, without padding) and angle (radians, counter-clockwise). */
export type Plate = { cx: number; cy: number; w: number; h: number; theta: number };

/** The tightest plate around a module's holes: level, or turned to the module's angle if that fits better. */
export function plateOf(holes: Pt[]): Plate {
  const box = (theta: number): Plate => {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    // Turned back by theta (counter-clockwise on screen means "y up" maths).
    const pts = holes.map((h) => ({ u: h.x * c - h.y * s, v: h.x * s + h.y * c }));
    const u0 = Math.min(...pts.map((p) => p.u));
    const u1 = Math.max(...pts.map((p) => p.u));
    const v0 = Math.min(...pts.map((p) => p.v));
    const v1 = Math.max(...pts.map((p) => p.v));
    const uc = (u0 + u1) / 2;
    const vc = (v0 + v1) / 2;
    return { theta, w: u1 - u0, h: v1 - v0, cx: uc * c + vc * s, cy: -uc * s + vc * c };
  };
  const level = box(0);
  if (holes.length < 3) return level;
  // The module's own angle: its holes 1 and 3 run along its bottom edge.
  const theta = Math.atan2(-(holes[2].y - holes[0].y), holes[2].x - holes[0].x);
  const turned = box(theta);
  // Follows the module's angle whenever that fits at least as well (a module turned a few degrees gets a turned
  // plate too); a hand-mapped layout whose holes 1 and 3 aren't an edge keeps a level one.
  return turned.w * turned.h <= level.w * level.h * 1.001 ? turned : level;
}

/** The plate's corners on screen, with `pad` cells of plate around the holes. */
export function plateCorners(p: Plate, pad: number): Pt[] {
  const hw = p.w / 2 + pad;
  const hh = p.h / 2 + pad;
  const c = Math.cos(p.theta);
  const s = Math.sin(p.theta);
  // Screen axes of the plate (y down): along its bottom edge, and up its side.
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([a, b]) => ({ x: p.cx + a * c + b * s, y: p.cy - a * s + b * c }));
}

/** Whether two plates (with padding) come within `gap` of each other: separating-axis test. */
export function platesTouch(a: Plate, b: Plate, pad: number, gap: number) {
  const ca = plateCorners(a, pad);
  const cb = plateCorners(b, pad);
  const axes = [a.theta, b.theta].flatMap((t) => [
    { x: Math.cos(t), y: -Math.sin(t) },
    { x: Math.sin(t), y: Math.cos(t) },
  ]);
  return axes.every((ax) => {
    const pa = ca.map((p) => p.x * ax.x + p.y * ax.y);
    const pb = cb.map((p) => p.x * ax.x + p.y * ax.y);
    return Math.max(...pa) + gap > Math.min(...pb) && Math.max(...pb) + gap > Math.min(...pa);
  });
}


// Three decimals: repeated turns and moves stay rigid.
const round2 = (n: number) => Math.round(n * 1000) / 1000;

/** A module's holes turned `degrees` counter-clockwise about its plate's centre, as one rigid piece. */
export function rotateHoles<T extends Pt>(holes: T[], degrees: number): T[] {
  const { cx, cy } = plateOf(holes);
  const t = (degrees * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return holes.map((h) => {
    const dx = h.x - cx;
    const dy = h.y - cy;
    return { ...h, x: round2(cx + dx * c + dy * s), y: round2(cy - dx * s + dy * c) };
  });
}

/** A module's holes moved by (dx, dy) cells. */
export const moveHoles = <T extends Pt>(holes: T[], dx: number, dy: number): T[] =>
  holes.map((h) => ({ ...h, x: round2(h.x + dx), y: round2(h.y + dy) }));

/** The plate's angle in whole degrees, -180..180 (0 = level). */
export const plateAngle = (p: Plate) => Math.round((p.theta * 180) / Math.PI);
