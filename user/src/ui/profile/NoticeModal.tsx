import React from "react";
import { Modal, Pressable, StyleSheet, Text, View, ActivityIndicator } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

export function NoticeModal(props: {
  visible: boolean;
  title: string;
  message?: string;
  primaryText?: string;
  onPrimary?: () => void;
  secondaryText?: string;
  onSecondary?: () => void;
  loading?: boolean;
}) {
  const {
    visible,
    title,
    message,
    primaryText = "OK",
    onPrimary,
    secondaryText,
    onSecondary,
    loading,
  } = props;

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onSecondary || onPrimary}>
      <Pressable style={s.backdrop} onPress={onSecondary || onPrimary}>
        <Pressable onPress={(e) => e.stopPropagation()} style={s.card}>
          <LinearGradient colors={["#121212", "#0B0B0B"]} style={s.inner}>
            <Text style={s.title}>{title}</Text>
            {message ? <Text style={s.msg}>{message}</Text> : null}

            <View style={s.row}>
              {secondaryText ? (
                <Pressable onPress={onSecondary} style={s.btnGhost} disabled={!!loading}>
                  <Text style={s.btnGhostText}>{secondaryText}</Text>
                </Pressable>
              ) : null}

              <Pressable onPress={onPrimary} style={s.btn} disabled={!!loading}>
                <LinearGradient colors={["#74D700", "#5FB000"]} style={s.btnGrad}>
                  {loading ? (
                    <ActivityIndicator />
                  ) : (
                    <Text style={s.btnText}>{primaryText}</Text>
                  )}
                </LinearGradient>
              </Pressable>
            </View>
          </LinearGradient>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.78)",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(116, 215, 0,0.35)",
  },
  inner: { padding: 16 },
  title: { color: "#fff", fontWeight: "900", fontSize: 16, letterSpacing: 1.2 },
  msg: { marginTop: 8, color: "rgba(255,255,255,0.70)", fontWeight: "700", lineHeight: 20 },
  row: { marginTop: 14, flexDirection: "row", gap: 10, justifyContent: "flex-end" },

  btnGhost: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  btnGhostText: { color: "#EAF0FF", fontWeight: "900", letterSpacing: 0.8 },

  btn: { borderRadius: 14, overflow: "hidden" },
  btnGrad: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, alignItems: "center" },
  btnText: { color: "#000", fontWeight: "900", letterSpacing: 1 },
});
