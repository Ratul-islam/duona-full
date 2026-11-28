import React from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { MenuView, type MenuAction } from "@react-native-menu/menu";

import { useTheme } from "../theme/theme";

export type MenuItem = {
  id: string;
  title: string;
  /** SF Symbol name. iOS only: Android popup menus are text-only, as Material specifies. */
  iosIcon?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Hidden items are left out, so callers can build the list inline. */
  hidden?: boolean;
};

/**
 * A native menu: UIMenu on iOS, PopupMenu on Android. Opens on a normal tap of `children`.
 * The children shouldn't be Pressables themselves: the menu takes the touch.
 */
export function Menu({
  items,
  onSelect,
  title,
  children,
  style,
  accessibilityLabel,
  anchorRight = true,
}: {
  items: MenuItem[];
  onSelect: (id: string) => void;
  /** iOS shows it above the items. */
  title?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** Android: open from the right edge of the trigger (header buttons) or the left (list rows). */
  anchorRight?: boolean;
}) {
  const { scheme, colors } = useTheme();
  const actions: MenuAction[] = items
    .filter((item) => !item.hidden)
    .map((item) => ({
      id: item.id,
      title: item.title,
      image: Platform.OS === "ios" ? item.iosIcon : undefined,
      titleColor: Platform.OS === "android" && item.destructive ? colors.danger : undefined,
      attributes: { destructive: item.destructive, disabled: item.disabled },
    }));

  return (
    <MenuView
      title={title}
      actions={actions}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}
      shouldOpenOnLongPress={false}
      themeVariant={scheme}
      isAnchoredToRight={anchorRight}
      style={style}
    >
      <View accessible accessibilityRole="button" accessibilityLabel={accessibilityLabel}>
        {children}
      </View>
    </MenuView>
  );
}
