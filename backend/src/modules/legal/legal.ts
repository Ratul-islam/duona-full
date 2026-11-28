import type { FastifyInstance } from "fastify";
import { LEGAL_HTML } from "./legal.page.js";

/**
 * The Privacy Policy and Terms & Conditions, on one page at /legal (outside /api/v1: it's a web page). /privacy
 * and /terms lead to its two halves. Public, cacheable for an hour.
 */
export default async function legalRoutes(app: FastifyInstance) {
  app.get("/legal", async (_request, reply) =>
    reply.type("text/html; charset=utf-8").header("Cache-Control", "public, max-age=3600").send(LEGAL_HTML)
  );
  app.get("/privacy", async (_request, reply) => reply.redirect("/legal#privacy"));
  app.get("/terms", async (_request, reply) => reply.redirect("/legal#terms"));
}
