import { concat, sleep, u16, u32, words } from "./bytes";
import { chipFromMagic, FlashError, planFlash, type Chip, type FlashPlan } from "./flashImage";
import type { FlashTarget } from "./firmware.service";
import { identify } from "./identify";
import { md5Hex } from "./md5";

// Flashes an ESP32 through its ROM bootloader over a serial line, the way esptool does without its RAM stub:
// reset into download mode with DTR/RTS, SYNC, detect the chip, attach the SPI flash, then FLASH_BEGIN (the ROM
// erases the region) and FLASH_DATA in 1 KB blocks, and check each region's MD5. Plain TypeScript: the port is a
// `SerialTransport` (the phone's USB port in the app, an emulated ROM in tests).

export interface SerialTransport {
  write(data: Uint8Array): Promise<void>;
  /** Up to `maxBytes` that have arrived, waiting up to `timeoutMs` for the first; empty if nothing came. */
  read(maxBytes: number, timeoutMs: number): Promise<Uint8Array>;
  setDtr(on: boolean): Promise<void>;
  setRts(on: boolean): Promise<void>;
  setBaudRate(baud: number): Promise<void>;
  flushInput(): Promise<void>;
  /** The chip's own USB port (USB-Serial/JTAG on ESP32-S3/C3…), not a USB-to-serial chip: it resets differently. */
  readonly nativeUsb: boolean;
}

export type FlashStage = "connecting" | "identifying" | "erasing" | "writing" | "verifying" | "restarting";
export type FlashProgress = { stage: FlashStage; percent: number; chip?: string };

const OP = {
  FLASH_BEGIN: 0x02,
  FLASH_DATA: 0x03,
  SYNC: 0x08,
  WRITE_REG: 0x09,
  READ_REG: 0x0a,
  SPI_SET_PARAMS: 0x0b,
  SPI_ATTACH: 0x0d,
  CHANGE_BAUDRATE: 0x0f,
  SPI_FLASH_MD5: 0x13,
} as const;

export const ROM_BAUD = 115200;
const FAST_BAUD = 460800;
/** The ROM loader writes flash in blocks of this size. */
const BLOCK = 0x400;
const CHIP_DETECT_MAGIC_REG = 0x40001000;
const DEFAULT_TIMEOUT_MS = 3000;
const SYNC_TIMEOUT_MS = 200;
const BLOCK_ATTEMPTS = 3;

/** esptool's per-megabyte timeouts: the ROM erases (30 s/MB), writes (40 s/MB) and hashes (8 s/MB) before answering. */
const perMb = (msPerMb: number, bytes: number) => Math.max(DEFAULT_TIMEOUT_MS, (msPerMb * bytes) / 1e6);

const ROM_ERRORS: Record<number, string> = {
  0x05: "it didn't understand the request",
  0x06: "it couldn't do it",
  0x07: "the data arrived damaged",
  0x08: "writing the flash failed",
  0x09: "reading the flash failed",
  0x0a: "a flash read was too long",
  0x0b: "unpacking the data failed",
};

export function slipEncode(packet: Uint8Array): Uint8Array {
  const out = new Uint8Array(packet.length * 2 + 2);
  let n = 0;
  out[n++] = 0xc0;
  for (const b of packet) {
    if (b === 0xc0) {
      out[n++] = 0xdb;
      out[n++] = 0xdc;
    } else if (b === 0xdb) {
      out[n++] = 0xdb;
      out[n++] = 0xdd;
    } else {
      out[n++] = b;
    }
  }
  out[n++] = 0xc0;
  return out.subarray(0, n);
}

/** Splits a byte stream into SLIP frames. Anything outside a frame (the ROM's boot messages) is dropped. */
export class SlipDecoder {
  private buf: number[] = [];
  private inFrame = false;
  private escaped = false;

  reset() {
    this.buf = [];
    this.inFrame = false;
    this.escaped = false;
  }

