import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { BackHandler, Pressable, StyleSheet, TextInput, View } from "react-native";

import { accountService } from "../../src/account/account.service";
import { useAuthStore } from "../../src/auth/auth.store";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AppText, Banner, Button, Header, Screen, TextField } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";
import { useTheme } from "../../src/ui/theme/theme";
import { fonts } from "../../src/ui/theme/fonts";

type Step = "verify" | "code" | "password" | "done";
type IconName = React.ComponentProps<typeof Ionicons>["name"];

const STEPS: Exclude<Step, "done">[] = ["verify", "code", "password"];
const CODE_LENGTH = 6;
const MIN_PASSWORD_LENGTH = 8;
const RESEND_SECONDS = 60;
// The server's answers that mean the emailed code, not the password, was the problem.
const CODE_ERRORS = ["OTP_INVALID", "OTP_ATTEMPTS_EXCEEDED", "OTP_REQUIRED"];

/**
 * Changing (or, for Google-only accounts, setting) the password in three steps:
 * email a code, enter the code, choose the new password.
 */
export default function ChangePasswordScreen() {
  const router = useRouter();
  const user = useAuthStore((st) => st.user);
  const refreshUser = useAuthStore((st) => st.refreshUser);
  const hasPassword = user?.authProviders.includes("password") ?? true;

  const [step, setStep] = useState<Step>("verify");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  // Resend countdown.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const goTo = (next: Step) => {
    setError(null);
    setInfo(null);
    setStep(next);
  };

  const back = () => {
    if (step === "code") return goTo("verify");
    if (step === "password") return goTo("code");
    router.back();
  };

  // Android's back button steps back through the flow instead of leaving it.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (step === "code" || step === "password") {
        back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  });

  const sendCode = async (resend = false) => {
    setSending(true);
    setError(null);
    setInfo(null);
    try {
      await accountService.sendPasswordCode();
      setCooldown(RESEND_SECONDS);
      setCode("");
      if (resend) setInfo("We've sent you a new code.");
      setStep("code");
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError("The passwords don't match.");

    setSaving(true);
    try {
      await accountService.changePassword({ code, newPassword: password });
      setPassword("");
      setConfirm("");
      setCode("");
      // A Google-only account now has a password too.
      await refreshUser().catch(() => null);
      goTo("done");
    } catch (e: any) {
      const serverCode = e?.response?.data?.code;
      if (CODE_ERRORS.includes(serverCode)) {
        setCode("");
        setStep("code");
      }
      setError(getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const email = user?.email ?? "your email";
  const title = hasPassword ? "Change password" : "Set a password";

  return (
    <Screen
      scroll
      header={<Header title={title} onBack={step === "done" ? undefined : back} />}
      contentStyle={s.content}
    >
      {step !== "done" ? <StepIndicator current={STEPS.indexOf(step)} /> : null}

      {step === "verify" && (
        <StepBody
          icon="shield-checkmark"
          title="Verify it's you"
          subtitle={
            <>
              To keep your account safe, we&apos;ll send a 6-digit code to{" "}
              <AppText style={s.strong}>{email}</AppText>.
            </>
          }
          error={error}
        >
          <View style={s.tips}>
            <Tip icon="time" text="The code is valid for 10 minutes." />
            <Tip icon="phone-portrait" text="Your other devices will be signed out after the change." />
          </View>
          <Button title="Send code" icon="mail" onPress={() => sendCode()} loading={sending} />
          {cooldown > 0 ? (
            <Button title="I already have a code" variant="ghost" onPress={() => goTo("code")} style={s.gapSm} />
          ) : null}
        </StepBody>
      )}

      {step === "code" && (
        <StepBody
          icon="mail-unread"
          title="Check your email"
          subtitle={
            <>
              Enter the 6-digit code we sent to <AppText style={s.strong}>{email}</AppText>.
            </>
          }
          error={error}
          info={info}
        >
          <CodeInput
            value={code}
            onChange={(text) => {
              setCode(text);
              setError(null);
            }}
            onComplete={() => goTo("password")}
            hasError={!!error}
          />
          <Button title="Continue" onPress={() => goTo("password")} disabled={code.length !== CODE_LENGTH} style={s.gapLg} />
          <View style={s.resend}>
            <AppText variant="label" tone="muted">
              Didn&apos;t get it?
            </AppText>
            {cooldown > 0 ? (
              <AppText variant="label" tone="faint">
                Resend in {cooldown}s
              </AppText>
            ) : (
              <Pressable onPress={() => sendCode(true)} disabled={sending} hitSlop={10} accessibilityRole="button">
                <AppText variant="label" tone="accent">
                  {sending ? "Sending…" : "Resend code"}
                </AppText>
              </Pressable>
            )}
          </View>
          <AppText variant="caption" tone="faint" align="center" style={s.gapSm}>
            Check your spam folder if it isn&apos;t in your inbox.
          </AppText>
        </StepBody>
      )}

      {step === "password" && (
        <StepBody
          icon="key"
          title="Create a new password"
          subtitle="Choose something strong that you don't use anywhere else."
          error={error}
        >
          <TextField
            label="New password"
            icon="lock-closed"
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setError(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            maxLength={128}
            autoFocus
          />
          <StrengthMeter password={password} />
          <TextField
            label="Confirm new password"
            icon="lock-closed"
            value={confirm}
            onChangeText={(text) => {
              setConfirm(text);
              setError(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            maxLength={128}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          <View style={s.checks}>
            <Check ok={password.length >= MIN_PASSWORD_LENGTH} text={`At least ${MIN_PASSWORD_LENGTH} characters`} />
            <Check ok={/[a-z]/i.test(password) && /\d/.test(password)} text="Letters and numbers" optional />
            <Check ok={password.length > 0 && password === confirm} text="Passwords match" />
          </View>
          <Button
            title={hasPassword ? "Update password" : "Set password"}
            onPress={submit}
            loading={saving}
            disabled={password.length < MIN_PASSWORD_LENGTH || password !== confirm}
          />
        </StepBody>
      )}

      {step === "done" && <Done hasPassword={hasPassword} onFinish={() => router.back()} />}
    </Screen>
  );
}

function StepIndicator({ current }: { current: number }) {
  const { colors } = useTheme();
  const labels = ["Verify", "Code", "Password"];
  return (
    <View style={s.stepper} accessibilityLabel={`Step ${current + 1} of ${labels.length}`}>
      <View style={s.bars}>
        {labels.map((label, i) => (
          <View key={label} style={[s.bar, { backgroundColor: i <= current ? colors.accent : colors.surfaceAlt }]} />
        ))}
      </View>
      <View style={s.stepLabels}>
        {labels.map((label, i) => (
          <AppText key={label} variant="caption" tone={i === current ? "default" : i < current ? "accent" : "faint"} style={s.stepLabel}>
            {i < current ? "✓ " : ""}
            {label}
          </AppText>
        ))}
      </View>
    </View>
  );
}

function StepBody({
  icon,
  title,
  subtitle,
  error,
  info,
  children,
}: {
  icon: IconName;
  title: string;
  subtitle: React.ReactNode;
  error?: string | null;
  info?: string | null;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={[s.hero, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name={icon} size={30} color={colors.accentText} />
      </View>
      <AppText variant="title" align="center">
        {title}
      </AppText>
      <AppText tone="muted" align="center" style={s.subtitle}>
        {subtitle}
      </AppText>
      {error ? <Banner tone="danger" message={error} /> : info ? <Banner tone="success" message={info} /> : null}
      {children}
    </View>
  );
}

function Tip({ icon, text }: { icon: IconName; text: string }) {
  const { colors } = useTheme();
  return (
    <View style={s.tip}>
      <Ionicons name={icon} size={18} color={colors.textMuted} />
      <AppText variant="label" tone="muted" style={s.flex}>
        {text}
      </AppText>
    </View>
  );
}

/** Six digit boxes over one hidden input, so paste and SMS/email autofill still work. */
function CodeInput({
  value,
  onChange,
  onComplete,
  hasError,
}: {
  value: string;
  onChange: (text: string) => void;
  onComplete: () => void;
  hasError: boolean;
}) {
  const { colors, scheme } = useTheme();
  const input = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 250);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Pressable onPress={() => input.current?.focus()} accessibilityLabel="Verification code" style={s.codeRow}>
      {Array.from({ length: CODE_LENGTH }, (_, i) => {
        const active = focused && (i === value.length || (i === CODE_LENGTH - 1 && value.length === CODE_LENGTH));
        const borderColor = hasError ? colors.danger : active ? colors.accentText : value[i] ? colors.borderStrong : colors.border;
        return (
          <View key={i} style={[s.codeBox, { backgroundColor: colors.surfaceAlt, borderColor }, active && s.codeBoxActive]}>
            <AppText variant="title">{value[i] ?? ""}</AppText>
          </View>
        );
      })}
      <TextInput
        ref={input}
        value={value}
        onChangeText={(text) => {
          const digits = text.replace(/\D/g, "").slice(0, CODE_LENGTH);
          onChange(digits);
          if (digits.length === CODE_LENGTH) onComplete();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        keyboardAppearance={scheme}
        maxLength={CODE_LENGTH}
        caretHidden
        style={s.hiddenInput}
      />
    </Pressable>
  );
}

function strength(password: string) {
  if (!password) return 0;
  let score = 0;
  if (password.length >= MIN_PASSWORD_LENGTH) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^a-zA-Z0-9]/.test(password)) score++;
  return Math.min(4, Math.max(1, score - (password.length < MIN_PASSWORD_LENGTH ? 1 : 0)));
}

function StrengthMeter({ password }: { password: string }) {
  const { colors } = useTheme();
  const score = strength(password);
  if (!password) return null;
  const levels = [
    { label: "Weak", color: colors.danger },
    { label: "Fair", color: colors.warning },
    { label: "Good", color: colors.accentText },
    { label: "Strong", color: colors.accent },
  ];
  const level = levels[score - 1];
  return (
    <View style={s.meter}>
      <View style={s.meterBars}>
        {levels.map((_, i) => (
          <View key={i} style={[s.meterBar, { backgroundColor: i < score ? level.color : colors.surfaceAlt }]} />
        ))}
      </View>
      <AppText variant="caption" style={{ color: level.color, fontFamily: fonts.bold }}>
        {level.label}
      </AppText>
    </View>
  );
}

function Check({ ok, text, optional }: { ok: boolean; text: string; optional?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={s.check}>
      <Ionicons
        name={ok ? "checkmark-circle" : "ellipse-outline"}
        size={16}
        color={ok ? colors.accentText : colors.textFaint}
      />
      <AppText variant="caption" tone={ok ? "default" : "muted"}>
        {text}
        {optional ? <AppText variant="caption" tone="faint"> (recommended)</AppText> : null}
      </AppText>
    </View>
  );
}

function Done({ hasPassword, onFinish }: { hasPassword: boolean; onFinish: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={s.done}>
      <View style={[s.doneIcon, { backgroundColor: colors.accent }]}>
        <Ionicons name="checkmark" size={44} color={colors.onAccent} />
      </View>
      <AppText variant="title" align="center">
        {hasPassword ? "Password updated" : "Password set"}
      </AppText>
      <AppText tone="muted" align="center" style={s.subtitle}>
        You&apos;re still signed in here. Any other devices have been signed out and will need the new password.
      </AppText>
      <Button title="Back to account" onPress={onFinish} style={s.doneButton} />
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { maxWidth: 480, paddingTop: 4 },
  strong: { fontFamily: fonts.bold },
  gapSm: { marginTop: 8 },
  gapLg: { marginTop: 20 },

  stepper: { marginBottom: 28 },
  bars: { flexDirection: "row", gap: 6 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  stepLabels: { flexDirection: "row", marginTop: 8 },
  stepLabel: { flex: 1 },

  hero: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: 16 },
  subtitle: { marginTop: 8, marginBottom: 24 },

  tips: { gap: 12, marginBottom: 24 },
  tip: { flexDirection: "row", alignItems: "center", gap: 10 },

  codeRow: { flexDirection: "row", justifyContent: "center", gap: 8 },
  codeBox: {
    flex: 1,
    maxWidth: 52,
    aspectRatio: 0.85,
    borderRadius: radius.md,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  codeBoxActive: { borderWidth: 2 },
  hiddenInput: { position: "absolute", width: 1, height: 1, opacity: 0 },
  resend: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6, marginTop: 20 },

  meter: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: -6, marginBottom: 14 },
  meterBars: { flex: 1, flexDirection: "row", gap: 4 },
  meterBar: { flex: 1, height: 4, borderRadius: 2 },
  checks: { gap: 8, marginBottom: 20 },
  check: { flexDirection: "row", alignItems: "center", gap: 8 },

  done: { alignItems: "center", paddingTop: 40 },
  doneIcon: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center", marginBottom: 20 },
  doneButton: { alignSelf: "stretch", marginTop: 8 },
});
