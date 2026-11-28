import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector, type GestureType } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  LayoutAnimationConfig,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import type { IHolePosition } from "../../src/masterDevice/msterDevice.types";
import { showAlert } from "../../src/ui/app/appAlert";
import { getErrorMessage } from "../../src/ui/auth/error";
import {
  BoardCanvas,
  CANVAS_PAD,
  HoleView,
  SENSORS_PER_MODULE,
  boardBounds,
  cellKey,
  normalizeHoles,
  otherModulesHoles,
  useBoardModules,
} from "../../src/ui/board/Board";
import { PresetSheet } from "../../src/ui/board/PresetSheet";
import { holesOrigin, matchPreset, placePreset, presetAt, type BoardPreset } from "../../src/ui/board/presets";
import { haptics } from "../../src/ui/haptics";
import { AppBar, AppBarMenu, AppBarTextButton, AppText, ErrorState, Screen, Skeleton } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";
import { useTheme } from "../../src/ui/theme/theme";

type Holes = IHolePosition[];
const HISTORY_LIMIT = 50;

/** The grid is drawn at this cell size and scaled to fit, so zooming in stays sharp. */
const CELL = 56;
const HOLE = Math.round(CELL * 0.8);
/** Where the grid starts inside the canvas: its padding plus its 1px border. */
const GRID_INSET = CANVAS_PAD + 1;
/** The largest a cell gets on screen when zoomed in. */
const MAX_SCREEN_CELL = 96;
/** Space kept between the grid and the edges of the view. */
const EDGE = 16;
/** Height of the floating toolbar plus the gap above it. */
const TOOLBAR_SPACE = 84;
/** How long a hole glows on screen after it's told to blink on the board. */
const LIT_MS = 2400;

const SNAP = { damping: 26, stiffness: 320, mass: 0.9 } as const;
const LIFT = { damping: 18, stiffness: 300 } as const;

/** The view's size and limits, and the "fitted" view: scale `fitS` at translation (`fx`, `fy`), framing this module. */
type Viewport = {
  W: number;
  H: number;
  vw: number;
  vh: number;
  bottom: number;
  minS: number;
  maxS: number;
  fitS: number;
  fx: number;
  fy: number;
};
type Bounds = { cols: number; rows: number; ox: number; oy: number };

function clamp(v: number, lo: number, hi: number) {
  "worklet";
  return Math.min(hi, Math.max(lo, v));
}

/** Allowed translation range on one axis: centred when the grid fits, otherwise edge to edge. */
function range(size: number, room: number): [number, number] {
  "worklet";
  // The half point of slack absorbs rounding, so a board that exactly fits counts as fitting.
  if (size + EDGE * 2 <= room + 0.5) {
    const mid = (room - size) / 2;
    return [mid, mid];
  }
  return [room - size - EDGE, EDGE];
}

