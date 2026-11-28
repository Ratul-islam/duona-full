# Duonamic Arena: Codebase Audit & Completion Plan

**Date:** 2026-09-24
**Scope:** `backend/` (Fastify + MongoDB + MQTT + WebSocket), `ownerApp/` (Expo owner app), `user/` (Expo player app)
**Method:** Read every backend source file and the service, hook and screen code of both apps. Ran the type-checker on all three projects and the backend test suite. Checked one suspicious behaviour (MQTT topic built from a Mongoose document) by running it.

---

## Progress (updated 2026-09-24): Phases 0–2 implemented

**Done in code:**
- **Phase 0:** X-01 (owner app identity), X-03 (server always listens on `PORT`; Vercel entry removed; no replica set needed), B-35, and X-08 (contract in [backend/docs/mqtt.md](backend/docs/mqtt.md)).
- **Phase 1:** B-01…B-11, plus the QR device secret (P-06). Board onboarding **stays on the original flow**: Bluetooth sends `AUTH:` then `SSID:…,PASS:…`, and the board registers over MQTT with its owner's `userId`. A board owned by another account is no longer reassigned by a `device_reg`. (A claim-token flow was built, then reverted at the owner's request.)
- **Phase 2:** B-14…B-28, O-02, O-04…O-08 and P-01…P-05, P-08, P-10.

- **Phase 3 (partly):**
  - **Boards are modular:** a master unit plus any number of hole modules, each with a variable number of holes. The fixed board types (`boardConf` "20"/"10", Nextpeg/Nextrung) are gone. Each board keeps a live count of its active holes, each route records how many holes it needs, and lists can be limited to routes that fit a board.
  - **Owner app:** hole-layout editor, board management (rename, remove, sync, test all modules), per-module LED/sensor tests with live readings, removing a module.
  - **Player app:** My Routes tabs (All / Recent / Favorites) with "needs N holes" markers, "Routes for my board" leaderboard, route saves count and a save/unsave toggle, route board previews on every screen, scanner help.
  - **Both apps:** a pass for small phones and tablets.

**Tests:** backend 64/64 (35 auth + 29 for authorization, board registration, the game lifecycle, routes and modular boards).

**Skipped, as asked:** the git items (X-02, X-09, X-10, CI).

**Still needs doing outside this codebase:**
1. **Firmware** works as it is. Optional additions, described in `backend/docs/mqtt.md`:
   - the presence Last Will (so boards show as offline);
   - a `deviceSecret` in the QR code and in `device_reg`.
2. **Broker:** boards currently share one login. At minimum, stop that shared account from publishing to `devices/+/cmd`. Later: TLS, a login per board, and ACLs (section 5 of the doc).
3. **Owner app:**
   - run `eas init` to create its own EAS project;
   - create a Google **Android OAuth client** for `com.duonamicarena.owner` (its own SHA-1), or Google sign-in won't work in that build.
4. **After every board has a secret:** set `REQUIRE_DEVICE_SECRET=true`.

---

## 1. Executive summary

The **auth system is in good shape**. It has access and refresh tokens with rotation, reuse detection, per-device sessions, OTPs with lockout, Google sign-in and 35 passing end-to-end tests. **Everything built on top of it is not.** Device, game-session, path and MQTT code was written quickly and has three kinds of problems:

1. **No ownership checks.** Almost every device and game endpoint does its work for *any* signed-in account that knows a device's MAC address or a session ID. A player can pause, end or load routes on someone else's game. An owner can rename, troubleshoot or blink the lights on another owner's board. Any authenticated WebSocket client can send hardware commands to any board.
2. **Core game flows are broken end-to-end.** Loading a route onto the board publishes to a malformed MQTT topic. Pause, resume and end send the database ID instead of the MAC address. After the first live update the player app replaces the board's MAC with the placeholder `"ws_omitted_secret"`. The owner's module list is always empty.
3. **Features are half-built.** Hole-layout mapping has backend endpoints but no screen. `boardConf` (board type) is referenced in the QR code, apps and backend queries but exists in no database schema. Device online/offline status is never updated. Two leaderboard buttons do nothing.

There are also **release blockers** that sit outside the code:
- Both apps ship with the **same bundle ID, name, slug, URL scheme and EAS project**, so they cannot both be installed or published.
- `ownerApp/` is **not under version control**.
- The production entry point **never starts the HTTP server**.
- The Vercel deployment target **cannot run MQTT or WebSockets**.

| Area | Critical | High | Medium | Low |
|---|---|---|---|---|
| Cross-cutting / release | 3 | 2 | 3 | 2 |
| Backend | 6 | 10 | 11 | 11 |
| Owner app | 1 | 4 | 4 | 4 |
| Player app | 0 | 5 | 5 | 4 |

**Check results**

| Check | Result |
|---|---|
| `backend` `tsc --noEmit` | ✅ passes |
| `backend` `npm test` | ✅ 35/35 pass. **Auth only**: nothing tests devices, sessions, paths, MQTT or WebSocket commands |
| `ownerApp` `tsc --noEmit` | ❌ 5 errors (links to routes that don't exist) |
| `user` `tsc --noEmit` | ❌ 20 errors (wrong prop types, missing exports, a bad icon name, broken template files) |

**What's already solid (don't rewrite):** `backend/src/modules/auth/*`, `backend/src/plugins/auth.ts`, `otp.sevice.ts`, the global error handler, and both apps' `src/api/client.ts` (single-flight refresh), `auth.store.ts` and `tokenStorage.ts` (SecureStore).

