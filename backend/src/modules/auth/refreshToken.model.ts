import { Schema, model } from "mongoose";

export const REVOKE_REASONS = [
  "rotated",
  "logout",
  "logout_all",
  "password_reset",
  "reuse_detected",
  "account_unavailable",
  "password_change",
  "remote_logout",
] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];

// One document per refresh token ever issued. Tokens from the same sign-in share a
// familyId; rotating keeps the family, so replaying an old token can end the whole chain.
const refreshTokenSchema = new Schema(
  {
    principalId: { type: Schema.Types.ObjectId, required: true, index: true },
    role: { type: String, enum: ["owner", "user"], required: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    replacedByTokenHash: { type: String },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    revokedReason: { type: String, enum: REVOKE_REASONS },
    createdByIp: { type: String },
    revokedByIp: { type: String },
    userAgent: { type: String },
    // What the app says it is (e.g. "Android 15 · Player app"), shown in the signed-in devices list.
    deviceName: { type: String },
    // When this sign-in began; carried across rotations. Older records fall back to createdAt.
    sessionStartedAt: { type: Date },
  },
  { timestamps: true }
);

// The auth guard asks "does this sign-in still have a live token?" on every request.
refreshTokenSchema.index({ familyId: 1, revokedAt: 1 });

// Expired tokens can't be used anyway; let MongoDB clean them up.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = model("RefreshToken", refreshTokenSchema);
