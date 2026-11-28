import { Schema, model, HydratedDocument } from "mongoose";
interface Admin {
  name: string;
  email: string;
  password?: string;
  googleId?: string;
  authProviders: ("password" | "google")[];
  avatar?: string;
  role: "owner";
  isActive: boolean;
  lastLoginAt?: Date;
  isVerified: boolean;
  tokenVersion: number;
}
export type AdminDoc = HydratedDocument<Admin>;


const adminSchema = new Schema<Admin>(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    isVerified: { type: Boolean, default: false },
    password: { type: String, select: false },
    googleId: { type: String, unique: true, sparse: true },
    authProviders: {
      type: [String],
      enum: ["password", "google"],
      default: [],
    },
    avatar: String,
    role: { type: String, enum: ["owner"], default: "owner", immutable: true },
    isActive: { type: Boolean, default: true },
    lastLoginAt: Date,
    // Incremented to invalidate every token issued before (password reset, log out everywhere).
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export const Admin = model<Admin>("Admin", adminSchema);
