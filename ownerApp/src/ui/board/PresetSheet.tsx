import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../kit";
import { radius } from "../theme/colors";
import { fonts } from "../theme/fonts";
import { useTheme } from "../theme/theme";
import {
  BOARD_PRESETS,
  DEFAULT_ANGLE,
  DEFAULT_PRESET_ID,
  MAX_ANGLE,
  MIN_ANGLE,
  presetAt,
  type BoardPreset,
  type BoardPresetId,
} from "./presets";
import { plateOf } from "./boardGeometry";
import { CHAMFER_CELLS, ChamferPlate } from "./ChamferPlate";

const QUICK_ANGLES = [30, 45, 60, 75];

/**
 * Picks a module's hole layout: the standard layouts from the drawing (highlighted as defaults), or mapping
 * the holes by hand. `current` is the preset the module is laid out in now (null: a custom layout).
 */
export function PresetSheet({
  visible,
  current,
  currentAngle,
  onPick,
  onClear,
  onClose,
}: {
  visible: boolean;
  current: BoardPresetId | null;
  /** The angle of the module's current angled layout. */
  currentAngle?: number;
  /** `angle`: for the angled layout, how far the whole module is turned (degrees, counter-clockwise). */
  onPick: (preset: BoardPreset, angle?: number) => void;
  /** Start from an empty grid, to map every hole by hand. */
  onClear: () => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // The angle for the angled layout: the module's own when it's angled, else the drawing's 60°.
  const [angle, setAngle] = useState(currentAngle ?? DEFAULT_ANGLE);
  useEffect(() => {
    if (visible) setAngle(currentAngle ?? DEFAULT_ANGLE);
  }, [visible, currentAngle]);
  const stepAngle = (by: number) => setAngle((a) => Math.min(MAX_ANGLE, Math.max(MIN_ANGLE, a + by)));

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={[s.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityLabel="Close">
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[s.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 16 }]}
          accessibilityViewIsModal
        >
          <View style={[s.grabber, { backgroundColor: colors.borderStrong }]} />
          <View style={s.head}>
            <AppText variant="title" style={s.flex}>
              Hole layout
            </AppText>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.textMuted} />
            </Pressable>
          </View>

          <ScrollView style={s.list} contentContainerStyle={s.listContent}>
            <View style={s.sectionHead}>
              <Ionicons name="star" size={14} color={colors.accentText} />
              <AppText variant="overline" tone="accent">
                Default layouts
              </AppText>
            </View>
            <AppText variant="caption" tone="muted" style={s.sectionNote}>
              How the 12 holes sit on a standard peg board. New peg boards start as Horizontal.
            </AppText>

            {BOARD_PRESETS.map((base) => {
              const angled = base.id === "angled";
              const p = presetAt(base, angle);
              const active = current === p.id && (!angled || currentAngle === angle);
              return (
                <View key={p.id}>
                <Pressable
                  onPress={() => onPick(base, angled ? angle : undefined)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${p.name} layout${p.id === DEFAULT_PRESET_ID ? ", default" : ""}${active ? ", current" : ""}`}
                  style={({ pressed }) => [
                    s.option,
                    { borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.accentSoft : colors.surface },
                    pressed && s.pressed,
                  ]}
                >
                  <PresetPreview preset={p} />
                  <View style={s.flex}>
                    <View style={s.titleRow}>
                      <AppText variant="heading">{p.name}</AppText>
                      {p.id === DEFAULT_PRESET_ID ? (
                        <View style={[s.badge, { backgroundColor: colors.accent }]}>
                          <AppText variant="caption" style={{ color: colors.onAccent, fontFamily: fonts.bold }}>
                            DEFAULT
                          </AppText>
                        </View>
                      ) : null}
                    </View>
                    <AppText variant="caption" tone="muted">
                      {angled ? `Turned ${angle}° counter-clockwise. Holes keep their exact spacing.` : p.description}
                    </AppText>
                  </View>
                  {active ? <Ionicons name="checkmark-circle" size={24} color={colors.accentText} /> : null}
                </Pressable>
                {angled ? (
                  <View style={[s.angleBox, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
                    <View style={s.angleRow}>
                      <AppText variant="label" tone="muted" style={s.flex}>
                        Angle
                      </AppText>
                      <StepButton icon="remove" label="Less" onPress={() => stepAngle(-5)} disabled={angle <= MIN_ANGLE} />
                      <AppText variant="heading" style={s.angleValue}>
                        {angle}°
                      </AppText>
                      <StepButton icon="add" label="More" onPress={() => stepAngle(5)} disabled={angle >= MAX_ANGLE} />
                    </View>
                    <View style={s.angleRow}>
                      {QUICK_ANGLES.map((a) => (
                        <Pressable
                          key={a}
                          onPress={() => setAngle(a)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: angle === a }}
                          style={[
                            s.quick,
                            { borderColor: angle === a ? colors.accent : colors.border, backgroundColor: angle === a ? colors.accentSoft : colors.surface },
                          ]}
                        >
                          <AppText variant="label" style={{ color: angle === a ? colors.accentText : colors.text }}>
                            {a}°
                          </AppText>
                        </Pressable>
                      ))}
                    </View>
                    <Pressable
                      onPress={() => onPick(base, angle)}
                      accessibilityRole="button"
                      style={({ pressed }) => [s.apply, { backgroundColor: colors.accent }, pressed && s.pressed]}
                    >
                      <AppText variant="label" style={{ color: colors.onAccent, fontFamily: fonts.bold }}>
                        {active ? `Using Angled ${angle}°` : `Use Angled ${angle}°`}
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}
                </View>
              );
            })}

            <AppText variant="overline" tone="muted" style={s.customHead}>
              Custom
            </AppText>
            <Pressable
              onPress={onClear}
              accessibilityRole="button"
              accessibilityLabel={`Map holes by hand${current === null ? ", current" : ""}`}
              style={({ pressed }) => [
                s.option,
                { borderColor: current === null ? colors.accent : colors.border, borderStyle: "dashed" },
                pressed && s.pressed,
              ]}
            >
              <View style={[s.preview, s.customIcon, { backgroundColor: colors.surfaceAlt }]}>
                <Ionicons name="hand-left-outline" size={26} color={colors.textMuted} />
              </View>
              <View style={s.flex}>
                <AppText variant="heading">Map by hand</AppText>
                <AppText variant="caption" tone="muted">
                  Start from an empty grid and tap where each hole is. You can also drag holes after picking a layout.
                </AppText>
              </View>
              {current === null ? <Ionicons name="checkmark-circle" size={24} color={colors.accentText} /> : null}
            </Pressable>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function StepButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: "add" | "remove";
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`${label} angle`}
      style={({ pressed }) => [
        s.step,
        { borderColor: colors.border, backgroundColor: colors.surface },
        pressed && s.pressed,
        disabled && s.disabledStep,
      ]}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
    </Pressable>
  );
}

const PREVIEW = 76;

/** Plate around the holes in a preview, in cells. */
const PREVIEW_PAD = 0.6;

/**
 * A small drawing of a preset: its holes, numbered, on the module board's plate (top-left corner cut off, as in
 * the drawing; the plate turns with the layout).
 */
function PresetPreview({ preset }: { preset: BoardPreset }) {
  const { colors } = useTheme();
  const w = Math.max(...preset.cells.map(([x]) => x)) + 1;
  const h = Math.max(...preset.cells.map(([, y]) => y)) + 1;
  // Room for the plate around the holes.
  const cell = Math.floor((PREVIEW - 8) / (Math.max(w, h) + PREVIEW_PAD * 2 - 1));
  const dot = Math.max(9, Math.round(cell * 0.86));
  const plate = plateOf(preset.cells.map(([x, y]) => ({ x, y })));
  const pw = (plate.w + PREVIEW_PAD * 2) * cell;
  const ph = (plate.h + PREVIEW_PAD * 2) * cell;
  return (
    <View style={[s.preview, { backgroundColor: colors.surfaceAlt }]}>
      <View style={{ width: w * cell, height: h * cell }}>
        <ChamferPlate
          width={pw}
          height={ph}
          chamfer={CHAMFER_CELLS * cell}
          radius={Math.max(3, cell * 0.4)}
          fill={colors.surface}
          borderColor={colors.borderStrong}
          backdrop={colors.surfaceAlt}
          style={{
            position: "absolute",
            left: plate.cx * cell + cell / 2 - pw / 2,
            top: plate.cy * cell + cell / 2 - ph / 2,
            transform: [{ rotate: `${(-plate.theta * 180) / Math.PI}deg` }],
          }}
        />
        {preset.cells.map(([x, y], i) => (
          <View
            key={i}
            style={[
              s.dot,
              {
                left: x * cell + (cell - dot) / 2,
                top: y * cell + (cell - dot) / 2,
                width: dot,
                height: dot,
                borderRadius: dot / 2,
                backgroundColor: i === 0 ? colors.accent : colors.accentSoft,
                borderColor: colors.accent,
              },
            ]}
          >
            <AppText style={{ fontSize: Math.max(6, dot * 0.55), lineHeight: dot, color: i === 0 ? colors.onAccent : colors.text, fontFamily: fonts.bold }}>
              {i + 1}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    maxHeight: "88%",
    borderTopLeftRadius: radius.xl + 8,
    borderTopRightRadius: radius.xl + 8,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 12 },
  head: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  list: { flexGrow: 0 },
  listContent: { gap: 10, paddingBottom: 4 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  sectionNote: { marginTop: -4, marginBottom: 2 },
  customHead: { marginTop: 10 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 12,
    borderRadius: radius.lg,
    borderWidth: 1.5,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
  badge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: radius.pill },
  preview: { width: PREVIEW, height: PREVIEW, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  customIcon: {},
  angleBox: { marginTop: -4, borderWidth: 1, borderTopWidth: 0, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, padding: 12, paddingTop: 14, gap: 10 },
  angleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  angleValue: { minWidth: 48, textAlign: "center", fontVariant: ["tabular-nums"] },
  step: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  disabledStep: { opacity: 0.35 },
  quick: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: radius.pill, borderWidth: 1 },
  apply: { alignItems: "center", paddingVertical: 11, borderRadius: radius.pill },
  dot: { position: "absolute", borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
