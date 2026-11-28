# NextPeg 2.0: what's done and what's left

**Date:** 2026-11-16
**Measured against:** *Duonamic NextPeg 2.0 Specification 5.17.2206.pdf* (repo root)
**Covers:** master firmware (`backend/docs/master.txt`), module firmware (`backend/docs/slave.txt`), backend, owner app (`ownerApp/`), player app (`user/`)

**Status key:** ✅ done · 🟡 partly done · ❌ not done · ❓ needs a decision or hardware details

> All of this work is still uncommitted in the working tree.

---

## Summary

| Area | ✅ | 🟡 | ❌ | ❓ |
|---|---|---|---|---|
| Master board | 7 | 1 | 1 | 1 |
| Slave board (module) | 4 | 0 | 0 | 0 |
| Admin app (owner app) | 5 | 0 | 4 | 0 |
| Arena app (player app) | 8 | 2 | 3 | 0 |
| Feedback from testing | 0 | 3 | 0 | 0 |

**Main gaps:**
1. **Master board can't be used on its own:** it has no holes (IR sensors and rings) of its own.
2. **No LED colour setting.**
3. **No "stay connected / disconnect every time" option.**
4. **No Bluetooth play for the home version.**
5. **No short game ID to share.**
6. **No location field at sign-up.**
7. **Neither app is published** to the App Store or Play Store.

---

## 1. Master board

| Spec item | Status | Notes |
|---|---|---|
| One master board for NextPeg, NextRung and future products | ✅ | Boards are modular: a master plus any number of hole modules. There are no fixed board types any more. |
| 11 / 12 holes, expandable | ✅ | Each module has up to 12 sensors. Any number of modules can be added, and holes are numbered across all of them. |
| 11 IR sensors and 11 ring LEDs **on the master** | ❌ ❓ | The master firmware has no holes of its own; every hole is on a module. Adding them needs the master's IR and LED pins (see Questions). |
| Can be used without slave boards | ❌ | Depends on the item above. Without a module the board shows "No modules". |
| On/off switch | ✅ | **New:** SW7 (pow_manual). Hold it for 5 s to enter power saving and 5 s again to come out (see section 1a). A real power cut is a hardware switch. |
| Reset button | ✅ | **New:** SW8. Hold it for 3 s: the current game is cleared and the board restarts. The owner, Wi-Fi and modules are kept (BOOT held 5 s still forgets them). |
| Vertical or horizontal mounting | 🟡 | Holes and layout work either way (the owner arranges the layout in the app), but the 64×64 display does not rotate. |
| 64×64 LED screen | ✅ | HUB75 panel shows setup, Wi-Fi, game, timer, score, pause and update screens. |
| Push-button panel through a communication protocol | ✅ | **New:** MCP23017 over I2C (section 1a). SW1–SW5 are wired but have no job yet. |
| Buzzer | ✅ | **New:** beeps for buttons, game start, correct hit, miss, game end and power save. |

### 1a. Front panel: new in this update (master firmware 1.2.0)

**Wiring used:**
- **I2C pins:** SDA = GPIO 8 and SCL = GPIO 9 on the ESP32-S3 master, the same bus the old board firmware (`display.ino`) used. On a classic ESP32 the pins are GPIO 21 and 22.
- **Chip:** MCP23017 at address `0x20`, bus at 100 kHz. If nothing answers at `0x20`, the firmware tries `0x20`–`0x27` and uses the address that answers.

**Button wiring:** buttons can be wired to GND or to 3.3 V. The firmware reads every pin at start-up and treats those levels as "not pressed" (`PANEL_ACTIVE_LOW -1`). Don't hold a button while the board starts. To fix the polarity instead, set `PANEL_ACTIVE_LOW` to 1 (wired to GND) or 0 (wired to 3.3 V).

| Label | MCP23017 pin | Use | Behaviour |
|---|---|---|---|
| D0–D4 | GPB0–GPB4 | SW1–SW5 | No job yet. Presses are written to the serial log. |
| D5 | GPB5 | SW6 start/stop | Press: start the loaded route (no need to tap Start in the app), pause the running game, or resume a paused one. The apps follow, because the board sends the usual `pause_game` / `resume_game` events. |
| D6 | GPB6 | SW7 pow_manual | Hold 5 s: power saving on. Hold 5 s again: back on. After 1 s of holding, the display counts down; letting go cancels. |
| D7 | GPB7 | Buzzer (output) | Short beep patterns that don't block the game loop. |
| D8 | GPA7 | SW8 reset | Hold 3 s: clear the current game and restart. The owner, Wi-Fi and modules are kept. After 1 s the display counts down; letting go cancels. |
| D9 | GPA6 | (free) | |

