import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function positiveNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? "development",
  // Set to "true" when running behind a reverse proxy so request.ip (used for rate limiting) is the client's address.
  TRUST_PROXY: process.env.TRUST_PROXY === "true",
  PORT: positiveNumber("PORT", 8000),
  HOST: process.env.HOST || "0.0.0.0",

  MONGO_URL: required("MONGO_URL"),

  // Firmware. Releases are read from this GitHub repo ("owner/name", anyone's): tag `vX.Y.Z` with each sketch's .ino.bin
  // (over-the-air updates) and .ino.merged.bin (flashing over USB) attached, and version.json on the default branch
  // names the version that's rolled out (docs/mqtt.md). FIRMWARE_BASE_URL is how
  // boards reach this server to download updates (e.g. http://192.168.1.99:8000); without it only USB flashing works.
  // GITHUB_TOKEN: required for a private repo (a token that can read it); for a public one it only raises GitHub's
  // rate limit.
  FIRMWARE_REPO: process.env.FIRMWARE_REPO || undefined,
  FIRMWARE_BASE_URL: (process.env.FIRMWARE_BASE_URL || "").replace(/\/+$/, "") || undefined,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN || undefined,

  MQTT_URL: process.env.MQTT_URL || "mqtt://127.0.0.1:1883",
  MQTT_USER: process.env.MQTT_USER || undefined,
  MQTT_PASS: process.env.MQTT_PASS || undefined,

  // Boards that have registered a secret must present it (from their QR code) to start a game. With this on,
  // boards that never registered one can't be played at all; leave it off until every board's firmware sends one.
  REQUIRE_DEVICE_SECRET: process.env.REQUIRE_DEVICE_SECRET === "true",
  // Encrypts the boards' QR secrets so owners can view their QR codes. Optional: without it the key is derived
  // from JWT_ACCESS_SECRET. If the key changes, saved codes can't be shown until the owner makes new ones (or the
  // board reconnects, for a board still on the secret it registered with).
  DEVICE_QR_KEY: process.env.DEVICE_QR_KEY || undefined,

  JWT_ACCESS_SECRET: required("JWT_ACCESS_SECRET"),
  JWT_REFRESH_SECRET: required("JWT_REFRESH_SECRET"),
  JWT_PASS_RESET_SECRET: required("JWT_PASS_RESET_SECRET"),
  ACCESS_TOKEN_TTL: process.env.ACCESS_TOKEN_TTL ?? "15m",
  REFRESH_TOKEN_TTL_DAYS: positiveNumber("REFRESH_TOKEN_TTL_DAYS", 30),

  // Every OAuth client ID whose ID tokens we accept. The mobile apps send tokens minted for the *Web* client ID.
  GOOGLE_CLIENT_IDS: list(process.env.GOOGLE_CLIENT_IDS ?? process.env.GOOGLE_CLIENT_ID),
};

const jwtSecrets = [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.JWT_PASS_RESET_SECRET];
if (new Set(jwtSecrets).size !== jwtSecrets.length) {
  console.warn("[config] JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and JWT_PASS_RESET_SECRET should all be different.");
}
if (jwtSecrets.some((secret) => secret.length < 32)) {
  console.warn("[config] JWT secrets should be at least 32 random characters (e.g. `openssl rand -base64 48`).");
}
if (env.GOOGLE_CLIENT_IDS.length === 0) {
  console.warn("[config] GOOGLE_CLIENT_IDS is not set; Google sign-in will be rejected.");
}
