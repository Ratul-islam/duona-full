import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useWebSocket } from "../../../hooks/ws/useWebSocket";
import { usbFlashAvailable } from "../../flash/usbPort";
import { CancelledByOwner } from "../../masterDevice/gameGuard";
import { masterDeviceService } from "../../masterDevice/msterDevice.services";
import type { FirmwareTarget, IBoardFirmware, IFirmwareInfo, OtaState } from "../../masterDevice/msterDevice.types";
import { showAlert } from "../app/appAlert";
import { getErrorMessage } from "../auth/error";
import { AppText, Button, Card, Skeleton } from "../kit";
import { useTheme } from "../theme/theme";

/** `at`: when the board last reported (or the update was started). */
type Progress = {
  state: OtaState | "starting";
  percent: number;
  error: string | null;
  version: string | null;
  at: number;
  /** After a failed restart into the update: the version it's running instead. */
  running?: string | null;
};

/** After "installed", how long to wait for the board/module to come back reporting its new version. */
const DONE_WAIT_MS = 90_000;
/**
 * A running update that hasn't reported for this long has stopped (the command never arrived, or the board restarted
 * part-way). The board reports at least every few seconds, and gives up on a stalled download or a silent module
 * well within this.
 */
const STALE_MS = 60_000;

const isRunning = (p: Progress) => p.state !== "failed" && p.state !== "done";

/** The latest firmware can be sent over the air: newer, or the version is unknown (worth a try). */
const installable = (fw: IFirmwareInfo) => fw.installable ?? fw.updateAvailable;

/** Over the air won't work for this one: flash it over USB (Android only). */
const needsUsb = (fw: IFirmwareInfo, p: Progress | undefined) =>
  !fw.current || (p?.state === "failed" && /space|rolled_back/.test(p.error ?? ""));

/** Why an update failed, from the board's `ota_progress` error codes. Nothing is changed when one fails. */
const OTA_ERRORS: Record<string, string> = {
  busy: "The arena was busy (a game or another update).",
  power_save: "The arena is in power saving mode. Hold its power button for 5 seconds to wake it, then try again.",
  download: "The arena couldn't download the update. Check the server's FIRMWARE_BASE_URL is reachable from the arena.",
  download_stalled: "The download stopped part-way.",
  checksum: "The download arrived damaged.",
  space: "Not enough room for the update. Flash it over USB once with an OTA partition scheme.",
  write: "Writing the update failed.",
  install: "Installing the update failed.",
  module_offline: "The peg board isn't connected to the arena.",
  module_gone: "The peg board was removed from the arena.",
  module_no_answer: "The peg board stopped answering.",
  module_no_ack: "The peg board stopped answering.",
  module_checksum: "The update arrived at the peg board damaged.",
  module_space: "Not enough room on the peg board. Flash it over USB once with an OTA partition scheme.",
  module_write: "Writing the update on the peg board failed.",
  module_install: "Installing the update on the peg board failed.",
  module_seq: "The transfer to the peg board got out of step.",
  module_args: "The peg board didn't understand the update command.",
  module_not_ready: "The peg board had stopped waiting for the update.",
  module_size: "The update arrived at the peg board incomplete.",
  bad_command: "The arena didn't understand the update command.",
  no_answer: "The arena stopped reporting progress (it may have restarted).",
  // Reported after the restart into the update.
  rolled_back: "The new firmware didn't start, so it went back to the old one. Flash it over USB to see why.",
  old_version: "It restarted, but the new build reports another version: FW_VERSION in the sketch wasn't set to the release's version.",
  module_rolled_back: "The new firmware didn't start on the peg board, so it went back to the old one.",
  module_old_version: "The peg board restarted, but the new build reports another version: FW_VERSION in the sketch wasn't set to the release's version.",
  still_old: "It restarted but still reports its old version. The build may have FW_VERSION unchanged, or the new firmware didn't start.",
};

