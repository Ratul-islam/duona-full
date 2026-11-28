import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { pathService } from "@/src/path/path.services";
import { PathBoardViewer } from "@/src/ui/profile/PathBoardViewer";
import { GameDetailsModal } from "@/src/ui/app/GameDetailsModal";
import { useAuthStore } from "@/src/auth/auth.store";
import { showAlert } from "@/src/ui/app/appAlert";
import { getErrorMessage } from "@/src/ui/auth/error";
import { Ionicons } from "@expo/vector-icons";
import { AppText, Button, Card, ErrorState, Header, Screen, Skeleton, SkeletonList, StateView } from "@/src/ui/kit";
import { Avatar, Chip, MEDAL, RankRow } from "@/src/ui/leaderboard/components";
import { playedAgo, runTime } from "@/src/ui/leaderboard/data";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";
import type { PathStep } from "@/src/ui/routes/types";
import type { PathRating } from "@/src/path/path.types";
import { RATING_LABELS, RatingSummary, StarInput, VerifiedBadge } from "@/src/ui/routes/Rating";
import { DifficultyBadge, DifficultyPicker, difficultyLabel } from "@/src/ui/routes/Difficulty";
import { haptics } from "@/src/ui/haptics";

type MatchItem = {
  _id?: string;
  userId?: {
    _id: string;
    firstName: string;
    lastName: string;
  };
  sessionId?: string;
  score?: number;
  correct?: number;
  wrong?: number;
  time?: number;
  status?: string;
  createdAt?: string;
  endedAt?: string;
};

type PathModel = {
  _id: string;
  name: string;
  path: PathStep[];
  isPublic?: boolean;
  holeCount?: number;
  /** False when its arena's peg boards were moved or removed since it was made. */
  playable?: boolean;
  savesCount?: number;
  createdAt?: string;
  updatedAt?: string;
  userId?: {
    _id?: string;
    firstName?: string;
    lastName?: string;
  };
};

type MatchesMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
};

type PathDetailsPayload = {
  path: PathModel;
  rating?: PathRating;
  matches: MatchItem[];
  meta: MatchesMeta;
};

function safeNum(value: any) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function playerName(m?: MatchItem | null) {
  return m?.userId ? `${m.userId.firstName || ""} ${m.userId.lastName || ""}`.trim() || "Player" : "Player";
}

