import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { sessionService } from "@/src/session/session.services";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Button, ErrorState, Header, Screen, SkeletonList, StateView, TextField } from "@/src/ui/kit";
import { Chip, RankRow, Segmented } from "@/src/ui/leaderboard/components";
import { fetchRoutes, playedAgo, routeIdOf, routeNameOf, type RouteLeaderboardItem } from "@/src/ui/leaderboard/data";
import { useTheme } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";
import { DIFFICULTY_LEVELS, DIFFICULTY_VALUES, difficultyColor, difficultyLabel } from "@/src/ui/routes/Difficulty";

const LIMIT = 25;
type Scope = "all" | "fits";

export default function LeaderboardScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  // Opened as "Routes for my board" from the leaderboard tab; the switch at the top changes it in place.
  const { fitsMyBoard } = useLocalSearchParams<{ fitsMyBoard?: string }>();
  const [scope, setScope] = useState<Scope>(fitsMyBoard === "1" ? "fits" : "all");
  const [boardHoles, setBoardHoles] = useState<number | null>(null);

  const [query, setQuery] = useState("");
  // Only routes of this difficulty (null: all).
  const [grade, setGrade] = useState<number | null>(null);
  const [rows, setRows] = useState<RouteLeaderboardItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [fetchingMore, setFetchingMore] = useState(false);

  const load = async (which: Scope, p = 1, append = false, level: number | null = grade) => {
    try {
      if (!append) setErrorText(null);

      let fitsHoles: number | undefined;
      if (which === "fits") {
        // Only routes the board you're connected to has enough holes for.
        const active: any = await sessionService.active();
        const holes = Number(active?.data?.deviceId?.holeCount ?? 0);
        setBoardHoles(active?.data ? holes : null);
        if (!active?.data) {
          setRows([]);
          setHasNext(false);
          return;
        }
        fitsHoles = holes;
      }

      const res = await fetchRoutes(p, LIMIT, fitsHoles, level ?? undefined);
      setHasNext(!!res.meta.hasNext);
      setPage(res.meta.page ?? p);
      setRows((prev) => (append ? [...prev, ...res.rows] : res.rows));
    } catch (e) {
      setErrorText(getErrorMessage(e));
      if (!append) setRows([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setFetchingMore(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    load(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount; the loader is recreated every render
  }, []);

  const changeScope = (next: Scope) => {
    if (next === scope) return;
    setScope(next);
    setLoading(true);
    setRows([]);
    load(next);
  };

  const changeGrade = (next: number | null) => {
    if (next === grade) return;
    setGrade(next);
    setLoading(true);
    setRows([]);
    load(scope, 1, false, next);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load(scope);
  };

  const retry = () => {
    setLoading(true);
    load(scope);
  };

  const onLoadMore = async () => {
    if (!hasNext || fetchingMore || query.trim()) return;
    setFetchingMore(true);
    await load(scope, page + 1, true);
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => routeNameOf(r).toLowerCase().includes(q)) : rows;
  }, [query, rows]);

  // The list comes most played first, so the first row sets the scale of the popularity bars.
  const maxPlays = useMemo(() => Math.max(1, ...rows.map((r) => Number(r.plays) || 0)), [rows]);

  return (
    <Screen header={<Header title="Top routes" onBack={() => router.back()} />}>
      <FlatList
        data={loading || errorText ? [] : shown}
        keyExtractor={(r, idx) => `${routeIdOf(r)}-${idx}`}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={onLoadMore}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />}
        ListHeaderComponent={
          <View style={s.top}>
            <Segmented
              value={scope}
              onChange={changeScope}
              options={[
                { value: "all", label: "All routes", icon: "flame" },
                { value: "fits", label: "Fits my arena", icon: "grid" },
              ]}
            />
            <View style={s.chips}>
              <Chip icon="stats-chart" label="Ranked by plays" />
              {scope === "fits" && boardHoles !== null ? <Chip icon="grid" tone="accent" label={`Your arena: ${boardHoles} holes`} /> : null}
            </View>
            {/* Difficulty filter */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.grades}>
              {[null, ...DIFFICULTY_VALUES].map((n) => {
                const on = grade === n;
                const tint = n ? difficultyColor(n) : colors.accent;
                return (
                  <Pressable
                    key={n ?? "all"}
                    onPress={() => changeGrade(n)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={n ? `${DIFFICULTY_LEVELS[n]} routes` : "All difficulties"}
                    style={[s.grade, { borderColor: on ? tint : colors.border, backgroundColor: on ? colors.surfaceAlt : colors.surface }]}
                  >
                    {n ? <View style={[s.gradeDot, { backgroundColor: tint }]} /> : null}
                    <AppText style={[s.gradeText, { color: on ? colors.text : colors.textMuted }]}>{n ? DIFFICULTY_LEVELS[n] : "Any level"}</AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
            <TextField icon="search" placeholder="Search routes" value={query} onChangeText={setQuery} returnKeyType="search" />
          </View>
        }
        renderItem={({ item, index }) => {
          const route = typeof item.pathId === "object" ? item.pathId : null;
          const saves = route?.savesCount ?? 0;
          const last = playedAgo(item.lastPlayedAt);
          const rated = Number(route?.ratingCount) || 0;
          const level = difficultyLabel(route?.grade ?? route?.difficulty);
          const details = [
            level || null,
            route?.verified ? "✓ Verified" : null,
            rated ? `★ ${Number(route?.ratingAvg ?? 0).toFixed(1)} (${rated})` : null,
            saves ? `${saves} ${saves === 1 ? "save" : "saves"}` : null,
            route?.holeCount ? `${route.holeCount} holes` : null,
            last ? `played ${last.toLowerCase()}` : null,
          ].filter(Boolean);
          return (
            <View
              style={[
                s.rowWrap,
                { backgroundColor: colors.surface, borderColor: colors.border },
                index === 0 && s.rowFirst,
                index === shown.length - 1 && s.rowLast,
              ]}
            >
              <RankRow
                first={index === 0}
                rank={item.rank || index + 1}
                title={routeNameOf(item)}
                icon="flag"
                subtitle={details.length ? details.join(" · ") : undefined}
                meter={(Number(item.plays) || 0) / maxPlays}
                meterColor={colors.warning}
                value={Number(item.plays || 0).toLocaleString()}
                unit={Number(item.plays) === 1 ? "play" : "plays"}
                onPress={() => router.push({ pathname: "/(app)/leaderBoardPath", params: { pathId: routeIdOf(item) } })}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <SkeletonList count={6} height={64} />
          ) : errorText ? (
            <ErrorState message={errorText} onRetry={retry} />
          ) : query ? (
            <StateView icon="search" title="No matches" message="Try a different search." />
          ) : scope === "fits" && boardHoles === null ? (
            <StateView
              icon="qr-code-outline"
              title="Not connected to an arena"
              message="Scan an arena to see the routes that fit it."
              actionLabel="Scan an arena"
              onAction={() => router.push("/(app)/scanner")}
            />
          ) : (
            <StateView
              icon="trophy-outline"
              title={grade ? `No ${DIFFICULTY_LEVELS[grade].toLowerCase()} routes yet` : scope === "fits" ? "No routes fit this arena yet" : "No routes ranked yet"}
              message="Routes appear here once they're played."
            />
          )
        }
        ListFooterComponent={
          hasNext && !query.trim() && !loading ? (
            <Button title="Load more" variant="secondary" onPress={onLoadMore} loading={fetchingMore} style={s.more} />
          ) : shown.length > 0 && !loading ? (
            <AppText variant="caption" tone="faint" align="center" style={s.footer}>
              Public routes only
            </AppText>
          ) : null
        }
      />
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { paddingBottom: 40, flexGrow: 1 },
  top: { gap: 12, paddingTop: 4, paddingBottom: 14 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  grades: { gap: 8 },
  grade: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1.5 },
  gradeDot: { width: 8, height: 8, borderRadius: 4 },
  gradeText: { fontFamily: fonts.bold, fontSize: 12 },
  rowWrap: { borderLeftWidth: 1, borderRightWidth: 1, overflow: "hidden" },
  rowFirst: { borderTopWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomWidth: 1, borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  more: { marginTop: 16 },
  footer: { marginTop: 16 },
});
