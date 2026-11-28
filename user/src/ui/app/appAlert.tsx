import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { create } from "zustand";

import { radius } from "../theme/colors";
import { useThemedStyles, type ThemeColors } from "../theme/theme";
import { fonts } from "../theme/fonts";

// Longer labels don't fit side by side, so those buttons stack.
const MAX_ROW_LABEL_LENGTH = 14;

export type AlertButton = {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void | Promise<void>;
};

type AlertRequest = { title: string; message?: string; buttons: AlertButton[] };

// `shown` outlives the queue so the text stays on screen while the modal fades out.
const useAlertQueue = create<{ queue: AlertRequest[]; shown: AlertRequest | null }>(() => ({ queue: [], shown: null }));

/**
 * The app's replacement for Alert.alert, with the same arguments. Works from anywhere, including outside React and
 * just before navigating away, because AppAlertHost lives in the root layout.
 *
 * On iOS a modal can't open over another one, so a screen showing its own Modal should report errors inside it.
 */
export function showAlert(title: string, message?: string, buttons?: AlertButton[]) {
  useAlertQueue.setState(({ queue }) => {
    // Screens that reload on focus shouldn't stack up the same failure.
    if (queue.some((item) => item.title === title && item.message === message)) return { queue };
    const next = [...queue, { title, message, buttons: buttons?.length ? buttons : [{ text: "OK" }] }];
    return { queue: next, shown: next[0] };
  });
}

export function AppAlertHost() {
  const s = useThemedStyles(makeStyles);
  const current = useAlertQueue((st) => st.queue[0]);
  const alert = useAlertQueue((st) => st.shown);

  const press = (button: AlertButton) => {
    if (!current || useAlertQueue.getState().queue[0] !== current) return;
    useAlertQueue.setState(({ queue, shown }) => ({ queue: queue.slice(1), shown: queue[1] ?? shown }));
    void button.onPress?.();
  };

  // Android back and tapping outside: same as Cancel, or as the only button. A choice with no Cancel must be answered.
  const dismiss = () => {
    if (!current) return;
    const fallback = current.buttons.find((b) => b.style === "cancel") ?? (current.buttons.length === 1 ? current.buttons[0] : undefined);
    if (fallback) press(fallback);
  };

  const buttons = alert?.buttons ?? [];
  const stacked = buttons.length > 2 || buttons.some((b) => b.text.length > MAX_ROW_LABEL_LENGTH);
  const ordered = stacked ? [...buttons.filter((b) => b.style !== "cancel"), ...buttons.filter((b) => b.style === "cancel")] : buttons;

  return (
    <Modal visible={!!current} transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <Pressable style={s.backdrop} onPress={dismiss}>
        <Pressable style={s.card} onPress={(e) => e.stopPropagation()} accessibilityViewIsModal accessibilityRole="alert">
          <Text style={s.title}>{alert?.title}</Text>

          {alert?.message ? (
            <ScrollView style={s.messageScroll} showsVerticalScrollIndicator={false}>
              <Text style={s.message}>{alert.message}</Text>
            </ScrollView>
          ) : null}

          <View style={[s.buttons, stacked ? s.buttonsStacked : s.buttonsRow]}>
            {ordered.map((button) => (
              <Pressable
                key={button.text}
                onPress={() => press(button)}
                accessibilityRole="button"
                style={({ pressed }) => [
                  s.button,
                  !stacked && s.buttonInRow,
                  button.style === "cancel" && s.buttonCancel,
                  button.style === "destructive" && s.buttonDestructive,
                  pressed && s.buttonPressed,
                ]}
              >
                <Text
                  style={[
                    s.buttonText,
                    button.style === "cancel" && s.buttonTextCancel,
                    button.style === "destructive" && s.buttonTextDestructive,
                  ]}
                >
                  {button.text}
                </Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: c.overlay },
  card: {
    width: "100%",
    maxWidth: 380,
    maxHeight: "85%",
    padding: 22,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  title: { color: c.text, fontSize: 24, lineHeight: 28, fontFamily: fonts.condensedBold },
  messageScroll: { flexGrow: 0, marginTop: 8 },
  message: { color: c.textMuted, fontSize: 15, lineHeight: 21, fontFamily: fonts.regular },
  buttons: { marginTop: 20, gap: 10 },
  buttonsRow: { flexDirection: "row" },
  buttonsStacked: { flexDirection: "column" },
  button: {
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  buttonInRow: { flex: 1 },
  buttonCancel: { backgroundColor: c.surfaceAlt },
  buttonDestructive: { backgroundColor: c.danger },
  buttonPressed: { opacity: 0.8 },
  buttonText: { color: c.onAccent, fontSize: 16, letterSpacing: 0.6, textTransform: "uppercase", fontFamily: fonts.condensedBold, textAlign: "center" },
  buttonTextCancel: { color: c.text },
  buttonTextDestructive: { color: c.onDanger },
});
