import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../utils/AppError.js";
import { sendError } from "../utils/responses.js";

export default async function errorHandler(app: FastifyInstance) {
  app.setErrorHandler((error: any, request: FastifyRequest, reply: FastifyReply) => {
    if (error.code === "FST_ERR_VALIDATION" || error.validation) {
      return sendError(reply, {
        statusCode: 400,
        code: "VALIDATION_ERROR",
        // "body/password must NOT have fewer than 8 characters" -> "password must NOT have fewer than 8 characters"
        message: String(error.message ?? "Invalid request").replace(/^(body|querystring|params|headers)\/?/, ""),
        errors: error.validation ?? [],
      });
    }

    if (error instanceof AppError) {
      return sendError(reply, { statusCode: error.statusCode, code: error.code, message: error.message });
    }

    const statusCode = typeof error.statusCode === "number" && error.statusCode >= 400 ? error.statusCode : 500;
    if (statusCode >= 500) {
      // Internal details (database errors, stack traces) stay in the logs, not in responses.
      request.log.error({ err: error }, "Unhandled error");
      return sendError(reply, { statusCode, code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." });
    }

    return sendError(reply, {
      statusCode,
      code: typeof error.code === "string" ? error.code : undefined,
      message: error.message ?? "Request failed",
    });
  });
}
