import { ENV } from "../config/env";
import { getErrorMessage } from "../ui/auth/error";

type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

let cachedModule: GoogleSignInModule | null | undefined;
let configured = false;

// The native module isn't in Expo Go; loading it lazily keeps the rest of the app usable there.
function loadModule(): GoogleSignInModule | null {
  if (cachedModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- must stay lazy (see above)
      cachedModule = require("@react-native-google-signin/google-signin");
    } catch {
      cachedModule = null;
    }
  }
  return cachedModule ?? null;
}

function ensureConfigured(module: GoogleSignInModule) {
  if (configured) return;
  module.GoogleSignin.configure({
    webClientId: ENV.GOOGLE_WEB_CLIENT_ID,
    iosClientId: ENV.GOOGLE_IOS_CLIENT_ID || undefined,
  });
  configured = true;
}

/** Shows Google's account picker. Resolves to an ID token for the backend, or null if the user backed out. */
export async function getGoogleIdToken(): Promise<string | null> {
  const module = loadModule();
  if (!module) {
    throw new Error("Google sign-in needs a development or store build; it isn't available in Expo Go.");
  }
  ensureConfigured(module);
  const { GoogleSignin, isSuccessResponse } = module;

  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Forget the last Google account so the picker always appears.
  if (GoogleSignin.hasPreviousSignIn()) await GoogleSignin.signOut();

  const response = await GoogleSignin.signIn();
  if (!isSuccessResponse(response)) return null;

  const idToken = response.data.idToken;
  if (!idToken) {
    throw new Error("Google didn't return an ID token. Check that the Web client ID is configured.");
  }
  return idToken;
}

export async function signOutOfGoogle() {
  const module = loadModule();
  if (!module || !configured) return;
  try {
    if (module.GoogleSignin.hasPreviousSignIn()) await module.GoogleSignin.signOut();
  } catch {
    // Nothing to clean up.
  }
}

/** A user-facing message for a failed Google sign-in (native errors and backend errors alike). */
export function describeGoogleError(error: unknown): string {
  const module = loadModule();
  if (module?.isErrorWithCode(error)) {
    const { statusCodes } = module;
    if (error.code === statusCodes.IN_PROGRESS) return "Google sign-in is already in progress.";
    if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return "Google Play Services is missing or out of date.";
    // Android DEVELOPER_ERROR: the build's package name / SHA-1 isn't registered for this Google project.
    if (String(error.code) === "10" || error.code === "DEVELOPER_ERROR") {
      return "Google sign-in isn't set up for this build yet (OAuth client / SHA-1 mismatch).";
    }
  }
  return getErrorMessage(error);
}