const failText = (p: Progress) =>
  `${OTA_ERRORS[p.error ?? ""] ?? `The update failed${p.error ? ` (${p.error})` : ""}.`} ${
    p.running ? `It's running ${p.running}.` : "It still runs its old firmware."
  }`;

const keyOf = (which: FirmwareTarget) => (which.target === "master" ? "master" : which.hardwareId);

type Row = { which: FirmwareTarget; label: string; fw: IFirmwareInfo };

/**
 * Everything that can update over the air, in the order to install it: the modules first (through the board's
 * current firmware, which already talks to them), then the board itself.
 */
const updatable = (rows: Row[]) =>
  [...rows.filter((r) => r.which.target === "module"), ...rows.filter((r) => r.which.target === "master")].filter(
    (r) => r.fw.updateAvailable && r.fw.current
  );

/**
 * The board's and each module's firmware version, newer releases, and installing them. Updates run one at a
 * time on the board; progress comes live from the board (`ota_progress`), and the new version once the board
 * or module is back on it (`device_update` / `firmware_changed`).
 */
export function FirmwareCard({
  macAddress,
  isOnline,
  boardVersion,
  modulesKey,
  autoUpdateAll = false,
}: {
  macAddress: string;
  isOnline: boolean;
  /** The board's reported version: when it changes (after an update and restart), the card reloads. */
  boardVersion?: string | null;
  /** Changes when modules are added or removed, so the card reloads. */
  modulesKey: string;
  /** Install every available update as soon as they're known (the owner already said yes in the app-open prompt). */
  autoUpdateAll?: boolean;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const canUseUsb = Platform.OS === "android" && usbFlashAvailable();
  const [info, setInfo] = useState<IBoardFirmware | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  /** "Check for updates" is asking the server (and GitHub) again. */
  const [rechecking, setRechecking] = useState(false);
  /** "Update all": what's still to install, one after another. */
  const [queue, setQueue] = useState<Row[]>([]);
  /** The updates the queue started, to stop it when one of them fails. */
  const queueStarted = useRef(new Set<string>());

  const load = useCallback(async (refresh = false) => {
    try {
      const res = await masterDeviceService.getFirmware(macAddress, { refresh });
      if (res?.data) setInfo(res.data);
      setLoadError(null);
    } catch (e) {
      setLoadError(getErrorMessage(e));
    }
  }, [macAddress]);

  useEffect(() => {
    void load();
  }, [load, modulesKey]);

  // The board came back on new firmware (it reports its version on every connect).
  const seenVersion = useRef(boardVersion);
  useEffect(() => {
    if (!boardVersion || boardVersion === seenVersion.current) return;
    seenVersion.current = boardVersion;
    setProgress((p) => {
      if (!p.master) return p;
      const { master, ...rest } = p;
      return rest;
    });
    void load();
  }, [boardVersion, load]);

  // An installed update whose new version never shows up (a build published without bumping FW_VERSION, or new
  // firmware that didn't start): after a while, say so as a failure instead of quietly showing the old version.
  useEffect(() => {
    const finished = Object.entries(progress).filter(([, p]) => p.state === "done").map(([k]) => k);
    if (!finished.length) return;
    const timer = setTimeout(() => {
      setProgress((p) => {
        const next = { ...p };
        for (const k of finished) if (next[k]?.state === "done") next[k] = { ...next[k], state: "failed", error: "still_old" };
        return next;
      });
      void load();
    }, DONE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [progress, load]);

  // An update that went quiet: show it as failed (so Update works again) and reload what the board reports.
  useEffect(() => {
    if (!Object.values(progress).some(isRunning)) return;
    const isStale = (v: Progress) => isRunning(v) && Date.now() - v.at > STALE_MS;
    const timer = setInterval(() => {
      if (!Object.values(progress).some(isStale)) return;
      setProgress((p) => {
        const next = { ...p };
        for (const [k, v] of Object.entries(p)) if (isStale(v)) next[k] = { ...v, state: "failed", error: "no_answer" };
        return next;
      });
      void load();
    }, 5000);
    return () => clearInterval(timer);
  }, [progress, load]);

  useWebSocket("ota_progress", (payload: any) => {
    if (String(payload?.deviceId ?? "").toUpperCase() !== macAddress.toUpperCase()) return;
    const d = payload?.data ?? {};
    const key = d.target === "module" ? d.hardwareId : "master";
    if (!key) return;
    setProgress((p) => ({
      ...p,
      [key]: {
        state: d.state,
        percent: Number(d.percent) || 0,
        error: d.error ?? null,
        version: d.version ?? null,
        running: d.running ?? null,
        at: Date.now(),
      },
    }));
  });

  // A module reported its new version after restarting.
  useWebSocket("firmware_changed", (payload: any) => {
    if (String(payload?.deviceId ?? "").toUpperCase() !== macAddress.toUpperCase()) return;
    const hardwareId = payload?.data?.hardwareId;
    setProgress((p) => {
      if (!hardwareId || !p[hardwareId]) return p;
      const { [hardwareId]: _, ...rest } = p;
      return rest;
    });
    void load();
  });

  // One update at a time: the board can't run two.
  const running = Object.values(progress).some(isRunning);

  /** Starts one update. False if it didn't start (refused, or the owner kept their game). */
  const start = useCallback(
    async (which: FirmwareTarget, version: string | null) => {
      const key = keyOf(which);
      setProgress((p) => ({ ...p, [key]: { state: "starting", percent: 0, error: null, version, at: Date.now() } }));
      try {
        await masterDeviceService.updateFirmware(macAddress, which);
        return true;
      } catch (e) {
        setProgress((p) => {
          const { [key]: _, ...rest } = p;
          return rest;
        });
        if (!(e instanceof CancelledByOwner)) showAlert("Couldn't start the update", getErrorMessage(e));
        return false;
      }
    },
    [macAddress]
  );

  const install = (which: FirmwareTarget, label: string, fw: IFirmwareInfo) => {
    const isBoard = which.target === "master";
    const how = `${isBoard ? "The arena downloads it and restarts" : "The arena sends it to the peg board, which then restarts"}: about 1–3 minutes. Keep it switched on until it's done.`;
    showAlert(
      fw.current ? `Update ${label}` : `Install on ${label}`,
      fw.current
        ? `Install ${fw.latest} (now ${fw.current})? ${how}${fw.notes ? `\n\n${fw.notes}` : ""}`
        : `Install ${fw.latest}? It hasn't reported which version it runs, so this may not work: firmware too old for over-the-air updates ignores it. ${how}\n\nIf nothing happens within a minute, flash it over USB.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: fw.current ? "Update" : "Install", onPress: () => void start(which, fw.latest) },
      ]
    );
  };

  const rows: Row[] = useMemo(
    () =>
      info
        ? [
            { which: { target: "master" }, label: "Arena", fw: info.master },
            ...info.modules.map((m) => ({ which: { target: "module", hardwareId: m.hardwareId } as FirmwareTarget, label: `Peg board ${m.index}`, fw: m })),
          ]
        : [],
    [info]
  );
  const pending = updatable(rows).filter((r) => {
    const p = progress[keyOf(r.which)];
    return !p || p.state === "failed";
  });
  const canUpdate = isOnline && !!info?.enabled;

  const beginQueue = useCallback((list: Row[]) => {
    queueStarted.current = new Set();
    setQueue(list);
  }, []);

  const updateAll = () => {
    const what = pending.map((r) => r.label).join(", ");
    showAlert(
      "Update everything?",
      `Installs ${pending[0]?.fw.latest} on ${what}, one after another (peg boards first, then the arena): a few minutes each. Keep the arena switched on until it's done.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Update all", onPress: () => beginQueue(pending) },
      ]
    );
  };

  // Opened from the app-open prompt: start once the versions are known.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoUpdateAll || autoStarted.current || !info || !canUpdate || running) return;
    autoStarted.current = true;
    const list = updatable(rows);
    if (list.length) beginQueue(list);
  }, [autoUpdateAll, info, canUpdate, running, rows, beginQueue]);

  // The queue: the next one once nothing's running. Stops when one fails or the board goes offline.
  useEffect(() => {
    if (!queue.length) return;
    if (Object.entries(progress).some(([k, p]) => queueStarted.current.has(k) && p.state === "failed") || !isOnline) {
      setQueue([]);
      return;
    }
    if (running) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    queueStarted.current.add(keyOf(next.which));
    void start(next.which, next.fw.latest).then((ok) => {
      if (!ok) setQueue([]);
    });
  }, [queue, progress, running, isOnline, start]);

  const recheck = async () => {
    setRechecking(true);
    await load(true);
    setRechecking(false);
  };

  const queued = new Set(queue.map((r) => keyOf(r.which)));

  return (
    <>
      {/* The page titles this section; only "Update all" sits above the card, when there's more than one update. */}
      {pending.length >= 2 && !running && !queue.length ? (
        <View style={s.sectionHeader}>
          <Button title="Update all" size="sm" variant="ghost" onPress={updateAll} disabled={!canUpdate} />
        </View>
      ) : null}
      <Card padded={false} style={s.group}>
        {info ? (
          <Summary info={info} rechecking={rechecking} onRecheck={recheck} />
        ) : !loadError ? (
          <View style={s.summary}>
            <Skeleton height={22} width="60%" />
            <Skeleton height={14} width="40%" style={s.skeletonGap} />
          </View>
        ) : null}
        {loadError ? (
          <View style={[s.row, info && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <AppText variant="caption" tone="danger" style={s.flex}>
              {loadError}
            </AppText>
            <Button title="Retry" variant="ghost" size="sm" onPress={() => void load()} />
          </View>
        ) : null}
        {rows.map(({ which, label, fw }) => {
          const p = progress[keyOf(which)];
          return (
            <View key={keyOf(which)} style={[s.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
              <View style={s.flex}>
                <AppText variant="bodyStrong">{label}</AppText>
                <AppText variant="caption" tone={statusTone(fw, p)} numberOfLines={3}>
                  {queued.has(keyOf(which)) ? `${fw.current} · ${fw.latest} next, after the update before it` : statusText(fw, p, info!)}
                </AppText>
              </View>
              <View style={s.rowActions}>
                {installable(fw) && (!p || p.state === "failed") && !queued.has(keyOf(which)) ? (
                  <Button
                    title={p?.state === "failed" ? "Retry" : fw.current ? "Update" : "Install"}
                    size="sm"
                    variant="secondary"
                    onPress={() => install(which, label, fw)}
                    disabled={running || queue.length > 0 || !canUpdate}
                  />
                ) : null}
                {canUseUsb && needsUsb(fw, p) ? (
                  <Button
                    title="USB"
                    icon="flash"
                    size="sm"
                    variant="secondary"
                    accessibilityLabel={`Flash ${label} over USB`}
                    onPress={() => router.push("/(app)/usb-flash")}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
        {info && (!info.enabled || !info.checked || !isOnline) ? (
          <View style={[s.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <AppText variant="caption" tone="muted">
              {!info.enabled
                ? "Firmware updates aren't set up on the server (FIRMWARE_REPO and FIRMWARE_BASE_URL)."
                : !info.checked
                  ? "Couldn't check GitHub for new firmware right now."
                  : "The arena is offline. Updates install while it's online."}
            </AppText>
          </View>
        ) : null}
      </Card>
    </>
  );
}

/** "just now", "5 min ago", "2 h ago" */
function ago(at: number) {
  const min = Math.floor((Date.now() - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ago`;
}

/** The board's installed and latest version side by side, what that means, and when it was checked. */
function Summary({ info, rechecking, onRecheck }: { info: IBoardFirmware; rechecking: boolean; onRecheck: () => void }) {
  const { colors } = useTheme();
  const fw = info.master;
  const status = !info.enabled
    ? { text: "Updates not set up", tone: "muted" as const, icon: "cloud-offline" as const }
    : !fw.current
      ? { text: "Version unknown", tone: "danger" as const, icon: "help-circle" as const }
      : !info.checked && !fw.latest
        ? { text: "Couldn't check", tone: "muted" as const, icon: "cloud-offline" as const }
        : fw.updateAvailable
          ? { text: "Update available", tone: "accent" as const, icon: "arrow-up-circle" as const }
          : { text: "Up to date", tone: "accent" as const, icon: "checkmark-circle" as const };
  const color = status.tone === "danger" ? colors.danger : status.tone === "accent" ? colors.accentText : colors.textMuted;
  return (
    <View style={s.summary}>
      <View style={s.versions}>
        <View style={s.version}>
          <AppText variant="caption" tone="muted">
            Installed
          </AppText>
          <AppText variant="title">{fw.current ?? "—"}</AppText>
        </View>
        <Ionicons name="arrow-forward" size={18} color={colors.textFaint} />
        <View style={s.version}>
          <AppText variant="caption" tone="muted">
            Latest
          </AppText>
          <AppText variant="title" tone={fw.updateAvailable ? "accent" : "default"}>
            {fw.latest ?? "—"}
          </AppText>
        </View>
      </View>
      <View style={s.statusLine}>
        <Ionicons name={status.icon} size={16} color={color} />
        <AppText variant="label" style={{ color }}>
          {status.text}
        </AppText>
        <AppText variant="caption" tone="faint" style={s.flex} numberOfLines={1}>
          {rechecking ? "· Checking…" : info.checkedAt ? `· Checked ${ago(info.checkedAt)}` : ""}
        </AppText>
      </View>
      {!fw.current && info.enabled ? (
        <AppText variant="caption" tone="muted">
          The arena hasn&apos;t reported its version: its firmware may be too old, or it can&apos;t reach the server. You can
          still install {fw.latest ?? "the latest firmware"} over Wi-Fi below, or flash it over USB.
        </AppText>
      ) : null}
      <Button title="Check for updates" icon="refresh" size="sm" variant="secondary" onPress={onRecheck} loading={rechecking} />
    </View>
  );
}

function statusText(fw: IFirmwareInfo, p: Progress | undefined, info: IBoardFirmware) {
  if (p) {
    const to = p.version ? ` ${p.version}` : "";
    switch (p.state) {
      case "starting":
        return `Starting the update to${to}…`;
      case "downloading":
        return `Downloading${to}… ${p.percent}%`;
      case "sending":
        return `Sending${to} to the peg board… ${p.percent}%`;
      case "installing":
        return `Installing${to}…`;
      case "done":
        return `Installed${to}. Restarting…`;
      case "failed":
        return failText(p);
    }
  }
  if (!fw.current) return installable(fw) && fw.latest ? `Version unknown · ${fw.latest} can be installed` : "Version unknown";
  if (fw.updateAvailable) return `${fw.current} · ${fw.latest} available`;
  if (!info.checked || !fw.latest) return fw.current;
  return `${fw.current} · Up to date`;
}

function statusTone(fw: IFirmwareInfo, p: Progress | undefined) {
  if (p?.state === "failed") return "danger" as const;
  if (p) return "accent" as const;
  if (fw.updateAvailable) return "accent" as const;
  return "muted" as const;
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: -8, marginBottom: 4 },
  group: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  rowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  summary: { padding: 12, gap: 8 },
  versions: { flexDirection: "row", alignItems: "center", gap: 16 },
  version: { flex: 1, gap: 2 },
  statusLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  skeletonGap: { marginTop: 8 },
});
