import bcrypt from "bcrypt";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { AppError } from "../../utils/AppError.js";
import { sendOTPEmail } from "../notification/notification.service.js";
import type { IOTP } from "../otp/otp.model.js";
import { OTP_TTL_MINUTES, consumeOtp, discardOtp, issueOtp } from "../otp/otp.sevice.js";
import type { AuthUser, Role, SessionTokens } from "./auth.types.js";
import { verifyGoogleIdToken, type GoogleProfile } from "./google.service.js";
import {
  createPrincipal,
  findPrincipalByEmail,
  findPrincipalByGoogleId,
  findPrincipalById,
  markVerified,
  normalizeEmail,
  resetPasswordIfVersion,
  setPassword,
  toPublicProfile,
  touchLastLogin,
  updateNames,
  type Principal,
  type PrincipalDoc,
} from "./principal.service.js";
import {
  issueSession,
  listSessions,
  revokeAllRefreshTokens,
  revokeEverything,
  revokeOtherSessions,
  revokeOwnSession,
  revokeSessionByToken,
  rotateSession,
  type ClientInfo,
} from "./token.service.js";

export type AuthContext = { app: FastifyInstance; client: ClientInfo; log: FastifyBaseLogger };

const BCRYPT_ROUNDS = 12;

const invalidCode = () => new AppError("Invalid or expired code", 400, "OTP_INVALID");
const accountDisabled = () => new AppError("This account has been disabled.", 403, "ACCOUNT_DISABLED");

let dummyHash: Promise<string> | null = null;

/**
 * Compares against a throwaway hash when the account (or its password) doesn't exist,
 * so response time doesn't reveal which emails are registered.
 */
async function passwordMatches(password: string, hash: string | undefined) {
  if (hash) return bcrypt.compare(password, hash);
  dummyHash ??= bcrypt.hash("not-a-real-password", BCRYPT_ROUNDS);
  await bcrypt.compare(password, await dummyHash);
  return false;
}

function requireText(value: string | undefined, field: string) {
  const text = value?.trim();
  if (!text) throw new AppError(`${field} is required`, 400, "VALIDATION_ERROR");
  return text;
}

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

/** Issues a code and emails it. Returns false (and drops the code) if the email couldn't be sent. */
async function deliverOtp(ctx: AuthContext, principal: PrincipalDoc, type: IOTP["type"]) {
  const code = await issueOtp(principal._id, type);
  const sent = await sendOTPEmail(principal.email, code, type, OTP_TTL_MINUTES, ctx.log);
  // Don't make the user sit out the resend cooldown for an email that never left.
  if (!sent) await discardOtp(principal._id, type);
  return sent;
}

export type RegisterInput = {
  email: string;
  password: string;
  name?: string;
  firstName?: string;
  lastName?: string;
};

export async function register(ctx: AuthContext, role: Role, input: RegisterInput) {
  const email = normalizeEmail(input.email);

  // An unverified account is never overwritten: whoever holds the inbox can take it over
  // through "forgot password" or Google sign-in, both of which prove ownership.
  if (await findPrincipalByEmail(role, email)) {
    throw new AppError(
      "An account with this email already exists. Sign in or reset your password.",
      409,
      "EMAIL_IN_USE"
    );
  }

  const password = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const profile =
    role === "owner"
      ? { name: requireText(input.name, "name") }
      : { firstName: requireText(input.firstName, "firstName"), lastName: requireText(input.lastName, "lastName") };

  let principal: PrincipalDoc;
  try {
    principal = await createPrincipal(role, { ...profile, email, password, authProviders: ["password"] });
  } catch (err) {
    if (isDuplicateKey(err)) throw new AppError("An account with this email already exists.", 409, "EMAIL_IN_USE");
    throw err;
  }

  const emailSent = await deliverOtp(ctx, principal, "EMAIL_VERIFICATION");
  return { id: String(principal._id), email, emailSent };
}

/** Backs the apps' email-first sign-in screen (password field vs. sign-up form). Rate-limited at the route. */
export async function accountExists(role: Role, email: string) {
  return !!(await findPrincipalByEmail(role, email));
}

export async function verifyEmail(role: Role, email: string, code: string) {
  const principal = await findPrincipalByEmail(role, email);
  if (!principal) throw invalidCode();
  if (principal.isVerified) return;

  await consumeOtp(principal._id, "EMAIL_VERIFICATION", code);
  await markVerified(role, principal._id);
}

