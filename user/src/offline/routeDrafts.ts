import { pathService } from "../path/path.services";
import type { PathStep } from "../ui/routes/types";
import { getErrorMessage } from "../ui/auth/error";
import { isNetworkError, readJson, writeJson } from "./storage";

/**
 * Routes made while the server couldn't be reached. Kept on the phone and uploaded as soon as it can be
 * (syncDrafts), then they're ordinary routes.
 */
export type RouteDraft = {
  localId: string;
  name: string;
  path: PathStep[];
  isPublic: boolean;
  difficulty?: number | null;
  /** The board: its MAC (one played on), or its id (found in the board search). */
  macAddress?: string;
  deviceId?: string;
  boardName?: string;
  createdAt: string;
  /** The server refused it (not a connection problem): why. It stays until the player deletes or fixes it. */
  error?: string | null;
};

type Listener = (drafts: RouteDraft[]) => void;
const listeners = new Set<Listener>();

let currentUser = "";
const fileName = () => `route-drafts-${currentUser || "anon"}`;

/** Drafts belong to the signed-in account. */
export function setDraftsUser(userId: string) {
  if (userId === currentUser) return;
  currentUser = userId;
  emit();
}

export function listDrafts(): RouteDraft[] {
  const list = readJson<RouteDraft[]>(fileName(), []);
  return Array.isArray(list) ? list : [];
}

function save(list: RouteDraft[]) {
  writeJson(fileName(), list);
  emit();
}

function emit() {
  const list = listDrafts();
  listeners.forEach((l) => l(list));
}

export function subscribeDrafts(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function addDraft(draft: Omit<RouteDraft, "localId" | "createdAt">) {
  const full: RouteDraft = {
    ...draft,
    localId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    error: null,
  };
  save([full, ...listDrafts()]);
  return full;
}

export function removeDraft(localId: string) {
  save(listDrafts().filter((d) => d.localId !== localId));
}

const payloadOf = (d: RouteDraft) => ({
  name: d.name,
  path: d.path,
  isPublic: d.isPublic,
  ...(d.macAddress ? { macAddress: d.macAddress } : { deviceId: d.deviceId }),
  ...(d.difficulty ? { difficulty: d.difficulty } : {}),
});

let running: Promise<{ uploaded: number; failed: number }> | null = null;

/**
 * Uploads the drafts, oldest first. Stops at the first connection problem (still offline); a draft the server
 * refuses keeps its reason (`error`) and is skipped next time until it's retried by hand.
 */
export function syncDrafts(opts: { retryFailed?: boolean } = {}) {
  if (running) return running;
  running = (async () => {
    let uploaded = 0;
    let failed = 0;
    for (const draft of [...listDrafts()].reverse()) {
      if (draft.error && !opts.retryFailed) continue;
      try {
        await pathService.addNewPath(payloadOf(draft) as any);
        removeDraft(draft.localId);
        uploaded++;
      } catch (e) {
        if (isNetworkError(e)) break;
        failed++;
        save(listDrafts().map((d) => (d.localId === draft.localId ? { ...d, error: getErrorMessage(e) } : d)));
      }
    }
    return { uploaded, failed };
  })().finally(() => {
    running = null;
  });
  return running;
}
