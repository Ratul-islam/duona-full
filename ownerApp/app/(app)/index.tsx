import React, { useCallback, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "../../src/auth/auth.store";
import { isAuthRejection } from "../../src/api/client";
import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { IDevice, IModuleStatus, isSuccess } from "../../src/masterDevice/msterDevice.types";
import { applyModuleStatus, moduleLink } from "../../src/ui/board/moduleLink";
import { useWebSocket } from "../../hooks/ws/useWebSocket";
import { getErrorMessage } from "@/src/ui/auth/error";
import { AppText, Button, Card, ErrorState, Screen, Skeleton } from "@/src/ui/kit";
import { radius } from "@/src/ui/theme/colors";
import { fonts } from "@/src/ui/theme/fonts";
import { useTheme } from "@/src/ui/theme/theme";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

const SYNC_LABEL: Record<string, string> = {
  NOT_CONFIGURED: "Not synced",
  PENDING_SYNC: "Syncing",
  SYNCED: "In sync",
  SYNC_FAILED: "Sync failed",
};

const CAN_FLASH = Platform.OS === "android";

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function lastSeen(iso?: string) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const minutes = Math.round((Date.now() - d.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Why a board needs the owner, or null when it's fine. */
function problemOf(d: IDevice): string | null {
  if (!d.isOnline) {
    const seen = lastSeen(d.lastSeenAt);
    return seen ? `Offline since ${seen}` : "Offline";
  }
  const down = (d.modules ?? []).filter((m) => m.isOnline === false);
  if (down.length === 1) return `Peg board ${down[0].index} is offline`;
  if (down.length > 1) return `${down.length} peg boards are offline`;
  if (d.syncStatus === "SYNC_FAILED") return "Layout didn't reach the arena";
  if (d.holeCount === 0) return "No holes mapped yet";
  return null;
}

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const user = useAuthStore((state) => state.user);

  const [devices, setDevices] = useState<IDevice[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchDevices = async () => {
    try {
      setLoadError(null);
      const response = await masterDeviceService.getAllDevices();
      setDevices(isSuccess(response) && response.data?.devices ? response.data.devices : []);
    } catch (error) {
      // A rejected sign-in already sends the user to the login screen.
      if (isAuthRejection(error)) return;
      setLoadError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  // Reload whenever home comes back into view, e.g. after setting up a new board.
  useFocusEffect(
    useCallback(() => {
      fetchDevices();
    }, [])
  );

  // Live online/offline and sync status from the boards, and newly registered boards.
  const upsertDevice = useCallback((device: IDevice) => {
    setDevices((prev) => {
      const index = prev.findIndex((d) => d.macAddress === device.macAddress);
      if (index === -1) return [device, ...prev];
      const next = [...prev];
      next[index] = { ...prev[index], ...device };
      return next;
    });
  }, []);
  useWebSocket("device_update", (payload) => payload?.data && upsertDevice(payload.data));
  // An arena reset with its button leaves the account.
  useWebSocket("device_removed", (payload) => {
    const mac = String(payload?.deviceId ?? "").toUpperCase();
    if (mac) setDevices((prev) => prev.filter((d) => d.macAddress.toUpperCase() !== mac));
  });
  // Modules (slave boards) starting or stopping answering their board.
  useWebSocket("module_status", (payload) => {
    const mac = String(payload?.deviceId ?? "").toUpperCase();
    const list: IModuleStatus[] = Array.isArray(payload?.data?.modules) ? payload.data.modules : [];
    if (!mac || !list.length) return;
    setDevices((prev) =>
      prev.map((d) => {
        if (d.macAddress.toUpperCase() !== mac) return d;
        // Modules the list didn't have yet (just paired) are added from the update.
        const known = new Set((d.modules ?? []).map((m) => m.hardwareId));
        const merged = applyModuleStatus(d.modules ?? [], list).map((m) => ({ ...m, isOnline: m.isOnline ?? null }));
        return { ...d, modules: [...merged, ...list.filter((m) => !known.has(m.hardwareId))].sort((a, b) => a.index - b.index) };
      })
    );
  });

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await fetchDevices();
    setIsRefreshing(false);
  }, []);

  const retry = () => {
    setIsLoading(true);
    fetchDevices();
  };

  const summary = useMemo(() => {
    const online = devices.filter((d) => d.isOnline).length;
    const holes = devices.reduce((sum, d) => sum + (d.holeCount ?? 0), 0);
    const problems = devices.map((d) => ({ device: d, problem: problemOf(d) })).filter((p) => p.problem);
    return { online, holes, problems };
  }, [devices]);

  const openBoard = (d: IDevice) =>
    router.push({
      pathname: "/(app)/manage-device",
      params: { id: d.macAddress, name: d.name, status: d.isOnline ? "Online" : "Offline" },
    });
  const addBoard = () => router.push("/(app)/add-device");
  const flash = () => router.push("/(app)/usb-flash");
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const hasBoards = devices.length > 0;

  const header = (
    <View>
      <View style={s.topRow}>
        <View style={s.flex}>
          <AppText variant="label" tone="muted">
            {firstName ? `${greeting()}, ${firstName}` : greeting()}
          </AppText>
          <AppText variant="display">Your arena</AppText>
        </View>
        <Pressable
          onPress={() => router.push("/(app)/settings")}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          style={[s.avatar, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}
        >
          <AppText variant="title" tone="accent">
            {(firstName || user?.email || "?").charAt(0).toUpperCase()}
          </AppText>
          <View style={[s.avatarBadge, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Ionicons name="settings" size={11} color={colors.text} />
          </View>
        </Pressable>
      </View>

      {isLoading ? (
        <Card style={s.heroSkeleton}>
          <Skeleton width="45%" height={44} />
          <Skeleton width="70%" height={14} style={s.gapTop} />
        </Card>
      ) : loadError && !hasBoards ? null : hasBoards ? (
        <Hero online={summary.online} total={devices.length} holes={summary.holes} problems={summary.problems.length} />
      ) : (
        <GetStarted onAdd={addBoard} onFlash={flash} />
      )}

      {hasBoards ? (
        <>
          <View style={s.actions}>
            <Action icon="add-circle" label="Add arena" onPress={addBoard} primary />
            {CAN_FLASH ? <Action icon="flash" label="Flash USB" onPress={flash} /> : null}
            <Action icon="settings" label="Settings" onPress={() => router.push("/(app)/settings")} />
          </View>

          {summary.problems.length ? (
            <>
              <SectionTitle title="Needs attention" count={summary.problems.length} danger />
              <Card padded={false} style={s.group}>
                {summary.problems.map(({ device, problem }, i) => (
                  <Pressable
                    key={device.macAddress}
                    onPress={() => openBoard(device)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      s.attention,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                      pressed && { backgroundColor: colors.surfaceAlt },
                    ]}
                  >
                    <View style={[s.attentionIcon, { backgroundColor: colors.warningSoft }]}>
                      <Ionicons name={device.isOnline ? "alert-circle" : "cloud-offline"} size={18} color={colors.warning} />
                    </View>
                    <View style={s.flex}>
                      <AppText variant="bodyStrong" numberOfLines={1}>
                        {device.name}
                      </AppText>
                      <AppText variant="caption" tone="muted">
                        {problem}
                      </AppText>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                  </Pressable>
                ))}
              </Card>
            </>
          ) : null}

          <SectionTitle title="Your arenas" count={devices.length} />
        </>
      ) : null}
    </View>
  );

  return (
    <Screen>
      <FlatList
        data={isLoading || (loadError && !hasBoards) ? [] : devices}
        keyExtractor={(item) => item.macAddress}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={s.list}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />
        }
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View style={s.gap} />}
        renderItem={({ item }) => <BoardCard device={item} onPress={() => openBoard(item)} />}
        ListEmptyComponent={
          loadError && !isLoading ? <ErrorState title="Couldn't load your arenas" message={loadError} onRetry={retry} /> : null
        }
      />
    </Screen>
  );
}

function Hero({ online, total, holes, problems }: { online: number; total: number; holes: number; problems: number }) {
  const { colors } = useTheme();
  const status =
    problems === 0 ? "Everything's running" : problems === 1 ? "1 arena needs attention" : `${problems} arenas need attention`;
  return (
    <View style={s.heroWrap}>
      <LinearGradient colors={[colors.accent, "#4C9A00"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
        <Ionicons name="grid" size={150} color="rgba(0,0,0,0.08)" style={s.heroIcon} />
        <View style={s.heroStats}>
          <View>
            <AppText style={s.heroNumber} tone="onAccent">
              {online}
              <AppText style={s.heroOf} tone="onAccent">
                /{total}
              </AppText>
            </AppText>
            <AppText variant="overline" tone="onAccent" style={s.heroLabel}>
              Arenas online
            </AppText>
          </View>
          <View style={s.heroDivider} />
          <View>
            <AppText style={s.heroNumber} tone="onAccent">
              {holes}
            </AppText>
            <AppText variant="overline" tone="onAccent" style={s.heroLabel}>
              Active holes
            </AppText>
          </View>
        </View>
        <View style={s.heroStatus}>
          <Ionicons name={problems === 0 ? "checkmark-circle" : "alert-circle"} size={16} color="#FFFFFF" />
          <AppText variant="label" style={s.heroStatusText}>
            {status}
          </AppText>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A new owner: what to do, in order. */
function GetStarted({ onAdd, onFlash }: { onAdd: () => void; onFlash: () => void }) {
  const { colors } = useTheme();
  const steps: { icon: IconName; title: string; text: string }[] = [
    ...(CAN_FLASH
      ? [{ icon: "flash" as const, title: "Flash the firmware", text: "Plug a new arena into this phone with a USB cable." }]
      : []),
    { icon: "bluetooth", title: "Set up the arena", text: "Power it on and connect it to your Wi-Fi over Bluetooth." },
    { icon: "extension-puzzle", title: "Pair its peg boards", text: "Then map the holes, and players can scan and play." },
  ];
  return (
    <Card style={s.start}>
      <View style={[s.startBadge, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name="rocket" size={26} color={colors.accentText} />
      </View>
      <AppText variant="title">Set up your first arena</AppText>
      <AppText tone="muted" style={s.startIntro}>
        A few minutes and your arena is ready for players.
      </AppText>
      <View style={s.steps}>
        {steps.map((st, i) => (
          <View key={st.title} style={s.step}>
            <View style={[s.stepNumber, { backgroundColor: colors.accent }]}>
              <AppText style={s.stepNumberText} tone="onAccent">
                {i + 1}
              </AppText>
            </View>
            <View style={s.flex}>
              <AppText variant="bodyStrong">{st.title}</AppText>
              <AppText variant="caption" tone="muted">
                {st.text}
              </AppText>
            </View>
            <Ionicons name={st.icon} size={18} color={colors.textFaint} />
          </View>
        ))}
      </View>
      <Button title="Add an arena" icon="add-circle" onPress={onAdd} />
      {CAN_FLASH ? <Button title="Flash over USB first" icon="flash" variant="secondary" onPress={onFlash} style={s.gapTop} /> : null}
    </Card>
  );
}

function SectionTitle({ title, count, danger }: { title: string; count: number; danger?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={s.sectionRow}>
      <AppText variant="title">{title}</AppText>
      <View style={[s.count, { backgroundColor: danger ? colors.warningSoft : colors.surfaceAlt }]}>
        <AppText variant="label" style={{ color: danger ? colors.warning : colors.textMuted }}>
          {count}
        </AppText>
      </View>
    </View>
  );
}

function Action({ icon, label, onPress, primary }: { icon: IconName; label: string; onPress: () => void; primary?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.action, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
    >
      <View style={[s.actionIcon, { backgroundColor: primary ? colors.accent : colors.accentSoft }]}>
        <Ionicons name={icon} size={22} color={primary ? colors.onAccent : colors.accentText} />
      </View>
      <AppText variant="label" align="center" numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** The board's state in one word, for the badge in the corner of its card. */
function badgeOf(d: IDevice, colors: ReturnType<typeof useTheme>["colors"]) {
  if (!d.isOnline) return { label: "Offline", fg: colors.textMuted, bg: colors.surfaceAlt, dot: colors.textFaint };
  if (d.isPairingMode) return { label: "Pairing", fg: colors.accentText, bg: colors.accentSoft, dot: colors.accent };
  if (d.syncStatus === "PENDING_SYNC") return { label: "Syncing", fg: colors.warning, bg: colors.warningSoft, dot: colors.warning };
  return { label: "Online", fg: colors.accentText, bg: colors.accentSoft, dot: colors.accent };
}

function BoardCard({ device, onPress }: { device: IDevice; onPress: () => void }) {
  const { colors } = useTheme();
  const online = device.isOnline;
  const syncFailed = device.syncStatus === "SYNC_FAILED";
  const problem = problemOf(device);
  const badge = badgeOf(device, colors);
  const seen = online ? null : lastSeen(device.lastSeenAt);
  const layoutColor = syncFailed
    ? colors.danger
    : device.syncStatus === "SYNCED"
      ? colors.accent
      : device.syncStatus === "PENDING_SYNC"
        ? colors.warning
        : colors.textFaint;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${device.name}, ${badge.label}${problem ? `, ${problem}` : ""}`}
      style={({ pressed }) => [s.board, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
    >
      {/* A strip down the left edge in the board's state colour: readable at a glance in a long list. */}
      <View style={[s.boardEdge, { backgroundColor: problem ? colors.warning : online ? colors.accent : colors.borderStrong }]} />

      <View style={s.boardTop}>
        <View style={[s.boardIcon, { backgroundColor: online ? colors.accentSoft : colors.surfaceAlt }]}>
          <Ionicons name="hardware-chip" size={22} color={online ? colors.accentText : colors.textMuted} />
          <View style={[s.boardIconDot, { backgroundColor: badge.dot, borderColor: colors.surface }]} />
        </View>
        <View style={s.flex}>
          <AppText variant="heading" numberOfLines={1}>
            {device.name}
          </AppText>
          {/* Where it is, when the owner has said (no MAC address here: it's on the arena's own page). */}
          {device.gym || device.city ? (
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {[device.gym, device.city].filter(Boolean).join(" · ")}
            </AppText>
          ) : null}
        </View>
        <View style={[s.pill, { backgroundColor: badge.bg }]}>
          <View style={[s.dot, { backgroundColor: badge.dot }]} />
          <AppText variant="label" style={{ color: badge.fg }}>
            {badge.label}
          </AppText>
        </View>
      </View>

      <BoardLinks device={device} />

      <View style={[s.boardStats, { backgroundColor: colors.surfaceAlt }]}>
        <View style={s.statCell}>
          <AppText style={[s.statNumber, { color: colors.text }]}>{device.holeCount ?? 0}</AppText>
          <AppText variant="caption" tone="faint">
            {device.holeCount === 1 ? "Hole" : "Holes"}
          </AppText>
        </View>
        <View style={[s.statDivider, { backgroundColor: colors.border }]} />
        <View style={s.statCell}>
          <View style={s.statValueRow}>
            <View style={[s.dot, { backgroundColor: layoutColor }]} />
            <AppText variant="label" numberOfLines={1} style={{ color: syncFailed ? colors.danger : colors.text }}>
              {SYNC_LABEL[device.syncStatus] ?? device.syncStatus}
            </AppText>
          </View>
          <AppText variant="caption" tone="faint">
            Layout
          </AppText>
        </View>
        <View style={[s.statDivider, { backgroundColor: colors.border }]} />
        <View style={s.statCell}>
          <View style={s.statValueRow}>
            <AppText variant="label" numberOfLines={1}>
              {device.firmwareVersion ? `v${device.firmwareVersion}` : "–"}
            </AppText>
          </View>
          <AppText variant="caption" tone="faint">
            Firmware
          </AppText>
        </View>
      </View>

      <View style={s.boardFooter}>
        {problem ? (
          <>
            <Ionicons name={online ? "alert-circle" : "cloud-offline"} size={15} color={colors.warning} />
            <AppText variant="caption" style={[s.flex, { color: colors.warning }]} numberOfLines={1}>
              {problem}
            </AppText>
          </>
        ) : (
          <>
            <Ionicons name="checkmark-circle" size={15} color={colors.accentText} />
            <AppText variant="caption" style={[s.flex, { color: colors.accentText }]} numberOfLines={1}>
              {seen ? `Last seen ${seen}` : "Ready for players"}
            </AppText>
          </>
        )}
        <AppText variant="label" tone="muted">
          Manage
        </AppText>
        <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}

/**
 * The board's main board and each of its modules (slave boards), online or offline, as chips. A module shows
 * grey while its board is online but doesn't report its modules yet (older board firmware).
 */
function BoardLinks({ device }: { device: IDevice }) {
  const { colors } = useTheme();
  const modules = device.modules ?? [];
  const chip = (key: string, label: string, state: "online" | "offline" | "unknown", inactive?: boolean) => {
    const fg = state === "online" ? colors.accentText : state === "offline" ? colors.danger : colors.textMuted;
    const bg = state === "online" ? colors.accentSoft : state === "offline" ? colors.dangerSoft : colors.surfaceAlt;
    const dot = state === "online" ? colors.accent : state === "offline" ? colors.danger : colors.textFaint;
    return (
      <View key={key} style={[s.linkChip, { backgroundColor: bg }, inactive && s.linkInactive]}>
        <View style={[s.dot, { backgroundColor: dot }]} />
        <AppText variant="caption" style={{ color: fg, fontFamily: fonts.bold }}>
          {label}
        </AppText>
      </View>
    );
  };
  const summary = modules.length
    ? modules.map((m) => `peg board ${m.index} ${moduleLink(m, device.isOnline)}`).join(", ")
    : "no panels";
  return (
    <View style={s.links} accessible accessibilityLabel={`Arena ${device.isOnline ? "online" : "offline"}, ${summary}`}>
      {chip("main", `Arena · ${device.isOnline ? "Online" : "Offline"}`, device.isOnline ? "online" : "offline")}
      {modules.map((m) => chip(m.hardwareId, `P${m.index}`, moduleLink(m, device.isOnline), !m.isActive))}
      {!modules.length ? (
        <AppText variant="caption" tone="faint">
          No peg boards yet
        </AppText>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingLeft: 18, paddingRight: 14, paddingBottom: 12 },
  linkChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  linkInactive: { opacity: 0.5 },
  pressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  list: { paddingBottom: 40, flexGrow: 1 },
  gap: { height: 12 },
  gapTop: { marginTop: 10 },

  topRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 16, paddingBottom: 18 },
  avatar: { width: 50, height: 50, borderRadius: 25, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  avatarBadge: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  heroSkeleton: { minHeight: 168, justifyContent: "center" },
  heroWrap: { borderRadius: 26, overflow: "hidden" },
  hero: { padding: 22, minHeight: 168 },
  heroIcon: { position: "absolute", right: -24, top: -18, transform: [{ rotate: "-15deg" }] },
  heroStats: { flexDirection: "row", alignItems: "flex-end", gap: 22 },
  heroNumber: { fontFamily: fonts.display, fontSize: 56, lineHeight: 58 },
  heroOf: { fontFamily: fonts.display, fontSize: 30, opacity: 0.6 },
  heroLabel: { opacity: 0.75 },
  heroDivider: { width: 1, alignSelf: "stretch", marginVertical: 6, backgroundColor: "rgba(0,0,0,0.15)" },
  heroStatus: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: "#0A0A0A",
  },
  heroStatusText: { color: "#FFFFFF" },

  actions: { flexDirection: "row", gap: 12, marginTop: 14 },
  action: { flex: 1, alignItems: "center", gap: 8, paddingVertical: 16, paddingHorizontal: 6, borderRadius: 20, borderWidth: 1 },
  actionIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },

  sectionRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 26, marginBottom: 12 },
  count: { minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },

  group: { overflow: "hidden" },
  attention: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  attentionIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },

  start: { padding: 22, borderRadius: 26 },
  startBadge: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", marginBottom: 14 },
  startIntro: { marginTop: 4 },
  steps: { gap: 16, marginTop: 20, marginBottom: 22 },
  step: { flexDirection: "row", alignItems: "center", gap: 14 },
  stepNumber: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  stepNumberText: { fontFamily: fonts.display, fontSize: 18, lineHeight: 22 },

  board: { borderRadius: 22, borderWidth: 1, overflow: "hidden" },
  boardEdge: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  boardTop: { flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 18, paddingRight: 14, paddingTop: 16, paddingBottom: 14 },
  boardIcon: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  boardIconDot: { position: "absolute", right: -2, top: -2, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  dot: { width: 7, height: 7, borderRadius: 4 },
  boardStats: { flexDirection: "row", alignItems: "center", marginLeft: 18, marginRight: 14, borderRadius: 14, paddingVertical: 10 },
  statCell: { flex: 1, alignItems: "center", gap: 2, paddingHorizontal: 4 },
  statValueRow: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 26 },
  statNumber: { fontFamily: fonts.display, fontSize: 24, lineHeight: 26 },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch", marginVertical: 4 },
  boardFooter: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 18, paddingRight: 12, paddingVertical: 12 },
});
