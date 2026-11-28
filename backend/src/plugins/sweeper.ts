import fp from "fastify-plugin";
import type { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import { sweepBoards } from "../modules/session/sweeper.js";

// How often live sessions and pending layout syncs are checked. Each pass is a couple of small queries.
const SWEEP_EVERY_MS = 5_000;

/** Runs the sweeper while the server is up. Tests call sweepBoards directly instead. */
export default fp(async function sweeperPlugin(app: FastifyInstance) {
  if (env.NODE_ENV === "test") return;

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sweepBoards();
    } catch (err) {
      app.log.error({ err }, "Sweeper pass failed");
    } finally {
      running = false;
    }
  }, SWEEP_EVERY_MS);
  timer.unref();

  app.addHook("onClose", async () => clearInterval(timer));
});
