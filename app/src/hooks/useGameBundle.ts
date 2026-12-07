import { useEffect, useState } from "react";
import { fetchGameBundle, fetchGameCatalog } from "../data/loader";
import type { GameBundle, GameCatalog } from "../types/bundle";

export interface UseGameBundleResult {
  catalog: GameCatalog | null;
  catalogError: string | null;
  bundle: GameBundle | null;
  bundleError: string | null;
  setBundle: (bundle: GameBundle | null) => void;
}

/**
 * Loads the game catalog on mount and fetches the active run's GameBundle
 * whenever `activeGameId` changes.
 */
export function useGameBundle(activeGameId: string | null): UseGameBundleResult {
  const [catalog, setCatalog] = useState<GameCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<GameBundle | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchGameCatalog()
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCatalogError(err instanceof Error ? err.message : "Failed to load game catalog.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!catalog || !activeGameId) {
      setBundle(null);
      return;
    }
    const entry = catalog.games.find((g) => g.id === activeGameId);
    if (!entry) {
      setBundleError(`Game '${activeGameId}' was not found in the compiled catalog.`);
      setBundle(null);
      return;
    }

    let cancelled = false;
    setBundleError(null);
    setBundle((prev) => (prev?.meta.id === activeGameId ? prev : null));
    fetchGameBundle(entry.bundle_file)
      .then((loaded) => {
        if (!cancelled) setBundle(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setBundleError(err instanceof Error ? err.message : "Failed to load game bundle.");
          setBundle(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [catalog, activeGameId]);

  const matchingBundle = bundle && activeGameId && bundle.meta.id === activeGameId ? bundle : null;

  return { catalog, catalogError, bundle: matchingBundle, bundleError, setBundle };
}
