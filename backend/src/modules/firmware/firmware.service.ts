import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";

// Firmware comes from a GitHub repo (env.FIRMWARE_REPO), in two parts:
//
//  - Releases, tagged `v1.2.0`, each with the files from Arduino's "Export Compiled Binary" for both sketches. A file's
//    name says what it's for: "master" or "slave" (the board or a module), and "merged" or not:
//      `esp_now_master.ino.bin`         the board's app image, installed over the air
//      `esp_now_master.ino.merged.bin`  the board's whole flash (bootloader, partition table, app), written over USB
//      `esp_now_slave.ino.bin` / `esp_now_slave.ino.merged.bin`  the same for a module
//    (Older releases tagged `master-v1.2.0` / `slave-v1.2.0`, one target each, still work.)
//
//  - `version.json` on the default branch: which version is the latest, i.e. what boards and modules are offered over
//    the air. Publishing a release doesn't roll it out until version.json names it. Its URLs point at the two OTA
//    files; each one's USB image is taken to be the `.ino.merged.bin` beside it. So the latest version works from
//    version.json alone, even when GitHub's API can't be used (it allows 60 requests an hour without GITHUB_TOKEN).
//    Without a version.json, the newest release is the latest.
//
// Boards never talk to GitHub: they download from this server (see firmware.routes) through a signed link, and check
// the file against the SHA-256 sent with the command. The owner app downloads USB images from this server too.

export type FirmwareTarget = "master" | "slave";
/** `app`: what an OTA update installs. `merged`: the full flash image a USB flash writes. */
export type ImageKind = "app" | "merged";

/**
 * `apiUrl`: the GitHub API's link to a release asset (for a private repo); null for a file only version.json names.
 * `guessed`: not named anywhere, just where Arduino's export would put it (the .merged.bin beside a .bin).
 */
type Asset = { url: string; apiUrl: string | null; size: number; guessed?: boolean };

export type FirmwareRelease = {
  target: FirmwareTarget;
  version: string;
  tag: string;
  notes: string;
  publishedAt: string | null;
  /** The app image; null when the release only has a USB image. */
  app: Asset | null;
  /** The full flash image; null when the release only has an app image. */
  merged: Asset | null;
};

/** What version.json says: the latest version, and any files it names for it. */
type Manifest = { version: string; notes: string; files: Record<FirmwareTarget, Partial<Record<ImageKind, Asset>>> };

type Binary = { data: Buffer; sha256: string; size: number };

/** `v1.2.0` (both targets in one release), or the older `master-v1.2.0` / `slave-v1.2.0`. */
const TAG = /^(?:(master|slave)-)?v(\d+\.\d+\.\d+)$/;
const MANIFEST_PATH = "version.json";
const RELEASES_TTL_MS = 10 * 60 * 1000;
/** After a failed look at the releases (only version.json, or an older list, to go on): try again this soon. */
const RETRY_TTL_MS = 60 * 1000;
/** Bigger than any app partition an ESP32 board can have; anything larger isn't app firmware. */
const MAX_APP_BYTES = 8 * 1024 * 1024;
/** The largest flash an ESP32 module carries. */
const MAX_MERGED_BYTES = 16 * 1024 * 1024;
const MAX_CACHED_BINARIES = 4;
/** How long the download link in an `ota_update` command works. The board opens it as soon as it gets the command. */
const DOWNLOAD_LINK_TTL_S = 15 * 60;

/** A version a board can report: "1.2.0" (anything else, e.g. older firmware with no version, is "unknown"). */
export const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/** Releases can be listed (and flashed over USB). */
export const releasesConfigured = () => !!env.FIRMWARE_REPO;
/** Boards can also update over the air: they need to know where to download from. */
export const otaConfigured = () => releasesConfigured() && !!env.FIRMWARE_BASE_URL;

/** A version as firmware reports it ("1.2.0", " v1.2.0 "), or null if it isn't one. */
export function normalizeVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().replace(/^v/i, "");
  return VERSION_PATTERN.test(v) ? v : null;
}

/** -1 / 0 / 1 like a sort comparator. Both must match VERSION_PATTERN. */
export function compareVersions(a: string, b: string) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** True when `latest` is newer than what the board runs. An unknown version is never offered an update. */
export const updateAvailable = (current: string | undefined | null, latest: FirmwareRelease | null) =>
  !!latest && !!current && VERSION_PATTERN.test(current) && compareVersions(latest.version, current) > 0;

