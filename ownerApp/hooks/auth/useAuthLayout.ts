import { useMemo } from "react";
import { useWindowDimensions } from "react-native";

export function useAuthLayout() {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const isSmallPhone = width < 360;
    const isTabletLike = width >= 768;

    return {
      horizontalPadding: isTabletLike ? 40 : width < 390 ? 20 : 24,
      cardMaxWidth: isTabletLike ? 520 : 460,
      logoWidth: Math.min(width * 0.62, 280),
      logoHeight: Math.min(width * 0.62, 280) * 0.52,
      titleSize: isTabletLike ? 30 : isSmallPhone ? 24 : 28,
      subtitleSize: isTabletLike ? 17 : 15,
      inputHeight: isSmallPhone ? 50 : 54,
      buttonHeight: isSmallPhone ? 50 : 54,
      socialHeight: isSmallPhone ? 50 : 54,
      topSpacing: height < 700 ? 20 : isTabletLike ? 48 : 32,
      logoBottom: height < 700 ? 28 : 40,
      sectionGap: isSmallPhone ? 12 : 14,
    };
  }, [width, height]);
}