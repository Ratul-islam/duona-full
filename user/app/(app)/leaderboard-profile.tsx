import { useLocalSearchParams } from "expo-router";

import { ProfileScreen } from "@/src/ui/profile/ProfileScreen";

/** Another player's profile, opened from the leaderboard (which passes their rank). */
export default function LeaderboardProfileScreen() {
  const params = useLocalSearchParams<{ userId?: string; rank?: string }>();
  const rank = Number(params.rank);
  return (
    <ProfileScreen
      userId={typeof params.userId === "string" ? params.userId : undefined}
      rank={Number.isInteger(rank) && rank > 0 ? rank : undefined}
    />
  );
}
