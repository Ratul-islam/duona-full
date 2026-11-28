import crypto from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { AppError } from '../../utils/AppError.js';
import { sha256 } from '../../utils/util.js';
import { openSecret, sealSecret } from '../../utils/secretBox.js';
import { normalizeDeviceId } from '../../utils/schemas.js';
import { Admin } from '../admin/admin.model.js';
import { Module, IHolePosition } from '../module/module.model.js';
import { publishToDevice } from '../mqtt/mqttClient.js';
import { Device, DeviceDoc, PUBLIC_DEVICE_FIELDS } from './devices.model.js';
import { ReleasedDevice } from './releasedDevice.model.js';
import { DEFAULT_MODULE_LAYOUT, placeLayout } from './boardPresets.js';

const PAIRING_TTL_MS = 5 * 60 * 1000;
/** Sensors (and LED rings) per module, numbered from 0. Matches the firmware's MAX_SENSORS. */
export const SENSORS_PER_MODULE = 12;

const deviceNotFound = () => new AppError("Device not found", 404, "DEVICE_NOT_FOUND");
const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

export async function getDeviceByMacAddress(macAddress: string) {
  return Device.findOne({ macAddress: normalizeDeviceId(macAddress) });
}

/**
 * The board, if `ownerId` owns it. Anyone else gets the same 404 as for a board that doesn't exist,
 * so owners can't probe which boards belong to someone else.
 */
export async function requireOwnedDevice(macAddress: string, ownerId: string): Promise<DeviceDoc> {
  if (!mongoose.Types.ObjectId.isValid(ownerId)) throw deviceNotFound();
  const device = await Device.findOne({ macAddress: normalizeDeviceId(macAddress), admin: ownerId });
  if (!device) throw deviceNotFound();
  return device;
}

export async function getDevicesByOwner(ownerId: string) {
  const devices = await Device.find({ admin: ownerId }).select(PUBLIC_DEVICE_FIELDS).sort({ createdAt: -1 }).lean();
  if (!devices.length) return devices;
  // Each board's modules and whether they answer it, for the owner's dashboard.
  const modules = await Module.find({ masterDeviceId: { $in: devices.map((d) => d._id) } })
    .select("masterDeviceId hardwareId index isActive isOnline lastSeenAt")
    .sort({ index: 1 })
    .lean();
  const byDevice = new Map<string, ReturnType<typeof toModuleStatus>[]>();
  for (const m of modules) {
    const key = String(m.masterDeviceId);
    byDevice.set(key, [...(byDevice.get(key) ?? []), toModuleStatus(m)]);
  }
  return devices.map((d) => ({ ...d, modules: byDevice.get(String(d._id)) ?? [] }));
}

// ---------- Registration ----------

export type RegisterResult =
  | { status: "registered"; device: DeviceDoc; created: boolean }
  | { status: "owned_by_other" }
  | { status: "unknown_owner" }
  | { status: "released" };

/**
 * A board reporting in with its owner's id (`device_reg`). A new board is registered to that owner; the
 * owner's own board is just marked online. A board that already belongs to a different account is left
 * alone: its current owner has to remove it first, so a message can't move someone's board.
 */
