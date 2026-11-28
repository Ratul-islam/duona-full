import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useWebSocket } from "../../hooks/ws/useWebSocket";
import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { type IPegThresholds } from "../../src/masterDevice/msterDevice.types";
import { useKeepScreenOn } from "../../src/settings/appSettings";
import { getErrorMessage } from "../../src/ui/auth/error";
import { BoardCanvas, HoleView, cellStyle, useModuleView } from "../../src/ui/board/Board";
import { AppText, Banner, Button, ErrorState, Header, Screen, Skeleton } from "../../src/ui/kit";
import { Slider } from "../../src/ui/kit/Slider";
import { radius } from "../../src/ui/theme/colors";
import { useTheme } from "../../src/ui/theme/theme";
import { fonts } from "../../src/ui/theme/fonts";

type Hand = "L" | "R";

type Reading = {
  values: Record<number, number>;
  hits: Record<number, boolean>;
  /** Which hand the board read for the peg in each hole, if any. */
  hands: Record<number, Hand | undefined>;
  /** Each sensor's starting value; missing while the board is still measuring it. */
  baselines: Record<number, number>;
  /** False for older board firmware that can't tell left from right (then only `hits` is known). */
  handAware: boolean;
  /** The board's current thresholds: how far up counts as right, how far down as left. */
  thresholds: IPegThresholds | null;
  /**
   * Board firmware that sets the hands from a left stick ("Set as left"): the left value (-1 = not set), and the
   * padding (left counts up to left + half; anything higher is right). Null for older firmware.
   */
  left: { value: number; half: number } | null;
  /** Each hole's empty (base) value, which the board measures itself; missing while it's still measuring. */
  empty: Record<number, number>;
  at: number;
};

/** How long the board has to show the new left value after "Set as left" before it counts as refused. */
const SET_LEFT_REPLY_MS = 4000;

/** Hands each hole has read correctly so far during this test. */
type Seen = Record<number, { L?: boolean; R?: boolean; any?: boolean }>;

/** A reading counts as stale after this long without an update (the board sends ~4 a second). */
const STALE_MS = 3000;
/** The board stops a test left idle for 90 s; while this screen is open it's renewed well before that. */
const RENEW_MS = 30_000;

/**
 * The board's `irSensorData`: `{ hardwareId, values: { "0": 812, … }, hits: { "0": false, … }, hands: { "0": "L" | "R" | "" },
 * baselines: { "0": 790, … }, pegDelta, threshold, hitWhenBelow }`.
 * Older firmware leaves out `hands`/`baselines` (no left/right), and the oldest leaves out `hits` too; then
 * it's worked out from the threshold when there is one.
 */
function parseReading(data: any, hardwareId: string): Reading | null {
  if (!data || typeof data !== "object") return null;
  if (typeof data.hardwareId === "string" && data.hardwareId.toUpperCase() !== hardwareId.toUpperCase()) return null;

  const rawValues = data.values ?? data;
  const values: Record<number, number> = {};
  if (Array.isArray(rawValues)) rawValues.forEach((v, i) => typeof v === "number" && (values[i] = v));
  else if (rawValues && typeof rawValues === "object") {
    for (const [k, v] of Object.entries(rawValues)) if (/^\d+$/.test(k) && typeof v === "number") values[Number(k)] = v;
  }
  if (Object.keys(values).length === 0) return null;

  const hits: Record<number, boolean> = {};
  const hands: Record<number, Hand | undefined> = {};
  const baselines: Record<number, number> = {};
  const handAware = !!data.hands && typeof data.hands === "object";
  const threshold = typeof data.threshold === "number" ? data.threshold : null;
  const below = data.hitWhenBelow !== false;
  for (const key of Object.keys(values)) {
    const i = Number(key);
    const reported = data.hits?.[key];
    if (typeof reported === "boolean") hits[i] = reported;
    else if (threshold !== null) hits[i] = below ? values[i] < threshold : values[i] > threshold;
    const hand = handAware ? data.hands[key] : undefined;
    if (hand === "L" || hand === "R") hands[i] = hand;
    const base = data.baselines?.[key];
    if (typeof base === "number") baselines[i] = base;
  }
  const thresholds =
    typeof data.pegRight === "number" && typeof data.pegLeft === "number"
      ? { right: data.pegRight, left: data.pegLeft, rightUp: data.rightUp !== false }
      : null;
  const ranges = data.ranges;
  const left =
    ranges && typeof ranges === "object" && typeof ranges.left === "number"
      ? { value: ranges.left, half: typeof ranges.half === "number" ? ranges.half : 100 }
      : null;
  const empty: Record<number, number> = {};
  if (data.empty && typeof data.empty === "object") {
    for (const [k, v] of Object.entries(data.empty)) if (/^\d+$/.test(k) && typeof v === "number") empty[Number(k)] = v;
  }
  return { values, hits, hands, baselines, handAware, thresholds, left, empty, at: Date.now() };
}

