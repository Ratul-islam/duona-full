import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";

/** The route at a glance: how many moves, how many different holes, and the left/right split. */
export function ViewerStats({
  steps,
  unique,
  leftCount,
  rightCount,
}: {
  steps: number;
  unique: number;
  leftCount: number;
  rightCount: number;
}) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);
  const total = (leftCount || 0) + (rightCount || 0);
  const leftShare = total ? (leftCount || 0) / total : 0.5;

  return (
    <View style={s.row}>
      <Tile label="Moves" value={Number(steps || 0)} s={s} />
      <Tile label="Holes" value={Number(unique || 0)} s={s} />
      <View style={[s.tile, s.handsTile]}>
        <View style={s.handsValues}>
          <Text style={[s.value, { color: colors.handLeftText }]}>{leftCount || 0}</Text>
          <Text style={s.slash}>/</Text>
          <Text style={[s.value, { color: colors.handRightText }]}>{rightCount || 0}</Text>
        </View>
        {/* The split as a bar: red share left, blue share right. */}
        <View style={s.bar} accessibilityLabel={`${leftCount || 0} left hand, ${rightCount || 0} right hand`}>
          <View style={[s.barPart, { flex: leftShare, backgroundColor: colors.handLeft }]} />
          <View style={[s.barPart, { flex: 1 - leftShare, backgroundColor: colors.handRight }]} />
        </View>
        <Text style={s.label}>Left / Right</Text>
      </View>
    </View>
  );
}

function Tile({ label, value, s }: { label: string; value: number; s: ReturnType<typeof makeStyles> }) {
  return (
    <View style={s.tile}>
      <Text style={s.value} numberOfLines={1}>
        {value}
      </Text>
      <Text style={s.label}>{label}</Text>
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: 8 },
    tile: {
      flex: 1,
      minWidth: 0,
      backgroundColor: c.surfaceAlt,
      borderRadius: 16,
      paddingVertical: 10,
      paddingHorizontal: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    handsTile: { flex: 1.4 },
    handsValues: { flexDirection: "row", alignItems: "baseline", gap: 4 },
    value: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 24, lineHeight: 28 },
    slash: { color: c.textFaint, fontFamily: fonts.condensed, fontSize: 18 },
    label: {
      color: c.textMuted,
      fontFamily: fonts.condensedBold,
      fontSize: 11,
      letterSpacing: 1,
      textTransform: "uppercase",
      marginTop: 2,
    },
    bar: { flexDirection: "row", height: 4, width: "80%", borderRadius: 2, overflow: "hidden", marginTop: 4, marginBottom: 2 },
    barPart: { height: 4 },
  });