/**
 * `latest` can be installed over the air: it's newer, or what the board runs is unknown (it never reported a
 * version). Firmware too old for over-the-air updates just ignores the command; the owner app then says to use USB.
 */
export const canInstall = (current: string | undefined | null, latest: FirmwareRelease | null) =>
  !!latest && (!current || !VERSION_PATTERN.test(current) || compareVersions(latest.version, current) > 0);

/**
 * `fromApi`: the release list GitHub last sent (null if it never has). `releases`: that plus what version.json adds.
 * `current`: the release list was read just now, not an older one (or none) because GitHub couldn't be reached.
 */
type Catalogue = { fromApi: FirmwareRelease[] | null; manifest: Manifest | null; releases: FirmwareRelease[]; current: boolean };

let cache: { at: number; ttl: number; catalogue: Catalogue } | null = null;
/** GitHub's API said "rate limited" until then: don't ask before. */
let rateLimitedUntil = 0;
let inFlight: Promise<Catalogue> | null = null;

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "duonamic-backend" };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  return headers;
}

/** What a firmware file is, from its name. Null for the other files Export Compiled Binary makes (bootloader…). */
function classify(name: string, target: FirmwareTarget | null): { target: FirmwareTarget; kind: ImageKind } | null {
  const lower = name.toLowerCase();
  if (!lower.endsWith(".bin") || /bootloader|partitions|boot_app0/.test(lower)) return null;
  const t = target ?? (/master/.test(lower) ? "master" : /slave/.test(lower) ? "slave" : null);
  return t ? { target: t, kind: /merged/.test(lower) ? "merged" : "app" } : null;
}

const apiAvailable = () => Date.now() >= rateLimitedUntil;

/** Notes a "rate limited" answer from GitHub's API, so it isn't asked again until the limit resets. */
function noteRateLimit(res: Response) {
  if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
    // Without a token GitHub allows 60 API requests an hour per IP address.
    rateLimitedUntil = (Number(res.headers.get("x-ratelimit-reset")) || Date.now() / 1000 + 600) * 1000;
    console.warn(
      `[firmware] GitHub's API rate limit is used up until ${new Date(rateLimitedUntil).toLocaleTimeString()}.` +
        (env.GITHUB_TOKEN ? "" : " Set GITHUB_TOKEN in .env to raise it (60 → 5000 requests an hour).")
    );
  }
}

async function fetchReleases(): Promise<FirmwareRelease[]> {
  if (!apiAvailable()) throw new Error("GitHub releases: rate limited");
  const res = await fetch(`https://api.github.com/repos/${env.FIRMWARE_REPO}/releases?per_page=50`, { headers: githubHeaders() });
  noteRateLimit(res);
  if (!res.ok) throw new Error(`GitHub releases: HTTP ${res.status}`);
  const list = (await res.json()) as any[];
  const releases: FirmwareRelease[] = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (r?.draft || r?.prerelease) continue;
    const m = TAG.exec(String(r?.tag_name ?? ""));
    if (!m) continue;
    const files: Record<FirmwareTarget, Partial<Record<ImageKind, Asset>>> = { master: {}, slave: {} };
    for (const a of Array.isArray(r.assets) ? r.assets : []) {
      const what = typeof a?.name === "string" ? classify(a.name, (m[1] as FirmwareTarget | undefined) ?? null) : null;
      if (!what || files[what.target][what.kind]) continue;
      files[what.target][what.kind] = { url: a.browser_download_url, apiUrl: a.url ?? null, size: Number(a.size) || 0 };
    }
    for (const target of ["master", "slave"] as const) {
      const { app, merged } = files[target];
      if (!app && !merged) continue;
      releases.push({
        target,
        version: m[2],
        tag: r.tag_name,
        notes: typeof r.body === "string" ? r.body.slice(0, 2000) : "",
        publishedAt: r.published_at ?? null,
        app: app ?? null,
        merged: merged ?? null,
      });
    }
  }
  return releases;
}

