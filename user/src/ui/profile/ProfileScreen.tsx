import React, { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "@/src/auth/auth.store";
import { pathService } from "@/src/path/path.services";
import { userService } from "@/src/user/user.service";
import { GameDetailsModal } from "@/src/ui/app/GameDetailsModal";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Button, Card, ErrorState, Header, IconButton, Screen, Skeleton, SkeletonList } from "@/src/ui/kit";
import { PathBoardViewer } from "@/src/ui/profile/PathBoardViewer";
import { RunCard } from "@/src/ui/runs/RunCard";
import type { PathStep } from "@/src/ui/routes/types";
import { Avatar, Chip, MEDAL } from "@/src/ui/leaderboard/components";
import { fetchPlayers, runTime } from "@/src/ui/leaderboard/data";
import { radius } from "@/src/ui/theme/colors";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

type ProfileSession = {
  _id: string;
  sessionId?: string;
  score?: number;
  correct?: number;
  wrong?: number;
  time?: number;
  createdAt?: string;
  endedAt?: string;
  // Null once the route has been deleted; a label for another player's private route.
  pathId?: { name?: string } | null;
};

type ProfilePath = { _id: string; name: string; path: PathStep[]; isPublic?: boolean; createdAt?: string };

type ProfileData = {
  user: {
    _id: string;
    firstName: string;
    lastName: string;
    isVerified?: boolean;
    createdAt?: string;
    city?: string;
    country?: string;
    gym?: string;
  };
  stats: {
    gamesPlayed: number;
    totalScore: number;
    totalCorrect: number;
    totalWrong: number;
    bestScore?: number;
    lastPlayedAt?: string | null;
  };
  paths: ProfilePath[];
  recentGames: ProfileSession[];
};

