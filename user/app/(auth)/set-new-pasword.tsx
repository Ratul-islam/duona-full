import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";

import { authService } from "../../src/auth/auth.service";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AuthScaffold, Banner, Button, TextField } from "../../src/ui/kit";

const MIN_PASSWORD_LENGTH = 8;

export default function SetNewPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ resetToken?: string }>();
  const resetToken = params.resetToken ? String(params.resetToken) : "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onSubmit = async () => {
    setErr(null);
    if (!resetToken.trim()) return setErr("This reset link has expired. Please start again.");
    if (!password.trim()) return setErr("Please enter your new password.");
    if (password.length < MIN_PASSWORD_LENGTH) return setErr(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirmPassword) return setErr("Passwords don't match.");

    setLoading(true);
    try {
      await authService.resetPasswordConfirm({ resetToken, password });
      router.replace({ pathname: "/(auth)/login", params: { reset: "true" } });
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthScaffold
      title="Set a new password"
      subtitle="Choose a password you haven't used here before."
      onBack={() => router.replace("/(auth)/login")}
    >
      {err ? <Banner tone="danger" message={err} /> : null}

      <TextField
        label="New password"
        icon="lock-closed-outline"
        placeholder="At least 8 characters"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        value={password}
        onChangeText={(t) => {
          setPassword(t);
          if (err) setErr(null);
        }}
      />
      <TextField
        label="Confirm password"
        icon="lock-closed-outline"
        placeholder="Type it again"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        value={confirmPassword}
        onChangeText={(t) => {
          setConfirmPassword(t);
          if (err) setErr(null);
        }}
        returnKeyType="go"
        onSubmitEditing={onSubmit}
      />

      <Button title="Update password" onPress={onSubmit} loading={loading} />
    </AuthScaffold>
  );
}
