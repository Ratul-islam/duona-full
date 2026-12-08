export const ENDPOINTS = {
  AUTH: {
    LOGIN: "/auth/owner/login",
    GOOGLE: "/auth/owner/google",
    EXISTS: "/auth/owner/exists",
    REGISTER: "/auth/owner/register",
    VERIFY_EMAIL: "/auth/owner/verify",
    FORGOT_PASSWORD: "/auth/owner/forgot-password",
    RESET_PASSWORD_VERIFY: "/auth/owner/reset-password/verify",
    RESET_PASSWORD_CONFIRM: "/auth/owner/reset-password/confirm",
    RESEND_OTP: "/auth/owner/resend-otp",
    REFRESH: "/auth/refresh",
    LOGOUT: "/auth/logout",
    LOGOUT_ALL: "/auth/logout-all",
    ME: "/auth/me",
    PASSWORD: "/auth/password",
    PASSWORD_CODE: "/auth/password/code",
    DELETE_ACCOUNT: "/auth/me/delete",
    DELETE_ACCOUNT_CODE: "/auth/me/delete/code",
    SESSIONS: "/auth/sessions",
  },

  // Players you make coaches: on your boards they stay connected between games.
  COACHES: {
    LIST: "/coach",
    SEARCH: "/coach/search",
    COACH: "/coach/:userId",
  },

  // The owner's live socket (board updates, module discovery, hardware test commands).
  LIVE: "/device/live",

  // Published firmware, and a release's full flash image for flashing a board or module over USB.
  FIRMWARE: {
    RELEASES: "/firmware/releases",
    FLASH_IMAGE: "/firmware/:target/:version/flash-image",
  },

  MASTER_DEVICES: {
    GET_ALL: "/device",
    DEVICE: "/device/:macAddress",
    TOGGLE_PAIRING: "/device/:macAddress/pairing",
    LAYOUT_SYNC: "/device/:macAddress/sync",
    // How far a sensor must move up (right hand) / down (left hand) to count as a peg.
    PEG_THRESHOLDS: "/device/:macAddress/peg-thresholds",
    PEG_PADDING: "/device/:macAddress/peg-padding",
    // Firmware: GET what the board and its modules run (and newer releases), POST .../update to install one.
    FIRMWARE: "/device/:macAddress/firmware",
    FIRMWARE_UPDATE: "/device/:macAddress/firmware/update",
    // GET shows the board's player QR code; POST replaces it with a new one.
    QR: "/device/:macAddress/qr",
    TROUBLESHOOT_ALL: "/device/:macAddress/troubleshoot",
    TROUBLESHOOT_MODULE: "/device/:macAddress/troubleshoot/:hardwareId",

    MODULES: {
      GET_ALL: "/device/:macAddress/modules",
      REGISTER: "/device/:macAddress/modules",
      IDENTIFY: "/device/:macAddress/modules/:hardwareId/identify",
      TOGGLE_STATE: "/device/:macAddress/modules/:hardwareId/state",
      MODULE: "/device/:macAddress/modules/:hardwareId",
      ARRANGEMENT: "/device/:macAddress/modules/arrangement",

      HOLES: {
        IDENTIFY: "/device/:macAddress/modules/:hardwareId/holes/:index/identify",
        LIGHT: "/device/:macAddress/modules/:hardwareId/holes/:index/light",
        POSITIONS: "/device/:macAddress/modules/:hardwareId/holes/positions",
      },
    },
  },
};
