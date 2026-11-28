import { Redirect } from "expo-router";

// Sign-up lives on the login screen (email first, then the sign-up form for a new email).
export default function RegisterScreen() {
  return <Redirect href="/(auth)/login" />;
}
