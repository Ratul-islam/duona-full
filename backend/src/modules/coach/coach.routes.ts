import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sendSuccess } from "../../utils/responses.js";
import { objectId } from "../../utils/schemas.js";
import { addCoach, listCoaches, removeCoach, searchPlayers } from "./coach.service.js";

type SearchRoute = { Querystring: { q: string } };
type AddRoute = { Body: { userId: string } };
type RemoveRoute = { Params: { userId: string } };

/** Owners pick which players are coaches on their boards (see coach.model). Served at /api/v1/coach. */
export default async function coachRoutes(app: FastifyInstance) {
  const ownerOnly = app.auth({ roles: ["owner"] });

  app.get("/", { onRequest: ownerOnly }, async (request: FastifyRequest, reply: FastifyReply) =>
    sendSuccess(reply, { data: await listCoaches(request.user.id) })
  );

  app.get<SearchRoute>(
    "/search",
    {
      onRequest: ownerOnly,
      schema: { querystring: { type: "object", required: ["q"], properties: { q: { type: "string", minLength: 1, maxLength: 100 } } } },
    },
    async (request, reply) => sendSuccess(reply, { data: await searchPlayers(request.user.id, request.query.q) })
  );

  app.post<AddRoute>(
    "/",
    { onRequest: ownerOnly, schema: { body: { type: "object", required: ["userId"], properties: { userId: objectId } } } },
    async (request, reply) => sendSuccess(reply, { message: "Coach added", data: await addCoach(request.user.id, request.body.userId) })
  );

  app.delete<RemoveRoute>(
    "/:userId",
    { onRequest: ownerOnly, schema: { params: { type: "object", required: ["userId"], properties: { userId: objectId } } } },
    async (request, reply) => {
      await removeCoach(request.user.id, request.params.userId);
      return sendSuccess(reply, { message: "Coach removed" });
    }
  );
}
