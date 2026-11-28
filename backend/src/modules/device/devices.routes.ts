import { FastifyInstance } from 'fastify';
import * as device from './devices.controller.js';
import type {
  ArrangementRoute,
  DeviceRoute,
  FirmwareInfoRoute,
  FirmwareUpdateRoute,
  HolePositionsRoute,
  HoleRoute,
  ModuleRoute,
  ModuleStateRoute,
  PairingRoute,
  PegThresholdsRoute,
  PegPaddingRoute,
  RegisterModuleRoute,
  RenameRoute,
  BoardSearchRoute,
  TroubleshootRoute,
} from './devices.controller.js';
import { wsAdd, wsRemove, wsBroadcastToUser } from '../ws/ws.hub.js';
import { deviceId, hardwareId, holeIndex, slaveIdx } from '../../utils/schemas.js';
import { getDevicesByOwner, MAX_PEG_PADDING, MAX_PEG_THRESHOLD, MIN_PEG_PADDING, MIN_PEG_THRESHOLD } from './devices.service.js';
import { findActiveSession, liveStatus } from '../session/sessions.services.js';

const params = (properties: Record<string, unknown>) => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
});

const deviceParams = params({ macAddress: deviceId });
const moduleParams = params({ macAddress: deviceId, hardwareId });

const body = (required: string[], properties: Record<string, unknown>) => ({
  type: 'object',
  required,
  properties,
});

