import type { EspLoader } from "./espLoader";
import type { FlashTarget } from "./firmware.service";
import type { Chip } from "./flashImage";

// Tells a module (slave) from a board (master) before anything is flashed, so the wrong firmware can't go on.
// A module has its ADS1015 sensor chips at 0x48, 0x49 and 0x4A on I2C (SDA 8, SCL 9, see slave.ino); a board has
// nothing on those pins. The chip is sitting in its ROM bootloader, so there's no firmware to ask: the scan is done
// from here, bit-banging I2C through the ROM's READ_REG / WRITE_REG commands. Slow (a register access per edge, a
// few ms each) but the bus has no minimum clock, and it works on a blank chip too.

/** The module's sensor chips. All of them answering = a module. */
export const MODULE_SENSOR_ADDRESSES = [0x48, 0x49, 0x4a] as const;
/** A reserved address no device answers. If it "answers", the lines aren't a working I2C bus and the scan means nothing. */
const CONTROL_ADDRESS = 0x7f;

const SDA = 8;
const SCL = 9;

type GpioMap = {
  gpioBase: number;
  ioMuxBase: number;
  /** The GPIO matrix's "plain GPIO output" signal. */
  gpioOutSignal: number;
};

// Register layout from the ESP-IDF headers (soc/gpio_reg.h, soc/io_mux_reg.h). Only chips where GPIO 8/9 are free
// pins: on the original ESP32 they're the SPI flash, and driving them would break the bootloader.
const GPIO_MAPS: Record<string, GpioMap> = {
  "ESP32-S3": { gpioBase: 0x60004000, ioMuxBase: 0x60009000, gpioOutSignal: 0x100 },
  "ESP32-C3": { gpioBase: 0x60004000, ioMuxBase: 0x60009000, gpioOutSignal: 0x80 },
};

const OUT_W1TC = 0x0c;
const ENABLE_W1TS = 0x24;
const ENABLE_W1TC = 0x28;
const IN = 0x3c;
const FUNC_OUT_SEL_CFG = 0x554;

const IO_MUX_FUN_WPD = 1 << 7;
const IO_MUX_FUN_WPU = 1 << 8;
const IO_MUX_FUN_IE = 1 << 9;
const IO_MUX_MCU_SEL_MASK = 0x7 << 12;
const IO_MUX_FUNC_GPIO = 1 << 12;

export type Identity =
  /** Sure: the firmware for `target` is the right one. */
  | { target: FlashTarget; found: number[] }
  /**
   * Couldn't tell. `partial`: some of the module's sensor chips answered (a module with a faulty or missing one?).
   * `bus`: the I2C lines are stuck or misbehave. `chip`: a chip this check can't scan on.
   */
  | { target: null; reason: "partial" | "bus" | "chip"; found: number[] };

/** Open-drain I2C on two GPIOs: the output level stays 0; enabling the output pulls the line low, disabling lets it float high. */
class BitBangI2c {
  private readonly base: number;
  constructor(
    private loader: EspLoader,
    private map: GpioMap
  ) {
    this.base = map.gpioBase;
  }

  private low = (pin: number) => this.loader.writeReg(this.base + ENABLE_W1TS, 1 << pin);
  private release = (pin: number) => this.loader.writeReg(this.base + ENABLE_W1TC, 1 << pin);
  private async level(pin: number) {
    return (((await this.loader.readReg(this.base + IN)) >>> pin) & 1) as 0 | 1;
  }

  async setUp() {
    const both = (1 << SDA) | (1 << SCL);
    await this.loader.writeReg(this.base + ENABLE_W1TC, both);
    await this.loader.writeReg(this.base + OUT_W1TC, both);
    for (const pin of [SDA, SCL]) {
      await this.loader.writeReg(this.base + FUNC_OUT_SEL_CFG + pin * 4, this.map.gpioOutSignal);
      // GPIO function, input on, internal pull-up on (the sensor boards have their own too).
      const muxAt = this.map.ioMuxBase + 0x04 + pin * 4;
      const mux = await this.loader.readReg(muxAt);
      await this.loader.writeReg(muxAt, (mux & ~(IO_MUX_MCU_SEL_MASK | IO_MUX_FUN_WPD)) | IO_MUX_FUNC_GPIO | IO_MUX_FUN_IE | IO_MUX_FUN_WPU);
    }
  }

