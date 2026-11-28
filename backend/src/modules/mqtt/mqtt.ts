import fp from "fastify-plugin";
import type { FastifyInstance } from "fastify";
import { createMqttClient } from "./mqttClient.js";
import { handleMqttMessage } from "./mqtt.handler.js";

/**
 * Messages from one board are handled one at a time, in the order they arrived; different boards run in
 * parallel. A board's messages depend on each other (a game's final score, then "I'm idle now"), and
 * handling them concurrently could apply them out of order.
 */
const perBoard = new Map<string, Promise<void>>();

function inOrder(topic: string, task: () => Promise<void>) {
  const board = topic.split("/")[1] ?? "";
  const run = (perBoard.get(board) ?? Promise.resolve()).then(task, task);
  perBoard.set(board, run);
  void run.finally(() => {
    if (perBoard.get(board) === run) perBoard.delete(board);
  });
}

export default fp(async function mqttPlugin(app: FastifyInstance) {
  const client = createMqttClient();

  // The only message listener: every inbound message is handled exactly once.
  client.on("message", async (topic: string, payload: Buffer, packet: { retain?: boolean }) => {
    const raw = payload.toString("utf8");
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      app.log.warn({ topic }, "Ignoring MQTT message that isn't JSON");
      return;
    }

    inOrder(topic, async () => {
      try {
        // Retained messages are the broker replaying an old state (e.g. after the backend restarts).
        await handleMqttMessage(topic, msg, app.log, { retained: !!packet?.retain });
      } catch (err) {
        app.log.error({ err, topic }, "MQTT handler failed");
      }
    });
  });

  app.addHook("onClose", async () => {
    await new Promise<void>((resolve) => client.end(false, {}, () => resolve()));
  });
});
