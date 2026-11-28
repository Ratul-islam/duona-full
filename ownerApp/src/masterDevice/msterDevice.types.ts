// Core Entities
export interface IHolePosition {
  index: number;
  x: number;
  y: number;
}

export interface IModule {
  _id: string;
  hardwareId: string;
  moduleType: string;
  index: number;
  isActive: boolean;
  holePositions: IHolePosition[];
  /** Whether the module answers its board (the board reports it). Missing: board firmware too old to report it. */
  isOnline?: boolean;
  lastSeenAt?: string;
}

/** A module's link to its board, as the dashboard and the board's `module_status` updates carry it. */
export interface IModuleStatus {
  hardwareId: string;
  index: number;
  isActive: boolean;
  /** null: the board hasn't reported it (older board firmware). */
  isOnline: boolean | null;
  lastSeenAt?: string | null;
}

/**
 * How far a sensor's reading must move from empty to count as a peg, per hand. `rightUp`: a right-hand stick
 * moves the reading up and a left-hand one down (false: the reverse). Missing = true.
 */
export interface IPegThresholds {
  right: number;
  left: number;
  rightUp?: boolean;
}

/** The board's thresholds until the owner sets them. The backend and the board firmware use the same values. */
export const DEFAULT_PEG_THRESHOLD = 50;
export const MIN_PEG_THRESHOLD = 10;
export const MAX_PEG_THRESHOLD = 2000;

/** One board or module's firmware: what it runs (null = firmware too old to report it) and the newest release. */
export interface IFirmwareInfo {
  current: string | null;
  latest: string | null;
  notes: string | null;
  updateAvailable: boolean;
  /** `latest` can be installed over the air: newer, or the version is unknown (worth a try). Older servers leave it out. */
  installable?: boolean;
}

export interface IBoardFirmware {
  /** False when the server isn't set up for updates. */
  enabled: boolean;
  /** False when GitHub couldn't be reached, so `latest` is unknown. */
  checked: boolean;
  /** When the server last read the releases from GitHub (ms since epoch); null if it hasn't yet. */
  checkedAt?: number | null;
  master: IFirmwareInfo;
  modules: (IFirmwareInfo & { hardwareId: string; index: number })[];
}

export type FirmwareTarget = { target: "master" } | { target: "module"; hardwareId: string };

/** A running update, from the board's `ota_progress` reports. */
export type OtaState = "downloading" | "sending" | "installing" | "done" | "failed";

export interface IDevice {
  _id: string;
  name: string;
  macAddress: string;
  admin: string;
  isOnline: boolean;
  lastSeenAt?: string;
  isPairingMode: boolean;
  syncStatus: "NOT_CONFIGURED" | "PENDING_SYNC" | "SYNCED" | "SYNC_FAILED" | string;
  /** Active holes across the board's modules. */
  holeCount: number;
  /** Missing on boards stored before thresholds existed; those use DEFAULT_PEG_THRESHOLD. */
  pegThresholds?: IPegThresholds;
  /** The firmware version the board reports; null for firmware too old to report one. */
  firmwareVersion?: string | null;
  /** Where the board is (shown to players searching for boards to make routes for); "" when not set. */
  gym?: string;
  city?: string;
  country?: string;
  /** Players can find it in the board search (default true). */
  isListed?: boolean;
  /** Its modules and whether each answers (the board list only). */
  modules?: IModuleStatus[];
  createdAt: string;
  updatedAt: string;
}

// Responses: the backend wraps every payload as { status, message, data }.
export interface BaseResponse<T = any> {
  status: "success" | "error";
  message?: string;
  code?: string;
  data?: T;
}

export const isSuccess = (response: BaseResponse | undefined | null) => response?.status === "success";

/** The QR code players scan to play on a board: the exact string to encode, or null when there's none to show yet. */
export interface IBoardQr {
  deviceId: string;
  qr: string | null;
}

export interface GetAllDevicesResponse extends BaseResponse {
  data: {
    count: number;
    devices: IDevice[];
  };
}

// Requests Payload Types
export interface TogglePairingRequest {
  enable: boolean;
}

export interface RegisterModuleRequest {
  hardwareId: string;
  moduleType: string;
}

export interface ToggleModuleStateRequest {
  isActive: boolean;
}

export interface SaveHolePositionsRequest {
  holePositions: IHolePosition[];
  slaveIdx?: number;
}

export type TroubleshootType = "led" | "sensor" | "exit";
