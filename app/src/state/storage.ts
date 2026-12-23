import type { PersistedRunsV1, RunState } from "../types/run";

function getStorage(): Storage | undefined {
  try {
    return typeof globalThis !== "undefined" ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read a raw string from `localStorage`, migrating from `legacyKey` to `key`
 * when `key` is absent (`null`) and `legacyKey` is present.
 */
export function readWithLegacyMigration(key: string, legacyKey?: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const current = storage.getItem(key);
    if (current !== null || !legacyKey) return current;
    const legacy = storage.getItem(legacyKey);
    if (legacy === null) return null;
    try {
      storage.setItem(key, legacy);
      storage.removeItem(legacyKey);
    } catch {
      // Preserve in-memory read even if migrating/removing fails (e.g. quota)
    }
    return legacy;
  } catch {
    return null;
  }
}

/** Safely read and parse a JSON value from `localStorage`, passing `null` when unavailable. */
export function loadJson<T>(
  key: string,
  parse: (raw: string | null) => T,
  legacyKey?: string,
): T {
  return parse(readWithLegacyMigration(key, legacyKey));
}

/** Safely write a raw string to `localStorage`, ignoring quota/security errors. */
export function saveRaw(key: string, raw: string): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

/** Safely serialize and write a value to `localStorage`, ignoring quota/security errors. */
export function saveJson(key: string, value: unknown): boolean {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false;
  }
  return saveRaw(key, raw);
}

/** Safely remove keys from `localStorage`, ignoring restricted-environment errors. */
export function removeStorageKeys(...keys: string[]): void {
  const storage = getStorage();
  if (!storage) return;
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
}

/** Safely list the `localStorage` keys that start with `prefix`. */
export function listStorageKeys(prefix: string): string[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(prefix)) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

export const RUNS_EXPORT_FORMAT = "lockelab-runs-v1" as const;

export interface RunsExportEnvelopeV1 {
  format: typeof RUNS_EXPORT_FORMAT;
  exportedAt: string;
  activeRunId: string | null;
  runs: RunState[];
  /** Optional raw localStorage/unreadable payload preserved by emergency recovery downloads. */
  rawStorage?: Record<string, string>;
}

let persistentStorageRequested = false;

/**
 * Request persistent site storage so browsers do not evict local-first runs or
 * IndexedDB save handles under disk pressure or 7-day script-storage policies.
 */
export function requestPersistentStorage(): void {
  if (persistentStorageRequested) return;
  persistentStorageRequested = true;
  try {
    void globalThis.navigator?.storage?.persist?.()?.catch?.(() => {});
  } catch {
    // Ignore unsupported or restricted storage environments
  }
}

/** @internal */
export function resetPersistentStorageRequestForTests(): void {
  persistentStorageRequested = false;
}

export const exportAllRunsToJson = (state: PersistedRunsV1): string =>
  JSON.stringify(
    {
      format: RUNS_EXPORT_FORMAT,
      exportedAt: new Date().toISOString(),
      activeRunId: state.activeRunId,
      runs: state.runs,
    } satisfies RunsExportEnvelopeV1,
    null,
    2,
  );

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadJsonFile(filename: string, json: string): void {
  downloadBlob(filename, new Blob([json], { type: "application/json;charset=utf-8" }));
}
