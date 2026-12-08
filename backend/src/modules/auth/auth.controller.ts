import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sendError, sendSuccess } from "../../utils/responses.js";
import * as authService from "./auth.service.js";
import { deleteAccount, sendDeletionCode, type DeleteAccountInput } from "./accountDeletion.service.js";
import type { Role } from "./auth.types.js";
import { clientInfo } from "./token.service.js";

type RoleParams = { role: Role };

export type RegisterRoute = { Params: RoleParams; Body: authService.RegisterInput };
export type EmailRoute = { Params: RoleParams; Body: { email: string } };
export type CodeRoute = { Params: RoleParams; Body: { email: string; code: string } };
export type LoginRoute = { Params: RoleParams; Body: { email: string; password: string } };
export type GoogleRoute = { Params: RoleParams; Body: { idToken: string } };
export type ResendOtpRoute = {
  Params: RoleParams;
  Body: { email: string; type?: "EMAIL_VERIFICATION" | "PASSWORD_RESET" };
};
export type ConfirmResetRoute = { Params: RoleParams; Body: { resetToken: string; password: string } };
export type RefreshRoute = { Body: { refreshToken: string } };
export type UpdateProfileRoute = { Body: authService.ProfileInput };
export type ChangePasswordRoute = { Body: authService.ChangePasswordInput };
export type SessionRoute = { Params: { id: string } };
export type DeleteAccountRoute = { Body: DeleteAccountInput };

// Errors are thrown as AppError and formatted by the global error handler.
export function createAuthController(app: FastifyInstance) {
  const context = (request: FastifyRequest): authService.AuthContext => ({
    app,
    client: clientInfo(request),
    log: request.log,
  });

  return {
    async register(request: FastifyRequest<RegisterRoute>, reply: FastifyReply) {
      const result = await authService.register(context(request), request.params.role, request.body);
      return sendSuccess(reply, {
        statusCode: 201,
        data: result,
        message: result.emailSent
          ? "Account created. Check your email for the verification code."
          : "Account created, but we couldn't send the verification email. Tap \"Resend code\" to try again.",
      });
    },

    async exists(request: FastifyRequest<EmailRoute>, reply: FastifyReply) {
      const exists = await authService.accountExists(request.params.role, request.body.email);
      if (!exists) {
        return sendError(reply, { statusCode: 404, code: "ACCOUNT_NOT_FOUND", message: "No account uses this email" });
      }
      return sendSuccess(reply, { message: "Account found", data: { exists: true } });
    },

    async verifyEmail(request: FastifyRequest<CodeRoute>, reply: FastifyReply) {
      await authService.verifyEmail(request.params.role, request.body.email, request.body.code);
      return sendSuccess(reply, { message: "Email verified. You can sign in now." });
    },

    async login(request: FastifyRequest<LoginRoute>, reply: FastifyReply) {
      const { email, password } = request.body;
      const tokens = await authService.login(context(request), request.params.role, email, password);
      return sendSuccess(reply, { data: tokens, message: "Signed in" });
    },

    async google(request: FastifyRequest<GoogleRoute>, reply: FastifyReply) {
      const tokens = await authService.googleSignIn(context(request), request.params.role, request.body.idToken);
      return sendSuccess(reply, { data: tokens, message: "Signed in with Google" });
    },

    async resendOtp(request: FastifyRequest<ResendOtpRoute>, reply: FastifyReply) {
      const { email, type = "EMAIL_VERIFICATION" } = request.body;
      await authService.sendCode(context(request), request.params.role, email, type);
      return sendSuccess(reply, { message: "If an account uses this email, we've sent it a new code." });
    },

    async forgotPassword(request: FastifyRequest<EmailRoute>, reply: FastifyReply) {
      await authService.sendCode(context(request), request.params.role, request.body.email, "PASSWORD_RESET");
      return sendSuccess(reply, { message: "If an account uses this email, we've sent it a reset code." });
    },

    async verifyResetCode(request: FastifyRequest<CodeRoute>, reply: FastifyReply) {
      const { email, code } = request.body;
      const resetToken = await authService.verifyResetCode(context(request), request.params.role, email, code);
      return sendSuccess(reply, { message: "Code verified", data: { resetToken } });
    },

    async confirmPasswordReset(request: FastifyRequest<ConfirmResetRoute>, reply: FastifyReply) {
      const { resetToken, password } = request.body;
      await authService.confirmPasswordReset(context(request), request.params.role, resetToken, password);
      return sendSuccess(reply, { message: "Password updated. Please sign in with your new password." });
    },

    async refresh(request: FastifyRequest<RefreshRoute>, reply: FastifyReply) {
      const tokens = await authService.refresh(context(request), request.body.refreshToken);
      return sendSuccess(reply, { data: tokens, message: "Session refreshed" });
    },

    async logout(request: FastifyRequest<RefreshRoute>, reply: FastifyReply) {
      await authService.logout(context(request), request.body.refreshToken);
      return sendSuccess(reply, { message: "Signed out" });
    },

    async logoutEverywhere(request: FastifyRequest, reply: FastifyReply) {
      await authService.logoutEverywhere(context(request), request.user.role, request.user.id);
      return sendSuccess(reply, { message: "Signed out on all devices" });
    },

    async me(request: FastifyRequest, reply: FastifyReply) {
      const profile = await authService.getProfile(request.user.role, request.user.id);
      return sendSuccess(reply, { data: profile });
    },

    async updateMe(request: FastifyRequest<UpdateProfileRoute>, reply: FastifyReply) {
      const profile = await authService.updateProfile(request.user.role, request.user.id, request.body);
      return sendSuccess(reply, { data: profile, message: "Profile updated" });
    },

    async sendPasswordCode(request: FastifyRequest, reply: FastifyReply) {
      const { email } = await authService.sendPasswordCode(context(request), request.user.role, request.user.id);
      return sendSuccess(reply, { message: `We've emailed a code to ${email}.` });
    },

    async changePassword(request: FastifyRequest<ChangePasswordRoute>, reply: FastifyReply) {
      await authService.changePassword(context(request), request.user, request.body);
      return sendSuccess(reply, { message: "Password updated. Your other devices have been signed out." });
    },

    async sendDeletionCode(request: FastifyRequest, reply: FastifyReply) {
      const { email } = await sendDeletionCode(context(request), request.user.role, request.user.id);
      return sendSuccess(reply, { message: `We've emailed a code to ${email}.` });
    },

    async deleteAccount(request: FastifyRequest<DeleteAccountRoute>, reply: FastifyReply) {
      await deleteAccount(context(request), request.user, request.body ?? {});
      return sendSuccess(reply, { message: "Your account has been deleted." });
    },

    async sessions(request: FastifyRequest, reply: FastifyReply) {
      const sessions = await authService.getSessions(request.user);
      return sendSuccess(reply, { data: { sessions } });
    },

    async endSession(request: FastifyRequest<SessionRoute>, reply: FastifyReply) {
      await authService.endSession(context(request), request.user, request.params.id);
      return sendSuccess(reply, { message: "Signed out that device" });
    },
  };
}
