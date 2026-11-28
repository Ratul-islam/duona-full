import { requireOptionalNativeModule } from "expo";

/** A USB serial device plugged into the phone (a board's USB-to-serial chip, or an ESP32's own USB port). */
export type UsbSerialDevice = {
  id: number;
  vendorId: number;
  productId: number;
  name: string;
  manufacturer: string | null;
  /** The driver class picked for it, e.g. "Cp21xxSerialDriver", "Ch34xSerialDriver", "CdcAcmSerialDriver". */
  driver: string;
  hasPermission: boolean;
};

type EspUsbSerialNative = {
  listDevices(): Promise<UsbSerialDevice[]>;
  /** Shows Android's "allow access to this USB device?" prompt (once per device per plug-in). */
  requestPermission(deviceId: number): Promise<boolean>;
  open(deviceId: number, baudRate: number): Promise<void>;
  close(): Promise<void>;
  setBaudRate(baudRate: number): Promise<void>;
  setDtr(on: boolean): Promise<void>;
  setRts(on: boolean): Promise<void>;
  /** Base64 bytes. */
  write(base64: string): Promise<void>;
  /** Base64 of up to `maxBytes` received bytes; "" if nothing arrived within `timeoutMs`. */
  read(maxBytes: number, timeoutMs: number): Promise<string>;
  flushInput(): Promise<void>;
  setKeepScreenOn(on: boolean): Promise<void>;
};

/**
 * The native USB serial module, or null where it isn't available: on iOS (apps can't talk to USB serial devices
 * there), on the web, and in an app build made before the module was added.
 */
export const EspUsbSerial = requireOptionalNativeModule<EspUsbSerialNative>("EspUsbSerial");
