import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";

import { authService } from "../../src/auth/auth.service";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AuthScaffold, Banner, Button, TextField, TextLink } from "../../src/ui/kit";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();

  const [email, setEmail] = useState(params.email ? String(params.email) : "");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const backToLogin = () => (router.canGoBack() ? router.back() : router.replace("/(auth)/login"));

  const onSendOtp = async () => {
    const cleanEmail = email.trim();
    setErr(null);
    if (!cleanEmail) return setErr("Please enter your email.");

    setLoading(true);
    try {
      await authService.forgotPassword({ email: cleanEmail });
      router.push({ pathname: "/(auth)/verify-reset-otp", params: { email: cleanEmail } });
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthScaffold
      title="Reset your password"
      subtitle="Enter your email and we'll send you a code."
      onBack={backToLogin}
      footer={<TextLink title="Back to sign in" tone="muted" onPress={backToLogin} />}
    >
      {err ? <Banner tone="danger" message={err} /> : null}

      <TextField
        label="Email"
        icon="mail-outline"
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        value={email}
        onChangeText={(text) => {
          setEmail(text);
          if (err) setErr(null);
        }}
        returnKeyType="send"
        onSubmitEditing={onSendOtp}
      />

      <Button title="Send code" onPress={onSendOtp} loading={loading} />
    </AuthScaffold>
  );
}
