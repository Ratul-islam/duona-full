// src/device/device.services.ts
import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import { loadPresetType } from "./device.types";

type LiveHandlers = {
  onOpen?: () => void;
  onClose?: (e: WebSocketCloseEvent) => void;
  onError?: (e: any) => void;
  onMessage?: (data: any) => void;
};

function httpToWs(url: string) {
  return url.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
}

function getWsBaseUrl(): string {
  // @ts-ignore
  const baseURL: string = api?.defaults?.baseURL ?? "";
  if (!baseURL) throw new Error("api.defaults.baseURL is not set");
  return httpToWs(baseURL);
}

export const deviceService = {
  get_all_connected_modules: async (macAddress:string) => {
    const url = ENDPOINTS.DEVICE.MODULES.GET_ALL_CONNECTED.replace(":macAddress", encodeURIComponent(macAddress));
    const { data } = await api.get(url);
    return data;
  },

  
  status: async () => {
    const { data } = await api.get(ENDPOINTS.DEVICE.STATUS);
    return data;
  },
  // Game commands act on the player's own live session; the backend works out which board that is.
  /** Blinks a hole (its route number, from 0) on the board you're connected to, for about 3 seconds. */
  identifyHole: async (hole: number) => {
    const { data } = await api.post(ENDPOINTS.DEVICE.IDENTIFY_HOLE, { hole });
    return data;
  },

  loadPreset: async (payload: loadPresetType) => {
    const { data } = await api.post(ENDPOINTS.DEVICE.LOADPRST, payload);
    return data;
  },
  startGame: async () => {
    const { data } = await api.post(ENDPOINTS.DEVICE.STARTGAME);
    return data;
  },
  pauseGame: async () => {
    const { data } = await api.post(ENDPOINTS.DEVICE.PAUSEGAME);
    return data;
  },
  resumeGame: async () => {
    const { data } = await api.post(ENDPOINTS.DEVICE.RESUMEGAME);
    return data;
  },
  endGame: async () => {
    const { data } = await api.post(ENDPOINTS.DEVICE.ENDGAME);
    return data;
  },
  disconnect: async () => {
    const { data } = await api.post(ENDPOINTS.DEVICE.DISCONNECT);
    return data;
  },
  live: (token: string, handlers: LiveHandlers = {}) => {
    const wsBase = getWsBaseUrl();
    const url = `${wsBase}${ENDPOINTS.DEVICE.LIVE}?token=${encodeURIComponent(token)}`;

    const ws = new WebSocket(url);

    ws.onopen = () => handlers.onOpen?.();
    ws.onclose = (e) => handlers.onClose?.(e);
    ws.onerror = (e) => handlers.onError?.(e);

    ws.onmessage = (evt) => {
      const raw = String(evt.data);
      console.log(raw)
      try {
        handlers.onMessage?.(JSON.parse(raw));
      } catch {
        handlers.onMessage?.(raw);
      }
    };

    return {
      socket: ws,
      close: () => {
        try {
          ws.close();
        } catch {}
      },
      send: (obj: any) => {
        try {
          ws.send(JSON.stringify(obj));
        } catch {}
      },
    };
  },
};
