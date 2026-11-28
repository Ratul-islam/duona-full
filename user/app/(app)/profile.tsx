import { useLocalSearchParams } from "expo-router";

import { ProfileScreen } from "@/src/ui/profile/ProfileScreen";

// Without a userId this is the signed-in player's own profile.
export default function MyProfileScreen() {
  const params = useLocalSearchParams<{ userId?: string }>();
  return <ProfileScreen userId={typeof params.userId === "string" && params.userId ? params.userId : undefined} />;
}
