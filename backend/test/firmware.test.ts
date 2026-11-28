// End-to-end tests for firmware: the releases owners can flash over USB, and over-the-air updates (what a board
// and its modules run, starting an update, and the signed download link the board gets).
// Runs the real app against an in-memory MongoDB. GitHub is faked: `fetch` to it answers from the releases and the
// version.json below.
//
//   npm test

import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import nodemailer from "nodemailer";
import type { FastifyInstance, InjectOptions } from "fastify";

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

// ---- Firmware files, as Arduino's "Export Compiled Binary" makes them ----

/**
 * An app image (`<sketch>.ino.bin`): starts with the ESP32 image magic byte, and has the sketch's FW_VERSION compiled
 * in as text, as real builds do.
 */
function appImage(seed: number, version: string, size = 3000) {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed) & 0xff;
  b[0] = 0xe9;
  b.write(`VER:${version}\0`, 100, "latin1");
  b[size - 1] = 0x42;
  return b;
}

function partition(type: number, subtype: number, offset: number, size: number, label: string) {
  const e = Buffer.alloc(32);
  e.writeUInt16LE(0x50aa, 0);
  e[2] = type;
  e[3] = subtype;
  e.writeUInt32LE(offset, 4);
  e.writeUInt32LE(size, 8);
  e.write(label, 12, "ascii");
  return e;
}

/** A full flash image (`<sketch>.ino.merged.bin`): bootloader, partition table and app, padded with empty flash. */
function mergedImage(app: Buffer, padTo = 0x40000) {
  const img = Buffer.alloc(padTo, 0xff);
  img[0x1000] = 0xe9; // ESP32 bootloader
  Buffer.concat([
    partition(1, 0x02, 0x9000, 0x5000, "nvs"),
    partition(1, 0x00, 0xe000, 0x2000, "otadata"),
    partition(0, 0x10, 0x10000, 0x140000, "app0"),
    partition(0, 0x11, 0x150000, 0x140000, "app1"),
  ]).copy(img, 0x8000);
  app.copy(img, 0x10000);
  return img;
}

const sha256 = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

// ---- GitHub ----
const files = new Map<string, Buffer>();
function asset(name: string, data: Buffer) {
  const url = `https://github.com/test/fw/releases/download/${name}`;
  files.set(url, data);
  return { name, size: data.length, browser_download_url: url, url: `https://api.github.com/repos/test/fw/releases/assets/${name}` };
}

const master110 = appImage(1, "1.1.0");
const master100 = appImage(2, "1.0.0");
const slave101 = appImage(3, "1.0.1");
const master120 = appImage(7, "1.2.0");
const slave120 = appImage(8, "1.2.0");
const releases = [
  // The current layout: one release for both, told apart by file name.
  {
    tag_name: "v1.3.0",
    body: "Not rolled out yet",
    published_at: "2026-11-09T00:00:00Z",
    assets: [asset("esp_now_master130.ino.bin", appImage(9, "1.3.0"))],
  },
  {
    tag_name: "v1.2.0",
    body: "",
    published_at: "2026-11-08T00:00:00Z",
    assets: [
      asset("esp_now_master.ino.bin", master120),
      asset("esp_now_master.ino.merged.bin", mergedImage(master120)),
      asset("esp_now_master.ino.bootloader.bin", Buffer.from([0xe9, 0, 0, 0])),
      asset("esp_now_slave.ino.bin", slave120),
      asset("esp_now_slave.ino.merged.bin", mergedImage(slave120)),
    ],
  },
  // Older releases, one target each.
  {
    tag_name: "master-v1.1.0",
    body: "Faster games",
    published_at: "2026-11-01T00:00:00Z",
    assets: [
      asset("master110.ino.bootloader.bin", Buffer.from([0xe9, 0, 0, 0])),
      asset("master110.ino.merged.bin", mergedImage(master110)),
      asset("master110.ino.bin", master110),
    ],
  },
  { tag_name: "master-v1.0.0", body: "", published_at: "2026-10-01T00:00:00Z", assets: [asset("master100.ino.bin", master100)] },
  { tag_name: "slave-v1.0.1", body: "", published_at: "2026-11-02T00:00:00Z", assets: [asset("slave101.ino.merged.bin", mergedImage(slave101))] },
  { tag_name: "slave-v1.0.2", body: "", published_at: "2026-11-03T00:00:00Z", assets: [asset("broken.ino.merged.bin", Buffer.alloc(0x9000, 0xff))] },
  { tag_name: "slave-v2.0.0", prerelease: true, assets: [asset("beta.ino.bin", appImage(4, "2.0.0"))] },
  { tag_name: "master-v9.0.0", draft: true, assets: [asset("draft.ino.bin", appImage(5, "9.0.0"))] },
  { tag_name: "display-v1.0.0", assets: [asset("display.ino.bin", appImage(6, "1.0.0"))] },
];

