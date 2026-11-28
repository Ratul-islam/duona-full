import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import type { ConnectedDevice, RouteCardModel, Tab } from "./types";
import { timeTiny } from "./helpers";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";
import { Stars, VerifiedBadge } from "./Rating";
import { difficultyColor, difficultyGradient, difficultyIcon, difficultyLabel } from "./Difficulty";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

/** Text on a difficulty colour: dark, like the print on a gym's route tag. */
const TAG_INK = "#0A0A0A";

/**
 * One route in My Routes, styled like a climbing gym's route tag: a tag in the route's difficulty colour (punched
 * hole, step count, grade), then the name, holes and date, visibility, ranking, and a favourite heart. Routes you
 * made get History / Edit / Delete underneath; others' (recent, saved) only what applies.
 */
export function RouteCard({
  item,
  device,
  onPress,
  onDelete,
  onEdit,
  onHistory,
  isFavorite,
  onFavorite,
}: {
  item: RouteCardModel;
  tab: Tab;
  device: ConnectedDevice;
  onPress: () => void;
  onDelete?: () => void;
  /** Routes you made: open the route editor. */
  onEdit?: () => void;
  /** Routes you made: every attempt at it. */
  onHistory?: () => void;
  /** It's one of your favourites (saved routes). */
  isFavorite?: boolean;
  /** Add to / remove from favourites. */
  onFavorite?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  // The connected board has too few holes for this route.
  const tooBig = !!device?.holeCount && item.holeCount > device.holeCount;
  // Its arena's peg boards were moved or removed since it was made: it can't be played there as it is.
  const layoutChanged = item.playable === false;
  const graded = difficultyColor(item.grade);
  // The tag's colour as a gradient: the level's colour into a deeper shade (accent for public routes without a
  // grade, grey for private ones).
  const tagGradient: [string, string] =
    difficultyGradient(item.grade) ?? (item.isPublic ? [colors.accent, "#4C9A00"] : [colors.surfaceAlt, colors.surface]);
  const tagInk = graded || item.isPublic ? TAG_INK : colors.text;
  const meta = [item.holeCount ? `${item.holeCount} holes` : "", item.createdAt ? timeTiny(item.createdAt) : ""].filter(Boolean).join("  ·  ");
  const rated = item.isPublic && !!item.ratingCount;
  const actions = [
    onHistory ? { key: "history", icon: "time-outline" as IconName, label: "History", onPress: onHistory } : null,
    onEdit ? { key: "edit", icon: "create-outline" as IconName, label: "Edit", onPress: onEdit } : null,
    onDelete ? { key: "delete", icon: "trash-outline" as IconName, label: "Delete", onPress: onDelete, muted: true } : null,
  ].filter(Boolean) as { key: string; icon: IconName; label: string; onPress: () => void; muted?: boolean }[];

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.title || "Untitled route"}, ${item.steps} steps${item.grade ? `, ${difficultyLabel(item.grade)}` : ""}, ${item.isPublic ? "public" : "private"}${layoutChanged ? ", arena layout changed, can't be played" : ""}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.body}>
        {/* The route tag */}
        <LinearGradient
          colors={tagGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.tag, !graded && !item.isPublic && { borderWidth: 1, borderColor: colors.border }]}
        >
          {/* A laminated tag's sheen */}
          <LinearGradient
            colors={["rgba(255,255,255,0.24)", "rgba(255,255,255,0)"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.6, y: 0.6 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.tagHole, { backgroundColor: colors.surface }]} />
          <Text style={[styles.tagNumber, { color: tagInk }]}>{item.steps || 0}</Text>
          <Text style={[styles.tagUnit, { color: tagInk }]}>{item.steps === 1 ? "STEP" : "STEPS"}</Text>
          <View style={[styles.tagGrade, { borderColor: tagInk }]}>
            {item.grade ? <Ionicons name={difficultyIcon(item.grade)!} size={10} color={tagInk} /> : null}
            <Text style={[styles.tagGradeText, { color: tagInk }]} numberOfLines={1}>
              {item.grade ? difficultyLabel(item.grade).toUpperCase() : "UNGRADED"}
            </Text>
          </View>
        </LinearGradient>

        <View style={styles.main}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={1}>
              {item.title || "Untitled route"}
            </Text>
            {onFavorite ? (
              <Pressable
                onPress={onFavorite}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityState={{ selected: !!isFavorite }}
                accessibilityLabel={isFavorite ? "Remove from favourites" : "Add to favourites"}
                style={({ pressed }) => [styles.heart, pressed && styles.heartPressed]}
              >
                <Ionicons name={isFavorite ? "heart" : "heart-outline"} size={20} color={isFavorite ? colors.danger : colors.textFaint} />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.metaRow}>
            <View style={[styles.status, item.isPublic ? { backgroundColor: colors.accentSoft } : { backgroundColor: colors.surfaceAlt }]}>
              <Ionicons name={item.isPublic ? "globe-outline" : "lock-closed"} size={10} color={item.isPublic ? colors.accentText : colors.textMuted} />
              <Text style={[styles.statusText, { color: item.isPublic ? colors.accentText : colors.textMuted }]}>
                {item.isPublic ? "PUBLIC" : "PRIVATE"}
              </Text>
            </View>
            {meta ? (
              <Text style={styles.meta} numberOfLines={1}>
                {meta.toUpperCase()}
              </Text>
            ) : null}
          </View>

          <View style={styles.rankRow}>
            {rated ? (
              <>
                <Stars value={item.ratingAvg ?? 0} size={13} />
                <Text style={styles.rankValue}>{(item.ratingAvg ?? 0).toFixed(1)}</Text>
                <Text style={styles.rankCount}>({item.ratingCount})</Text>
              </>
            ) : (
              <Text style={styles.rankNone}>{item.isPublic ? "NOT RATED YET" : "UNRANKED"}</Text>
            )}
            {item.verified ? <VerifiedBadge compact /> : null}
            {layoutChanged ? (
              <View style={[styles.status, { backgroundColor: colors.dangerSoft }]}>
                <Ionicons name="git-compare-outline" size={10} color={colors.danger} />
                <Text style={[styles.statusText, { color: colors.danger }]}>LAYOUT CHANGED</Text>
              </View>
            ) : null}
            {tooBig ? (
              <View style={[styles.status, { backgroundColor: colors.warningSoft }]}>
                <Text style={[styles.statusText, { color: colors.warning }]}>NEEDS {item.holeCount} HOLES</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {actions.length ? (
        <View style={styles.footer}>
          {actions.map((a, i) => (
            <React.Fragment key={a.key}>
              {i > 0 ? <View style={styles.footerDivider} /> : null}
              <Pressable
                onPress={a.onPress}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.surfaceAlt }]}
              >
                <Ionicons name={a.icon} size={15} color={a.muted ? colors.textMuted : colors.text} />
                <Text style={[styles.actionText, a.muted && { color: colors.textMuted }]}>{a.label.toUpperCase()}</Text>
              </Pressable>
            </React.Fragment>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
    },
    pressed: { opacity: 0.92, transform: [{ scale: 0.985 }] },
    body: { flexDirection: "row", alignItems: "stretch", padding: 10, gap: 14 },

    // The route tag
    tag: {
      width: 66,
      minHeight: 96,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: 12,
      paddingBottom: 8,
      paddingHorizontal: 4,
      overflow: "hidden",
    },
    tagHole: { position: "absolute", top: 6, alignSelf: "center", width: 8, height: 8, borderRadius: 4 },
    // paddingRight: room for the italic face's last digit (Android clips it otherwise).
    tagNumber: { fontFamily: fonts.display, fontSize: 30, lineHeight: 32, paddingRight: 3 },
    tagUnit: { fontFamily: fonts.condensedBold, fontSize: 10, letterSpacing: 1.2, opacity: 0.75 },
    tagGrade: { flexDirection: "row", alignItems: "center", gap: 2, marginTop: 6, borderWidth: 1.2, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1, maxWidth: "100%" },
    tagGradeText: { flexShrink: 1, fontFamily: fonts.condensedBold, fontSize: 9, letterSpacing: 0.8 },

    main: { flex: 1, justifyContent: "center", gap: 7, paddingVertical: 2, paddingRight: 4 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      flex: 1,
      color: c.text,
      fontFamily: fonts.condensedBold,
      fontSize: 20,
      lineHeight: 23,
      letterSpacing: 0.4,
      textTransform: "uppercase",
    },
    heart: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", marginRight: -4 },
    heartPressed: { transform: [{ scale: 0.88 }] },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    status: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
    statusText: { fontFamily: fonts.condensedBold, fontSize: 10.5, letterSpacing: 0.9 },
    meta: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 12, letterSpacing: 0.8, flexShrink: 1 },
    rankRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    rankValue: { color: c.text, fontFamily: fonts.bold, fontSize: 13 },
    rankCount: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 },
    rankNone: { color: c.textFaint, fontFamily: fonts.condensedBold, fontSize: 11.5, letterSpacing: 0.9 },

    footer: {
      flexDirection: "row",
      alignItems: "stretch",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    footerDivider: { width: StyleSheet.hairlineWidth, backgroundColor: c.border },
    action: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 42 },
    actionText: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 13, letterSpacing: 0.9 },
  });
