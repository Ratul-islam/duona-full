import * as Haptics from "expo-haptics";

import { useAppSettings } from "../settings/appSettings";

// Feedback is a nicety: a device without a vibration motor (or with it switched off) just stays quiet, and so does
// the app when the player turned haptic feedback off in Settings.
const quiet = () => {};
const when = (run: () => Promise<void>) => () => (useAppSettings.getState().haptics ? run().catch(quiet) : Promise.resolve());

export const haptics = {
  /** A light tap. */
  light: when(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** A game started. */
  medium: when(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** A tab or option changed. */
  selection: when(() => Haptics.selectionAsync()),
  /** A game finished, something saved. */
  success: when(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** A game ended early. */
  warning: when(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
};