export async function login(ctx: AuthContext, role: Role, email: string, password: string): Promise<SessionTokens> {
  const principal = await findPrincipalByEmail(role, email, { withPassword: true });
  const ok = await passwordMatches(password, principal?.password);
  if (!principal || !ok) throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
  if (principal.isActive === false) throw accountDisabled();

  if (!principal.isVerified) {
    try {
      await deliverOtp(ctx, principal, "EMAIL_VERIFICATION");
    } catch (err) {
      // A code sent moments ago is still valid; just point them at it.
      if (!(err instanceof AppError && err.code === "OTP_COOLDOWN")) throw err;
    }
    throw new AppError("Please verify your email. We've sent you a verification code.", 403, "EMAIL_NOT_VERIFIED");
  }

  await touchLastLogin(role, principal._id);
  return issueSession(ctx.app, role, principal, ctx.client);
}

function googleAccountFields(role: Role, profile: GoogleProfile): Partial<Principal> {
  const fallbackName = profile.email.split("@")[0];
  const base = {
    email: profile.email,
    googleId: profile.sub,
    avatar: profile.picture,
    authProviders: ["google" as const],
    isVerified: true,
  };

  if (role === "owner") return { ...base, name: profile.name?.trim() || fallbackName };

  const [first, ...rest] = (profile.name ?? "").trim().split(/\s+/);
  return {
    ...base,
    firstName: profile.givenName?.trim() || first || fallbackName,
    lastName: profile.familyName?.trim() || rest.join(" "),
  };
}

export async function googleSignIn(ctx: AuthContext, role: Role, idToken: string): Promise<SessionTokens> {
  const profile = await verifyGoogleIdToken(idToken, ctx.log);

  let principal =
    (await findPrincipalByGoogleId(role, profile.sub, { withPassword: true })) ??
    (await findPrincipalByEmail(role, profile.email, { withPassword: true }));

  if (!principal) {
    try {
      principal = await createPrincipal(role, googleAccountFields(role, profile));
    } catch (err) {
      // Two sign-ins racing to create the same account: use the one that won.
      if (!isDuplicateKey(err)) throw err;
      principal = await findPrincipalByEmail(role, profile.email, { withPassword: true });
      if (!principal) throw err;
    }
  }

  if (principal.googleId && principal.googleId !== profile.sub) {
    throw new AppError(
      "This email is already linked to a different Google account.",
      409,
      "GOOGLE_ACCOUNT_MISMATCH"
    );
  }
  if (principal.isActive === false) throw accountDisabled();

  if (!principal.isVerified) {
    // Nobody had proven they own this address until now. Drop any password set during the
    // unverified signup, otherwise whoever registered the email first could still log in with it.
    principal.password = undefined;
    principal.authProviders = principal.authProviders.filter((provider) => provider !== "password");
    principal.isVerified = true;
  }
  principal.googleId = profile.sub;
  if (!principal.authProviders.includes("google")) principal.authProviders.push("google");
  if (!principal.avatar && profile.picture) principal.avatar = profile.picture;
  principal.lastLoginAt = new Date();
  await principal.save();

  return issueSession(ctx.app, role, principal, ctx.client);
}

/**
 * Sends a new code. Unknown emails get the same response as known ones; the only signals are
 * a 429 during the resend cooldown and a 502 when the email provider fails.
 */
export async function sendCode(ctx: AuthContext, role: Role, email: string, type: IOTP["type"]) {
  const principal = await findPrincipalByEmail(role, email);
  if (!principal) return;
  if (type === "EMAIL_VERIFICATION" && principal.isVerified) return;

  const sent = await deliverOtp(ctx, principal, type);
  if (!sent) {
    throw new AppError("We couldn't send the email right now. Please try again shortly.", 502, "EMAIL_SEND_FAILED");
  }
}

/** Step 2 of a reset: trades an emailed code for a short-lived, single-use reset token. */
export async function verifyResetCode(ctx: AuthContext, role: Role, email: string, code: string) {
  const principal = await findPrincipalByEmail(role, email);
  if (!principal) throw invalidCode();

  await consumeOtp(principal._id, "PASSWORD_RESET", code);
  return ctx.app.tokens.signReset({ sub: String(principal._id), role, ver: principal.tokenVersion ?? 0 });
}

/** Step 3 of a reset: sets the password and signs the account out everywhere. */
export async function confirmPasswordReset(ctx: AuthContext, role: Role, resetToken: string, password: string) {
  const expired = () =>
    new AppError("This reset request has expired. Please start again.", 401, "RESET_TOKEN_INVALID");

  let claims;
  try {
    claims = ctx.app.tokens.verifyReset(resetToken);
  } catch {
    throw expired();
  }
  if (claims.role !== role) throw expired();

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  // Also bumps tokenVersion, which spends this reset token and kills existing access tokens.
  const updated = await resetPasswordIfVersion(role, claims.sub, claims.ver, passwordHash);
  if (!updated) throw expired();

  await revokeAllRefreshTokens(role, claims.sub, "password_reset", ctx.client.ip);
}

