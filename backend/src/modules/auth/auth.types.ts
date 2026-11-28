export const ROLES = ["owner", "user"] as const;
export type Role = (typeof ROLES)[number];

export const isRole = (value: unknown): value is Role => value === "owner" || value === "user";

/** What route handlers see on `request.user` after authentication. `sid` is the sign-in session. */
export type AuthUser = { id: string; role: Role; sid: string };

// `ver` is the account's tokenVersion when the token was issued. Bumping it on the
// account (password reset, "log out everywhere") invalidates every outstanding token.
// `sid` is the refresh-token family (one per sign-in); revoking it ends this device's session only.
export type AccessClaims = { sub: string; role: Role; ver: number; sid: string; typ: "access" };
export type RefreshClaims = { sub: string; role: Role; fam: string; jti: string; typ: "refresh" };
export type ResetClaims = { sub: string; role: Role; ver: number; typ: "reset" };

export type Verified<T> = T & { iat: number; exp: number };

export type SessionTokens = { accessToken: string; refreshToken: string };
