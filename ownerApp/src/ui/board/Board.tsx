import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";

import { masterDeviceService } from "../../masterDevice/msterDevice.services";
import { isSuccess, type IHolePosition, type IModule } from "../../masterDevice/msterDevice.types";
import { getErrorMessage } from "../auth/error";
import { AppText } from "../kit";
import { CONTENT_MAX_WIDTH, useGutter } from "../layout/responsive";
import { radius } from "../theme/colors";
import { useTheme } from "../theme/theme";
import { fonts } from "../theme/fonts";

// Hole positions are grid cells (x = column, y = row) shared by every module on a board. Only their relative
// positions matter (they can be negative): screens frame them with `boardBounds`, whose `ox`/`oy` is the cell
// drawn at the top-left. Hole `index` N on a module is that module's sensor N and LED ring N.

const MIN_COLS = 6;
const MIN_ROWS = 6;
export const MAX_CELLS = 30;
const MIN_CELL = 26;
const MAX_CELL = 56;
/** Empty cells kept around the placed holes, so there's room to grow into. */
const MARGIN = 2;
export const CANVAS_PAD = 8;
/** Sensors per module (firmware MAX_SENSORS). */
export const SENSORS_PER_MODULE = 12;

export const cellKey = (x: number, y: number) => `${x},${y}`;

export const normalizeHoles = (holes: IHolePosition[] | undefined) =>
  [...(holes ?? [])]
    .sort((a, b) => a.index - b.index)
    // Two decimals: an angled layout's holes sit between grid lines (see presets.ts).
    .map((h) => ({ index: h.index, x: Math.round(h.x * 1000) / 1000, y: Math.round(h.y * 1000) / 1000 }));

/** The grid cell a hole is in (holes of an angled layout sit between grid lines). */
export const cellOf = (h: { x: number; y: number }) => ({ x: Math.round(h.x), y: Math.round(h.y) });

/** One axis of `boardBounds`: the first cell drawn and how many, with the holes centred. */
function frameAxis(lo: number, hi: number, margin: number, min: number) {
  if (lo > hi) return { start: 0, count: min };
  // A hole at a fraction of a cell reaches into the next one.
  let start = Math.floor(lo) - margin;
  let count = Math.ceil(hi) - Math.floor(lo) + 1 + margin * 2;
  if (count < min) {
    start -= Math.floor((min - count) / 2);
    count = min;
  }
  return { start, count: Math.min(MAX_CELLS, count) };
}

/**
 * The part of the grid to draw around some holes: `cols` x `rows` cells starting at cell (`ox`, `oy`), with
 * the same number of empty cells (`margin`) on every side, so the holes sit in the middle.
 */
export function boardBounds(holeSets: { x: number; y: number }[][], margin = MARGIN) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const set of holeSets) {
    for (const h of set) {
      minX = Math.min(minX, h.x);
      minY = Math.min(minY, h.y);
      maxX = Math.max(maxX, h.x);
      maxY = Math.max(maxY, h.y);
    }
  }
  const x = frameAxis(minX, maxX, margin, MIN_COLS);
  const y = frameAxis(minY, maxY, margin, MIN_ROWS);
  return { cols: x.count, rows: y.count, ox: x.start, oy: y.start };
}

/** Cell size that fits the board in the screen width (within limits). */
export function useBoardCell(cols: number) {
  const { width } = useWindowDimensions();
  const gutter = useGutter();
  const available = Math.min(width, CONTENT_MAX_WIDTH) - gutter * 2 - CANVAS_PAD * 2 - 2;
  const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(available / cols)));
  return { cell, available, overflows: cols * cell + CANVAS_PAD * 2 > available + CANVAS_PAD * 2 + 2 };
}

/** Where to draw a module that has no hole map yet: its sensors in order, two rows of six. */
export function fallbackHoles(count = SENSORS_PER_MODULE): IHolePosition[] {
  return Array.from({ length: count }, (_, index) => ({ index, x: 1 + (index % 6), y: 1 + Math.floor(index / 6) * 2 }));
}

/** A board's modules, loaded once, with a reload. */
export function useBoardModules(macAddress: string) {
  const [modules, setModules] = useState<IModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await masterDeviceService.getDeviceModules(macAddress);
      setModules(isSuccess(res) && res.data ? res.data : []);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [macAddress]);

  useEffect(() => {
    load();
  }, [load]);

  return { modules, loading, error, reload: load };
}

/** Other modules' holes, drawn faded for context. */
export function otherModulesHoles(modules: IModule[], hardwareId: string) {
  const out: { x: number; y: number; module: number }[] = [];
  for (const m of modules) {
    if (m.hardwareId === hardwareId) continue;
    for (const h of normalizeHoles(m.holePositions)) out.push({ x: h.x, y: h.y, module: m.index });
  }
  return out;
}

