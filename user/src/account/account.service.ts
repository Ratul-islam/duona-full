import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type { ApiResponse, AuthUser } from "../auth/auth.types";

/** One signed-in device (a refresh-token family on the server). */
export type SignedInSession = {
  id: string;
  deviceName?: string;
  userAgent?: string;
  ip?: string;
  startedAt: string;
  lastActiveAt: string;
  current: boolean;
};

/** Owners send `name`; players send `firstName` / `lastName`, and where they climb ("" clears it). */
export type ProfileUpdate = { name?: string; firstName?: string; lastName?: string; city?: string; country?: string; gym?: string };

export type PasswordChange = { newPassword: string; currentPassword?: string; code?: string };

export const accountService = {
  updateProfile: async (fields: ProfileUpdate) => {
    const { data } = await api.patch<ApiResponse<AuthUser>>(ENDPOINTS.AUTH.ME, fields);
    return data.data;
  },

  /** Emails a code that stands in for the current password on accounts that don't have one. */
  sendPasswordCode: async () => {
    const { data } = await api.post<ApiResponse<null>>(ENDPOINTS.AUTH.PASSWORD_CODE);
    return data.message;
  },

  /** Signs out every other device on success. */
  changePassword: async (body: PasswordChange) => {
    const { data } = await api.post<ApiResponse<null>>(ENDPOINTS.AUTH.PASSWORD, body);
    return data.message;
  },

  /** Emails a code that confirms deleting the account (for accounts without a password, or who forgot it). */
  sendDeletionCode: async () => {
    const { data } = await api.post<ApiResponse<null>>(ENDPOINTS.AUTH.DELETE_ACCOUNT_CODE);
    return data.message;
  },

  /** Deletes the signed-in account for good, confirmed by its password or an emailed code. */
  deleteAccount: async (body: { password?: string; code?: string }) => {
    const { data } = await api.post<ApiResponse<null>>(ENDPOINTS.AUTH.DELETE_ACCOUNT, body);
    return data.message;
  },

  listSessions: async () => {
    const { data } = await api.get<ApiResponse<{ sessions: SignedInSession[] }>>(ENDPOINTS.AUTH.SESSIONS);
    return data.data.sessions;
  },

  endSession: async (id: string) => {
    await api.delete(`${ENDPOINTS.AUTH.SESSIONS}/${encodeURIComponent(id)}`);
  },
};