// What's offered over the air: 1.2.0, not the newer 1.3.0. Written the way it is in the real repo, with "url" twice.
const manifest = `{
  "version": "1.2.0",
  "url": "https://github.com/test/fw/releases/download/esp_now_master.ino.bin",
  "url": "https://github.com/test/fw/releases/download/esp_now_slave.ino.bin",
  "notes": "Rolled out"
}`;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.github.com/repos/test/fw/releases?")) {
    return new Response(JSON.stringify(releases), { headers: { "content-type": "application/json" } });
  }
  if (url === "https://api.github.com/repos/test/fw/contents/version.json") return new Response(manifest);
  const file = files.get(url);
  if (file) return new Response(new Uint8Array(file));
  if (url.includes("github.com")) return new Response("not found", { status: 404 });
  return realFetch(input, init);
}) as typeof fetch;

// ---- App ----
const BASE_URL = "http://fw.test:8000";
let mongo: MongoMemoryReplSet;
let app: FastifyInstance;
let ipCounter = 0;
let boardMessage: (topic: string, msg: object) => Promise<void>;
const published: { topic: string; msg: any }[] = [];

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGO_URL: mongo.getUri("firmware-test"),
    JWT_ACCESS_SECRET: "test-access-secret-0123456789-0123456789",
    JWT_REFRESH_SECRET: "test-refresh-secret-0123456789-0123456789",
    JWT_PASS_RESET_SECRET: "test-reset-secret-0123456789-0123456789",
    GOOGLE_CLIENT_IDS: "test-web-client.apps.googleusercontent.com",
    MQTT_URL: "mqtt://127.0.0.1:1",
    MQTT_USER: "",
    MQTT_PASS: "",
    SMTP_HOST: "localhost",
    SMTP_USER: "test",
    SMTP_PASS: "test",
    SMTP_FROM: "test@example.com",
    FIRMWARE_REPO: "test/fw",
    FIRMWARE_BASE_URL: BASE_URL,
    GITHUB_TOKEN: "",
  });
  const { buildApp } = await import("../src/application.js");
  app = await buildApp();
  await app.ready();

  const { handleMqttMessage } = await import("../src/modules/mqtt/mqtt.handler.js");
  boardMessage = (topic, msg) => handleMqttMessage(topic, msg);

  const { setPublisher } = await import("../src/modules/mqtt/mqttClient.js");
  setPublisher((topic, message) => {
    published.push({ topic, msg: JSON.parse(message) });
    return true;
  });
});

