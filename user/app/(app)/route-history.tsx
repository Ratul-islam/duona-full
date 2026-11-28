import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { pathService } from "@/src/path/path.services";
import type { HistoryMeta, HistoryPlayer, PlayerProgress, RouteAttempt } from "@/src/path/path.types";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Button, Card, ErrorState, Header, Screen, SkeletonList, StateView } from "@/src/ui/kit";
import { Avatar } from "@/src/ui/leaderboard/components";
import { runTime } from "@/src/ui/leaderboard/data";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";
import { RunCard } from "@/src/ui/runs/RunCard";

const LIMIT = 20;

const nameOf = (p?: HistoryPlayer | null) => (p ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || "Player" : "Player");

const when = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** The board's game time when it finished, else how long the attempt lasted. */
const attemptTime = (a: RouteAttempt) => runTime(a.time ?? (a.durationMs !== null ? a.durationMs / 1000 : undefined));

const END_LABEL: Record<string, string> = {
  timeout: "Timed out",
  ended_by_player: "Stopped",
  owner_ended: "Ended by owner",
  board_offline: "Arena went offline",
  board_restarted: "Arena restarted",
  board_power_save: "Arena went to power saving",
  board_reset: "Arena reset",
  replaced: "Left for another arena",
};

/**
 * Every attempt at the routes you made, private ones included: who played, when, for how long and how it went.
 * With a `pathId`, one route and each player's progress on it (tap a player to see only theirs); without,
 * all your routes. For coaches following their students.
 */
