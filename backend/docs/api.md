# Duonamic API reference

Every interface the backend exposes: the REST API used by the player app (`user/`) and the owner app (`ownerApp/`), the live WebSocket, and the MQTT contract with the boards. Board-side details (Bluetooth setup, broker ACLs) are also in [mqtt.md](mqtt.md).

- [1. Conventions](#1-conventions)
- [2. Auth (both apps)](#2-auth-both-apps)
- [3. Player app routes](#3-player-app-routes)
- [4. Owner app routes](#4-owner-app-routes)
- [5. Live WebSocket](#5-live-websocket)
- [6. Boards: MQTT](#6-boards-mqtt)
- [7. Boards: Bluetooth setup and QR code](#7-boards-bluetooth-setup-and-qr-code)
- [8. Shared data shapes](#8-shared-data-shapes)

---

## 1. Conventions

**Base URL:** `https://<host>/api/v1`. The apps read it from `EXPO_PUBLIC_API_BASE_URL`.

**Authentication:** `Authorization: Bearer <accessToken>`. Access tokens last 15 minutes; refresh them with `POST /auth/refresh`. The apps also send `X-Client-Info: <device> · <app>`, which labels the sign-in in the account's device list.

**Roles:** `user` (player app) and `owner` (owner app). Routes marked *player* refuse owner tokens and the reverse, with `403 FORBIDDEN`.

**Responses** always have this envelope:

```json
{ "status": "success", "message": "…", "data": { } }
```

```json
{ "status": "error", "message": "Human-readable text", "code": "MACHINE_CODE", "errors": null }
```

`code` is the field to branch on. Common ones:

| Status | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Body, query or params failed the schema. `errors` lists the problems. |
| 401 | `TOKEN_MISSING`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `TOKEN_REVOKED` | Sign in or refresh again. |
| 403 | `FORBIDDEN`, `ACCOUNT_DISABLED` | Wrong role, or the account is disabled. |
| 404 | `*_NOT_FOUND` | Missing, or not yours. Other people's private things look like missing ones. |
| 429 | (none) or `OTP_COOLDOWN` / `OTP_DAILY_LIMIT` | Rate limited. |
| 503 | `BOARD_SERVICE_UNAVAILABLE` | The backend can't reach the MQTT broker. |

**Rate limits:** 300 requests per minute per IP overall, with tighter limits on the auth and session-start routes (listed below).

**Ids:** MongoDB ids are 24 hex characters. A board's id is its MAC address, upper case, matching `^[A-Za-z0-9:_-]{3,64}$`; lower case is accepted and converted.

---

## 2. Auth (both apps)

`:role` is `user` for the player app and `owner` for the owner app.

### Signing up and in (no token)

| Method | Path | Body | `data` on success | Limit |
|---|---|---|---|---|
| POST | `/auth/:role/exists` | `{ email }` | `{ exists: true }`; `404 ACCOUNT_NOT_FOUND` if not | 30/min |
| POST | `/auth/:role/register` | `{ email, password }` plus `{ firstName, lastName }` (player) or `{ name }` (owner) | `201 { id, email, emailSent }` | 20/15 min |
| POST | `/auth/:role/verify` | `{ email, code }` | none | 10/10 min |
| POST | `/auth/:role/resend-otp` | `{ email, type? }`, `type` = `EMAIL_VERIFICATION` (default) or `PASSWORD_RESET` | none | 5/10 min |
| POST | `/auth/:role/login` | `{ email, password }` | `{ accessToken, refreshToken }` | 10/min |
| POST | `/auth/:role/google` | `{ idToken }` | `{ accessToken, refreshToken }` | 20/min |
| POST | `/auth/:role/forgot-password` | `{ email }` | none | 5/10 min |
| POST | `/auth/:role/reset-password/verify` | `{ email, code }` | `{ resetToken }` (valid 15 min, single use) | 10/10 min |
| POST | `/auth/:role/reset-password/confirm` | `{ resetToken, password }` | none; signs out every device | 10/10 min |
| POST | `/auth/refresh` | `{ refreshToken }` | `{ accessToken, refreshToken }` | 30/min |
| POST | `/auth/logout` | `{ refreshToken }` | none | 30/min |

- **Codes** are 6 digits, valid 10 minutes, with a 60-second resend cooldown, 10 sends a day and 5 wrong guesses per code.
- **Passwords** are 8–128 characters when set.
- **Unverified accounts:** login returns `403 EMAIL_NOT_VERIFIED` and emails a new code. The app should then go to the verify screen.
- **Refresh tokens are single use.** Store the new one every time. Presenting a used one signs that device out (`401 REFRESH_TOKEN_REUSED`).

### Signed in (any role)

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/auth/me` | | [Profile](#profile) |
| PATCH | `/auth/me` | `{ name }` (owner) or `{ firstName?, lastName?, city?, country?, gym? }` (player; each up to 60 chars, `""` clears it) | [Profile](#profile) |
| POST | `/auth/password/code` | | none; emails a code (for Google-only accounts) |
| POST | `/auth/password` | `{ newPassword, currentPassword }`, or `{ newPassword, code }` if the account has no password | none; signs out other devices |
| GET | `/auth/sessions` | | `{ sessions: [{ id, deviceName, userAgent, ip, startedAt, lastActiveAt, current }] }` |
| DELETE | `/auth/sessions/:id` | | none; signs out that device |
| POST | `/auth/logout-all` | | none; signs out every device, this one included |

---

## 3. Player app routes

All require a *player* token.

### Connecting to a board and playing

| Method | Path | Body / query | `data` |
|---|---|---|---|
| POST | `/session/start` | `{ deviceId, deviceSecret? }` from the [QR code](#qr-code) | `{ session }` ([Session](#session)); message `connected` or `already connected` |
| GET | `/session/active` | | The live [Session](#session) with `deviceId` = `{ _id, macAddress, name, isOnline, holeCount }` and `pathId` = `{ _id, name, path, isPublic }`, or `null` |
| GET | `/device/connected` | | [Live status](#live-status) or `null` |
| GET | `/device/search` | `q?` (board name, gym, city or country; every word must match), `page?`, `limit?` (≤30) | `{ boards: [{ _id, name, gym, city, country, isOnline, holeCount, modules: [player module] }], meta: { page, limit, total, hasMore } }`: every board its owner lists, boards with holes first. Never the MAC address. |
| GET | `/device/played` | | The boards you've played on, most recent first (up to 20): `[{ _id, name, macAddress, isOnline, holeCount, lastPlayedAt, modules: [player module] }]`. For making routes away from the board; the app keeps a copy for offline use. |
| POST | `/session/load-path` | `{ pathId }` | none; sends the route to the board |
| POST | `/session/identify-hole` | `{ hole }` | none; blinks that hole on the board you're connected to (~3 s, `identifyHole`), so you can see which one you're adding to a route. `hole` is the route hole number from 0 (active modules in order, then hole number). `404 HOLE_NOT_FOUND`; `409 GAME_IN_PROGRESS` while a game runs. |
| POST | `/session/start-game` | | none |
| POST | `/session/pause-game` | | none |
| POST | `/session/resume-game` | | none |
| POST | `/session/end-game` | | none |
| POST | `/session/disconnect` | | none; leaves the board, game or not. The same as `end-game`, except that a coach isn't reconnected afterwards. |

- **Which board:** game commands always act on the caller's own live session. They never take a board id.
- **Starting takes up to 15 s,** because the backend waits for the board to acknowledge. It's limited to 20 a minute.
- **Errors from `/session/start`:**

  | Status | `code` |
  |---|---|
  | 404 | `DEVICE_NOT_FOUND` |
  | 403 | `DEVICE_SECRET_INVALID` (the QR secret is missing or wrong), `DEVICE_SECRET_MISSING` |
  | 409 | `DEVICE_BUSY`, `DEVICE_OFFLINE` (fails at once instead of waiting 15 s), `MODULES_OFFLINE` (a playable module isn't answering the board) |
  | 504 | `DEVICE_TIMEOUT` |
  | 503 | `BOARD_SERVICE_UNAVAILABLE` |

- **Other game commands:**
  - With no live session they return `404`.
  - `load-path` returns `409 DEVICE_MANUAL_MODE` when the board is in manual mode, and `404 PATH_NOT_FOUND` for someone else's private route.
  - They follow the game's state (`409`): `load-path` and `start-game` only before the game starts (`GAME_IN_PROGRESS` once it's running), `pause-game` only while `in_game` and `resume-game` only while `paused` (`GAME_NOT_RUNNING`), none while still `connecting` (`SESSION_CONNECTING`). All need the board online (`DEVICE_OFFLINE`). `load-path`, `start-game` and `resume-game` also need every playable module (switched on, with holes) answering the board (`MODULES_OFFLINE`, the message names them); modules whose status the board doesn't report (older firmware) don't block. The board's `offlineModules` (module numbers) is in the [live status](#live-status).
  - `load-path` and `start-game` check the route fits: `409 ROUTE_DOESNT_FIT` if it needs more holes than the board has active right now (the owner may have switched a module off since the route was loaded).
- **Ending a game:** a running game is ended by the board, which replies with the final score over the socket; if it doesn't within 10 s, the game is ended without it (`abandoned`, `board_no_response`). Before the game has started, or when the board is offline, the session ends straight away. Either way the session's `endReason` says why it ended.
- **When the board drops out:** the player sees `isOnline: false` on their live status. A board offline for **2 minutes** ends its session (`board_offline`). A board that restarted mid-game ends it (`board_restarted`); one that restarted before the game started gets the session and route back, and the player carries on.
- **Moving boards:** scanning a new board ends the player's game on the old one.
- **Coaches** (players on the board owner's [coach list](#coaches)) stay connected when a game ends, whether it finished, timed out (`timeout`) or was stopped with `end-game`:
  - The finished game is saved as its own session (results, history and leaderboards as usual).
  - A **new session** starts straight away on the same board, with `coach: true`.
  - It has the **same route loaded** (`preset_loaded`). If the route no longer fits the board it starts as `starting`, without a route.
  - The player app gets it over the socket. The coach can `start-game` again or `load-path` another route.
  - The coach list is checked at that moment, so a player added mid-session stays connected from that game on.
  - **The coach is disconnected** after `disconnect`, after `end-game` before a game starts, and on board-side endings (`board_offline`, `board_restarted`, `board_power_save`, `board_reset`, `owner_ended`, ...).

### History, profiles and leaderboards

| Method | Path | Query | `data` |
|---|---|---|---|
| GET | `/session` | `limit?` (1–100, default 20) | Completed [Sessions](#session), newest first, with `pathId` populated |
| GET | `/session/leaderboard` | `type=games` | `{ data: [{ userId, username, totalScore, gamesPlayed, totalCorrect, totalWrong, lastPlayedAt, rank }], meta, me }`; `me` is the signed-in player's own entry (same fields), or `null` before their first finished game |
| GET | `/session/leaderboard` | `type=path`, `fitsHoles?`, `grade?` (1–5) | `{ data: [{ pathId: Path, plays, completed, abandoned, lastPlayedAt, rank }], meta }` (public routes only, most played first; `grade`: only routes of that difficulty) |
| GET | `/user` | `userId?` (omit for your own) | `{ user, stats, paths, recentGames }` |

- **Paging:** both leaderboards take `page` (1–10000) and `limit` (1–50). `meta` = `{ page, limit, total, totalPages, hasNext, hasPrev }`.
- **`/user` for your own profile:** `user` = `{ _id, firstName, lastName, email, isVerified, createdAt, updatedAt }`, and `stats` = `{ gamesPlayed, totalScore, totalCorrect, totalWrong, bestScore, lastPlayedAt }`.
- **`/user` for another player:** `email` is left out and `paths` lists only their public routes. In `recentGames`, a route the viewer can't see is replaced by `{ "name": "Private route" }`. *(The `recentGames` rule is uncommitted.)*

### Routes (paths)

A route is a list of steps `[holeIndex, hand]`, with `holeIndex` 0–999 and `hand` `0` (left) or `1` (right). There can be 1–200 steps, and names are 1–16 characters.

| Method | Path | Body / query | `data` |
|---|---|---|---|
| POST | `/path` | `{ name, path, macAddress or deviceId, isPublic?, difficulty? }` (1–5) | `201` [Path](#path) |
| PATCH | `/path` | `{ pathId, name?, path?, isPublic?, difficulty? }` | The updated [Path](#path) (yours only). Public is one-way: `isPublic: false` on a public route returns `409 PATH_ALREADY_PUBLIC`. `publishedAt` is set the first time it goes public. |
| DELETE | `/path` | `{ pathId }` | none (yours only) |
| GET | `/path` | `page?`, `limit?`, `fitsHoles?` | `{ list: [Path with deviceId = { _id, macAddress, name }], meta: { page, limit, total, publicTotal, hasMore } }`, your routes only |
| GET | `/path/:pathId` | `page?`, `limit?` | `{ path, rating, matches, meta }`; `rating` = `{ ratingAvg, ratingCount, ascentCount, verified, difficulty, communityDifficulty, difficultyVotes, grade, myRating, myDifficulty, canRate, isMine }` |
| PUT | `/path/:pathId/rating` | `{ stars?, difficulty? }` (each 1-5, at least one) | `{ ratingAvg, ratingCount, ascentCount, verified, difficulty, communityDifficulty, difficultyVotes, grade, myRating, myDifficulty, canRate }`. Public routes only (`409 PATH_NOT_PUBLIC`), not your own (`403 OWN_PATH`), and only once you've played it (`403 NOT_PLAYED`). One rating per player; sending again changes the fields sent. |
| DELETE | `/path/:pathId/rating` | | The same shape, with `myRating: null`. Your difficulty grade stays. |
| GET | `/path/my-progress` | | Your own games on each of your private routes, most recently played first (unplayed ones too): `{ routes: [{ path: { _id, name, steps, holeCount, grade, createdAt }, attempts, completions, bestScore, bestTime, accuracy, lastScore, firstPlayedAt, lastPlayedAt, recent: [{ _id, completed, endReason, score, correct, wrong, time, startedAt }] }], totals: { routes, played, attempts, completions } }`. `recent` is the latest 12 games, oldest first; `accuracy` is correct holes out of all holes hit (0–100). |
| GET | `/path/:pathId/history` | `page?`, `limit?` (≤50), `playerId?` | Your routes only (private too; `404` otherwise): `{ path, players: [{ player, attempts, completions, bestScore, bestTime, firstPlayedAt, lastPlayedAt }], attempts: [Attempt], meta }` |
| GET | `/path/history` | `page?`, `limit?`, `playerId?`, `pathId?` | Attempts across all your routes, newest first: `{ attempts: [Attempt with path = { _id, name, isPublic }], meta }` |
| GET | `/path/:pathId/board` | | `[{ _id, index, moduleType, isActive, holePositions }]` |
| GET | `/device/:macAddress/modules` | | The same shape as `/path/:pathId/board` |

**`POST /path`:** the board is given by `macAddress` (a board you've played on) or `deviceId` (its `_id` from `/device/search`). It must be listed by its owner (`isListed`) or one you've played on (connected now, or any time before), so routes can be made away from the board and uploaded later. Otherwise it returns `404 DEVICE_NOT_FOUND`, the same answer as for a board that doesn't exist. `GET /path/:pathId` and `GET /path` only include the board's `macAddress` for boards you've played on. `GET /device/:macAddress/modules` follows the same rule for players.

**Difficulty:** 1 Beginner, 2 Easy, 3 Medium, 4 Hard, 5 Expert. `difficulty` is the creator's grade; players who've played a public route can grade it too (`PUT /path/:pathId/rating`), giving `communityDifficulty` (average, 1 decimal) and `difficultyVotes`. `grade` is the one shown and filtered on: the players' (rounded) once 3 or more have graded it, else the creator's; missing when neither has.

**`GET /path/:pathId`:**
- **Who can see it:** anyone for a public route, only you for a private one. Others get `404`.
- **`path`:** the [Path](#path) with `userId` = `{ _id, firstName, lastName }`, plus `macAddress` if it's yours.
- **`matches`:** completed [Sessions](#session), best score first, with `userId` = `{ firstName, lastName }`.
- **`meta`:** `{ page, limit, total, totalPages, hasNext, hasPrev }`.

**Attempt** (route history): `{ _id, player: { _id, firstName, lastName }, status, completed, endReason, score, correct, wrong, time, durationMs, startedAt, endedAt }`. An attempt is a game that got under way on the route (finished, or abandoned part way); connecting without starting isn't one. `time` is the board's game time (finished games); `durationMs` is start to end for every attempt. Only the route's creator sees its history, so coaches can follow every student's attempts, private routes included.

**Ratings and verified routes:** `ratingAvg` (1 decimal) and `ratingCount` come from players' ratings; `ascentCount` is how many different players have completed it. A public route is `verified` while `ascentCount ≥ 10`, `ratingCount ≥ 5` and `ratingAvg ≥ 4.0` (`VERIFIED` in `pathRating.service.ts`); it's re-checked on every completion and rating, so it can be lost.

**`GET /path/:pathId/board`:** the layout of the board the route was made on, for drawing it. It never includes the board's MAC or hardware ids.

**`GET /device/:macAddress/modules`:** a board's layout. It's allowed while you're playing on that board, or when you can see a route made for it. Players don't get hardware ids. *(Uncommitted.)*

**`fitsHoles`:** only routes a board with that many active holes can play.

### Saved routes (favourites)

| Method | Path | Body / query | `data` |
|---|---|---|---|
| POST | `/path/saved` | `{ pathId }` | The bookmark (public routes or your own only) |
| DELETE | `/path/saved/:pathId` | | `{ ok: true }` |
| GET | `/path/saved` | `page?`, `limit?`, `q?` (name search, up to 40 chars), `fitsHoles?` | `{ list, meta: { page, limit, total, hasMore } }` |
| GET | `/path/saved/:pathId/check` | | `{ isSaved }` |

Each item in `list` is `{ _id, pathId, ownerId, userId, name, path, holeCount, savesCount, originDeleted, createdAt, updatedAt }`. If the author has since made a route private or deleted it, you keep the copy you saved, and `originDeleted` is `true` once it's deleted.

---

## 4. Owner app routes

All require an *owner* token. A board that isn't yours always returns `404 DEVICE_NOT_FOUND`, and nothing is sent to it.

### Boards

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/device` | | `{ count, devices: [Device with modules: [{ hardwareId, index, isActive, isOnline, lastSeenAt }]] }` (each board's modules and whether they answer it; `isOnline: null` = not reported) |
| GET | `/device/:macAddress` | | [Device](#device) |
| PUT | `/device/:macAddress` | `{ name?, gym?, city?, country?, isListed? }` (name 1–60 chars; the others up to 60, `""` clears) | [Device](#device). `isListed`: players can find the board in the board search (default `true`). |
| DELETE | `/device/:macAddress` | | none. Ends any game on it, deletes its modules and hole maps, and sends `unclaimed` to the board. |
| POST | `/device/:macAddress/pairing` | `{ enable }` | `{ isPairingMode, pairingExpiresAt }`. Pairing switches off after 5 minutes, so renew it while the screen is open. |
| PUT | `/device/:macAddress/peg-padding` | `{ padding }` (integer 20–600) | [Device](#device) with `pegPadding`. How far above the left-stick value still counts as left; sent to the board now (`set_peg_padding`) and with every layout sync. |
| POST | `/device/:macAddress/sync` | | none; sends the full layout to the board (`syncStatus` → `PENDING_SYNC`, then `SYNCED`, or `SYNC_FAILED` if the board doesn't confirm within 30 s). `409 DEVICE_OFFLINE` if the board is offline: it's synced automatically when it reconnects. |
| GET | `/device/:macAddress/troubleshoot` | | none; starts the board's self-test (~3 s). The report arrives on the socket as `self_test_result`. |
| GET | `/device/:macAddress/qr` | | `{ deviceId, qr }`. `qr` is the [QR code](#qr-code) string players scan, or `null` when the server has no copy of the board's secret it can show (make a new one). |
| POST | `/device/:macAddress/qr` | | `{ deviceId, qr }`: a new secret and code for the board. Older codes stop working, including the one the board prints over USB. Games already running carry on. |

**While a player's game is running** (`in_game` or `paused`), the routes that would disturb it (tests, blinking, the self-test, sync, hole positions, switching or removing a module) return `409 GAME_IN_PROGRESS`. Repeat the request with `?force=true` once the owner confirms: the player's game is ended first (`endReason: owner_ended`). Stopping a test (`exit`) is never blocked. Tests and blinking also need the board online (`409 DEVICE_OFFLINE`), and so does turning pairing on. Stored changes (hole positions, module state, removing a module) work while it's offline and reach it when it reconnects.

**Adding a board:** there's no REST route for this. The board registers itself over MQTT (`device_reg`) after Bluetooth setup, and appears on the owner's socket as `device_update`.

### Modules and holes

`slaveIdx` in request bodies is the module number counted from **1**. The backend sends it to the board counted from 0.

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/device/:macAddress/modules` | | [Modules](#module), by `index` |
| POST | `/device/:macAddress/modules` | `{ hardwareId, moduleType }` | `201` [Module](#module). The server picks the next free `index`; returns `409 MODULE_ALREADY_REGISTERED` if it's taken. The module starts with the default (horizontal) 12-hole layout, placed on the board grid clear of the other modules, and the board is sent `registerModule` then `syncHole`. The owner app offers the vertical and angled layouts too (`ownerApp/src/ui/board/presets.ts`). |
| DELETE | `/device/:macAddress/modules/:hardwareId` | | none |
| POST | `/device/:macAddress/modules/:hardwareId/identify` | `blink?` | `{ suggestedIndex }`; the module blinks, unless `?blink=false` (just the index; the owner app asks for it as soon as a module is found) |
| PUT | `/device/:macAddress/modules/:hardwareId/state` | `{ isActive }` | [Module](#module) |
| POST | `/device/:macAddress/modules/:hardwareId/holes/:index/identify` | | none; the hole blinks |
| GET | `/device/:macAddress/modules/:hardwareId/holes/positions` | | `[{ index, x, y }]` |
| PUT | `/device/:macAddress/modules/arrangement` | `{ modules: [{ hardwareId, holePositions: [{ index, x, y }] }] }` | [Modules](#module). Where each module sits on the board, moved and turned freely by the owner (positions can be any number, not just grid cells). Each module must keep the same holes (`400 HOLES_CHANGED` otherwise), so nothing is sent to the board and it's allowed mid-game. The player app draws the board exactly like this. |
| POST | `/device/:macAddress/modules/:hardwareId/holes/:index/light` | | Lights that hole's LED and leaves it on (sends `turnOnHole`). Used by the LED test; turn off with the troubleshoot `exit`. |
| PUT | `/device/:macAddress/modules/:hardwareId/holes/positions` | `{ holePositions: [{ index, x, y }], slaveIdx? }` | [Module](#module); also sends `syncHole` to the board |
| POST | `/device/:macAddress/troubleshoot/:hardwareId` | `{ type, slaveIdx }`, `type` = `led`, `sensor` or `exit` | none |

### Coaches

On the owner's boards, a coach stays connected when a game ends, with the same route loaded ([Connecting to a board and playing](#connecting-to-a-board-and-playing)). Each owner has their own list.

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/coach` | | `[{ userId, firstName, lastName, email, isCoach: true, since }]`, newest first. Full email addresses (the owner added these players). |
| GET | `/coach/search?q=` | | Up to 10 players `{ userId, firstName, lastName, email, isCoach }`. Every word of `q` must start a first name, last name or email. `q` must be at least 3 characters (`400 QUERY_TOO_SHORT`). Email addresses are masked (`ja•••@gmail.com`) unless `q` is that whole address. |
| POST | `/coach` | `{ userId }` | The player, now a coach. Adding twice is fine. `404 USER_NOT_FOUND`. |
| DELETE | `/coach/:userId` | | none. `404 COACH_NOT_FOUND` if not on this owner's list. A game in progress isn't affected; the next one ends their connection as for anyone. |

Owner tokens only (`403` for players).

### Firmware

Releases come from GitHub ([mqtt.md §8](mqtt.md#8-firmware-updates-ota)). A version is `"X.Y.Z"`; `current: null` means firmware too old to report one, which has to be flashed over USB once.

| Method | Path | Body | `data` |
|---|---|---|---|
| GET | `/firmware/releases` | | `{ enabled, checked, releases: [{ target: "master" \| "slave", version, notes, publishedAt, usb, ota }] }`, newest first for each target. `usb`: has a full flash image (the owner app can flash it over a cable). `ota`: has an app image (boards can update to it over the air). `enabled` is false without `FIRMWARE_REPO`; `checked` is false when GitHub couldn't be reached. |
| GET | `/firmware/:target/:version/flash-image` | | **Binary** (`application/octet-stream`, header `X-Firmware-SHA256`): the release's `.merged.bin` (bootloader, partition table and app, written at 0x0) without its trailing empty flash. `404 FIRMWARE_NOT_FOUND` if the release has no USB image, `502 FIRMWARE_BAD_IMAGE` if the file isn't a full flash image. 10 a minute. |
| GET | `/device/:macAddress/firmware` | | `{ enabled, checked, master: Info, modules: [Info & { hardwareId, index }] }`, `Info` = `{ current, latest, notes, updateAvailable }`. `latest` is the newest release with an app image. `enabled` is false unless both `FIRMWARE_REPO` and `FIRMWARE_BASE_URL` are set. |
| POST | `/device/:macAddress/firmware/update` | `{ target: "master" \| "module", hardwareId? }` | `{ version }`: sends `ota_update` for the newest release. Progress arrives on the socket as `ota_progress`. `409 FIRMWARE_TOO_OLD` (no version reported), `409 FIRMWARE_UP_TO_DATE`, `409 DEVICE_OFFLINE`, `409 GAME_IN_PROGRESS` (repeat with `?force=true`), `502 FIRMWARE_CHECK_FAILED` / `FIRMWARE_DOWNLOAD_FAILED` (GitHub), `503 OTA_NOT_CONFIGURED`. |

The boards' own download, `GET /firmware/:target/<version>.bin?exp=…&sig=…`, takes no token: it only works through the signed link in an `ota_update` command, for 15 minutes (`403 FIRMWARE_LINK_INVALID` otherwise).

**Field rules:**
- **`hardwareId`:** 1–64 printable ASCII characters, with no spaces.
- **Hole positions:** up to 12. `index` is the hole's sensor (and LED ring) number, 0–11, and each can appear once. `x` and `y` are grid cells between −100000 and 100000. The same 0–11 range applies to `:index` in the hole routes.
- **Hole count:** changing active modules or hole positions recalculates the board's `holeCount`.

---

## 5. Live WebSocket

`GET /api/v1/device/live`, upgraded to a WebSocket. The token goes in the `Authorization` header, or as `?token=<accessToken>` where headers can't be set. Players and owners both use it.

Messages are JSON, and each one has `type` and `ts` (milliseconds since 1970).

### Server → owner

| `type` | Payload | When |
|---|---|---|
| `devices_snapshot` | `data: [Device]` | On connect |
| `device_update` | `data: Device` | A board registers, comes online or goes offline, or reports a layout sync result |
| `module_discovered` | `deviceId` (MAC), `data: { hardwareId, moduleType }` | A new module is found while pairing |
| `module_state_changed` | `deviceId`, `data: { hardwareId, isActive }` | The board reports a module switched on or off |
| `device_removed` | `deviceId`, `data: { reason: "factory_reset" }` | The arena's reset button was held: it left the account (its peg boards and hole maps too). |
| `module_status` | `deviceId`, `data: { modules: [{ hardwareId, index, isActive, isOnline, lastSeenAt }] }` | Modules start or stop answering their board (board `module_status`), or the board goes offline (all its modules go offline). `isOnline: null`: the board's firmware doesn't report it. |
| `sensore_troubleshoot_data` | `deviceId`, `data` (as the board sent it) | Sensor test readings. The misspelling is what the app listens for. |
| `self_test_result` | `deviceId`, `data: { modules: [{ hardwareId, index, active, responding, ok, covered, missing, mapped }] }` | The board finished its self-test. Sensor numbers from 0. |
| `ota_progress` | `deviceId`, `data: { target: "master" \| "module", hardwareId, version, state, percent, error }` | A firmware update's progress. `state`: `downloading`, `sending` (to a module), `installing`, `done`, `failed` (it keeps its old firmware; `error` says why). |
| `firmware_changed` | `deviceId`, `data: { hardwareId, firmwareVersion }` | A module reports a new firmware version (the board's own arrives in `device_update`). |
| `ping` | | Every 25 s |

### Server → player

| `type` | Payload | When |
|---|---|---|
| `device_snapshot` | `data: LiveStatus` or `null` | On connect |
| `device_update` | `data: LiveStatus` | Any change to the player's game (status, score, end, with `sessionId.endReason`), and the board going offline or coming back (`isOnline`) |
| `game_error` | `data: { reason, message }` | The board couldn't do what the player asked (e.g. no playable holes) |
| `ping` | | Every 25 s |

### Owner → server

| `type` | Payload | Sends to the board |
|---|---|---|
| `PING_HOLE` | `payload: { macAddress, hardwareId, index, slaveIdx }` (`slaveIdx` from 1) | `turnOnHole` |
| `IR_TROUBLESHOOT` | `payload: { macAddress, hardwareId }` | `irTroubleshoot` |

**Ignored messages:** commands for boards the owner doesn't own, boards that are offline or have a game running (a socket can't ask the owner; the HTTP routes do), and anything players send.

**Close codes:**

| Code | Meaning |
|---|---|
| `4001` | The sign-in was revoked, by logout, a password change or token reuse. |
| `1009` | A message was larger than 16 KiB. *(Uncommitted.)* |

---

## 6. Boards: MQTT

A board's topics all start with `devices/<id>/`, where `<id>` is its MAC address in upper case. Every payload is a JSON object with a `type`. Anything not listed here is ignored.

### Topics

| Topic | Direction | Carries |
|---|---|---|
| `devices/<id>/reg` | board → backend | `device_reg` |
| `devices/<id>/status` | board → backend | `presence`, session acknowledgements |
| `devices/<id>/events` | board → backend | Everything else the board reports |
| `devices/<id>/sync_result` | board → backend | `Sync_result` |
| `devices/<id>/cmd` | backend → board | Commands |
| `devices/<id>/command/sync` | backend → board | `Sync_layout` |

Older firmware sends some session events on `cmd`. They're still accepted if they carry a `session_id`, but new firmware should use `events`.

### Board → backend

| `type` | Topic | Fields | Effect |
|---|---|---|---|
| `device_reg` | `reg` | `userId` (the owner's account id), `deviceSecret`?, `name`?, `fresh`?, `fw`? (its firmware version) | Registers a new board to that owner, or marks the owner's own board online. A board that belongs to **another** account is left alone; its owner must remove it first. `deviceSecret` is only recorded on first registration. A board removed while offline that reports `fresh: false` gets `unclaimed` instead of being re-added. Answered with `registered`. |
| `presence` | `status` | `online: boolean` | Online and offline in both apps. Set a retained Last Will of `{"type":"presence","online":false}`, and publish `{"type":"presence","online":true}` (retained) after connecting. |
| `board_state` | `status` | `state`, `session_id`, `boot` | Not retained; after every connect. The backend reconciles its live session with the board's and, unless a game is running, sends the full layout. See [mqtt.md](mqtt.md#3-board--backend). |
| `self_test_result` | `events` | `modules: [...]` | Forwarded to the owner app |
| `modulesDiscovered` | `events` | `hardwareIds: string[]`, `moduleType: string` or `string[]` | Offered to the owner while pairing is on. Already-registered modules are skipped. |
| `Module_state_changed` | `events` | `hardwareId`, `isActive: boolean` | Updates the module |
| `module_status` | `events` | `modules: [{ hardwareId, online: boolean }]` | Which modules answer the board (7 s without word = offline). After every connect and on every change. Stored on the modules and sent to the owner app. |
| `irSensorData` | `events` | `data` | Forwarded to the owner app |
| `Sync_result` | `sync_result` | `status: "success"`, `"busy"` (a game is running) or `"error"` | `syncStatus` → `SYNCED` or `SYNC_FAILED` |

### Session events (board → backend)

These all carry the `session_id` from `start_session`. They only count if that session is live **on this same board**.

| `type` | Fields | Effect |
|---|---|---|
| *(any message on `status`)* | `session_id` | Acknowledges `start_session`. Must arrive within 15 s. |
| `session_started` | | → `in_game` |
| `preset_loaded` | | → `preset_loaded` |
| `pause_game` | | `in_game` → `paused` |
| `resume_game` | | `paused` → `in_game` |
| `score_update` | `score`, `correct`, `wrong` | Live score. Values are rounded and clamped to 0–1,000,000. |
| `board_mode` | `mode`: `"online"` or `"manual"` | Manual mode blocks loading routes from the app |
| `game_error` | `reason`: `no_holes`, `busy`, `manual_mode`, `no_session` | Sent to the player as `game_error` with a readable `message` |
| `session_end` | `final_score` (or `score`), `correct`, `wrong`, `time` | → `completed`, counted in the leaderboards. Final. |
| `timeout` | | → `abandoned`. Final. |
| `session_cancelled` | `reason`: `power_save` or `board_reset` | The board cleared the game itself (front panel) → `abandoned`, end reason `board_power_save` / `board_reset`. Final. |

After `session_end` or `timeout`, a coach gets a new session at once: `start_session`, then `preset` with the same route ([Coaches](#coaches)).

```json
{ "type": "score_update", "session_id": "665f1c2e9b1e8a0012345678", "score": 120, "correct": 8, "wrong": 1 }
```

### Backend → board (`devices/<id>/cmd`)

| `type` | Fields | Sent when |
|---|---|---|
| `start_session` | `session_id`, `ts` | A player scans the board |
| `preset` | `path: [holeIndex, hand][]`, `name`, `preset_size` (string), `session_id`, `ts` | A player loads a route |
| `start_game` / `pause_game` / `resume_game` / `end_game` | `session_id`, `ts` | Player game commands; `end_game` also when the owner overrides a game or the backend ends one the board still holds |
| `unclaimed` | | The owner removed the board (also resent if a removed board reports in) |
| `registered` | | Answer to `device_reg` |
| `startPairing` / `stopPairing` | | Pairing toggled |
| `identify_module` | `hardwareId` | Blink a module |
| `registerModule` | `hardwareId`, `index` | Module added |
| `removeModule` | `hardwareId` | Module removed |
| `set_module_state` | `hardwareId`, `isActive` | Module switched on or off |
| `identifyHole` | `hardwareId`, `index` | Blink a hole |
| `syncHole` | `hardwareId`, `layout: number[]`, `slaveIdx` (from 0) | Hole positions saved |
| `turnOnHole` | `hardwareId`, `index`, `slaveIdx` (from 0) | Owner socket `PING_HOLE` |
| `irTroubleshoot` | `hardwareId` | Owner socket `IR_TROUBLESHOOT` |
| `self_test` | | Test all modules (self-test) |
| `troubleshootLed` / `troubleshootSensor` / `exit` | `hardwareId`, `slaveIdx` (from 0) | Module tests |

On `devices/<id>/command/sync`:

```json
{ "type": "Sync_layout", "macAddress": "AA:BB:CC:DD:EE:FF", "layout": [ { "hardwareId": "…", "moduleType": "peg", "index": 1, "isActive": true, "holes": [0, 1, 2], "holePositions": [ { "index": 0, "x": 0, "y": 0 } ] } ] }
```

`holes` (and `syncHole`'s `layout`) are the sensors the module's holes use: the holes' own numbers, sorted. Sent when the owner syncs, and automatically when the board comes back online.

For broker accounts, TLS and ACLs, see [mqtt.md section 6](mqtt.md#6-broker-setup-production).

---

## 7. Boards: Bluetooth setup and QR code

### Bluetooth (owner app → board)

The app connects to the Nordic UART service:

| | UUID |
|---|---|
| Service | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` |
| App → board (write) | `6e400002-b5a3-f393-e0a9-e50e24dcca9e` |

It writes two lines ending in `\n`, 500 ms apart. Commas and line breaks aren't allowed in any value. `USER` is the signed-in owner's account id.

```
AUTH:<setup password>
SSID:<ssid>,PASS:<password>,USER:<owner account id>
```

The board restarts, joins Wi-Fi and sends `device_reg` with that id in `userId`. The app waits for the board's `device_update` on the socket before showing success. Details in [mqtt.md](mqtt.md#1-onboarding-owner-app--board-over-bluetooth).

### QR code

The player app scans a plain JSON string. URLs are rejected.

```json
{ "type": "device", "v": 1, "deviceId": "AA:BB:CC:DD:EE:FF", "deviceSecret": "<random, 16+ chars>" }
```

| Field | Rules |
|---|---|
| `type` | Exactly `"device"` |
| `v` | The number `1` |
| `deviceId` | The board's MAC, as registered |
| `deviceSecret` | Required if the board has one, and must match it exactly. Leave it out for boards without one; that only works while `REQUIRE_DEVICE_SECRET` is off. |

A board's secret is the one it sent in its first `device_reg`, until the owner makes a new code with `POST /device/:macAddress/qr`. The owner app shows the current code from `GET /device/:macAddress/qr` and can export it as an image to print. The server stores a hash to check scans with, and an encrypted copy (key: `DEVICE_QR_KEY`) so the owner can see the code. Boards registered before the encrypted copy existed get one the next time they report in with the same secret.

---

## 8. Shared data shapes

Dates are ISO 8601 strings, and ids are strings.

### Profile

```json
{ "id": "…", "role": "user", "email": "…", "name": "Pat Player", "firstName": "Pat", "lastName": "Player",
  "city": "Dhaka", "country": "Bangladesh", "gym": "Peak Gym",
  "avatar": "https://…", "isVerified": true, "authProviders": ["password", "google"], "createdAt": "…" }
```

Owners have `name` only, without `firstName`, `lastName`, `city`, `country` or `gym`. Players' `city`, `country` and `gym` are `""` when not set, and are shown to other players on their profile (`GET /user`).

### Device

```json
{ "_id": "…", "name": "Gym board", "macAddress": "AA:BB:CC:DD:EE:FF", "admin": "<owner id>", "isOnline": true,
  "lastSeenAt": "…", "isPairingMode": false, "syncStatus": "SYNCED", "holeCount": 40, "gym": "Peak Gym", "city": "Dhaka",
  "country": "Bangladesh", "isListed": true, "createdAt": "…", "updatedAt": "…" }
```

`syncStatus` is one of `NOT_CONFIGURED`, `PENDING_SYNC`, `SYNCED` or `SYNC_FAILED`.

### Module

```json
{ "_id": "…", "masterDeviceId": "<device _id>", "hardwareId": "HW-123", "moduleType": "peg", "index": 1,
  "isActive": true, "holePositions": [ { "index": 0, "x": 2, "y": 3 } ], "isOnline": true, "lastSeenAt": "…",
  "createdAt": "…", "updatedAt": "…" }
```

`isOnline` / `lastSeenAt`: whether the module answers its board, as the board reports it (`module_status`); missing until then.

Players receive only `_id`, `index`, `moduleType`, `isActive` and `holePositions`.

### Path

```json
{ "_id": "…", "userId": "<player id>", "deviceId": "<device _id>", "name": "Apex", "path": [[0, 0], [3, 1]],
  "holeCount": 4, "isPublic": true, "savesCount": 2, "difficulty": 4, "communityDifficulty": 3.7,
  "difficultyVotes": 6, "grade": 4, "createdAt": "…", "updatedAt": "…" }
```

`holeCount` is the highest hole index plus one: the number of holes a board needs to play the route.

### Session

```json
{ "_id": "…", "userId": "…", "deviceId": "<device _id>", "pathId": "<path _id>", "control": "online",
  "status": "in_game", "isActive": true, "score": 120, "correct": 8, "wrong": 1, "time": 95,
  "startedAt": "…", "endedAt": null, "createdAt": "…", "updatedAt": "…", "coach": false }
```

`coach` is true when the player was on the board owner's coach list when the session started.

**`status`** is one of the following:

| Group | Values |
|---|---|
| Live | `connecting`, `starting`, `preset_loaded`, `in_game`, `paused` |
| Ended | `completed`, `abandoned`, `connection_failed` |

**`control`** is `online` or `manual`.

**Limits:** a board has at most one live session, and so does a player. A session nobody has touched for 2 hours no longer holds its board.

### Live status

What the player app gets from `GET /device/connected` and the socket:

```json
{
  "_id": "<device _id>", "deviceId": "<device _id>", "macAddress": "AA:BB:CC:DD:EE:FF",
  "deviceSecret": "AA:BB:CC:DD:EE:FF", "name": "Gym board", "isOnline": true, "holeCount": 40,
  "offlineModules": [], "isAvailable": false, "userId": "<player id>",
  "path": { "_id": "…", "name": "Apex", "path": [[0, 0]], "isPublic": true },
  "sessionId": { "…Session fields…": "", "deviceId": "<device _id>", "deviceSecret": "AA:BB:CC:DD:EE:FF" }
}
```

**Field notes:**
- **`deviceSecret`:** this holds the board's **MAC address**, not its QR secret. The player app reads the MAC from this field for historical reasons.
- **`path`:** the populated route when the status comes from `GET /device/connected`. In socket updates it's only the route's id.
