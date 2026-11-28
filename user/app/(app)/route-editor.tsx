import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  TextInput,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  } from "react-native";
import { showAlert } from "../../src/ui/app/appAlert";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { pathService } from "@/src/path/path.services";
import { deviceService } from "@/src/device/device.services";
import { sessionService } from "@/src/session/session.services";
import { useAuthStore } from "@/src/auth/auth.store";
import { getErrorMessage } from "@/src/ui/auth/error";
import { cachedBoard, fetchPlayedBoards, rememberBoard, searchBoards, type PlayedBoard } from "@/src/offline/boardCache";
import { addDraft, setDraftsUser, syncDrafts } from "@/src/offline/routeDrafts";
import { isNetworkError } from "@/src/offline/storage";
import { PathBoard, type PathStep, type HardwareModule } from "@/src/ui/routes/pathBoard";
import { DifficultyPicker } from "@/src/ui/routes/Difficulty";
import { AppTheme } from "../../constants/theme";
import { centeredContent } from "@/src/ui/layout/responsive";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

type EditRouteDTO = {
  _id: string;
  name: string;
  path: PathStep[];
  isPublic?: boolean;
  macAddress?: string;
  deviceId?: string;
  difficulty?: number | null;
  /** False when its arena's layout was updated since it was made. */
  playable?: boolean;
};

