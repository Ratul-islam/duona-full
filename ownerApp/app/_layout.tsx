import { useEffect } from "react";
import { ActivityIndicator, BackHandler, View } from "react-native";
import { useRouter, useSegments, Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useFonts } from "expo-font";
import { ReducedMotionConfig, ReduceMotion } from "react-native-reanimated";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { useAuthStore } from "../src/auth/auth.store";
import { loadAppSettings, useAppSettings } from "../src/settings/appSettings";
import { AppAlertHost } from "../src/ui/app/appAlert";
import { ErrorState, Screen } from "../src/ui/kit";
import { fontAssets } from "../src/ui/theme/fonts";
import { loadThemePreference, useTheme } from "../src/ui/theme/theme";

/** Shown instead of a screen that crashed while rendering. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <Screen edges={["top", "bottom", "left", "right"]} contentStyle={{ justifyContent: "center" }}>
      <ErrorState title="Something went wrong" message={error.message} onRetry={retry} />
    </Screen>
  );
}

export default function RootLayout() {
  const { isBooting, isAuthed, bootstrap } = useAuthStore();
  const router = useRouter();
  const segments = useSegments();
  const { colors, scheme } = useTheme();
  const reduceMotion = useAppSettings((st) => st.reduceMotion);
  // A font that fails to load falls back to the system font rather than blocking the app.
  const [fontsLoaded, fontError] = useFonts(fontAssets);

  useEffect(() => {
    loadThemePreference();
    loadAppSettings();
    bootstrap();
  }, [bootstrap]);

  // The window behind the screens (seen during transitions and under the keyboard) matches the theme.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});
  }, [colors.bg]);

  useEffect(() => {
    if (isBooting) return;

    const inAuthGroup = segments[0] === "(auth)";

    if (!isAuthed && !inAuthGroup) router.replace("/(auth)/login");
    if (isAuthed && inAuthGroup) router.replace("/(app)");
  }, [isAuthed, isBooting, segments, router]);

  useEffect(()=>{
    const onBackPress=()=>{
      if(!router.canGoBack()){
        BackHandler.exitApp();
        return true
      }
      return false
    }

    const sub = BackHandler.addEventListener('hardwareBackPress' ,onBackPress )

    return ()=>sub.remove()
  })

  if (isBooting || (!fontsLoaded && !fontError)) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }}>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        <ActivityIndicator color={colors.accentText} />
      </View>
    );
  }

  return (
    // Drag gestures (e.g. the hole layout editor) need this at the root.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {/* Reanimated animations follow the app's "Reduce motion" setting, or the phone's when it's left alone. */}
      <ReducedMotionConfig mode={reduceMotion == null ? ReduceMotion.System : reduceMotion ? ReduceMotion.Always : ReduceMotion.Never} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
      <AppAlertHost />
    </GestureHandlerRootView>
  );
}
