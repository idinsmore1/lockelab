import { useCallback, useSyncExternalStore } from "react";

/**
 * Subscribes to a CSS media query via `window.matchMedia` and updates synchronously
 * when the viewport crosses the breakpoint.
 *
 * Defaults to `serverFallback` (`true`, desktop) when `window.matchMedia` is
 * unavailable (e.g. Node/SSR static renders) so desktop tables render by default.
 */
export function useMediaQuery(query: string, serverFallback = true): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const mq = window.matchMedia(query);
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onStoreChange);
        return () => mq.removeEventListener("change", onStoreChange);
      }
      if (typeof mq.addListener === "function") {
        mq.addListener(onStoreChange);
        return () => mq.removeListener(onStoreChange);
      }
      return () => {};
    },
    [query],
  );

  const getSnapshot = useCallback((): boolean => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return serverFallback;
    }
    return window.matchMedia(query).matches;
  }, [query, serverFallback]);

  const getServerSnapshot = useCallback((): boolean => serverFallback, [serverFallback]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
