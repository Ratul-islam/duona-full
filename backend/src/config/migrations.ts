import { Device } from "../modules/device/devices.model.js";
import { recomputeHoleCount } from "../modules/device/devices.service.js";
import { Path } from "../modules/path/path.model.js";

/**
 * Idempotent data fixes, run at startup. Each one only touches documents that still need it.
 */
export async function runMigrations() {
  // Routes saved before `holeCount` existed: highest hole index + 1.
  await Path.updateMany({ holeCount: { $exists: false } }, [
    {
      $set: {
        holeCount: {
          $add: [{ $ifNull: [{ $max: { $map: { input: "$path", in: { $arrayElemAt: ["$$this", 0] } } } }, -1] }, 1],
        },
      },
    },
  ], { updatePipeline: true });

  // Boards registered before `holeCount` existed.
  const boards = await Device.find({ holeCount: { $exists: false } }).select("_id").lean();
  for (const board of boards) await recomputeHoleCount(board._id);
}
