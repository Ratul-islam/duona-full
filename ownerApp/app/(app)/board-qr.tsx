import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import QRCode from "react-native-qrcode-svg";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { masterDeviceService } from "../../src/masterDevice/msterDevice.services";
import { isSuccess } from "../../src/masterDevice/msterDevice.types";
import { getErrorMessage } from "../../src/ui/auth/error";
import { isAuthRejection } from "../../src/api/client";
import { showAlert } from "../../src/ui/app/appAlert";
import { haptics } from "../../src/ui/haptics";
import { radius } from "../../src/ui/theme/colors";
import { AppText, Button, Card, ErrorState, Header, Screen, Skeleton, StateView } from "../../src/ui/kit";

/** Width of the exported image, in pixels: sharp when printed at sticker size. */
const EXPORT_PX = 1024;
/** Light margin around the code, in on-screen points. Scanners need it, so it's part of the exported image too. */
const QUIET_ZONE = 16;

type SvgHandle = { toDataURL: (done: (base64: string) => void, size?: { width: number; height: number }) => void };

const fileSafe = (text: string) => text.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "board";

export default function BoardQrScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  // 'id' is the board's MAC address.
  const { id: macAddress, name } = useLocalSearchParams<{ id: string; name?: string }>();

  const [qr, setQr] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"export" | "new" | null>(null);
  const svgRef = useRef<SvgHandle | null>(null);

  const codeSize = Math.min(width - 112, 280);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await masterDeviceService.getBoardQr(macAddress);
      setQr(isSuccess(res) && res.data ? res.data.qr : null);
    } catch (error) {
      if (!isAuthRejection(error)) setLoadError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [macAddress]);

  useEffect(() => {
    load();
  }, [load]);

  const makeNewCode = async () => {
    if (busy) return;
    setBusy("new");
    try {
      const res = await masterDeviceService.newBoardQr(macAddress);
      if (isSuccess(res) && res.data?.qr) {
        setQr(res.data.qr);
        haptics.success();
      }
    } catch (error) {
      showAlert("Couldn't make a QR code", getErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const confirmNewCode = () =>
    showAlert(
      "Replace this QR code?",
      "Players won't be able to start games with the current code, including copies you've printed. Games already running carry on.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Replace", style: "destructive", onPress: makeNewCode },
      ]
    );

  // The code as a PNG, handed to the share sheet (save to Photos or Files, print, send).
  const exportImage = () => {
    const svg = svgRef.current;
    if (!svg || busy) return;
    setBusy("export");
    svg.toDataURL(
      async (base64) => {
        try {
          if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this device.");
          const file = new File(Paths.cache, `duonamic-qr-${fileSafe(name || macAddress)}.png`);
          file.create({ overwrite: true });
          file.write(base64, { encoding: "base64" });
          await Sharing.shareAsync(file.uri, { mimeType: "image/png", UTI: "public.png", dialogTitle: "Export QR code" });
        } catch (error) {
          showAlert("Couldn't export the QR code", getErrorMessage(error));
        } finally {
          setBusy(null);
        }
      },
      { width: EXPORT_PX, height: EXPORT_PX }
    );
  };

  const header = <Header title="Player QR code" subtitle={name || macAddress} onBack={() => router.back()} />;

  if (isLoading) {
    return (
      <Screen header={header}>
        <View style={s.center}>
          <Skeleton width={codeSize} height={codeSize} rounded={radius.lg} />
        </View>
      </Screen>
    );
  }

  if (loadError) {
    return (
      <Screen header={header}>
        <ErrorState
          title="Couldn't load the QR code"
          message={loadError}
          onRetry={() => {
            setIsLoading(true);
            load();
          }}
        />
      </Screen>
    );
  }

  if (!qr) {
    return (
      <Screen header={header}>
        <Card>
          <StateView
            icon="qr-code"
            title="No QR code to show yet"
            message="Make one for players to scan, then print it and stick it on the wall. If the arena already has a code from its USB console, that code stops working."
            actionLabel={busy === "new" ? "Creating…" : "Create QR code"}
            onAction={makeNewCode}
          />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen scroll header={header}>
      <View style={s.center}>
        {/* Always dark on white, whatever the app theme: that's what scanners read best. */}
        <View style={s.codeTile} accessible accessibilityRole="image" accessibilityLabel={`QR code for ${name || "this arena"}`}>
          <QRCode
            value={qr}
            size={codeSize}
            quietZone={QUIET_ZONE}
            color="#000000"
            backgroundColor="#FFFFFF"
            ecl="M"
            getRef={(ref: SvgHandle | null) => {
              svgRef.current = ref;
            }}
          />
        </View>

        <AppText variant="heading" align="center" style={s.name} numberOfLines={2}>
          {name || "Arena"}
        </AppText>
        <AppText variant="caption" tone="faint" align="center" selectable style={s.mac}>
          {macAddress}
        </AppText>
        <AppText variant="body" tone="muted" align="center" style={s.hint}>
          Players scan this with the Arena app to start a game. Export it to print and stick on the arena.
        </AppText>
      </View>

      <View style={s.actions}>
        <Button title="Export image" icon="share" onPress={exportImage} loading={busy === "export"} disabled={busy !== null} />
        <Button
          title="Make a new code"
          icon="refresh"
          variant="ghost"
          onPress={confirmNewCode}
          loading={busy === "new"}
          disabled={busy !== null}
        />
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  center: { alignItems: "center", paddingTop: 12 },
  codeTile: { backgroundColor: "#FFFFFF", borderRadius: radius.lg, overflow: "hidden" },
  name: { marginTop: 20 },
  mac: { marginTop: 4, letterSpacing: 0.5, fontVariant: ["tabular-nums"] },
  hint: { marginTop: 14, maxWidth: 340 },
  actions: { marginTop: 28, gap: 10 },
});
