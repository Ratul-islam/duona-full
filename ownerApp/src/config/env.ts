export const ENV = {
  API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
  // Shown next to the device name in the account's "signed-in devices" list.
  APP_LABEL: "Duonamic Arena Studio",
  // The *Web* OAuth client ID. Google puts it in the ID token's audience, and the backend
  // only accepts tokens whose audience is listed in its GOOGLE_CLIENT_IDS.
  GOOGLE_WEB_CLIENT_ID:
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ??
    "856466533690-7v0c4j17ujm0qnk3aj10u8i839irof35.apps.googleusercontent.com",
  // The iOS OAuth client for this app's bundle ID. iOS builds only; its reversed form is the
  // iosUrlScheme in app.json, so change both together.
  GOOGLE_IOS_CLIENT_ID:
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "856466533690-qc2hu32aq3vge8m3uav0rinpm94qpg8n.apps.googleusercontent.com",
  // The Privacy Policy and Terms & Conditions (one page), opened from the "Privacy & Terms" button and the
  // sign-in screens. Served by the backend.
  LEGAL_URL: process.env.EXPO_PUBLIC_LEGAL_URL || "https://duonamicarena.com/legal",
};
