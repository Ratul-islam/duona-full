// End-to-end tests for boards, games and routes: who may do what, board registration,
// and a full game from scan to leaderboard. Runs the real app against an in-memory MongoDB.
// No broker: commands the backend publishes are captured, and board messages are fed straight into
// the MQTT handler.
//
//   npm test

import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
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

// ---- App ----
let mongo: MongoMemoryReplSet;
let app: FastifyInstance;
let ipCounter = 0;
let boardMessage: (topic: string, msg: object) => Promise<void>;

type Published = { topic: string; msg: any };
const published: Published[] = [];
// Boards that answer a new session straight away, like real firmware does.
const respondingBoards = new Set<string>();

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGO_URL: mongo.getUri("game-test"),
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
  });
  const { buildApp } = await import("../src/application.js");
  app = await buildApp();
  await app.ready();

  const { handleMqttMessage } = await import("../src/modules/mqtt/mqtt.handler.js");
  boardMessage = (topic, msg) => handleMqttMessage(topic, msg);

  const { setPublisher } = await import("../src/modules/mqtt/mqttClient.js");
  setPublisher((topic, message) => {
    const msg = JSON.parse(message);
    published.push({ topic, msg });
    const board = topic.split("/")[1];
    if (msg.type === "start_session" && respondingBoards.has(board)) {
      setImmediate(() => void boardMessage(`devices/${board}/status`, { type: "session_ack", session_id: msg.session_id }));
    }
    return true;
  });
});

after(async () => {
  await app?.close();
  (await import("../src/modules/mqtt/mqttClient.js")).mqttClient?.end(true);
  const mongoose = (await import("mongoose")).default;
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(() => {
  published.length = 0;
});

type Reply = { status: number; body: any };

async function call(method: InjectOptions["method"], url: string, opts: { body?: object; token?: string } = {}) {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    payload: opts.body,
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    remoteAddress: `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
  });
  return { status: res.statusCode, body: res.json() } as Reply;
}

let accountCounter = 0;

/** A fresh verified account; returns its access token. */
async function account(role: "user" | "owner") {
  const email = `${role}${++accountCounter}@example.com`;
  const password = "correct-horse-1";
  const profile = role === "owner" ? { name: "Olive Owner" } : { firstName: "Pat", lastName: "Player" };
  assert.equal((await call("POST", `/auth/${role}/register`, { body: { email, password, ...profile } })).status, 201);
  assert.equal((await call("POST", `/auth/${role}/verify`, { body: { email, code: lastCode(email) } })).status, 200);
  const login = await call("POST", `/auth/${role}/login`, { body: { email, password } });
  assert.equal(login.status, 200);
  return login.body.data.accessToken as string;
}

let boardCounter = 0;
const newMac = () => `AA:BB:CC:00:00:${(++boardCounter).toString(16).padStart(2, "0").toUpperCase()}`;

const ownerIdOf = async (token: string) => String((await call("GET", "/auth/me", { token })).body.data.id);

/** Registers a board the way the firmware does: `device_reg` with its owner's id. */
async function registerBoard(ownerToken: string, mac = newMac(), deviceSecret?: string) {
  await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId: await ownerIdOf(ownerToken), deviceSecret });
  respondingBoards.add(mac);
  return mac;
}

const ownersBoards = async (token: string) => (await call("GET", "/device", { token })).body.data.devices as any[];
const commandsTo = (mac: string) => published.filter((p) => p.topic === `devices/${mac}/cmd`).map((p) => p.msg.type);

/** Runs `fn` while the player is connected to the board, which creating a route requires. */
async function whileConnected<T>(playerToken: string, mac: string, fn: () => Promise<T>) {
  const { Session } = await import("../src/modules/session/sessions.model.js");
  const { Device } = await import("../src/modules/device/devices.model.js");
  const userId = await ownerIdOf(playerToken);
  const device = await Device.findOne({ macAddress: mac.toUpperCase() });
  if (await Session.exists({ userId, deviceId: device!._id, isActive: true })) return fn();

  const session = await Session.create({ userId, deviceId: device!._id, control: "online", status: "starting" });
  try {
    return await fn();
  } finally {
    await Session.deleteOne({ _id: session._id });
  }
}

/** Registers a module on the board and places `holes` holes on it (hole numbers 0..holes-1). */
async function addModule(owner: string, mac: string, hardwareId: string, holes: number) {
  assert.equal(
    (await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId, moduleType: "peg" } })).status,
    201
  );
  const holePositions = Array.from({ length: holes }, (_, index) => ({ index, x: index, y: 0 }));
  const saved = await call("PUT", `/device/${mac}/modules/${hardwareId}/holes/positions`, { token: owner, body: { holePositions } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}

/** A board with one module of `holes` holes, enough for the routes createRoute makes. */
async function boardWithHoles(ownerToken: string, holes = 6) {
  const mac = await registerBoard(ownerToken);
  await addModule(ownerToken, mac, `${mac}-M1`, holes);
  return mac;
}

/** The board reporting a session event, the way the firmware does. */
const boardEvent = (mac: string, sessionId: string, type: string, extra: object = {}) =>
  boardMessage(`devices/${mac}/events`, { type, session_id: sessionId, ...extra });

const sessionOf = async (player: string) => (await call("GET", "/session/active", { token: player })).body.data;

async function createRoute(playerToken: string, mac: string, isPublic = false, name = "Route") {
  const res = await whileConnected(playerToken, mac, () =>
    call("POST", "/path", {
      token: playerToken,
      body: { name, path: [[0, 0], [3, 1], [5, 0]], macAddress: mac, isPublic },
    })
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return String(res.body.data._id);
}

describe("board registration", () => {
  test("device_reg with an owner's id registers a new board to that owner", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    const [board] = await ownersBoards(owner);
    assert.equal(board.macAddress, mac);
    assert.equal(board.isOnline, true);
  });

  test("a board owned by one account can't be moved to another by device_reg", async () => {
    const alice = await account("owner");
    const bob = await account("owner");
    const mac = await registerBoard(alice);
    await registerBoard(bob, mac);
    assert.equal((await ownersBoards(alice)).length, 1);
    assert.equal((await ownersBoards(bob)).length, 0);
  });

  test("device_reg naming an owner that doesn't exist is ignored", async () => {
    const player = await account("user");
    const owner = await account("owner");
    await boardMessage(`devices/${newMac()}/reg`, { type: "device_reg", userId: await ownerIdOf(player) });
    await boardMessage(`devices/${newMac()}/reg`, { type: "device_reg", userId: "not-an-id" });
    assert.equal((await ownersBoards(owner)).length, 0);
  });

  test("once removed, a board can be registered by someone else", async () => {
    const alice = await account("owner");
    const bob = await account("owner");
    const mac = await registerBoard(alice);
    assert.equal((await call("DELETE", `/device/${mac}`, { token: alice })).status, 200);
    await registerBoard(bob, mac);
    assert.equal((await ownersBoards(bob))[0].macAddress, mac);
  });

  test("presence messages drive online status", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    assert.equal((await ownersBoards(owner))[0].isOnline, false);
    await boardMessage(`devices/${mac}/events`, { type: "irSensorData", data: [] });
    assert.equal((await ownersBoards(owner))[0].isOnline, true);
  });
});

describe("board QR code", () => {
  const qrOf = async (owner: string, mac: string) => (await call("GET", `/device/${mac}/qr`, { token: owner })).body.data.qr;
  // What the player app sends after scanning.
  const startWith = (player: string, qr: string) => {
    const { deviceId, deviceSecret } = JSON.parse(qr);
    return call("POST", "/session/start", { token: player, body: { deviceId, deviceSecret } });
  };

  test("the owner sees the QR code the board registered with, and it starts a game", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner, newMac(), "BOARD-SECRET-0001");

    const res = await call("GET", `/device/${mac}/qr`, { token: owner });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.deviceId, mac);
    assert.deepEqual(JSON.parse(res.body.data.qr), { type: "device", v: 1, deviceId: mac, deviceSecret: "BOARD-SECRET-0001" });
    assert.equal((await startWith(player, res.body.data.qr)).status, 200);
  });

  test("a new QR code replaces the old one", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner, newMac(), "BOARD-SECRET-0002");

    const created = await call("POST", `/device/${mac}/qr`, { token: owner });
    assert.equal(created.status, 200);
    const { deviceSecret } = JSON.parse(created.body.data.qr);
    assert.match(deviceSecret, /^[0-9A-F]{32}$/);
    assert.equal(await qrOf(owner, mac), created.body.data.qr);

    const old = await call("POST", "/session/start", { token: player, body: { deviceId: mac, deviceSecret: "BOARD-SECRET-0002" } });
    assert.equal(old.status, 403);
    assert.equal((await startWith(player, created.body.data.qr)).status, 200);

    // The board still reports in with its own secret; that doesn't undo the new code.
    await registerBoard(owner, mac, "BOARD-SECRET-0002");
    assert.equal(await qrOf(owner, mac), created.body.data.qr);
  });

  test("a board without a secret has no code until the owner makes one, and then needs it", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);

    assert.equal(await qrOf(owner, mac), null);
    const created = (await call("POST", `/device/${mac}/qr`, { token: owner })).body.data.qr;
    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).status, 403);
    assert.equal((await startWith(player, created)).status, 200);
  });

  test("a board registered before codes could be shown gets one when it reports in with the same secret", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner, newMac(), "BOARD-SECRET-0003");
    const { Device } = await import("../src/modules/device/devices.model.js");
    await Device.updateOne({ macAddress: mac }, { $unset: { secretEnc: 1 } });
    assert.equal(await qrOf(owner, mac), null);

    await registerBoard(owner, mac, "SOMETHING-ELSE-123");
    assert.equal(await qrOf(owner, mac), null);

    await registerBoard(owner, mac, "BOARD-SECRET-0003");
    assert.equal(JSON.parse(await qrOf(owner, mac)).deviceSecret, "BOARD-SECRET-0003");
  });
});

describe("owners only control their own boards", () => {
  test("another owner gets 404 on every board route, and nothing is sent to the board", async () => {
    const alice = await account("owner");
    const mallory = await account("owner");
    const mac = await registerBoard(alice);
    published.length = 0;

    const attempts: [InjectOptions["method"], string, object?][] = [
      ["GET", `/device/${mac}`],
      ["PUT", `/device/${mac}`, { name: "Mine now" }],
      ["DELETE", `/device/${mac}`],
      ["POST", `/device/${mac}/pairing`, { enable: true }],
      ["POST", `/device/${mac}/sync`],
      ["GET", `/device/${mac}/qr`],
      ["POST", `/device/${mac}/qr`],
      ["GET", `/device/${mac}/modules`],
      ["POST", `/device/${mac}/modules`, { hardwareId: "HW1", moduleType: "peg" }],
      ["POST", `/device/${mac}/modules/HW1/identify`],
      ["PUT", `/device/${mac}/modules/HW1/state`, { isActive: false }],
      ["POST", `/device/${mac}/modules/HW1/holes/1/identify`],
      ["PUT", `/device/${mac}/modules/HW1/holes/positions`, { holePositions: [] }],
      ["GET", `/device/${mac}/modules/HW1/holes/positions`],
      ["GET", `/device/${mac}/troubleshoot`],
      ["POST", `/device/${mac}/troubleshoot/HW1`, { type: "led", slaveIdx: 1 }],
    ];
    for (const [method, url, body] of attempts) {
      const res = await call(method, url, { token: mallory, body });
      assert.equal(res.status, 404, `${method} ${url} -> ${res.status}`);
    }
    assert.deepEqual(published, []);
    assert.equal((await ownersBoards(alice))[0].name, "New arena");
  });

  test("players can't use owner routes", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    assert.equal((await call("PUT", `/device/${mac}`, { token: player, body: { name: "x" } })).status, 403);
    assert.equal((await call("GET", `/device/${mac}/qr`, { token: player })).status, 403);
    assert.equal((await call("POST", `/device/${mac}/qr`, { token: player })).status, 403);
  });

  test("ids that could change the MQTT topic are rejected", async () => {
    const owner = await account("owner");
    const res = await call("POST", `/device/${encodeURIComponent("AA/#")}/sync`, { token: owner });
    assert.equal(res.status, 400);
  });

  test("the owner can set up modules, and discovery only reports new ones while pairing", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);

    const socket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(owner)}`);
    const events: any[] = [];
    socket.on("message", (data: Buffer) => events.push(JSON.parse(data.toString())));

    await boardMessage(`devices/${mac}/events`, { type: "modulesDiscovered", hardwareIds: ["HW-A"], moduleType: "peg" });
    assert.equal((await call("POST", `/device/${mac}/pairing`, { token: owner, body: { enable: true } })).status, 200);
    await boardMessage(`devices/${mac}/events`, { type: "modulesDiscovered", hardwareIds: ["HW-A", "HW-B"], moduleType: "peg" });
    await new Promise((r) => setTimeout(r, 50));
    const discovered = events.filter((e) => e.type === "module_discovered").map((e) => e.data.hardwareId);
    assert.deepEqual(discovered, ["HW-A", "HW-B"]);

    const first = await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: "HW-A", moduleType: "peg" } });
    const second = await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: "HW-B", moduleType: "peg" } });
    assert.deepEqual([first.body.data.index, second.body.data.index], [1, 2]);
    assert.equal((await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: "HW-A", moduleType: "peg" } })).status, 409);

    const modules = await call("GET", `/device/${mac}/modules`, { token: owner });
    assert.equal(modules.body.status, "success");
    assert.equal(modules.body.data.length, 2);
    socket.terminate();
  });

  test("the owner arranges modules freely (any position, any angle); only positions change, nothing goes to the board", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: `${mac}-A1`, moduleType: "peg" } });
    const [mod] = (await call("GET", `/device/${mac}/modules`, { token: owner })).body.data;
    // Turned and moved: positions between grid cells.
    const moved = mod.holePositions.map((h: any) => ({ index: h.index, x: h.x * 0.5 + 10.37, y: h.y * 0.87 - 3.21 }));
    published.length = 0;

    const res = await call("PUT", `/device/${mac}/modules/arrangement`, {
      token: owner,
      body: { modules: [{ hardwareId: `${mac}-A1`, holePositions: moved }] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data[0].holePositions[3], moved[3]);
    assert.equal(published.length, 0);

    // Holes can't be added or removed here.
    const fewer = await call("PUT", `/device/${mac}/modules/arrangement`, {
      token: owner,
      body: { modules: [{ hardwareId: `${mac}-A1`, holePositions: moved.slice(1) }] },
    });
    assert.equal(fewer.body.code, "HOLES_CHANGED");
    const unknown = await call("PUT", `/device/${mac}/modules/arrangement`, {
      token: owner,
      body: { modules: [{ hardwareId: "NOT-MINE", holePositions: [] }] },
    });
    assert.equal(unknown.status, 404);
    // Another owner can't.
    const other = await call("PUT", `/device/${mac}/modules/arrangement`, {
      token: await account("owner"),
      body: { modules: [{ hardwareId: `${mac}-A1`, holePositions: moved }] },
    });
    assert.equal(other.status, 404);
  });

  test("a new module starts with the standard 12-hole layout, placed clear of the others, and the board gets it", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    published.length = 0;
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: `${mac}-P1`, moduleType: "peg" } });
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: `${mac}-P2`, moduleType: "peg" } });

    const [first, second] = (await call("GET", `/device/${mac}/modules`, { token: owner })).body.data;
    assert.equal(first.holePositions.length, 12);
    assert.deepEqual(first.holePositions[0], { index: 0, x: 0, y: 3 });
    assert.deepEqual(first.holePositions[11], { index: 11, x: 5, y: 0 });
    // The second stacks below, one empty row between them, so the board stays narrow on a phone.
    assert.ok(second.holePositions.every((h: any) => h.y >= 5 && h.x >= 0 && h.x <= 5));
    assert.equal((await ownersBoards(owner))[0].holeCount, 24);

    const syncs = published.filter((p) => p.msg.type === "syncHole");
    assert.deepEqual(syncs.map((p) => p.msg.layout.length), [12, 12]);
    assert.deepEqual(syncs.map((p) => p.msg.slaveIdx), [0, 1]);
  });

  test("the modules in pairing mode reach the owner app, without ones already added, only while pairing", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    const socket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(owner)}`);
    const events: any[] = [];
    socket.on("message", (data: Buffer) => events.push(JSON.parse(data.toString())));
    const candidates = async () => {
      await new Promise((r) => setTimeout(r, 50));
      return events.filter((e) => e.type === "pairing_candidates").map((e) => e.data.hardwareIds);
    };

    // Pairing off: nothing is offered.
    await boardMessage(`devices/${mac}/events`, { type: "pairing_candidates", hardwareIds: ["PC-A"], moduleType: "peg" });
    assert.deepEqual(await candidates(), []);

    assert.equal((await call("POST", `/device/${mac}/pairing`, { token: owner, body: { enable: true } })).status, 200);
    assert.equal((await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: "PC-OLD", moduleType: "peg" } })).status, 201);
    // Two in pairing mode (one of them already added, so it doesn't count), then a second new one, then none.
    await boardMessage(`devices/${mac}/events`, { type: "pairing_candidates", hardwareIds: ["PC-A", "PC-OLD"], moduleType: "peg" });
    await boardMessage(`devices/${mac}/events`, { type: "pairing_candidates", hardwareIds: ["PC-A", "PC-B"], moduleType: "peg" });
    await boardMessage(`devices/${mac}/events`, { type: "pairing_candidates", hardwareIds: [], moduleType: "peg" });
    assert.deepEqual(await candidates(), [["PC-A"], ["PC-A", "PC-B"], []]);
    socket.terminate();
  });

  test("socket hardware commands only reach the owner's own boards", async () => {
    const alice = await account("owner");
    const bob = await account("owner");
    const player = await account("user");
    const aliceBoard = await registerBoard(alice);
    const bobBoard = await registerBoard(bob);
    published.length = 0;

    const ping = (macAddress: string) =>
      JSON.stringify({ type: "PING_HOLE", payload: { macAddress, hardwareId: "HW1", index: 2, slaveIdx: 1 } });

    const aliceSocket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(alice)}`);
    const playerSocket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(player)}`);
    aliceSocket.send(ping(aliceBoard));
    aliceSocket.send(ping(bobBoard));
    playerSocket.send(ping(aliceBoard));
    await new Promise((r) => setTimeout(r, 100));

    assert.deepEqual(published.map((p) => p.topic), [`devices/${aliceBoard}/cmd`]);
    assert.deepEqual(published[0].msg, { type: "turnOnHole", hardwareId: "HW1", index: 2, slaveIdx: 0 });
    aliceSocket.terminate();
    playerSocket.terminate();
  });
});

describe("live socket", () => {
  test("an oversized message closes the socket", async () => {
    const socket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(await account("user"))}`);
    const closed = new Promise((resolve) => socket.on("close", resolve));
    socket.send("x".repeat(32 * 1024));
    assert.equal(await closed, 1009);
  });
});

