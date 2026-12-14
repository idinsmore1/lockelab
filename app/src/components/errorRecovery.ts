/**
 * Pure helpers used by the error-boundary fallbacks: describing a crash in
 * plain words, and snapshotting / clearing the app's localStorage keys.
 */

/** Every key the app persists starts with one of these (current + pre-rename). */
export const APP_STORAGE_PREFIXES = ["lockelab:", "catchem:"] as const;

export const RAW_STORAGE_EXPORT_FORMAT = "lockelab-raw-storage-v1";

type StorageLike = Pick<Storage, "length" | "key" | "getItem">;

export interface RawStorageSnapshot {
  format: typeof RAW_STORAGE_EXPORT_FORMAT;
  exportedAt: string;
  /** Raw, unparsed string values so even corrupted JSON is preserved byte-for-byte. */
  entries: Record<string, string>;
}

const isAppKey = (key: string): boolean => APP_STORAGE_PREFIXES.some((p) => key.startsWith(p));

/** Lists every localStorage key owned by the app, sorted for stable output. */
export function listAppStorageKeys(storage: StorageLike): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && isAppKey(key)) keys.push(key);
  }
  return keys.sort();
}

/** Copies every app-owned localStorage entry verbatim. */
export function buildRawStorageSnapshot(storage: StorageLike, now: Date = new Date()): RawStorageSnapshot {
  const entries: Record<string, string> = {};
  for (const key of listAppStorageKeys(storage)) {
    const value = storage.getItem(key);
    if (value !== null) entries[key] = value;
  }
  return { format: RAW_STORAGE_EXPORT_FORMAT, exportedAt: now.toISOString(), entries };
}

export function rawStorageSnapshotFilename(now: Date = new Date()): string {
  return `lockelab-saved-data-backup-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
}

export interface DescribedError {
  /** One plain-language sentence suitable as a heading/lead. */
  summary: string;
  /** The raw technical message for bug reports. */
  detail: string;
  /** True when the failure is a code chunk that could not be downloaded (stale deploy/offline). */
  isChunkLoadError: boolean;
}

const CHUNK_LOAD_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Loading chunk [\w-]+ failed/i,
  /Unable to preload CSS/i,
];

/** Turns any thrown value into plain-language text for the fallback UI. */
export function describeError(error: unknown): DescribedError {
  let detail: string;
  if (error instanceof Error) detail = error.message ? `${error.name}: ${error.message}` : error.name;
  else if (typeof error === "string") detail = error;
  else {
    try {
      detail = JSON.stringify(error) ?? String(error);
    } catch {
      detail = String(error);
    }
  }
  const isChunkLoadError = CHUNK_LOAD_PATTERNS.some((re) => re.test(detail));
  const summary = isChunkLoadError
    ? "Part of the app could not be downloaded. This usually means you are offline or LockeLab was just updated. Reloading normally fixes it."
    : "Something in this screen hit an unexpected problem and stopped drawing. Your saved runs have not been changed.";
  return { summary, detail, isChunkLoadError };
}
