import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type { BaseResponse } from "../masterDevice/msterDevice.types";
import { utf8 } from "./bytes";

/** `master`: the board. `slave`: a module. */
export type FlashTarget = "master" | "slave";

export type FirmwareReleaseInfo = {
  target: FlashTarget;
  version: string;
  notes: string;
  publishedAt: string | null;
  /** Has a full flash image, so it can be flashed over USB. */
  usb: boolean;
  /** Has an app image, so boards on an older version can update to it over the air. */
  ota: boolean;
};

export type FirmwareReleases = {
  /** Releases are set up on the server (FIRMWARE_REPO). */
  enabled: boolean;
  /** GitHub answered; false means the list is empty because it couldn't be checked. */
  checked: boolean;
  /** Newest first, for each target. */
  releases: FirmwareReleaseInfo[];
};

export const firmwareService = {
  listReleases: async () => {
    const { data } = await api.get<BaseResponse<FirmwareReleases>>(ENDPOINTS.FIRMWARE.RELEASES);
    if (!data.data) throw new Error("The server didn't send the firmware list.");
    return data.data;
  },

  /** A release's full flash image (`.merged.bin`, written at 0x0). `onProgress` gets 0..1. */
  downloadFlashImage: async (target: FlashTarget, version: string, onProgress?: (fraction: number) => void) => {
    const path = ENDPOINTS.FIRMWARE.FLASH_IMAGE.replace(":target", target).replace(":version", encodeURIComponent(version));
    try {
      const res = await api.get<ArrayBuffer>(path, {
        responseType: "arraybuffer",
        timeout: 180_000,
        headers: { Accept: "application/octet-stream" },
        onDownloadProgress: (e) => {
          if (e.total) onProgress?.(Math.min(1, e.loaded / e.total));
        },
      });
      return new Uint8Array(res.data);
    } catch (e: any) {
      // An error body arrives as bytes too: turn it back into JSON so the server's message can be shown.
      const body = e?.response?.data;
      if (body instanceof ArrayBuffer) {
        try {
          e.response.data = JSON.parse(utf8(new Uint8Array(body)));
        } catch {
          // not JSON: the status explains it
        }
      }
      throw e;
    }
  },
};