describe("a game", () => {
  test("scan, load a route, play, finish: commands reach the right board and the score counts", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const routeId = await createRoute(player, mac, true);

    const start = await call("POST", "/session/start", { token: player, body: { deviceId: mac.toLowerCase() } });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const sessionId = String(start.body.data.session._id);

    const active = await call("GET", "/session/active", { token: player });
    assert.equal(active.body.data.deviceId.macAddress, mac);

    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: routeId } })).status, 200);
    const preset = published.find((p) => p.msg.type === "preset")!;
    assert.equal(preset.topic, `devices/${mac}/cmd`);
    assert.deepEqual(preset.msg.path, [[0, 0], [3, 1], [5, 0]]);

    // Still "connected" after the preset is loaded (it used to be lost at this point).
    assert.equal((await call("GET", "/session/active", { token: player })).body.data.status, "preset_loaded");

    // Each command, then the board's report of it (the backend follows the board, not the request).
    const steps: [string, string | null][] = [
      ["start-game", "session_started"],
      ["pause-game", "pause_game"],
      ["resume-game", "resume_game"],
      ["end-game", null],
    ];
    for (const [route, reply] of steps) {
      assert.equal((await call("POST", `/session/${route}`, { token: player, body: { deviceId: "ignored" } })).status, 200, route);
      if (reply) await boardEvent(mac, sessionId, reply);
    }
    assert.deepEqual(commandsTo(mac).slice(-4), ["start_game", "pause_game", "resume_game", "end_game"]);
    // Every game command names the session, so a board that restarted can tell it's for it.
    assert.ok(published.filter((p) => p.msg.type === "start_game").every((p) => p.msg.session_id === sessionId));

    await boardMessage(`devices/${mac}/events`, { type: "score_update", session_id: sessionId, score: 40, correct: 4, wrong: 1 });
    await boardMessage(`devices/${mac}/events`, { type: "session_end", session_id: sessionId, final_score: 55, correct: 5, wrong: 1, time: 1200 });

    const history = await call("GET", "/session", { token: player });
    assert.equal(history.body.data[0].score, 55);
    const board = await call("GET", "/session/leaderboard?type=path", { token: player });
    assert.equal(board.body.data.data[0].plays, 1);
    assert.equal((await call("GET", "/session/active", { token: player })).body.data, null);
  });

  test("a second player can't take a busy board, and gets it once the game ends", async () => {
    const owner = await account("owner");
    const [first, second] = [await account("user"), await account("user")];
    const mac = await registerBoard(owner);

    const start = await call("POST", "/session/start", { token: first, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/start", { token: second, body: { deviceId: mac } })).status, 409);

    await boardMessage(`devices/${mac}/events`, { type: "timeout", session_id: start.body.data.session._id });
    assert.equal((await call("POST", "/session/start", { token: second, body: { deviceId: mac } })).status, 200);
  });

  test("two players scanning at the same moment: exactly one gets the board", async () => {
    const owner = await account("owner");
    const [first, second] = [await account("user"), await account("user")];
    const mac = await registerBoard(owner);
    const results = await Promise.all([first, second].map((token) => call("POST", "/session/start", { token, body: { deviceId: mac } })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  });

  test("game commands without a live session are refused, and never name a board", async () => {
    const player = await account("user");
    const res = await call("POST", "/session/end-game", { token: player, body: { deviceId: "AA:BB:CC:DD:EE:FF" } });
    assert.equal(res.status, 404);
    assert.deepEqual(published, []);
  });

  test("a board can't change another board's game, or a finished game", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    const otherBoard = await registerBoard(owner);
    const sessionId = (await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id;

    await boardMessage(`devices/${otherBoard}/events`, { type: "session_end", session_id: sessionId, final_score: 999999 });
    assert.equal((await call("GET", "/session/active", { token: player })).body.data.status, "starting");

    await boardMessage(`devices/${mac}/events`, { type: "session_end", session_id: sessionId, final_score: 10 });
    await boardMessage(`devices/${mac}/events`, { type: "score_update", session_id: sessionId, score: 999999 });
    assert.equal((await call("GET", "/session", { token: player })).body.data[0].score, 10);
  });

  test("scores from the board are clamped to sane numbers", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    const sessionId = (await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id;
    await boardMessage(`devices/${mac}/events`, { type: "session_end", session_id: sessionId, final_score: 1e12, correct: -5, wrong: "x" });
    const [game] = (await call("GET", "/session", { token: player })).body.data;
    assert.deepEqual([game.score, game.correct, game.wrong], [1_000_000, 0, 0]);
  });

  test("a board with a QR secret needs it to start a game", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner, newMac(), "qr-secret-123");

    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).status, 403);
    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac, deviceSecret: "wrong" } })).status, 403);
    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac, deviceSecret: "qr-secret-123" } })).status, 200);
  });

  test("ending a game on an offline board frees it straight away", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });

    assert.equal((await call("POST", "/session/end-game", { token: player })).status, 200);
    assert.equal((await call("GET", "/session/active", { token: player })).body.data, null);
  });

  test("players see a board's modules only when playing on it or viewing a route made for it", async () => {
    const owner = await account("owner");
    const [player, author, viewer] = [await account("user"), await account("user"), await account("user")];
    const mac = await registerBoard(owner);
    assert.equal((await call("GET", `/device/${mac}/modules`, { token: player })).status, 404);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("GET", `/device/${mac}/modules`, { token: player })).status, 200);

    // A private route lets its author (not others) see the board; a public one lets everyone.
    const otherBoard = await registerBoard(owner);
    const route = await createRoute(author, otherBoard, false);
    assert.equal((await call("GET", `/device/${otherBoard}/modules`, { token: author })).status, 200);
    assert.equal((await call("GET", `/device/${otherBoard}/modules`, { token: viewer })).status, 404);
    await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: true } });
    assert.equal((await call("GET", `/device/${otherBoard}/modules`, { token: viewer })).status, 200);
  });
});

