import { EspUsbSerial, type UsbSerialDevice } from "../../modules/esp-usb-serial";
import { fromBase64, toBase64 } from "./bytes";
import { ROM_BAUD, type SerialTransport } from "./espLoader";

export type { UsbSerialDevice };

/** Espressif's USB vendor id: the chip's own USB port rather than a USB-to-serial chip on the board. */
export const ESPRESSIF_VID = 0x303a;

/** Flashing over USB works here: Android, on an app build that includes the USB module. */
export const usbFlashAvailable = () => EspUsbSerial != null;

export const listUsbDevices = async (): Promise<UsbSerialDevice[]> => (EspUsbSerial ? EspUsbSerial.listDevices() : []);

export const requestUsbPermission = (device: UsbSerialDevice) => EspUsbSerial!.requestPermission(device.id);

export const keepScreenOn = (on: boolean) => EspUsbSerial?.setKeepScreenOn(on).catch(() => {});

/** What the owner sees for a device: its name, and the kind of USB chip. */
export function usbDeviceLabel(device: UsbSerialDevice) {
  const kind =
    device.vendorId === ESPRESSIF_VID
      ? "ESP32 built-in USB"
      : /Cp21/i.test(device.driver)
        ? "CP210x USB-serial"
        : /Ch34/i.test(device.driver)
          ? "CH340 USB-serial"
          : /Ftdi/i.test(device.driver)
            ? "FTDI USB-serial"
            : /Prolific/i.test(device.driver)
              ? "PL2303 USB-serial"
              : "USB serial";
  return { name: device.name || "USB device", kind };
}

export type UsbPort = SerialTransport & { close(): Promise<void> };

/** Opens the device at the ROM bootloader's baud rate. Close it when done. */
export async function openUsbPort(device: UsbSerialDevice): Promise<UsbPort> {
  const usb = EspUsbSerial;
  if (!usb) throw new Error("Flashing over USB isn't available in this version of the app.");
  await usb.open(device.id, ROM_BAUD);
  return {
    nativeUsb: device.vendorId === ESPRESSIF_VID,
    write: (data) => usb.write(toBase64(data)),
    read: async (maxBytes, timeoutMs) => fromBase64(await usb.read(maxBytes, Math.max(1, Math.round(timeoutMs)))),
    setDtr: (on) => usb.setDtr(on),
    setRts: (on) => usb.setRts(on),
    setBaudRate: (baud) => usb.setBaudRate(baud),
    flushInput: () => usb.flushInput(),
    close: () => usb.close(),
  };
}