  push(bytes: Uint8Array): Uint8Array[] {
    const frames: Uint8Array[] = [];
    for (const b of bytes) {
      if (!this.inFrame) {
        if (b === 0xc0) {
          this.inFrame = true;
          this.buf = [];
        }
        continue;
      }
      if (this.escaped) {
        this.escaped = false;
        if (b === 0xdc) this.buf.push(0xc0);
        else if (b === 0xdd) this.buf.push(0xdb);
        else this.inFrame = false; // not SLIP: wait for the next frame
        continue;
      }
      if (b === 0xdb) this.escaped = true;
      else if (b === 0xc0) {
        // The end of a frame, or the start of one right after another (or after noise).
        if (this.buf.length) frames.push(Uint8Array.from(this.buf));
        this.buf = [];
      } else this.buf.push(b);
    }
    return frames;
  }
}

const checksum = (data: Uint8Array) => data.reduce((c, b) => c ^ b, 0xef);

type CommandOptions = {
  checksum?: number;
  timeoutMs?: number;
  /** Bytes of reply before the status bytes (0 for most commands). A function gets the reply's length. */
  payloadLength?: number | ((bodyLength: number) => number);
};

export class EspLoader {
  private decoder = new SlipDecoder();
  private frames: Uint8Array[] = [];
  private cancelled = false;
  chip: Chip | null = null;

  constructor(private port: SerialTransport) {}

  /** Stops at the next step; the caller closes the port. */
  cancel() {
    this.cancelled = true;
  }

  private checkCancelled() {
    if (this.cancelled) throw new FlashError("cancelled", "Flashing was stopped.");
  }

  async flushInput() {
    await this.port.flushInput();
    this.decoder.reset();
    this.frames = [];
  }

  private async nextFrame(deadline: number): Promise<Uint8Array | null> {
    for (;;) {
      if (this.frames.length) return this.frames.shift()!;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      const bytes = await this.port.read(4096, Math.min(left, 500));
      this.checkCancelled();
      if (bytes.length) this.frames.push(...this.decoder.push(bytes));
    }
  }

  private async command(op: number, data: Uint8Array = new Uint8Array(0), opts: CommandOptions = {}) {
    this.checkCancelled();
    const header = new Uint8Array([0x00, op, data.length & 0xff, (data.length >> 8) & 0xff]);
    await this.port.write(slipEncode(concat(header, words(opts.checksum ?? 0), data)));
    const deadline = Date.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    for (;;) {
      const frame = await this.nextFrame(deadline);
      if (!frame) throw new FlashError("timeout", "The device stopped answering. Check the cable and try again.");
      // Only a reply to this command; earlier replies (extra SYNC answers, a late retry) are skipped.
      if (frame.length < 8 || frame[0] !== 0x01 || frame[1] !== op) continue;
      const body = frame.subarray(8, 8 + u16(frame, 2));
      const at = typeof opts.payloadLength === "function" ? opts.payloadLength(body.length) : (opts.payloadLength ?? 0);
      if (body.length < at + 2) throw new FlashError("protocol", "The device sent a reply that didn't make sense. Try again.");
      if (body[at] !== 0) {
        const code = body[at + 1];
        throw new FlashError(`rom_${code}`, `The device refused: ${ROM_ERRORS[code] ?? `error ${code}`}.`);
      }
      return { value: u32(frame, 4), payload: body.subarray(0, at) };
    }
  }

  // ---------- Getting into the bootloader ----------

  /** The usual auto-reset circuit: RTS pulls EN (reset) low, DTR pulls IO0 (BOOT) low. */
  private async classicReset(holdMs: number) {
    await this.port.setDtr(false);
    await this.port.setRts(true); // in reset
    await sleep(100);
    await this.port.setDtr(true); // BOOT held…
    await this.port.setRts(false); // …while it comes out of reset: download mode
    await sleep(holdMs);
    await this.port.setDtr(false);
  }

  /** The same through the chip's own USB-Serial/JTAG port, which maps DTR/RTS differently (esptool's sequence). */
  private async nativeUsbReset() {
    await this.port.setRts(false);
    await this.port.setDtr(false);
    await sleep(100);
    await this.port.setDtr(true);
    await this.port.setRts(false);
    await sleep(100);
    await this.port.setRts(true);
    await this.port.setDtr(false);
    await this.port.setRts(true);
    await sleep(100);
    await this.port.setDtr(false);
    await this.port.setRts(false);
  }

