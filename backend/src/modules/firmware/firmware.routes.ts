import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../utils/AppError.js";
import { sendSuccess } from "../../utils/responses.js";
import {
  checkDownloadLink,
  findRelease,
  firmwareBinary,
  listReleases,
  releasesConfigured,
  type FirmwareTarget,
} from "./firmware.service.js";

type DownloadRoute = { Params: { target: FirmwareTarget; file: string }; Querystring: { exp?: string; sig?: string } };
type FlashImageRoute = { Params: { target: FirmwareTarget; version: string } };

const target = { type: "string", enum: ["master", "slave"] };
const version = { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" };

/**
 * Firmware files. Owners list releases and download full flash images to write over USB; boards download the app
 * image of an over-the-air update through the signed link in their `ota_update` command.
 */
export default async function firmwareRoutes(app: FastifyInstance) {
  const ownerOnly = app.auth({ roles: ["owner"] });

  // Every published release, newest first, and which files it has: `usb` (a full flash image, for flashing over a
  // cable) and `ota` (an app image, for over-the-air updates).
  app.get("/releases", { onRequest: ownerOnly }, async (_request: FastifyRequest, reply: FastifyReply) => {
    let list: Awaited<ReturnType<typeof listReleases>>["releases"] = [];
    let checked = true;
    try {
      const result = await listReleases();
      list = result.releases;
      // Only what version.json names: GitHub's release list couldn't be read, so older versions may be missing.
      checked = result.complete;
    } catch {
      checked = false;
    }
    return sendSuccess(reply, {
      data: {
        enabled: releasesConfigured(),
        checked,
        releases: list.map((r) => ({
          target: r.target,
          version: r.version,
          notes: r.notes,
          publishedAt: r.publishedAt,
          usb: !!r.merged,
          ota: !!r.app,
        })),
      },
    });
  });

  // A release's full flash image (bootloader, partition table and app, without the trailing empty flash), for the
  // owner app to write over USB.
  app.get<FlashImageRoute>(
    "/:target/:version/flash-image",
    {
      onRequest: ownerOnly,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: { params: { type: "object", required: ["target", "version"], properties: { target, version } } },
    },
    async (request: FastifyRequest<FlashImageRoute>, reply: FastifyReply) => {
      const release = await findRelease(request.params.target, request.params.version);
      if (!release) throw new AppError("Firmware not found", 404, "FIRMWARE_NOT_FOUND");
      const binary = await firmwareBinary(release, "merged");
      reply
        .header("Content-Type", "application/octet-stream")
        .header("Content-Length", binary.size)
        .header("Content-Disposition", `attachment; filename="${release.target}-${release.version}.bin"`)
        .header("X-Firmware-SHA256", binary.sha256)
        .header("Cache-Control", "no-store");
      return reply.send(binary.data);
    }
  );

  // Boards: the app image of an over-the-air update. They check it against the SHA-256 in the `ota_update` command.
  app.get<DownloadRoute>(
    "/:target/:file",
    {
      schema: {
        params: {
          type: "object",
          required: ["target", "file"],
          properties: { target, file: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+\\.bin$" } },
        },
        querystring: { type: "object", properties: { exp: { type: "string" }, sig: { type: "string" } } },
      },
    },
    async (request: FastifyRequest<DownloadRoute>, reply: FastifyReply) => {
      const fileVersion = request.params.file.replace(/\.bin$/, "");
      if (!checkDownloadLink(request.params.target, fileVersion, request.query.exp, request.query.sig)) {
        throw new AppError("This download link isn't valid or has expired. Start the update again.", 403, "FIRMWARE_LINK_INVALID");
      }
      const release = await findRelease(request.params.target, fileVersion);
      if (!release) throw new AppError("Firmware not found", 404, "FIRMWARE_NOT_FOUND");
      const binary = await firmwareBinary(release, "app");
      reply
        .header("Content-Type", "application/octet-stream")
        .header("Content-Length", binary.size)
        .header("X-Firmware-SHA256", binary.sha256)
        .header("Cache-Control", "no-store");
      return reply.send(binary.data);
    }
  );
}
