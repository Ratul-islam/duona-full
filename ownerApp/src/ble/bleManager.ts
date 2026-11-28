import { BleManager } from "react-native-ble-plx";

// One manager for the whole app: a board connected through one instance isn't usable from another.
export const bleManager = new BleManager();

// The board's Nordic UART service (see backend/docs/mqtt.md, "Onboarding").
export const BOARD_SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
/** App → board writes. */
export const BOARD_WRITE_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
/** Board → app replies (notify): `AUTH:OK`, `AUTH:FAIL`, `SAVED`, `ERR:…`. Older firmware doesn't have it. */
export const BOARD_NOTIFY_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

export const isBoardService = (uuid: string) => uuid.toLowerCase() === BOARD_SERVICE_UUID;
