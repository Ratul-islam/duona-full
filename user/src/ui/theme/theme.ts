import { useMemo } from "react";
import { Appearance, useColorScheme } from "react-native";
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

import { darkColors, lightColors, type ThemeColors } from "./colors";

export type ThemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "theme-preference";
// What Appearance.setColorScheme takes to go back to following the phone.
const FOLLOW_SYSTEM = "unspecified";

const usePreference = create<{ preference: ThemePreference }>(() => ({ preference: "system" }));

function apply(preference: ThemePreference) {
  // Also switches native parts (keyboard, date pickers, switches), and makes useColorScheme report the choice.
  Appearance.setColorScheme(preference === "system" ? FOLLOW_SYSTEM : preference);
}

/** Restores the saved choice. Called once at startup; until it resolves the app follows the phone. */
export async function loadThemePreference() {
  try {
    const saved = await SecureStore.getItemAsync(STORAGE_KEY);
    if (saved === "light" || saved === "dark") {
      usePreference.setState({ preference: saved });
      apply(saved);
    }
  } catch {
    // Unreadable storage just means the default.
  }
}

export function setThemePreference(preference: ThemePreference) {
  usePreference.setState({ preference });
  apply(preference);
  SecureStore.setItemAsync(STORAGE_KEY, preference).catch(() => {});
}

export function useTheme() {
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  const preference = usePreference((st) => st.preference);
  const colors = scheme === "dark" ? darkColors : lightColors;
  return { scheme, colors, preference, setPreference: setThemePreference } as const;
}

/** Builds a component's styles from the current colours, rebuilding only when the theme changes. */
export function useThemedStyles<T>(factory: (colors: ThemeColors) => T): T {
  const { colors } = useTheme();
  return useMemo(() => factory(colors), [colors, factory]);
}

export type { ThemeColors };
