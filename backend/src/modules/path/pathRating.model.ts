import mongoose, { Types } from "mongoose";

/**
 * One player's take on a public route: 1-5 stars and/or a 1-5 difficulty grade. A player has at most one per
 * route and can change it. Ratings from before grades have stars only.
 */
const PathRatingSchema = new mongoose.Schema(
  {
    pathId: { type: Types.ObjectId, ref: "Path", required: true },
    userId: { type: Types.ObjectId, ref: "User", required: true },
    stars: { type: Number, min: 1, max: 5 },
    difficulty: { type: Number, min: 1, max: 5 },
  },
  { timestamps: true }
);

PathRatingSchema.index({ pathId: 1, userId: 1 }, { unique: true });

export const PathRating = mongoose.model("PathRating", PathRatingSchema);
