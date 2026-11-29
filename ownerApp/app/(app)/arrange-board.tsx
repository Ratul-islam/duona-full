import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import type { IHolePosition } from "../../src/masterDevice/msterDevice.types";
import { showAlert } from "../../src/ui/app/appAlert";
import { getErrorMessage } from "../../src/ui/auth/error";
import { normalizeHoles, useBoardModules } from "../../src/ui/board/Board";
import { moveHoles, plateAngle, plateCorners, plateOf, platesTouch, rotateHoles, type Plate } from "../../src/ui/board/boardGeometry";
import { CHAMFER_CELLS, ChamferPlate } from "../../src/ui/board/ChamferPlate";
import { haptics } from "../../src/ui/haptics";
import { AppBar, AppBarMenu, AppBarTextButton, AppText, ErrorState, Screen, Skeleton, StateView } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";
import { fonts } from "../../src/ui/theme/fonts";
import { useTheme } from "../../src/ui/theme/theme";

/** Plate around a module's holes, in cells (the player app draws plates the same way). */
const PAD = 0.75;
/** Hole size, in cells (as the player app draws them). */
const HOLE = 0.92;
/** The square the peg board's number is centred in, in cells (the empty spot is a cell from the nearest holes). */
const TAG_SPOT = 1.2;
/** Free space kept around the modules, in cells, to drag into. */
const MARGIN = 3;
const EDGE = 12;
const TOOLBAR_SPACE = 96;
const HISTORY_LIMIT = 50;

type Piece = { hardwareId: string; index: number; isActive: boolean; holes: IHolePosition[] };
type Frame = { minX: number; minY: number; maxX: number; maxY: number };

/** The area the modules' plates cover, with room around it. */
function frameOf(pieces: Piece[]): Frame {
  const pts = pieces.filter((p) => p.holes.length).flatMap((p) => plateCorners(plateOf(p.holes), PAD));
  if (!pts.length) return { minX: 0, minY: 0, maxX: 12, maxY: 12 };
  return {
    minX: Math.min(...pts.map((q) => q.x)) - MARGIN,
    minY: Math.min(...pts.map((q) => q.y)) - MARGIN,
    maxX: Math.max(...pts.map((q) => q.x)) + MARGIN,
    maxY: Math.max(...pts.map((q) => q.y)) + MARGIN,
  };
}

const union = (a: Frame, b: Frame): Frame => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});

/**
 * Arrange the board's modules the way they're mounted: drag each anywhere and turn it to any angle, no grid.
 * Players see the board exactly like this when they make and play routes.
 */
