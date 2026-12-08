import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { showAlert } from "../ui/app/appAlert";
import { useAuthStore } from "../auth/auth.store";
import type { AuthUser } from "../auth/auth.types";
import { getErrorMessage } from "../ui/auth/error";
import { accountService, type SignedInSession } from "./account.service";
import { useTheme, type ThemeColors } from "../ui/theme/theme";

export type AccountPalette = {
  /** The accent as a text or spinner colour (readable on `card`). */
  accentText: string;
  card: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  onAccent: string;
  danger: string;
  success: string;
  inputBg: string;
  inputBorder: string;
  placeholder: string;
  chipBg: string;
};

const MIN_PASSWORD_LENGTH = 8;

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

/**
 * The signed-in account's settings: identity, name, password, signed-in devices and sign-out.
 * Shared by the player and owner apps; each passes its own colours.
 */
/** The account screens' colours, from the app theme. */
function themedPalette(c: ThemeColors): AccountPalette {
  return {
    card: c.surface,
    border: c.border,
    text: c.text,
    muted: c.textMuted,
    accent: c.accent,
    accentText: c.accentText,
    onAccent: c.onAccent,
    danger: c.danger,
    success: c.accentText,
    inputBg: c.surfaceAlt,
    inputBorder: c.border,
    placeholder: c.textFaint,
    chipBg: c.surfaceAlt,
  };
}