/** "Peak Gym · Dhaka, Bangladesh" */
const placeOf = (b: PlayedBoard) =>
  [b.gym, [b.city, b.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

/** How long ago a board was last played on, for the board picker. */
function playedAgo(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "Played today";
  if (days === 1) return "Played yesterday";
  if (days < 30) return `Played ${days} days ago`;
  return `Played ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export default function RouteEditorVisualScreen() {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ pathId?: string; macAddress?: string }>();

  const pathId = typeof params?.pathId === "string" ? params.pathId : undefined;
  const passedMac = typeof params?.macAddress === "string" ? params.macAddress : undefined;
  const isEdit = !!pathId;

  const [name, setName] = useState("");
  // The name field: highlighted while typing, and it says when it's still empty.
  const [nameFocused, setNameFocused] = useState(false);
  const NAME_MAX = 16;
  const [path, setPath] = useState<PathStep[]>([]);
  const [isPublic, setIsPublic] = useState(false);
  // A route that's already public stays public.
  const [wasPublic, setWasPublic] = useState(false);
  const [difficulty, setDifficulty] = useState<number | null>(null);

  const userId = useAuthStore((st) => st.user?.id ?? "");
  useEffect(() => setDraftsUser(userId), [userId]);

  // Editing: the route is drawn on its own layout (from when it was made), not the arena's layout now.
  const [activeMac, setActiveMac] = useState<string | undefined>(isEdit ? undefined : passedMac);
  // Editing: the route's arena (for blinking holes while connected to it) and whether its layout was updated since.
  const [editMac, setEditMac] = useState<string | undefined>(undefined);
  const [layoutUpdated, setLayoutUpdated] = useState(false);
  // A board found in the search: known by its id (players never get its MAC).
  const [activeDeviceId, setActiveDeviceId] = useState<string | undefined>(undefined);
  const [boardName, setBoardName] = useState<string>("");
  // Showing the layout kept on this phone (the server couldn't be reached).
  const [offlineLayout, setOfflineLayout] = useState(false);
  const [modules, setModules] = useState<HardwareModule[]>([]);
  const [modulesLoading, setModulesLoading] = useState<boolean>(!!passedMac && !isEdit);

  // A new route away from the board: pick one you've played on, or search every board by name, gym or city.
  const choosing = !isEdit && !activeMac && !activeDeviceId;
  const [boards, setBoards] = useState<PlayedBoard[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(false);
  const [boardsOffline, setBoardsOffline] = useState(false);
  useEffect(() => {
    if (!choosing) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data when the picker opens; the state updates follow the request
    setBoardsLoading(true);
    fetchPlayedBoards(userId)
      .then((res) => {
        if (cancelled) return;
        setBoards(res.boards);
        setBoardsOffline(res.offline);
      })
      .finally(() => !cancelled && setBoardsLoading(false));
    return () => {
      cancelled = true;
    };
  }, [choosing, userId]);

  // Every board, searched as the player types (a moment after they stop).
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<PlayedBoard[]>([]);
  const [foundTotal, setFoundTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchOffline, setSearchOffline] = useState(false);
  useEffect(() => {
    if (!choosing) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- searches as the player types; the state updates follow the request
    setSearching(true);
    const timer = setTimeout(() => {
      searchBoards(userId, query)
        .then((res) => {
          if (cancelled) return;
          setFound(res.boards);
          setFoundTotal(res.total);
          setSearchOffline(res.offline);
        })
        .finally(() => !cancelled && setSearching(false));
    }, query ? 350 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [choosing, query, userId]);

  // Search results without the boards already listed under "played on".
  const otherBoards = useMemo(
    () => found.filter((f) => !boards.some((b) => b._id && f._id && String(b._id) === String(f._id))),
    [found, boards]
  );
  const shownPlayed = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return boards;
    return boards.filter((b) =>
      q.split(/\s+/).every((w) => [b.name, b.gym, b.city, b.country].filter(Boolean).join(" ").toLowerCase().includes(w))
    );
  }, [boards, query]);

  const pickBoard = (b: PlayedBoard, offline: boolean) => {
    setModules(b.modules ?? []);
    setBoardName(b.name);
    setOfflineLayout(offline);
    setModulesLoading(false);
    if (b.macAddress) setActiveMac(b.macAddress);
    else setActiveDeviceId(b._id ? String(b._id) : undefined);
    setPath([]);
    // Kept on the phone, so routes can be made for it offline later.
    if (!offline && b.searched) rememberBoard(userId, b);
  };

  const changeBoard = () => {
    const reset = () => {
      setActiveMac(undefined);
      setActiveDeviceId(undefined);
      setModules([]);
      setPath([]);
    };
    if (!path.length) return reset();
    showAlert("Change arena?", "The holes you've picked are cleared: each arena has its own layout.", [
      { text: "Cancel", style: "cancel" },
      { text: "Change arena", style: "destructive", onPress: reset },
    ]);
  };
  const [bootLoading, setBootLoading] = useState<boolean>(isEdit);
  const [saving, setSaving] = useState<boolean>(false);

  const stepsCount = path.length;

  const totalPhysicalPegs = useMemo(() => {
    return modules.reduce((acc, curr) => acc + (curr.holePositions?.length || 0), 0);
  }, [modules]);

  // 1. FETCH DYNAMIC HARDWARE MODULES (PRESERVED 1:1)
  useEffect(() => {
    if (!activeMac) return;

    // Picked from the played-boards list: its layout came with it.
    if (modules.length && !modulesLoading) return;

    const loadHardwareLayout = async () => {
      try {
        setModulesLoading(true);
        const res = await deviceService.get_all_connected_modules(activeMac);
        const rawList = (res as any)?.data ?? res ?? [];
        const list: HardwareModule[] = Array.isArray(rawList) ? rawList : [];
        setModules(list);
        setOfflineLayout(false);
        // Kept for making routes for this board later, even offline.
        const kept = cachedBoard(userId, activeMac);
        if (!boardName && kept?.name) setBoardName(kept.name);
        rememberBoard(userId, { macAddress: activeMac, name: kept?.name || boardName || "Arena", modules: list });
      } catch (e: any) {
        // Offline: the layout kept from before, if there is one.
        const kept = isNetworkError(e) ? cachedBoard(userId, activeMac) : null;
        if (kept?.modules?.length) {
          setModules(kept.modules);
          setBoardName(kept.name);
          setOfflineLayout(true);
        } else {
          showAlert(
            "Couldn't load the arena",
            e?.response?.status === 404
              ? "This arena is no longer available, so its peg layout can't be shown."
              : getErrorMessage(e)
          );
        }
      } finally {
        setModulesLoading(false);
      }
    };

    loadHardwareLayout();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads when the board changes; the other values are read once
  }, [activeMac]);

  // 2. LOAD EXISTING ROUTE IF EDITING (PRESERVED 1:1)
  useEffect(() => {
    if (!isEdit) return;

    const loadRoute = async () => {
      try {
        setBootLoading(true);
        // Fetched by id: the paginated list only holds the latest routes. As the route's author we also
        // get back the board it was made for (macAddress).
        const res = await pathService.getSinglePath({ pathId: String(pathId), limit: 1 });
        const found: EditRouteDTO | undefined = (res as any)?.data?.path;

        if (!found) {
          showAlert("Not found", "Could not find this route.");
          router.back();
          return;
        }

        setName(found.name ?? "");
        setPath((found.path ?? []) as PathStep[]);
        setIsPublic(!!found.isPublic);
        setWasPublic(!!found.isPublic);
        setDifficulty(found.difficulty ?? null);
        // Its own layout, as it was when it was made: the route stays on it, even after the owner rearranges
        // the arena (then it can't be played there any more, and says so).
        setModulesLoading(true);
        try {
          const board: any = await pathService.getPathBoard(String(pathId));
          setModules(Array.isArray(board?.data) ? board.data : []);
        } finally {
          setModulesLoading(false);
        }
        if (found.deviceId) setActiveDeviceId(String(found.deviceId));
        if (found.macAddress) {
          setEditMac(found.macAddress);
          const kept = cachedBoard(userId, found.macAddress);
          if (kept?.name) setBoardName(kept.name);
        }
        setLayoutUpdated(found.playable === false);
      } catch (e: any) {
        showAlert("Error", e?.message || "Failed to load route.");
        router.back();
      } finally {
        setBootLoading(false);
      }
    };

    loadRoute();
  }, [isEdit, pathId, passedMac, userId]);

  // The board you're connected to, if any: holes only blink when it's the board this route is for.
  const [liveMac, setLiveMac] = useState<string | null>(null);
  useEffect(() => {
    sessionService
      .active()
      .then((res: any) => {
        const dev = (res?.data ?? res)?.deviceId;
        setLiveMac(typeof dev === "object" && dev?.macAddress ? String(dev.macAddress) : null);
      })
      .catch(() => setLiveMac(null));
  }, []);
  // Not on a route whose arena was rearranged since: its hole numbers no longer match the arena.
  const previewMac = activeMac ?? (layoutUpdated ? undefined : editMac);
  const canPreview = !!liveMac && !!previewMac && liveMac.toUpperCase() === String(previewMac).toUpperCase();

  /** Blinks the tapped hole on the board, so the player sees which one they're setting. Best effort. */
  const previewHole = (hole: number) => {
    if (!canPreview) return;
    deviceService.identifyHole(hole).catch(() => {});
  };

  const onSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) return showAlert("Name required", "Give this route a name.");
    if (trimmed.length > 16) return showAlert("Limit exceeded", "Max 16 characters.");
    if (!path.length) return showAlert("Empty route", "Tap holds to build a sequence.");
    if (!activeMac && !activeDeviceId && !isEdit) return showAlert("Pick an arena", "Choose the arena this route is for.");

    const payload = {
      name: trimmed,
      path,
      isPublic,
      ...(activeMac ? { macAddress: activeMac } : { deviceId: activeDeviceId }),
      ...(difficulty ? { difficulty } : {}),
    };
    try {
      setSaving(true);

      if (isEdit) {
        await pathService.updatePath({ pathId, ...payload } as any);
        showAlert("Updated", "Route updated successfully.", [{ text: "OK", onPress: () => router.back() }]);
        return;
      }

      await pathService.addNewPath(payload as any);
      // Routes made offline earlier go up too, now that the server answers.
      void syncDrafts();
      showAlert("Saved", "Route saved successfully.", [{ text: "OK", onPress: () => router.back() }]);
    } catch (e: any) {
      // No connection: keep it on the phone; it uploads by itself once the server can be reached.
      if (!isEdit && isNetworkError(e)) {
        addDraft({ ...payload, difficulty: difficulty ?? null, boardName });
        showAlert(
          "Saved on this phone",
          "You're offline, so the route is kept here and uploads automatically when you're back online. Find it under My Routes.",
          [{ text: "OK", onPress: () => router.back() }]
        );
        return;
      }
      showAlert("Couldn't save the route", getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const isSaveDisabled = saving || bootLoading || modulesLoading || !totalPhysicalPegs || choosing;

  return (
    <SafeAreaView style={styles.safe}>
      {/* Exact Design Header */}
      <View style={[styles.header, centeredContent]}>
        <View style={styles.headerLeft}>
          <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backTouch}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable>
          <Text style={styles.headerTitle}>Route forge</Text>
        </View>

        <Pressable
          onPress={onSave}
          disabled={isSaveDisabled}
          style={({ pressed }) => [
            styles.saveBtn,
            pressed && { opacity: 0.8 },
            isSaveDisabled && { opacity: 0.35 },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={colors.onAccent} />
          ) : (
            <Text style={styles.saveBtnText}>Save</Text>
          )}
        </Pressable>
      </View>

      {/* The keyboard pushes the form up instead of covering the name field (both platforms; Android is edge-to-edge). */}
      <KeyboardAvoidingView style={styles.flex1} behavior="padding">
      <ScrollView
        contentContainerStyle={[styles.scrollContent, centeredContent]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {choosing ? (
          <View style={styles.card}>
            <Text style={styles.pickTitle}>Which arena is this route for?</Text>
            <Text style={styles.pickHint}>
              Search any arena by its name, gym or city. You don&apos;t need to be connected to it.
              {searchOffline ? " You're offline: showing arenas kept on this phone. The route uploads when you're back online." : ""}
            </Text>

            <View style={styles.searchBox}>
              <Ionicons name="search" size={17} color={colors.textMuted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Arena, gym or city"
                placeholderTextColor={colors.textFaint}
                style={styles.searchInput}
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search arenas by name, gym or city"
              />
              {query ? (
                <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={17} color={colors.textFaint} />
                </Pressable>
              ) : null}
            </View>

            {shownPlayed.length ? (
              <>
                <Text style={styles.pickSection}>Arenas you&apos;ve played on</Text>
                {shownPlayed.map((b) => (
                  <BoardOption key={b.macAddress ?? b._id} board={b} onPick={() => pickBoard(b, boardsOffline)} played offline={boardsOffline} />
                ))}
              </>
            ) : null}

            <Text style={styles.pickSection}>{query.trim() ? "Results" : "All arenas"}</Text>
            {searching || boardsLoading ? (
              <View style={styles.pickLoading}>
                <ActivityIndicator color={colors.accentText} />
              </View>
            ) : otherBoards.length ? (
              <>
                {otherBoards.map((b) => (
                  <BoardOption key={String(b._id ?? b.macAddress)} board={b} onPick={() => pickBoard(b, searchOffline)} offline={searchOffline} />
                ))}
                {foundTotal > found.length ? (
                  <Text style={styles.pickMore}>
                    Showing {found.length} of {foundTotal}. Type a gym or city to narrow it down.
                  </Text>
                ) : null}
              </>
            ) : (
              <View style={styles.pickEmpty}>
                <Ionicons name={searchOffline ? "cloud-offline-outline" : "search-outline"} size={26} color={colors.textFaint} />
                <Text style={styles.pickHint}>
                  {searchOffline
                    ? "No arenas kept on this phone match. Connect to the internet to search every arena."
                    : query.trim()
                      ? "No arenas match. Try the gym's name or the city."
                      : "No other arenas yet."}
                </Text>
              </View>
            )}
          </View>
        ) : null}

        {/* UPPER CARD: METADATA */}
        <View style={styles.card}>
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.inputLabel}>
                ROUTE NAME <Text style={{ color: colors.danger }}>*</Text>
              </Text>
              <Text style={[styles.counter, name.length >= NAME_MAX && { color: colors.warning }]}>
                {name.length}/{NAME_MAX}
              </Text>
            </View>
            <View
              style={[
                styles.nameField,
                { borderColor: nameFocused ? colors.accent : name.trim() ? colors.border : colors.borderStrong },
              ]}
            >
              <Ionicons name="create-outline" size={18} color={nameFocused ? colors.accentText : colors.textMuted} />
              <TextInput
                value={name}
                onChangeText={setName}
                onFocus={() => setNameFocused(true)}
                onBlur={() => setNameFocused(false)}
                placeholder="Enter your route name"
                placeholderTextColor={colors.textFaint}
                maxLength={NAME_MAX}
                autoCapitalize="words"
                returnKeyType="done"
                accessibilityLabel="Route name, required"
                style={styles.textInput}
              />
            </View>
            {!name.trim() ? <Text style={styles.nameHint}>Name your route to save it.</Text> : null}
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Steps</Text>
            {/* Formats "4" to "04" exactly like the mockup */}
            <Text style={styles.stepsVal}>{String(stepsCount).padStart(2, "0")}</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Arena</Text>
            <View style={styles.boardValue}>
              <View style={styles.boardBadge}>
                <Text style={styles.boardBadgeText} numberOfLines={1}>
                  {modulesLoading ? "Loading…" : boardName || modules[0]?.moduleType || "—"}
                </Text>
              </View>
              {!isEdit && (activeMac || activeDeviceId) && !passedMac ? (
                <Pressable onPress={changeBoard} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.changeText}>Change</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {layoutUpdated ? (
            <Text style={[styles.offlineNote, { color: colors.danger }]}>
              <Ionicons name="git-compare-outline" size={12} color={colors.danger} /> Layout updated: the arena has changed since this
              route was made. It stays on its original layout (shown here), so it can&apos;t be played on the arena any more.
            </Text>
          ) : null}
          {offlineLayout ? (
            <Text style={styles.offlineNote}>
              <Ionicons name="cloud-offline-outline" size={12} color={colors.warning} /> Offline: using the layout saved on this phone.
            </Text>
          ) : null}

          <View style={styles.divider} />

          <View style={styles.difficultyHead}>
            <Text style={styles.rowLabel}>Difficulty</Text>
            <Text style={styles.difficultyHint}>{isPublic ? "Shown with the route" : "Optional"}</Text>
          </View>
          <DifficultyPicker value={difficulty} onChange={setDifficulty} allowClear />

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Leaderboard</Text>
            <Pressable
              onPress={() => {
                if (wasPublic) return showAlert("Public for good", "Public routes can't be made private again.");
                if (isPublic) return setIsPublic(false);
                showAlert("Make it public?", "Everyone can play and rate it. Public routes can't be made private again.", [
                  { text: "Cancel", style: "cancel" },
                  { text: "Make public", onPress: () => setIsPublic(true) },
                ]);
              }}
              accessibilityHint="Public routes can't be made private again"
              style={[styles.leaderboardPill, isPublic ? styles.pillOn : styles.pillOff]}
            >
              <Text style={[styles.leaderboardText, isPublic ? styles.textOn : styles.textOff]}>
                {isPublic ? "Public" : "Private"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* LOWER CARD: DYNAMIC CANVAS CONTAINER */}
        {choosing ? null : (
        <View style={[styles.card, styles.canvasCard]}>
          <Text style={styles.canvasTitle}>Tap pegs to build your route</Text>

          {modulesLoading || bootLoading ? (
            <View style={styles.canvasLoading}>
              <ActivityIndicator color={colors.accentText} size="large" />
              <Text style={styles.loadingText}>Loading the arena…</Text>
            </View>
          ) : !totalPhysicalPegs ? (
            <View style={styles.canvasLoading}>
              <Text style={styles.loadingText}>
                {activeMac ? "This arena has no mapped holes yet, so routes can't be built on it." : "Connect to an arena to build a route."}
              </Text>
            </View>
          ) : (
            <View style={styles.boardWrapper}>
              {/* Passes empty strings to suppress PathBoard's internal default titles */}
              <PathBoard
                modules={modules}
                path={path}
                onChangePath={setPath}
                onHolePreview={canPreview ? previewHole : undefined}
                title=""
                hint=""
                allowMultiple
              />
            </View>
          )}
        </View>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** One board in the picker: name, where it is, holes, and whether it's online. */
function BoardOption({
  board: b,
  onPick,
  played,
  offline,
}: {
  board: PlayedBoard;
  onPick: () => void;
  played?: boolean;
  offline?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const holes = b.holeCount || (b.modules ?? []).reduce((n, m) => n + (m.holePositions?.length ?? 0), 0);
  const usable = holes > 0 && (b.modules?.length ?? 0) > 0;
  const place = placeOf(b);
  return (
    <Pressable
      onPress={() => usable && onPick()}
      disabled={!usable}
      accessibilityRole="button"
      accessibilityLabel={`${b.name}${place ? `, ${place}` : ""}, ${holes} holes${usable ? "" : ", no mapped holes"}`}
      style={({ pressed }) => [styles.boardRow, pressed && { opacity: 0.8 }, !usable && { opacity: 0.45 }]}
    >
      <View style={styles.boardIcon}>
        <Ionicons name={played ? "time" : "grid"} size={18} color={colors.accentText} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.boardName} numberOfLines={1}>
          {b.name}
        </Text>
        {place ? (
          <Text style={styles.boardPlace} numberOfLines={1}>
            {place}
          </Text>
        ) : null}
        <Text style={styles.boardMeta} numberOfLines={1}>
          {usable ? `${holes} holes · ${(b.modules ?? []).length} ${(b.modules ?? []).length === 1 ? "peg board" : "peg boards"}` : "No mapped holes yet"}
          {played && b.lastPlayedAt ? ` · ${playedAgo(b.lastPlayedAt)}` : ""}
        </Text>
      </View>
      {b.isOnline && !offline ? <View style={styles.onlineDot} /> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: c.bg,
  },
  flex1: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  backTouch: {
    marginLeft: -4,
  },
  headerTitle: {
    color: c.text,
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  saveBtn: {
    backgroundColor: c.accent,
    paddingHorizontal: 22,
    paddingVertical: 8,
    borderRadius: AppTheme.radius.pill,
    minWidth: 70,
    alignItems: "center",
  },
  saveBtnText: {
    color: c.onAccent,
    fontSize: 14,
    fontWeight: "800",
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  card: {
    backgroundColor: c.surface,
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: c.border,
  },
  inputGroup: {
    gap: 8,
  },
  inputLabel: {
    color: c.textMuted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  counter: {
    color: c.textFaint,
    fontSize: 11,
    fontWeight: "700",
  },
  // A clear box (not the card's colour), so it reads as a field to fill in.
  nameField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: c.surfaceAlt,
    borderRadius: 14,
    borderWidth: 1.5,
    height: 52,
    paddingHorizontal: 14,
  },
  textInput: {
    flex: 1,
    height: "100%",
    color: c.text,
    fontSize: 16,
    fontWeight: "600",
  },
  nameHint: {
    color: c.textMuted,
    fontSize: 12,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.surfaceAlt,
    marginVertical: 16,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rowLabel: {
    color: c.text,
    fontSize: 15,
    fontWeight: "500",
  },
  stepsVal: {
    color: c.text,
    fontSize: 15,
    fontWeight: "700",
  },
  boardValue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexShrink: 1,
    marginLeft: 12,
  },
  changeText: {
    color: c.accentText,
    fontSize: 13,
    fontWeight: "700",
  },
  offlineNote: {
    color: c.warning,
    fontSize: 12,
    marginTop: 10,
  },
  difficultyHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  difficultyHint: {
    color: c.textFaint,
    fontSize: 12,
  },
  pickTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: "800",
  },
  pickHint: {
    color: c.textMuted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 14,
    textAlign: "left",
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: c.surfaceAlt,
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 6,
  },
  searchInput: {
    flex: 1,
    color: c.text,
    fontSize: 15,
  },
  pickSection: {
    color: c.textMuted,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginTop: 14,
    marginBottom: 2,
  },
  pickMore: {
    color: c.textFaint,
    fontSize: 12,
    textAlign: "center",
    marginTop: 10,
  },
  boardPlace: {
    color: c.text,
    fontSize: 12,
    marginTop: 1,
  },
  pickLoading: {
    paddingVertical: 24,
    alignItems: "center",
  },
  pickEmpty: {
    alignItems: "center",
    paddingVertical: 12,
  },
  boardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  boardIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: c.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  boardName: {
    color: c.text,
    fontSize: 15,
    fontWeight: "700",
  },
  boardMeta: {
    color: c.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
  },
  boardBadge: {
    flexShrink: 1,
    backgroundColor: c.surfaceAlt,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  boardBadgeText: {
    color: c.textMuted,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  leaderboardPill: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: AppTheme.radius.pill,
    borderWidth: 1,
  },
  pillOn: {
    borderColor: c.accent,
    backgroundColor: c.accentSoft,
  },
  pillOff: {
    borderColor: c.border,
    backgroundColor: "transparent",
  },
  leaderboardText: {
    fontSize: 12,
    fontWeight: "700",
  },
  textOn: {
    color: c.accentText,
  },
  textOff: {
    color: c.textMuted,
  },
  canvasCard: {
    paddingTop: 18,
    minHeight: 440,
  },
  canvasTitle: {
    color: c.textFaint,
    fontSize: 13,
    textAlign: "center",
    marginBottom: 14,
    fontWeight: "500",
  },
  canvasLoading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 12,
    minHeight: 300,
  },
  loadingText: {
    color: c.textFaint,
    fontSize: 13,
    textAlign: "center",
  },
  boardWrapper: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});