/** The board's graph-paper background with other modules' holes. Holes go in `children`, positioned with `cellStyle`. */
export function BoardCanvas({
  cols,
  rows,
  cell,
  ox = 0,
  oy = 0,
  others = [],
  children,
  style,
}: {
  cols: number;
  rows: number;
  cell: number;
  /** The board cell drawn at the top-left (see boardBounds). */
  ox?: number;
  oy?: number;
  others?: { x: number; y: number; module: number }[];
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const size = cell * 0.62;
  return (
    <View style={[s.canvas, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      <View style={{ width: cols * cell, height: rows * cell }}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {Array.from({ length: cols + 1 }, (_, i) => (
            <View key={`c${i}`} style={[s.vLine, { left: i * cell, backgroundColor: colors.border }]} />
          ))}
          {Array.from({ length: rows + 1 }, (_, i) => (
            <View key={`r${i}`} style={[s.hLine, { top: i * cell, backgroundColor: colors.border }]} />
          ))}
          {others.map((o) => (
            <View
              key={`o${o.x},${o.y}`}
              style={[
                s.other,
                cellStyle(o.x - ox, o.y - oy, cell, size),
                { backgroundColor: colors.surfaceAlt, borderColor: colors.borderStrong },
              ]}
            >
              <AppText style={[s.otherText, { color: colors.textFaint, fontSize: Math.max(8, cell * 0.2) }]}>P{o.module}</AppText>
            </View>
          ))}
        </View>
        {children}
      </View>
    </View>
  );
}

/** Absolute position of a circle of `size` centred in cell (x, y). */
export function cellStyle(x: number, y: number, cell: number, size: number): ViewStyle {
  return {
    position: "absolute",
    left: x * cell + (cell - size) / 2,
    top: y * cell + (cell - size) / 2,
    width: size,
    height: size,
    borderRadius: size / 2,
  };
}

export type HoleTone = "default" | "selected" | "lit" | "covered" | "muted" | "left" | "right";

/** One hole: number, optional small caption (e.g. a sensor value), and a look per state. */
export function HoleView({
  label,
  caption,
  tone = "default",
  size,
  badge,
}: {
  label: string;
  caption?: string;
  tone?: HoleTone;
  size: number;
  badge?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const look = {
    default: { bg: colors.accentSoft, border: colors.accent, fg: colors.text, sub: colors.textMuted },
    selected: { bg: colors.accent, border: colors.text, fg: colors.onAccent, sub: colors.onAccent },
    lit: { bg: colors.warning, border: colors.warning, fg: "#111111", sub: "#111111" },
    covered: { bg: colors.accent, border: colors.accent, fg: colors.onAccent, sub: colors.onAccent },
    muted: { bg: colors.surfaceAlt, border: colors.borderStrong, fg: colors.textMuted, sub: colors.textFaint },
    // A peg in by hand, in the route colours: left red, right blue.
    left: { bg: colors.handLeft, border: colors.handLeft, fg: "#FFFFFF", sub: "#FFFFFF" },
    right: { bg: colors.handRight, border: colors.handRight, fg: "#FFFFFF", sub: "#FFFFFF" },
  }[tone];
  return (
    <View
      style={[
        s.hole,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg, borderColor: look.border },
        tone === "lit" && { shadowColor: colors.warning, shadowOpacity: 0.9, shadowRadius: 10, elevation: 8 },
      ]}
    >
      <AppText style={{ color: look.fg, fontFamily: fonts.condensedBold, fontSize: Math.max(10, size * (caption ? 0.28 : 0.36)) }}>
        {label}
      </AppText>
      {caption ? (
        <AppText numberOfLines={1} style={{ color: look.sub, fontFamily: fonts.bold, fontSize: Math.max(8, size * 0.2) }}>
          {caption}
        </AppText>
      ) : null}
      {badge ? <View style={s.badge}>{badge}</View> : null}
    </View>
  );
}

const s = StyleSheet.create({
  canvas: { padding: CANVAS_PAD, borderRadius: radius.lg, borderWidth: 1, alignSelf: "center" },
  vLine: { position: "absolute", top: 0, bottom: 0, width: StyleSheet.hairlineWidth, opacity: 0.6 },
  hLine: { position: "absolute", left: 0, right: 0, height: StyleSheet.hairlineWidth, opacity: 0.6 },
  other: { borderWidth: 1, alignItems: "center", justifyContent: "center" },
  otherText: { fontFamily: fonts.bold },
  hole: { borderWidth: 2, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: -4, right: -4 },
});

/**
 * Everything a test screen needs to draw one module: its holes (or sensors in order if unmapped), framed on
 * their own so they stay large however many modules the board has, with any neighbours that fall in the
 * frame drawn faded. Coordinates are relative to the frame, ready for `cellStyle`.
 */
export function useModuleView(macAddress: string, hardwareId: string) {
  const board = useBoardModules(macAddress);
  const module = board.modules.find((m) => m.hardwareId === hardwareId);
  const mapped = (module?.holePositions?.length ?? 0) > 0;
  const placed = mapped ? normalizeHoles(module?.holePositions) : fallbackHoles();
  const { cols, rows, ox, oy } = boardBounds([placed], 1);
  const holes = placed.map((h) => ({ ...h, x: h.x - ox, y: h.y - oy }));
  // Unmapped: draw the module alone, so the placeholder row doesn't collide with other modules.
  const others = (mapped ? otherModulesHoles(board.modules, hardwareId) : [])
    .map((o) => ({ ...o, x: o.x - ox, y: o.y - oy }))
    .filter((o) => o.x >= 0 && o.y >= 0 && o.x < cols && o.y < rows);
  const { cell } = useBoardCell(cols);
  return { ...board, module, mapped, holes, others, cols, rows, cell, holeSize: Math.round(cell * 0.84) };
}