/**
 * Reads version.json. Lenient about its shape, since it's written by hand: the files can be listed under any keys
 * (even the same key twice, which JSON.parse would collapse), as long as each file's name says what it is (see
 * `classify`), or they're grouped under "master" / "slave":
 *   { "version": "1.2.0", "notes": "…", "master": { "ota": "…master.ino.bin", "usb": "…master.ino.merged.bin" }, "slave": {…} }
 */
export function parseManifest(text: string): Manifest | null {
  let doc: any;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const version = typeof doc?.version === "string" ? doc.version.trim().replace(/^v/, "") : "";
  if (!VERSION_PATTERN.test(version)) return null;
  const files: Manifest["files"] = { master: {}, slave: {} };
  const add = (url: string, target: FirmwareTarget | null) => {
    if (!/^https:\/\//.test(url)) return;
    const what = classify(new URL(url).pathname.split("/").pop() ?? "", target);
    if (what && !files[what.target][what.kind]) files[what.target][what.kind] = { url, apiUrl: null, size: 0 };
  };
  const urls = (text: string) => [...text.matchAll(/"(https:\/\/[^"\s]+?\.bin)"/g)].map((m) => m[1]);
  // Grouped by target first, then every other URL in the file by its name.
  for (const target of ["master", "slave"] as const) {
    if (doc?.[target] != null) for (const url of urls(JSON.stringify(doc[target]))) add(url, target);
  }
  for (const url of urls(text)) add(url, null);
  // The USB image Arduino's export writes beside each app image, if version.json doesn't name it.
  for (const target of ["master", "slave"] as const) {
    const app = files[target].app;
    if (app && !files[target].merged && /\.ino\.bin$/i.test(app.url)) {
      files[target].merged = { url: app.url.replace(/\.ino\.bin$/i, ".ino.merged.bin"), apiUrl: null, size: 0, guessed: true };
    }
  }
  return { version, notes: typeof doc?.notes === "string" ? doc.notes.slice(0, 2000) : "", files };
}

/**
 * version.json from the repo's default branch; null when there's none. Through the API, which has the file as just
 * pushed (and works for a private repo); the raw file is the fallback while the API is rate limited, but it's behind a
 * CDN that can keep serving the old version for up to 5 minutes after a push.
 */
async function fetchManifest(): Promise<Manifest | null> {
  if (apiAvailable()) {
    const res = await fetch(`https://api.github.com/repos/${env.FIRMWARE_REPO}/contents/${MANIFEST_PATH}`, {
      headers: { ...githubHeaders(), Accept: "application/vnd.github.raw" },
    }).catch(() => null);
    if (res) noteRateLimit(res);
    if (res?.status === 404) return null;
    if (res?.ok) return parseManifest(await res.text());
  }
  // A private repo has no public raw file.
  if (env.GITHUB_TOKEN) throw new Error("version.json: GitHub's API can't be reached");
  const res = await fetch(`https://raw.githubusercontent.com/${env.FIRMWARE_REPO}/HEAD/${MANIFEST_PATH}`, {
    headers: { "User-Agent": "duonamic-backend" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`version.json: HTTP ${res.status}`);
  return parseManifest(await res.text());
}

/** The releases, with the version version.json names filled in from it (files the release lacks, or the whole entry). */
function merge(releases: FirmwareRelease[], manifest: Manifest | null): FirmwareRelease[] {
  if (!manifest) return releases;
  const out = [...releases];
  for (const target of ["master", "slave"] as const) {
    const named = manifest.files[target];
    const i = out.findIndex((r) => r.target === target && r.version === manifest.version);
    if (i >= 0) {
      const r = out[i];
      out[i] = { ...r, app: r.app ?? named.app ?? null, merged: r.merged ?? named.merged ?? null, notes: r.notes || manifest.notes };
    } else if (named.app || named.merged) {
      out.push({
        target,
        version: manifest.version,
        tag: `v${manifest.version}`,
        notes: manifest.notes,
        publishedAt: null,
        app: named.app ?? null,
        merged: named.merged ?? null,
      });
    }
  }
  return out;
}

/** The file names releases use for each target: from version.json's links, else Arduino's export names. */
function assetNames(manifest: Manifest | null): Record<FirmwareTarget, Record<ImageKind, string>> {
  const nameOf = (a?: Asset) => (a ? decodeURIComponent(new URL(a.url).pathname.split("/").pop() ?? "") : "");
  const names = (target: FirmwareTarget) => {
    const app = nameOf(manifest?.files[target].app) || `esp_now_${target}.ino.bin`;
    const merged = nameOf(manifest?.files[target].merged) || app.replace(/\.ino\.bin$/i, ".ino.merged.bin");
    return { app, merged };
  };
  return { master: names("master"), slave: names("slave") };
}

/**
 * The releases from the repo's public Atom feed (github.com/<repo>/releases.atom), for when GitHub's API can't be
 * used: without GITHUB_TOKEN it allows only 60 requests an hour per IP address, shared with everything else on that
 * network, and the feed isn't counted against it. The feed has each release's tag and date but not its files, so the
 * files are taken to have the names `names` gives (the ones every release uses); one that's missing fails when
 * downloaded, as a `guessed` file does. The feed lists the latest 10 releases.
 */
export function parseReleaseFeed(xml: string, repo: string, names: Record<FirmwareTarget, Record<ImageKind, string>>): FirmwareRelease[] {
  const out: FirmwareRelease[] = [];
  for (const entry of xml.split(/<entry>/).slice(1)) {
    const link = /\/releases\/tag\/([^"<\s]+)/.exec(entry)?.[1];
    if (!link) continue;
    const tag = decodeURIComponent(link);
    const m = TAG.exec(tag);
    if (!m) continue;
    const updated = /<updated>([^<]+)<\/updated>/.exec(entry)?.[1] ?? null;
    const file = (name: string): Asset => ({
      url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      apiUrl: null,
      size: 0,
      guessed: true,
    });
    const targets: FirmwareTarget[] = m[1] ? [m[1] as FirmwareTarget] : ["master", "slave"];
    for (const target of targets) {
      out.push({
        target,
        version: m[2],
        tag,
        notes: "",
        publishedAt: updated,
        app: file(names[target].app),
        merged: file(names[target].merged),
      });
    }
  }
  return out;
}

async function fetchReleaseFeed(manifest: Manifest | null): Promise<FirmwareRelease[]> {
  const res = await fetch(`https://github.com/${env.FIRMWARE_REPO}/releases.atom`, { headers: { "User-Agent": "duonamic-backend" } });
  if (!res.ok) throw new Error(`GitHub release feed: HTTP ${res.status}`);
  return parseReleaseFeed(await res.text(), env.FIRMWARE_REPO!, assetNames(manifest));
}

async function fetchCatalogue(): Promise<Catalogue> {
  const [releases, manifest] = await Promise.allSettled([fetchReleases(), fetchManifest()]);
  const m = manifest.status === "fulfilled" ? manifest.value : (cache?.catalogue.manifest ?? null);
  let list = releases.status === "fulfilled" ? releases.value : null;
  // The API couldn't be used (usually its hourly limit): a public repo's releases are also in its feed. A private
  // repo has no public feed; it needs GITHUB_TOKEN, and then the API works.
  if (!list && !env.GITHUB_TOKEN) {
    list = await fetchReleaseFeed(m).catch((err) => {
      console.warn(`[firmware] ${err instanceof Error ? err.message : err}`);
      return null;
    });
  }
  const current = list !== null;
  // What failed this time keeps its last good answer.
  const fromApi = list ?? cache?.catalogue.fromApi ?? null;
  // Nothing at all to go on: GitHub can't be reached.
  if (!fromApi && !m) throw releases.status === "rejected" ? releases.reason : new Error("GitHub: no releases");
  return { fromApi, manifest: m, releases: merge(fromApi ?? [], m), current };
}

/** Releases and version.json, cached for a few minutes. A failed refresh keeps serving the last good ones. */
async function catalogue(): Promise<Catalogue> {
  if (!releasesConfigured()) return { fromApi: [], manifest: null, releases: [], current: true };
  if (cache && Date.now() - cache.at < cache.ttl) return cache.catalogue;
  inFlight ??= fetchCatalogue()
    .then((c) => {
      cache = { at: Date.now(), ttl: c.current ? RELEASES_TTL_MS : RETRY_TTL_MS, catalogue: c };
      return c;
    })
    .catch((err) => {
      if (cache) return cache.catalogue;
      throw err;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

const releases = async () => (await catalogue()).releases;

/** A "check now" from the owner: the next look reads GitHub again, unless it just did. Keeps what it had meanwhile. */
const RECHECK_MIN_AGE_MS = 15 * 1000;
export function recheckSoon() {
  if (cache && Date.now() - cache.at > RECHECK_MIN_AGE_MS) cache = { ...cache, ttl: 0 };
}

/** When GitHub was last read (ms since epoch), or null if it hasn't been yet. */
export const lastCheckedAt = () => cache?.at ?? null;

/**
 * Every published release, newest version first (for each target). `complete` is false when GitHub's release list
 * couldn't be read (and never has been since the server started): then it's only what version.json names.
 */
export async function listReleases(): Promise<{ releases: FirmwareRelease[]; complete: boolean }> {
  const c = await catalogue();
  return {
    releases: [...c.releases].sort((a, b) => a.target.localeCompare(b.target) || compareVersions(b.version, a.version)),
    complete: c.fromApi !== null,
  };
}

/**
 * The firmware a target is offered over the air, or null if there's none (or releases aren't set up): the version
 * version.json names, or without one (or one with no app image for this target), the newest release.
 */
export async function latestFirmware(target: FirmwareTarget): Promise<FirmwareRelease | null> {
  const { releases: list, manifest } = await catalogue();
  const ota = list.filter((r) => r.target === target && r.app);
  const named = manifest && ota.find((r) => r.version === manifest.version);
  if (named) return named;
  return ota.reduce<FirmwareRelease | null>((best, r) => (!best || compareVersions(r.version, best.version) > 0 ? r : best), null);
}

export async function findRelease(target: FirmwareTarget, version: string) {
  return (await releases()).find((r) => r.target === target && r.version === version) ?? null;
}

// ---------- The files ----------

const u16 = (b: Buffer, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Buffer, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

const PARTITION_TABLE_AT = 0x8000;
const PARTITION_MAGIC = 0x50aa;
const IMAGE_MAGIC = 0xe9;

/**
 * Checks a merged image really is a whole flash (bootloader at 0x0 or 0x1000, a partition table at 0x8000, an app
 * image where the table puts the first app), and drops the empty flash Arduino pads it with to the flash size: a USB
 * flash erases what it writes, so writing that padding only takes time.
 */
function checkMergedImage(data: Buffer): Buffer {
  const bad = (why: string) => new Error(`Flash image: ${why}`);
  if (data.length < PARTITION_TABLE_AT + 32) throw bad("too small");
  if (data[0] !== IMAGE_MAGIC && data[0x1000] !== IMAGE_MAGIC) throw bad("no bootloader at 0x0 or 0x1000");
  if (u16(data, PARTITION_TABLE_AT) !== PARTITION_MAGIC) throw bad("no partition table at 0x8000");
  let appAt = -1;
  for (let at = PARTITION_TABLE_AT; at + 32 <= PARTITION_TABLE_AT + 0xc00 && u16(data, at) === PARTITION_MAGIC; at += 32) {
    if (data[at + 2] === 0x00) {
      appAt = u32(data, at + 4);
      break;
    }
  }
  if (appAt < 0 || appAt >= data.length || data[appAt] !== IMAGE_MAGIC) throw bad("no app image where the partition table puts it");
  let end = data.length;
  while (end > appAt + 1 && data[end - 1] === 0xff) end--;
  return data.subarray(0, end);
}

const binaries = new Map<string, Promise<Binary>>();

async function download(asset: Asset, kind: ImageKind): Promise<Binary> {
  // With a token, through the API (private repos need it; GitHub then redirects to the file, and fetch drops
  // the Authorization header on that cross-site redirect). Without one, the public link.
  const res =
    env.GITHUB_TOKEN && asset.apiUrl
      ? await fetch(asset.apiUrl, { headers: { ...githubHeaders(), Accept: "application/octet-stream" }, redirect: "follow" })
      : await fetch(asset.url, { headers: { "User-Agent": "duonamic-backend" }, redirect: "follow" });
  if (res.status === 404 && asset.guessed) throw new Error("Firmware download: no such file");
  if (!res.ok) throw new Error(`Firmware download: HTTP ${res.status}`);
  let data: Buffer = Buffer.from(await res.arrayBuffer());
  const max = kind === "app" ? MAX_APP_BYTES : MAX_MERGED_BYTES;
  if (data.length === 0 || data.length > max) throw new Error(`Firmware download: bad size ${data.length}`);
  if (kind === "app") {
    // Every ESP32 app image starts with this magic byte; anything else would be rejected by the board anyway.
    if (data[0] !== IMAGE_MAGIC) throw new Error("Firmware download: not an ESP32 app image (.bin from Export Compiled Binary)");
  } else {
    data = checkMergedImage(data);
  }
  return { data, sha256: crypto.createHash("sha256").update(data).digest("hex"), size: data.length };
}

/** One of the release's files and its SHA-256, downloaded from GitHub once and kept in memory. */
export async function firmwareBinary(release: FirmwareRelease, kind: ImageKind = "app"): Promise<Binary> {
  const asset = release[kind];
  if (!asset) {
    throw new AppError(
      kind === "app" ? "This release has no firmware for over-the-air updates." : "This release has no image for flashing over USB.",
      404,
      "FIRMWARE_NOT_FOUND"
    );
  }
  const key = `${release.tag}:${release.target}:${kind}`;
  let entry = binaries.get(key);
  if (!entry) {
    entry = download(asset, kind);
    binaries.set(key, entry);
    entry.catch(() => binaries.delete(key));
    while (binaries.size > MAX_CACHED_BINARIES) binaries.delete(binaries.keys().next().value!);
  }
  try {
    return await entry;
  } catch (err) {
    if (err instanceof Error && err.message === "Firmware download: no such file") {
      const what = release.target === "master" ? "board" : "module";
      throw new AppError(
        kind === "merged"
          ? `${release.tag} has no .merged.bin for the ${what}, so it can't be flashed over USB. Attach the <sketch>.ino.merged.bin from Export Compiled Binary.`
          : `${release.tag} has no .bin for the ${what}, so it can't be installed over the air. Attach the <sketch>.ino.bin from Export Compiled Binary.`,
        404,
        "FIRMWARE_NOT_FOUND"
      );
    }
    if (err instanceof Error && err.message.startsWith("Flash image:")) {
      throw new AppError(
        `The ${release.target} .merged.bin in ${release.tag} isn't a full flash image. Attach the <sketch>.ino.merged.bin from Export Compiled Binary.`,
        502,
        "FIRMWARE_BAD_IMAGE"
      );
    }
    throw new AppError("Couldn't download the update from GitHub. Please try again shortly.", 502, "FIRMWARE_DOWNLOAD_FAILED");
  }
}

/**
 * Whether a build carries its release's version. Both sketches compile `FW_VERSION` in as text (the board sends it
 * as `fw`, a module as `VER:<version>`), so a build for 1.0.4 contains "1.0.4". One that doesn't was built without
 * bumping FW_VERSION (or the release has the wrong file): installed, the board would restart and still report its
 * old version, so the owner would see the update "fail" with no reason.
 */
export function buildHasVersion(data: Buffer, version: string) {
  return data.includes(Buffer.from(version, "latin1"));
}

// ---------- Board download links ----------

// The download route is public (a board has no account), but the firmware has the broker's credentials compiled
// in, so only links the backend handed out in an `ota_update` command work, and only for a while.
const linkKey = Buffer.from(crypto.hkdfSync("sha256", env.JWT_ACCESS_SECRET, "", "duonamic:firmware-link:v1", 32));

const linkSignature = (target: FirmwareTarget, version: string, exp: number) =>
  crypto.createHmac("sha256", linkKey).update(`${target}/${version}/${exp}`).digest("base64url");

/** Where a board downloads a release's app image from (this server; see firmware.routes). */
export function firmwareUrl(release: FirmwareRelease, now = Date.now()) {
  const exp = Math.floor(now / 1000) + DOWNLOAD_LINK_TTL_S;
  const sig = linkSignature(release.target, release.version, exp);
  return `${env.FIRMWARE_BASE_URL}/api/v1/firmware/${release.target}/${release.version}.bin?exp=${exp}&sig=${sig}`;
}

/** True for a link from firmwareUrl that hasn't expired. */
export function checkDownloadLink(target: FirmwareTarget, version: string, exp: unknown, sig: unknown) {
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires < Date.now() / 1000 || typeof sig !== "string") return false;
  const expected = Buffer.from(linkSignature(target, version, expires));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
