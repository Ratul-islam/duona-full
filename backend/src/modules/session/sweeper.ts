import { Device } from "../device/devices.model.js";
import { toPublicDevice } from "../mqtt/mqtt.handler.js";
import { wsBroadcastToUser } from "../ws/ws.hub.js";
import { sweepSessions } from "./sessions.services.js";

/** A board has this long to confirm a layout sync (`Sync_result`) before it's shown as failed. */
export const SYNC_REPLY_MS = 30_000;

/** Layout syncs a board never confirmed (it went offline, or the message was lost) are marked failed. */
export async function sweepPendingSyncs(now = Date.now()) {
  const stuck = await Device.find({
    syncStatus: "PENDING_SYNC",
    $or: [{ syncRequestedAt: { $lt: new Date(now - SYNC_REPLY_MS) } }, { syncRequestedAt: { $exists: false } }],
  });
  for (const device of stuck) {
    const updated = await Device.findOneAndUpdate(
      { _id: device._id, syncStatus: "PENDING_SYNC" },
      { $set: { syncStatus: "SYNC_FAILED" } },
      { new: true }
    );
    if (updated) wsBroadcastToUser(String(updated.admin), { type: "device_update", data: toPublicDevice(updated), ts: Date.now() });
  }
}

/** One pass: sessions that can't go on, and syncs that never got an answer. */
export async function sweepBoards(now = Date.now()) {
  await sweepSessions(now);
  await sweepPendingSyncs(now);
}
