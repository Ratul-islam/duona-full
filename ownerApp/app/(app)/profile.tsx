import { useRouter } from "expo-router";

import { AccountSettings } from "../../src/account/AccountSettings";
import { Header, Screen } from "../../src/ui/kit";

/** Account details: profile, password, signed-in devices and sign out. Opened from Settings. */
export default function AccountScreen() {
  const router = useRouter();

  return (
    <Screen scroll header={<Header title="Account" onBack={() => router.back()} />}>
      <AccountSettings />
    </Screen>
  );
}
