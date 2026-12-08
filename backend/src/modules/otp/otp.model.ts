import mongoose, { Types } from 'mongoose'

// One document per account and purpose. It outlives individual codes so the daily send
// limit survives code expiry; MongoDB purges it at `expiresAt`, the end of the 24h window.
export interface IOTP {
  userId: Types.ObjectId
  type: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'TWO_FA' | 'ACCOUNT_DELETION'
  // HMAC of the current code; null once it's been used, burned or discarded.
  codeHash: string | null
  codeExpiresAt: Date
  attempts: number
  // When the current code was issued (drives the resend cooldown).
  createdAt: Date
  sendCount: number
  windowStartedAt: Date
  expiresAt: Date
}

const otpSchema = new mongoose.Schema<IOTP>({
  // An owner or a player id (separate collections), so no `ref`.
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ['EMAIL_VERIFICATION', 'PASSWORD_RESET', 'TWO_FA', 'ACCOUNT_DELETION'], required: true },
  codeHash: { type: String, default: null },
  codeExpiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  sendCount: { type: Number, default: 0 },
  windowStartedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
})

otpSchema.index({ userId: 1, type: 1 }, { unique: true })
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const OTPModel = mongoose.model<IOTP>('OTP', otpSchema)
