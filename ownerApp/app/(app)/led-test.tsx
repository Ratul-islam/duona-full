import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { useKeepScreenOn } from "../../src/settings/appSettings";
import { getErrorMessage } from "../../src/ui/auth/error";
import { BoardCanvas, HoleView, cellStyle, useModuleView } from "../../src/ui/board/Board";
import { AppText, Banner, Button, ErrorState, Header, IconButton, Screen, Skeleton } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";
import { useTheme } from "../../src/ui/theme/theme";

type Lit = number | "all" | null;
const STEP_MS = 900;
/** The board switches a lit test off after 90 s idle; while this screen shows something lit, it's renewed. */
const RENEW_MS = 30_000;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Light the module's LEDs one at a time (tap, step, or run through) or all at once, drawn where the holes are. */
export default function LedTestScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ macAddress: string; hardwareId: string; moduleIndex: string }>();
  const { macAddress, hardwareId } = params;
  const view = useModuleView(macAddress, hardwareId);
  const moduleNo = view.module?.index ?? (Number(params.moduleIndex) || 1);
  const order = view.holes.map((h) => h.index);

  const [lit, setLit] = useState<Lit>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  const active = useRef(false);

  // A lit hole or a run-through: the owner is at the board, not the phone. (Settings, Keep screen on.)
  useKeepScreenOn(lit !== null || running);

  // Leave the LEDs off when the owner walks away.
  useEffect(() => {
    return () => {
      // Bumping the counter cancels a running sequence; that's the point, not a stale read.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      runId.current++;
      if (active.current) masterDeviceService.troubleshootModule(macAddress, hardwareId, "exit", moduleNo).catch(() => {});
    };
  }, [macAddress, hardwareId, moduleNo]);

  // Keep what's lit on while the screen is open (a run-through renews itself as it steps). If something now
  // stands in the way, show why rather than asking out of nowhere.
  useEffect(() => {
    if (lit === null || running) return;
    const timer = setInterval(() => {
      const renew =
        lit === "all"
          ? masterDeviceService.troubleshootModule(macAddress, hardwareId, "led", moduleNo, { ask: false })
          : masterDeviceService.lightHole(macAddress, hardwareId, lit, { ask: false });
      renew.catch((e) => {
        setLit(null);
        active.current = false;
        setError(getErrorMessage(e));
      });
    }, RENEW_MS);
    return () => clearInterval(timer);
  }, [lit, running, macAddress, hardwareId, moduleNo]);

  const markChecked = (indexes: number[]) => setChecked((prev) => new Set([...prev, ...indexes]));

  const lightOne = async (index: number) => {
    setError(null);
    const before = lit;
    setLit(index);
    active.current = true;
    markChecked([index]);
    try {
      await masterDeviceService.lightHole(macAddress, hardwareId, index);
    } catch (e) {
      setLit(before);
      setError(getErrorMessage(e));
    }
  };

  const allOn = async () => {
    stopRun();
    setError(null);
    setLit("all");
    active.current = true;
    markChecked(order);
    try {
      await masterDeviceService.troubleshootModule(macAddress, hardwareId, "led", moduleNo);
    } catch (e) {
      setLit(null);
      setError(getErrorMessage(e));
    }
  };

  const allOff = async () => {
    stopRun();
    setError(null);
    setLit(null);
    try {
      await masterDeviceService.troubleshootModule(macAddress, hardwareId, "exit", moduleNo);
      active.current = false;
    } catch (e) {
      setError(getErrorMessage(e));
    }
  };

  const tapHole = (index: number) => {
    stopRun();
    if (lit === index) return void allOff();
    void lightOne(index);
  };

  const step = (direction: 1 | -1) => {
    stopRun();
    if (order.length === 0) return;
    const at = typeof lit === "number" ? order.indexOf(lit) : -1;
    const next = at === -1 ? (direction === 1 ? 0 : order.length - 1) : (at + direction + order.length) % order.length;
    void lightOne(order[next]);
  };

  function stopRun() {
    runId.current++;
    setRunning(false);
  }

  const runThrough = async () => {
    const id = ++runId.current;
    setRunning(true);
    try {
      for (const index of order) {
        if (runId.current !== id) return;
        await lightOne(index);
        await delay(STEP_MS);
      }
      if (runId.current === id) await allOff();
    } finally {
      if (runId.current === id) setRunning(false);
    }
  };

  const header = <Header title="LED test" subtitle={`Peg board ${moduleNo}`} onBack={() => router.back()} />;

  if (view.loading && !view.module) {
    return (
      <Screen header={header}>
        <Skeleton height={300} rounded={radius.lg} />
      </Screen>
    );
  }
  if (view.error) {
    return (
      <Screen header={header}>
        <ErrorState message={view.error} onRetry={view.reload} />
      </Screen>
    );
  }

  const litLabel =
    lit === "all" ? "All LEDs on" : typeof lit === "number" ? `Hole ${lit + 1} is lit` : running ? "Starting…" : "All LEDs off";

  return (
    <Screen scroll header={header}>
      {!view.mapped ? (
        <Banner tone="info" message="Holes aren't mapped yet, so the peg board's 12 LEDs are shown in order." />
      ) : null}
      {error ? <Banner tone="danger" message={error} /> : null}

      <AppText variant="caption" tone="muted" style={s.hint}>
        Tap a hole to light its LED. Check the same hole lights up on the arena.
      </AppText>

      <BoardCanvas cols={view.cols} rows={view.rows} cell={view.cell} others={view.others}>
        {view.holes.map((h) => {
          const on = lit === "all" || lit === h.index;
          return (
            <Pressable
              key={h.index}
              onPress={() => tapHole(h.index)}
              style={cellStyle(h.x, h.y, view.cell, view.holeSize)}
              accessibilityRole="button"
              accessibilityLabel={`Hole ${h.index + 1}${on ? ", lit" : ""}`}
            >
              <HoleView
                label={String(h.index + 1)}
                size={view.holeSize}
                tone={on ? "lit" : "default"}
                badge={
                  checked.has(h.index) && !on ? (
                    <Ionicons name="checkmark-circle" size={Math.max(14, view.holeSize * 0.32)} color={colors.accentText} />
                  ) : undefined
                }
              />
            </Pressable>
          );
        })}
      </BoardCanvas>

      {/* Status + stepping */}
      <View style={[s.stepper, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <IconButton icon="chevron-back" accessibilityLabel="Previous hole" onPress={() => step(-1)} />
        <View style={s.stepperText}>
          <View style={s.statusRow}>
            <View style={[s.dot, { backgroundColor: lit !== null ? colors.warning : colors.textFaint }]} />
            <AppText variant="bodyStrong">{litLabel}</AppText>
          </View>
          <AppText variant="caption" tone="muted">
            {checked.size} of {order.length} checked
          </AppText>
        </View>
        <IconButton icon="chevron-forward" accessibilityLabel="Next hole" onPress={() => step(1)} />
      </View>

      <View style={s.row}>
        <Button
          title={running ? "Stop" : "Run through all"}
          icon={running ? "stop" : "play"}
          variant="secondary"
          onPress={running ? allOff : runThrough}
          style={s.flex}
        />
      </View>
      <View style={s.row}>
        <Button title="All on" icon="sunny" onPress={allOn} style={s.flex} />
        <Button title="All off" icon="moon" variant="secondary" onPress={allOff} style={s.flex} />
      </View>
      {checked.size > 0 ? (
        <Button title="Reset checks" variant="ghost" size="sm" onPress={() => setChecked(new Set())} style={s.reset} />
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  hint: { marginBottom: 12 },
  stepper: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: radius.lg, padding: 6, marginTop: 16 },
  stepperText: { flex: 1, alignItems: "center", gap: 2 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: "row", gap: 10, marginTop: 12 },
  reset: { marginTop: 8, alignSelf: "center" },
});
