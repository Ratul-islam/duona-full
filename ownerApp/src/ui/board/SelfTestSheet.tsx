import React from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText, Button } from "../kit";
import { radius } from "../theme/colors";
import { useTheme } from "../theme/theme";
import { SENSORS_PER_MODULE } from "./Board";

/** One module in the board's `self_test_result`. Sensor numbers are hole numbers, from 0. */
export type SelfTestModule = {
  hardwareId: string;
  index: number;
  active: boolean;
  responding: boolean;
  ok: number[];
  covered: number[];
  missing: number[];
  mapped: number[];
};

export type SelfTestState =
  | { phase: "running" }
  | { phase: "done"; modules: SelfTestModule[] }
  | { phase: "failed"; error: string };

type Verdict = { tone: "ok" | "warning" | "danger"; title: string; lines: string[] };

const holes = (list: number[]) => (list.length === 1 ? `hole ${list[0] + 1}` : `holes ${list.map((n) => n + 1).join(", ")}`);

/**
 * What the owner needs to know about a module: only its mapped holes matter. The board's own report
 * (`m.mapped`) comes back empty both for a module that's genuinely never been mapped, and for one whose
 * layout hasn't reached the board yet (sync pending/failed) — those look the same on the wire. `configured`
 * is this module's holes as the app knows them (from its saved layout), so we can tell those two apart
 * instead of checking every unused sensor on a working module and calling it "needs attention".
 */
function assess(m: SelfTestModule, configured: number[]): Verdict {
  if (!m.responding) {
    return { tone: "danger", title: "Not responding", lines: ["Check that it has power and is paired with this arena."] };
  }

  const outOfSync = m.mapped.length === 0 && configured.length > 0;
  const all = Array.from({ length: SENSORS_PER_MODULE }, (_, i) => i);
  const relevant = m.mapped.length ? m.mapped : outOfSync ? configured : all;
  const covered = m.covered.filter((s) => relevant.includes(s));
  const missing = m.missing.filter((s) => relevant.includes(s));

  const lines: string[] = [];
  if (outOfSync) lines.push("This arena hasn't received this peg board's layout yet. Try “Sync layout to arena” in the arena’s menu.");
  if (covered.length) lines.push(`Stuck at the end of its range the whole test: ${holes(covered)}. A wiring fault, or something jammed against the sensor.`);
  if (missing.length) lines.push(`No reading from ${holes(missing)}. Its sensor chip wasn't found.`);
  if (!m.active) lines.push("Switched off, so it isn't used in games.");
  if (!m.mapped.length && !outOfSync) lines.push("Holes not mapped yet.");

  if (covered.length || missing.length) return { tone: "warning", title: "Needs attention", lines };
  if (outOfSync) return { tone: "warning", title: "Out of sync", lines };
  return {
    tone: "ok",
    title: "All good",
    lines: [`${relevant.length} ${relevant.length === 1 ? "sensor" : "sensors"} reading`, ...lines],
  };
}

/** The board's self-test: progress while it runs, then a report per module. */
export function SelfTestSheet({
  state,
  modules = [],
  onClose,
  onRetry,
}: {
  state: SelfTestState | null;
  /** The owner's own module list (with saved hole layouts), used to tell "never mapped" apart from "not synced yet". */
  modules?: { hardwareId: string; holePositions: { index: number }[] }[];
  onClose: () => void;
  onRetry: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const toneColor = { ok: colors.accentText, warning: colors.warning, danger: colors.danger };
  const toneIcon = { ok: "checkmark-circle", warning: "alert-circle", danger: "close-circle" } as const;

  const configuredByModule = new Map(modules.map((mod) => [mod.hardwareId, mod.holePositions.map((h) => h.index)]));
  const verdicts =
    state?.phase === "done" ? state.modules.map((m) => ({ m, v: assess(m, configuredByModule.get(m.hardwareId) ?? []) })) : [];
  const attention = verdicts.filter(({ v }) => v.tone !== "ok").length;

  return (
    <Modal visible={!!state} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={[s.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityLabel="Close">
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[s.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + 16 }]}
          accessibilityViewIsModal
        >
          <View style={[s.grabber, { backgroundColor: colors.borderStrong }]} />
          <View style={s.head}>
            <AppText variant="title" style={s.flex}>
              Self-test
            </AppText>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.textMuted} />
            </Pressable>
          </View>

          {state?.phase === "running" ? (
            <View style={s.center}>
              <ActivityIndicator size="large" color={colors.accentText} />
              <AppText variant="bodyStrong" align="center" style={s.gapTop}>
                Checking every peg board…
              </AppText>
              <AppText tone="muted" align="center">
                Each ring lights in turn. Keep hands and objects away from the holes for a few seconds.
              </AppText>
            </View>
          ) : state?.phase === "failed" ? (
            <View style={s.center}>
              <Ionicons name="cloud-offline" size={36} color={colors.danger} />
              <AppText tone="muted" align="center" style={s.gapTop}>
                {state.error}
              </AppText>
              <Button title="Try again" variant="secondary" onPress={onRetry} style={s.retry} />
            </View>
          ) : state?.phase === "done" ? (
            <>
              <AppText tone={attention ? "default" : "accent"} variant="bodyStrong" style={s.summary}>
                {verdicts.length === 0
                  ? "This arena has no peg boards to test."
                  : attention === 0
                    ? `All ${verdicts.length} ${verdicts.length === 1 ? "peg board" : "peg boards"} passed.`
                    : `${attention} of ${verdicts.length} ${verdicts.length === 1 ? "panel needs" : "panels need"} attention.`}
              </AppText>
              <ScrollView style={s.list} contentContainerStyle={s.listContent}>
                {verdicts.map(({ m, v }) => (
                  <View key={m.hardwareId} style={[s.row, { borderColor: colors.border }]}>
                    <Ionicons name={toneIcon[v.tone]} size={22} color={toneColor[v.tone]} />
                    <View style={s.flex}>
                      <AppText variant="bodyStrong">
                        Peg board {m.index} · <AppText variant="bodyStrong" style={{ color: toneColor[v.tone] }}>{v.title}</AppText>
                      </AppText>
                      {v.lines.map((line) => (
                        <AppText key={line} variant="caption" tone="muted">
                          {line}
                        </AppText>
                      ))}
                    </View>
                  </View>
                ))}
              </ScrollView>
              <Button title="Run again" variant="secondary" onPress={onRetry} style={s.retry} />
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    maxHeight: "85%",
    borderTopLeftRadius: radius.xl + 8,
    borderTopRightRadius: radius.xl + 8,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 12 },
  head: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  center: { alignItems: "center", paddingVertical: 32, paddingHorizontal: 12, gap: 6 },
  gapTop: { marginTop: 12 },
  summary: { marginBottom: 12 },
  list: { flexGrow: 0 },
  listContent: { gap: 10 },
  row: { flexDirection: "row", gap: 12, padding: 14, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  retry: { marginTop: 16 },
});
