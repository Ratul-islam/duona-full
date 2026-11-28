# Board integration: testing, connections and failsafes

**Date:** 2026-11-06
**Scope:** board firmware (`backend/docs/master.ino`, `backend/docs/slave.ino`), backend (MQTT, sessions, owner hardware routes), owner app (tests, self-test, layout), player app (game flow).

---

## Summary

The whole chain was traced end to end: player app → backend → MQTT → board (master) → ESP-NOW → module (slave) → back.

**Before:** several problems stopped games working correctly, and there were almost no failsafes:
- holes lit in the wrong place when a module was switched off;
- a missing sensor chip broke games;
- sessions got stuck after a board restart;
- modules needed a button press after every power cycle;
- events were lost when Wi-Fi dropped;
- "Test all modules" never stopped streaming.

**Now:**
- Hole numbering is the same everywhere.
- Every connection recovers by itself.
- The backend and board reconcile their state after every reconnect.
- Sessions that can't continue end with a reason the player is shown.
- Owners get a prompt before their action ends a player's game.

**Verification**
- Backend: **85/85 tests pass**, 16 of them new and covering the failsafes below.
- Apps: both type-check and lint clean.
- Firmware: both files compile cleanly with `-Wall` on a host build (real ArduinoJson v7, stubbed ESP32 APIs). **They have not been built for or run on an ESP32.** See [Testing](#testing).

---

## Decisions you made

| Question | Your answer | What it does |
|---|---|---|
| Owner tests/changes a board while a player's game runs | Prompt; if they continue, end the game and run | Backend returns `409 GAME_IN_PROGRESS`; the owner app asks *"A player is in a game… End their game?"* and retries with `?force=true`. The player's game ends with reason `owner_ended`. |
| Prompt scope | Only running/paused games | A connected player who hasn't started isn't interrupted. The route is re-checked when they press Start. |
| Board goes offline mid-game | Wait 2 min, then end | Short Wi-Fi drops don't end a game: the board keeps playing and reports the result when it reconnects. After 2 minutes the session ends (`board_offline`). |
| A module stops responding mid-game | Skip its holes | The board skips steps on that module (no points, no penalty) and continues. |
| "Test all modules" | Self-test with report | ~3 s check of every module plus an LED chase, then a per-module report in the owner app. |
| Hand colour | Red left, blue right | The target ring shows which hand to use, matching the player app's colours. |

---

## Problems found and fixed

### Games played wrong

| # | Problem | Fix |
|---|---|---|
| 1 | **Hole numbering mismatch.** The player app numbers a route's holes across *active* modules only. The master's hole map included switched-off modules, so with one switched off, every later hole lit the wrong ring. | The master builds its hole map from active modules only, in the same order as the player app: module order, then hole (sensor) number. Documented in `mqtt.md`. |
| 2 | **Wrong sensors read.** The backend sent each module's layout as `0…n-1` (a count), and the firmware's `Sync_layout` handler did the same. Holes using other sensor numbers were read from the wrong sensors. | The backend sends the holes' real sensor numbers (`syncHole.layout`, `Sync_layout[].holes`). The firmware reads them (and falls back to `holePositions[].index`). |
| 3 | **Missing sensor chip broke games.** The slave reported `0` for sensors on a missing ADS chip, which reads as "covered". That gave a phantom wrong hit at start, and that hole could never be hit, so the game timed out. | Sensors on a missing chip are no longer reported. The master ignores negative values. The first reading after streaming starts only sets the sensor's state, so a hole already covered at start isn't a hit. |
| 4 | **Second Start reset the game.** A second `start_game` restarted a running game from zero, and a `preset` mid-game replaced the route. | The firmware refuses both during a game. The backend checks the game's state first: load and start only before the game starts, pause only in game, resume only when paused. |
| 5 | **Route bigger than the board.** A route needing more holes than the board has would silently skip steps. | `load-path` and `start-game` return `409 ROUTE_DOESNT_FIT`. It's re-checked at start because the owner may have switched a module off in between. |
| 6 | **Ending before start left the player stuck.** "End game" before the game started: the board dropped the session silently, so the player stayed "connected" forever. | The backend ends a not-yet-started session itself (`ended_by_player`). It isn't counted as a play on the route. |

### Connections and recovery

| # | Problem | Fix |
|---|---|---|
| 7 | **Slave reboot.** Modules needed the 3-second button hold after **every** power cycle. | Slaves remember their board and reconnect automatically on boot, starting from the saved Wi-Fi channel. Hold 3 s to pair with a new board; hold 10 s to forget the board. |
| 8 | **No link-loss detection between board and modules.** | The master `PING`s every module every 2 s and each module answers `HB`. A module that hears nothing for 8 s rescans channels and reconnects by itself, e.g. after the router changed channel. In a game, a module silent for 3 s has its holes skipped. A slave on old master firmware (no PING) never triggers this, so it doesn't loop. |
| 9 | **Slave did work on the Wi-Fi task.** Its ESP-NOW receive callback drove the LEDs and blocked for 1.2 s flashing. | Messages are queued and handled in `loop()`. |
| 10 | **Changes made while the board was offline never reached it** (sync, hole layouts, module add/remove/switch). | The board reports `board_state` after every reconnect; unless a game is running, the backend then sends the full layout. |
| 11 | **Board restart lost the session.** Afterwards `preset`/`start_game` were silently ignored and the player was stuck. | Game commands carry `session_id`; a board that lost its session takes it over. On reconnect the backend reconciles. If the game had started, it's lost: the session ends (`board_restarted`) and the player is told. If it hadn't, the board gets the session and route back and the player carries on. If the board holds a session the backend already ended, it's told to drop it. |
| 12 | **Game results lost on MQTT drop.** If MQTT dropped mid-game, `session_end` was dropped and the session hung. | The master keeps important events (results, scores, sync results, test reports) in an outbox while offline and sends them first on reconnect, *before* reporting its state, so a game finished offline is recorded as completed. |
| 13 | **Reconnects froze the game loop.** Each MQTT reconnect attempt could block it for seconds. | Socket timeout 3 s and backoff 2 s → 30 s, so a dead broker doesn't stall play. |
| 14 | **Backend handled a board's messages concurrently.** A final score and "I'm idle now" could be applied out of order. | Each board's messages are handled one at a time, in arrival order; different boards still run in parallel. |
| 15 | **Echo misread as a board event.** The backend subscribes to `cmd` and sees its own commands. Once game commands carry `session_id`, an echoed `pause_game` would have been read as the board pausing. | The echo filter now covers every backend command. |
| 16 | **Removed board re-added itself.** A board removed while offline came back on reconnect and silently re-registered to the same owner. | Removed boards are recorded. The board sends `fresh: true` only on its first registration after Bluetooth setup. A removed board reporting `fresh: false` is answered with `unclaimed` (it returns to setup) instead of being re-added. Firmware without the flag is let through as before. |
| 17 | **Commands to an offline board "succeeded" silently,** and starting a game on one took 15 s to fail. | Tests, blinking, the self-test, pairing and sync return `409 DEVICE_OFFLINE` with a clear message. Starting a session fails at once. Stored changes (layout, module state, removal) still save while offline and reach the board when it reconnects. |
| 18 | **Unconfirmed sync stayed `PENDING_SYNC` forever.** | Marked `SYNC_FAILED` after 30 s. The automatic sync on reconnect fixes it. |

### Testing tools

| # | Problem | Fix |
|---|---|---|
| 19 | **"Test all modules" never stopped.** It started sensor streaming on every module, never stopped it, and nothing showed the results. | Replaced by a real self-test (see below). |
| 20 | **Tests stayed on forever.** LED and sensor tests stayed on if the owner app was closed or crashed. | The board switches a test off after 90 s idle. The LED and sensor test screens renew it every 30 s while open. A renewal that fails (a game started, the board went offline) stops the test and says why, rather than popping up a question. |
| 21 | **Sensor test read mapped sensors only,** so "Sensors without a hole" could never show anything. | The sensor test reads all 12 sensors; the layout is restored afterwards. |
| 22 | **Hole numbers out of range.** Hole numbers above 11 were accepted, though the hardware has 12 sensors per module. | Validated as 0–11, with at most 12 holes per module. |
| 23 | **Route upload errors were unreadable.** The player saw "Request failed with status code 409". | The backend's reason is shown. |

---

## How it behaves now

### Self-test ("Test all modules")
1. The owner taps **Test all modules**. If a player is in a game, the owner is asked first.
2. Every module streams all 12 sensors for ~3 s while each ring lights in turn (the owner can watch the LEDs).
3. The owner app shows a report per module:
   - **All good:** N sensors reading.
   - **Needs attention:** holes that read "covered" the whole time (blocked or faulty sensor), or holes with no reading (sensor chip not found).
   - **Not responding:** check power and pairing.

   Only the module's mapped holes are judged, or all 12 if it isn't mapped yet.
4. If no report arrives within 20 s, the sheet says so and offers **Try again**.

### When a game can't go on
The player is told why, in plain words. Each reason is stored on the session as `endReason`.

| Reason | When |
|---|---|
| `timeout` | No correct hit for 60 s (existing rule) |
| `owner_ended` | The owner confirmed ending it to test or change the board |
| `board_offline` | The board was offline for 2 minutes |
| `board_restarted` | The board came back without the game |
| `board_no_response` | The player ended a running game and the board didn't report the score within 10 s |
| `board_removed`, `stale`, `not_acknowledged` | The board was removed, the session was idle 2 h, or the board never answered the start |

While the board is offline, the player app shows *"The board went offline. Waiting for it to come back; the game ends if it's gone for 2 minutes."*

When the board can't do something it was asked, the player sees why: no playable holes, busy, manual mode, or lost session.

All of this is enforced by a **sweeper** that runs every 5 s on the backend. It works from what's stored in the database, so a backend restart doesn't lose any of these timers.

---

## Contract changes

All are documented in [backend/docs/mqtt.md](backend/docs/mqtt.md) and [backend/docs/api.md](backend/docs/api.md).

**Board → backend**
- New: `board_state` (non-retained, after every connect), `game_error`, `self_test_result`.
- `device_reg` gains `fresh`.
- `Sync_result` can be `busy`.

**Backend → board**
- New: `registered`, `self_test`.
- `preset`, `start_game`, `pause_game`, `resume_game` and `end_game` carry `session_id`.
- `Sync_layout` modules carry `holes` (`holePositions` stays for older firmware).

**Board ↔ module (ESP-NOW)**
- New: `PING`/`HB`, `UNPAIR`, `LED:<ring>:L|R`.

**REST API**
- `?force=true` on owner hardware routes.
- New `409` codes: `GAME_IN_PROGRESS`, `DEVICE_OFFLINE`, `ROUTE_DOESNT_FIT`, `GAME_NOT_RUNNING`, `SESSION_CONNECTING`.

**Socket**
- Owners: `self_test_result`.
- Players: `game_error`; live status carries `isOnline` and `sessionId.endReason`.

**Compatibility:** update **both firmwares together**. A new module with an old master works, without link-loss detection. An old module ignores the hand colour.

---

## Files changed

**Firmware**
- `backend/docs/master.ino`: rewritten section by section, same structure, serial menu and contract. Adds a `selftest` serial command.
- `backend/docs/slave.ino`: rewritten.

**Backend**
- Changed:
  - `modules/session/` (services, controller, model)
  - `modules/device/` (service, controller, model, routes)
  - `modules/mqtt/mqtt.ts`, `modules/mqtt/mqtt.handler.ts`
  - `modules/ws/ws.hub.ts`
  - `utils/schemas.ts`
- New:
  - `modules/device/releasedDevice.model.ts`
  - `modules/session/sweeper.ts`
  - `plugins/sweeper.ts`
- Tests: `test/game.test.ts`, with a new "board link and failsafes" suite.

**Owner app**
- New:
  - `src/masterDevice/gameGuard.ts` (the prompt and retry)
  - `src/ui/board/SelfTestSheet.tsx`
- Changed:
  - `src/masterDevice/msterDevice.services.ts`
  - `app/(app)/manage-device.tsx`
  - `app/(app)/led-test.tsx`
  - `app/(app)/sensor-test.tsx`
  - `app/(app)/edit-layout.tsx` (shows "saved, board offline")
  - `app/(app)/add-module.tsx` (says why pairing couldn't start)

**Player app**
- `hooks/useDeviceLive.ts`
- `app/(app)/device.tsx`
- `app/(app)/my-routes.tsx`

---

## Testing

**Done**
- **Backend:** `npm test` gives 85/85 passing. The 16 new tests cover:
  - real sensor numbers in layouts, and sync confirmation and timeout;
  - the owner prompt and force path, with `end_game` reaching the board before the test command;
  - refusals for an offline board;
  - route fit at load and at start;
  - game-state guards;
  - ending before start;
  - ending a running game with and without the board's reply;
  - the 2-minute offline grace;
  - board restarted mid-game and before start;
  - a stale session held by the board;
  - echo filtering;
  - a removed board returning;
  - `game_error` and `self_test_result` forwarding;
  - a stuck `connecting` session.

  Three existing tests were updated: their boards now have holes, and the board reports each game step.
- **Apps:** `tsc --noEmit` and ESLint pass on the owner app and the player app.
- **Firmware:** both files compile without errors or warnings on the host with the real ArduinoJson v7 header and stubs for the ESP32/Arduino APIs. The check was confirmed to catch errors. This proves the code is consistent with itself, **not** that it matches your exact library versions, or that it runs.

**Not done (needs your hardware)**
- No ESP32 build, flash, or run. The firmware uses the Arduino-ESP32 3.x receive-callback signature, as before.
- The owner and player app changes haven't been run on a device.

**Hardware checklist** (flash both firmwares first):
1. **Module power cycle:** it reconnects by itself within a few seconds, no button. The master's `list` shows it responding.
2. **Master power cycle mid-game:** the player is told the game was lost.
3. **Master power cycle after loading a route but before Start:** the player can still press Start.
4. **Router Wi-Fi off for 30 s mid-game:** the game continues on the board. After Wi-Fi returns, the score is right and the session completes normally.
5. **Wi-Fi off for 3 minutes mid-game:** the player sees "board offline", then "Game ended".
6. **Unplug a module mid-game:** its holes are skipped and the game continues.
7. **Switch a module off in the owner app, then create a route:** the lit holes match the route.
8. **Unplug one ADS chip:** the self-test shows those holes as "no reading", and games don't get phantom hits.
9. **Owner runs the LED test during a game:** the prompt appears; confirming ends the game and the test runs.
10. **Close the owner app with an LED lit:** it turns off within 90 s.
11. **Remove a board while it's off, then power it on:** it returns to Bluetooth setup and isn't re-added.
12. **Route with left/right steps:** rings light red (left) / blue (right).

---

## Things I noticed but didn't change

- **Credentials in firmware.** `master.ino` hard-codes the MQTT host, user and password and uses plain MQTT. Production needs per-board credentials and TLS (see `mqtt.md` §6).
- **Power draw.** `LED:ALL_ON` lights all 192 LEDs per module at brightness 150. Check your power supply can take every module doing that at once (e.g. "All on" in the LED test).
- **Sensor chip and threshold.** The slave uses `Adafruit_ADS1015` (12-bit) while its comments say ADS1115. The hit threshold (1000, "below = hit") is tuned for whichever is fitted; the self-test report is a good way to check it.
- **Peer limit.** ESP-NOW allows about 20 unencrypted peers per master, so that's the practical module limit per board.
- **Native module in the owner app.** It now uses `@react-native-menu/menu` (added in the earlier redesign), so it needs a new dev build.
