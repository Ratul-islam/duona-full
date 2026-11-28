import fp from "fastify-plugin";
import fastifyJwt from "@fastify/jwt";
import type { FastifyRequest, onRequestAsyncHookHandler } from "fastify";
import { env } from "../config/env.js";
import { sendError } from "../utils/responses.js";
import { findAuthState } from "../modules/auth/principal.service.js";
import { isSessionActive } from "../modules/auth/token.service.js";
import {
  isRole,
  type AccessClaims,
  type AuthUser,
  type RefreshClaims,
  type ResetClaims,
  type Role,
  type Verified,
} from "../modules/auth/auth.types.js";

export type AuthOptions = {
  /** Restrict the route to these roles. Omit to allow any signed-in account. */
  roles?: Role[];
  /** Also accept the token as `?token=`. Only for WebSocket upgrades, which can't always set headers. */
  allowQueryToken?: boolean;
};

export type TokenService = {
  signAccess(claims: Omit<AccessClaims, "typ">): string;
  verifyAccess(token: string): Verified<AccessClaims>;
  signRefresh(claims: Omit<RefreshClaims, "typ">): string;
  verifyRefresh(token: string): Verified<RefreshClaims>;
  signReset(claims: Omit<ResetClaims, "typ">): string;
  verifyReset(token: string): Verified<ResetClaims>;
};

declare module "fastify" {
  interface FastifyInstance {
    /** Builds an onRequest hook that requires a valid access token (and optionally a role). Runs before body parsing. */
    auth(options?: AuthOptions): onRequestAsyncHookHandler;
    tokens: TokenService;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    user: AuthUser;
  }
}

type JwtNamespace = { sign(payload: object): string; verify(token: string): any };

const RESET_TOKEN_TTL = "15m";

class InvalidClaimsError extends Error {
  code = "INVALID_CLAIMS";
}

// Each kind of token has its own secret *and* a `typ` claim, so one can never pass as another.
function checkClaims<T extends { sub: string; role: Role; typ: string }>(claims: any, typ: T["typ"]): Verified<T> {
  if (claims?.typ !== typ || typeof claims.sub !== "string" || !isRole(claims.role)) {
    throw new InvalidClaimsError(`Not a valid ${typ} token`);
  }
  return claims;
}

function readToken(request: FastifyRequest, allowQueryToken: boolean) {
  const header = request.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) return header.slice(7).trim() || null;

  if (allowQueryToken) {
    const queryToken = (request.query as { token?: unknown } | undefined)?.token;
    if (typeof queryToken === "string" && queryToken) return queryToken;
  }
  return null;
}

export default fp(async (app) => {
  await app.register(fastifyJwt, {
    secret: env.JWT_ACCESS_SECRET,
    namespace: "access",
    sign: { expiresIn: env.ACCESS_TOKEN_TTL },
  });
  await app.register(fastifyJwt, {
    secret: env.JWT_REFRESH_SECRET,
    namespace: "refresh",
    sign: { expiresIn: `${env.REFRESH_TOKEN_TTL_DAYS}d` },
  });
  await app.register(fastifyJwt, {
    secret: env.JWT_PASS_RESET_SECRET,
    namespace: "reset",
    sign: { expiresIn: RESET_TOKEN_TTL },
  });

  const jwt = app.jwt as unknown as Record<"access" | "refresh" | "reset", JwtNamespace>;

  const tokens: TokenService = {
    signAccess: (claims) => jwt.access.sign({ ...claims, typ: "access" }),
    verifyAccess: (token) => {
      const claims = checkClaims<AccessClaims>(jwt.access.verify(token), "access");
      if (typeof claims.ver !== "number" || typeof claims.sid !== "string") {
        throw new InvalidClaimsError("Not a valid access token");
      }
      return claims;
    },
    signRefresh: (claims) => jwt.refresh.sign({ ...claims, typ: "refresh" }),
    verifyRefresh: (token) => checkClaims<RefreshClaims>(jwt.refresh.verify(token), "refresh"),
    signReset: (claims) => jwt.reset.sign({ ...claims, typ: "reset" }),
    verifyReset: (token) => {
      const claims = checkClaims<ResetClaims>(jwt.reset.verify(token), "reset");
      if (typeof claims.ver !== "number") throw new InvalidClaimsError("Not a valid reset token");
      return claims;
    },
  };
  app.decorate("tokens", tokens);

  app.decorate("auth", (options: AuthOptions = {}) => {
    const handler: onRequestAsyncHookHandler = async (request, reply) => {
      const token = readToken(request, options.allowQueryToken === true);
      if (!token) {
        return sendError(reply, { statusCode: 401, code: "TOKEN_MISSING", message: "Please sign in to continue." });
      }

      let claims: Verified<AccessClaims>;
      try {
        claims = tokens.verifyAccess(token);
      } catch (err) {
        const expired = (err as { code?: string })?.code === "FAST_JWT_EXPIRED";
        return sendError(reply, {
          statusCode: 401,
          code: expired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
          message: expired ? "Your session has expired." : "Invalid access token.",
        });
      }

      // Two cheap indexed lookups that make revocation take effect immediately instead of at expiry:
      // the account's tokenVersion (password reset, "log out everywhere") and this sign-in (logout, reuse).
      const [state, sessionActive] = await Promise.all([
        findAuthState(claims.role, claims.sub),
        isSessionActive(claims.sid),
      ]);
      if (!state || state.tokenVersion !== claims.ver || !sessionActive) {
        return sendError(reply, {
          statusCode: 401,
          code: "TOKEN_REVOKED",
          message: "Your session has ended. Please sign in again.",
        });
      }
      if (state.isActive === false) {
        return sendError(reply, { statusCode: 403, code: "ACCOUNT_DISABLED", message: "This account has been disabled." });
      }
      if (options.roles && !options.roles.includes(claims.role)) {
        return sendError(reply, { statusCode: 403, code: "FORBIDDEN", message: "You don't have access to this." });
      }

      request.user = { id: claims.sub, role: claims.role, sid: claims.sid };
    };
    return handler;
  });
});
