import React, { useEffect, useMemo } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

import { useAuthStore } from "@/src/auth/auth.store";
import { useReduceMotion } from "@/src/settings/appSettings";
import { AppText } from "@/src/ui/kit";
import { Avatar } from "@/src/ui/leaderboard/components";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

export type GameDetails = {
  _id?: string;
  /** The player: populated (names) on some lists, just an id on others. */
  userId?: { _id?: string; firstName?: string; lastName?: string; email?: string } | string;
  sessionId?: string;
  status?: string;
  score?: number;
  correct?: number;
  wrong?: number;
  time?: number;
  deviceId?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  deviceSecret?: string;
  /** The route's name, when the caller knows it. */
  pathName?: string;
  /** Raw sessions carry the route populated. */
  pathId?: { name?: string } | string | null;
};

/** A game's length (whole seconds, as the board reports it): "45s", "3:07", "1:02:15". Empty when unknown. */
export function formatDuration(time?: number) {
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0) return "";
  const total = Math.round(time);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  if (m > 0) return `${m}:${String(sec).padStart(2, "0")}`;
  return `${sec}s`;
}

const safeNum = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);

function when(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Strong ease-out: things arriving on screen. */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const COUNT_MS = 750;
/** The peg tally draws at most this many holes; more scale down to fit (the numbers under it stay exact). */
const MAX_PEGS = 40;

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

/**
 * Entering animation: fades in while growing from `fromScale` (never from 0) and turning from `fromRotate` to
 * `toRotate` degrees, after `delay` ms. Opacity and transform only, on the UI thread.
 */
function popIn(delay: number, duration: number, fromScale: number, fromRotate = 0, toRotate = 0) {
  return () => {
    "worklet";
    const timing = { duration, easing: EASE_OUT };
    return {
      initialValues: { opacity: 0, transform: [{ rotate: `${fromRotate}deg` }, { scale: fromScale }] },
      animations: {
        opacity: withDelay(delay, withTiming(1, timing)),
        transform: [{ rotate: withDelay(delay, withTiming(`${toRotate}deg`, timing)) }, { scale: withDelay(delay, withTiming(1, timing)) }],
      },
    };
  };
}

/** A number that counts up from 0 when it appears, on the UI thread. Static with reduce motion. */
function CountUp({ value, reduce, style }: { value: number; reduce: boolean; style: any }) {
  const shown = useSharedValue(reduce ? value : 0);
  useEffect(() => {
    shown.set(reduce ? value : withDelay(120, withTiming(value, { duration: COUNT_MS, easing: EASE_OUT })));
  }, [value, reduce, shown]);
  const animatedProps = useAnimatedProps(() => {
    const n = Math.round(shown.get());
    return { text: n.toLocaleString(), defaultValue: n.toLocaleString() } as any;
  });
  return (
    <AnimatedTextInput
      editable={false}
      pointerEvents="none"
      underlineColorAndroid="transparent"
      style={style}
      defaultValue={(reduce ? value : 0).toLocaleString()}
      animatedProps={animatedProps}
      accessibilityLabel={`${value} points`}
    />
  );
}

/** The holes hit, as peg holes lighting up one after another: correct filled, wrong as red rings. */
function PegTally({ correct, wrong, reduce }: { correct: number; wrong: number; reduce: boolean }) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const total = correct + wrong;
  const scale = total > MAX_PEGS ? MAX_PEGS / total : 1;
  const good = Math.round(correct * scale);
  const bad = total > MAX_PEGS ? MAX_PEGS - good : wrong;
  const pegs = [...Array(good).fill(true), ...Array(bad).fill(false)] as boolean[];
  if (!total) {
    return (
      <AppText variant="caption" tone="faint">
        No holes hit
      </AppText>
    );
  }
  return (
    <View style={s.pegs} accessible accessibilityLabel={`${correct} correct, ${wrong} wrong`}>
      {pegs.map((ok, i) => (
        <Animated.View
          key={i}
          entering={reduce ? undefined : popIn(200 + i * Math.max(10, Math.round(420 / pegs.length)), 160, 0.6)}
          style={[
            s.peg,
            ok
              ? { backgroundColor: colors.accent, borderColor: colors.accent }
              : { backgroundColor: "transparent", borderColor: colors.danger },
          ]}
        />
      ))}
    </View>
  );
}

