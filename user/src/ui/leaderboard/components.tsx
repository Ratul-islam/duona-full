import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import type { GamesLeaderboardItem } from "@/src/session/session.services";
import { AppText, Skeleton } from "../kit";
import { radius } from "../theme/colors";
import { fonts } from "../theme/fonts";
import { useTheme } from "../theme/theme";
import { accuracyOf, initialsOf } from "./data";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

/** Podium colours: gold, silver, bronze. Data colours, the same in both themes. */
export const MEDAL = ["#F5B700", "#B8BCC6", "#CD7F32"];

// Avatar colours, picked from the name so a player keeps theirs everywhere. Each has a readable text colour.
const AVATAR = [
  { bg: "#74D700", fg: "#0A0A0A" },
  { bg: "#3B82F6", fg: "#FFFFFF" },
  { bg: "#F59E0B", fg: "#0A0A0A" },
  { bg: "#EC4899", fg: "#FFFFFF" },
  { bg: "#8B5CF6", fg: "#FFFFFF" },
  { bg: "#14B8A6", fg: "#0A0A0A" },
  { bg: "#EF4444", fg: "#FFFFFF" },
];

function avatarColor(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR[Math.abs(h) % AVATAR.length];
}

export function Avatar({ name, seed, size = 40, ring }: { name?: string; seed?: string; size?: number; ring?: string }) {
  const c = avatarColor(seed || name || "?");
  return (
    <View
      style={[
        s.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: c.bg },
        ring ? { borderWidth: 3, borderColor: ring } : null,
      ]}
    >
      <AppText style={{ color: c.fg, fontFamily: fonts.condensedBold, fontSize: size * 0.4, lineHeight: size * 0.5 }}>
        {initialsOf(name)}
      </AppText>
    </View>
  );
}

