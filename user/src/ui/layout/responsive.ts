import { useWindowDimensions } from "react-native";

/** Content never stretches wider than this, so tablets get a readable centred column. */
export const CONTENT_MAX_WIDTH = 720;

/** Spread into a screen's main content container (ScrollView/FlatList contentContainerStyle, or a wrapper View). */
export const centeredContent = { width: "100%", maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center" } as const;

/** Horizontal padding that grows a little on wider screens. */
export function useGutter() {
  const { width } = useWindowDimensions();
  if (width < 360) return 14;
  if (width < 600) return 20;
  return 28;
}
