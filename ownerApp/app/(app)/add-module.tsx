import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { useWebSocket } from "../../hooks/ws/useWebSocket";
import { showAlert } from "../../src/ui/app/appAlert";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AppText, Button, Card, Header, Screen } from "../../src/ui/kit";
import { useTheme } from "../../src/ui/theme/theme";

// The backend switches pairing off after 5 minutes; renew it while this screen stays open.
const PAIRING_RENEW_MS = 4 * 60 * 1000;

export default function AddModuleScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { macAddress } = useLocalSearchParams<{ macAddress: string }>();

  // The module the board found, once it reports one.
  const [discoveredModule, setDiscoveredModule] = useState<{ hardwareId: string; moduleType: string } | null>(null);
  /** More than one module in pairing mode: which, until the owner switches the others off. */
  const [tooMany, setTooMany] = useState<string[]>([]);
  const [suggestedIndex, setSuggestedIndex] = useState<number>(1);
  const [isRegistering, setIsRegistering] = useState(false);

  // Pairing mode on while this screen is open.
  useEffect(() => {
    if (!macAddress) return;

    const startPairing = async () => {
      try {
        await masterDeviceService.togglePairingMode(macAddress, { enable: true });
      } catch (error) {
        // e.g. the board is offline: it can't look for modules, so say why.
        showAlert("Couldn't start looking for peg boards", getErrorMessage(error), [{ text: "OK", onPress: () => router.back() }]);
      }
    };

    startPairing();
    const renew = setInterval(() => {
      masterDeviceService.togglePairingMode(macAddress, { enable: true }).catch(() => {});
    }, PAIRING_RENEW_MS);

    return () => {
      clearInterval(renew);
      masterDeviceService.togglePairingMode(macAddress, { enable: false }).catch(console.error);
    };
  }, [macAddress, router]);

  const showFound = async (hardwareId: string, moduleType: string) => {
    if (discoveredModule?.hardwareId === hardwareId) return;
    setDiscoveredModule({ hardwareId, moduleType });
    try {
      // Only the number it would get: it blinks when the owner taps "Blink to identify".
      const info = await masterDeviceService.identifyModule(macAddress, hardwareId, { blink: false });
      if (info.data?.suggestedIndex) setSuggestedIndex(info.data.suggestedIndex);
    } catch (e) {
      console.error("Failed to fetch suggested index", e);
    }
  };

  // The modules in pairing mode right now (BOOT held 3 s), whenever that changes: none, the one to add, or too many.
  const [boardReportsList, setBoardReportsList] = useState(false);
  useWebSocket("pairing_candidates", (payload) => {
    if (payload.deviceId !== macAddress || isRegistering) return;
    setBoardReportsList(true);
    const ids: string[] = payload.data?.hardwareIds ?? [];
    if (ids.length > 1) {
      setTooMany(ids);
      setDiscoveredModule(null);
    } else {
      setTooMany([]);
      if (ids.length === 1) void showFound(ids[0], payload.data?.moduleType ?? "unknown");
      else setDiscoveredModule(null); // it left pairing mode
    }
  });

  // Board firmware from before the list above: it only says when it finds one.
  useWebSocket("module_discovered", (payload) => {
    if (payload.deviceId !== macAddress || boardReportsList) return;
    void showFound(payload.data.hardwareId, payload.data.moduleType);
  });

  const handleIdentify = async () => {
    if (!discoveredModule) return;
    try {
      await masterDeviceService.identifyModule(macAddress, discoveredModule.hardwareId);
      showAlert("Look for the blinking peg board", "Its lights are flashing now, so you can tell which one it is.");
    } catch (error) {
      showAlert("Couldn't blink the peg board", getErrorMessage(error));
    }
  };

  const handleRegister = async () => {
    if (!discoveredModule) return;
    setIsRegistering(true);
    try {
      await masterDeviceService.registerModule(macAddress, {
        hardwareId: discoveredModule.hardwareId,
        moduleType: discoveredModule.moduleType,
      });
      showAlert("Peg board added", `It's peg board ${suggestedIndex} on this arena (its lights flash green). Its holes are set to the default Horizontal layout; to switch to Vertical, Angled or your own, open the peg board's Hole layout.`, [
        { text: "OK", onPress: () => router.back() },
      ]);
    } catch (error) {
      showAlert("Couldn't add the peg board", getErrorMessage(error));
      setIsRegistering(false);
    }
  };

  return (
    <Screen scroll header={<Header title="Add obstacles" onBack={() => router.back()} />}>
      {tooMany.length > 1 ? (
        <View style={s.center}>
          <View style={[s.found, { backgroundColor: colors.dangerSoft }]}>
            <Ionicons name="warning" size={40} color={colors.danger} />
          </View>
          <AppText variant="display" align="center">
            {tooMany.length} panels are in pairing mode
          </AppText>
          <AppText tone="muted" align="center" style={s.lead}>
            Only one peg board can pair at a time. On every peg board except the one you&apos;re adding, hold its BOOT button for 3
            seconds until its blue lights go off.
          </AppText>
          <Card padded={false} style={s.details}>
            {tooMany.map((id, i) => (
              <Detail key={id} label={`In pairing mode`} value={id} divider={i > 0} />
            ))}
          </Card>
          <Card style={s.tip}>
            <Ionicons name="information-circle" size={20} color={colors.accentText} />
            <AppText variant="caption" tone="muted" style={s.flex}>
              This updates by itself once only one is left.
            </AppText>
          </Card>
        </View>
      ) : !discoveredModule ? (
        <View style={s.center}>
          <View style={[s.radarOuter, { borderColor: colors.accentSoft }]}>
            <View style={[s.radarInner, { backgroundColor: colors.accentSoft }]}>
              <ActivityIndicator size="large" color={colors.accentText} />
            </View>
          </View>
          <AppText variant="display" align="center">
            Looking for peg boards
          </AppText>
          <AppText tone="muted" align="center" style={s.lead}>
            Power on the new peg board, then hold its BOOT button for 3 seconds to turn on pairing mode: its lights turn blue.
            Hold it 3 seconds again to turn pairing mode off. Only one peg board at a time.
          </AppText>
          <Card style={s.tip}>
            <Ionicons name="information-circle" size={20} color={colors.accentText} />
            <AppText variant="caption" tone="muted" style={s.flex}>
              Keep this screen open: the arena only accepts new peg boards while you&apos;re here.
            </AppText>
          </Card>
        </View>
      ) : (
        <View style={s.center}>
          <View style={[s.found, { backgroundColor: colors.accent }]}>
            <Ionicons name="checkmark" size={40} color={colors.onAccent} />
          </View>
          <AppText variant="display" align="center">
            Peg board found
          </AppText>
          <AppText tone="muted" align="center" style={s.lead}>
            Not sure it&apos;s the right one? Make it blink first.
          </AppText>

          <Card padded={false} style={s.details}>
            <Detail label="Will be added as" value={`Peg board ${suggestedIndex}`} accent />
            <Detail label="Type" value={discoveredModule.moduleType} divider />
            <Detail label="Hardware ID" value={discoveredModule.hardwareId} divider />
          </Card>

          <View style={s.actions}>
            <Button title={`Add as peg board ${suggestedIndex}`} icon="add-circle" onPress={handleRegister} loading={isRegistering} />
            <Button title="Blink to identify" icon="bulb" variant="secondary" onPress={handleIdentify} disabled={isRegistering} />
            <Button
              title="Not this one"
              variant="ghost"
              onPress={() =>
                showAlert(
                  "Turn its pairing mode off",
                  "Hold that peg board's BOOT button for 3 seconds until its blue lights go off, then turn on pairing mode on the right one."
                )
              }
              disabled={isRegistering}
            />
          </View>
        </View>
      )}
    </Screen>
  );
}

function Detail({ label, value, divider, accent }: { label: string; value: string; divider?: boolean; accent?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[s.detail, divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
      <AppText variant="label" tone="muted">
        {label}
      </AppText>
      <AppText variant="bodyStrong" tone={accent ? "accent" : "default"} numberOfLines={1} style={s.detailValue}>
        {value}
      </AppText>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: "center", paddingTop: 24 },
  radarOuter: { width: 168, height: 168, borderRadius: 84, borderWidth: 14, alignItems: "center", justifyContent: "center", marginBottom: 28 },
  radarInner: { width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center" },
  found: { width: 96, height: 96, borderRadius: 48, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  lead: { marginTop: 8, maxWidth: 340 },
  tip: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 28, alignSelf: "stretch" },
  details: { alignSelf: "stretch", marginTop: 24, overflow: "hidden" },
  detail: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  detailValue: { flexShrink: 1, textAlign: "right" },
  actions: { alignSelf: "stretch", gap: 10, marginTop: 24 },
});
