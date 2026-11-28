import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useAnimatedValue,
} from "react-native";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Buffer } from "buffer";

import { BOARD_NOTIFY_UUID, BOARD_SERVICE_UUID, BOARD_WRITE_UUID, bleManager } from "../../src/ble/bleManager";
import { useAuthStore } from "../../src/auth/auth.store";
import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { isSuccess, type IDevice } from "../../src/masterDevice/msterDevice.types";
import { useWebSocket } from "../../hooks/ws/useWebSocket";
import { AppText, Banner, Button, Card, Header, Screen, TextField } from "@/src/ui/kit";
import { radius } from "@/src/ui/theme/colors";
import { useTheme } from "@/src/ui/theme/theme";

// Setup protocol (backend/docs/mqtt.md, "Onboarding"), over the board's UART service, on one Bluetooth connection:
//   AUTH:<setup password>\n                              -> AUTH:OK | AUTH:FAIL
//   SCAN\n                                               -> SCAN:START, NET:<rssi>:<secure>:<ssid>…, SCAN:END:<n>
//   SSID:<ssid>,PASS:<password>,USER:<owner id>\n        -> SAVED, then the board restarts
// The board then joins Wi-Fi and registers itself over MQTT with `device_reg` carrying the owner id; the app waits
// for the backend to report it online.
const LINE_GAP_MS = 500;
const REQUESTED_MTU = 185;
// The board keeps at most 159 characters of a line.
const MAX_LINE = 159;
// How long to wait for the board's reply to each line.
const REPLY_WAIT_MS = 5000;
// A Wi-Fi scan takes the board a few seconds, plus a notification per network.
const SCAN_WAIT_MS = 20_000;
// Older firmware doesn't reply; then a restart (the link dropping) is the only sign it took the settings.
// Android can take up to ~20 s to notice a board that restarted without closing the link.
const RESTART_WAIT_MS = 25_000;
// The board tries Wi-Fi for 60 s before giving up and going back to Bluetooth setup.
const REGISTER_TIMEOUT_MS = 90_000;
const POLL_MS = 5000;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The lines are split on "," and end at a newline, so neither can appear inside a value.
const hasReservedChars = (value: string) => /[,\r\n]/.test(value);

/** "Board-1A2B" → ":1A:2B", the end of the board's id (its Wi-Fi MAC). Null for other names. */
function macSuffixFromName(name?: string) {
  const match = /^Board-([0-9A-F]{2})([0-9A-F]{2})$/i.exec(name ?? "");
  return match ? `:${match[1]}:${match[2]}`.toUpperCase() : null;
}

type Phase = "unlock" | "unlocking" | "networks" | "sending" | "registering" | "done" | "failed";
type Failure = { title: string; message: string; tips?: string[] };
type IconName = React.ComponentProps<typeof Ionicons>["name"];
type WifiNetwork = { ssid: string; rssi: number; secure: boolean };

/** One Bluetooth connection to the board, kept from unlocking until the Wi-Fi details are sent. */
type Session = {
  replies: string[];
  restarted: boolean;
  packetSize: number;
  hasReplies: boolean;
  subs: { remove: () => void }[];
};

/** `NET:<rssi>:<secure>:<ssid>`; the name may itself contain ':'. */
function parseNetwork(line: string): WifiNetwork | null {
  const m = /^NET:(-?\d+):([01]):(.+)$/.exec(line);
  return m ? { rssi: Number(m[1]), secure: m[2] === "1", ssid: m[3] } : null;
}

/** 1–4 bars, like a phone's Wi-Fi icon. */
const barsFor = (rssi: number) => (rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -78 ? 2 : 1);

