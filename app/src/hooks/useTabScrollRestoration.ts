import { useEffect, useRef } from "react";

/**
 * Remembers and restores vertical window scroll position per active view key
 * (e.g. `tracker:<tabId>`, `calc`, `editor`) so swiping back and forth between
 * tabs returns the user to where they left off.
 */
export function useTabScrollRestoration(viewKey: string, validKeys: ReadonlySet<string>): void {
  const positionsRef = useRef<Map<string, number>>(new Map());
  const activeKeyRef = useRef<string>(viewKey);

  // Track the current scroll position for whichever view is currently active.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onScroll = (): void => {
      positionsRef.current.set(activeKeyRef.current, window.scrollY);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Save outgoing view's scroll position and restore incoming view's position.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeKeyRef.current !== viewKey) {
      positionsRef.current.set(activeKeyRef.current, window.scrollY);
      activeKeyRef.current = viewKey;
      const savedY = positionsRef.current.get(viewKey) ?? 0;
      const frameId = requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: "instant" as ScrollBehavior });
      });
      return () => cancelAnimationFrame(frameId);
    }
  }, [viewKey]);

  // Prune scroll entries for closed tabs so the map stays bounded.
  useEffect(() => {
    for (const key of positionsRef.current.keys()) {
      if (!validKeys.has(key)) positionsRef.current.delete(key);
    }
  }, [validKeys]);
}
