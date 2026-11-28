import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "@/src/auth/auth.store";
import { pathService } from "@/src/path/path.services";
import type { MyProgress, RouteProgress } from "@/src/path/path.types";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Card, ErrorState, Header, Screen, Skeleton, SkeletonList, StateView } from "@/src/ui/kit";
import { runTime } from "@/src/ui/leaderboard/data";
import { DifficultyBadge } from "@/src/ui/routes/Difficulty";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

type Trend = { delta: number; direction: "up" | "down" | "flat" } | null;

/** Average of the latest few scores against the first few: how much better (or worse) it's going. */
function trendOf(route: RouteProgress): Trend {
  const scores = route.recent.map((g) => g.score);
  if (scores.length < 3) return null;
  const n = Math.min(3, Math.floor(scores.length / 2));
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const delta = Math.round(avg(scores.slice(-n)) - avg(scores.slice(0, n)));
  return { delta, direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat" };
}

/** One thing to work on next, from how the player's games on this route went. */
function tipFor(route: RouteProgress, trend: Trend): string {
  if (!route.attempts) return "Not played yet. Send it to an arena to start tracking your progress.";
  if (!route.completions) return "Not finished yet. Practise it in sections, then link them up.";
  if (route.accuracy !== null && route.accuracy < 70) {
    return `Accuracy ${route.accuracy}%: slow down and check the hand colour before each peg.`;
  }
  if (trend?.direction === "up") return `Your scores are up ${trend.delta} on your first games. Keep it going.`;
  if (trend?.direction === "down") return `Recent scores are down ${Math.abs(trend.delta)}. Rest between attempts and reset.`;
  const best = runTime(route.bestTime ?? undefined);
  if (best) return `Best time ${best}. Next goal: beat it with no wrong holes.`;
  return "Solid. Try it faster, or make it harder with more steps.";
}

const when = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/**
 * Your history on your private routes: every route, how many times you've played and finished it, best and
 * latest scores, accuracy, your latest games as a chart, and what to work on. Tap a route for every attempt.
 */
export default function MyProgressScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const myId = useAuthStore((st) => st.user?.id ?? "");

  const [data, setData] = useState<MyProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await pathService.getMyProgress());
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    load();
  }, [load]);

  const sentRate = useMemo(() => {
    const t = data?.totals;
    return t && t.attempts ? Math.round((t.completions / t.attempts) * 100) : null;
  }, [data]);

  const openRoute = (r: RouteProgress) =>
    router.push({
      pathname: "/(app)/route-history",
      params: { pathId: r.path._id, name: r.path.name, ...(myId ? { playerId: myId } : {}) },
    });

  const header = (
    <View style={s.top}>
      {loading ? (
        <Card style={s.heroSkeleton}>
          <Skeleton width="45%" height={44} />
          <Skeleton width="70%" height={14} style={{ marginTop: 10 }} />
        </Card>
      ) : data ? (
        <View style={s.heroWrap}>
          <LinearGradient colors={[colors.accent, "#4C9A00"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
            <Ionicons name="trending-up" size={140} color="rgba(0,0,0,0.08)" style={s.heroIcon} />
            <View style={s.heroStats}>
              <HeroStat value={data.totals.attempts} label="Games" />
              <View style={s.heroDivider} />
              <HeroStat value={data.totals.completions} label="Sent" />
              <View style={s.heroDivider} />
              <HeroStat value={sentRate === null ? "–" : `${sentRate}%`} label="Send rate" />
            </View>
            <View style={s.heroStatus}>
              <Ionicons name="lock-closed" size={14} color="#FFFFFF" />
              <AppText variant="label" style={s.heroStatusText}>
                {data.totals.played} of {data.totals.routes} private {data.totals.routes === 1 ? "route" : "routes"} played
              </AppText>
            </View>
          </LinearGradient>
        </View>
      ) : null}
      {data?.routes.length ? (
        <AppText variant="overline" tone="muted" style={s.sectionLabel}>
          Your private routes
        </AppText>
      ) : null}
    </View>
  );

  return (
    <Screen header={<Header title="My progress" subtitle="Private routes" onBack={() => router.back()} />}>
      <FlatList
        data={loading || error ? [] : data?.routes ?? []}
        keyExtractor={(r) => r.path._id}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.accentText}
            colors={[colors.accent]}
          />
        }
        renderItem={({ item }) => <RouteProgressCard route={item} onPress={() => openRoute(item)} />}
        ListEmptyComponent={
          loading ? (
            <SkeletonList count={3} height={150} />
          ) : error ? (
            <ErrorState title="Couldn't load your progress" message={error} onRetry={load} />
          ) : (
            <StateView
              icon="lock-closed-outline"
              title="No private routes yet"
              message="Make a private route to practise on. Every game you play on it shows up here, so you can see yourself improve."
              actionLabel="Make a route"
              onAction={() => router.push("/(app)/route-editor")}
            />
          )
        }
      />
    </Screen>
  );
}

function HeroStat({ value, label }: { value: number | string; label: string }) {
  return (
    <View>
      <AppText style={s.heroNumber} tone="onAccent">
        {value}
      </AppText>
      <AppText variant="overline" tone="onAccent" style={s.heroLabel}>
        {label}
      </AppText>
    </View>
  );
}

