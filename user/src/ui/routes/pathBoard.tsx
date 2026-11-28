import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  Pressable,
  ScrollView,
  Modal,
  StyleSheet,
  Animated,
  Easing,
  useWindowDimensions,
  type LayoutChangeEvent,
  useAnimatedValue,
} from "react-native";
import { useResponsiveScale } from "@/hooks/useResponsiveScale";
import { useTheme, type ThemeColors } from "@/src/ui/theme/theme";
import { plateOf } from "./boardGeometry";
import { CHAMFER_CELLS, ChamferPlate } from "./ChamferPlate";

export type HandBit = 0 | 1;
export type PathStep = [number, HandBit]; // [globalHoleIndex, HandBit]

type BoardUsage = {
  positions: number[];
  lastPos: number;
  lastHand: HandBit;
};

// EXACT TYPES FOR YOUR DB JSON PAYLOAD:
export interface HolePosition {
  index: number;
  x: number;
  y: number;
}

export interface HardwareModule {
  _id: string;
  masterDeviceId: string;
  hardwareId: string;
  moduleType: string;
  index: number;
  isActive: boolean;
  holePositions: HolePosition[];
}

type FlattenedHole = {
  globalIndex: number; 
  displayNumber: number; 
  rawX: number;
  rawY: number;
  moduleId: string;
  moduleIndex: number;
  localHoleIndex: number;
  pixelX: number;
  pixelY: number;
};

type Props = {
  path: PathStep[];
  onChangePath: (next: PathStep[]) => void;
  modules?: HardwareModule[];
  title?: string;
  hint?: string;
  allowMultiple?: boolean;
  statusText?: string;
  /** Called with a hole's number (from 0) when the player taps it, to light it on the board. */
  onHolePreview?: (globalIndex: number) => void;
};

function PulsingGlow({ size, lit }: { size: number; lit?: boolean }) {
  const { colors } = useTheme();
  const pulse = useAnimatedValue(0);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.sin) }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.sin) }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: size / 2,
          backgroundColor: lit ? colors.warning : colors.accent,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: lit ? [0.35, 0.8] : [0.15, 0.45] }),
          transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: lit ? [1.1, 1.6] : [1, 1.25] }) }],
        },
      ]}
    />
  );
}

