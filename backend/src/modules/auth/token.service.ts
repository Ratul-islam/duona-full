import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Types } from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { sha256 } from "../../utils/util.js";
import { wsDisconnectSession, wsDisconnectUser } from "../ws/ws.hub.js";
import { RefreshToken, type RevokeReason } from "./refreshToken.model.js";
import { bumpTokenVersion, findPrincipalById, type Principal } from "./principal.service.js";
import type { Role, SessionTokens } from "./auth.types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export type ClientInfo = { ip: string; userAgent?: string; deviceName?: string };

// Printable characters only; it's displayed back to the user.
function cleanHeader(value: string | string[] | undefined, max: number) {
  const text = (Array.isArray(value) ? value[0] : value)?.replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, "").trim();
  return text ? text.slice(0, max) : undefined;
}

export const clientInfo = (request: FastifyRequest): ClientInfo => ({
  ip: request.ip,
  userAgent: cleanHeader(request.headers["user-agent"], 256),
  deviceName: cleanHeader(request.headers["x-client-info"], 80),
});

const sessionExpired = (code: string) =>
  new AppError("Your session has expired. Please sign in again.", 401, code);

async function mintRefreshToken(
  app: FastifyInstance,
  role: Role,
  principalId: string,
  familyId: string,
  client: ClientInfo,
  session: { startedAt: Date; deviceName?: string }
) {
  // jti makes every token unique, even two issued to the same account in the same second.
  const token = app.tokens.signRefresh({ sub: principalId, role, fam: familyId, jti: crypto.randomUUID() });
  const tokenHash = sha256(token);

  await RefreshToken.create({
    principalId,
    role,
    familyId,
    tokenHash,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
    createdByIp: client.ip,
    userAgent: client.userAgent,
    deviceName: client.deviceName ?? session.deviceName,
    sessionStartedAt: session.startedAt,
  });

  return { token, tokenHash };
}

/** Starts a new signed-in session (a new refresh-token family) for an account. */
export async function issueSession(
  app: FastifyInstance,
  role: Role,
  principal: Pick<Principal, "_id" | "tokenVersion">,
  client: ClientInfo
): Promise<SessionTokens> {
  const principalId = String(principal._id);
  const familyId = crypto.randomUUID();
  const { token: refreshToken } = await mintRefreshToken(app, role, principalId, familyId, client, {
    startedAt: new Date(),
  });
  const accessToken = app.tokens.signAccess({ sub: principalId, role, ver: principal.tokenVersion ?? 0, sid: familyId });
  return { accessToken, refreshToken };
}

/**
 * Exchanges a refresh token for a new access + refresh pair. Each refresh token works once:
 * presenting one that was already exchanged means a copy exists somewhere else, so the
 * whole family is revoked and every device on that sign-in has to log in again.
 */
export async function rotateSession(
  app: FastifyInstance,
  presentedToken: string,
  client: ClientInfo
): Promise<SessionTokens> {
  let claims;
  try {
    claims = app.tokens.verifyRefresh(presentedToken);
  } catch {
    throw sessionExpired("REFRESH_TOKEN_INVALID");
  }

  const tokenHash = sha256(presentedToken);

  // Claim the token atomically so two concurrent exchanges can't both succeed.
  const claimed = await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: "rotated", revokedByIp: client.ip } },
    { new: true }
  );

  if (!claimed) {
    const known = await RefreshToken.findOne({ tokenHash }).lean();
    if (known?.revokedReason === "rotated") {
      await revokeFamily(known.familyId, "reuse_detected", client.ip);
      app.log.warn(
        { principalId: String(known.principalId), role: known.role, ip: client.ip },
        "Refresh token reuse detected; session family revoked"
      );
      throw sessionExpired("REFRESH_TOKEN_REUSED");
    }
    throw sessionExpired("REFRESH_TOKEN_REVOKED");
  }

  if (
    String(claimed.principalId) !== claims.sub ||
    claimed.role !== claims.role ||
    claimed.familyId !== claims.fam
  ) {
    await revokeFamily(claimed.familyId, "reuse_detected", client.ip);
    throw sessionExpired("REFRESH_TOKEN_INVALID");
  }

  const principal = await findPrincipalById(claims.role, claims.sub);
  if (!principal || principal.isActive === false) {
    await revokeFamily(claimed.familyId, "account_unavailable", client.ip);
    throw sessionExpired("REFRESH_TOKEN_REVOKED");
  }

  const accessToken = app.tokens.signAccess({
    sub: claims.sub,
    role: claims.role,
    ver: principal.tokenVersion ?? 0,
    sid: claimed.familyId,
  });
  const next = await mintRefreshToken(app, claims.role, claims.sub, claimed.familyId, client, {
    startedAt: claimed.sessionStartedAt ?? claimed.get("createdAt"),
    deviceName: claimed.deviceName ?? undefined,
  });
  await RefreshToken.updateOne({ _id: claimed._id }, { $set: { replacedByTokenHash: next.tokenHash } });

  return { accessToken, refreshToken: next.token };
}

