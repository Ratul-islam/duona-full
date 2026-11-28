// A new session waits for the board to acknowledge it: any message from that board carrying the session id.
// One map shared by every waiting request, fed by the single MQTT message handler.

type Waiter = { deviceId: string; resolve: () => void };

const pending = new Map<string, Waiter>();

/** Resolves true when the board acknowledges, false after `timeoutMs`. */
export function waitForSessionAck(sessionId: string, deviceId: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(sessionId);
      resolve(false);
    }, timeoutMs);

    pending.set(sessionId, {
      deviceId,
      resolve: () => {
        clearTimeout(timer);
        pending.delete(sessionId);
        resolve(true);
      },
    });
  });
}

/** Called for every board message with a session id. Only the board the session was started on counts. */
export function resolveSessionAck(sessionId: string, deviceId: string) {
  const waiter = pending.get(sessionId);
  if (!waiter || waiter.deviceId !== deviceId) return false;
  waiter.resolve();
  return true;
}