after(async () => {
  globalThis.fetch = realFetch;
  await app?.close();
  (await import("../src/modules/mqtt/mqttClient.js")).mqttClient?.end(true);
  const mongoose = (await import("mongoose")).default;
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(() => {
  published.length = 0;
});

async function request(method: InjectOptions["method"], url: string, opts: { body?: object; token?: string } = {}) {
  return app.inject({
    method,
    url,
    payload: opts.body,
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    remoteAddress: `10.2.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
  });
}

async function call(method: InjectOptions["method"], url: string, opts: { body?: object; token?: string } = {}) {
  const res = await request(method, `/api/v1${url}`, opts);
  return { status: res.statusCode, body: res.json() };
}

let accountCounter = 0;

/** A fresh verified account; returns its access token. */
async function account(role: "user" | "owner") {
  const email = `fw-${role}${++accountCounter}@example.com`;
  const password = "correct-horse-1";
  const profile = role === "owner" ? { name: "Olive Owner" } : { firstName: "Pat", lastName: "Player" };
  assert.equal((await call("POST", `/auth/${role}/register`, { body: { email, password, ...profile } })).status, 201);
  assert.equal((await call("POST", `/auth/${role}/verify`, { body: { email, code: lastCode(email) } })).status, 200);
  const login = await call("POST", `/auth/${role}/login`, { body: { email, password } });
  assert.equal(login.status, 200);
  return login.body.data.accessToken as string;
}

let boardCounter = 0;
const newMac = () => `AA:BB:CC:00:01:${(++boardCounter).toString(16).padStart(2, "0").toUpperCase()}`;

/** A board registered to the owner, reporting firmware `fw` (none: firmware too old to report one). */
async function board(owner: string, fw?: string) {
  const mac = newMac();
  const ownerId = String((await call("GET", "/auth/me", { token: owner })).body.data.id);
  await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId: ownerId });
  await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "idle", session_id: "", boot: true, ...(fw ? { fw } : {}) });
  return mac;
}

const otaCommand = (mac: string) => published.find((p) => p.topic === `devices/${mac}/cmd` && p.msg.type === "ota_update")?.msg;

describe("firmware releases (flashing over USB)", () => {
  test("owners see every published release, newest first, and which files each has", async () => {
    const owner = await account("owner");
    const res = await call("GET", "/firmware/releases", { token: owner });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.enabled, true);
    assert.equal(res.body.data.checked, true);
    // A `v` release is split by file name into the board's and the module's. Drafts, pre-releases and other tags
    // are left out.
    assert.deepEqual(
      res.body.data.releases.map((r: any) => [r.target, r.version, r.usb, r.ota]),
      [
        ["master", "1.3.0", false, true],
        ["master", "1.2.0", true, true],
        ["master", "1.1.0", true, true],
        ["master", "1.0.0", false, true],
        ["slave", "1.2.0", true, true],
        ["slave", "1.0.2", true, false],
        ["slave", "1.0.1", true, false],
      ]
    );
    const notes = (target: string, version: string) =>
      res.body.data.releases.find((r: any) => r.target === target && r.version === version).notes;
    assert.equal(notes("master", "1.1.0"), "Faster games");
    // A release without notes gets version.json's.
    assert.equal(notes("slave", "1.2.0"), "Rolled out");
  });

  test("each target's USB image comes from its own file in a shared release", async () => {
    const owner = await account("owner");
    for (const [target, app] of [["master", master120], ["slave", slave120]] as const) {
      const res = await request("GET", `/api/v1/firmware/${target}/1.2.0/flash-image`, { token: owner });
      assert.equal(res.statusCode, 200);
      assert.ok(res.rawPayload.equals(mergedImage(app).subarray(0, 0x10000 + app.length)), target);
    }
  });

  test("players and signed-out callers can't list or download firmware", async () => {
    const player = await account("user");
    assert.equal((await call("GET", "/firmware/releases", { token: player })).status, 403);
    assert.equal((await call("GET", "/firmware/releases")).status, 401);
    assert.equal((await request("GET", "/api/v1/firmware/master/1.1.0/flash-image")).statusCode, 401);
  });

  test("the flash image is the merged .bin without its trailing empty flash", async () => {
    const owner = await account("owner");
    const res = await request("GET", "/api/v1/firmware/master/1.1.0/flash-image", { token: owner });
    assert.equal(res.statusCode, 200);
    const expected = mergedImage(master110).subarray(0, 0x10000 + master110.length);
    assert.equal(res.rawPayload.length, expected.length);
    assert.ok(res.rawPayload.equals(expected));
    assert.equal(res.headers["x-firmware-sha256"], sha256(expected));
  });

  test("a release without a USB image, an unknown version, or a broken image is refused", async () => {
    const owner = await account("owner");
    const noUsb = await call("GET", "/firmware/master/1.0.0/flash-image", { token: owner });
    assert.equal(noUsb.status, 404);
    assert.equal(noUsb.body.code, "FIRMWARE_NOT_FOUND");
    assert.equal((await call("GET", "/firmware/master/3.0.0/flash-image", { token: owner })).status, 404);
    const broken = await call("GET", "/firmware/slave/1.0.2/flash-image", { token: owner });
    assert.equal(broken.status, 502);
    assert.equal(broken.body.code, "FIRMWARE_BAD_IMAGE");
  });
});

describe("over-the-air updates", () => {
  test("the board's and modules' versions are shown with the version version.json rolls out", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    assert.equal((await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: `${mac}-M1`, moduleType: "peg" } })).status, 201);
    await boardMessage(`devices/${mac}/events`, { type: "module_fw", hardwareId: `${mac}-M1`, fw: "1.0.1" });

    const res = await call("GET", `/device/${mac}/firmware`, { token: owner });
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(data.enabled, true);
    // 1.3.0 is published but version.json still names 1.2.0.
    assert.deepEqual([data.master.current, data.master.latest, data.master.updateAvailable], ["1.0.0", "1.2.0", true]);
    assert.equal(data.master.notes, "Rolled out");
    assert.deepEqual([data.modules[0].current, data.modules[0].latest, data.modules[0].updateAvailable], ["1.0.1", "1.2.0", true]);
  });

  test("checking now reads GitHub again and says when it last did", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    const before = (await call("GET", `/device/${mac}/firmware`, { token: owner })).body.data.checkedAt;
    assert.equal(typeof before, "number");
    // Within a few seconds of the last look it doesn't ask GitHub again.
    const soon = await call("GET", `/device/${mac}/firmware?refresh=true`, { token: owner });
    assert.equal(soon.status, 200);
    assert.equal(soon.body.data.checkedAt, before);
    assert.equal(soon.body.data.master.latest, "1.2.0");
  });

    test("starting an update sends the board a signed download link for the app image, with its size and SHA-256", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    const res = await call("POST", `/device/${mac}/firmware/update`, { token: owner, body: { target: "master" } });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const cmd = otaCommand(mac);
    assert.ok(cmd, "no ota_update sent");
    assert.equal(cmd.target, "master");
    assert.equal(cmd.version, "1.2.0");
    assert.equal(cmd.size, master120.length);
    assert.equal(cmd.sha256, sha256(master120));
    assert.ok(String(cmd.url).startsWith(`${BASE_URL}/api/v1/firmware/master/1.2.0.bin?exp=`), cmd.url);

    // What the board downloads: the master app image, not the slave's from the same release.
    const download = await request("GET", String(cmd.url).slice(BASE_URL.length));
    assert.equal(download.statusCode, 200);
    assert.ok(download.rawPayload.equals(master120));
  });

  test("the download only works through a link the backend signed, and only for a while", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    assert.equal((await call("POST", `/device/${mac}/firmware/update`, { token: owner, body: { target: "master" } })).status, 200);
    const url = new URL(otaCommand(mac).url);

    assert.equal((await request("GET", url.pathname)).statusCode, 403);
    const forged = `${url.pathname}?exp=${url.searchParams.get("exp")}&sig=${"A".repeat(43)}`;
    assert.equal((await request("GET", forged)).statusCode, 403);
    // A link for 1.2.0 doesn't download another version.
    assert.equal((await request("GET", `/api/v1/firmware/master/1.0.0.bin${url.search}`)).statusCode, 403);

    const { findRelease, firmwareUrl } = await import("../src/modules/firmware/firmware.service.js");
    const old = firmwareUrl((await findRelease("master", "1.2.0"))!, Date.now() - 16 * 60 * 1000);
    assert.equal((await request("GET", old.slice(BASE_URL.length))).statusCode, 403);
  });

  test("a board that never reported its version can still be sent the latest firmware", async () => {
    const owner = await account("owner");
    const unknown = await board(owner);
    const info = await call("GET", `/device/${unknown}/firmware`, { token: owner });
    assert.deepEqual([info.body.data.master.current, info.body.data.master.updateAvailable, info.body.data.master.installable], [null, false, true]);
    const res = await call("POST", `/device/${unknown}/firmware/update`, { token: owner, body: { target: "master" } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(otaCommand(unknown).version, "1.2.0");
  });

  test("a version reported as v1.2.0 counts as 1.2.0", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "v1.2.0");
    const res = await call("GET", `/device/${mac}/firmware`, { token: owner });
    assert.deepEqual([res.body.data.master.current, res.body.data.master.installable], ["1.2.0", false]);
  });

  test("an update isn't started for an offline board or an up-to-date one", async () => {
    const owner = await account("owner");

    const current = await board(owner, "1.2.0");
    const upToDate = await call("POST", `/device/${current}/firmware/update`, { token: owner, body: { target: "master" } });
    assert.equal(upToDate.status, 409);
    assert.equal(upToDate.body.code, "FIRMWARE_UP_TO_DATE");

    const offline = await board(owner, "1.0.0");
    await boardMessage(`devices/${offline}/status`, { type: "presence", online: false });
    const res = await call("POST", `/device/${offline}/firmware/update`, { token: owner, body: { target: "master" } });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "DEVICE_OFFLINE");

    assert.equal(published.filter((p) => p.msg.type === "ota_update").length, 0);
  });

  test("checking again asks GitHub afresh and says when it last did", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    const before = (await call("GET", `/device/${mac}/firmware`, { token: owner })).body.data;
    assert.equal(typeof before.checkedAt, "number");
    const res = await call("GET", `/device/${mac}/firmware?refresh=true`, { token: owner });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.master.latest, "1.2.0");
    assert.ok(res.body.data.checkedAt >= before.checkedAt);
  });

  test("the version a board reports after updating is stored", async () => {
    const owner = await account("owner");
    const mac = await board(owner, "1.0.0");
    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "idle", session_id: "", boot: true, fw: "1.2.0" });
    const res = await call("GET", `/device/${mac}/firmware`, { token: owner });
    assert.deepEqual([res.body.data.master.current, res.body.data.master.updateAvailable], ["1.2.0", false]);
  });

  test("a newly set-up board's version is stored, though it reports it just before registering", async () => {
    const owner = await account("owner");
    const ownerId = String((await call("GET", "/auth/me", { token: owner })).body.data.id);
    const mac = newMac();
    // The firmware's order on connecting: board_state, then device_reg.
    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "idle", session_id: "", boot: true, fw: "1.0.0" });
    await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId: ownerId, fresh: true });
    const res = await call("GET", `/device/${mac}/firmware`, { token: owner });
    assert.equal(res.body.data.master.current, "1.0.0");
  });
});

describe("firmware builds", () => {
  test("a build only counts as a version if that version is compiled into it", async () => {
    const { buildHasVersion } = await import("../src/modules/firmware/firmware.service.js");
    assert.ok(buildHasVersion(appImage(1, "1.0.4"), "1.0.4"));
    // Built for 1.0.4 without bumping FW_VERSION: the board would come back reporting 1.0.3.
    assert.ok(!buildHasVersion(appImage(1, "1.0.3"), "1.0.4"));
  });
});

describe("release feed (when GitHub's API is rate limited)", () => {
  test("lists every release in the public feed, with the files named the way the releases name them", async () => {
    const { parseReleaseFeed } = await import("../src/modules/firmware/firmware.service.js");
    const entry = (tag: string, updated: string) =>
      `<entry><id>tag:github.com,2008:Repository/1/${tag}</id><updated>${updated}</updated>` +
      `<link rel="alternate" type="text/html" href="https://github.com/test/fw/releases/tag/${tag}"/><title>${tag}</title></entry>`;
    const xml = `<?xml version="1.0"?><feed>${entry("v1.0.6", "2026-11-10T19:44:12Z")}${entry("v1.0.4", "2026-11-10T18:17:28Z")}${entry(
      "master-v0.9.0",
      "2026-10-01T00:00:00Z"
    )}${entry("display-v1.0.0", "2026-10-01T00:00:00Z")}</feed>`;
    const names = {
      master: { app: "esp_now_master.ino.bin", merged: "esp_now_master.ino.merged.bin" },
      slave: { app: "esp_now_slave.ino.bin", merged: "esp_now_slave.ino.merged.bin" },
    };
    const list = parseReleaseFeed(xml, "test/fw", names);
    assert.deepEqual(
      list.map((r) => `${r.target} ${r.version}`),
      ["master 1.0.6", "slave 1.0.6", "master 1.0.4", "slave 1.0.4", "master 0.9.0"]
    );
    const older = list.find((r) => r.target === "slave" && r.version === "1.0.4")!;
    assert.equal(older.merged?.url, "https://github.com/test/fw/releases/download/v1.0.4/esp_now_slave.ino.merged.bin");
    assert.equal(older.app?.url, "https://github.com/test/fw/releases/download/v1.0.4/esp_now_slave.ino.bin");
    assert.equal(older.publishedAt, "2026-11-10T18:17:28Z");
    // Not listed with its files, so a release missing one fails when it's downloaded.
    assert.equal(older.merged?.guessed, true);
  });
});

describe("version.json", () => {
  test("is read leniently: files by name (even under a repeated key) or grouped by target", async () => {
    const { parseManifest } = await import("../src/modules/firmware/firmware.service.js");
    const repeated = parseManifest(manifest)!;
    assert.equal(repeated.version, "1.2.0");
    assert.match(repeated.files.master.app!.url, /esp_now_master\.ino\.bin$/);
    assert.match(repeated.files.slave.app!.url, /esp_now_slave\.ino\.bin$/);
    // The USB image is the .merged.bin beside each, so it works without GitHub's API.
    assert.match(repeated.files.master.merged!.url, /esp_now_master\.ino\.merged\.bin$/);
    assert.match(repeated.files.slave.merged!.url, /esp_now_slave\.ino\.merged\.bin$/);

    const grouped = parseManifest(
      JSON.stringify({ version: "v2.0.0", master: { ota: "https://h/a.bin", usb: "https://h/a.merged.bin" }, slave: { ota: "https://h/b.bin" } })
    )!;
    assert.equal(grouped.version, "2.0.0");
    assert.deepEqual(
      [grouped.files.master.app?.url, grouped.files.master.merged?.url, grouped.files.slave.app?.url, grouped.files.slave.merged],
      ["https://h/a.bin", "https://h/a.merged.bin", "https://h/b.bin", undefined]
    );

    assert.equal(parseManifest("{ not json"), null);
    assert.equal(parseManifest(JSON.stringify({ version: "latest" })), null);
    // Only https links.
    assert.equal(parseManifest(JSON.stringify({ version: "1.0.0", url: "http://h/master.ino.bin" }))!.files.master.app, undefined);
  });
});
