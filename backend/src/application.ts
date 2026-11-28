import Fastify, { type FastifyRequest } from "fastify";
import AutoLoad from "@fastify/autoload";
import rateLimit from "@fastify/rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { runMigrations } from "./config/migrations.js";
import websocket from "@fastify/websocket";

import mqttPlugin from "./modules/mqtt/mqtt.js";
import legalRoutes from "./modules/legal/legal.js";


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// WebSocket clients may pass their access token as ?token=; keep it out of the logs.
const redactUrl = (url: string) => url.replace(/([?&]token=)[^&]*/gi, "$1[redacted]");

// Clients only send small commands on the socket. Without a limit, ws buffers up to 100 MiB per message.
const MAX_SOCKET_MESSAGE_BYTES = 16 * 1024;

export async function buildApp() {
  const app = Fastify({
    trustProxy: env.TRUST_PROXY,
    logger: {
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: redactUrl(request.url),
          remoteAddress: request.ip,
        }),
      },
    },
  });

  await connectDB();
  await runMigrations();

  // Routes can tighten this through `config.rateLimit` (the auth routes do).
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute" });

  await app.register(websocket, { options: { maxPayload: MAX_SOCKET_MESSAGE_BYTES } });

  await app.register(mqttPlugin);

  await app.register(AutoLoad, {
    dir: path.join(__dirname, "plugins"),
    encapsulate: false,
    matchFilter: (p) => p.endsWith(".ts") || p.endsWith(".js"),
  });

  // The Privacy Policy and Terms page (/legal), opened from both apps' "Privacy & Terms" button.
  await app.register(legalRoutes);

  await app.register(AutoLoad, {
    dir: path.join(__dirname, "modules"),
    matchFilter:  (p) => /\.routes\.(ts|js)$/.test(p),
    options: { prefix: "/api/v1" },
  });

  return app;
}
