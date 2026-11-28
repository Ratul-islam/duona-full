import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  ScrollView,
  RefreshControl,
  View,
  StyleSheet,
  Text,
  Pressable,
  Animated,
  LayoutAnimation,
  Platform,
  UIManager,
  useAnimatedValue,
} from "react-native";
import { showAlert } from "../../../src/ui/app/appAlert";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { getErrorMessage } from "../../../src/ui/auth/error";
import { haptics } from "../../../src/ui/haptics";
import { useKeepScreenOn, useReduceMotion } from "../../../src/settings/appSettings";
import { fonts } from "../../../src/ui/theme/fonts";
import { sessionService } from "@/src/session/session.services";
import { useDeviceLive } from "@/hooks/useDeviceLive";
import { deviceService } from "@/src/device/device.services";
import { GameDetailsModal, formatDuration, type GameDetails } from "@/src/ui/app/GameDetailsModal";
import { ErrorState, SkeletonList } from "@/src/ui/kit";
import { RunCard } from "@/src/ui/runs/RunCard";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type RecentSession = {
  sessionId: string;
  deviceId: string;
  status: string;
  score?: number;
  correct?: number;
  wrong?: number;
  startedAt?: string;
  endedAt?: string;
  time?: number;
  createdAt?: string;
  pathName?: string;
};

type DevicePhase = "DISCONNECTED" | "CONNECTED" | "PRESET_LOADED" | "IN_GAME" | "PAUSED" | "COMPLETED" | "ABANDONED";

const globalShownSessions = new Set<string>();

/** Why a game ended without finishing, in the player's terms (the backend's session `endReason`). */
const END_MESSAGES: Record<string, string> = {
  timeout: "No correct hole was hit for a minute, so the arena ended the game.",
  owner_ended: "The arena's owner ended the game to test or adjust the arena.",
  board_offline: "The arena was offline for too long, so the game ended.",
  board_restarted: "The arena restarted and lost the game.",
  board_no_response: "The arena didn't respond, so the game was ended.",
  board_removed: "This arena was removed by its owner.",
  stale: "The session was inactive for too long.",
  not_acknowledged: "The arena didn't respond. Make sure it's switched on and online, then scan it again.",
  board_power_save: "The arena was put into power saving mode, so the game ended. Hold its power button for 5 seconds to wake it.",
  board_reset: "The arena's reset button was used, so the game ended and the arena restarted.",
};

async function fetchRecentSessions(): Promise<any[]> {
  const res: any = await sessionService.getCompletedSessions();
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  if (Array.isArray(res?.data?.data)) return res.data.data;
  return [];
}

