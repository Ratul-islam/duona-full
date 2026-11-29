import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";

import type { IModule } from "../../masterDevice/msterDevice.types";
import { AppText } from "../kit";
import { CONTENT_MAX_WIDTH, useGutter } from "../layout/responsive";
import { radius } from "../theme/colors";
import { fonts } from "../theme/fonts";
import { useTheme } from "../theme/theme";
import { normalizeHoles } from "./Board";
import { plateCorners, plateOf } from "./boardGeometry";
import { CHAMFER_CELLS, ChamferPlate } from "./ChamferPlate";
import { moduleLink, type ModuleLink } from "./moduleLink";

/** Plate around a module's holes, in cells (as the arrange screen and the player app draw it). */
const PAD = 0.75;
const HOLE = 0.7;
const MARGIN = 0.6;
const MAX_HEIGHT = 240;
const MAX_UNIT = 30;
/** The square the peg board's number is centred in, in cells (the empty spot is a cell from the nearest holes). */
const TAG_SPOT = 1.2;
/** The card's padding and border, around the drawing. */
const INSET = 12 + 1;

/**
 * The board at a glance: each mapped module drawn where it's mounted (as arranged), its plate outlined in its
 * link colour (online, offline, unknown) and faded when switched off. Tapping it opens `onPress` (arranging).
 */
export function BoardMap({
  modules,
  boardOnline,
  onPress,
}: {
  modules: IModule[];
  boardOnline: boolean;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  // The drawing's width: estimated from the screen so the first frame is already the right size (no jump from a
  // placeholder once it's measured), then corrected by onLayout if the estimate was off.
  const { width: screenWidth } = useWindowDimensions();
  const gutter = useGutter();
  const estimate = Math.round(Math.min(screenWidth, CONTENT_MAX_WIDTH) - gutter * 2 - INSET * 2);
  const [measured, setMeasured] = useState(0);
  const width = measured || estimate;

  const pieces = useMemo(
    () =>
      modules
        .filter((m) => m.holePositions?.length)
        .map((m) => {
          const holes = normalizeHoles(m.holePositions);
          return { module: m, holes, plate: plateOf(holes), link: moduleLink(m, boardOnline) };
        }),
    [modules, boardOnline]
  );

  const frame = useMemo(() => {
    const pts = pieces.flatMap((p) => plateCorners(p.plate, PAD));
    if (!pts.length) return null;
    return {
      minX: Math.min(...pts.map((q) => q.x)) - MARGIN,
      minY: Math.min(...pts.map((q) => q.y)) - MARGIN,
      maxX: Math.max(...pts.map((q) => q.x)) + MARGIN,
      maxY: Math.max(...pts.map((q) => q.y)) + MARGIN,
    };
  }, [pieces]);

  if (!frame) return null;

  const spanX = frame.maxX - frame.minX;
  const spanY = frame.maxY - frame.minY;
  const unit = width > 0 ? Math.min(width / spanX, MAX_HEIGHT / spanY, MAX_UNIT) : 0;
  const offX = (width - spanX * unit) / 2;
  const px = (x: number) => offX + (x - frame.minX) * unit;
  const py = (y: number) => (y - frame.minY) * unit;

  const tone: Record<ModuleLink, string> = { online: colors.accent, offline: colors.danger, unknown: colors.borderStrong };
  const online = pieces.filter((p) => p.link === "online").length;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`Arena map: ${pieces.length} ${pieces.length === 1 ? "peg board" : "peg boards"}, ${online} online.${onPress ? " Opens arranging." : ""}`}
      style={({ pressed }) => [s.wrap, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
    >
      <View
        style={{ height: unit ? spanY * unit : 120 }}
        onLayout={(e: LayoutChangeEvent) => {
          const w = Math.round(e.nativeEvent.layout.width);
          // Only a real difference: a pixel of rounding mustn't redraw the board.
          if (Math.abs(w - width) > 1) setMeasured(w);
        }}
      >
        {unit > 0
          ? pieces.map(({ module: m, holes, plate, link }) => {
              const w = (plate.w + PAD * 2) * unit;
              const h = (plate.h + PAD * 2) * unit;
              const hole = HOLE * unit;
              // The peg board's number sits on the empty spot at its holes' bottom right (a standard peg board
              // has no hole there, whichever way it's turned): a cell from the nearest holes, clear of the border.
              const spot = unit * TAG_SPOT;
              const tagFont = Math.max(8, Math.round(unit * 0.38));
              return (
                <View key={m.hardwareId} pointerEvents="none" style={[StyleSheet.absoluteFill, !m.isActive && s.inactive]}>
                  <ChamferPlate
                    width={w}
                    height={h}
                    chamfer={CHAMFER_CELLS * unit}
                    radius={Math.min(12, unit * 0.5)}
                    fill={colors.surfaceAlt}
                    borderColor={tone[link]}
                    borderWidth={link === "unknown" ? 1 : 2}
                    backdrop={colors.surface}
                    style={{
                      position: "absolute",
                      left: px(plate.cx) - w / 2,
                      top: py(plate.cy) - h / 2,
                      transform: [{ rotate: `${(-plate.theta * 180) / Math.PI}deg` }],
                    }}
                  />
                  {holes.map((hl) => (
                    <View
                      key={hl.index}
                      style={[
                        s.hole,
                        {
                          left: px(hl.x) - hole / 2,
                          top: py(hl.y) - hole / 2,
                          width: hole,
                          height: hole,
                          borderRadius: hole / 2,
                          backgroundColor: colors.bg,
                          borderColor: colors.border,
                        },
                      ]}
                    />
                  ))}
                  {/* The peg board's number, drawn over the holes at the bottom right, turned with the plate. */}
                  <View
                    style={{
                      position: "absolute",
                      left: px(plate.cx) - w / 2,
                      top: py(plate.cy) - h / 2,
                      width: w,
                      height: h,
                      transform: [{ rotate: `${(-plate.theta * 180) / Math.PI}deg` }],
                    }}
                  >
                    <View
                      style={[
                        s.tagSpot,
                        { left: w - PAD * unit - spot / 2, top: h - PAD * unit - spot / 2, width: spot, height: spot },
                      ]}
                    >
                      <View
                        style={[
                          s.tag,
                          {
                            paddingHorizontal: Math.max(3, Math.round(unit * 0.14)),
                            backgroundColor: tone[link] === colors.borderStrong ? colors.surface : tone[link],
                            borderColor: tone[link],
                          },
                        ]}
                      >
                        <AppText
                          style={[
                            s.label,
                            {
                              color: tone[link] === colors.borderStrong ? colors.text : colors.onAccent,
                              fontSize: tagFont,
                              lineHeight: Math.round(tagFont * 1.25),
                            },
                          ]}
                        >
                          P{m.index}
                        </AppText>
                      </View>
                    </View>
                  </View>
                </View>
              );
            })
          : null}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { borderRadius: radius.lg, borderWidth: 1, padding: 12 },
  pressed: { opacity: 0.85 },
  inactive: { opacity: 0.45 },
  // The tag itself: a small pill, centred in tagSpot.
  tag: { borderRadius: 999, borderWidth: 1 },
  // A square around the empty spot at the holes' bottom right (set per drawing).
  tagSpot: { position: "absolute", alignItems: "center", justifyContent: "center" },
  label: { fontFamily: fonts.bold, includeFontPadding: false, textAlignVertical: "center" },
  hole: { position: "absolute", borderWidth: 1 },
});
