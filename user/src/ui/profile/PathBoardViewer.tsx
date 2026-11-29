import React, { useEffect, useMemo, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useAnimatedValue,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
// The gesture library's scroll view and root: the board can be dragged and zoomed inside this scrolling card.
import { GestureHandlerRootView, ScrollView } from "react-native-gesture-handler";

import { ViewerToast, type ToastState } from "./pathboardViewer/viewerToast";
import { BoardPreview } from "./pathboardViewer/boardPreview";
import { pathService } from "@/src/path/path.services";
import { PathSequence } from "./pathboardViewer/pathSequence";
import { ViewerStats } from "./pathboardViewer/viewerStats";
import { ViewerActions } from "./pathboardViewer/viewerActions";

import { deviceService } from "@/src/device/device.services";
import type { PathStep } from "@/src/ui/routes/types";
import { useTheme, useThemedStyles, type ThemeColors } from "@/src/ui/theme/theme";
import { fonts } from "@/src/ui/theme/fonts";

/** From this width the board sits beside the details instead of above them (tablets, landscape). */
const WIDE_FROM = 720;
const PHONE_MAX_WIDTH = 560;
const WIDE_MAX_WIDTH = 960;
const SCREEN_MARGIN = 16;

type ActionFn = () => Promise<any> | void;

const NO_MODULES: any[] = [];

export interface PathBoardViewerProps {
  visible: boolean;
  path: PathStep[];
  pathName: string;
  onClose: () => void;
  context?: "OWNER" | "LEADERBOARD";
  selectedId?: string | any;
  macAddress?: string;
  /** Draw the board this route was made on (used when the board's MAC isn't known, e.g. other players' routes). */
  boardOfPathId?: string;
  canUpload?: boolean;
  onUpload?: ActionFn;
  uploadLabel?: string;
  uploadBusy?: boolean;
  /** A warning above the board (e.g. the arena's layout was updated since the route was made). */
  notice?: string;
  /** Asked before sending to the arena, with Cancel and a confirm button (e.g. the route's layout was updated). */
  confirmUpload?: { title: string; message: string; confirmLabel?: string };
  canToggleLeaderboard?: boolean;
  isPublic?: boolean;
  onToggleLeaderboard?: ActionFn;
  leaderboardBusy?: boolean;
  canEdit?: boolean;
  onEdit?: ActionFn;
  editLabel?: string;
  editBusy?: boolean;
  canSave?: boolean;
  isSaved?: boolean;
  onSaveToggle?: ActionFn;
  saveBusy?: boolean;
  toast?: ToastState;
  onClearToast?: () => void;
}

export function PathBoardViewer({
  visible,
  path,
  pathName,
  onClose,
  context = "OWNER",
  selectedId,
  macAddress,
  boardOfPathId,
  canUpload = false,
  onUpload,
  uploadLabel = "Send to arena",
  uploadBusy = false,
  notice,
  confirmUpload,
  canToggleLeaderboard = false,
  isPublic = false,
  onToggleLeaderboard,
  leaderboardBusy = false,
  canEdit = false,
  onEdit,
  editLabel = "EDIT",
  editBusy = false,
  canSave = false,
  isSaved = false,
  onSaveToggle,
  saveBusy = false,
  toast,
  onClearToast,
}: PathBoardViewerProps) {
  const { colors } = useTheme();
  const s = useThemedStyles(makeStyles);

  // Sized from the window: a phone gets a full-width card, a tablet a centred one, never wider than reads well.
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = winW >= WIDE_FROM;
  const cardWidth = Math.min(winW - SCREEN_MARGIN * 2, wide ? WIDE_MAX_WIDTH : PHONE_MAX_WIDTH);
  const cardMaxHeight = winH - insets.top - insets.bottom - SCREEN_MARGIN * 2;
  // The board drawing's height limit: about 40% of a phone's screen; beside the details on a wide one.
  const boardMaxHeight = wide ? Math.max(260, cardMaxHeight - 190) : Math.max(220, Math.min(winH * 0.42, 460));

  const modalScale = useAnimatedValue(0.8);
  const modalOpacity = useAnimatedValue(0);

  const [localToast, setLocalToast] = useState<ToastState>(null);
  // The board on its own, full screen (big boards, or a closer look).
  const [fullBoard, setFullBoard] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- closing the viewer closes its full-screen board too
    if (!visible) setFullBoard(false);
  }, [visible]);
  const activeToast = toast ?? localToast;

  // --- LIVE HARDWARE CAD STATE ---
  const [fetchedModules, setModules] = useState<any[]>(NO_MODULES);
  const [hardwareLoading, setHardwareLoading] = useState<boolean>(false);

  // SAFE ID RESOLVER: Handles primitive strings, route objects, or explicit macAddress fallbacks
  const targetDeviceId = useMemo(() => {
    if (macAddress) return macAddress;
    if (!selectedId) return null;
    if (typeof selectedId === "object") {
      return (
        selectedId.macAddress ??
        selectedId.deviceId ??
        selectedId.masterDeviceId ??
        selectedId.id ??
        null
      );
    }
    return String(selectedId);
  }, [selectedId, macAddress]);

  const modules = targetDeviceId || boardOfPathId ? fetchedModules : NO_MODULES;

  // 0. A route's own board, as it was when the route was saved (so the route always looks as it was made, even
  // after the owner rearranged the arena). If that can't be fetched (offline), the arena as it is now.
  useEffect(() => {
    if (!visible || !boardOfPathId) return;
    let isMounted = true;
    (async () => {
      setHardwareLoading(true);
      try {
        const res: any = await pathService.getPathBoard(boardOfPathId);
        if (isMounted) setModules(Array.isArray(res?.data) ? res.data : []);
      } catch {
        try {
          const res = targetDeviceId ? await deviceService.get_all_connected_modules(targetDeviceId) : null;
          const list = (res as any)?.data ?? res ?? [];
          if (isMounted) setModules(Array.isArray(list) ? list : []);
        } catch {
          if (isMounted) setModules([]);
        }
      } finally {
        if (isMounted) setHardwareLoading(false);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, [visible, boardOfPathId, targetDeviceId]);

  // 1. No route to look up: the arena as it is now.
  useEffect(() => {
    if (!visible || boardOfPathId) return;
    if (!targetDeviceId) return;

    let isMounted = true;
    const fetchHoleGeometry = async () => {
      try {
        setHardwareLoading(true);
        const res = await deviceService.get_all_connected_modules(targetDeviceId);

        const list = (res as any)?.data ?? res ?? [];
        if (isMounted) setModules(Array.isArray(list) ? list : []);
      } catch (e) {
        console.warn("Viewer CAD Fetch Error:", e);
        if (isMounted) setModules(NO_MODULES);
      } finally {
        if (isMounted) setHardwareLoading(false);
      }
    };

    fetchHoleGeometry();
    return () => {
      isMounted = false;
    };
  }, [visible, targetDeviceId, boardOfPathId]);

  // 2. MODAL SPRING ANIMATION
  useEffect(() => {
    if (!visible) return;
    modalScale.setValue(0.8);
    modalOpacity.setValue(0);

    Animated.parallel([
      Animated.spring(modalScale, { toValue: 1, friction: 8, useNativeDriver: true }),
      Animated.timing(modalOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
  }, [visible, modalScale, modalOpacity]);

  // 3. AUTO-CLEAR TOASTS
  useEffect(() => {
    if (!activeToast) return;
    const t = setTimeout(() => {
      if (toast) onClearToast?.();
      else setLocalToast(null);
    }, 2200);
    return () => clearTimeout(t);
  }, [activeToast, toast, onClearToast]);

  const showToast = (t: ToastState) => {
    if (toast) return;
    setLocalToast(t);
  };

  // The send confirmation, while it's open: answered with true (continue) or false (cancel).
  const [asking, setAsking] = useState<((ok: boolean) => void) | null>(null);
  const answer = (ok: boolean) => {
    asking?.(ok);
    setAsking(null);
  };
  const beforeUpload = confirmUpload ? () => new Promise<boolean>((resolve) => setAsking(() => resolve)) : undefined;
  // Closed while asking: that's a cancel.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- settles the pending question when the viewer closes
    if (!visible && asking) answer(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the viewer closes
  }, [visible]);

  const handleClose = () => {
    if (asking) return answer(false);
    Animated.parallel([
      Animated.timing(modalScale, { toValue: 0.8, duration: 150, useNativeDriver: true }),
      Animated.timing(modalOpacity, { toValue: 0, duration: 150, useNativeDriver: true }),
    ]).start(() => onClose());
  };

  const selectionMap = useMemo(() => {
    const map = new Map<number, { positions: number[] }>();
    (path || []).forEach((step) => {
      const idx = Number(step?.[0]);
      if (!Number.isFinite(idx)) return;
      const existing = map.get(idx);
      if (!existing) map.set(idx, { positions: [idx] });
      else existing.positions.push(idx);
    });
    return map;
  }, [path]);

  const leftCount = (path || []).filter((x) => x[1] === 0).length;
  const rightCount = (path || []).filter((x) => x[1] === 1).length;

  const anyBusy = !!(uploadBusy || leaderboardBusy || editBusy || saveBusy || hardwareLoading);

  const safeRun = async (
    fn: ActionFn | undefined,
    start: ToastState,
    ok: ToastState,
    fail: (e: any) => ToastState
  ) => {
    if (!fn) return;
    try {
      showToast(start);
      await fn();
      showToast(ok);
    } catch (e: any) {
      showToast(fail(e));
    }
  };

  const uploadEnabled = !!canUpload && !anyBusy && modules.length > 0;
  const leaderboardEnabled = !anyBusy;
  const editEnabled = !!canEdit && !anyBusy;
  const saveEnabled = !!canSave && !anyBusy;

  const stats = <ViewerStats steps={path?.length || 0} unique={selectionMap.size} leftCount={leftCount} rightCount={rightCount} />;

  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={handleClose} statusBarTranslucent>
      <GestureHandlerRootView style={s.root}>
      <Pressable style={[s.backdrop, { paddingTop: insets.top + SCREEN_MARGIN, paddingBottom: insets.bottom + SCREEN_MARGIN }]} onPress={handleClose}>
        <Animated.View
          style={[s.card, { width: cardWidth, maxHeight: cardMaxHeight, opacity: modalOpacity, transform: [{ scale: modalScale }] }]}
        >
          {/* Stops taps inside the card from closing it. */}
          <Pressable onPress={(e) => e.stopPropagation()} style={[s.shell, { maxHeight: cardMaxHeight }]}>
            {/* Header: always visible. */}
            <View style={s.header}>
              <View style={s.headerText}>
                <View style={s.metaRow}>
                  <View style={[s.statusDot, hardwareLoading ? s.dotWarning : s.dotSuccess]} />
                  <Text style={s.metaText} numberOfLines={1}>
                    {hardwareLoading ? "Loading arena…" : `${modules.length} ${modules.length === 1 ? "peg board" : "peg boards"}`}
                  </Text>
                  {context === "OWNER" && canToggleLeaderboard ? (
                    <View style={[s.visibility, isPublic ? s.visibilityPublic : null]}>
                      <Ionicons name={isPublic ? "globe-outline" : "lock-closed-outline"} size={11} color={isPublic ? colors.accentText : colors.textMuted} />
                      <Text style={[s.visibilityText, isPublic ? s.visibilityTextPublic : null]}>{isPublic ? "Public" : "Private"}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={s.title} numberOfLines={2}>
                  {pathName || "Custom route"}
                </Text>
              </View>

              <Pressable onPress={handleClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={({ pressed }) => [s.closeBtn, pressed && s.closePressed]}>
                <Ionicons name="close" size={22} color={colors.text} />
              </Pressable>
            </View>

            {/* Only the middle scrolls. */}
            <ScrollView style={s.scroll} contentContainerStyle={s.content} showsVerticalScrollIndicator={false} bounces={false}>
              <ViewerToast toast={activeToast} />
              {notice ? (
                <View style={[s.notice, { backgroundColor: colors.warningSoft, borderColor: colors.warning }]} accessibilityRole="alert">
                  <Ionicons name="warning-outline" size={18} color={colors.warning} />
                  <View style={s.noticeText}>
                    <Text style={[s.noticeTitle, { color: colors.warning }]}>ARENA LAYOUT UPDATED</Text>
                    <Text style={[s.noticeBody, { color: colors.text }]}>{notice}</Text>
                  </View>
                </View>
              ) : null}

              {wide ? (
                <View style={s.wideRow}>
                  <View style={s.wideBoard}>
                    <BoardPreview modules={modules} path={path} loading={hardwareLoading} maxHeight={boardMaxHeight} onExpand={() => setFullBoard(true)} />
                  </View>
                  <View style={s.wideInfo}>
                    {stats}
                    <PathSequence path={path} wrap />
                  </View>
                </View>
              ) : (
                <View style={s.stack}>
                  <BoardPreview modules={modules} path={path} loading={hardwareLoading} maxHeight={boardMaxHeight} onExpand={() => setFullBoard(true)} />
                  {stats}
                  <PathSequence path={path} />
                </View>
              )}
            </ScrollView>

            {/* Actions: always visible, however long the route. */}
            <View style={s.footer}>
              <ViewerActions
                wide={wide}
                context={context}
                handleClose={handleClose}
                safeRun={safeRun}
                canEdit={canEdit}
                editEnabled={editEnabled}
                onEdit={onEdit}
                editLabel={editLabel}
                editBusy={editBusy}
                canToggleLeaderboard={canToggleLeaderboard}
                leaderboardEnabled={leaderboardEnabled}
                onToggleLeaderboard={onToggleLeaderboard}
                isPublic={isPublic}
                leaderboardBusy={leaderboardBusy}
                canSave={canSave}
                saveEnabled={saveEnabled}
                onSaveToggle={onSaveToggle}
                isSaved={isSaved}
                saveBusy={saveBusy}
                uploadEnabled={uploadEnabled}
                beforeUpload={beforeUpload}
                onUpload={onUpload}
                uploadLabel={uploadLabel}
                uploadBusy={uploadBusy}
              />
            </View>
          </Pressable>
        </Animated.View>
      </Pressable>

      {/* Asked before sending: over the card, inside this modal (another modal can't open over it on iOS). */}
      {asking && confirmUpload ? (
        <Pressable style={s.confirmBackdrop} onPress={() => answer(false)}>
          <Pressable style={s.confirmCard} onPress={(e) => e.stopPropagation()} accessibilityViewIsModal accessibilityRole="alert">
            <View style={[s.confirmIcon, { backgroundColor: colors.warningSoft }]}>
              <Ionicons name="warning" size={24} color={colors.warning} />
            </View>
            <Text style={s.confirmTitle}>{confirmUpload.title}</Text>
            <Text style={s.confirmMessage}>{confirmUpload.message}</Text>
            <View style={s.confirmButtons}>
              <Pressable
                onPress={() => answer(false)}
                accessibilityRole="button"
                style={({ pressed }) => [s.confirmButton, { borderColor: colors.border }, pressed && s.closePressed]}
              >
                <Text style={[s.confirmButtonText, { color: colors.text }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => answer(true)}
                accessibilityRole="button"
                style={({ pressed }) => [s.confirmButton, { backgroundColor: colors.warning, borderColor: colors.warning }, pressed && s.closePressed]}
              >
                <Text style={[s.confirmButtonText, { color: "#0A0A0A" }]}>{confirmUpload.confirmLabel ?? "Continue"}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      ) : null}

      {/* The board full screen, over the card. */}
      <Modal visible={fullBoard} animationType="fade" onRequestClose={() => setFullBoard(false)} statusBarTranslucent>
        <GestureHandlerRootView style={[s.root, { backgroundColor: colors.bg }]}>
          <View style={[s.fullHeader, { paddingTop: insets.top + 8 }]}>
            <View style={s.headerText}>
              <Text style={s.metaText}>{`${modules.length} ${modules.length === 1 ? "peg board" : "peg boards"} · ${path?.length || 0} steps`}</Text>
              <Text style={s.title} numberOfLines={1}>
                {pathName || "Custom route"}
              </Text>
            </View>
            <Pressable
              onPress={() => setFullBoard(false)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Exit full screen"
              style={({ pressed }) => [s.closeBtn, pressed && s.closePressed]}
            >
              <Ionicons name="contract" size={20} color={colors.text} />
            </Pressable>
          </View>
          <View style={[s.root, { paddingBottom: insets.bottom }]}>
            <BoardPreview
              modules={modules}
              path={path}
              loading={hardwareLoading}
              fullscreen
              maxHeight={Math.max(260, winH - insets.top - insets.bottom - 180)}
            />
          </View>
        </GestureHandlerRootView>
      </Modal>
      </GestureHandlerRootView>
    </Modal>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    confirmBackdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", padding: 24 },
    confirmCard: { width: "100%", maxWidth: 360, backgroundColor: c.surface, borderRadius: 22, borderWidth: 1, borderColor: c.border, padding: 20, alignItems: "center", gap: 10 },
    confirmIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
    confirmTitle: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 20, letterSpacing: 0.4, textTransform: "uppercase", textAlign: "center" },
    confirmMessage: { color: c.textMuted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, textAlign: "center" },
    confirmButtons: { flexDirection: "row", gap: 10, marginTop: 8, alignSelf: "stretch" },
    confirmButton: { flex: 1, minHeight: 46, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
    confirmButtonText: { fontFamily: fonts.condensedBold, fontSize: 15, letterSpacing: 0.6, textTransform: "uppercase" },
    notice: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, marginBottom: 12 },
    noticeText: { flex: 1, gap: 2 },
    noticeTitle: { fontFamily: fonts.condensedBold, fontSize: 12, letterSpacing: 1 },
    noticeBody: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
    root: { flex: 1 },
    fullHeader: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingBottom: 12 },
    backdrop: {
      flex: 1,
      backgroundColor: c.overlay,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: SCREEN_MARGIN,
    },
    card: {
      borderRadius: 26,
      overflow: "hidden",
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 12 },
      shadowOpacity: 0.35,
      shadowRadius: 24,
      elevation: 12,
    },
    shell: { flexDirection: "column" },

    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 14,
    },
    headerText: { flex: 1, minWidth: 0, gap: 4 },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    statusDot: { width: 7, height: 7, borderRadius: 4 },
    dotSuccess: { backgroundColor: c.accent },
    dotWarning: { backgroundColor: c.warning },
    metaText: { color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 },
    visibility: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginLeft: 4,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: c.surfaceAlt,
    },
    visibilityPublic: { backgroundColor: c.accentSoft },
    visibilityText: { color: c.textMuted, fontFamily: fonts.condensedBold, fontSize: 11, letterSpacing: 0.8, textTransform: "uppercase" },
    visibilityTextPublic: { color: c.accentText },
    title: { color: c.text, fontFamily: fonts.condensedBold, fontSize: 26, lineHeight: 30, letterSpacing: 0.2 },
    closeBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: c.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    closePressed: { opacity: 0.7 },

    scroll: { flexGrow: 0, flexShrink: 1 },
    content: { paddingHorizontal: 20, paddingBottom: 16 },
    stack: { gap: 12 },
    wideRow: { flexDirection: "row", gap: 16, alignItems: "flex-start" },
    wideBoard: { flex: 1.35, minWidth: 0 },
    wideInfo: { flex: 1, minWidth: 0, gap: 12 },

    footer: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 18,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      backgroundColor: c.surface,
    },
  });
