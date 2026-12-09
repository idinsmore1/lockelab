import { useEffect, useRef } from "react";

export interface OverlayHistoryState {
  __lockelabOverlay: true;
  token: number;
}

let nextOverlayToken = 1;
let suppressNextTabPop = false;

export function isOverlayHistoryState(value: unknown): value is OverlayHistoryState {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<string, unknown>).__lockelabOverlay === true &&
    typeof (value as Record<string, unknown>).token === "number"
  );
}

/**
 * Returns true once when a popstate event was triggered solely to unwind an
 * overlay history sentinel, letting tabStore ignore it without changing tabs.
 */
export function consumeSuppressedOverlayPop(): boolean {
  if (!suppressNextTabPop) return false;
  suppressNextTabPop = false;
  return true;
}

/**
 * Pushes a single tagged history entry while any closeable overlay (modal,
 * bottom sheet, Omnisearch, Settings, Tab Switcher) is open so Android Back
 * and iOS standalone PWA edge-swipe back dismiss the popup instead of
 * popping tab history or exiting the app.
 */
export function useOverlayHistory(isOpen: boolean, onDismiss: () => void): void {
  const pushedTokenRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (isOpen) {
      if (pushedTokenRef.current === null) {
        const token = nextOverlayToken++;
        pushedTokenRef.current = token;
        const sentinel: OverlayHistoryState = { __lockelabOverlay: true, token };
        window.history.pushState(sentinel, "", window.location.href);
      }
      return;
    }

    const activeToken = pushedTokenRef.current;
    if (activeToken === null) return;
    pushedTokenRef.current = null;

    // Only pop our sentinel if it is still the active history entry (if a tab
    // navigation already replaced it, leave the clean tab entry in place).
    if (isOverlayHistoryState(window.history.state) && window.history.state.token === activeToken) {
      suppressNextTabPop = true;
      window.history.back();
    }
  }, [isOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = (event: PopStateEvent): void => {
      const activeToken = pushedTokenRef.current;
      if (activeToken === null) return;
      if (isOverlayHistoryState(event.state) && event.state.token === activeToken) return;
      pushedTokenRef.current = null;
      suppressNextTabPop = true;
      onDismissRef.current();
    };
    window.addEventListener("popstate", handlePopState, true);
    return () => window.removeEventListener("popstate", handlePopState, true);
  }, []);

  useEffect(() => {
    return () => {
      const activeToken = pushedTokenRef.current;
      pushedTokenRef.current = null;
      if (
        typeof window !== "undefined" &&
        activeToken !== null &&
        isOverlayHistoryState(window.history.state) &&
        window.history.state.token === activeToken
      ) {
        suppressNextTabPop = true;
        window.history.back();
      }
    };
  }, []);
}
