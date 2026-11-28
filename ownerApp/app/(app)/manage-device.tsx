import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { Easing, FadeInDown } from "react-native-reanimated";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { CancelledByOwner } from "../../src/masterDevice/gameGuard";
import { SelfTestSheet, type SelfTestState } from "../../src/ui/board/SelfTestSheet";
import { FirmwareCard } from "../../src/ui/board/FirmwareCard";
import { matchPreset } from "../../src/ui/board/presets";
import { BoardMap } from "../../src/ui/board/BoardMap";
import { applyModuleStatus, MODULE_LINK_LABEL, moduleLink, type ModuleLink } from "../../src/ui/board/moduleLink";
import { IDevice, IModule, IModuleStatus, isSuccess } from "../../src/masterDevice/msterDevice.types";
import { getErrorMessage } from "../../src/ui/auth/error";
import { isAuthRejection } from "../../src/api/client";
import { showAlert } from "../../src/ui/app/appAlert";
import { haptics } from "../../src/ui/haptics";
import { useWebSocket } from "../../hooks/ws/useWebSocket";
import { useReduceMotion } from "../../src/settings/appSettings";
import { useTheme } from "@/src/ui/theme/theme";
import { radius } from "@/src/ui/theme/colors";
import { fonts } from "@/src/ui/theme/fonts";
import {
  AppBar,
  AppBarMenu,
  AppText,
  Button,
  Card,
  ErrorState,
  Menu,
  Screen,
  SkeletonList,
  StateView,
  TextField,
} from "@/src/ui/kit";

const IOS = Platform.OS === "ios";

const SYNC_LABEL: Record<string, string> = {
  NOT_CONFIGURED: "Not synced yet",
  PENDING_SYNC: "Syncing…",
  SYNCED: "In sync",
  SYNC_FAILED: "Sync failed",
};