function timeAgo(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const hours = Math.round((Date.now() - d.getTime()) / 3_600_000);
  if (hours <= 0) return "Just now";
  if (hours < 24) return `${hours}h ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function memberSince(iso?: string) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/**
 * A player's profile. Without `userId` it's the signed-in player's own, with a way into account settings.
 * `rank`: their place on the players leaderboard, when the screen that opened it knows it.
 */
export function ProfileScreen({ userId: requestedId, rank: knownRank }: { userId?: string; rank?: number }) {
  const router = useRouter();
  const { colors } = useTheme();
  const myId = useAuthStore((st) => st.user?.id ?? "");
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const isMe = !requestedId || requestedId === myId;
  const userId = requestedId || myId;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileData | null>(null);

  const [viewingPath, setViewingPath] = useState<ProfilePath | null>(null);
  const [selectedGame, setSelectedGame] = useState<ProfileSession | null>(null);
  const [savingBusy, setSavingBusy] = useState(false);
  const [savedMap, setSavedMap] = useState<Record<string, boolean>>({});
  // Your own place comes from the leaderboard (it answers with the signed-in player's row).
  const [myRank, setMyRank] = useState<number | null>(null);
  const rank = knownRank ?? (isMe ? myRank : null);

  useEffect(() => {
    if (!isMe || knownRank) return;
    fetchPlayers(1, 1)
      .then((res) => setMyRank(res.me?.rank ?? null))
      .catch(() => {});
  }, [isMe, knownRank]);

  const load = async () => {
    try {
      setErrorText(null);
      // The cached account can be missing if the app started offline.
      const id = userId || (isMe ? (await refreshUser()).id : "");
      const res: any = await userService.PROFILE(id);
      if (!res || res.status !== "success" || !res.data?.user) throw new Error(res?.message || "Couldn't load this profile.");
      setProfile(res.data);
    } catch (e: any) {
      setProfile(null);
      setErrorText(getErrorMessage(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when these change; the loader is recreated every render
  }, [userId]);

  const retry = () => {
    setLoading(true);
    load();
  };

  const openPath = async (p: ProfilePath) => {
    setViewingPath(p);
    if (isMe || savedMap[p._id] !== undefined) return;
    try {
      const res: any = await pathService.checkSavedPath(p._id);
      setSavedMap((m) => ({ ...m, [p._id]: !!res?.data?.isSaved }));
    } catch {}
  };

  const toggleSave = async (pathId: string) => {
    setSavingBusy(true);
    try {
      if (savedMap[pathId]) {
        await pathService.deleteSavedPath(pathId);
        setSavedMap((m) => ({ ...m, [pathId]: false }));
      } else {
        await pathService.savePath({ pathId } as any);
        setSavedMap((m) => ({ ...m, [pathId]: true }));
      }
    } finally {
      setSavingBusy(false);
    }
  };

  const stats = profile?.stats;
  const accuracy = useMemo(() => {
    const total = (stats?.totalCorrect ?? 0) + (stats?.totalWrong ?? 0);
    return total > 0 ? Math.round(((stats?.totalCorrect ?? 0) / total) * 100) : 0;
  }, [stats]);

  const name = profile ? `${profile.user.firstName || ""} ${profile.user.lastName || ""}`.trim() || "Player" : "";
  const since = memberSince(profile?.user.createdAt);
  const place = [profile?.user.city, profile?.user.country].map((v) => v?.trim()).filter(Boolean).join(", ");
  const gym = profile?.user.gym?.trim();

  const header = (
    <Header
      title={isMe ? "Profile" : "Player"}
      onBack={() => router.back()}
      right={
        isMe ? (
          <IconButton icon="settings-outline" accessibilityLabel="Account settings" onPress={() => router.push("/(app)/account")} />
        ) : null
      }
    />
  );

  return (
    <Screen
      scroll
      header={header}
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
    >
      {loading ? (
        <View style={s.stack}>
          <Card style={s.hero}>
            <Skeleton width={72} height={72} rounded={36} />
            <Skeleton width="50%" height={20} style={{ marginTop: 14 }} />
          </Card>
          <SkeletonList count={3} height={64} />
        </View>
      ) : errorText || !profile ? (
        <ErrorState message={errorText ?? "This profile wasn't found."} onRetry={retry} title="Couldn't load profile" />
      ) : (
        <View style={s.stack}>
          <View style={[s.hero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <LinearGradient colors={[colors.accentSoft, colors.surface]} style={s.heroGlow} />
            <Avatar
              name={name}
              seed={profile.user._id}
              size={84}
              ring={rank && rank <= 3 ? MEDAL[rank - 1] : colors.surface}
            />
            <View style={s.nameRow}>
              <AppText variant="title" numberOfLines={1}>
                {name}
              </AppText>
              {profile.user.isVerified ? <Ionicons name="checkmark-circle" size={18} color={colors.accentText} /> : null}
            </View>
            <View style={s.badges}>
              {rank ? (
                <View style={[s.rankPill, { backgroundColor: rank <= 3 ? MEDAL[rank - 1] : colors.accentSoft }]}>
                  <Ionicons name="trophy" size={12} color={rank <= 3 ? "#0A0A0A" : colors.accentText} />
                  <AppText variant="label" style={{ color: rank <= 3 ? "#0A0A0A" : colors.accentText }}>
                    #{rank} on the leaderboard
                  </AppText>
                </View>
              ) : null}
              {since ? <Chip icon="calendar-outline" label={`Since ${since}`} /> : null}
            </View>
            {gym || place ? (
              <View style={s.badges}>
                {gym ? <Chip icon="barbell-outline" label={gym} /> : null}
                {place ? <Chip icon="location-outline" label={place} /> : null}
              </View>
            ) : isMe ? (
              <Pressable onPress={() => router.push("/(app)/account")} accessibilityRole="button" hitSlop={8}>
                <AppText variant="caption" tone="accent">
                  Add your gym, city and country
                </AppText>
              </Pressable>
            ) : null}

            <View style={[s.totals, { borderTopColor: colors.border }]}>
              <Total label="Total points" value={(stats?.totalScore ?? 0).toLocaleString()} big />
              <View style={[s.totalDivider, { backgroundColor: colors.border }]} />
              <Total label="Best score" value={(stats?.bestScore ?? 0).toLocaleString()} />
              <View style={[s.totalDivider, { backgroundColor: colors.border }]} />
              <Total label="Games" value={(stats?.gamesPlayed ?? 0).toLocaleString()} />
            </View>
          </View>

          {/* Accuracy: correct against wrong, as one split bar. */}
          <Card>
            <View style={s.accHead}>
              <View>
                <AppText variant="overline" tone="muted">
                  Accuracy
                </AppText>
                <AppText style={[s.accValue, { color: colors.text }]}>{accuracy}%</AppText>
              </View>
              <View style={s.accRight}>
                <AppText variant="caption" tone="muted">
                  Last played
                </AppText>
                <AppText variant="bodyStrong">{timeAgo(stats?.lastPlayedAt)}</AppText>
              </View>
            </View>
            <View style={[s.split, { backgroundColor: colors.surfaceAlt }]}>
              {(stats?.totalCorrect ?? 0) + (stats?.totalWrong ?? 0) > 0 ? (
                <>
                  <View style={{ flex: stats?.totalCorrect ?? 0, backgroundColor: colors.accent }} />
                  <View style={{ flex: stats?.totalWrong ?? 0, backgroundColor: colors.danger }} />
                </>
              ) : null}
            </View>
            <View style={s.legend}>
              <Legend color={colors.accent} label={`${(stats?.totalCorrect ?? 0).toLocaleString()} correct`} />
              <Legend color={colors.danger} label={`${(stats?.totalWrong ?? 0).toLocaleString()} wrong`} />
            </View>
          </Card>

          <Section title="Routes" count={profile.paths.length}>
            {profile.paths.length === 0 ? (
              <AppText tone="muted" style={s.emptyText}>
                {isMe ? "You haven't made any routes yet." : "No public routes yet."}
              </AppText>
            ) : (
              profile.paths.slice(0, 5).map((p, i) => (
                <Row
                  key={p._id}
                  first={i === 0}
                  lead={
                    <View style={[s.lead, { backgroundColor: colors.warningSoft }]}>
                      <Ionicons name="flag" size={18} color={colors.warning} />
                    </View>
                  }
                  title={p.name || "Untitled route"}
                  subtitle={`${p.path?.length ?? 0} steps · ${p.isPublic ? "Public" : "Private"}`}
                  onPress={() => openPath(p)}
                />
              ))
            )}
          </Section>

          <Section title="Recent games" count={profile.recentGames.length} plain>
            {profile.recentGames.length === 0 ? (
              <Card>
                <AppText tone="muted" style={s.emptyText}>
                  No games played yet.
                </AppText>
              </Card>
            ) : (
              <View style={s.runs}>
                {profile.recentGames.slice(0, 5).map((g, i) => (
                  <RunCard
                    key={g._id}
                    index={i}
                    title={g.pathId?.name || "Deleted route"}
                    score={g.score ?? 0}
                    sent
                    correct={g.correct ?? 0}
                    wrong={g.wrong ?? 0}
                    time={runTime(g.time)}
                    when={timeAgo(g.endedAt ?? g.createdAt)}
                    latest={i === 0}
                    onPress={() => setSelectedGame(g)}
                  />
                ))}
              </View>
            )}
          </Section>

          {isMe ? (
            <Button
              title="Account settings"
              icon="settings-outline"
              variant="secondary"
              onPress={() => router.push("/(app)/account")}
            />
          ) : null}
        </View>
      )}

      <PathBoardViewer
        context="LEADERBOARD"
        visible={!!viewingPath}
        path={viewingPath?.path || []}
        pathName={viewingPath?.name || "Route"}
        boardOfPathId={viewingPath?._id}
        onClose={() => setViewingPath(null)}
        canSave={!isMe}
        isSaved={viewingPath ? !!savedMap[viewingPath._id] : false}
        saveBusy={savingBusy}
        onSaveToggle={() => (viewingPath ? toggleSave(viewingPath._id) : undefined)}
      />

      <GameDetailsModal visible={!!selectedGame} game={selectedGame as any} climberName={name} onClose={() => setSelectedGame(null)} />
    </Screen>
  );
}

function Total({ label, value, big }: { label: string; value: string; big?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={s.total}>
      <AppText style={[big ? s.totalBig : s.totalValue, { color: big ? colors.accentText : colors.text }]} numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.legendDot, { backgroundColor: color }]} />
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

/** A titled section; its content in one card, or as it is (`plain`: content that brings its own cards). */
function Section({ title, count, children, plain }: { title: string; count: number; children: React.ReactNode; plain?: boolean }) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={s.sectionHead}>
        <AppText variant="heading">{title}</AppText>
        <View style={[s.count, { backgroundColor: colors.surfaceAlt }]}>
          <AppText variant="label" tone="muted">
            {count}
          </AppText>
        </View>
      </View>
      {plain ? (
        children
      ) : (
        <Card padded={false} style={s.sectionCard}>
          {children}
        </Card>
      )}
    </View>
  );
}

function Row({
  lead,
  title,
  subtitle,
  onPress,
  first,
}: {
  lead: React.ReactNode;
  title: string;
  subtitle: string;
  onPress: () => void;
  first?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      {lead}
      <View style={s.rowText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="caption" tone="muted" numberOfLines={1}>
          {subtitle}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  runs: { gap: 10 },
  stack: { gap: 16, paddingTop: 4 },
  hero: { alignItems: "center", paddingTop: 26, paddingHorizontal: 16, paddingBottom: 16, borderRadius: 26, borderWidth: 1, overflow: "hidden" },
  heroGlow: { position: "absolute", left: 0, right: 0, top: 0, height: 120 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", marginTop: 12 },
  badges: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 10 },
  rankPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  totals: { flexDirection: "row", alignSelf: "stretch", alignItems: "center", marginTop: 18, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  total: { flex: 1, alignItems: "center", gap: 2 },
  totalBig: { fontFamily: fonts.display, fontSize: 28, lineHeight: 30 },
  totalValue: { fontFamily: fonts.display, fontSize: 22, lineHeight: 30 },
  totalDivider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch" },

  accHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  accValue: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38 },
  accRight: { alignItems: "flex-end" },
  split: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden", marginTop: 12, gap: 2 },
  legend: { flexDirection: "row", gap: 16, marginTop: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },

  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  count: { minWidth: 26, height: 24, borderRadius: 12, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
  sectionCard: { overflow: "hidden", borderRadius: radius.xl },
  emptyText: { padding: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  lead: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  leadScore: { fontFamily: fonts.display, fontSize: 18, lineHeight: 22 },
  rowText: { flex: 1, gap: 2 },
});