  private async trySync() {
    const data = new Uint8Array(36);
    data.set([0x07, 0x07, 0x12, 0x20]);
    data.fill(0x55, 4);
    for (let i = 0; i < 5; i++) {
      await this.flushInput();
      try {
        await this.command(OP.SYNC, data, { timeoutMs: SYNC_TIMEOUT_MS });
        // The ROM answers a SYNC several times; drop the rest.
        await sleep(100);
        await this.flushInput();
        return true;
      } catch (e) {
        if (e instanceof FlashError && e.code === "cancelled") throw e;
      }
    }
    return false;
  }

  /**
   * Resets the chip into its bootloader and finds out which chip it is. The last attempt doesn't reset, for a board
   * the owner put into download mode by hand (or one without the auto-reset circuit).
   */
  async connect(): Promise<Chip> {
    const attempts = this.port.nativeUsb
      ? [() => this.nativeUsbReset(), () => this.nativeUsbReset(), async () => {}]
      : [() => this.classicReset(50), () => this.classicReset(550), () => this.classicReset(50), () => this.classicReset(550), async () => {}];
    for (const reset of attempts) {
      this.checkCancelled();
      await this.port.setBaudRate(ROM_BAUD);
      await reset();
      if (await this.trySync()) {
        const { value } = await this.command(OP.READ_REG, words(CHIP_DETECT_MAGIC_REG));
        const chip = chipFromMagic(value);
        if (!chip) throw new FlashError("unknown_chip", `This chip isn't supported (id 0x${value.toString(16)}).`);
        this.chip = chip;
        return chip;
      }
    }
    throw new FlashError(
      "no_bootloader",
      "Couldn't put the chip into flashing mode. Hold its BOOT button, press and release RESET (EN), let go of BOOT, then try again."
    );
  }

  // ---------- Registers (for identifying the hardware, see identify.ts) ----------

  async readReg(addr: number): Promise<number> {
    return (await this.command(OP.READ_REG, words(addr))).value;
  }

  /** Writes a whole register (no mask: the ROM's mask handling differs between chips). */
  async writeReg(addr: number, value: number) {
    await this.command(OP.WRITE_REG, words(addr, value >>> 0, 0xffffffff, 0));
  }

  /** Lets the ROM use the SPI flash, of the size the image was built for. */
  async attachFlash(flashSize: number) {
    await this.command(OP.SPI_ATTACH, words(0, 0));
    await this.command(OP.SPI_SET_PARAMS, words(0, flashSize, 64 * 1024, 4 * 1024, 256, 0xffff));
  }

  /** Moves to a faster baud rate. False if the link didn't survive it; then reconnect at the ROM's rate. */
  async useFastBaud(): Promise<boolean> {
    if (this.port.nativeUsb) return true; // no real UART: the rate doesn't matter
    try {
      await this.command(OP.CHANGE_BAUDRATE, words(FAST_BAUD, 0));
      await this.port.setBaudRate(FAST_BAUD);
      await sleep(50);
      await this.flushInput();
      await this.command(OP.READ_REG, words(CHIP_DETECT_MAGIC_REG), { timeoutMs: 1000 });
      return true;
    } catch (e) {
      if (e instanceof FlashError && e.code === "cancelled") throw e;
      await this.port.setBaudRate(ROM_BAUD);
      return false;
    }
  }

  // ---------- Writing ----------

