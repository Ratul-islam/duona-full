import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { AppText } from "@/src/ui/kit";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

const STAR_GOLD = "#F5B301";

/** A 0-5 rating as stars, halves included. */
export function Stars({ value, size = 14, color }: { value: number; size?: number; color?: string }) {
  const { colors } = useTheme();
  const fill = color ?? STAR_GOLD;
  return (
    <View style={s.row} accessibilityLabel={`${value.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const name = value >= n - 0.25 ? "star" : value >= n - 0.75 ? "star-half" : "star-outline";
        return <Ionicons key={n} name={name} size={size} color={name === "star-outline" ? colors.textFaint : fill} />;
      })}
    </View>
  );
}

/** Average and count, e.g. ★★★★☆ 4.2 (18). "Not rated yet" when nobody has. */
export function RatingSummary({ avg, count, size = 14 }: { avg: number; count: number; size?: number }) {
  if (!count) {
    return (
      <AppText variant="caption" tone="faint">
        Not rated yet
      </AppText>
    );
  }
  return (
    <View style={s.summary}>
      <Stars value={avg} size={size} />
      <AppText variant="label">{avg.toFixed(1)}</AppText>
      <AppText variant="caption" tone="muted">
        ({count})
      </AppText>
    </View>
  );
}

/** Five tappable stars for your own rating. */
export function StarInput({
  value,
  onChange,
  disabled,
  size = 34,
}: {
  value: number | null;
  onChange: (stars: number) => void;
  disabled?: boolean;
  size?: number;
}) {
  const { colors } = useTheme();
  return (
    <View style={s.inputRow} accessibilityRole="adjustable" accessibilityValue={{ min: 0, max: 5, now: value ?? 0 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = (value ?? 0) >= n;
        return (
          <Pressable
            key={n}
            onPress={() => onChange(n)}
            disabled={disabled}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`${n} ${n === 1 ? "star" : "stars"}`}
            accessibilityState={{ selected: value === n, disabled }}
            style={({ pressed }) => [pressed && s.pressed, disabled && s.disabled]}
          >
            <Ionicons name={on ? "star" : "star-outline"} size={size} color={on ? STAR_GOLD : colors.textFaint} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** A route players have repeated a lot and rated highly. */
export function VerifiedBadge({ compact }: { compact?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[s.badge, { backgroundColor: colors.accentSoft, borderColor: colors.accent }, compact && s.badgeCompact]}
      accessibilityLabel="Verified route"
    >
      <Ionicons name="checkmark-circle" size={compact ? 11 : 13} color={colors.accentText} />
      <AppText style={[s.badgeText, { color: colors.accentText, fontSize: compact ? 10 : 11 }]}>VERIFIED</AppText>
    </View>
  );
}

export const RATING_LABELS = ["", "Poor", "Fair", "Good", "Great", "Classic"] as const;

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 1 },
  summary: { flexDirection: "row", alignItems: "center", gap: 6 },
  inputRow: { flexDirection: "row", gap: 10, justifyContent: "center" },
  pressed: { transform: [{ scale: 0.9 }] },
  disabled: { opacity: 0.5 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  badgeCompact: { paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { fontFamily: fonts.bold, letterSpacing: 0.6 },
});
