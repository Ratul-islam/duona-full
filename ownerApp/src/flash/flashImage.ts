import { u16, u32 } from "./bytes";

/** Why a flash didn't happen or didn't finish. `message` is written for the owner. */
export class FlashError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = "FlashError";
  }
}

export type Chip = {
  name: string;
  /** The chip id in an app image's extended header: what the build was made for. */
  imageChipId: number;
  /** Where the second-stage bootloader lives in flash. */
  bootloaderAt: number;
  /** The ROM's FLASH_BEGIN takes a fifth word (encrypted write, 0 here). The original ESP32 doesn't. */
  flashBeginExtraWord: boolean;
};

const ESP32: Chip = { name: "ESP32", imageChipId: 0, bootloaderAt: 0x1000, flashBeginExtraWord: false };
const ESP32S2: Chip = { name: "ESP32-S2", imageChipId: 2, bootloaderAt: 0x1000, flashBeginExtraWord: true };
const ESP32S3: Chip = { name: "ESP32-S3", imageChipId: 9, bootloaderAt: 0x0, flashBeginExtraWord: true };
const ESP32C3: Chip = { name: "ESP32-C3", imageChipId: 5, bootloaderAt: 0x0, flashBeginExtraWord: true };
const ESP32C2: Chip = { name: "ESP32-C2", imageChipId: 12, bootloaderAt: 0x0, flashBeginExtraWord: true };
const ESP32C6: Chip = { name: "ESP32-C6", imageChipId: 13, bootloaderAt: 0x0, flashBeginExtraWord: true };
const ESP32H2: Chip = { name: "ESP32-H2", imageChipId: 16, bootloaderAt: 0x0, flashBeginExtraWord: true };

/** The value of the ROM's chip-detect register (0x40001000) for each chip (from esptool). */
const BY_MAGIC = new Map<number, Chip>([
  [0x00f01d83, ESP32],
  [0x000007c6, ESP32S2],
  [0x00000009, ESP32S3],
  [0x6921506f, ESP32C3],
  [0x1b31506f, ESP32C3],
  [0x4881606f, ESP32C3],
  [0x4361606f, ESP32C3],
  [0x6f51306f, ESP32C2],
  [0x7c41a06f, ESP32C2],
  [0x2ce0806f, ESP32C6],
  [0xd7b73e80, ESP32H2],
]);

export const chipFromMagic = (magic: number) => BY_MAGIC.get(magic >>> 0) ?? null;

const IMAGE_MAGIC = 0xe9;
const PARTITION_TABLE_AT = 0x8000;
const PARTITION_MAGIC = 0x50aa;
const SECTOR = 0x1000;

export type Partition = { type: number; subtype: number; offset: number; size: number; label: string };

/** The partition table in a full flash image. Empty when there's none. */
export function readPartitions(image: Uint8Array): Partition[] {
  const parts: Partition[] = [];
  for (let at = PARTITION_TABLE_AT; at + 32 <= Math.min(image.length, PARTITION_TABLE_AT + 0xc00); at += 32) {
    if (u16(image, at) !== PARTITION_MAGIC) break;
    let label = "";
    for (let i = 12; i < 28 && image[at + i]; i++) label += String.fromCharCode(image[at + i]);
    parts.push({ type: image[at + 2], subtype: image[at + 3], offset: u32(image, at + 4), size: u32(image, at + 8), label });
  }
  return parts;
}

/** Flash size from an image header (byte 3, high nibble): 0 = 1 MB, 1 = 2 MB, 2 = 4 MB… */
const flashSizeOf = (image: Uint8Array, headerAt: number) => (1 << (image[headerAt + 3] >> 4)) * 1024 * 1024;

const imageChipId = (image: Uint8Array, headerAt: number) => u16(image, headerAt + 12);

export type FlashRegion = { offset: number; data: Uint8Array };

export type FlashPlan = {
  /** The flash size the image was built for; the bootloader is told it. */
  flashSize: number;
  regions: FlashRegion[];
  totalBytes: number;
  /** The settings partition (Wi-Fi, owner, pairing) is left as it is. */
  keepsSettings: boolean;
  /** No second app slot: over-the-air updates won't work after this flash. */
  noOtaSlots: boolean;
};

/**
 * What to write for a full flash image (`<sketch>.ino.merged.bin`, written at 0x0) on this chip: checked that it was
 * built for this chip and is whole, without the empty flash at the end, and with the settings partition (NVS) cut
 * out when `keepSettings` is set. Everything else in the image is written, including the empty OTA-data sector, so
 * the board starts the new firmware rather than one a past OTA update installed.
 */
export function planFlash(image: Uint8Array, chip: Chip, { keepSettings }: { keepSettings: boolean }): FlashPlan {
  const bad = (why: string) => new FlashError("bad_image", `This file can't be flashed: ${why}`);
  const wrongChip = () =>
    new FlashError("wrong_chip", `This firmware is for a different chip than the connected ${chip.name}. Check you picked Arena or Peg board correctly.`);
  // A full image has a partition table; an app image (.ino.bin) on its own doesn't.
  const parts = readPartitions(image);
  if (!parts.length) throw bad("it isn't a full flash image (the .merged.bin).");
  const boot = chip.bootloaderAt;
  if (image[boot] !== IMAGE_MAGIC) {
    // The bootloader at the other address: built for a chip that keeps it there.
    if (image[boot === 0 ? 0x1000 : 0] === IMAGE_MAGIC) throw wrongChip();
    throw bad("it has no bootloader.");
  }
  if (imageChipId(image, boot) !== chip.imageChipId) throw wrongChip();

  const app = parts.find((p) => p.type === 0x00);
  if (!app || app.offset >= image.length || image[app.offset] !== IMAGE_MAGIC) throw bad("its app isn't where its partition table says.");
  if (imageChipId(image, app.offset) !== chip.imageChipId) throw wrongChip();
  const otaSlots = parts.filter((p) => p.type === 0x00 && p.subtype >= 0x10 && p.subtype <= 0x1f).length;

  const flashSize = flashSizeOf(image, boot);
  let end = image.length;
  while (end > app.offset + 1 && image[end - 1] === 0xff) end--;
  if (end > flashSize) throw bad(`it's bigger than the ${flashSize / (1024 * 1024)} MB flash it was built for.`);
  const used = image.subarray(0, end);

  const nvs = parts.find((p) => p.type === 0x01 && p.subtype === 0x02);
  const skip = keepSettings && nvs && nvs.offset % SECTOR === 0 && nvs.size % SECTOR === 0 && nvs.offset + nvs.size <= end ? nvs : null;
  const regions: FlashRegion[] = skip
    ? [
        { offset: 0, data: used.subarray(0, skip.offset) },
        { offset: skip.offset + skip.size, data: used.subarray(skip.offset + skip.size) },
      ].filter((r) => r.data.length > 0)
    : [{ offset: 0, data: used }];

  return {
    flashSize,
    regions,
    totalBytes: regions.reduce((n, r) => n + r.data.length, 0),
    keepsSettings: !!skip,
    noOtaSlots: otaSlots < 2,
  };
}
