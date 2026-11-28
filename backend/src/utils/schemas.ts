// JSON-schema fragments shared by the route definitions.

// Board ids (MAC addresses) end up inside MQTT topics, so `/`, `+`, `#` and spaces must never get through.
export const DEVICE_ID_PATTERN = "^[A-Za-z0-9:_-]{3,64}$";
export const deviceId = { type: "string", pattern: DEVICE_ID_PATTERN } as const;

export const objectId = { type: "string", pattern: "^[0-9a-fA-F]{24}$" } as const;

// Printable ASCII only; it is echoed into commands sent to the board.
export const hardwareId = { type: "string", minLength: 1, maxLength: 64, pattern: "^[\\x21-\\x7E]+$" } as const;

// A module's hole number is its sensor (and LED ring) number: 0-11 (firmware MAX_SENSORS).
export const holeIndex = { type: "integer", minimum: 0, maximum: 11 } as const;
// Boards count modules from 1; the firmware wants them from 0 (the controllers subtract one).
export const slaveIdx = { type: "integer", minimum: 1, maximum: 255 } as const;

export const pageQuery = {
  type: "object",
  properties: {
    page: { type: "integer", minimum: 1, maximum: 10000 },
    limit: { type: "integer", minimum: 1, maximum: 50 },
  },
} as const;

/** Uppercase, trimmed: the form board ids are stored and published in. */
export const normalizeDeviceId = (value: string) => value.trim().toUpperCase();