export default function EditLayoutScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { macAddress, hardwareId } = useLocalSearchParams<{ macAddress: string; hardwareId: string }>();
  const { modules, loading, error, reload } = useBoardModules(macAddress);
  const module = modules.find((m) => m.hardwareId === hardwareId);

  const saved = useMemo(() => normalizeHoles(module?.holePositions), [module]);
  const [holes, setHoles] = useState<Holes>(saved);
  const [history, setHistory] = useState<Holes[]>([]);
  // Start from the saved map once it has loaded (and again after saving). Done during render, so the
  // holes appear in the same frame as the board instead of popping in one render later.
  const [prevSaved, setPrevSaved] = useState(saved);
  if (saved !== prevSaved) {
    setPrevSaved(saved);
    setHoles(saved);
    setHistory([]);
  }
  const [selected, setSelected] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [lit, setLit] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ id: number; tone: "info" | "danger" | "success"; text: string } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const preset = useMemo(() => matchPreset(holes), [holes]);

  // A module with no holes yet: offer the standard layouts first.
  const offered = useRef(false);
  useEffect(() => {
    if (!module || offered.current) return;
    offered.current = true;
    if (!module.holePositions?.length) setPresetsOpen(true);
  }, [module]);

  const dirty = JSON.stringify(holes) !== JSON.stringify(saved);

  // Don't lose an unsaved layout to a back gesture.
  useEffect(() => {
    return navigation.addListener("beforeRemove", (event: any) => {
      if (!dirty || saving) return;
      event.preventDefault();
      showAlert("Discard changes?", "Your hole layout hasn't been saved.", [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => navigation.dispatch(event.data.action) },
      ]);
    });
  }, [navigation, dirty, saving]);

  const others = useMemo(() => otherModulesHoles(modules, hardwareId), [modules, hardwareId]);
  // By the cell each hole is in: an angled layout's holes sit between grid lines.
  const otherByCell = useMemo(() => new Map(others.map((o) => [cellKey(Math.round(o.x), Math.round(o.y)), o.module])), [others]);
  const mineByCell = useMemo(() => new Map(holes.map((h) => [cellKey(Math.round(h.x), Math.round(h.y)), h.index])), [holes]);

  // The grid drawn: every module's holes with the same empty margin all round. (ox, oy) is the cell at its top-left.
  const { cols, rows, ox, oy } = boardBounds([holes, others]);
  // Hole numbers are sensor numbers: new holes take the lowest free one, and only the highest can be removed.
  const used = new Set(holes.map((h) => h.index));
  const nextIndex = Array.from({ length: SENSORS_PER_MODULE }, (_, i) => i).find((i) => !used.has(i)) ?? holes.length;
  const lastIndex = holes.reduce((max, h) => Math.max(max, h.index), -1);

  // ---- Messages --------------------------------------------------------------------------------
  const toastId = useRef(0);
  const flash = useCallback((text: string, tone: "info" | "danger" | "success" = "info") => {
    const id = ++toastId.current;
    setToast({ id, text, tone });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 2400);
  }, []);

  // ---- Blinking --------------------------------------------------------------------------------
  // One request at a time; if more come in meanwhile, only the latest is sent next.
  const blinkState = useRef({ inFlight: false, pending: null as number | null, litTimer: 0 as any, lastError: 0 });

  const sendBlink = useCallback(
    (index: number) => {
      const st = blinkState.current;
      st.inFlight = true;
      masterDeviceService
        .identifyHole(macAddress, hardwareId, index)
        .catch((e) => {
          // Don't repeat the same failure on every tap.
          if (Date.now() - st.lastError > 5000) flash(`Couldn't blink the hole: ${getErrorMessage(e)}`, "danger");
          st.lastError = Date.now();
        })
        .finally(() => {
          st.inFlight = false;
          if (st.pending !== null) {
            const next = st.pending;
            st.pending = null;
            sendBlink(next);
          }
        });
    },
    [macAddress, hardwareId, flash]
  );

  const blink = useCallback(
    (index: number) => {
      const st = blinkState.current;
      clearTimeout(st.litTimer);
      setLit(index);
      st.litTimer = setTimeout(() => setLit((cur) => (cur === index ? null : cur)), LIT_MS);
      if (st.inFlight) st.pending = index;
      else sendBlink(index);
    },
    [sendBlink]
  );

  useEffect(() => () => clearTimeout(blinkState.current.litTimer), []);

  // ---- Zoom and pan ----------------------------------------------------------------------------
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const view = useSharedValue<Viewport>({ W: 0, H: 0, vw: 0, vh: 0, bottom: 0, minS: 1, maxS: 1, fitS: 1, fx: 0, fy: 0 });
  const bounds = useSharedValue<Bounds>({ cols, rows, ox, oy });
  const [size, setSize] = useState({ vw: 0, vh: 0 });
  const fitted = useRef(false);

  // Gesture scratch values (UI thread).
  const lastX = useSharedValue(0);
  const lastY = useSharedValue(0);
  const lastScale = useSharedValue(1);
  const lastFX = useSharedValue(0);
  const lastFY = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);

  const W = cols * CELL + GRID_INSET * 2;
  const H = rows * CELL + GRID_INSET * 2;
  const bottom = TOOLBAR_SPACE + insets.bottom;

  const fit = useCallback(
    (animated: boolean) => {
      "worklet";
      const v = view.value;
      const s = v.fitS;
      scale.value = animated ? withTiming(s, { duration: 280 }) : s;
      tx.value = animated ? withTiming(v.fx, { duration: 280 }) : v.fx;
      ty.value = animated ? withTiming(v.fy, { duration: 280 }) : v.fy;
    },
    [scale, tx, ty, view]
  );

  /** Brings the view back inside its limits, and reports whether it's away from the fitted view. */
  const settle = useCallback(
    (vx: number, vy: number) => {
      "worklet";
      const v = view.value;
      const s = clamp(scale.value, v.minS, v.maxS);
      const [xLo, xHi] = range(v.W * s, v.vw);
      const [yLo, yHi] = range(v.H * s, v.vh - v.bottom);

      if (Math.abs(s - scale.value) > 0.0001) {
        // Zoomed past a limit: ease back around the point the fingers were on.
        const r = s / scale.value;
        scale.value = withTiming(s, { duration: 220 });
        tx.value = withTiming(clamp(focalX.value - (focalX.value - tx.value) * r, xLo, xHi), { duration: 220 });
        ty.value = withTiming(clamp(focalY.value - (focalY.value - ty.value) * r, yLo, yHi), { duration: 220 });
      } else {
        const glide = (sv: SharedValue<number>, lo: number, hi: number, velocity: number) => {
          if (sv.value < lo - 0.5 || sv.value > hi + 0.5) sv.value = withSpring(clamp(sv.value, lo, hi), SNAP);
          else if (Math.abs(velocity) > 50 && lo !== hi) sv.value = withDecay({ velocity, clamp: [lo, hi] });
        };
        glide(tx, xLo, xHi, vx);
        glide(ty, yLo, yHi, vy);
      }
      scheduleOnRN(setZoomed, Math.abs(s - v.fitS) > 0.02 || Math.abs(tx.value - v.fx) > 2 || Math.abs(ty.value - v.fy) > 2);
    },
    [scale, tx, ty, view, focalX, focalY]
  );

  // The grid grew or shrank on the left/top: move the view by the same amount, so nothing on screen jumps.
  const origin = useRef({ ox, oy });
  useLayoutEffect(() => {
    const prev = origin.current;
    origin.current = { ox, oy };
    if (prev.ox === ox && prev.oy === oy) return;
    tx.value += (ox - prev.ox) * CELL * scale.value;
    ty.value += (oy - prev.oy) * CELL * scale.value;
  }, [ox, oy, tx, ty, scale]);

  // What the fitted view frames: this module's holes and a cell around them, so it stays large however many
  // modules the board has (pinch out to see them all). A module with no holes yet: the whole board.
  const focus = useMemo(() => {
    if (!holes.length) return { x: 0, y: 0, w: W, h: H };
    const xs = holes.map((h) => h.x - ox);
    const ys = holes.map((h) => h.y - oy);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1);
    const x1 = Math.min(cols, Math.ceil(Math.max(...xs)) + 2);
    const y1 = Math.min(rows, Math.ceil(Math.max(...ys)) + 2);
    return { x: GRID_INSET + x0 * CELL, y: GRID_INSET + y0 * CELL, w: (x1 - x0) * CELL, h: (y1 - y0) * CELL };
  }, [holes, ox, oy, cols, rows, W, H]);

  // Keep the gestures' picture of the board up to date. When the grid or the module changes, ease it back into
  // place: refit if the user hasn't zoomed or panned, otherwise just keep it inside the view.
  useEffect(() => {
    bounds.value = { cols, rows, ox, oy };
    if (!size.vw || !size.vh || !module) return;
    const room = size.vh - bottom;
    const fitS = Math.min((size.vw - EDGE * 2) / focus.w, (room - EDGE * 2) / focus.h, MAX_SCREEN_CELL / CELL);
    const wholeS = Math.min((size.vw - EDGE * 2) / W, (room - EDGE * 2) / H);
    // Centre the module, unless that would leave a gap at the board's edge.
    const [xLo, xHi] = range(W * fitS, size.vw);
    const [yLo, yHi] = range(H * fitS, room);
    view.value = {
      W,
      H,
      vw: size.vw,
      vh: size.vh,
      bottom,
      fitS,
      fx: clamp(size.vw / 2 - (focus.x + focus.w / 2) * fitS, xLo, xHi),
      fy: clamp(room / 2 - (focus.y + focus.h / 2) * fitS, yLo, yHi),
      minS: Math.min(fitS, wholeS, 1),
      maxS: Math.max(MAX_SCREEN_CELL / CELL, fitS),
    };
    if (!fitted.current) {
      fitted.current = true;
      scheduleOnUI(fit, false);
    } else if (!zoomed) {
      scheduleOnUI(fit, true);
    } else {
      scheduleOnUI(settle, 0, 0);
    }
  }, [W, H, cols, rows, ox, oy, focus, size, bottom, module, zoomed, view, bounds, fit, settle]);

  const onViewportLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((cur) => (cur.vw === width && cur.vh === height ? cur : { vw: width, vh: height }));
  };

  // The tap handler changes every render; the gesture reads the latest one.
  const onTapRef = useRef<(x: number, y: number) => void>(() => {});

  const gestures = useMemo(() => {
    // One finger on the empty grid moves the board.
    const pan = Gesture.Pan()
      .minDistance(6)
      .maxPointers(1)
      .onStart(() => {
        lastX.value = 0;
        lastY.value = 0;
      })
      .onUpdate((e) => {
        const v = view.value;
        const [xLo, xHi] = range(v.W * scale.value, v.vw);
        const [yLo, yHi] = range(v.H * scale.value, v.vh - v.bottom);
        const dx = e.translationX - lastX.value;
        const dy = e.translationY - lastY.value;
        lastX.value = e.translationX;
        lastY.value = e.translationY;
        // Past the edge the board drags with resistance, then springs back.
        tx.value += tx.value < xLo || tx.value > xHi ? dx * 0.35 : dx;
        ty.value += ty.value < yLo || ty.value > yHi ? dy * 0.35 : dy;
      })
      .onEnd((e) => settle(e.velocityX, e.velocityY));

    // Two fingers zoom and move the board together.
    const pinch = Gesture.Pinch()
      .onStart((e) => {
        lastScale.value = 1;
        lastFX.value = e.focalX;
        lastFY.value = e.focalY;
      })
      .onUpdate((e) => {
        // A finger lifted: the focal point jumps to the remaining one, so start again from there.
        if (e.numberOfPointers < 2) {
          lastFX.value = e.focalX;
          lastFY.value = e.focalY;
          lastScale.value = e.scale;
          return;
        }
        const v = view.value;
        tx.value += e.focalX - lastFX.value;
        ty.value += e.focalY - lastFY.value;
        lastFX.value = e.focalX;
        lastFY.value = e.focalY;
        focalX.value = e.focalX;
        focalY.value = e.focalY;

        const ratio = e.scale / lastScale.value;
        lastScale.value = e.scale;
        // A little give past the limits, so hitting them feels soft rather than stuck.
        const next = clamp(scale.value * ratio, v.minS * 0.8, v.maxS * 1.25);
        const r = next / scale.value;
        tx.value = e.focalX - (e.focalX - tx.value) * r;
        ty.value = e.focalY - (e.focalY - ty.value) * r;
        scale.value = next;
      })
      .onEnd(() => settle(0, 0));

    const tap = Gesture.Tap()
      .maxDistance(10)
      .runOnJS(true)
      .onEnd((e, success) => {
        if (!success) return;
        const gx = (e.x - tx.value) / scale.value - GRID_INSET;
        const gy = (e.y - ty.value) / scale.value - GRID_INSET;
        // In hole coordinates: a hole at (x, y) is drawn centred half a cell further on.
        onTapRef.current(gx / CELL - 0.5, gy / CELL - 0.5);
      });

    return {
      all: Gesture.Race(Gesture.Simultaneous(pinch, pan), tap),
      // What a hole drag holds off: the board pan and the grid tap.
      heldByHoles: [pan, tap],
    };
  }, [scale, tx, ty, view, settle, lastX, lastY, lastScale, lastFX, lastFY, focalX, focalY]);

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  // ---- Editing ---------------------------------------------------------------------------------
  const commit = (next: Holes) => {
    setHistory((h) => [...h.slice(-HISTORY_LIMIT + 1), holes]);
    setHoles(next);
  };

  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    haptics.light();
    setHistory((h) => h.slice(0, -1));
    setHoles(prev);
    setSelected(null);
  };

  // Tap: on a hole selects it and blinks it; on an empty square places the next hole there.
  // (fx, fy) is where the finger is, in grid cells from the top-left; holes are found by distance, since an
  // angled layout's holes sit between grid lines.
  const onCellTap = (fx: number, fy: number) => {
    const gx = Math.round(fx);
    const gy = Math.round(fy);
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
    const x = gx + ox;
    const y = gy + oy;
    const near = (h: { x: number; y: number }, r: number) => Math.hypot(h.x - (fx + ox), h.y - (fy + oy)) < r;

    const mine = holes.filter((h) => near(h, 0.75)).sort((a, b) => Math.hypot(a.x - fx - ox, a.y - fy - oy) - Math.hypot(b.x - fx - ox, b.y - fy - oy))[0]?.index;
    if (mine !== undefined) {
      haptics.selection();
      setSelected(mine);
      blink(mine);
      return;
    }

    const other = others.find((o) => near(o, 0.75))?.module ?? otherByCell.get(cellKey(x, y));
    if (other !== undefined) {
      haptics.warning();
      return flash(`That spot belongs to peg board ${other}`, "danger");
    }
    // Too close to one of this module's holes to fit another (angled layouts).
    if (holes.some((h) => Math.hypot(h.x - x, h.y - y) < 0.85)) return;
    if (holes.length >= SENSORS_PER_MODULE) {
      haptics.warning();
      return flash(`A peg board has at most ${SENSORS_PER_MODULE} holes`, "danger");
    }
    haptics.light();
    commit([...holes, { index: nextIndex, x, y }]);
    setSelected(nextIndex);
    blink(nextIndex);
  };
  useLayoutEffect(() => {
    onTapRef.current = onCellTap;
  });

  /** A dragged hole was let go over cell (x, y). Returns false when it can't go there (it springs back). */
  const dropHole = (index: number, dropX: number, dropY: number) => {
    setDragging(null);
    // Moves are whole cells; an angled hole keeps its offset from the grid lines.
    const x = Math.round(dropX * 100) / 100;
    const y = Math.round(dropY * 100) / 100;
    const hole = holes.find((h) => h.index === index);
    if (!hole) return false;

    const other = otherByCell.get(cellKey(Math.round(x), Math.round(y)));
    if (other !== undefined) {
      haptics.warning();
      flash(`That spot belongs to peg board ${other}`, "danger");
      return false;
    }
    if (x !== hole.x || y !== hole.y) {
      const occupant = mineByCell.get(cellKey(Math.round(x), Math.round(y)));
      commit(
        holes.map((h) => {
          if (h.index === index) return { ...h, x, y };
          // Dropped on another of this module's holes: they swap places.
          if (h.index === occupant) return { ...h, x: hole.x, y: hole.y };
          return h;
        })
      );
      if (occupant !== undefined) haptics.medium();
      else haptics.light();
    }
    setSelected(index);
    blink(index);
    return true;
  };

  /** Removes the selected hole (any of them: the next tap on the grid puts that hole number back). */
  const removeSelected = () => {
    if (selected === null) return;
    haptics.light();
    commit(holes.filter((h) => h.index !== selected));
    flash(`Hole ${selected + 1} removed. Tap a square to place it again.`);
    setSelected(null);
  };

  const applyPreset = (picked: BoardPreset, angle?: number) => {
    const p = presetAt(picked, angle);
    const next = placePreset(p, others, holesOrigin(holes));
    if (!next) {
      haptics.warning();
      flash("No room for that layout next to the other peg boards", "danger");
      return;
    }
    setPresetsOpen(false);
    setSelected(null);
    if (JSON.stringify(next) === JSON.stringify(holes)) return;
    haptics.success();
    commit(next);
    flash(`${p.id === "angled" ? `Angled ${angle}°` : p.name} layout. Save to send it to the arena.`, "success");
  };

  const clearHoles = () => {
    setPresetsOpen(false);
    setSelected(null);
    if (!holes.length) return;
    haptics.light();
    commit([]);
    flash("Grid cleared. Tap a square to place hole 1.");
  };

  const revert = () => {
    commit(saved);
    setSelected(null);
  };

  const save = async () => {
    if (!module) return;
    setSaving(true);
    try {
      const res = await masterDeviceService.saveHolePositions(macAddress, hardwareId, { holePositions: holes, slaveIdx: module.index });
      await reload();
      haptics.success();
      // The backend says whether the board got it now or will when it's back online.
      flash(res?.message || "Saved and sent to the arena", "success");
    } catch (e) {
      showAlert("Couldn't save the layout", getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const showHelp = () =>
    showAlert(
      "Mapping holes",
      "Pick one of the default layouts (Layouts button) to place all 12 holes at once, or map them yourself:\n\nTap an empty square to place the next hole.\n\nTap a hole to blink its LED on the arena, so you can check it's in the right spot.\n\nDrag a hole to move it. Drop it on another hole to swap them.\n\nTo remove a hole, tap it, then tap the bin.\n\nPinch to zoom, and drag the grid to look around."
    );

  const onMenu = (id: string) => {
    if (id === "presets") setPresetsOpen(true);
    else if (id === "revert") revert();
    else if (id === "help") showHelp();
  };

  const title = module ? `Peg board ${module.index} layout` : "Hole layout";
  const appBar = (
    <AppBar
      title={title}
      subtitle={
        module
          ? `${preset ? `${preset.label} layout` : `${holes.length} of ${SENSORS_PER_MODULE} holes`}${dirty ? " · Unsaved" : ""}`
          : undefined
      }
      onBack={() => router.back()}
      right={
        module ? (
          <>
            <AppBarTextButton title="Save" onPress={save} loading={saving} disabled={!dirty} />
            <AppBarMenu
              onSelect={onMenu}
              items={[
                { id: "presets", title: "Default layouts", iosIcon: "square.grid.2x2" },
                { id: "revert", title: "Revert to saved", iosIcon: "arrow.uturn.backward", disabled: !dirty },
                { id: "help", title: "How it works", iosIcon: "questionmark.circle" },
              ]}
            />
          </>
        ) : null
      }
    />
  );

  if (loading && !module) {
    return (
      <Screen header={appBar}>
        <Skeleton height={360} rounded={radius.lg} style={s.skeleton} />
      </Screen>
    );
  }
  if (error || !module) {
    return (
      <Screen header={appBar}>
        <ErrorState message={error ?? "This peg board isn't on the arena any more."} onRetry={reload} />
      </Screen>
    );
  }

  const toastLook = toast
    ? { danger: { bg: colors.danger, fg: colors.onDanger }, success: { bg: colors.accent, fg: colors.onAccent }, info: { bg: colors.text, fg: colors.bg } }[toast.tone]
    : null;

  return (
    <Screen header={appBar} padded={false} edges={["top", "left", "right"]}>
      <GestureDetector gesture={gestures.all}>
        <View style={s.viewport} onLayout={onViewportLayout} collapsable={false}>
          <Animated.View style={[s.content, contentStyle]}>
            <BoardCanvas cols={cols} rows={rows} cell={CELL} ox={ox} oy={oy} others={others}>
              {/* Holes already on the map appear without animating; new ones pop in. */}
              <LayoutAnimationConfig skipEntering>
                {holes.map((h) => (
                  <DraggableHole
                    key={h.index}
                    hole={h}
                    selected={selected === h.index}
                    lit={lit === h.index}
                    dragging={dragging === h.index}
                    scale={scale}
                    bounds={bounds}
                    ox={ox}
                    oy={oy}
                    blocks={gestures.heldByHoles}
                    onStart={(index) => {
                      haptics.light();
                      setDragging(index);
                      setSelected(index);
                    }}
                    onDrop={dropHole}
                  />
                ))}
              </LayoutAnimationConfig>
            </BoardCanvas>
          </Animated.View>
        </View>
      </GestureDetector>

      {zoomed ? (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={s.fitWrap}>
          <Pressable
            onPress={() => {
              scheduleOnUI(fit, true);
              setZoomed(false);
            }}
            accessibilityRole="button"
            accessibilityLabel="Back to this peg board"
            style={({ pressed }) => [s.fitButton, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
          >
            <Ionicons name="contract" size={20} color={colors.text} />
          </Pressable>
        </Animated.View>
      ) : null}

      <View pointerEvents="box-none" style={[s.dock, { paddingBottom: insets.bottom + 12 }]}>
        {toast && toastLook ? (
          <Animated.View
            key={toast.id}
            entering={FadeInDown.duration(180)}
            exiting={FadeOutDown.duration(160)}
            pointerEvents="none"
            style={[s.toast, { backgroundColor: toastLook.bg }]}
            accessibilityLiveRegion="polite"
          >
            <AppText variant="label" style={{ color: toastLook.fg }} numberOfLines={2}>
              {toast.text}
            </AppText>
          </Animated.View>
        ) : null}

        <View style={[s.toolbar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <ToolButton icon="arrow-undo" label="Undo" onPress={undo} disabled={history.length === 0} />
          <ToolButton icon="grid-outline" label="Layouts" onPress={() => setPresetsOpen(true)} />
          <View style={[s.toolDivider, { backgroundColor: colors.border }]} />

          {selected !== null ? (
            <>
              <View style={s.selection}>
                <HoleView label={String(selected + 1)} tone={lit === selected ? "lit" : "selected"} size={30} />
                <View style={s.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    Hole {selected + 1}
                  </AppText>
                  <AppText variant="caption" tone="muted" numberOfLines={1}>
                    {lit === selected ? "Blinking on the arena" : "Tap to blink · drag to move"}
                  </AppText>
                </View>
              </View>
              <ToolButton icon="trash" label={`Remove hole ${selected + 1}`} onPress={removeSelected} tone="danger" />
              <ToolButton icon="close" label="Deselect" onPress={() => setSelected(null)} />
            </>
          ) : (
            <View style={s.selection}>
              <AppText variant="label" tone="muted" numberOfLines={2} style={s.flex}>
                {holes.length < SENSORS_PER_MODULE ? `Tap a square to place hole ${nextIndex + 1}` : "All holes placed. Tap one to blink it."}
              </AppText>
            </View>
          )}
        </View>
      </View>

      <PresetSheet
        visible={presetsOpen}
        current={preset?.id ?? null}
        currentAngle={preset?.angle}
        onPick={applyPreset}
        onClear={clearHoles}
        onClose={() => setPresetsOpen(false)}
      />
    </Screen>
  );
}

function ToolButton({
  icon,
  label,
  onPress,
  disabled,
  tone = "default",
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      android_ripple={{ color: colors.border, borderless: true, radius: 22 }}
      style={({ pressed }) => [s.tool, pressed && { backgroundColor: colors.surfaceAlt }, disabled && s.disabled]}
    >
      <Ionicons name={icon} size={22} color={tone === "danger" ? colors.danger : colors.text} />
    </Pressable>
  );
}

/**
 * One hole. Its position lives on the UI thread and springs to wherever the layout puts it,
 * so drops, swaps and undo all glide instead of jumping.
 */
function DraggableHole({
  hole,
  selected,
  lit,
  dragging,
  scale,
  bounds,
  ox,
  oy,
  blocks,
  onStart,
  onDrop,
}: {
  hole: IHolePosition;
  selected: boolean;
  lit: boolean;
  dragging: boolean;
  scale: SharedValue<number>;
  bounds: SharedValue<Bounds>;
  /** The grid's top-left cell (the same as bounds.ox/oy, for React to react to). */
  ox: number;
  oy: number;
  blocks: GestureType[];
  onStart: (index: number) => void;
  onDrop: (index: number, x: number, y: number) => boolean;
}) {
  const { colors } = useTheme();
  // Where the layout says the hole is (cells), and where it's drawn (points).
  // Cells are board cells; points are from the grid's top-left cell (bounds.ox, bounds.oy).
  const cellX = useSharedValue(hole.x);
  const cellY = useSharedValue(hole.y);
  const posX = useSharedValue((hole.x - bounds.value.ox) * CELL);
  const posY = useSharedValue((hole.y - bounds.value.oy) * CELL);
  // Finger offset while dragging.
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const active = useSharedValue(false);
  const lifted = useSharedValue(0);
  const ring = useSharedValue(0);
  const target = useSharedValue("0,0");

  // The layout moved the hole (a drop, a swap, undo): glide there. When the grid's top-left cell moves, the
  // view moves with it (see the screen), so the hole first jumps by the same amount and nothing shifts on screen.
  const origin = useRef({ ox, oy });
  useLayoutEffect(() => {
    const prev = origin.current;
    origin.current = { ox, oy };
    cellX.value = hole.x;
    cellY.value = hole.y;
    if (active.value) return;
    if (prev.ox !== ox || prev.oy !== oy) {
      posX.value -= (ox - prev.ox) * CELL;
      posY.value -= (oy - prev.oy) * CELL;
    }
    posX.value = withSpring((hole.x - ox) * CELL, SNAP);
    posY.value = withSpring((hole.y - oy) * CELL, SNAP);
  }, [hole.x, hole.y, ox, oy, cellX, cellY, posX, posY, active]);

  // Glow in step with the LED blinking on the board.
  useEffect(() => {
    ring.value = lit
      ? withRepeat(withSequence(withTiming(1, { duration: 320 }), withTiming(0.15, { duration: 480 })), 3, false)
      : withTiming(0, { duration: 200 });
  }, [lit, ring]);

  // Callbacks change every render; the gesture reads the latest ones.
  const handlers = useRef({ onStart, onDrop });
  useLayoutEffect(() => {
    handlers.current = { onStart, onDrop };
  });

  const index = hole.index;
  const gesture = useMemo(() => {
    const start = () => handlers.current.onStart(index);
    const drop = (x: number, y: number) => {
      if (!handlers.current.onDrop(index, x, y)) {
        // Not allowed there: back to where it was.
        posX.value = withSpring((cellX.value - bounds.value.ox) * CELL, SNAP);
        posY.value = withSpring((cellY.value - bounds.value.oy) * CELL, SNAP);
      }
    };

    return (
      Gesture.Pan()
        // A tap on a hole stays a tap (it selects and blinks the hole); only a real drag moves it.
        .minDistance(6)
        .maxPointers(1)
        // While a hole is being dragged, the board doesn't pan and the grid doesn't take the tap.
        .blocksExternalGesture(...blocks)
        .onStart((e) => {
          active.value = true;
          startX.value = e.absoluteX;
          startY.value = e.absoluteY;
          dx.value = 0;
          dy.value = 0;
          target.value = "0,0";
          lifted.value = withSpring(1, LIFT);
          scheduleOnRN(start);
        })
        .onUpdate((e) => {
          // Screen distance in grid units, whatever the zoom.
          dx.value = (e.absoluteX - startX.value) / scale.value;
          dy.value = (e.absoluteY - startY.value) / scale.value;
          const b = bounds.value;
          const cx = clamp(cellX.value + Math.round(dx.value / CELL), b.ox, b.ox + b.cols - 1);
          const cy = clamp(cellY.value + Math.round(dy.value / CELL), b.oy, b.oy + b.rows - 1);
          const key = `${cx},${cy}`;
          if (key !== target.value) {
            target.value = key;
            scheduleOnRN(haptics.selection);
          }
        })
        .onEnd(() => {
          const b = bounds.value;
          const cx = clamp(cellX.value + Math.round(dx.value / CELL), b.ox, b.ox + b.cols - 1);
          const cy = clamp(cellY.value + Math.round(dy.value / CELL), b.oy, b.oy + b.rows - 1);
          // Hand the finger offset over to the position and snap into the cell, all on this thread, so nothing jumps.
          posX.value = posX.value + dx.value;
          posY.value = posY.value + dy.value;
          dx.value = 0;
          dy.value = 0;
          posX.value = withSpring((cx - b.ox) * CELL, SNAP);
          posY.value = withSpring((cy - b.oy) * CELL, SNAP);
          scheduleOnRN(drop, cx, cy);
        })
        .onFinalize(() => {
          if (dx.value !== 0 || dy.value !== 0) {
            // Cancelled mid-drag (e.g. a second finger): go back.
            posX.value = withSpring((cellX.value - bounds.value.ox) * CELL, SNAP);
            posY.value = withSpring((cellY.value - bounds.value.oy) * CELL, SNAP);
            dx.value = 0;
            dy.value = 0;
          }
          active.value = false;
          lifted.value = withSpring(0, LIFT);
        })
    );
  }, [index, blocks, scale, bounds, cellX, cellY, posX, posY, dx, dy, startX, startY, active, lifted, target]);

  const positionStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: posX.value + dx.value }, { translateY: posY.value + dy.value }],
  }));
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + lifted.value * 0.18 }],
  }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value,
    transform: [{ scale: 1 + ring.value * 0.22 }],
  }));
  // Where the hole will land, outlined while dragging.
  const ghostStyle = useAnimatedStyle(() => {
    const b = bounds.value;
    const cx = clamp(cellX.value + Math.round(dx.value / CELL), b.ox, b.ox + b.cols - 1);
    const cy = clamp(cellY.value + Math.round(dy.value / CELL), b.oy, b.oy + b.rows - 1);
    return { opacity: lifted.value, transform: [{ translateX: (cx - b.ox) * CELL }, { translateY: (cy - b.oy) * CELL }] };
  });

  return (
    <>
      <Animated.View pointerEvents="none" style={[s.cell, ghostStyle]}>
        <View style={[s.ghost, { borderColor: colors.accent }]} />
      </Animated.View>
      <Animated.View exiting={FadeOut.duration(160)} style={[s.cell, dragging && s.onTop, positionStyle]}>
        <GestureDetector gesture={gesture}>
          <Animated.View
            entering={ZoomIn.springify().damping(14).stiffness(220)}
            style={s.cellInner}
            accessibilityLabel={`Hole ${hole.index + 1}, column ${Math.round(hole.x) + 1}, row ${Math.round(hole.y) + 1}`}
          >
            <Animated.View pointerEvents="none" style={[s.ring, { borderColor: colors.warning }, ringStyle]} />
            <Animated.View style={liftStyle}>
              <HoleView label={String(hole.index + 1)} tone={lit ? "lit" : selected ? "selected" : "default"} size={HOLE} />
            </Animated.View>
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </>
  );
}

const RING = HOLE + 14;

const s = StyleSheet.create({
  flex: { flex: 1 },
  skeleton: { marginTop: 8 },
  viewport: { flex: 1, overflow: "hidden" },
  content: { position: "absolute", left: 0, top: 0, transformOrigin: "left top" },
  // A cell-sized box at the grid origin; its transform puts it in place.
  cell: { position: "absolute", left: 0, top: 0, width: CELL, height: CELL },
  onTop: { zIndex: 10 },
  cellInner: { width: CELL, height: CELL, alignItems: "center", justifyContent: "center" },
  ghost: { position: "absolute", left: 3, top: 3, right: 3, bottom: 3, borderRadius: radius.md, borderWidth: 2, borderStyle: "dashed" },
  ring: {
    position: "absolute",
    left: (CELL - RING) / 2,
    top: (CELL - RING) / 2,
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: 3,
  },
  fitWrap: { position: "absolute", top: 12, right: 16 },
  fitButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingHorizontal: 16, gap: 10 },
  toast: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, maxWidth: 420 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: 520,
    minHeight: 60,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 20,
    elevation: 6,
  },
  toolDivider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch", marginVertical: 6, marginHorizontal: 4 },
  selection: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 6 },
  tool: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.35 },
});