export default function PathDetailsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ pathId?: string }>();
  const pathId = useMemo(() => (typeof params.pathId === "string" ? params.pathId : ""), [params.pathId]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const currentUserId = useAuthStore((st) => st.user?.id ?? null);
  const [path, setPath] = useState<PathModel | null>(null);
  const [rating, setRating] = useState<PathRating | null>(null);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [meta, setMeta] = useState<MatchesMeta>({ page: 1, limit: 10, total: 0, totalPages: 0, hasNext: false, hasPrev: false });

  const [viewerOpen, setViewerOpen] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState<MatchItem | null>(null);

  const loadDetails = async (opts?: { page?: number; append?: boolean }) => {
    const nextPage = opts?.page ?? 1;
    const append = !!opts?.append;

    if (!pathId) {
      setErrorText("This route link is missing its id.");
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      if (!append) setErrorText(null);
      const res = await pathService.getSinglePath({ pathId, page: nextPage, limit: 10 });
      const payload: PathDetailsPayload = res?.data ?? res;
      if (!payload?.path) throw new Error("This route no longer exists or isn't public.");

      setPath(payload.path);
      if (payload.rating) setRating(payload.rating);
      setMeta(
        payload.meta ?? {
          page: nextPage,
          limit: 10,
          total: Array.isArray(payload.matches) ? payload.matches.length : 0,
          totalPages: 1,
          hasNext: false,
          hasPrev: nextPage > 1,
        }
      );
      const nextMatches = Array.isArray(payload.matches) ? payload.matches : [];
      setMatches((prev) => (append ? [...prev, ...nextMatches] : nextMatches));
    } catch (e: any) {
      setErrorText(getErrorMessage(e));
      if (!append) {
        setPath(null);
        setMatches([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    loadDetails({ page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when these change; the loader is recreated every render
  }, [pathId]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadDetails({ page: 1 });
  };

  const retry = () => {
    setLoading(true);
    loadDetails({ page: 1 });
  };

  const onLoadMore = async () => {
    if (loadingMore || !meta.hasNext) return;
    setLoadingMore(true);
    await loadDetails({ page: meta.page + 1, append: true });
  };

  // Whether this route is in your favorites; the bookmark toggles it.
  const [isSaved, setIsSaved] = useState(false);
  useEffect(() => {
    if (!pathId) return;
    pathService
      .checkSavedPath(pathId)
      .then((res: any) => setIsSaved(!!res?.data?.isSaved))
      .catch(() => {});
  }, [pathId]);

  const onSavePath = async () => {
    if (!path) return;
    try {
      setSaving(true);
      if (isSaved) {
        await pathService.deleteSavedPath(path._id);
        setIsSaved(false);
        setPath((p) => (p ? { ...p, savesCount: Math.max(0, (p.savesCount ?? 1) - 1) } : p));
      } else {
        await pathService.savePath({ pathId: path._id });
        setIsSaved(true);
        setPath((p) => (p ? { ...p, savesCount: (p.savesCount ?? 0) + 1 } : p));
      }
    } catch (e: any) {
      showAlert("Couldn't update favourites", getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const rate = async (stars: number) => {
    if (!path || ratingBusy) return;
    const before = rating;
    haptics.selection();
    // Show it straight away; put it back if saving fails.
    setRating((r) => (r ? { ...r, myRating: stars } : r));
    setRatingBusy(true);
    try {
      const next = await pathService.ratePath(path._id, stars);
      setRating((r) => ({ ...(r as PathRating), ...next }));
      haptics.success();
    } catch (e: any) {
      setRating(before);
      showAlert("Couldn't save your rating", getErrorMessage(e));
    } finally {
      setRatingBusy(false);
    }
  };

  /** Grades the route's difficulty (players who've played it). */
  const grade = async (difficulty: number | null) => {
    if (!path || ratingBusy || !difficulty) return;
    const before = rating;
    haptics.selection();
    setRating((r) => (r ? { ...r, myDifficulty: difficulty } : r));
    setRatingBusy(true);
    try {
      const next = await pathService.ratePath(path._id, { difficulty });
      setRating((r) => ({ ...(r as PathRating), ...next }));
      haptics.success();
    } catch (e: any) {
      setRating(before);
      showAlert("Couldn't save your grade", getErrorMessage(e));
    } finally {
      setRatingBusy(false);
    }
  };

  const clearRating = async () => {
    if (!path || ratingBusy) return;
    setRatingBusy(true);
    try {
      const next = await pathService.unratePath(path._id);
      setRating((r) => ({ ...(r as PathRating), ...next }));
    } catch (e: any) {
      showAlert("Couldn't remove your rating", getErrorMessage(e));
    } finally {
      setRatingBusy(false);
    }
  };

  const isOwner = currentUserId && path?.userId?._id && currentUserId === path.userId._id;
  const author = path?.userId ? `${path.userId.firstName ?? ""} ${path.userId.lastName ?? ""}`.trim() : "";

  const best = matches[0] ?? null;
  const bestScore = Math.max(1, safeNum(best?.score));
  const isMine = (m: MatchItem) => !!currentUserId && m.userId?._id === currentUserId;

  const hero = loading ? (
    <View style={s.top}>
      <Card style={s.hero}>
        <Skeleton width={52} height={52} rounded={16} />
        <Skeleton width="60%" height={24} style={{ marginTop: 14 }} />
        <Skeleton width="40%" height={14} style={{ marginTop: 10 }} />
      </Card>
    </View>
  ) : path ? (
    <View style={s.top}>
      <View style={[s.hero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={s.heroHead}>
          <View style={[s.flagTile, { backgroundColor: colors.warningSoft }]}>
            <Ionicons name="flag" size={24} color={colors.warning} />
          </View>
          <View style={s.flex}>
            <AppText variant="title" numberOfLines={2}>
              {path.name || "Untitled route"}
            </AppText>
            {path.isPublic && rating ? (
              <View style={s.ratingRow}>
                <RatingSummary avg={rating.ratingAvg} count={rating.ratingCount} />
                {rating.verified ? <VerifiedBadge compact /> : null}
              </View>
            ) : null}
            {rating?.grade || rating?.difficulty ? (
              <View style={s.ratingRow}>
                <DifficultyBadge
                  grade={rating.grade ?? rating.difficulty}
                  suffix={
                    rating.difficultyVotes
                      ? `· ${rating.difficultyVotes} ${rating.difficultyVotes === 1 ? "grade" : "grades"}`
                      : "· setter's grade"
                  }
                />
              </View>
            ) : null}
            {author ? (
              <View style={s.authorRow}>
                <Avatar name={author} seed={path.userId?._id} size={20} />
                <AppText variant="caption" tone="muted" numberOfLines={1}>
                  {isOwner ? "Your route" : `by ${author}`}
                </AppText>
              </View>
            ) : null}
          </View>
        </View>

        <View style={s.chips}>
          <Chip icon="play" label={`${meta.total} ${meta.total === 1 ? "run" : "runs"}`} />
          {rating?.ascentCount ? (
            <Chip icon="people" label={`${rating.ascentCount} ${rating.ascentCount === 1 ? "climber" : "climbers"} sent it`} />
          ) : null}
          {!path.isPublic ? <Chip icon="lock-closed" label="Private" /> : null}
          <Chip icon="bookmark" label={`${path.savesCount ?? 0} ${path.savesCount === 1 ? "save" : "saves"}`} tone={isSaved ? "accent" : undefined} />
          <Chip icon="footsteps" label={`${path.path?.length ?? 0} steps`} />
          {path.holeCount ? <Chip icon="grid" label={`Needs ${path.holeCount} holes`} /> : null}
          {path.playable === false ? <Chip icon="git-compare-outline" tone="warning" label="Layout updated · can't be played" /> : null}
        </View>

        <View style={s.actions}>
          <Button title="Preview on arena" icon="eye-outline" onPress={() => setViewerOpen(true)} style={s.flex} />
          {!isOwner ? (
            <Button
              title={isSaved ? "Saved" : "Save"}
              icon={isSaved ? "bookmark" : "bookmark-outline"}
              variant="secondary"
              onPress={onSavePath}
              loading={saving}
              accessibilityLabel={isSaved ? "Remove from favourites" : "Save to favourites"}
            />
          ) : null}
        </View>

        {isOwner ? (
          <Button
            title="Attempt history"
            icon="time-outline"
            variant="secondary"
            onPress={() => router.push({ pathname: "/(app)/route-history", params: { pathId: path._id, name: path.name } })}
            style={s.historyButton}
            accessibilityLabel="See every player's attempts at this route"
          />
        ) : null}
      </View>

      {path.isPublic && rating && !isOwner ? (
        <View style={[s.rateCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={s.rateHead}>
            <AppText variant="overline" tone="muted">
              Your rating
            </AppText>
            {rating.myRating ? (
              <Pressable onPress={clearRating} disabled={ratingBusy} hitSlop={8} accessibilityRole="button">
                <AppText variant="caption" tone="muted">
                  Remove
                </AppText>
              </Pressable>
            ) : null}
          </View>
          {rating.canRate ? (
            <>
              <StarInput value={rating.myRating} onChange={rate} disabled={ratingBusy} />
              <AppText variant="caption" tone="muted" align="center">
                {rating.myRating ? RATING_LABELS[rating.myRating] : "How was this route? Tap a star."}
              </AppText>
              {/* The players' grade becomes the route's once a few have graded it. */}
              <View style={s.gradeBlock}>
                <AppText variant="overline" tone="muted">
                  How hard was it?
                </AppText>
                <DifficultyPicker value={rating.myDifficulty ?? null} onChange={grade} disabled={ratingBusy} />
                <AppText variant="caption" tone="muted" align="center">
                  {rating.myDifficulty
                    ? `You graded it ${difficultyLabel(rating.myDifficulty)}.`
                    : rating.difficulty
                      ? `The setter says ${difficultyLabel(rating.difficulty)}. What do you think?`
                      : "Grade it for other players."}
                </AppText>
              </View>
            </>
          ) : (
            <View style={s.rateLocked}>
              <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
              <AppText variant="caption" tone="muted" style={s.flex}>
                Play this route to rate it. Highly rated routes that lots of players repeat become verified.
              </AppText>
            </View>
          )}
        </View>
      ) : null}

      {best ? (
        <Pressable
          onPress={() => setSelectedMatch(best)}
          accessibilityRole="button"
          accessibilityLabel={`Route record: ${playerName(best)}, ${safeNum(best.score)} points`}
          style={({ pressed }) => [s.record, { borderColor: MEDAL[0], backgroundColor: colors.surface }, pressed && s.pressed]}
        >
          <View style={[s.recordIcon, { backgroundColor: MEDAL[0] }]}>
            <Ionicons name="trophy" size={20} color="#0A0A0A" />
          </View>
          <View style={s.flex}>
            <AppText variant="overline" tone="muted">
              Route record
            </AppText>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {isMine(best) ? "You" : playerName(best)}
            </AppText>
            <AppText variant="caption" tone="muted">
              {[runTime(best.time), playedAgo(best.endedAt ?? best.createdAt)].filter(Boolean).join(" · ")}
            </AppText>
          </View>
          <View style={s.recordScore}>
            <AppText style={[s.recordValue, { color: colors.text }]}>{safeNum(best.score).toLocaleString()}</AppText>
            <AppText variant="overline" tone="faint">
              pts
            </AppText>
          </View>
        </Pressable>
      ) : null}

      {matches.length ? (
        <AppText variant="overline" tone="muted" style={s.section}>
          Best runs
        </AppText>
      ) : null}
    </View>
  ) : null;

  return (
    <Screen header={<Header title="Route" onBack={() => router.back()} />}>
      <FlatList
        data={loading || errorText ? [] : matches}
        keyExtractor={(m, idx) => m._id || m.sessionId || `match-${idx}`}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />}
        ListHeaderComponent={hero}
        renderItem={({ item, index }) => {
          const name = playerName(item);
          const details = [runTime(item.time), `${item.correct || 0} ✓ ${item.wrong || 0} ✗`, playedAgo(item.endedAt ?? item.createdAt)];
          return (
            <View
              style={[
                s.rowWrap,
                { backgroundColor: colors.surface, borderColor: colors.border },
                index === 0 && s.rowFirst,
                index === matches.length - 1 && s.rowLast,
              ]}
            >
              <RankRow
                first={index === 0}
                rank={index + 1}
                title={name}
                initials={name}
                avatarSeed={item.userId?._id}
                subtitle={details.filter(Boolean).join(" · ")}
                meter={safeNum(item.score) / bestScore}
                value={safeNum(item.score).toLocaleString()}
                unit="pts"
                highlight={isMine(item)}
                onPress={() => setSelectedMatch(item)}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <SkeletonList count={4} height={64} />
          ) : errorText ? (
            <ErrorState message={errorText} onRetry={retry} />
          ) : (
            <Card>
              <StateView icon="flag-outline" title="No runs yet" message="Be the first to play this route." />
            </Card>
          )
        }
        ListFooterComponent={
          meta.hasNext && !loading ? (
            <Button title="Load more" variant="secondary" onPress={onLoadMore} loading={loadingMore} style={s.more} />
          ) : null
        }
      />

      {path && (
        <PathBoardViewer
          visible={viewerOpen}
          path={path.path || []}
          pathName={path.name || "Preview"}
          onClose={() => setViewerOpen(false)}
          context="LEADERBOARD"
          boardOfPathId={path._id}
        />
      )}

      <GameDetailsModal visible={!!selectedMatch} game={selectedMatch as any} onClose={() => setSelectedMatch(null)} />
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.85 },
  list: { paddingBottom: 40, flexGrow: 1 },
  top: { gap: 14, paddingTop: 4, paddingBottom: 4 },
  hero: { borderRadius: 24, borderWidth: 1, padding: 18 },
  heroHead: { flexDirection: "row", alignItems: "center", gap: 14 },
  flagTile: { width: 52, height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  authorRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 16 },
  actions: { flexDirection: "row", gap: 10, marginTop: 16 },
  record: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, borderWidth: 1.5 },
  recordIcon: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  recordScore: { alignItems: "flex-end" },
  recordValue: { fontFamily: fonts.display, fontSize: 28, lineHeight: 30 },
  section: { marginTop: 8 },
  rowWrap: { borderLeftWidth: 1, borderRightWidth: 1, overflow: "hidden" },
  rowFirst: { borderTopWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomWidth: 1, borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  more: { marginTop: 16 },
  ratingRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 6 },
  gradeBlock: { gap: 8, marginTop: 14 },
  historyButton: { marginTop: 10 },
  rateCard: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 10 },
  rateHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rateLocked: { flexDirection: "row", alignItems: "center", gap: 8 },
});