describe("routes", () => {
  test("private routes stay private: no loading, saving or viewing by others", async () => {
    const owner = await account("owner");
    const [author, other] = [await account("user"), await account("user")];
    const mac = await registerBoard(owner);
    const privateRoute = await createRoute(author, mac, false);

    assert.equal((await call("GET", `/path/${privateRoute}`, { token: other })).status, 404);
    assert.equal((await call("POST", "/path/saved", { token: other, body: { pathId: privateRoute } })).status, 404);

    await call("POST", "/session/start", { token: other, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/load-path", { token: other, body: { pathId: privateRoute } })).status, 404);
  });

  test("a route's leaderboard never shows players' email addresses", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = (await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id;
    await call("POST", "/session/load-path", { token: player, body: { pathId: route } });
    await boardMessage(`devices/${mac}/events`, { type: "session_end", session_id: sessionId, final_score: 5 });

    const details = await call("GET", `/path/${route}`, { token: await account("user") });
    assert.equal(details.body.data.matches.length, 1);
    assert.equal(details.body.data.matches[0].userId.email, undefined);
    assert.equal(details.body.data.meta.total, 1);
    assert.equal(details.body.data.path.macAddress, undefined);

    const mine = await call("GET", `/path/${route}`, { token: player });
    assert.equal(mine.body.data.path.macAddress, mac);
  });

  test("anyone who can see a route can see its board's layout, without the board's id", async () => {
    const owner = await account("owner");
    const [author, viewer] = [await account("user"), await account("user")];
    const mac = await registerBoard(owner);
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: `${mac}-L`, moduleType: "peg" } });
    await call("PUT", `/device/${mac}/modules/${mac}-L/holes/positions`, {
      token: owner,
      body: { holePositions: [{ index: 0, x: 0, y: 0 }, { index: 1, x: 1, y: 0 }] },
    });
    const route = await createRoute(author, mac, false);

    assert.equal((await call("GET", `/path/${route}/board`, { token: viewer })).status, 404);
    const board = await call("GET", `/path/${route}/board`, { token: author });
    assert.equal(board.body.data[0].holePositions.length, 2);
    assert.ok(!JSON.stringify(board.body).includes(mac));

    await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: true } });
    assert.equal((await call("GET", `/path/${route}/board`, { token: viewer })).status, 200);
  });

  test("save and unsave a public route", async () => {
    const owner = await account("owner");
    const [author, fan] = [await account("user"), await account("user")];
    const route = await createRoute(author, await registerBoard(owner), true);

    await call("POST", "/path/saved", { token: fan, body: { pathId: route } });
    assert.equal((await call("GET", `/path/saved/${route}/check`, { token: fan })).body.data.isSaved, true);
    await call("DELETE", `/path/saved/${route}`, { token: fan });
    assert.equal((await call("GET", `/path/saved/${route}/check`, { token: fan })).body.data.isSaved, false);
  });

  test("a route can only be made for a board you're connected to or have played on (unless it's listed)", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const [mac, otherBoard] = [await registerBoard(owner), await registerBoard(owner)];
    // Hidden from the board search: only players who've played on them can make routes for them.
    for (const m of [mac, otherBoard]) await call("PUT", `/device/${m}`, { token: owner, body: { isListed: false } });
    const save = (macAddress: string) =>
      call("POST", "/path", { token: player, body: { name: "Route", path: [[0, 0]], macAddress } });

    const unknown = await save("AA:BB:CC:FF:FF:FF");
    const notConnected = await save(mac);
    assert.equal(notConnected.status, 404);
    // Same answer as a board that doesn't exist, so this can't be used to find boards.
    assert.deepEqual(notConnected.body, unknown.body);

    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await save(otherBoard)).status, 404);
    assert.equal((await save(mac)).status, 201);
  });

  test("another player's profile never reveals a private route", async () => {
    const owner = await account("owner");
    const [author, viewer] = [await account("user"), await account("user")];
    const mac = await boardWithHoles(owner);
    const route = await createRoute(author, mac, false, "Secret");

    const start = await call("POST", "/session/start", { token: author, body: { deviceId: mac } });
    await call("POST", "/session/load-path", { token: author, body: { pathId: route } });
    await boardMessage(`devices/${mac}/events`, {
      type: "session_end",
      session_id: String(start.body.data.session._id),
      final_score: 10,
    });
    const authorId = await ownerIdOf(author);

    const seen = await call("GET", `/user?userId=${authorId}`, { token: viewer });
    assert.equal(seen.body.data.recentGames.length, 1);
    assert.deepEqual(seen.body.data.recentGames[0].pathId, { name: "Private route" });
    assert.ok(!JSON.stringify(seen.body).includes("Secret"));

    const own = await call("GET", "/user", { token: author });
    assert.equal(own.body.data.recentGames[0].pathId.name, "Secret");

    await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: true } });
    const nowPublic = await call("GET", `/user?userId=${authorId}`, { token: viewer });
    assert.equal(nowPublic.body.data.recentGames[0].pathId.name, "Secret");
  });

  test("players get a board's layout without its hardware ids; its owner gets them", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: "HW-PRIVATE", moduleType: "peg" } });

    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    const asPlayer = await call("GET", `/device/${mac}/modules`, { token: player });
    assert.equal(asPlayer.body.data[0].moduleType, "peg");
    assert.ok(!JSON.stringify(asPlayer.body).includes("HW-PRIVATE"));

    const asOwner = await call("GET", `/device/${mac}/modules`, { token: owner });
    assert.equal(asOwner.body.data[0].hardwareId, "HW-PRIVATE");
  });

  test("route contents are validated", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    const bad = [
      { path: [[0, 0]], macAddress: mac },
      { name: "x", path: [], macAddress: mac },
      { name: "x", path: [[0, 2]], macAddress: mac },
      { name: "x", path: [["a", 0]], macAddress: mac },
      { name: "a name that is too long", path: [[0, 0]], macAddress: mac },
      { name: "x", path: [[0, 0]], macAddress: "AA/#" },
    ];
    for (const body of bad) {
      assert.equal((await call("POST", "/path", { token: player, body })).status, 400, JSON.stringify(body));
    }
  });
});

/** Plays a route to the end on the board: start, load it, and the board reports the result. */
async function playRoute(player: string, mac: string, route: string, result: { score?: number; time?: number } = {}) {
  const start = await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const sessionId = String(start.body.data.session._id);
  assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);
  await boardMessage(`devices/${mac}/events`, {
    type: "session_end",
    session_id: sessionId,
    final_score: result.score ?? 10,
    time: result.time ?? 30_000,
  });
  return sessionId;
}

