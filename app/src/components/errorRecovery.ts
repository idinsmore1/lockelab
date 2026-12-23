/**
 * Pure helpers used by the error-boundary fallbacks: describing a crash in
 * plain words, and snapshotting / clearing the app's localStorage keys in the
 * canonical `lockelab-runs-v1` export envelope.
 */
import { isPlainObject } from "../state/guards";
import { validateRunData } from "../state/runValidation";
import { RUNS_EXPORT_FORMAT, type RunsExportEnvelopeV1 } from "../state/storage";
import type { RunState } from "../types/run";

/** Every key the app persists starts with one of these (current + pre-rename). */
export const APP_STORAGE_PREFIXES = ["lockelab:", "catchem:"] as const;

export const RAW_STORAGE_EXPORT_FORMAT = RUNS_EXPORT_FORMAT;

type StorageLike = Pick<Storage, "length" | "key" | "getItem">;

export type RawStorageSnapshot = RunsExportEnvelopeV1 & {
  rawStorage: Record<string, string>;
};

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

function extractReadableRuns(
  entries: Record<string, string>,
  fallbackIso: string,
): { activeRunId: string | null; runs: RunState[] } {
  const raw = entries["lockelab:runs:v1"] ?? entries["catchem:runs:v1"];
  if (!raw) return { activeRunId: null, runs: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { activeRunId: null, runs: [] };
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.runs)) {
    return { activeRunId: null, runs: [] };
  }
  const runs: RunState[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < parsed.runs.length; i += 1) {
    const validated = validateRunData(parsed.runs[i], "strict-local");
    if (!validated.ok) continue;
    const id = validated.data.id && !seenIds.has(validated.data.id) ? validated.data.id : `run-recovered-${i + 1}`;
    seenIds.add(id);
    runs.push({
      ...validated.data,
      id,
      createdAt: validated.data.createdAt ?? fallbackIso,
    });
  }
  const activeRunId =
    typeof parsed.activeRunId === "string" && seenIds.has(parsed.activeRunId)
      ? parsed.activeRunId
      : (runs[0]?.id ?? null);
  return { activeRunId, runs };
}

/**
 * Emits a canonical `lockelab-runs-v1` export envelope containing every readable
 * run alongside a byte-for-byte `rawStorage` dump of all app-owned keys.
 */
export function buildRawStorageSnapshot(storage: StorageLike, now: Date = new Date()): RawStorageSnapshot {
  const rawStorage: Record<string, string> = {};
  for (const key of listAppStorageKeys(storage)) {
    const value = storage.getItem(key);
    if (value !== null) rawStorage[key] = value;
  }
  const exportedAt = now.toISOString();
  const { activeRunId, runs } = extractReadableRuns(rawStorage, exportedAt);
  return {
    format: RUNS_EXPORT_FORMAT,
    exportedAt,
    activeRunId,
    runs,
    rawStorage,
  };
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
