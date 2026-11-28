import type { IModule, IModuleStatus } from "../../masterDevice/msterDevice.types";

/**
 * Whether a module (a slave board) can be reached: it answers its board, and the board itself is online.
 * "unknown": the board is online but its firmware doesn't report its modules yet.
 */
export type ModuleLink = "online" | "offline" | "unknown";

export function moduleLink(module: Pick<IModule, "isOnline"> | Pick<IModuleStatus, "isOnline">, boardOnline: boolean): ModuleLink {
  if (!boardOnline) return "offline";
  if (module.isOnline === true) return "online";
  if (module.isOnline === false) return "offline";
  return "unknown";
}

export const MODULE_LINK_LABEL: Record<ModuleLink, string> = {
  online: "Online",
  offline: "Offline",
  unknown: "Status unknown",
};

/** Applies a board's `module_status` update to a list of modules (matched by hardware id). */
export function applyModuleStatus<T extends { hardwareId: string; isOnline?: boolean | null; lastSeenAt?: string | null }>(
  list: T[],
  statuses: IModuleStatus[]
): T[] {
  const byId = new Map(statuses.map((st) => [st.hardwareId, st]));
  return list.map((m) => {
    const st = byId.get(m.hardwareId);
    return st ? { ...m, isOnline: st.isOnline ?? undefined, lastSeenAt: st.lastSeenAt ?? m.lastSeenAt } : m;
  });
}
