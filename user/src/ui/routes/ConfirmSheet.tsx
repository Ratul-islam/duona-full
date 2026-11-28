import React, { useEffect } from "react";
import { Animated, Modal, Pressable, StyleSheet, Text, View, useAnimatedValue } from "react-native";
import { useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

export function ConfirmSheet(props: {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const s = useThemedStyles(makeStyles);
  const { visible, title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", onConfirm, onCancel } = props;

  const y = useAnimatedValue(40);
  const o = useAnimatedValue(0);

  useEffect(() => {
    if (!visible) return;
    Animated.parallel([
      Animated.timing(o, { toValue: 1, duration: 160, useNativeDriver: true }),
      Animated.spring(y, { toValue: 0, friction: 10, useNativeDriver: true }),
    ]).start();
  }, [visible, o, y]);

  const close = () => {
    Animated.parallel([
      Animated.timing(o, { toValue: 0, duration: 140, useNativeDriver: true }),
      Animated.timing(y, { toValue: 40, duration: 140, useNativeDriver: true }),
    ]).start(() => onCancel());
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close}>
        <Animated.View style={[s.sheet, { opacity: o, transform: [{ translateY: y }] }]}>
          <Pressable onPress={(e) => e.stopPropagation()}>
            <View style={s.card}>
              <Text style={s.title}>{title}</Text>
              {!!message && <Text style={s.msg}>{message}</Text>}

              <View style={s.row}>
                <Pressable onPress={close} style={s.btnGhost}>
                  <Text style={s.btnGhostText}>{cancelLabel}</Text>
                </Pressable>

                <Pressable onPress={onConfirm} style={s.btnDanger}>
                  <Text style={s.btnDangerText}>{confirmLabel}</Text>
                </Pressable>
              </View>
            </View>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: c.overlay,
    justifyContent: "flex-end",
    padding: 16,
  },
  sheet: { width: "100%" },

  card: {
    borderRadius: 18,
    padding: 14,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  title: {
    color: c.text,
    fontSize: 16,
    fontWeight: "900",
    letterSpacing: 1.0,
  },
  msg: {
    marginTop: 8,
    color: c.textMuted,
    fontWeight: "700",
    lineHeight: 18,
  },

  row: { flexDirection: "row", gap: 10, marginTop: 14 },

  btnGhost: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.border,
  },
  btnGhostText: { color: c.text, fontWeight: "900", letterSpacing: 1.1 },

  btnDanger: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.danger,
  },
  btnDangerText: { color: c.danger, fontWeight: "900", letterSpacing: 1.1 },
});
