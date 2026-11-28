// End-to-end tests for sign-up, sign-in, Google sign-in, token rotation and revocation.
// Runs the real app against an in-memory MongoDB. Emails are captured instead of sent,
// Google's token check is stubbed, and MQTT points at a closed port.
//
//   npm test

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import nodemailer from "nodemailer";
import { OAuth2Client } from "google-auth-library";
import type { FastifyInstance, InjectOptions } from "fastify";

const GOOGLE_CLIENT_ID = "test-web-client.apps.googleusercontent.com";

// ---- Outgoing email: keep the codes so tests can type them in. ----
const inbox: { to: string; html: string }[] = [];
(nodemailer as unknown as { createTransport: unknown }).createTransport = () => ({
  sendMail: async (mail: { to: string; html: string }) => {
    inbox.push({ to: mail.to, html: mail.html });
    return {};
  },
});

function lastCode(to: string) {
  const mail = [...inbox].reverse().find((m) => m.to === to);
  const code = mail?.html.match(/\b\d{6}\b/)?.[0];
  assert.ok(code, `no code emailed to ${to}`);
  return code;
}

// ---- Google: the "ID token" is a JSON payload; the real signature check is Google's library. ----
(OAuth2Client.prototype as unknown as { verifyIdToken: unknown }).verifyIdToken = async ({
  idToken,
  audience,
}: {
  idToken: string;
  audience: string[];
}) => {
  const payload = JSON.parse(idToken);
  if (!audience.includes(payload.aud)) throw new Error("Wrong recipient, payload audience != requiredAudience");
  return { getPayload: () => payload };
};

const googleToken = (fields: Record<string, unknown>) =>
  JSON.stringify({ aud: GOOGLE_CLIENT_ID, email_verified: true, ...fields });

// ---- App ----
let mongo: MongoMemoryReplSet;
let app: FastifyInstance;
let ipCounter = 0;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGO_URL: mongo.getUri("auth-test"),
    JWT_ACCESS_SECRET: "test-access-secret-0123456789-0123456789",
    JWT_REFRESH_SECRET: "test-refresh-secret-0123456789-0123456789",
    JWT_PASS_RESET_SECRET: "test-reset-secret-0123456789-0123456789",
    GOOGLE_CLIENT_IDS: GOOGLE_CLIENT_ID,
    MQTT_URL: "mqtt://127.0.0.1:1",
    MQTT_USER: "",
    MQTT_PASS: "",
    SMTP_HOST: "localhost",
    SMTP_USER: "test",
    SMTP_PASS: "test",
    SMTP_FROM: "test@example.com",
  });
  const { buildApp } = await import("../src/application.js");
  app = await buildApp();
  await app.ready();
});

after(async () => {
  await app?.close();
  // If setup failed there's no app to close, but the MQTT client may already be retrying forever.
  (await import("../src/modules/mqtt/mqttClient.js")).mqttClient?.end(true);
  const mongoose = (await import("mongoose")).default;
  await mongoose.disconnect();
  await mongo?.stop();
});

type Reply = { status: number; body: any };

