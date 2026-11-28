import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { Easing, FadeInDown } from "react-native-reanimated";

import { useReduceMotion } from "@/src/settings/appSettings";
import { Avatar } from "@/src/ui/leaderboard/components";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

/** Text on the score tag's colour: dark, like the print on a gym's route tag. */
const TAG_INK = "#0A0A0A";
const ACCENT_DEEP = "#4C9A00";
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** Only the first few cards of a list slide in (the rest are below the fold). */
const ANIMATED_ITEMS = 8;

/**
 * Cards in a list arriving one after another: a short slide up and fade, on the UI thread. `index` is the card's
 * place in the list; past the first few (or with reduce motion) they just appear.
 */
export function useCardEntrance() {
  const reduce = useReduceMotion();
  return (index: number) =>
    reduce || index >= ANIMATED_ITEMS
      ? undefined
      : FadeInDown.duration(340)
          .delay(60 + index * 55)
          .easing(EASE_OUT)
          .withInitialValues({ opacity: 0, transform: [{ translateY: 18 }] });
}

export type RunCardProps = {
  /** Big line: the route (your own runs) or the player (a route's attempts). */
  title: string;
  /** A second name beside the title (e.g. the route, on all-routes history). */
  subtitle?: string;
  /** Show the player's avatar (attempt history). */
  avatar?: { name: string; seed?: string };
  score: number;
  /** Finished the route. */
  sent: boolean;
  /** Why it ended, when it wasn't sent ("Timed out", "Stopped"…). */
  endLabel?: string;
  correct: number;
  wrong: number;
  /** "3:07" or null. */
  time?: string | null;
  /** "Nov 26, 18:42" */
  when?: string;
  /** The newest of the list. */
  latest?: boolean;
  onPress?: () => void;
  /** Place in the list, for the entrance animation. */
  index?: number;
};

/**
 * One game, styled to match the route cards: a score tag (accent gradient when the route was sent, grey when not),
 * the route or player, when and how long, a correct-vs-wrong bar with the numbers, and a SENT stamp or why it ended.
 */
