import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { authService } from "@/src/auth/auth.service";
import { useAuthStore } from "@/src/auth/auth.store";
import { describeGoogleError, getGoogleIdToken } from "@/src/auth/google";
import { getErrorMessage } from "@/src/ui/auth/error";

export type AuthMode = "email" | "login" | "register";

const MIN_PASSWORD_LENGTH = 8;

export function useAuthScreenLogic() {
  const router = useRouter();
  const params = useLocalSearchParams<{ verified?: string; reset?: string; email?: string }>();

  const login = useAuthStore((st : any) => st.login);
  const googleLogin = useAuthStore((st : any) => st.googleLogin);

  // Coming back from verifying an email or resetting a password: straight to the password field.
  const returning = params.verified === "true" || params.reset === "true";
  const [mode, setMode] = useState<AuthMode>(returning ? "login" : "email");
  const [email, setEmail] = useState(params.email ? String(params.email) : "");
  const [name, setName] = useState("");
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
        setName("");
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
      router.replace("/(app)");
    } catch (e: any) {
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

    if (!name.trim()) return setErr("Please enter your name.");
    if (!cleanEmail) return setErr("Please enter your email.");
    if (password.length < MIN_PASSWORD_LENGTH) {
      return setErr(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    setLoading(true);
    try {
      await authService.register({ name: name.trim(), email: cleanEmail, password });
      router.push({ pathname: "/(auth)/verify-otp", params: { email: cleanEmail } });
    } catch (e: any) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onPrimaryPress = async () => {
    if (mode === "email") return await onCheckEmail();
    if (mode === "login") return await onLogin();
    await onRegister();
  };

  const onGoogle = async () => {
    try {
      setErr(null);
      setInfo(null);
      setGoogleLoading(true);

      const idToken = await getGoogleIdToken();
      if (!idToken) return; // closed the account picker

      await googleLogin(idToken);
      router.replace("/(app)");
    } catch (e: any) {
      setErr(describeGoogleError(e));
    } finally {
      setGoogleLoading(false);
    }
  };

  const useDifferentEmail = () => {
    setMode("email");
    setName("");
    setPassword("");
    setErr(null);
    setInfo(null);
  };

  const textAssets = {
    email: { title: "Owner sign in", subtitle: "Manage your Duonamic arenas.", buttonTitle: "Continue" },
    login: { title: "Welcome back", subtitle: "Enter your password to sign in.", buttonTitle: "Sign in" },
    register: { title: "Create owner account", subtitle: "Set up your account to add your arenas.", buttonTitle: "Create account" },
  }[mode];

  return {
    state: { mode, email, name, password, loading, googleLoading, err, info },
    actions: { setEmail, setName, setPassword, resetMessages, onPrimaryPress, onGoogle, useDifferentEmail },
    textAssets,
    router
  };
}