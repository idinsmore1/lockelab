function getStorage(): Storage | undefined {
  try {
    return typeof globalThis !== "undefined" ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Safely read and parse a JSON value from `localStorage`, passing `null` to
 * `parse` when storage is unavailable or reading fails.
 */
export function loadJson<T>(key: string, parse: (raw: string | null) => T): T {
  const storage = getStorage();
  if (!storage) {
    return parse(null);
  }
  try {
    return parse(storage.getItem(key));
  } catch {
    return parse(null);
  }
}

/**
 * Safely serialize and write a value to `localStorage`, ignoring quota or
 * restricted-environment errors.
 */
export function saveJson(key: string, value: unknown): boolean {
  const storage = getStorage();
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