export default function WifiProvisionScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ deviceId: string; name: string }>();
  const deviceId = params.deviceId;
  const boardName = params.name || "Duonamic arena";
  const macSuffix = macSuffixFromName(params.name);

  const { colors } = useTheme();
  const user = useAuthStore((st) => st.user);
  const refreshUser = useAuthStore((st) => st.refreshUser);

  const [phase, setPhase] = useState<Phase>("unlock");
  const [setupPassword, setSetupPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [registered, setRegistered] = useState<IDevice | null>(null);

  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanSupported, setScanSupported] = useState(true);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [selected, setSelected] = useState<WifiNetwork | null>(null);
  // Typing a network name: a hidden network, or firmware that can't scan.
  const [manual, setManual] = useState(false);
  const [manualSsid, setManualSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [linkLost, setLinkLost] = useState(false);
  // The pop-up with the chosen network's password.
  const [joinOpen, setJoinOpen] = useState(false);

  // When the setup was sent; a board seen online after this is the one we just set up.
  const startedAt = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const session = useRef<Session | null>(null);

  const closeSession = useCallback(() => {
    session.current?.subs.forEach((sub) => sub.remove());
    session.current = null;
  }, []);

  useEffect(() => {
    return () => {
      closeSession();
      bleManager.cancelDeviceConnection(deviceId).catch(() => {});
    };
  }, [deviceId, closeSession]);

  const isOurBoard = useCallback(
    (device?: Partial<IDevice> | null) => {
      if (!device?.macAddress || !device.isOnline) return false;
      if (macSuffix && !device.macAddress.toUpperCase().endsWith(macSuffix)) return false;
      const seen = device.lastSeenAt ? new Date(device.lastSeenAt).getTime() : 0;
      // A little slack for clock differences between the phone and the server.
      return seen >= startedAt.current - 15_000;
    },
    [macSuffix]
  );

  const finish = useCallback(
    (device: IDevice) => {
      if (phaseRef.current !== "registering" || !isOurBoard(device)) return;
      setRegistered(device);
      setPhase("done");
    },
    [isOurBoard]
  );

  // The backend announces the board on the socket as soon as it registers.
  useWebSocket("device_update", (payload) => finish(payload?.data));

  // Fallback in case the socket missed it, plus the time limit.
  useEffect(() => {
    if (phase !== "registering") return;
    const poll = setInterval(async () => {
      try {
        const response = await masterDeviceService.getAllDevices();
        const devices: IDevice[] = isSuccess(response) ? (response.data?.devices ?? []) : [];
        const match = devices.find(isOurBoard);
        if (match) finish(match);
      } catch {
        // Offline for a moment; the next poll or the socket will catch it.
      }
    }, POLL_MS);
    const timeout = setTimeout(() => {
      if (phaseRef.current !== "registering") return;
      setFailure({
        title: "The arena didn't come online",
        message: "It received the settings but hasn't registered with your account yet.",
        tips: [
          "Check the Wi-Fi password. The arena goes back to Bluetooth setup after 60 s if it can't connect.",
          "Use a 2.4 GHz network. The arena can't join 5 GHz-only networks.",
          "If this arena was set up by another account, that owner has to remove it first.",
        ],
      });
      setPhase("failed");
    }, REGISTER_TIMEOUT_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(timeout);
    };
  }, [phase, isOurBoard, finish]);

  /** Writes one line, split into packets that fit the connection's MTU. The board joins them up to the newline. */
  const writeLine = async (line: string, packetSize: number) => {
    const bytes = Buffer.from(`${line}\n`, "utf8");
    for (let offset = 0; offset < bytes.length; offset += packetSize) {
      await bleManager.writeCharacteristicWithResponseForDevice(
        deviceId,
        BOARD_SERVICE_UUID,
        BOARD_WRITE_UUID,
        // Wrapped again: on Hermes `subarray` returns a plain Uint8Array, whose toString ignores "base64".
        Buffer.from(bytes.subarray(offset, offset + packetSize)).toString("base64")
      );
    }
  };

  /** Waits for the board's next reply that starts with one of `prefixes`. Null on timeout or disconnect. */
  const waitForReply = async (sess: Session, prefixes: string[], ms = REPLY_WAIT_MS) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const index = sess.replies.findIndex((r) => prefixes.some((p) => r.startsWith(p)));
      if (index !== -1) return sess.replies.splice(index, 1)[0];
      if (sess.restarted) return null;
      await delay(100);
    }
    return null;
  };

  const openSession = async (): Promise<Session> => {
    if (session.current && !session.current.restarted) return session.current;
    closeSession();
    const sess: Session = { replies: [], restarted: false, packetSize: 20, hasReplies: false, subs: [] };
    let device = (await bleManager.devices([deviceId]))[0];
    if (!(await bleManager.isDeviceConnected(deviceId))) {
      device = await bleManager.connectToDevice(deviceId, { requestMTU: REQUESTED_MTU });
      await device.discoverAllServicesAndCharacteristics();
    }
    sess.packetSize = Math.max(20, (device?.mtu ?? 23) - 3);

    sess.subs.push(
      bleManager.onDeviceDisconnected(deviceId, () => {
        sess.restarted = true;
        // While the owner is choosing a network, a dropped link has to be reconnected before sending.
        if (phaseRef.current === "networks") {
          setLinkLost(true);
          setJoinOpen(false);
        }
      })
    );

    // Current firmware answers each line on the notify characteristic.
    const characteristics = await bleManager.characteristicsForDevice(deviceId, BOARD_SERVICE_UUID).catch(() => []);
    sess.hasReplies = characteristics.some((c) => c.uuid.toLowerCase() === BOARD_NOTIFY_UUID);
    if (sess.hasReplies) {
      let pending = "";
      sess.subs.push(
        bleManager.monitorCharacteristicForDevice(deviceId, BOARD_SERVICE_UUID, BOARD_NOTIFY_UUID, (err, c) => {
          if (err || !c?.value) return;
          pending += Buffer.from(c.value, "base64").toString("utf8");
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) if (line.trim()) sess.replies.push(line.trim());
        })
      );
      await delay(300); // let the subscription settle before the first write
    }
    session.current = sess;
    return sess;
  };

  // ---------- Step 1: unlock ----------

  const unlock = async () => {
    setFormError(null);
    const password = setupPassword.trim();
    if (!password) return setFormError("Enter the arena's setup password.");
    if (hasReservedChars(password)) return setFormError("The setup password can't contain a comma or a line break.");

    setPhase("unlocking");
    try {
      const sess = await openSession();
      await writeLine(`AUTH:${password}`, sess.packetSize);
      if (sess.hasReplies) {
        const auth = await waitForReply(sess, ["AUTH:"]);
        if (auth === "AUTH:FAIL") {
          setPhase("unlock");
          return setFormError("Wrong setup password. Check it and try again.");
        }
        if (!auth) throw new Error("no answer");
      } else {
        await delay(LINE_GAP_MS);
      }
      setLinkLost(false);
      setPhase("networks");
      if (sess.hasReplies) void scan(sess);
      else {
        // Firmware from before replies can't scan either.
        setScanSupported(false);
        setManual(true);
      }
    } catch (e) {
      if (__DEV__) console.log("[provision] unlock failed", (e as any)?.message);
      closeSession();
      setPhase("unlock");
      setFormError("Couldn't reach the arena over Bluetooth. Move closer to it and try again.");
    }
  };

  // ---------- Step 2: pick a network ----------

  const scan = async (sess: Session | null = session.current) => {
    if (!sess || sess.restarted) return setLinkLost(true);
    setScanning(true);
    setScanNote(null);
    sess.replies = sess.replies.filter((r) => !r.startsWith("NET:") && !r.startsWith("SCAN:"));
    try {
      await writeLine("SCAN", sess.packetSize);
      const start = await waitForReply(sess, ["SCAN:START", "ERR:"]);
      if (!start || start.startsWith("ERR:")) {
        // Firmware without SCAN answers ERR:FORMAT: type the name instead.
        if (start) {
          setScanSupported(false);
          setManual(true);
        } else setScanNote("The arena didn't answer. Try scanning again.");
        return;
      }
      const end = await waitForReply(sess, ["SCAN:END"], SCAN_WAIT_MS);
      const found: WifiNetwork[] = [];
      sess.replies = sess.replies.filter((r) => {
        const net = r.startsWith("NET:") ? parseNetwork(r) : null;
        if (net) found.push(net);
        return !r.startsWith("NET:");
      });
      setNetworks(found.sort((a, b) => b.rssi - a.rssi));
      if (!end) setScanNote("The scan didn't finish, so the list may be incomplete. Scan again to refresh it.");
      // A network picked before still there? Keep it; otherwise clear the choice.
      setSelected((sel) => (sel && found.some((n) => n.ssid === sel.ssid) ? sel : null));
    } catch {
      setScanNote("Couldn't ask the arena to scan. Move closer and try again.");
    } finally {
      setScanning(false);
    }
  };

  const choose = (net: WifiNetwork) => {
    setFormError(null);
    setManual(false);
    setSelected(net);
    setWifiPassword("");
    setJoinOpen(true);
  };

  const chooseManual = () => {
    setFormError(null);
    setSelected(null);
    setManual(true);
    setWifiPassword("");
    setJoinOpen(true);
  };

  // ---------- Step 3: send ----------

  const sendWifi = async () => {
    setFormError(null);
    const name = manual ? manualSsid.trim() : (selected?.ssid ?? "");
    if (!name) return setFormError(manual ? "Enter the Wi-Fi network name." : "Pick a Wi-Fi network.");
    if (hasReservedChars(name) || hasReservedChars(wifiPassword)) {
      return setFormError("The arena can't accept a comma or a line break in the Wi-Fi name or password.");
    }
    const needsPassword = manual ? false : !!selected?.secure;
    if (needsPassword && wifiPassword.length < 8) return setFormError("Wi-Fi passwords are at least 8 characters.");

    // The board needs its owner's account id to register itself.
    let ownerId = user?.id;
    if (!ownerId) {
      await refreshUser().catch(() => null);
      ownerId = useAuthStore.getState().user?.id;
    }
    if (!ownerId) return setFormError("Couldn't load your account. Check your connection and try again.");

    const wifiLine = `SSID:${name},PASS:${wifiPassword},USER:${ownerId}`;
    if (wifiLine.length > MAX_LINE) return setFormError("The Wi-Fi name and password are too long for the arena.");

    const sess = session.current;
    if (!sess || sess.restarted) return setLinkLost(true);

    const fail = (message: string) => {
      setPhase("networks");
      setFormError(message);
    };

    setPhase("sending");
    startedAt.current = Date.now();
    let sentWifiLine = false;
    try {
      sentWifiLine = true;
      await writeLine(wifiLine, sess.packetSize);
    } catch (e) {
      if (__DEV__) console.log("[provision] write failed", (e as any)?.errorCode, (e as any)?.message);
      // The board restarts right after the Wi-Fi line, so the last write can fail with "disconnected".
      // If the board said SAVED or dropped off, it got the line.
      if (!sess.replies.some((r) => r.startsWith("SAVED")) && !sess.restarted) {
        const until = Date.now() + 3000;
        while (!sess.restarted && Date.now() < until) {
          if (!(await bleManager.isDeviceConnected(deviceId).catch(() => false))) sess.restarted = true;
          else await delay(250);
        }
      }
      if (!sentWifiLine || (!sess.restarted && !sess.replies.some((r) => r.startsWith("SAVED")))) {
        return fail("Couldn't send the Wi-Fi details over Bluetooth. Move closer to the arena and try again.");
      }
    }

    if (sess.hasReplies) {
      const result = await waitForReply(sess, ["SAVED", "ERR:"]);
      if (result === "ERR:AUTH") return fail("The arena asked for its setup password again. Go back and unlock it.");
      if (result?.startsWith("ERR:")) return fail("The arena couldn't read the Wi-Fi details. Try again.");
      // No reply but it restarted: the reply was lost with the link. Neither: something went wrong.
      if (!result && !sess.restarted) return fail("The arena didn't confirm the settings. Move closer and try again.");
    } else {
      // Older firmware: a board that took the settings restarts and drops the link.
      const until = Date.now() + RESTART_WAIT_MS;
      while (!sess.restarted && Date.now() < until) await delay(250);
      if (!sess.restarted) return fail("The arena didn't confirm the settings. Check the setup password and try again.");
    }

    closeSession();
    bleManager.cancelDeviceConnection(deviceId).catch(() => {});
    setJoinOpen(false);
    setPhase("registering");
  };

  const restart = () => {
    closeSession();
    setFailure(null);
    setNetworks(null);
    setSelected(null);
    setManual(false);
    setLinkLost(false);
    setJoinOpen(false);
    setPhase("unlock");
  };

  const flowActive = phase === "unlocking" || phase === "sending" || phase === "registering";
  const step = phase === "unlock" || phase === "unlocking" ? 0 : phase === "networks" || phase === "sending" ? 1 : phase === "done" ? 3 : 2;
  const chosenName = manual ? manualSsid.trim() : selected?.ssid;

  return (
    <Screen scroll header={<Header title="Set up arena" onBack={flowActive ? undefined : () => router.back()} />} contentStyle={s.content}>
      <BoardBadge name={boardName} />
      {phase !== "failed" ? <ProgressSteps active={step} /> : null}

      {/* Step 1: unlock the board with its setup password */}
      {phase === "unlock" || phase === "unlocking" ? (
        <Card>
          {formError ? <Banner tone="danger" message={formError} /> : null}
          <AppText variant="title">Unlock the arena</AppText>
          <AppText variant="caption" tone="muted" style={s.sectionHint}>
            Enter the setup password printed on the arena or in its manual. The arena then looks for Wi-Fi networks.
          </AppText>
          <TextField
            label="Setup password"
            icon="key"
            placeholder="Arena setup password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={phase === "unlock"}
            value={setupPassword}
            onChangeText={(text) => {
              setSetupPassword(text);
              setFormError(null);
            }}
            returnKeyType="go"
            onSubmitEditing={unlock}
          />
          <Button
            title={phase === "unlocking" ? "Unlocking…" : "Unlock"}
            icon="lock-open"
            onPress={unlock}
            loading={phase === "unlocking"}
            style={s.submit}
          />
        </Card>
      ) : null}

      {/* Step 2: pick a Wi-Fi network the board can see */}
      {phase === "networks" || phase === "sending" ? (
        <>
          {linkLost ? (
            <Card style={s.lostCard}>
              <Banner tone="danger" message="Lost the Bluetooth connection to the arena. Keep the phone close and reconnect." />
              <Button title="Reconnect" icon="bluetooth" onPress={restart} />
            </Card>
          ) : null}

          <View style={s.listHeader}>
            <View style={s.flex}>
              <AppText variant="title">Choose Wi-Fi</AppText>
              <AppText variant="caption" tone="muted">
                {scanSupported ? "Networks your arena can see. It needs 2.4 GHz Wi-Fi." : "This arena can't scan. Type the network name."}
              </AppText>
            </View>
            {scanSupported ? (
              <Button title="Scan" icon="refresh" variant="secondary" size="sm" onPress={() => scan()} loading={scanning} disabled={phase === "sending"} />
            ) : null}
          </View>

          {scanNote ? <Banner tone="info" message={scanNote} /> : null}

          {scanSupported ? (
            <Card padded={false} style={s.group}>
              {scanning && !networks?.length ? (
                <View style={s.scanning}>
                  <ActivityIndicator color={colors.accentText} />
                  <AppText variant="label" tone="muted">
                    Looking for Wi-Fi networks…
                  </AppText>
                </View>
              ) : networks && networks.length === 0 ? (
                <View style={s.scanning}>
                  <Ionicons name="wifi" size={24} color={colors.textFaint} />
                  <AppText variant="label" tone="muted" align="center">
                    No networks found. Move the arena closer to your router and scan again.
                  </AppText>
                </View>
              ) : (
                (networks ?? []).map((net, i) => (
                  <NetworkRow
                    key={net.ssid}
                    net={net}
                    first={i === 0}
                    selected={!manual && selected?.ssid === net.ssid}
                    disabled={hasReservedChars(net.ssid) || phase === "sending"}
                    onPress={() => choose(net)}
                  />
                ))
              )}
              <Pressable
                onPress={chooseManual}
                disabled={phase === "sending"}
                accessibilityRole="button"
                style={({ pressed }) => [
                  s.netRow,
                  { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                  pressed && { backgroundColor: colors.surfaceAlt },
                ]}
              >
                <View style={[s.netIcon, { backgroundColor: manual ? colors.accent : colors.surfaceAlt }]}>
                  <Ionicons name="create" size={18} color={manual ? colors.onAccent : colors.textMuted} />
                </View>
                <View style={s.flex}>
                  <AppText variant="bodyStrong">Other network…</AppText>
                  <AppText variant="caption" tone="muted">
                    A hidden network, or one not listed
                  </AppText>
                </View>
              </Pressable>
            </Card>
          ) : null}

          {/* The chosen network's details pop up over the list. */}
          <JoinDialog
            visible={joinOpen && (phase === "networks" || phase === "sending")}
            manual={manual}
            network={selected}
            name={manualSsid}
            password={wifiPassword}
            error={formError}
            sending={phase === "sending"}
            disabled={linkLost}
            onName={(text) => {
              setManualSsid(text);
              setFormError(null);
            }}
            onPassword={(text) => {
              setWifiPassword(text);
              setFormError(null);
            }}
            onConnect={sendWifi}
            onClose={() => {
              setJoinOpen(false);
              setFormError(null);
            }}
          />

          <AppText variant="caption" tone="faint" align="center" style={s.footnote}>
            The arena will be added to {user?.email ?? "your account"}.
          </AppText>
        </>
      ) : null}

      {phase === "registering" ? (
        <>
          <Card style={s.statusCard}>
            <ActivityIndicator size="large" color={colors.accentText} />
            <AppText variant="title" align="center" style={s.statusTitle}>
              Connecting your arena
            </AppText>
            <AppText tone="muted" align="center">
              The arena is restarting, joining {chosenName || "your Wi-Fi"} and registering with your account. This usually
              takes under a minute.
            </AppText>
            <View style={s.checklist}>
              <ChecklistRow icon="checkmark-circle" done text="Wi-Fi details sent over Bluetooth" />
              <ChecklistRow icon="ellipse-outline" text="Arena joins Wi-Fi" />
              <ChecklistRow icon="ellipse-outline" text="Arena registers to your account" />
            </View>
          </Card>
          <Button title="Cancel" variant="ghost" onPress={() => router.dismissTo("/(app)")} style={s.gap} />
        </>
      ) : null}

      {phase === "done" ? (
        <>
          <SuccessCard device={registered} />
          <Button title="Go to my arenas" onPress={() => router.dismissTo("/(app)")} style={s.gap} />
        </>
      ) : null}

      {phase === "failed" && failure ? (
        <>
          <Card style={s.statusCard}>
            <View style={[s.statusIcon, { backgroundColor: colors.dangerSoft }]}>
              <Ionicons name="cloud-offline" size={30} color={colors.danger} />
            </View>
            <AppText variant="title" align="center" style={s.statusTitle}>
              {failure.title}
            </AppText>
            <AppText tone="muted" align="center">
              {failure.message}
            </AppText>
            {failure.tips ? (
              <View style={s.checklist}>
                {failure.tips.map((tip) => (
                  <ChecklistRow key={tip} icon="information-circle" text={tip} />
                ))}
              </View>
            ) : null}
          </Card>
          <AppText variant="caption" tone="muted" align="center" style={s.footnote}>
            To try again, find the arena in the list again. If it already joined Wi-Fi, hold its BOOT button for 5 s to put
            it back in setup mode.
          </AppText>
          <Button title="Try again" onPress={() => router.dismissTo("/(app)/add-device")} style={s.gap} />
          <Button title="Back to my arenas" variant="ghost" onPress={() => router.dismissTo("/(app)")} style={s.gapSm} />
          <Button title="Edit details" variant="ghost" onPress={restart} style={s.gapSm} />
        </>
      ) : null}
    </Screen>
  );
}