/** A rank as a badge: gold, silver and bronze for the top three, a plain number after that. */
export function RankBadge({ rank, size = 30 }: { rank: number; size?: number }) {
  const { colors } = useTheme();
  const medal = rank >= 1 && rank <= 3 ? MEDAL[rank - 1] : null;
  return (
    <View
      style={[
        s.rankBadge,
        { minWidth: size, height: size, borderRadius: size / 2 },
        medal ? { backgroundColor: medal } : { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <AppText style={[s.rankText, { color: medal ? "#0A0A0A" : colors.textMuted, fontSize: rank > 99 ? 12 : 15 }]}>
        {rank}
      </AppText>
    </View>
  );
}

/** A thin bar for a 0–1 share (accuracy, popularity). */
export function Meter({ value, color }: { value: number; color?: string }) {
  const { colors } = useTheme();
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <View style={[s.meter, { backgroundColor: colors.surfaceAlt }]}>
      <View style={[s.meterFill, { width: `${pct * 100}%`, backgroundColor: color ?? colors.accent }]} />
    </View>
  );
}

/**
 * One leaderboard entry: rank, who or what, and the number it's ranked by. `highlight` marks the signed-in
 * player's own entry; `meter` adds a bar under the subtitle.
 */
export function RankRow({
  rank,
  title,
  subtitle,
  value,
  unit,
  initials,
  avatarSeed,
  icon,
  highlight,
  meter,
  meterColor,
  onPress,
  first,
}: {
  rank: number;
  title: string;
  subtitle?: string;
  value: string;
  unit: string;
  /** A player: shows their avatar (the name it's made from). */
  initials?: string;
  avatarSeed?: string;
  /** A thing, not a player: an icon instead of the avatar. */
  icon?: IconName;
  highlight?: boolean;
  meter?: number;
  meterColor?: string;
  onPress?: () => void;
  /** First row of a grouped list: no divider above it. */
  first?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`Rank ${rank}, ${title}${highlight ? ", you" : ""}, ${value} ${unit}`}
      style={({ pressed }) => [
        s.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
        highlight && { backgroundColor: colors.accentSoft },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <RankBadge rank={rank} />

      {initials !== undefined ? (
        <Avatar name={initials} seed={avatarSeed} size={40} />
      ) : icon ? (
        <View style={[s.iconTile, { backgroundColor: colors.surfaceAlt }]}>
          <Ionicons name={icon} size={18} color={colors.textMuted} />
        </View>
      ) : null}

      <View style={s.body}>
        <View style={s.titleRow}>
          <AppText variant="bodyStrong" numberOfLines={1} style={s.flexShrink}>
            {title}
          </AppText>
          {highlight ? (
            <View style={[s.youTag, { backgroundColor: colors.accent }]}>
              <AppText style={[s.youText, { color: colors.onAccent }]}>YOU</AppText>
            </View>
          ) : null}
        </View>
        {subtitle ? (
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        {meter !== undefined ? <Meter value={meter} color={meterColor} /> : null}
      </View>

      <View style={s.value}>
        <AppText style={[s.valueText, { color: colors.text }]} numberOfLines={1}>
          {value}
        </AppText>
        <AppText variant="overline" tone="faint" style={s.unit}>
          {unit}
        </AppText>
      </View>
    </Pressable>
  );
}

/** Rows in one rounded card, divided by hairlines. */
export function RankList({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={[s.list, { backgroundColor: colors.surface, borderColor: colors.border }]}>{children}</View>;
}

/**
 * The top three on steps, the winner in the middle and highest. Each place is tappable. `myId` marks the
 * signed-in player.
 */
export function Podium({
  top,
  myId,
  onPress,
}: {
  top: GamesLeaderboardItem[] | null;
  myId?: string | null;
  onPress?: (p: GamesLeaderboardItem) => void;
}) {
  const { colors } = useTheme();
  const STEP = [96, 70, 54];

  if (top === null) {
    return (
      <View style={s.podium}>
        {[1, 0, 2].map((place) => (
          <View key={place} style={s.podiumSlot}>
            <Skeleton width={place === 0 ? 72 : 58} height={place === 0 ? 72 : 58} rounded={40} />
            <Skeleton width="70%" height={12} style={s.gapTop} />
            <Skeleton width="100%" height={STEP[place]} rounded={12} style={s.gapTop} />
          </View>
        ))}
      </View>
    );
  }

  // Second, first, third: the winner stands in the middle.
  const order = [1, 0, 2];
  return (
    <View style={s.podium}>
      {order.map((place) => {
        const p = top[place];
        if (!p) return <View key={place} style={s.podiumSlot} />;
        const winner = place === 0;
        const me = !!myId && String(p.userId) === String(myId);
        return (
          <Pressable
            key={p.userId}
            onPress={onPress ? () => onPress(p) : undefined}
            disabled={!onPress}
            accessibilityRole="button"
            accessibilityLabel={`${place + 1}. ${p.username || "Player"}${me ? ", you" : ""}, ${p.totalScore} points`}
            style={({ pressed }) => [s.podiumSlot, pressed && s.pressed]}
          >
            {winner ? <Ionicons name="trophy" size={22} color={MEDAL[0]} style={s.crown} /> : null}
            <Avatar name={p.username || "Player"} seed={String(p.userId)} size={winner ? 72 : 58} ring={MEDAL[place]} />
            <AppText variant="label" numberOfLines={1} align="center" style={s.podiumName}>
              {me ? "You" : p.username || "Player"}
            </AppText>
            <AppText style={[s.podiumScore, { color: colors.text }]} numberOfLines={1}>
              {p.totalScore.toLocaleString()}
            </AppText>
            <AppText variant="caption" tone="muted">
              {accuracyOf(p.totalCorrect, p.totalWrong)}% acc
            </AppText>
            <View style={[s.step, { height: STEP[place], backgroundColor: colors.surfaceAlt, borderTopColor: MEDAL[place] }]}>
              <AppText style={[s.stepNumber, { color: MEDAL[place] }]}>{place + 1}</AppText>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The signed-in player's place on the players leaderboard, or how to get on it. */
export function YouCard({
  me,
  loading,
  onPress,
  onPlay,
}: {
  me: GamesLeaderboardItem | null;
  loading?: boolean;
  onPress?: () => void;
  onPlay?: () => void;
}) {
  const { colors } = useTheme();
  if (loading) return <Skeleton height={84} rounded={20} />;

  if (!me) {
    return (
      <View style={[s.you, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={[s.youIcon, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name="trophy-outline" size={22} color={colors.accentText} />
        </View>
        <View style={s.body}>
          <AppText variant="bodyStrong">You&apos;re not ranked yet</AppText>
          <AppText variant="caption" tone="muted">
            Finish a game to get on the leaderboard.
          </AppText>
        </View>
        {onPlay ? (
          <Pressable onPress={onPlay} accessibilityRole="button" style={[s.playBtn, { backgroundColor: colors.accent }]}>
            <AppText variant="label" tone="onAccent">
              Play
            </AppText>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={`Your rank: ${me.rank}, ${me.totalScore} points`}
      style={({ pressed }) => [s.you, { backgroundColor: colors.surface, borderColor: colors.accent }, pressed && s.pressed]}
    >
      <View style={s.youRank}>
        <AppText variant="overline" tone="muted">
          Your rank
        </AppText>
        <AppText style={[s.youRankNumber, { color: me.rank <= 3 ? MEDAL[me.rank - 1] : colors.accentText }]}>
          #{me.rank}
        </AppText>
      </View>
      <View style={[s.youDivider, { backgroundColor: colors.border }]} />
      <YouStat label="Points" value={me.totalScore.toLocaleString()} />
      <YouStat label="Games" value={String(me.gamesPlayed)} />
      <YouStat label="Accuracy" value={`${accuracyOf(me.totalCorrect, me.totalWrong)}%`} />
      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} /> : null}
    </Pressable>
  );
}

function YouStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.youStat}>
      <AppText variant="heading" numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
    </View>
  );
}

/** A themed segmented control. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { label: string; value: T; icon?: IconName }[];
  onChange: (v: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={[s.segment, { backgroundColor: colors.surfaceAlt }]} accessibilityRole="tablist">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={[s.segmentItem, active && { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            {o.icon ? <Ionicons name={o.icon} size={14} color={active ? colors.accentText : colors.textMuted} /> : null}
            <AppText variant="label" style={{ color: active ? colors.text : colors.textMuted }}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A small rounded label: "12 runs", "Needs 20 holes". */
export function Chip({ icon, label, tone }: { icon?: IconName; label: string; tone?: "accent" | "warning" }) {
  const { colors } = useTheme();
  const fg = tone === "accent" ? colors.accentText : tone === "warning" ? colors.warning : colors.textMuted;
  const bg = tone === "accent" ? colors.accentSoft : tone === "warning" ? colors.warningSoft : colors.surfaceAlt;
  return (
    <View style={[s.chip, { backgroundColor: bg }]}>
      {icon ? <Ionicons name={icon} size={12} color={fg} /> : null}
      <AppText variant="caption" style={{ color: fg }}>
        {label}
      </AppText>
    </View>
  );
}

const s = StyleSheet.create({
  flexShrink: { flexShrink: 1 },
  pressed: { opacity: 0.85 },
  gapTop: { marginTop: 10 },

  avatar: { alignItems: "center", justifyContent: "center" },
  rankBadge: { alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  rankText: { fontFamily: fonts.condensedBold },
  meter: { height: 4, borderRadius: 2, overflow: "hidden", marginTop: 6 },
  meterFill: { height: "100%", borderRadius: 2 },

  list: { borderRadius: 20, borderWidth: 1, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  iconTile: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  youTag: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  youText: { fontFamily: fonts.condensedBold, fontSize: 10, letterSpacing: 0.8 },
  value: { alignItems: "flex-end", maxWidth: 110 },
  valueText: { fontFamily: fonts.display, fontSize: 22, lineHeight: 24 },
  unit: { fontSize: 10, lineHeight: 12 },

  podium: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  podiumSlot: { flex: 1, alignItems: "center" },
  crown: { marginBottom: 6 },
  podiumName: { marginTop: 10, maxWidth: "100%" },
  podiumScore: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26 },
  step: {
    alignSelf: "stretch",
    marginTop: 10,
    borderTopWidth: 3,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumber: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38 },

  you: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, borderWidth: 1 },
  youIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  youRank: { alignItems: "flex-start" },
  youRankNumber: { fontFamily: fonts.display, fontSize: 30, lineHeight: 32 },
  youDivider: { width: StyleSheet.hairlineWidth, alignSelf: "stretch" },
  youStat: { flex: 1, alignItems: "center", gap: 1 },
  playBtn: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: radius.pill },

  segment: { flexDirection: "row", padding: 4, borderRadius: 14, gap: 4 },
  segmentItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "transparent",
  },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
});
