import { showAlert } from "../ui/app/appAlert";
import { getErrorMessage } from "../ui/auth/error";
import { useAuthStore } from "./auth.store";

/**
 * Asks whether to sign out here or on every device. The root layout sends the app to the
 * login screen once the session ends, so callers don't need to navigate.
 */
export function confirmSignOut() {
  const { logout, logoutEverywhere } = useAuthStore.getState();

  showAlert("Sign out", "Sign out of this device only, or of every device signed in to your account?", [
    { text: "Cancel", style: "cancel" },
    {
      text: "All devices",
      style: "destructive",
      onPress: () => {
        logoutEverywhere().catch((error) => showAlert("Couldn't sign out everywhere", getErrorMessage(error)));
      },
    },
    { text: "This device", onPress: () => void logout() },
  ]);
}
