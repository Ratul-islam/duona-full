import { HydratedDocument, model, Schema, Types } from "mongoose";

// Simplified interface for just the index and positions
export interface IHolePosition {
  index: number;
  x: number;
  y: number;
}

export interface IModule {
  masterDeviceId: Types.ObjectId;
  hardwareId: string; // Kept this on the main Module to identify the physical hardware
  moduleType: string;
  index: number;
  isActive: boolean;
  holePositions: IHolePosition[]; // Renamed for clarity
  settings: Record<string, any>;
  // The firmware version the module reports through its board ("1.2.0"); missing for older module firmware.
  firmwareVersion?: string;
  // Whether the module answers its board right now, as the board reports it (`module_status`). Missing until
  // the board first reports it (board firmware from before module status). Only meaningful while the board is online.
  isOnline?: boolean;
  // The last time the board reported the module answering.
  lastSeenAt?: Date;
}

export type ModuleDoc = HydratedDocument<IModule>;

// Simplified Schema
const HolePositionSchema = new Schema<IHolePosition>({
  index: { type: Number, required: true },
  x: { type: Number, required: true },
  y: { type: Number, required: true }
}, { _id: false });

const ModuleSchema = new Schema<IModule>({
  masterDeviceId: { type: Schema.Types.ObjectId, ref: 'Device', required: true, index: true },
  hardwareId: { type: String, required: true, unique: true }, 
  moduleType: { type: String, required: true },
  index: { type: Number, required: true },
  isActive: { type: Boolean, default: true },
  holePositions: { type: [HolePositionSchema], default: [] },
  settings: { type: Schema.Types.Mixed, default: {} },
  firmwareVersion: { type: String },
  isOnline: { type: Boolean },
  lastSeenAt: { type: Date }
}, { timestamps: true });

ModuleSchema.index({ masterDeviceId: 1, index: 1 }, { unique: true });

export const Module = model<IModule>("Module", ModuleSchema);