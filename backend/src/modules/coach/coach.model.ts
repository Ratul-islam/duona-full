import { model, Schema, Types } from "mongoose";

/**
 * A player an owner made a coach. On that owner's boards a coach stays connected when a game ends: the next
 * session starts by itself with the same route loaded, so they can run it again (or pick another) without
 * scanning the board again.
 */
export interface ICoach {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  userId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const CoachSchema = new Schema<ICoach>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Admin", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  },
  { timestamps: true }
);

CoachSchema.index({ ownerId: 1, userId: 1 }, { unique: true });

export const Coach = model<ICoach>("Coach", CoachSchema);
