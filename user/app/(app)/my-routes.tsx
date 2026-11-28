import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Pressable,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  useWindowDimensions,
  TextInput,
  AppState,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { showAlert } from "../../src/ui/app/appAlert";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";

import { EmptyState } from "../../src/ui/app/emptyState";
import { ErrorState, SkeletonList } from "../../src/ui/kit";
import { AppTheme } from "../../constants/theme";

import { pathService } from "@/src/path/path.services";
import { deviceService } from "@/src/device/device.services";
import { sessionService } from "@/src/session/session.services";
import { PathBoardViewer } from "@/src/ui/profile/PathBoardViewer";

import type {
  ApiMeta,
  ConnectedDevice,
  PathStep,
  RouteCardModel,
} from "@/src/ui/routes/types";
import { holesNeeded } from "@/src/ui/routes/types";

import {
  safeArr,
  titleSafe,
} from "@/src/ui/routes/helpers";
import { RouteCard } from "@/src/ui/routes/RouteCard";
import { ConfirmSheet } from "@/src/ui/routes/ConfirmSheet";
import { centeredContent } from "@/src/ui/layout/responsive";
import { getErrorMessage } from "@/src/ui/auth/error";
import { useTheme, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";
import { useAuthStore } from "@/src/auth/auth.store";
import { listDrafts, removeDraft, setDraftsUser, subscribeDrafts, syncDrafts, type RouteDraft } from "@/src/offline/routeDrafts";
import { DifficultyBadge } from "@/src/ui/routes/Difficulty";
import { haptics } from "@/src/ui/haptics";
import Animated from "react-native-reanimated";
import { useCardEntrance } from "@/src/ui/runs/RunCard";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

const LIMIT = 10;

export default function MyRoutesScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();

  const scale = useResponsiveScale(width);
  const styles = useMemo(() => getResponsiveStyles(scale, colors), [scale, colors]);

  const ui = useMemo(() => ({
    contentBottom: scale(24),
    cardGap: scale(14),
    footerPad: scale(16),
    buttonRadius: scale(16),
    smallText: scale(11),
  }), [scale]);

  const [tab, setTab] = useState<"All" | "Recent" | "Favorites">("All");
  const [query, setQuery] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);

  const [routes, setRoutes] = useState<RouteCardModel[]>([]);

  const [deviceConnected, setDeviceConnected] = useState<ConnectedDevice | any>(null);
  const [deviceReady, setDeviceReady] = useState(false);

  const [selected, setSelected] = useState<RouteCardModel | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<RouteCardModel | null>(null);


  const params = useLocalSearchParams<{ pathId?: string; macAddress?: string }>();

  // The summary at the top: how many routes you've made and how many are public (from the All list).
  const [totals, setTotals] = useState<{ total: number; public: number } | null>(null);

  // Routes made offline, waiting to upload. Uploaded whenever the server can be reached.
  const userId = useAuthStore((st) => st.user?.id ?? "");
  const [drafts, setDrafts] = useState<RouteDraft[]>([]);
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    setDraftsUser(userId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the phone's drafts for this account, then follows changes
    setDrafts(listDrafts());
    return subscribeDrafts(setDrafts);
  }, [userId]);

  // --- 1. MASTER LIVE SESSION INTERROGATE ---
  // Returns what it stores, so callers can act on it right away instead of reading stale state.
  const fetchActiveSession = async () => {
    try {
      const res: any = await (sessionService as any).active?.();
      const sessionObj = res?.data ?? res ?? null;

      const isSessionAlive = 
        sessionObj && 
        sessionObj.status !== "abandoned" && 
        sessionObj.status !== "completed";

      if (!isSessionAlive) {
        setDeviceConnected(null);
        return null;
      }

      const dev = sessionObj.deviceId;
      const resolvedMac = typeof dev === "object" ? dev?.macAddress : dev;
      const resolvedDevId = typeof dev === "object" ? (dev?._id ?? dev?.id) : dev;

      const connected = {
        holeCount: typeof dev === "object" ? Number(dev?.holeCount ?? 0) : 0,
        deviceId: resolvedDevId || sessionObj.deviceId,
        deviceSecret: resolvedMac || "",
        sessionId: sessionObj._id,
        control: sessionObj.control || "online",
        macAddress: resolvedMac || "",
      };
      setDeviceConnected(connected);
      return connected;
    } catch {
      setDeviceConnected(null);
      return null;
    } finally {
      setDeviceReady(true);
    }
  };

  const isDeviceConnected = !!(deviceConnected?.deviceId && deviceConnected?.sessionId);
  const isOnlineMode = deviceConnected?.control === "online";
  
  let uploadLabel = "Connect an arena to send";
  if (isDeviceConnected) {
    uploadLabel = isOnlineMode ? "Send to arena" : "Arena is in manual mode";
  }

  // --- 2. POPULATED DATA MAPPING (HARVESTS MAC FOR DISCONNECTED CAD) ---
  const mapToModel = (raw: any): RouteCardModel => {
    const p = raw?.path?._id ? raw.path : raw;
    const devObj = raw?.deviceId ?? p?.deviceId;
    
    // Extracts 'D83BDA722798' directly from your Mongoose populated object!
    const harvestedMac = typeof devObj === "object" ? devObj?.macAddress : (raw?.macAddress ?? p?.macAddress ?? "");

    return {
      id: raw?._id ?? p?._id ?? p?.id, 
      targetPathId: raw?.pathId ?? p?._id ?? p?.id, 
      title: titleSafe(p?.name),
      steps: safeArr(p?.path).length,
      holeCount: Number(p?.holeCount ?? holesNeeded(safeArr<PathStep>(p?.path))),
      createdAt: p?.createdAt,
      path: safeArr<PathStep>(p?.path),
      isPublic: !!p?.isPublic,
      ratingAvg: Number(p?.ratingAvg ?? 0),
      ratingCount: Number(p?.ratingCount ?? 0),
      verified: !!p?.verified,
      grade: typeof p?.grade === "number" ? p.grade : typeof p?.difficulty === "number" ? p.difficulty : null,
      owned: tab === "All",
      macAddress: harvestedMac, // <-- Attached secretly to model
      arenaId: typeof devObj === "object" ? (devObj?._id ?? undefined) : (devObj || raw?.deviceId || undefined),
      // False once its arena's peg boards were moved or removed (checked by the server against the arena now).
      playable: (raw?.playable ?? p?.playable) === false ? false : undefined,
      unplayableReason: raw?.unplayableReason ?? p?.unplayableReason ?? null,
    } as any;
  };

  // --- 3. NEW ROUTE: on the board you're connected to, or (not connected, even offline) one you've played on ---
  const goCreate = async () => {
    const active = await fetchActiveSession();
    router.push(
      active?.macAddress
        ? { pathname: "/(app)/route-editor", params: { macAddress: active.macAddress } }
        : { pathname: "/(app)/route-editor" }
    );
  };

  const resetPaging = () => {
    setPage(1);
    setHasMore(true);
    setRoutes([]);
  };

  const handleSelectRoute = async (item: RouteCardModel) => {
    setSelected(item);
    await fetchActiveSession(); // Fresh pulse check on card tap
  };

  /**
   * One page of the current tab: All = routes you made, Recent = routes you've played lately,
   * Favorites = routes you saved. Search filters what's loaded (see visibleRoutes).
   */
  const fetchPage = async (opts: { reset?: boolean } = {}) => {
    const reset = !!opts.reset;
    const nextPage = reset ? 1 : page;
    try {
      setErrorText(null);
      let chunk: RouteCardModel[] = [];
      let more = false;

      if (tab === "Recent") {
        // Your latest games; each route once, most recently played first.
        const res: any = await sessionService.getCompletedSessions();
        const seen = new Set<string>();
        for (const game of safeArr<any>(res?.data)) {
          const route = game?.pathId;
          if (!route || typeof route !== "object" || seen.has(String(route._id))) continue;
          seen.add(String(route._id));
          chunk.push(mapToModel(route));
        }
      } else {
        const params = { page: nextPage, limit: LIMIT };
        const res: any = tab === "Favorites" ? await pathService.getSavedPaths(params) : await pathService.getAllPath(params);
        const meta: (ApiMeta & { publicTotal?: number }) | undefined = res?.data?.meta ?? res?.meta;
        chunk = safeArr<any>(res?.data?.list ?? res?.data).map(mapToModel);
        if (tab === "All" && typeof meta?.total === "number") {
          setTotals({ total: meta.total, public: meta.publicTotal ?? 0 });
        }
        more = typeof meta?.hasMore === "boolean" ? meta.hasMore : chunk.length === LIMIT;
      }

      setRoutes((prev) => (reset ? chunk : [...prev, ...chunk]));
      setHasMore(more);
      setPage(nextPage + 1);
    } catch (e: any) {
      setErrorText(getErrorMessage(e));
      setHasMore(false);
    } finally {
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
    }
  };

  const visibleRoutes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter((r) => `${r.title} ${r.steps}`.toLowerCase().includes(q));
  }, [routes, query]);

  /** A route the connected board has too few holes for. */
  const tooBigForBoard = (route: RouteCardModel | null) =>
    !!route && !!deviceConnected?.holeCount && route.holeCount > deviceConnected.holeCount;

  /**
   * A route whose arena changed under it (peg boards moved or removed), when that's the arena you'd play it on.
   * On another arena only the hole count matters.
   */
  const layoutBlocked = (route: RouteCardModel | null) =>
    !!route &&
    route.playable === false &&
    (!route.arenaId || !deviceConnected?.deviceId || String(route.arenaId) === String(deviceConnected.deviceId));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    fetchActiveSession();
  }, []);

  useEffect(() => {
    if (!deviceReady) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; the state updates follow the request
    fetchPage({ reset: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when these change; the loader is recreated every render
  }, [tab, deviceReady]);

  // Back on this screen (e.g. from the route editor after saving or editing a route): show the list as it is now.
  // The first focus is the initial load above. Quiet: the list stays on screen while it reloads.
  const latest = useRef({ fetchPage, fetchActiveSession, deviceReady });
  useEffect(() => {
    latest.current = { fetchPage, fetchActiveSession, deviceReady };
  });
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedBefore.current) {
        focusedBefore.current = true;
        return;
      }
      const { fetchPage: reload, fetchActiveSession: refreshSession, deviceReady: ready } = latest.current;
      if (!ready) return;
      void refreshSession();
      void reload({ reset: true });
    }, [])
  );

  const uploadDrafts = useCallback(async (opts: { retryFailed?: boolean; quiet?: boolean } = {}) => {
    if (!listDrafts().length) return;
    setSyncing(true);
    try {
      const res = await syncDrafts({ retryFailed: opts.retryFailed });
      // They're ordinary routes now: show them in the list.
      if (res.uploaded && latest.current.deviceReady) void latest.current.fetchPage({ reset: true });
      if (!opts.quiet && !res.uploaded && listDrafts().some((d) => !d.error)) {
        showAlert("Still offline", "The routes stay on this phone and upload when you're back online.");
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  // Routes made offline go up whenever this screen opens, and when the app comes back to the front.
  useFocusEffect(
    useCallback(() => {
      void uploadDrafts({ quiet: true });
    }, [uploadDrafts])
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void uploadDrafts({ quiet: true });
    });
    return () => sub.remove();
  }, [uploadDrafts]);

  const deleteDraft = (d: RouteDraft) =>
    showAlert("Delete this route?", `"${d.name}" hasn't been uploaded yet, so it will be gone for good.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => removeDraft(d.localId) },
    ]);

  const switchTab = (next: typeof tab) => {
    if (next === tab) return;
    setLoading(true);
    resetPaging();
    setTab(next);
  };


  const onRefresh = async () => {
    setRefreshing(true);
    resetPaging();
    await fetchActiveSession();
    void uploadDrafts({ quiet: true });
    await fetchPage({ reset: true });
    setRefreshing(false);
  };

  const onEndReached = () => {
    if (loading || refreshing || loadingMore || !hasMore) return;
    setLoadingMore(true);
    fetchPage({ reset: false });
  };

  const onUpload = async () => {
    if (!selected) return;
    if (!isDeviceConnected) throw new Error("Pair a device session to upload.");
    if (!isOnlineMode) throw new Error("Hardware is in manual mode.");
    
    if (layoutBlocked(selected)) {
      throw new Error(selected.unplayableReason || "The arena's layout has been updated since this route was made, so it can't be played.");
    }
    if (tooBigForBoard(selected)) {
      throw new Error(`This route needs ${selected.holeCount} holes; the connected arena has ${deviceConnected.holeCount}.`);
    }
    const uploadId = (selected as any).targetPathId || selected.id;
    let res: any;
    try {
      res = await deviceService.loadPreset({ pathId: uploadId });
    } catch (e) {
      // The backend's reason (route doesn't fit, a game is running, board offline), not axios's status text.
      throw new Error(getErrorMessage(e));
    }

    if (res?.status === "error" || res?.status === "fail" || res?.error || res?.success === false) {
      throw new Error(res?.message || "Device rejected the upload.");
    }

    setSelected(null);
    // Back to the Play tab (under this screen), where the loaded route is ready to start.
    router.dismissTo("/(app)/(tabs)/play");
  };

  /**
   * Publishes a route: players can then play, rate and repeat it. It's for good: a public route can't be made
   * private again. Throws on failure: the route viewer reports it in its own toast.
   */
  const publish = async (route: RouteCardModel) => {
    if (route.isPublic) return;
    await pathService.updatePath({ pathId: route.id, isPublic: true });
    setRoutes((prev) => prev.map((x) => (x.id === route.id ? { ...x, isPublic: true } : x)));
    setSelected((cur) => (cur?.id === route.id ? { ...cur, isPublic: true } : cur));
  };

  const openHistory = (route?: RouteCardModel) =>
    router.push(
      route
        ? { pathname: "/(app)/route-history", params: { pathId: route.id, name: route.title } }
        : { pathname: "/(app)/route-history" }
    );

  const requestDelete = (r: RouteCardModel) => {
    setPendingDelete(r);
    setConfirmOpen(true);
  };

  // ---- Favourites (saved routes): a heart on every card and in the route viewer ----
  const enter = useCardEntrance();
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set());
  /** The route a card stands for (a saved entry's own id isn't the route's). */
  const routeIdOf = (r: RouteCardModel) => String((r as any).targetPathId || r.id);
  const loadSavedIds = useCallback(async () => {
    try {
      setSavedIds(new Set(await pathService.getSavedIds()));
    } catch {
      // Keep what's shown; the hearts update on the next visit.
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void loadSavedIds();
    }, [loadSavedIds])
  );

  /** Adds or removes a favourite straight away, and puts it back if the server says no. */
  const toggleFavorite = async (r: RouteCardModel, rethrow = false) => {
    const id = routeIdOf(r);
    const was = savedIds.has(id);
    const flip = (on: boolean) =>
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    flip(!was);
    haptics.selection();
    try {
      if (was) await pathService.deleteSavedPath(id);
      else await pathService.savePath({ pathId: id });
      // Off the Favorites list once it's no longer one.
      if (was && tab === "Favorites") setRoutes((prev) => prev.filter((x) => routeIdOf(x) !== id));
    } catch (e) {
      flip(was);
      if (rethrow) throw new Error(getErrorMessage(e));
      showAlert("Couldn't update favourites", getErrorMessage(e));
    }
  };

  const performDelete = async () => {
    const r = pendingDelete;
    if (!r) return;
    setConfirmOpen(false);
    setPendingDelete(null);

    try {
      // On Favorites the trash icon removes the bookmark; the route itself belongs to someone else.
      if (tab === "Favorites") await pathService.deleteSavedPath(String((r as any).targetPathId || r.id));
      else await pathService.deletePath({ pathId: r.id });
      setRoutes((prev) => prev.filter((x) => x.id !== r.id));
    } catch (err: any) {
      showAlert("Delete failed", getErrorMessage(err));
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={[styles.container, centeredContent]}>
        
        {/* HEADER */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Pressable onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <View>
              <Text style={styles.kicker}>Route forge</Text>
              <Text style={styles.screenTitle}>MY ROUTES</Text>
            </View>
          </View>

          <Pressable onPress={goCreate} style={styles.addBtn} accessibilityRole="button" accessibilityLabel="New route">
            <Ionicons name="add" size={28} color={colors.onAccent} />
          </Pressable>
        </View>

        <FlatList
          data={visibleRoutes}
          keyExtractor={(x) => x.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} />}
          onEndReachedThreshold={0.35}
          onEndReached={onEndReached}
          ListHeaderComponent={
            <View style={styles.controlsSection}>
              {/* Summary: routes made, public and private, and what's going on. */}
              <View style={styles.heroWrap}>
                <LinearGradient colors={[colors.accent, "#4C9A00"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
                  <Ionicons name="git-network-outline" size={150} color="rgba(0,0,0,0.08)" style={styles.heroIcon} />
                  <View style={styles.heroStats}>
                    <View>
                      <Text style={styles.heroNumber}>{totals ? totals.total : "–"}</Text>
                      <Text style={styles.heroLabel}>{totals?.total === 1 ? "ROUTE" : "ROUTES"}</Text>
                    </View>
                    <View style={styles.heroDivider} />
                    <View>
                      <Text style={styles.heroNumber}>{totals ? totals.public : "–"}</Text>
                      <Text style={styles.heroLabel}>PUBLIC</Text>
                    </View>
                    <View style={styles.heroDivider} />
                    <View>
                      <Text style={styles.heroNumber}>{totals ? Math.max(0, totals.total - totals.public) : "–"}</Text>
                      <Text style={styles.heroLabel}>PRIVATE</Text>
                    </View>
                  </View>
                  <View style={styles.heroStatus}>
                    <Ionicons
                      name={drafts.length ? "cloud-upload" : isDeviceConnected ? "radio-button-on" : "construct"}
                      size={15}
                      color="#FFFFFF"
                    />
                    <Text style={styles.heroStatusText} numberOfLines={1}>
                      {drafts.length
                        ? `${drafts.length} ${drafts.length === 1 ? "route" : "routes"} waiting to upload`
                        : isDeviceConnected
                          ? "Connected: send routes straight to the arena"
                          : "Build routes anywhere, even offline"}
                    </Text>
                  </View>
                </LinearGradient>
              </View>

              {/* Quick actions */}
              <View style={styles.actions}>
                <ActionTile icon="add-circle" label="New route" onPress={goCreate} primary colors={colors} styles={styles} />
                <ActionTile
                  icon="trending-up"
                  label="My progress"
                  onPress={() => router.push("/(app)/my-progress")}
                  colors={colors}
                  styles={styles}
                />
                <ActionTile icon="time" label="Attempts" onPress={() => openHistory()} colors={colors} styles={styles} />
              </View>

              {/* Made offline, not uploaded yet */}
              {drafts.length ? (
                <View style={styles.draftsCard}>
                  <View style={styles.draftsHead}>
                    <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
                    <Text style={styles.draftsTitle}>Waiting to upload</Text>
                    <Pressable
                      onPress={() => uploadDrafts({ retryFailed: true })}
                      disabled={syncing}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.draftsUpload, pressed && { opacity: 0.7 }]}
                    >
                      {syncing ? (
                        <ActivityIndicator size="small" color={colors.accentText} />
                      ) : (
                        <Text style={styles.draftsUploadText}>Upload now</Text>
                      )}
                    </Pressable>
                  </View>
                  {drafts.map((d) => (
                    <View key={d.localId} style={styles.draftRow}>
                      <View style={{ flex: 1 }}>
                        <View style={styles.draftNameRow}>
                          <Text style={styles.draftName} numberOfLines={1}>
                            {d.name}
                          </Text>
                          {d.difficulty ? <DifficultyBadge grade={d.difficulty} compact /> : null}
                        </View>
                        <Text style={styles.draftMeta} numberOfLines={1}>
                          {d.path.length} steps{d.boardName ? ` · ${d.boardName}` : ""}
                          {d.isPublic ? " · Public" : ""}
                        </Text>
                        {d.error ? (
                          <Text style={styles.draftError} numberOfLines={2}>
                            {d.error}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable onPress={() => deleteDraft(d)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Delete ${d.name}`}>
                        <Ionicons name="trash-outline" size={17} color={colors.textFaint} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle}>
                  {tab === "All" ? "Your routes" : tab === "Recent" ? "Played lately" : "Favorites"}
                </Text>
                {tab === "All" && totals ? (
                  <View style={styles.countPill}>
                    <Text style={styles.countText}>{totals.total}</Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.tabsRow}>
                {(["All", "Recent", "Favorites"] as const).map((tabName) => {
                  const active = tab === tabName;
                  return (
                    <Pressable
                      key={tabName}
                      onPress={() => switchTab(tabName)}
                      style={[styles.tabPill, active ? styles.tabActive : styles.tabInactive]}
                    >
                      <Text style={[styles.tabText, active ? styles.tabTextActive : styles.tabTextInactive]}>
                        {tabName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.searchBar}>
                <Ionicons name="search" size={18} color={colors.textMuted} style={styles.searchIcon} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search your routes..."
                  placeholderTextColor={colors.textMuted}
                  value={query}
                  onChangeText={setQuery}
                />
              </View>

            </View>
          }
          renderItem={({ item, index }) => (
            <Animated.View entering={enter(index)} style={{ marginBottom: ui.cardGap }}>
              {/* Routes you made: History and Edit right on the card. Others' (recent, saved): just open or unsave. */}
              <RouteCard
                item={item}
                tab={"CREATED"}
                device={deviceConnected}
                onPress={() => handleSelectRoute(item)}
                onDelete={tab === "All" ? () => requestDelete(item) : undefined}
                isFavorite={savedIds.has(routeIdOf(item))}
                onFavorite={() => void toggleFavorite(item)}
                onEdit={item.owned ? () => router.push({ pathname: "/(app)/route-editor", params: { pathId: item.id } }) : undefined}
                onHistory={item.owned ? () => openHistory(item) : undefined}
              />
            </Animated.View>
          )}
          ListEmptyComponent={
            loading ? (
              <SkeletonList count={4} height={88} />
            ) : (
              <View style={styles.emptyContainer}>
                {errorText ? (
                  <ErrorState title="Couldn't load your routes" message={errorText} onRetry={onRefresh} />
                ) : (
                  <EmptyState title="No routes yet" hint="Tap + to create your first route." />
                )}
              </View>
            )
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footer}>
                <ActivityIndicator color={colors.accentText} />
              </View>
            ) : <View style={{ height: 20 }} />
          }
        />

        <PathBoardViewer
          context="OWNER"
          boardOfPathId={(selected as any)?.targetPathId || selected?.id}
          selectedId={(selected as any)?.deviceId || deviceConnected?.deviceId || "offline_viewer"}
          
          /* CAD ENGINE SAVIOR: Prioritizes active session MAC, falls back to route's harvested DB MAC! */
          macAddress={deviceConnected?.macAddress || (selected as any)?.macAddress || params.macAddress}
          
          visible={!!selected}
          path={selected?.path || []}
          pathName={selected?.title || "Route"}
          onClose={() => setSelected(null)}
          
          /* UPLOAD GATE: Strictly blocked if user is disconnected or manual */
          canUpload={isDeviceConnected && isOnlineMode && !tooBigForBoard(selected) && !layoutBlocked(selected)}
          onUpload={onUpload}
          uploadLabel={
            layoutBlocked(selected)
              ? "Layout updated"
              : tooBigForBoard(selected)
                ? `Needs ${selected?.holeCount} holes`
                : uploadLabel
          }
          notice={layoutBlocked(selected) ? selected?.unplayableReason || "The arena's layout has been updated since this route was made, so it can't be played." : undefined}
          
          canToggleLeaderboard={!!selected?.owned}
          isPublic={!!selected?.isPublic}
          onToggleLeaderboard={() => (selected ? publish(selected) : undefined)}

          canSave={!!selected}
          isSaved={selected ? savedIds.has(routeIdOf(selected)) : false}
          onSaveToggle={() => (selected ? toggleFavorite(selected, true) : undefined)}
        />

        <ConfirmSheet
          visible={confirmOpen}
          title={tab === "Favorites" ? "Remove from favorites?" : "Delete route?"}
          message={
            pendingDelete
              ? tab === "Favorites"
                ? `"${pendingDelete.title}" will be removed from your favorites.`
                : `Permanently delete "${pendingDelete.title}"?`
              : ""
          }
          confirmLabel={tab === "Favorites" ? "Remove" : "Delete"}
          cancelLabel="Cancel"
          onCancel={() => { setConfirmOpen(false); setPendingDelete(null); }}
          onConfirm={performDelete}
        />
      </View>
    </SafeAreaView>
  );
}

