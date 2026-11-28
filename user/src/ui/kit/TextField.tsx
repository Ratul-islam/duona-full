import React, { forwardRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { radius } from "../theme/colors";
import { fonts } from "../theme/fonts";
import { useTheme } from "../theme/theme";
import { AppText } from "./AppText";

type Props = TextInputProps & {
  label?: string;
  error?: string | null;
  hint?: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
};

/** A labelled input. `secureTextEntry` fields get a show/hide toggle. */
export const TextField = forwardRef<TextInput, Props>(function TextField(
  { label, error, hint, icon, secureTextEntry, editable = true, style, onFocus, onBlur, ...props },
  ref
) {
  const { colors, scheme } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);

  const borderColor = error ? colors.danger : focused ? colors.accentText : colors.border;

  return (
    <View style={s.wrap}>
      {label ? (
        <AppText variant="label" tone="muted" style={s.label}>
          {label}
        </AppText>
      ) : null}
      <View
        style={[
          s.field,
          { backgroundColor: colors.surfaceAlt, borderColor },
          !editable && { opacity: 0.6 },
        ]}
      >
        {icon ? <Ionicons name={icon} size={18} color={colors.textFaint} style={s.icon} /> : null}
        <TextInput
          ref={ref}
          {...props}
          editable={editable}
          secureTextEntry={secureTextEntry && hidden}
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.accentText}
          keyboardAppearance={scheme}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[s.input, { color: colors.text }, style]}
        />
        {secureTextEntry ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={hidden ? "Show password" : "Hide password"}
          >
            <Ionicons name={hidden ? "eye-outline" : "eye-off-outline"} size={20} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText variant="caption" tone="danger" style={s.note}>
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="faint" style={s.note}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
});

const s = StyleSheet.create({
  wrap: { marginBottom: 14 },
  label: { marginBottom: 6 },
  field: {
    minHeight: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
  },
  icon: { marginRight: 10 },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, paddingVertical: 12 },
  note: { marginTop: 6 },
});