export function RunCard({
  title,
  subtitle,
  avatar,
  score,
  sent,
  endLabel,
  correct,
  wrong,
  time,
  when,
  latest,
  onPress,
  index = 0,
}: RunCardProps) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const enter = useCardEntrance();
  const hits = correct + wrong;
  const accuracy = hits ? Math.round((correct / hits) * 100) : null;
  const ink = sent ? TAG_INK : colors.text;

  const card = (
    <View style={s.card}>
      {/* The score tag */}
      <LinearGradient
        colors={sent ? [colors.accent, ACCENT_DEEP] : [colors.surfaceAlt, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[s.tag, !sent && { borderWidth: 1, borderColor: colors.border }]}
      >
        {/* A laminated tag's sheen */}
        <LinearGradient colors={["rgba(255,255,255,0.22)", "rgba(255,255,255,0)"]} start={{ x: 0, y: 0 }} end={{ x: 0.6, y: 0.6 }} style={StyleSheet.absoluteFill} />
        <View style={[s.tagHole, { backgroundColor: colors.surface }]} />
        <Text style={[s.tagScore, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>
          {score.toLocaleString()}
        </Text>
        <Text style={[s.tagUnit, { color: ink }]}>PTS</Text>
      </LinearGradient>

      <View style={s.main}>
        <View style={s.titleRow}>
          {avatar ? <Avatar name={avatar.name} seed={avatar.seed} size={24} /> : null}
          <Text style={s.title} numberOfLines={1}>
            {title}
            {subtitle ? <Text style={s.subtitle}>{`  ·  ${subtitle}`}</Text> : null}
          </Text>
          {latest ? (
            <View style={[s.latest, { backgroundColor: colors.text }]}>
              <Text style={[s.latestText, { color: colors.bg }]}>LATEST</Text>
            </View>
          ) : null}
        </View>

        <View style={s.metaRow}>
          {sent ? (
            <View style={[s.stamp, { borderColor: colors.accent }]}>
              <Ionicons name="checkmark" size={10} color={colors.accentText} />
              <Text style={[s.stampText, { color: colors.accentText }]}>SENT</Text>
            </View>
          ) : (
            <View style={[s.stamp, { borderColor: colors.warning }]}>
              <Text style={[s.stampText, { color: colors.warning }]} numberOfLines={1}>
                {(endLabel || "Not finished").toUpperCase()}
              </Text>
            </View>
          )}
          <Text style={s.meta} numberOfLines={1}>
            {[when, time].filter(Boolean).join("  ·  ").toUpperCase()}
          </Text>
        </View>

        {/* Correct against wrong, as one bar, with the numbers under it. */}
        <View style={[s.bar, { backgroundColor: colors.surfaceAlt }]}>
          {hits ? (
            <>
              <View style={{ flex: correct, backgroundColor: colors.accent }} />
              <View style={{ flex: wrong, backgroundColor: colors.danger }} />
            </>
          ) : null}
        </View>
        <View style={s.numbers}>
          <Text style={s.number}>
            <Text style={{ color: colors.accentText }}>✓ {correct}</Text>
            {"   "}
            <Text style={{ color: wrong ? colors.danger : colors.textFaint }}>✗ {wrong}</Text>
          </Text>
          <Text style={s.accuracy}>{accuracy === null ? "—" : `${accuracy}%`}</Text>
        </View>
      </View>

      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} style={s.chevron} /> : null}
    </View>
  );

  return (
    <Animated.View entering={enter(index)}>
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`${title}${subtitle ? `, ${subtitle}` : ""}, ${score} points, ${sent ? "sent" : endLabel || "not finished"}${when ? `, ${when}` : ""}`}
          style={({ pressed }) => pressed && s.pressed}
        >
          {card}
        </Pressable>
      ) : (
        card
      )}
    </Animated.View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    card: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: 14,
      padding: 10,
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
    },
    pressed: { opacity: 0.92, transform: [{ scale: 0.985 }] },

    tag: {
      width: 74,
      minHeight: 88,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: 10,
      paddingHorizontal: 6,
      overflow: "hidden",
    },
    tagHole: { position: "absolute", top: 6, alignSelf: "center", width: 8, height: 8, borderRadius: 4 },
    // paddingRight: room for the italic face's last digit (Android clips it otherwise).
    tagScore: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, paddingRight: 3 },
    tagUnit: { fontFamily: fonts.condensedBold, fontSize: 10, letterSpacing: 1.4, opacity: 0.75 },

    main: { flex: 1, justifyContent: "center", gap: 6, paddingVertical: 2 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      flex: 1,
      color: c.text,
      fontFamily: fonts.condensedBold,
      fontSize: 18,
      lineHeight: 21,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    subtitle: { color: c.textMuted, fontFamily: fonts.condensed, fontSize: 14, textTransform: "none", letterSpacing: 0 },
    latest: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
    latestText: { fontFamily: fonts.condensedBold, fontSize: 9.5, letterSpacing: 1 },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    // Never squeezed by the date beside it (it read "SEN" on narrow phones).
    stamp: { flexDirection: "row", alignItems: "center", gap: 2, borderWidth: 1.2, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, maxWidth: "60%", flexShrink: 0 },
    stampText: { fontFamily: fonts.condensedBold, fontSize: 10, letterSpacing: 0.9, paddingRight: 1 },
    meta: { flex: 1, color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 11.5, letterSpacing: 0.8 },
    bar: { flexDirection: "row", height: 5, borderRadius: 3, overflow: "hidden", marginTop: 2 },
    numbers: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    number: { fontFamily: fonts.condensedBold, fontSize: 13, letterSpacing: 0.4 },
    accuracy: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 13, letterSpacing: 0.4 },
    chevron: { alignSelf: "center" },
  });
