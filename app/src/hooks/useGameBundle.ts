import { useCallback, useEffect, useState } from "react";
import { fetchGameBundle, fetchGameCatalog } from "../data/loader";
import type { GameBundle, GameCatalog } from "../types/bundle";

export interface UseGameBundleResult {
  catalog: GameCatalog | null;
  catalogError: string | null;
  bundle: GameBundle | null;
  bundleError: string | null;
  setBundle: (bundle: GameBundle | null) => void;
  /** Re-attempts whichever of the catalog / bundle fetches failed (e.g. after going back online). */
  retry: () => void;
}

export function useGameBundle(activeGameId: string | null): UseGameBundleResult {
  const [catalog, setCatalog] = useState<GameCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<GameBundle | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setCatalogError(null);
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
  }, [attempt]);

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
        if (cancelled) return;
        // A bundle that is malformed or belongs to another game would otherwise leave "Loading…" up forever.
        if (loaded?.meta?.id !== activeGameId) {
          setBundleError(`The data file for '${activeGameId}' is invalid or belongs to a different game.`);
          setBundle(null);
          return;
        }
        setBundle(loaded);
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
  }, [catalog, activeGameId, attempt]);

  const matchingBundle =
    bundle && activeGameId && bundle.meta.id === activeGameId ? bundle : null;
  return { catalog, catalogError, bundle: matchingBundle, bundleError, setBundle, retry };
}
