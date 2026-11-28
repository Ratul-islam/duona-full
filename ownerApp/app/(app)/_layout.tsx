import { useEffect } from "react";
import { BackHandler, Platform } from "react-native";
import { useRouter, Stack, Redirect } from "expo-router";
import { useAuthStore } from "../../src/auth/auth.store";
import { useFirmwareCheckOnOpen } from "../../src/ui/board/useFirmwareCheckOnOpen";
import { sameParams } from "../../src/ui/app/singularScreen";
import { useTheme } from "../../src/ui/theme/theme";
import { useReduceMotion } from "../../src/settings/appSettings";

// The socket URL comes from EXPO_PUBLIC_API_BASE_URL (see src/device/device.services.ts).
import { WebSocketProvider } from "../../hooks/ws/useWebSocket";

/** Pages that can't be stacked twice with the same params (see sameParams). */
const STACK_SCREENS = [
  "add-device",
  "add-module",
  "arrange-board",
  "board-qr",
  "change-password",
  "coaches",
  "edit-layout",
  "led-test",
  "profile",
  "sensor-test",
  "settings",
  "troubleshoot",
  "usb-flash",
  "wifi-provision",
];

export default function RootLayout() {
  const router = useRouter();
  const { colors } = useTheme();
  const isAuthed = useAuthStore((state) => state.isAuthed);
  // Page changes: the native push (pages slide in from the right, the one underneath shifts a little), the same
  // on Android as on iOS. A plain fade with reduce motion on.
  const reduceMotion = useReduceMotion();
  const animation = reduceMotion ? "fade" : Platform.OS === "android" ? "ios_from_right" : "default";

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
  }, [router]) // A dependency array, so the listener doesn't re-bind on every render.
  

  // Signed out: go to login before any screen here mounts and makes requests without a token.
  if (!isAuthed) return <Redirect href="/(auth)/login" />;

  // 3. Wrap the Stack with the Provider
  return (
    <WebSocketProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          animation,
          // Swipe back from the screen's edge on iOS. Not full-screen: the arrange and hole-layout screens are
          // dragged sideways.
          gestureEnabled: true,
        }}
      >
        {/* Home stays at the bottom: screens go back to it with router.dismissTo("/(app)"), never push it. */}
        <Stack.Screen name="index" />
        {/* One page per board, whatever else is passed (e.g. the firmware prompt's update=all). */}
        <Stack.Screen name="manage-device" dangerouslySingular={(name, params) => `${name}:${params.id ?? ""}`} />
        {STACK_SCREENS.map((name) => (
          <Stack.Screen key={name} name={name} dangerouslySingular={sameParams} />
        ))}
      </Stack>
      <FirmwareCheck />
    </WebSocketProvider>
  );
}

/** Offers firmware updates when the app is opened. Only mounted while signed in. */
function FirmwareCheck() {
  useFirmwareCheckOnOpen();
  return null;
}