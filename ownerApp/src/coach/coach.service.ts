import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type { ApiResponse } from "../auth/auth.types";

/**
 * A player and whether they're a coach on your boards. Coaches stay connected to a board when a game ends,
 * with the same route loaded, so they can run it again or pick another without scanning the board again.
 */
export type CoachPlayer = {
  userId: string;
  firstName: string;
  lastName: string;
  /** Masked ("ja•••@gmail.com") in search results, unless you typed the whole address. */
  email: string;
  isCoach: boolean;
  since?: string;
};

export const coachService = {
  list: async () => {
    const { data } = await api.get<ApiResponse<CoachPlayer[]>>(ENDPOINTS.COACHES.LIST);
    return data.data ?? [];
  },
  /** By name or email; at least 3 characters. */
  search: async (q: string) => {
    const { data } = await api.get<ApiResponse<CoachPlayer[]>>(ENDPOINTS.COACHES.SEARCH, { params: { q } });
    return data.data ?? [];
  },
  add: async (userId: string) => {
    const { data } = await api.post<ApiResponse<CoachPlayer>>(ENDPOINTS.COACHES.LIST, { userId });
    return data.data;
  },
  remove: async (userId: string) => {
    await api.delete(ENDPOINTS.COACHES.COACH.replace(":userId", encodeURIComponent(userId)));
  },
};
