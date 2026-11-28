import * as Haptics from "expo-haptics";

import { useAppSettings } from "../settings/appSettings";

// Feedback is a nicety: a device without a vibration motor (or with it switched off) just stays quiet, and so does
// the app when the owner turned haptic feedback off in Settings.
const quiet = () => {};
const when = (run: () => Promise<void>) => () => (useAppSettings.getState().haptics ? run().catch(quiet) : Promise.resolve());

export const haptics = {
  /** A hole picked up, a hole placed. */
  light: when(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Two holes swapped. */
  medium: when(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** A switch flipped, a selection changed. */
  selection: when(() => Haptics.selectionAsync()),
  /** Something was saved. */
  success: when(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** A move that isn't allowed. */
  warning: when(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
};
