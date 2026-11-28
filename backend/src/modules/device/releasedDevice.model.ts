import { model, Schema, Types } from "mongoose";

/**
 * Boards their owner removed. A board that was offline at the time never got the `unclaimed` command, so
 * when it comes back it still says it belongs to that owner. This record is how the backend knows to turn
 * it away (and resend `unclaimed`) instead of quietly adding it back to their account. Setting the board up
 * again over Bluetooth (its `device_reg` then says `fresh: true`) clears it.
 */
export interface IReleasedDevice {
  macAddress: string;
  ownerId: Types.ObjectId;
  releasedAt: Date;
}

const ReleasedDeviceSchema = new Schema<IReleasedDevice>({
  macAddress: { type: String, required: true, unique: true, uppercase: true, trim: true },
  ownerId: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
  releasedAt: { type: Date, default: Date.now },
});

export const ReleasedDevice = model<IReleasedDevice>("ReleasedDevice", ReleasedDeviceSchema);
