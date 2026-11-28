import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useBLEScanner } from "../../hooks/ble/useBLEScanner";
import { DeviceItem } from "../../components/ui/ble/DeviceItem";
import { AppText, Button, Card, Header, Screen, StateView } from "../../src/ui/kit";
import { useTheme } from "../../src/ui/theme/theme";

export default function AddDeviceScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { state, actions } = useBLEScanner();
  // Boards advertise their setup service; everything else nearby (headphones, TVs…) is hidden unless asked for.
  const [showAll, setShowAll] = useState(false);
  const boards = state.devices.filter((d) => d.isBoard);
  const listed = showAll ? state.devices : boards;
  const hiddenCount = state.devices.length - boards.length;

  useEffect(() => {
    if (state.isBluetoothOn) {
      actions.startScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scans when Bluetooth turns on; `actions` is recreated every render
  }, [state.isBluetoothOn]);

  const status = state.error
    ? { icon: "alert-circle" as const, text: state.error, bg: colors.dangerSoft, fg: colors.danger }
    : state.isScanning
      ? { icon: null, text: "Looking for arenas nearby…", bg: colors.accentSoft, fg: colors.accentText }
      : {
          icon: "checkmark-circle" as const,
          text: `${boards.length} ${boards.length === 1 ? "arena" : "arenas"} found`,
          bg: colors.accentSoft,
          fg: colors.accentText,
        };

  const intro = (
    <View>
      <AppText variant="display">Find your arena</AppText>
      <AppText tone="muted" style={s.lead}>
        Switch the arena on and keep this phone close to it. Tap your arena when it shows up to connect it to Wi-Fi.
      </AppText>
      <View style={[s.status, { backgroundColor: status.bg }]} accessibilityLiveRegion="polite">
        {status.icon ? <Ionicons name={status.icon} size={18} color={status.fg} /> : <ActivityIndicator size="small" color={status.fg} />}
        <AppText variant="label" style={[s.flex, { color: status.fg }]}>
          {status.text}
        </AppText>
        {!state.isScanning && state.isBluetoothOn ? (
          <Pressable onPress={actions.startScan} hitSlop={10} accessibilityRole="button">
            <AppText variant="label" tone="accent">
              Scan again
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );

  const empty = state.isScanning ? null : !state.isBluetoothOn ? (
    <Card>
      <StateView icon="bluetooth" title="Bluetooth is off" message="Turn on Bluetooth to find arenas nearby." />
    </Card>
  ) : (
    <Card>
      <StateView
        icon="search"
        title="No arenas found"
        message="Make sure the arena is switched on and nearby. An arena that's already set up doesn't show here: hold its BOOT button for 5 seconds to set it up again."
        actionLabel="Scan again"
        onAction={actions.startScan}
      />
    </Card>
  );

  return (
    <Screen header={<Header title="Add an arena" onBack={() => router.back()} />}>
      <FlatList
        data={listed}
        keyExtractor={(item) => item.id}
        contentContainerStyle={s.list}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={intro}
        ListEmptyComponent={empty}
        ListFooterComponent={
          hiddenCount > 0 ? (
            <Button
              title={showAll ? "Show arenas only" : `Can't see it? Show all ${state.devices.length} devices`}
              variant="ghost"
              size="sm"
              onPress={() => setShowAll((v) => !v)}
              style={s.showAll}
            />
          ) : null
        }
        renderItem={({ item }) => (
          <DeviceItem
            device={item}
            isConnecting={state.connectingId === item.id}
            isDisabled={!!state.connectingId && state.connectingId !== item.id}
            onConnect={actions.connectToDevice}
          />
        )}
      />
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  list: { flexGrow: 1, paddingBottom: 32 },
  lead: { marginTop: 6 },
  status: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderRadius: 16, marginTop: 18, marginBottom: 16 },
  showAll: { alignSelf: "center", marginTop: 4 },
});