/** "+120" / "-95": how far a sensor is from its starting value, or the raw reading before that's known. */
function caption(reading: Reading | null, i: number) {
  const value = reading?.values[i];
  if (value === undefined) return "–";
  // Boards set from a left stick: the raw reading, the number "Set as left" stores.
  if (!reading?.handAware || reading.left) return String(value);
  const base = reading.baselines[i];
  if (base === undefined) return "…";
  const d = value - base;
  return d > 0 ? `+${d}` : String(d);
}

/** Live sensor readings for one module, drawn on its holes where they sit on the board. */
export default function SensorTestScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ macAddress: string; hardwareId: string; moduleIndex: string }>();
  const { macAddress, hardwareId } = params;
  const view = useModuleView(macAddress, hardwareId);
  const moduleNo = view.module?.index ?? (Number(params.moduleIndex) || 1);

  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [seen, setSeen] = useState<Seen>({});
  const [startedAt, setStartedAt] = useState(0);

  // While the test runs the owner is at the board, covering holes, not touching the phone. (Settings, Keep screen on.)
  useKeepScreenOn(running);
  const [now, setNow] = useState(Date.now());
  const runningRef = useRef(false);

  useWebSocket("sensore_troubleshoot_data", (payload: any) => {
    if (!runningRef.current) return;
    if (String(payload?.deviceId ?? "").toUpperCase() !== macAddress.toUpperCase()) return;
    const next = parseReading(payload?.data, hardwareId);
    if (!next) return;
    setReading(next);
    const covered = Object.entries(next.hits).filter(([, hit]) => hit).map(([k]) => Number(k));
    if (!covered.length) return;
    setSeen((prev) => {
      let changed = false;
      const out: Seen = { ...prev };
      for (const i of covered) {
        const hand = next.hands[i];
        const key = hand ?? "any";
        if (prev[i]?.[key]) continue;
        out[i] = { ...prev[i], [key]: true, any: true };
        changed = true;
      }
      return changed ? out : prev;
    });
  });

  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await masterDeviceService.troubleshootModule(macAddress, hardwareId, "sensor", moduleNo);
      runningRef.current = true;
      setRunning(true);
      setStartedAt(Date.now());
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [macAddress, hardwareId, moduleNo]);

  const stop = async () => {
    setBusy(true);
    runningRef.current = false;
    setRunning(false);
    try {
      await masterDeviceService.troubleshootModule(macAddress, hardwareId, "exit", moduleNo);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // ---------- Sensitivity (peg thresholds) ----------
  const [savingThresholds, setSavingThresholds] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  /**
   * "Set as left": the owner holds a left-hand stick in a hole and taps it. The board takes that hole's reading
   * as the left value (left sticks read lower: left counts up to it + the padding, anything higher is right) and
   * shows it in its next readings. It beeps an error and keeps the old value when no stick is in a hole.
   */
  // ---- Padding: how far above the left value still counts as left (slider) ----
  const PADDING_MIN = 20;
  const PADDING_MAX = 600;
  // While dragging, and until the board's readings show the new value: what the slider says.
  const [draftPadding, setDraftPadding] = useState<number | null>(null);
  const [savingPadding, setSavingPadding] = useState(false);
  const pendingPadding = useRef<{ value: number; at: number } | null>(null);
  const commitPadding = async (value: number) => {
    setDraftPadding(value);
    if (reading?.left && value === reading.left.half) {
      setDraftPadding(null);
      return;
    }
    setSavingPadding(true);
    setError(null);
    try {
      await masterDeviceService.setPegPadding(macAddress, value);
      pendingPadding.current = { value, at: Date.now() };
    } catch (e) {
      setError(getErrorMessage(e));
      setDraftPadding(null);
      setSavingPadding(false);
    }
  };
  // The board's answer: its readings carry the padding it now uses.
  useEffect(() => {
    const pending = pendingPadding.current;
    if (!pending || !reading?.left) return;
    if (reading.left.half === pending.value) {
      pendingPadding.current = null;
      setSavingPadding(false);
      setDraftPadding(null);
      setNotice(`Padding ±${pending.value}. Left counts up to ${Math.max(0, reading.left.value) + pending.value}${reading.left.value >= 0 ? "" : " above the left value"}.`);
    } else if (now - pending.at > SET_LEFT_REPLY_MS) {
      pendingPadding.current = null;
      setSavingPadding(false);
      setDraftPadding(null);
      setNotice("Padding saved. The arena uses it once it's back online.");
    }
  }, [reading, now]);

  const pendingLeft = useRef<{ before: number; at: number } | null>(null);
  const setAsLeft = async () => {
    if (!reading?.left) return;
    setSavingThresholds(true);
    setError(null);
    try {
      // The board reads `rightUp: false` as "Set as left" (the numbers aren't used).
      await masterDeviceService.setPegThresholds(macAddress, { right: reading.left.half, left: reading.left.half, rightUp: false });
      pendingLeft.current = { before: reading.left.value, at: Date.now() };
    } catch (e) {
      setError(getErrorMessage(e));
      setSavingThresholds(false);
    }
  };

  // The board's answer: the new left value in its readings, or nothing (no stick found).
  useEffect(() => {
    const pending = pendingLeft.current;
    if (!pending || !reading?.left) return;
    if (reading.left.value !== pending.before && reading.left.value >= 0) {
      pendingLeft.current = null;
      setSavingThresholds(false);
      setNotice(`Left stick set at ${reading.left.value}. Up to ${reading.left.value + reading.left.half} counts as left; higher is right.`);
    } else if (now - pending.at > SET_LEFT_REPLY_MS) {
      pendingLeft.current = null;
      setSavingThresholds(false);
      setError(
        pending.before >= 0 && reading.left.value === pending.before
          ? "The left value didn't change. Hold the left stick fully in a hole, then tap Set as left again."
          : "The arena didn't find a stick in any hole. Hold the left stick fully in a hole, then tap Set as left."
      );
    }
  }, [reading, now]);

  // Start streaming as soon as the module is known; stop when leaving.
  const moduleLoaded = !!view.module || (!view.loading && !view.error);
  useEffect(() => {
    if (!moduleLoaded) return;
    void start();
    return () => {
      if (runningRef.current) masterDeviceService.troubleshootModule(macAddress, hardwareId, "exit", moduleNo).catch(() => {});
      runningRef.current = false;
    };
  }, [moduleLoaded, start, macAddress, hardwareId, moduleNo]);

  // Keep the board streaming while the test is open. If something now stands in the way (a player started a
  // game, the board went offline) the test stops and says why, instead of popping up a question.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      masterDeviceService.troubleshootModule(macAddress, hardwareId, "sensor", moduleNo, { ask: false }).catch((e) => {
        runningRef.current = false;
        setRunning(false);
        setError(getErrorMessage(e));
      });
    }, RENEW_MS);
    return () => clearInterval(timer);
  }, [running, macAddress, hardwareId, moduleNo]);

  // Ticks so "stale" and "waiting" update without new data.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const header = <Header title="Sensor test" subtitle={`Peg board ${moduleNo}`} onBack={() => router.back()} />;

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

  const mappedIndexes = new Set(view.holes.map((h) => h.index));
  const unmapped = reading
    ? Object.keys(reading.values).map(Number).filter((i) => !mappedIndexes.has(i)).sort((a, b) => a - b)
    : [];
  const stale = running && (reading ? now - reading.at > STALE_MS : now - startedAt > STALE_MS * 2);
  const handAware = reading?.handAware ?? true;
  const coveredNow = reading ? view.holes.filter((h) => reading.hits[h.index]).length : 0;
  // With left/right, a hole is checked once both hands have read correctly in it.
  const isChecked = (i: number) => (handAware ? !!(seen[i]?.L && seen[i]?.R) : !!seen[i]?.any);
  const checkedCount = view.holes.filter((h) => isChecked(h.index)).length;
  // Still measuring a hole's empty value (the real one is in `empty` for boards set from a left stick).
  const measuring =
    !!reading?.handAware &&
    view.holes.some(
      (h) => reading.values[h.index] !== undefined && (reading.left ? reading.empty[h.index] : reading.baselines[h.index]) === undefined
    );
  const holeTone = (i: number) => {
    if (reading?.values[i] === undefined) return "muted" as const;
    const hand = reading.hands[i];
    if (hand === "L") return "left" as const;
    if (hand === "R") return "right" as const;
    return reading.hits[i] ? ("covered" as const) : ("default" as const);
  };

  const status = !running
    ? { label: "Paused", color: colors.textFaint }
    : stale
      ? { label: reading ? "No new readings" : "Waiting for the arena…", color: colors.warning }
      : { label: "Live", color: colors.accent };

  const padding = draftPadding ?? reading?.left?.half ?? 100;
  const leftValue = reading?.left && reading.left.value >= 0 ? reading.left.value : null;
  const cutoff = leftValue !== null ? leftValue + padding : null;
  const progress = view.holes.length ? checkedCount / view.holes.length : 0;
  // Live sticks and empty holes, for the zone bar.
  const sticks = view.holes.flatMap((h) => {
    const v = reading?.values[h.index];
    const hand = reading?.hands[h.index];
    return v !== undefined && (hand === "L" || hand === "R") ? [{ hole: h.index, value: v, hand }] : [];
  });
  const empties = reading?.left
    ? view.holes.flatMap((h) => (reading.empty[h.index] !== undefined && !reading.hands[h.index] ? [reading.empty[h.index]] : []))
    : [];

  return (
    <Screen scroll header={header}>
      {/* Live status */}
      <View style={[s.statusBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={[s.liveDot, { backgroundColor: status.color }]} />
        <View style={s.flex}>
          <AppText variant="bodyStrong">{status.label}</AppText>
          <AppText variant="caption" tone="muted">
            {reading ? `Updated ${Math.max(0, Math.round((now - reading.at) / 1000))}s ago` : running ? "Starting…" : "Tap play to read the sensors"}
          </AppText>
        </View>
        <Pressable
          onPress={running ? stop : start}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={running ? "Pause the test" : "Resume the test"}
          style={({ pressed }) => [s.playBtn, { backgroundColor: running ? colors.surfaceAlt : colors.accent }, pressed && s.pressed, busy && s.dim]}
        >
          <Ionicons name={running ? "pause" : "play"} size={18} color={running ? colors.text : colors.onAccent} />
        </Pressable>
      </View>

      {!view.mapped ? (
        <Banner tone="info" message="Holes aren't mapped yet, so the peg board's 12 sensors are shown in order." />
      ) : null}
      {error ? <Banner tone="danger" message={error} /> : null}
      {stale ? (
        <Banner
          tone="danger"
          message={reading ? "Readings stopped. Is the arena still online?" : "No readings yet. Check the arena is online and the peg board is connected."}
        />
      ) : null}
      {running && !stale && measuring ? (
        <Banner tone="info" message="Measuring each hole's empty value. Keep the holes empty for a moment." />
      ) : null}
      {notice ? <Banner tone="success" message={notice} /> : null}

      {/* The panel */}
      <View style={[s.boardCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <BoardCanvas cols={view.cols} rows={view.rows} cell={view.cell} others={view.others}>
          {view.holes.map((h) => {
            const value = reading?.values[h.index];
            const tone = holeTone(h.index);
            const hand = reading?.hands[h.index];
            const state = hand === "L" ? ", left hand" : hand === "R" ? ", right hand" : reading?.hits[h.index] ? ", covered" : "";
            return (
              <View
                key={h.index}
                style={cellStyle(h.x, h.y, view.cell, view.holeSize)}
                pointerEvents="none"
                accessibilityLabel={`Hole ${h.index + 1}: ${value ?? "no reading"}${state}`}
              >
                <HoleView
                  label={String(h.index + 1)}
                  caption={caption(reading, h.index)}
                  size={view.holeSize}
                  tone={tone}
                  badge={handBadge(seen[h.index], isChecked(h.index), handAware, view.holeSize, colors)}
                />
              </View>
            );
          })}
        </BoardCanvas>
        <View style={s.legendRow}>
          {handAware ? (
            <>
              <Legend color={colors.handLeft} label="Left" />
              <Legend color={colors.handRight} label="Right" />
            </>
          ) : (
            <Legend color={colors.accent} label="Covered" />
          )}
          <Legend color={colors.accentSoft} border={colors.accent} label="Empty" />
          <View style={s.legend}>
            <Ionicons name="checkmark-circle" size={13} color={colors.accentText} />
            <AppText variant="caption" tone="muted">
              Checked
            </AppText>
          </View>
        </View>
      </View>

      {/* Progress */}
      <View style={[s.progressCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={s.progressHead}>
          <View style={s.flex}>
            <AppText variant="overline" tone="muted">
              Checked
            </AppText>
            <AppText style={s.bigNumber}>
              {checkedCount}
              <AppText style={[s.bigOf, { color: colors.textFaint }]}> / {view.holes.length}</AppText>
            </AppText>
          </View>
          <View style={s.progressSide}>
            <AppText variant="overline" tone="muted">
              Pegs in now
            </AppText>
            <AppText style={s.bigNumber}>{coveredNow}</AppText>
          </View>
        </View>
        <View style={[s.progressTrack, { backgroundColor: colors.surfaceAlt }]}>
          <View style={[s.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.accent }]} />
        </View>
        <View style={s.progressFoot}>
          <AppText variant="caption" tone="muted" style={s.flex}>
            {handAware
              ? "Put a stick in every hole with each hand. A hole is checked once both hands read right."
              : "Cover each hole with your hand. It's checked once it has read covered."}
          </AppText>
          {Object.keys(seen).length ? (
            <Pressable onPress={() => setSeen({})} hitSlop={8} accessibilityRole="button">
              <AppText variant="label" tone="accent">
                Reset
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Left and right sticks */}
      {reading?.handAware ? (
        <View style={[s.handsCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={s.handsHead}>
            <View style={[s.handsIcon, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="hand-left" size={18} color={colors.accentText} />
            </View>
            <View style={s.flex}>
              <AppText variant="heading">Left and right sticks</AppText>
              <AppText variant="caption" tone="muted">
                {reading.left
                  ? leftValue !== null
                    ? "Left sticks read lower. Below the line is left, above it is right."
                    : "Set the left stick first: put one fully in any hole, then tap Set as left."
                  : "Update this arena's firmware to set the left stick from the app."}
              </AppText>
            </View>
          </View>

          {reading.left ? (
            <>
              <HandZones left={leftValue} padding={padding} sticks={sticks} empties={empties} />

              <View style={s.paddingHead}>
                <View style={s.flex}>
                  <AppText variant="overline" tone="muted">
                    Padding
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    How far above the left reading still counts as left
                  </AppText>
                </View>
                <View style={[s.paddingValue, { backgroundColor: colors.surfaceAlt }]}>
                  {savingPadding ? <Ionicons name="sync" size={12} color={colors.textMuted} /> : null}
                  <AppText style={s.paddingNumber}>±{padding}</AppText>
                </View>
              </View>
              <Slider
                value={padding}
                min={PADDING_MIN}
                max={PADDING_MAX}
                step={10}
                tickEvery={50}
                onChange={setDraftPadding}
                onCommit={commitPadding}
                disabled={!running || stale}
                accessibilityLabel="Left-hand padding"
              />
              <View style={s.scaleRow}>
                <AppText variant="caption" tone="faint">
                  Tight ±{PADDING_MIN}
                </AppText>
                <AppText variant="caption" tone="faint">
                  Loose ±{PADDING_MAX}
                </AppText>
              </View>

              <View style={[s.rule, { backgroundColor: colors.surfaceAlt }]}>
                <View style={s.ruleItem}>
                  <View style={[s.ruleDot, { backgroundColor: colors.handLeft }]} />
                  <AppText variant="label">Left</AppText>
                  <AppText variant="label" tone="muted">
                    {cutoff !== null ? `up to ${cutoff}` : "not set"}
                  </AppText>
                </View>
                <View style={s.ruleItem}>
                  <View style={[s.ruleDot, { backgroundColor: colors.handRight }]} />
                  <AppText variant="label">Right</AppText>
                  <AppText variant="label" tone="muted">
                    {cutoff !== null ? "no limit" : "—"}
                  </AppText>
                </View>
              </View>

              <Button
                title={savingThresholds ? "Setting…" : leftValue !== null ? "Set as left again" : "Set as left"}
                icon="hand-left"
                onPress={setAsLeft}
                loading={savingThresholds}
                disabled={!running || stale || measuring || savingThresholds}
              />
              <AppText variant="caption" tone="faint" align="center">
                Put a left-hand stick fully in any hole of this peg board, then tap. Every hole uses it.
              </AppText>
            </>
          ) : null}
        </View>
      ) : null}

      {unmapped.length > 0 ? (
        <View style={s.unmapped}>
          <AppText variant="overline" tone="muted">
            Sensors without a hole
          </AppText>
          <View style={s.chips}>
            {unmapped.map((i) => {
              const tone = holeTone(i);
              const fill =
                tone === "left" ? colors.handLeft : tone === "right" ? colors.handRight : tone === "covered" ? colors.accent : null;
              return (
                <View key={i} style={[s.chip, { backgroundColor: fill ?? colors.surfaceAlt, borderColor: colors.border }]}>
                  <AppText variant="caption" tone={fill ? "onAccent" : "muted"} style={tone === "left" || tone === "right" ? s.onHand : undefined}>
                    S{i + 1} · {caption(reading, i)}
                  </AppText>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

/**
 * Where the hands fall on the sensor's scale: the left zone (red) up to the left reading + padding, the right
 * zone (blue) above it. Sticks in holes now show as dots at their reading (in the hand the board read), empty
 * holes as grey ticks, so the owner can see whether the padding leaves room on both sides.
 */
function HandZones({
  left,
  padding,
  sticks,
  empties,
}: {
  left: number | null;
  padding: number;
  sticks: { hole: number; value: number; hand: "L" | "R" }[];
  empties: number[];
}) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  if (left === null) {
    return (
      <View style={[s.zonesEmpty, { borderColor: colors.border }]}>
        <Ionicons name="hand-left-outline" size={18} color={colors.textFaint} />
        <AppText variant="caption" tone="muted">
          The zones show here once the left stick is set.
        </AppText>
      </View>
    );
  }
  const cut = left + padding;
  const values = [left, cut, ...sticks.map((x) => x.value), ...empties];
  let lo = Math.max(0, Math.min(...values) - padding * 0.6);
  let hi = Math.max(...values) + padding * 0.8;
  if (hi - lo < padding * 3) {
    const mid = (hi + lo) / 2;
    lo = Math.max(0, mid - padding * 1.5);
    hi = lo + padding * 3;
  }
  const x = (v: number) => (width * (Math.min(hi, Math.max(lo, v)) - lo)) / (hi - lo);

  return (
    <View
      style={s.zones}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityLabel={`Left up to ${cut}; right is anything higher, no limit. ${sticks.length ? sticks.map((st) => `hole ${st.hole + 1} reads ${st.value}, ${st.hand === "L" ? "left" : "right"}`).join("; ") : "No sticks in now."}`}
    >
      {width > 0 ? (
        <>
          {/* Labels above: the left reading, and the cut-off */}
          <View style={s.zoneLabels}>
            <AppText variant="caption" style={[s.zoneLabel, { left: Math.max(0, x(left) - 30), color: colors.handLeftText }]}>
              L {left}
            </AppText>
            <AppText variant="caption" style={[s.zoneLabel, { left: Math.min(width - 60, Math.max(0, x(cut) - 30)), color: colors.text }]}>
              {cut}
            </AppText>
          </View>
          <View style={s.zoneBar}>
            <View style={[s.zoneLeft, { width: x(cut), backgroundColor: colors.handLeft }]} />
            <View style={[s.zoneRight, { left: x(cut), backgroundColor: colors.handRight }]} />
            {/* The left reading, and the band the padding adds above it */}
            <View style={[s.zonePad, { left: x(left), width: Math.max(2, x(cut) - x(left)), borderColor: colors.handLeft }]} />
            <View style={[s.zoneMark, { left: x(left) - 1, backgroundColor: colors.text }]} />
            <View style={[s.zoneCut, { left: x(cut) - 1.5, backgroundColor: colors.text }]} />
            {empties.map((v, i) => (
              <View key={`e${i}`} style={[s.zoneEmpty, { left: x(v) - 1, backgroundColor: colors.textFaint }]} />
            ))}
            {sticks.map((st) => (
              <View
                key={st.hole}
                style={[
                  s.zoneStick,
                  { left: x(st.value) - 8, backgroundColor: st.hand === "L" ? colors.handLeft : colors.handRight, borderColor: colors.surface },
                ]}
              >
                <AppText style={s.zoneStickText}>{st.hole + 1}</AppText>
              </View>
            ))}
          </View>
          <View style={s.zoneFoot}>
            <AppText variant="caption" tone="faint">
              {Math.round(lo)}
            </AppText>
            <AppText variant="caption" style={{ color: colors.handLeftText }}>
              ◀ LEFT
            </AppText>
            <AppText variant="caption" style={{ color: colors.handRightText }}>
              RIGHT ▶
            </AppText>
            <AppText variant="caption" tone="faint">
              ∞
            </AppText>
          </View>
        </>
      ) : null}
    </View>
  );
}

/**
 * A tick once the hole is checked; before that (left/right firmware), small L / R dots for each hand that has
 * already read correctly, so the owner can see which hand is still to try.
 */
function handBadge(
  seen: Seen[number] | undefined,
  checked: boolean,
  handAware: boolean,
  holeSize: number,
  colors: ReturnType<typeof useTheme>["colors"]
) {
  if (checked) return <Ionicons name="checkmark-circle" size={Math.max(14, holeSize * 0.32)} color={colors.accentText} />;
  if (!handAware || !(seen?.L || seen?.R)) return undefined;
  const dot = Math.max(12, holeSize * 0.26);
  return (
    <View style={s.handDots}>
      {(["L", "R"] as const)
        .filter((h) => seen[h])
        .map((h) => (
          <View
            key={h}
            style={[s.handDot, { width: dot, height: dot, borderRadius: dot / 2, backgroundColor: h === "L" ? colors.handLeft : colors.handRight }]}
          >
            <AppText style={[s.onHand, { fontSize: dot * 0.62, fontFamily: fonts.condensedBold }]}>{h}</AppText>
          </View>
        ))}
    </View>
  );
}



function Legend({ color, border, label }: { color: string; border?: string; label: string }) {
  return (
    <View style={s.legend}>
      <View style={[s.legendDot, { backgroundColor: color, borderColor: border ?? color }]} />
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.96 }] },
  dim: { opacity: 0.5 },
  statusBar: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: radius.lg, padding: 12, marginBottom: 12 },
  liveDot: { width: 10, height: 10, borderRadius: 5, marginLeft: 4 },
  playBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  boardCard: { borderWidth: 1, borderRadius: radius.lg, padding: 12, marginTop: 12, gap: 12 },
  legendRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 14 },
  legend: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
  progressCard: { borderWidth: 1, borderRadius: radius.lg, padding: 14, marginTop: 12, gap: 10 },
  progressHead: { flexDirection: "row", alignItems: "flex-end" },
  progressSide: { alignItems: "flex-end" },
  bigNumber: { fontFamily: fonts.display, fontSize: 32, lineHeight: 36 },
  bigOf: { fontFamily: fonts.display, fontSize: 20 },
  progressTrack: { height: 8, borderRadius: 4, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4 },
  progressFoot: { flexDirection: "row", alignItems: "center", gap: 12 },
  handsCard: { borderWidth: 1, borderRadius: radius.lg, padding: 16, marginTop: 12, gap: 14 },
  handsHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  handsIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  paddingHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  paddingValue: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  paddingNumber: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26 },
  scaleRow: { flexDirection: "row", justifyContent: "space-between", marginTop: -8 },
  rule: { flexDirection: "row", borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12, gap: 16 },
  ruleItem: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  ruleDot: { width: 10, height: 10, borderRadius: 5 },
  zones: { gap: 6 },
  zonesEmpty: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderStyle: "dashed", borderRadius: radius.md, padding: 12 },
  zoneLabels: { height: 16 },
  zoneLabel: { position: "absolute", width: 60, textAlign: "center", fontFamily: fonts.condensedBold, fontSize: 12 },
  zoneBar: { height: 26, justifyContent: "center" },
  zoneLeft: { position: "absolute", left: 0, height: 10, borderTopLeftRadius: 5, borderBottomLeftRadius: 5, opacity: 0.35 },
  zoneRight: { position: "absolute", right: 0, height: 10, borderTopRightRadius: 5, borderBottomRightRadius: 5, opacity: 0.35 },
  zonePad: { position: "absolute", height: 16, borderWidth: 1.5, borderStyle: "dashed", borderRadius: 4 },
  zoneMark: { position: "absolute", width: 2, height: 22, borderRadius: 1 },
  zoneCut: { position: "absolute", width: 3, height: 26, borderRadius: 1.5 },
  zoneEmpty: { position: "absolute", width: 2, height: 8, borderRadius: 1 },
  zoneStick: { position: "absolute", width: 16, height: 16, borderRadius: 8, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  zoneStickText: { color: "#FFFFFF", fontFamily: fonts.condensedBold, fontSize: 9 },
  zoneFoot: { flexDirection: "row", justifyContent: "space-between" },
  unmapped: { marginTop: 20, gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  handDots: { flexDirection: "row", gap: 2 },
  handDot: { alignItems: "center", justifyContent: "center" },
  onHand: { color: "#FFFFFF" },
});