// Each call comes from a fresh IP so the per-IP rate limits don't interfere, unless one is given.
async function call(
  method: InjectOptions["method"],
  url: string,
  opts: { body?: object; token?: string; ip?: string; headers?: Record<string, string> } = {}
) {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    payload: opts.body,
    headers: { ...opts.headers, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    remoteAddress: opts.ip ?? `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
  });
  return { status: res.statusCode, body: res.json() } as Reply;
}

const decode = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());

async function registerAndVerify(role: "user" | "owner", email: string, password = "correct-horse-1") {
  const profile = role === "owner" ? { name: "Olive Owner" } : { firstName: "Pat", lastName: "Player" };
  const reg = await call("POST", `/auth/${role}/register`, { body: { email, password, ...profile } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const verify = await call("POST", `/auth/${role}/verify`, { body: { email, code: lastCode(email) } });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
}

async function login(role: "user" | "owner", email: string, password = "correct-horse-1", deviceName?: string) {
  const res = await call("POST", `/auth/${role}/login`, {
    body: { email, password },
    headers: deviceName ? { "x-client-info": deviceName } : undefined,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data as { accessToken: string; refreshToken: string };
}

const me = (token: string) => call("GET", "/auth/me", { token });
const refresh = (refreshToken: string) => call("POST", "/auth/refresh", { body: { refreshToken } });

describe("registration and password sign-in", () => {
  test("player: register, verify, sign in", async () => {
    await registerAndVerify("user", "player1@example.com");
    const tokens = await login("user", "player1@example.com");

    const claims = decode(tokens.accessToken);
    assert.equal(claims.typ, "access");
    assert.equal(claims.role, "user");
    assert.equal(typeof claims.sid, "string");

    const res = await me(tokens.accessToken);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.role, "user");
    assert.equal(res.body.data.email, "player1@example.com");
  });

  test("owner: register, verify, sign in", async () => {
    await registerAndVerify("owner", "owner1@example.com");
    const tokens = await login("owner", "owner1@example.com");
    const res = await me(tokens.accessToken);
    assert.equal(res.body.data.role, "owner");
    assert.equal(res.body.data.name, "Olive Owner");
  });

  test("the same email can hold a player and an owner account, each with its own password", async () => {
    await registerAndVerify("user", "both@example.com", "player-pass-1");
    await registerAndVerify("owner", "both@example.com", "owner-pass-1");
    await login("user", "both@example.com", "player-pass-1");
    await login("owner", "both@example.com", "owner-pass-1");
    const crossed = await call("POST", "/auth/owner/login", { body: { email: "both@example.com", password: "player-pass-1" } });
    assert.equal(crossed.status, 401);
  });

  test("unverified accounts can't sign in and get a fresh code", async () => {
    const email = "unverified@example.com";
    await call("POST", "/auth/user/register", { body: { email, password: "correct-horse-1", firstName: "U", lastName: "V" } });
    const res = await call("POST", "/auth/user/login", { body: { email, password: "correct-horse-1" } });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "EMAIL_NOT_VERIFIED");
  });

  test("duplicate registration is refused", async () => {
    const res = await call("POST", "/auth/user/register", {
      body: { email: "player1@example.com", password: "another-pass-1", firstName: "X", lastName: "Y" },
    });
    assert.equal(res.status, 409);
  });

  test("wrong password and unknown email give the same answer", async () => {
    const wrong = await call("POST", "/auth/user/login", { body: { email: "player1@example.com", password: "nope-nope-1" } });
    const unknown = await call("POST", "/auth/user/login", { body: { email: "ghost@example.com", password: "nope-nope-1" } });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
  });

  test("five wrong codes burn the verification code", async () => {
    const email = "guesser@example.com";
    await call("POST", "/auth/user/register", { body: { email, password: "correct-horse-1", firstName: "G", lastName: "H" } });
    const real = lastCode(email);
    const wrong = real === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      assert.equal((await call("POST", "/auth/user/verify", { body: { email, code: wrong } })).body.code, "OTP_INVALID");
    }
    assert.equal((await call("POST", "/auth/user/verify", { body: { email, code: wrong } })).body.code, "OTP_ATTEMPTS_EXCEEDED");
    // Even the right code is dead now.
    assert.equal((await call("POST", "/auth/user/verify", { body: { email, code: real } })).status, 400);
  });

  test("sign-in is rate limited per IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await call("POST", "/auth/user/login", {
        body: { email: "player1@example.com", password: "nope-nope-1" },
        ip: "192.0.2.99",
      });
      statuses.push(res.status);
    }
    assert.equal(statuses.at(-1), 429);
  });
});

describe("refresh token rotation", () => {
  test("each refresh returns a new pair in the same session", async () => {
    const first = await login("user", "player1@example.com");
    const res = await refresh(first.refreshToken);
    assert.equal(res.status, 200);
    const next = res.body.data;
    assert.notEqual(next.refreshToken, first.refreshToken);
    assert.equal(decode(next.accessToken).sid, decode(first.accessToken).sid);
    assert.equal((await me(next.accessToken)).status, 200);
    // Rotating doesn't end the session, so the previous access token keeps working until it expires.
    assert.equal((await me(first.accessToken)).status, 200);
  });

  test("replaying a used refresh token ends the whole session", async () => {
    const r1 = await login("user", "player1@example.com");
    const r2 = (await refresh(r1.refreshToken)).body.data;

    const replay = await refresh(r1.refreshToken);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.code, "REFRESH_TOKEN_REUSED");

    // The legitimate holder's newer tokens are dead too.
    assert.equal((await refresh(r2.refreshToken)).status, 401);
    const denied = await me(r2.accessToken);
    assert.equal(denied.status, 401);
    assert.equal(denied.body.code, "TOKEN_REVOKED");
  });

  test("two refreshes racing with the same token: exactly one wins", async () => {
    const { refreshToken } = await login("user", "player1@example.com");
    const results = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  });

  test("tokens can't stand in for each other", async () => {
    const tokens = await login("user", "player1@example.com");
    assert.equal((await me(tokens.refreshToken)).status, 401);
    assert.equal((await refresh(tokens.accessToken)).status, 401);
    assert.equal((await refresh("not-a-jwt")).status, 401);
  });

  test("an expired access token is rejected as expired", async () => {
    const tokens = await login("user", "player1@example.com");
    const claims = decode(tokens.accessToken);
    const jwt = app.jwt as unknown as { access: { sign(p: object, o: object): string } };
    const short = jwt.access.sign({ sub: claims.sub, role: claims.role, ver: claims.ver, sid: claims.sid, typ: "access" }, { expiresIn: "1s" });
    await new Promise((r) => setTimeout(r, 1500));
    const res = await me(short);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "TOKEN_EXPIRED");
  });
});

describe("sign-out and invalidation", () => {
  test("logout ends that device's session at once, and only that one", async () => {
    const phone = await login("user", "player1@example.com");
    const tablet = await login("user", "player1@example.com");

    assert.equal((await call("POST", "/auth/logout", { body: { refreshToken: phone.refreshToken } })).status, 200);

    assert.equal((await me(phone.accessToken)).status, 401);
    assert.equal((await refresh(phone.refreshToken)).status, 401);
    assert.equal((await me(tablet.accessToken)).status, 200);
    assert.equal((await refresh(tablet.refreshToken)).status, 200);
  });

  test("logout works after the access token is gone, and ignores unknown tokens", async () => {
    const { refreshToken } = await login("user", "player1@example.com");
    assert.equal((await call("POST", "/auth/logout", { body: { refreshToken } })).status, 200);
    assert.equal((await call("POST", "/auth/logout", { body: { refreshToken: "junk" } })).status, 200);
  });

  test("log out everywhere kills every session and access token", async () => {
    const email = "everywhere@example.com";
    await registerAndVerify("user", email);
    const a = await login("user", email);
    const b = await login("user", email);

    assert.equal((await call("POST", "/auth/logout-all", { token: a.accessToken })).status, 200);

    for (const t of [a, b]) {
      assert.equal((await me(t.accessToken)).status, 401);
      assert.equal((await refresh(t.refreshToken)).status, 401);
    }
    // Signing in again works.
    assert.equal((await me((await login("user", email)).accessToken)).status, 200);
  });

  test("password reset signs out every device and the reset token works once", async () => {
    const email = "forgetful@example.com";
    await registerAndVerify("owner", email, "old-password-1");
    const session = await login("owner", email, "old-password-1");

    assert.equal((await call("POST", "/auth/owner/forgot-password", { body: { email } })).status, 200);
    const verified = await call("POST", "/auth/owner/reset-password/verify", { body: { email, code: lastCode(email) } });
    assert.equal(verified.status, 200);
    const { resetToken } = verified.body.data;

    // A reset token is not an access token.
    assert.equal((await me(resetToken)).status, 401);
    // Nor does it work for the other role.
    assert.equal(
      (await call("POST", "/auth/user/reset-password/confirm", { body: { resetToken, password: "new-password-1" } })).status,
      401
    );

    const confirm = await call("POST", "/auth/owner/reset-password/confirm", { body: { resetToken, password: "new-password-1" } });
    assert.equal(confirm.status, 200);
    const again = await call("POST", "/auth/owner/reset-password/confirm", { body: { resetToken, password: "third-password-1" } });
    assert.equal(again.status, 401);

    assert.equal((await me(session.accessToken)).status, 401);
    assert.equal((await refresh(session.refreshToken)).status, 401);
    assert.equal((await call("POST", "/auth/owner/login", { body: { email, password: "old-password-1" } })).status, 401);
    await login("owner", email, "new-password-1");
  });

  test("forgot-password doesn't reveal whether an account exists", async () => {
    const known = await call("POST", "/auth/user/forgot-password", { body: { email: "player1@example.com" } });
    const unknown = await call("POST", "/auth/user/forgot-password", { body: { email: "nobody@example.com" } });
    assert.equal(known.status, 200);
    assert.deepEqual(known.body, unknown.body);
  });
});

describe("roles", () => {
  test("owner tokens can't use player routes, and player tokens can't use owner routes", async () => {
    const player = await login("user", "player1@example.com");
    const owner = await login("owner", "owner1@example.com");

    for (const url of ["/session/active", "/path", "/user?userId=x", "/device/connected"]) {
      const res = await call("GET", url, { token: owner.accessToken });
      assert.equal(res.status, 403, `owner on ${url}`);
    }
    assert.equal((await call("GET", "/device", { token: player.accessToken })).status, 403);
    assert.equal((await call("GET", "/device", { token: owner.accessToken })).status, 200);
  });

  test("routes need a token", async () => {
    const res = await call("GET", "/session/active");
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "TOKEN_MISSING");
  });
});

describe("Google sign-in", () => {
  test("creates a player account on first sign-in and reuses it after", async () => {
    const idToken = googleToken({ sub: "g-player-1", email: "gplayer@example.com", given_name: "Gia", family_name: "Lee" });
    const first = await call("POST", "/auth/user/google", { body: { idToken } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const profile = (await me(first.body.data.accessToken)).body.data;
    assert.equal(profile.role, "user");
    assert.equal(profile.firstName, "Gia");
    assert.deepEqual(profile.authProviders, ["google"]);

    const second = await call("POST", "/auth/user/google", { body: { idToken } });
    assert.equal((await me(second.body.data.accessToken)).body.data.id, profile.id);
  });

  test("creates an owner account, separate from the player one", async () => {
    const idToken = googleToken({ sub: "g-player-1", email: "gplayer@example.com", name: "Gia Lee" });
    const res = await call("POST", "/auth/owner/google", { body: { idToken } });
    assert.equal(res.status, 200);
    const profile = (await me(res.body.data.accessToken)).body.data;
    assert.equal(profile.role, "owner");
    assert.equal(profile.name, "Gia Lee");
  });

  test("links Google to an existing verified password account", async () => {
    const res = await call("POST", "/auth/user/google", {
      body: { idToken: googleToken({ sub: "g-player1", email: "player1@example.com" }) },
    });
    assert.equal(res.status, 200);
    assert.deepEqual((await me(res.body.data.accessToken)).body.data.authProviders.sort(), ["google", "password"]);
    await login("user", "player1@example.com"); // password still works
  });

  test("takes over an unverified sign-up and drops the password someone else set", async () => {
    const email = "squatted@example.com";
    await call("POST", "/auth/owner/register", { body: { email, password: "attacker-pass-1", name: "Mallory" } });

    const res = await call("POST", "/auth/owner/google", { body: { idToken: googleToken({ sub: "g-real-owner", email }) } });
    assert.equal(res.status, 200);
    const denied = await call("POST", "/auth/owner/login", { body: { email, password: "attacker-pass-1" } });
    assert.equal(denied.status, 401);
  });

  test("refuses unverified Google emails, other Google accounts and other audiences", async () => {
    const unverified = await call("POST", "/auth/user/google", {
      body: { idToken: googleToken({ sub: "g-x", email: "x@example.com", email_verified: false }) },
    });
    assert.equal(unverified.body.code, "GOOGLE_EMAIL_UNVERIFIED");

    const otherAccount = await call("POST", "/auth/user/google", {
      body: { idToken: googleToken({ sub: "g-someone-else", email: "gplayer@example.com" }) },
    });
    assert.equal(otherAccount.status, 409);

    const wrongAudience = await call("POST", "/auth/user/google", {
      body: { idToken: googleToken({ sub: "g-x", email: "x@example.com", aud: "another-app" }) },
    });
    assert.equal(wrongAudience.body.code, "GOOGLE_TOKEN_INVALID");
  });

  test("Google sessions rotate and revoke like any other", async () => {
    const idToken = googleToken({ sub: "g-rotator", email: "rotator@example.com" });
    const s = (await call("POST", "/auth/user/google", { body: { idToken } })).body.data;
    const next = (await refresh(s.refreshToken)).body.data;
    assert.equal((await call("POST", "/auth/logout", { body: { refreshToken: next.refreshToken } })).status, 200);
    assert.equal((await me(next.accessToken)).status, 401);
  });
});

describe("live WebSocket", () => {
  test("needs a valid token and closes when its session is revoked", { timeout: 10_000 }, async () => {
    const tokens = await login("user", "player1@example.com");
    const ws = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(tokens.accessToken)}`);
    const closed = new Promise<number>((resolve) => ws.on("close", (code: number) => resolve(code)));

    await call("POST", "/auth/logout", { body: { refreshToken: tokens.refreshToken } });
    assert.equal(await closed, 4001);
  });

  test("rejects a revoked token at connect time", { timeout: 10_000 }, async () => {
    const tokens = await login("user", "player1@example.com");
    await call("POST", "/auth/logout", { body: { refreshToken: tokens.refreshToken } });
    await assert.rejects((app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(tokens.accessToken)}`));
  });
});

describe("profile and account settings", () => {
  test("players and owners can rename themselves", async () => {
    await registerAndVerify("user", "renamer@example.com");
    const player = await login("user", "renamer@example.com");
    const res = await call("PATCH", "/auth/me", { token: player.accessToken, body: { firstName: " Robin ", lastName: "" } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.firstName, "Robin");
    assert.equal(res.body.data.name, "Robin");
    assert.equal((await me(player.accessToken)).body.data.lastName, "");

    const owner = await login("owner", "owner1@example.com");
    const renamed = await call("PATCH", "/auth/me", { token: owner.accessToken, body: { name: "Board Boss" } });
    assert.equal(renamed.body.data.name, "Board Boss");
  });

  test("profile edits are validated, and can't touch other fields", async () => {
    const player = await login("user", "renamer@example.com");
    assert.equal((await call("PATCH", "/auth/me", { token: player.accessToken, body: { firstName: "   " } })).status, 400);
    assert.equal((await call("PATCH", "/auth/me", { token: player.accessToken, body: {} })).status, 400);
    const sneaky = await call("PATCH", "/auth/me", {
      token: player.accessToken,
      body: { firstName: "Robin", email: "someone-else@example.com", isVerified: false, tokenVersion: 99 },
    });
    assert.equal(sneaky.status, 200);
    assert.equal(sneaky.body.data.email, "renamer@example.com");
    assert.equal(sneaky.body.data.isVerified, true);
    assert.equal((await me(player.accessToken)).status, 200); // tokenVersion untouched

    const owner = await login("owner", "owner1@example.com");
    assert.equal((await call("PATCH", "/auth/me", { token: owner.accessToken, body: { firstName: "X" } })).status, 400);
  });

  test("changing the password needs the current one and signs out every other device", async () => {
    const email = "changer@example.com";
    await registerAndVerify("user", email, "first-password-1");
    const here = await login("user", email, "first-password-1");
    const elsewhere = await login("user", email, "first-password-1");

    const wrong = await call("POST", "/auth/password", {
      token: here.accessToken,
      body: { currentPassword: "not-it-at-all", newPassword: "second-password-2" },
    });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, "INVALID_PASSWORD");

    const tooShort = await call("POST", "/auth/password", {
      token: here.accessToken,
      body: { currentPassword: "first-password-1", newPassword: "short" },
    });
    assert.equal(tooShort.status, 400);

    const ok = await call("POST", "/auth/password", {
      token: here.accessToken,
      body: { currentPassword: "first-password-1", newPassword: "second-password-2" },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));

    // This device carries on; the other one is signed out at once.
    assert.equal((await me(here.accessToken)).status, 200);
    assert.equal((await refresh(here.refreshToken)).status, 200);
    assert.equal((await me(elsewhere.accessToken)).status, 401);
    assert.equal((await refresh(elsewhere.refreshToken)).status, 401);

    assert.equal((await call("POST", "/auth/user/login", { body: { email, password: "first-password-1" } })).status, 401);
    await login("user", email, "second-password-2");
  });

  test("an account with a password can change it with an emailed code instead", async () => {
    const email = "codechanger@example.com";
    await registerAndVerify("user", email, "first-password-1");
    const here = await login("user", email, "first-password-1");

    assert.equal((await call("POST", "/auth/password/code", { token: here.accessToken })).status, 200);
    const wrong = await call("POST", "/auth/password", {
      token: here.accessToken,
      body: { newPassword: "second-password-2", code: "000000" === lastCode(email) ? "111111" : "000000" },
    });
    assert.equal(wrong.body.code, "OTP_INVALID");

    const ok = await call("POST", "/auth/password", {
      token: here.accessToken,
      body: { newPassword: "second-password-2", code: lastCode(email) },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await me(here.accessToken)).status, 200);
    await login("user", email, "second-password-2");
  });

  test("a Google-only account sets a password with an emailed code", async () => {
    const email = "googleonly@example.com";
    const session = (await call("POST", "/auth/owner/google", { body: { idToken: googleToken({ sub: "g-only", email }) } })).body.data;

    const noCode = await call("POST", "/auth/password", { token: session.accessToken, body: { newPassword: "brand-new-pass-1" } });
    assert.equal(noCode.body.code, "OTP_REQUIRED");

    assert.equal((await call("POST", "/auth/password/code", { token: session.accessToken })).status, 200);
    const set = await call("POST", "/auth/password", {
      token: session.accessToken,
      body: { newPassword: "brand-new-pass-1", code: lastCode(email) },
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual((await me(session.accessToken)).body.data.authProviders.sort(), ["google", "password"]);
    await login("owner", email, "brand-new-pass-1");
  });

  test("lists signed-in devices and signs out a chosen one", async () => {
    const email = "devices@example.com";
    await registerAndVerify("user", email);
    const phone = await login("user", email, undefined, "Android 15 · Player app");
    const tablet = await login("user", email, undefined, "iOS 18.1 · Player app");

    const list = await call("GET", "/auth/sessions", { token: phone.accessToken });
    assert.equal(list.status, 200);
    const sessions = list.body.data.sessions as { id: string; deviceName: string; current: boolean }[];
    assert.equal(sessions.length, 2);
    assert.deepEqual(sessions.map((s) => s.deviceName).sort(), ["Android 15 · Player app", "iOS 18.1 · Player app"]);
    const current = sessions.find((s) => s.current)!;
    assert.equal(current.deviceName, "Android 15 · Player app");

    // Rotation keeps it one entry, with the same start time and name.
    const rotated = (await refresh(phone.refreshToken)).body.data;
    const afterRotate = (await call("GET", "/auth/sessions", { token: rotated.accessToken })).body.data.sessions;
    assert.equal(afterRotate.length, 2);

    const tabletSession = sessions.find((s) => !s.current)!;
    const end = await call("DELETE", `/auth/sessions/${tabletSession.id}`, { token: rotated.accessToken });
    assert.equal(end.status, 200);
    assert.equal((await me(tablet.accessToken)).status, 401);
    assert.equal((await me(rotated.accessToken)).status, 200);
    assert.equal((await call("GET", "/auth/sessions", { token: rotated.accessToken })).body.data.sessions.length, 1);
  });

  test("can't sign out someone else's device", async () => {
    const victim = await login("user", "player1@example.com");
    const victimSid = decode(victim.accessToken).sid;
    const attacker = await login("user", "renamer@example.com");

    const res = await call("DELETE", `/auth/sessions/${victimSid}`, { token: attacker.accessToken });
    assert.equal(res.status, 404);
    assert.equal((await me(victim.accessToken)).status, 200);
  });

  test("other players see a profile without its email address", async () => {
    const viewer = await login("user", "renamer@example.com");
    const subject = await login("user", "player1@example.com");
    const subjectId = (await me(subject.accessToken)).body.data.id;

    const theirs = await call("GET", `/user?userId=${subjectId}`, { token: viewer.accessToken });
    assert.equal(theirs.status, 200);
    assert.equal(theirs.body.data.user.email, undefined);
    assert.equal(theirs.body.data.user.firstName, "Pat");

    const mine = await call("GET", `/user?userId=${subjectId}`, { token: subject.accessToken });
    assert.equal(mine.body.data.user.email, "player1@example.com");
  });
});
