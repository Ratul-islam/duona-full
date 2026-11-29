import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useReduceMotion } from "@/src/settings/appSettings";
import { plateOf, type Plate } from "@/src/ui/routes/boardGeometry";
import { CHAMFER_CELLS, ChamferPlate } from "@/src/ui/routes/ChamferPlate";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";

type HandBit = 0 | 1;
type PathStep = [number, HandBit];

export interface HolePosition {
  index: number;
  x: number;
  y: number;
}

export interface HardwareModule {
  _id: string;
  index: number;
  isActive: boolean;
  holePositions: HolePosition[];
}

/** Where a hole is used in the route: its step numbers (1-based) and the hand of its first step. */
type Use = { steps: number[]; hand: HandBit };

/** Board drawing at zoom 1: px per board cell, plate padding (cells), margin around the board (cells). */
const CELL = 46;
const HOLE = 0.78;
const PLATE_PAD = 0.75;
const MARGIN = 0.6;
/** Most you can zoom in, as a multiple of zoom 1. */
const MAX_ZOOM = 2.2;
/** A big board opens zoomed onto the route (never closer than this). */
const FOCUS_MAX_ZOOM = 1.15;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const SETTLE = { duration: 400, dampingRatio: 1 } as const;
const REPLAY_STEP_MS = 520;
/** Space kept clear around the board inside its frame (px), so nothing touches the edge. */
const EDGE = 14;

/** Entering animation: fades in while growing from `from` (never from 0), after `delay` ms. */
function popIn(delay: number, from = 0.6) {
  return () => {
    "worklet";
    const t = { duration: 220, easing: EASE_OUT };
    return {
      initialValues: { opacity: 0, transform: [{ scale: from }] },
      animations: { opacity: withDelay(delay, withTiming(1, t)), transform: [{ scale: withDelay(delay, withTiming(1, t)) }] },
    };
  };
}

/**
 * The route drawn on the board it's played on: every active module on its plate (the module board's shape,
 * laid out as the owner arranged it), every hole numbered as the board numbers them, the route's holes in their
 * hand's colour with their step number, and a line tracing it.
 *
 * Several modules make a big board: it can be dragged and pinch-zoomed (double-tap or Fit to see it whole), and
 * opens zoomed onto the route. The route's holes light up in order when it opens, and Replay plays it step by
 * step, as the board will. No motion with reduce motion on.
 */
