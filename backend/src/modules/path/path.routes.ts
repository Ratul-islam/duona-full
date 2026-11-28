import { FastifyInstance } from 'fastify'
import {
  deletePath,
  getPath,
  savePath,
  updatePath,
  getPathDetails,
  getPathBoard,
  ratePathHandler,
  unratePathHandler,
  getPathHistoryHandler,
  getCreatorHistoryHandler,
  getMyProgressHandler,
  type CreatorHistoryRoute,
  type PathHistoryRoute,
  type PathIdParamsRoute,
  type RatePathRoute,
  type CreatePathRoute,
  type ListPathsRoute,
  type PathDetailsRoute,
  type PathIdBodyRoute,
  type UpdatePathRoute,
} from './path.controller.js'
import { savedPathController, type SavedListRoute, type SavedPathParamsRoute, type SavePathRoute } from './savedPath.controller.js'
import { deviceId, objectId } from '../../utils/schemas.js'

// A route is a sequence of [hole index, hand] steps; hand is 0 (left) or 1 (right).
const pathSteps = {
  type: 'array',
  minItems: 1,
  maxItems: 200,
  items: {
    type: 'array',
    minItems: 2,
    maxItems: 2,
    items: [
      { type: 'integer', minimum: 0, maximum: 999 },
      { type: 'integer', enum: [0, 1] },
    ],
  },
} as const

const pathName = { type: 'string', minLength: 1, maxLength: 16, pattern: '\\S' } as const

// 1 (beginner) to 5 (expert).
const difficulty = { type: 'integer', minimum: 1, maximum: 5 } as const

// `fitsHoles` on the list routes: only routes a board with that many active holes can play.
const fitsHoles = { type: 'integer', minimum: 0, maximum: 100000 } as const

const pageQuery = {
  page: { type: 'integer', minimum: 1, maximum: 10000 },
  limit: { type: 'integer', minimum: 1, maximum: 50 },
}

const pathIdParams = { type: 'object', required: ['pathId'], properties: { pathId: objectId } }
const pathIdBody = { type: 'object', required: ['pathId'], properties: { pathId: objectId } }

export default async function pathRoutes(app: FastifyInstance) {
  // Games, paths and profiles belong to player accounts; owner tokens are refused.
  const playerOnly = app.auth({ roles: ["user"] });

  app.post<CreatePathRoute>(
    '/',
    {
      onRequest: playerOnly,
      schema: {
        body: {
          type: 'object',
          required: ['name', 'path'],
          // The board: its MAC (one you've played on), or its id from the board search.
          anyOf: [{ required: ['macAddress'] }, { required: ['deviceId'] }],
          properties: { name: pathName, path: pathSteps, macAddress: deviceId, deviceId: objectId, isPublic: { type: 'boolean' }, difficulty },
        },
      },
    },
    savePath
  )

  app.patch<UpdatePathRoute>(
    '/',
    {
      onRequest: playerOnly,
      schema: {
        body: {
          type: 'object',
          required: ['pathId'],
          properties: { pathId: objectId, name: pathName, path: pathSteps, isPublic: { type: 'boolean' }, difficulty },
          // Older app builds also send macAddress; unknown fields are dropped, not rejected.
          additionalProperties: false,
        },
      },
    },
    updatePath
  )

  // Before "/:pathId", so these aren't read as a route id.
  app.get("/my-progress", { onRequest: playerOnly }, getMyProgressHandler);

  app.get<CreatorHistoryRoute>(
    "/history",
    {
      onRequest: playerOnly,
      schema: { querystring: { type: 'object', properties: { ...pageQuery, playerId: objectId, pathId: objectId } } },
    },
    getCreatorHistoryHandler
  );

  app.get<PathHistoryRoute>(
    "/:pathId/history",
    {
      onRequest: playerOnly,
      schema: { params: pathIdParams, querystring: { type: 'object', properties: { ...pageQuery, playerId: objectId } } },
    },
    getPathHistoryHandler
  );

  app.put<RatePathRoute>(
    "/:pathId/rating",
    {
      onRequest: playerOnly,
      schema: {
        params: pathIdParams,
        // Stars, a difficulty grade, or both.
        body: { type: 'object', minProperties: 1, properties: { stars: { type: 'integer', minimum: 1, maximum: 5 }, difficulty } },
      },
    },
    ratePathHandler
  );

  app.delete<PathIdParamsRoute>("/:pathId/rating", { onRequest: playerOnly, schema: { params: pathIdParams } }, unratePathHandler);

  app.get<PathDetailsRoute>(
    "/:pathId",
    { onRequest: playerOnly, schema: { params: pathIdParams, querystring: { type: 'object', properties: pageQuery } } },
    getPathDetails
  );

  app.get<PathDetailsRoute>("/:pathId/board", { onRequest: playerOnly, schema: { params: pathIdParams } }, getPathBoard);

  app.get<ListPathsRoute>(
    '/',
    {
      onRequest: playerOnly,
      schema: { querystring: { type: 'object', properties: { ...pageQuery, fitsHoles } } },
    },
    getPath
  )

  app.delete<PathIdBodyRoute>('/', { onRequest: playerOnly, schema: { body: pathIdBody } }, deletePath)

  app.post<SavePathRoute>("/saved", { onRequest: playerOnly, schema: { body: pathIdBody } }, savedPathController.save);

  // The ids of every route you've saved (to mark favourites). Before "/saved/:pathId".
  app.get("/saved/ids", { onRequest: playerOnly }, savedPathController.ids);

  app.delete<SavedPathParamsRoute>(
    "/saved/:pathId",
    { onRequest: playerOnly, schema: { params: pathIdParams } },
    savedPathController.unsave
  );

  app.get<SavedListRoute>(
    "/saved",
    {
      onRequest: playerOnly,
      schema: {
        querystring: { type: 'object', properties: { ...pageQuery, fitsHoles, q: { type: 'string', maxLength: 40 } } },
      },
    },
    savedPathController.list
  );

  app.get<SavedPathParamsRoute>(
    "/saved/:pathId/check",
    { onRequest: playerOnly, schema: { params: pathIdParams } },
    savedPathController.check
  );
}
