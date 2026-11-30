import React, { useState } from "react";
import { ActivityIndicator, Linking, Platform, StyleSheet, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "../../src/auth/auth.store";
import { confirmSignOut } from "../../src/auth/confirmSignOut";
import { resetAppSettings, setAppSetting, useAppSettings, useReduceMotion, useSystemReduceMotion } from "../../src/settings/appSettings";
import { showAlert } from "../../src/ui/app/appAlert";
import { openLegal } from "../../src/ui/auth/legalLinks";
import { checkFirmwareUpdates } from "../../src/ui/board/useFirmwareCheckOnOpen";
import { haptics } from "../../src/ui/haptics";
import { AppText, Button, Header, ListRow, Screen, ThemePicker } from "../../src/ui/kit";
import { setThemePreference, useTheme } from "../../src/ui/theme/theme";

export default function SettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const user = useAuthStore((st) => st.user);
  const version = Constants.expoConfig?.version;
  const settings = useAppSettings();
  const reduceMotion = useReduceMotion();
  const systemReduceMotion = useSystemReduceMotion();
  const [checkingFirmware, setCheckingFirmware] = useState(false);
  const checkFirmware = async () => {
    if (checkingFirmware) return;
    setCheckingFirmware(true);
    await checkFirmwareUpdates(router, { manual: true }).catch(() => {});
    setCheckingFirmware(false);
  };

  const external = <Ionicons name="open" size={18} color={colors.textFaint} />;

  return (
    <Screen scroll header={<Header title="Settings" onBack={() => router.back()} />}>
      <Section title="Account">
        <ListRow
          icon="person-circle"
          title={user?.name || "Account"}
          subtitle={user?.email ?? "Profile, password, devices and sign out"}
          onPress={() => router.push("/(app)/profile")}
        />
      </Section>

      <Section title="Players">
        <ListRow
          icon="ribbon"
          title="Coaches"
          subtitle="Players who stay connected to your arenas between games"
          onPress={() => router.push("/(app)/coaches")}
        />
      </Section>

      <Section title="Firmware">
        <View style={s.group}>
          <ListRow
            icon="cloud-download"
            title="Check for firmware updates"
            subtitle={checkingFirmware ? "Checking your arenas…" : "Your arenas' and peg boards' versions, and the latest release"}
            onPress={checkFirmware}
            right={checkingFirmware ? <ActivityIndicator color={colors.accentText} /> : undefined}
          />
          {Platform.OS === "android" ? (
            <ListRow
              icon="flash"
              title="Flash firmware over USB"
              subtitle="Set up a new arena or peg board with a USB cable"
              onPress={() => router.push("/(app)/usb-flash")}
            />
          ) : null}
        </View>
      </Section>

      <Section title="App">
        <ThemePicker />
        <View style={[s.group, s.afterTheme]}>
          <ListRow
            icon="phone-portrait"
            title="Haptic feedback"
            subtitle="Vibrate when you drag holes, flip switches and save"
            onPress={() => toggleHaptics(!settings.haptics)}
            right={<SettingSwitch value={settings.haptics} onChange={toggleHaptics} label="Haptic feedback" />}
          />
          <ListRow
            icon="pause-circle"
            title="Reduce motion"
            subtitle={
              settings.reduceMotion == null
                ? `Following your phone (${systemReduceMotion ? "on" : "off"})`
                : reduceMotion
                  ? "Animations are off"
                  : "Animations are on"
            }
            onPress={() => setAppSetting("reduceMotion", !reduceMotion)}
            right={<SettingSwitch value={reduceMotion} onChange={(v) => setAppSetting("reduceMotion", v)} label="Reduce motion" />}
          />
          <ListRow
            icon="sunny"
            title="Keep screen on"
            subtitle="While a sensor or LED test is running"
            onPress={() => setAppSetting("keepScreenOn", !settings.keepScreenOn)}
            right={
              <SettingSwitch value={settings.keepScreenOn} onChange={(v) => setAppSetting("keepScreenOn", v)} label="Keep screen on" />
            }
          />
          <ListRow
            icon="key"
            title="App permissions"
            subtitle="Bluetooth, camera and location, in your phone's settings"
            onPress={() => Linking.openSettings().catch(() => {})}
            right={external}
          />
          <ListRow icon="refresh" title="Reset app settings" subtitle="Theme, haptics, motion and screen" onPress={confirmReset} />
        </View>
      </Section>

      <Section title="About">
        <View style={s.group}>
          <ListRow icon="shield-checkmark" title="Privacy & Terms" onPress={openLegal} right={external} />
        </View>
      </Section>

      <Button title="Sign out" icon="log-out" variant="danger" onPress={confirmSignOut} style={s.signOut} />

      {version ? (
        <AppText variant="caption" tone="faint" align="center" style={s.version}>
          Duonamic Arena Studio · version {version}
        </AppText>
      ) : null}
    </Screen>
  );
}

function toggleHaptics(on: boolean) {
  setAppSetting("haptics", on);
  if (on) void haptics.selection(); // a taste of it
}

function confirmReset() {
  showAlert("Reset app settings?", "Theme, haptic feedback, reduce motion and keep screen on go back to their defaults. Your account isn't affected.", [
    { text: "Cancel", style: "cancel" },
    {
      text: "Reset",
      style: "destructive",
      onPress: () => {
        resetAppSettings();
        setThemePreference("system");
      },
    },
  ]);
}

function SettingSwitch({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Switch
      value={value}
      onValueChange={onChange}
      trackColor={{ true: colors.accent, false: colors.borderStrong }}
      thumbColor={colors.surface}
      accessibilityLabel={label}
    />
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <AppText variant="overline" tone="muted" style={s.sectionTitle}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginTop: 8, marginBottom: 20 },
  sectionTitle: { marginBottom: 10 },
  group: { gap: 10 },
  afterTheme: { marginTop: 10 },
  signOut: { marginTop: 4 },
  version: { marginTop: 16 },
});
