import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

// App preferences kept on this phone (not the account): how the app feels, not what it does. The theme has its own
// store (src/ui/theme/theme.ts); everything else is here.

export type AppSettings = {
  /** Vibration feedback on taps, drags and game events. */
  haptics: boolean;
  /** Turn animations off. Null: follow the phone's own "reduce motion" setting. */
  reduceMotion: boolean | null;
  /** Keep the screen from sleeping while something live is on it (a game, a board test). */
  keepScreenOn: boolean;
};

const DEFAULTS: AppSettings = { haptics: true, reduceMotion: null, keepScreenOn: true };
const STORAGE_KEY = "app-settings";

export const useAppSettings = create<AppSettings>(() => DEFAULTS);

/** Restores the saved settings. Called once at startup; until then the defaults apply. */
export async function loadAppSettings() {
  try {
    const saved = JSON.parse((await SecureStore.getItemAsync(STORAGE_KEY)) ?? "{}") as Partial<AppSettings>;
    const next = { ...DEFAULTS };
    if (typeof saved.haptics === "boolean") next.haptics = saved.haptics;
    if (typeof saved.reduceMotion === "boolean") next.reduceMotion = saved.reduceMotion;
    if (typeof saved.keepScreenOn === "boolean") next.keepScreenOn = saved.keepScreenOn;
    useAppSettings.setState(next);
  } catch {
    // Unreadable storage just means the defaults.
  }
}

const save = () => SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(useAppSettings.getState())).catch(() => {});

export function setAppSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
  useAppSettings.setState({ [key]: value } as Pick<AppSettings, K>);
  void save();
}

export function resetAppSettings() {
  useAppSettings.setState(DEFAULTS);
  SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => {});
}

// ---------- Reduce motion ----------

/** The phone's own "reduce motion" (iOS) / "remove animations" (Android) setting, kept current. */
export function useSystemReduceMotion() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setOn(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setOn);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return on;
}

/** Whether to skip animations: the app's setting, or the phone's when the app's is left alone. */
export function useReduceMotion() {
  const setting = useAppSettings((st) => st.reduceMotion);
  const system = useSystemReduceMotion();
  return setting ?? system;
}

// ---------- Keep screen on ----------

let keepAwakeTags = 0;

/** Keeps the screen on while `active` (and the setting allows it). */
export function useKeepScreenOn(active: boolean) {
  const enabled = useAppSettings((st) => st.keepScreenOn);
  const on = active && enabled;
  useEffect(() => {
    if (!on) return;
    const tag = `keep-screen-on-${++keepAwakeTags}`;
    activateKeepAwakeAsync(tag).catch(() => {});
    return () => {
      deactivateKeepAwake(tag).catch(() => {});
    };
  }, [on]);
}
