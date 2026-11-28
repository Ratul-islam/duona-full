import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";

import { authService } from "../../src/auth/auth.service";
import { useAuthStore } from "../../src/auth/auth.store";
import { describeGoogleError, getGoogleIdToken } from "../../src/auth/google";
import { getErrorMessage } from "../../src/ui/auth/error";
import { AuthScaffold, Banner, Button, TextField, TextLink } from "../../src/ui/kit";

type AuthMode = "email" | "login" | "register";

const MIN_PASSWORD_LENGTH = 8;

/** Email first: a known email asks for the password, an unknown one opens sign-up. */
export default function LoginScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ verified?: string; reset?: string; email?: string }>();

  const login = useAuthStore((st) => st.login);
  const googleLogin = useAuthStore((st) => st.googleLogin);

  const returning = params.verified === "true" || params.reset === "true";
  const [mode, setMode] = useState<AuthMode>(returning ? "login" : "email");

  const [email, setEmail] = useState(params.email ? String(params.email) : "");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(
    params.verified === "true"
      ? "Email verified. Sign in to continue."
      : params.reset === "true"
        ? "Password updated. Sign in with your new password."
        : null
  );

  const resetMessages = () => {
    if (err) setErr(null);
    if (info) setInfo(null);
  };

  const onCheckEmail = async () => {
    const cleanEmail = email.trim();
    setErr(null);
    setInfo(null);
    if (!cleanEmail) return setErr("Please enter your email.");

    setLoading(true);
    try {
      await authService.exists({ email: cleanEmail });
      setMode("login");
      setPassword("");
    } catch (e: any) {
      const status = e?.response?.status ?? e?.status ?? e?.data?.statusCode ?? e?.statusCode;
      if (status === 404) {
        setMode("register");
        setFirst("");
        setLast("");
        setPassword("");
        return;
      }
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onLogin = async () => {
    const cleanEmail = email.trim();
    setErr(null);
    setInfo(null);
    if (!cleanEmail) return setErr("Please enter your email.");
    if (!password) return setErr("Please enter your password.");

    setLoading(true);
    try {
      await login(cleanEmail, password);
      router.replace("/");
    } catch (e: any) {
      // The server has just emailed a fresh code.
      if (e?.response?.data?.code === "EMAIL_NOT_VERIFIED") {
        router.replace({ pathname: "/(auth)/verify-otp", params: { email: cleanEmail } });
        return;
      }
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onRegister = async () => {
    const cleanEmail = email.trim();
    setErr(null);
    setInfo(null);
    if (!first.trim()) return setErr("Please enter your first name.");
    if (!last.trim()) return setErr("Please enter your last name.");
    if (!cleanEmail) return setErr("Please enter your email.");
    if (password.length < MIN_PASSWORD_LENGTH) {
      return setErr(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    setLoading(true);
    try {
      await authService.register({ firstName: first.trim(), lastName: last.trim(), email: cleanEmail, password });
      router.push({ pathname: "/(auth)/verify-otp", params: { email: cleanEmail } });
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onPrimaryPress = () => {
    if (mode === "email") return onCheckEmail();
    if (mode === "login") return onLogin();
    return onRegister();
  };

  const onGoogle = async () => {
    try {
      setErr(null);
      setInfo(null);
      setGoogleLoading(true);
      const idToken = await getGoogleIdToken();
      if (!idToken) return; // closed the account picker
      await googleLogin(idToken);
      router.replace("/");
    } catch (e: any) {
      setErr(describeGoogleError(e));
    } finally {
      setGoogleLoading(false);
    }
  };

  const useDifferentEmail = () => {
    setMode("email");
    setFirst("");
    setLast("");
    setPassword("");
    setErr(null);
    setInfo(null);
  };

  const copy = {
    email: { title: "Welcome", subtitle: "Sign in or create an account to start playing.", button: "Continue" },
    login: { title: "Welcome back", subtitle: "Enter your password to sign in.", button: "Sign in" },
    register: { title: "Create your account", subtitle: "A few details and you're ready to play.", button: "Create account" },
  }[mode];

  return (
    <AuthScaffold
      title={copy.title}
      subtitle={copy.subtitle}
      showLegal
      footer={
        mode === "email" ? null : (
          <>
            {mode === "login" ? (
              <TextLink
                title="Forgot password?"
                onPress={() => router.push({ pathname: "/(auth)/forgot-password", params: { email: email.trim() } })}
              />
            ) : null}
            <TextLink title="Use a different email" onPress={useDifferentEmail} tone="muted" />
          </>
        )
      }
    >
      {info ? <Banner tone="success" message={info} /> : null}
      {err ? <Banner tone="danger" message={err} /> : null}

      {mode === "register" ? (
        <>
          <TextField
            label="First name"
            placeholder="Pat"
            value={first}
            onChangeText={(t) => {
              setFirst(t);
              resetMessages();
            }}
            autoComplete="given-name"
            textContentType="givenName"
          />
          <TextField
            label="Last name"
            placeholder="Player"
            value={last}
            onChangeText={(t) => {
              setLast(t);
              resetMessages();
            }}
            autoComplete="family-name"
            textContentType="familyName"
          />
        </>
      ) : null}

      <TextField
        label="Email"
        icon="mail-outline"
        placeholder="you@example.com"
        autoCapitalize="none"
        keyboardType="email-address"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        editable={mode === "email"}
        value={email}
        onChangeText={(t) => {
          setEmail(t);
          resetMessages();
        }}
        returnKeyType={mode === "email" ? "go" : "next"}
        onSubmitEditing={mode === "email" ? onPrimaryPress : undefined}
      />

      {mode !== "email" ? (
        <TextField
          label="Password"
          icon="lock-closed-outline"
          placeholder={mode === "register" ? "At least 8 characters" : "Your password"}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          textContentType={mode === "register" ? "newPassword" : "password"}
          value={password}
          onChangeText={(t) => {
            setPassword(t);
            resetMessages();
          }}
          returnKeyType="go"
          onSubmitEditing={onPrimaryPress}
        />
      ) : null}

      <Button title={copy.button} onPress={onPrimaryPress} loading={loading} disabled={googleLoading} />

      {mode === "email" ? (
        <Button
          title="Continue with Google"
          icon="logo-google"
          variant="secondary"
          onPress={onGoogle}
          loading={googleLoading}
          disabled={loading}
          style={{ marginTop: 12 }}
        />
      ) : null}
    </AuthScaffold>
  );
}
