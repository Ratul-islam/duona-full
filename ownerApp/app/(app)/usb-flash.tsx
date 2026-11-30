import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Platform, Pressable, StyleSheet, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { EspLoader, flashFirmware, type FlashProgress, type FlashStage } from "../../src/flash/espLoader";
import { FlashError } from "../../src/flash/flashImage";
import { firmwareService, type FirmwareReleases, type FlashTarget } from "../../src/flash/firmware.service";
import { hexAddress, identifyDevice, unidentifiedReason, type Identity } from "../../src/flash/identify";
import {
  ESPRESSIF_VID,
  keepScreenOn,
  listUsbDevices,
  openUsbPort,
  requestUsbPermission,
  usbDeviceLabel,
  usbFlashAvailable,
  type UsbPort,
  type UsbSerialDevice,
} from "../../src/flash/usbPort";
import { showAlert } from "../../src/ui/app/appAlert";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AppText, Banner, Button, Card, ErrorState, Header, Screen, Skeleton, StateView } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";
import { useTheme } from "../../src/ui/theme/theme";

const DEVICE_POLL_MS = 1500;
/** Polled this often just after a check restarted the chip, to tell its own restart from a device being swapped. */
const FAST_POLL_MS = 300;
/**
 * A chip on its own USB port (not a USB-serial chip) can drop off the bus and come back under a new id when the check
 * restarts it. That one isn't checked again (which would restart it again, and again): it's only taken to be the same
 * device when it dropped off right after the restart (DROP_MS) and came straight back (BACK_MS). Unplugging and
 * plugging in another device by hand doesn't fit that, so anything else plugged in is always checked afresh. The
 * flash checks the hardware once more before erasing anything, and flashes the firmware for what it finds.
 */
const DROP_MS = 1500;
const BACK_MS = 4000;
const TARGET_LABEL: Record<FlashTarget, string> = { master: "Arena", slave: "Peg board" };

type Run =
  | { step: "idle" }
  | { step: "download"; percent: number; target: FlashTarget; version: string }
  | { step: "flash"; progress: FlashProgress; target: FlashTarget; version: string }
  | { step: "done"; target: FlashTarget; version: string; chip: string; keptSettings: boolean; noOtaSlots: boolean }
  | { step: "failed"; message: string };

/** What's plugged in: a board or a module, found out by scanning its I2C bus (src/flash/identify.ts). */
type Check =
  | { deviceId: number; status: "checking" }
  | { deviceId: number; status: "done"; chip: string; identity: Identity }
  | { deviceId: number; status: "failed"; message: string };

/** The last check's restart of a chip on its own USB port, to recognise it coming back (see DROP_MS). */
type Restart = { deviceId: number; vendorId: number; at: number; droppedAt: number | null };

const STEPS: { key: "download" | FlashStage; label: string }[] = [
  { key: "download", label: "Download the firmware" },
  { key: "connecting", label: "Put the chip in flashing mode" },
  { key: "identifying", label: "Check it's the right hardware" },
  { key: "erasing", label: "Erase" },
  { key: "writing", label: "Write" },
  { key: "verifying", label: "Check what was written" },
  { key: "restarting", label: "Restart" },
];

/**
 * Flashes a board (master) or module (slave) over a USB cable plugged into the phone: for a new one, or one whose
 * firmware is too old to update over Wi-Fi. Writes a release's full flash image (bootloader, partition table and app),
 * so afterwards it reports its version and installs updates over the air (the board's page, Firmware).
 *
 * Which of the two it is isn't up to the owner: the app checks the hardware when it's plugged in (a module has its
 * sensor chips on I2C, a board doesn't), and again right before flashing. That last check decides: if it finds the
 * other kind (a different device was plugged in), that kind's firmware is flashed instead. Only when the check can't
 * tell does the owner choose, with a warning.
 */
