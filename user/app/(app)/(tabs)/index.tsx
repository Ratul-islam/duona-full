import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "../../../src/auth/auth.store";
import { sessionService } from "../../../src/session/session.services";
import { userService } from "../../../src/user/user.service";
import type { UserProfileResponse } from "../../../src/ui/profile/profile.types";
import { getErrorMessage } from "../../../src/ui/auth/error";
import { AppText, Banner, Card, Screen, Skeleton } from "../../../src/ui/kit";
import { radius } from "../../../src/ui/theme/colors";
import { fonts } from "../../../src/ui/theme/fonts";
import { useTheme } from "../../../src/ui/theme/theme";

import { RunCard } from "../../../src/ui/runs/RunCard";
import { GameDetailsModal, formatDuration } from "../../../src/ui/app/GameDetailsModal";

type IconName = React.ComponentProps<typeof Ionicons>["name"];
type Stats = UserProfileResponse["data"]["stats"];
/** A finished game, as the history returns it: the route comes populated in `pathId` (null once it's been deleted). */
type RecentGame = {
  _id?: string;
  sessionId?: string;
  pathName?: string;
  pathId?: { name?: string } | string | null;
  score?: number;
  correct?: number;
  wrong?: number;
  time?: number;
  status?: string;
  endedAt?: string;
  createdAt?: string;
};

