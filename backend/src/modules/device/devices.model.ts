import { HydratedDocument, model, Schema, Types } from "mongoose";

export interface IDevice {
  _id: Types.ObjectId;
  name: string;
  macAddress: string;
  admin: Types.ObjectId;
  isOnline: boolean;
  lastSeenAt?: Date;
  isPairingMode: boolean;
  // Pairing switches itself off at this time, even if the owner app never turns it off.
  pairingExpiresAt?: Date;
  syncStatus: 'NOT_CONFIGURED' | 'PENDING_SYNC' | 'SYNCED' | 'SYNC_FAILED';
  // When the last layout was sent. A board that doesn't confirm it in time is marked SYNC_FAILED.
  syncRequestedAt?: Date;
  // Active holes across the board's modules. Boards are modular, so this is what decides which routes fit.
  holeCount: number;
  // How far a sensor's reading must move from its starting value to count as a peg, per hand, and which way a
  // right-hand stick moves it (`rightUp`; left moves it the other way). Set by the owner (sensor test); sent to
  // the board with every layout sync.
  pegThresholds?: { right: number; left: number; rightUp?: boolean };
  // With the left value set from a left stick (sensor test): how far above it still counts as left, 20-600.
  // Missing = the board's default (100).
  pegPadding?: number;
  // The firmware version the board reports ("1.2.0"); missing for firmware from before versions were reported.
  firmwareVersion?: string;
  // sha256 of the secret in the board's QR code: the one the board sent when it first registered, or a newer
  // one its owner made in the app. Players' scans are checked against this.
  secretHash?: string;
  // The same secret, encrypted (utils/secretBox), so the owner app can show the QR code.
  secretEnc?: string;
  // Where the board is, set by its owner and shown to players who search for boards to make routes for.
  gym?: string;
  city?: string;
  country?: string;
  // Whether players can find it in the board search (to make routes for it without having played on it).
  isListed: boolean;
  // Numbers (`index`) of the board's playable modules (switched on, with holes) that its board reports as not
  // answering (module_status). Games can't start while any is listed. Kept up to date by refreshOfflineModules.
  offlineModules?: number[];
  createdAt: Date;
  updatedAt: Date;
}

export type DeviceDoc = HydratedDocument<IDevice>;

const DeviceSchema = new Schema<IDevice>({
  macAddress: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true
  },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  admin: { type: Schema.Types.ObjectId, ref: 'Admin', required: true, index: true },
  // Set by the board's presence messages (and any message it sends); see docs/mqtt.md.
  isOnline: { type: Boolean, default: false },
  lastSeenAt: { type: Date },
  isPairingMode: { type: Boolean, default: false },
  pairingExpiresAt: { type: Date },
  syncStatus: {
    type: String,
    enum: ['NOT_CONFIGURED', 'PENDING_SYNC', 'SYNCED', 'SYNC_FAILED'],
    default: 'NOT_CONFIGURED'
  },
  holeCount: { type: Number, default: 0 },
  pegThresholds: {
    type: new Schema(
      { right: { type: Number, required: true }, left: { type: Number, required: true }, rightUp: { type: Boolean, default: true } },
      { _id: false }
    ),
    default: () => ({ right: 50, left: 50, rightUp: true }),
  },
  syncRequestedAt: { type: Date },
  pegPadding: { type: Number, min: 20, max: 600 },
  firmwareVersion: { type: String },
  secretHash: { type: String, select: false },
  secretEnc: { type: String, select: false },
  gym: { type: String, trim: true, maxlength: 60 },
  city: { type: String, trim: true, maxlength: 60 },
  country: { type: String, trim: true, maxlength: 60 },
  isListed: { type: Boolean, default: true },
  offlineModules: { type: [Number], default: undefined },
}, { timestamps: true });

export const Device = model<IDevice>("Device", DeviceSchema);

/** Fields safe to send to the owner app. */
export const PUBLIC_DEVICE_FIELDS = "_id name macAddress admin isOnline lastSeenAt isPairingMode syncStatus holeCount pegThresholds pegPadding firmwareVersion gym city country isListed createdAt updatedAt";
