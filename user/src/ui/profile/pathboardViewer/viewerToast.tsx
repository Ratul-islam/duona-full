import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

export type ToastState =
  | null
  | { type: "success" | "error" | "info"; title: string; message?: string };

export function ViewerToast({ toast }: { toast: ToastState }) {
  const s = useThemedStyles(makeStyles);
  if (!toast) return null;

  return (
    <View
      style={[
        s.toast,
        toast.type === "success" && s.toastSuccess,
        toast.type === "error" && s.toastError,
        toast.type === "info" && s.toastInfo,
      ]}
    >
      <Text style={s.toastTitle}>{toast.title}</Text>
      {toast.message ? <Text style={s.toastMsg}>{toast.message}</Text> : null}
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  toast: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  toastSuccess: {
    borderColor: c.accentSoft,
    backgroundColor: c.accentSoft,
  },
  toastError: {
    borderColor: c.dangerSoft,
    backgroundColor: c.dangerSoft,
  },
  toastInfo: {
    borderColor: c.border,
    backgroundColor: c.surfaceAlt,
  },
  toastTitle: {
    color: c.text,
    fontWeight: "700",
  },
  toastMsg: {
    marginTop: 4,
    color: c.textMuted,
    fontWeight: "500",
    fontSize: 12,
  },
});