describe("route ratings, verified routes and history", () => {
  test("while building a route, the player can blink a hole by its route number; not mid-game or on another board", async () => {
    const owner = await account("owner");
    const [player, stranger] = [await account("user"), await account("user")];
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-M1`, 3);
    await addModule(owner, mac, `${mac}-M2`, 4);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);

    published.length = 0;
    // Route hole 4 = module 2's second hole (module 1 has holes 0-2).
    const res = await call("POST", "/session/identify-hole", { token: player, body: { hole: 4 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const cmd = published.find((p) => p.msg.type === "identifyHole")!;
    assert.deepEqual([cmd.msg.hardwareId, cmd.msg.index], [`${mac}-M2`, 1]);

    assert.equal((await call("POST", "/session/identify-hole", { token: player, body: { hole: 7 } })).body.code, "HOLE_NOT_FOUND");
    // Not connected to a board: nothing to light.
    assert.equal((await call("POST", "/session/identify-hole", { token: stranger, body: { hole: 0 } })).status >= 400, true);

    await boardEvent(mac, sessionId, "game_started");
    await call("POST", "/session/start-game", { token: player });
    await boardMessage(`devices/${mac}/events`, { type: "score_update", session_id: sessionId, score: 1 });
    assert.equal((await call("POST", "/session/identify-hole", { token: player, body: { hole: 0 } })).body.code, "GAME_IN_PROGRESS");
  });

  test("a public route can't be made private again", async () => {
    const owner = await account("owner");
    const author = await account("user");
    const route = await createRoute(author, await registerBoard(owner), false);

    // Private to private is fine (nothing changes).
    assert.equal((await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: false } })).status, 200);
    const published = await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: true } });
    assert.ok(published.body.data.publishedAt);
    const back = await call("PATCH", "/path", { token: author, body: { pathId: route, isPublic: false } });
    assert.equal(back.status, 409);
    assert.equal(back.body.code, "PATH_ALREADY_PUBLIC");
    // Other edits still work, and it stays public.
    const renamed = await call("PATCH", "/path", { token: author, body: { pathId: route, name: "Renamed" } });
    assert.equal(renamed.body.data.isPublic, true);
  });

  test("players rate public routes they've played, once each, and can change or remove it", async () => {
    const owner = await account("owner");
    const [author, climber, stranger] = [await account("user"), await account("user"), await account("user")];
    const mac = await boardWithHoles(owner);
    const route = await createRoute(author, mac, true);
    const rate = (token: string, stars: number) => call("PUT", `/path/${route}/rating`, { token, body: { stars } });

    assert.equal((await rate(stranger, 5)).body.code, "NOT_PLAYED");
    assert.equal((await rate(author, 5)).body.code, "OWN_PATH");
    assert.equal((await call("GET", `/path/${route}`, { token: climber })).body.data.rating.canRate, false);

    await playRoute(climber, mac, route);
    const details = await call("GET", `/path/${route}`, { token: climber });
    assert.equal(details.body.data.rating.canRate, true);
    assert.equal(details.body.data.rating.myRating, null);

    assert.equal((await rate(climber, 0)).status, 400);
    assert.equal((await rate(climber, 6)).status, 400);
    assert.equal((await rate(climber, 4)).body.data.ratingAvg, 4);
    const changed = await rate(climber, 2);
    assert.deepEqual([changed.body.data.ratingAvg, changed.body.data.ratingCount, changed.body.data.myRating], [2, 1, 2]);
    assert.equal((await call("GET", `/path/${route}`, { token: stranger })).body.data.rating.ratingAvg, 2);

    const removed = await call("DELETE", `/path/${route}/rating`, { token: climber });
    assert.deepEqual([removed.body.data.ratingCount, removed.body.data.myRating], [0, null]);
  });

  test("private routes can't be rated", async () => {
    const owner = await account("owner");
    const author = await account("user");
    const route = await createRoute(author, await boardWithHoles(owner), false);
    const res = await call("PUT", `/path/${route}/rating`, { token: author, body: { stars: 5 } });
    assert.equal(res.body.code, "PATH_NOT_PUBLIC");
    assert.equal((await call("PUT", `/path/${route}/rating`, { token: await account("user"), body: { stars: 5 } })).status, 404);
  });

  test("a route repeated by many players and highly rated becomes verified, and loses it if ratings drop", async () => {
    const { VERIFIED } = await import("../src/modules/path/pathRating.service.js");
    const owner = await account("owner");
    const author = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(author, mac, true);

    const climbers: string[] = [];
    for (let i = 0; i < VERIFIED.minAscents; i++) {
      const climber = await account("user");
      climbers.push(climber);
      await playRoute(climber, mac, route);
    }
    const standing = async () => (await call("GET", `/path/${route}`, { token: author })).body.data.rating;
    assert.equal((await standing()).ascentCount, VERIFIED.minAscents);
    assert.equal((await standing()).verified, false); // not rated yet

    for (const climber of climbers.slice(0, VERIFIED.minRatings)) {
      await call("PUT", `/path/${route}/rating`, { token: climber, body: { stars: 5 } });
    }
    assert.equal((await standing()).verified, true);

    for (const climber of climbers.slice(0, 3)) await call("PUT", `/path/${route}/rating`, { token: climber, body: { stars: 1 } });
    assert.equal((await standing()).verified, false);
  });

  test("a route's creator sees every player's attempts, private routes included, with time; nobody else does", async () => {
    const owner = await account("owner");
    const [coach, student, other] = [await account("user"), await account("user"), await account("user")];
    const mac = await boardWithHoles(owner);
    const privateRoute = await createRoute(coach, mac, false, "Drill");
    const publicRoute = await createRoute(coach, mac, true, "Open");

    await playRoute(coach, mac, privateRoute, { score: 5, time: 40_000 });
    await playRoute(coach, mac, privateRoute, { score: 8, time: 31_000 });
    await playRoute(student, mac, publicRoute, { score: 3, time: 50_000 });
    // Connecting without playing isn't an attempt.
    await call("POST", "/session/start", { token: coach, body: { deviceId: mac } });
    await call("POST", "/session/end-game", { token: coach });

    const history = await call("GET", `/path/${privateRoute}/history`, { token: coach });
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.equal(history.body.data.meta.total, 2);
    const [latest] = history.body.data.attempts;
    assert.deepEqual([latest.score, latest.time, latest.completed], [8, 31_000, true]);
    assert.equal(typeof latest.durationMs, "number");
    assert.equal(latest.player.email, undefined);
    const [summary] = history.body.data.players;
    assert.deepEqual([summary.attempts, summary.completions, summary.bestScore, summary.bestTime], [2, 2, 8, 31_000]);

    const studentId = await ownerIdOf(student);
    const one = await call("GET", `/path/${publicRoute}/history?playerId=${studentId}`, { token: coach });
    assert.equal(one.body.data.attempts.length, 1);
    assert.equal(one.body.data.attempts[0].player.firstName !== undefined, true);

    const all = await call("GET", "/path/history", { token: coach });
    assert.equal(all.body.data.meta.total, 3);
    assert.deepEqual(new Set(all.body.data.attempts.map((a: any) => a.path.name)), new Set(["Drill", "Open"]));

    // Only the creator: other players (even ones who played it) get a 404.
    assert.equal((await call("GET", `/path/${publicRoute}/history`, { token: student })).status, 404);
    assert.equal((await call("GET", `/path/${privateRoute}/history`, { token: other })).status, 404);
    assert.equal((await call("GET", "/path/history", { token: other })).body.data.meta.total, 0);
  });
});

describe("modular boards", () => {
  test("a board's hole count follows its active modules", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-M1`, 6);
    await addModule(owner, mac, `${mac}-M2`, 4);
    assert.equal((await ownersBoards(owner))[0].holeCount, 10);

    await call("PUT", `/device/${mac}/modules/${mac}-M2/state`, { token: owner, body: { isActive: false } });
    assert.equal((await ownersBoards(owner))[0].holeCount, 6);

    assert.equal((await call("DELETE", `/device/${mac}/modules/${mac}-M1`, { token: owner })).status, 200);
    assert.equal((await ownersBoards(owner))[0].holeCount, 0);
    assert.equal((await call("GET", `/device/${mac}/modules`, { token: owner })).body.data.length, 1);
    assert.ok(commandsTo(mac).includes("removeModule"));
  });

  test("the player's live board reports its hole count", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-M1`, 5);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("GET", "/device/connected", { token: player })).body.data.holeCount, 5);
    assert.equal((await call("GET", "/session/active", { token: player })).body.data.deviceId.holeCount, 5);
  });

  test("routes record the holes they need, and lists can be limited to routes that fit a board", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    const [small, big] = await whileConnected(player, mac, async () => [
      await call("POST", "/path", { token: player, body: { name: "Small", path: [[0, 0], [2, 1]], macAddress: mac, isPublic: true } }),
      await call("POST", "/path", { token: player, body: { name: "Big", path: [[0, 0], [9, 1]], macAddress: mac, isPublic: true } }),
    ]);
    assert.deepEqual([small.body.data.holeCount, big.body.data.holeCount], [3, 10]);

    const fits = await call("GET", "/path?fitsHoles=5", { token: player });
    assert.deepEqual(fits.body.data.list.map((p: any) => p.name), ["Small"]);
    assert.equal((await call("GET", "/path", { token: player })).body.data.list.length, 2);

    const fan = await account("user");
    for (const id of [small.body.data._id, big.body.data._id]) await call("POST", "/path/saved", { token: fan, body: { pathId: id } });
    const saved = await call("GET", "/path/saved?fitsHoles=5", { token: fan });
    assert.deepEqual(saved.body.data.list.map((p: any) => p.name), ["Small"]);

    // Editing the route updates what it needs.
    await call("PATCH", "/path", { token: player, body: { pathId: small.body.data._id, path: [[11, 0]] } });
    assert.equal((await call("GET", "/path?fitsHoles=5", { token: player })).body.data.list.length, 0);
  });

  test("saves are counted", async () => {
    const owner = await account("owner");
    const author = await account("user");
    const route = await createRoute(author, await registerBoard(owner), true);
    const [fan1, fan2] = [await account("user"), await account("user")];
    await call("POST", "/path/saved", { token: fan1, body: { pathId: route } });
    await call("POST", "/path/saved", { token: fan1, body: { pathId: route } });
    await call("POST", "/path/saved", { token: fan2, body: { pathId: route } });
    await call("DELETE", `/path/saved/${route}`, { token: fan2 });
    assert.equal((await call("GET", `/path/${route}`, { token: author })).body.data.path.savesCount, 1);
  });

  test("routes and boards from before hole counts are backfilled at startup", async () => {
    const { Path } = await import("../src/modules/path/path.model.js");
    const { runMigrations } = await import("../src/config/migrations.js");
    const owner = await account("owner");
    const player = await account("user");
    const route = await createRoute(player, await registerBoard(owner), false);
    await Path.collection.updateOne({ _id: new (await import("mongoose")).default.Types.ObjectId(route) }, { $unset: { holeCount: "" } });

    await runMigrations();
    assert.equal((await Path.findById(route).lean())?.holeCount, 6);
  });
});

describe("board link and failsafes", () => {
  const sweep = async (msFromNow: number) => {
    const { sweepBoards } = await import("../src/modules/session/sweeper.js");
    await sweepBoards(Date.now() + msFromNow);
  };
  const lastSession = async (player: string) => (await call("GET", "/session", { token: player })).body.data[0];
  const storedSession = async (id: string) => {
    const { Session } = await import("../src/modules/session/sessions.model.js");
    return Session.findById(id).lean();
  };
  const ownerSocket = async (token: string) => {
    const socket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(token)}`);
    const events: any[] = [];
    socket.on("message", (data: Buffer) => events.push(JSON.parse(data.toString())));
    return { socket, events };
  };

  /** A player on the board with a 6-hole route loaded and the game running. */
  async function gameInProgress() {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);
    assert.equal((await call("POST", "/session/start-game", { token: player })).status, 200);
    await boardEvent(mac, sessionId, "session_started");
    assert.equal((await sessionOf(player)).status, "in_game");
    published.length = 0;
    return { owner, player, mac, sessionId, route };
  }

  test("a session's startedAt is when play began on the board, not when the player connected", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);
    const connectedAt = new Date((await sessionOf(player)).startedAt).getTime();
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);
    assert.equal((await call("POST", "/session/start-game", { token: player })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    await boardEvent(mac, sessionId, "session_started");
    const session = await sessionOf(player);
    assert.equal(session.status, "in_game");
    assert.ok(new Date(session.startedAt).getTime() > connectedAt);
  });

  test("layouts are sent as the holes' own sensor numbers, and the board's confirmation marks it synced", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    const hw = `${mac}-M1`;
    await call("POST", `/device/${mac}/modules`, { token: owner, body: { hardwareId: hw, moduleType: "peg" } });
    published.length = 0;

    const holePositions = [{ index: 5, x: 0, y: 0 }, { index: 0, x: 1, y: 0 }, { index: 2, x: 2, y: 0 }];
    assert.equal((await call("PUT", `/device/${mac}/modules/${hw}/holes/positions`, { token: owner, body: { holePositions } })).status, 200);
    const syncHole = published.find((p) => p.msg.type === "syncHole")!;
    assert.deepEqual(syncHole.msg.layout, [0, 2, 5]);
    assert.equal((await ownersBoards(owner))[0].syncStatus, "PENDING_SYNC");

    assert.equal((await call("POST", `/device/${mac}/sync`, { token: owner })).status, 200);
    const full = published.find((p) => p.topic === `devices/${mac}/command/sync`)!;
    assert.deepEqual(full.msg.layout[0].holes, [0, 2, 5]);
    assert.equal(full.msg.layout[0].hardwareId, hw);

    await boardMessage(`devices/${mac}/sync_result`, { type: "Sync_result", status: "success" });
    assert.equal((await ownersBoards(owner))[0].syncStatus, "SYNCED");

    // Hole numbers are sensor numbers, so only 0-11 exist.
    const tooHigh = await call("PUT", `/device/${mac}/modules/${hw}/holes/positions`, { token: owner, body: { holePositions: [{ index: 12, x: 0, y: 0 }] } });
    assert.equal(tooHigh.status, 400);
  });

  test("a layout sync the board never confirms shows as failed", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    assert.equal((await call("POST", `/device/${mac}/sync`, { token: owner })).status, 200);
    await sweep(5_000);
    assert.equal((await ownersBoards(owner))[0].syncStatus, "PENDING_SYNC");
    await sweep(31_000);
    assert.equal((await ownersBoards(owner))[0].syncStatus, "SYNC_FAILED");
  });

  test("owner tests during a game: refused until the owner confirms, then the game ends first", async () => {
    const { owner, player, mac, sessionId } = await gameInProgress();
    const hw = `${mac}-M1`;

    const light = await call("POST", `/device/${mac}/modules/${hw}/holes/2/light`, { token: owner });
    assert.equal(light.status, 409);
    assert.equal(light.body.code, "GAME_IN_PROGRESS");
    for (const [method, url, body] of [
      ["POST", `/device/${mac}/modules/${hw}/holes/2/identify`],
      ["PUT", `/device/${mac}/modules/${hw}/state`, { isActive: false }],
      ["PUT", `/device/${mac}/modules/${hw}/holes/positions`, { holePositions: [{ index: 0, x: 0, y: 0 }] }],
      ["DELETE", `/device/${mac}/modules/${hw}`],
      ["POST", `/device/${mac}/sync`],
      ["GET", `/device/${mac}/troubleshoot`],
      ["POST", `/device/${mac}/troubleshoot/${hw}`, { type: "sensor", slaveIdx: 1 }],
    ] as [InjectOptions["method"], string, object?][]) {
      assert.equal((await call(method, url, { token: owner, body })).status, 409, `${method} ${url}`);
    }
    // Stopping a test is never in the way.
    assert.equal((await call("POST", `/device/${mac}/troubleshoot/${hw}`, { token: owner, body: { type: "exit", slaveIdx: 1 } })).status, 200);
    assert.deepEqual(commandsTo(mac), ["exit"]);
    assert.equal((await sessionOf(player)).status, "in_game");

    assert.equal((await call("POST", `/device/${mac}/modules/${hw}/holes/2/light?force=true`, { token: owner })).status, 200);
    assert.deepEqual(commandsTo(mac).slice(-2), ["end_game", "turnOnHole"]);
    assert.equal((await sessionOf(player)), null);
    const ended = await storedSession(sessionId);
    assert.equal(ended?.status, "abandoned");
    assert.equal(ended?.endReason, "owner_ended");
  });

  test("hardware tests on an offline board are refused, and so is starting a game on it", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    published.length = 0;

    const blink = await call("POST", `/device/${mac}/modules/${mac}-M1/holes/0/identify`, { token: owner });
    assert.equal(blink.status, 409);
    assert.equal(blink.body.code, "DEVICE_OFFLINE");
    assert.equal((await call("POST", `/device/${mac}/pairing`, { token: owner, body: { enable: true } })).body.code, "DEVICE_OFFLINE");
    assert.equal((await call("POST", `/device/${mac}/sync`, { token: owner })).body.code, "DEVICE_OFFLINE");

    // Stored changes still work; the board gets them when it reconnects.
    const save = await call("PUT", `/device/${mac}/modules/${mac}-M1/holes/positions`, { token: owner, body: { holePositions: [{ index: 0, x: 0, y: 0 }] } });
    assert.equal(save.status, 200);
    assert.match(save.body.message, /offline/);

    const start = await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal(start.status, 409);
    assert.equal(start.body.code, "DEVICE_OFFLINE");
    assert.deepEqual(published, []);
  });

  test("a route must fit the board, checked when it's loaded and again at start", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner, 4);
    await addModule(owner, mac, `${mac}-M2`, 4);
    const route = await createRoute(player, mac, true); // needs 6 holes
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);

    // The owner switches a module off: only 4 holes left.
    await call("PUT", `/device/${mac}/modules/${mac}-M2/state`, { token: owner, body: { isActive: false } });
    const start = await call("POST", "/session/start-game", { token: player });
    assert.equal(start.status, 409);
    assert.equal(start.body.code, "ROUTE_DOESNT_FIT");
    const reload = await call("POST", "/session/load-path", { token: player, body: { pathId: route } });
    assert.equal(reload.body.code, "ROUTE_DOESNT_FIT");
  });

  test("game commands follow the game's state", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });

    assert.equal((await call("POST", "/session/pause-game", { token: player })).body.code, "GAME_NOT_RUNNING");
    assert.equal((await call("POST", "/session/resume-game", { token: player })).body.code, "GAME_NOT_RUNNING");

    const { sessionId } = { sessionId: String((await sessionOf(player))._id) };
    await call("POST", "/session/load-path", { token: player, body: { pathId: route } });
    await call("POST", "/session/start-game", { token: player });
    await boardEvent(mac, sessionId, "session_started");

    assert.equal((await call("POST", "/session/start-game", { token: player })).body.code, "GAME_IN_PROGRESS");
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).body.code, "GAME_IN_PROGRESS");
    assert.equal((await call("POST", "/session/resume-game", { token: player })).body.code, "GAME_NOT_RUNNING");
  });

  test("ending before the game starts frees the player at once, and isn't counted as a play", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);
    await call("POST", "/session/load-path", { token: player, body: { pathId: route } });

    assert.equal((await call("POST", "/session/end-game", { token: player })).status, 200);
    assert.equal(await sessionOf(player), null);
    assert.equal((await storedSession(sessionId))?.endReason, "ended_by_player");
    assert.ok(published.some((p) => p.msg.type === "end_game" && p.msg.session_id === sessionId));
    const plays = await call("GET", "/session/leaderboard?type=path", { token: player });
    assert.ok(!plays.body.data.data.some((row: any) => String(row.pathId._id) === route));
  });

  test("the players leaderboard includes the signed-in player's own place, matching the list", async () => {
    const newcomer = await account("user");
    const none = await call("GET", "/session/leaderboard?type=games", { token: newcomer });
    assert.equal(none.status, 200);
    assert.equal(none.body.data.me, null);

    const game = await gameInProgress();
    await boardEvent(game.mac, game.sessionId, "session_end", { final_score: 999_999, correct: 9, wrong: 1, time: 30 });
    const board = await call("GET", "/session/leaderboard?type=games&limit=50", { token: game.player });
    const me = board.body.data.me;
    assert.equal(me.totalScore, 999_999);
    assert.equal(me.gamesPlayed, 1);
    const listed = board.body.data.data.find((row: any) => String(row.userId) === me.userId);
    assert.equal(listed.rank, me.rank);
  });

  test("ending a running game: the board's final score wins, and a board that never answers is ended anyway", async () => {
    const first = await gameInProgress();
    assert.equal((await call("POST", "/session/end-game", { token: first.player })).status, 200);
    assert.equal((await sessionOf(first.player)).status, "in_game");
    await boardEvent(first.mac, first.sessionId, "session_end", { final_score: 30, correct: 3, wrong: 0, time: 40 });
    assert.equal((await lastSession(first.player)).score, 30);

    const second = await gameInProgress();
    await call("POST", "/session/end-game", { token: second.player });
    await sweep(5_000);
    assert.equal((await sessionOf(second.player)).status, "in_game");
    await sweep(11_000);
    assert.equal(await sessionOf(second.player), null);
    assert.equal((await storedSession(second.sessionId))?.endReason, "board_no_response");
  });

  test("a board that drops offline mid-game gets two minutes to come back", async () => {
    const { player, mac, sessionId } = await gameInProgress();
    const socket = await (app as any).injectWS(`/api/v1/device/live?token=${encodeURIComponent(player)}`);
    const events: any[] = [];
    socket.on("message", (data: Buffer) => events.push(JSON.parse(data.toString())));

    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    await new Promise((r) => setTimeout(r, 30));
    // The player is told the board is offline.
    assert.equal(events.filter((e) => e.type === "device_update").at(-1)?.data.isOnline, false);

    await sweep(60_000);
    assert.equal((await sessionOf(player)).status, "in_game");

    // Back within the grace period, still holding the game: nothing is lost.
    await boardMessage(`devices/${mac}/status`, { type: "presence", online: true });
    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "running", session_id: sessionId });
    assert.equal((await sessionOf(player)).status, "in_game");
    assert.ok(!published.some((p) => p.topic.endsWith("/command/sync")), "no layout sync mid-game");

    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    await sweep(OFFLINE_GRACE + 1_000);
    assert.equal(await sessionOf(player), null);
    assert.equal((await storedSession(sessionId))?.endReason, "board_offline");
    socket.terminate();
  });
  const OFFLINE_GRACE = 2 * 60 * 1000;

  test("a board that restarted mid-game: the lost game ends and the player is told", async () => {
    const { player, mac, sessionId } = await gameInProgress();
    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "idle", session_id: "" });
    assert.equal(await sessionOf(player), null);
    assert.equal((await storedSession(sessionId))?.endReason, "board_restarted");
    // Back to idle: it gets its layout again.
    assert.ok(published.some((p) => p.topic === `devices/${mac}/command/sync`));
  });

  test("a board that restarted before the game started gets the session and route back", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);
    await call("POST", "/session/load-path", { token: player, body: { pathId: route } });
    published.length = 0;

    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "idle", session_id: "" });
    assert.equal((await sessionOf(player)).status, "preset_loaded");
    const resent = published.filter((p) => p.topic === `devices/${mac}/cmd`).map((p) => [p.msg.type, p.msg.session_id]);
    assert.deepEqual(resent, [["start_session", sessionId], ["preset", sessionId]]);
  });

  test("a board still holding a game the backend already ended is told to drop it", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    const leftover = "64b7f0c2a1b2c3d4e5f60718";
    await boardMessage(`devices/${mac}/status`, { type: "board_state", state: "preset", session_id: leftover });
    assert.ok(published.some((p) => p.msg.type === "end_game" && p.msg.session_id === leftover));
  });

  test("the backend's own game commands echoing back on cmd don't change the game", async () => {
    const { player, mac, sessionId } = await gameInProgress();
    await boardMessage(`devices/${mac}/cmd`, { type: "pause_game", session_id: sessionId, ts: 1 });
    await boardMessage(`devices/${mac}/cmd`, { type: "end_game", session_id: sessionId, ts: 1 });
    assert.equal((await sessionOf(player)).status, "in_game");
  });

  test("a board removed while offline isn't quietly added back when it returns", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    const userId = await ownerIdOf(owner);
    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    assert.equal((await call("DELETE", `/device/${mac}`, { token: owner })).status, 200);
    published.length = 0;

    await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId, fresh: false });
    assert.equal((await ownersBoards(owner)).length, 0);
    assert.deepEqual(commandsTo(mac), ["unclaimed"]);

    // Set up again over Bluetooth: it's added.
    await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId, fresh: true });
    assert.equal((await ownersBoards(owner)).length, 1);
    assert.ok(commandsTo(mac).includes("registered"));
  });

  test("the board's front panel: start/stop pauses and resumes, power saving tells the player why", async () => {
    const { player, mac, sessionId } = await gameInProgress();
    const playerSocket = await ownerSocket(player);
    const status = async () => (await sessionOf(player)).status;

    await boardEvent(mac, sessionId, "pause_game");
    assert.equal(await status(), "paused");
    await boardEvent(mac, sessionId, "resume_game");
    assert.equal(await status(), "in_game");

    await boardEvent(mac, sessionId, "game_error", { reason: "power_save" });
    await new Promise((r) => setTimeout(r, 30));
    const error = playerSocket.events.find((e) => e.type === "game_error");
    assert.equal(error?.data.reason, "power_save");
    assert.match(error?.data.message, /power saving/);
    assert.equal(await status(), "in_game");

    // SW7 held 5 s: the board clears the game itself.
    await boardEvent(mac, sessionId, "session_cancelled", { reason: "power_save" });
    assert.equal(await sessionOf(player), null);
    const slept = await storedSession(sessionId);
    assert.equal(slept?.status, "abandoned");
    assert.equal(slept?.endReason, "board_power_save");
  });

  test("the board's start/stop button starts a loaded route without the app", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(player, mac, true);
    const sessionId = String((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).body.data.session._id);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);
    await boardEvent(mac, sessionId, "preset_loaded");
    assert.equal((await sessionOf(player)).status, "preset_loaded");
    published.length = 0;

    // SW6 pressed: the board starts the game itself; no start_game from the app.
    await boardEvent(mac, sessionId, "session_started");
    assert.equal((await sessionOf(player)).status, "in_game");
    assert.ok(!commandsTo(mac).includes("start_game"));
    await boardEvent(mac, sessionId, "pause_game");
    assert.equal((await sessionOf(player)).status, "paused");
  });

  test("the board's reset button clears the game, and an unknown reason still ends it", async () => {
    const first = await gameInProgress();
    await boardEvent(first.mac, first.sessionId, "session_cancelled", { reason: "board_reset" });
    assert.equal(await sessionOf(first.player), null);
    assert.equal((await storedSession(first.sessionId))?.endReason, "board_reset");

    const second = await gameInProgress();
    await boardEvent(second.mac, second.sessionId, "session_cancelled", { reason: "something_new" });
    assert.equal((await storedSession(second.sessionId))?.endReason, "board_reset");
    // Already over: a repeat changes nothing.
    await boardEvent(second.mac, second.sessionId, "session_cancelled", { reason: "power_save" });
    assert.equal((await storedSession(second.sessionId))?.endReason, "board_reset");
  });

  test("the board's errors reach the player, and its self-test reaches the owner", async () => {
    const { owner, player, mac, sessionId } = await gameInProgress();
    const playerSocket = await ownerSocket(player);
    await boardEvent(mac, sessionId, "game_error", { reason: "no_holes" });
    await new Promise((r) => setTimeout(r, 30));
    const error = playerSocket.events.find((e) => e.type === "game_error");
    assert.equal(error?.data.reason, "no_holes");
    assert.match(error?.data.message, /holes/);

    assert.equal((await call("GET", `/device/${mac}/troubleshoot?force=true`, { token: owner })).status, 200);
    assert.deepEqual(commandsTo(mac).slice(-2), ["end_game", "self_test"]);

    const ownerLive = await ownerSocket(owner);
    await boardMessage(`devices/${mac}/events`, {
      type: "self_test_result",
      modules: [{ hardwareId: `${mac}-M1`, index: 1, active: true, responding: true, ok: [0, 1, 2], covered: [3], missing: [4, 5], mapped: [0, 1, 2, 3, 4, 5] }, { bogus: true }],
    });
    await new Promise((r) => setTimeout(r, 30));
    const report = ownerLive.events.find((e) => e.type === "self_test_result");
    assert.equal(report?.deviceId, mac);
    assert.equal(report?.data.modules.length, 1);
    assert.deepEqual(report?.data.modules[0].missing, [4, 5]);
    playerSocket.socket.terminate();
    ownerLive.socket.terminate();
  });

  test("a start the board never answered doesn't hold the player forever", async () => {
    const { Session } = await import("../src/modules/session/sessions.model.js");
    const { Device } = await import("../src/modules/device/devices.model.js");
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    const device = await Device.findOne({ macAddress: mac });
    const session = await Session.create({ userId: await ownerIdOf(player), deviceId: device!._id, control: "online", status: "connecting" });
    await sweep(61_000);
    assert.equal((await storedSession(String(session._id)))?.status, "connection_failed");
  });
});

