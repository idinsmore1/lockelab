import type { GameBundle, GameCatalog } from "../types/bundle";

let catalogCache: Promise<GameCatalog> | null = null;
const bundleCache = new Map<string, Promise<GameBundle>>();

/**
 * Fetch the catalog of available game bundles from `/games/index.json`.
 * Results are cached in memory for the lifetime of the page session.
 */
export async function fetchGameCatalog(): Promise<GameCatalog> {
  if (!catalogCache) {
    catalogCache = fetch("/games/index.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Failed to load game catalog: ${response.status} ${response.statusText}`,
          );
        }
        return (await response.json()) as GameCatalog;
      })
      .catch((error: unknown) => {
        catalogCache = null;
        throw error;
      });
  }
  return catalogCache;
}

/**
 * Fetch a compiled game bundle JSON from `/games/${bundleFile}`.
 * Results are cached in memory by `bundleFile`.
 */
export async function fetchGameBundle(bundleFile: string): Promise<GameBundle> {
  const cached = bundleCache.get(bundleFile);
  if (cached) {
    return cached;
  }

  const pending = fetch(`/games/${bundleFile}`)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(
          `Failed to load game bundle "${bundleFile}": ${response.status} ${response.statusText}`,
        );
      }
      return (await response.json()) as GameBundle;
    })
    .catch((error: unknown) => {
      bundleCache.delete(bundleFile);
      throw error;
    });

  bundleCache.set(bundleFile, pending);
  return pending;
}

/**
 * Clear all cached catalog and game bundle responses from memory.
 */
export function clearBundleCache(): void {
  catalogCache = null;
  bundleCache.clear();
}