export default function UsbFlashScreen() {
  const router = useRouter();

  const [releases, setReleases] = useState<FirmwareReleases | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [devices, setDevices] = useState<UsbSerialDevice[]>([]);
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [keepSettings, setKeepSettings] = useState(true);
  const [run, setRun] = useState<Run>({ step: "idle" });
  const [check, setCheck] = useState<Check | null>(null);
  /** The owner's pick, only when the check couldn't tell. */
  const [manualTarget, setManualTarget] = useState<FlashTarget | null>(null);

  const busy = run.step === "download" || run.step === "flash";
  const checking = check?.status === "checking";
  const identity = check?.status === "done" && check.deviceId === deviceId ? check.identity : null;
  const target: FlashTarget | null = identity ? (identity.target ?? manualTarget) : null;
  const available = Platform.OS === "android" && usbFlashAvailable();

  const loadReleases = useCallback(async () => {
    setLoadError(null);
    try {
      setReleases(await firmwareService.listReleases());
    } catch (e) {
      setLoadError(getErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    if (available) void loadReleases();
  }, [available, loadReleases]);

  const choices = useMemo(
    () => (target ? (releases?.releases ?? []).filter((r) => r.target === target && r.usb) : []),
    [releases, target]
  );
  const selected = choices.find((r) => r.version === version) ?? null;

  // The newest release for the target, until the owner picks another.
  useEffect(() => {
    if (!choices.some((r) => r.version === version)) setVersion(choices[0]?.version ?? null);
  }, [choices, version]);

  const loaderRef = useRef<EspLoader | null>(null);
  const checkSeq = useRef(0);
  const restart = useRef<Restart | null>(null);
  /** Polls right away (and fast from then on), so a restarted chip dropping off is seen when it happens. */
  const pollNow = useRef<() => void>(() => {});

  // What's plugged in, while nothing is being flashed. A single device is picked for the owner.
  useEffect(() => {
    if (!available || busy) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      clearTimeout(timer);
      const list = await listUsbDevices().catch(() => [] as UsbSerialDevice[]);
      polling = false;
      if (!alive) return;
      const r = restart.current;
      if (r && r.droppedAt == null && !list.some((d) => d.id === r.deviceId)) r.droppedAt = Date.now();
      setDevices(list);
      setDeviceId((id) => (list.some((d) => d.id === id) ? id : list.length === 1 ? list[0].id : null));
      const soonAfterRestart = r != null && Date.now() - r.at < DROP_MS + BACK_MS;
      timer = setTimeout(poll, soonAfterRestart ? FAST_POLL_MS : DEVICE_POLL_MS);
    };
    pollNow.current = () => void poll();
    void poll();
    return () => {
      alive = false;
      pollNow.current = () => {};
      clearTimeout(timer);
    };
  }, [available, busy]);

  const runCheck = useCallback(async (device: UsbSerialDevice) => {
    const seq = ++checkSeq.current;
    const current = () => seq === checkSeq.current;
    setManualTarget(null);
    restart.current = null;
    setCheck({ deviceId: device.id, status: "checking" });
    if (!device.hasPermission && !(await requestUsbPermission(device).catch(() => false))) {
      if (current())
        setCheck({ deviceId: device.id, status: "failed", message: "Allow Duonamic Arena Studio to use the USB device, then check again." });
      return;
    }
    let port: UsbPort | null = null;
    try {
      port = await openUsbPort(device);
      const loader = new EspLoader(port);
      loaderRef.current = loader;
      const { chip, identity } = await identifyDevice(loader);
      if (current()) {
        // identifyDevice has just restarted it.
        if (device.vendorId === ESPRESSIF_VID) restart.current = { deviceId: device.id, vendorId: device.vendorId, at: Date.now(), droppedAt: null };
        setCheck({ deviceId: device.id, status: "done", chip: chip.name, identity });
      }
      await port.close().catch(() => {});
      port = null;
      if (restart.current) pollNow.current();
    } catch (e) {
      if (current()) setCheck({ deviceId: device.id, status: "failed", message: e instanceof FlashError ? e.message : getErrorMessage(e) });
    } finally {
      loaderRef.current = null;
      await port?.close().catch(() => {});
    }
  }, []);

  // Check each newly picked device once (it restarts it, so not on every poll).
  useEffect(() => {
    if (!available || busy || run.step === "done" || checking || deviceId == null || check?.deviceId === deviceId) return;
    const device = devices.find((d) => d.id === deviceId);
    if (!device) return;
    // The chip just checked, back from its restart under a new id (see DROP_MS). Taken once, then never again.
    const r = restart.current;
    const now = Date.now();
    if (
      check?.status === "done" &&
      r &&
      r.deviceId === check.deviceId &&
      r.vendorId === device.vendorId &&
      r.droppedAt != null &&
      r.droppedAt - r.at <= DROP_MS &&
      now - r.droppedAt <= BACK_MS
    ) {
      restart.current = null;
      setCheck({ ...check, deviceId });
      return;
    }
    restart.current = null;
    void runCheck(device);
  }, [available, busy, run.step, checking, deviceId, devices, check, runCheck]);

  // Leaving mid-flash would leave the chip without working firmware.
  const warnBusy = useCallback(() => {
    showAlert("Flashing in progress", "Wait until it's done. Stopping part-way leaves it without working firmware until it's flashed again.");
  }, []);
  useEffect(() => {
    if (!busy) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      warnBusy();
      return true;
    });
    return () => sub.remove();
  }, [busy, warnBusy]);
  useEffect(() => () => loaderRef.current?.cancel(), []);

  const lastProgress = useRef("");
  const flash = async (device: UsbSerialDevice, expected: FlashTarget, ver: string, allowUnidentified: boolean) => {
    if (!device.hasPermission && !(await requestUsbPermission(device).catch(() => false))) {
      showAlert("USB access needed", "Allow Duonamic Arena Studio to use the USB device, then try again.");
      return;
    }
    // The firmware for what the hardware turns out to be: the chosen version if it's what the owner was shown, else
    // the newest for the other kind (what's plugged in may have changed since the check, or the check was stale).
    const versionFor = (t: FlashTarget) =>
      t === expected ? ver : (releases?.releases ?? []).find((r) => r.target === t && r.usb)?.version ?? null;
    const images = new Map<FlashTarget, Uint8Array>();
    let flashing: FlashTarget = expected;
    const getImage = async (t: FlashTarget) => {
      flashing = t;
      const cached = images.get(t);
      if (cached) return cached;
      const v = versionFor(t);
      if (!v) throw new FlashError("no_firmware", `This is a ${TARGET_LABEL[t].toLowerCase()}, and there's no ${TARGET_LABEL[t].toLowerCase()} firmware to flash yet. Nothing was changed.`);
      setRun({ step: "download", percent: 0, target: t, version: v });
      const image = await firmwareService.downloadFlashImage(t, v, (f) => setRun({ step: "download", percent: Math.round(f * 100), target: t, version: v }));
      images.set(t, image);
      return image;
    };

    restart.current = null; // what reappears after the flash's own restart is checked afresh
    setRun({ step: "download", percent: 0, target: expected, version: ver });
    void keepScreenOn(true);
    let port: UsbPort | null = null;
    try {
      await getImage(expected);
      port = await openUsbPort(device);
      const loader = new EspLoader(port);
      loaderRef.current = loader;
      const result = await flashFirmware(loader, getImage, { keepSettings, target: expected, allowUnidentified }, (progress) => {
        // Every block reports; re-render only when something visible changes.
        const key = `${progress.stage}:${progress.percent}`;
        if (key === lastProgress.current) return;
        lastProgress.current = key;
        setRun({ step: "flash", progress, target: flashing, version: versionFor(flashing) ?? ver });
      });
      setRun({
        step: "done",
        target: result.target,
        version: versionFor(result.target) ?? ver,
        chip: result.chip.name,
        keptSettings: result.plan.keepsSettings,
        noOtaSlots: result.plan.noOtaSlots,
      });
    } catch (e) {
      setRun({ step: "failed", message: e instanceof FlashError ? e.message : getErrorMessage(e) });
      // The flash's own check disagreed with the earlier one (another device plugged in?): look again.
      if (e instanceof FlashError && (e.code === "wrong_target" || e.code === "no_firmware")) setCheck(null);
    } finally {
      loaderRef.current = null;
      lastProgress.current = "";
      await port?.close().catch(() => {});
      void keepScreenOn(false);
    }
  };

  /** Back to the start for the next device: whatever is plugged in now is checked afresh, nothing carried over. */
  const flashAnother = () => {
    checkSeq.current++;
    restart.current = null;
    setCheck(null);
    setManualTarget(null);
    setDeviceId(null);
    setVersion(null);
    setRun({ step: "idle" });
  };

  const confirmFlash = () => {
    const device = devices.find((d) => d.id === deviceId);
    if (!device || !selected || !target || !identity) return;
    const unsure = identity.target === null;
    showAlert(
      `Flash ${TARGET_LABEL[target].toLowerCase()} firmware ${selected.version}?`,
      `${
        unsure
          ? `The app couldn't confirm this is a ${TARGET_LABEL[target].toLowerCase()}. Flashing the wrong firmware stops it working until it's flashed again.\n\n`
          : ""
      }It takes a minute or two. Keep the cable plugged in and this screen open until it's done.${
        keepSettings ? "" : "\n\nIts saved settings (Wi-Fi, owner and pairing) are erased, so you'll set it up again afterwards."
      }`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Flash", style: unsure ? "destructive" : "default", onPress: () => flash(device, target, selected.version, unsure) },
      ]
    );
  };

  const header = <Header title="Flash over USB" onBack={() => (busy ? warnBusy() : router.back())} />;

  if (!available) {
    return (
      <Screen scroll header={header}>
        <Card>
          {Platform.OS === "android" ? (
            <StateView
              icon="cloud-download"
              title="Update the app to flash over USB"
              message="This version of Duonamic Arena Studio can't use USB devices yet. Install the latest version, then try again."
            />
          ) : (
            <StateView
              icon="phone-portrait"
              title="Flashing over USB needs an Android phone"
              message="iPhones and iPads don't let apps use USB devices like these. Use an Android phone with a USB cable, or flash from a computer with the Arduino IDE."
            />
          )}
        </Card>
      </Screen>
    );
  }

  if (busy) {
    return (
      <Screen scroll header={header}>
        <ProgressCard run={run} />
      </Screen>
    );
  }

  if (run.step === "done") {
    return (
      <Screen scroll header={header}>
        <DoneCard run={run} onAgain={flashAnother} onSetUpBoard={() => router.replace("/(app)/add-device")} />
      </Screen>
    );
  }

  return (
    <Screen scroll header={header}>
      <AppText variant="body" tone="muted" style={s.intro}>
        For a new arena or peg board, or one whose firmware is too old to update over Wi-Fi. Plug it into this phone with a USB data
        cable. Afterwards, check its version and install updates over the air from the arena&apos;s page.
      </AppText>

      {run.step === "failed" ? <Banner tone="danger" message={run.message} /> : null}

      <SectionTitle>USB device</SectionTitle>
      {devices.length === 0 ? (
        <Card>
          <StateView
            icon="git-commit"
            title="Nothing plugged in"
            message="Connect the arena or peg board to this phone with a USB data cable (for a USB-A cable, use an OTG adapter). Some phones need OTG turned on in Settings."
          />
        </Card>
      ) : (
        <Card padded={false} style={s.group}>
          {devices.map((d, i) => {
            const { name, kind } = usbDeviceLabel(d);
            return (
              <ChoiceRow
                key={d.id}
                first={i === 0}
                selected={d.id === deviceId}
                onPress={() => !checking && setDeviceId(d.id)}
                title={name}
                subtitle={kind}
              />
            );
          })}
        </Card>
      )}

      {deviceId != null ? (
        <>
          <SectionTitle>What&apos;s plugged in</SectionTitle>
          <DetectCard
            check={check?.deviceId === deviceId ? check : null}
            manualTarget={manualTarget}
            onManualTarget={setManualTarget}
            onCheckAgain={() => {
              const device = devices.find((d) => d.id === deviceId);
              if (device) void runCheck(device);
            }}
          />
        </>
      ) : null}

      {target ? <SectionTitle>Firmware</SectionTitle> : null}
      {!target ? null : loadError ? (
        <ErrorState title="Couldn't load the firmware list" message={loadError} onRetry={loadReleases} />
      ) : !releases ? (
        <Card>
          <Skeleton height={18} width="40%" />
          <Skeleton height={14} width="70%" style={s.skeletonGap} />
        </Card>
      ) : !releases.enabled ? (
        <Banner tone="info" message="Firmware releases aren't set up on the server (FIRMWARE_REPO)." />
      ) : !releases.checked && choices.length === 0 ? (
        <ErrorState title="Couldn't check GitHub for firmware" message="Please try again shortly." onRetry={loadReleases} />
      ) : choices.length === 0 ? (
        <Card>
          <StateView
            icon="cube"
            title={`No ${TARGET_LABEL[target].toLowerCase()} firmware to flash yet`}
            message={`Publish a v… release with the ${target} sketch's .ino.merged.bin attached (see the backend's docs/mqtt.md).`}
          />
        </Card>
      ) : (
        <Card padded={false} style={s.group}>
          {choices.map((r, i) => (
            <ChoiceRow
              key={r.version}
              first={i === 0}
              selected={r.version === version}
              onPress={() => setVersion(r.version)}
              title={r.version}
              badge={i === 0 ? "Latest" : undefined}
              subtitle={r.publishedAt ? `Published ${new Date(r.publishedAt).toLocaleDateString()}` : undefined}
            />
          ))}
        </Card>
      )}
      {selected?.notes ? (
        <AppText variant="caption" tone="muted" style={s.notes} numberOfLines={6}>
          {selected.notes}
        </AppText>
      ) : null}

      <SettingsSwitch value={keepSettings} onChange={setKeepSettings} />

      <Button
        title={selected && target ? `Flash ${TARGET_LABEL[target].toLowerCase()} firmware ${selected.version}` : "Flash"}
        icon="flash"
        onPress={confirmFlash}
        disabled={!selected || !target || deviceId == null || checking}
        style={s.flashButton}
      />
      <AppText variant="caption" tone="faint" align="center" style={s.hint}>
        If it can&apos;t get into flashing mode: hold its BOOT button, press and release RESET (EN), let go of BOOT, then flash again.
      </AppText>
    </Screen>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <AppText variant="overline" tone="muted" style={s.sectionTitle}>
      {children}
    </AppText>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T | null;
  options: { value: T; label: string; hint: string }[];
  onChange: (v: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={s.segment}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              s.segmentItem,
              { borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.accentSoft : colors.surface },
              pressed && { opacity: 0.8 },
            ]}
          >
            <AppText variant="bodyStrong" tone={active ? "accent" : "default"}>
              {o.label}
            </AppText>
            <AppText variant="caption" tone="muted">
              {o.hint}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function ChoiceRow({
  title,
  subtitle,
  badge,
  selected,
  first,
  onPress,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  selected: boolean;
  first: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        s.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? colors.accentText : colors.textFaint} />
      <View style={s.flex}>
        <View style={s.titleLine}>
          <AppText variant="bodyStrong">{title}</AppText>
          {badge ? (
            <View style={[s.badge, { backgroundColor: colors.accentSoft }]}>
              <AppText variant="caption" tone="accent">
                {badge}
              </AppText>
            </View>
          ) : null}
        </View>
        {subtitle ? (
          <AppText variant="caption" tone="muted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function DetectCard({
  check,
  manualTarget,
  onManualTarget,
  onCheckAgain,
}: {
  check: Check | null;
  manualTarget: FlashTarget | null;
  onManualTarget: (t: FlashTarget) => void;
  onCheckAgain: () => void;
}) {
  const { colors } = useTheme();
  if (!check || check.status === "checking") {
    return (
      <Card>
        <View style={s.row0}>
          <ActivityIndicator color={colors.accentText} />
          <View style={s.flex}>
            <AppText variant="bodyStrong">Checking whether it&apos;s an arena or a peg board…</AppText>
            <AppText variant="caption" tone="muted">
              It restarts for a moment. Allow USB access if asked.
            </AppText>
          </View>
        </View>
      </Card>
    );
  }
  if (check.status === "failed") {
    return <ErrorState title="Couldn't check what's plugged in" message={check.message} onRetry={onCheckAgain} />;
  }
  const { identity, chip } = check;
  if (identity.target) {
    const board = identity.target === "master";
    return (
      <Card>
        <View style={s.row0}>
          <Ionicons name="checkmark-circle" size={22} color={colors.accentText} />
          <View style={s.flex}>
            <AppText variant="bodyStrong">{board ? "An arena" : "A peg board"}</AppText>
            <AppText variant="caption" tone="muted">
              {board
                ? `${chip} · no sensor chips on its I2C bus`
                : `${chip} · sensor chips at ${identity.found.map(hexAddress).join(", ")}`}
            </AppText>
          </View>
        </View>
      </Card>
    );
  }
  return (
    <View style={s.unsure}>
      <Banner tone="danger" message={`Couldn't tell whether this is an arena or a peg board. ${unidentifiedReason(identity, chip)}`} />
      <Button title="Check again" icon="refresh" variant="secondary" size="sm" onPress={onCheckAgain} />
      <AppText variant="caption" tone="muted">
        Only if you&apos;re sure, choose what it is. The wrong firmware stops it working until it&apos;s flashed again.
      </AppText>
      <Segmented
        value={manualTarget}
        options={[
          { value: "master", label: "Arena", hint: "The main board, with the display" },
          { value: "slave", label: "Peg board", hint: "A peg board" },
        ]}
        onChange={onManualTarget}
      />
    </View>
  );
}

function SettingsSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { colors } = useTheme();
  return (
    <Card style={s.switchCard}>
      <View style={s.row0}>
        <View style={s.flex}>
          <AppText variant="bodyStrong">Keep saved settings</AppText>
          <AppText variant="caption" tone="muted">
            {value
              ? "Wi-Fi, owner and pairing stay, so an arena that was set up reconnects by itself."
              : "Erased: you'll set it up (or pair it) again afterwards."}
          </AppText>
        </View>
        <Switch
          value={value}
          onValueChange={onChange}
          trackColor={{ true: colors.accent, false: colors.borderStrong }}
          thumbColor={colors.surface}
          accessibilityLabel="Keep saved settings"
        />
      </View>
    </Card>
  );
}