  /** Both lines float high when nobody holds them: what an idle I2C bus looks like. */
  async idle() {
    const inReg = await this.loader.readReg(this.base + IN);
    return ((inReg >>> SDA) & 1) === 1 && ((inReg >>> SCL) & 1) === 1;
  }

  /** A device left mid-transfer can hold SDA low: clock it out (9 pulses), then stop. */
  async recover() {
    for (let i = 0; i < 9; i++) {
      await this.low(SCL);
      await this.release(SCL);
    }
    await this.stop();
  }

  private async stop() {
    await this.low(SDA);
    await this.release(SCL);
    await this.release(SDA);
  }

  /** Start, the address with "write", and whether something pulled SDA low to acknowledge it; then stop. */
  async probe(address: number): Promise<boolean> {
    // Start: SDA falls while SCL is high.
    await this.low(SDA);
    await this.low(SCL);
    const byte = (address << 1) & 0xfe;
    let sdaLow = true;
    for (let bit = 7; bit >= 0; bit--) {
      const one = ((byte >> bit) & 1) === 1;
      if (one && sdaLow) await this.release(SDA);
      if (!one && !sdaLow) await this.low(SDA);
      sdaLow = !one;
      await this.release(SCL);
      await this.low(SCL);
    }
    // The ninth clock: the device holds SDA low to say it's there.
    await this.release(SDA);
    await this.release(SCL);
    const ack = (await this.level(SDA)) === 0;
    await this.low(SCL);
    await this.stop();
    return ack;
  }

  /** Leaves both pins as inputs, as the ROM had them. */
  async tearDown() {
    await this.loader.writeReg(this.base + ENABLE_W1TC, (1 << SDA) | (1 << SCL));
  }
}

/** Which I2C addresses answer on the module's sensor pins. Null if the lines aren't a usable bus. */
async function scan(loader: EspLoader, map: GpioMap, addresses: readonly number[]): Promise<number[] | null> {
  const i2c = new BitBangI2c(loader, map);
  await i2c.setUp();
  try {
    if (!(await i2c.idle())) {
      await i2c.recover();
      if (!(await i2c.idle())) return null;
    }
    if (await i2c.probe(CONTROL_ADDRESS)) return null;
    const found: number[] = [];
    for (const address of addresses) if (await i2c.probe(address)) found.push(address);
    return found;
  } finally {
    await i2c.tearDown().catch(() => {});
  }
}

/** Board or module? Needs a connected loader (in the ROM bootloader); leaves it there. */
export async function identify(loader: EspLoader, chip: Chip): Promise<Identity> {
  const map = GPIO_MAPS[chip.name];
  if (!map) return { target: null, reason: "chip", found: [] };
  const found = await scan(loader, map, MODULE_SENSOR_ADDRESSES);
  if (!found) return { target: null, reason: "bus", found: [] };
  if (found.length === MODULE_SENSOR_ADDRESSES.length) return { target: "slave", found };
  if (found.length === 0) return { target: "master", found };
  return { target: null, reason: "partial", found };
}

export const hexAddress = (a: number) => `0x${a.toString(16).toUpperCase().padStart(2, "0")}`;

/** For the owner: why it couldn't be told apart. */
export function unidentifiedReason(identity: Extract<Identity, { target: null }>, chip: string): string {
  switch (identity.reason) {
    case "partial":
      return `Only some of a peg board's sensor chips answered (${identity.found.map(hexAddress).join(", ")} of ${MODULE_SENSOR_ADDRESSES.map(hexAddress).join(", ")}). It may be a peg board with a faulty or loose sensor chip.`;
    case "bus":
      return "Its sensor pins (GPIO 8 and 9) didn't behave like an I2C bus, so the sensor chips couldn't be checked.";
    case "chip":
      return `It's an ${chip}, which this check can't scan.`;
  }
}

/**
 * Connects, identifies, and restarts the chip into the firmware it has. For showing the owner what's plugged in
 * before they choose firmware; the flash itself checks again before erasing anything.
 */
export async function identifyDevice(loader: EspLoader): Promise<{ chip: Chip; identity: Identity }> {
  const chip = await loader.connect();
  try {
    return { chip, identity: await identify(loader, chip) };
  } finally {
    await loader.hardReset().catch(() => {});
  }
}
