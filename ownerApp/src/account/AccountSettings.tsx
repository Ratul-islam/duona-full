import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";

import { useAuthStore } from "../auth/auth.store";
import type { AuthUser } from "../auth/auth.types";
import { showAlert } from "../ui/app/appAlert";
import { getErrorMessage } from "../ui/auth/error";
import { AppText, Banner, Button, Card, ErrorState, ListRow, Skeleton, TextField } from "../ui/kit";
import { radius } from "../ui/theme/colors";
import { useTheme } from "../ui/theme/theme";
import { accountService, type SignedInSession } from "./account.service";
import { fonts } from "../ui/theme/fonts";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

function timeAgo(iso: string) {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  const days = Math.floor(seconds / 86400);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const formatDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";

function initials(user: AuthUser) {
  const letters = user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase());
  return letters.join("") || user.email[0]?.toUpperCase() || "?";
}

/** The signed-in account: identity, profile, security, signed-in devices and sign-out. */
export function AccountSettings() {
  const user = useAuthStore((st) => st.user);
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The profile can be missing if the app started offline.
  const loadUser = useCallback(() => {
    setLoadError(null);
    refreshUser().then(
      () => setLoadError(null),
      (error) => setLoadError(getErrorMessage(error))
    );
  }, [refreshUser]);

  useEffect(() => {
    if (!user) loadUser();
  }, [user, loadUser]);

  if (!user) {
    return loadError ? (
      <ErrorState title="Couldn't load your account" message={loadError} onRetry={loadUser} />
    ) : (
      <View style={s.loading}>
        <Skeleton width={88} height={88} rounded={44} />
        <Skeleton width="50%" height={18} style={s.gapLg} />
        <Skeleton width="65%" height={14} style={s.gapSm} />
      </View>
    );
  }

  return (
    <View>
      <IdentityHeader user={user} />
      <Section title="Profile">
        <ProfileCard user={user} />
      </Section>
      <Section title="Security">
        <SecurityRows user={user} />
      </Section>
      <Section title="Signed-in devices">
        <DevicesCard />
      </Section>
      <Section title="Session">
        <SignOutRows />
      </Section>
      <Section title="Delete account">
        <DeleteAccountCard user={user} />
      </Section>
    </View>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <View style={s.sectionHeader}>
        <AppText variant="overline" tone="muted">
          {title}
        </AppText>
        {right}
      </View>
      {children}
    </View>
  );
}

function IdentityHeader({ user }: { user: AuthUser }) {
  const { colors } = useTheme();
  const isOwner = user.role === "owner";

  return (
    <View style={s.identity}>
      <View style={[s.avatarRing, { borderColor: colors.accent }]}>
        {user.avatar ? (
          <Image source={{ uri: user.avatar }} style={s.avatar} />
        ) : (
          <View style={[s.avatar, { backgroundColor: colors.accent }]}>
            <AppText variant="display" tone="onAccent">
              {initials(user)}
            </AppText>
          </View>
        )}
      </View>
      <AppText variant="title" align="center" numberOfLines={1} style={s.gapMd}>
        {user.name || "Your account"}
      </AppText>
      <AppText tone="muted" align="center" numberOfLines={1}>
        {user.email}
      </AppText>

      <View style={s.chips}>
        <Chip icon={isOwner ? "hardware-chip" : "game-controller"} label={isOwner ? "Owner" : "Player"} accent />
        {user.authProviders.includes("google") && <Chip icon="logo-google" label="Google" />}
        {user.authProviders.includes("password") && <Chip icon="key" label="Password" />}
        {user.isVerified && <Chip icon="checkmark-circle" label="Verified" />}
      </View>

      {user.createdAt ? (
        <AppText variant="caption" tone="faint" align="center" style={s.gapSm}>
          Member since {formatDate(user.createdAt)}
        </AppText>
      ) : null}
    </View>
  );
}

function Chip({ icon, label, accent }: { icon: IconName; label: string; accent?: boolean }) {
  const { colors } = useTheme();
  const fg = accent ? colors.accentText : colors.textMuted;
  return (
    <View style={[s.chip, { backgroundColor: accent ? colors.accentSoft : colors.surfaceAlt }]}>
      <Ionicons name={icon} size={13} color={fg} />
      <AppText variant="caption" style={{ color: fg, fontFamily: fonts.bold }}>
        {label}
      </AppText>
    </View>
  );
}

