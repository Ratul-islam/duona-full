import React from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/src/ui/kit";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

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

/** Bars that fill up with the level, like a signal meter: readable without the colour. */
function Meter({ grade, size }: { grade: number; size: number }) {
  const { colors } = useTheme();
  const color = difficultyColor(grade)!;
  return (
    <View style={[s.meter, { height: size }]}>
      {DIFFICULTY_VALUES.map((n) => (
        <View
          key={n}
          style={{
            width: Math.max(2, Math.round(size / 4)),
            height: Math.round((size * (n + 1)) / 6),
            borderRadius: 1,
            backgroundColor: n <= grade ? color : colors.borderStrong,
          }}
        />
      ))}
    </View>
  );
}

/** A route's difficulty, e.g. ▂▄▆ Hard. Nothing when it has none. */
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
      <Meter grade={Math.round(grade)} size={compact ? 9 : 11} />
      <AppText style={[s.badgeText, { color: colors.text, fontSize: compact ? 10 : 11 }]}>{label.toUpperCase()}</AppText>
      {suffix ? <AppText style={[s.badgeSuffix, { color: colors.textMuted, fontSize: compact ? 10 : 11 }]}>{suffix}</AppText> : null}
    </View>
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
  const { colors } = useTheme();
  return (
    <View style={s.picker} accessibilityRole="radiogroup">
      {DIFFICULTY_VALUES.map((n) => {
        const on = value === n;
        const color = difficultyColor(n)!;
        return (
          <Pressable
            key={n}
            onPress={() => onChange(on && allowClear ? null : n)}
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
            <Meter grade={n} size={12} />
            <AppText numberOfLines={1} style={[s.optionText, { color: on ? colors.text : colors.textMuted }]}>
              {DIFFICULTY_LEVELS[n]}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  meter: { flexDirection: "row", alignItems: "flex-end", gap: 1 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  badgeCompact: { paddingHorizontal: 6, paddingVertical: 1, gap: 4 },
  badgeText: { fontFamily: fonts.bold, letterSpacing: 0.6 },
  badgeSuffix: { fontFamily: fonts.bold },
  picker: { flexDirection: "row", gap: 6 },
  option: { flex: 1, alignItems: "center", gap: 5, paddingVertical: 9, paddingHorizontal: 2, borderRadius: 12, borderWidth: 1.5 },
  optionText: { fontFamily: fonts.bold, fontSize: 10.5 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