**Power saving:**
- **When it starts:**
  - the current game is cleared (running, paused, or a player connected but not started). The player app says *"The board was put into power saving mode, so the game ended."*;
  - tests and pairing stop;
  - every module is sent `SLEEP`: rings off, sensors no longer read, module CPU at 80 MHz (module firmware 1.2.0);
  - the master's display goes dark and its CPU drops from 240 to 80 MHz.
- **What stays up:** Wi-Fi, MQTT and the module link, so the board stays online and can be woken.
- **While it's on:**
  - a player who connects has the game ended straight away, with the same message;
  - firmware updates are refused, and the owner app explains why;
  - LED and sensor tests, self-test and pairing are ignored.
  - `SLEEP` is repeated every 2 s, so a module that missed it, restarted or reconnected goes back to sleep.
- **After waking:** every module is sent `WAKE`. A module that missed `WAKE` wakes on the next game command, so a game can't stay dark.
- **Not cut by software:** the IR emitters and the LED strips' idle current. That needs a power switch (a MOSFET) on each module; see Questions.

**Reset (SW8, hold 3 s):**
- the current game is cleared, and the player is told *"The board's reset button was used, so the game ended and the board restarted."*;
- the board restarts;
- the owner, Wi-Fi, modules and sensitivity settings are kept.
- If MQTT is down at that moment, the backend ends the game when the board reports in after the restart. If the game hadn't started yet, the backend hands the player's session back to the board instead.

**Failsafes:**
- **Missing chip:** if the MCP23017 is missing or stops answering, the board runs on without it and looks for it again every 5 s.
- **Brown-out:** a brown-out that wipes the chip's settings is caught within 1 s, by checking the pull-up register, and the chip is set up again, so floating pins can't act as presses.
- **Output-only pins:** GPA7 and GPB7 are left out of every read-back check, because they're output-only on current MCP23017 silicon.
- **Held at start-up:** a button already held when the chip is found doesn't count until it's let go.
- **No extra library:** the expander is driven over `Wire`.

**Buzzer sounds** (ms: sound, gap, sound, …; the buzzer has one pitch, so each sound is a rhythm):

| When | Sound | Pattern |
|---|---|---|
| Start countdown (once the sensors are ready) | beep … beep … beep … BEEEEP (3, 2, 1, GO, also shown on the display). The first hole lights and the clock starts on GO. | 200, 800, 200, 800, 200, 800, 1000 |
| Right hole, right hand | tip | 60 |
| Wrong hole or hand | buuu | 350 |
| Game finished | ta ta ta TAAAA | 200, 100, 200, 100, 200, 100, 700 |
| Game timed out (no hit for 60 s) | BUUU BUUU | 700, 150, 700 |
| SW6: start the loaded route | ti-ti (then the start sound once the sensors are ready) | 40, 60, 40 |
| SW6: pause | tooo-ti | 350, 120, 80 |
| SW6: resume | ti-tooo | 80, 120, 350 |
| SW7: each second of the hold | tick | 30 |
| SW7: power saving on | slowing down | 80, 100, 160, 140, 320, 200, 600 |
| SW7: awake again | speeding up | 600, 200, 320, 140, 160, 100, 80 |
| SW8: each second of the hold | double tick | 15, 50, 15 |
| SW8: restarting | trrr-TOOOOT | 60, 60, 60, 60, 60, 60, 1000 |
| BOOT held 5 s (forget Wi-Fi and owner) | one very long tone | 1500 |
| SW1–SW5 | click | 25 |
| Let go before a hold finished | toot-toot | 150, 100, 150 |
| Can't do that now | brrrr | 60, 40, 60, 40, 60, 40, 60 |

The patterns are at the top of the buzzer code in `master.txt` (`BEEP_GAME_START` and the rest). `BUZZER_GAME_SOUNDS false` turns off the game sounds (the first five rows) and keeps the button sounds.