export function AccountSettings({ palette: override }: { palette?: AccountPalette }) {
  const { colors } = useTheme();
  const palette = useMemo(() => override ?? themedPalette(colors), [override, colors]);
  const s = useMemo(() => makeStyles(palette), [palette]);
  const user = useAuthStore((st) => st.user);
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The profile can be missing if the app started offline.
  const loadUser = useCallback(() => {
    refreshUser().then(
      () => setLoadError(null),
      (error) => setLoadError(getErrorMessage(error))
    );
  }, [refreshUser]);

  useEffect(() => {
    if (!user) loadUser();
  }, [user, loadUser]);

  if (!user) {
    return (
      <View style={[s.card, s.centered]}>
        {loadError ? (
          <>
            <Text style={s.error}>{loadError}</Text>
            <Pressable style={s.secondaryButton} onPress={loadUser}>
              <Text style={s.secondaryButtonText}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={palette.accentText} />
        )}
      </View>
    );
  }

  return (
    <View>
      <IdentityCard user={user} s={s} />
      <ProfileForm user={user} s={s} palette={palette} />
      <PasswordForm user={user} s={s} palette={palette} />
      <DevicesSection s={s} palette={palette} />
      <SignOutSection s={s} />
      <DeleteAccountSection user={user} s={s} palette={palette} />
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;
type SectionProps = { s: Styles; palette: AccountPalette };

function IdentityCard({ user, s }: { user: AuthUser; s: Styles }) {
  return (
    <View style={[s.card, s.identity]}>
      {user.avatar ? (
        <Image source={{ uri: user.avatar }} style={s.avatar} />
      ) : (
        <View style={[s.avatar, s.avatarFallback]}>
          <Text style={s.avatarText}>{initials(user)}</Text>
        </View>
      )}
      <Text style={s.name}>{user.name || "Your account"}</Text>
      <Text style={s.email}>{user.email}</Text>
      <View style={s.chips}>
        {user.authProviders.includes("google") && <Chip s={s} icon="logo-google" label="Google" />}
        {user.authProviders.includes("password") && <Chip s={s} icon="key-outline" label="Password" />}
        <Chip s={s} icon={user.role === "owner" ? "hardware-chip-outline" : "game-controller-outline"} label={user.role === "owner" ? "Owner" : "Player"} />
      </View>
      {user.createdAt ? <Text style={s.muted}>Member since {formatDate(user.createdAt)}</Text> : null}
    </View>
  );
}

function Chip({ s, icon, label }: { s: Styles; icon: keyof typeof Ionicons.glyphMap; label: string }) {
  return (
    <View style={s.chip}>
      <Ionicons name={icon} size={12} style={s.chipIcon} />
      <Text style={s.chipText}>{label}</Text>
    </View>
  );
}

function Field(props: {
  s: Styles;
  palette: AccountPalette;
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  secure?: boolean;
  numeric?: boolean;
  autoComplete?: "name-given" | "name-family" | "name" | "password" | "new-password" | "one-time-code" | "postal-address-locality" | "country" | "off";
  placeholder?: string;
  maxLength?: number;
}) {
  const { s, palette } = props;
  return (
    <View style={s.field}>
      <Text style={s.label}>{props.label}</Text>
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        style={s.input}
        placeholder={props.placeholder}
        placeholderTextColor={palette.placeholder}
        secureTextEntry={props.secure}
        autoCapitalize={props.secure || props.numeric ? "none" : "words"}
        autoCorrect={false}
        autoComplete={props.autoComplete}
        keyboardType={props.numeric ? "number-pad" : "default"}
        maxLength={props.maxLength ?? (props.numeric ? 6 : 128)}
      />
    </View>
  );
}

function Button(props: { s: Styles; palette: AccountPalette; title: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const { s, palette } = props;
  const inactive = props.disabled || props.busy;
  return (
    <Pressable
      onPress={props.onPress}
      disabled={inactive}
      style={({ pressed }) => [s.button, inactive && s.buttonDisabled, pressed && { opacity: 0.85 }]}
    >
      {props.busy ? <ActivityIndicator color={palette.onAccent} /> : <Text style={s.buttonText}>{props.title}</Text>}
    </Pressable>
  );
}

function Feedback({ s, error, info }: { s: Styles; error: string | null; info: string | null }) {
  if (error) return <Text style={s.error}>{error}</Text>;
  if (info) return <Text style={s.success}>{info}</Text>;
  return null;
}

function ProfileForm({ user, s, palette }: { user: AuthUser } & SectionProps) {
  const setUser = useAuthStore((st) => st.setUser);
  const isOwner = user.role === "owner";

  const [name, setName] = useState(user.name);
  const [firstName, setFirstName] = useState(user.firstName ?? "");
  const [lastName, setLastName] = useState(user.lastName ?? "");
  // Where the player climbs (optional).
  const [city, setCity] = useState(user.city ?? "");
  const [country, setCountry] = useState(user.country ?? "");
  const [gym, setGym] = useState(user.gym ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const changed = isOwner
    ? name.trim() !== user.name
    : firstName.trim() !== (user.firstName ?? "") ||
      lastName.trim() !== (user.lastName ?? "") ||
      city.trim() !== (user.city ?? "") ||
      country.trim() !== (user.country ?? "") ||
      gym.trim() !== (user.gym ?? "");
  const valid = isOwner ? !!name.trim() : !!firstName.trim();

  const edit = (setter: (text: string) => void) => (text: string) => {
    setter(text);
    setError(null);
    setInfo(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const updated = await accountService.updateProfile(
        isOwner
          ? { name: name.trim() }
          : { firstName: firstName.trim(), lastName: lastName.trim(), city: city.trim(), country: country.trim(), gym: gym.trim() }
      );
      setUser(updated);
      setInfo("Saved.");
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.sectionTitle}>Profile</Text>
      {isOwner ? (
        <Field s={s} palette={palette} label="Name" value={name} onChangeText={edit(setName)} autoComplete="name" />
      ) : (
        <>
          <Field s={s} palette={palette} label="First name" value={firstName} onChangeText={edit(setFirstName)} autoComplete="name-given" />
          <Field s={s} palette={palette} label="Last name" value={lastName} onChangeText={edit(setLastName)} autoComplete="name-family" />
          <Field s={s} palette={palette} label="Gym" value={gym} onChangeText={edit(setGym)} autoComplete="off" placeholder="Where you train" maxLength={60} />
          <Field s={s} palette={palette} label="City" value={city} onChangeText={edit(setCity)} autoComplete="postal-address-locality" maxLength={60} />
          <Field s={s} palette={palette} label="Country" value={country} onChangeText={edit(setCountry)} autoComplete="country" maxLength={60} />
        </>
      )}
      <View style={s.field}>
        <Text style={s.label}>Email</Text>
        <Text style={s.readOnly}>{user.email}</Text>
      </View>
      <Feedback s={s} error={error} info={info} />
      <Button s={s} palette={palette} title="Save changes" onPress={save} busy={busy} disabled={!changed || !valid} />
    </View>
  );
}

function PasswordForm({ user, s, palette }: { user: AuthUser } & SectionProps) {
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const hasPassword = user.authProviders.includes("password");

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const edit = (setter: (text: string) => void) => (text: string) => {
    setter(text);
    setError(null);
    setInfo(null);
  };

  const sendCode = async () => {
    setSending(true);
    setError(null);
    setInfo(null);
    try {
      setInfo(await accountService.sendPasswordCode());
      setCodeSent(true);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    setError(null);
    setInfo(null);
    if (next.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (next !== confirm) return setError("The new passwords don't match.");

    setBusy(true);
    try {
      const message = await accountService.changePassword(
        hasPassword ? { currentPassword: current, newPassword: next } : { code: code.trim(), newPassword: next }
      );
      setCurrent("");
      setNext("");
      setConfirm("");
      setCode("");
      setCodeSent(false);
      setInfo(message);
      // A Google-only account now has a password too.
      if (!hasPassword) await refreshUser().catch(() => null);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const ready = next.length > 0 && confirm.length > 0 && (hasPassword ? current.length > 0 : code.trim().length === 6);

  return (
    <View style={s.card}>
      <Text style={s.sectionTitle}>{hasPassword ? "Change password" : "Set a password"}</Text>
      {hasPassword ? (
        <Field s={s} palette={palette} label="Current password" value={current} onChangeText={edit(setCurrent)} secure autoComplete="password" />
      ) : (
        <>
          <Text style={s.muted}>
            You sign in with Google. Add a password to also sign in with your email. We&apos;ll email you a code to confirm it&apos;s you.
          </Text>
          {codeSent ? (
            <Field s={s} palette={palette} label="Code from the email" value={code} onChangeText={edit(setCode)} numeric autoComplete="one-time-code" />
          ) : null}
          <Pressable onPress={sendCode} disabled={sending} style={s.secondaryButton}>
            {sending ? (
              <ActivityIndicator color={palette.text} />
            ) : (
              <Text style={s.secondaryButtonText}>{codeSent ? "Send a new code" : "Email me a code"}</Text>
            )}
          </Pressable>
        </>
      )}
      {(hasPassword || codeSent) && (
        <>
          <Field s={s} palette={palette} label="New password" value={next} onChangeText={edit(setNext)} secure autoComplete="new-password" />
          <Field s={s} palette={palette} label="Confirm new password" value={confirm} onChangeText={edit(setConfirm)} secure autoComplete="new-password" />
          <Text style={s.hint}>Your other devices will be signed out.</Text>
        </>
      )}
      <Feedback s={s} error={error} info={info} />
      {(hasPassword || codeSent) && (
        <Button s={s} palette={palette} title={hasPassword ? "Update password" : "Set password"} onPress={submit} busy={busy} disabled={!ready} />
      )}
    </View>
  );
}

function DevicesSection({ s, palette }: SectionProps) {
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
          setSessions(list);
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
    <View style={s.card}>
      <View style={s.sectionHeader}>
        <Text style={s.sectionTitle}>Signed-in devices</Text>
        <Pressable onPress={reload} hitSlop={10} disabled={loading}>
          <Ionicons name="refresh" size={18} color={palette.muted} />
        </Pressable>
      </View>

      {loading && !sessions ? (
        <ActivityIndicator color={palette.accentText} style={{ marginVertical: 12 }} />
      ) : error ? (
        <Text style={s.error}>{error}</Text>
      ) : (
        sessions?.map((session) => (
          <View key={session.id} style={s.device}>
            <Ionicons
              name={/iphone|ipad|android/i.test(session.deviceName ?? "") ? "phone-portrait-outline" : "desktop-outline"}
              size={22}
              color={palette.muted}
            />
            <View style={s.deviceInfo}>
              <View style={s.deviceTitleRow}>
                <Text style={s.deviceName} numberOfLines={1}>
                  {session.deviceName ?? "Unknown device"}
                </Text>
                {session.current ? <Text style={s.currentBadge}>This device</Text> : null}
              </View>
              <Text style={s.deviceMeta}>
                {session.current ? "Active now" : `Active ${timeAgo(session.lastActiveAt)}`} · Signed in {formatDate(session.startedAt)}
              </Text>
            </View>
            {!session.current &&
              (ending === session.id ? (
                <ActivityIndicator color={palette.danger} />
              ) : (
                <Pressable onPress={() => end(session)} hitSlop={8}>
                  <Text style={s.deviceAction}>Sign out</Text>
                </Pressable>
              ))}
          </View>
        ))
      )}
    </View>
  );
}

function SignOutSection({ s }: { s: Styles }) {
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
    <View style={s.card}>
      <Pressable onPress={() => void logout()} style={s.secondaryButton}>
        <Text style={s.secondaryButtonText}>Sign out</Text>
      </Pressable>
      <Pressable onPress={everywhere} style={s.dangerButton}>
        <Text style={s.dangerButtonText}>Sign out of all devices</Text>
      </Pressable>
    </View>
  );
}

/**
 * Deleting the account for good: what goes, then the password (or an emailed code, for Google accounts), then one
 * last "are you sure". Signs out afterwards.
 */
function DeleteAccountSection({ user, s, palette }: { user: AuthUser } & SectionProps) {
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
      showAlert("Account deleted", "Your account, routes and game history have been deleted.");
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

  const close = () => {
    setOpen(false);
    setPassword("");
    setCode("");
    setError(null);
    setInfo(null);
  };

  if (!open) {
    return (
      <View style={s.card}>
        <Pressable onPress={() => setOpen(true)} style={s.dangerButton} accessibilityRole="button">
          <Text style={s.dangerButtonText}>Delete account</Text>
        </Pressable>
      </View>
    );
  }

  const ready = useCode ? codeSent && code.trim().length === 6 : password.length > 0;
  return (
    <View style={[s.card, { borderColor: palette.danger }]}>
      <Text style={[s.sectionTitle, { color: palette.danger }]}>Delete account</Text>
      <Text style={s.muted}>
        Deleting your account can&apos;t be undone. Your routes, game history, ratings and favourites are deleted, and any
        game you&apos;re playing ends. Players who saved your routes keep their copies.
      </Text>

      {useCode ? (
        <>
          <Text style={s.hint}>
            {hasPassword ? "We'll email you a code to confirm it's you." : "You sign in with Google, so we'll email you a code to confirm it's you."}
          </Text>
          {codeSent ? (
            <Field
              s={s}
              palette={palette}
              label="Code from the email"
              value={code}
              onChangeText={(t) => {
                setCode(t);
                setError(null);
              }}
              numeric
              autoComplete="one-time-code"
            />
          ) : null}
          <Pressable onPress={sendCode} disabled={sending} style={s.secondaryButton}>
            {sending ? <ActivityIndicator color={palette.text} /> : <Text style={s.secondaryButtonText}>{codeSent ? "Send a new code" : "Email me a code"}</Text>}
          </Pressable>
        </>
      ) : (
        <Field
          s={s}
          palette={palette}
          label="Your password"
          value={password}
          onChangeText={(t) => {
            setPassword(t);
            setError(null);
          }}
          secure
          autoComplete="password"
        />
      )}
      {hasPassword ? (
        <Pressable
          onPress={() => {
            setUseCode((v) => !v);
            setError(null);
            setInfo(null);
          }}
          hitSlop={8}
          style={{ marginBottom: 12 }}
        >
          <Text style={[s.hint, { color: palette.accentText, marginBottom: 0 }]}>
            {useCode ? "Use my password instead" : "Forgot your password? Use an emailed code"}
          </Text>
        </Pressable>
      ) : null}

      <Feedback s={s} error={error} info={info} />
      <Pressable
        onPress={confirm}
        disabled={!ready || busy}
        accessibilityRole="button"
        style={({ pressed }) => [s.button, { backgroundColor: palette.danger }, (!ready || busy) && s.buttonDisabled, pressed && { opacity: 0.85 }]}
      >
        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[s.buttonText, { color: "#FFFFFF" }]}>Delete my account</Text>}
      </Pressable>
      <Pressable onPress={close} disabled={busy} style={[s.dangerButton, { marginTop: 4 }]}>
        <Text style={[s.secondaryButtonText, { color: palette.muted }]}>Cancel</Text>
      </Pressable>
    </View>
  );
}

function makeStyles(p: AccountPalette) {
  return StyleSheet.create({
    card: {
      backgroundColor: p.card,
      borderColor: p.border,
      borderWidth: 1,
      borderRadius: 20,
      padding: 18,
      marginBottom: 16,
    },
    centered: { alignItems: "center", paddingVertical: 32 },
    identity: { alignItems: "center" },
    avatar: { width: 76, height: 76, borderRadius: 38, marginBottom: 12 },
    avatarFallback: { backgroundColor: p.accent, alignItems: "center", justifyContent: "center" },
    avatarText: { color: p.onAccent, fontSize: 26, fontWeight: "800" },
    name: { color: p.text, fontSize: 20, fontWeight: "800", textAlign: "center" },
    email: { color: p.muted, fontSize: 14, marginTop: 4, marginBottom: 12, textAlign: "center" },
    chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginBottom: 10 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: p.chipBg,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    chipIcon: { color: p.text, marginRight: 4 },
    chipText: { color: p.text, fontSize: 12, fontWeight: "700" },

    sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    sectionTitle: { color: p.text, fontSize: 16, fontWeight: "800", marginBottom: 12 },
    muted: { color: p.muted, fontSize: 13, lineHeight: 19, marginBottom: 12 },
    hint: { color: p.muted, fontSize: 12, marginBottom: 10 },

    field: { marginBottom: 12 },
    label: { color: p.muted, fontSize: 12, fontWeight: "700", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.4 },
    input: {
      backgroundColor: p.inputBg,
      borderColor: p.inputBorder,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: p.text,
      fontSize: 15,
    },
    readOnly: { color: p.muted, fontSize: 15, paddingVertical: 4 },

    button: {
      backgroundColor: p.accent,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: "center",
      marginTop: 4,
    },
    buttonDisabled: { opacity: 0.4 },
    buttonText: { color: p.onAccent, fontSize: 15, fontWeight: "800" },
    secondaryButton: {
      borderColor: p.inputBorder,
      borderWidth: 1,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: "center",
      marginBottom: 12,
    },
    secondaryButtonText: { color: p.text, fontSize: 15, fontWeight: "700" },
    dangerButton: { borderRadius: 12, paddingVertical: 13, alignItems: "center" },
    dangerButtonText: { color: p.danger, fontSize: 15, fontWeight: "700" },

    error: { color: p.danger, fontSize: 13, fontWeight: "600", marginBottom: 10 },
    success: { color: p.success, fontSize: 13, fontWeight: "600", marginBottom: 10 },

    device: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 12,
      borderTopColor: p.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 12,
    },
    deviceInfo: { flex: 1 },
    deviceTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    deviceName: { color: p.text, fontSize: 14, fontWeight: "700", flexShrink: 1 },
    currentBadge: {
      color: p.onAccent,
      backgroundColor: p.accent,
      fontSize: 10,
      fontWeight: "800",
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      overflow: "hidden",
    },
    deviceMeta: { color: p.muted, fontSize: 12, marginTop: 3 },
    deviceAction: { color: p.danger, fontSize: 13, fontWeight: "700" },
  });
}
