import React, { useEffect, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { haptics } from "../haptics";
import { useTheme } from "../theme/theme";

const THUMB = 28;
const SETTLE = { duration: 300, dampingRatio: 1 } as const;

/**
 * A slider for a whole-number setting, `min`..`max` in `step`s. The thumb follows the finger on the UI thread;
 * `onChange` gets each new step while dragging (to preview it), `onCommit` the final value when it's let go.
 * A light tick every `tickEvery` steps. Adjustable from accessibility (swipe up/down).
 */
export function Slider({
  value,
  min,
  max,
  step = 1,
  tickEvery,
  onChange,
  onCommit,
  disabled,
  color,
  accessibilityLabel,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Haptic tick on multiples of this (defaults to none). */
  tickEvery?: number;
  onChange?: (v: number) => void;
  onCommit: (v: number) => void;
  disabled?: boolean;
  color?: string;
  accessibilityLabel: string;
}) {
  const { colors } = useTheme();
  const tint = color ?? colors.accent;
  const [width, setWidth] = useState(0);
  const track = useSharedValue(0);
  const pos = useSharedValue(0); // 0..1
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);

  const toFrac = (v: number) => (max > min ? (Math.min(max, Math.max(min, v)) - min) / (max - min) : 0);

  // Follows the value from outside (e.g. what the board reports), except mid-drag.
  useEffect(() => {
    if (!dragging.get()) pos.set(withSpring(toFrac(value), SETTLE));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toFrac only depends on min/max, listed
  }, [value, min, max, pos, dragging]);

  const stepped = (frac: number) => {
    "worklet";
    const raw = min + frac * (max - min);
    return Math.min(max, Math.max(min, Math.round(raw / step) * step));
  };

  // A new step while dragging: preview it, and tick on the detents.
  const emit = (v: number) => {
    onChange?.(v);
    if (tickEvery && v % tickEvery === 0) haptics.selection();
  };
  useAnimatedReaction(
    () => (dragging.get() ? stepped(pos.get()) : null),
    (v, prev) => {
      if (v !== null && v !== prev) scheduleOnRN(emit, v);
    }
  );

  const commit = (v: number) => onCommit(v);

  const pan = Gesture.Pan()
    .enabled(!disabled)
    .minDistance(0)
    .hitSlop({ top: 12, bottom: 12 })
    .onBegin((e) => {
      dragging.set(true);
      // Tap anywhere on the track to jump there.
      const f = track.get() > 0 ? Math.min(1, Math.max(0, (e.x - THUMB / 2) / track.get())) : pos.get();
      pos.set(f);
      start.set(f);
    })
    .onUpdate((e) => {
      if (track.get() <= 0) return;
      pos.set(Math.min(1, Math.max(0, start.get() + e.translationX / track.get())));
    })
    .onFinalize(() => {
      if (!dragging.get()) return;
      dragging.set(false);
      const v = stepped(pos.get());
      pos.set(withSpring(max > min ? (v - min) / (max - min) : 0, SETTLE));
      scheduleOnRN(commit, v);
    });

  const fillStyle = useAnimatedStyle(() => ({ width: pos.get() * track.get() }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pos.get() * track.get() }, { scale: dragging.get() ? 1.12 : 1 }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setWidth(w);
    track.set(Math.max(0, w - THUMB));
  };

  const nudge = (dir: 1 | -1) => {
    const v = Math.min(max, Math.max(min, value + dir * step * (tickEvery ? tickEvery / step : 1)));
    onCommit(v);
  };

  return (
    <GestureDetector gesture={pan}>
      <View
        style={[s.wrap, disabled && s.disabled]}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ min, max, now: value }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === "increment" ? 1 : -1)}
      >
        <View style={[s.track, { backgroundColor: colors.surfaceAlt }]} />
        {width > 0 ? <Animated.View style={[s.fill, { backgroundColor: tint }, fillStyle]} /> : null}
        {width > 0 ? (
          <Animated.View style={[s.thumb, { backgroundColor: colors.surface, borderColor: tint }, thumbStyle]} />
        ) : null}
      </View>
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  wrap: { height: THUMB + 8, justifyContent: "center" },
  disabled: { opacity: 0.45 },
  track: { position: "absolute", left: THUMB / 2, right: THUMB / 2, height: 6, borderRadius: 3 },
  fill: { position: "absolute", left: THUMB / 2, height: 6, borderRadius: 3 },
  thumb: {
    position: "absolute",
    left: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 3,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
});
