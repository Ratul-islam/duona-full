// Creates a verified sign-in for Play Store / App Store reviewers in both apps (player + owner),
// skipping the emailed verification code. Runs against the database in this folder's .env (MONGO_URL).
//
//   npm run build                       # once, so dist/ exists
//   node scripts/create-review-account.mjs <email> <password>
//
// Safe to re-run: an existing account keeps its data and just gets the new password and is marked verified.
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { env } from "../dist/config/env.js";
import { createPrincipal, findPrincipalByEmail, normalizeEmail } from "../dist/modules/auth/principal.service.js";

const [rawEmail, password] = process.argv.slice(2);
if (!rawEmail || !password || password.length < 8) {
  console.error("Usage: node scripts/create-review-account.mjs <email> <password (8+ characters)>");
  process.exit(1);
}
const email = normalizeEmail(rawEmail);

await mongoose.connect(env.MONGO_URL);
const hash = await bcrypt.hash(password, 12);
const accounts = [
  ["user", { firstName: "Play", lastName: "Reviewer" }],
  ["owner", { name: "Play Reviewer" }],
];

for (const [role, profile] of accounts) {
  const existing = await findPrincipalByEmail(role, email);
  if (existing) {
    await existing.constructor.updateOne(
      { _id: existing._id },
      { $set: { password: hash, isVerified: true, isActive: true }, $addToSet: { authProviders: "password" } }
    );
    console.log(`${role}: updated ${email}`);
  } else {
    await createPrincipal(role, { ...profile, email, password: hash, authProviders: ["password"], isVerified: true });
    console.log(`${role}: created ${email}`);
  }
}

console.log(`database: ${mongoose.connection.name}`);
await mongoose.disconnect();
