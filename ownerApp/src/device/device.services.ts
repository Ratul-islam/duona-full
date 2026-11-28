import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";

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
  const baseURL = api.defaults.baseURL ?? "";
  if (!baseURL) throw new Error("api.defaults.baseURL is not set");
  return httpToWs(baseURL);
}

export const deviceService = {
  /** Opens the owner's live socket: board updates, module discovery and hardware test commands. */
  live: (token: string, handlers: LiveHandlers = {}) => {
    const url = `${getWsBaseUrl()}${ENDPOINTS.LIVE}?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);

    ws.onopen = () => handlers.onOpen?.();
    ws.onclose = (e) => handlers.onClose?.(e);
    ws.onerror = (e) => handlers.onError?.(e);

    ws.onmessage = (evt) => {
      const raw = String(evt.data);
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