function formatLastSeen(iso?: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type IconName = React.ComponentProps<typeof Ionicons>["name"];

/** Strong ease-out for things arriving on screen. */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * The page's sections arriving one after another: a short fade up, on the UI thread. Played when they first
 * appear (not on refresh: their keys don't change). None with reduce motion on.
 */
function useEntrance() {
  const reduce = useReduceMotion();
  return (order: number) =>
    reduce
      ? undefined
      : FadeInDown.duration(320)
          .delay(Math.min(order, 8) * 55)
          .easing(EASE_OUT)
          .withInitialValues({ opacity: 0, transform: [{ translateY: 14 }] });
}

/** The board's self-test takes ~3 s; its report should be here well within this. */
const SELF_TEST_REPLY_MS = 20_000;

export default function ManageDeviceScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  // 'id' is the board's MAC address, passed from the dashboard (name/status are shown until it loads).
  const {
    id: macAddress,
    name: initialName,
    status: initialStatus,
    update,
  } = useLocalSearchParams<{
    id: string;
    name: string;
    status: string;
    /** "all": opened from the firmware prompt; install every update straight away. */
    update?: string;
  }>();

  const [device, setDevice] = useState<IDevice | null>(null);
  const [modules, setModules] = useState<IModule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // The board details dialog: name and where it is (players see these when they search for boards).
  const [renameOpen, setRenameOpen] = useState(false);
  const [draft, setDraft] = useState({ name: "", gym: "", city: "", country: "" });
  const [renameError, setRenameError] = useState<string | null>(null);
  const editDraft = (key: keyof typeof draft) => (text: string) => setDraft((d) => ({ ...d, [key]: text }));

  const name = device?.name ?? initialName;
  const isOnline = device ? device.isOnline : initialStatus === "Online";

  // Live board status (online/offline, sync result, hole count) and module switches from the hardware.
  useWebSocket("device_update", (payload: any) => {
    if (payload?.data?.macAddress === macAddress) setDevice((prev) => ({ ...(prev ?? payload.data), ...payload.data }));
  });
  // The self-test report.
  const [selfTest, setSelfTest] = useState<SelfTestState | null>(null);
  const selfTestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (selfTestTimer.current) clearTimeout(selfTestTimer.current);
  }, []);
  useWebSocket("self_test_result", (payload: any) => {
    if (String(payload?.deviceId ?? "").toUpperCase() !== String(macAddress).toUpperCase()) return;
    if (selfTestTimer.current) clearTimeout(selfTestTimer.current);
    const modules = Array.isArray(payload?.data?.modules) ? payload.data.modules : [];
    setSelfTest((cur) => (cur ? { phase: "done", modules } : cur));
    haptics.success();
  });

  // The board declined a sync because a game is running (not a failure - see mqtt.handler.ts).
  useWebSocket("sync_busy", (payload: any) => {
    if (payload?.deviceId !== macAddress) return;
    showAlert("Sync not applied", payload?.data?.message ?? "The arena is busy with a game. Sync it again once the game ends.");
  });

  // The arena was reset with its button: it's no longer on this account.
  useWebSocket("device_removed", (payload: any) => {
    if (String(payload?.deviceId ?? "").toUpperCase() !== String(macAddress).toUpperCase()) return;
    showAlert(
      "Arena reset",
      "Its reset button was held, so it forgot its owner and Wi-Fi and left your account. Set it up again over Bluetooth to add it back.",
      [{ text: "OK", onPress: () => router.dismissTo("/(app)") }]
    );
  });

  // Which modules answer the board (the board reports it when one stops or starts answering).
  useWebSocket("module_status", (payload: any) => {
    if (String(payload?.deviceId ?? "").toUpperCase() !== String(macAddress).toUpperCase()) return;
    const list: IModuleStatus[] = Array.isArray(payload?.data?.modules) ? payload.data.modules : [];
    setModules((prev) => applyModuleStatus(prev, list));
  });

  useWebSocket("module_state_changed", (payload: any) => {
    if (payload.deviceId !== macAddress) return;
    setModules((prev) =>
      prev.map((m) => (m.hardwareId === payload.data.hardwareId ? { ...m, isActive: payload.data.isActive } : m))
    );
  });

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const [deviceRes, modulesRes] = await Promise.all([
        masterDeviceService.getDevice(macAddress),
        masterDeviceService.getDeviceModules(macAddress),
      ]);
      if (isSuccess(deviceRes) && deviceRes.data) setDevice(deviceRes.data);
      setModules(isSuccess(modulesRes) && modulesRes.data ? modulesRes.data : []);
    } catch (error: any) {
      if (error?.response?.status === 404) {
        showAlert("Arena not found", "This arena is no longer on your account.", [{ text: "OK", onPress: () => router.back() }]);
      } else if (!isAuthRejection(error)) {
        // Otherwise a failed load would look like a board with no modules.
        setLoadError(getErrorMessage(error));
      }
    } finally {
      setIsLoading(false);
    }
  }, [macAddress, router]);

  // Reload whenever the screen comes back into view (e.g. after mapping holes or adding a module).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  }, [load]);

  /** Runs one board action at a time, showing the server's message if it fails. */
  const runAction = async (key: string, action: () => Promise<unknown>, failureTitle: string) => {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await action();
    } catch (error) {
      // The owner chose not to end a player's game: nothing to report.
      if (!(error instanceof CancelledByOwner)) showAlert(failureTitle, getErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleModule = async (hardwareId: string, currentValue: boolean) => {
    haptics.selection();
    // Optimistic UI update for immediate feedback
    setModules((prev) => prev.map((m) => (m.hardwareId === hardwareId ? { ...m, isActive: !currentValue } : m)));

    try {
      await masterDeviceService.toggleModuleState(macAddress, hardwareId, { isActive: !currentValue });
      // The board's hole count changes with its active modules.
      const refreshed = await masterDeviceService.getDevice(macAddress);
      if (isSuccess(refreshed) && refreshed.data) setDevice(refreshed.data);
    } catch (error) {
      if (!(error instanceof CancelledByOwner)) showAlert("Couldn't switch peg board", getErrorMessage(error));
      setModules((prev) => prev.map((m) => (m.hardwareId === hardwareId ? { ...m, isActive: currentValue } : m)));
    }
  };

  const openRename = () => {
    setDraft({ name: name ?? "", gym: device?.gym ?? "", city: device?.city ?? "", country: device?.country ?? "" });
    setRenameError(null);
    setRenameOpen(true);
  };

  const saveDetails = async () => {
    if (!draft.name.trim() || busyAction) return;
    setRenameError(null);
    setBusyAction("rename");
    try {
      const res = await masterDeviceService.updateBoardInfo(macAddress, {
        name: draft.name.trim(),
        gym: draft.gym.trim(),
        city: draft.city.trim(),
        country: draft.country.trim(),
      });
      if (isSuccess(res) && res.data) setDevice(res.data);
      setRenameOpen(false);
    } catch (error) {
      setRenameError(getErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  /** Whether players can find this board in the board search (to make routes for it). */
  const setListed = (isListed: boolean) =>
    runAction(
      "listed",
      async () => {
        setDevice((prev) => (prev ? { ...prev, isListed } : prev));
        try {
          const res = await masterDeviceService.updateBoardInfo(macAddress, { isListed });
          if (isSuccess(res) && res.data) setDevice(res.data);
        } catch (error) {
          setDevice((prev) => (prev ? { ...prev, isListed: !isListed } : prev));
          throw error;
        }
      },
      "Couldn't change that"
    );

  const syncBoard = () =>
    runAction(
      "sync",
      async () => {
        await masterDeviceService.syncLayout(macAddress);
        setDevice((prev) => (prev ? { ...prev, syncStatus: "PENDING_SYNC" } : prev));
      },
      "Couldn't sync arena"
    );

  const testAllModules = () =>
    runAction(
      "testAll",
      async () => {
        await masterDeviceService.troubleshootAll(macAddress);
        setSelfTest({ phase: "running" });
        if (selfTestTimer.current) clearTimeout(selfTestTimer.current);
        selfTestTimer.current = setTimeout(() => {
          setSelfTest((cur) =>
            cur?.phase === "running"
              ? { phase: "failed", error: "The arena didn't send its report. Check that it's online and try again." }
              : cur
          );
        }, SELF_TEST_REPLY_MS);
      },
      "Couldn't start the self-test"
    );

  const closeSelfTest = () => {
    if (selfTestTimer.current) clearTimeout(selfTestTimer.current);
    setSelfTest(null);
  };

  const confirmRemoveBoard = () => {
    showAlert(
      "Remove this arena?",
      "It will disappear from your account along with its peg boards and hole maps. Any game running on it ends.\n\nThe arena erases its settings (Wi-Fi, owner, peg boards) and restarts into setup mode, so it can be added again over Bluetooth. If it's offline, it does this the next time it's switched on. Its peg boards will need pairing again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            runAction(
              "removeBoard",
              async () => {
                await masterDeviceService.removeDevice(macAddress);
                router.dismissTo("/(app)");
              },
              "Couldn't remove arena"
            ),
        },
      ]
    );
  };

  const confirmRemoveModule = (mod: IModule) => {
    showAlert(
      `Remove peg board ${mod.index}?`,
      "Its hole map is deleted too. Routes made for this arena may no longer line up with its holes.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            runAction(
              `remove-${mod.hardwareId}`,
              async () => {
                await masterDeviceService.removeModule(macAddress, mod.hardwareId);
                await load();
              },
              "Couldn't remove peg board"
            ),
        },
      ]
    );
  };

  const openQr = () => router.push({ pathname: "/(app)/board-qr", params: { id: macAddress, name: name ?? "" } });

  const onBoardMenu = (id: string) => {
    if (id === "qr") openQr();
    else if (id === "rename") openRename();
    else if (id === "sync") syncBoard();
    else if (id === "arrange") openArrange();
    else if (id === "testAll") testAllModules();
    else if (id === "remove") confirmRemoveBoard();
  };

  const onModuleMenu = (mod: IModule, id: string) => {
    if (id === "map") router.push({ pathname: "/(app)/edit-layout", params: { macAddress, hardwareId: mod.hardwareId } });
    else if (id === "test")
      router.push({
        pathname: "/(app)/troubleshoot",
        params: { macAddress, hardwareId: mod.hardwareId, moduleIndex: String(mod.index) },
      });
    else if (id === "remove") confirmRemoveModule(mod);
  };

  const openArrange = () => router.push({ pathname: "/(app)/arrange-board", params: { macAddress } });

  const addModule = () => router.push({ pathname: "/(app)/add-module", params: { macAddress } });

  const lastSeen = formatLastSeen(device?.lastSeenAt);
  const syncStatus = device?.syncStatus ?? "NOT_CONFIGURED";
  const busy = busyAction !== null;
  const links = modules.map((m) => moduleLink(m, isOnline));
  const modulesOnline = links.filter((l) => l === "online").length;
  const linksKnown = links.some((l) => l !== "unknown");
  const mappedCount = modules.filter((m) => m.holePositions?.length).length;

  const enter = useEntrance();

  const appBar = (
    <AppBar
      onBack={() => router.back()}
      right={
        <AppBarMenu
          title={name}
          busy={busyAction === "removeBoard"}
          onSelect={onBoardMenu}
          items={[
            { id: "qr", title: "Player QR code", iosIcon: "qrcode" },
            { id: "rename", title: "Edit details", iosIcon: "pencil", disabled: busy },
            { id: "arrange", title: "Arrange peg boards", iosIcon: "rectangle.3.group", disabled: modules.length === 0 },
            { id: "sync", title: "Sync layout to arena", iosIcon: "arrow.triangle.2.circlepath", disabled: busy },
            { id: "testAll", title: "Test all peg boards", iosIcon: "waveform.path.ecg", disabled: busy || modules.length === 0 },
            { id: "remove", title: "Remove arena", iosIcon: "trash", destructive: true, disabled: busy },
          ]}
        />
      }
    />
  );

  const placeText = [device?.gym, [device?.city, device?.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const syncText = busyAction === "sync" ? "Syncing…" : SYNC_LABEL[syncStatus] ?? syncStatus;
  const modulesValue = !modules.length ? "0" : isOnline && linksKnown ? `${modulesOnline}/${modules.length}` : String(modules.length);

  return (
    <Screen
      scroll
      header={appBar}
      refreshControl={
        <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={colors.accentText} colors={[colors.accent]} />
      }
    >
      {/* The board: status, name, where it is, and its numbers. Green while it's online. */}
      <Animated.View entering={enter(0)} style={s.heroWrap}>
        <LinearGradient
          colors={isOnline ? [colors.accent, "#4C9A00"] : [colors.surfaceAlt, colors.surface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[s.hero, !isOnline && { borderWidth: 1, borderColor: colors.border }]}
        >
          <Ionicons name="grid" size={150} color={isOnline ? "rgba(0,0,0,0.08)" : colors.border} style={s.heroIcon} />

          <View style={s.heroPill} accessibilityLabel={`Arena ${isOnline ? "online" : "offline"}`}>
            <View style={[s.dot, { backgroundColor: isOnline ? colors.accent : colors.danger }]} />
            <AppText variant="label" style={s.heroPillText}>
              {isOnline ? "Online" : lastSeen ? `Offline · last seen ${lastSeen}` : "Offline"}
            </AppText>
          </View>

          <AppText variant="display" numberOfLines={2} tone={isOnline ? "onAccent" : "default"} style={s.heroName}>
            {name}
          </AppText>
          {placeText ? (
            <View style={s.placeRow}>
              <Ionicons name="location" size={14} color={isOnline ? colors.onAccent : colors.textMuted} />
              <AppText variant="label" numberOfLines={1} tone={isOnline ? "onAccent" : "muted"} style={[s.flex, isOnline && s.soft]}>
                {placeText}
              </AppText>
            </View>
          ) : (
            <Pressable onPress={openRename} accessibilityRole="button" hitSlop={8} style={s.placeRow}>
              <Ionicons name="add-circle" size={15} color={isOnline ? colors.onAccent : colors.accentText} />
              <AppText variant="label" tone={isOnline ? "onAccent" : "accent"} style={isOnline && s.underline}>
                Add the gym and city so players can find it
              </AppText>
            </Pressable>
          )}

          <View style={s.heroStats}>
            <HeroStat value={String(device?.holeCount ?? 0)} label="Holes" onAccent={isOnline} />
            <View style={[s.heroDivider, !isOnline && { backgroundColor: colors.border }]} />
            <HeroStat value={modulesValue} label={isOnline && linksKnown && modules.length ? "Peg boards online" : "Peg boards"} onAccent={isOnline} />
            <View style={[s.heroDivider, !isOnline && { backgroundColor: colors.border }]} />
            <HeroStat
              value={syncText}
              label="Layout"
              onAccent={isOnline}
              small
              danger={syncStatus === "SYNC_FAILED"}
            />
          </View>

        </LinearGradient>
      </Animated.View>

      {isOnline && modules.length > 0 && !linksKnown ? (
        <Animated.View entering={enter(1)}>
          <AppText variant="caption" tone="muted" style={s.note}>
            Update this arena&apos;s firmware to see whether each peg board is online.
          </AppText>
        </Animated.View>
      ) : null}

      {/* What owners do most */}
      <Animated.View entering={enter(1)} style={s.actions}>
        <ActionTile icon="qr-code" label="Player QR" onPress={openQr} primary />
        <ActionTile icon="create" label="Details" onPress={openRename} disabled={busy} />
        <ActionTile icon="sync" label="Sync" onPress={syncBoard} disabled={busy} busy={busyAction === "sync"} />
        <ActionTile
          icon="pulse"
          label="Test all"
          onPress={testAllModules}
          disabled={busy || modules.length === 0}
          busy={busyAction === "testAll"}
        />
      </Animated.View>

      {/* The board as it's mounted, and its modules */}
      <Animated.View entering={enter(2)}>
        <SectionTitle
          title={name || "Peg boards"}
          count={modules.length}
          right={
            modules.length && isOnline && linksKnown ? (
              <AppText variant="caption" tone={modulesOnline === modules.length ? "accent" : "danger"}>
                {modulesOnline === modules.length ? "All online" : `${modules.length - modulesOnline} offline`}
              </AppText>
            ) : null
          }
        />
      </Animated.View>

      {isLoading ? (
        <SkeletonList count={3} height={72} />
      ) : loadError ? (
        <ErrorState
          title="Couldn't load this arena"
          message={loadError}
          onRetry={() => {
            setIsLoading(true);
            load();
          }}
        />
      ) : modules.length === 0 ? (
        <Animated.View entering={enter(3)}>
          <Card>
            <StateView
              icon="extension-puzzle"
              title="No peg boards yet"
              message="Put the arena in pairing mode, then add the peg boards connected to it."
              actionLabel="Add obstacles"
              onAction={addModule}
            />
          </Card>
        </Animated.View>
      ) : (
        <>
          <Animated.View entering={enter(3)} style={s.modulesTop}>
            {mappedCount ? <BoardMap modules={modules} boardOnline={isOnline} onPress={openArrange} /> : null}
            <View style={s.moduleActions}>
              <Button
                title="Arrange"
                icon="move"
                variant="secondary"
                size="sm"
                onPress={openArrange}
                disabled={!mappedCount}
                style={s.flex}
                accessibilityLabel="Arrange peg boards on the arena"
              />
              <Button title="Add obstacles" icon="add" size="sm" onPress={addModule} style={s.flex} accessibilityLabel="Add obstacles" />
            </View>
          </Animated.View>

          <Animated.View entering={enter(4)}>
            <Card padded={false} style={s.group}>
              {modules.map((mod, i) => (
                <ModuleRow
                  key={mod.hardwareId}
                  module={mod}
                  link={links[i]}
                  first={i === 0}
                  busy={busyAction === `remove-${mod.hardwareId}`}
                  disabled={busy}
                  onMenu={(id) => onModuleMenu(mod, id)}
                  onToggle={() => handleToggleModule(mod.hardwareId, mod.isActive)}
                />
              ))}
            </Card>
          </Animated.View>
        </>
      )}

      {/* Firmware: what the board runs, the latest release, checking and installing updates */}
      <Animated.View entering={enter(5)}>
        <SectionTitle title="Firmware" />
        <FirmwareCard
          macAddress={macAddress}
          isOnline={isOnline}
          boardVersion={device?.firmwareVersion}
          modulesKey={modules.map((m) => m.hardwareId).join(",")}
          autoUpdateAll={update === "all"}
        />
      </Animated.View>

      {/* Players can find the board to make routes for it without having played on it. */}
      <Animated.View entering={enter(6)}>
        <SectionTitle title="Players" />
        <Card style={s.listedCard}>
          <View style={s.listedRow}>
            <View style={[s.listedIcon, { backgroundColor: device?.isListed === false ? colors.surfaceAlt : colors.accentSoft }]}>
              <Ionicons name={device?.isListed === false ? "eye-off" : "search"} size={18} color={device?.isListed === false ? colors.textMuted : colors.accentText} />
            </View>
            <View style={s.flex}>
              <AppText variant="bodyStrong">Players can find this arena</AppText>
              <AppText variant="caption" tone="muted">
                {device?.isListed === false
                  ? "Hidden: only players who've played on it can make routes for it."
                  : "Players can search for it by name, gym or city and make routes for it anywhere."}
              </AppText>
            </View>
            <Switch
              value={device?.isListed !== false}
              onValueChange={setListed}
              disabled={!device || busyAction === "listed"}
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              thumbColor={Platform.OS === "android" ? "#FFFFFF" : undefined}
              ios_backgroundColor={colors.borderStrong}
              accessibilityLabel="Players can find this arena"
            />
          </View>
        </Card>
      </Animated.View>

      <SelfTestSheet
        state={selfTest}
        modules={modules}
        onClose={closeSelfTest}
        onRetry={() => {
          // Closed first: on iOS the "a player is in a game" question can't show over another modal.
          closeSelfTest();
          setTimeout(testAllModules, 350);
        }}
      />

      <Modal visible={renameOpen} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setRenameOpen(false)}>
        <KeyboardAvoidingView behavior={IOS ? "padding" : "height"} style={[s.backdrop, { backgroundColor: colors.overlay }]}>
          <View style={[s.dialog, { backgroundColor: colors.surface }]}>
            <AppText variant="title" style={s.dialogTitle}>
              Arena details
            </AppText>
            <ScrollView keyboardShouldPersistTaps="handled" style={s.dialogFields} contentContainerStyle={s.dialogFieldsContent}>
              <TextField label="Arena name" value={draft.name} onChangeText={editDraft("name")} maxLength={60} placeholder="Arena name" />
              <TextField label="Gym" value={draft.gym} onChangeText={editDraft("gym")} maxLength={60} placeholder="Where the arena is" />
              <TextField label="City" value={draft.city} onChangeText={editDraft("city")} maxLength={60} />
              <TextField
                label="Country"
                value={draft.country}
                onChangeText={editDraft("country")}
                maxLength={60}
                returnKeyType="done"
                onSubmitEditing={saveDetails}
                error={renameError}
              />
              <AppText variant="caption" tone="muted">
                Players see the gym and city when they search for arenas to make routes for.
              </AppText>
            </ScrollView>
            <View style={s.dialogActions}>
              <Button title="Cancel" variant="ghost" size="sm" onPress={() => setRenameOpen(false)} />
              <Button
                title="Save"
                size="sm"
                onPress={saveDetails}
                loading={busyAction === "rename"}
                disabled={!draft.name.trim()}
                style={s.dialogSave}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

/** One number in the hero: big value, small label. */
function HeroStat({
  value,
  label,
  onAccent,
  small,
  danger,
}: {
  value: string;
  label: string;
  onAccent: boolean;
  small?: boolean;
  danger?: boolean;
}) {
  const { colors } = useTheme();
  const color = danger ? (onAccent ? "#5A0000" : colors.danger) : onAccent ? colors.onAccent : colors.text;
  return (
    <View style={small ? s.heroStatSmall : undefined}>
      <AppText numberOfLines={1} style={[small ? s.heroValueSmall : s.heroValue, { color }]}>
        {value}
      </AppText>
      <AppText variant="overline" tone={onAccent ? "onAccent" : "muted"} style={onAccent && s.soft}>
        {label}
      </AppText>
    </View>
  );
}

/** A quick action: icon in a circle, a word under it. Shrinks a little under the finger. */
function ActionTile({
  icon,
  label,
  onPress,
  primary,
  disabled,
  busy,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  busy?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      style={({ pressed }) => [
        s.action,
        { backgroundColor: colors.surface, borderColor: colors.border },
        pressed && s.actionPressed,
        disabled && !busy && s.disabled,
      ]}
    >
      <View style={[s.actionIcon, { backgroundColor: primary ? colors.accent : colors.accentSoft }]}>
        {busy ? (
          <ActivityIndicator size="small" color={primary ? colors.onAccent : colors.accentText} />
        ) : (
          <Ionicons name={icon} size={21} color={primary ? colors.onAccent : colors.accentText} />
        )}
      </View>
      <AppText variant="label" align="center" numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

function SectionTitle({ title, count, right }: { title: string; count?: number; right?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={s.sectionRow}>
      <AppText variant="title" numberOfLines={1} style={s.sectionTitle}>
        {title}
      </AppText>
      {count ? (
        <View style={[s.count, { backgroundColor: colors.surfaceAlt }]}>
          <AppText variant="label" tone="muted">
            {count}
          </AppText>
        </View>
      ) : null}
      <View style={s.flex} />
      {right}
    </View>
  );
}

function ModuleRow({
  module: mod,
  link,
  first,
  busy,
  disabled,
  onMenu,
  onToggle,
}: {
  module: IModule;
  link: ModuleLink;
  first: boolean;
  busy: boolean;
  disabled: boolean;
  onMenu: (id: string) => void;
  onToggle: () => void;
}) {
  const { colors } = useTheme();
  const mapped = mod.holePositions?.length ?? 0;
  const preset = matchPreset(mod.holePositions);
  const linkColor = link === "online" ? colors.accentText : link === "offline" ? colors.danger : colors.textMuted;
  const linkDot = link === "online" ? colors.accent : link === "offline" ? colors.danger : colors.textFaint;

  return (
    <View style={[s.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
      <Menu
        style={s.flex}
        anchorRight={false}
        title={`Peg board ${mod.index}`}
        onSelect={onMenu}
        accessibilityLabel={`Peg board ${mod.index}, ${MODULE_LINK_LABEL[link]}, ${mod.isActive ? "on" : "off"}, ${mapped} holes mapped. Opens options.`}
        items={[
          { id: "map", title: "Hole layout", iosIcon: "square.grid.3x3" },
          { id: "test", title: "Test peg board", iosIcon: "wrench.and.screwdriver" },
          { id: "remove", title: "Remove peg board", iosIcon: "trash", destructive: true, disabled },
        ]}
      >
        <View style={[s.rowMain, !mod.isActive && s.inactive]}>
          {/* The module's number, in its link colour. */}
          <View
            style={[
              s.moduleTile,
              { backgroundColor: link === "online" ? colors.accentSoft : link === "offline" ? colors.dangerSoft : colors.surfaceAlt },
            ]}
          >
            <AppText style={[s.moduleTileText, { color: linkColor }]}>P{mod.index}</AppText>
            <View style={[s.moduleTileDot, { backgroundColor: linkDot, borderColor: colors.surface }]} />
          </View>
          <View style={s.flex}>
            <View style={s.moduleTitle}>
              <AppText variant="bodyStrong" numberOfLines={1}>
                Peg board {mod.index}
              </AppText>
              <View style={[s.linkPill, { backgroundColor: link === "online" ? colors.accentSoft : link === "offline" ? colors.dangerSoft : colors.surfaceAlt }]}>
                <View style={[s.linkDot, { backgroundColor: linkDot }]} />
                <AppText variant="caption" style={{ color: linkColor }}>
                  {link === "unknown" ? "Unknown" : MODULE_LINK_LABEL[link]}
                </AppText>
              </View>
            </View>
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {preset ? (
                `${preset.label} layout`
              ) : mapped > 0 ? (
                `Custom · ${plural(mapped, "hole", "holes")}`
              ) : (
                <AppText variant="caption" style={{ color: colors.warning }}>
                  Not mapped
                </AppText>
              )}
            </AppText>
          </View>
          {busy ? (
            <ActivityIndicator size="small" color={colors.textMuted} />
          ) : (
            <Ionicons name={IOS ? "ellipsis-horizontal" : "ellipsis-vertical"} size={18} color={colors.textFaint} />
          )}
        </View>
      </Menu>

      <View style={[s.switchWrap, { borderLeftColor: colors.border }]}>
        <Switch
          value={mod.isActive}
          onValueChange={onToggle}
          disabled={busy}
          trackColor={{ false: colors.borderStrong, true: colors.accent }}
          thumbColor={Platform.OS === "android" ? "#FFFFFF" : undefined}
          ios_backgroundColor={colors.borderStrong}
          accessibilityLabel={`Peg board ${mod.index} ${mod.isActive ? "on" : "off"}`}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  soft: { opacity: 0.78 },
  underline: { textDecorationLine: "underline" },
  disabled: { opacity: 0.4 },
  dot: { width: 8, height: 8, borderRadius: 4 },

  // Hero
  heroWrap: { borderRadius: 26, overflow: "hidden", marginTop: 4 },
  hero: { padding: 20, paddingTop: 18, gap: 8, borderRadius: 26 },
  heroIcon: { position: "absolute", right: -26, top: -20, transform: [{ rotate: "-15deg" }] },
  heroPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: "#0A0A0A",
  },
  heroPillText: { color: "#FFFFFF" },
  heroName: { marginTop: 6 },
  placeRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  heroStats: { flexDirection: "row", alignItems: "flex-end", gap: 16, marginTop: 12 },
  heroValue: { fontFamily: fonts.display, fontSize: 40, lineHeight: 44 },
  heroStatSmall: { flex: 1 },
  heroValueSmall: { fontFamily: fonts.condensedBold, fontSize: 20, lineHeight: 26, marginBottom: 4 },
  heroDivider: { width: 1, alignSelf: "stretch", marginVertical: 6, backgroundColor: "rgba(0,0,0,0.15)" },
  note: { marginTop: 10, paddingHorizontal: 4 },

  // Actions
  actions: { flexDirection: "row", gap: 10, marginTop: 14 },
  action: { flex: 1, alignItems: "center", gap: 8, paddingVertical: 14, paddingHorizontal: 4, borderRadius: 20, borderWidth: 1 },
  actionPressed: { opacity: 0.9, transform: [{ scale: 0.97 }] },
  actionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },

  // Sections
  sectionRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 28, marginBottom: 12 },
  sectionTitle: { flexShrink: 1 },
  count: { minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },

  // Modules
  modulesTop: { gap: 10, marginBottom: 12 },
  moduleActions: { flexDirection: "row", gap: 10 },
  group: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center" },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingLeft: 14, paddingRight: 12, minHeight: 76 },
  inactive: { opacity: 0.5 },
  moduleTile: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  moduleTileText: { fontFamily: fonts.display, fontSize: 18, lineHeight: 22 },
  moduleTileDot: { position: "absolute", right: -2, top: -2, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  moduleTitle: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  linkPill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  linkDot: { width: 6, height: 6, borderRadius: 3 },
  switchWrap: { paddingHorizontal: 14, alignSelf: "stretch", justifyContent: "center", borderLeftWidth: StyleSheet.hairlineWidth },

  // Players
  listedCard: { marginBottom: 24 },
  listedRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  listedIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },

  // Details dialog
  backdrop: { flex: 1, justifyContent: "center", padding: 24 },
  dialog: { width: "100%", maxWidth: 420, alignSelf: "center", borderRadius: 28, padding: 24, paddingBottom: 16 },
  dialogTitle: { marginBottom: 16 },
  dialogFields: { maxHeight: 420 },
  dialogFieldsContent: { gap: 12, paddingBottom: 8 },
  dialogActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  dialogSave: { minWidth: 88 },
});
