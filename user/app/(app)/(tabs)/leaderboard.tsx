import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import type { GamesLeaderboardItem } from "../../../src/session/session.services";
import { useAuthStore } from "../../../src/auth/auth.store";
import { getErrorMessage } from "../../../src/ui/auth/error";
import { AppText, Banner, Screen } from "../../../src/ui/kit";
import { Podium, RankList, RankRow, YouCard } from "../../../src/ui/leaderboard/components";
import { accuracyOf, fetchPlayers, fetchRoutes, playedAgo } from "../../../src/ui/leaderboard/data";
import { useTheme } from "../../../src/ui/theme/theme";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

export default function LeaderboardTab() {
  const router = useRouter();
  const { colors } = useTheme();
  const myId = useAuthStore((st) => st.user?.id ?? null);

  const [top, setTop] = useState<GamesLeaderboardItem[] | null>(null);
  const [me, setMe] = useState<GamesLeaderboardItem | null>(null);
  const [players, setPlayers] = useState<number | null>(null);
  const [routes, setRoutes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [p, r] = await Promise.all([fetchPlayers(1, 5), fetchRoutes(1, 1).catch(() => null)]);
      setTop(p.rows);
      setMe(p.me);
      setPlayers(p.meta.total);
      setRoutes(r ? r.meta.total : null);
    } catch (e) {
      setError(getErrorMessage(e));
      setTop((t) => t ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const openPlayer = (p: GamesLeaderboardItem) =>
    router.push({ pathname: "/(app)/leaderboard-profile", params: { userId: String(p.userId), rank: String(p.rank) } });

  const rest = (top ?? []).slice(3);
  const meOnPage = !!me && (top ?? []).some((p) => String(p.userId) === String(me.userId));

  return (
    <Screen
      scroll
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={colors.accentText}
          colors={[colors.accent]}
        />
      }
    >
      <View style={s.header}>
        <View style={s.flex}>
          <AppText variant="display">Leaderboard</AppText>
          <AppText tone="muted">Who&apos;s on top right now</AppText>
        </View>
        <View style={[s.headerBadge, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name="trophy" size={22} color={colors.accentText} />
        </View>
      </View>

      {error ? <Banner message={error} /> : null}

      <View style={[s.podiumCard, { borderColor: colors.border }]}>
        <LinearGradient colors={[colors.accentSoft, colors.surface]} style={StyleSheet.absoluteFill} />
        <View style={s.cardHead}>
          <AppText variant="overline" tone="muted">
            Top players
          </AppText>
          <Pressable onPress={() => router.push("/(app)/gamesLeaderboard")} hitSlop={8} accessibilityRole="link" style={s.seeAll}>
            <AppText variant="label" tone="accent">
              See all
            </AppText>
            <Ionicons name="chevron-forward" size={14} color={colors.accentText} />
          </Pressable>
        </View>
        {top !== null && top.length === 0 ? (
          <View style={s.empty}>
            <Ionicons name="podium-outline" size={34} color={colors.accentText} />
            <AppText variant="bodyStrong">No rankings yet</AppText>
            <AppText variant="caption" tone="muted" align="center">
              Play a game to claim the top spot.
            </AppText>
          </View>
        ) : (
          <Podium top={top} myId={myId} onPress={openPlayer} />
        )}
      </View>

      {rest.length ? (
        <View style={s.gapTop}>
          <RankList>
            {rest.map((p, i) => (
              <RankRow
                key={p.userId}
                first={i === 0}
                rank={p.rank}
                title={p.username || "Player"}
                initials={p.username || "Player"}
                avatarSeed={String(p.userId)}
                subtitle={`${p.gamesPlayed} games · ${accuracyOf(p.totalCorrect, p.totalWrong)}% accuracy`}
                value={p.totalScore.toLocaleString()}
                unit="pts"
                highlight={!!myId && String(p.userId) === String(myId)}
                onPress={() => openPlayer(p)}
              />
            ))}
          </RankList>
        </View>
      ) : null}

      {/* Where you stand, when you're not already in the top five above. */}
      {!meOnPage ? (
        <View style={s.gapTop}>
          <YouCard
            me={me}
            loading={top === null}
            onPress={me ? () => openPlayer(me) : undefined}
            onPlay={() => router.navigate("/(app)/(tabs)/play")}
          />
        </View>
      ) : null}

      <AppText variant="title" style={s.section}>
        Explore
      </AppText>
      <RankList>
        <Entry
          first
          icon="people"
          tint="#3B82F6"
          title="Top players"
          subtitle={me ? `You're #${me.rank} · ${playedAgo(me.lastPlayedAt) ?? "ranked by points"}` : "Everyone, ranked by total points"}
          count={players}
          onPress={() => router.push("/(app)/gamesLeaderboard")}
        />
        <Entry
          icon="flame"
          tint="#F59E0B"
          title="Popular routes"
          subtitle="The most played public routes"
          count={routes}
          onPress={() => router.push("/(app)/leaderBoard")}
        />
        {/* Boards are built from modules, so routes are grouped by whether they fit your board. */}
        <Entry
          icon="grid"
          tint="#74D700"
          title="Routes for my arena"
          subtitle="Only routes the arena you're on can play"
          onPress={() => router.push({ pathname: "/(app)/leaderBoard", params: { fitsMyBoard: "1" } })}
        />
      </RankList>
    </Screen>
  );
}

function Entry({
  icon,
  tint,
  title,
  subtitle,
  count,
  onPress,
  first,
}: {
  icon: IconName;
  tint: string;
  title: string;
  subtitle: string;
  count?: number | null;
  onPress: () => void;
  first?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.entry,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <View style={[s.entryIcon, { backgroundColor: tint }]}>
        <Ionicons name={icon} size={20} color="#0A0A0A" />
      </View>
      <View style={s.flex}>
        <AppText variant="heading">{title}</AppText>
        <AppText variant="caption" tone="muted" numberOfLines={1}>
          {subtitle}
        </AppText>
      </View>
      {typeof count === "number" ? (
        <View style={[s.count, { backgroundColor: colors.surfaceAlt }]}>
          <AppText variant="label" tone="muted">
            {count.toLocaleString()}
          </AppText>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 16, paddingBottom: 18 },
  headerBadge: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  gapTop: { marginTop: 14 },
  podiumCard: { borderRadius: 26, borderWidth: 1, overflow: "hidden", paddingHorizontal: 16, paddingTop: 16 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  seeAll: { flexDirection: "row", alignItems: "center", gap: 2 },
  empty: { alignItems: "center", gap: 6, paddingTop: 8, paddingBottom: 26 },
  section: { marginTop: 28, marginBottom: 12 },
  entry: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
  entryIcon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  count: { minWidth: 30, height: 26, borderRadius: 13, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
});
