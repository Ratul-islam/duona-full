export const ENDPOINTS = {
  AUTH: {
    LOGIN: "/auth/user/login",
    GOOGLE: "/auth/user/google",
    REFRESH: "/auth/refresh",
    LOGOUT: "/auth/logout",
    LOGOUT_ALL: "/auth/logout-all",
    ME: "/auth/me",
    PASSWORD: "/auth/password",
    PASSWORD_CODE: "/auth/password/code",
    DELETE_ACCOUNT: "/auth/me/delete",
    DELETE_ACCOUNT_CODE: "/auth/me/delete/code",
    SESSIONS: "/auth/sessions",
    EXISTS:"/auth/user/exists",
    REGISTER: "/auth/user/register",
    VERIFY_EMAIL: "/auth/user/verify",
    FORGOT_PASSWORD: "/auth/user/forgot-password",
    RESET_PASSWORD_VERIFY: "/auth/user/reset-password/verify",
    RESET_PASSWORD_CONFIRM: "/auth/user/reset-password/confirm",
    RESEND_OTP: "/auth/user/resend-otp",

  },
  PATH:{
    NEW: "/path",
    UPDATE: "/path",
    PATHDETAILS: "/path",
    DELETE: "/path",
    ALLPATH: "/path",
    SAVEPATH: "/path/saved",
    DELETESAVEPATH: "/path/saved",
    GETSAVEPATH: "/path/saved",
    CHEKSAVEPATH: "/path/saved/:pathId/check",
    SAVED_IDS: "/path/saved/ids",
    RATING: "/path/:pathId/rating",
    HISTORY: "/path/:pathId/history",
    ALL_HISTORY: "/path/history",
    MY_PROGRESS: "/path/my-progress",
  },
  SESSION:{
    START: "/session/start",
    ACTIVE: "/session/active",
    COMPLETEDSESSION: "/session",
    LEADERBOARD: "/session/leaderboard",
  },
  DEVICE:{
    STATUS: "/device/connected",
    // Boards the player has played on, with their layouts (making routes away from the board).
    PLAYED: "/device/played",
    // Every board its owner lets players find, by name, gym, city or country (no MAC addresses).
    SEARCH: "/device/search",
    LOADPRST: "/session/load-path",
    IDENTIFY_HOLE: "/session/identify-hole",
    STARTGAME: "/session/start-game",
    PAUSEGAME: "/session/pause-game",
    RESUMEGAME: "/session/resume-game",
    ENDGAME: "/session/end-game",
    // Leave the board. (Ending a game already disconnects, except for a coach.)
    DISCONNECT: "/session/disconnect",
    LIVE: "/device/live",
    MODULES:{
      GET_ALL_CONNECTED: "/device/:macAddress/modules"
    }
  },
  USER: {
    PROFILE: "/user"
  }
};