function ProfileCard({ user }: { user: AuthUser }) {
  const { colors } = useTheme();
  const setUser = useAuthStore((st) => st.setUser);
  const isOwner = user.role === "owner";

  const [name, setName] = useState(user.name);
  const [firstName, setFirstName] = useState(user.firstName ?? "");
  const [lastName, setLastName] = useState(user.lastName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const changed = isOwner
    ? name.trim() !== user.name
    : firstName.trim() !== (user.firstName ?? "") || lastName.trim() !== (user.lastName ?? "");
  const valid = isOwner ? !!name.trim() : !!firstName.trim();

  const edit = (setter: (text: string) => void) => (text: string) => {
    setter(text);
    setError(null);
    setSaved(false);
  };

  const reset = () => {
    setName(user.name);
    setFirstName(user.firstName ?? "");
    setLastName(user.lastName ?? "");
    setError(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const updated = await accountService.updateProfile(
        isOwner ? { name: name.trim() } : { firstName: firstName.trim(), lastName: lastName.trim() }
      );
      setUser(updated);
      setSaved(true);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      {isOwner ? (
        <TextField
          label="Display name"
          icon="person"
          value={name}
          onChangeText={edit(setName)}
          autoCapitalize="words"
          autoComplete="name"
          maxLength={128}
          returnKeyType="done"
          onSubmitEditing={() => changed && valid && save()}
        />
      ) : (
        <>
          <TextField label="First name" value={firstName} onChangeText={edit(setFirstName)} autoComplete="name-given" />
          <TextField label="Last name" value={lastName} onChangeText={edit(setLastName)} autoComplete="name-family" />
        </>
      )}

      <AppText variant="label" tone="muted" style={s.fieldLabel}>
        Email
      </AppText>
      <View style={[s.readOnly, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
        <Ionicons name="mail" size={18} color={colors.textFaint} />
        <AppText tone="muted" numberOfLines={1} style={s.flex}>
          {user.email}
        </AppText>
        <Ionicons name="lock-closed" size={14} color={colors.textFaint} />
      </View>
      <AppText variant="caption" tone="faint" style={s.gapSm}>
        Your email is used to sign in and can&apos;t be changed here.
      </AppText>

      {error ? <View style={s.gapLg}><Banner tone="danger" message={error} /></View> : null}
      {saved && !changed ? <View style={s.gapLg}><Banner tone="success" message="Profile saved." /></View> : null}

      {changed ? (
        <View style={[s.actions, !error && s.gapLg]}>
          <Button title="Cancel" variant="secondary" onPress={reset} disabled={busy} style={s.flex} />
          <Button title="Save" icon="checkmark" onPress={save} loading={busy} disabled={!valid} style={s.flex} />
        </View>
      ) : null}
    </Card>
  );
}

function SecurityRows({ user }: { user: AuthUser }) {
  const router = useRouter();
  const hasPassword = user.authProviders.includes("password");

  return (
    <View style={s.group}>
      <ListRow
        icon={hasPassword ? "key" : "add-circle"}
        title={hasPassword ? "Change password" : "Set a password"}
        subtitle={
          hasPassword
            ? "Confirm with a code sent to your email"
            : "You sign in with Google. Add a password to also sign in with your email."
        }
        onPress={() => router.push("/(app)/change-password")}
      />
    </View>
  );
}

function DevicesCard() {
  const { colors } = useTheme();
  const logout = useAuthStore((st) => st.logout);
  const [sessions, setSessions] = useState<SignedInSession[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    accountService
      .listSessions()
      .then(
        (list) => {
          if (cancelled) return;
          // This device first, then most recently active.
          setSessions(
            [...list].sort(
              (a, b) => Number(b.current) - Number(a.current) || +new Date(b.lastActiveAt) - +new Date(a.lastActiveAt)
            )
          );
          setError(null);
        },
        (e) => {
          if (!cancelled) setError(getErrorMessage(e));
        }
      )
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const reload = () => {
    setLoading(true);
    setReloadKey((key) => key + 1);
  };

  const end = (session: SignedInSession) => {
    if (session.current) {
      void logout();
      return;
    }
    showAlert("Sign out this device?", session.deviceName ?? "Unknown device", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: async () => {
          setEnding(session.id);
          try {
            await accountService.endSession(session.id);
            setSessions((list) => list?.filter((item) => item.id !== session.id) ?? null);
          } catch (e) {
            showAlert("Couldn't sign out that device", getErrorMessage(e));
          } finally {
            setEnding(null);
          }
        },
      },
    ]);
  };

  return (
    <Card padded={false}>
      <View style={[s.devicesHeader, { borderBottomColor: colors.border }]}>
        <AppText variant="label" tone="muted">
          {sessions ? `${sessions.length} active ${sessions.length === 1 ? "session" : "sessions"}` : "Active sessions"}
        </AppText>
        <Pressable
          onPress={reload}
          hitSlop={10}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Refresh devices"
          style={s.refresh}
        >
          {loading && sessions ? (
            <ActivityIndicator size="small" color={colors.textMuted} />
          ) : (
            <Ionicons name="refresh" size={18} color={colors.textMuted} />
          )}
        </Pressable>
      </View>

      {loading && !sessions ? (
        <View style={s.devicePad}>
          {[0, 1].map((i) => (
            <View key={i} style={s.deviceSkeleton}>
              <Skeleton width={40} height={40} rounded={radius.md} />
              <View style={s.flex}>
                <Skeleton width="55%" height={14} />
                <Skeleton width="80%" height={12} style={s.gapSm} />
              </View>
            </View>
          ))}
        </View>
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        sessions?.map((session, index) => {
          const mobile = /iphone|ipad|android|ios/i.test(session.deviceName ?? "");
          return (
            <View
              key={session.id}
              style={[s.device, index > 0 && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <View style={[s.deviceIcon, { backgroundColor: session.current ? colors.accentSoft : colors.surfaceAlt }]}>
                <Ionicons
                  name={mobile ? "phone-portrait" : "desktop"}
                  size={20}
                  color={session.current ? colors.accentText : colors.textMuted}
                />
              </View>
              <View style={s.flex}>
                <View style={s.deviceTitleRow}>
                  <AppText variant="bodyStrong" numberOfLines={1} style={s.shrink}>
                    {session.deviceName ?? "Unknown device"}
                  </AppText>
                  {session.current ? (
                    <View style={[s.badge, { backgroundColor: colors.accent }]}>
                      <AppText variant="overline" tone="onAccent" style={s.badgeText}>
                        This device
                      </AppText>
                    </View>
                  ) : null}
                </View>
                <AppText variant="caption" tone="muted" numberOfLines={1} style={s.gapXs}>
                  {session.current ? "Active now" : `Active ${timeAgo(session.lastActiveAt)}`} · Signed in{" "}
                  {formatDate(session.startedAt)}
                </AppText>
              </View>
              {!session.current &&
                (ending === session.id ? (
                  <ActivityIndicator color={colors.danger} />
                ) : (
                  <Pressable
                    onPress={() => end(session)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Sign out ${session.deviceName ?? "device"}`}
                    style={({ pressed }) => [s.deviceAction, { backgroundColor: pressed ? colors.dangerSoft : "transparent" }]}
                  >
                    <Ionicons name="log-out" size={20} color={colors.danger} />
                  </Pressable>
                ))}
            </View>
          );
        })
      )}
    </Card>
  );
}

function SignOutRows() {
  const { colors } = useTheme();
  const logout = useAuthStore((st) => st.logout);
  const logoutEverywhere = useAuthStore((st) => st.logoutEverywhere);

  const everywhere = () =>
    showAlert("Sign out of all devices?", "Every device signed in to this account, including this one, will need to sign in again.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out everywhere",
        style: "destructive",
        onPress: () => {
          logoutEverywhere().catch((e) => showAlert("Couldn't sign out everywhere", getErrorMessage(e)));
        },
      },
    ]);

  return (
    <View style={s.group}>
      <ListRow icon="log-out" title="Sign out" subtitle="Sign out of this device" onPress={() => void logout()} />
      <Pressable
        onPress={everywhere}
        accessibilityRole="button"
        style={({ pressed }) => [
          s.dangerRow,
          { backgroundColor: pressed ? colors.dangerSoft : colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={[s.dangerIcon, { backgroundColor: colors.dangerSoft }]}>
          <Ionicons name="warning" size={20} color={colors.danger} />
        </View>
        <View style={s.flex}>
          <AppText variant="bodyStrong" tone="danger">
            Sign out of all devices
          </AppText>
          <AppText variant="caption" tone="muted">
            Ends every session, including this one
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
    </View>
  );
}

/**
 * Deleting the account for good: what goes, then the password (or an emailed code, for Google accounts), then one
 * last "are you sure". Signs out afterwards.
 */
function DeleteAccountCard({ user }: { user: AuthUser }) {
  const { colors } = useTheme();
  const logout = useAuthStore((st) => st.logout);
  const hasPassword = user.authProviders.includes("password");
  const [open, setOpen] = useState(false);
  const [useCode, setUseCode] = useState(!hasPassword);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const sendCode = async () => {
    setSending(true);
    setError(null);
    setInfo(null);
    try {
      setInfo(await accountService.sendDeletionCode());
      setCodeSent(true);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await accountService.deleteAccount(useCode ? { code: code.trim() } : { password });
      await logout();
      showAlert("Account deleted", "Your account and your arenas' setup have been deleted.");
    } catch (e) {
      setError(getErrorMessage(e));
      setBusy(false);
    }
  };

  const confirm = () =>
    showAlert("Delete your account?", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete account", style: "destructive", onPress: remove },
    ]);

  if (!open) {
    return (
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        style={({ pressed }) => [s.dangerRow, { backgroundColor: pressed ? colors.dangerSoft : colors.surface, borderColor: colors.border }]}
      >
        <View style={[s.dangerIcon, { backgroundColor: colors.dangerSoft }]}>
          <Ionicons name="trash" size={20} color={colors.danger} />
        </View>
        <View style={s.flex}>
          <AppText variant="bodyStrong" tone="danger">
            Delete account
          </AppText>
          <AppText variant="caption" tone="muted">
            Removes your account and your arenas for good
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
    );
  }

  const ready = useCode ? codeSent && code.trim().length === 6 : password.length > 0;
  return (
    <Card>
      <View style={s.group}>
        <AppText variant="bodyStrong">Deleting your account can&apos;t be undone.</AppText>
        <AppText tone="muted">
          Every arena on your account is removed, as with Remove arena: any game on it ends, and its peg boards and hole
          maps are deleted. Your coaches lose access. The arenas themselves can be set up again by anyone. Routes players
          made stay with them.
        </AppText>

        {useCode ? (
          <>
            <AppText variant="caption" tone="muted">
              {hasPassword ? "We'll email you a code to confirm it's you." : "You sign in with Google, so we'll email you a code to confirm it's you."}
            </AppText>
            {codeSent ? (
              <TextField
                label="Code from the email"
                icon="mail"
                value={code}
                onChangeText={(t) => {
                  setCode(t);
                  setError(null);
                }}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                maxLength={6}
              />
            ) : null}
            <Button title={codeSent ? "Send a new code" : "Email me a code"} variant="secondary" icon="mail" loading={sending} onPress={sendCode} />
          </>
        ) : (
          <TextField
            label="Your password"
            icon="key"
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              setError(null);
            }}
            secureTextEntry
            autoComplete="password"
            maxLength={128}
          />
        )}
        {hasPassword ? (
          <Pressable onPress={() => { setUseCode((v) => !v); setError(null); setInfo(null); }} hitSlop={8} accessibilityRole="button">
            <AppText variant="caption" tone="accent">
              {useCode ? "Use my password instead" : "Forgot your password? Use an emailed code"}
            </AppText>
          </Pressable>
        ) : null}

        {error ? <Banner tone="danger" message={error} /> : info ? <Banner tone="success" message={info} /> : null}

        <Button title="Delete my account" variant="danger" icon="trash" loading={busy} disabled={!ready} onPress={confirm} />
        <Button title="Cancel" variant="ghost" onPress={() => { setOpen(false); setPassword(""); setCode(""); setError(null); setInfo(null); }} disabled={busy} />
      </View>
    </Card>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  gapXs: { marginTop: 2 },
  gapSm: { marginTop: 6 },
  gapMd: { marginTop: 14 },
  gapLg: { marginTop: 16 },
  loading: { alignItems: "center", paddingVertical: 32 },

  identity: { alignItems: "center", paddingTop: 12, paddingBottom: 8 },
  avatarRing: { padding: 3, borderRadius: 50, borderWidth: 2 },
  avatar: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 14 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },

  section: { marginTop: 24 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10, paddingHorizontal: 4 },
  group: { gap: 10 },

  fieldLabel: { marginBottom: 6 },
  readOnly: {
    minHeight: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  actions: { flexDirection: "row", gap: 10 },

  devicesHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  refresh: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  devicePad: { padding: 16, gap: 16 },
  deviceSkeleton: { flexDirection: "row", alignItems: "center", gap: 12 },
  device: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  deviceIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  deviceTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontSize: 9, lineHeight: 12 },
  deviceAction: { width: 36, height: 36, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },

  dangerRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.lg, borderWidth: 1 },
  dangerIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
});
