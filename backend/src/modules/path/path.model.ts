import mongoose, { Types } from "mongoose";

const pathSchema = new mongoose.Schema(
 {
    userId: { type: Types.ObjectId, required: true, index: true, ref: "User" },
    deviceId: { type: Types.ObjectId, required: true, index: true, ref: "Device" },
    name: { type: String, default: "Untitled Route" },
    path: { type: Array, default: [] },
    // How many holes a board needs to play this route (highest hole index + 1). Boards are built from
    // modules, so a route fits any board with at least this many active holes.
    holeCount: { type: Number, default: 0, index: true },
    // Once public, a route stays public (players have rated it and it's on the leaderboards).
    isPublic: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date },
    savesCount: { type: Number, default: 0 },

    // Kept up to date by refreshPathStanding (pathRating.service.ts).
    ratingAvg: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    // Different players who've completed it.
    ascentCount: { type: Number, default: 0 },
    // Heavily repeated and highly rated (see VERIFIED in pathRating.service.ts).
    verified: { type: Boolean, default: false, index: true },

    // Difficulty, 1 (beginner) to 5 (expert; DIFFICULTY_LEVELS). `difficulty` is the creator's grade; players who
    // played a public route can grade it too (PathRating.difficulty): their average and how many graded it.
    // `grade` is the one shown and filtered on: the players' grade once enough have graded it, else the creator's.
    difficulty: { type: Number, min: 1, max: 5 },
    communityDifficulty: { type: Number, default: 0 },
    difficultyVotes: { type: Number, default: 0 },
    grade: { type: Number, min: 1, max: 5, index: true },

    // Where each hole the route uses physically was when it was saved (routeLayout.service.ts): which peg board
    // (hardware id), which hole on it, its position and how far it may move. Checked before it's played on its
    // arena. Never sent to the apps.
    anchors: {
      type: [
        new mongoose.Schema(
          { g: Number, hw: String, hole: Number, x: Number, y: Number, tol: Number },
          { _id: false }
        ),
      ],
      default: undefined,
      select: false,
    },
    // The arena's layout when the route was saved (peg boards and holes as players see them): the route is drawn
    // on it, so it looks as it was made even after the owner rearranges the arena (GET /path/:id/board).
    layout: { type: Array, default: undefined, select: false },
  },
  { timestamps: true }
);

export const Path = mongoose.model("Path", pathSchema);

export const DIFFICULTY_LEVELS = ["", "Beginner", "Easy", "Medium", "Hard", "Expert"] as const;
/** How many players must grade a route before their grade replaces the creator's. */
export const COMMUNITY_GRADE_MIN_VOTES = 3;

/** The grade a route shows: the players' (rounded) once enough graded it, else the creator's; undefined if neither. */
export function effectiveGrade(difficulty?: number | null, communityDifficulty?: number | null, votes?: number | null) {
  if (votes && votes >= COMMUNITY_GRADE_MIN_VOTES && communityDifficulty) {
    return Math.min(5, Math.max(1, Math.round(communityDifficulty)));
  }
  return difficulty && difficulty >= 1 && difficulty <= 5 ? Math.round(difficulty) : undefined;
}

/** Holes a board needs for this sequence of [hole index, hand] steps. */
export const holesNeeded = (steps: unknown[]) =>
  steps.reduce<number>((max, step) => (Array.isArray(step) ? Math.max(max, Number(step[0]) + 1) : max), 0);
