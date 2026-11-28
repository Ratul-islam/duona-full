import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import { forceParams, withGameCheck } from "./gameGuard";
import type {
  BaseResponse,
  FirmwareTarget,
  GetAllDevicesResponse,
  IBoardFirmware,
  IBoardQr,
  IDevice,
  IHolePosition,
  IModule,
  IPegThresholds,
  RegisterModuleRequest,
  SaveHolePositionsRequest,
  ToggleModuleStateRequest,
  TogglePairingRequest,
  TroubleshootType,
} from "./msterDevice.types";

/** Fills `:macAddress`, `:hardwareId` and `:index` in an endpoint template. */
function url(template: string, params: { macAddress: string; hardwareId?: string; index?: number }) {
  return template
    .replace(":macAddress", encodeURIComponent(params.macAddress))
    .replace(":hardwareId", encodeURIComponent(params.hardwareId ?? ""))
    .replace(":index", String(params.index ?? ""));
}

export const masterDeviceService = {
  // ==========================================
  // MASTER DEVICE CORE
  // ==========================================

  getAllDevices: async () => {
    const { data } = await api.get<GetAllDevicesResponse>(ENDPOINTS.MASTER_DEVICES.GET_ALL);
    return data;
  },

  getDevice: async (macAddress: string) => {
    const { data } = await api.get<BaseResponse<IDevice>>(url(ENDPOINTS.MASTER_DEVICES.DEVICE, { macAddress }));
    return data;
  },

  renameDevice: async (macAddress: string, name: string) => {
    const { data } = await api.put<BaseResponse<IDevice>>(url(ENDPOINTS.MASTER_DEVICES.DEVICE, { macAddress }), { name });
    return data;
  },

  /** The board's name, where it is ("" clears), and whether players can find it in the board search. */
  updateBoardInfo: async (
    macAddress: string,
    info: { name?: string; gym?: string; city?: string; country?: string; isListed?: boolean }
  ) => {
    const { data } = await api.put<BaseResponse<IDevice>>(url(ENDPOINTS.MASTER_DEVICES.DEVICE, { macAddress }), info);
    return data;
  },

  removeDevice: async (macAddress: string) => {
    const { data } = await api.delete<BaseResponse>(url(ENDPOINTS.MASTER_DEVICES.DEVICE, { macAddress }));
    return data;
  },

  togglePairingMode: async (macAddress: string, payload: TogglePairingRequest) => {
    const { data } = await api.post<BaseResponse>(url(ENDPOINTS.MASTER_DEVICES.TOGGLE_PAIRING, { macAddress }), payload);
    return data;
  },

  syncLayout: (macAddress: string) =>
    withGameCheck(async (force) => {
      const { data } = await api.post<BaseResponse>(url(ENDPOINTS.MASTER_DEVICES.LAYOUT_SYNC, { macAddress }), undefined, forceParams(force));
      return data;
    }),

  /** Saves how far a sensor must move up (right) / down (left) from empty to count as a peg. */
  /** How far above the left value still counts as left (sensor test), 20-600. */
  setPegPadding: async (macAddress: string, padding: number) => {
    const { data } = await api.put<BaseResponse<IDevice>>(url(ENDPOINTS.MASTER_DEVICES.PEG_PADDING, { macAddress }), { padding });
    return data;
  },

  setPegThresholds: async (macAddress: string, thresholds: IPegThresholds) => {
    const { data } = await api.put<BaseResponse<IDevice>>(url(ENDPOINTS.MASTER_DEVICES.PEG_THRESHOLDS, { macAddress }), thresholds);
    return data;
  },

  /** What the board and each module run, and whether a newer release is out. `refresh`: ask GitHub again now. */
  getFirmware: async (macAddress: string, { refresh = false }: { refresh?: boolean } = {}) => {
    const { data } = await api.get<BaseResponse<IBoardFirmware>>(url(ENDPOINTS.MASTER_DEVICES.FIRMWARE, { macAddress }), {
      params: refresh ? { refresh: "true" } : undefined,
    });
    return data;
  },

  /** Installs the newest firmware on the board or one module. Progress arrives on the socket as `ota_progress`. */
  updateFirmware: (macAddress: string, which: FirmwareTarget) =>
    withGameCheck(async (force) => {
      const { data } = await api.post<BaseResponse<{ version: string }>>(
        url(ENDPOINTS.MASTER_DEVICES.FIRMWARE_UPDATE, { macAddress }),
        which,
        forceParams(force)
      );
      return data;
    }),

  /** The QR code players scan to play on the board; `qr` is null until there's one to show. */
  getBoardQr: async (macAddress: string) => {
    const { data } = await api.get<BaseResponse<IBoardQr>>(url(ENDPOINTS.MASTER_DEVICES.QR, { macAddress }));
    return data;
  },

  /** Makes a new QR code for the board. Older codes, printed ones included, stop working. */
  newBoardQr: async (macAddress: string) => {
    const { data } = await api.post<BaseResponse<IBoardQr>>(url(ENDPOINTS.MASTER_DEVICES.QR, { macAddress }));
    return data;
  },

  // ==========================================
  // MODULE MANAGEMENT (INTERACTIVE)
  // ==========================================

  getDeviceModules: async (macAddress: string) => {
    const { data } = await api.get<BaseResponse<IModule[]>>(url(ENDPOINTS.MASTER_DEVICES.MODULES.GET_ALL, { macAddress }));
    return data;
  },

  /**
   * Blinks the module; also returns the index it would be registered under. `blink: false` only returns the index
   * (a blink lights every LED on the module, so it's only done when the owner asks for it).
   */
  identifyModule: (macAddress: string, hardwareId: string, { blink = true }: { blink?: boolean } = {}) =>
    withGameCheck(async (force) => {
      const config = forceParams(force);
      const { data } = await api.post<BaseResponse<{ suggestedIndex: number }>>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.IDENTIFY, { macAddress, hardwareId }),
        undefined,
        blink ? config : { params: { ...config?.params, blink: "false" } }
      );
      return data;
    }),

  registerModule: async (macAddress: string, payload: RegisterModuleRequest) => {
    const { data } = await api.post<BaseResponse<IModule>>(url(ENDPOINTS.MASTER_DEVICES.MODULES.REGISTER, { macAddress }), payload);
    return data;
  },

  toggleModuleState: (macAddress: string, hardwareId: string, payload: ToggleModuleStateRequest) =>
    withGameCheck(async (force) => {
      const { data } = await api.put<BaseResponse<IModule>>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.TOGGLE_STATE, { macAddress, hardwareId }),
        payload,
        forceParams(force)
      );
      return data;
    }),

  /** Detaches a module (and its hole map) from the board. */
  removeModule: (macAddress: string, hardwareId: string) =>
    withGameCheck(async (force) => {
      const { data } = await api.delete<BaseResponse>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.MODULE, { macAddress, hardwareId }),
        forceParams(force)
      );
      return data;
    }),

  // ==========================================
  // TROUBLESHOOTING
  // ==========================================

  /** Starts the board's self-test; the report arrives on the live socket as `self_test_result`. */
  troubleshootAll: (macAddress: string) =>
    withGameCheck(async (force) => {
      const { data } = await api.get<BaseResponse>(url(ENDPOINTS.MASTER_DEVICES.TROUBLESHOOT_ALL, { macAddress }), forceParams(force));
      return data;
    }),

  /**
   * `slaveIdx` is the module's number on the board (1-based). Stopping a test (`exit`) never asks. `ask: false`
   * (keeping a running test alive) fails instead of asking, so a prompt never pops up out of nowhere.
   */
  troubleshootModule: (
    macAddress: string,
    hardwareId: string,
    type: TroubleshootType,
    slaveIdx: number,
    { ask = true }: { ask?: boolean } = {}
  ) => {
    const send = async (force: boolean) => {
      const { data } = await api.post<BaseResponse>(
        url(ENDPOINTS.MASTER_DEVICES.TROUBLESHOOT_MODULE, { macAddress, hardwareId }),
        { type, slaveIdx },
        forceParams(force)
      );
      return data;
    };
    return type === "exit" || !ask ? send(false) : withGameCheck(send);
  },

  // ==========================================
  // HOLE MAPPING (VIRTUAL TO PHYSICAL)
  // ==========================================

  identifyHole: (macAddress: string, hardwareId: string, index: number) =>
    withGameCheck(async (force) => {
      const { data } = await api.post<BaseResponse>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.HOLES.IDENTIFY, { macAddress, hardwareId, index }),
        undefined,
        forceParams(force)
      );
      return data;
    }),

  /**
   * Lights one hole's LED and keeps it on until another is lit or the test is stopped (the board switches it
   * off by itself if the test is left idle for 90 s). `ask: false` fails instead of asking (see troubleshootModule).
   */
  lightHole: (macAddress: string, hardwareId: string, index: number, { ask = true }: { ask?: boolean } = {}) => {
    const send = async (force: boolean) => {
      const { data } = await api.post<BaseResponse>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.HOLES.LIGHT, { macAddress, hardwareId, index }),
        undefined,
        forceParams(force)
      );
      return data;
    };
    return ask ? withGameCheck(send) : send(false);
  },

  getHolePositions: async (macAddress: string, hardwareId: string) => {
    const { data } = await api.get<BaseResponse<IHolePosition[]>>(
      url(ENDPOINTS.MASTER_DEVICES.MODULES.HOLES.POSITIONS, { macAddress, hardwareId })
    );
    return data;
  },

  /**
   * Where each module sits on the board, moved and turned freely: every module's holes at their new positions,
   * saved together. Positions only (the same holes), so the board isn't disturbed, even mid-game.
   */
  saveArrangement: async (macAddress: string, modules: { hardwareId: string; holePositions: IHolePosition[] }[]) => {
    const { data } = await api.put<BaseResponse<IModule[]>>(url(ENDPOINTS.MASTER_DEVICES.MODULES.ARRANGEMENT, { macAddress }), { modules });
    return data;
  },

  saveHolePositions: (macAddress: string, hardwareId: string, payload: SaveHolePositionsRequest) =>
    withGameCheck(async (force) => {
      const { data } = await api.put<BaseResponse<IModule>>(
        url(ENDPOINTS.MASTER_DEVICES.MODULES.HOLES.POSITIONS, { macAddress, hardwareId }),
        payload,
        forceParams(force)
      );
      return data;
    }),
};
