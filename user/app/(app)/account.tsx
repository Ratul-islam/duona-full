import { useRouter } from "expo-router";

import { AccountSettings } from "../../src/account/AccountSettings";
import { Header, Screen } from "../../src/ui/kit";

// Appearance lives on the Settings tab; this is the account itself: details, password, devices.
export default function AccountScreen() {
  const router = useRouter();

  return (
    <Screen scroll header={<Header title="Account" onBack={() => router.back()} />}>
      <AccountSettings />
    </Screen>
  );
}