export default function ArrangeBoardScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { macAddress } = useLocalSearchParams<{ macAddress: string }>();
  const { modules, loading, error, reload } = useBoardModules(macAddress);

  const saved = useMemo<Piece[]>(
    () =>
      modules
        .filter((m) => m.holePositions?.length)
        .map((m) => ({ hardwareId: m.hardwareId, index: m.index, isActive: m.isActive, holes: normalizeHoles(m.holePositions) })),
    [modules]
  );
  const unmapped = modules.filter((m) => !m.holePositions?.length);

  const [pieces, setPieces] = useState<Piece[]>(saved);
  const [history, setHistory] = useState<Piece[][]>([]);
  const [frame, setFrame] = useState<Frame>(() => frameOf(saved));
  const [prevSaved, setPrevSaved] = useState(saved);
  if (saved !== prevSaved) {
    setPrevSaved(saved);
    setPieces(saved);
    setHistory([]);
    setFrame(frameOf(saved));
  }
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ id: number; tone: "info" | "danger" | "success"; text: string } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const dirty = JSON.stringify(pieces) !== JSON.stringify(saved);

  useEffect(() => {
    return navigation.addListener("beforeRemove", (event: any) => {
      if (!dirty || saving) return;
      event.preventDefault();
      showAlert("Discard changes?", "The new arrangement hasn't been saved.", [
        { text: "Keep arranging", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => navigation.dispatch(event.data.action) },
      ]);
    });
  }, [navigation, dirty, saving]);

  const toastId = useRef(0);
  const flash = useCallback((text: string, tone: "info" | "danger" | "success" = "info") => {
    const id = ++toastId.current;
    setToast({ id, text, tone });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 2400);
  }, []);

  // Plates, and which ones overlap another.
  const plates = useMemo(() => new Map(pieces.map((p) => [p.hardwareId, plateOf(p.holes)])), [pieces]);
  const clashes = useMemo(() => {
    const out = new Set<string>();
    for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const a = pieces[i].hardwareId;
        const b = pieces[j].hardwareId;
        if (platesTouch(plates.get(a)!, plates.get(b)!, PAD, 0)) {
          out.add(a);
          out.add(b);
        }
      }
    }
    return out;
  }, [pieces, plates]);

  // ---- Drawing scale: the whole frame fitted to the view ----
  const bottom = TOOLBAR_SPACE + insets.bottom;
  const spanX = frame.maxX - frame.minX;
  const spanY = frame.maxY - frame.minY;
  const unit = size.w ? Math.min((size.w - EDGE * 2) / spanX, (size.h - bottom - EDGE * 2) / spanY, 64) : 0;
  const offX = (size.w - spanX * unit) / 2;
  const offY = Math.max(EDGE, (size.h - bottom - spanY * unit) / 2);
  const px = (x: number) => offX + (x - frame.minX) * unit;
  const py = (y: number) => offY + (y - frame.minY) * unit;

  // ---- Editing ----
  const commit = (next: Piece[]) => {
    setHistory((h) => [...h.slice(-HISTORY_LIMIT + 1), pieces]);
    setPieces(next);
    // Grow the drawing if a module went past its edge (never shrinks while arranging, so nothing jumps).
    setFrame((f) => union(f, frameOf(next)));
  };

  const update = (hardwareId: string, fn: (holes: IHolePosition[]) => IHolePosition[]) =>
    commit(pieces.map((p) => (p.hardwareId === hardwareId ? { ...p, holes: fn(p.holes) } : p)));

  const onDrop = (hardwareId: string, dx: number, dy: number) => {
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
    haptics.light();
    update(hardwareId, (holes) => moveHoles(holes, dx, dy));
  };

  const rotate = (degrees: number) => {
    if (!selected) return;
    haptics.selection();
    update(selected, (holes) => rotateHoles(holes, degrees));
  };

  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    haptics.light();
    setHistory((h) => h.slice(0, -1));
    setPieces(prev);
  };

  const save = async () => {
    if (clashes.size) {
      haptics.warning();
      flash("Some peg boards overlap. Move them apart first.", "danger");
      return;
    }
    const changed = pieces.filter((p) => {
      const before = saved.find((s) => s.hardwareId === p.hardwareId);
      return JSON.stringify(before?.holes) !== JSON.stringify(p.holes);
    });
    if (!changed.length) return;
    setSaving(true);
    try {
      await masterDeviceService.saveArrangement(
        macAddress,
        changed.map((p) => ({ hardwareId: p.hardwareId, holePositions: p.holes }))
      );
      await reload();
      haptics.success();
      flash("Saved. Players see the arena like this now.", "success");
    } catch (e) {
      showAlert("Couldn't save the arrangement", getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const onMenu = (id: string) => {
    if (id === "revert") {
      commit(saved);
      setSelected(null);
    } else if (id === "help") {
      showAlert(
        "Arranging peg boards",
        "Lay the peg boards out the way they're mounted on the wall.\n\nDrag a peg board to move it anywhere.\n\nTap a peg board, then use the turn buttons to rotate it (1° or 15° at a time).\n\nPeg boards can't overlap: overlapping ones are outlined in red.\n\nTo change a peg board's own holes, use its Hole layout."
      );
    }
  };

  const appBar = (
    <AppBar
      title="Arrange obstacles"
      subtitle={dirty ? "Unsaved" : `${pieces.length} ${pieces.length === 1 ? "peg board" : "peg boards"}`}
      onBack={() => router.back()}
      right={
        <>
          <AppBarTextButton title="Save" onPress={save} loading={saving} disabled={!dirty} />
          <AppBarMenu
            onSelect={onMenu}
            items={[
              { id: "revert", title: "Revert to saved", iosIcon: "arrow.uturn.backward", disabled: !dirty },
              { id: "help", title: "How it works", iosIcon: "questionmark.circle" },
            ]}
          />
        </>
      }
    />
  );

  if (loading && !modules.length) {
    return (
      <Screen header={appBar}>
        <Skeleton height={360} rounded={radius.lg} style={s.skeleton} />
      </Screen>
    );
  }
  if (error) {
    return (
      <Screen header={appBar}>
        <ErrorState message={error} onRetry={reload} />
      </Screen>
    );
  }
  if (!pieces.length) {
    return (
      <Screen header={appBar}>
        <StateView icon="extension-puzzle" title="No peg boards to arrange" message="Add a peg board and map its holes first." />
      </Screen>
    );
  }

  const sel = selected ? pieces.find((p) => p.hardwareId === selected) : null;
  const selPlate = sel ? plates.get(sel.hardwareId) : null;
  const toastLook = toast
    ? { danger: { bg: colors.danger, fg: colors.onDanger }, success: { bg: colors.accent, fg: colors.onAccent }, info: { bg: colors.text, fg: colors.bg } }[toast.tone]
    : null;

  return (
    <Screen header={appBar} padded={false} edges={["top", "left", "right"]}>
      <View
        style={s.viewport}
        onLayout={(e: LayoutChangeEvent) => {
          const { width, height } = e.nativeEvent.layout;
          setSize((cur) => (cur.w === width && cur.h === height ? cur : { w: width, h: height }));
        }}
      >
        {/* Tap empty space to deselect. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelected(null)} accessible={false} />
        {unit > 0
          ? pieces.map((p) => (
              <ModulePiece
                key={p.hardwareId}
                piece={p}
                plate={plates.get(p.hardwareId)!}
                unit={unit}
                px={px}
                py={py}
                selected={selected === p.hardwareId}
                clash={clashes.has(p.hardwareId)}
                onSelect={(id) => {
                  haptics.selection();
                  setSelected(id);
                }}
                onDrop={onDrop}
              />
            ))
          : null}
      </View>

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
          <ToolButton icon="arrow-undo" label="Undo" onPress={undo} disabled={!history.length} />
          <View style={[s.divider, { backgroundColor: colors.border }]} />
          {sel && selPlate ? (
            <>
              <View style={s.selInfo}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  Peg board {sel.index}
                </AppText>
                <AppText variant="caption" tone="muted" numberOfLines={1}>
                  {plateAngle(selPlate)}°{clashes.has(sel.hardwareId) ? " · overlapping" : ""}
                </AppText>
              </View>
              <TurnButton label="15" ccw onPress={() => rotate(15)} />
              <TurnButton label="1" ccw onPress={() => rotate(1)} />
              <TurnButton label="1" onPress={() => rotate(-1)} />
              <TurnButton label="15" onPress={() => rotate(-15)} />
            </>
          ) : (
            <AppText variant="label" tone="muted" numberOfLines={2} style={s.flex}>
              {unmapped.length
                ? `Drag to move, tap to turn. ${unmapped.length} unmapped ${unmapped.length === 1 ? "peg board isn't" : "peg boards aren't"} shown.`
                : "Drag a peg board to move it. Tap one to turn it."}
            </AppText>
          )}
        </View>
      </View>
    </Screen>
  );
}

/** One module: its plate (drag to move, tap to select) and holes, drawn where it sits. */
function ModulePiece({
  piece,
  plate,
  unit,
  px,
  py,
  selected,
  clash,
  onSelect,
  onDrop,
}: {
  piece: Piece;
  plate: Plate;
  unit: number;
  px: (x: number) => number;
  py: (y: number) => number;
  selected: boolean;
  clash: boolean;
  onSelect: (hardwareId: string) => void;
  onDrop: (hardwareId: string, dx: number, dy: number) => void;
}) {
  const { colors } = useTheme();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const lifted = useSharedValue(0);

  // The move has landed in the holes' positions: drop the drag offset in the same frame.
  useLayoutEffect(() => {
    tx.value = 0;
    ty.value = 0;
  }, [piece.holes, unit, tx, ty]);

  const handlers = useRef({ onSelect, onDrop });
  useLayoutEffect(() => {
    handlers.current = { onSelect, onDrop };
  });

  const id = piece.hardwareId;
  const gesture = useMemo(() => {
    const select = () => handlers.current.onSelect(id);
    const drop = (dx: number, dy: number) => handlers.current.onDrop(id, dx, dy);
    return Gesture.Pan()
      .minDistance(0)
      .maxPointers(1)
      .onBegin(() => {
        scheduleOnRN(select);
        lifted.value = withSpring(1, { damping: 18, stiffness: 300 });
      })
      .onUpdate((e) => {
        tx.value = e.translationX;
        ty.value = e.translationY;
      })
      .onEnd((e) => {
        scheduleOnRN(drop, e.translationX / unit, e.translationY / unit);
      })
      .onFinalize(() => {
        lifted.value = withSpring(0, { damping: 18, stiffness: 300 });
      });
  }, [id, unit, tx, ty, lifted]);

  const moveStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
    zIndex: lifted.value > 0.01 ? 10 : 1,
  }));
  const liftStyle = useAnimatedStyle(() => ({ opacity: 1 - lifted.value * 0.08 }));

  const w = (plate.w + PAD * 2) * unit;
  const h = (plate.h + PAD * 2) * unit;
  const hole = HOLE * unit;
  // The peg board's number sits on the empty spot at its holes' bottom right (a standard peg board has no hole
  // there, whichever way it's turned): a cell from the nearest holes, clear of the border.
  const spot = unit * TAG_SPOT;
  const tagFont = Math.max(8, Math.round(unit * 0.32));
  const border = clash ? colors.danger : selected ? colors.accent : colors.borderStrong;

  return (
    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, moveStyle, !piece.isActive && s.inactive]}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessibilityRole="adjustable"
          accessibilityLabel={`Peg board ${piece.index}, turned ${plateAngle(plate)} degrees. Drag to move.`}
          style={[
            s.plate,
            {
              left: px(plate.cx) - w / 2,
              top: py(plate.cy) - h / 2,
              width: w,
              height: h,
              transform: [{ rotate: `${(-plate.theta * 180) / Math.PI}deg` }],
            },
            liftStyle,
          ]}
        >
          {/* Shaped like the module board: its top-left corner (by holes 7 and 10) is cut off. */}
          <ChamferPlate
            width={w}
            height={h}
            chamfer={CHAMFER_CELLS * unit}
            radius={Math.min(18, unit * 0.6)}
            fill={colors.surfaceAlt}
            borderColor={border}
            borderWidth={selected || clash ? 2 : 1}
            backdrop={colors.bg}
          >
          </ChamferPlate>
        </Animated.View>
      </GestureDetector>
      {piece.holes.map((hl) => (
        <View
          key={hl.index}
          pointerEvents="none"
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
        >
          <AppText style={{ color: colors.textFaint, fontFamily: fonts.condensedBold, fontSize: Math.max(8, hole * 0.38) }}>{hl.index + 1}</AppText>
        </View>
      ))}
      {/* The peg board's number on the empty spot at its holes' bottom right, turned with the plate. */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: px(plate.cx) - w / 2,
          top: py(plate.cy) - h / 2,
          width: w,
          height: h,
          transform: [{ rotate: `${(-plate.theta * 180) / Math.PI}deg` }],
        }}
      >
        <View style={[s.plateTagSpot, { left: w - PAD * unit - spot / 2, top: h - PAD * unit - spot / 2, width: spot, height: spot }]}>
          <View
            style={[
              s.plateTag,
              {
                paddingHorizontal: Math.max(3, Math.round(unit * 0.12)),
                backgroundColor: selected ? colors.accent : colors.surface,
                borderColor: selected ? colors.accent : colors.borderStrong,
              },
            ]}
          >
            <AppText
              style={[s.plateLabel, { color: selected ? colors.onAccent : colors.text, fontSize: tagFont, lineHeight: Math.round(tagFont * 1.25) }]}
            >
              P{piece.index}
            </AppText>
          </View>
        </View>
      </View>
    </Animated.View>
  );
}