/** The game's route name. Every game is played on a route; a missing one was deleted since. */
const routeNameOf = (g: RecentGame) =>
  g.pathName || (g.pathId && typeof g.pathId === "object" && g.pathId.name ? g.pathId.name : "Deleted route");

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function shortDate(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function asList(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  if (Array.isArray(res?.data?.data)) return res.data.data;
  return [];
}

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const user = useAuthStore((st) => st.user);
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const firstName = user?.firstName || user?.name?.split(" ")[0] || "";
  const userId = user?.id;

  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<RecentGame[] | null>(null);
  // The game opened from Recent games (its summary).
  const [openGame, setOpenGame] = useState<RecentGame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const id = userId || (await refreshUser()).id;
      const [profile, games] = await Promise.all([userService.PROFILE(id), sessionService.getCompletedSessions()]);
      setStats(profile?.data?.stats ?? null);
      setRecent(asList(games).slice(0, 3));
    } catch (e) {
      setError(getErrorMessage(e));
      setRecent((r) => r ?? []);
    }
  }, [userId, refreshUser]);

  // Fresh numbers every time the tab is shown (e.g. after finishing a game on Play).
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const attempts = (stats?.totalCorrect ?? 0) + (stats?.totalWrong ?? 0);
  const accuracy = attempts > 0 ? `${Math.round(((stats?.totalCorrect ?? 0) / attempts) * 100)}%` : "–";

  return (
    <Screen
      scroll
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />}
    >
      {/* Greeting */}
      <View style={s.header}>
        <View style={s.flex}>
          <AppText variant="label" tone="muted">
            {greeting()}
          </AppText>
          <AppText variant="display" numberOfLines={1}>
            {firstName ? `Hi, ${firstName}` : "Hi there"}
          </AppText>
        </View>
        <Pressable
          onPress={() => router.push("/(app)/profile")}
          accessibilityRole="button"
          accessibilityLabel="Your profile"
          style={[s.avatar, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}
        >
          <AppText variant="title" tone="accent">
            {(firstName || user?.email || "?").charAt(0).toUpperCase()}
          </AppText>
        </Pressable>
      </View>

      {/* Start */}
      <Pressable
        onPress={() => router.navigate("/(app)/(tabs)/play")}
        accessibilityRole="button"
        accessibilityLabel="Start playing"
        style={({ pressed }) => [s.heroWrap, pressed && s.pressed]}
      >
        <LinearGradient colors={[colors.accent, "#4C9A00"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <Ionicons name="barbell" size={150} color="rgba(0,0,0,0.10)" style={s.heroIcon} />
          <AppText variant="display" tone="onAccent">
            Ready to train?
          </AppText>
          <AppText variant="body" tone="onAccent" style={s.heroText}>
            Scan an arena, pick a route and beat your best score.
          </AppText>
          <View style={s.heroButton}>
            <Ionicons name="play" size={16} color={colors.accent} />
            <AppText variant="label" style={s.heroButtonText}>
              START PLAYING
            </AppText>
          </View>
        </LinearGradient>
      </Pressable>

      {error ? <Banner message={error} /> : null}

      {/* Stats */}
      <SectionTitle title="Your stats" />
      <View style={s.grid}>
        <StatTile icon="flame" label="Total points" value={stats ? stats.totalScore.toLocaleString() : null} highlight />
        <StatTile icon="medal" label="Best score" value={stats ? (stats.bestScore ?? 0).toLocaleString() : null} />
        <StatTile icon="fitness" label="Games played" value={stats ? stats.gamesPlayed.toLocaleString() : null} />
        <StatTile icon="locate" label="Accuracy" value={stats ? accuracy : null} />
      </View>

      {/* Shortcuts */}
      <SectionTitle title="Quick start" />
      <View style={s.actions}>
        <Action icon="map" label="My routes" onPress={() => router.push("/(app)/my-routes")} />
        <Action icon="qr-code" label="Scan arena" onPress={() => router.push("/(app)/scanner")} />
        <Action icon="trophy" label="Rankings" onPress={() => router.navigate("/(app)/(tabs)/leaderboard")} />
      </View>

      {/* Recent games */}
      <SectionTitle title="Recent games" action={recent?.length ? "See all" : undefined} onAction={() => router.push("/(app)/profile")} />
      {recent === null ? (
        <Card>
          <Skeleton width="60%" />
          <Skeleton width="35%" height={12} style={s.skeletonGap} />
        </Card>
      ) : recent.length === 0 ? (
        <Card style={s.empty}>
          <Ionicons name="flash" size={26} color={colors.accentText} />
          <AppText variant="bodyStrong" align="center">
            No games yet
          </AppText>
          <AppText variant="caption" tone="muted" align="center">
            Your finished games and scores show up here.
          </AppText>
        </Card>
      ) : (
        <View style={s.runs}>
          {recent.map((g, i) => (
            <RunCard
              key={g._id || g.sessionId || i}
              index={i}
              title={routeNameOf(g)}
              score={g.score ?? 0}
              sent={(g.status ?? "completed") === "completed"}
              correct={g.correct ?? 0}
              wrong={g.wrong ?? 0}
              time={formatDuration(g.time) || null}
              when={shortDate(g.endedAt || g.createdAt)}
              latest={i === 0}
              onPress={() => setOpenGame(g)}
            />
          ))}
        </View>
      )}
      <GameDetailsModal visible={!!openGame} game={openGame as any} onClose={() => setOpenGame(null)} />
    </Screen>
  );
}

function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={s.sectionRow}>
      <AppText variant="title">{title}</AppText>
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <AppText variant="label" tone="accent">
            {action}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

function StatTile({ icon, label, value, highlight }: { icon: IconName; label: string; value: string | null; highlight?: boolean }) {
  const { colors } = useTheme();
  return (
    <Card style={s.tile}>
      <View style={[s.tileIcon, { backgroundColor: highlight ? colors.accent : colors.accentSoft }]}>
        <Ionicons name={icon} size={18} color={highlight ? colors.onAccent : colors.accentText} />
      </View>
      {value === null ? <Skeleton width="60%" height={28} style={s.tileSkeleton} /> : <AppText style={s.tileValue}>{value}</AppText>}
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </Card>
  );
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.action, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
    >
      <View style={[s.actionIcon, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name={icon} size={22} color={colors.accentText} />
      </View>
      <AppText variant="label" align="center" numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 16, paddingBottom: 18 },
  avatar: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, alignItems: "center", justifyContent: "center" },

  heroWrap: { borderRadius: 26, overflow: "hidden", marginBottom: 8 },
  hero: { padding: 22, minHeight: 176, justifyContent: "flex-end" },
  heroIcon: { position: "absolute", right: -18, top: -14, transform: [{ rotate: "-20deg" }] },
  heroText: { marginTop: 4, maxWidth: "80%", opacity: 0.85 },
  heroButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    backgroundColor: "#0A0A0A",
  },
  heroButtonText: { color: "#FFFFFF", fontFamily: fonts.condensedBold, fontSize: 15, letterSpacing: 1 },

  sectionRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginTop: 22, marginBottom: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  tile: { flexBasis: "47%", flexGrow: 1, gap: 2, borderRadius: 20 },
  tileIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", marginBottom: 10 },
  tileValue: { fontFamily: fonts.display, fontSize: 32, lineHeight: 36 },
  tileSkeleton: { marginVertical: 4 },

  actions: { flexDirection: "row", gap: 12 },
  action: { flex: 1, alignItems: "center", gap: 8, paddingVertical: 16, paddingHorizontal: 8, borderRadius: 20, borderWidth: 1 },
  actionIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },

  runs: { gap: 10 },
  empty: { alignItems: "center", gap: 6, paddingVertical: 24, borderRadius: 20 },
  skeletonGap: { marginTop: 10 },
});
