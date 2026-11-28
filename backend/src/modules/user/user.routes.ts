import type { FastifyInstance } from "fastify";
import { objectId } from "../../utils/schemas.js";
import { getUserProfile, type ProfileRoute } from "./user.controller.js";

export default async function userRoutes(app: FastifyInstance) {
  // Games, paths and profiles belong to player accounts; owner tokens are refused.
  const playerOnly = app.auth({ roles: ["user"] });
  app.get<ProfileRoute>(
    "/",
    { onRequest: playerOnly, schema: { querystring: { type: "object", properties: { userId: objectId } } } },
    getUserProfile
  );
}
