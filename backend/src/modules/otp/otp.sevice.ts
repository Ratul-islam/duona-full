import crypto from 'node:crypto'
import { Types } from 'mongoose'
import { IOTP, OTPModel } from './otp.model.js'
import { AppError } from '../../utils/AppError.js'
import { env } from '../../config/env.js'

export const OTP_LENGTH = 6
export const OTP_TTL_MINUTES = 10
export const OTP_RESEND_COOLDOWN_SECONDS = 60
const OTP_MAX_ATTEMPTS = 5
// Caps guesses per account at OTP_MAX_ATTEMPTS * OTP_MAX_SENDS_PER_DAY (50) a day.
const OTP_MAX_SENDS_PER_DAY = 10
const DAY_MS = 24 * 60 * 60 * 1000

type OtpType = IOTP['type']

// Keyed so a leaked database can't be brute-forced offline (a 6-digit code has only 10^6 values).
function hashCode(code: string) {
  return crypto.createHmac('sha256', env.JWT_PASS_RESET_SECRET).update(`otp:${code}`).digest('hex')
}

/**
 * Creates a fresh code for this account and purpose, replacing any previous one.
 * Throws 429 during the resend cooldown or once the daily limit is used up.
 */
export const issueOtp = async (userId: Types.ObjectId, type: OtpType): Promise<string> => {
  const now = Date.now()
  const existing = await OTPModel.findOne({ userId, type }).lean()

  if (existing?.createdAt) {
    const waitMs = existing.createdAt.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000 - now
    if (waitMs > 0) {
      throw new AppError(
        `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting a new code.`,
        429,
        'OTP_COOLDOWN'
      )
    }
  }

  const windowStillOpen = !!existing?.windowStartedAt && existing.windowStartedAt.getTime() + DAY_MS > now
  const sendCount = windowStillOpen ? (existing?.sendCount ?? 0) : 0
  if (sendCount >= OTP_MAX_SENDS_PER_DAY) {
    throw new AppError('Too many codes requested. Please try again tomorrow.', 429, 'OTP_DAILY_LIMIT')
  }
  const windowStartedAt = windowStillOpen ? existing!.windowStartedAt : new Date(now)

  const code = crypto.randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, '0')
  await OTPModel.updateOne(
    { userId, type },
    {
      $set: {
        codeHash: hashCode(code),
        codeExpiresAt: new Date(now + OTP_TTL_MINUTES * 60 * 1000),
        attempts: 0,
        createdAt: new Date(now),
        sendCount: sendCount + 1,
        windowStartedAt,
        expiresAt: new Date(windowStartedAt.getTime() + DAY_MS),
      },
      // Field from before codes were hashed.
      $unset: { otp: 1 },
    },
    { upsert: true }
  )
  return code
}

/** Withdraws a code whose email never went out, without charging it to the cooldown or daily limit. */
export const discardOtp = async (userId: Types.ObjectId, type: OtpType) => {
  await OTPModel.updateOne(
    { userId, type },
    { $set: { codeHash: null, createdAt: new Date(0) }, $inc: { sendCount: -1 } }
  )
}

/** Checks a code and spends it on success. Five wrong guesses burn the code. */
export const consumeOtp = async (userId: Types.ObjectId, type: OtpType, code: string) => {
  // Count the attempt before comparing, so parallel guesses can't get past the limit.
  const record = await OTPModel.findOneAndUpdate(
    {
      userId,
      type,
      codeHash: { $type: 'string' },
      codeExpiresAt: { $gt: new Date() },
      attempts: { $lt: OTP_MAX_ATTEMPTS },
    },
    { $inc: { attempts: 1 } },
    { new: true }
  ).lean()

  if (!record?.codeHash) throw new AppError('Invalid or expired code', 400, 'OTP_INVALID')

  const expected = Buffer.from(record.codeHash, 'hex')
  const actual = Buffer.from(hashCode(code.trim()), 'hex')
  const matches = crypto.timingSafeEqual(expected, actual)

  if (matches || record.attempts >= OTP_MAX_ATTEMPTS) {
    // Spent either way; the document stays so the daily limit keeps counting.
    await OTPModel.updateOne({ _id: record._id }, { $set: { codeHash: null } })
  }
  if (matches) return

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    throw new AppError('Too many incorrect attempts. Please request a new code.', 400, 'OTP_ATTEMPTS_EXCEEDED')
  }
  throw new AppError('Invalid or expired code', 400, 'OTP_INVALID')
}
