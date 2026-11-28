import { useEffect } from "react";
import {  BackHandler } from "react-native";
import { useRouter, Stack } from "expo-router";
import { sameParams } from "../../src/ui/app/singularScreen";
import { useTheme } from "../../src/ui/theme/theme";

/** Pages that can't be stacked twice with the same params (see sameParams). */
const STACK_SCREENS = [
  "account",
  "gamesLeaderboard",
  "leaderBoard",
  "leaderBoardPath",
  "leaderboard-profile",
  "my-routes",
  "my-progress",
  "profile",
  "route-editor",
  "route-history",
  "scanner",
];

export default function RootLayout() {
  const router = useRouter();
  const { colors } = useTheme();
  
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
  

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      {/* The tabs stay at the bottom: screens go back to a tab with router.dismissTo, never push a second set of tabs. */}
      <Stack.Screen name="(tabs)" />
      {STACK_SCREENS.map((name) => (
        <Stack.Screen key={name} name={name} dangerouslySingular={sameParams} />
      ))}
    </Stack>
  );
}