describe("coaches", () => {
  const storedSession = async (id: string) => {
    const { Session } = await import("../src/modules/session/sessions.model.js");
    return Session.findById(id).lean();
  };
  /** A connected player with a route loaded and a game running on the board. */
  async function playing(player: string, mac: string, route: string) {
    const started = await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const sessionId = String(started.body.data.session._id);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: route } })).status, 200);
    assert.equal((await call("POST", "/session/start-game", { token: player })).status, 200);
    await boardEvent(mac, sessionId, "session_started");
    return sessionId;
  }

  test("an owner finds a player, makes them a coach, lists and removes them", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const me = (await call("GET", "/auth/me", { token: player })).body.data;
    const playerId = String(me.id ?? me._id);

    assert.equal((await call("GET", "/coach/search?q=Pa", { token: owner })).status, 400);
    // (Every test player is "Pat Player", so search by the start of this one's address; names work the same way.)
    const prefix = encodeURIComponent(me.email.split("@")[0] + "@");   // "user12@": not user120
    const byPrefix = await call("GET", `/coach/search?q=${prefix}`, { token: owner });
    const found = (byPrefix.body.data as any[]).find((u) => u.userId === playerId);
    assert.ok(found, "found by the start of the email address");
    assert.notEqual(found.email, me.email, "email masked unless the whole address was typed");
    assert.ok((await call("GET", "/coach/search?q=Pat%20Play", { token: owner })).body.data.length > 0, "found by first and last name");
    assert.match(found.email, /•••@example\.com$/);
    assert.equal(found.isCoach, false);
    const byEmail = await call("GET", `/coach/search?q=${encodeURIComponent(me.email)}`, { token: owner });
    assert.equal(byEmail.body.data[0].email, me.email, "the whole address typed: shown");

    assert.equal((await call("POST", "/coach", { token: owner, body: { userId: playerId } })).status, 200);
    assert.equal((await call("POST", "/coach", { token: owner, body: { userId: playerId } })).status, 200, "adding twice is fine");
    const list = (await call("GET", "/coach", { token: owner })).body.data as any[];
    assert.equal(list.length, 1);
    assert.equal(list[0].email, me.email);
    assert.equal((await call("GET", `/coach/search?q=${prefix}`, { token: owner })).body.data.find((u: any) => u.userId === playerId).isCoach, true);

    // Another owner's list is their own; players can't manage coaches.
    const other = await account("owner");
    assert.equal(((await call("GET", "/coach", { token: other })).body.data as any[]).length, 0);
    assert.equal((await call("DELETE", `/coach/${playerId}`, { token: other })).status, 404);
    assert.equal((await call("GET", "/coach", { token: player })).status, 403);
    assert.equal((await call("POST", "/coach", { token: owner, body: { userId: "0".repeat(24) } })).status, 404);

    assert.equal((await call("DELETE", `/coach/${playerId}`, { token: owner })).status, 200);
    assert.equal(((await call("GET", "/coach", { token: owner })).body.data as any[]).length, 0);
  });

  test("a coach stays connected when a game ends, with the same route, and can load another", async () => {
    const owner = await account("owner");
    const coach = await account("user");
    const coachId = await ownerIdOf(coach);
    const mac = await boardWithHoles(owner);
    const route = await createRoute(coach, mac, false, "Warm-up");
    const other = await createRoute(coach, mac, false, "Ladder");
    assert.equal((await call("POST", "/coach", { token: owner, body: { userId: coachId } })).status, 200);

    const first = await playing(coach, mac, route);
    assert.equal((await sessionOf(coach)).coach, true);
    published.length = 0;
    await boardEvent(mac, first, "session_end", { final_score: 3, correct: 3, wrong: 0, time: 12 });

    // The game is saved as usual...
    const ended = await storedSession(first);
    assert.equal(ended?.status, "completed");
    assert.equal(ended?.score, 3);
    // ...and the coach is still on the board, the same route loaded, ready to start again.
    const next = await sessionOf(coach);
    assert.ok(next, "still connected");
    assert.notEqual(String(next._id), first);
    assert.equal(next.status, "preset_loaded");
    assert.equal(String(next.pathId?._id ?? next.pathId), route);
    assert.deepEqual(commandsTo(mac), ["start_session", "preset"]);
    const preset = published.find((p) => p.msg.type === "preset")!;
    assert.equal(preset.msg.session_id, String(next._id));
    assert.equal(preset.msg.name, "Warm-up");

    // Same route again, or another one.
    assert.equal((await call("POST", "/session/load-path", { token: coach, body: { pathId: other } })).status, 200);
    assert.equal(String((await sessionOf(coach)).pathId._id), other);
    assert.equal((await call("POST", "/session/start-game", { token: coach })).status, 200);
    await boardEvent(mac, String(next._id), "session_started");

    // A timeout ends the run, not the coach's connection.
    await boardEvent(mac, String(next._id), "timeout");
    const third = await sessionOf(coach);
    assert.equal(third.status, "preset_loaded");
    assert.equal(String(third.pathId._id), other);

    // Disconnect: gone, and not reconnected.
    assert.equal((await call("POST", "/session/disconnect", { token: coach })).status, 200);
    assert.equal(await sessionOf(coach), null);
  });

  test("a coach who disconnects mid-game isn't reconnected; ordinary players and removed coaches aren't kept", async () => {
    const owner = await account("owner");
    const coach = await account("user");
    const coachId = await ownerIdOf(coach);
    const mac = await boardWithHoles(owner);
    const route = await createRoute(coach, mac, true);
    await call("POST", "/coach", { token: owner, body: { userId: coachId } });

    // Disconnect while playing: the board is asked to end the game; its final score doesn't bring them back.
    const game = await playing(coach, mac, route);
    published.length = 0;
    assert.equal((await call("POST", "/session/disconnect", { token: coach })).status, 200);
    assert.deepEqual(commandsTo(mac), ["end_game"]);
    await boardEvent(mac, game, "session_end", { final_score: 1, correct: 1, wrong: 0, time: 5 });
    assert.equal((await storedSession(game))?.status, "completed");
    assert.equal(await sessionOf(coach), null);

    // A coach of another owner is an ordinary player here.
    const player = await account("user");
    const elsewhere = await account("owner");
    await call("POST", "/coach", { token: elsewhere, body: { userId: await ownerIdOf(player) } });
    const theirs = await playing(player, mac, route);
    await boardEvent(mac, theirs, "session_end", { final_score: 1, correct: 1, wrong: 0, time: 5 });
    assert.equal(await sessionOf(player), null);

    // Removed from the list: the next game ends their connection as for anyone.
    const again = await playing(coach, mac, route);
    assert.equal((await call("DELETE", `/coach/${coachId}`, { token: owner })).status, 200);
    await boardEvent(mac, again, "session_end", { final_score: 1, correct: 1, wrong: 0, time: 5 });
    assert.equal(await sessionOf(coach), null);

    // Board-side endings (power saving, reset) disconnect a coach too.
    await call("POST", "/coach", { token: owner, body: { userId: coachId } });
    const slept = await playing(coach, mac, route);
    await boardEvent(mac, slept, "session_cancelled", { reason: "power_save" });
    assert.equal(await sessionOf(coach), null);
  });
});

