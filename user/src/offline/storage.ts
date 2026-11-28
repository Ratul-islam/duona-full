import { File, Paths } from "expo-file-system";

/**
 * Small JSON files in the app's documents folder: what the app needs offline (boards played on, routes made
 * offline). Reads and writes never throw: a missing or unreadable file gives `fallback`, and a failed write
 * keeps the value in memory for this run.
 */
const memory = new Map<string, unknown>();

function fileFor(name: string) {
  return new File(Paths.document, `${name}.json`);
}

export function readJson<T>(name: string, fallback: T): T {
  if (memory.has(name)) return memory.get(name) as T;
  try {
    const file = fileFor(name);
    if (!file.exists) return fallback;
    const value = JSON.parse(file.textSync()) as T;
    memory.set(name, value);
    return value;
  } catch {
    return fallback;
  }
}

export function writeJson(name: string, value: unknown) {
  memory.set(name, value);
  try {
    const file = fileFor(name);
    if (!file.exists) file.create();
    file.write(JSON.stringify(value));
  } catch {
    // Kept in memory: still works until the app closes.
  }
}

export function removeJson(name: string) {
  memory.delete(name);
  try {
    const file = fileFor(name);
    if (file.exists) file.delete();
  } catch {
    // Nothing to do.
  }
}

/** The request never got an answer (no internet, server unreachable): worth keeping the work and trying later. */
export function isNetworkError(e: any) {
  return !!e?.isAxiosError && !e.response;
}
