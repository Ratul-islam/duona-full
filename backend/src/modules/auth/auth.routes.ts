import type { FastifyInstance } from 'fastify'
import {
  createAuthController,
  type CodeRoute,
  type ConfirmResetRoute,
  type EmailRoute,
  type GoogleRoute,
  type ChangePasswordRoute,
  type LoginRoute,
  type RefreshRoute,
  type RegisterRoute,
  type ResendOtpRoute,
  type SessionRoute,
  type DeleteAccountRoute,
  type UpdateProfileRoute,
} from './auth.controller.js'
import { ROLES } from './auth.types.js'

const roleParams = {
  type: 'object',
  required: ['role'],
  properties: { role: { type: 'string', enum: [...ROLES] } },
} as const

const email = { type: 'string', format: 'email', maxLength: 254 } as const
const code = { type: 'string', pattern: '^[0-9]{6}$' } as const
// Only new passwords get the length rule, so older short passwords can still sign in.
const newPassword = { type: 'string', minLength: 8, maxLength: 128 } as const
const name = { type: 'string', minLength: 1, maxLength: 60 } as const
const token = { type: 'string', minLength: 1, maxLength: 4096 } as const

const body = (required: string[], properties: Record<string, unknown>) => ({
  type: 'object',
  required,
  properties,
})

// Per-IP limits on top of the global one. OTPs additionally lock after 5 wrong guesses.
const rateLimit = (max: number, timeWindow: string) => ({ rateLimit: { max, timeWindow } })

export default async function authRoutes(app: FastifyInstance) {
  const auth = createAuthController(app)
  const signedIn = app.auth()

  app.post<RegisterRoute>(
    '/:role/register',
    {
      schema: {
        params: roleParams,
        // Owners send `name`; players send `firstName` + `lastName` (checked in the service).
        body: body(['email', 'password'], { email, password: newPassword, name, firstName: name, lastName: name }),
      },
      config: rateLimit(20, '15 minutes'),
    },
    auth.register
  )

  app.post<EmailRoute>(
    '/:role/exists',
    { schema: { params: roleParams, body: body(['email'], { email }) }, config: rateLimit(30, '1 minute') },
    auth.exists
  )

  app.post<CodeRoute>(
    '/:role/verify',
    { schema: { params: roleParams, body: body(['email', 'code'], { email, code }) }, config: rateLimit(10, '10 minutes') },
    auth.verifyEmail
  )

  app.post<LoginRoute>(
    '/:role/login',
    {
      schema: {
        params: roleParams,
        body: body(['email', 'password'], { email, password: { type: 'string', minLength: 1, maxLength: 128 } }),
      },
      config: rateLimit(10, '1 minute'),
    },
    auth.login
  )

  app.post<GoogleRoute>(
    '/:role/google',
    { schema: { params: roleParams, body: body(['idToken'], { idToken: token }) }, config: rateLimit(20, '1 minute') },
    auth.google
  )

  app.post<ResendOtpRoute>(
    '/:role/resend-otp',
    {
      schema: {
        params: roleParams,
        body: body(['email'], { email, type: { type: 'string', enum: ['EMAIL_VERIFICATION', 'PASSWORD_RESET'] } }),
      },
      config: rateLimit(5, '10 minutes'),
    },
    auth.resendOtp
  )

  app.post<EmailRoute>(
    '/:role/forgot-password',
    { schema: { params: roleParams, body: body(['email'], { email }) }, config: rateLimit(5, '10 minutes') },
    auth.forgotPassword
  )

  app.post<CodeRoute>(
    '/:role/reset-password/verify',
    { schema: { params: roleParams, body: body(['email', 'code'], { email, code }) }, config: rateLimit(10, '10 minutes') },
    auth.verifyResetCode
  )

  app.post<ConfirmResetRoute>(
    '/:role/reset-password/confirm',
    {
      schema: { params: roleParams, body: body(['resetToken', 'password'], { resetToken: token, password: newPassword }) },
      config: rateLimit(10, '10 minutes'),
    },
    auth.confirmPasswordReset
  )

  app.post<RefreshRoute>(
    '/refresh',
    { schema: { body: body(['refreshToken'], { refreshToken: token }) }, config: rateLimit(30, '1 minute') },
    auth.refresh
  )

  // No access token needed: signing out has to work after the access token has expired.
  app.post<RefreshRoute>(
    '/logout',
    { schema: { body: body(['refreshToken'], { refreshToken: token }) }, config: rateLimit(30, '1 minute') },
    auth.logout
  )

  app.post('/logout-all', { onRequest: signedIn }, auth.logoutEverywhere)

  app.get('/me', { onRequest: signedIn }, auth.me)

  app.patch<UpdateProfileRoute>(
    '/me',
    {
      onRequest: signedIn,
      schema: {
        body: {
          type: 'object',
          minProperties: 1,
          additionalProperties: false,
          properties: {
            name,
            firstName: name,
            lastName: { type: 'string', maxLength: 60 },
            // Players only (ignored for owners): where they climb. "" clears it.
            city: { type: 'string', maxLength: 60 },
            country: { type: 'string', maxLength: 60 },
            gym: { type: 'string', maxLength: 60 },
          },
        },
      },
      config: rateLimit(30, '10 minutes'),
    },
    auth.updateMe
  )

  // The emailed code confirms a password change in place of the current password.
  app.post('/password/code', { onRequest: signedIn, config: rateLimit(5, '10 minutes') }, auth.sendPasswordCode)

  app.post<ChangePasswordRoute>(
    '/password',
    {
      onRequest: signedIn,
      schema: {
        body: {
          type: 'object',
          required: ['newPassword'],
          additionalProperties: false,
          properties: { newPassword: newPassword, currentPassword: { type: 'string', maxLength: 128 }, code },
        },
      },
      config: rateLimit(10, '15 minutes'),
    },
    auth.changePassword
  )

  // Deleting the account (owner or player): confirmed by its password, or an emailed code for accounts without one.
  app.post('/me/delete/code', { onRequest: signedIn, config: rateLimit(5, '10 minutes') }, auth.sendDeletionCode)

  app.post<DeleteAccountRoute>(
    '/me/delete',
    {
      onRequest: signedIn,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { password: { type: 'string', maxLength: 128 }, code },
        },
      },
      config: rateLimit(10, '15 minutes'),
    },
    auth.deleteAccount
  )

  app.get('/sessions', { onRequest: signedIn }, auth.sessions)

  app.delete<SessionRoute>(
    '/sessions/:id',
    {
      onRequest: signedIn,
      schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 64 } } } },
    },
    auth.endSession
  )
}