  private async writeBlock(seq: number, block: Uint8Array) {
    const data = concat(words(block.length, seq, 0, 0), block);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.command(OP.FLASH_DATA, data, { checksum: checksum(block), timeoutMs: perMb(40_000, BLOCK) });
      } catch (e) {
        const retry = e instanceof FlashError && (e.code === "timeout" || e.code === "rom_7");
        if (!retry || attempt >= BLOCK_ATTEMPTS) throw e;
      }
    }
  }

  async writeFlash(plan: FlashPlan, onProgress: (p: FlashProgress) => void) {
    if (!this.chip) throw new FlashError("protocol", "Not connected.");
    const chip = this.chip.name;
    const percent = (done: number) => Math.min(100, Math.floor((done * 100) / plan.totalBytes));
    let done = 0;
    for (const region of plan.regions) {
      const blocks = Math.ceil(region.data.length / BLOCK);
      onProgress({ stage: "erasing", percent: percent(done), chip });
      const begin = words(region.data.length, blocks, BLOCK, region.offset);
      await this.command(OP.FLASH_BEGIN, this.chip.flashBeginExtraWord ? concat(begin, words(0)) : begin, {
        timeoutMs: perMb(30_000, region.data.length),
      });
      for (let seq = 0; seq < blocks; seq++) {
        const block = new Uint8Array(BLOCK).fill(0xff);
        const part = region.data.subarray(seq * BLOCK, (seq + 1) * BLOCK);
        block.set(part);
        await this.writeBlock(seq, block);
        done += part.length;
        onProgress({ stage: "writing", percent: percent(done), chip });
      }
    }
    for (const [i, region] of plan.regions.entries()) {
      onProgress({ stage: "verifying", percent: Math.floor((i * 100) / plan.regions.length), chip });
      const { payload } = await this.command(OP.SPI_FLASH_MD5, words(region.offset, region.data.length, 0, 0), {
        timeoutMs: perMb(8_000, region.data.length),
        // The ROM answers with 32 hex characters (a RAM stub would send 16 raw bytes).
        payloadLength: (n) => (n >= 34 ? 32 : 16),
      });
      const got = payload.length === 32 ? String.fromCharCode(...payload).toLowerCase() : Array.from(payload, (b) => b.toString(16).padStart(2, "0")).join("");
      if (got !== md5Hex(region.data)) {
        throw new FlashError("verify", "What was written doesn't match the firmware. Flash it again; if it keeps failing, try another cable.");
      }
    }
  }

  /** Restarts the chip into the firmware it has (BOOT released). */
  async hardReset() {
    await this.port.setDtr(false);
    await this.port.setRts(true);
    await sleep(this.port.nativeUsb ? 200 : 100);
    await this.port.setRts(false);
    if (this.port.nativeUsb) await sleep(200);
  }
}

export type FlashResult = { chip: Chip; plan: FlashPlan; target: FlashTarget };

export type FlashOptions = {
  keepSettings: boolean;
  /**
   * What the owner was shown it is. The hardware is checked again before anything is erased (identify.ts), and that
   * check decides: a different kind gets its own firmware (`getImage` is asked for it), never this one's.
   */
  target: FlashTarget;
  /** The owner chose `target` themselves because the check couldn't tell: go ahead with it when it still can't. */
  allowUnidentified?: boolean;
};

/**
 * The whole flash: connect, check what the hardware is and that the image fits the chip (before anything is erased), write, verify, restart.
 * `getImage` gives the full flash image (`.merged.bin`, written at 0x0) for the target the hardware turned out to be.
 */
export async function flashFirmware(
  loader: EspLoader,
  getImage: (target: FlashTarget) => Promise<Uint8Array>,
  { keepSettings, target: expected, allowUnidentified }: FlashOptions,
  onProgress: (p: FlashProgress) => void
): Promise<FlashResult> {
  onProgress({ stage: "connecting", percent: 0 });
  const chip = await loader.connect();
  let plan: FlashPlan;
  let target: FlashTarget;
  try {
    onProgress({ stage: "identifying", percent: 0, chip: chip.name });
    const identity = await identify(loader, chip);
    if (!identity.target && !allowUnidentified) {
      throw new FlashError("wrong_target", "Couldn't tell whether this is an arena or a peg board. Nothing was changed.");
    }
    target = identity.target ?? expected;
    const image = await getImage(target);
    plan = planFlash(image, chip, { keepSettings });
  } catch (e) {
    await loader.hardReset().catch(() => {}); // nothing written: let it run its old firmware again
    throw e;
  }
  await loader.attachFlash(plan.flashSize);
  if (!(await loader.useFastBaud())) {
    await loader.connect();
    await loader.attachFlash(plan.flashSize);
  }
  await loader.writeFlash(plan, onProgress);
  onProgress({ stage: "restarting", percent: 100, chip: chip.name });
  await loader.hardReset();
  return { chip, plan, target };
}