**Serial commands added:**
- `power`: toggle power saving.
- `pause`: same as pressing SW6.
- `beep`: list the buzzer sounds. `beep <name>` plays one; `beep all` plays every one with its name.
- `panel`: raw pin levels, registers and button states, plus a test beep.
- `i2cscan`: list every device on the I2C bus.

`status` now shows the panel and power state.

**Serial debug output** (on by default; set `PANEL_DEBUG false` to turn it off):
- **At start-up:** whether I2C started, a bus scan, the read-back of the chip's settings, and the idle level of every button.
- **On every pin change:** the raw GPIOA/GPIOB bits and each button's level.
- **Buttons:** every press and release, with how long it was held.
- **Holds:** a once-a-second count while SW7 or SW8 is held.
- **Start/stop:** the game state when SW6 is pressed and what it did.
- **No chip:** a retry message every 5 s, with a full bus scan every 30 s.

**Files changed:**
- `backend/docs/master.txt`: the front-panel code, display screens and command handling.
- `backend/src/modules/mqtt/mqtt.handler.ts`: the `power_save` message for players.
- `ownerApp/src/ui/board/FirmwareCard.tsx`: the `power_save` reason for a refused update.
- `backend/docs/mqtt.md`: the contract.
- `backend/test/game.test.ts`: a new test.

---

## 2. Slave board (hole module)

| Spec item | Status | Notes |
|---|---|---|
| 11 / 12 holes, expandable | ✅ | 12 sensors per module, numbered as the owner lays them out. |
| 11 IR sensors and 11 ring LEDs | ✅ | Left-hand rings are red and right-hand rings are blue. |
| Vertical or horizontal mounting | ✅ | Set by the layout in the owner app. |
| Can't be used without the master | ✅ | Pairs to one master over ESP-NOW, remembers it, and reconnects by itself. |
| Power saving with the master | ✅ | **New (module firmware 1.2.0):** `SLEEP` / `WAKE` from the master. Asleep, the module turns its rings off, stops reading its sensors and runs at 80 MHz. |

---

## 3. Duonamic Arena Admin App (owner app)

| Spec item | Status | Notes |
|---|---|---|
| Wi-Fi setup over Bluetooth, then switch to Wi-Fi | ✅ | The app scans for the board over Bluetooth, sends the Wi-Fi details (it can list the networks the board sees), and the board registers over Wi-Fi/MQTT. |
| Change device name | ✅ | Rename on the manage-device screen. |
| Stay logged on to the board, or disconnect every time | ❌ | Not built. Needs a per-board setting and a rule for when the player's session ends. |
| Bluetooth connection for the home version | ❌ | Bluetooth is only used for setup; play needs Wi-Fi plus the server. |
| Change LED colour | ❌ | The colours are fixed in the firmware (red = left, blue = right, green when a step has no hand). |
| Layout, numbering and UI for the workout system | ✅ | Hole-layout editor, arrange-board screen, and module add/remove/enable. |
| Change the name of the board and the workout system | ✅ | Board rename. |
| Coaches (new request) | ✅ | **New:** Settings → Coaches. The owner searches for any player by name or email and makes them a coach. A coach stays connected to the owner's boards when a game ends, with the same route loaded, and can start again or load another route. They leave with Disconnect. |
| Troubleshooting for LED and IR | ✅ | Per-hole LED test, live sensor readings, adjustable peg sensitivity, "Test all modules" self-test. |
| Firmware updates | ✅ | Over the air (master and modules) and over USB. |
| Upload to the App Store and Play Store | ❌ | Not done. Outstanding steps are in `report.md`: `eas init` and a Google Android OAuth client. |

---

## 4. Duonamic Arena App (player app)

| Spec item | Status | Notes |
|---|---|---|
| Simple GAME ID for each score (to put in an Instagram post) | ❌ | Games only have database IDs. Needs a short code, for example `NP-7K3Q`, shown on the result and history screens. |
| Location at sign-up (new field) | ❌ | Sign-up asks for first name, last name, email and password only. |
| Dynamic UI from the admin app | ✅ | Route previews and the editor draw the owner's real hole layout. |
| Full history of the private routes a user created | ✅ | Route-history screen, including other players' attempts on your routes, for coaches. |
| A public route can't be made private again | ✅ | The backend refuses with `PATH_ALREADY_PUBLIC`. |
| Leaderboard for every UI | 🟡 | Global, per-route and "routes for my board" leaderboards exist. It is not split by board type, because there are no board types any more. |
| Friendlier UI (for example the missing back button on iOS) | 🟡 | Several passes done, plus small-phone and tablet support. A design review on iOS is still worth doing. |
| Route rating, one vote per user after playing | ✅ | Only public routes can be rated; only players who've played the route can rate it, and the creator can't. Highly rated, often-played routes get "verified". |
| Track time and history for private routes | ✅ | |
| More than 20 moves | ✅ | Up to 200 steps per route (20 is only used for a random route when none is chosen). |
| Show all routes, not just 10 | ✅ | Lists are paged with infinite scroll or "Load more". |
| Upload to the App Store and Play Store | ❌ | Not done. |

