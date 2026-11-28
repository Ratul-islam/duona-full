import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import { jwtDecode } from "jwt-decode";
import { Platform } from "react-native";
import { ENV } from "../config/env";
import { tokenStorage } from "../lib/tokenStorage";
import { ENDPOINTS } from "./endpoints";

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

const REQUEST_TIMEOUT_MS = 20000;
// Refresh slightly early so a request never leaves with a token that expires in flight.
const EXPIRY_MARGIN_MS = 30_000;

// e.g. "Samsung SM-S918B · Android 15". Needs no native module beyond React Native itself.
function describeDevice() {
  if (Platform.OS === "android") {
    const { Brand, Model, Release } = Platform.constants;
    const brand = Brand ? Brand.charAt(0).toUpperCase() + Brand.slice(1) : "";
    const model = Model && brand && !Model.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ${Model}` : Model || brand;
    return `${model || "Android device"} · Android ${Release}`;
  }
  if (Platform.OS === "ios") {
    return `${Platform.constants.interfaceIdiom === "pad" ? "iPad" : "iPhone"} · iOS ${Platform.Version}`;
  }
  return "Web browser";
}

/** Sent with every request so the server can name this device in the "signed-in devices" list. */
const CLIENT_HEADERS = { "X-Client-Info": `${describeDevice()} · ${ENV.APP_LABEL}` };

export const api = axios.create({
  baseURL: ENV.API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...CLIENT_HEADERS,
  },
});

let onSessionExpired: (() => void) | null = null;

/** The auth store registers here so a rejected refresh signs the user out. */
export function setSessionExpiredHandler(handler: (() => void) | null) {
  onSessionExpired = handler;
}

/** True when the server rejected the credentials, as opposed to the request not getting through. */
export function isAuthRejection(error: unknown) {
  const status = (error as AxiosError)?.response?.status;
  return status === 400 || status === 401 || status === 403;
}

// Sign-in, sign-up, OTP, refresh and logout calls never carry (or try to refresh) a session.
// Everything else under /auth (profile, password, devices) is a signed-in request like any other.
const PUBLIC_AUTH_REQUEST = /^\/auth\/(?:(?:user|owner)\/|refresh$|logout$)/;

function isPublicAuthRequest(url?: string) {
  return !!url && PUBLIC_AUTH_REQUEST.test(url);
}

function expiresSoon(token: string) {
  try {
    const { exp } = jwtDecode<{ exp?: number }>(token);
    return !exp || exp * 1000 - Date.now() < EXPIRY_MARGIN_MS;
  } catch {
    return true;
  }
}

let refreshInFlight: Promise<string | null> | null = null;

async function exchangeRefreshToken(): Promise<string | null> {
  const refreshToken = await tokenStorage.getRefresh();
  if (!refreshToken) return null;

  try {
    // Plain axios so this call skips the interceptors below.
    const res = await axios.post(
      `${ENV.API_BASE_URL}${ENDPOINTS.AUTH.REFRESH}`,
      { refreshToken },
      {
        timeout: REQUEST_TIMEOUT_MS,
        headers: { Accept: "application/json", "Content-Type": "application/json", ...CLIENT_HEADERS },
      }
    );
    const tokens = res.data?.data;
    if (!tokens?.accessToken || !tokens?.refreshToken) throw new Error("Malformed refresh response");

    // The old refresh token is now spent; the new pair must be stored before anything else uses them.
    await tokenStorage.setTokens(tokens.accessToken, tokens.refreshToken);
    return tokens.accessToken as string;
  } catch (error) {
    if (isAuthRejection(error)) {
      await tokenStorage.clear();
      onSessionExpired?.();
      return null;
    }
    // Offline or server trouble: keep the session and let the caller retry later.
    throw error;
  }
}

/**
 * Trades the refresh token for a new pair. Concurrent callers share one request: refresh
 * tokens are single-use, and a second parallel exchange would look like token theft to the
 * server, which then signs the user out on every device.
 */
export function refreshSession(): Promise<string | null> {
  refreshInFlight ??= exchangeRefreshToken().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** An access token that is good for at least EXPIRY_MARGIN_MS. Use it where Axios isn't involved (WebSockets). */
export async function getValidAccessToken(): Promise<string | null> {
  const access = await tokenStorage.getAccess();
  if (access && !expiresSoon(access)) return access;
  return refreshSession();
}

api.interceptors.request.use(async (config) => {
  if (isPublicAuthRequest(config.url)) return config;

  const token = await getValidAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined;

    if (__DEV__) {
      console.log("API error:", error.response?.status ?? error.code, original?.method?.toUpperCase(), original?.url);
    }

    // A 401 here means the token was revoked or expired early; refresh once and retry.
    if (!original || error.response?.status !== 401 || original._retry || isPublicAuthRequest(original.url)) {
      return Promise.reject(error);
    }
    original._retry = true;

    const token = await refreshSession().catch(() => null);
    if (!token) return Promise.reject(error);

    original.headers.Authorization = `Bearer ${token}`;
    return api(original);
  }
);