function RouteProgressCard({ route, onPress }: { route: RouteProgress; onPress: () => void }) {
  const { colors } = useTheme();
  const trend = trendOf(route);
  const tip = tipFor(route, trend);
  const maxScore = Math.max(1, ...route.recent.map((g) => Math.abs(g.score)));
  const played = route.attempts > 0;

  return (
    <Pressable
      onPress={onPress}
      disabled={!played}
      accessibilityRole="button"
      accessibilityLabel={`${route.path.name}: ${route.attempts} games, ${route.completions} sent${route.bestScore !== null ? `, best ${route.bestScore}` : ""}. ${tip}`}
      style={({ pressed }) => [s.card, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
    >
      <View style={s.cardHead}>
        <View style={s.flex}>
          <AppText variant="heading" numberOfLines={1}>
            {route.path.name}
          </AppText>
          <AppText variant="caption" tone="muted">
            {route.path.steps} steps{route.lastPlayedAt ? ` · last played ${when(route.lastPlayedAt)}` : ""}
          </AppText>
        </View>
        {route.path.grade ? <DifficultyBadge grade={route.path.grade} compact /> : null}
        {trend && trend.direction !== "flat" ? (
          <View style={[s.trend, { backgroundColor: trend.direction === "up" ? colors.accentSoft : colors.dangerSoft }]}>
            <Ionicons
              name={trend.direction === "up" ? "arrow-up" : "arrow-down"}
              size={12}
              color={trend.direction === "up" ? colors.accentText : colors.danger}
            />
            <AppText variant="caption" style={{ color: trend.direction === "up" ? colors.accentText : colors.danger, fontFamily: fonts.bold }}>
              {Math.abs(trend.delta)}
            </AppText>
          </View>
        ) : null}
      </View>

      {played ? (
        <>
          <View style={[s.stats, { backgroundColor: colors.surfaceAlt }]}>
            <Stat label="Games" value={String(route.attempts)} />
            <Stat label="Sent" value={`${route.completions}`} />
            <Stat label="Best" value={route.bestScore === null ? "–" : route.bestScore.toLocaleString()} />
            <Stat label="Last" value={route.lastScore === null ? "–" : route.lastScore.toLocaleString()} />
            <Stat label="Accuracy" value={route.accuracy === null ? "–" : `${route.accuracy}%`} />
          </View>

          {/* Latest games, oldest first: finished ones in the accent colour. */}
          <View style={s.chart} accessible accessibilityLabel={`Latest scores: ${route.recent.map((g) => g.score).join(", ")}`}>
            {route.recent.map((g) => (
              <View key={g._id} style={s.barSlot}>
                <View
                  style={[
                    s.bar,
                    {
                      height: `${Math.max(6, (Math.abs(g.score) / maxScore) * 100)}%`,
                      backgroundColor: g.completed ? colors.accent : g.score < 0 ? colors.danger : colors.borderStrong,
                    },
                  ]}
                />
              </View>
            ))}
          </View>
          <View style={s.legend}>
            <View style={[s.legendDot, { backgroundColor: colors.accent }]} />
            <AppText variant="caption" tone="muted">
              Finished
            </AppText>
            <View style={[s.legendDot, { backgroundColor: colors.borderStrong, marginLeft: 10 }]} />
            <AppText variant="caption" tone="muted">
              Not finished
            </AppText>
            {route.bestTime ? (
              <AppText variant="caption" tone="muted" style={s.legendRight}>
                Best time {runTime(route.bestTime)}
              </AppText>
            ) : null}
          </View>
        </>
      ) : null}

      <View style={[s.tip, { backgroundColor: played ? colors.accentSoft : colors.surfaceAlt }]}>
        <Ionicons name="bulb-outline" size={15} color={played ? colors.accentText : colors.textMuted} />
        <AppText variant="caption" style={[s.flex, { color: played ? colors.text : colors.textMuted }]}>
          {tip}
        </AppText>
      </View>

      {played ? (
        <View style={s.footer}>
          <AppText variant="label" tone="muted">
            Every attempt
          </AppText>
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        </View>
      ) : null}
    </Pressable>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.stat}>
      <AppText style={s.statValue} numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" tone="faint" numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  list: { paddingBottom: 40, flexGrow: 1 },
  top: { paddingTop: 4 },
  heroSkeleton: { minHeight: 150, justifyContent: "center" },
  heroWrap: { borderRadius: 26, overflow: "hidden" },
  hero: { padding: 20, minHeight: 150 },
  heroIcon: { position: "absolute", right: -20, top: -14, transform: [{ rotate: "-10deg" }] },
  heroStats: { flexDirection: "row", alignItems: "flex-end", gap: 18 },
  heroNumber: { fontFamily: fonts.display, fontSize: 44, lineHeight: 48 },
  heroLabel: { opacity: 0.75 },
  heroDivider: { width: 1, alignSelf: "stretch", marginVertical: 6, backgroundColor: "rgba(0,0,0,0.15)" },
  heroStatus: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#0A0A0A",
  },
  heroStatusText: { color: "#FFFFFF" },
  sectionLabel: { marginTop: 22, marginBottom: 10 },
  card: { borderRadius: 22, borderWidth: 1, padding: 16, gap: 12 },
  pressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  trend: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 },
  stats: { flexDirection: "row", borderRadius: 14, paddingVertical: 10 },
  stat: { flex: 1, alignItems: "center", gap: 1, paddingHorizontal: 2 },
  statValue: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24 },
  chart: { flexDirection: "row", alignItems: "flex-end", height: 54, gap: 4 },
  barSlot: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { borderRadius: 4, minHeight: 3 },
  legend: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendRight: { marginLeft: "auto" },
  tip: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 12 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 2 },
});