function ActionTile({
  icon,
  label,
  onPress,
  primary,
  colors,
  styles,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  primary?: boolean;
  colors: ThemeColors;
  styles: ReturnType<typeof getResponsiveStyles>;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
    >
      <View style={[styles.actionIcon, { backgroundColor: primary ? colors.accent : colors.accentSoft }]}>
        <Ionicons name={icon} size={22} color={primary ? colors.onAccent : colors.accentText} />
      </View>
      <Text style={styles.actionLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function useResponsiveScale(w: number) {
  return useMemo(() => (size: number) => Math.min((w / 375) * size, size * 1.3), [w]);
}

const getResponsiveStyles = (s: (val: number) => number, c: ThemeColors) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: c.bg,
    },
    container: {
      flex: 1,
      backgroundColor: c.bg,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: AppTheme.spacing.screenPad,
      paddingTop: s(12),
      paddingBottom: s(16),
    },
    headerRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: s(10),
    },
    historyBtn: {
      width: s(42),
      height: s(42),
      borderRadius: AppTheme.radius.pill,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    headerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: s(12),
    },
    backBtn: {
      padding: s(4),
    },
    kicker: {
      color: c.textMuted,
      fontFamily: fonts.semibold,
      fontSize: s(12),
    },
    screenTitle: {
      color: c.text,
      fontFamily: fonts.display,
      fontSize: s(28),
      lineHeight: s(32),
      letterSpacing: 0.3,
    },
    heroWrap: {
      borderRadius: 26,
      overflow: "hidden",
    },
    hero: {
      padding: s(20),
      minHeight: s(150),
    },
    heroIcon: {
      position: "absolute",
      right: -24,
      top: -18,
      transform: [{ rotate: "-15deg" }],
    },
    heroStats: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: s(18),
    },
    heroNumber: {
      color: c.onAccent,
      fontFamily: fonts.display,
      fontSize: s(46),
      lineHeight: s(50),
    },
    heroLabel: {
      color: c.onAccent,
      opacity: 0.75,
      fontFamily: fonts.condensedBold,
      fontSize: s(12),
      letterSpacing: 1.2,
    },
    heroDivider: {
      width: 1,
      alignSelf: "stretch",
      marginVertical: 6,
      backgroundColor: "rgba(0,0,0,0.15)",
    },
    heroStatus: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 6,
      marginTop: s(16),
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: AppTheme.radius.pill,
      backgroundColor: "#0A0A0A",
      maxWidth: "100%",
    },
    heroStatusText: {
      color: "#FFFFFF",
      fontFamily: fonts.semibold,
      fontSize: s(13),
      flexShrink: 1,
    },
    actions: {
      flexDirection: "row",
      gap: s(10),
    },
    action: {
      flex: 1,
      alignItems: "center",
      gap: 8,
      paddingVertical: s(14),
      paddingHorizontal: 6,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    actionPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.97 }],
    },
    actionIcon: {
      width: s(44),
      height: s(44),
      borderRadius: s(22),
      alignItems: "center",
      justifyContent: "center",
    },
    actionLabel: {
      color: c.text,
      fontFamily: fonts.semibold,
      fontSize: s(13),
    },
    draftsCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.warning,
      backgroundColor: c.warningSoft,
      paddingHorizontal: s(16),
      paddingVertical: s(12),
    },
    draftsHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 4,
    },
    draftsTitle: {
      flex: 1,
      color: c.text,
      fontFamily: fonts.bold,
      fontSize: s(14),
    },
    draftsUpload: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: AppTheme.radius.pill,
      backgroundColor: c.surface,
      minWidth: 90,
      alignItems: "center",
    },
    draftsUploadText: {
      color: c.accentText,
      fontFamily: fonts.bold,
      fontSize: s(12),
    },
    draftRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    draftNameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    draftName: {
      color: c.text,
      fontFamily: fonts.bold,
      fontSize: s(14),
      flexShrink: 1,
    },
    draftMeta: {
      color: c.textMuted,
      fontSize: s(12),
      marginTop: 2,
    },
    draftError: {
      color: c.danger,
      fontSize: s(12),
      marginTop: 2,
    },
    sectionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: s(6),
    },
    sectionTitle: {
      color: c.text,
      fontFamily: fonts.condensedBold,
      fontSize: s(22),
    },
    countPill: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      paddingHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceAlt,
    },
    countText: {
      color: c.textMuted,
      fontFamily: fonts.semibold,
      fontSize: 13,
    },
    addBtn: {
      width: s(46),
      height: s(46),
      borderRadius: AppTheme.radius.pill,
      backgroundColor: c.accent,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: c.accent,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 6,
    },
    listContent: {
      paddingHorizontal: AppTheme.spacing.screenPad,
      paddingBottom: s(40),
    },
    controlsSection: {
      gap: s(14),
      marginBottom: s(18),
    },
    tabsRow: {
      flexDirection: "row",
      gap: s(10),
    },
    tabPill: {
      paddingVertical: s(8),
      paddingHorizontal: s(20),
      borderRadius: AppTheme.radius.pill,
      borderWidth: 1,
    },
    tabActive: {
      backgroundColor: c.accent,
      borderColor: c.accent,
    },
    tabInactive: {
      backgroundColor: "transparent",
      borderColor: c.border,
    },
    tabText: {
      fontSize: s(13),
      fontWeight: "600",
    },
    tabTextActive: {
      color: c.onAccent,
    },
    tabTextInactive: {
      color: c.textMuted,
    },
    searchBar: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.surface,
      borderRadius: s(14),
      paddingHorizontal: s(14),
      height: s(48),
    },
    searchIcon: {
      marginRight: s(10),
    },
    searchInput: {
      flex: 1,
      color: c.text,
      fontSize: s(14),
    },
    emptyContainer: {
      marginTop: s(40),
      alignItems: "center",
    },
    footer: {
      paddingVertical: s(20),
      alignItems: "center",
    },
  });