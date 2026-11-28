import React from "react";
import { Linking, Pressable, StyleSheet, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import { Ionicons } from "@expo/vector-icons";

import { useAuthStore } from "../../../src/auth/auth.store";
import { confirmSignOut } from "../../../src/auth/confirmSignOut";
import { resetAppSettings, setAppSetting, useAppSettings, useReduceMotion, useSystemReduceMotion } from "../../../src/settings/appSettings";
import { showAlert } from "../../../src/ui/app/appAlert";
import { openLegal } from "../../../src/ui/auth/legalLinks";
import { haptics } from "../../../src/ui/haptics";
import { AppText, Button, Card, Screen, ThemePicker } from "../../../src/ui/kit";
import { setThemePreference, useTheme } from "../../../src/ui/theme/theme";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

export default function SettingsTab() {
  const router = useRouter();
  const { colors } = useTheme();
  const user = useAuthStore((st) => st.user);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.name || "Player";
  const version = Constants.expoConfig?.version;
  const settings = useAppSettings();
  const reduceMotion = useReduceMotion();
  const systemReduceMotion = useSystemReduceMotion();

  return (
    <Screen scroll>
      <View style={s.header}>
        <AppText variant="display">Settings</AppText>
      </View>

      {/* Who's signed in */}
      <Pressable
        onPress={() => router.push("/(app)/profile")}
        accessibilityRole="button"
        accessibilityLabel="Open your profile"
        style={({ pressed }) => [s.profile, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && s.pressed]}
      >
        <View style={[s.avatar, { backgroundColor: colors.accent }]}>
          <AppText variant="title" tone="onAccent">
            {name.charAt(0).toUpperCase()}
          </AppText>
        </View>
        <View style={s.flex}>
          <AppText variant="heading" numberOfLines={1}>
            {name}
          </AppText>
          {user?.email ? (
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {user.email}
            </AppText>
          ) : null}
          <AppText variant="label" tone="accent" style={s.profileLink}>
            View profile & stats
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textFaint} />
      </Pressable>

      <Section title="Account">
        <Card padded={false} style={s.group}>
          <Row icon="person" title="Personal details" subtitle="Name and email" onPress={() => router.push("/(app)/account")} />
          <Row
            icon="lock-closed"
            title="Password & security"
            subtitle="Password and signed-in devices"
            onPress={() => router.push("/(app)/account")}
            divider
          />
          <Row icon="map" title="My routes" subtitle="Routes you created or saved" onPress={() => router.push("/(app)/my-routes")} divider />
        </Card>
      </Section>

      <Section title="App">
        <ThemePicker />
        <Card padded={false} style={[s.group, s.afterTheme]}>
          <Row
            icon="phone-portrait"
            title="Haptic feedback"
            subtitle="Vibrate on taps, and when a game starts or ends"
            onPress={() => toggleHaptics(!settings.haptics)}
            right={<SettingSwitch value={settings.haptics} onChange={toggleHaptics} label="Haptic feedback" />}
          />
          <Row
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
            divider
          />
          <Row
            icon="sunny"
            title="Keep screen on during a game"
            subtitle="So you can watch your score without the phone going to sleep"
            onPress={() => setAppSetting("keepScreenOn", !settings.keepScreenOn)}
            right={
              <SettingSwitch value={settings.keepScreenOn} onChange={(v) => setAppSetting("keepScreenOn", v)} label="Keep screen on during a game" />
            }
            divider
          />
          <Row
            icon="key"
            title="App permissions"
            subtitle="Camera access for scanning arenas, in your phone's settings"
            onPress={() => Linking.openSettings().catch(() => {})}
            external
            divider
          />
          <Row icon="refresh" title="Reset app settings" subtitle="Theme, haptics, motion and screen" onPress={confirmReset} divider />
        </Card>
      </Section>

      <Section title="Help & legal">
        <Card padded={false} style={s.group}>
          <Row icon="shield-checkmark" title="Privacy & Terms" onPress={openLegal} external />
        </Card>
      </Section>

      <Button title="Sign out" icon="log-out" variant="danger" onPress={confirmSignOut} style={s.signOut} />

      {version ? (
        <AppText variant="caption" tone="faint" align="center" style={s.version}>
          Arena · version {version}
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

function Row({
  icon,
  title,
  subtitle,
  onPress,
  divider,
  external,
  right,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  onPress: () => void;
  divider?: boolean;
  external?: boolean;
  /** Replaces the chevron, e.g. a switch. */
  right?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={external ? "link" : "button"}
      style={({ pressed }) => [
        s.row,
        divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <View style={[s.rowIcon, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name={icon} size={18} color={colors.accentText} />
      </View>
      <View style={s.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" tone="muted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? <Ionicons name={external ? "open" : "chevron-forward"} size={18} color={colors.textFaint} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.9 },
  header: { paddingTop: 16, paddingBottom: 18 },
  profile: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: 22, borderWidth: 1 },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  profileLink: { marginTop: 4 },
  section: { marginTop: 24 },
  sectionTitle: { marginBottom: 10, marginLeft: 4 },
  group: { overflow: "hidden", borderRadius: 20 },
  afterTheme: { marginTop: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
  rowIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  signOut: { marginTop: 32 },
  version: { marginTop: 16 },
});