export async function registerDevice(input: {
  macAddress: string;
  ownerId: string;
  deviceSecret?: string;
  name?: string;
  /**
   * True on the board's first registration after Bluetooth setup, false after that. Firmware from before
   * this flag existed leaves it out.
   */
  fresh?: boolean;
}): Promise<RegisterResult> {
  if (!mongoose.Types.ObjectId.isValid(input.ownerId)) return { status: "unknown_owner" };
  if (!(await Admin.exists({ _id: input.ownerId }))) return { status: "unknown_owner" };

  const macAddress = normalizeDeviceId(input.macAddress);
  const now = new Date();

  const existing = await Device.findOne({ macAddress });
  if (existing) {
    if (String(existing.admin) !== input.ownerId) return { status: "owned_by_other" };
    existing.isOnline = true;
    existing.lastSeenAt = now;
    await existing.save();
    if (input.deviceSecret) await keepReadableSecret(existing._id, input.deviceSecret);
    return { status: "registered", device: existing, created: false };
  }

  // Removed by its owner while it was offline: it never heard, and is just reporting in as usual. Only a new
  // setup over Bluetooth (fresh) may register it again. Older firmware can't tell us, so it's let through.
  const released = await ReleasedDevice.findOne({ macAddress }).lean();
  if (released) {
    if (input.fresh === false) return { status: "released" };
    await ReleasedDevice.deleteOne({ macAddress });
  }

  try {
    const device = await Device.create({
      macAddress,
      admin: input.ownerId,
      name: input.name?.trim().slice(0, 60) || "New arena",
      isOnline: true,
      lastSeenAt: now,
      // Recorded only when the board is first registered, so a later message can't change it.
      ...(input.deviceSecret ? { secretHash: sha256(input.deviceSecret), secretEnc: sealSecret(input.deviceSecret) } : {}),
    });
    return { status: "registered", device, created: true };
  } catch (err) {
    // Another registration of the same board won the race; treat it as a repeat.
    if (isDuplicateKey(err)) return registerDevice(input);
    throw err;
  }
}

/** The owner gives the board up; it can then be registered to another account. Its modules and hole maps go with it. */
export async function releaseDevice(device: DeviceDoc) {
  await Module.deleteMany({ masterDeviceId: device._id });
  await Device.deleteOne({ _id: device._id });
  await ReleasedDevice.updateOne(
    { macAddress: device.macAddress },
    { $set: { ownerId: device.admin, releasedAt: new Date() } },
    { upsert: true }
  );
  lastSeenWrite.delete(device.macAddress);
}

/** Checks the secret from the board's QR code. Boards that never registered a secret have nothing to check. */
/**
 * Whether `presented` is this board's own secret (the one in its QR code). A board registered without one can't
 * prove anything, so it passes. Used for what only the board itself may ask (its reset button).
 */
export async function deviceSecretMatches(deviceId: Types.ObjectId, presented: unknown) {
  const device = await Device.findById(deviceId).select('+secretHash').lean();
  const stored = device?.secretHash;
  if (!stored) return true;
  return typeof presented === "string" && !!presented && matchesHash(stored, presented);
}

export async function verifyDeviceSecret(deviceId: Types.ObjectId, presented: string | undefined, required: boolean) {
  const device = await Device.findById(deviceId).select('+secretHash').lean();
  const stored = device?.secretHash;
  if (!stored) {
    if (required) throw new AppError("This arena hasn't been set up for play yet.", 403, "DEVICE_SECRET_MISSING");
    return;
  }
  if (!presented || !matchesHash(stored, presented)) {
    throw new AppError("Scan the arena's QR code to play.", 403, "DEVICE_SECRET_INVALID");
  }
}

