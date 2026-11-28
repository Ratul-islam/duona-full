import React, { useEffect, useRef, useState } from "react";
import { 
  StyleSheet, 
  Text, 
  View, 
  Pressable, 
  ActivityIndicator, 
  Modal,
  Linking,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { sessionService } from "@/src/session/session.services";
import { centeredContent } from "../../src/ui/layout/responsive";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";

const HELP_STEPS = [
  { icon: "qr-code-outline", text: "Find the QR code on the arena and fit it inside the frame." },
  { icon: "resize-outline", text: "Hold your phone 15–30 cm away, in good light, and keep it steady." },
  { icon: "people-outline", text: "If someone else is playing on the arena, wait for their game to end." },
  { icon: "wifi-outline", text: "If the arena doesn't respond, check it's switched on and connected to Wi-Fi." },
] as const;

type DeviceQr = {
  type: "device";
  deviceId: string;
  v: 1;
  deviceSecret?: string;
};

function safeJsonParse(input: string): unknown | null {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function isNonEmptyString(x: unknown): x is string {
  return typeof x === "string" && x.trim().length > 0;
}

function parseDeviceQr(raw: string): { ok: true; value: DeviceQr } | { ok: false; reason: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: false, reason: "Wrong QR code." };
  if (/^https?:\/\//i.test(s)) return { ok: false, reason: "Wrong QR code." };
  
  const parsed = safeJsonParse(s);
  if (!parsed || typeof parsed !== "object") return { ok: false, reason: "Wrong QR code." };
  
  const obj = parsed as Record<string, unknown>;
  
  if (obj.type !== "device") return { ok: false, reason: "Wrong QR code." };
  if (obj.v !== 1) return { ok: false, reason: "Unsupported QR version." };
  
  if (!isNonEmptyString(obj.deviceId)) return { ok: false, reason: "Invalid device QR." };
  
  const deviceId = obj.deviceId.trim();
  if (deviceId.length < 3) return { ok: false, reason: "Invalid device QR." };
  
  return { 
    ok: true, 
    value: { 
      type: "device", 
      deviceId, 
      v: 1,
      deviceSecret: isNonEmptyString(obj.deviceSecret) ? obj.deviceSecret : undefined,
    } 
  };
}

function extractApiErrorMessage(err: any) {
  const msg =
    err?.response?.data?.message ||
    err?.response?.data?.error ||
    err?.message ||
    "Request failed. Please try again.";
  return String(msg);
}

type PopupState =
  | { open: false }
  | { open: true; title: string; message: string; tone: "error" | "info" };

export default function Scanner() {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();

  const [busy, setBusy] = useState(false);
  const scanLockRef = useRef(false);
  const [popup, setPopup] = useState<PopupState>({ open: false });
  const [helpOpen, setHelpOpen] = useState(false);

  // The viewfinder fills most of a phone's width but stays square and fits short screens and tablets.
  const { width, height } = useWindowDimensions();
  const viewfinderSize = Math.round(Math.max(200, Math.min(width - 48, height * 0.42, 360)));

  useEffect(() => {
    requestPermission();
  }, [requestPermission]);

  const resetScan = () => {
    scanLockRef.current = false;
    setBusy(false);
    setPopup({ open: false });
  };

  const showErrorPopup = (message: string, title = "Scan failed") => {
    setBusy(false);
    setPopup({ open: true, title, message, tone: "error" });
  };

  const onBarcodeScanned = async ({ data }: { data: any }) => {
    if (!permission?.granted || busy || scanLockRef.current || popup.open || helpOpen) return;
    scanLockRef.current = true;

    const parsed = parseDeviceQr(String(data ?? ""));
    if (!parsed.ok) {
      showErrorPopup(parsed.reason, "Wrong QR");
      return;
    }

    setBusy(true);
    try {
      // The QR secret proves the player is at the board; boards without one are matched by id alone.
      await sessionService.start({
        deviceId: parsed.value.deviceId,
        ...(parsed.value.deviceSecret ? { deviceSecret: parsed.value.deviceSecret } : {}),
      });
      router.back();
    } catch (err: any) {
      const msg = extractApiErrorMessage(err);
      showErrorPopup(msg, "Connection error");
    }
  };

  if (!permission) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentText} />
        <Text style={styles.centerText}>Preparing camera…</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.permissionTitle}>Camera access required</Text>
        <Text style={styles.permissionHint}>Enable camera permission to scan hardware QR codes.</Text>
        {/* Once permission is permanently denied, the system won't ask again; only Settings can change it. */}
        <Pressable style={styles.primaryBtn} onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())}>
          <Text style={styles.primaryBtnText}>{permission.canAskAgain ? "Grant Permission" : "Open Settings"}</Text>
        </Pressable>
        <Pressable style={styles.permissionBack} onPress={() => router.back()} hitSlop={8}>
          <Text style={styles.centerText}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={[styles.container, centeredContent]}>
        
        {/* EXACT MOCKUP HEADER */}
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.circleBtn}>
            <Ionicons name="arrow-back" size={22} color={colors.accentText} />
          </Pressable>

          <Text style={styles.headerTitle}>Scan arena</Text>

          <Pressable onPress={() => setHelpOpen(true)} style={styles.circleBtn} accessibilityLabel="How to scan">
            <Ionicons name="help-circle-outline" size={24} color={colors.accentText} />
          </Pressable>
        </View>

        <Text style={styles.subtitle}>Scan the station code to start</Text>

        {/* CENTERED SQUARE CAMERA VIEWFINDER */}
        <View style={styles.viewfinderWrap}>
          <View style={[styles.viewfinderBox, { width: viewfinderSize, height: viewfinderSize }]}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={onBarcodeScanned}
            />

            {/* Neon Green Corner Brackets */}
            <View style={styles.bracketTL} />
            <View style={styles.bracketTR} />
            <View style={styles.bracketBL} />
            <View style={styles.bracketBR} />
          </View>
        </View>

        {/* SUBTLE SEPARATOR */}
        <View style={styles.divider} />

        {/* BOTTOM INSTRUCTION CARD (MANUAL BUTTON REMOVED) */}
        <View style={styles.infoCard}>
          <Ionicons 
            name="information-circle-outline" 
            size={24} 
            color={colors.accentText} 
            style={styles.infoIcon} 
          />
          <Text style={styles.infoText}>
            Keep the QR code within the frame to connect automatically.
          </Text>
        </View>

      </View>

      {/* CONNECTING OVERLAY */}
      {busy && !popup.open && (
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={colors.accentText} />
            <Text style={styles.loadingCardText}>Connecting to station...</Text>
          </View>
        </View>
      )}

      {/* HOW-TO-SCAN SHEET */}
      <Modal visible={helpOpen} transparent animationType="fade" onRequestClose={() => setHelpOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>How to connect</Text>
            {HELP_STEPS.map((step) => (
              <View key={step.icon} style={styles.helpRow}>
                <Ionicons name={step.icon} size={20} color={colors.accentText} style={styles.helpIcon} />
                <Text style={styles.helpText}>{step.text}</Text>
              </View>
            ))}
            <Pressable style={[styles.modalBtnPrimary, styles.helpClose]} onPress={() => setHelpOpen(false)}>
              <Text style={styles.modalBtnText}>Got it</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* OLED DARK ERROR MODAL */}
      <Modal visible={popup.open} transparent animationType="fade" onRequestClose={resetScan}>
        <View style={styles.modalBackdrop}>
          {popup.open && (
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>{popup.title}</Text>
              <Text style={styles.modalMessage}>{popup.message}</Text>

              <Pressable style={styles.modalBtnPrimary} onPress={resetScan}>
                <Text style={styles.modalBtnText}>Try again</Text>
              </Pressable>
            </View>
          )}
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  container: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 20 },

  // Permissions Screen
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: c.bg },
  centerText: { marginTop: 12, color: c.textMuted, fontWeight: "700" },
  permissionTitle: { color: c.text, fontSize: 18, fontWeight: "800" },
  permissionHint: { marginTop: 8, color: c.textMuted, fontWeight: "500", textAlign: "center" },
  primaryBtn: { marginTop: 18, height: 48, paddingHorizontal: 24, borderRadius: 24, backgroundColor: c.accent, justifyContent: "center" },
  primaryBtnText: { color: c.onAccent, fontWeight: "800" },
  permissionBack: { marginTop: 6 },

  // Header
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 10, paddingBottom: 16 },
  circleBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: c.surfaceAlt, alignItems: "center", justifyContent: "center" },
  headerTitle: { color: c.text, fontSize: 18, fontWeight: "800", letterSpacing: 0.8 },
  subtitle: { color: c.textMuted, fontSize: 14, fontWeight: "500", textAlign: "center", marginBottom: 24 },

  // Viewfinder
  viewfinderWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  viewfinderBox: { position: "relative", overflow: "hidden", borderRadius: 8, backgroundColor: c.bg },
  bracketTL: { position: "absolute", top: 0, left: 0, width: 44, height: 44, borderTopWidth: 4, borderLeftWidth: 4, borderColor: c.accent },
  bracketTR: { position: "absolute", top: 0, right: 0, width: 44, height: 44, borderTopWidth: 4, borderRightWidth: 4, borderColor: c.accent },
  bracketBL: { position: "absolute", bottom: 0, left: 0, width: 44, height: 44, borderBottomWidth: 4, borderLeftWidth: 4, borderColor: c.accent },
  bracketBR: { position: "absolute", bottom: 0, right: 0, width: 44, height: 44, borderBottomWidth: 4, borderRightWidth: 4, borderColor: c.accent },

  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border, width: "100%", marginVertical: 20 },

  // Bottom Card
  infoCard: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 20, padding: 20, flexDirection: "row", alignItems: "center", marginBottom: 20 },
  infoIcon: { marginRight: 14 },
  infoText: { color: c.textMuted, fontSize: 14, flex: 1, lineHeight: 20, fontWeight: "500" },

  // Overlays
  loadingOverlay: { ...StyleSheet.absoluteFill, backgroundColor: c.overlay, alignItems: "center", justifyContent: "center", zIndex: 10 },
  loadingCard: { backgroundColor: c.surface, paddingVertical: 28, paddingHorizontal: 36, borderRadius: 20, borderWidth: 1, borderColor: c.border, alignItems: "center", gap: 16 },
  loadingCardText: { color: c.text, fontSize: 15, fontWeight: "700" },

  // Modals
  modalBackdrop: { flex: 1, backgroundColor: c.overlay, alignItems: "center", justifyContent: "center", padding: 20 },
  modalCard: { width: "100%", maxWidth: 360, borderRadius: 24, padding: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  modalTitle: { color: c.text, fontWeight: "800", fontSize: 16, marginBottom: 10 },
  modalMessage: { color: c.textMuted, fontWeight: "500", lineHeight: 20, marginBottom: 20 },
  modalBtnPrimary: { height: 50, borderRadius: 25, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" },
  modalBtnText: { color: c.onAccent, fontWeight: "800", letterSpacing: 0.5 },

  // Help sheet
  helpRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 14 },
  helpIcon: { marginRight: 12, marginTop: 1 },
  helpText: { color: c.textMuted, fontSize: 14, lineHeight: 20, flex: 1 },
  helpClose: { marginTop: 8 },
});