import React, { useEffect, useMemo, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import type { GamesLeaderboardItem } from "@/src/session/session.services";
import { useAuthStore } from "@/src/auth/auth.store";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Button, ErrorState, Header, Screen, SkeletonList, StateView, TextField } from "@/src/ui/kit";
import { Podium, RankRow, YouCard } from "@/src/ui/leaderboard/components";
import { accuracyOf, fetchPlayers, playedAgo } from "@/src/ui/leaderboard/data";
import { useTheme } from "@/src/ui/theme/theme";

const LIMIT = 25;

export default function GamesLeaderboardScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const myId = useAuthStore((st) => st.user?.id ?? null);

  const [query, setQuery] = useState("");
  const [players, setPlayers] = useState<GamesLeaderboardItem[]>([]);
  const [me, setMe] = useState<GamesLeaderboardItem | null>(null);
  const [total, setTotal] = useState(0);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [fetchingMore, setFetchingMore] = useState(false);

  const load = async (p = 1, append = false) => {
    try {
      if (!append) setErrorText(null);
      const res = await fetchPlayers(p, LIMIT);
      setHasNext(!!res.meta.hasNext);
      setPage(res.meta.page ?? p);
      setTotal(res.meta.total ?? 0);
      setMe(res.me);
      setPlayers((prev) => (append ? [...prev, ...res.rows] : res.rows));
    } catch (e) {
      setErrorText(getErrorMessage(e));
      if (!append) setPlayers([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setFetchingMore(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    load();
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
  };

  const retry = () => {
    setLoading(true);
    load();
  };

  const onLoadMore = async () => {
    if (!hasNext || fetchingMore || query.trim()) return;
    setFetchingMore(true);
    await load(page + 1, true);
  };

  const searching = query.trim().length > 0;
  // Without a search the top three stand on the podium and the list starts at fourth.
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return players.slice(3);
    return players.filter((p) => (p.username || "Player").toLowerCase().includes(q));
  }, [query, players]);

  const openPlayer = (p: GamesLeaderboardItem) =>
    router.push({ pathname: "/(app)/leaderboard-profile", params: { userId: String(p.userId), rank: String(p.rank) } });

  const isMe = (p: GamesLeaderboardItem) => !!myId && String(p.userId) === String(myId);

  return (
    <Screen header={<Header title="Top players" subtitle={total ? `${total.toLocaleString()} ranked` : undefined} onBack={() => router.back()} />}>
      <FlatList
        data={loading || errorText ? [] : rows}
        keyExtractor={(p, idx) => `${p.userId}-${p.rank || idx}`}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={onLoadMore}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />}
        ListHeaderComponent={
          <View style={s.top}>
            {!searching && !errorText && (loading || players.length > 0) ? (
              <View style={[s.podiumCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Podium top={loading ? null : players.slice(0, 3)} myId={myId} onPress={openPlayer} />
              </View>
            ) : null}

            {!searching && !errorText ? (
              <YouCard
                me={me}
                loading={loading}
                onPress={me ? () => openPlayer(me) : undefined}
                onPlay={() => router.dismissTo("/(app)/(tabs)/play")}
              />
            ) : null}

            <TextField icon="search" placeholder="Search players" value={query} onChangeText={setQuery} returnKeyType="search" />

            {rows.length > 0 && !loading ? (
              <AppText variant="overline" tone="muted" style={s.listLabel}>
                {searching ? `${rows.length} ${rows.length === 1 ? "match" : "matches"}` : "Rankings"}
              </AppText>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => {
          const acc = accuracyOf(item.totalCorrect, item.totalWrong);
          const last = playedAgo(item.lastPlayedAt);
          return (
            <View
              style={[
                s.rowWrap,
                { backgroundColor: colors.surface, borderColor: colors.border },
                index === 0 && s.rowFirst,
                index === rows.length - 1 && s.rowLast,
              ]}
            >
              <RankRow
                first={index === 0}
                rank={item.rank || index + 1}
                title={item.username || "Player"}
                initials={item.username || "Player"}
                avatarSeed={String(item.userId)}
                subtitle={`${item.gamesPlayed || 0} games · ${acc}% accuracy${last ? ` · ${last}` : ""}`}
                meter={acc / 100}
                value={(item.totalScore || 0).toLocaleString()}
                unit="pts"
                highlight={isMe(item)}
                onPress={() => openPlayer(item)}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <SkeletonList count={6} height={64} />
          ) : errorText ? (
            <ErrorState message={errorText} onRetry={retry} />
          ) : searching ? (
            <StateView icon="search" title="No players found" message="Try a different name." />
          ) : players.length === 0 ? (
            <StateView icon="people-outline" title="No rankings yet" message="Play a game to claim the top spot." />
          ) : null
        }
        ListFooterComponent={
          hasNext && !searching && !loading ? (
            <Button title="Load more" variant="secondary" onPress={onLoadMore} loading={fetchingMore} style={s.more} />
          ) : null
        }
      />
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { paddingBottom: 40, flexGrow: 1 },
  top: { gap: 14, paddingTop: 4, paddingBottom: 10 },
  podiumCard: { borderRadius: 24, borderWidth: 1, paddingHorizontal: 14, paddingTop: 18, overflow: "hidden" },
  listLabel: { marginTop: 6 },
  // Rows sit in one card: the first and last round its corners.
  rowWrap: { borderLeftWidth: 1, borderRightWidth: 1, overflow: "hidden" },
  rowFirst: { borderTopWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomWidth: 1, borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  more: { marginTop: 16 },
});