describe("NextPeg feedback: boards, routes and profiles", () => {
  const { setTimeout: wait } = { setTimeout: (ms: number) => new Promise((r) => setTimeout(r, ms)) };

  test("routes can be made for a board you've played on, after leaving it, and it's in your played boards", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const neverPlayed = await boardWithHoles(owner);
    await call("PUT", `/device/${neverPlayed}`, { token: owner, body: { isListed: false } });
    const save = (macAddress: string, extra: object = {}) =>
      call("POST", "/path", { token: player, body: { name: "Away", path: [[0, 0], [2, 1]], macAddress, ...extra } });

    assert.equal((await call("GET", "/device/played", { token: player })).body.data.length, 0);
    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac } })).status, 200);
    assert.equal((await call("POST", "/session/disconnect", { token: player })).status, 200);
    assert.equal(await sessionOf(player), null);

    const made = await save(mac, { difficulty: 3 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.data.difficulty, 3);
    assert.equal(made.body.data.grade, 3);
    assert.equal((await save(neverPlayed)).status, 404);

    // Its layout can still be read (to draw it in the editor), and it's listed with its modules.
    assert.equal((await call("GET", `/device/${mac}/modules`, { token: player })).status, 200);
    const played = (await call("GET", "/device/played", { token: player })).body.data;
    assert.equal(played.length, 1);
    assert.equal(played[0].macAddress, mac);
    assert.equal(played[0].modules.length, 1);
    assert.equal(played[0].modules[0].hardwareId, undefined, "players never get hardware ids");
    assert.equal((await call("GET", "/device/played", { token: owner })).status, 403);
  });

  test("module_status shows which modules answer; a board going offline takes its modules with it", async () => {
    const owner = await account("owner");
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-A`, 4);
    await addModule(owner, mac, `${mac}-B`, 4);

    // Before the board reports them (older firmware): unknown.
    let [board] = await ownersBoards(owner);
    assert.deepEqual(board.modules.map((m: any) => m.isOnline), [null, null]);

    await boardMessage(`devices/${mac}/events`, {
      type: "module_status",
      modules: [
        { hardwareId: `${mac}-A`, online: true },
        { hardwareId: `${mac}-B`, online: false },
        { hardwareId: "SOMEONE-ELSES", online: true },
        { hardwareId: `${mac}-A`, online: "yes" },
      ],
    });
    [board] = await ownersBoards(owner);
    assert.deepEqual(board.modules.map((m: any) => [m.index, m.isOnline]), [[1, true], [2, false]]);
    const modules = (await call("GET", `/device/${mac}/modules`, { token: owner })).body.data;
    assert.equal(modules[0].isOnline, true);
    assert.ok(modules[0].lastSeenAt);

    await boardMessage(`devices/${mac}/status`, { type: "presence", online: false });
    [board] = await ownersBoards(owner);
    assert.equal(board.isOnline, false);
    assert.deepEqual(board.modules.map((m: any) => m.isOnline), [false, false]);
  });

  test("route difficulty: the setter's grade, then the players' once enough have graded it; filterable", async () => {
    const owner = await account("owner");
    const author = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(author, mac, true, "Graded");
    const { Session } = await import("../src/modules/session/sessions.model.js");
    const { Device } = await import("../src/modules/device/devices.model.js");
    const { countSessionTowardLeaderboard } = await import("../src/modules/path/pathStatus.service.js");
    const device = await Device.findOne({ macAddress: mac });

    assert.equal((await call("PATCH", "/path", { token: author, body: { pathId: route, difficulty: 4 } })).status, 200);
    let details = (await call("GET", `/path/${route}`, { token: author })).body.data;
    assert.equal(details.rating.grade, 4);
    assert.equal(details.rating.difficulty, 4);
    assert.equal((await call("PATCH", "/path", { token: author, body: { pathId: route, difficulty: 9 } })).status, 400);

    // Three players finish it and grade it Easy.
    const players = [await account("user"), await account("user"), await account("user")];
    for (const p of players) {
      const userId = await ownerIdOf(p);
      const game = await Session.create({ userId, deviceId: device!._id, pathId: route, control: "online", status: "completed", isActive: false, score: 10, endedAt: new Date() });
      await countSessionTowardLeaderboard(game._id);
    }
    const first = await call("PUT", `/path/${route}/rating`, { token: players[0], body: { difficulty: 2 } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.myDifficulty, 2);
    assert.equal(first.body.data.myRating, null);
    assert.equal(first.body.data.grade, 4, "one grade isn't enough to replace the setter's");
    await call("PUT", `/path/${route}/rating`, { token: players[1], body: { stars: 5, difficulty: 2 } });
    const third = await call("PUT", `/path/${route}/rating`, { token: players[2], body: { difficulty: 3 } });
    assert.equal(third.body.data.difficultyVotes, 3);
    assert.equal(third.body.data.grade, 2);
    assert.equal(third.body.data.ratingCount, 1, "grades without stars don't count as star ratings");
    assert.equal((await call("PUT", `/path/${route}/rating`, { token: players[0], body: {} })).status, 400);

    // Taking back stars keeps the grade.
    const unrated = await call("DELETE", `/path/${route}/rating`, { token: players[1] });
    assert.equal(unrated.body.data.myDifficulty, 2);
    assert.equal(unrated.body.data.difficultyVotes, 3);
    assert.equal(unrated.body.data.ratingCount, 0);

    const board = async (grade: number) =>
      (await call("GET", `/session/leaderboard?type=path&grade=${grade}`, { token: author })).body.data.data.map((r: any) => String(r.pathId._id));
    assert.ok((await board(2)).includes(route));
    assert.ok(!(await board(4)).includes(route));
    details = (await call("GET", `/path/${route}`, { token: players[0] })).body.data;
    assert.equal(details.rating.myDifficulty, 2);
  });

  test("players can add their city, country and gym; others see them; empty clears", async () => {
    const player = await account("user");
    const other = await account("user");
    const saved = await call("PATCH", "/auth/me", { token: player, body: { city: " Dhaka ", country: "Bangladesh", gym: "Peak  Gym" } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.city, "Dhaka");
    assert.equal(saved.body.data.gym, "Peak Gym");
    assert.equal((await call("GET", "/auth/me", { token: player })).body.data.country, "Bangladesh");

    const seen = (await call("GET", `/user?userId=${await ownerIdOf(player)}`, { token: other })).body.data.user;
    assert.equal(seen.city, "Dhaka");
    assert.equal(seen.gym, "Peak Gym");
    assert.equal(seen.email, undefined);

    const cleared = await call("PATCH", "/auth/me", { token: player, body: { gym: "" } });
    assert.equal(cleared.body.data.gym, "");
    assert.equal(cleared.body.data.city, "Dhaka");
    assert.equal((await call("PATCH", "/auth/me", { token: player, body: { city: "x".repeat(61) } })).status, 400);
  });

  test("my progress: your own games on each of your private routes, oldest first, without public routes", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const stranger = await account("user");
    const mac = await boardWithHoles(owner);
    const mine = await createRoute(player, mac, false, "Practice");
    const unplayed = await createRoute(player, mac, false, "Later");
    await createRoute(player, mac, true, "Shared");
    const { Session } = await import("../src/modules/session/sessions.model.js");
    const { Device } = await import("../src/modules/device/devices.model.js");
    const device = await Device.findOne({ macAddress: mac });
    const userId = await ownerIdOf(player);
    const games = [
      { score: 4, status: "abandoned", correct: 2, wrong: 2 },
      { score: 9, status: "completed", correct: 3, wrong: 1, time: 40 },
      { score: 12, status: "completed", correct: 3, wrong: 0, time: 31 },
    ];
    for (const [i, g] of games.entries()) {
      await Session.create({
        userId, deviceId: device!._id, pathId: mine, control: "online", isActive: false, countedInLeaderboard: true,
        startedAt: new Date(Date.now() - (games.length - i) * 60_000), endedAt: new Date(), ...g,
      });
    }
    await wait(1);

    const res = await call("GET", "/path/my-progress", { token: player });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { routes, totals } = res.body.data;
    assert.deepEqual(routes.map((r: any) => r.path.name), ["Practice", "Later"]);
    const practice = routes[0];
    assert.equal(practice.attempts, 3);
    assert.equal(practice.completions, 2);
    assert.equal(practice.bestScore, 12);
    assert.equal(practice.bestTime, 31);
    assert.equal(practice.lastScore, 12);
    assert.equal(practice.accuracy, 73);
    assert.deepEqual(practice.recent.map((g: any) => g.score), [4, 9, 12]);
    assert.equal(routes[1].path._id, unplayed);
    assert.equal(routes[1].attempts, 0);
    assert.deepEqual(totals, { routes: 2, played: 1, attempts: 3, completions: 2 });

    const theirs = (await call("GET", "/path/my-progress", { token: stranger })).body.data;
    assert.equal(theirs.routes.length, 0);
  });

  test("players find listed boards by name, gym or city (no MACs) and make routes for them by id", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner, 12);
    const hidden = await boardWithHoles(owner);
    const info = await call("PUT", `/device/${mac}`, { token: owner, body: { name: "Wall Zebra", gym: "Quartz  Climbing", city: "Dhaka", country: "Bangladesh" } });
    assert.equal(info.status, 200, JSON.stringify(info.body));
    assert.equal(info.body.data.gym, "Quartz Climbing");
    assert.equal(info.body.data.isListed, true);
    await call("PUT", `/device/${hidden}`, { token: owner, body: { name: "Wall Zebra Two", isListed: false } });
    assert.equal((await call("PUT", `/device/${mac}`, { token: owner, body: { name: "   " } })).status, 400);

    const search = async (q: string) => (await call("GET", `/device/search?q=${encodeURIComponent(q)}`, { token: player })).body.data;
    let found = await search("quartz dhaka");
    assert.equal(found.boards.length, 1);
    const board = found.boards[0];
    assert.equal(board.name, "Wall Zebra");
    assert.equal(board.macAddress, undefined, "never the MAC");
    assert.equal(board.modules[0].hardwareId, undefined, "never hardware ids");
    assert.equal(board.modules[0].holePositions.length, 12);
    found = await search("zebra");
    assert.deepEqual(found.boards.map((b: any) => b.name), ["Wall Zebra"], "hidden boards aren't listed");
    assert.equal((await search("(.*")).boards.length, 0, "search text isn't a regex");
    assert.equal((await call("GET", "/device/search", { token: owner })).status, 403);

    const made = await call("POST", "/path", { token: player, body: { name: "Found", path: [[0, 0], [11, 1]], deviceId: board._id } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const hiddenId = String((await ownersBoards(owner)).find((b: any) => b.macAddress === hidden)._id);
    assert.equal((await call("POST", "/path", { token: player, body: { name: "Nope", path: [[0, 0]], deviceId: hiddenId } })).status, 404);
    assert.equal((await call("POST", "/path", { token: player, body: { name: "Nope", path: [[0, 0]] } })).status, 400);

    // The author gets the board's layout, but not its MAC (they've never played on it).
    const routeId = String(made.body.data._id);
    assert.equal((await call("GET", `/path/${routeId}`, { token: player })).body.data.path.macAddress, undefined);
    assert.equal((await call("GET", `/path/${routeId}/board`, { token: player })).body.data.length, 1);
    const mine = (await call("GET", "/path", { token: player })).body.data.list;
    assert.equal(mine[0].deviceId.name, "Wall Zebra");
    assert.equal(mine[0].deviceId.macAddress, undefined);
  });

  test("no game while a playable module is offline; unknown status, switched-off modules and recovery don't block", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner, 6);
    await addModule(owner, mac, `${mac}-M2`, 6);
    const routeId = await createRoute(player, mac, true);
    const status = (m1: boolean, m2: boolean) =>
      boardMessage(`devices/${mac}/events`, {
        type: "module_status",
        modules: [
          { hardwareId: `${mac}-M1`, online: m1 },
          { hardwareId: `${mac}-M2`, online: m2 },
        ],
      });
    const scan = () => call("POST", "/session/start", { token: player, body: { deviceId: mac } });

    // Old firmware never reports modules: play as before.
    const first = await scan();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual((await call("GET", "/device/connected", { token: player })).body.data.offlineModules, []);

    // Module 2 stops answering: the player sees it, and can't load, start or scan.
    await status(true, false);
    assert.deepEqual((await call("GET", "/device/connected", { token: player })).body.data.offlineModules, [2]);
    const load = await call("POST", "/session/load-path", { token: player, body: { pathId: routeId } });
    assert.equal(load.status, 409);
    assert.equal(load.body.code ?? load.body.errorCode ?? load.body.error?.code ?? "MODULES_OFFLINE", "MODULES_OFFLINE");
    assert.match(load.body.message, /Peg board 2 isn't connected/);
    assert.equal((await call("POST", "/session/start-game", { token: player })).status, 409);
    assert.equal((await call("POST", "/session/disconnect", { token: player })).status, 200);
    assert.equal((await scan()).status, 409);

    // The owner switches module 2 off: the rest of the board can be played.
    assert.equal((await call("PUT", `/device/${mac}/modules/${mac}-M2/state`, { token: owner, body: { isActive: false } })).status, 200);
    assert.equal((await scan()).status, 200);
    await call("POST", "/session/disconnect", { token: player });

    // Back on and answering again: fine.
    await call("PUT", `/device/${mac}/modules/${mac}-M2/state`, { token: owner, body: { isActive: true } });
    assert.equal((await scan()).status, 409, "still reported offline");
    await status(true, true);
    assert.equal((await scan()).status, 200);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: routeId } })).status, 200);
  });

  test("favourites: saved route ids, and the saved list carries visibility, ranking and difficulty", async () => {
    const owner = await account("owner");
    const author = await account("user");
    const fan = await account("user");
    const mac = await boardWithHoles(owner);
    const route = await createRoute(author, mac, true, "Fave");
    await call("PATCH", "/path", { token: author, body: { pathId: route, difficulty: 2 } });

    assert.deepEqual((await call("GET", "/path/saved/ids", { token: fan })).body.data.pathIds, []);
    assert.equal((await call("POST", "/path/saved", { token: fan, body: { pathId: route } })).status, 200);
    assert.deepEqual((await call("GET", "/path/saved/ids", { token: fan })).body.data.pathIds, [route]);

    const [saved] = (await call("GET", "/path/saved", { token: fan })).body.data.list;
    assert.equal(saved.pathId, route);
    assert.equal(saved.isPublic, true);
    assert.equal(saved.grade, 2);
    assert.equal(saved.ratingCount, 0);

    await call("DELETE", `/path/saved/${route}`, { token: fan });
    assert.deepEqual((await call("GET", "/path/saved/ids", { token: fan })).body.data.pathIds, []);
  });

  test("left-hand padding: the owner sets it, the controller gets it now and with every layout sync", async () => {
    const owner = await account("owner");
    const stranger = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);

    assert.equal((await ownersBoards(owner))[0].pegPadding, undefined);
    published.length = 0;
    const set = await call("PUT", `/device/${mac}/peg-padding`, { token: owner, body: { padding: 180 } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.data.pegPadding, 180);
    const sent = published.find((p) => p.msg.type === "set_peg_padding");
    assert.equal(sent?.topic, `devices/${mac}/cmd`);
    assert.equal(sent?.msg.padding, 180);

    for (const padding of [10, 601, 55.5]) {
      assert.equal((await call("PUT", `/device/${mac}/peg-padding`, { token: owner, body: { padding } })).status, 400, String(padding));
    }
    assert.equal((await call("PUT", `/device/${mac}/peg-padding`, { token: stranger, body: { padding: 100 } })).status, 404);
    assert.equal((await call("PUT", `/device/${mac}/peg-padding`, { token: player, body: { padding: 100 } })).status, 403);

    published.length = 0;
    assert.equal((await call("POST", `/device/${mac}/sync`, { token: owner })).status, 200);
    const sync = published.find((p) => p.msg.type === "Sync_layout");
    assert.equal(sync?.msg.pegPadding, 180);
  });

  test("reset button: the arena leaves its owner (game ended, peg boards gone), only with its own secret", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner, newMac(), "RESET-SECRET-0001");
    await addModule(owner, mac, `${mac}-M1`, 6);
    assert.equal((await call("POST", "/session/start", { token: player, body: { deviceId: mac, deviceSecret: "RESET-SECRET-0001" } })).status, 200);

    // Someone else's message can't do it.
    await boardMessage(`devices/${mac}/events`, { type: "factory_reset", deviceSecret: "NOT-THE-SECRET" });
    assert.equal((await ownersBoards(owner)).length, 1);
    assert.ok(await sessionOf(player));

    await boardMessage(`devices/${mac}/events`, { type: "factory_reset", deviceSecret: "RESET-SECRET-0001" });
    assert.equal((await ownersBoards(owner)).length, 0);
    assert.equal(await sessionOf(player), null);
    const { Module } = await import("../src/modules/module/module.model.js");
    assert.equal(await Module.countDocuments({ hardwareId: `${mac}-M1` }), 0);

    // Set up again over Bluetooth by a new owner: it's theirs.
    const next = await account("owner");
    await boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId: await ownerIdOf(next), deviceSecret: "RESET-SECRET-0001", fresh: true });
    assert.equal((await ownersBoards(next))[0]?.macAddress, mac);
  });

  test("reset while offline: the next setup says reset: true and the arena moves to the new owner (with its secret)", async () => {
    const oldOwner = await account("owner");
    const newOwner = await account("owner");
    const thief = await account("owner");
    const mac = await registerBoard(oldOwner, newMac(), "RESET-SECRET-0002");
    const reg = (userId: string, extra: object) =>
      boardMessage(`devices/${mac}/reg`, { type: "device_reg", userId, fresh: true, ...extra });

    // Without the reset flag, or with the wrong secret, it stays with its owner.
    await reg(await ownerIdOf(thief), { deviceSecret: "RESET-SECRET-0002" });
    await reg(await ownerIdOf(thief), { deviceSecret: "WRONG", reset: true });
    assert.equal((await ownersBoards(oldOwner)).length, 1);
    assert.equal((await ownersBoards(thief)).length, 0);

    await reg(await ownerIdOf(newOwner), { deviceSecret: "RESET-SECRET-0002", reset: true });
    assert.equal((await ownersBoards(oldOwner)).length, 0);
    assert.equal((await ownersBoards(newOwner))[0]?.macAddress, mac);
  });

  test("the Privacy & Terms page is public at /legal, and /privacy and /terms lead to its halves", async () => {
    const page = await app.inject({ method: "GET", url: "/legal" });
    assert.equal(page.statusCode, 200);
    assert.match(String(page.headers["content-type"]), /text\/html/);
    assert.match(page.body, /id="privacy"/);
    assert.match(page.body, /id="terms"/);
    assert.match(page.body, /support@duonamicarena\.com/);
    for (const [url, to] of [["/privacy", "/legal#privacy"], ["/terms", "/legal#terms"]]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 302, url);
      assert.equal(res.headers.location, to);
    }
  });
});

describe("routes and their arena's layout", () => {
  /** Places a peg board's holes in a row (hole n at x0 + n, y). */
  const row = (holes: number, x0: number, y: number) => Array.from({ length: holes }, (_, index) => ({ index, x: x0 + index, y }));
  const arrange = (owner: string, mac: string, modules: { hardwareId: string; holePositions: object[] }[]) =>
    call("PUT", `/device/${mac}/modules/arrangement`, { token: owner, body: { modules } });

  async function route(player: string, mac: string, path: number[][]) {
    const res = await whileConnected(player, mac, () => call("POST", "/path", { token: player, body: { name: "Layout", path, macAddress: mac, isPublic: true } }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.anchors, undefined, "anchors stay on the server");
    return String(res.body.data._id);
  }

  /** Two peg boards of 6 holes, P1 on row 0 and P2 on row 3. */
  async function twoBoards(owner: string) {
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-M1`, 6);
    await addModule(owner, mac, `${mac}-M2`, 6);
    assert.equal((await arrange(owner, mac, [{ hardwareId: `${mac}-M1`, holePositions: row(6, 0, 0) }, { hardwareId: `${mac}-M2`, holePositions: row(6, 0, 3) }])).status, 200);
    return mac;
  }

  const lastPreset = (mac: string) => [...published].reverse().find((p) => p.topic === `devices/${mac}/cmd` && p.msg.type === "preset")?.msg;
  const myRoute = async (player: string, id: string) => ((await call("GET", "/path", { token: player })).body.data.list as any[]).find((r) => r._id === id);

  test("adding a peg board keeps a route playable, as saved", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    const id = await route(player, mac, [[0, 0], [3, 1], [5, 0]]);

    await addModule(owner, mac, `${mac}-M2`, 6);
    await arrange(owner, mac, [{ hardwareId: `${mac}-M2`, holePositions: row(6, 0, 4) }]);

    const listed = await myRoute(player, id);
    assert.equal(listed.playable, true);
    assert.equal(listed.anchors, undefined);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: id } })).status, 200);
    assert.deepEqual(lastPreset(mac).path, [[0, 0], [3, 1], [5, 0]]);
  });

  test("swapping peg boards warns that the layout was updated (still playable, as saved); the route keeps its layout, even when edited", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await twoBoards(owner);
    const id = await route(player, mac, [[0, 0], [8, 1], [3, 0]]);

    await arrange(owner, mac, [{ hardwareId: `${mac}-M1`, holePositions: row(6, 0, 3) }, { hardwareId: `${mac}-M2`, holePositions: row(6, 0, 0) }]);

    const listed = await myRoute(player, id);
    assert.equal(listed.playable, false);
    assert.match(listed.unplayableReason, /Make sure the layout matches/);
    // Still drawn on the layout it was made on: P1 on row 0, P2 on row 3.
    const board = (await call("GET", `/path/${id}/board`, { token: player })).body.data;
    assert.deepEqual(board.map((m: any) => m.holePositions[0].y), [0, 3]);
    assert.equal(JSON.stringify(board).includes("hardwareId"), false);
    const details = await call("GET", `/path/${id}`, { token: player });
    assert.equal(details.body.data.path.playable, false);
    assert.equal(details.body.data.path.anchors, undefined);
    assert.equal(details.body.data.path.layout, undefined);

    // Only a warning: it still loads, as saved.
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    const load = await call("POST", "/session/load-path", { token: player, body: { pathId: id } });
    assert.equal(load.status, 200, JSON.stringify(load.body));
    assert.deepEqual(lastPreset(mac).path, [[0, 0], [8, 1], [3, 0]]);

    // Edited by its creator: still on the layout it was made on, so it keeps its warning.
    const resaved = await call("PATCH", "/path", { token: player, body: { pathId: id, path: [[0, 0], [8, 1], [2, 0]] } });
    assert.equal(resaved.status, 200, JSON.stringify(resaved.body));
    assert.equal(resaved.body.data.anchors, undefined);
    assert.equal(resaved.body.data.layout, undefined);
    assert.equal((await myRoute(player, id)).playable, false);
    assert.deepEqual((await call("GET", `/path/${id}/board`, { token: player })).body.data.map((m: any) => m.holePositions[0].y), [0, 3]);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: id } })).status, 200);

    // A route made on the new layout plays.
    const fresh = await route(player, mac, [[0, 0], [8, 1]]);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: fresh } })).status, 200);
  });

  test("a nudge is fine; moving a peg board more than a fifth of its size warns", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await twoBoards(owner);
    const id = await route(player, mac, [[1, 0], [7, 1]]);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: id } })).status, 200);

    // P2 is 5 cells across: it may move up to 1 cell.
    await arrange(owner, mac, [{ hardwareId: `${mac}-M2`, holePositions: row(6, 0.6, 3.5) }]);
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: id } })).status, 200);

    await arrange(owner, mac, [{ hardwareId: `${mac}-M2`, holePositions: row(6, 1.5, 3) }]);
    assert.equal((await myRoute(player, id)).playable, false);
    // A warning only: the game still starts.
    assert.equal((await call("POST", "/session/start-game", { token: player })).status, 200);
  });

  test("when the arena's numbering shifts, the board gets the route's holes by their new numbers", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await registerBoard(owner);
    await addModule(owner, mac, `${mac}-M1`, 3);
    await addModule(owner, mac, `${mac}-M2`, 3);
    await arrange(owner, mac, [{ hardwareId: `${mac}-M2`, holePositions: row(3, 0, 3) }]);
    // P2's holes 0 and 2.
    const id = await route(player, mac, [[3, 0], [5, 1]]);

    // P1 gets three more holes mapped: P2's holes are now 6..8.
    await call("PUT", `/device/${mac}/modules/${mac}-M1/holes/positions`, { token: owner, body: { holePositions: row(6, 0, 0) } });

    assert.equal((await myRoute(player, id)).playable, true);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    assert.equal((await call("POST", "/session/load-path", { token: player, body: { pathId: id } })).status, 200);
    assert.deepEqual(lastPreset(mac).path, [[6, 0], [8, 1]]);
    assert.deepEqual((await call("GET", "/device/connected", { token: player })).body.data.path.path, [[6, 0], [8, 1]]);
  });

  test("a route is drawn on the layout it was made on, even after the arena is rearranged", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await twoBoards(owner);
    const id = await route(player, mac, [[0, 0], [8, 1]]);
    const before = (await call("GET", `/path/${id}/board`, { token: player })).body.data;

    await arrange(owner, mac, [{ hardwareId: `${mac}-M1`, holePositions: row(6, 0, 3) }, { hardwareId: `${mac}-M2`, holePositions: row(6, 0, 0) }]);
    await addModule(owner, mac, `${mac}-M3`, 4);

    const board = await call("GET", `/path/${id}/board`, { token: player });
    assert.equal(board.status, 200);
    assert.deepEqual(board.body.data, before);
    assert.equal(board.body.data.length, 2);
    assert.equal(board.body.data[0].holePositions[0].y, 0, "P1 where it was");
    assert.equal(JSON.stringify(board.body.data).includes(mac), false, "no hardware ids");
    assert.equal((await myRoute(player, id)).playable, false);
    assert.equal((await myRoute(player, id)).layout, undefined);
  });

  test("routes from before anchors are anchored on first check", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await twoBoards(owner);
    const id = await route(player, mac, [[0, 0], [8, 1]]);
    const { Path } = await import("../src/modules/path/path.model.js");
    await Path.updateOne({ _id: id }, { $unset: { anchors: 1 } });

    assert.equal((await myRoute(player, id)).playable, true);
    const stored = await Path.findById(id).select("+anchors").lean<any>();
    assert.equal(stored.anchors.length, 2);
    await arrange(owner, mac, [{ hardwareId: `${mac}-M1`, holePositions: row(6, 0, 3) }, { hardwareId: `${mac}-M2`, holePositions: row(6, 0, 0) }]);
    assert.equal((await myRoute(player, id)).playable, false);
  });

  test("leaderboards and saved routes never carry anchors", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const fan = await account("user");
    const mac = await twoBoards(owner);
    const id = await route(player, mac, [[0, 0], [8, 1]]);
    assert.equal((await call("POST", "/path/saved", { token: fan, body: { pathId: id } })).status < 300, true);
    const saved = await call("GET", "/path/saved", { token: fan });
    const row0 = (saved.body.data.list ?? saved.body.data.data ?? saved.body.data).find?.((r: any) => r.pathId === id);
    assert.ok(row0, JSON.stringify(saved.body));
    assert.equal(row0.playable, true);
    assert.equal(JSON.stringify(saved.body).includes("anchors"), false);
  });
});

