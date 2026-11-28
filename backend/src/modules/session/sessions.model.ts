import mongoose, { HydratedDocument, Types } from "mongoose";

export const SESSION_STATUSES = [
  "connecting",
  "connection_failed",
  "starting",
  "paused",
  "preset_loaded",
  "in_game",
  "completed",
  "abandoned",
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** A session in one of these holds its board (and its player) until it ends. */
export const ACTIVE_STATUSES: SessionStatus[] = ["connecting", "starting", "preset_loaded", "in_game", "paused"];
/** A game is under way on the board: it's lighting holes and counting hits. */
export const PLAYING_STATUSES: SessionStatus[] = ["in_game", "paused"];
/** Connected to the board, before the game starts. */
export const PREGAME_STATUSES: SessionStatus[] = ["starting", "preset_loaded"];

/** Why a session ended, so the player app can say so. */
export const END_REASONS = [
  "finished", // the board reported the final score
  "timeout", // the board ended it: no correct hit for too long
  "ended_by_player",
  "owner_ended", // the board's owner ended it to test or change the board
  "board_offline", // the board stayed offline too long
  "board_restarted", // the board came back without the game
  "board_no_response", // asked to end, the board never answered
  "board_removed",
  "replaced", // the player connected to another board
  "stale",
  "not_acknowledged", // the board never answered the start
  "board_power_save", // the board's power button put it into power saving
  "board_reset", // the board's reset button: game cleared, board restarted
] as const;
export type EndReason = (typeof END_REASONS)[number];

export interface ISession {
  _id: Types.ObjectId;

  userId: Types.ObjectId;
  deviceId: Types.ObjectId;
  pathId?: Types.ObjectId;

  countedInLeaderboard: boolean;
  control: string;
  time?: number;

  status: SessionStatus;
  // True while the status is one of ACTIVE_STATUSES. The unique indexes below make it the device lock.
  isActive: boolean;

  score: number;
  correct: number;
  wrong: number;

  // When play began on the board (the session is created at connect time, see `createdAt`).
  startedAt: Date;
  endedAt?: Date;
  endReason?: EndReason;
  // Set when the player asks to end a running game; if the board never answers, the game is ended without it.
  endRequestedAt?: Date;
  // The player is a coach on this board's owner's list: when the game ends they stay connected (see continueAsCoach).
  coach?: boolean;
  // The player asked to disconnect (not just end the game): a coach isn't reconnected after this one.
  leaveRequested?: boolean;

  createdAt: Date;
  updatedAt: Date;
}

export type SessionDoc = HydratedDocument<ISession>;

const SessionSchema = new mongoose.Schema<ISession>(
  {
    userId: { type: Types.ObjectId, required: true, index: true, ref: "User" },
    countedInLeaderboard: { type: Boolean, default: false, index: true },
    deviceId: { type: Types.ObjectId, required: true, index: true, ref: "Device" },
    control: { type: String, required: true },
    pathId: { type: Types.ObjectId, ref: "Path" },
    time: { type: Number },

    status: {
      type: String,
      enum: SESSION_STATUSES,
      default: "connecting",
      index: true,
    },
    isActive: { type: Boolean, default: true },

    score: { type: Number, default: 0 },
    correct: { type: Number, default: 0 },
    wrong: { type: Number, default: 0 },

    startedAt: { type: Date, default: Date.now },
    endedAt: { type: Date },
    endReason: { type: String, enum: END_REASONS },
    endRequestedAt: { type: Date },
    coach: { type: Boolean, default: false },
    leaveRequested: { type: Boolean },
  },
  { timestamps: true }
);

SessionSchema.index({ status: 1, userId: 1, time: 1 });
SessionSchema.index({ score: -1 });
SessionSchema.index({ pathId: 1, status: 1, score: -1 });
// The sweeper looks through live sessions every few seconds.
SessionSchema.index({ isActive: 1, status: 1 });

// One live session per board and one per player. Two players scanning the same board at once can't
// both get it: the second insert fails with a duplicate key.
SessionSchema.index({ deviceId: 1 }, { unique: true, partialFilterExpression: { isActive: true }, name: "one_active_session_per_device" });
SessionSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { isActive: true }, name: "one_active_session_per_user" });

export const Session = mongoose.model<ISession>("Session", SessionSchema);