---

## 5. Feedback from the last test

| Item | Status | Notes |
|---|---|---|
| 1. Peg reading errors | 🟡 | Rewritten. Each sensor measures its own starting value, a median filter drops spikes, the board waits for a steady reading, there's a cooldown after a peg is pulled, and the owner can tune the thresholds from the app. **It still needs testing on real boards.** |
| 2. App UI style and usability | 🟡 | Ongoing; see section 4. |
| 3. Responsiveness of the whole system | 🟡 | Rings are re-sent every second during a game, MQTT reconnect can't freeze the game loop, and events are queued while offline. Waiting for Taras's test results. |

---

## 6. Testing of this update

- **Backend:** 118/118 tests pass, including a new test for the front panel (board pause/resume and the `power_save` message). Run the test files one at a time (`--test-concurrency=1`). Running all three files in parallel cancels every test, and my change doesn't touch the test setup.
- **Type checks:** the backend and owner app both type-check clean.
- **Front-panel firmware logic:** compiled on this PC with `-Wall -Wextra` (no warnings) against a simulated MCP23017. The simulation passes these cases:
  - pause and resume;
  - a 3 s power hold does nothing;
  - a 5 s hold acts only once, even when held for 12 s;
  - waking up;
  - start/stop is refused while asleep;
  - reset: a quick press restarts, letting go during the countdown cancels, a 5 s hold resets;
  - button bounce is ignored;
  - the chip unplugged and found again;
  - a brown-out;
  - an all-pressed bus fault.
- **Not done:** the full master sketch has **not** been compiled for, or run on, an ESP32 (no ESP32 toolchain on this PC).

**Check on the real board:**
- The `panel` serial command finds the chip.
- Each button logs its name.
- The buzzer beeps.
- Holding SW7 turns everything dark, and holding it again brings it back.
- SW6 pauses and resumes from the board and from the app.

---

## 7. Open questions

1. **I2C pins and address.** I used SDA = GPIO 8 and SCL = GPIO 9 (ESP32-S3, taken from the old `display.ino`) and address `0x20`. On the S3, the HUB75 library's default display pins also use GPIO 8 (row B), as the old firmware did, so check that the display still looks right (A0–A2 to GND). If your PCB differs, change `PANEL_SDA`, `PANEL_SCL` and `PANEL_I2C_ADDR`.
2. **SW8 on GPA7: hardware risk.** Microchip's current MCP23017 datasheet says **GPA7 and GPB7 are output-only**. The buzzer on GPB7 is fine, but SW8 reset on GPA7 is an input and may not read reliably. Suggest moving SW8 to D9 (GPA6), which is free. In firmware that's a one-line change: `#define PIN_SW8_RESET MCP_D9`.
3. **Button wiring.** I assumed each switch connects its pin to GND when pressed (internal pull-ups on). Is that right?
4. **Buzzer type.** I assumed an active buzzer driven high (on/off only; a passive one needs a tone and won't work from the MCP23017). Should it also beep on every hit and miss? Set `BUZZER_GAME_SOUNDS false` for buttons only.
5. **SW6 when a route is loaded but not started.** Should it also start the game? Right now it only pauses and resumes.
6. **Module power switch.** In power saving, the modules stop reading their sensors and turn their rings off, but the IR emitters and the LED strips (about 1 mA per LED even when dark) stay powered. Is there a GPIO on the module that switches the IR emitters or the LED power? If so, I'll switch them off in `SLEEP`.
7. **Master's own holes.** Does the master PCB have its own 11 IR sensors and ring LEDs? If so, which pins (or which expander/ADC)? That's needed for the "use it without slave boards" item.
8. **Not yet built:** LED colour choice, the stay-logged-on option, Bluetooth home play, the short game ID and the location field. Which should come first?
