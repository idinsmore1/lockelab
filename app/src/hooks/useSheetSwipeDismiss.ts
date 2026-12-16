import { useEffect, useRef, type RefObject } from "react";
import { triggerLightHaptic } from "../utils/haptics";
import {
  applyRubberBand,
  classifySwipeAxis,
  prefersReducedMotion,
  shouldDismissSheet,
} from "./swipeMath";

export interface UseSheetSwipeDismissOptions {
  panelRef: RefObject<HTMLElement | null>;
  backdropRef?: RefObject<HTMLElement | null>;
  scrollRef?: RefObject<HTMLElement | null>;
  enabled?: boolean;
  canClose?: boolean;
  /** Viewport width below which the sheet swipe gesture is active (default 640px / sm). */
  maxViewportWidth?: number;
  onClose: () => void;
}

function isIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("[data-swipe-ignore]")) return true;
  if (target instanceof HTMLInputElement && target.type === "range") return true;
  if (target instanceof HTMLSelectElement || target instanceof HTMLOptionElement) return true;
  return false;
}

function areScrollAncestorsAtTop(
  target: EventTarget | null,
  boundary: HTMLElement,
  extraScrollEl?: HTMLElement | null,
): boolean {
  if (extraScrollEl && extraScrollEl.scrollTop > 1) return false;
  let el: HTMLElement | null = target instanceof HTMLElement ? target : null;
  while (el && el !== boundary) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const overflowY = window.getComputedStyle(el).overflowY;
      if (
        (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
        el.scrollTop > 1
      ) {
        return false;
      }
    }
    el = el.parentElement;
  }
  return true;
}

/**
 * Adds native-feeling swipe-down-to-dismiss to mobile bottom sheets.
 * Mutates panel/backdrop styles directly during touchmove for 60/120fps tracking
 * with zero per-frame React re-renders.
 */
