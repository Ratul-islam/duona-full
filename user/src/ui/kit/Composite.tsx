import React, { useRef } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BlurTargetView, BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { openLegal } from "../auth/legalLinks";
import { radius } from "../theme/colors";
import { useTheme, type ThemePreference } from "../theme/theme";
import { AppText } from "./AppText";
import { Card, Logo } from "./Surfaces";

/** Light / Dark / System. */
export function ThemePicker() {
  const { colors, preference, setPreference } = useTheme();
  const options: { value: ThemePreference; label: string; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
    { value: "light", label: "Light", icon: "sunny" },
    { value: "dark", label: "Dark", icon: "moon" },
    { value: "system", label: "Auto", icon: "phone-portrait" },
  ];

  return (
    <Card>
      <AppText variant="heading">Appearance</AppText>
      <View style={[s.segment, { backgroundColor: colors.surfaceAlt }]} accessibilityRole="radiogroup">
        {options.map((option) => {
          const active = preference === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => setPreference(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              style={[s.option, active && { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Ionicons name={option.icon} size={16} color={active ? colors.text : colors.textMuted} />
              <AppText variant="label" tone={active ? "default" : "muted"}>
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

/** The frame every sign-in screen shares: logo, title, form, and the legal line at the bottom. */
export function AuthScaffold({
  title,
  subtitle,
  children,
  footer,
  onBack,
  showLegal = false,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onBack?: () => void;
  showLegal?: boolean;
}) {
  const { colors, scheme } = useTheme();
  const backdrop = useRef<View>(null);
  const glass = scheme === "dark" ? s.glassDark : s.glassLight;

  return (
    <View style={[s.flex, { backgroundColor: colors.bg }]}>
      <GradientBackdrop targetRef={backdrop} />
      <SafeAreaView style={s.flex} edges={["top", "bottom", "left", "right"]}>
        {/* Android draws edge-to-edge, so the window no longer shrinks for the keyboard: avoid it on both platforms. */}
        <KeyboardAvoidingView style={s.flex} behavior="padding">
          <ScrollView contentContainerStyle={s.authScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={s.authInner}>
              {onBack ? (
                <Pressable
                  onPress={onBack}
                  hitSlop={12}
                  style={[s.back, glass]}
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                >
                  <Ionicons name="chevron-back" size={22} color={colors.text} />
                </Pressable>
              ) : null}

              {/* The box: a frosted pane over the gradient. */}
              <View style={[s.box, { borderColor: glass.borderColor }]}>
                <BlurView
                  intensity={scheme === "dark" ? 40 : 60}
                  tint={scheme === "dark" ? "dark" : "light"}
                  blurTarget={backdrop}
                  blurMethod="dimezisBlurViewSdk31Plus"
                  style={StyleSheet.absoluteFill}
                />
                {/* Over the blur, so the form stays readable where blur isn't available. */}
                <View style={[StyleSheet.absoluteFill, { backgroundColor: glass.backgroundColor }]} />
                <View style={s.logo}>
                  <Logo width={130} />
                </View>
                <AppText variant="display" align="center">
                  {title}
                </AppText>
                {subtitle ? (
                  <AppText tone="muted" align="center" style={s.subtitle}>
                    {subtitle}
                  </AppText>
                ) : null}

                <View style={s.form}>{children}</View>
                {footer ? <View style={s.footer}>{footer}</View> : null}
              </View>

              {showLegal ? (
                <AppText variant="caption" tone="muted" align="center" style={s.legal}>
                  By continuing you agree to our{" "}
                  <AppText variant="caption" tone="default" style={s.link} onPress={openLegal} accessibilityRole="link">
                    Privacy &amp; Terms
                  </AppText>
                  .
                </AppText>
              ) : null}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

/**
 * The theme's gradient with two soft glows of the accent, filling its parent. Frosted panes placed over it blur it:
 * pass this ref as their `blurTarget` (Android needs it).
 */
export function GradientBackdrop({ targetRef }: { targetRef?: React.RefObject<View | null> }) {
  const { scheme, colors } = useTheme();
  const stops =
    scheme === "dark" ? (["#050505", "#0B1404", "#183300"] as const) : (["#F7F8F4", "#E7F4D6", "#C6EA94"] as const);
  return (
    <BlurTargetView ref={targetRef} style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={stops} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[s.glow, s.glowTop, { backgroundColor: colors.accent, opacity: scheme === "dark" ? 0.22 : 0.35 }]} />
      <View style={[s.glow, s.glowBottom, { backgroundColor: colors.accent, opacity: scheme === "dark" ? 0.16 : 0.28 }]} />
    </BlurTargetView>
  );
}

/** A centred text link for secondary actions under a form. */
export function TextLink({ title, onPress, tone = "accent" }: { title: string; onPress: () => void; tone?: "accent" | "muted" }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" style={s.textLink}>
      <AppText variant="label" tone={tone} align="center">
        {title}
      </AppText>
    </Pressable>
  );
}

/** A tappable settings-style row. */
export function ListRow({
  icon,
  title,
  subtitle,
  onPress,
  right,
}: {
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  subtitle?: string;
  onPress?: () => void;
  right?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? colors.surfaceAlt : colors.surface, borderColor: colors.border },
      ]}
    >
      {icon ? (
        <View style={[s.rowIcon, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name={icon} size={20} color={colors.accentText} />
        </View>
      ) : null}
      <View style={s.rowText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" tone="muted" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} /> : null)}
    </Pressable>
  );
}

const s = StyleSheet.create({
  segment: { flexDirection: "row", borderRadius: radius.md, padding: 4, marginTop: 12, gap: 4 },
  option: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  flex: { flex: 1 },
  authScroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, paddingVertical: 24 },
  authInner: { width: "100%", maxWidth: 440, alignSelf: "center" },
  back: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    borderWidth: 1,
    overflow: "hidden",
  },
  box: { borderRadius: 28, borderWidth: 1, overflow: "hidden", paddingHorizontal: 22, paddingTop: 28, paddingBottom: 22 },
  glassDark: { backgroundColor: "rgba(18, 20, 16, 0.62)", borderColor: "rgba(255, 255, 255, 0.10)" },
  glassLight: { backgroundColor: "rgba(255, 255, 255, 0.66)", borderColor: "rgba(255, 255, 255, 0.9)" },
  glow: { position: "absolute", width: 360, height: 360, borderRadius: 180 },
  glowTop: { top: -140, right: -120 },
  glowBottom: { bottom: -160, left: -140 },
  logo: { alignItems: "center", marginBottom: 18 },
  subtitle: { marginTop: 6 },
  form: { marginTop: 24 },
  footer: { marginTop: 8, gap: 4 },
  legal: { marginTop: 22, paddingHorizontal: 16 },
  link: { textDecorationLine: "underline" },
  textLink: { paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.lg, borderWidth: 1 },
  rowIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  rowText: { flex: 1, gap: 2 },
});
