// One import per weight: the packages' index files require every weight, which would bundle all 36 font files.
import { Barlow_400Regular } from "@expo-google-fonts/barlow/400Regular";
import { Barlow_500Medium } from "@expo-google-fonts/barlow/500Medium";
import { Barlow_600SemiBold } from "@expo-google-fonts/barlow/600SemiBold";
import { Barlow_700Bold } from "@expo-google-fonts/barlow/700Bold";
import { BarlowCondensed_600SemiBold } from "@expo-google-fonts/barlow-condensed/600SemiBold";
import { BarlowCondensed_700Bold } from "@expo-google-fonts/barlow-condensed/700Bold";
import { BarlowCondensed_800ExtraBold_Italic } from "@expo-google-fonts/barlow-condensed/800ExtraBold_Italic";

// Barlow Condensed for headings, numbers and buttons (the bold, tight lettering of gym signage and scoreboards);
// Barlow, from the same family, for everything people read. Each weight is its own family: on Android a custom
// font ignores fontWeight, so styles pick the family instead.

export const fonts = {
  regular: "Barlow_400Regular",
  medium: "Barlow_500Medium",
  semibold: "Barlow_600SemiBold",
  bold: "Barlow_700Bold",
  condensed: "BarlowCondensed_600SemiBold",
  condensedBold: "BarlowCondensed_700Bold",
  /** Headlines and big numbers: heavy, slanted, sporty. */
  display: "BarlowCondensed_800ExtraBold_Italic",
} as const;

/** What the root layout loads before showing anything. */
export const fontAssets = {
  Barlow_400Regular,
  Barlow_500Medium,
  Barlow_600SemiBold,
  Barlow_700Bold,
  BarlowCondensed_600SemiBold,
  BarlowCondensed_700Bold,
  BarlowCondensed_800ExtraBold_Italic,
};