export function useSheetSwipeDismiss({
  panelRef,
  backdropRef,
  scrollRef,
  enabled = true,
  canClose = true,
  maxViewportWidth = 640,
  onClose,
}: UseSheetSwipeDismissOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const panel = panelRef.current;
    if (!panel) return;

    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia(`(max-width: ${Math.max(0, maxViewportWidth - 1)}px)`)
        : null;

    type Phase = "idle" | "tracking" | "dragging" | "scrolling";
    let phase: Phase = "idle";
    let startX = 0;
    let startY = 0;
    let dragOriginY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let currentVisualY = 0;
    let startedOnHandle = false;
    let startTarget: EventTarget | null = null;
    let didCrossThreshold = false;
    let cachedPanelHeight = 400;
    let dismissTimer: number | null = null;
    let cleanupTimer: number | null = null;
    let listenersAttached = false;

    const clearTimers = (): void => {
      if (dismissTimer !== null) {
        window.clearTimeout(dismissTimer);
        dismissTimer = null;
      }
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
    };

    const resetStyles = (): void => {
      panel.style.transition = "";
      panel.style.transform = "";
      const backdrop = backdropRef?.current;
      if (backdrop) {
        backdrop.style.transition = "";
        backdrop.style.opacity = "";
      }
    };

    const beginDragging = (originY: number, currentY: number): void => {
      phase = "dragging";
      dragOriginY = originY;
      lastY = currentY;
      lastTime = performance.now();
      velocityY = 0;
      currentVisualY = Math.max(0, currentY - originY);
      didCrossThreshold = false;
      cachedPanelHeight = panel.offsetHeight || 400;
      clearTimers();
      panel.style.animation = "none";
      panel.style.transition = "none";
      const backdrop = backdropRef?.current;
      if (backdrop) backdrop.style.transition = "none";

      // Dismiss mobile soft keyboard when dragging a sheet containing an active input.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        panel.contains(active) &&
        (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
      ) {
        active.blur();
      }
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (dismissTimer !== null) return;
      if (e.touches.length !== 1) return;
      if (window.innerWidth >= maxViewportWidth) return;
      if (isIgnoredTarget(e.target)) return;

      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      dragOriginY = touch.clientY;
      lastY = touch.clientY;
      lastTime = performance.now();
      velocityY = 0;
      currentVisualY = 0;
      startTarget = e.target;
      startedOnHandle =
        e.target instanceof HTMLElement && Boolean(e.target.closest("[data-sheet-drag-handle]"));
      didCrossThreshold = false;
      phase = "tracking";
    };

    const onTouchMove = (e: TouchEvent): void => {
      if (phase === "idle" || phase === "scrolling") return;
      if (e.touches.length !== 1) {
        phase = "idle";
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (phase === "tracking") {
        if (startedOnHandle) {
          if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
          if (Math.abs(dy) >= Math.abs(dx) * 0.7) {
            beginDragging(startY, touch.clientY);
          } else {
            phase = "scrolling";
            return;
          }
        } else {
          const axis = classifySwipeAxis(dx, dy, 6, 1.15);
          if (axis === "pending") return;
          if (
            axis === "horizontal" ||
            dy <= 0 ||
            !areScrollAncestorsAtTop(startTarget, panel, scrollRef?.current)
          ) {
            phase = "scrolling";
            return;
          }
          beginDragging(startY, touch.clientY);
        }
      }

      if (phase !== "dragging") return;
      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      const instantVelocity = (touch.clientY - lastY) / dt;
      velocityY = instantVelocity * 0.7 + velocityY * 0.3;
      lastY = touch.clientY;
      lastTime = now;

      const rawY = touch.clientY - dragOriginY;
      const allowClose = canCloseRef.current;
      if (!allowClose) {
        currentVisualY = applyRubberBand(Math.max(0, rawY), 40);
      } else if (rawY < 0) {
        currentVisualY = applyRubberBand(rawY, 20);
      } else {
        currentVisualY = rawY;
      }

      panel.style.transform = `translate3d(0, ${currentVisualY}px, 0)`;

      const backdrop = backdropRef?.current;
      const panelHeight = cachedPanelHeight;
      if (backdrop && allowClose && currentVisualY > 0) {
        const progress = Math.min(1, currentVisualY / panelHeight);
        backdrop.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));
      }

      const crossed = allowClose && shouldDismissSheet(currentVisualY, velocityY, panelHeight);
      if (crossed && !didCrossThreshold) {
        didCrossThreshold = true;
        triggerLightHaptic(8);
      } else if (!crossed && currentVisualY < 18) {
        didCrossThreshold = false;
      }
    };

    const finishGesture = (cancelled: boolean): void => {
      if (phase !== "dragging") {
        phase = "idle";
        startTarget = null;
        return;
      }
      phase = "idle";
      startTarget = null;

      const panelHeight = cachedPanelHeight;
      const reducedMotion = prefersReducedMotion();
      const shouldDismiss =
        !cancelled &&
        canCloseRef.current &&
        shouldDismissSheet(currentVisualY, velocityY, panelHeight);

      const backdrop = backdropRef?.current;

      if (shouldDismiss) {
        if (reducedMotion) {
          resetStyles();
          onCloseRef.current();
          return;
        }
        panel.style.transition = "transform 190ms cubic-bezier(0.32, 0.72, 0, 1)";
        panel.style.transform = "translate3d(0, 105%, 0)";
        if (backdrop) {
          backdrop.style.transition = "opacity 190ms ease-out";
          backdrop.style.opacity = "0";
        }
        dismissTimer = window.setTimeout(() => {
          dismissTimer = null;
          onCloseRef.current();
        }, 195);
        return;
      }

      if (reducedMotion) {
        resetStyles();
        return;
      }
      panel.style.transition = "transform 190ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translate3d(0, 0, 0)";
      if (backdrop) {
        backdrop.style.transition = "opacity 190ms ease-out";
        backdrop.style.opacity = "";
      }
      cleanupTimer = window.setTimeout(() => {
        cleanupTimer = null;
        resetStyles();
      }, 200);
    };

    const onTouchEnd = (): void => finishGesture(false);
    const onTouchCancel = (): void => finishGesture(true);

    const attachListeners = (): void => {
      if (listenersAttached) return;
      listenersAttached = true;
      panel.addEventListener("touchstart", onTouchStart, { passive: true });
      panel.addEventListener("touchmove", onTouchMove, { passive: false });
      panel.addEventListener("touchend", onTouchEnd, { passive: true });
      panel.addEventListener("touchcancel", onTouchCancel, { passive: true });
    };

    const detachListeners = (): void => {
      if (!listenersAttached) return;
      listenersAttached = false;
      phase = "idle";
      startTarget = null;
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", onTouchEnd);
      panel.removeEventListener("touchcancel", onTouchCancel);
    };

    const syncViewportListeners = (): void => {
      const isCompactViewport = mq ? mq.matches : window.innerWidth < maxViewportWidth;
      if (isCompactViewport) {
        attachListeners();
      } else {
        clearTimers();
        resetStyles();
        detachListeners();
      }
    };

    syncViewportListeners();
    mq?.addEventListener?.("change", syncViewportListeners);

    return () => {
      mq?.removeEventListener?.("change", syncViewportListeners);
      clearTimers();
      resetStyles();
      detachListeners();
    };
  }, [panelRef, backdropRef, scrollRef, enabled, maxViewportWidth]);
}