export default function RouteHistoryScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  // `playerId`: start on one player's attempts (e.g. yours, from My progress).
  const params = useLocalSearchParams<{ pathId?: string; name?: string; playerId?: string }>();
  const pathId = typeof params.pathId === "string" && params.pathId ? params.pathId : null;

  const [players, setPlayers] = useState<PlayerProgress[]>([]);
  const [attempts, setAttempts] = useState<RouteAttempt[]>([]);
  const [meta, setMeta] = useState<HistoryMeta | null>(null);
  const [routeName, setRouteName] = useState(typeof params.name === "string" ? params.name : "");
  const [playerId, setPlayerId] = useState<string | null>(
    typeof params.playerId === "string" && params.playerId ? params.playerId : null
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (page = 1) => {
      try {
        setError(null);
        const query = { page, limit: LIMIT, ...(playerId ? { playerId } : {}) };
        const res = pathId ? await pathService.getPathHistory(pathId, query) : await pathService.getAllHistory(query);
        if (res.players) setPlayers(res.players);
        if (res.path?.name) setRouteName(res.path.name);
        setAttempts((prev) => (page === 1 ? res.attempts : [...prev, ...res.attempts]));
        setMeta(res.meta);
      } catch (e) {
        setError(getErrorMessage(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [pathId, playerId]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount and when the player filter changes
    load(1);
  }, [load]);

  const choosePlayer = (id: string | null) => {
    if (id === playerId) return;
    setLoading(true);
    setAttempts([]);
    setPlayerId(id);
  };

  const focused = players.find((p) => String(p.player._id) === playerId) ?? null;
  // Oldest first, so the trend reads left to right.
  const trend = useMemo(() => [...attempts].filter((a) => a.completed).reverse().slice(-24), [attempts]);
  const trendMax = Math.max(1, ...trend.map((a) => a.score));

  const header = (
    <View style={s.top}>
      {pathId && players.length ? (
        <>
          <AppText variant="overline" tone="muted">
            Players
          </AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.players}>
            <PlayerChip label="Everyone" sub={`${players.length} ${players.length === 1 ? "player" : "players"}`} active={!playerId} onPress={() => choosePlayer(null)} />
            {players.map((p) => (
              <PlayerChip
                key={String(p.player._id)}
                label={nameOf(p.player)}
                seed={String(p.player._id)}
                sub={`${p.completions}/${p.attempts} sent`}
                active={playerId === String(p.player._id)}
                onPress={() => choosePlayer(String(p.player._id))}
              />
            ))}
          </ScrollView>
        </>
      ) : null}

      {focused ? (
        <View style={[s.progress, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={s.progressHead}>
            <Avatar name={nameOf(focused.player)} seed={String(focused.player._id)} size={36} />
            <View style={s.flex}>
              <AppText variant="heading" numberOfLines={1}>
                {nameOf(focused.player)}
              </AppText>
              <AppText variant="caption" tone="muted">
                Since {when(focused.firstPlayedAt)} · last {when(focused.lastPlayedAt)}
              </AppText>
            </View>
          </View>
          <View style={s.stats}>
            <Stat label="Attempts" value={String(focused.attempts)} />
            <Stat label="Sent" value={String(focused.completions)} />
            <Stat label="Best score" value={focused.bestScore !== null ? focused.bestScore.toLocaleString() : "–"} />
            <Stat label="Best time" value={runTime(focused.bestTime ?? undefined) ?? "–"} />
          </View>
          {trend.length > 1 ? (
            <View>
              <AppText variant="caption" tone="muted" style={s.trendLabel}>
                Score per finished attempt
              </AppText>
              <View style={s.trend} accessibilityLabel={`Scores, oldest to newest: ${trend.map((a) => a.score).join(", ")}`}>
                {trend.map((a) => (
                  <View key={a._id} style={s.trendCol}>
                    <View style={[s.trendBar, { height: `${Math.max(6, (a.score / trendMax) * 100)}%`, backgroundColor: colors.accent }]} />
                  </View>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {attempts.length ? (
        <AppText variant="overline" tone="muted" style={s.section}>
          {meta?.total ?? attempts.length} {(meta?.total ?? attempts.length) === 1 ? "attempt" : "attempts"}
        </AppText>
      ) : null}
    </View>
  );

  return (
    <Screen header={<Header title="Attempt history" subtitle={pathId ? routeName || "Route" : "All your routes"} onBack={() => router.back()} />}>
      <FlatList
        data={loading || error ? [] : attempts}
        keyExtractor={(a) => String(a._id)}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(1);
            }}
            tintColor={colors.accentText}
            colors={[colors.accent]}
          />
        }
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View style={s.gap} />}
        renderItem={({ item, index }) => <AttemptRow attempt={item} showRoute={!pathId} index={index} />}
        ListEmptyComponent={
          loading ? (
            <SkeletonList count={5} height={64} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => { setLoading(true); load(1); }} />
          ) : (
            <Card>
              <StateView
                icon="time-outline"
                title="No attempts yet"
                message={pathId ? "When anyone plays this route, every attempt shows up here." : "When anyone plays your routes, every attempt shows up here."}
              />
            </Card>
          )
        }
        ListFooterComponent={
          meta?.hasNext && !loading ? (
            <Button
              title="Load more"
              variant="secondary"
              loading={loadingMore}
              onPress={() => {
                setLoadingMore(true);
                load((meta?.page ?? 1) + 1);
              }}
              style={s.more}
            />
          ) : null
        }
      />
    </Screen>
  );
}

function PlayerChip({ label, sub, seed, active, onPress }: { label: string; sub: string; seed?: string; active: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        s.playerChip,
        { borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.accentSoft : colors.surface },
        pressed && s.pressed,
      ]}
    >
      {seed ? <Avatar name={label} seed={seed} size={28} /> : <Ionicons name="people" size={22} color={colors.textMuted} />}
      <View>
        <AppText variant="label" numberOfLines={1} style={s.chipName}>
          {label}
        </AppText>
        <AppText variant="caption" tone="muted">
          {sub}
        </AppText>
      </View>
    </Pressable>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={s.stat}>
      <AppText style={[s.statValue, { color: colors.text }]}>{value}</AppText>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

/** One attempt, as a run card: the player, the route (on all-routes history), score, how it went. */
function AttemptRow({ attempt: a, showRoute, index }: { attempt: RouteAttempt; showRoute: boolean; index: number }) {
  return (
    <RunCard
      index={index}
      title={nameOf(a.player)}
      subtitle={showRoute && a.path ? `${a.path.name}${a.path.isPublic ? "" : " (private)"}` : undefined}
      avatar={{ name: nameOf(a.player), seed: a.player ? String(a.player._id) : undefined }}
      score={a.score}
      sent={a.completed}
      endLabel={END_LABEL[a.endReason ?? ""] ?? "Not finished"}
      correct={a.correct}
      wrong={a.wrong}
      time={attemptTime(a)}
      when={when(a.startedAt)}
    />
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.85 },
  list: { paddingBottom: 40, flexGrow: 1 },
  top: { gap: 12, paddingTop: 4, paddingBottom: 4 },
  players: { gap: 8, paddingRight: 8 },
  playerChip: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1.5 },
  chipName: { maxWidth: 120 },
  progress: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 14 },
  progressHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  stats: { flexDirection: "row", justifyContent: "space-between" },
  stat: { alignItems: "center", flex: 1 },
  statValue: { fontFamily: fonts.condensedBold, fontSize: 22, lineHeight: 26 },
  trendLabel: { marginBottom: 6 },
  trend: { flexDirection: "row", alignItems: "flex-end", height: 64, gap: 3 },
  trendCol: { flex: 1, height: "100%", justifyContent: "flex-end" },
  trendBar: { borderRadius: 3, minHeight: 4 },
  section: { marginTop: 4 },
  gap: { height: 10 },
  more: { marginTop: 16 },
});