function ProgressCard({ run }: { run: Extract<Run, { step: "download" | "flash" }> }) {
  const { colors } = useTheme();
  const { target, version } = run;
  const current: "download" | FlashStage = run.step === "flash" ? run.progress.stage : "download";
  const currentIndex = STEPS.findIndex((st) => st.key === current);
  const percent = run.step === "download" ? run.percent : run.step === "flash" ? run.progress.percent : 0;
  const chip = run.step === "flash" ? run.progress.chip : undefined;
  const showBar = current === "download" || current === "writing";

  return (
    <Card>
      <AppText variant="title">
        Flashing {TARGET_LABEL[target].toLowerCase()} {version}
      </AppText>
      <AppText variant="caption" tone="muted" style={s.progressSub}>
        {chip ? `${chip} · ` : ""}Keep the cable plugged in and this screen open.
      </AppText>
      <View style={s.steps}>
        {STEPS.map((st, i) => {
          const done = i < currentIndex;
          const active = i === currentIndex;
          return (
            <View key={st.key} style={s.stepRow}>
              <Ionicons
                name={done ? "checkmark-circle" : active ? "ellipse" : "ellipse-outline"}
                size={18}
                color={done || active ? colors.accentText : colors.textFaint}
              />
              <AppText variant={active ? "bodyStrong" : "body"} tone={done || active ? "default" : "faint"} style={s.flex}>
                {st.label}
                {active && showBar ? ` · ${percent}%` : ""}
              </AppText>
            </View>
          );
        })}
      </View>
      {showBar ? (
        <View style={[s.bar, { backgroundColor: colors.surfaceAlt }]}>
          <View style={[s.barFill, { width: `${percent}%`, backgroundColor: colors.accent }]} />
        </View>
      ) : null}
    </Card>
  );
}

