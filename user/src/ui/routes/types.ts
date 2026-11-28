export type Tab = "CREATED" | "SAVED";
export type HandBit = 0 | 1;
export type PathStep = [number, HandBit];

export type PathDTO = {
  _id: string;
  userId: string;
  name: string;
  /** Holes a board needs for this route (highest hole index + 1). */
  holeCount?: number;
  path: PathStep[];
  createdAt: string;
  updatedAt: string;
  isSaved?: boolean;
};

export type ApiMeta = { page?: number; limit?: number; total?: number; hasMore?: boolean };

export type ApiResponse = {
  status: "success" | "error";
  message: string;
  data: PathDTO[];
  meta?: ApiMeta;
};

export type RouteCardModel = {
  id: string;
  title: string;
  steps: number;
  pathId?:{
    id: string
  }
  /** Holes a board needs for this route (highest hole index + 1). */
  holeCount: number;
  createdAt?: string;
  path: PathStep[];
  isPublic: boolean;
  /** Players' average stars (public routes) and how many rated it. */
  ratingAvg?: number;
  ratingCount?: number;
  /** Heavily repeated and highly rated. */
  verified?: boolean;
  /** False for routes other players made (recently played or saved ones): no editing or deleting. */
  owned?: boolean;
  /** Difficulty shown, 1 (beginner) to 5 (expert); null when not graded. */
  grade?: number | null;
  /** The arena it was made on (its id). */
  arenaId?: string;
  /** False when that arena's peg boards were moved or removed since: it can't be played there as it is. */
  playable?: boolean;
  /** Why it can't be played, from the server. */
  unplayableReason?: string | null;
};

export type SessionInfo = {
  _id: string;
  userId: string;
  countedInLeaderboard: boolean;
  deviceId: string;
  deviceSecret: string;
  control: "online" | "offline";
  status: "connecting" | "connected" | "in_game" | "completed" | "abandoned";
  score: number;
  correct: number;
  wrong: number;
  startedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type ConnectedDevice =
  | {
      deviceId: string;
      deviceSecret: string;
      /** Active holes on the connected board; routes needing more can't be played on it. */
      holeCount?: number;
      sessionId: SessionInfo;
    }
  | null;
/** Holes a board needs for a route: its highest hole index + 1. */
export const holesNeeded = (path: PathStep[]) =>
  path.reduce((max, step) => (Array.isArray(step) ? Math.max(max, Number(step[0]) + 1) : max), 0);
