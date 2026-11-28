import { Types } from "mongoose";
import { AppError } from "../../utils/AppError.js";
import { UserModel } from "../user/user.model.js";
import { Coach } from "./coach.model.js";

const SEARCH_LIMIT = 10;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "jane.doe@gmail.com" -> "ja•••@gmail.com": enough to tell people apart without handing out addresses. */
export function maskEmail(email: string) {
  const [local, domain] = email.split("@");
  if (!domain) return "•••";
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
}

type UserRow = { _id: Types.ObjectId; firstName: string; lastName?: string; email: string };

const toCoachRow = (user: UserRow, showEmail: boolean, isCoach: boolean) => ({
  userId: String(user._id),
  firstName: user.firstName,
  lastName: user.lastName ?? "",
  email: showEmail ? user.email : maskEmail(user.email),
  isCoach,
});

/** Is this player a coach on this owner's boards? */
export async function isCoachOf(ownerId: Types.ObjectId | string, userId: Types.ObjectId | string) {
  if (!Types.ObjectId.isValid(String(ownerId)) || !Types.ObjectId.isValid(String(userId))) return false;
  return !!(await Coach.exists({ ownerId, userId }));
}

/** The owner's coaches, newest first. The owner added them, so their full email addresses are shown. */
export async function listCoaches(ownerId: string) {
  const rows = await Coach.find({ ownerId })
    .sort({ createdAt: -1 })
    .populate<{ userId: UserRow | null }>("userId", "firstName lastName email")
    .lean();
  return rows.filter((r) => r.userId).map((r) => ({ ...toCoachRow(r.userId as UserRow, true, true), since: r.createdAt }));
}

/**
 * Players to pick a coach from: by name or email, at least 3 characters. Email addresses are masked, except
 * when the owner typed someone's whole address (then they know it already).
 */
export async function searchPlayers(ownerId: string, query: string) {
  const q = query.trim();
  if (q.length < 3) throw new AppError("Type at least 3 characters of a name or email.", 400, "QUERY_TOO_SHORT");
  const words = q.split(/\s+/).filter(Boolean).slice(0, 3).map(escapeRegex);
  // Every word must match the first name, last name or email (so "jane doe" finds Jane Doe).
  const filter = {
    $and: words.map((w) => ({
      $or: [
        { firstName: { $regex: `^${w}`, $options: "i" } },
        { lastName: { $regex: `^${w}`, $options: "i" } },
        { email: { $regex: `^${w}`, $options: "i" } },
      ],
    })),
  };
  const users = await UserModel.find(filter).select("firstName lastName email").limit(SEARCH_LIMIT).lean<UserRow[]>();
  const coachIds = new Set(
    (await Coach.find({ ownerId, userId: { $in: users.map((u) => u._id) } }).select("userId").lean()).map((c) => String(c.userId))
  );
  const exact = q.toLowerCase();
  return users.map((u) => toCoachRow(u, u.email === exact, coachIds.has(String(u._id))));
}

export async function addCoach(ownerId: string, userId: string) {
  const user = await UserModel.findById(userId).select("firstName lastName email").lean<UserRow>();
  if (!user) throw new AppError("No player with that id.", 404, "USER_NOT_FOUND");
  await Coach.updateOne({ ownerId, userId }, { $setOnInsert: { ownerId, userId } }, { upsert: true });
  return toCoachRow(user, true, true);
}

export async function removeCoach(ownerId: string, userId: string) {
  const { deletedCount } = await Coach.deleteOne({ ownerId, userId });
  if (!deletedCount) throw new AppError("That player isn't one of your coaches.", 404, "COACH_NOT_FOUND");
}