function ToolButton({ icon, label, onPress, disabled }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [s.tool, pressed && { backgroundColor: colors.surfaceAlt }, disabled && s.disabled]}
    >
      <Ionicons name={icon} size={22} color={colors.text} />
    </Pressable>
  );
}

/** Turns the selected module: `ccw` counter-clockwise, by `label` degrees. */
function TurnButton({ label, ccw, onPress }: { label: string; ccw?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={2}
      accessibilityRole="button"
      accessibilityLabel={`Turn ${ccw ? "left" : "right"} ${label} degrees`}
      style={({ pressed }) => [s.turn, { borderColor: colors.border }, pressed && { backgroundColor: colors.surfaceAlt }]}
    >
      <Ionicons name={ccw ? "arrow-undo-outline" : "arrow-redo-outline"} size={15} color={colors.text} />
      <AppText style={[s.turnText, { color: colors.text }]}>{label}°</AppText>
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  skeleton: { marginTop: 8 },
  viewport: { flex: 1, overflow: "hidden" },
  inactive: { opacity: 0.5 },
  plate: { position: "absolute" },
  // The tag itself: a small pill, centred in plateTagSpot.
  plateTag: { borderRadius: 999, borderWidth: 1 },
  // A square around the empty spot at the holes' bottom right (set per plate).
  plateTagSpot: { position: "absolute", alignItems: "center", justifyContent: "center" },
  plateLabel: { fontFamily: fonts.bold, includeFontPadding: false, textAlignVertical: "center" },
  hole: { position: "absolute", borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingHorizontal: 12, gap: 10 },
  toast: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, maxWidth: 420 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    maxWidth: 560,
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
  divider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch", marginVertical: 6, marginHorizontal: 4 },
  tool: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.35 },
  selInfo: { flex: 1, paddingHorizontal: 4 },
  turn: { flexDirection: "row", alignItems: "center", gap: 2, height: 40, paddingHorizontal: 7, borderRadius: 20, borderWidth: 1 },
  turnText: { fontFamily: fonts.condensedBold, fontSize: 13 },
});