function SequenceBar({ path, onClear }: { path: PathStep[]; onClear: () => void }) {
  const { colors } = useTheme();
  const scale = useResponsiveScale();
  const styles = useMemo(() => getResponsiveStyles(scale, colors), [scale, colors]);

  if (!path.length) return null;

  return (
    <View style={styles.sequenceWrap}>
      <View style={styles.sequenceHead}>
        <Text style={styles.sequenceTitle}>Sequence</Text>
        <Pressable onPress={onClear} hitSlop={8}>
          <Text style={styles.sequenceClear}>Clear</Text>
        </Pressable>
      </View>

      <View style={styles.sequenceTrack}>
        {path.map((step, i) => (
          <View key={`${step[0]}-${step[1]}-${i}`} style={styles.sequenceItem}>
            <View style={styles.sequenceNode}>
              <Text style={styles.sequenceNodeText}>{step[0] + 1}</Text>
            </View>
            <Text style={[styles.sequenceHand, step[1] === 0 ? styles.textLeft : styles.textRight]}>
              {step[1] === 0 ? "L" : "R"}
            </Text>
            {i < path.length - 1 ? <Text style={styles.sequenceArrow}>→</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const ZOOMS = [0.6, 0.8, 1, 1.25, 1.5, 2];

export function PathBoard({
  path,
  onChangePath,
  modules = [],
  title,
  hint = "Tap a hold to assign Left or Right hand.",
  allowMultiple = true,
  statusText,
  onHolePreview,
}: Props) {
  const { colors } = useTheme();
  const { width, height: windowHeight } = useWindowDimensions();
  const scale = useResponsiveScale();
  const styles = useMemo(() => getResponsiveStyles(scale, colors), [scale, colors]);
  const plateRadius = scale(18);

  const [activeId, setActiveId] = useState<number | null>(null);
  // Zoom on top of the fitted size (big boards: zoom out for an overview, in for bigger targets).
  const [zoom, setZoom] = useState(1);
  const modalScale = useAnimatedValue(0.9);
  const modalOpacity = useAnimatedValue(0);

  const isTablet = width >= 768;
  // Sized from the space the board is actually given (measured below), so it never overflows its screen's
  // padding on narrow phones or a width-capped column on tablets. The window-based guess is only for the first frame.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const widthCap = isTablet ? scale(720) : scale(520);
  const contentMaxWidth = measuredWidth
    ? Math.min(measuredWidth, widthCap)
    : Math.min(width - (isTablet ? scale(40) : scale(24)), widthCap);
  const onWrapLayout = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    if (next > 0 && next !== measuredWidth) setMeasuredWidth(next);
  };

  // The board drawn to scale: every active module's holes where they physically are (board cells, the same
  // scale across and down, so nothing is stretched), numbered across the board in module order then hole
  // order (the numbering the firmware uses). Each module gets a plate behind its holes, turned with it when
  // it's mounted at an angle, so the drawing reads like the real board.
  const HOLE_MIN = scale(36);
  const { positionedHoles, plates, boardPixelWidth, boardPixelHeight, holeSize, overflows } = useMemo(() => {
    const flat: Omit<FlattenedHole, "pixelX" | "pixelY">[] = [];
    const groups: { key: string; index: number; holes: { x: number; y: number }[] }[] = [];
    let counter = 0;

    const activeMods = [...modules]
      .filter((m) => m.isActive !== false)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    activeMods.forEach((mod) => {
      const sortedPegs = [...(mod.holePositions || [])].sort((a, b) => a.index - b.index);
      if (sortedPegs.length) groups.push({ key: String(mod._id ?? mod.index), index: mod.index, holes: sortedPegs });
      sortedPegs.forEach((peg) => {
        flat.push({
          globalIndex: counter,
          displayNumber: counter + 1,
          rawX: peg.x,
          rawY: peg.y,
          moduleId: mod._id,
          moduleIndex: mod.index,
          localHoleIndex: peg.index,
        });
        counter++;
      });
    });

    if (flat.length === 0) {
      return { positionedHoles: [], plates: [], boardPixelWidth: 300, boardPixelHeight: 300, holeSize: scale(46), overflows: false };
    }

    // Each module's plate, turned with it when it's at an angle. Drawn exactly where the owner arranged it
    // (Arrange modules in the owner app), so the board looks like the real one.
    const PLATE_PAD = 0.75;
    const rawPlates = groups.map((g) => ({ key: g.key, index: g.index, ...plateOf(g.holes) }));

    // Everything the drawing must hold, plates included (an angled plate's corners reach past its holes).
    const xs: number[] = [];
    const ys: number[] = [];
    flat.forEach((h) => {
      xs.push(h.rawX);
      ys.push(h.rawY);
    });
    rawPlates.forEach((p) => {
      const hw = p.w / 2 + PLATE_PAD;
      const hh = p.h / 2 + PLATE_PAD;
      const c = Math.abs(Math.cos(p.theta));
      const sn = Math.abs(Math.sin(p.theta));
      const ex = hw * c + hh * sn;
      const ey = hw * sn + hh * c;
      xs.push(p.cx - ex, p.cx + ex);
      ys.push(p.cy - ey, p.cy + ey);
    });
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const spanX = Math.max(...xs) - minX;
    const spanY = Math.max(...ys) - minY;

    // One scale for both directions, fitted to the width (the screen scrolls, so a tall board just gets taller).
    // Holes in a module are at least ~1.4 cells apart, so a hole can be ~0.9 cell. Holes never get too small to
    // tap: a board too wide for that scrolls sideways instead.
    const pad = scale(14);
    const finalWidth = contentMaxWidth - scale(4);
    // A board taller than about a screen and a bit shrinks too (down to the smallest tappable hole), so a lot of
    // stacked modules don't make the page endless; zoom in for bigger targets.
    const fitUnit = Math.min((finalWidth - pad * 2) / Math.max(spanX, 1), (windowHeight * 1.2) / Math.max(spanY, 1));
    const minUnit = HOLE_MIN / 0.92;
    const unit = Math.max(minUnit, Math.min(fitUnit, scale(60))) * zoom;
    const hole = Math.min(scale(54) * zoom, unit * 0.92);
    const drawW = spanX * unit;
    const drawH = spanY * unit;
    const boardW = Math.max(drawW + pad * 2, Math.min(finalWidth, scale(200)));
    const boardH = drawH + pad * 2;
    const offX = (boardW - drawW) / 2;
    const offY = pad;
    const px = (x: number) => offX + (x - minX) * unit;
    const py = (y: number) => offY + (y - minY) * unit;

    return {
      positionedHoles: flat.map((item) => ({ ...item, pixelX: px(item.rawX) - hole / 2, pixelY: py(item.rawY) - hole / 2 })),
      plates: rawPlates.map((p) => ({
        key: p.key,
        index: p.index,
        left: px(p.cx) - ((p.w + PLATE_PAD * 2) * unit) / 2,
        top: py(p.cy) - ((p.h + PLATE_PAD * 2) * unit) / 2,
        width: (p.w + PLATE_PAD * 2) * unit,
        height: (p.h + PLATE_PAD * 2) * unit,
        // Screen rotation is clockwise; the module's angle is counter-clockwise.
        rotate: `${(-p.theta * 180) / Math.PI}deg`,
        // The cut top-left corner of the module board (see ChamferPlate).
        chamfer: CHAMFER_CELLS * unit,
      })),
      boardPixelWidth: boardW,
      boardPixelHeight: boardH,
      holeSize: hole,
      overflows: boardW > finalWidth + 1,
    };
  }, [modules, contentMaxWidth, windowHeight, scale, zoom, HOLE_MIN]);

  const total = positionedHoles.length;

  const selectedMap = useMemo(() => {
    const m = new Map<number, BoardUsage>();
    (Array.isArray(path) ? path : []).forEach((step: any, pos) => {
      if (!Array.isArray(step) || step.length < 2) return;
      const hold = Number(step[0]);
      const hand = Number(step[1]) as HandBit;

      if (!Number.isFinite(hold) || hold < 0 || hold >= total) return;
      if (hand !== 0 && hand !== 1) return;

      const existing = m.get(hold);
      if (!existing) m.set(hold, { positions: [pos], lastPos: pos, lastHand: hand });
      else {
        existing.positions.push(pos);
        existing.lastPos = pos;
        existing.lastHand = hand;
      }
    });
    return m;
  }, [path, total]);

  const activeHoleObj = activeId !== null ? positionedHoles[activeId] : null;
  const activeUsageInfo = activeId !== null ? selectedMap.get(activeId) : null;

  const openPicker = (id: number) => {
    setActiveId(id);
    // Light it on the real board too, so the player can see which hole they're setting.
    onHolePreview?.(id);
    modalScale.setValue(0.9);
    modalOpacity.setValue(0);

    Animated.parallel([
      Animated.spring(modalScale, { toValue: 1, friction: 8, useNativeDriver: true }),
      Animated.timing(modalOpacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();
  };

  const closePicker = () => {
    Animated.parallel([
      Animated.timing(modalScale, { toValue: 0.9, duration: 130, useNativeDriver: true }),
      Animated.timing(modalOpacity, { toValue: 0, duration: 130, useNativeDriver: true }),
    ]).start(() => setActiveId(null));
  };

  const addStep = (id: number, hand: HandBit) => {
    if (!allowMultiple) {
      const existing = selectedMap.get(id);
      if (existing) {
        const next = path.map((s, i) => (i === existing.lastPos ? ([id, hand] as PathStep) : s));
        onChangePath(next);
      } else onChangePath([...(path || []), [id, hand]]);
    } else onChangePath([...(path || []), [id, hand]]);
    closePicker();
  };

  const removeLastOccurrence = (id: number) => {
    const prev = path || [];
    let last = -1;
    for (let i = prev.length - 1; i >= 0; i--) {
      if (prev[i]?.[0] === id) { last = i; break; }
    }
    if (last === -1) return closePicker();
    onChangePath(prev.filter((_, i) => i !== last));
    closePicker();
  };

  if (!total) {
    return (
      <View style={[styles.wrap, { alignItems: "center", paddingVertical: scale(40) }]} onLayout={onWrapLayout}>
        <Text style={{ color: colors.textFaint, fontWeight: "600" }}>Waiting for physical hold data...</Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap} onLayout={onWrapLayout}>
      {title ? <Text style={styles.boardTitle}>{title}</Text> : null}
      {statusText ? <Text style={styles.status}>{statusText}</Text> : null}

      {plates.length > 1 ? (
        <View style={styles.zoomBar}>
          <Text style={styles.zoomLabel}>
            {plates.length} modules · {total} holds
          </Text>
          <View style={styles.zoomButtons}>
            <Pressable
              onPress={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])}
              disabled={zoom === ZOOMS[0]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
              style={[styles.zoomBtn, zoom === ZOOMS[0] && styles.zoomDisabled]}
            >
              <Text style={styles.zoomBtnText}>−</Text>
            </Pressable>
            <Pressable
              onPress={() => setZoom(1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Fit to width"
              style={[styles.zoomBtn, styles.zoomFit, zoom === 1 && styles.zoomActive]}
            >
              <Text style={[styles.zoomBtnText, styles.zoomFitText]}>{zoom === 1 ? "Fit" : `${Math.round(zoom * 100)}%`}</Text>
            </Pressable>
            <Pressable
              onPress={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])}
              disabled={zoom === ZOOMS[ZOOMS.length - 1]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
              style={[styles.zoomBtn, zoom === ZOOMS[ZOOMS.length - 1] && styles.zoomDisabled]}
            >
              <Text style={styles.zoomBtnText}>+</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ScrollView
        horizontal
        scrollEnabled={overflows}
        showsHorizontalScrollIndicator={overflows}
        style={styles.boardScroll}
        contentContainerStyle={[styles.boardScrollContent, !overflows && styles.boardCentered]}
      >
      <View style={[styles.boardShell, { width: boardPixelWidth, height: boardPixelHeight }]}>
        {plates.map((p) => (
          <View
            key={p.key}
            pointerEvents="none"
            style={[styles.plate, { left: p.left, top: p.top, width: p.width, height: p.height, transform: [{ rotate: p.rotate }] }]}
          >
            {/* Shaped like the module board: its top-left corner (by holes 7 and 10) is cut off. */}
            <ChamferPlate
              width={p.width}
              height={p.height}
              chamfer={p.chamfer}
              radius={plateRadius}
              fill={colors.surfaceAlt}
              borderColor={colors.border}
              backdrop={colors.surface}
            >
            </ChamferPlate>
          </View>
        ))}
        {positionedHoles.map((item) => {
          const selected = selectedMap.get(item.globalIndex);

          return (
            <Pressable
              key={item.globalIndex}
              onPress={() => openPicker(item.globalIndex)}
              accessibilityRole="button"
              accessibilityLabel={`Hold ${item.displayNumber}${selected ? `, step ${selected.lastPos + 1}, ${selected.lastHand === 0 ? "left" : "right"} hand` : ""}`}
              style={({ pressed }) => [
                styles.holeWrap,
                { width: holeSize, height: holeSize, left: item.pixelX, top: item.pixelY },
                pressed && styles.holePressed,
              ]}
            >
              {selected || activeId === item.globalIndex ? <PulsingGlow size={holeSize} lit={activeId === item.globalIndex} /> : null}

              <View
                style={[
                  styles.hole,
                  { width: holeSize, height: holeSize, borderRadius: holeSize / 2 },
                  selected && styles.holeSelected,
                  activeId === item.globalIndex && styles.holeLit,
                ]}
              >
                <Text
                  style={[
                    styles.holeText,
                    { fontSize: Math.max(scale(9), holeSize * (isTablet ? 0.32 : 0.34)) },
                    selected && styles.holeTextSelected,
                    activeId === item.globalIndex && styles.holeTextLit,
                  ]}
                >
                  {item.displayNumber}
                </Text>

                {selected ? (
                  <>
                    <View style={styles.stepBadge}>
                      <Text style={styles.stepBadgeText}>{selected.lastPos + 1}</Text>
                    </View>
                    <View style={[styles.handBadge, selected.lastHand === 0 ? styles.handLeft : styles.handRight]}>
                      <Text style={styles.handBadgeText}>{selected.lastHand === 0 ? "L" : "R"}</Text>
                    </View>
                  </>
                ) : null}
              </View>
            </Pressable>
          );
        })}
        {/* Each peg board's number, over the holes at the bottom right, turned with its plate. */}
        {plates.length > 1
          ? plates.map((p) => (
              <View
                key={`tag-${p.key}`}
                pointerEvents="none"
                style={[styles.plate, { left: p.left, top: p.top, width: p.width, height: p.height, transform: [{ rotate: p.rotate }] }]}
              >
                <View style={styles.plateTagSpot}>
                  <View style={styles.plateTag}>
                    <Text style={styles.plateLabel}>P{p.index}</Text>
                  </View>
                </View>
              </View>
            ))
          : null}
      </View>
      </ScrollView>

      {overflows ? <Text style={styles.hint}>Swipe sideways to see the whole arena.</Text> : null}
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <SequenceBar path={path} onClear={() => onChangePath([])} />

      {/* OLED DARK PICKER MODAL */}
      <Modal transparent visible={activeId !== null} animationType="none" onRequestClose={closePicker}>
        <Pressable style={styles.backdrop} onPress={closePicker}>
          <Animated.View style={[styles.modalCard, { opacity: modalOpacity, transform: [{ scale: modalScale }] }]}>
            <Pressable onPress={(e) => e.stopPropagation()}>
              <View style={styles.litRow}>
                <View style={styles.litDot} />
                <Text style={styles.litText}>{onHolePreview ? "Blinking on the arena now" : "Highlighted on the arena above"}</Text>
              </View>
              <Text style={styles.modalTitle}>Hold {activeHoleObj?.displayNumber}</Text>
              
              <Text style={styles.modalSub}>
                {activeHoleObj ? `[Peg board #${activeHoleObj.moduleIndex} • Peg ${activeHoleObj.localHoleIndex + 1}]` : ""} 
                {activeUsageInfo ? ` • Used ${activeUsageInfo.positions.length}×` : " • Unused"}
              </Text>

              <View style={styles.modalActions}>
                <Pressable style={[styles.handBtn, styles.leftBtn]} onPress={() => activeId !== null && addStep(activeId, 0)}>
                  <Text style={styles.handBtnText}>Left hand</Text>
                </Pressable>
                <Pressable style={[styles.handBtn, styles.rightBtn]} onPress={() => activeId !== null && addStep(activeId, 1)}>
                  <Text style={styles.handBtnText}>Right hand</Text>
                </Pressable>
              </View>

              {activeId !== null && selectedMap.has(activeId) ? (
                <Pressable style={styles.removeBtn} onPress={() => removeLastOccurrence(activeId)}>
                  <Text style={styles.removeBtnText}>Remove last use</Text>
                </Pressable>
              ) : null}

              <Pressable style={styles.closeBtn} onPress={closePicker}>
                <Text style={styles.closeBtnText}>Cancel</Text>
              </Pressable>
            </Pressable>
          </Animated.View>
        </Pressable>
      </Modal>
    </View>
  );
}

const getResponsiveStyles = (s: (val: number) => number, c: ThemeColors) =>
  StyleSheet.create({
    wrap: { 
      width: "100%", 
      backgroundColor: "transparent", 
      alignItems: "center" 
    },
    status: { color: c.textMuted, fontSize: s(12), fontWeight: "700", marginBottom: s(10) },
    boardTitle: { color: c.text, fontWeight: "800", fontSize: s(12), letterSpacing: 1, marginBottom: s(14) },
    
    // Canvas Container
    boardShell: { 
      alignSelf: "center", 
      position: "relative", 
      backgroundColor: c.surface, 
      borderRadius: s(24), 
      borderWidth: 1, 
      borderColor: c.border,
      overflow: "visible",
    },
    holeWrap: { position: "absolute" },
    boardScroll: { alignSelf: "stretch", flexGrow: 0 },
    boardScrollContent: { paddingVertical: s(8), paddingHorizontal: s(2) },
    boardCentered: { flexGrow: 1, justifyContent: "center" },
    zoomBar: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: s(6) },
    zoomLabel: { color: c.textMuted, fontSize: s(11), fontWeight: "700" },
    zoomButtons: { flexDirection: "row", alignItems: "center", gap: s(6) },
    zoomBtn: { minWidth: s(34), height: s(34), borderRadius: s(17), borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: s(8) },
    zoomFit: { minWidth: s(56) },
    zoomActive: { borderColor: c.accent },
    zoomDisabled: { opacity: 0.35 },
    zoomBtnText: { color: c.text, fontSize: s(16), fontWeight: "800" },
    zoomFitText: { fontSize: s(11) },
    holePressed: { transform: [{ scale: 0.92 }] },
    // One module: a plate behind its holes, like the physical board (drawn by ChamferPlate).
    plate: {
      position: "absolute",
    },
    // Top right: the top-left corner is the cut one.
    // The tag itself (placed by plateTagSpot).
    // The plate's bottom right: no hole there on a standard peg board (and drawn over the holes anyway).
    plateTagSpot: { position: "absolute", right: s(4), bottom: s(4) },
    plateTag: {
      paddingHorizontal: s(6),
      paddingVertical: s(1),
      borderRadius: s(7),
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.surface,
    },
    plateLabel: { color: c.text, fontSize: s(10), fontWeight: "800", letterSpacing: 0.6 },
    
    // Matte dark unselected peg vs Neon selected peg
    hole: { 
      backgroundColor: c.bg, 
      alignItems: "center", 
      justifyContent: "center", 
      borderWidth: 1,
      borderColor: c.border,
    },
    holeSelected: { 
      borderWidth: 2, 
      borderColor: c.border, 
      backgroundColor: c.accent,
      shadowColor: c.accent,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.8,
      shadowRadius: 10,
      elevation: 6,
    },
    holeText: { color: c.textFaint, fontWeight: "800" },
    // The hole being set (picker open): lit like the LED on the board.
    holeLit: { backgroundColor: c.warning, borderColor: c.warning, borderWidth: 2, shadowColor: c.warning, shadowOpacity: 0.9, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
    holeTextLit: { color: "#111111" },
    litRow: { flexDirection: "row", alignItems: "center", gap: s(8), marginBottom: s(10) },
    litDot: { width: s(10), height: s(10), borderRadius: s(5), backgroundColor: c.warning, shadowColor: c.warning, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
    litText: { color: c.warning, fontSize: s(11), fontWeight: "800", letterSpacing: 0.4 },
    holeTextSelected: { color: c.onAccent },
    
    // Step indicator badges
    stepBadge: { position: "absolute", top: s(-6), right: s(-6), minWidth: s(18), height: s(18), borderRadius: s(9), paddingHorizontal: s(4), backgroundColor: c.text, alignItems: "center", justifyContent: "center" },
    stepBadgeText: { color: c.bg, fontSize: s(9), fontWeight: "900" },
    handBadge: { position: "absolute", bottom: s(-6), paddingHorizontal: s(5), height: s(16), borderRadius: s(8), alignItems: "center", justifyContent: "center" },
    handLeft: { backgroundColor: c.handLeft },
    handRight: { backgroundColor: c.handRight },
    handBadgeText: { color: c.onDanger, fontSize: s(8), fontWeight: "900" },
    
    hint: { marginTop: s(14), color: c.textFaint, fontSize: s(11), textAlign: "center" },
    
    // Bottom Sequence Strip
    sequenceWrap: { width: "100%", marginTop: s(16), backgroundColor: c.surface, borderRadius: s(18), borderWidth: 1, borderColor: c.border, padding: s(16) },
    sequenceHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: s(12) },
    sequenceTitle: { color: c.textMuted, fontSize: s(10), fontWeight: "800", letterSpacing: 0.8 },
    sequenceClear: { color: c.danger, fontWeight: "700", fontSize: s(11), letterSpacing: 0.5 },
    sequenceTrack: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: s(6) },
    sequenceItem: { flexDirection: "row", alignItems: "center" },
    sequenceNode: { width: s(26), height: s(26), borderRadius: s(13), backgroundColor: c.surfaceAlt, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.border },
    sequenceNodeText: { color: c.text, fontWeight: "700", fontSize: s(11) },
    sequenceHand: { marginLeft: s(4), fontSize: s(11), fontWeight: "800" },
    textLeft: { color: c.handLeftText },
    textRight: { color: c.handRightText },
    sequenceArrow: { marginHorizontal: s(6), color: c.textFaint, fontWeight: "700" },
    
    // Modal Overlay
    // A light backdrop and the picker at the bottom, so the lit hole stays in view above it.
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.25)", justifyContent: "flex-end", padding: s(16), paddingBottom: s(28) },
    modalCard: { backgroundColor: c.surface, borderRadius: s(24), borderWidth: 1, borderColor: c.border, padding: s(22) },
    modalTitle: { color: c.text, fontSize: s(14), fontWeight: "800", letterSpacing: 0.5 },
    modalSub: { color: c.textMuted, fontSize: s(11), marginTop: s(4), marginBottom: s(18) },
    modalActions: { flexDirection: "row", gap: s(12) },
    handBtn: { flex: 1, height: s(50), borderRadius: s(14), alignItems: "center", justifyContent: "center" },
    leftBtn: { backgroundColor: c.handLeft },
    rightBtn: { backgroundColor: c.handRight },
    handBtnText: { color: c.onDanger, fontSize: s(11), fontWeight: "800", letterSpacing: 0.5 },
    removeBtn: { marginTop: s(12), height: s(48), borderRadius: s(14), alignItems: "center", justifyContent: "center", backgroundColor: c.dangerSoft, borderWidth: 1, borderColor: c.danger },
    removeBtnText: { color: c.danger, fontWeight: "700", fontSize: s(11), letterSpacing: 0.5 },
    closeBtn: { marginTop: s(12), height: s(44), alignItems: "center", justifyContent: "center" },
    closeBtnText: { color: c.textFaint, fontWeight: "700", fontSize: s(12) },
  });