export async function revokeFamily(familyId: string, reason: RevokeReason, ip: string) {
  await RefreshToken.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason, revokedByIp: ip } }
  );
  wsDisconnectSession(familyId);
}

/**
 * True while the sign-in behind an access token still has a live refresh token. Rotation
 * keeps the family alive; logout, reuse detection and password resets end it, and with it
 * every access token that carries its `sid`.
 */
export async function isSessionActive(familyId: string) {
  return !!(await RefreshToken.exists({ familyId, revokedAt: null, expiresAt: { $gt: new Date() } }));
}

/**
 * Logs out the device holding this refresh token. Keyed on the refresh token alone so it
 * works even when the access token has already expired. Unknown tokens are ignored.
 */
export async function revokeSessionByToken(presentedToken: string, client: ClientInfo) {
  const record = await RefreshToken.findOne({ tokenHash: sha256(presentedToken) }).lean();
  if (record) await revokeFamily(record.familyId, "logout", client.ip);
}

/** Revokes every refresh token of an account and closes its live sockets. */
export async function revokeAllRefreshTokens(
  role: Role,
  principalId: Types.ObjectId | string,
  reason: RevokeReason,
  ip: string
) {
  await RefreshToken.updateMany(
    { principalId, role, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason, revokedByIp: ip } }
  );
  wsDisconnectUser(String(principalId));
}

/** "Log out everywhere": also invalidates access tokens that haven't expired yet. */
export async function revokeEverything(
  role: Role,
  principalId: Types.ObjectId | string,
  reason: RevokeReason,
  ip: string
) {
  await bumpTokenVersion(role, principalId);
  await revokeAllRefreshTokens(role, principalId, reason, ip);
}

export type SignedInSession = {
  id: string;
  deviceName?: string;
  userAgent?: string;
  ip?: string;
  startedAt: Date;
  lastActiveAt: Date;
  current: boolean;
};

/** The account's live sign-ins, most recently active first. Each family has one unrevoked token. */
export async function listSessions(role: Role, principalId: string, currentFamilyId: string): Promise<SignedInSession[]> {
  const live = await RefreshToken.find({ principalId, role, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .lean<
      {
        familyId: string;
        deviceName?: string;
        userAgent?: string;
        createdByIp?: string;
        sessionStartedAt?: Date;
        createdAt: Date;
      }[]
    >();

  return live.map((token) => ({
    id: token.familyId,
    deviceName: token.deviceName,
    userAgent: token.userAgent,
    ip: token.createdByIp,
    startedAt: token.sessionStartedAt ?? token.createdAt,
    // Tokens rotate every few minutes while the app is in use, so the newest one dates the last activity.
    lastActiveAt: token.createdAt,
    current: token.familyId === currentFamilyId,
  }));
}

/** Signs out one of the account's own sign-ins. Returns false if it isn't theirs (or doesn't exist). */
export async function revokeOwnSession(role: Role, principalId: string, familyId: string, ip: string) {
  const owned = await RefreshToken.exists({ familyId, principalId, role });
  if (!owned) return false;
  await revokeFamily(familyId, "remote_logout", ip);
  return true;
}

/** Ends every sign-in except `keepFamilyId`, e.g. after a password change on this device. */
export async function revokeOtherSessions(
  role: Role,
  principalId: string,
  keepFamilyId: string,
  reason: RevokeReason,
  ip: string
) {
  const others: string[] = await RefreshToken.distinct("familyId", {
    principalId,
    role,
    revokedAt: null,
    familyId: { $ne: keepFamilyId },
  });
  for (const familyId of others) await revokeFamily(familyId, reason, ip);
}
