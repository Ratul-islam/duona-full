import React, { useEffect } from "react";
import {
  Animated,
  Image,
  Pressable,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  View,
  useAnimatedValue,
  type RefreshControlProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { useReduceMotion } from "../../settings/appSettings";
import { centeredContent, useGutter } from "../layout/responsive";
import { radius } from "../theme/colors";
import { useTheme } from "../theme/theme";
import { AppText } from "./AppText";
import { Button } from "./Button";

/**
 * A screen: safe-area aware, on the theme background, with content capped to a readable width.
 * `scroll` makes it a keyboard-aware ScrollView; otherwise children fill the space (e.g. a FlatList).
 */
export function Screen({
  children,
  header,
  scroll = false,
  padded = true,
  edges = ["top", "left", "right"],
  refreshControl,
  contentStyle,
  glow = true,
}: {
  children: React.ReactNode;
  header?: React.ReactNode;
  /** The faint accent glow at the top, the app's signature. Off for full-bleed screens (camera, editors). */
  glow?: boolean;
  scroll?: boolean;
  padded?: boolean;
  edges?: Edge[];
  refreshControl?: React.ReactElement<RefreshControlProps>;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const { colors, scheme } = useTheme();
  const gutter = useGutter();
  const padding = padded ? { paddingHorizontal: gutter } : null;

  return (
    <SafeAreaView style={[s.flex, { backgroundColor: colors.bg }]} edges={edges}>
      {glow ? (
        <LinearGradient
          pointerEvents="none"
          colors={[scheme === "dark" ? "rgba(116, 215, 0, 0.13)" : "rgba(116, 215, 0, 0.20)", "rgba(116, 215, 0, 0)"]}
          style={s.glow}
        />
      ) : null}
      {header}
      {/* Android draws edge-to-edge, so the window no longer shrinks for the keyboard: avoid it on both platforms. */}
      {scroll ? (
        <KeyboardAvoidingView style={s.flex} behavior="padding">
          <ScrollView
            style={s.flex}
            contentContainerStyle={[s.scrollContent, padding, centeredContent, contentStyle]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            refreshControl={refreshControl}
          >
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      ) : (
        <View style={[s.flex, padding, centeredContent, contentStyle]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

/** A screen's top bar: back button, title and an optional action on the right. */
export function Header({
  title,
  onBack,
  right,
  subtitle,
}: {
  title?: string;
  onBack?: () => void;
  right?: React.ReactNode;
  subtitle?: string;
}) {
  const gutter = useGutter();
  return (
    <View style={[s.header, { paddingHorizontal: gutter - 8 }, centeredContent]}>
      <View style={s.headerSide}>
        {onBack ? <BackButton onPress={onBack} /> : null}
      </View>
      <View style={s.headerTitle}>
        {title ? (
          <AppText variant="title" numberOfLines={1} align="center" style={s.headerTitleText}>
            {title}
          </AppText>
        ) : null}
        {subtitle ? (
          <AppText variant="caption" tone="muted" numberOfLines={1} align="center">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <View style={[s.headerSide, s.headerRight]}>{right}</View>
    </View>
  );
}

/** A round back button, the same on every screen. */
export function BackButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Back"
      style={({ pressed }) => [
        s.back,
        { backgroundColor: pressed ? colors.surfaceAlt : colors.surface, borderColor: colors.border },
      ]}
    >
      <Ionicons name="chevron-back" size={20} color={colors.text} />
    </Pressable>
  );
}

export function Card({ children, style, padded = true }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[s.card, padded && s.cardPadded, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      {children}
    </View>
  );
}

/** A grey placeholder that gently pulses while content loads. */
export function Skeleton({ width = "100%", height = 16, rounded = radius.sm, style }: {
  width?: number | `${number}%`;
  height?: number;
  rounded?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const pulse = useAnimatedValue(0.55);
  const still = useReduceMotion();

  useEffect(() => {
    if (still) {
      pulse.setValue(0.8);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.55, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, still]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: rounded, backgroundColor: colors.skeleton, opacity: pulse }, style]}
    />
  );
}

/** Card-shaped placeholders standing in for a list that is still loading. */
export function SkeletonList({ count = 4, height = 72 }: { count?: number; height?: number }) {
  return (
    <View style={s.skeletonList} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} style={{ minHeight: height }}>
          <Skeleton width="55%" height={14} />
          <Skeleton width="35%" height={12} style={s.skeletonGap} />
        </Card>
      ))}
    </View>
  );
}

/** A centred message for empty lists and failed loads, with an optional action. */
export function StateView({
  icon = "alert-circle",
  title,
  message,
  actionLabel,
  onAction,
  tone = "default",
}: {
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: "default" | "danger";
}) {
  const { colors } = useTheme();
  return (
    <View style={s.state}>
      <View style={[s.stateIcon, { backgroundColor: tone === "danger" ? colors.dangerSoft : colors.accentSoft }]}>
        <Ionicons name={icon} size={28} color={tone === "danger" ? colors.danger : colors.accentText} />
      </View>
      <AppText variant="heading" align="center">
        {title}
      </AppText>
      {message ? (
        <AppText tone="muted" align="center" style={s.stateMessage}>
          {message}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <Button title={actionLabel} onPress={onAction} variant="secondary" size="sm" style={s.stateAction} />
      ) : null}
    </View>
  );
}

/** A failed load, with a retry button. */
export function ErrorState({ message, onRetry, title = "Couldn't load this" }: { message?: string | null; onRetry?: () => void; title?: string }) {
  return (
    <StateView
      icon="cloud-offline"
      tone="danger"
      title={title}
      message={message ?? undefined}
      actionLabel={onRetry ? "Try again" : undefined}
      onAction={onRetry}
    />
  );
}

/** A one-line notice inside a form or card. */
export function Banner({ tone = "danger", message }: { tone?: "danger" | "info" | "success"; message: string }) {
  const { colors } = useTheme();
  const look = {
    danger: { bg: colors.dangerSoft, fg: colors.danger, icon: "alert-circle" as const },
    info: { bg: colors.surfaceAlt, fg: colors.textMuted, icon: "information-circle" as const },
    success: { bg: colors.accentSoft, fg: colors.accentText, icon: "checkmark-circle" as const },
  }[tone];
  return (
    <View style={[s.banner, { backgroundColor: look.bg }]} accessibilityLiveRegion="polite">
      <Ionicons name={look.icon} size={18} color={look.fg} />
      <AppText variant="label" style={[s.bannerText, { color: look.fg }]}>
        {message}
      </AppText>
    </View>
  );
}

/** The Duonamic logo, in the version that reads on the current background. */
export function Logo({ width = 180 }: { width?: number }) {
  const { scheme } = useTheme();
  return (
    <Image
      source={scheme === "dark" ? require("../../../assets/images/logo-dark.png") : require("../../../assets/images/logo-light.png")}
      style={{ width, height: width * (143 / 260) }}
      resizeMode="contain"
      accessibilityLabel="Duonamic Arena Studio"
    />
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  scrollContent: { paddingBottom: 40, flexGrow: 1 },
  glow: { position: "absolute", top: 0, left: 0, right: 0, height: 300 },
  header: { flexDirection: "row", alignItems: "center", minHeight: 60, paddingVertical: 8 },
  headerTitleText: { fontSize: 22, lineHeight: 26 },
  back: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center", marginLeft: 8 },
  headerSide: { minWidth: 48, alignItems: "flex-start" },
  headerRight: { alignItems: "flex-end" },
  headerTitle: { flex: 1, alignItems: "center" },
  card: { borderRadius: radius.xl, borderWidth: 1 },
  cardPadded: { padding: 16 },
  skeletonList: { gap: 12 },
  skeletonGap: { marginTop: 10 },
  state: { alignItems: "center", paddingVertical: 40, paddingHorizontal: 24 },
  stateIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", marginBottom: 14 },
  stateMessage: { marginTop: 6 },
  stateAction: { marginTop: 18, minWidth: 140 },
  banner: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: radius.md, marginBottom: 14 },
  bannerText: { flex: 1 },
});
