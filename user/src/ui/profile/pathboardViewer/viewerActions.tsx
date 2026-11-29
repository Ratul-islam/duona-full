import React, { useEffect, useState } from "react";
import {
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ToastState } from "./viewerToast";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";

type HandBit = 0 | 1;
export type PathStep = [number, HandBit];
type ActionFn = () => Promise<any> | void;

export function ViewerActions({
  context,
  handleClose,
  safeRun,

  canEdit,
  editEnabled,
  onEdit,
  editLabel,
  editBusy,

  canToggleLeaderboard,
  leaderboardEnabled,
  onToggleLeaderboard,
  isPublic,
  leaderboardBusy,

  canSave,
  saveEnabled,
  onSaveToggle,
  isSaved,
  saveBusy,

  uploadEnabled,
  beforeUpload,
  onUpload,
  uploadLabel,
  uploadBusy,
  wide = false,
}: {
  context: "OWNER" | "LEADERBOARD";
  handleClose: () => void;
  safeRun: (
    fn: ActionFn | undefined,
    start: ToastState,
    ok: ToastState,
    fail: (e: any) => ToastState
  ) => Promise<void>;

  canEdit: boolean;
  editEnabled: boolean;
  onEdit?: ActionFn;
  editLabel: string;
  editBusy: boolean;

  canToggleLeaderboard: boolean;
  leaderboardEnabled: boolean;
  onToggleLeaderboard?: ActionFn;
  isPublic: boolean;
  leaderboardBusy: boolean;

  canSave: boolean;
  saveEnabled: boolean;
  onSaveToggle?: ActionFn;
  isSaved: boolean;
  saveBusy: boolean;

  uploadEnabled: boolean;
  /** Asked before sending (e.g. the route's layout was updated): false cancels. */
  beforeUpload?: () => Promise<boolean>;
  onUpload?: ActionFn;
  uploadLabel: string;
  uploadBusy: boolean;
  /** Wide screens: all actions on one line. */
  wide?: boolean;
}) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeActionStyles);
  // Publishing can't be undone: the first tap asks, a second within a few seconds publishes.
  const [confirmPublish, setConfirmPublish] = useState(false);
  useEffect(() => {
    if (!confirmPublish) return;
    const t = setTimeout(() => setConfirmPublish(false), 4000);
    return () => clearTimeout(t);
  }, [confirmPublish]);

  const runEdit = () =>
    safeRun(
      onEdit,
      { type: "info", title: "Opening", message: "Loading editor…" },
      { type: "success", title: "Ready", message: "Editor opened." },
      (e) => ({ type: "error", title: "Could not open", message: e?.message })
    );

  const runPublish = () => {
    if (!confirmPublish) {
      setConfirmPublish(true);
      return;
    }
    setConfirmPublish(false);
    safeRun(
      onToggleLeaderboard,
      { type: "info", title: "Publishing", message: "Publishing to leaderboard…" },
      { type: "success", title: "Published", message: "Route is live. Players can now rate it." },
      (e) => ({ type: "error", title: "Update failed", message: e?.message || "Try again." })
    );
  };

  const runSave = () =>
    safeRun(
      onSaveToggle,
      { type: "info", title: isSaved ? "Removing" : "Saving", message: isSaved ? "Removing from favourites…" : "Adding to favourites…" },
      { type: "success", title: isSaved ? "Removed" : "Favourite", message: isSaved ? "Removed from favourites." : "Added to your favourites." },
      (e) => ({ type: "error", title: "Failed", message: e?.message || "Try again." })
    );

  const runUpload = async () => {
    if (!uploadEnabled) return;
    if (beforeUpload && !(await beforeUpload())) return;
    safeRun(
      onUpload,
      { type: "info", title: "Uploading", message: "Sending to device…" },
      { type: "success", title: "Uploaded", message: "Route uploaded to device." },
      (e) => ({ type: "error", title: "Upload failed", message: e?.message || "Try again." })
    );
  };

  // Secondary actions share a row; the main one (send to the board) gets its own full-width button below.
  const secondary: React.ReactNode[] = [];
  if (context === "OWNER" && canEdit) {
    secondary.push(
      <ActionButton
        key="edit"
        s={s}
        icon="create-outline"
        label={editLabel}
        busy={editBusy}
        disabled={!editEnabled}
        onPress={runEdit}
        color={colors.text}
      />
    );
  }
  if (context === "OWNER" && canToggleLeaderboard) {
    secondary.push(
      isPublic ? (
        // Public is for good: a label, not a button.
        <View key="public" style={[s.button, s.buttonOutline, s.buttonStatic]} accessibilityLabel="Public route. Public routes stay public.">
          <Ionicons name="globe-outline" size={18} color={colors.accentText} />
          <Text style={[s.buttonText, { color: colors.accentText }]} numberOfLines={1}>
            Public
          </Text>
        </View>
      ) : (
        <ActionButton
          key="publish"
          s={s}
          icon={confirmPublish ? "alert-circle-outline" : "globe-outline"}
          label={confirmPublish ? "Tap again: can't undo" : "Publish"}
          busy={leaderboardBusy}
          disabled={!leaderboardEnabled}
          onPress={runPublish}
          color={confirmPublish ? colors.danger : colors.accentText}
          style={confirmPublish ? s.buttonWarn : undefined}
          accessibilityHint="Public routes can't be made private again"
        />
      )
    );
  }
  // Favourites (saved routes), wherever the screen allows it.
  if (canSave) {
    secondary.push(
      <ActionButton
        key="save"
        s={s}
        icon={isSaved ? "heart" : "heart-outline"}
        label={isSaved ? "Favourite" : "Add to favourites"}
        busy={saveBusy}
        disabled={!saveEnabled}
        onPress={runSave}
        color={isSaved ? colors.danger : colors.text}
        style={isSaved ? s.buttonActive : undefined}
      />
    );
  }

  const hasPrimary = context === "OWNER";

  return (
    <View style={[s.bar, wide && s.barWide]}>
      {secondary.length ? <View style={[s.row, wide && s.rowWide]}>{secondary}</View> : null}

      {hasPrimary ? (
        <Pressable
          onPress={runUpload}
          disabled={!uploadEnabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: !uploadEnabled, busy: uploadBusy }}
          style={({ pressed }) => [
            s.button,
            s.primary,
            wide && s.primaryWide,
            !uploadEnabled && s.primaryDisabled,
            pressed && uploadEnabled && s.pressed,
          ]}
        >
          {uploadBusy ? (
            <ActivityIndicator size="small" color={colors.onAccent} />
          ) : (
            <Ionicons name="hardware-chip-outline" size={20} color={uploadEnabled ? colors.onAccent : colors.textFaint} />
          )}
          <Text style={[s.primaryText, !uploadEnabled && s.textDisabled]} numberOfLines={1}>
            {uploadLabel}
          </Text>
        </Pressable>
      ) : null}

      {/* Nothing to do with this route: still a clear way out besides the X. */}
      {!hasPrimary && !secondary.length ? (
        <Pressable onPress={handleClose} accessibilityRole="button" style={({ pressed }) => [s.button, s.buttonOutline, pressed && s.pressed]}>
          <Text style={[s.buttonText, { color: colors.textMuted }]}>Close</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ActionButton({
  s,
  icon,
  label,
  busy,
  disabled,
  onPress,
  color,
  style,
  accessibilityHint,
}: {
  s: ReturnType<typeof makeActionStyles>;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
  color: string;
  style?: object;
  accessibilityHint?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy }}
      style={({ pressed }) => [s.button, s.buttonOutline, style, disabled && s.disabled, pressed && !disabled && s.pressed]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={18} color={color} />}
      <Text style={[s.buttonText, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const makeActionStyles = (c: ThemeColors) =>
  StyleSheet.create({
    bar: { gap: 10, width: "100%" },
    // Wide screens: everything on one line.
    barWide: { flexDirection: "row", alignItems: "stretch" },
    row: { flexDirection: "row", gap: 10 },
    rowWide: { flex: 1.4 },

    button: {
      flex: 1,
      minWidth: 0,
      minHeight: 50,
      borderRadius: 16,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    buttonOutline: { backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.border },
    buttonStatic: { opacity: 0.85 },
    buttonWarn: { backgroundColor: c.dangerSoft, borderColor: c.danger },
    buttonActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    buttonText: { fontFamily: fonts.condensedBold, fontSize: 16, letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 1 },

    primary: {
      flex: 0,
      minHeight: 56,
      backgroundColor: c.accent,
      shadowColor: c.accent,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.25,
      shadowRadius: 10,
      elevation: 4,
    },
    primaryWide: { flex: 1 },
    primaryDisabled: { backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.border, shadowOpacity: 0, elevation: 0 },
    primaryText: { color: c.onAccent, fontFamily: fonts.condensedBold, fontSize: 18, letterSpacing: 0.8, textTransform: "uppercase", flexShrink: 1 },
    textDisabled: { color: c.textFaint },

    disabled: { opacity: 0.4 },
    pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  });
