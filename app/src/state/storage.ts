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

/** Safely serialize and write a value to `localStorage`, ignoring quota/security errors. */
export function saveJson(key: string, value: unknown): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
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
