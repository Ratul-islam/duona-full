import { api } from "../api/client";
import { ENDPOINTS } from "../api/endpoints";
import type {
  MyProgress,
  PathHistory,
  PathRating,
  deletePathRequest,
  newPathRequest,
  newPathResponse,
  SavePathRequest,
  ListQuery,
  UpdatePathRequest,
} from "./path.types";


export const pathService = {
  addNewPath: async (payload: newPathRequest) => {
    const { data } = await api.post<newPathResponse>(ENDPOINTS.PATH.NEW, payload);
    return data;
  },

  deletePath: async (payload: deletePathRequest) => {
    const { data } = await api.delete(ENDPOINTS.PATH.DELETE, { data: payload });
    return data;
  },

  getAllPath: async (params?: ListQuery) => {
    const { data } = await api.get(ENDPOINTS.PATH.ALLPATH, { params });
    return data;
  },
  getSinglePath: async (params: { pathId: string; page?: number; limit?: number }) => {
  const { pathId, page = 1, limit = 10 } = params;

  const { data } = await api.get(
    `${ENDPOINTS.PATH.PATHDETAILS}/${pathId}`,
    {
      params: { page, limit },
    }
  );

  return data;
},

  /** The layout of the board a route was made on (for drawing it); works for any route you can see. */
  getPathBoard: async (pathId: string) => {
    const { data } = await api.get(`${ENDPOINTS.PATH.PATHDETAILS}/${encodeURIComponent(pathId)}/board`);
    return data;
  },

  updatePath: async (payload: UpdatePathRequest) => {
    const { data } = await api.patch(ENDPOINTS.PATH.UPDATE, payload);
    return data;
  },

  savePath: async (payload: SavePathRequest) => {
    const { data } = await api.post(ENDPOINTS.PATH.SAVEPATH, payload);
    return data;
  },

  deleteSavedPath: async (pathId: string) => {
    const url = `${ENDPOINTS.PATH.DELETESAVEPATH}/${encodeURIComponent(pathId)}`;
    const { data } = await api.delete(url);
    return data;
  },

  getSavedPaths: async (params?: ListQuery) => {
    const { data } = await api.get(ENDPOINTS.PATH.GETSAVEPATH, { params });
    console.log(data)
    return data;
  },

  /** Rates a public route you've played, 1-5 stars, and/or grades its difficulty 1-5 (again to change either). */
  ratePath: async (pathId: string, rating: number | { stars?: number; difficulty?: number }) => {
    const url = ENDPOINTS.PATH.RATING.replace(":pathId", encodeURIComponent(pathId));
    const body = typeof rating === "number" ? { stars: rating } : rating;
    const { data } = await api.put<{ data: PathRating }>(url, body);
    return data.data;
  },

  unratePath: async (pathId: string) => {
    const url = ENDPOINTS.PATH.RATING.replace(":pathId", encodeURIComponent(pathId));
    const { data } = await api.delete<{ data: PathRating }>(url);
    return data.data;
  },

  /** Everyone's attempts at a route you made (private ones too), with each player's progress. */
  getPathHistory: async (pathId: string, params: { page?: number; limit?: number; playerId?: string } = {}) => {
    const url = ENDPOINTS.PATH.HISTORY.replace(":pathId", encodeURIComponent(pathId));
    const { data } = await api.get<{ data: PathHistory }>(url, { params });
    return data.data;
  },

  /** Attempts across all the routes you made, newest first. */
  getAllHistory: async (params: { page?: number; limit?: number; playerId?: string } = {}) => {
    const { data } = await api.get<{ data: PathHistory }>(ENDPOINTS.PATH.ALL_HISTORY, { params });
    return data.data;
  },

  /** Your own games on each of your private routes: attempts, best and latest scores, and the trend. */
  getMyProgress: async () => {
    const { data } = await api.get<{ data: MyProgress }>(ENDPOINTS.PATH.MY_PROGRESS);
    return data.data;
  },

  /** The ids of every route you've saved (your favourites). */
  getSavedIds: async () => {
    const { data } = await api.get<{ data: { pathIds: string[] } }>(ENDPOINTS.PATH.SAVED_IDS);
    return Array.isArray(data?.data?.pathIds) ? data.data.pathIds : [];
  },

  checkSavedPath: async (pathId: string) => {
    const url = ENDPOINTS.PATH.CHEKSAVEPATH.replace(":pathId", encodeURIComponent(pathId));
    const { data } = await api.get(url);
    return data;
  },
};