**Severity scale:**
- **Critical**: exploitable security hole, data loss, or blocks release.
- **High**: a core feature is broken, or a serious security or privacy gap.
- **Medium**: incorrect behaviour in a less central path, or a significant robustness risk.
- **Low**: cleanup, polish or minor risk.

---

## 2. Cross-cutting and release blockers

| ID | Sev | Where | Problem | Fix |
|---|---|---|---|---|
| X-01 | **Critical** | [ownerApp/app.json](ownerApp/app.json), [user/app.json](user/app.json) | Both apps use `name: "Duonamic Arena"`, `slug: "frontend"`, `scheme: "frontend"`, `bundleIdentifier`/`package: com.duonamicarena.app` and the same EAS `projectId`. Installing one replaces the other, the stores treat them as one app, and deep links collide. | Give each app its own name, slug, scheme, bundle ID/package and EAS project (e.g. `com.duonamicarena.owner` and `com.duonamicarena.player`). |
| X-02 | **Critical** | `ownerApp/` | Not a git repository, so nothing is backed up or versioned. (`backend/` and `user/` are separate repos; `backend/` also has a large uncommitted auth refactor.) | `git init` the owner app, or better, move all three into one monorepo. Commit the backend work. |
| X-03 | **Critical** | [backend/src/server.ts:5](backend/src/server.ts#L5), [backend/vercel.json](backend/vercel.json) | `app.listen` only runs when `NODE_ENV !== 'production'`, so `npm start` in production connects to Mongo and MQTT but serves no HTTP. The alternative, Vercel serverless, cannot hold a persistent MQTT subscription or WebSocket connections, and the whole live-game system depends on both. | Pick a long-running host (VPS, Fly, Render, Railway, Docker). Always `listen` in `server.ts` (port from `PORT` env). Remove `vercel.ts`/`vercel.json` unless there's a split design. |
| X-04 | High | Backend ↔ firmware | The trust model is "knowing the MAC address is enough". The MAC is printed in the QR code, returned as `deviceSecret` by `/device/connected`, and embedded in populated path results. The QR parser already reads an optional `deviceSecret`, but it is never sent or checked. | Design a real device credential: per-device secret or claim token, per-device MQTT credentials, and server-side verification (see Phase 1). |
| X-05 | High | MQTT | Plain `mqtt://` with one shared backend user. Anything that can publish on `devices/<mac>/...` can register devices, rewrite scores or end sessions (see B-05, B-06). | Use TLS (`mqtts://`). Give each device its own username and password with broker ACLs limiting it to `devices/<own-mac>/#`. Only the backend may publish to `.../cmd`. |
| X-06 | Medium | Both apps | Large amounts of copy-pasted code: `ownerApp/src/ui/**` holds the whole player UI (leaderboards, routes, path viewer), and `api/client.ts`, `auth.store.ts` and the auth screens are duplicated. The copies are already drifting apart. | Extract shared code (API client, auth store, auth screens, types) into a shared package, and delete the player UI from the owner app. |
| X-07 | Medium | Both apps | Different Expo SDKs: owner app on SDK 54 / RN 0.81, player app on SDK 57 / RN 0.86 / TypeScript 6. | Align both on the same SDK before release. |
| X-08 | Medium | Firmware (not in repo) | Several payload formats can't be checked from here: `modulesDiscovered.hardwareIds` array vs string, whether `device_reg` carries a `userId` and where the device gets it, `Sync_result`, `irSensorData`. | Write an MQTT message contract (topics, types, fields, direction) in `docs/mqtt.md` and validate every inbound message against it. |
| X-09 | Low | [user/.env](user/.env) | `.env` is tracked in the player repo despite `.gitignore`. It only holds the public API URL, but the habit is risky. | `git rm --cached user/.env`. Commit a `.env.example` instead. |
| X-10 | Low | [backend/dist/](backend/dist) | 56 stale compiled files are committed. They include deleted modules (`middleware/auth.middleware.js`, old `sessions/`). | Add `dist/` to `.gitignore` and remove it from the index. |

---

## 3. Backend

### 3.1 Security and authorization

| ID | Sev | Where | Problem | Fix |
|---|---|---|---|---|
| B-01 | **Critical** | [ws.hub.ts:22-59](backend/src/modules/ws/ws.hub.ts#L22) | Any authenticated WebSocket client, player or owner, can send `PING_HOLE` / `IR_TROUBLESHOOT` with any `macAddress` and the server publishes it to `devices/<mac>/cmd`. There is no ownership check and no input validation, so a string containing `/` changes the topic. | Accept these only from owners. Look up `Device.findOne({ macAddress, admin: user.id })` before publishing. Validate the MAC format and numeric fields. |
| B-02 | **Critical** | [sessions.controller.ts:116-180](backend/src/modules/session/sessions.controller.ts#L116) | `load-path`, `start-game`, `pause-game`, `resume-game` and `end-game` take a `deviceId` (MAC) or session `id` from the body and publish to the device **without checking that the caller owns an active session on that device**. Any player can end or pause anyone's game. `load-path` also doesn't check that the path is the caller's or is public. | Resolve the caller's active session: `Session.findOne({ userId, status: {$in: active} })`. Take the device from *that session*, not from the body. Refuse private paths belonging to others. |
| B-03 | **Critical** | [devices.controller.ts](backend/src/modules/device/devices.controller.ts), [devices.service.ts:225](backend/src/modules/device/devices.service.ts#L225) | Owner routes that skip `admin: userId`: `PUT /:mac` (rename **any** device), `/:mac/sync`, `/:mac/modules/identify`, `/:mac/modules/:hw/holes/:index/identify`, `GET /:mac/modules/:hw/holes/positions` (looks up by `hardwareId` only), `/:mac/troubleshoot`, `/:mac/troubleshoot/:hw`. Any owner can control any board. | Add one `requireOwnedDevice(mac, userId)` helper (or `preHandler`) and use it on every `/:macAddress/*` owner route. Return 404 when the device isn't owned. |
| B-04 | **Critical** | [mqtt.handler.ts:78-89](backend/src/modules/mqtt/mqtt.handler.ts#L78), [devices.service.ts:7-33](backend/src/modules/device/devices.service.ts#L7) | `device_reg` upserts by MAC and **sets `admin` to whatever `userId` the message contains**. Whoever can publish that message can take over any existing board. | Never reassign an owned device from MQTT. Claim devices through an authenticated HTTP call from the owner app using a one-time claim code (see Phase 1). MQTT `device_reg` should only mark a device online or known. |
| B-05 | **Critical** | [mqtt.handler.ts:177-303](backend/src/modules/mqtt/mqtt.handler.ts#L177) | Session messages (`score_update`, `session_end`, `timeout`, `board_mode`…) are applied to whatever `session_id` is in the payload. The session's device is never compared with the device in the topic, so any device (or broker client) can rewrite any player's score and the leaderboard. | Load the session, confirm `session.deviceId` is the device named in the topic, and apply only valid status transitions. Clamp and validate `score`, `correct`, `wrong` and `time`. |
| B-06 | High | [sessions.controller.ts:11-70](backend/src/modules/session/sessions.controller.ts#L11) | `/session/start` needs only the MAC (see X-04). It can be triggered remotely by anyone who has ever seen the QR code. | Require the device secret or a short-lived pairing code shown on the board. |
| B-07 | High | [sessions.services.ts:253](backend/src/modules/session/sessions.services.ts#L253), [path.controller.ts:55-66](backend/src/modules/path/path.controller.ts#L55) | The path leaderboard (`GET /path/:pathId`) populates `firstName lastName email` for every player who ran the path, **leaking other players' email addresses**. `/user` already strips emails, but this route doesn't. | Select `firstName lastName` only. |
| B-08 | High | [savedPath.service.ts:24-51](backend/src/modules/path/savedPath.service.ts#L24) | `POST /path/saved` saves any path by ID without checking `isPublic`. `GET /path/saved` then returns its full contents, so **private routes can be read**. | Refuse if `!original.isPublic && original.userId != userId`. |
| B-09 | High | [devices.controller.ts:430](backend/src/modules/device/devices.controller.ts#L430) | `GET /device/:mac/modules` is open to any signed-in account for any device. | Allow the owner, or the player with an active session on that device. |
| B-10 | Medium | Many controllers (e.g. [user.controller.ts:41-46](backend/src/modules/user/user.controller.ts#L41), `devices.controller.ts`, `savedPath.controller.ts`) | Handlers catch errors and return `err.message` with status 500, which bypasses the global handler that hides internal details. Mongo and cast errors reach clients. | Throw `AppError`s and let `globalErrorHandlers.ts` format responses. Remove the local try/catch-and-send pattern. |
| B-11 | Medium | Every non-auth route | Almost no body or param schemas: `POST /path` is `{type:'object'}`, session and troubleshoot routes have none, `path` arrays have no size or shape limits, `limit` query params aren't bounded. Unbounded path arrays are also forwarded to hardware. | Add JSON schemas (with `maxItems`, numeric ranges, MAC regex `^[0-9A-F:]{17}$`, ObjectId pattern) to every route, like the auth routes already have. |
| B-12 | Low | [auth.routes.ts:57](backend/src/modules/auth/auth.routes.ts#L57) | `/:role/exists` reveals whether an email is registered (by design for the email-first login screen, and rate-limited). | Acceptable; note it. Consider CAPTCHA or device attestation if abused. |
| B-13 | Low | [package.json](backend/package.json) | `@fastify/helmet`, `swagger` and `swagger-ui` are installed but never registered. | Register helmet, or remove unused dependencies. |

### 3.2 Bugs in core flows

| ID | Sev | Where | Problem | Fix |
|---|---|---|---|---|
| B-14 | **Critical** | [sessions.controller.ts:127](backend/src/modules/session/sessions.controller.ts#L127) | `load-path` builds `` `devices/${session?.deviceId}/cmd` `` but `getSessionById` *populates* `deviceId`, so the topic becomes `devices/{ macAddress: '…', _id: new ObjectId(…) }/cmd`. **Presets never reach the board.** Verified by running it. | Use `session.deviceId.macAddress`, via the fix in B-02. |
| B-15 | High | [mqttClient.ts:26](backend/src/modules/mqtt/mqttClient.ts#L26) + [mqtt.ts:16](backend/src/modules/mqtt/mqtt.ts#L16) | Two `message` listeners both call `handleMqttMessage`, so **every MQTT message is processed twice**: double DB writes, double WebSocket broadcasts, and two concurrent leaderboard transactions per `session_end`. | Keep the listener in `mqtt.ts` (it logs through Fastify) and delete the one in `mqttClient.ts`. |
| B-16 | High | [devices.routes.ts:96](backend/src/modules/device/devices.routes.ts#L96) | Typo in the params schema: `required: ['macAddres']`. **`POST /:mac/modules/identify` always fails validation.** | `required: ['macAddress']`. |
| B-17 | High | [mqtt.handler.ts:103-118](backend/src/modules/mqtt/mqtt.handler.ts#L103) | `modulesDiscovered` forwards `msg.hardwareIds` (an array, per the log line) as `data.hardwareId`. The owner app treats it as a string and posts it to `/modules`, whose schema expects a string, so **module registration fails**. It also broadcasts only when `isPairingMode` is true, and that flag is lost if the app dies mid-pairing. | Emit one event per ID (or send an array and update the app). Confirm the firmware format (X-08). Expire pairing mode automatically after N minutes. |
| B-18 | High | [devices.service.ts:146-169](backend/src/modules/device/devices.service.ts#L146), [devices.routes.ts:159-192](backend/src/modules/device/devices.routes.ts#L159) | `POST /:mac/layout` runs `deleteMany` on all modules and then `insertMany` with items shaped `{localId, moduleType, connectionPort}`. `Module` requires `hardwareId` and `index`, so the insert fails **after the delete: all modules and hole maps are wiped**. It is not transactional. | Remove the legacy layout route, or rewrite it to match the `Module` schema inside a transaction. |
| B-19 | High | [sessions.services.ts:47-50](backend/src/modules/session/sessions.services.ts#L47) | `GET /session/active` returns only sessions with `status: "starting"`. Once a preset is loaded or the game starts, the player app's "My Routes" thinks no device is connected and can't load another route. | Use the same active-status list as `isDeviceAvailable`. |
| B-20 | High | [sessions.controller.ts:36-52](backend/src/modules/session/sessions.controller.ts#L36), [sessions.services.ts:299-309](backend/src/modules/session/sessions.services.ts#L299) | The device lock is check-then-create. Two players scanning at once both get sessions on one board. `connectDevice`/`freeDevice` are empty, and the `DeviceUsage` model (which has the unique index) is never used. | Add a partial unique index on `Session { deviceId }` where status is active, or use `DeviceUsage.lockDevice`, and handle duplicate-key errors. Free the lock on end, timeout or abandon. |
| B-21 | Medium | [devices.model.ts:27](backend/src/modules/device/devices.model.ts#L27), [devices.service.ts:44](backend/src/modules/device/devices.service.ts#L44) | `isOnline` defaults to `true` and nothing ever sets it to `false` (`updateDeviceStatus` is unused). The owner dashboard shows every board as Online forever. | Have the firmware set an MQTT Last-Will on `devices/<mac>/status` (`online`/`offline`). Handle it in `mqtt.handler.ts` and broadcast to the owner. |
| B-22 | Medium | [pathStatus.service.ts:7-54](backend/src/modules/path/pathStatus.service.ts#L7) | Leaderboard counting uses a transaction, which **requires a MongoDB replica set**. On a standalone server it throws, the error is swallowed, and path stats never update. It also runs only on `session_end`, so `abandoned` is never counted. | Confirm prod Mongo is a replica set (Atlas is), or drop the transaction: the conditional `findOneAndUpdate` is already idempotent. Call it on timeout and abandon too. |
| B-23 | Medium | [savedPath.service.ts:53-58](backend/src/modules/path/savedPath.service.ts#L53) | `unsavePath` deletes `{ _id: pathId }` but clients send the path's ID (as `save` and `check` do). **Unsave silently does nothing.** | Delete `{ userId, pathId }`. |
| B-24 | Medium | [devices.routes.ts:338](backend/src/modules/device/devices.routes.ts#L338), [:396](backend/src/modules/device/devices.routes.ts#L396) | The WebSocket snapshot queries `Device.findOne({ userId, isAvailable: false })`. Neither field exists, so the snapshot is always `null`. | Send the caller's active session (player) or owned devices (owner). |
| B-25 | Medium | [devices.routes.ts:375](backend/src/modules/device/devices.routes.ts#L375) | Route `"game/online"` has no leading slash and duplicates `/live`. It also registers a second socket close handler (`wsAdd` already adds one). | Delete it. |
| B-26 | Medium | [utils/mqttResponse.ts](backend/src/utils/mqttResponse.ts) | Each `/session/start` adds a `message` listener to the shared MQTT client. More than 10 concurrent starts trigger a `MaxListenersExceeded` warning, and every listener parses every message. The file also logs on every message. | Keep one `Map<sessionId, resolver>` in the MQTT handler and resolve from there. |
| B-27 | Medium | [path.services.ts:32-34](backend/src/modules/path/path.services.ts#L32), [savedPath.service.ts:95-113](backend/src/modules/path/savedPath.service.ts#L95), [pathStatus.service.ts:64](backend/src/modules/path/pathStatus.service.ts#L64) | `boardConf` is used in filters but **isn't a field on `Path` or `Device`**. Filtering by board type returns nothing, and the path leaderboard ignores it. See Phase 3. | Add `boardConf` to `Device` (set during registration) and `Path` (copied from the device on create). Index it. |
| B-28 | Medium | [devices.controller.ts:136-163](backend/src/modules/device/devices.controller.ts#L136), [devices.service.ts:75-84](backend/src/modules/device/devices.service.ts#L75) | Module index is "max + 1", computed outside a transaction and overriding the client's `index`. Concurrent registrations collide on the unique `{masterDeviceId, index}` index, and a raw 500 is returned. | Retry on duplicate key, or use a counter on the device doc (`$inc`). |
| B-29 | Low | [path.controller.ts:25](backend/src/modules/path/path.controller.ts#L25), [:108](backend/src/modules/path/path.controller.ts#L108) | `savePath` crashes on a missing `name` (`name.length`). `deletePath` calls `sendError` without `return` and would continue (dead today, but a trap). | Schema validation (B-11). Add `return`. |
| B-30 | Low | [devices.routes.ts:28-62](backend/src/modules/device/devices.routes.ts#L28) | The response schema declares `success`, but handlers send `status`, so the serializer **drops `status`** from `GET /device`. | Fix the schema, or remove it. |
| B-31 | Low | [devices.model.ts:26](backend/src/modules/device/devices.model.ts#L26), [pathStatus.model.ts:5](backend/src/modules/path/pathStatus.model.ts#L5), [savedPath.model.ts:5](backend/src/modules/path/savedPath.model.ts#L5) | Wrong `ref` names (`'admin'`, `'path'`, `'user'` vs the registered `Admin`, `Path`, `User`), so `populate()` on those fields silently fails. | Fix the refs. |
| B-32 | Low | [module.service.ts:45-53](backend/src/modules/module/module.service.ts#L45) | `getAllConnectedModule` calls `.holePositions` on an array, so it always returns `undefined`. It's only used by commented-out code. | Delete, or fix when building Phase 3 hole mapping. |
| B-33 | Low | [sessions.controller.ts:75](backend/src/modules/session/sessions.controller.ts#L75), [path.controller.ts:55-60](backend/src/modules/path/path.controller.ts#L55) | `GET /session?limit=` passes an unvalidated string (none means unlimited). Path details count *all* sessions but list only completed ones, so the page count is wrong. | Bound `limit`. Count with the same filter as the list. |

### 3.3 Hygiene

| ID | Sev | Where | Problem |
|---|---|---|---|
| B-34 | Medium | Backend-wide | About 70 `console.log` calls, including every WebSocket message, every MQTT payload, whole device docs ([devices.controller.ts:65](backend/src/modules/device/devices.controller.ts#L65)) and `app.printRoutes()` on boot ([application.ts:55](backend/src/application.ts#L55)). Noisy, slow, and leaks data into logs. Use `request.log` / `app.log` at the right levels. |
| B-35 | Low | [config/db.ts:3](backend/src/config/db.ts#L3) | Falls back silently to `mongodb://localhost:27017/mydb` when `MONGO_URL` is missing. Make it required in `env.ts`, as the JWT secrets already are. |
| B-36 | Low | Dead code | `config/config.ts`, `ws/ws.store.ts`, `test.js` (empty), `admin/admin.controller.ts` (empty), `auth/auth.model.ts` (empty), `deviceUsage/*` (unused), `device/devices.live.ts` (unused), `module.service.ts` except the read path, `updateModuleIndex`, the `refreshToken` field on `User`, `JWT_SECRET` in `.env`. |
| B-37 | Low | [README.md](backend/README.md), [package.json](backend/package.json) | README is the generic "Fastify Auth Starter" template, and the package is named `template`. Document the real architecture, env vars and the MQTT contract. |
| B-38 | Low | Scaling | The rate limiter and WebSocket socket registry are in-memory, so they only work with a single instance. Fine for launch. With more than one instance, use Redis for rate limits and a pub/sub fan-out for WebSockets. |

---

## 4. Owner app (`ownerApp/`)

| ID | Sev | Where | Problem | Fix |
|---|---|---|---|---|
| O-01 | **Critical** | [wifi-provision.tsx](<ownerApp/app/(app)/wifi-provision.tsx>), [mqtt.handler.ts:78](backend/src/modules/mqtt/mqtt.handler.ts#L78) | **Device onboarding is incomplete.** The app sends `AUTH:<pass>` and `SSID:…,PASS:…` over BLE, then declares success. It never tells the board which owner it belongs to, but the backend only registers a board when the board sends `device_reg` *with a `userId`*. Unless the firmware has an owner hard-coded, a new board never appears on the dashboard. | Build the claim flow: the app gets a claim token from the backend, writes it over BLE, the board presents it when it connects, and the backend binds device to owner. Then wait on the WebSocket for `device_update` before showing success. |
| O-02 | High | [manage-device.tsx:56](<ownerApp/app/(app)/manage-device.tsx#L56>) | Checks `response.success`, which the backend never sends (it sends `status: "success"`). **The module list is always empty.** The `BaseResponse` type in `msterDevice.types.ts` is also wrong. | Check `response.status === "success"`. Fix `BaseResponse`. |
| O-03 | High | [manage-device.tsx:190](<ownerApp/app/(app)/manage-device.tsx#L190>) | "Map Hole Layout" navigates to `/(app)/edit-layout`, **a screen that doesn't exist**. Hole mapping has backend support but no UI. | Build the screen (Phase 3). |
| O-04 | High | [endpoints.ts](ownerApp/src/api/endpoints.ts), [add-module.tsx:61](<ownerApp/app/(app)/add-module.tsx#L61>) | Several endpoints don't match the backend: `MODULES.IDENTIFY` includes `/:hardwareId/` (backend has none, so 404), `HOLES.SAVE_MAPPING` is `/holes/mapping` (backend: `/holes/positions`), and `SESSION.*` / `DEVICE.*` game routes point to `/sessions/*` and `/device/load-path`, which don't exist. | Correct the URLs. Delete the player-only ones. |
| O-05 | High | [wifi-provision.tsx:57](<ownerApp/app/(app)/wifi-provision.tsx#L57>) | The Wi-Fi payload `SSID:x,PASS:y\n` breaks when the SSID or password contains `,` or `\n`. There is no acknowledgement from the board (no notify characteristic is read), so wrong passwords show "Success". The BLE connection is never closed. | Use a length-prefixed or JSON payload. Subscribe to the RX characteristic for an OK/FAIL reply. Disconnect when done. |
| O-06 | Medium | [wifi-provision.tsx:21](<ownerApp/app/(app)/wifi-provision.tsx#L21>), [useBLEScanner.ts:7](ownerApp/hooks/ble/useBLEScanner.ts#L7) | Two `new BleManager()` instances. `react-native-ble-plx` expects one per app, and a device connected on one may not be usable from the other. | Export one shared manager. |
| O-07 | Medium | [useBLEScanner.ts:104](ownerApp/hooks/ble/useBLEScanner.ts#L104) | The scan has no service-UUID filter, so every nearby named BLE device is listed (headphones, TVs). Lines 143-161 are diagnostic UUID logging left in. | Filter on `6e400001-…`. Remove the diagnostics. |
| O-08 | Medium | [add-module.tsx:30-48](<ownerApp/app/(app)/add-module.tsx#L30>) | Pairing mode is turned off only in the unmount cleanup. If the app is killed, the board stays in pairing mode (see B-17). | Server-side pairing timeout. |
| O-09 | Medium | [app/_layout.tsx:24-36](ownerApp/app/_layout.tsx#L24) + [app/(app)/_layout.tsx](<ownerApp/app/(app)/_layout.tsx>) | Two hardware-back handlers. The root one has no dependency array, so it re-subscribes on every render. | Keep one, with `[]` dependencies. |
| O-10 | Low | [app/(app)/device.tsx](<ownerApp/app/(app)/device.tsx>), `src/ui/{leaderboard,routes,profile,home}`, `src/routes/mock.ts`, `src/session`, `src/device` | Player-app screens and components copied in and unused. They cause all 5 `tsc` errors (routes `/scanner`, `/my-routes`, `/leaderBoard` don't exist here). | Delete. |
| O-11 | Low | [app.json:27](ownerApp/app.json#L27) | Requests `RECORD_AUDIO`, which nothing uses. The stores will ask why. | Remove. The player app has the same issue ([user/app.json:22](user/app.json#L22)). |
| O-12 | Low | Owner features | No UI to rename a device (the backend supports it), remove or transfer a device, run troubleshoot (backend supports it, and `irSensorData` is broadcast but nothing listens), or trigger layout sync. | See Phase 3. |
| O-13 | Low | ~50 `console.*` calls | Includes full API responses. | Strip in production, or gate behind `__DEV__`. |

---

## 5. Player app (`user/`)

| ID | Sev | Where | Problem | Fix |
|---|---|---|---|---|
| P-01 | High | [useDeviceLive.ts:90](user/hooks/useDeviceLive.ts#L90) | `normalizeDeviceStatus` falls back to `deviceSecret = "ws_omitted_secret"`. The WebSocket `device_update` payload has `macAddress` but no `deviceSecret`, so **after the first live update the MAC is replaced by this placeholder**. Start Game and the route editor then use a bogus MAC. Also, `connected` (line 151) is true for *any* document, because the placeholder is never empty. | Read `d.deviceSecret ?? d.macAddress`. Better: rename the field to `macAddress` throughout and stop calling the MAC a "secret". |
| P-02 | High | [device.tsx:223, 248, 258](<user/app/(app)/device.tsx#L223>) | End, pause and resume send `deviceId: device.deviceId`, which is the device's **database ObjectId**. The backend publishes to `devices/<ObjectId>/cmd`, so **these buttons do nothing on the board**. Start sends the MAC (line 238), so it behaves differently. | Once B-02 is fixed the backend derives the device from the session, and the app sends nothing (or just `sessionId`). |
| P-03 | High | [my-routes.tsx:168-170](<user/app/(app)/my-routes.tsx#L168>) | Calls `fetchActiveSession()` (which does `setDeviceConnected`) and then immediately reads `deviceConnected` in the same closure, so it sees **stale state**. Combined with B-19, "Create route" often says no device is connected. | Have `fetchActiveSession` return the resolved object and use that. |
| P-04 | High | [route-editor.tsx:83-100](<user/app/(app)/route-editor.tsx#L83>) | Edit mode finds the route with `getAllPath()`, which is **paginated to 10**, so any older route shows "Not found". It then reads `found.macAddress`, which isn't a field (the MAC is at `found.deviceId.macAddress`), so editing without a live session can't save. | Fetch by ID (`GET /path/:id`). Read the MAC from the populated device. |
| P-05 | High | [leaderboard-profile.tsx:175](<user/app/(app)/leaderboard-profile.tsx#L175>) | Unsave appears to work but does nothing (backend B-23). | Fixed by B-23. |
| P-06 | Medium | [scanner.tsx:111-131](<user/app/(app)/scanner.tsx#L111>) | The QR `deviceSecret` and `boardConf` are parsed but never sent (see X-04). The help button at line 168 is `() => {}`. | Send the secret once the backend checks it. Implement or remove help. |
| P-07 | Medium | [leaderBoeadTypes.tsx:43, 61](<user/app/(app)/leaderBoeadTypes.tsx#L43>) | The "Nextrung" and "Nextrung Lite" leaderboard entries do nothing. `leaderBoard.tsx` and `gamesLeaderboard.tsx` receive `?boardConf=` but drop it (comment: "PURGED: boardConf stripped out entirely"). | Part of the `boardConf` feature (Phase 3), or hide the entries. |
| P-08 | Medium | [device.tsx:218-262](<user/app/(app)/device.tsx#L218>) | Every game action has `catch (e) {}`. Failures are silent and the user just sees nothing happen. | Show a toast or alert with the server message. |
| P-09 | Medium | `tsc` | 20 type errors, including real bugs: a nonexistent icon `gamecontroller-outline` renders blank; `PathBoardViewer` is missing the required `selectedId` in `profile.tsx:204`; `StatCard` receives an unknown `gradient` prop; `ProfileSession.pathId` doesn't exist. | Fix all 20 and make `tsc --noEmit` a CI gate. |
| P-10 | Medium | [useDeviceLive.ts:275-281](user/hooks/useDeviceLive.ts#L275) | Any WebSocket message with a `data` field is treated as device status, so a future event type (or an owner-type event) would overwrite the game state. | Handle only `device_snapshot` and `device_update`. |
| P-11 | Low | [select-route.tsx](user/select-route.tsx) | A screen in the project root, outside `app/`, so it is never routed. It contains `"TODO API"`. Also dead: `src/routes/mock.ts`, template components (`hello-wave`, `parallax-scroll-view`, `collapsible`, `use-theme-color`, which cause 2 tsc errors). | Delete. |
| P-12 | Low | File names | `leaderBoeadTypes.tsx` (typo), `set-new-pasword.tsx` (typo, in both apps), `msterDevice.services.ts` (owner app), `otp.sevice.ts` (backend). | Rename when convenient. Route names are user-visible in deep links. |
| P-13 | Low | ~30 `console.*` calls | `useDeviceLive` logs every packet and whole status docs. | Gate behind `__DEV__`. |
| P-14 | Low | [app.json:22](user/app.json#L22) | Unneeded `RECORD_AUDIO` permission. | Remove. |

---

## 6. Completion plan

Each phase ends in a state you can test. Item IDs refer to the tables above. The effort figures are rough, for one developer who knows the codebase.

### Phase 0: Foundations and unblock release (≈1-2 days)
*Goal: the code is safe to change and can be deployed.*

- [ ] **X-02** Put `ownerApp` under git. Commit the pending backend auth refactor. Consider one monorepo (`apps/owner`, `apps/player`, `backend`, `packages/shared`).
- [ ] **X-10, X-09** Stop tracking `backend/dist` and `user/.env`.
- [ ] **X-01** Give each app its own identity (name, slug, scheme, bundle ID/package, EAS project, icon).
- [ ] **X-03** Choose a long-running host. Make `server.ts` always listen on `PORT`. Delete the Vercel entry point. Make `MONGO_URL` required (**B-35**). Confirm prod Mongo is a replica set (**B-22**).
- [ ] **X-08** Write the MQTT contract doc with the firmware author: topics, message types, fields, which side sends each.
- [ ] Set up CI: backend `tsc` + tests, and `tsc` + `expo lint` for both apps.

### Phase 1: Security and authorization (≈4-6 days)
*Goal: nobody can control, read or rewrite anything that isn't theirs.*

- [ ] **Device identity (X-04, X-05, B-04, O-01):**
  - A per-device secret burned in at manufacture, with only its hash stored in `Device`.
  - A per-device MQTT username and password, TLS, and broker ACLs (each device limited to `devices/<own-mac>/#`; only the backend publishes to `cmd`).
  - An owner **claim flow**: `POST /device/claim-token`, then the token goes over BLE to the board, then the board presents it on first connect, then the server binds `admin`.
  - Remove owner assignment from MQTT `device_reg`.
- [ ] **B-03, B-09** A `requireOwnedDevice` guard on every `/device/:mac/*` owner route.
- [ ] **B-01** WebSocket commands for owners only, with an ownership check and payload validation.
- [ ] **B-02, B-06** Session endpoints derive the device from the caller's active session. Session start requires the device secret or pairing code (the player app then sends it: **P-06**). `load-path` checks the path's visibility.
- [ ] **B-05** MQTT session messages must match the topic device and follow valid status transitions. Clamp score values.
- [ ] **B-07, B-08** Stop leaking emails on the path leaderboard. Block saving other players' private paths.
- [ ] **B-10, B-11** Schemas on every route. Route all errors through the global handler.
- [ ] Tests: authorization tests for each device, session and path route (a player or owner who isn't the owner gets 404/403).

### Phase 2: Fix broken core flows (≈4-5 days)
*Goal: owner onboarding → module setup → player scan → load route → play → score → leaderboard works end-to-end on real hardware.*

**Backend**
- [ ] **B-14** `load-path` topic.
- [ ] **B-15** Duplicate MQTT handler.
- [ ] **B-16** `macAddres` typo.
- [ ] **B-17** `hardwareIds` array handling, plus the pairing timeout (**O-08**).
- [ ] **B-18** Remove or repair the destructive layout route.
- [ ] **B-19** `/session/active` status filter.
- [ ] **B-20** Atomic device lock.
- [ ] **B-21** Online/offline status via MQTT Last-Will.
- [ ] **B-22** Leaderboard counting (no transaction required; count abandoned sessions).
- [ ] **B-23** Unsave.
- [ ] **B-24, B-25** WebSocket snapshot and the stray route.
- [ ] **B-26** Single MQTT response dispatcher.
- [ ] **B-28** Module index race.

**Owner app**
- [ ] **O-02** Response check in `manage-device`.
- [ ] **O-04** Endpoint URLs.
- [ ] **O-05, O-06** BLE provisioning with acknowledgement, one shared manager, disconnect when done.
- [ ] **O-07** BLE scan filter.

**Player app**
- [ ] **P-01** The `ws_omitted_secret` placeholder.
- [ ] **P-02** Wrong ID in game controls.
- [ ] **P-03** Stale state in My Routes.
- [ ] **P-04** Route editor loading and saving.
- [ ] **P-08** Show errors on game actions.
- [ ] **P-10** Filter WebSocket message types.

- [ ] Integration tests with a fake MQTT broker (e.g. `aedes` in-process) covering the full game lifecycle.

### Phase 3: Finish half-built features (≈5-8 days, depends on scope decisions)
*Goal: every button in the apps does something.*

- [ ] **Hole-layout mapping (O-03):** build `edit-layout` in the owner app: list holes, tap to blink (`holes/:index/identify`), drag to position, save (`PUT holes/positions`). This is what feeds the player's route editor.
- [ ] **Board configuration / `boardConf` (B-27, P-07, P-06):**
  - Add `boardConf` to `Device` (reported by firmware or set by the owner) and to `Path`.
  - Filter "My Routes", saved routes and path leaderboards by it.
  - Wire the Nextpeg, Nextrung and Nextrung Lite entries, or hide the ones not shipping.
- [ ] **Owner device management (O-12):** rename, remove or unclaim, transfer, a troubleshoot screen (LED/sensor tests with live `irSensorData`), layout sync status.
- [ ] **Path stats:** increment `savesCount` on save and unsave. Show plays, completed and abandoned. Remove the legacy offline-layout sync if it's no longer part of the product.
- [ ] Scanner help sheet (**P-06**). Decide on self-service owner sign-up: open registration, or invite-only.

### Phase 4: Quality and maintainability (≈3-4 days)
*Goal: the codebase stays healthy as it grows.*

- [ ] **P-09, O-10, P-11, B-36** Zero `tsc` errors in all three projects. Delete dead code and the player UI copied into the owner app.
- [ ] **X-06** Extract shared code (API client, auth store, auth screens, types) into `packages/shared`.
- [ ] **X-07** Align Expo SDK versions.
- [ ] **B-34, O-13, P-13** Structured logging on the backend. `__DEV__`-only logs in the apps.
- [ ] **B-29 … B-33** Remaining low-severity backend fixes. **B-13** helmet. **B-37** a real README.
- [ ] **P-12** File-name typos.
- [ ] **O-11, P-14** Remove unused permissions.
- [ ] Test coverage for device, session and path services, and the MQTT handler (aim at the lifecycle and authorization paths first).

### Phase 5: Release readiness (≈2-3 days)
*Goal: ship to the stores and run it safely.*

- [ ] Production environment: secrets manager, TLS on API, WebSocket and MQTT, a hardened Mongo user, backups, health-check endpoint, uptime monitoring, error tracking (e.g. Sentry) on backend and apps.
- [ ] EAS production builds for both apps with their own identities. Store listings, privacy policy (the apps collect email, Google profile and device names), and permission explanations.
- [ ] A load test of concurrent sessions per broker. **B-38**: plan Redis for rate limiting and WebSocket fan-out before running more than one backend instance.
- [ ] A hardware soak test: board reconnects, Wi-Fi loss mid-game, app backgrounded mid-game, token expiry during a long session.

---

## 7. Suggested order if time is short

If only one thing gets done this week, fix **B-01 → B-05** (the authorization holes) and **B-14 / P-01 / P-02** (the three bugs that together break the in-game controls). Those two groups decide whether the product is safe and whether a game can be played at all. **X-01** and **X-03** must be done before any public release.
