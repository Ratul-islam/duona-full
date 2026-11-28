import mongoose from "mongoose";
import { UserDoc, UserModel } from "./user.model.js";

type Query = {
  id?: string;
  email?: string;
  refreshToken?: string;
};

export async function getUserBy(
  query: Query,
  config?: { safe?: boolean }
): Promise<UserDoc | null> {
  const safe = config?.safe !== false;

  let mongoQuery: any = {};

  if (query.id) {
    if (!mongoose.Types.ObjectId.isValid(query.id)) return null;
    mongoQuery._id = query.id;
  }

  if (query.email) {
    mongoQuery.email = query.email;
  }

  if (query.refreshToken) {
    mongoQuery.refreshToken = query.refreshToken;
  }

  if (Object.keys(mongoQuery).length === 0) {
    throw new Error("Provide at least one search field");
  }

  const q = UserModel.findOne(mongoQuery);

  // ✅ SAFE MODE: strip sensitive fields
  if (safe) {
    q.select("_id firstName lastName email isVerified city country gym createdAt updatedAt");
  }

  return q.exec();
}
