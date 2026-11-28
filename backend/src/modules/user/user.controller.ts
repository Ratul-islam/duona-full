import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../utils/AppError.js";
import { sendSuccess } from "../../utils/responses.js";
import { getPathAllByUserId } from "../path/path.services.js";
import { getAllSessionService, getGamesVisibleTo, getUserStatsService } from "../session/sessions.services.js";
import { getUserBy } from "./user.service.js";

export type ProfileRoute = { Querystring: { userId?: string } };

/** A player's profile. Without `userId` it's the caller's own. Other players never see the email address. */
export const getUserProfile = async (req: FastifyRequest<ProfileRoute>, reply: FastifyReply) => {
  const userId = req.query.userId ?? req.user.id;

  const found = await getUserBy({ id: userId }, { safe: true });
  if (!found) throw new AppError("No user found", 404, "USER_NOT_FOUND");
  const sameUser = String(userId) === req.user.id;

  const { email, ...publicFields } = found.toObject();
  const user = sameUser ? { ...publicFields, email } : publicFields;

  const [paths, recentGames, stats] = await Promise.all([
    getPathAllByUserId(userId, sameUser),
    sameUser ? getAllSessionService(userId, 10) : getGamesVisibleTo(req.user.id, userId, 10),
    getUserStatsService(userId),
  ]);

  return sendSuccess(reply, {
    data: {
      user,
      stats,
      paths: paths ?? [],
      recentGames: recentGames ?? [],
    },
  });
};
