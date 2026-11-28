import { FastifyReply, FastifyRequest } from "fastify";
import { savedPathService } from "./savedPath.service.js";
import { sendSuccess } from "../../utils/responses.js";

// Errors are thrown as AppError and formatted by the global error handler.

export type SavePathRoute = { Body: { pathId: string } };
export type SavedPathParamsRoute = { Params: { pathId: string } };
export type SavedListRoute = { Querystring: { page?: number; limit?: number; q?: string; fitsHoles?: number } };

export const savedPathController = {
  async save(req: FastifyRequest<SavePathRoute>, res: FastifyReply) {
    const doc = await savedPathService.savePath({ userId: req.user.id, pathId: req.body.pathId });
    return sendSuccess(res, { message: "Saved", data: doc });
  },

  async unsave(req: FastifyRequest<SavedPathParamsRoute>, res: FastifyReply) {
    const out = await savedPathService.unsavePath({ userId: req.user.id, pathId: req.params.pathId });
    return sendSuccess(res, { message: "Removed", data: out });
  },

  async list(req: FastifyRequest<SavedListRoute>, res: FastifyReply) {
    const { page, limit, q, fitsHoles } = req.query;
    const out = await savedPathService.listSaved({ userId: req.user.id, page, limit, q, fitsHoles });
    return sendSuccess(res, { message: "success", data: { list: out.data, meta: out.meta } });
  },

  async ids(req: FastifyRequest, res: FastifyReply) {
    return sendSuccess(res, { message: "OK", data: { pathIds: await savedPathService.savedIds(req.user.id) } });
  },

  async check(req: FastifyRequest<SavedPathParamsRoute>, res: FastifyReply) {
    const out = await savedPathService.isSaved({ userId: req.user.id, pathId: req.params.pathId });
    return sendSuccess(res, { message: "OK", data: out });
  },
};
