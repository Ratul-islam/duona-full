import mongoose, { HydratedDocument, Types } from 'mongoose'

export interface IUser {
  _id: Types.ObjectId
  firstName: string
  lastName: string
  email: string
  password?: string
  isVerified: boolean
  refreshToken?: string
  googleId?: string
  authProviders: ("password" | "google")[]
  avatar?: string
  role: "user"
  lastLoginAt?: Date
  tokenVersion: number
  // Where the player climbs (optional, shown on their profile).
  city?: string
  country?: string
  gym?: string
}

const userSchema = new mongoose.Schema<IUser>(
  {
    firstName: { type: String, required: true, trim: true },
    // Optional: Google profiles don't always include a family name.
    lastName: { type: String, default: "", trim: true },
    email: { type: String, required: true, unique: true, index: true, lowercase: true, trim: true },
    password: { type: String, select: false },
    isVerified: { type: Boolean, default: false },
    refreshToken: { type: String },
    googleId: { type: String, unique: true, sparse: true },
    authProviders: {
      type: [String],
      enum: ["password", "google"],
      default: ["password"],
    },
    avatar: String,
    role: { type: String, enum: ["user"], default: "user", immutable: true },
    lastLoginAt: Date,
    // Incremented to invalidate every token issued before (password reset, log out everywhere).
    tokenVersion: { type: Number, default: 0 },
    city: { type: String, trim: true, maxlength: 60 },
    country: { type: String, trim: true, maxlength: 60 },
    gym: { type: String, trim: true, maxlength: 60 },
  },
  { timestamps: true }
)

export const UserModel = mongoose.model<IUser>('User', userSchema)

export type UserDoc = HydratedDocument<IUser>