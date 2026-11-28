import { Types } from "mongoose";
import { Module, IHolePosition, IModule } from "./module.model.js";

/**
 * 1. SYNC ENTIRE LAYOUT
 * Replaces the entire holePositions array with the exact layout from the frontend.
 */
export async function syncModuleLayout(
  moduleId: string | Types.ObjectId,
  newLayout: IHolePosition[]
): Promise<IModule | null> {
  return await Module.findByIdAndUpdate(
    moduleId,
    { $set: { holePositions: newLayout } },
    { new: true, runValidators: true }
  );
}

/**
 * 2. ADD A SINGLE HOLE
 * Pushes a new hole coordinate into the array.
 */
export async function addHoleToModule(
  moduleId: string | Types.ObjectId,
  newHole: IHolePosition
): Promise<IModule | null> {
  return await Module.findByIdAndUpdate(
    moduleId,
    { $push: { holePositions: newHole } },
    { new: true, runValidators: true }
  );
}
export async function getHolePositionsByModuleId(
  hardwareId: string
): Promise<IHolePosition[] | null> {
  // Using findOne with hardwareId
  const module = await Module.findOne({ hardwareId })
    .select('holePositions')
    .lean<IModule>();

  return module ? module.holePositions : null;
}


export async function getAllConnectedModule(
  id: Types.ObjectId
): Promise<IHolePosition[] | null> {
  // Using findOne with hardwareId
  const module = await Module.find({ _id:id })
    .lean<IModule>();

  return module ? module.holePositions : null;
}
/**
 * 3. UPDATE A SINGLE HOLE POSITION
 * Targets a specific hole by its 'index' and updates its x and y values.
 */
export async function updateHolePosition(
  moduleId: string | Types.ObjectId,
  index: number,
  updates: { x?: number; y?: number }
): Promise<IModule | null> {
  
  const setPayload: Record<string, any> = {};
  if (updates.x !== undefined) setPayload["holePositions.$.x"] = updates.x;
  if (updates.y !== undefined) setPayload["holePositions.$.y"] = updates.y;

  return await Module.findOneAndUpdate(
    { 
      _id: moduleId, 
      "holePositions.index": index 
    },
    { $set: setPayload },
    { new: true }
  );
}

/**
 * 4. DELETE A SINGLE HOLE
 * Removes a hole from the layout based on its index.
 */
export async function deleteHoleFromModule(
  moduleId: string | Types.ObjectId,
  index: number
): Promise<IModule | null> {
  return await Module.findByIdAndUpdate(
    moduleId,
    { $pull: { holePositions: { index: index } } },
    { new: true }
  );
}