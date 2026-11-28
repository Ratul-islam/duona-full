import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { AppState } from "react-native";
import { deviceService } from "@/src/device/device.services";
import { api, getValidAccessToken, refreshSession } from "@/src/api/client";

// The server closes the socket with this code when its session is revoked (sign-out, password reset).
const WS_CLOSE_SESSION_REVOKED = 4001;

export type SessionStatus =
  | "connecting"
  | "connection_failed"
  | "starting"
  | "preset_loaded"
  | "paused"
  | "in_game"
  | "completed"
  | "abandoned";

export type LiveSessionDoc = {
  _id: string;
  sessionId: string;
  userId: string;
  control: string;
  deviceId: string;
  deviceSecret: string;
  status: SessionStatus;
  time: number;
  score: number;
  correct: number;
  wrong: number;
  /** Why the session ended (set once it has): see GAME_END_REASONS in the backend. */
  endReason?: string;
  /** A coach on this board's owner's list: stays connected when a game ends, with the same route loaded. */
  coach?: boolean;
  /** When play began on the board. */
  startedAt?: string;
  endedAt?: string;
  createdAt?: string;
  updatedAt?: string;
};

/** Something the board couldn't do, sent by the backend as `game_error`. */
export type GameError = { reason: string; message: string };

export type DeviceStatusDoc = {
  _id: string;
  deviceId: string;
  deviceSecret: string;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  __v: number;
  userId: string;
  /** Whether the board itself is online. While it's offline a game waits (and ends after 2 minutes). */
  boardOnline: boolean;
  /** The arena's name, as its owner set it. */
  arenaName?: string;
  /** The board's modules (by number) that aren't answering it: no game can start until they're back. */
  offlineModules: number[];
  /** Name of the loaded route. Only the HTTP status has it; live socket updates carry just the route id. */
  pathName?: string;
  sessionId?: LiveSessionDoc | null;
};
export type pathDoc = {
  _id: string;
  deviceId: string;
  deviceSecret: string;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  __v: number;
  userId: string;
  sessionId?: LiveSessionDoc | null;
};

const ENDED = new Set<SessionStatus>(["completed", "abandoned", "connection_failed"]);

