import mongoose, { type HydratedDocument, type Model, Types } from "mongoose";
import { Admin } from "../admin/admin.model.js";
import { UserModel } from "../user/user.model.js";
import type { Role } from "./auth.types.js";

// Owners and players live in separate collections but share every field auth needs.
export type Principal = {
  _id: Types.ObjectId;
  email: string;
  password?: string;
  googleId?: string;
  authProviders: ("password" | "google")[];
  avatar?: string;
  isVerified: boolean;
  tokenVersion?: number;
  isActive?: boolean;
  lastLoginAt?: Date;
  name?: string;
  firstName?: string;
  lastName?: string;
  city?: string;
  country?: string;
  gym?: string;
  createdAt?: Date;
};
export type PrincipalDoc = HydratedDocument<Principal>;

type FindOptions = { withPassword?: boolean };

function modelFor(role: Role): Model<Principal> {
  return (role === "owner" ? Admin : UserModel) as unknown as Model<Principal>;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function findPrincipalById(role: Role, id: string, options: FindOptions = {}) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const query = modelFor(role).findById(id);
  if (options.withPassword) query.select("+password");
  return query.exec();
}

export async function findPrincipalByEmail(role: Role, email: string, options: FindOptions = {}) {
  const query = modelFor(role).findOne({ email: normalizeEmail(email) });
  if (options.withPassword) query.select("+password");
  return query.exec();
}

export async function findPrincipalByGoogleId(role: Role, googleId: string, options: FindOptions = {}) {
  const query = modelFor(role).findOne({ googleId });
  if (options.withPassword) query.select("+password");
  return query.exec();
}

/** The minimum the auth guard needs on every request. */
export async function findAuthState(role: Role, id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const doc = await modelFor(role)
    .findById(id)
    .select("tokenVersion isActive")
    .lean<{ tokenVersion?: number; isActive?: boolean }>();
  return doc ? { tokenVersion: doc.tokenVersion ?? 0, isActive: doc.isActive } : null;
}

/** Removes the account record itself (its data is removed first: accountDeletion.service.ts). */
export async function deletePrincipal(role: Role, id: Types.ObjectId | string) {
  await modelFor(role).deleteOne({ _id: id });
}

export async function createPrincipal(role: Role, fields: Partial<Principal>) {
  return modelFor(role).create(fields);
}

export async function markVerified(role: Role, id: Types.ObjectId | string) {
  await modelFor(role).updateOne({ _id: id }, { $set: { isVerified: true } });
}

export async function touchLastLogin(role: Role, id: Types.ObjectId | string) {
  await modelFor(role).updateOne({ _id: id }, { $set: { lastLoginAt: new Date() } });
}

/** Profile fields the account holder may change. Returns the updated account, or null if it's gone. */
export async function updateNames(
  role: Role,
  id: string,
  fields: Pick<Principal, "name" | "firstName" | "lastName" | "city" | "country" | "gym">
) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  // An emptied optional field is removed rather than stored as "".
  const $set: Record<string, string> = {};
  const $unset: Record<string, 1> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value === "" && (key === "city" || key === "country" || key === "gym")) $unset[key] = 1;
    else $set[key] = value;
  }
  const update = { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) };
  return modelFor(role).findByIdAndUpdate(id, update, { new: true, runValidators: true }).exec();
}

export async function setPassword(role: Role, id: Types.ObjectId | string, passwordHash: string) {
  await modelFor(role).updateOne(
    { _id: id },
    { $set: { password: passwordHash }, $addToSet: { authProviders: "password" } }
  );
}

export async function bumpTokenVersion(role: Role, id: Types.ObjectId | string) {
  await modelFor(role).updateOne({ _id: id }, { $inc: { tokenVersion: 1 } });
}

/**
 * Sets a new password only if the account's tokenVersion still matches `expectedVersion`,
 * and bumps the version in the same write. This makes a reset token single-use and
 * invalidates every access token issued before the reset.
 */
export async function resetPasswordIfVersion(
  role: Role,
  id: string,
  expectedVersion: number,
  passwordHash: string
): Promise<boolean> {
  // Accounts created before tokenVersion existed have no field at all; treat that as 0.
  const versionFilter = expectedVersion === 0 ? { $in: [0, null] } : expectedVersion;
  const result = await modelFor(role).updateOne(
    { _id: id, tokenVersion: versionFilter },
    {
      $set: { password: passwordHash, isVerified: true },
      $addToSet: { authProviders: "password" },
      $inc: { tokenVersion: 1 },
    }
  );
  return result.modifiedCount === 1;
}

export function toPublicProfile(role: Role, principal: Principal) {
  const name =
    role === "owner"
      ? principal.name ?? ""
      : [principal.firstName, principal.lastName].filter(Boolean).join(" ");

  return {
    id: String(principal._id),
    role,
    email: principal.email,
    name,
    ...(role === "user"
      ? {
          firstName: principal.firstName,
          lastName: principal.lastName,
          city: principal.city ?? "",
          country: principal.country ?? "",
          gym: principal.gym ?? "",
        }
      : {}),
    avatar: principal.avatar,
    isVerified: principal.isVerified,
    authProviders: principal.authProviders,
    createdAt: principal.createdAt,
  };
}
