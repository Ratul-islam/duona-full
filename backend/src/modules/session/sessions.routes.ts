import type { FastifyInstance } from "fastify";
import { deviceId, objectId } from "../../utils/schemas.js";
import {
  endGame,
  disconnect,
  getAllCompletedSession,
  getUserActiveSession,
  identifyRouteHole,
  leaderboardController,
  loadPath,
  pauseGame,
  resumeGame,
  startGame,
  startGameSession,
  type HistoryRoute,
  type IdentifyHoleRoute,
  type LeaderboardRoute,
  type LoadPathRoute,
  type StartRoute,
} from "./sessions.controller.js";

export default async function sessionsRoutes(app: FastifyInstance) {
  // Games, paths and profiles belong to player accounts; owner tokens are refused.
  const playerOnly = app.auth({ roles: ["user"] });

  app.get("/active", { onRequest: playerOnly }, getUserActiveSession);

  app.post<StartRoute>(
    "/start",
    {
      onRequest: playerOnly,
      schema: {
        body: {
          type: "object",
          required: ["deviceId"],
          properties: { deviceId, deviceSecret: { type: "string", minLength: 1, maxLength: 256 } },
        },
      },
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    startGameSession
  );

  app.post<LoadPathRoute>(
    "/load-path",
    {
      onRequest: playerOnly,
      // `id` (the session) is still sent by older app builds; the caller's own live session is used.
      schema: { body: { type: "object", required: ["pathId"], properties: { pathId: objectId, id: { type: "string" } } } },
    },
    loadPath
  );

  // Blinks a hole while you build a route on the board you're connected to.
  app.post<IdentifyHoleRoute>(
    "/identify-hole",
    {
      onRequest: playerOnly,
      schema: { body: { type: "object", required: ["hole"], properties: { hole: { type: "integer", minimum: 0, maximum: 9999 } } } },
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    identifyRouteHole
  );

  // Older app builds send the board's id in the body; it's ignored in favour of the caller's live session.
  app.post("/start-game", { onRequest: playerOnly }, startGame);
  app.post("/pause-game", { onRequest: playerOnly }, pauseGame);
  app.post("/resume-game", { onRequest: playerOnly }, resumeGame);
  app.post("/end-game", { onRequest: playerOnly }, endGame);
  // Leave the board (a coach otherwise stays connected when a game ends).
  app.post("/disconnect", { onRequest: playerOnly }, disconnect);

  app.get<HistoryRoute>(
    "/",
    {
      onRequest: playerOnly,
      schema: { querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 100 } } } },
    },
    getAllCompletedSession
  );

  app.get<LeaderboardRoute>(
    "/leaderboard",
    {
      onRequest: playerOnly,
      schema: {
        querystring: {
          type: "object",
          properties: {
            page: { type: "integer", minimum: 1, maximum: 10000 },
            limit: { type: "integer", minimum: 1, maximum: 50 },
            type: { type: "string", enum: ["games", "path", "Games", "Path"] },
            // Route leaderboard only: routes a board with this many active holes can play.
            fitsHoles: { type: "integer", minimum: 0, maximum: 100000 },
            // Route leaderboard only: routes graded this difficulty (1 beginner - 5 expert).
            grade: { type: "integer", minimum: 1, maximum: 5 },
          },
        },
      },
    },
    leaderboardController
  );
}