function httpToWs(url: string) {
  return url.replace(/^http:\/\//, "ws://").replace(/^https:\/\//, "wss://");
}

function deepFreeze<T>(obj: T): T {
  if (!obj || typeof obj !== "object") return obj;
  Object.freeze(obj);
  // @ts-ignore
  for (const key of Object.keys(obj)) {
    // @ts-ignore
    const val = obj[key];
    if (val && typeof val === "object" && !Object.isFrozen(val)) deepFreeze(val);
  }
  return obj;
}

function extractId(val: any): string {
  if (!val) return "";
  if (typeof val === "string" || typeof val === "number") return String(val);
  if (typeof val === "object") {
    return String(val._id ?? val.id ?? val.$oid ?? "");
  }
  return "";
}

function normalizeDeviceStatus(res: any): DeviceStatusDoc | null {
  const d = res?.data?.data ?? res?.data ?? res ?? null;
  if (!d || typeof d !== "object") return null;
  const docId = extractId(d._id ?? d.id);
  if (!docId) return null;

  const resolvedDeviceId = extractId(d.deviceId) || docId || String(d.macAddress ?? "");
  // `deviceSecret` is the board's MAC address (historical name). Live updates carry it as `macAddress`.
  const resolvedSecret = String(d.deviceSecret ?? d.macAddress ?? "");

  const s = d.sessionId && typeof d.sessionId === "object" ? d.sessionId : null;
  const out: DeviceStatusDoc = {
    _id: docId,
    deviceId: resolvedDeviceId,
    deviceSecret: resolvedSecret,
    isAvailable: Boolean(d.isAvailable ?? d.isOnline ?? false),
    createdAt: String(d.createdAt ?? ""),
    updatedAt: String(d.updatedAt ?? ""),
    __v: Number(d.__v ?? 0),
    userId: extractId(d.userId ?? s?.userId ?? d.admin),
    boardOnline: d.isOnline !== false,
    arenaName: typeof d.name === "string" && d.name.trim() ? d.name.trim() : undefined,
    offlineModules: Array.isArray(d.offlineModules) ? d.offlineModules.filter((n: unknown) => typeof n === "number") : [],
    pathName: typeof d.path?.name === "string" ? d.path.name : undefined,
    sessionId: s
      ? {
          _id: extractId(s._id),
          sessionId: extractId(s.sessionId ?? s._id),
          userId: extractId(s.userId),
          deviceId: extractId(s.deviceId ?? resolvedDeviceId),
          deviceSecret: String(s.deviceSecret ?? resolvedSecret),
          status: (s.status ?? "starting") as SessionStatus,
          score: Number(s.score ?? 0),
          control: String(s.control ?? "online"),
          correct: Number(s.correct ?? 0),
          time: Number(s.time ?? 0),
          wrong: Number(s.wrong ?? 0),
          endReason: typeof s.endReason === "string" ? s.endReason : undefined,
          coach: s.coach === true,
          startedAt: s.startedAt ? String(s.startedAt) : undefined,
          createdAt: s.createdAt ? String(s.createdAt) : undefined,
          updatedAt: s.updatedAt ? String(s.updatedAt) : undefined,
        }
      : null,
  };

  if (__DEV__) deepFreeze(out);
  return out;
}

async function checkConnected(): Promise<DeviceStatusDoc | null> {
  try {
    const res: any = await deviceService.status();

    return normalizeDeviceStatus(res);
  } catch (e: any) {
    console.log("[WS Debug] HTTP checkConnected() failed:", e?.message || "Unknown Network Error");
    const status = e?.response?.status ?? e?.status ?? e?.code;
    if (status === 400) return null;
    return null;
  }
}

export function useDeviceLive({ onGameError }: { onGameError?: (error: GameError) => void } = {}) {
  const onGameErrorRef = useRef(onGameError);
  useEffect(() => {
    onGameErrorRef.current = onGameError;
  });

  const [deviceLoading, setDeviceLoading] = useState(true);
  const [device, setDevice] = useState<DeviceStatusDoc | null>(null);
  const [wsOnline, setWsOnline] = useState(false);

  const [deviceRev, setDeviceRev] = useState(0);
  const [renderTick, setRenderTick] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef<any>(null);
  const closedRef = useRef(false);
  const reconnectRef = useRef<() => void>(() => {});

  // Connected means the player has a live game session on a board.
  const connected = useMemo(
    () => !!device?.deviceId && !!device?.deviceSecret && !!device?.sessionId && !ENDED.has(device.sessionId.status),
    [device]
  );

  const closeWs = useCallback((why = "manual") => {
    console.log("[WS Debug] Closing Socket -> Reason:", why);
    closedRef.current = true;
    if (retryRef.current) clearTimeout(retryRef.current);
    retryRef.current = null;
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    setWsOnline(false);
  }, []);

  const scheduleRetry = useCallback((reason: string, fn: () => void) => {
    if (closedRef.current) return;
    if (retryRef.current) return;

    console.log(`[WS Debug] ⏱️ Scheduling retry in 1500ms (Trigger: ${reason})`);
    retryRef.current = setTimeout(() => {
      retryRef.current = null;
      fn();
    }, 1500);
  }, []);

  const refreshDevice = useCallback(async () => {
    setDeviceLoading(true);
    try {
      const doc = await checkConnected();
      setDevice(() => doc);
      setDeviceRev((x) => x + 1);
      setRenderTick((x) => x + 1);
    } finally {
      setDeviceLoading(false);
    }
  }, []);

  const connectWsIfConnected = useCallback(async () => {
    console.log("\n-----------------------------------------");
    console.log("[WS Debug] 1. Initiating connection flow...");

    if (wsRef.current && wsRef.current.readyState === WebSocket.CONNECTING) {
      console.log("[WS Debug] ⚠️ Handshake already in flight. Skipping duplicate trigger.");
      return;
    }

    const doc = await checkConnected();
    console.log(doc)
    if (!doc) {
      console.log("[WS Debug] ❌ Aborting: checkConnected() found no active hardware session.");
      setDevice(() => null);
      setDeviceRev((x) => x + 1);
      setRenderTick((x) => x + 1);
      setWsOnline(false);
      closeWs("not-connected");
      return;
    }

    console.log("[WS Debug] 2. Hardware session verified -> Device:", doc.deviceId);
    setDevice(() => doc);
    setDeviceRev((x) => x + 1);
    setRenderTick((x) => x + 1);

    const base = api.defaults.baseURL || "";
    // Refreshed first if it's about to expire, so a (re)connect never presents a dead token.
    const access = await getValidAccessToken().catch(() => null);

    console.log("[WS Debug] 3. Axios BaseURL:", base || "(EMPTY)");
    console.log("[WS Debug] 4. Auth Token:", access ? "present" : "(NULL)");

    if (!base || !access) {
      console.log("[WS Debug] ❌ Aborting: Missing BaseURL or Token.");
      setWsOnline(false);
      // No token usually means offline; a signed-out session has already left this screen.
      if (base) scheduleRetry("no-token", () => reconnectRef.current());
      return;
    }

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      console.log("[WS Debug] ✅ Socket already OPEN.");
      setWsOnline(true);
      return;
    }

    // Safely unbind old zombie socket events before overriding ref
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onerror = null;
      wsRef.current.onclose = null;
      try { wsRef.current.close(); } catch {}
    }

    closedRef.current = false;

    const wsBase = httpToWs(base);
    const url = `${wsBase}/device/live?token=${encodeURIComponent(access)}`;

    console.log("[WS Debug] 5. Dialing:", `${wsBase}/device/live`);

    // Standard W3C WebSocket constructor ONLY (No 3rd arg custom headers)
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log("[WS Debug] 🟢 OPEN SUCCESS!");
      setWsOnline(true);
      setRenderTick((x) => x + 1);
    };

    ws.onmessage = (ev) => {
      let payload: any = ev.data;
      try { payload = JSON.parse(String(ev.data)); } catch {}

      if (payload?.type !== "ping" && payload?.type !== "pong") {
        console.log("[WS Debug] 📩 Incoming Packet:", payload?.type || "raw_blob");
      }

      setWsOnline(true);
      if (payload?.type === "game_error") {
        const message = typeof payload?.data?.message === "string" ? payload.data.message : "";
        if (message) onGameErrorRef.current?.({ reason: String(payload.data.reason ?? ""), message });
        return;
      }
      // Only board updates describe the board; other event types are ignored.
      if (payload?.type !== "device_snapshot" && payload?.type !== "device_update") return;
      const next = payload?.data ? normalizeDeviceStatus({ data: payload.data }) : null;
      if (!next) return;

      // Socket updates don't carry the route's name, so keep it for the rest of the session.
      setDevice((prev) =>
        !next.pathName && prev?.pathName && prev.sessionId?._id === next.sessionId?._id
          ? { ...next, pathName: prev.pathName }
          : next
      );
      setDeviceRev((x) => x + 1);
      setRenderTick((x) => x + 1);
    };

    ws.onerror = (e: any) => {
      console.log("[WS Debug] 🔴 NATIVE SOCKET ERROR:");
      console.log("   -> Native Message:", e.message || "None (OS blocked cleartext traffic or rejected handshake path)");
      setWsOnline(false);
    };

    ws.onclose = (e) => {
      console.log(`[WS Debug] 🟡 CLOSED | Code: ${e.code} | Reason: "${e.reason || "none"}"`);
      setWsOnline(false);
      wsRef.current = null;

      if (e.code === WS_CLOSE_SESSION_REVOKED) {
        // Don't redial with a revoked session. Asking for a new token either confirms the session is
        // over (and signs the app out) or, after a password reset elsewhere, fails the same way.
        void refreshSession().catch(() => null);
        return;
      }
      if (e.code !== 1000) {
        scheduleRetry(`ws-dropped-${e.code}`, () => reconnectRef.current());
      }
    };
  }, [closeWs, scheduleRetry]);

  useEffect(() => {
    reconnectRef.current = connectWsIfConnected;
  }, [connectWsIfConnected]);

  useEffect(() => {
    (async () => {
      await refreshDevice();
      await connectWsIfConnected();
    })();
    return () => closeWs("unmount");
  }, [refreshDevice, connectWsIfConnected, closeWs]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") connectWsIfConnected();
    });
    return () => {
      // @ts-ignore
      sub?.remove?.();
    };
  }, [connectWsIfConnected]);

  return {
    device,
    deviceLoading,
    connected,
    wsOnline,
    deviceRev,
    renderTick,
    refreshDevice,
    connectWsIfConnected,
    closeWs,
  };
}