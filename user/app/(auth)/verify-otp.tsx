import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";

import { authService } from "../../src/auth/auth.service";
import { useAuthStore } from "../../src/auth/auth.store";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AuthScaffold, Banner, Button, TextField, TextLink } from "../../src/ui/kit";

export default function VerifyOtpScreen() {
  const router = useRouter();
  const bootstrap = useAuthStore((st) => st.bootstrap);
  const params = useLocalSearchParams<{ email?: string }>();
  const email = params.email ? String(params.email) : "";

  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const onVerify = async () => {
    setErr(null);
    setInfo(null);
    if (!email.trim()) return setErr("Email is missing. Please go back and try again.");
    if (otp.trim().length !== 6) return setErr("Enter the 6-digit code.");

    setLoading(true);
    try {
      await authService.verifyEmailOtp({ email: email.trim(), code: otp.trim() });
      await bootstrap();
      router.replace({ pathname: "/(auth)/login", params: { verified: "true", email } });
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onResend = async () => {
    setErr(null);
    setInfo(null);
    if (!email.trim()) return setErr("Email is missing. Please go back and try again.");

    setResending(true);
    try {
      await authService.resendEmailOtp({ email: email.trim(), type: "EMAIL_VERIFICATION" });
      setInfo("We've sent you a new code.");
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthScaffold
      title="Verify your email"
      subtitle={`Enter the 6-digit code we sent to ${email || "your email"}.`}
      onBack={() => router.replace("/(auth)/login")}
      footer={<TextLink title="Use a different email" tone="muted" onPress={() => router.replace("/(auth)/login")} />}
    >
      {info ? <Banner tone="success" message={info} /> : null}
      {err ? <Banner tone="danger" message={err} /> : null}

      <TextField
        label="Verification code"
        placeholder="000000"
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        value={otp}
        onChangeText={(text) => {
          setOtp(text.replace(/[^0-9]/g, ""));
          if (err) setErr(null);
        }}
        onSubmitEditing={onVerify}
        style={{ fontSize: 20, letterSpacing: 8, textAlign: "center" }}
      />

      <Button title="Verify" onPress={onVerify} loading={loading} disabled={resending} />
      <Button
        title="Resend code"
        variant="secondary"
        onPress={onResend}
        loading={resending}
        disabled={loading}
        style={{ marginTop: 12 }}
      />
    </AuthScaffold>
  );
}
