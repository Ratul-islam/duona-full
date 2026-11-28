import React from "react";
import { StyleSheet, Text, type TextProps } from "react-native";

import { fonts } from "../theme/fonts";
import { useTheme } from "../theme/theme";

const VARIANTS = StyleSheet.create({
  /** Big numbers: scores, points, ranks. */
  score: { fontFamily: fonts.display, fontSize: 44, lineHeight: 48, letterSpacing: 0.2 },
  display: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38, letterSpacing: 0.3, textTransform: "uppercase" },
  title: { fontFamily: fonts.condensedBold, fontSize: 26, lineHeight: 30, letterSpacing: 0.2 },
  heading: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
  label: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  overline: { fontFamily: fonts.condensedBold, fontSize: 13, lineHeight: 16, letterSpacing: 1.2, textTransform: "uppercase" },
});

export type TextVariant = keyof typeof VARIANTS;
export type TextTone = "default" | "muted" | "faint" | "accent" | "danger" | "onAccent";

export function AppText({
  variant = "body",
  tone = "default",
  align,
  style,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone; align?: "left" | "center" | "right" }) {
  const { colors } = useTheme();
  const color = {
    default: colors.text,
    muted: colors.textMuted,
    faint: colors.textFaint,
    accent: colors.accentText,
    danger: colors.danger,
    onAccent: colors.onAccent,
  }[tone];
  return <Text {...props} style={[VARIANTS[variant], { color }, align && { textAlign: align }, style]} />;
}