/**
 * The chosen network's password (and, for "Other network…", its name), in a pop-up over a dimmed, blurred backdrop.
 * Errors show inside it: on iOS an alert can't open over a modal.
 */
function JoinDialog({
  visible,
  manual,
  network,
  name,
  password,
  error,
  sending,
  disabled,
  onName,
  onPassword,
  onConnect,
  onClose,
}: {
  visible: boolean;
  manual: boolean;
  network: WifiNetwork | null;
  name: string;
  password: string;
  error: string | null;
  sending: boolean;
  disabled: boolean;
  onName: (text: string) => void;
  onPassword: (text: string) => void;
  onConnect: () => void;
  onClose: () => void;
}) {
  const { colors, scheme } = useTheme();
  const pop = useAnimatedValue(0.92);

  useEffect(() => {
    if (!visible) return;
    pop.setValue(0.92);
    Animated.spring(pop, { toValue: 1, friction: 7, tension: 120, useNativeDriver: true }).start();
  }, [visible, pop]);

  const needsPassword = manual || !!network?.secure;
  const title = manual ? "Other network" : (network?.ssid ?? "");
  const close = () => {
    if (!sending) onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" accessibilityRole="button">
          <BlurView
            intensity={25}
            tint={scheme === "dark" ? "dark" : "light"}
            experimentalBlurMethod="dimezisBlurView"
            style={StyleSheet.absoluteFill}
          />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} />
        </Pressable>

        <View style={s.dialogWrap} pointerEvents="box-none">
          <Animated.View
            style={[s.dialog, { backgroundColor: colors.surface, borderColor: colors.border, transform: [{ scale: pop }] }]}
          >
            <View style={[s.dialogIcon, { backgroundColor: colors.accent }]}>
              <Ionicons name={manual ? "create" : "wifi"} size={26} color={colors.onAccent} />
            </View>
            <AppText variant="title" align="center" numberOfLines={2}>
              {title}
            </AppText>
            <AppText variant="caption" tone="muted" align="center" style={s.dialogHint}>
              {manual
                ? "Type the network's name exactly as your router shows it."
                : network?.secure
                  ? "Enter this network's password. The arena uses it to join."
                  : "This is an open network: no password needed."}
            </AppText>

            {error ? <Banner tone="danger" message={error} /> : null}

            {manual ? (
              <TextField
                label="Network name"
                icon="wifi"
                placeholder="Exactly as it appears on your router"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                autoFocus
                editable={!sending}
                value={name}
                onChangeText={onName}
              />
            ) : null}
            {needsPassword ? (
              <TextField
                label="Wi-Fi password"
                icon="lock-closed"
                placeholder={manual ? "Leave empty for an open network" : "Network password"}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={63}
                autoFocus={!manual}
                editable={!sending}
                value={password}
                onChangeText={onPassword}
                returnKeyType="go"
                onSubmitEditing={onConnect}
              />
            ) : null}

            <Button
              title={sending ? "Sending to arena…" : "Connect"}
              icon="link"
              onPress={onConnect}
              loading={sending}
              disabled={disabled}
              style={s.dialogConnect}
            />
            <Button title="Cancel" variant="ghost" onPress={close} disabled={sending} />
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function NetworkRow({
  net,
  first,
  selected,
  disabled,
  onPress,
}: {
  net: WifiNetwork;
  first: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const bars = barsFor(net.rssi);
  const unusable = hasReservedChars(net.ssid);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={`${net.ssid}, ${net.secure ? "secured" : "open"}, signal ${bars} of 4`}
      style={({ pressed }) => [
        s.netRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        selected && { backgroundColor: colors.accentSoft },
        pressed && !selected && { backgroundColor: colors.surfaceAlt },
        disabled && !selected && s.dim,
      ]}
    >
      <View style={[s.netIcon, { backgroundColor: selected ? colors.accent : colors.surfaceAlt }]}>
        <SignalBars bars={bars} color={selected ? colors.onAccent : colors.accentText} faint={selected ? "rgba(0,0,0,0.25)" : colors.border} />
      </View>
      <View style={s.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {net.ssid}
        </AppText>
        <AppText variant="caption" tone="muted">
          {unusable ? "Can't be used: the name has a comma" : net.secure ? "Secured" : "Open network"}
        </AppText>
      </View>
      {net.secure ? <Ionicons name="lock-closed" size={16} color={colors.textFaint} /> : null}
      {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.accentText} /> : null}
    </Pressable>
  );
}

function SignalBars({ bars, color, faint }: { bars: number; color: string; faint: string }) {
  return (
    <View style={s.bars4}>
      {[1, 2, 3, 4].map((b) => (
        <View key={b} style={[s.signalBar, { height: 4 + b * 3, backgroundColor: b <= bars ? color : faint }]} />
      ))}
    </View>
  );
}

function BoardBadge({ name }: { name: string }) {
  const { colors } = useTheme();
  return (
    <View style={[s.badge, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[s.badgeIcon, { backgroundColor: colors.accent }]}>
        <Ionicons name="hardware-chip" size={22} color={colors.onAccent} />
      </View>
      <View style={s.flex}>
        <AppText variant="caption" tone="muted">
          Connected over Bluetooth
        </AppText>
        <AppText variant="heading" numberOfLines={1}>
          {name}
        </AppText>
      </View>
      <Ionicons name="bluetooth" size={18} color={colors.accentText} />
    </View>
  );
}

function ProgressSteps({ active }: { active: number }) {
  const { colors } = useTheme();
  const labels = ["Unlock", "Wi-Fi", "Connecting", "Done"];
  return (
    <View style={s.steps}>
      <View style={s.barsRow}>
        {labels.map((label, i) => (
          <View key={label} style={[s.bar, { backgroundColor: i <= active ? colors.accent : colors.surfaceAlt }]} />
        ))}
      </View>
      <View style={s.barsRow}>
        {labels.map((label, i) => (
          <AppText key={label} variant="caption" tone={i === active ? "default" : i < active ? "accent" : "faint"} style={s.flex}>
            {label}
          </AppText>
        ))}
      </View>
    </View>
  );
}

function ChecklistRow({ icon, text, done }: { icon: IconName; text: string; done?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={s.checkRow}>
      <Ionicons name={icon} size={18} color={done ? colors.accentText : colors.textMuted} />
      <AppText variant="label" tone={done ? "default" : "muted"} style={s.flex}>
        {text}
      </AppText>
    </View>
  );
}

function SuccessCard({ device }: { device: IDevice | null }) {
  const { colors } = useTheme();
  return (
    <Card style={s.statusCard}>
      <View style={[s.statusIcon, { backgroundColor: colors.accent }]}>
        <Ionicons name="checkmark" size={36} color={colors.onAccent} />
      </View>
      <AppText variant="title" align="center" style={s.statusTitle}>
        Arena connected
      </AppText>
      <AppText tone="muted" align="center">
        {device?.name ?? "Your arena"} is online and added to your account.
      </AppText>
      {device?.macAddress ? (
        <View style={[s.idPill, { backgroundColor: colors.surfaceAlt }]}>
          <AppText variant="caption" tone="muted">
            Arena id {device.macAddress}
          </AppText>
        </View>
      ) : null}
    </Card>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  dim: { opacity: 0.45 },
  content: { maxWidth: 520, paddingTop: 4 },
  gap: { marginTop: 16 },
  gapSm: { marginTop: 4 },

  badge: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.xl, borderWidth: 1 },
  badgeIcon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },

  steps: { marginVertical: 20, gap: 8 },
  barsRow: { flexDirection: "row", gap: 6 },
  bar: { flex: 1, height: 5, borderRadius: 3 },

  sectionHint: { marginTop: 4, marginBottom: 16 },
  submit: { marginTop: 6 },
  footnote: { marginTop: 14, paddingHorizontal: 12 },

  lostCard: { marginBottom: 14 },
  listHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  group: { overflow: "hidden" },
  scanning: { alignItems: "center", gap: 10, paddingVertical: 28, paddingHorizontal: 20 },
  netRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 13 },
  netIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  bars4: { flexDirection: "row", alignItems: "flex-end", gap: 2, height: 16 },
  signalBar: { width: 3, borderRadius: 1.5 },
  dialogWrap: { flex: 1, justifyContent: "center", padding: 20 },
  dialog: { width: "100%", maxWidth: 420, alignSelf: "center", borderRadius: 28, borderWidth: 1, padding: 22, paddingTop: 26 },
  dialogIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: 14 },
  dialogHint: { marginTop: 4, marginBottom: 18 },
  dialogConnect: { marginTop: 4, marginBottom: 4 },

  statusCard: { alignItems: "center", paddingVertical: 28, paddingHorizontal: 20 },
  statusTitle: { marginTop: 16, marginBottom: 6 },
  statusIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  checklist: { alignSelf: "stretch", gap: 12, marginTop: 22 },
  checkRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  idPill: { marginTop: 14, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
});
