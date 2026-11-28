import React, { useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { centeredContent, useGutter } from "../layout/responsive";
import { useTheme } from "../theme/theme";
import { AppText } from "./AppText";
import { Menu, type MenuItem } from "./Menu";
import { BackButton } from "./Surfaces";

const IOS = Platform.OS === "ios";

/**
 * A top bar that follows each platform: on iOS the title is centred and the back button is a chevron,
 * on Android the title sits after a back arrow, as in a Material top app bar.
 */
export function AppBar({
  title,
  subtitle,
  onBack,
  right,
}: {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  const gutter = useGutter();
  // iOS: keep the centred title clear of whichever side is wider.
  const [sides, setSides] = useState({ left: 0, right: 0 });
  const measure = (side: "left" | "right") => (e: LayoutChangeEvent) => {
    const width = Math.ceil(e.nativeEvent.layout.width);
    setSides((cur) => (cur[side] === width ? cur : { ...cur, [side]: width }));
  };

  const titleBlock = title ? (
    <View style={IOS ? s.titleIOS : s.titleAndroid}>
      <AppText variant="title" numberOfLines={1} align={IOS ? "center" : "left"} style={s.titleText}>
        {title}
      </AppText>
      {subtitle ? (
        <AppText variant="caption" tone="muted" numberOfLines={1} align={IOS ? "center" : "left"}>
          {subtitle}
        </AppText>
      ) : null}
    </View>
  ) : null;

  return (
    <View style={[s.bar, IOS ? s.barIOS : s.barAndroid, { paddingHorizontal: gutter - 10 }, centeredContent]}>
      <View style={s.side} onLayout={measure("left")}>
        {onBack ? <BackButton onPress={onBack} /> : null}
      </View>

      {IOS ? (
        <>
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, s.titleOverlay, { paddingHorizontal: Math.max(sides.left, sides.right) + gutter - 4 }]}
          >
            {titleBlock}
          </View>
          <View style={s.flex} />
        </>
      ) : (
        titleBlock ?? <View style={s.flex} />
      )}

      <View style={[s.side, s.sideRight]} onLayout={measure("right")}>
        {right}
      </View>
    </View>
  );
}

/** A text action for the bar, like "Save". */
export function AppBarTextButton({
  title,
  onPress,
  disabled,
  loading,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: inactive, busy: loading }}
      android_ripple={{ color: colors.border, borderless: false }}
      style={({ pressed }) => [s.textButton, IOS && pressed && s.pressedIOS]}
    >
      {loading ? (
        <ActivityIndicator color={colors.accentText} />
      ) : (
        <AppText variant="bodyStrong" style={[s.textButtonLabel, { color: inactive ? colors.textFaint : colors.accentText }]}>
          {title}
        </AppText>
      )}
    </Pressable>
  );
}

/** The bar's overflow menu: ••• in a circle on iOS, ⋮ on Android. */
export function AppBarMenu({
  items,
  onSelect,
  busy,
  title,
}: {
  items: MenuItem[];
  onSelect: (id: string) => void;
  busy?: boolean;
  title?: string;
}) {
  const { colors } = useTheme();
  if (busy) {
    return (
      <View style={s.iconHit}>
        <ActivityIndicator color={colors.textMuted} />
      </View>
    );
  }
  return (
    <Menu items={items} onSelect={onSelect} title={title} accessibilityLabel="More options">
      <View style={s.iconHit}>
        <Ionicons name={IOS ? "ellipsis-horizontal-circle" : "ellipsis-vertical"} size={IOS ? 26 : 22} color={IOS ? colors.accentText : colors.text} />
      </View>
    </Menu>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center" },
  barIOS: { minHeight: 52 },
  barAndroid: { minHeight: 64 },
  side: { flexDirection: "row", alignItems: "center", minWidth: 44 },
  sideRight: { justifyContent: "flex-end", gap: 2 },
  iconHit: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  pressedIOS: { opacity: 0.4 },
  titleOverlay: { justifyContent: "center" },
  titleIOS: { alignItems: "center" },
  titleAndroid: { flex: 1, marginLeft: 12 },
  titleText: { fontSize: 22, lineHeight: 26 },
  textButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", borderRadius: 20 },
  textButtonLabel: { fontSize: 16 },
});