export async function refresh(ctx: AuthContext, refreshToken: string): Promise<SessionTokens> {
  return rotateSession(ctx.app, refreshToken, ctx.client);
}

export async function logout(ctx: AuthContext, refreshToken: string) {
  await revokeSessionByToken(refreshToken, ctx.client);
}

export async function logoutEverywhere(ctx: AuthContext, role: Role, principalId: string) {
  await revokeEverything(role, principalId, "logout_all", ctx.client.ip);
}

export async function getProfile(role: Role, principalId: string) {
  const principal = await findPrincipalById(role, principalId);
  if (!principal) throw new AppError("Account not found", 404, "ACCOUNT_NOT_FOUND");
  return toPublicProfile(role, principal);
}

export type ProfileInput = { name?: string; firstName?: string; lastName?: string; city?: string; country?: string; gym?: string };

/** Owners have one `name`; players have `firstName` and an optional `lastName`. */
export async function updateProfile(role: Role, principalId: string, input: ProfileInput) {
  let fields: ProfileInput;
  if (role === "owner") {
    fields = { name: requireText(input.name, "name") };
  } else {
    fields = {};
    if (input.firstName !== undefined) fields.firstName = requireText(input.firstName, "firstName");
    if (input.lastName !== undefined) fields.lastName = input.lastName.trim();
    // Where they climb: optional; "" clears it.
    for (const key of ["city", "country", "gym"] as const) {
      if (input[key] !== undefined) fields[key] = input[key]!.trim().replace(/\s+/g, " ");
    }
    if (Object.keys(fields).length === 0) throw new AppError("Nothing to update", 400, "VALIDATION_ERROR");
  }

  const updated = await updateNames(role, principalId, fields);
  if (!updated) throw new AppError("Account not found", 404, "ACCOUNT_NOT_FOUND");
  return toPublicProfile(role, updated);
}

/** Emails a code to the signed-in account; it confirms a password change in place of the current password. */
export async function sendPasswordCode(ctx: AuthContext, role: Role, principalId: string) {
  const principal = await findPrincipalById(role, principalId);
  if (!principal) throw new AppError("Account not found", 404, "ACCOUNT_NOT_FOUND");
  const sent = await deliverOtp(ctx, principal, "PASSWORD_RESET");
  if (!sent) {
    throw new AppError("We couldn't send the email right now. Please try again shortly.", 502, "EMAIL_SEND_FAILED");
  }
  return { email: principal.email };
}

export type ChangePasswordInput = { newPassword: string; currentPassword?: string; code?: string };

/**
 * Changes the password of the signed-in account, confirmed by an emailed code or, on accounts that
 * have one, the current password. Every other sign-in is ended,
 * this one stays. Wrong answers are 400s, not 401s, so the apps don't mistake them for an expired session.
 */
export async function changePassword(ctx: AuthContext, user: AuthUser, input: ChangePasswordInput) {
  const principal = await findPrincipalById(user.role, user.id, { withPassword: true });
  if (!principal) throw new AppError("Account not found", 404, "ACCOUNT_NOT_FOUND");

  if (input.code) {
    // An emailed code proves it's the owner of the inbox, with or without a current password.
    await consumeOtp(principal._id, "PASSWORD_RESET", input.code);
  } else if (principal.password) {
    if (!input.currentPassword || !(await bcrypt.compare(input.currentPassword, principal.password))) {
      throw new AppError("Your current password is incorrect.", 400, "INVALID_PASSWORD");
    }
  } else {
    throw new AppError("Enter the code we emailed you.", 400, "OTP_REQUIRED");
  }

  await setPassword(user.role, principal._id, await bcrypt.hash(input.newPassword, BCRYPT_ROUNDS));
  await revokeOtherSessions(user.role, user.id, user.sid, "password_change", ctx.client.ip);
}

export async function getSessions(user: AuthUser) {
  return listSessions(user.role, user.id, user.sid);
}

export async function endSession(ctx: AuthContext, user: AuthUser, sessionId: string) {
  const ended = await revokeOwnSession(user.role, user.id, sessionId, ctx.client.ip);
  if (!ended) throw new AppError("That sign-in wasn't found.", 404, "SESSION_NOT_FOUND");
}
