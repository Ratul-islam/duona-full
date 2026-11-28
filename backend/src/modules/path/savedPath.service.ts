import { Types } from "mongoose";
import { SavedPath } from "./savedPath.model.js";
import { Path } from "./path.model.js";
import { AppError } from "../../utils/AppError.js";
import { playabilityOnOwnArenas } from "./routeLayout.service.js";

function toObjectId(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new AppError("Invalid id", 400, "VALIDATION_ERROR");
  return new Types.ObjectId(id);
}

export type SavedPathDTO = {
  _id: string;
  pathId: string;
  ownerId: string;
  userId: string;
  name: string;
  path: any[];
  originDeleted: boolean;
  createdAt: string;
  updatedAt: string;
};

export const savedPathService = {
  async savePath(params: { userId: string; pathId: string }) {
    const userId = toObjectId(params.userId);
    const pathId = toObjectId(params.pathId);

    const original = await Path.findById(pathId).lean();
    // Other players' private paths look exactly like paths that don't exist.
    if (!original || (!original.isPublic && String(original.userId) !== String(userId))) {
      throw new AppError("Path not found", 404, "PATH_NOT_FOUND");
    }

    const ownerId = original.userId;
    const snapshotName = String(original.name ?? "");
    const snapshotPath = Array.isArray(original.path) ? original.path : [];

    const existing = await SavedPath.findOne({ userId, pathId }).lean();
    if (existing) return existing;

    try {
      const doc = await SavedPath.create({ userId, pathId, ownerId, snapshotName, snapshotPath, originDeleted: false });
      await Path.updateOne({ _id: pathId }, { $inc: { savesCount: 1 } });
      return doc.toObject();
    } catch (err) {
      // Saved twice at once: the other request created it (and counted it).
      if ((err as { code?: number })?.code === 11000) return SavedPath.findOne({ userId, pathId }).lean();
      throw err;
    }
  },

  async unsavePath(params: { userId: string; pathId: string }) {
    const userId = toObjectId(params.userId);
    const pathId = toObjectId(params.pathId);
    // Keyed like save and check: by the saved path's id, not the bookmark's own _id.
    const { deletedCount } = await SavedPath.deleteOne({ userId, pathId });
    if (deletedCount) await Path.updateOne({ _id: pathId, savesCount: { $gt: 0 } }, { $inc: { savesCount: -1 } });
    return { ok: true };
  },
  
  async listSaved(params: { userId: string; page?: number; limit?: number; q?: string; fitsHoles?: number }) {
    const userId = toObjectId(params.userId);

    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit ?? 10)));
    const skip = (page - 1) * limit;

    const q = String(params.q ?? "").trim();

    // 1. Build the Aggregation Pipeline
    const pipeline: any[] = [
      { $match: { userId } },
      {
        $lookup: {
          from: "paths",
          localField: "pathId",
          foreignField: "_id",
          as: "pathDoc",
        },
      },
      {
        $unwind: {
          path: "$pathDoc",
          preserveNullAndEmptyArrays: true,
        },
      },
      { $project: { "pathDoc.anchors": 0, "pathDoc.layout": 0 } },
    ];

    // 2. Search by name
    if (q) {
      const regexQuery = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      pipeline.push({ $match: { $or: [{ snapshotName: regexQuery }, { "pathDoc.name": regexQuery }] } });
    }

    // 3. Only routes the connected board has enough holes for
    if (params.fitsHoles !== undefined) {
      pipeline.push({ $match: { "pathDoc.holeCount": { $lte: params.fitsHoles } } });
    }

    // 4. Execute Count and Pagination Concurrently
    const [totalResult, rows] = await Promise.all([
      SavedPath.aggregate([...pipeline, { $count: "total" }]),
      SavedPath.aggregate([
        ...pipeline,
        { $sort: { createdAt: -1 } },
        { $skip: skip },
        { $limit: limit }
      ])
    ]);

    const total = totalResult.length > 0 ? totalResult[0].total : 0;

    // Whether each route still lines up with its arena (peg boards moved or removed since it was made).
    const playability = await playabilityOnOwnArenas(rows.filter((r: any) => r.pathDoc).map((r: any) => r.pathId));

    // 5. Map the Data to your DTO
    const data = rows.map((r: any) => {
      const live = r.pathDoc;
      // If the author has since made the path private, the saver keeps the copy they saved, not later edits.
      const useLive = !!live && (live.isPublic || String(live.userId) === String(userId));

      return {
        _id: String(r._id),
        pathId: String(r.pathId),
        ownerId: String(r.ownerId),
        userId: String(r.userId),
        name: useLive ? String(live.name ?? "") : String(r.snapshotName ?? ""),
        path: useLive 
          ? (Array.isArray(live.path) ? live.path : []) 
          : (Array.isArray(r.snapshotPath) ? r.snapshotPath : []),
        
        holeCount: live ? Number(live.holeCount ?? 0) : 0,
        savesCount: live ? Number(live.savesCount ?? 0) : 0,
        // What the route card shows: visibility, ranking and difficulty (the live route's).
        isPublic: !!live?.isPublic,
        ratingAvg: live ? Number(live.ratingAvg ?? 0) : 0,
        ratingCount: live ? Number(live.ratingCount ?? 0) : 0,
        verified: !!live?.verified,
        grade: live?.grade ?? live?.difficulty ?? null,

        // The arena it was made on (whether it's playable is about that arena).
        deviceId: live?.deviceId ? String(live.deviceId) : null,
        originDeleted: !live,
        playable: live ? (playability.get(String(r.pathId))?.playable ?? true) : null,
        unplayableReason: live ? (playability.get(String(r.pathId))?.reason ?? null) : null,
        createdAt: String(r.createdAt ?? ""),
        updatedAt: String(r.updatedAt ?? ""),
      };
    });

    return {
      data,
      meta: {
        page,
        limit,
        total,
        hasMore: skip + data.length < total,
      },
    };
  },

  /** Every route the player has saved (ids), so the app can mark its favourites anywhere. */
  async savedIds(userId: string) {
    const rows = await SavedPath.find({ userId: toObjectId(userId) }).select("pathId").sort({ createdAt: -1 }).limit(1000).lean();
    return rows.map((r) => String(r.pathId));
  },

  async isSaved(params: { userId: string; pathId: string }) {
    const userId = toObjectId(params.userId);
    const pathId = toObjectId(params.pathId);

    const found = await SavedPath.findOne({ userId, pathId }).lean();
    return { isSaved: !!found };
  },
};
