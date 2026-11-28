import React, { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from "react-native-reanimated";

import { useReduceMotion } from "@/src/settings/appSettings";

import { AppText } from "@/src/ui/kit";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

/** Route difficulty, 1 to 5 (the backend's DIFFICULTY_LEVELS). */
export const DIFFICULTY_LEVELS = ["", "Beginner", "Easy", "Medium", "Hard", "Expert"] as const;
export const DIFFICULTY_VALUES = [1, 2, 3, 4, 5] as const;

/** One colour per level, green (easiest) to red (hardest): data colours, the same in both themes. */
const LEVEL_COLORS = ["", "#22C55E", "#84CC16", "#F5A524", "#F97316", "#EF4444"] as const;

/** A hex colour made darker (amount < 0) or lighter (amount > 0), by up to 1. */
export function shade(hex: string, amount: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount);
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** A level's colour as a gradient (its colour into a deeper shade of it), for route tags. Undefined when ungraded. */
export const difficultyGradient = (grade?: number | null): [string, string] | undefined => {
  const c = difficultyColor(grade);
  return c ? [shade(c, 0.12), shade(c, -0.32)] : undefined;
};

export const difficultyLabel = (grade?: number | null) =>
  grade && grade >= 1 && grade <= 5 ? DIFFICULTY_LEVELS[Math.round(grade)] : "";

export const difficultyColor = (grade?: number | null) =>
  grade && grade >= 1 && grade <= 5 ? LEVEL_COLORS[Math.round(grade)] : undefined;

/**
 * Each level's emblem, from a warm-up to a beast of a route: footsteps, barbell, lightning, flame, skull. The
 * glyphs differ, so the level reads without its colour.
 */
const LEVEL_ICONS: IconName[] = ["help", "footsteps", "barbell", "flash", "flame", "skull"];
/** Glyph on a level's colour: dark ink for the bright levels, white for the deep ones. */
const LEVEL_INK = ["", "#052E12", "#1A2E05", "#2B1A00", "#FFFFFF", "#FFFFFF"] as const;

export const difficultyIcon = (grade?: number | null): IconName | undefined =>
  grade && grade >= 1 && grade <= 5 ? LEVEL_ICONS[Math.round(grade)] : undefined;

/**
 * A level's emblem: its glyph on a medallion in its colour (gradient and sheen, like a gym's route tag). `muted`
 * draws it in outline only (an unpicked option).
 */
export function DifficultyIcon({ grade, size = 22, muted }: { grade: number; size?: number; muted?: boolean }) {
  const { colors } = useTheme();
  const level = Math.min(5, Math.max(1, Math.round(grade)));
  const color = LEVEL_COLORS[level];
  const glyph = Math.round(size * 0.58);
  if (muted) {
    return (
      <View style={[s.medal, { width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: colors.borderStrong }]}>
        <Ionicons name={LEVEL_ICONS[level]} size={glyph} color={colors.textMuted} />
      </View>
    );
  }
  return (
    <LinearGradient
      colors={difficultyGradient(level)!}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[s.medal, { width: size, height: size, borderRadius: size / 2, shadowColor: color }]}
    >
      <LinearGradient
        colors={["rgba(255,255,255,0.35)", "rgba(255,255,255,0)"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.5, y: 0.6 }}
        style={StyleSheet.absoluteFill}
      />
      <Ionicons name={LEVEL_ICONS[level]} size={glyph} color={LEVEL_INK[level]} />
    </LinearGradient>
  );
}

/** A route's difficulty, e.g. (flame) HARD. Nothing when it has none. */
export function DifficultyBadge({ grade, compact, suffix }: { grade?: number | null; compact?: boolean; suffix?: string }) {
  const { colors } = useTheme();
  const label = difficultyLabel(grade);
  if (!label || !grade) return null;
  const color = difficultyColor(grade)!;
  return (
    <View
      style={[s.badge, { backgroundColor: colors.surfaceAlt, borderColor: color }, compact && s.badgeCompact]}
      accessibilityLabel={`Difficulty: ${label}${suffix ? `, ${suffix}` : ""}`}
    >
      <DifficultyIcon grade={grade} size={compact ? 15 : 18} />
      <AppText style={[s.badgeText, { color: colors.text, fontSize: compact ? 10 : 11 }]}>{label.toUpperCase()}</AppText>
      {suffix ? <AppText style={[s.badgeSuffix, { color: colors.textMuted, fontSize: compact ? 10 : 11 }]}>{suffix}</AppText> : null}
    </View>
  );
}

/** One level to pick: its emblem pops when picked. */
function PickerOption({
  n,
  on,
  disabled,
  onPress,
}: {
  n: number;
  on: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const reduce = useReduceMotion();
  const color = difficultyColor(n)!;
  const scale = useSharedValue(on ? 1.12 : 1);
  useEffect(() => {
    const target = on ? 1.12 : 1;
    scale.value = reduce ? target : on ? withSequence(withSpring(1.3, { damping: 9, stiffness: 320 }), withSpring(target, { damping: 12 })) : withSpring(target);
  }, [on, reduce, scale]);
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, disabled }}
      accessibilityLabel={DIFFICULTY_LEVELS[n]}
      style={({ pressed }) => [
        s.option,
        { borderColor: on ? color : colors.border, backgroundColor: on ? colors.surfaceAlt : "transparent" },
        pressed && s.pressed,
        disabled && s.disabled,
      ]}
    >
      <Animated.View style={pop}>
        <DifficultyIcon grade={n} size={28} muted={!on} />
      </Animated.View>
      <AppText numberOfLines={1} style={[s.optionText, { color: on ? colors.text : colors.textMuted }]}>
        {DIFFICULTY_LEVELS[n]}
      </AppText>
    </Pressable>
  );
}

/** Five levels to pick from. Tapping the picked one again clears it when `allowClear`. */
export function DifficultyPicker({
  value,
  onChange,
  disabled,
  allowClear,
}: {
  value: number | null | undefined;
  onChange: (grade: number | null) => void;
  disabled?: boolean;
  allowClear?: boolean;
}) {
  return (
    <View style={s.picker} accessibilityRole="radiogroup">
      {DIFFICULTY_VALUES.map((n) => {
        const on = value === n;
        return <PickerOption key={n} n={n} on={on} disabled={disabled} onPress={() => onChange(on && allowClear ? null : n)} />;
      })}
    </View>
  );
}

const s = StyleSheet.create({
  medal: { alignItems: "center", justifyContent: "center", overflow: "hidden", elevation: 2, shadowOpacity: 0.35, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingLeft: 3,
    paddingRight: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  badgeCompact: { paddingLeft: 2, paddingRight: 6, paddingVertical: 1, gap: 4 },
  badgeText: { fontFamily: fonts.bold, letterSpacing: 0.6 },
  badgeSuffix: { fontFamily: fonts.bold },
  picker: { flexDirection: "row", gap: 6 },
  option: { flex: 1, alignItems: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 2, borderRadius: 12, borderWidth: 1.5 },
  optionText: { fontFamily: fonts.bold, fontSize: 10.5 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