function DoneCard({
  run,
  onAgain,
  onSetUpBoard,
}: {
  run: Extract<Run, { step: "done" }>;
  onAgain: () => void;
  onSetUpBoard: () => void;
}) {
  const board = run.target === "master";
  const next = board
    ? run.keptSettings
      ? "If it was set up before, it reconnects to Wi-Fi by itself. A new arena: set it up over Bluetooth now."
      : "Set it up over Bluetooth now: Add an arena."
    : run.keptSettings
      ? "If it was paired before, it reconnects to its arena by itself. A new peg board: put the arena in pairing mode, then hold the peg board's BOOT button for 3 seconds."
      : "Pair it: put the arena in pairing mode, then hold the peg board's BOOT button for 3 seconds.";
  return (
    <Card>
      <StateView
        icon="checkmark-circle"
        title={`${board ? "Arena" : "Peg board"} firmware ${run.version} installed`}
        message={`Flashed and checked on the ${run.chip}. It has restarted.\n\n${next}\n\nFrom now on, check its version and install updates over the air from the arena's page.`}
      />
      {run.noOtaSlots ? (
        <Banner
          tone="danger"
          message="This firmware was built with a partition scheme that has no OTA slot, so it can't update over Wi-Fi. Build it with an OTA scheme (see docs/mqtt.md)."
        />
      ) : null}
      <View style={s.doneActions}>
        {board ? <Button title="Set up an arena" icon="bluetooth" onPress={onSetUpBoard} /> : null}
        <Button title="Flash another" variant="secondary" onPress={onAgain} />
      </View>
    </Card>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  intro: { marginTop: 4, marginBottom: 16 },
  sectionTitle: { marginTop: 20, marginBottom: 10 },
  segment: { flexDirection: "row", gap: 10 },
  segmentItem: { flex: 1, padding: 14, borderRadius: radius.lg, borderWidth: 1, gap: 2 },
  group: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  row0: { flexDirection: "row", alignItems: "center", gap: 12 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  notes: { marginTop: 8, paddingHorizontal: 4 },
  skeletonGap: { marginTop: 10 },
  switchCard: { marginTop: 20 },
  flashButton: { marginTop: 24 },
  hint: { marginTop: 12, paddingHorizontal: 12 },
  progressSub: { marginTop: 4 },
  steps: { marginTop: 18, gap: 12 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  bar: { height: 8, borderRadius: radius.pill, marginTop: 18, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: radius.pill },
  doneActions: { gap: 10, marginTop: 8 },
  unsure: { gap: 10 },
});
