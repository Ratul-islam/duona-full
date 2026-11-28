// Design tokens shared by the player and owner apps. Screens use these names, never raw hex values.

const ACCENT = "#74D700";

export type ThemeColors = {
  /** Screen background. */
  bg: string;
  /** Cards, sheets, list rows. */
  surface: string;
  /** Inputs, chips, pressed rows: one step up from `surface`. */
  surfaceAlt: string;
  border: string;
  borderStrong: string;

  text: string;
  textMuted: string;
  textFaint: string;

  /** Fills: primary buttons, selected states, progress. Never used for text on a light background. */
  accent: string;
  /** Text and icons placed on an `accent` fill. */
  onAccent: string;
  /** The accent when it is the text or icon colour itself (links, active labels). */
  accentText: string;
  accentSoft: string;

  danger: string;
  dangerSoft: string;
  onDanger: string;
  warning: string;
  warningSoft: string;

  /** Route steps: left hand red, right hand blue (the board's rings match). Data colours, the same meaning everywhere. */
  handLeft: string;
  handLeftText: string;
  handRight: string;
  handRightText: string;

  overlay: string;
  skeleton: string;
};

export const darkColors: ThemeColors = {
  bg: "#0A0A0A",
  surface: "#141414",
  surfaceAlt: "#1E1E20",
  border: "#262628",
  borderStrong: "#3A3A3C",

  text: "#F5F5F5",
  textMuted: "#A1A1A6",
  textFaint: "#6B6B70",

  accent: ACCENT,
  onAccent: "#0A0A0A",
  accentText: ACCENT,
  accentSoft: "rgba(116, 215, 0, 0.14)",

  danger: "#FF5A4F",
  dangerSoft: "rgba(255, 90, 79, 0.14)",
  onDanger: "#FFFFFF",
  warning: "#F5A524",
  warningSoft: "rgba(245, 165, 36, 0.14)",

  handLeft: "#EF4444",
  handLeftText: "#F87171",
  handRight: "#3B82F6",
  handRightText: "#60A5FA",

  overlay: "rgba(0, 0, 0, 0.7)",
  skeleton: "#222224",
};

export const lightColors: ThemeColors = {
  bg: "#F5F5F7",
  surface: "#FFFFFF",
  surfaceAlt: "#F0F0F2",
  border: "#E5E5EA",
  borderStrong: "#D1D1D6",

  text: "#111111",
  textMuted: "#6B6B70",
  textFaint: "#A1A1A6",

  accent: ACCENT,
  onAccent: "#0A0A0A",
  // Neon green is unreadable as text on white; this darker green keeps the same hue.
  accentText: "#3B7A00",
  accentSoft: "rgba(116, 215, 0, 0.16)",

  danger: "#D92D20",
  dangerSoft: "rgba(217, 45, 32, 0.08)",
  onDanger: "#FFFFFF",
  warning: "#B54708",
  warningSoft: "rgba(181, 71, 8, 0.08)",

  handLeft: "#DC2626",
  handLeftText: "#B91C1C",
  handRight: "#2563EB",
  handRightText: "#1D4ED8",

  overlay: "rgba(0, 0, 0, 0.45)",
  skeleton: "#E5E5EA",
};

export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