function matchesHash(storedHash: string, presented: string) {
  const expected = Buffer.from(storedHash, 'hex');
  const actual = Buffer.from(sha256(presented), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/**
 * A board reporting in again with the secret it registered with. Boards registered before the server kept a
 * readable copy (or whose copy no longer opens) get one now, so their owner can see the QR code. A secret that
 * doesn't match is ignored: a later message still can't change it.
 */
async function keepReadableSecret(deviceId: Types.ObjectId, presented: string) {
  const device = await Device.findById(deviceId).select('+secretHash +secretEnc').lean();
  if (!device?.secretHash || openSecret(device.secretEnc) !== null || !matchesHash(device.secretHash, presented)) return;
  // Only if the owner hasn't just replaced the secret.
  await Device.updateOne({ _id: deviceId, secretHash: device.secretHash }, { $set: { secretEnc: sealSecret(presented) } });
}

// ---------- QR code ----------

/** What the player app scans; see docs/api.md#qr-code. */
const qrPayload = (macAddress: string, secret: string) =>
  JSON.stringify({ type: "device", v: 1, deviceId: macAddress, deviceSecret: secret });

/** The board's QR code, or `qr: null` when the server has no copy of its secret it can show. */
export async function readBoardQr(device: DeviceDoc) {
  const stored = await Device.findById(device._id).select('+secretEnc').lean();
  const secret = openSecret(stored?.secretEnc);
  return { deviceId: device.macAddress, qr: secret ? qrPayload(device.macAddress, secret) : null };
}

/**
 * Gives the board a new QR secret. Every older code stops working, including the one the board prints over USB
 * (the board keeps its own; only the server checks scans). Games already running aren't affected.
 */
export async function rotateBoardQr(device: DeviceDoc) {
  // The same form as the firmware's: 32 hex digits.
  const secret = crypto.randomBytes(16).toString('hex').toUpperCase();
  await Device.updateOne({ _id: device._id }, { $set: { secretHash: sha256(secret), secretEnc: sealSecret(secret) } });
  return { deviceId: device.macAddress, qr: qrPayload(device.macAddress, secret) };
}

// ---------- Presence ----------

// Boards send several messages a second during a sensor test. lastSeenAt doesn't need to be that exact,
// so it's written at most this often per board (an offline -> online change is always written).
const SEEN_WRITE_MS = 15_000;
const lastSeenWrite = new Map<string, number>();

/** Called for every message a board sends. Returns the device only when it just came back online. */
export async function markDeviceSeen(macAddress: string) {
  const id = normalizeDeviceId(macAddress);
  const last = lastSeenWrite.get(id);
  if (last !== undefined && Date.now() - last < SEEN_WRITE_MS) return null;
  lastSeenWrite.set(id, Date.now());
  const now = new Date();
  const cameOnline = await Device.findOneAndUpdate(
    { macAddress: id, isOnline: { $ne: true } },
    { $set: { isOnline: true, lastSeenAt: now } },
    { new: true }
  );
  if (!cameOnline) await Device.updateOne({ macAddress: id }, { $set: { lastSeenAt: now } });
  return cameOnline;
}

export async function updateDeviceStatus(macAddress: string, isOnline: boolean) {
  const id = normalizeDeviceId(macAddress);
  // Offline: the next message from the board must be written, so it shows as online again straight away.
  if (isOnline) lastSeenWrite.set(id, Date.now());
  else lastSeenWrite.delete(id);
  return Device.findOneAndUpdate(
    { macAddress: id },
    { $set: { isOnline, lastSeenAt: new Date() } },
    { new: true }
  );
}

// ---------- Owner settings ----------

export type BoardInfo = { name?: string; gym?: string; city?: string; country?: string; isListed?: boolean };

/** The owner's details for a board: its name, where it is (gym, city, country; "" clears) and whether players can find it. */
export async function updateBoardInfo(device: DeviceDoc, info: BoardInfo) {
  if (info.name !== undefined) device.name = info.name.trim();
  for (const key of ["gym", "city", "country"] as const) {
    const value = info[key];
    if (value === undefined) continue;
    const clean = value.trim().replace(/\s+/g, " ");
    device.set(key, clean || undefined);
  }
  if (typeof info.isListed === "boolean") device.isListed = info.isListed;
  await device.save();
  return device;
}

export const renameDevice = (device: DeviceDoc, name: string) => updateBoardInfo(device, { name });

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Boards players can find to make routes for (listed by their owners), searched by board name, gym, city or
 * country; boards with holes first, then online ones, then by name. Never includes the board's MAC address or
 * its modules' hardware ids.
 */
export async function searchBoards(opts: { q?: string; page?: number; limit?: number }) {
  const page = Math.max(1, Math.floor(Number(opts.page) || 1));
  const limit = Math.min(30, Math.max(1, Math.floor(Number(opts.limit) || 20)));
  const filter: Record<string, unknown> = { isListed: { $ne: false } };
  const words = (opts.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length) {
    // Every word must match one of the fields (e.g. "peak dhaka").
    filter.$and = words.map((w) => {
      const re = { $regex: escapeRegex(w), $options: "i" };
      return { $or: [{ name: re }, { gym: re }, { city: re }, { country: re }] };
    });
  }
  const [rows, total] = await Promise.all([
    Device.find(filter)
      .select("name gym city country isOnline holeCount")
      .sort({ holeCount: -1, isOnline: -1, name: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Device.countDocuments(filter),
  ]);
  const modules = rows.length ? await Module.find({ masterDeviceId: { $in: rows.map((d) => d._id) } }).sort({ index: 1 }).lean() : [];
  return {
    boards: rows.map((d) => ({
      _id: d._id,
      name: d.name,
      gym: d.gym ?? "",
      city: d.city ?? "",
      country: d.country ?? "",
      isOnline: !!d.isOnline,
      holeCount: d.holeCount ?? 0,
      modules: modules.filter((m) => String(m.masterDeviceId) === String(d._id)).map(toPlayerModule),
    })),
    meta: { page, limit, total, hasMore: page * limit < total },
  };
}

export async function setPairingMode(device: DeviceDoc, enable: boolean) {
  device.isPairingMode = enable;
  device.pairingExpiresAt = enable ? new Date(Date.now() + PAIRING_TTL_MS) : undefined;
  await device.save();
  return device;
}

export const isPairingActive = (device: { isPairingMode?: boolean; pairingExpiresAt?: Date }) =>
  !!device.isPairingMode && !!device.pairingExpiresAt && device.pairingExpiresAt.getTime() > Date.now();

// ---------- Modules ----------

export async function getNextAvailableIndex(deviceId: Types.ObjectId) {
  const lastModule = await Module.findOne({ masterDeviceId: deviceId }).sort({ index: -1 }).lean();
  return lastModule ? lastModule.index + 1 : 1;
}

/**
 * Adds a module at the next free index, its holes already mapped in the standard layout (placed clear of the
 * board's other modules), so it's playable straight away. Retries if another registration took that index first.
 */
export async function addModuleToDevice(device: DeviceDoc, moduleData: { hardwareId: string; moduleType: string }) {
  if (await Module.exists({ hardwareId: moduleData.hardwareId })) {
    throw new AppError("This peg board is already registered to an arena.", 409, "MODULE_ALREADY_REGISTERED");
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const index = await getNextAvailableIndex(device._id);
    const others = await Module.find({ masterDeviceId: device._id }).select("holePositions").lean();
    const holePositions = placeLayout(DEFAULT_MODULE_LAYOUT, others.flatMap((m) => m.holePositions ?? []));
    try {
      const created = await Module.create({
        masterDeviceId: device._id,
        hardwareId: moduleData.hardwareId,
        moduleType: moduleData.moduleType,
        index,
        isActive: true,
        holePositions,
      });
      await recomputeHoleCount(device._id);
      return created;
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      // hardwareId is unique too: if that's what collided, retrying won't help.
      if (await Module.exists({ hardwareId: moduleData.hardwareId })) {
        throw new AppError("This peg board is already registered to an arena.", 409, "MODULE_ALREADY_REGISTERED");
      }
    }
  }
  throw new AppError("Couldn't assign a peg board number. Please try again.", 409, "MODULE_INDEX_CONFLICT");
}

/** Re-counts the board's active holes; call after any change to its modules or their holes. */
export async function recomputeHoleCount(deviceId: Types.ObjectId) {
  const [row] = await Module.aggregate<{ holes: number }>([
    { $match: { masterDeviceId: deviceId, isActive: { $ne: false } } },
    { $group: { _id: null, holes: { $sum: { $size: { $ifNull: ["$holePositions", []] } } } } },
  ]);
  const holeCount = row?.holes ?? 0;
  const updated = await Device.findByIdAndUpdate(deviceId, { $set: { holeCount } }, { new: true });
  // A module switched off, removed or remapped may change which offline modules matter.
  await refreshOfflineModules(deviceId);
  return updated;
}

/**
 * Recomputes the board's `offlineModules`: playable modules (switched on, with holes) its board reports as not
 * answering. Modules whose status was never reported (older board firmware) don't count. Returns the list and
 * whether it changed.
 */
export async function refreshOfflineModules(deviceId: Types.ObjectId) {
  const down = await Module.find({ masterDeviceId: deviceId, isActive: { $ne: false }, isOnline: false, "holePositions.0": { $exists: true } })
    .select("index")
    .sort({ index: 1 })
    .lean();
  const offlineModules = down.map((m) => m.index);
  const before = await Device.findOneAndUpdate({ _id: deviceId }, { $set: { offlineModules } }).select("offlineModules").lean();
  const prev = before?.offlineModules ?? [];
  return { offlineModules, changed: prev.length !== offlineModules.length || prev.some((n, i) => n !== offlineModules[i]) };
}

/** A game needs every playable module answering: refused while any is offline (`offlineModules`). */
export function requireModulesOnline(device: { offlineModules?: number[] | null }) {
  const down = device.offlineModules ?? [];
  if (!down.length) return;
  const which = down.length === 1 ? `Peg board ${down[0]} isn't` : `Peg boards ${down.join(", ")} aren't`;
  throw new AppError(
    `${which} connected to the arena, so it can't be played right now. Ask the arena's owner to check ${down.length === 1 ? "it's" : "they're"} switched on.`,
    409,
    "MODULES_OFFLINE"
  );
}

/** Detaches a module from the board, with its hole map. */
export async function removeModule(device: DeviceDoc, hardwareId: string) {
  const removed = await Module.findOneAndDelete({ masterDeviceId: device._id, hardwareId });
  if (!removed) throw new AppError("Peg board not found", 404, "MODULE_NOT_FOUND");
  await recomputeHoleCount(device._id);
  return removed;
}

export async function requireModule(device: DeviceDoc, hardwareId: string) {
  const module = await Module.findOne({ masterDeviceId: device._id, hardwareId });
  if (!module) throw new AppError("Peg board not found", 404, "MODULE_NOT_FOUND");
  return module;
}

export async function toggleModuleState(deviceId: Types.ObjectId, hardwareId: string, isActive: boolean) {
  const updatedModule = await Module.findOneAndUpdate(
    { masterDeviceId: deviceId, hardwareId },
    { $set: { isActive } },
    { new: true }
  );
  if (!updatedModule) throw new AppError("Peg board not found", 404, "MODULE_NOT_FOUND");
  await recomputeHoleCount(deviceId);
  return updatedModule;
}

export async function saveModuleHolePositions(device: DeviceDoc, hardwareId: string, holePositions: IHolePosition[]) {
  const updatedModule = await Module.findOneAndUpdate(
    { masterDeviceId: device._id, hardwareId },
    { $set: { holePositions } },
    { new: true, runValidators: true }
  );
  if (!updatedModule) throw new AppError("Peg board not found", 404, "MODULE_NOT_FOUND");
  await recomputeHoleCount(device._id);
  return updatedModule;
}

/** Moves modules' holes (see saveArrangement): the same holes per module, new positions. */
export async function saveModuleArrangement(
  device: DeviceDoc,
  moves: { hardwareId: string; holePositions: IHolePosition[] }[]
) {
  if (new Set(moves.map((m) => m.hardwareId)).size !== moves.length) {
    throw new AppError("Each peg board can only appear once.", 400, "VALIDATION_ERROR");
  }
  const current = await Module.find({ masterDeviceId: device._id, hardwareId: { $in: moves.map((m) => m.hardwareId) } })
    .select("hardwareId holePositions")
    .lean();
  const byId = new Map(current.map((m) => [m.hardwareId, m]));
  for (const move of moves) {
    const mod = byId.get(move.hardwareId);
    if (!mod) throw new AppError("Peg board not found", 404, "MODULE_NOT_FOUND");
    const before = [...mod.holePositions.map((h) => h.index)].sort((a, b) => a - b).join(",");
    const after = [...move.holePositions.map((h) => h.index)].sort((a, b) => a - b).join(",");
    if (before !== after) {
      throw new AppError("Arranging peg boards can only move holes. Add or remove holes in the peg board's layout.", 400, "HOLES_CHANGED");
    }
  }
  await Module.bulkWrite(
    moves.map((m) => ({
      updateOne: {
        filter: { masterDeviceId: device._id, hardwareId: m.hardwareId },
        update: { $set: { holePositions: m.holePositions.map(({ index, x, y }) => ({ index, x, y })) } },
      },
    }))
  );
  return getModulesForDevice(device._id);
}

export async function getModulesForDevice(deviceId: Types.ObjectId) {
  return Module.find({ masterDeviceId: deviceId }).sort({ index: 1 }).lean();
}

/** What players need to draw a board: its layout, without the hardware ids only its owner should see. */
export const toPlayerModule = (module: Awaited<ReturnType<typeof getModulesForDevice>>[number]) => ({
  _id: module._id,
  index: module.index,
  moduleType: module.moduleType,
  isActive: module.isActive,
  holePositions: module.holePositions,
});

/** A module's link status, for the owner app: `isOnline` null = the board hasn't reported it (older firmware). */
export const toModuleStatus = (module: { hardwareId: string; index: number; isActive?: boolean; isOnline?: boolean; lastSeenAt?: Date }) => ({
  hardwareId: module.hardwareId,
  index: module.index,
  isActive: module.isActive !== false,
  isOnline: typeof module.isOnline === "boolean" ? module.isOnline : null,
  lastSeenAt: module.lastSeenAt ?? null,
});

/**
 * Records which of a board's modules answer it (the board's `module_status`). Modules it doesn't list are left
 * as they are. Returns every module's status when anything changed, else null.
 */
export async function setModulesOnline(deviceId: Types.ObjectId, reports: { hardwareId: string; online: boolean }[]) {
  const now = new Date();
  let changed = false;
  for (const r of reports) {
    const res = await Module.updateOne(
      { masterDeviceId: deviceId, hardwareId: r.hardwareId, isOnline: { $ne: r.online } },
      { $set: { isOnline: r.online, ...(r.online ? { lastSeenAt: now } : {}) } }
    );
    if (res.modifiedCount) changed = true;
    else if (r.online) await Module.updateOne({ masterDeviceId: deviceId, hardwareId: r.hardwareId }, { $set: { lastSeenAt: now } });
  }
  if (!changed) return null;
  await refreshOfflineModules(deviceId);
  return (await getModulesForDevice(deviceId)).map(toModuleStatus);
}

/** The board went offline: none of its modules can be reached either. Returns the modules' statuses if any changed. */
export async function markModulesOffline(deviceId: Types.ObjectId) {
  const res = await Module.updateMany({ masterDeviceId: deviceId, isOnline: true }, { $set: { isOnline: false } });
  if (!res.modifiedCount) return null;
  await refreshOfflineModules(deviceId);
  return (await getModulesForDevice(deviceId)).map(toModuleStatus);
}

/**
 * The sensors a module's holes use, in order: its hole numbers are its sensor numbers. This is the list the
 * board reads, and the order the player app numbers the board's holes in (module by module, by hole number).
 */
export const sensorsOf = (holePositions: { index: number }[] | undefined) =>
  [...new Set((holePositions ?? []).map((h) => h.index))]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < SENSORS_PER_MODULE)
    .sort((a, b) => a - b);

/**
 * The module list in the shape the board expects for a layout sync. `holes` is what current firmware reads;
 * `holePositions` stays for firmware that only counts them.
 */
export async function getDeviceLayoutForSync(device: DeviceDoc) {
  const modules = await Module.find({ masterDeviceId: device._id }).sort({ index: 1 }).lean();
  const layout = modules.map((m) => ({
    hardwareId: m.hardwareId,
    moduleType: m.moduleType,
    index: m.index,
    isActive: m.isActive !== false,
    holes: sensorsOf(m.holePositions),
    holePositions: m.holePositions.map(({ index, x, y }) => ({ index, x, y })),
  }));
  return { macAddress: device.macAddress, layout };
}

// ---------- Peg thresholds ----------

/** How far a sensor must move from its starting value to count as a peg, when the owner hasn't set it. */
export const DEFAULT_PEG_THRESHOLD = 50;
/** Below this, ordinary sensor noise would count as pegs. */
export const MIN_PEG_THRESHOLD = 10;
export const MAX_PEG_THRESHOLD = 2000;

/** The board's thresholds; boards stored before these existed get the defaults. */
export const pegThresholdsOf = (device: { pegThresholds?: { right?: number; left?: number; rightUp?: boolean } | null }) => ({
  right: device.pegThresholds?.right ?? DEFAULT_PEG_THRESHOLD,
  left: device.pegThresholds?.left ?? DEFAULT_PEG_THRESHOLD,
  rightUp: device.pegThresholds?.rightUp ?? true,
});

/**
 * Saves the owner's thresholds and sends them to the board. An offline board gets them with the layout
 * sync it receives when it reconnects.
 */
export async function setPegThresholds(device: DeviceDoc, thresholds: { right: number; left: number; rightUp?: boolean }) {
  device.pegThresholds = {
    right: Math.round(thresholds.right),
    left: Math.round(thresholds.left),
    rightUp: thresholds.rightUp ?? pegThresholdsOf(device).rightUp,
  };
  await device.save();
  if (device.isOnline) publishToDevice(device.macAddress, { type: "set_peg_thresholds", ...pegThresholdsOf(device) });
  return device;
}

export const DEFAULT_PEG_PADDING = 100;
export const MIN_PEG_PADDING = 20;
export const MAX_PEG_PADDING = 600;

/** The board's padding: how far above the left value still counts as left. */
export const pegPaddingOf = (device: { pegPadding?: number | null }) => device.pegPadding ?? DEFAULT_PEG_PADDING;

/**
 * Saves the owner's padding and sends it to the board (`set_peg_padding`). An offline board gets it with the
 * layout sync it receives when it reconnects.
 */
export async function setPegPadding(device: DeviceDoc, padding: number) {
  device.pegPadding = Math.round(Math.min(MAX_PEG_PADDING, Math.max(MIN_PEG_PADDING, padding)));
  await device.save();
  if (device.isOnline) publishToDevice(device.macAddress, { type: "set_peg_padding", padding: device.pegPadding });
  return device;
}

export async function setSyncStatus(device: DeviceDoc, status: 'PENDING_SYNC' | 'SYNCED' | 'SYNC_FAILED') {
  device.syncStatus = status;
  if (status === 'PENDING_SYNC') device.syncRequestedAt = new Date();
  await device.save();
}

/**
 * Sends the board its full module list and hole layout (it replaces whatever the board had). Used when the
 * owner asks, and automatically whenever the board comes back online, so changes made while it was offline
 * reach it. Returns false if the broker is unreachable.
 */
export async function pushLayout(device: DeviceDoc) {
  const { macAddress, layout } = await getDeviceLayoutForSync(device);
  const sync = { type: "Sync_layout", macAddress, layout, pegThresholds: pegThresholdsOf(device), pegPadding: pegPaddingOf(device) };
  if (!publishToDevice(macAddress, sync, "command/sync")) return false;
  await setSyncStatus(device, "PENDING_SYNC");
  return true;
}

export async function updateSyncStatus(macAddress: string, status: 'SYNCED' | 'SYNC_FAILED') {
  return Device.findOneAndUpdate(
    { macAddress: normalizeDeviceId(macAddress) },
    { $set: { syncStatus: status } },
    { new: true }
  );
}
