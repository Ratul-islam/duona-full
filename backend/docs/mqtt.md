# Board ↔ backend contract

This is what the backend expects from board firmware. It covers the Bluetooth setup, the MQTT topics and messages, and the broker setup. Anything not listed here is ignored.

A board's **id** is its MAC address in upper case, e.g. `AA:BB:CC:DD:EE:FF`. It must match `^[A-Za-z0-9:_-]{3,64}$`: no `/`, `+`, `#` or spaces. The same id appears in the topics, in the QR code and in the database.

## 1. Onboarding (owner app → board, over Bluetooth)

The owner app connects to the board's Nordic UART service:

| | UUID |
|---|---|
| Service | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` |
| App → board (write) | `6e400002-b5a3-f393-e0a9-e50e24dcca9e` |
| Board → app (notify) | `6e400003-b5a3-f393-e0a9-e50e24dcca9e` |

If the board advertises the service UUID, the app lists it as a board. Otherwise it is only listed under "show all nearby devices".

The board advertises as `Board-XXYY`, where `XXYY` are the last two bytes of its id.

The app writes newline-terminated lines. Long lines are split into MTU-sized writes; the board joins them up to the newline (at most 159 characters):

```
AUTH:<setup password>
SCAN                       (optional)
SSID:<ssid>,PASS:<password>,USER:<owner account id>
```

`SCAN` (after a correct `AUTH:`) lists the Wi-Fi networks the board can see, so the owner picks one instead of typing its name. The board answers `SCAN:START`, then one `NET:<rssi>:<secure 0|1>:<ssid>` per network (strongest first, each name once, hidden networks left out, at most 25; the name is last because it may contain `:`), then `SCAN:END:<count>`. The scan takes a few seconds. Firmware without it answers `ERR:FORMAT`, and the app falls back to typing the name.

Values are sent as typed. The app refuses commas and line breaks in any of them, because the board splits on `,` and reads up to the newline. `USER` is the signed-in owner's account id; the board stores it and sends it as `userId` in `device_reg`. (The board also accepts `USER:<id>` as its own line within 2.5 s of the `SSID` line.)

What happens next:

The board answers each line on a notify characteristic, `6e400003-b5a3-f393-e0a9-e50e24dcca9e`, with newline-terminated replies:

| Reply | After | Meaning |
|---|---|---|
| `AUTH:OK` / `AUTH:FAIL` | `AUTH:` line | Setup password right / wrong |
| `SCAN:START`, `NET:…`, `SCAN:END:<n>` | `SCAN` | The networks the board sees (above) |
| `SAVED` | `SSID:` line | Wi-Fi and owner stored; restarting |
| `SAVED:NO_OWNER` | `SSID:` line | Wi-Fi stored but no `USER:` was ever sent, so the board can't register |
| `ERR:AUTH` | any other line | Sent before a correct `AUTH:` line; ignored |
| `ERR:FORMAT` | any other line | Not understood |

1. **Wrong setup password:** the board replies `AUTH:FAIL`, ignores the rest and stays in setup mode.
2. **Accepted:** the board replies `SAVED`, then about 2.5 s later closes the Bluetooth link, restarts and joins Wi-Fi. If it can't within 60 s, it goes back to Bluetooth setup. (Firmware without the notify characteristic doesn't reply; the app then waits up to 25 s for the link to drop.)
3. It connects to MQTT and sends `device_reg` (below) with `userId`. The backend creates the board for that owner (or marks it online) and pushes `device_update` to the owner's app.
4. The app shows success when a `device_update` arrives for a board whose id ends in `:XX:YY` (it also polls `GET /device` every 5 s). It gives up after 90 s.

Holding the board's BOOT button for 5 s forgets the Wi-Fi and owner and returns the board to Bluetooth setup. The front panel's SW8 never does that: it only restarts the board (see below).

**Front panel (master, MCP23017 at I2C 0x20, firmware 1.2.0+).**
- **SW6 (start/stop):** with a route loaded (`preset`) and not started, starts it, the same as `start_game` from the app; the board sends `session_started`. Otherwise it pauses a running game or resumes a paused one; the board sends the usual `pause_game` / `resume_game` events.
- **SW7 (power), held 5 s:** power saving on.
  - The game the board holds (running, paused, or connected but not started) is cleared with `session_cancelled` `power_save`.
  - Every module is sent `LED:-1`, `SENSOR:OFF` and `SLEEP`. Module firmware 1.2.0+ also slows its CPU, and `SLEEP` is repeated with every `PING` while asleep.
  - The display goes dark and the CPU slows down. Wi-Fi, MQTT and the module link stay up, so the board stays online.
  - While asleep: `start_session` is acknowledged, then cleared the same way. `preset`, `start_game` and `resume_game` get `game_error` `power_save`. `ota_update` fails with `power_save`. LED/sensor tests, self-test and pairing are ignored.
  - Held 5 s again: the board wakes and sends `WAKE` to every module. A module also wakes by itself on `SENSOR:ON`, any ring command or an update.
- **SW8 (reset), held 3 s:** the game is cleared with `session_cancelled` `board_reset` and the board restarts. The owner, Wi-Fi and modules are kept.
- **Buzzer:** every button action and game event has its own rhythm. Play begins with the universal start tone, a 3-2-1-GO countdown (beep … beep … beep … BEEEEP) also shown on the display. The first hole lights and the clock starts on GO, and pegs are ignored until then. The serial command `beep all` plays them all.
- **SW1–SW5:** wired but have no job yet.

The backend sending `unclaimed` (the owner removed the board in the app) erases **all** its settings (Wi-Fi, owner, modules, sensitivity, and the secret in its player QR code) and returns it to Bluetooth setup; its modules are sent `UNPAIR` first, so they can be paired again. A board that was offline when it was removed gets `unclaimed` when it next reports in.

## 2. Topics

| Topic | Direction | Used for |
|---|---|---|
| `devices/<id>/reg` | board → backend | `device_reg` |
| `devices/<id>/status` | board → backend | `presence`, session acknowledgements |
| `devices/<id>/events` | board → backend | everything else the board reports |
| `devices/<id>/sync_result` | board → backend | `Sync_result` |
| `devices/<id>/cmd` | backend → board | commands |
| `devices/<id>/command/sync` | backend → board | `Sync_layout` |

Older firmware sends some session events on `cmd`. The backend still accepts them if they carry a `session_id`, but new firmware should use `events`. Once every board does, boards can be denied publishing to `cmd` (section 6).

All payloads are JSON objects with a `type`.

## 3. Board → backend

| `type` | Topic | Fields | Effect |
|---|---|---|---|
| `device_reg` | `reg` | `userId` (the owner's account id), `deviceSecret`?, `name`?, `fresh`?, `fw`? (its firmware version), `reset`? (`true` once after the reset button was held while offline: if `deviceSecret` matches, the board leaves its old owner's account first, so the new owner gets it) | Registers a new board to that owner. The owner's own board is just marked online. A board that already belongs to **another** account is left alone (its owner must remove it in the app first). `deviceSecret` is only recorded when the board is first registered (see section 7). `fresh: true` on the first registration after Bluetooth setup, `false` afterwards: a board its owner **removed while it was offline** reports `fresh: false` and is answered with `unclaimed` instead of being added back (firmware that leaves `fresh` out is let through). The backend answers a successful registration with `registered`, and a refused one with `reg_rejected`. |
| `presence` | `status` | `online: boolean` | Online/offline in the owner app, and "board offline" in the player app. **Set a Last Will** on `devices/<id>/status` of `{"type":"presence","online":false}` (retained), and publish `{"type":"presence","online":true}` (retained) after connecting. |
| `board_state` | `status` | `state: "idle" \| "session" \| "preset" \| "running" \| "paused"`, `session_id` (`""` if none), `boot: boolean`, `fw` (firmware version, e.g. `"1.2.0"`) | **Not retained.** Sent after every connect, after any kept events (below). The backend catches up: a session it has live that the board doesn't hold is ended (`board_restarted`) if its game had started, or handed back (`start_session` + `preset`) if it hadn't; a session the board holds that the backend already ended gets `end_game`. Unless the board is `running`/`paused`, it's also sent the full layout (`Sync_layout`), so changes made while it was offline reach it. |
| `pairing_candidates` | `events` | `hardwareIds: string[]`, `moduleType: string` | While the board is in pairing mode: the modules in pairing mode right now (BOOT held 3 s), sent whenever that changes. Forwarded to the owner app (`pairing_candidates`) without modules already registered: one is the module to add; more than one, the app asks the owner to switch pairing mode off on the others. |
| `modulesDiscovered` | `events` | `hardwareIds: string[]`, `moduleType: string \| string[]` | Offered to the owner app while pairing mode is on (it switches itself off after 5 minutes). Modules that are already registered are skipped. Kept for owner apps from before `pairing_candidates`. |
| `Module_state_changed` | `events` | `hardwareId`, `isActive: boolean` | Updates the module. |
| `irSensorData` | `events` | `data: { hardwareId, slaveIdx, values: { "<hole>": number }, hits: { "<hole>": boolean }, hands: { "<hole>": "L" \| "R" \| "" }, baselines: { "<hole>": number }, pegRight, pegLeft, rightUp, threshold, hitWhenBelow }` | Forwarded to the owner app as `sensore_troubleshoot_data` (sensor test). Keys are hole numbers (0-based), the same as the module's `holePositions[].index`. `hands`/`hits` use the same left/right detection as a game: each sensor's starting value (`baselines`: steady readings with the hole empty, absent until measured, at most ~3 s); `pegRight` or more towards the right-hand side = right hand, `pegLeft` or more the other way = left hand; `rightUp` says which side is right (true = up). |
| `Sync_result` | `sync_result` | `status: "success" \| "busy" \| "error"` | Layout sync status. `busy`: not applied because a game is running. A sync the board doesn't confirm within 30 s is shown as failed. |
| `self_test_result` | `events` | `modules: [{ hardwareId, index, active, responding, ok: number[], covered: number[], missing: number[], mapped: number[] }]` | The answer to `self_test`, forwarded to the owner app. Sensor numbers from 0. `covered`: every reading was at the ends of the ADC range (≤ 8 or ≥ 1640): stuck, shorted, a broken wire or something jammed against it. Board firmware before this judged it against a fixed 1000, which flagged working sensors. `missing`: never read (sensor chip not found). |
| `factory_reset` | `events` | `deviceSecret`, `fw` | The reset button (SW8) held 5 s: the board forgets its owner and Wi-Fi and restarts into Bluetooth setup. The backend checks `deviceSecret` against the board's QR secret (ignored if it doesn't match), ends any game on it (`board_reset`), removes it from its owner's account with its peg boards and hole maps, and tells the owner app (`device_removed`). A board that was offline at the time says `reset: true` in its next `device_reg` instead. |
| `module_status` | `events` | `modules: [{ hardwareId, online: boolean }]` | Which added modules answer the board (no word for 7 s = offline). Sent after every connect and whenever a module stops or starts answering. Stored on each module (`isOnline`, `lastSeenAt`) and forwarded to the owner app as `module_status` (`data.modules: [{ hardwareId, index, isActive, isOnline, lastSeenAt }]`). When the board goes offline (`presence` false) its modules are marked offline too. Board firmware from before this leaves `isOnline` unset (`null` in the app). |
| `module_fw` | `events` | `hardwareId`, `fw` | A module's firmware version (it reports it when it pairs; the board resends them after every connect). Stored on the module; the owner app gets `firmware_changed`. |
| `ota_progress` | `events` | `target: "master" \| "module"`, `hardwareId` (module), `version`, `state: "downloading" \| "sending" \| "installing" \| "done" \| "failed"`, `percent`, `error`?, `running`? | Progress of an `ota_update`, forwarded to the owner app. On `failed` the board/module keeps its old firmware. Also sent once after the restart into an update if the new version isn't the one running: `error` `rolled_back` (the new firmware didn't start, so the old one booted) or `old_version` (it started but reports another version: FW_VERSION wasn't bumped), with `running` = the version it runs; for a module these come prefixed `module_` (the module sends the board `OTA:FAILED:<why>:<installed>:<running>` when it reconnects). |

**Session events** all carry the `session_id` from `start_session`. The backend acts on them only if that session is live **on this same board**; events for other boards' sessions, or for finished sessions, are ignored.

| `type` | Fields | Effect |
|---|---|---|
| *(any, on `status`)* | `session_id` | Acknowledges `start_session`. The board must answer within 15 s or the start fails. |
| `session_started` | | → `in_game` (from connecting / starting / preset_loaded) |
| `preset_loaded` | | → `preset_loaded` (before the game starts) |
| `pause_game` | | `in_game` → `paused` |
| `resume_game` | | `paused` → `in_game` |
| `score_update` | `score`, `correct`, `wrong` | Live score. Whole numbers; `score` can go below zero (−1,000,000 … 1,000,000), the counts are 0 … 1,000,000. |
| `board_mode` | `mode` (`"online"`/`"manual"`) | Manual mode blocks loading routes from the app. |
| `game_error` | `reason`: `no_holes`, `busy`, `manual_mode`, `no_session`, `updating` (a firmware update is running), `power_save` (the board is asleep: sent for `start_session`, `start_game`, `resume_game`) | The board couldn't do what was asked; the player app shows why. |
| `session_cancelled` | `reason`: `power_save` (SW7 held 5 s) or `board_reset` (SW8 held 3 s) | The board cleared the game itself → `abandoned`, end reason `board_power_save` / `board_reset`; the player app says why. Final. |
| `session_end` | `final_score` (or `score`), `correct`, `wrong`, `time` | → `completed`, counted in the leaderboards. Final. |
| `timeout` | | → `abandoned`. Final. |

## 4. Backend → board (`devices/<id>/cmd`)

| `type` | Fields |
|---|---|
| `unclaimed` | (the owner removed the board from their account) |
| `registered` | (answer to `device_reg`: stop sending `fresh: true`) |
| `reg_rejected` | `reason`: `owned_by_other` (the board belongs to another account; its owner must remove it first) or `unknown_owner` (the `userId` it was set up with doesn't exist). Answer to `device_reg`; the board shows it on its display. |
| `start_session` | `session_id`, `ts` |
| `preset` | `path: [holeIndex, hand][]` (hand `0` left, `1` right), `name`, `preset_size` (string), `session_id`, `ts` |
| `start_game` / `pause_game` / `resume_game` / `end_game` | `session_id`, `ts` |
| `self_test` | (check every module for ~3 s, then send `self_test_result`) |
| `set_peg_thresholds` | `right`, `left`: how far a sensor must move from its starting value to count as that hand's peg, 10–2000 (default 50 each). `rightUp` (default true): a right-hand stick moves the reading up and a left-hand one down; false = the reverse (learned from the owner's "Set right"). Saved on the board; applies straight away, even mid-game. Sent when the owner changes them (sensor test); also carried by every `Sync_layout`. **Board firmware with a left range** reads it as the owner app's *Set left* (`rightUp: false`) during a sensor test, and takes the live reading of the hole the stick is in as the left value: left sticks read lower, so a peg is left up to 100 above it (or anywhere below) and right above that, once it's moved 50 from the hole's empty value (each hole still measures its own). *Set right* (`rightUp: true`) is ignored (error buzz); both at the default (50/50, `rightUp: true`) is *Reset*, which clears the left range. That firmware reports `pegRight`/`pegLeft` 100, `rightUp: false` and `baselines` 0 in `irSensorData` so the app's buttons send exactly that, plus the real values in `ranges` (`right` always -1) and `empty`. It ignores `pegThresholds` in `Sync_layout`. |
| `set_peg_padding` | `padding` (20–600, default 100): with the left value set from a left stick ("Set as left"), a reading up to the left value + `padding` is left and anything higher is right. Saved on the board; applies straight away, even mid-game. Sent when the owner moves the sensor test's padding slider; also carried by every `Sync_layout` as `pegPadding`, so a board that was offline gets it on reconnect. The board reports the padding it uses as `ranges.half` in `irSensorData`. |
| `ota_update` | `target: "master" \| "module"`, `hardwareId` (module), `version`, `url`, `size`, `sha256`: install this firmware (see [Firmware updates](#8-firmware-updates-ota)). Refused (as `ota_progress` `failed`, `busy`) during a game, a self-test or another update. |
| `startPairing` / `stopPairing` | |
| `identify_module` | `hardwareId` |
| `registerModule` | `hardwareId`, `index`. Always followed by a `syncHole` for the module: new modules start with the default 12-hole layout. |
| `set_module_state` | `hardwareId`, `isActive` |
| `removeModule` | `hardwareId` (the owner detached this module; forget it) |
| `identifyHole` | `hardwareId`, `index` |
| `syncHole` | `hardwareId`, `layout: number[]`, `slaveIdx` (0-based) |
| `turnOnHole` | `hardwareId`, `index`, `slaveIdx` (0-based) |
| `irTroubleshoot` | `hardwareId` |
| `troubleshootAllModule` | |
| `troubleshootLed` / `troubleshootSensor` / `exit` | `hardwareId`, `slaveIdx` (0-based) |

Game commands name their session. A board that doesn't hold it (it restarted) takes it over; `end_game` for a session the board isn't playing is ignored, so a late one can't end the next player's game. `preset` and `start_game` are refused while a game is running.

On `command/sync`: `{"type":"Sync_layout","macAddress":…,"layout":[modules],"pegThresholds":{"right":50,"left":50,"rightUp":true}}` (`pegThresholds` are applied even when the layout is refused as `busy`), where each module is `{ hardwareId, moduleType, index, isActive, holes: number[], holePositions: [{ index, x, y }] }`. `holes` is the sensors the module's holes use (the holes' own numbers, sorted); `syncHole`'s `layout` is the same list for one module. The board forgets any module it has that the list doesn't include.

**Hole numbering.** A route's hole *N* is counted across the board's **active** modules in module order, and within a module by hole (sensor) number. The player app (route editor) and the firmware's hole map both number them this way.

**While a player's game is running** the backend doesn't send tests, layouts or module changes, unless the owner confirms ending the game; then the board gets `end_game` first.

## 5. Board ↔ module (ESP-NOW)

Plain-text messages between the board (`master.ino`) and its modules (`slave.ino`). Update both firmwares together.

| Message | Direction | Meaning |
|---|---|---|
| `PAIR_REQ` / `ACK` | module → board / board → module | A module in pairing mode (BOOT held 3 s): broadcast on every channel until a board in pairing mode answers, then to that board every second while it waits to be added. A board only notices it in pairing mode, and counts the modules doing this to report `pairing_candidates`. |
| `PAIRED` | board → module | The owner added the module (`registerModule`), or it's already this board's: it saves the board, leaves pairing mode and flashes green. |
| `RECONNECT` / `ACK` | module → board | A module finding its remembered board again (after a restart or a lost link), sent to that board only. Only answered by the board it belongs to, and never offered as a new module. |
| `PING` / `HB` | board → module every 2 s / module → board | Link check. A module that hears nothing for 8 s looks for its board again by itself; a board drops a module's holes from a running game after 3 s without word from it. |
| `SYNC:<s,s,…>` | board → module | Which sensors to read. |
| `SENSOR:ON` / `SENSOR:OFF` | board → module | Start/stop streaming `DATA:<s>:<value>,…` every 100 ms; each value is the average of 4 quick ADC samples. Sensors on a missing chip aren't reported. |
| `LED:<ring>[:L\|:R]`, `LED:-1`, `LED:ALL_ON` | board → module | Light one ring (red for the left hand, blue for the right, green otherwise), all off, all on. |
| `UNPAIR` | board → module | Removed from the board: forget it. |
| `SLEEP` / `WAKE` | board → module | Power saving (module 1.2.0+): rings and sensors off, CPU 80 MHz, still answers `PING` / back to normal. `SLEEP` is repeated with every `PING` while the board is asleep; `SENSOR:ON`, any ring command or `OTA:BEGIN` also wakes the module. |
| `VER?` / `VER:<version>` | board → module / module → board | Firmware version. A module also sends `VER:` by itself whenever it pairs or reconnects. |
| `OTA:BEGIN:<size>:<sha256>:<version>` | board → module | Start receiving a firmware update. Answer: `OTA:READY` or `OTA:ERR:<why>`. |
| *binary* `[0xA5][seq: uint32 LE][≤ 240 bytes]` | board → module | One chunk of the update, in order. Answer: `OTA:ACK:<seq>`; the board resends a chunk that isn't acked within 400 ms (a repeat is acked again, not rewritten). |
| `OTA:END` / `OTA:ABORT` | board → module | All sent: check the SHA-256 and install (`OTA:DONE`, then the module restarts) or `OTA:ERR:<why>` / give up and keep the old firmware. A module that gets no chunk for 30 s gives up by itself. |

A module remembers its board: after a restart it reconnects without the button. Hold BOOT 3 s to turn pairing mode on (LEDs blue) and 3 s again to turn it off; it also switches off by itself after 5 minutes. Hold BOOT 10 s to forget the board. Only one module should be in pairing mode at a time. LED and sensor tests switch themselves off after 90 s without being renewed (the owner app renews them while the test screen is open).

## 6. Broker setup (production)

- TLS only: `MQTT_URL=mqtts://…`.
- The backend gets its own user, with read on `devices/+/#` and write on `devices/+/cmd` and `devices/+/command/#`.
- **Each board gets its own username and password**, and may only touch its own topics. Mosquitto example:

  ```
  # acl_file
  user backend
  topic readwrite devices/#

  pattern write devices/%u/reg
  pattern write devices/%u/status
  pattern write devices/%u/events
  pattern write devices/%u/sync_result
  pattern read  devices/%u/cmd
  pattern read  devices/%u/command/#
  ```

  (`%u` is the board's username, which should be its id.) Leave `devices/%u/cmd` write access out once no firmware reports events on `cmd`.

## 7. The board's QR code

```json
{ "type": "device", "v": 1, "deviceId": "AA:BB:CC:DD:EE:FF", "deviceSecret": "<random, ≥16 chars>" }
```

The board sends the same `deviceSecret` in its first `device_reg`. From then on, starting a game on that board requires the secret, so a player has to have scanned the physical QR code; knowing the MAC address is not enough. Boards that never registered a secret can still be played with the MAC alone, until the backend sets `REQUIRE_DEVICE_SECRET=true`.

The owner app can show this code and export it, or replace it with a new secret ([api.md](api.md#qr-code)). After a replacement the code the board prints over USB (`qr`) no longer works: the board keeps its old secret, and the server ignores it in later `device_reg` messages.

## 8. Firmware updates (OTA)

The owner app flashes a new board or module over a USB cable (once), then shows each one's firmware version and installs newer ones over the air. Releases come from GitHub; boards and the app download only from the backend.

**Publishing a release**

1. Bump `FW_VERSION` at the top of the firmware (`master` or `slave`). The board reports it, and the app compares it with the release, so the two must match.
2. Choose a partition scheme **with OTA** (Tools → Partition Scheme): an update needs a second app slot the size of the firmware. For the board (Wi-Fi + Bluetooth + display) use *Minimal SPIFFS (1.9MB APP with OTA)*; for modules the *Default 4MB with spiffs (1.2MB APP)* is enough. A "No OTA"/"Huge APP" scheme makes every over-the-air update fail with `space`.
3. Arduino IDE: *Sketch → Export Compiled Binary*, for both sketches. Each writes several files next to the sketch (in `build/`); two of each go in the release:
   - `<sketch>.ino.bin`: the app, for **over-the-air** updates;
   - `<sketch>.ino.merged.bin`: the whole flash (bootloader, partition table, app), for **flashing over USB** from the owner app. Without it, the release can't be flashed over USB.

   The `.bootloader.bin` and `.partitions.bin` aren't needed. The file names must say which is which: `master` or `slave` in the name (e.g. `esp_now_master.ino.bin`, `esp_now_slave.ino.merged.bin`).
4. On GitHub (the repo in `FIRMWARE_REPO`), create a release tagged `v1.2.0` (the same version as `FW_VERSION`) and attach the four files. Drafts and pre-releases are ignored. (Older releases tagged `master-v1.2.0` / `slave-v1.2.0`, one target each, still work.)
5. Roll it out: set `version` in `version.json` on the repo's default branch to `1.2.0`. That's the version boards and modules are offered over the air; until it names the new release, the release can be flashed over USB but isn't offered as an update. The backend reads releases and `version.json` every 10 minutes. Its shape:

   ```json
   {
     "version": "1.2.0",
     "url": "https://github.com/<owner>/<repo>/releases/download/v1.2.0/esp_now_master.ino.bin",
     "url": "https://github.com/<owner>/<repo>/releases/download/v1.2.0/esp_now_slave.ino.bin",
     "notes": "What changed"
   }
   ```

   The two `url`s are the over-the-air files (told apart by `master`/`slave` in the name; the repeated key is fine). The USB image for each is the `.ino.merged.bin` beside it in the same release. So the version `version.json` names works even when GitHub's API can't be used (60 requests an hour without `GITHUB_TOKEN`); older versions need the API. Without a `version.json`, the newest release is offered.

**First flash, over USB (owner app, Android)**

A new board or module, or one running firmware too old to report its version ("version unknown" in the app), is flashed once over a cable: *Settings → Flash firmware over USB*, the home screen's *New board? Flash its firmware over USB*, or the *USB* button on the board's Firmware card.

1. The owner picks Board or Module and a version (the newest is preselected), and plugs the board/module into the phone (USB data cable; an OTG adapter for a USB-A cable).
2. The app downloads the release's `.merged.bin` from the backend (`GET /firmware/<target>/<version>/flash-image`), resets the chip into its ROM bootloader through the USB-serial chip's DTR/RTS lines, checks the image was built for that chip, writes it and checks each region's MD5, then restarts it.
3. By default it keeps the settings partition (NVS: Wi-Fi, owner, pairing), so a board that was set up reconnects by itself. With *Keep saved settings* off, NVS is erased too and the board goes back to Bluetooth setup (a module must pair again).
4. A new board is then set up over Bluetooth (Add a board); a new module is paired (board in pairing mode, hold the module's BOOT 3 s). From then on it reports its version and updates over the air.

Works with CP210x, CH34x, FTDI and PL2303 USB-serial chips, and the ESP32-S3/C3 built-in USB port. If the chip doesn't enter flashing mode (a board without the auto-reset circuit), hold BOOT, press and release RESET (EN), let go of BOOT, and flash again. iPhones can't do this: iOS doesn't let apps use USB serial devices. A computer with the Arduino IDE works too (*Upload*, with an OTA partition scheme).

**Backend settings:** `FIRMWARE_REPO` (`owner/name`; any repo, not necessarily the backend owner's), `FIRMWARE_BASE_URL` (this server's address as the boards see it, e.g. `http://192.168.1.99:8000`; only over-the-air updates need it), and `GITHUB_TOKEN`: required if the repo is private (a token that can read it, e.g. fine-grained with *Contents: Read-only* on that repo), optional for a public one (only raises GitHub's rate limit). Publishing releases needs write access to the repo (owner or collaborator).

**How an over-the-air update runs**

1. The owner taps Update. The backend downloads the release's `.bin` from GitHub, checks it's an ESP32 app image, computes its SHA-256, and sends `ota_update` with `url` = `<FIRMWARE_BASE_URL>/api/v1/firmware/<master|slave>/<version>.bin?exp=…&sig=…`. The link is signed and works for 15 minutes: the firmware has the broker's credentials compiled in, so the file isn't served to anyone without one. A running game is ended first, after asking the owner.
2. **Board:** downloads the file, writes it to its spare app slot, checks the SHA-256, restarts into it and reports the new `fw` in `board_state`.
3. **Module:** the board streams the file to it over ESP-NOW (section 5), chunk by chunk. The module checks the SHA-256, installs, restarts, re-pairs and reports `VER:`, which reaches the app as `module_fw`.
4. Before sending `ota_update`, the backend checks the build contains its release's version as text (both sketches compile `FW_VERSION` in): a 1.0.4 release whose file was built with FW_VERSION still 1.0.3 is refused (`FIRMWARE_VERSION_MISMATCH`), since the board would restart and keep reporting 1.0.3.
5. Progress (`ota_progress`) shows in the app and on the board's display. No games or self-tests while an update runs. Anything that fails (download, checksum, a module that stops answering) leaves the old firmware running.