export default async function deviceRoutes(app: FastifyInstance) {
  const signedIn = app.auth();
  const ownerOnly = app.auth({ roles: ["owner"] });
  const playerOnly = app.auth({ roles: ["user"] });
  // Browsers and some native clients can't set headers on a WebSocket upgrade.
  const liveSocket = app.auth({ allowQueryToken: true });

  // ---------- Player ----------

  app.get("/connected", { onRequest: playerOnly }, device.getConnectedDevice);
  // Boards the player has played on, with their layouts: to make routes away from the board.
  app.get("/played", { onRequest: playerOnly }, device.getPlayedBoards);
  // Every listed board, searched by name, gym, city or country: to make routes for any board.
  app.get<BoardSearchRoute>(
    "/search",
    {
      onRequest: playerOnly,
      schema: {
        querystring: {
          type: "object",
          properties: {
            q: { type: "string", maxLength: 60 },
            page: { type: "integer", minimum: 1, maximum: 1000 },
            limit: { type: "integer", minimum: 1, maximum: 30 },
          },
        },
      },
    },
    device.searchBoardsHandler
  );

  // ---------- Owner: boards ----------

  app.get('/', { onRequest: ownerOnly }, device.listDevices);

  app.get<DeviceRoute>('/:macAddress', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.getDevice);

  app.put<RenameRoute>(
    '/:macAddress',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: {
          type: 'object',
          minProperties: 1,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 60, pattern: '\\S' },
            gym: { type: 'string', maxLength: 60 },
            city: { type: 'string', maxLength: 60 },
            country: { type: 'string', maxLength: 60 },
            isListed: { type: 'boolean' },
          },
        },
      },
    },
    device.updateDeviceInfo
  );

  app.delete<DeviceRoute>('/:macAddress', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.removeDevice);

  app.post<PairingRoute>(
    '/:macAddress/pairing',
    { onRequest: ownerOnly, schema: { params: deviceParams, body: body(['enable'], { enable: { type: 'boolean' } }) } },
    device.togglePairingMode
  );

  app.post<DeviceRoute>('/:macAddress/sync', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.syncLayout);

  // Peg detection: how far a sensor must move up (right hand) or down (left hand) from empty.
  const pegThreshold = { type: 'integer', minimum: MIN_PEG_THRESHOLD, maximum: MAX_PEG_THRESHOLD };
  app.put<PegThresholdsRoute>(
    '/:macAddress/peg-thresholds',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: {
          ...body(['right', 'left'], { right: pegThreshold, left: pegThreshold, rightUp: { type: 'boolean' } }),
          additionalProperties: false,
        },
      },
    },
    device.updatePegThresholds
  );

  // Left-hand padding: how far above the left value still counts as left.
  app.put<PegPaddingRoute>(
    '/:macAddress/peg-padding',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: {
          ...body(['padding'], { padding: { type: 'integer', minimum: MIN_PEG_PADDING, maximum: MAX_PEG_PADDING } }),
          additionalProperties: false,
        },
      },
    },
    device.updatePegPadding
  );

  // Firmware: what the board and its modules run, newer releases, and installing one (OTA).
  app.get<FirmwareInfoRoute>(
    '/:macAddress/firmware',
    {
      onRequest: ownerOnly,
      schema: { params: deviceParams, querystring: { type: 'object', properties: { refresh: { type: 'string' } } } },
    },
    device.getFirmware
  );
  app.post<FirmwareUpdateRoute>(
    '/:macAddress/firmware/update',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: {
          ...body(['target'], { target: { type: 'string', enum: ['master', 'module'] }, hardwareId }),
          additionalProperties: false,
        },
      },
    },
    device.startFirmwareUpdate
  );

  // The QR code players scan to play: show it, or replace it with a new one.
  app.get<DeviceRoute>('/:macAddress/qr', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.getBoardQr);
  app.post<DeviceRoute>('/:macAddress/qr', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.newBoardQr);

  // ---------- Owner: modules ----------

  app.get<DeviceRoute>(
    '/:macAddress/modules',
    // Players read this too, for the board they're playing on (to draw it).
    { onRequest: signedIn, schema: { params: deviceParams } },
    device.getDeviceModules
  );

  app.post<RegisterModuleRoute>(
    '/:macAddress/modules',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: body(['hardwareId', 'moduleType'], {
          hardwareId,
          moduleType: { type: 'string', minLength: 1, maxLength: 40 },
          // Accepted for older app builds; the server always assigns the next free index.
          index: { type: 'number' },
        }),
      },
    },
    device.registerModule
  );

  app.delete<ModuleRoute>('/:macAddress/modules/:hardwareId', { onRequest: ownerOnly, schema: { params: moduleParams } }, device.deleteModule);

  app.post<ModuleRoute>('/:macAddress/modules/:hardwareId/identify', { onRequest: ownerOnly, schema: { params: moduleParams } }, device.identifyModule);

  app.put<ModuleStateRoute>(
    '/:macAddress/modules/:hardwareId/state',
    { onRequest: ownerOnly, schema: { params: moduleParams, body: body(['isActive'], { isActive: { type: 'boolean' } }) } },
    device.setModuleState
  );

  app.post<HoleRoute>(
    '/:macAddress/modules/:hardwareId/holes/:index/identify',
    { onRequest: ownerOnly, schema: { params: params({ macAddress: deviceId, hardwareId, index: holeIndex }) } },
    device.identifyHole
  );

  app.post<HoleRoute>(
    '/:macAddress/modules/:hardwareId/holes/:index/light',
    { onRequest: ownerOnly, schema: { params: params({ macAddress: deviceId, hardwareId, index: holeIndex }) } },
    device.lightHole
  );

  app.put<HolePositionsRoute>(
    '/:macAddress/modules/:hardwareId/holes/positions',
    {
      onRequest: ownerOnly,
      schema: {
        params: moduleParams,
        body: body(['holePositions'], {
          holePositions: {
            type: 'array',
            // One hole per sensor at most.
            maxItems: 12,
            items: {
              type: 'object',
              required: ['index', 'x', 'y'],
              additionalProperties: false,
              properties: {
                index: holeIndex,
                x: { type: 'number', minimum: -100000, maximum: 100000 },
                y: { type: 'number', minimum: -100000, maximum: 100000 },
              },
            },
          },
          slaveIdx,
        }),
      },
    },
    device.saveHolePositions
  );

  // Where each module sits on the board (moved and turned freely by the owner). Positions only.
  app.put<ArrangementRoute>(
    '/:macAddress/modules/arrangement',
    {
      onRequest: ownerOnly,
      schema: {
        params: deviceParams,
        body: body(['modules'], {
          modules: {
            type: 'array',
            minItems: 1,
            maxItems: 64,
            items: {
              type: 'object',
              required: ['hardwareId', 'holePositions'],
              additionalProperties: false,
              properties: {
                hardwareId,
                holePositions: {
                  type: 'array',
                  maxItems: 12,
                  items: {
                    type: 'object',
                    required: ['index', 'x', 'y'],
                    additionalProperties: false,
                    properties: {
                      index: holeIndex,
                      x: { type: 'number', minimum: -100000, maximum: 100000 },
                      y: { type: 'number', minimum: -100000, maximum: 100000 },
                    },
                  },
                },
              },
            },
          },
        }),
      },
    },
    device.saveArrangement
  );

  app.get<ModuleRoute>(
    '/:macAddress/modules/:hardwareId/holes/positions',
    { onRequest: ownerOnly, schema: { params: moduleParams } },
    device.getHolePositions
  );

  // ---------- Owner: troubleshooting ----------

  app.get<DeviceRoute>('/:macAddress/troubleshoot', { onRequest: ownerOnly, schema: { params: deviceParams } }, device.troubleshootAllModules);

  app.post<TroubleshootRoute>(
    '/:macAddress/troubleshoot/:hardwareId',
    {
      onRequest: ownerOnly,
      schema: {
        params: moduleParams,
        body: body(['type', 'slaveIdx'], { type: { type: 'string', enum: ['led', 'sensor', 'exit'] }, slaveIdx }),
      },
    },
    device.troubleshootModule
  );

  // ---------- Live socket (owners and players) ----------

  app.get(
    "/live",
    { websocket: true, onRequest: liveSocket },
    async (connection: any, req) => {
      const socket = connection?.socket ?? connection;

      if (!socket || typeof socket.on !== "function") {
        app.log.error("WS socket missing on connection");
        return;
      }

      // Set by the liveSocket guard before the upgrade.
      const user = req.user;
      if (!user?.id) {
        socket.close?.(1008, "Unauthorized");
        return;
      }

      wsAdd(user.id, socket, user.sid, user.role);

      // Current state on connect: the owner's boards, or the player's board and game.
      try {
        if (user.role === "owner") {
          socket.send(JSON.stringify({ type: "devices_snapshot", data: await getDevicesByOwner(user.id), ts: Date.now() }));
        } else {
          const session = await findActiveSession(user.id);
          const data = session?.deviceId ? await liveStatus(session.toObject() as any) : null;
          socket.send(JSON.stringify({ type: "device_snapshot", data, ts: Date.now() }));
        }
      } catch (err) {
        app.log.error({ err }, "Failed to send initial snapshot");
      }

      const keepAlive = setInterval(() => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify({ type: "ping", ts: Date.now() }));
        }
      }, 25000);

      const cleanUp = () => {
        clearInterval(keepAlive);
        wsRemove(user.id, socket);
      };
      socket.on("close", cleanUp);
      socket.on("error", cleanUp);
    }
  );
}

export { wsBroadcastToUser };