function formatTinyTime(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function toPhase(device: any): DevicePhase {
  if (!device?.deviceId || !device?.deviceSecret) return "DISCONNECTED";
  const st = device.sessionId?.status as string | undefined;
  if (!st || st === "starting") return "CONNECTED";
  if (st === "preset_loaded") return "PRESET_LOADED";
  if (st === "in_game") return "IN_GAME";
  if (st === "paused") return "PAUSED";
  if (st === "completed") return "COMPLETED";
  if (st === "abandoned") return "ABANDONED";
  return "CONNECTED";
}

export default function MainMenuScreen() {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();

  const params = useLocalSearchParams<{ deviceId?: string; deviceSecret?: string }>();
  const scannedDeviceId = typeof params.deviceId === "string" ? params.deviceId : "";
  const scannedDeviceSecret = typeof params.deviceSecret === "string" ? params.deviceSecret : "";

  const { device, connected, refreshDevice, connectWsIfConnected } = useDeviceLive({
    onGameError: (error) => showAlert("The arena couldn't do that", error.message),
  });

  const prevStatusRef = useRef<string | null>(null);
  const breathAnim = useAnimatedValue(1);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [items, setItems] = useState<RecentSession[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsGame, setDetailsGame] = useState<GameDetails | null>(null);

  const phase = useMemo(() => toPhase(device), [device]);
  const reduceMotion = useReduceMotion();

  // A game runs for minutes with the phone often just watching: don't let it sleep (Settings, Keep screen on).
  useKeepScreenOn(phase === "IN_GAME" || phase === "PAUSED" || phase === "PRESET_LOADED");

  // A buzz when the game starts, whether from here or on the board.
  const prevPhaseRef = useRef(phase);
  useEffect(() => {
    if (phase === "IN_GAME" && prevPhaseRef.current === "PRESET_LOADED") void haptics.medium();
    prevPhaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }, [phase, reduceMotion]);

  useEffect(() => {
    if (!reduceMotion && (phase === "IN_GAME" || phase === "PRESET_LOADED")) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(breathAnim, { toValue: 1.04, duration: 1400, useNativeDriver: true }),
          Animated.timing(breathAnim, { toValue: 1.0, duration: 1400, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      breathAnim.setValue(1);
    }
  }, [phase, breathAnim, reduceMotion]);

  const liveScore = device?.sessionId?.score ?? 0;
  const liveCorrect = device?.sessionId?.correct ?? 0;
  const liveWrong = device?.sessionId?.wrong ?? 0;

  const totalAttempts = liveCorrect + liveWrong;
  const accuracyPercent = totalAttempts > 0 ? Math.round((liveCorrect / totalAttempts) * 100) : 0;

  const activeRouteName = device?.pathName || "Route loaded";

  const completed = useMemo(() => items.filter((s) => s.status === "completed").slice(0, 8), [items]);
  const totalScore = useMemo(() => items.reduce((sum, s) => sum + (typeof s.score === "number" ? s.score : 0), 0), [items]);
  const lastPlayed = useMemo(() => items[0]?.endedAt || items[0]?.createdAt || "", [items]);

  const loadSessions = async () => {
    try {
      setErr(null);
      const data = await fetchRecentSessions();
      setItems(
        (Array.isArray(data) ? data : []).map((x: any) => ({
          sessionId: String(x._id ?? x.sessionId ?? x.session_id ?? ""),
          deviceId: String(x.deviceId ?? x.device_id ?? ""),
          status: String(x.status ?? "completed"),
          score: typeof x.score === "number" ? x.score : typeof x.final_score === "number" ? x.final_score : undefined,
          correct: typeof x.correct === "number" ? x.correct : undefined,
          wrong: typeof x.wrong === "number" ? x.wrong : undefined,
          startedAt: x.startedAt ?? x.started_at,
          endedAt: x.endedAt ?? x.ended_at,
          time: x.time,
          createdAt: x.createdAt ?? x.created_at,
          pathName: x.pathId?.name || "Deleted route",
        }))
      );
    } catch (e: any) {
      setErr(getErrorMessage(e));
      setItems([]);
    }
  };

  useEffect(() => {
    const sess = device?.sessionId;
    const currentStatus = sess?.status;
    const sessId = String(sess?._id || sess?.sessionId || "");
    const justEnded = currentStatus === "completed" && prevStatusRef.current !== null && prevStatusRef.current !== "completed";

    if (justEnded && sessId && !globalShownSessions.has(sessId)) {
      globalShownSessions.add(sessId);
      void haptics.success();
      setDetailsGame({
        sessionId: sessId,
        deviceId: device?.deviceId || "",
        status: "completed",
        score: sess?.score ?? 0,
        correct: sess?.correct ?? 0,
        wrong: sess?.wrong ?? 0,
        time: sess?.time ?? 0,
        startedAt: sess?.startedAt,
        endedAt: sess?.endedAt ?? new Date().toISOString(),
        createdAt: sess?.createdAt,
        pathName: device?.pathName,
      } as any);
      setDetailsOpen(true);
      loadSessions();
    }

    // Ended some other way than finishing (or the player ending it): say why, once.
    const wasLive = prevStatusRef.current !== null && !["completed", "abandoned", "connection_failed"].includes(prevStatusRef.current);
    const reason = sess?.endReason;
    if (
      wasLive &&
      (currentStatus === "abandoned" || currentStatus === "connection_failed") &&
      sessId &&
      reason &&
      END_MESSAGES[reason] &&
      !globalShownSessions.has(sessId)
    ) {
      globalShownSessions.add(sessId);
      void haptics.warning();
      showAlert("Game ended", END_MESSAGES[reason]);
      loadSessions();
    }

    if (currentStatus !== undefined) prevStatusRef.current = currentStatus as string;
  }, [device]);

  const loadAll = async () => {
    await Promise.all([refreshDevice(), loadSessions()]);
    connectWsIfConnected();
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await loadAll();
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount; the loader is recreated every render
  }, []);

  useEffect(() => {
    if (scannedDeviceId || scannedDeviceSecret) {
      (async () => {
        await refreshDevice();
        connectWsIfConnected();
      })();
    }
  }, [scannedDeviceId, scannedDeviceSecret, refreshDevice, connectWsIfConnected]);

  useFocusEffect(
    useCallback(() => {
      connectWsIfConnected();
    }, [connectWsIfConnected])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  };

  const onScan = () => router.push("/(app)/scanner");

  /** Runs a game command; the backend acts on this player's own live session. Failures are shown, not swallowed. */
  const runAction = async (action: () => Promise<unknown>, failureTitle: string) => {
    try {
      setActionLoading(true);
      await action();
      await refreshDevice();
      connectWsIfConnected();
    } catch (e: any) {
      showAlert(failureTitle, getErrorMessage(e));
    } finally {
      setActionLoading(false);
    }
  };

  const isCoach = !!device?.sessionId?.coach;

  const onEndGame = () => {
    if (!connected) return;
    const message = isCoach
      ? "This stops the current run. As a coach you stay connected, with the same route loaded for the next run."
      : "This stops the current run on the arena, and it can't be resumed.";
    showAlert("End this game?", message, [
      { text: "Keep playing", style: "cancel" },
      {
        text: "End game",
        style: "destructive",
        onPress: () => runAction(() => deviceService.endGame(), "Couldn't end the game"),
      },
    ]);
  };

  const onDisconnect = () => {
    if (!connected) return;
    showAlert("Disconnect from the arena?", "The arena is free for someone else. Scan it again to play.", [
      { text: "Stay", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: () => runAction(() => deviceService.disconnect(), "Couldn't disconnect"),
      },
    ]);
  };

  const onLoadPreset = () => {
    if (!device?.deviceId || !device?.deviceSecret) return onScan();
    router.push({ pathname: "/(app)/my-routes", params: { deviceId: device.deviceId, macAddress: device.deviceSecret } });
  };

  const startGame = async () => {
    if (!connected) return;
    await runAction(() => deviceService.startGame(), "Couldn't start the game");
  };

  const pauseGame = async () => {
    if (!connected) return;
    await runAction(() => deviceService.pauseGame(), "Couldn't pause the game");
  };

  const resumeGame = async () => {
    if (!connected) return;
    await runAction(() => deviceService.resumeGame(), "Couldn't resume the game");
  };

  // Modules (slave boards) of this board that aren't answering it: a game can't be played until they're back.
  const modulesDown = connected && device?.boardOnline !== false ? device?.offlineModules ?? [] : [];
  const modulesDownText =
    modulesDown.length === 1
      ? `Peg board ${modulesDown[0]} of this arena isn't connected, so it can't be played right now. Ask the arena's owner to check it's switched on. You can play as soon as it's back.`
      : `Peg boards ${modulesDown.join(", ")} of this arena aren't connected, so it can't be played right now. Ask the arena's owner to check they're switched on. You can play as soon as they're back.`;

  const onPrimary = async () => {
    if (actionLoading) return;
    if (phase === "DISCONNECTED" || phase === "COMPLETED" || !device?.deviceId || !device?.deviceSecret) return onScan();
    if (device.sessionId?.control === "manual") {
      showAlert("Manual mode", "This arena is in manual mode, so it can't be controlled from the app.");
      return;
    }
    // A module that isn't answering: no new game (pausing a running one is still fine). The backend refuses too.
    if (modulesDown.length && phase !== "IN_GAME") {
      showAlert("Part of the arena is offline", modulesDownText);
      return;
    }

    if (phase === "PRESET_LOADED") return await startGame();
    if (phase === "IN_GAME") return await pauseGame();
    if (phase === "PAUSED") return await resumeGame();
    onLoadPreset();
  };

  const isInGameOrPaused = phase === "IN_GAME" || phase === "PAUSED";
  const boardOffline = connected && device?.boardOnline === false;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentText} />}
      >
        <View style={styles.inner}>
          <View style={styles.topBar}>
            <Text style={styles.screenTitle}>Play</Text>
            <View style={[styles.statusPill, connected && !boardOffline ? styles.statusPillOn : null]}>
              <View style={[styles.dot, connected && !boardOffline ? styles.dotOn : styles.dotOff]} />
              <Text style={styles.statusLabel}>{boardOffline ? "Arena offline" : connected ? "Connected" : "Not connected"}</Text>
            </View>
          </View>
          {/* The arena's name (as its owner set it); never its MAC address. */}
          {device?.deviceSecret ? (
            <View style={styles.deviceRow}>
              <Text style={styles.deviceTitle} numberOfLines={1}>
                {device.arenaName || "Arena"}
              </Text>
              {connected && isCoach ? (
                <View style={styles.coachPill} accessibilityLabel="Coach: you stay connected between games">
                  <Ionicons name="ribbon" size={12} color={colors.accentText} />
                  <Text style={styles.coachPillText}>Coach</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {modulesDown.length ? (
            <View style={styles.offlineBanner} accessibilityLiveRegion="polite">
              <Ionicons name="warning-outline" size={18} color={colors.warning} />
              <Text style={styles.offlineText}>{modulesDownText}</Text>
            </View>
          ) : null}

          {boardOffline ? (
            <View style={styles.offlineBanner} accessibilityLiveRegion="polite">
              <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
              <Text style={styles.offlineText}>
                The arena went offline. Waiting for it to come back; the game ends if it&apos;s gone for 2 minutes.
              </Text>
            </View>
          ) : null}

          <Pressable onPress={onPrimary} disabled={actionLoading} style={styles.orbWrap}>
            <Animated.View style={[styles.orbRing, { transform: [{ scale: breathAnim }] }]}>
              {isInGameOrPaused ? (
                <View style={styles.orbCenter}>
                  <AnimatedLiveScore score={liveScore} />
                  <Text style={styles.orbSubtext}>{phase === "PAUSED" ? "Paused" : "In game"}</Text>
                </View>
              ) : !connected ? (
                <View style={styles.orbCenter}>
                  <Ionicons name="qr-code" size={40} color={colors.onAccent} />
                  <Text style={styles.orbStartText}>Scan arena</Text>
                </View>
              ) : (
                <View style={styles.orbCenter}>
                  <Ionicons name={phase === "PRESET_LOADED" ? "play" : "map"} size={40} color={colors.onAccent} />
                  <Text style={styles.orbStartText}>{phase === "PRESET_LOADED" ? "Start" : "Pick route"}</Text>
                </View>
              )}
            </Animated.View>
            {!isInGameOrPaused && (
              <Text style={styles.orbHintText}>
                {!connected
                  ? "Scan the QR code on an arena to connect"
                  : phase === "PRESET_LOADED"
                    ? "Get in position, then tap Start"
                    : "Choose the route you want to climb"}
              </Text>
            )}
          </Pressable>

          {isInGameOrPaused ? (
            /* IMAGE 2: IN-GAME HUD */
            <View style={styles.card}>
              <View style={styles.statsRowTop}>
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>CORRECT</Text>
                  <Text style={styles.statValWhite}>{String(liveCorrect).padStart(2, "0")}</Text>
                </View>
                <View style={styles.vertDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>WRONG</Text>
                  <Text style={styles.statValWhite}>{String(liveWrong).padStart(2, "0")}</Text>
                </View>
                <View style={styles.vertDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>ACCURACY</Text>
                  <Text style={styles.statValGreen}>{accuracyPercent}%</Text>
                </View>
              </View>

              <View style={styles.horizDivider} />

              <View style={styles.statsRowBottom}>
                <View style={styles.statColLeft}>
                  <Text style={styles.statLabel}>TOTAL LIFETIME</Text>
                  <Text style={styles.statValSmall}>{totalScore.toLocaleString()}</Text>
                </View>
                <View style={styles.statColRight}>
                  <Text style={styles.statLabel}>LAST PLAYED</Text>
                  <Text style={styles.statValSmall}>{lastPlayed ? formatTinyTime(lastPlayed) : "—"}</Text>
                </View>
              </View>
            </View>
          ) : (
            /* IMAGE 1: PRE-GAME SESSION READY CARD (TARGET PTS REMOVED) */
            <View style={styles.card}>
              <Text style={styles.readyHeader}>{connected ? "Your session" : "How it works"}</Text>

              {connected ? (
                <View style={styles.routeOnlyStack}>
                  <Text style={styles.statLabel}>ROUTE</Text>
                  <Text style={[styles.statValWhite, phase === "PRESET_LOADED" && { color: colors.accentText }]}>
                    {phase === "PRESET_LOADED" ? activeRouteName : "None selected yet"}
                  </Text>
                </View>
              ) : (
                <View style={styles.howList}>
                  {[
                    { icon: "qr-code" as const, text: "Scan the QR code on the arena" },
                    { icon: "map" as const, text: "Pick a route to climb" },
                    { icon: "flash" as const, text: "Hit the lit holes as fast as you can" },
                  ].map((step, i) => (
                    <View key={step.text} style={styles.howRow}>
                      <View style={styles.howIcon}>
                        <Ionicons name={step.icon} size={16} color={colors.accentText} />
                      </View>
                      <Text style={styles.howText}>
                        {i + 1}. {step.text}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          <View style={styles.actionsBlock}>
            {isInGameOrPaused ? (
              <>
                <Pressable onPress={phase === "IN_GAME" ? pauseGame : resumeGame} disabled={actionLoading} style={[styles.btnNeonPill, actionLoading && { opacity: 0.6 }]}>
                  <Text style={styles.btnNeonText}>{phase === "IN_GAME" ? "Pause" : "Resume"}</Text>
                </Pressable>

                <Pressable onPress={onEndGame} disabled={actionLoading} style={[styles.btnDarkPill, actionLoading && { opacity: 0.6 }]}>
                  <Text style={styles.btnDarkPillText}>End game</Text>
                </Pressable>
              </>
            ) : (
              <>
                {!connected ? null : (
                  <Pressable onPress={() => router.push("/(app)/my-routes")} style={styles.btnDarkCard}>
                    <Ionicons name="map" size={20} color={phase === "PRESET_LOADED" ? colors.accentText : colors.textMuted} />
                    <Text style={[styles.btnDarkCardText, phase === "PRESET_LOADED" && styles.textLoaded]} numberOfLines={1}>
                      {phase === "PRESET_LOADED" ? activeRouteName : "Choose a route"}
                    </Text>
                    {/* A coach keeps the route between runs; this is where to change it. */}
                    <Text style={styles.changeHint}>{phase === "PRESET_LOADED" ? "Change" : ""}</Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                  </Pressable>
                )}
                {!connected ? null : (
                  <Pressable onPress={onDisconnect} disabled={actionLoading} style={[styles.btnDarkPill, actionLoading && { opacity: 0.6 }]}>
                    <Text style={styles.btnDarkPillText}>Disconnect</Text>
                  </Pressable>
                )}

              </>
            )}
          </View>

          <View style={styles.recentSection}>
            <View style={styles.recentHeaderRow}>
              <Text style={styles.recentTitle}>Recent runs</Text>
              <Pressable onPress={loadAll} hitSlop={8}>
                <Ionicons name="refresh" size={20} color={colors.accentText} />
              </Pressable>
            </View>

            {loading ? (
              <SkeletonList count={3} height={64} />
            ) : err ? (
              <ErrorState message={err} onRetry={loadAll} title="Couldn't load your runs" />
            ) : completed.length === 0 ? (
              <Text style={styles.recentEmpty}>Your finished games will appear here.</Text>
            ) : null}

            {completed.length > 0 ? (
              <View style={styles.runList}>
                {completed.map((run, idx) => (
                  <RunCard
                    key={run.sessionId || idx}
                    index={idx}
                    title={run.pathName || "Deleted route"}
                    score={run.score ?? 0}
                    sent
                    correct={run.correct ?? 0}
                    wrong={run.wrong ?? 0}
                    time={formatDuration(run.time) || null}
                    when={formatTinyTime(run.endedAt || run.createdAt)}
                    latest={idx === 0}
                    onPress={() => {
                      setDetailsGame(run as any);
                      setDetailsOpen(true);
                    }}
                  />
                ))}
              </View>
            ) : null}
          </View>

          <GameDetailsModal
            visible={detailsOpen}
            game={detailsGame}
            onClose={() => { setDetailsOpen(false); setDetailsGame(null); }}
            showDeviceSecret={false}
          />

        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function AnimatedLiveScore({ score }: { score: number }) {
  const styles = useThemedStyles(makeStyles);
  const scale = useAnimatedValue(1);

  useEffect(() => {
    scale.setValue(1.18);
    Animated.spring(scale, { toValue: 1, friction: 5, tension: 90, useNativeDriver: true }).start();
  }, [score, scale]);

  return (
    <Animated.Text style={[styles.orbScoreBig, { transform: [{ scale }] }]}>
      {score.toLocaleString()}
    </Animated.Text>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    scrollContent: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32 },
    inner: { width: "100%", maxWidth: 480, alignSelf: "center" },

    topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
    screenTitle: { color: c.text, fontFamily: fonts.display, fontSize: 34, lineHeight: 38, textTransform: "uppercase" },
    deviceTitle: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 13, flexShrink: 1 },
    deviceRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 },
    coachPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: c.accentSoft,
    },
    coachPillText: { color: c.accentText, fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.4, textTransform: "uppercase" },
    changeHint: { color: c.textFaint, fontFamily: fonts.medium, fontSize: 12, marginLeft: "auto", marginRight: 4 },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: c.surfaceAlt,
    },
    statusPillOn: { backgroundColor: c.accentSoft },
    dot: { width: 8, height: 8, borderRadius: 4 },
    dotOn: { backgroundColor: c.accent },
    dotOff: { backgroundColor: c.textFaint },
    statusLabel: { color: c.text, fontFamily: fonts.semibold, fontSize: 12 },

    offlineBanner: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      padding: 12,
      borderRadius: 14,
      backgroundColor: c.warningSoft,
      marginTop: 14,
    },
    offlineText: { flex: 1, color: c.text, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },

    orbWrap: { alignItems: "center", marginTop: 28, marginBottom: 4 },
    orbRing: {
      width: 196,
      height: 196,
      borderRadius: 98,
      backgroundColor: c.accent,
      borderWidth: 8,
      borderColor: c.accentSoft,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: c.accent,
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.45,
      shadowRadius: 26,
      elevation: 10,
    },
    orbCenter: { alignItems: "center", gap: 4 },
    orbStartText: { color: c.onAccent, fontFamily: fonts.condensedBold, fontSize: 22, letterSpacing: 1, textTransform: "uppercase" },
    orbScoreBig: { color: c.onAccent, fontFamily: fonts.display, fontSize: 56, lineHeight: 60 },
    orbSubtext: { color: c.onAccent, fontFamily: fonts.condensedBold, fontSize: 15, letterSpacing: 1, textTransform: "uppercase", opacity: 0.75 },
    orbHintText: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 14, marginTop: 18, textAlign: "center" },

    card: { backgroundColor: c.surface, borderRadius: 22, padding: 20, marginTop: 24, borderWidth: 1, borderColor: c.border },
    readyHeader: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 14, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 14 },
    routeOnlyStack: { gap: 4 },
    howList: { gap: 12 },
    howRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    howIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: c.accentSoft, alignItems: "center", justifyContent: "center" },
    howText: { flex: 1, color: c.text, fontFamily: fonts.medium, fontSize: 15 },

    statsRowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    statsRowBottom: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
    statCol: { flex: 1, alignItems: "center", gap: 2 },
    statColLeft: { flex: 1, alignItems: "flex-start", gap: 2 },
    statColRight: { flex: 1, alignItems: "flex-end", gap: 2 },

    statLabel: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 12, letterSpacing: 1 },
    statValWhite: { color: c.text, fontFamily: fonts.display, fontSize: 28, lineHeight: 32 },
    statValGreen: { color: c.accentText, fontFamily: fonts.display, fontSize: 28, lineHeight: 32 },
    statValSmall: { color: c.text, fontFamily: fonts.semibold, fontSize: 14, marginTop: 2 },

    vertDivider: { width: 1, height: 36, backgroundColor: c.border },
    horizDivider: { height: 1, backgroundColor: c.border, marginVertical: 18 },

    actionsBlock: { gap: 12, marginTop: 14 },
    btnDarkCard: {
      height: 58,
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      gap: 12,
    },
    btnDarkCardText: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, flexShrink: 1 },
    textLoaded: { color: c.accentText, fontFamily: fonts.bold },

    btnNeonPill: { height: 56, backgroundColor: c.accent, borderRadius: 28, alignItems: "center", justifyContent: "center" },
    btnNeonText: { color: c.onAccent, fontFamily: fonts.condensedBold, fontSize: 19, letterSpacing: 1, textTransform: "uppercase" },

    btnDarkPill: {
      height: 56,
      backgroundColor: c.surface,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    btnDarkPillText: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 19, letterSpacing: 1, textTransform: "uppercase" },

    recentSection: { marginTop: 32, gap: 10 },
    recentHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
    recentTitle: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 22, letterSpacing: 0.3 },
    recentEmpty: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 14, textAlign: "center", paddingVertical: 16 },
    // Separate run cards (RunCard), with room between them.
    runList: {
      gap: 10,
    },
    runRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 14, paddingVertical: 14 },
    runRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    runRowPressed: { backgroundColor: c.surfaceAlt },
    runScore: {
      width: 60,
      height: 60,
      borderRadius: 16,
      backgroundColor: c.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    runScoreLatest: { backgroundColor: c.accent },
    runScoreValue: { color: c.text, fontFamily: fonts.display, fontSize: 24, lineHeight: 26 },
    runScoreValueLatest: { color: c.onAccent },
    runScoreUnit: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 10, letterSpacing: 1 },
    runBody: { flex: 1, gap: 3 },
    runTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    runName: { flexShrink: 1, color: c.text, fontFamily: fonts.semibold, fontSize: 15 },
    runLatest: {
      color: c.accentText,
      backgroundColor: c.accentSoft,
      fontFamily: fonts.condensedBold,
      fontSize: 10,
      letterSpacing: 0.8,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
      overflow: "hidden",
    },
    runDate: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 },
    runChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
    runChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      backgroundColor: c.surfaceAlt,
      borderRadius: 8,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    runChipGap: { marginLeft: 4 },
    runChipText: { color: c.text, fontFamily: fonts.semibold, fontSize: 12 },
  });
