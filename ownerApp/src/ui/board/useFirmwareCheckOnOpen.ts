import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useRouter, type Router } from "expo-router";

import { masterDeviceService } from "../../masterDevice/msterDevice.services";
import type { IBoardFirmware, IDevice } from "../../masterDevice/msterDevice.types";
import { showAlert } from "../app/appAlert";
import { getErrorMessage } from "../auth/error";

/**
 * Coming back to the app after this long counts as opening it again. Shorter trips away (answering a message) don't,
 * so the owner isn't asked again every time they switch apps.
 */
const REOPEN_AFTER_MS = 30 * 60 * 1000;
/** More boards than this with updates: the prompt names them but only offers buttons for the first few. */
const MAX_BOARD_BUTTONS = 3;

type Checked = { device: IDevice; firmware: IBoardFirmware };

const hasUpdate = (f: IBoardFirmware) => f.enabled && (f.master.updateAvailable || f.modules.some((m) => m.updateAvailable));

/** "board 1.0.0 → 1.2.0, 2 modules → 1.2.0" */
function describe({ firmware: f }: Checked) {
  const parts: string[] = [];
  if (f.master.updateAvailable) parts.push(`arena ${f.master.current} → ${f.master.latest}`);
  const modules = f.modules.filter((m) => m.updateAvailable);
  if (modules.length) parts.push(`${modules.length === 1 ? "1 peg board" : `${modules.length} peg boards`} → ${modules[0].latest}`);
  return parts.join(", ");
}

/**
 * Checks the owner's online boards (and their modules) for newer firmware and offers to install it; installing
 * happens on the board's page, which shows the progress. `manual`: the owner asked, so GitHub is asked again and the
 * answer is shown even when there's nothing to install.
 */
export async function checkFirmwareUpdates(router: Router, { manual = false }: { manual?: boolean } = {}) {
  let devices: IDevice[];
  try {
    devices = (await masterDeviceService.getAllDevices())?.data?.devices ?? [];
  } catch (e) {
    if (manual) showAlert("Couldn't check for updates", getErrorMessage(e));
    return;
  }
  const online = devices.filter((d) => d.isOnline);
  const results = await Promise.allSettled(
    online.map(async (device, i) => ({
      device,
      // One fresh look at GitHub is enough for all of them.
      firmware: (await masterDeviceService.getFirmware(device.macAddress, { refresh: manual && i === 0 }))?.data,
    }))
  );
  const checked = results.flatMap((r) => (r.status === "fulfilled" && r.value.firmware ? [r.value as Checked] : []));
  const outdated = checked.filter((c) => hasUpdate(c.firmware));

  if (!outdated.length) {
    if (!manual) return;
    if (!devices.length) return showAlert("No arenas yet", "Add an arena first; its firmware shows here once it's online.");
    const lines = checked.map(({ device, firmware: f }) => `${device.name}: ${f.master.current ?? "version unknown"}`);
    const offline = devices.length - online.length;
    const notSetUp = checked.some((c) => !c.firmware.enabled);
    const couldntCheck = checked.length < online.length || checked.some((c) => !c.firmware.checked);
    const latest = checked.find((c) => c.firmware.master.latest)?.firmware.master.latest;
    showAlert(
      notSetUp ? "Updates aren't set up" : couldntCheck ? "Couldn't check every arena" : "Everything's up to date",
      [
        notSetUp ? "The server has no firmware source set up (FIRMWARE_REPO and FIRMWARE_BASE_URL)." : null,
        latest ? `Latest firmware: ${latest}` : null,
        lines.length ? lines.join("\n") : null,
        offline ? `${offline === 1 ? "1 arena is" : `${offline} controllers are`} offline and wasn't checked.` : null,
        checked.some((c) => !c.firmware.master.current)
          ? "An arena showing \"version unknown\" runs firmware too old to update from the app: flash it over USB once."
          : null,
      ]
        .filter(Boolean)
        .join("\n\n")
    );
    return;
  }

  const open = ({ device }: Checked) =>
    router.push({ pathname: "/(app)/manage-device", params: { id: device.macAddress, name: device.name, status: "Online", update: "all" } });
  const single = outdated.length === 1;
  const notes = single ? outdated[0].firmware.master.notes || outdated[0].firmware.modules.find((m) => m.notes)?.notes : null;
  showAlert(
    single ? "Firmware update available" : "Firmware updates available",
    `${outdated.map((o) => `${o.device.name}: ${describe(o)}`).join("\n")}${
      notes ? `\n\n${notes}` : ""
    }\n\nIt takes a few minutes per controller or panel, and a running game is ended first (you'll be asked).`,
    [
      ...(single
        ? [{ text: "Update", onPress: () => open(outdated[0]) }]
        : outdated.slice(0, MAX_BOARD_BUTTONS).map((o) => ({ text: `Update ${o.device.name}`, onPress: () => open(o) }))),
      { text: "Later", style: "cancel" as const },
    ]
  );
}

/** When the app is opened (and when it's come back to after a while), offers any firmware updates. */
export function useFirmwareCheckOnOpen() {
  const router = useRouter();
  const checking = useRef(false);
  const leftAt = useRef<number | null>(null);

  useEffect(() => {
    const check = async () => {
      if (checking.current) return;
      checking.current = true;
      try {
        await checkFirmwareUpdates(router);
      } catch {
        // No network or the server's down: the board's page shows updates too, nothing to say here.
      } finally {
        checking.current = false;
      }
    };

    void check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") leftAt.current = Date.now();
      else if (state === "active" && leftAt.current != null) {
        const away = Date.now() - leftAt.current;
        leftAt.current = null;
        if (away >= REOPEN_AFTER_MS) void check();
      }
    });
    return () => sub.remove();
  }, [router]);
}
