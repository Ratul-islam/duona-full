import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { ScannedDevice } from "../../../hooks/ble/useBLEScanner";
import { AppText } from "../../../src/ui/kit";
import { useTheme } from "../../../src/ui/theme/theme";

type DeviceItemProps = {
  device: ScannedDevice;
  isConnecting: boolean;
  isDisabled: boolean;
  onConnect: (id: string) => void;
};

/** How strong the signal is, in words a person can use ("move closer"). */
function signal(rssi?: number | null) {
  if (!rssi) return "Signal unknown";
  if (rssi > -60) return "Strong signal";
  if (rssi > -75) return "Good signal";
  return "Weak signal: move closer";
}

export const DeviceItem = ({ device, isConnecting, isDisabled, onConnect }: DeviceItemProps) => {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onConnect(device.id)}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={`Connect to ${device.name || "unknown device"}`}
      style={({ pressed }) => [
        s.card,
        { backgroundColor: pressed ? colors.surfaceAlt : colors.surface, borderColor: device.isBoard ? colors.accent : colors.border },
        isDisabled && s.disabled,
      ]}
    >
      <View style={[s.icon, { backgroundColor: device.isBoard ? colors.accent : colors.accentSoft }]}>
        <Ionicons name={device.isBoard ? "hardware-chip" : "bluetooth"} size={22} color={device.isBoard ? colors.onAccent : colors.accentText} />
      </View>
      <View style={s.text}>
        <AppText variant="heading" numberOfLines={1}>
          {device.name || "Unknown device"}
        </AppText>
        <AppText variant="caption" tone="muted" numberOfLines={1}>
          {signal(device.rssi)}
        </AppText>
      </View>
      {isConnecting ? (
        <ActivityIndicator size="small" color={colors.accentText} />
      ) : (
        <View style={[s.go, { backgroundColor: colors.surfaceAlt }]}>
          <Ionicons name="chevron-forward" size={18} color={colors.text} />
        </View>
      )}
    </Pressable>
  );
};

const s = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: 20, borderWidth: 1, marginBottom: 12 },
  disabled: { opacity: 0.5 },
  icon: { width: 46, height: 46, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, gap: 2 },
  go: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