export function BoardPreview({
  modules = [],
  path = [],
  loading = false,
  maxHeight = 440,
  onExpand,
  fullscreen = false,
}: {
  modules: HardwareModule[];
  path: PathStep[];
  loading?: boolean;
  /** The drawing's viewport never gets taller than this. */
  maxHeight?: number;
  /** Shows a full-screen button that calls this. */
  onExpand?: () => void;
  /** Drawn full screen: fills `maxHeight`, with a Fit button instead of full-screen. */
  fullscreen?: boolean;
}) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const reduce = useReduceMotion();
  const [viewW, setViewW] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w && Math.abs(w - viewW) > 1) setViewW(w);
  };

  // ---- Geometry at zoom 1 (px), in the board's own hole order ----
  const board = useMemo(() => {
    const active = [...modules].filter((m) => m.isActive !== false && m.holePositions?.length).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const holes: { x: number; y: number }[] = [];
    const plates: (Plate & { key: string; index: number })[] = [];
    for (const m of active) {
      const hs = [...m.holePositions].sort((a, b) => a.index - b.index);
      hs.forEach((h) => holes.push({ x: h.x, y: h.y }));
      plates.push({ key: m._id ?? String(m.index), index: m.index, ...plateOf(hs) });
    }
    if (!holes.length) return null;

    // Everything the drawing holds, plates included (a turned plate's corners reach past its holes).
    const xs: number[] = [];
    const ys: number[] = [];
    holes.forEach((h) => {
      xs.push(h.x);
      ys.push(h.y);
    });
    plates.forEach((p) => {
      const hw = p.w / 2 + PLATE_PAD;
      const hh = p.h / 2 + PLATE_PAD;
      const c = Math.abs(Math.cos(p.theta));
      const sn = Math.abs(Math.sin(p.theta));
      xs.push(p.cx - (hw * c + hh * sn), p.cx + (hw * c + hh * sn));
      ys.push(p.cy - (hw * sn + hh * c), p.cy + (hw * sn + hh * c));
    });
    const minX = Math.min(...xs) - MARGIN;
    const minY = Math.min(...ys) - MARGIN;
    const px = (x: number) => (x - minX) * CELL;
    const py = (y: number) => (y - minY) * CELL;
    return {
      width: (Math.max(...xs) + MARGIN - minX) * CELL,
      height: (Math.max(...ys) + MARGIN - minY) * CELL,
      pegs: holes.map((h, i) => ({ index: i, cx: px(h.x), cy: py(h.y) })),
      plates: plates.map((p) => ({
        key: p.key,
        index: p.index,
        w: (p.w + PLATE_PAD * 2) * CELL,
        h: (p.h + PLATE_PAD * 2) * CELL,
        left: px(p.cx) - ((p.w + PLATE_PAD * 2) * CELL) / 2,
        top: py(p.cy) - ((p.h + PLATE_PAD * 2) * CELL) / 2,
        rotate: `${(-p.theta * 180) / Math.PI}deg`,
      })),
      modules: active.length,
    };
  }, [modules]);

  const uses = useMemo(() => {
    const map = new Map<number, Use>();
    (path || []).forEach((step, pos) => {
      const idx = Number(step?.[0]);
      const hand = Number(step?.[1]) as HandBit;
      if (!Number.isFinite(idx) || (hand !== 0 && hand !== 1)) return;
      const u = map.get(idx);
      if (u) u.steps.push(pos + 1);
      else map.set(idx, { steps: [pos + 1], hand });
    });
    return map;
  }, [path]);

  // One segment per move between two different holes; `step` is the move's step number (for replay).
  const segments = useMemo(() => {
    if (!board) return [];
    const byIndex = new Map(board.pegs.map((p) => [p.index, p]));
    const out: { key: string; step: number; left: number; top: number; length: number; angle: number }[] = [];
    for (let i = 1; i < (path || []).length; i++) {
      const a = byIndex.get(Number(path[i - 1]?.[0]));
      const b = byIndex.get(Number(path[i]?.[0]));
      if (!a || !b || a === b) continue;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const length = Math.hypot(dx, dy);
      out.push({ key: `${i}`, step: i + 1, left: (a.cx + b.cx) / 2 - length / 2, top: (a.cy + b.cy) / 2 - 2, length, angle: Math.atan2(dy, dx) });
    }
    return out;
  }, [board, path]);

  // ---- Viewport and zoom ----
  // Fitted inside the frame with EDGE all round.
  const fitScale = board && viewW ? Math.min((viewW - EDGE * 2) / board.width, (maxHeight - EDGE * 2) / board.height, 1) : 1;
  // Full screen: all the height there is. In the card: only as tall as the board needs (plus its margin).
  const viewH = board ? (fullscreen ? maxHeight : Math.min(maxHeight, Math.max(180, board.height * fitScale + EDGE * 2))) : 180;
  const minScale = fitScale;
  const maxScale = Math.max(fitScale * 1.5, MAX_ZOOM * Math.min(1, fitScale * 2.5), 1.2);

  // The route's own box, to open a big board zoomed onto it.
  const focus = useMemo(() => {
    if (!board || !viewW) return null;
    const pts = [...uses.keys()].map((i) => board.pegs[i]).filter(Boolean);
    if (!pts.length) return null;
    const pad = CELL * 1.4;
    const x0 = Math.min(...pts.map((p) => p.cx)) - pad;
    const x1 = Math.max(...pts.map((p) => p.cx)) + pad;
    const y0 = Math.min(...pts.map((p) => p.cy)) - pad;
    const y1 = Math.max(...pts.map((p) => p.cy)) + pad;
    const sc = Math.max(minScale, Math.min(FOCUS_MAX_ZOOM, (viewW - EDGE * 2) / (x1 - x0), (viewH - EDGE * 2) / (y1 - y0)));
    return { scale: sc, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }, [board, uses, viewW, viewH, minScale]);

  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const bw = board?.width ?? 0;
  const bh = board?.height ?? 0;
  const [zoomed, setZoomed] = useState(false);

  /** Keeps the board in the frame (its edges may come to EDGE from the frame's), or centred when it fits. */
  const clampX = useCallback(
    (x: number, sc: number) => {
      "worklet";
      const w = bw * sc;
      return w <= viewW - EDGE * 2 ? (viewW - w) / 2 : Math.min(EDGE, Math.max(viewW - w - EDGE, x));
    },
    [bw, viewW]
  );
  const clampY = useCallback(
    (y: number, sc: number) => {
      "worklet";
      const h = bh * sc;
      return h <= viewH - EDGE * 2 ? (viewH - h) / 2 : Math.min(EDGE, Math.max(viewH - h - EDGE, y));
    },
    [bh, viewH]
  );

  /** Shows the board at `sc`, with board point (cx, cy) in the middle of the viewport. */
  const showAt = useCallback(
    (sc: number, cx: number, cy: number, animate: boolean) => {
      const x = clampX(viewW / 2 - cx * sc, sc);
      const y = clampY(viewH / 2 - cy * sc, sc);
      if (animate && !reduce) {
        const t = { duration: 300, easing: EASE_OUT };
        scale.set(withTiming(sc, t));
        tx.set(withTiming(x, t));
        ty.set(withTiming(y, t));
      } else {
        scale.set(sc);
        tx.set(x);
        ty.set(y);
      }
      setZoomed(sc > minScale + 0.01);
    },
    [clampX, clampY, viewW, viewH, reduce, scale, tx, ty, minScale]
  );

  const fitAll = useCallback((animate: boolean) => showAt(minScale, bw / 2, bh / 2, animate), [showAt, minScale, bw, bh]);
  const focusRoute = useCallback(
    (animate: boolean) => (focus ? showAt(focus.scale, focus.cx, focus.cy, animate) : fitAll(animate)),
    [focus, showAt, fitAll]
  );

  // Opening (and whenever the board or size changes): a big board zoomed onto the route, else the whole board.
  // Before the frame is painted, so it never shows at the wrong zoom first.
  const placedFor = useRef("");
  useLayoutEffect(() => {
    if (!board || !viewW) return;
    const key = `${bw}x${bh}@${viewW}x${viewH}`;
    if (placedFor.current === key) return;
    placedFor.current = key;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- places the board once its size is known
    if (focus && focus.scale > minScale * 1.25) focusRoute(false);
    else fitAll(false);
  }, [board, viewW, viewH, bw, bh, focus, minScale, focusRoute, fitAll]);

  const canZoom = maxScale > minScale + 0.01;
  const markZoomed = useCallback((on: boolean) => setZoomed(on), []);

  const gesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .enabled(canZoom)
      .onStart(() => {
        startScale.set(scale.get());
        startX.set(tx.get());
        startY.set(ty.get());
      })
      .onUpdate((e) => {
        const next = Math.min(maxScale * 1.1, Math.max(minScale * 0.9, startScale.get() * e.scale));
        const k = next / startScale.get();
        scale.set(next);
        // The point under the fingers stays under them.
        tx.set(e.focalX - (e.focalX - startX.get()) * k);
        ty.set(e.focalY - (e.focalY - startY.get()) * k);
      })
      .onEnd(() => {
        const sc = Math.min(maxScale, Math.max(minScale, scale.get()));
        scale.set(withSpring(sc, SETTLE));
        tx.set(withSpring(clampX(tx.get(), sc), SETTLE));
        ty.set(withSpring(clampY(ty.get(), sc), SETTLE));
        scheduleOnRN(markZoomed, sc > minScale + 0.01);
      });

    // Dragging only once zoomed in (or on a board bigger than the card), so the card still scrolls otherwise.
    const pan = Gesture.Pan()
      .enabled(zoomed)
      .minDistance(4)
      .maxPointers(1)
      .onStart(() => {
        startX.set(tx.get());
        startY.set(ty.get());
      })
      .onUpdate((e) => {
        const sc = scale.get();
        const x = startX.get() + e.translationX;
        const y = startY.get() + e.translationY;
        // Past the edge it gives, with resistance.
        const cx = clampX(x, sc);
        const cy = clampY(y, sc);
        tx.set(cx + (x - cx) * 0.3);
        ty.set(cy + (y - cy) * 0.3);
      })
      .onEnd((e) => {
        const sc = scale.get();
        tx.set(withSpring(clampX(tx.get() + e.velocityX * 0.12, sc), { ...SETTLE, dampingRatio: 0.9 }));
        ty.set(withSpring(clampY(ty.get() + e.velocityY * 0.12, sc), { ...SETTLE, dampingRatio: 0.9 }));
      });

    const doubleTap = Gesture.Tap()
      .enabled(canZoom)
      .numberOfTaps(2)
      .onEnd((e) => {
        const sc = scale.get();
        if (sc > minScale + 0.01) {
          // Zoomed in: back to the whole board.
          const x = clampX(0, minScale);
          const y = clampY(0, minScale);
          scale.set(withTiming(minScale, { duration: 300, easing: EASE_OUT }));
          tx.set(withTiming(x, { duration: 300, easing: EASE_OUT }));
          ty.set(withTiming(y, { duration: 300, easing: EASE_OUT }));
          scheduleOnRN(markZoomed, false);
        } else {
          // Zoom in on the tapped spot.
          const next = Math.min(maxScale, Math.max(minScale * 2, 1));
          const k = next / sc;
          const x = clampX(e.x - (e.x - tx.get()) * k, next);
          const y = clampY(e.y - (e.y - ty.get()) * k, next);
          scale.set(withTiming(next, { duration: 300, easing: EASE_OUT }));
          tx.set(withTiming(x, { duration: 300, easing: EASE_OUT }));
          ty.set(withTiming(y, { duration: 300, easing: EASE_OUT }));
          scheduleOnRN(markZoomed, true);
        }
      });

    return Gesture.Simultaneous(pinch, pan, doubleTap);
  }, [canZoom, zoomed, minScale, maxScale, clampX, clampY, markZoomed, scale, tx, ty, startScale, startX, startY]);

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  const zoomBy = (factor: number) => {
    const cur = scale.get();
    const next = Math.min(maxScale, Math.max(minScale, cur * factor));
    // Around the middle of what's on screen now.
    const cx = (viewW / 2 - tx.get()) / cur;
    const cy = (viewH / 2 - ty.get()) / cur;
    showAt(next, cx, cy, true);
  };

  // ---- Replay: the route's steps one by one, as the board lights them ----
  const [replayStep, setReplayStep] = useState(0); // 0 = not replaying
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopReplay = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setReplayStep(0);
  }, []);
  useEffect(() => stopReplay, [stopReplay]);
  // A different route: stop replaying the old one.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the replay when the route changes
  useEffect(() => stopReplay(), [path, stopReplay]);
  const startReplay = () => {
    if (!path.length) return;
    if (timer.current) return stopReplay();
    setReplayStep(1);
    timer.current = setInterval(() => {
      setReplayStep((n) => {
        if (n >= path.length) {
          if (timer.current) clearInterval(timer.current);
          timer.current = null;
          return 0;
        }
        return n + 1;
      });
    }, REPLAY_STEP_MS);
  };
  const replaying = replayStep > 0;
  const currentHole = replaying ? Number(path[replayStep - 1]?.[0]) : -1;
  const currentHand = replaying ? Number(path[replayStep - 1]?.[1]) : -1;

  const firstHole = path?.length ? Number(path[0][0]) : -1;
  const lastHole = path?.length ? Number(path[path.length - 1][0]) : -1;
  const missing = useMemo(() => (board ? [...uses.keys()].filter((i) => i >= board.pegs.length).length : 0), [uses, board]);
  const stagger = Math.max(25, Math.min(70, Math.round(700 / Math.max(1, uses.size))));

  let body: React.ReactNode;
  if (loading) {
    body = (
      <View style={[s.placeholder, { height: 180 }]}>
        <ActivityIndicator size="small" color={colors.accentText} />
        <Text style={s.placeholderText}>Loading the arena…</Text>
      </View>
    );
  } else if (!board) {
    body = (
      <View style={[s.placeholder, { height: 160 }]}>
        <Ionicons name="grid-outline" size={22} color={colors.textFaint} />
        <Text style={s.placeholderText}>{viewW ? "This arena has no holes mapped yet." : " "}</Text>
      </View>
    );
  } else {
    const hole = CELL * HOLE;
    body = (
      <GestureHandlerRootView style={{ height: viewH }}>
        <GestureDetector gesture={gesture}>
          <View style={[s.viewport, { height: viewH }]} collapsable={false}>
            <Animated.View style={[s.content, { width: board.width, height: board.height }, contentStyle]}>
              {board.plates.map((p) => (
                <ChamferPlate
                  key={p.key}
                  width={p.w}
                  height={p.h}
                  chamfer={CHAMFER_CELLS * CELL}
                  radius={16}
                  fill={colors.surface}
                  borderColor={colors.border}
                  backdrop={colors.bg}
                  style={{ position: "absolute", left: p.left, top: p.top, transform: [{ rotate: p.rotate }] }}
                >
                </ChamferPlate>
              ))}

              {segments.map((seg) => {
                const lit = !replaying || seg.step <= replayStep;
                return (
                  <View
                    key={seg.key}
                    style={[
                      s.segment,
                      { left: seg.left, top: seg.top, width: seg.length, transform: [{ rotate: `${seg.angle}rad` }] },
                      !lit && s.segmentDim,
                      replaying && seg.step === replayStep && { backgroundColor: colors.accent, opacity: 0.9 },
                    ]}
                  />
                );
              })}

              {board.pegs.map((p) => {
                const use = uses.get(p.index);
                const box = { width: hole, height: hole, borderRadius: hole / 2, left: p.cx - hole / 2, top: p.cy - hole / 2 };
                if (!use) {
                  return (
                    <View key={p.index} style={[s.hole, box]}>
                      <Text style={s.holeNumber}>{p.index + 1}</Text>
                    </View>
                  );
                }
                const isStart = p.index === firstHole;
                const isFinish = p.index === lastHole && !isStart;
                const isCurrent = p.index === currentHole;
                // While replaying: holes not reached yet are dim; the current one glows in its hand's colour.
                const reached = !replaying || use.steps[0] <= replayStep;
                const hand = isCurrent ? currentHand : use.hand;
                const handColor = hand === 0 ? colors.handLeft : colors.handRight;
                const order = use.steps[0] - 1;
                return (
                  <Animated.View
                    key={p.index}
                    entering={reduce ? undefined : popIn(120 + order * stagger)}
                    style={[s.holeWrap, box, !reached && s.notReached]}
                  >
                    {isStart ? <View style={[s.startRing, { borderRadius: hole }]} /> : null}
                    <View style={[s.halo, { borderRadius: hole, backgroundColor: handColor }, isCurrent && s.haloCurrent]} />
                    <View style={[s.holeOn, { borderRadius: hole / 2, backgroundColor: handColor }]}>
                      <Text style={s.stepNumber}>{isCurrent ? replayStep : use.steps[0]}</Text>
                    </View>
                    {use.steps.length > 1 && !isCurrent ? (
                      <View style={s.repeat}>
                        <Text style={s.repeatText}>×{use.steps.length}</Text>
                      </View>
                    ) : null}
                    {isFinish ? (
                      <View style={s.finish}>
                        <Ionicons name="flag" size={12} color={colors.bg} />
                      </View>
                    ) : null}
                  </Animated.View>
                );
              })}

              {/* Each peg board's number, over the holes at the bottom right, turned with its plate. */}
              {board.modules > 1
                ? board.plates.map((p) => (
                    <View
                      key={`tag-${p.key}`}
                      pointerEvents="none"
                      style={{ position: "absolute", left: p.left, top: p.top, width: p.w, height: p.h, transform: [{ rotate: p.rotate }] }}
                    >
                      <View style={s.plateTagSpot}>
                        <View style={s.plateTag}>
                          <Text style={s.plateLabel}>P{p.index}</Text>
                        </View>
                      </View>
                    </View>
                  ))
                : null}
            </Animated.View>

            {replaying && currentHand >= 0 ? (
              <View style={[s.handTag, { backgroundColor: currentHand === 0 ? colors.handLeft : colors.handRight }]} pointerEvents="none">
                <Ionicons name={currentHand === 0 ? "hand-left" : "hand-right"} size={12} color="#FFFFFF" />
                <Text style={s.handTagText}>{currentHand === 0 ? "Left hand" : "Right hand"}</Text>
              </View>
            ) : null}
          </View>
        </GestureDetector>
      </GestureHandlerRootView>
    );
  }
  // Controls under the board, never over it: Replay on the left, zoom and full screen on the right.
  const controlsStrip =
    board && !loading && (path.length || canZoom || onExpand) ? (
      <View style={s.controls}>
        {path.length ? (
          <Pressable
            onPress={startReplay}
            accessibilityRole="button"
            accessibilityLabel={replaying ? "Stop replay" : "Replay the route step by step"}
            style={({ pressed }) => [s.replay, { backgroundColor: replaying ? colors.text : colors.accent }, pressed && s.pressed]}
          >
            <Ionicons name={replaying ? "stop" : "play"} size={13} color={replaying ? colors.bg : colors.onAccent} />
            <Text style={[s.replayText, { color: replaying ? colors.bg : colors.onAccent }]}>
              {replaying ? `Step ${replayStep} / ${path.length}` : "Replay"}
            </Text>
          </Pressable>
        ) : null}
        {canZoom || onExpand ? (
          <View style={s.zoomGroup}>
            {canZoom ? <ZoomButton icon="remove" label="Zoom out" onPress={() => zoomBy(1 / 1.5)} s={s} color={colors.text} /> : null}
            {canZoom ? <ZoomButton icon="add" label="Zoom in" onPress={() => zoomBy(1.5)} s={s} color={colors.text} /> : null}
            {fullscreen ? (
              <ZoomButton icon="scan-outline" label="Show the whole arena" onPress={() => fitAll(true)} s={s} color={colors.text} />
            ) : onExpand ? (
              <ZoomButton icon="expand" label="Full screen" onPress={onExpand} s={s} color={colors.text} />
            ) : null}
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <View style={[s.card, fullscreen && s.cardFull]} onLayout={onLayout}>
      {body}
      {controlsStrip}

      <View style={s.legend}>
        <LegendDot color={colors.handLeft} label="Left" s={s} />
        <LegendDot color={colors.handRight} label="Right" s={s} />
        <View style={s.legendItem}>
          <View style={[s.legendRing, { borderColor: colors.accent }]} />
          <Text style={s.legendText}>Start</Text>
        </View>
        <View style={s.legendItem}>
          <Ionicons name="flag" size={11} color={colors.text} />
          <Text style={s.legendText}>Finish</Text>
        </View>
        {board ? (
          <Text style={s.legendCount}>
            {canZoom ? (zoomed ? "Drag to explore" : "Pinch to zoom") : `${board.pegs.length} holes`}
          </Text>
        ) : null}
      </View>

      {missing > 0 && !loading ? (
        <View style={s.warn}>
          <Ionicons name="alert-circle" size={14} color={colors.warning} />
          <Text style={s.warnText}>
            {missing === 1 ? "1 hole in this route isn't" : `${missing} holes in this route aren't`} on this board.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ZoomButton({
  icon,
  label,
  onPress,
  s,
  color,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  s: ReturnType<typeof makeStyles>;
  color: string;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={4} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.zoomBtn, pressed && s.pressed]}>
      <Ionicons name={icon} size={16} color={color} />
    </Pressable>
  );
}

function LegendDot({ color, label, s }: { color: string; label: string; s: ReturnType<typeof makeStyles> }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.legendDot, { backgroundColor: color }]} />
      <Text style={s.legendText}>{label}</Text>
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    cardFull: { borderRadius: 0, borderWidth: 0, flex: 1 },
    card: {
      width: "100%",
      backgroundColor: c.bg,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
    },
    viewport: { width: "100%", overflow: "hidden" },
    content: { position: "absolute", left: 0, top: 0, transformOrigin: "top left" },
    placeholder: { alignItems: "center", justifyContent: "center", gap: 8 },
    placeholderText: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 },

    // The tag itself (placed by plateTagSpot).
    // The plate's bottom right: no hole there on a standard peg board (and drawn over the holes anyway).
    plateTagSpot: { position: "absolute", right: 6, bottom: 6 },
    plateTag: {
      paddingHorizontal: 7,
      paddingVertical: 1,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.surface,
    },
    plateLabel: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 13, letterSpacing: 0.6 },
    segment: { position: "absolute", height: 4, borderRadius: 2, backgroundColor: c.textMuted, opacity: 0.45 },
    segmentDim: { opacity: 0.12 },

    hole: {
      position: "absolute",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceAlt,
      borderWidth: 1,
      borderColor: c.borderStrong,
    },
    holeNumber: { color: c.textFaint, fontFamily: fonts.semibold, fontSize: 13 },

    holeWrap: { position: "absolute" },
    notReached: { opacity: 0.25 },
    holeOn: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
    halo: { position: "absolute", top: -4, left: -4, right: -4, bottom: -4, opacity: 0.22 },
    haloCurrent: { top: -9, left: -9, right: -9, bottom: -9, opacity: 0.4 },
    stepNumber: { color: "#FFFFFF", fontFamily: fonts.condensedBold, fontSize: 16 },
    startRing: { position: "absolute", top: -5, left: -5, right: -5, bottom: -5, borderWidth: 2.5, borderColor: c.accent },
    repeat: {
      position: "absolute",
      top: -7,
      right: -9,
      paddingHorizontal: 5,
      height: 18,
      minWidth: 20,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.text,
    },
    repeatText: { color: c.bg, fontFamily: fonts.condensedBold, fontSize: 11 },
    finish: {
      position: "absolute",
      bottom: -6,
      right: -6,
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.text,
    },

    // Under the board: Replay on the left, zoom and full screen on the right.
    controls: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      backgroundColor: c.surface,
    },
    replay: { flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 17 },
    replayText: { fontFamily: fonts.bold, fontSize: 12.5 },
    zoomGroup: { marginLeft: "auto", flexDirection: "row", borderRadius: 17, overflow: "hidden", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    zoomBtn: { width: 36, height: 34, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.75 },
    handTag: {
      position: "absolute",
      top: 10,
      left: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      height: 26,
      borderRadius: 13,
    },
    handTagText: { color: "#FFFFFF", fontFamily: fonts.bold, fontSize: 12 },

    legend: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: 14,
      rowGap: 6,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      backgroundColor: c.surface,
    },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
    legendDot: { width: 9, height: 9, borderRadius: 5 },
    legendRing: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
    legendText: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 },
    legendCount: { marginLeft: "auto", color: c.textFaint, fontFamily: fonts.medium, fontSize: 12 },

    warn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingBottom: 10, backgroundColor: c.surface },
    warnText: { flex: 1, color: c.warning, fontFamily: fonts.medium, fontSize: 12 },
  });
