import { AuthTokens } from "../auth/auth.types";

export type newPathRequest = {
  name: string;
  path: any;
  /** The board: its MAC (one you've played on), or its id from the board search. */
  macAddress?: string;
  deviceId?: string;
  isPublic?: boolean;
  /** 1 (beginner) to 5 (expert). */
  difficulty?: number;
};

export type deletePathRequest = {
  pathId: string;
};

export type newPathResponse = AuthTokens & {
   status: string;
   message: string;
};

export type SavePathRequest = {
  pathId: string;
};

export type ListQuery = {
  page?: number;
  limit?: number;
  q?: string;
};



/** A route's rating, as the route details return it (and rating changes). */
export type PathRating = {
  ratingAvg: number;
  ratingCount: number;
  /** Different players who've completed it. */
  ascentCount: number;
  /** Heavily repeated and highly rated. */
  verified: boolean;
  /** Your stars, or null if you haven't rated it. */
  myRating: number | null;
  /** You've played this public route and didn't make it. */
  canRate: boolean;
  isMine?: boolean;
  /** The creator's difficulty, the players' average grade and how many graded it, and the grade shown (1-5). */
  difficulty?: number | null;
  communityDifficulty?: number;
  difficultyVotes?: number;
  grade?: number | null;
  /** Your difficulty grade, or null if you haven't graded it. */
  myDifficulty?: number | null;
};

export type HistoryPlayer = { _id: string; firstName?: string | null; lastName?: string | null };

/** One attempt at a route: a game that got under way, finished or not. Times are seconds (board) and ms (wall clock). */
export type RouteAttempt = {
  _id: string;
  player: HistoryPlayer | null;
  path?: { _id: string; name: string; isPublic: boolean };
  status: string;
  completed: boolean;
  endReason: string | null;
  score: number;
  correct: number;
  wrong: number;
  time: number | null;
  durationMs: number | null;
  startedAt: string;
  endedAt: string | null;
};

/** One player's record on a route. */
export type PlayerProgress = {
  player: HistoryPlayer;
  attempts: number;
  completions: number;
  bestScore: number | null;
  bestTime: number | null;
  firstPlayedAt: string;
  lastPlayedAt: string;
};

export type HistoryMeta = { page: number; limit: number; total: number; totalPages: number; hasNext: boolean; hasPrev: boolean };

export type PathHistory = {
  path?: { _id: string; name: string; isPublic: boolean };
  players?: PlayerProgress[];
  attempts: RouteAttempt[];
  meta: HistoryMeta;
};

export type UpdatePathRequest = {
  pathId: string;
  name?: string;
  path?: any[];
  isPublic?: boolean;
  incSaves?: number;
  difficulty?: number;
};

/** One of your games on a private route, for the progress view. */
export type ProgressGame = {
  _id: string;
  completed: boolean;
  endReason: string | null;
  score: number;
  correct: number;
  wrong: number;
  time: number | null;
  startedAt: string;
};

/** How you're getting on with one of your private routes. */
export type RouteProgress = {
  path: { _id: string; name: string; steps: number; holeCount: number; grade: number | null; createdAt?: string };
  attempts: number;
  completions: number;
  bestScore: number | null;
  bestTime: number | null;
  /** Correct holes out of all holes hit, 0-100. */
  accuracy: number | null;
  lastScore: number | null;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  /** Your latest games, oldest first. */
  recent: ProgressGame[];
};

export type MyProgress = {
  routes: RouteProgress[];
  totals: { routes: number; played: number; attempts: number; completions: number };
};