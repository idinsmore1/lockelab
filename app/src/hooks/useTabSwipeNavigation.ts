import { useEffect, useRef, useState, type RefObject } from "react";
import { triggerLightHaptic } from "../utils/haptics";
import {
  applyRubberBand,
  classifySwipeAxis,
  isInEdgeDeadZone,
  prefersReducedMotion,
  resolveAdjacentTab,
  shouldCommitTabSwipe,
  type MobileSwipeDestination,
} from "./swipeMath";

export interface TabSwipePreview {
  direction: "prev" | "next";
  target: MobileSwipeDestination;
  ready: boolean;
}

export interface UseTabSwipeNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
  destinations: readonly MobileSwipeDestination[];
  activeId: string;
  enabled: boolean;
  maxViewportWidth?: number;
  onSwitch: (target: MobileSwipeDestination, direction: "prev" | "next", releaseDx: number) => void;
}

function isInteractiveSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("[data-swipe-ignore], [draggable='true']")) return true;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  ) {
    return true;
  }
  return false;
}

function hasHorizontalScrollAncestor(
  target: EventTarget | null,
  boundary: HTMLElement,
  dx: number,
): boolean {
  let el: HTMLElement | null = target instanceof HTMLElement ? target : null;
  while (el && el !== boundary) {
    if (el.hasAttribute("data-horizontal-scroll")) {
      const canScrollRight = dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      const canScrollLeft = dx > 0 && el.scrollLeft > 2;
      if (canScrollRight || canScrollLeft) return true;
      el = el.parentElement;
      continue;
    }
    if (el.scrollWidth > el.clientWidth + 1) {
      const overflowX = window.getComputedStyle(el).overflowX;
      if (overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") {
        const canScrollRight = dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
        const canScrollLeft = dx > 0 && el.scrollLeft > 2;
        if (canScrollRight || canScrollLeft) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Enables 1:1 horizontal swipe navigation across the unified mobile destination
 * chain (open tracker tabs -> Calc -> Team). Protects OS edge-swipe back zones
 * (20px) and yields to horizontally scrollable inner tables and chip strips.
 */
export function useTabSwipeNavigation({
  containerRef,
  contentRef,
  destinations,
  activeId,
  enabled,
  maxViewportWidth = 768,
  onSwitch,
}: UseTabSwipeNavigationOptions): TabSwipePreview | null {
  const [preview, setPreview] = useState<TabSwipePreview | null>(null);
  const destinationsRef = useRef(destinations);
  destinationsRef.current = destinations;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const onSwitchRef = useRef(onSwitch);
  onSwitchRef.current = onSwitch;

  useEffect(() => {
    if (!enabled) {
      setPreview(null);
      return;
    }
    if (typeof window === "undefined") return;
    const container = containerRef.current;
    if (!container) return;

    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia(`(max-width: ${Math.max(0, maxViewportWidth - 1)}px)`)
        : null;

    type Phase = "idle" | "tracking" | "horizontal" | "vertical";
    let phase: Phase = "idle";
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocityX = 0;
    let currentDx = 0;
    let currentVisualDx = 0;
    let startTarget: EventTarget | null = null;
    let lastPreviewKey = "";
    let didHapticReady = false;
    let cachedContainerWidth = container.offsetWidth || window.innerWidth || 390;
    let cleanupTimer: number | null = null;
    let listenersAttached = false;
    let resizeObserver: ResizeObserver | null = null;

    const syncCachedWidth = (): void => {
      cachedContainerWidth = container.offsetWidth || window.innerWidth || 390;
    };

    const clearContentTransform = (animated: boolean): void => {
      const content = contentRef?.current;
      if (!content) return;
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      if (!animated || prefersReducedMotion()) {
        content.style.transition = "";
        content.style.transform = "";
        content.style.willChange = "";
        return;
      }
      content.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
      content.style.transform = "translate3d(0, 0, 0)";
      cleanupTimer = window.setTimeout(() => {
        cleanupTimer = null;
        content.style.transition = "";
        content.style.transform = "";
        content.style.willChange = "";
      }, 210);
    };

    const clearPreview = (): void => {
      if (lastPreviewKey !== "") {
        lastPreviewKey = "";
        setPreview(null);
      }
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return;
      const viewportWidth = window.innerWidth;
      if (viewportWidth >= maxViewportWidth) return;
      if (destinationsRef.current.length <= 1) return;
      const touch = e.touches[0];
      if (isInEdgeDeadZone(touch.clientX, viewportWidth, 20)) return;
      if (isInteractiveSwipeTarget(e.target)) return;

      if (cachedContainerWidth <= 0) syncCachedWidth();
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastTime = performance.now();
      velocityX = 0;
      currentDx = 0;
      currentVisualDx = 0;
      startTarget = e.target;
      didHapticReady = false;
      phase = "tracking";
    };

    const onTouchMove = (e: TouchEvent): void => {
      if (phase === "idle" || phase === "vertical") return;
      if (e.touches.length !== 1) {
        phase = "idle";
        clearPreview();
        clearContentTransform(true);
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (phase === "tracking") {
        const axis = classifySwipeAxis(dx, dy, 10, 1.2);
        if (axis === "pending") return;
        if (axis === "vertical" || hasHorizontalScrollAncestor(startTarget, container, dx)) {
          phase = "vertical";
          return;
        }
        phase = "horizontal";
        const content = contentRef?.current;
        if (content) {
          if (cleanupTimer !== null) {
            window.clearTimeout(cleanupTimer);
            cleanupTimer = null;
          }
          content.style.willChange = "transform";
          content.style.transition = "none";
        }
      }

      if (phase !== "horizontal") return;

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityX = ((touch.clientX - lastX) / dt) * 0.7 + velocityX * 0.3;
      lastX = touch.clientX;
      lastTime = now;
      currentDx = dx;

      const direction: "prev" | "next" = dx > 0 ? "prev" : "next";
      const target = resolveAdjacentTab(destinationsRef.current, activeIdRef.current, direction);

      if (e.cancelable) e.preventDefault();

      const width = cachedContainerWidth;
      const content = contentRef?.current;
      if (content) {
        // True 1:1 follow when a neighbor exists (clamped cleanly to viewport width);
        // elastic rubber-band resistance only at first/last boundary.
        currentVisualDx = target
          ? Math.max(-width * 0.85, Math.min(width * 0.85, dx))
          : applyRubberBand(dx, 36);
        content.style.transform = `translate3d(${currentVisualDx}px, 0, 0)`;
      }

      if (!target) {
        clearPreview();
        didHapticReady = false;
        return;
      }

      const ready = shouldCommitTabSwipe(dx, velocityX, width);
      if (ready && !didHapticReady) {
        didHapticReady = true;
        triggerLightHaptic(8);
      } else if (!ready && Math.abs(dx) < 18) {
        didHapticReady = false;
      }

      const nextKey = `${target.id}:${direction}:${ready ? 1 : 0}`;
      if (nextKey !== lastPreviewKey) {
        lastPreviewKey = nextKey;
        setPreview({ direction, target, ready });
      }
    };

    const finish = (cancelled: boolean): void => {
      if (phase !== "horizontal") {
        phase = "idle";
        startTarget = null;
        return;
      }
      phase = "idle";
      startTarget = null;
      clearPreview();

      const direction: "prev" | "next" = currentDx > 0 ? "prev" : "next";
      const target = resolveAdjacentTab(destinationsRef.current, activeIdRef.current, direction);
      const shouldCommit =
        !cancelled && Boolean(target) && shouldCommitTabSwipe(currentDx, velocityX, cachedContainerWidth);

      if (shouldCommit && target) {
        // Hand off directly to onSwitch while the page is still at currentVisualDx
        // so View Transitions can continue sliding seamlessly from the release point.
        onSwitchRef.current(target, direction, currentVisualDx);
      } else {
        clearContentTransform(true);
      }
    };

    const onTouchEnd = (): void => finish(false);
    const onTouchCancel = (): void => finish(true);

    const attachListeners = (): void => {
      if (listenersAttached) return;
      listenersAttached = true;
      syncCachedWidth();
      if (typeof ResizeObserver !== "undefined" && !resizeObserver) {
        resizeObserver = new ResizeObserver((entries) => {
          const width = entries[0]?.contentRect.width;
          if (width && width > 0) cachedContainerWidth = width;
        });
        resizeObserver.observe(container);
      }
      container.addEventListener("touchstart", onTouchStart, { passive: true });
      container.addEventListener("touchmove", onTouchMove, { passive: false });
      container.addEventListener("touchend", onTouchEnd, { passive: true });
      container.addEventListener("touchcancel", onTouchCancel, { passive: true });
    };

    const detachListeners = (): void => {
      if (!listenersAttached) return;
      listenersAttached = false;
      phase = "idle";
      startTarget = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchCancel);
    };

    const syncViewportListeners = (): void => {
      const isCompactViewport = mq ? mq.matches : window.innerWidth < maxViewportWidth;
      if (isCompactViewport) {
        attachListeners();
      } else {
        clearContentTransform(false);
        clearPreview();
        detachListeners();
      }
    };

    syncViewportListeners();
    mq?.addEventListener?.("change", syncViewportListeners);

    return () => {
      mq?.removeEventListener?.("change", syncViewportListeners);
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
      clearContentTransform(false);
      setPreview(null);
      detachListeners();
    };
  }, [containerRef, contentRef, enabled, maxViewportWidth]);

  return preview;
}
