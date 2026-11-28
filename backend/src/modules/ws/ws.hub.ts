import type { WebSocket } from "ws";
import type { Role } from "../auth/auth.types.js";
import { Device } from "../device/devices.model.js";
import { PLAYING_STATUSES, Session } from "../session/sessions.model.js";
import { publishToDevice } from "../mqtt/mqttClient.js";
import { DEVICE_ID_PATTERN, normalizeDeviceId } from "../../utils/schemas.js";

type UserId = string;

const userSockets = new Map<UserId, Set<WebSocket>>();
// The sign-in (refresh-token family) each socket was opened with, so ending one sign-in closes only its sockets.
const socketSession = new WeakMap<WebSocket, string>();

const DEVICE_ID = new RegExp(DEVICE_ID_PATTERN);
const HARDWARE_ID = /^[\x21-\x7E]{1,64}$/;
const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/**
 * Hardware test commands the owner app sends over its socket. Only owners may send them, and only to
 * their own boards; anything malformed is dropped.
 */
async function handleOwnerCommand(ownerId: string, message: any) {
  const type = message?.type;
  if (type !== "PING_HOLE" && type !== "IR_TROUBLESHOOT") return;

  const { macAddress, hardwareId, index, slaveIdx } = message.payload ?? {};
  if (typeof macAddress !== "string" || !DEVICE_ID.test(macAddress)) return;
  if (typeof hardwareId !== "string" || !HARDWARE_ID.test(hardwareId)) return;

  const device = await Device.findOne({ macAddress: normalizeDeviceId(macAddress), admin: ownerId })
    .select("macAddress isOnline")
    .lean();
  if (!device || !device.isOnline) return;
  // A socket can't ask the owner whether to end a player's game (the HTTP routes do), so these are dropped.
  if (await Session.exists({ deviceId: device._id, isActive: true, status: { $in: PLAYING_STATUSES } })) return;

  if (type === "PING_HOLE") {
    const slave = Number(slaveIdx);
    if (!isInt(index, 0, 999) || !isInt(slave, 1, 255)) return;
    publishToDevice(device.macAddress, { type: "turnOnHole", hardwareId, index, slaveIdx: slave - 1 });
  } else {
    publishToDevice(device.macAddress, { type: "irTroubleshoot", hardwareId });
  }
}

export function wsAdd(userId: string, socket: WebSocket, sessionId: string | undefined, role: Role) {
  if (!userSockets.has(userId)) {
    userSockets.set(userId, new Set());
  }

  userSockets.get(userId)!.add(socket);
  if (sessionId) socketSession.set(socket, sessionId);

  socket.on("message", (data) => {
    // Players only receive on this socket; everything they send is ignored.
    if (role !== "owner") return;

    let message: unknown;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    handleOwnerCommand(userId, message).catch((err) => console.error("[WS] owner command failed:", err));
  });

  socket.on("close", () => {
    wsRemove(userId, socket);
  });
}

export function wsRemove(userId: string, socket: WebSocket) {
  const set = userSockets.get(userId);
  if (!set) return;

  set.delete(socket);
  if (set.size === 0) userSockets.delete(userId);
}

/** Closes every open socket for an account, e.g. after its sessions are revoked. */
export function wsDisconnectUser(userId: string, code = 4001, reason = "Session revoked") {
  const set = userSockets.get(userId);
  if (!set) return;

  for (const socket of set) {
    try {
      socket.close(code, reason);
    } catch {
      // already closing
    }
  }
  userSockets.delete(userId);
}

/** Closes the sockets opened by one sign-in, e.g. after that device logs out. */
export function wsDisconnectSession(sessionId: string, code = 4001, reason = "Session revoked") {
  for (const [userId, set] of userSockets) {
    for (const socket of set) {
      if (socketSession.get(socket) !== sessionId) continue;
      try {
        socket.close(code, reason);
      } catch {
        // already closing
      }
      set.delete(socket);
    }
    if (set.size === 0) userSockets.delete(userId);
  }
}

export function wsBroadcastToUser(userId: string, event: any) {
  const set = userSockets.get(userId);
  if (!set) return;

  const msg = JSON.stringify(event);
  for (const socket of set) {
    if (socket.readyState === socket.OPEN) {
      socket.send(msg);
    }
  }
}
