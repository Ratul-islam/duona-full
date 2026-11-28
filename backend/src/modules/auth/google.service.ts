import type { FastifyBaseLogger } from "fastify";
import { OAuth2Client } from "google-auth-library";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { normalizeEmail } from "./principal.service.js";

export type GoogleProfile = {
  sub: string;
  email: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
};

const googleClient = new OAuth2Client();

/** Verifies a Google ID token (signature, expiry, issuer, audience) and returns the profile in it. */
export async function verifyGoogleIdToken(idToken: string, log: FastifyBaseLogger): Promise<GoogleProfile> {
  if (env.GOOGLE_CLIENT_IDS.length === 0) {
    throw new AppError("Google sign-in is not configured on the server.", 503, "GOOGLE_NOT_CONFIGURED");
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_IDS });
    payload = ticket.getPayload();
  } catch (err) {
    // The message says *why* (e.g. wrong audience), which is what you need when setting up a new client ID.
    log.warn({ reason: (err as Error).message }, "Google ID token rejected");
    throw new AppError("Google sign-in failed. Please try again.", 401, "GOOGLE_TOKEN_INVALID");
  }

  if (!payload?.sub || !payload.email) {
    throw new AppError("Google sign-in failed. Please try again.", 401, "GOOGLE_TOKEN_INVALID");
  }
  // Only a verified address proves the person owns the email we'd link the account to.
  if (payload.email_verified !== true) {
    throw new AppError("Your Google account's email address isn't verified.", 401, "GOOGLE_EMAIL_UNVERIFIED");
  }

  return {
    sub: payload.sub,
    email: normalizeEmail(payload.email),
    name: payload.name,
    givenName: payload.given_name,
    familyName: payload.family_name,
    picture: payload.picture,
  };
}