/** One game's result: who, which route, the score (counting up), the pegs hit, accuracy and time. */
export function GameDetailsModal({
  visible,
  game,
  onClose,
  onScanAgainLabel = "Done",
  showDeviceSecret = false,
  climberName,
}: {
  visible: boolean;
  game: GameDetails | null;
  onClose: () => void;
  onScanAgainLabel?: string;
  showDeviceSecret?: boolean;
  /** The player's name when the game itself doesn't carry it (it's the signed-in player's own game by default). */
  climberName?: string;
}) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const reduce = useReduceMotion();
  const me = useAuthStore((st) => st.user);

  const score = safeNum(game?.score);
  const correct = safeNum(game?.correct);
  const wrong = safeNum(game?.wrong);
  const time = safeNum(game?.time);
  const accuracy = correct + wrong ? Math.round((correct / (correct + wrong)) * 100) : null;

  // The name: the game's own (populated player), the caller's, or the signed-in player when it's theirs.
  const climber = useMemo(() => {
    const u = game?.userId;
    if (u && typeof u === "object") {
      const full = `${u.firstName || ""} ${u.lastName || ""}`.trim();
      if (full) return { name: full, seed: u._id };
    }
    if (climberName) return { name: climberName, seed: typeof u === "string" ? u : undefined };
    const ownId = typeof u === "string" ? u : u?._id;
    if (me && (!ownId || ownId === me.id)) return { name: me.name || me.email, seed: me.id };
    return { name: "Climber", seed: ownId };
  }, [game, climberName, me]);

  const status = game?.status?.toLowerCase();
  const sent = status === "completed";
  const routeName = game?.pathName ?? (game?.pathId && typeof game.pathId === "object" ? game.pathId.name : undefined);
  const date = when(game?.endedAt ?? game?.startedAt ?? game?.createdAt);

  const enter = (order: number) =>
    reduce ? undefined : FadeInDown.duration(280).delay(order * 50).easing(EASE_OUT).withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] });

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Animated.View
          entering={reduce ? undefined : popIn(0, 220, 0.96)}
          style={s.card}
        >
          <Pressable onPress={(e) => e.stopPropagation()} style={s.cardInner} accessibilityViewIsModal>
            <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false} bounces={false}>
              {/* Who and when */}
              <Animated.View entering={enter(0)} style={s.head}>
                <Avatar name={climber.name} seed={climber.seed} size={38} />
                <View style={s.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {climber.name}
                  </AppText>
                  <AppText variant="caption" tone="muted" numberOfLines={1}>
                    {date || "Game summary"}
                  </AppText>
                </View>
                <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={s.close}>
                  <Ionicons name="close" size={18} color={colors.textMuted} />
                </Pressable>
              </Animated.View>

              {/* The route, and the score counting up */}
              <Animated.View entering={enter(1)} style={s.hero}>
                <AppText variant="overline" tone="muted" numberOfLines={1}>
                  {routeName || "Route"}
                </AppText>
                <View style={s.scoreRow}>
                  <CountUp value={score} reduce={reduce} style={[s.score, { color: colors.text }]} />
                  <AppText variant="label" tone="muted" style={s.pts}>
                    pts
                  </AppText>
                </View>

                {/* Sent: a stamp that lands as the count finishes. */}
                {sent ? (
                  <Animated.View
                    entering={reduce ? undefined : popIn(120 + COUNT_MS - 80, 220, 1.25, -20, -8)}
                    style={[s.stamp, { borderColor: colors.accent }]}
                  >
                    <Ionicons name="checkmark" size={13} color={colors.accentText} />
                    <AppText style={[s.stampText, { color: colors.accentText }]}>SENT</AppText>
                  </Animated.View>
                ) : (
                  <View style={[s.stamp, s.stampMuted, { borderColor: colors.borderStrong }]}>
                    <AppText style={[s.stampText, { color: colors.textMuted }]}>
                      {status === "abandoned" ? "NOT FINISHED" : (game?.status ?? "—").toUpperCase()}
                    </AppText>
                  </View>
                )}
              </Animated.View>

              {/* The pegs hit */}
              <Animated.View entering={enter(2)} style={s.section}>
                <View style={s.sectionHead}>
                  <AppText variant="overline" tone="muted">
                    Pegs
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    <AppText variant="caption" style={{ color: colors.accentText, fontFamily: fonts.bold }}>
                      {correct}
                    </AppText>{" "}
                    correct ·{" "}
                    <AppText variant="caption" style={{ color: wrong ? colors.danger : colors.textMuted, fontFamily: fonts.bold }}>
                      {wrong}
                    </AppText>{" "}
                    wrong
                  </AppText>
                </View>
                <PegTally correct={correct} wrong={wrong} reduce={reduce} />
              </Animated.View>

              {/* The numbers */}
              <Animated.View entering={enter(3)} style={[s.stats, { borderColor: colors.border }]}>
                <Stat label="Accuracy" value={accuracy === null ? "—" : `${accuracy}%`} />
                <View style={[s.divider, { backgroundColor: colors.border }]} />
                <Stat label="Time" value={formatDuration(time) || "—"} />
                <View style={[s.divider, { backgroundColor: colors.border }]} />
                <Stat label="Holes" value={String(correct + wrong)} />
              </Animated.View>

              {showDeviceSecret && game?.deviceSecret ? (
                <AppText variant="caption" tone="faint" style={s.mac}>
                  Arena {game.deviceSecret}
                </AppText>
              ) : null}

              <Animated.View entering={enter(4)}>
                <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [s.done, pressed && s.donePressed]}>
                  <AppText style={s.doneText}>{onScanAgainLabel}</AppText>
                </Pressable>
              </Animated.View>
            </ScrollView>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const s = useThemedStyles(makeStyles);
  return (
    <View style={s.stat}>
      <AppText style={s.statValue} numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" tone="faint">
        {label}
      </AppText>
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    backdrop: { flex: 1, backgroundColor: c.overlay, justifyContent: "center", paddingHorizontal: 20 },
    card: {
      width: "100%",
      maxWidth: 440,
      maxHeight: "88%",
      alignSelf: "center",
      borderRadius: 28,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 18 },
      shadowOpacity: 0.25,
      shadowRadius: 30,
      elevation: 14,
    },
    cardInner: { flexShrink: 1 },
    content: { padding: 22, gap: 20 },

    head: { flexDirection: "row", alignItems: "center", gap: 12 },
    close: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: c.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },

    hero: { gap: 2 },
    scoreRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
    score: {
      fontFamily: fonts.display,
      fontSize: 64,
      lineHeight: 70,
      padding: 0,
      // Room for the italic face's last digit, which Android would otherwise clip.
      paddingRight: 6,
      margin: 0,
      minWidth: 60,
      ...(Platform.OS === "android" ? { includeFontPadding: false, textAlignVertical: "bottom" as const } : null),
    },
    pts: { marginBottom: 12 },
    stamp: {
      position: "absolute",
      right: 0,
      bottom: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 8,
      borderWidth: 2,
      transform: [{ rotate: "-8deg" }],
    },
    stampMuted: { transform: [{ rotate: "0deg" }], borderWidth: 1 },
    // Upright, not the italic display face: Android measures italic text too narrow and cuts the last letter ("SEN").
    stampText: { fontFamily: fonts.condensedBold, fontSize: 15, letterSpacing: 1.2, paddingRight: 2 },

    section: { gap: 10 },
    sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    pegs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    peg: { width: 14, height: 14, borderRadius: 7, borderWidth: 2 },

    stats: {
      flexDirection: "row",
      alignItems: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      paddingVertical: 14,
    },
    stat: { flex: 1, alignItems: "center", gap: 2 },
    statValue: { fontFamily: fonts.condensedBold, fontSize: 22, lineHeight: 26, color: c.text },
    divider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch" },

    mac: { textAlign: "center", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", marginTop: -8 },

    done: { height: 50, borderRadius: 25, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" },
    donePressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
    doneText: { color: c.onAccent, fontFamily: fonts.bold, fontSize: 15 },
  });