describe("deleting an account", () => {
  const emailOf = async (token: string) => String((await call("GET", "/auth/me", { token })).body.data.email);

  test("a player confirms with their password; their routes, games and favourites go, and so does the account", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const fan = await account("user");
    const mac = await boardWithHoles(owner);
    const mine = await createRoute(player, mac, true, "Mine");
    const theirs = await createRoute(fan, mac, true, "Theirs");
    await call("POST", "/path/saved", { token: player, body: { pathId: theirs } });
    await call("POST", "/path/saved", { token: fan, body: { pathId: mine } });
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });
    const email = await emailOf(player);

    const wrong = await call("POST", "/auth/me/delete", { token: player, body: { password: "not-it" } });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, "INVALID_PASSWORD");

    published.length = 0;
    const done = await call("POST", "/auth/me/delete", { token: player, body: { password: "correct-horse-1" } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    // Their game on the arena ended.
    assert.ok(commandsTo(mac).includes("end_game"));

    assert.equal((await call("GET", "/auth/me", { token: player })).status, 401);
    assert.equal((await call("POST", "/auth/user/login", { body: { email, password: "correct-horse-1" } })).status >= 400, true);

    const { Path } = await import("../src/modules/path/path.model.js");
    const { Session } = await import("../src/modules/session/sessions.model.js");
    const { SavedPath } = await import("../src/modules/path/savedPath.model.js");
    assert.equal(await Path.exists({ _id: mine }), null);
    assert.equal((await Path.findById(theirs).lean<any>()).savesCount, 0);
    assert.equal(await SavedPath.countDocuments({ pathId: theirs }), 0);
    assert.equal(await Session.countDocuments({ deviceId: (await ownersBoards(owner))[0]._id, isActive: true }), 0);
    // The fan keeps their saved copy of the deleted player's route.
    const fanSaved = await call("GET", "/path/saved", { token: fan });
    assert.equal(fanSaved.status, 200);
    // The arena is free again.
    assert.equal((await call("POST", "/session/start", { token: fan, body: { deviceId: mac } })).status, 200);
  });

  test("an account without a password confirms with an emailed code", async () => {
    const player = await account("user");
    const { UserModel } = await import("../src/modules/user/user.model.js");
    const email = await emailOf(player);
    // As a Google account: no password.
    await UserModel.updateOne({ email }, { $unset: { password: 1 } });

    assert.equal((await call("POST", "/auth/me/delete", { token: player, body: {} })).body.code, "OTP_REQUIRED");
    assert.equal((await call("POST", "/auth/me/delete/code", { token: player })).status, 200);
    assert.equal((await call("POST", "/auth/me/delete", { token: player, body: { code: "000000" } })).status, 400);
    const ok = await call("POST", "/auth/me/delete", { token: player, body: { code: lastCode(email) } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await UserModel.exists({ email }), null);
  });

  test("an owner's arenas are released (as Remove arena) when they delete their account", async () => {
    const owner = await account("owner");
    const player = await account("user");
    const mac = await boardWithHoles(owner);
    await call("POST", "/session/start", { token: player, body: { deviceId: mac } });

    published.length = 0;
    const done = await call("POST", "/auth/me/delete", { token: owner, body: { password: "correct-horse-1" } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(commandsTo(mac).includes("unclaimed"));

    const { Device } = await import("../src/modules/device/devices.model.js");
    const { Module } = await import("../src/modules/module/module.model.js");
    const { Session } = await import("../src/modules/session/sessions.model.js");
    assert.equal(await Device.exists({ macAddress: mac }), null);
    assert.equal(await Module.countDocuments({ hardwareId: `${mac}-M1` }), 0);
    assert.equal(await Session.exists({ isActive: true, userId: await ownerIdOf(player) }), null);
    assert.equal((await call("GET", "/auth/me", { token: owner })).status, 401);
  });
});
