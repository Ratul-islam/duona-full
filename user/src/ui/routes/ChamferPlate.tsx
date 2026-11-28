import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

// The owner app draws plates with the same component (ownerApp/src/ui/board/ChamferPlate.tsx), so a board looks
// the same in both apps.

/**
 * How far the cut corner reaches along each edge, in cells. The module board in the drawing
 * (ownerApp/board-preset-layout.png) has its top-left corner cut off at 45°, next to holes 7 and 10.
 */
export const CHAMFER_CELLS = 0.8;

/**
 * A module's plate, shaped like the real board: rounded corners, with the top-left one cut off at 45° (in the
 * plate's own frame, so it turns with the module: bottom-left when the module is mounted vertically, as in the
 * drawing). Drawn with plain views, so it needs no SVG.
 *
 * Layers, bottom to top: the outline (the outer view, filled in `borderColor`), the plate (`fill`, inset by
 * `borderWidth`), then the cut: a square in `backdrop` colour turned 45° over the corner, with an edge in
 * `borderColor`. The outline isn't a view border on purpose: iOS draws borders above a view's children, so a
 * rounded border would still show the old corner through the cut.
 *
 * `backdrop` must be the colour behind the plate, so the cut corner shows it. Put the plate's position,
 * size and rotation in `style`; `children` are drawn on the plate.
 */
export function ChamferPlate({
  width,
  height,
  chamfer,
  radius,
  fill,
  borderColor,
  borderWidth = 1,
  backdrop,
  style,
  children,
}: {
  width: number;
  height: number;
  /** Length of the cut along each edge, in px. */
  chamfer: number;
  radius: number;
  fill: string;
  borderColor: string;
  borderWidth?: number;
  backdrop: string;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const cut = Math.max(0, Math.min(chamfer, width / 2, height / 2));
  // A square turned 45° and centred on the corner covers the triangle x + y <= cut.
  const side = cut * Math.SQRT2;
  const bw = Math.max(0, borderWidth);
  return (
    <View style={[style, { width, height, borderRadius: radius, backgroundColor: borderColor, overflow: "hidden" }]}>
      <View
        style={{
          position: "absolute",
          left: bw,
          top: bw,
          width: Math.max(0, width - bw * 2),
          height: Math.max(0, height - bw * 2),
          borderRadius: Math.max(0, radius - bw),
          backgroundColor: fill,
          overflow: "hidden",
        }}
      >
        {children}
      </View>
      {cut > 0 ? (
        <View
          pointerEvents="none"
          style={[
            s.cut,
            {
              left: -side / 2,
              top: -side / 2,
              width: side,
              height: side,
              backgroundColor: backdrop,
              borderColor,
              borderWidth: bw,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  cut: { position: "absolute", transform: [{ rotate: "45deg" }] },
});
