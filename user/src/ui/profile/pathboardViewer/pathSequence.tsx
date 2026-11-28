import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";

type HandBit = 0 | 1;
export type PathStep = [number, HandBit];

/**
 * The route in order: each move is a chip in its hand's colour (red left, blue right, as on the board) with the
 * hole number. Scrolls sideways when it's long; `wrap` lays it out in rows instead (wide screens, beside the board).
 */
export function PathSequence({ path = [], wrap = false }: { path: PathStep[]; wrap?: boolean }) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const steps = path ?? [];

  const chips = steps.map((step, i) => {
    const isLeft = step[1] === 0;
    const color = isLeft ? colors.handLeft : colors.handRight;
    return (
      <View key={`${step[0]}-${step[1]}-${i}`} style={s.step}>
        <View
          style={[s.chip, { backgroundColor: color }, i === 0 && s.chipStart]}
          accessibilityLabel={`Move ${i + 1}: hole ${step[0] + 1}, ${isLeft ? "left" : "right"} hand`}
        >
          <Text style={s.chipText}>{step[0] + 1}</Text>
        </View>
        {i < steps.length - 1 ? <Ionicons name="chevron-forward" size={12} color={colors.textFaint} style={s.arrow} /> : null}
      </View>
    );
  });

  return (
    <View style={s.box}>
      <View style={s.titleRow}>
        <Text style={s.title}>Sequence</Text>
        {steps.length ? <Text style={s.count}>{steps.length} moves</Text> : null}
      </View>

      {steps.length === 0 ? (
        <Text style={s.empty}>No moves in this route yet.</Text>
      ) : wrap ? (
        <View style={s.wrapTrack}>{chips}</View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.track}>
          {chips}
        </ScrollView>
      )}
    </View>
  );
}

const CHIP = 30;

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    box: {
      backgroundColor: c.surfaceAlt,
      borderRadius: 18,
      paddingTop: 12,
      paddingBottom: 14,
      paddingHorizontal: 14,
    },
    titleRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginBottom: 10 },
    title: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 13, letterSpacing: 1.2, textTransform: "uppercase" },
    count: { color: c.textFaint, fontFamily: fonts.medium, fontSize: 12 },
    track: { alignItems: "center", paddingRight: 4 },
    wrapTrack: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 8 },
    step: { flexDirection: "row", alignItems: "center" },
    chip: { minWidth: CHIP, height: CHIP, paddingHorizontal: 6, borderRadius: CHIP / 2, alignItems: "center", justifyContent: "center" },
    // The first move: the same accent ring the board drawing uses for the start.
    chipStart: { borderWidth: 2, borderColor: c.accent },
    chipText: { color: "#FFFFFF", fontFamily: fonts.condensedBold, fontSize: 14 },
    arrow: { marginHorizontal: 3 },
    empty: { color: c.textFaint, fontFamily: fonts.medium, fontSize: 13 },
  });
