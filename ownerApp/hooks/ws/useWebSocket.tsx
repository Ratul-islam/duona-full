import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { getValidAccessToken } from '../../src/api/client';
import { useAuthStore } from '../../src/auth/auth.store';
import { deviceService } from '../../src/device/device.services';

interface WebSocketContextType {
  isConnected: boolean;
  subscribe: (eventType: string, callback: (payload: any) => void) => () => void;
  connectOnDemand: () => () => void;
}

const WebSocketContext = createContext<WebSocketContextType | null>(null);

const RECONNECT_DELAY_MS = 3000;

// One shared socket for the whole app, opened while at least one screen uses it.
export const WebSocketProvider = ({ children }: { children: React.ReactNode }) => {
  const [isConnected, setIsConnected] = useState(false);
  const isAuthed = useAuthStore((state) => state.isAuthed);

  const activeInstance = useRef<ReturnType<typeof deviceService.live> | null>(null);
  const connecting = useRef(false);
  const activeConnections = useRef(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listeners = useRef<Record<string, ((payload: any) => void)[]>>({});
  const connectRef = useRef<() => Promise<void>>(async () => {});

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = null;
      if (activeConnections.current > 0) void connectRef.current();
    }, RECONNECT_DELAY_MS);
  }, []);

  const connect = useCallback(async () => {
    if (activeInstance.current || connecting.current || !isAuthed) return;
    connecting.current = true;

    try {
      // Fetched per attempt so a reconnect never reuses an expired token.
      const token = await getValidAccessToken();
      if (!token || activeConnections.current === 0) return;

      activeInstance.current = deviceService.live(token, {
        onOpen: () => setIsConnected(true),
        onMessage: (message: any) => {
          if (!message || typeof message !== 'object') return;
          const { type, ...payload } = message;
          listeners.current[type]?.forEach((callback) => callback(payload));
        },
        onClose: () => {
          setIsConnected(false);
          activeInstance.current = null;
          if (activeConnections.current > 0) scheduleReconnect();
        },
        onError: (err: any) => {
          if (__DEV__) console.log('[WS] error', err?.message ?? err);
        },
      });
    } catch {
      // No token right now (e.g. offline); try again shortly.
      if (activeConnections.current > 0) scheduleReconnect();
    } finally {
      connecting.current = false;
    }
  }, [isAuthed, scheduleReconnect]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const disconnect = useCallback(() => {
    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }
    activeInstance.current?.close();
    activeInstance.current = null;
    setIsConnected(false);
  }, []);

  const connectOnDemand = useCallback(() => {
    activeConnections.current += 1;
    if (activeConnections.current === 1) void connectRef.current();

    return () => {
      activeConnections.current -= 1;
      if (activeConnections.current === 0) disconnect();
    };
  }, [disconnect]);

  // Follow sign-in / sign-out.
  useEffect(() => {
    if (!isAuthed) disconnect();
    else if (activeConnections.current > 0) void connect();
  }, [isAuthed, connect, disconnect]);

  const subscribe = useCallback((eventType: string, callback: (payload: any) => void) => {
    (listeners.current[eventType] ??= []).push(callback);
    return () => {
      listeners.current[eventType] = listeners.current[eventType].filter((cb) => cb !== callback);
    };
  }, []);

  return (
    <WebSocketContext.Provider value={{ isConnected, subscribe, connectOnDemand }}>
      {children}
    </WebSocketContext.Provider>
  );
};

export const useWebSocket = (eventType?: string, callback?: (payload: any) => void) => {
  const context = useContext(WebSocketContext);
  if (!context) throw new Error('useWebSocket must be used within a WebSocketProvider');
  const { subscribe, connectOnDemand, isConnected } = context;

  // Screens pass inline callbacks; keep the latest one without re-subscribing (and
  // reconnecting) on every render.
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => connectOnDemand(), [connectOnDemand]);

  useEffect(() => {
    if (!eventType) return;
    return subscribe(eventType, (payload) => callbackRef.current?.(payload));
  }, [eventType, subscribe]);

  return { isConnected };
};
