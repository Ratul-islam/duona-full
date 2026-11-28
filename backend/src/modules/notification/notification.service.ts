import type { FastifyBaseLogger } from 'fastify'
import { sendEmail } from '../../utils/email.js'
import { emailTemplates } from './email.template.js'
import type { IOTP } from '../otp/otp.model.js'

/** Never throws: an SMTP failure must not take the server down. Returns whether the email went out. */
export const sendOTPEmail = async (
  email: string,
  otp: string,
  type: IOTP['type'],
  expiresInMinutes: number,
  log: FastifyBaseLogger
): Promise<boolean> => {
  const { subject, html } = emailTemplates[type](otp, expiresInMinutes)

  try {
    await sendEmail({ to: email, subject, html })
    return true
  } catch (err) {
    log.error({ err, type }, 'Failed to send OTP email')
    return false
  }
}
