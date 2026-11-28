import axios from "axios";
import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import { ENV } from "../config/env";
import {
  ApiResponse,
  AuthTokens,
  AuthUser,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  RegisterResponse,
  VerifyEmailOtpRequest,
  VerifyEmailOtpResponse,
  ResendOtpRequest,
  ResendOtpResponse,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  ResetPasswordRequest,
  ResetPasswordResponse,
  checkRequest,
} from "./auth.types";
import { tokenStorage } from "../lib/tokenStorage";

async function storeSession(data: LoginResponse) {
  const tokens: AuthTokens | undefined = data?.data;
  if (!tokens?.accessToken || !tokens?.refreshToken) {
    throw new Error("Sign-in failed: the server didn't return a session.");
  }
  await tokenStorage.setTokens(tokens.accessToken, tokens.refreshToken);
  return data;
}

export const authService = {
  login: async (payload: LoginRequest) => {
    const { data } = await api.post<LoginResponse>(ENDPOINTS.AUTH.LOGIN, payload);
    return storeSession(data);
  },

  googleAuth: async (payload: { idToken: string }) => {
    const { data } = await api.post<LoginResponse>(ENDPOINTS.AUTH.GOOGLE, payload);
    return storeSession(data);
  },

  register: async (payload: RegisterRequest) => {
    const { data } = await api.post<RegisterResponse>(ENDPOINTS.AUTH.REGISTER, payload);
    return data;
  },

  exists: async (payload: checkRequest) => {
    const { data } = await api.post<RegisterResponse>(ENDPOINTS.AUTH.EXISTS, payload);
    return data;
  },

  verifyEmailOtp: async (payload: VerifyEmailOtpRequest) => {
    const { data } = await api.post<VerifyEmailOtpResponse>(ENDPOINTS.AUTH.VERIFY_EMAIL, payload);
    return data;
  },

  resendEmailOtp: async (payload: ResendOtpRequest) => {
    const { data } = await api.post<ResendOtpResponse>(ENDPOINTS.AUTH.RESEND_OTP, payload);
    return data;
  },

  me: async () => {
    const { data } = await api.get<ApiResponse<AuthUser>>(ENDPOINTS.AUTH.ME);
    return data.data;
  },

  forgotPassword: async (payload: ForgotPasswordRequest) => {
    const { data } = await api.post<ForgotPasswordResponse>(ENDPOINTS.AUTH.FORGOT_PASSWORD, payload);
    return data;
  },

  resetPasswordVerifyOtp: async (payload: { email: string; code: string }) => {
    const { data } = await api.post(ENDPOINTS.AUTH.RESET_PASSWORD_VERIFY, payload);
    return data;
  },

  resetPasswordConfirm: async (payload: ResetPasswordRequest) => {
    const { data } = await api.post<ResetPasswordResponse>(ENDPOINTS.AUTH.RESET_PASSWORD_CONFIRM, payload);
    return data;
  },

  /** Revokes this device's session on the server. Needs only the refresh token, so it works after the access token expired. */
  revokeSession: async (refreshToken: string) => {
    await axios.post(`${ENV.API_BASE_URL}${ENDPOINTS.AUTH.LOGOUT}`, { refreshToken }, { timeout: 10000 });
  },

  /** Ends every session of this account, on every device. */
  revokeAllSessions: async () => {
    await api.post(ENDPOINTS.AUTH.LOGOUT_ALL);
  },
};
