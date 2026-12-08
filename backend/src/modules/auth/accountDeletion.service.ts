import bcrypt from "bcrypt";
import { Types } from "mongoose";
import { AppError } from "../../utils/AppError.js";
import { Coach } from "../coach/coach.model.js";
import { Device } from "../device/devices.model.js";
import { releaseDevice } from "../device/devices.service.js";
import { publishToDevice } from "../mqtt/mqttClient.js";
import { sendOTPEmail } from "../notification/notification.service.js";
import { OTPModel } from "../otp/otp.model.js";
import { OTP_TTL_MINUTES, consumeOtp, discardOtp, issueOtp } from "../otp/otp.sevice.js";
import { Path } from "../path/path.model.js";
import { PathRating } from "../path/pathRating.model.js";
import { refreshPathStanding } from "../path/pathRating.service.js";
import { PathStats } from "../path/pathStatus.model.js";
import { SavedPath } from "../path/savedPath.model.js";
import { Session } from "../session/sessions.model.js";
import { endAndNotify } from "../session/sessions.services.js";
import { wsBroadcastToUser } from "../ws/ws.hub.js";
import type { AuthContext } from "./auth.service.js";
import type { AuthUser, Role } from "./auth.types.js";
import { deletePrincipal, findPrincipalById } from "./principal.service.js";
import { RefreshToken } from "./refreshToken.model.js";

/**
 * Deleting an account, from the app (App Store / Play rules: an account made in the app can be deleted in it).
 * Confirmed by the account's password or, for accounts without one (Google), a code emailed to it.
 *
 * - An owner: each of their arenas is released exactly as "Remove arena" does (any game on it ends, the board
 *   is told it's unclaimed, its peg boards and hole maps go), and their coaches lose their access.
 * - A player: their game ends, and their routes, games, ratings, favourites and coach links are removed.
 *   Other players keep the copies of their routes they saved.
 * Then every sign-in ends and the account itself is removed. It can't be undone.
 */

const accountNotFound = () => new AppError("Account not found", 404, "ACCOUNT_NOT_FOUND");

/** Emails a code that confirms deleting the signed-in account (for accounts without a password, or who forgot it). */
export async function sendDeletionCode(ctx: AuthContext, role: Role, principalId: string) {
  const principal = await findPrincipalById(role, principalId);
  if (!principal) throw accountNotFound();
  const code = await issueOtp(principal._id, "ACCOUNT_DELETION");
  const sent = await sendOTPEmail(principal.email, code, "ACCOUNT_DELETION", OTP_TTL_MINUTES, ctx.log);
  if (!sent) {
    await discardOtp(principal._id, "ACCOUNT_DELETION");
    throw new AppError("We couldn't send the email right now. Please try again shortly.", 502, "EMAIL_SEND_FAILED");
  }
  return { email: principal.email };
}

export type DeleteAccountInput = { password?: string; code?: string };

export async function deleteAccount(ctx: AuthContext, user: AuthUser, input: DeleteAccountInput) {
  const principal = await findPrincipalById(user.role, user.id, { withPassword: true });
  if (!principal) throw accountNotFound();

  // Wrong answers are 400s, not 401s, so the apps don't mistake them for an expired session.
  if (input.code) {
    await consumeOtp(principal._id, "ACCOUNT_DELETION", input.code);
  } else if (principal.password) {
    if (!input.password || !(await bcrypt.compare(input.password, principal.password))) {
      throw new AppError("That password is incorrect.", 400, "INVALID_PASSWORD");
    }
  } else {
    throw new AppError("Enter the code we emailed you.", 400, "OTP_REQUIRED");
  }

  if (user.role === "owner") await removeOwnerData(principal._id);
  else await removePlayerData(principal._id);

  await RefreshToken.deleteMany({ principalId: principal._id, role: user.role });
  await OTPModel.deleteMany({ userId: principal._id });
  await deletePrincipal(user.role, principal._id);
  ctx.log.info({ role: user.role, accountId: String(principal._id) }, "Account deleted");
}

/** An owner's arenas released (as "Remove arena"), and their coaches' access. */
async function removeOwnerData(ownerId: Types.ObjectId) {
  const devices = await Device.find({ admin: ownerId });
  for (const device of devices) {
    const live = await Session.findOne({ deviceId: device._id, isActive: true }).select("_id").lean();
    if (live) await endAndNotify(live._id, "abandoned", "board_removed");
    // An offline board misses this; it's turned away when it next reports in (see ReleasedDevice).
    publishToDevice(device.macAddress, { type: "unclaimed" });
    await releaseDevice(device);
    wsBroadcastToUser(String(ownerId), { type: "device_removed", deviceId: device.macAddress, data: { reason: "account_deleted" }, ts: Date.now() });
  }
  await Coach.deleteMany({ ownerId });
}

/** A player's game ended, and their routes, games, ratings, favourites and coach links removed. */
async function removePlayerData(userId: Types.ObjectId) {
  const live = await Session.findOne({ userId, isActive: true }).populate<{ deviceId: { macAddress?: string } | null }>("deviceId", "macAddress");
  if (live) {
    await Session.updateOne({ _id: live._id }, { $set: { leaveRequested: true } });
    if (live.deviceId?.macAddress) {
      publishToDevice(live.deviceId.macAddress, { type: "end_game", session_id: String(live._id), ts: Date.now() });
    }
    await endAndNotify(live._id, "abandoned", "ended_by_player");
  }

  // Routes others rated or finished: their standing is worked out again once this player's part is gone.
  const [rated, finished] = await Promise.all([
    PathRating.distinct("pathId", { userId }),
    Session.distinct("pathId", { userId, status: "completed" }),
  ]);

  // Their own routes, and what hangs off them.
  const ownRoutes = (await Path.find({ userId }).select("_id").lean()).map((p) => p._id);
  await Promise.all([PathRating.deleteMany({ pathId: { $in: ownRoutes } }), PathStats.deleteMany({ pathId: { $in: ownRoutes } })]);
  await Path.deleteMany({ userId });

  // Their favourites (each was one save on its route).
  const saved = await SavedPath.distinct("pathId", { userId });
  if (saved.length) await Path.updateMany({ _id: { $in: saved }, savesCount: { $gt: 0 } }, { $inc: { savesCount: -1 } });
  await SavedPath.deleteMany({ userId });

  await Promise.all([PathRating.deleteMany({ userId }), Session.deleteMany({ userId }), Coach.deleteMany({ userId })]);

  const own = new Set(ownRoutes.map(String));
  const touched = [...new Set([...rated, ...finished].filter(Boolean).map(String))].filter((id) => !own.has(id));
  for (const pathId of touched) await refreshPathStanding(pathId);
}
