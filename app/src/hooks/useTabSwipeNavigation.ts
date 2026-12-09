import { useEffect, useRef, useState, type RefObject } from "react";
import type { TabDescriptor } from "../types/run";
import { triggerLightHaptic } from "../utils/haptics";
import {
  applyRubberBand,
  classifySwipeAxis,
  isInEdgeDeadZone,
  resolveAdjacentTab,
  shouldCommitTabSwipe,
} from "./swipeMath";

export interface TabSwipePreview {
  direction: "prev" | "next";
  targetTab: TabDescriptor;
  ready: boolean;
}

export interface UseTabSwipeNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
  tabs: TabDescriptor[];
  activeTabId: string;
  enabled: boolean;
  maxViewportWidth?: number;
  onSwitchTab: (tabId: string, direction: "prev" | "next") => void;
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
 * Enables horizontal swipe navigation across open tracker tabs on mobile viewports.
 * Protects OS edge-swipe back zones (28px) and yields to horizontally scrollable
 * inner tables, chip strips, and evolution trees.
 */
export function useTabSwipeNavigation({
  containerRef,
  contentRef,
  tabs,
  activeTabId,
  enabled,
  maxViewportWidth = 768,
  onSwitchTab,
}: UseTabSwipeNavigationOptions): TabSwipePreview | null {
  const [preview, setPreview] = useState<TabSwipePreview | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const onSwitchTabRef = useRef(onSwitchTab);
  onSwitchTabRef.current = onSwitchTab;

  useEffect(() => {
    if (!enabled) {
      setPreview(null);
      return;
    }
    if (typeof window === "undefined") return;
    const container = containerRef.current;
    if (!container) return;

    type Phase = "idle" | "tracking" | "horizontal" | "vertical";
    let phase: Phase = "idle";
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocityX = 0;
    let currentDx = 0;
    let startTarget: EventTarget | null = null;
    let lastPreviewKey = "";
    let didHapticReady = false;
    let cleanupTimer: number | null = null;

    const clearContentTransform = (animated: boolean): void => {
      const content = contentRef?.current;
      if (!content) return;
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      if (!animated || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        content.style.transition = "";
        content.style.transform = "";
        return;
      }
      content.style.transition = "transform 190ms cubic-bezier(0.22, 1, 0.36, 1)";
      content.style.transform = "translate3d(0, 0, 0)";
      cleanupTimer = window.setTimeout(() => {
        cleanupTimer = null;
        content.style.transition = "";
        content.style.transform = "";
      }, 200);
    };

    const clearPreview = (): void => {
      if (lastPreviewKey !== "") {
        lastPreviewKey = "";
        setPreview(null);
      }
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return;
      if (window.innerWidth >= maxViewportWidth) return;
      if (tabsRef.current.length <= 1) return;
      const touch = e.touches[0];
      if (isInEdgeDeadZone(touch.clientX, window.innerWidth, 28)) return;
      if (isInteractiveSwipeTarget(e.target)) return;

      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastTime = performance.now();
      velocityX = 0;
      currentDx = 0;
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
        const axis = classifySwipeAxis(dx, dy, 14, 1.35);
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
          content.style.transition = "none";
        }
      }

      if (phase !== "horizontal") return;

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityX = ((touch.clientX - lastX) / dt) * 0.65 + velocityX * 0.35;
      lastX = touch.clientX;
      lastTime = now;
      currentDx = dx;

      const direction: "prev" | "next" = dx > 0 ? "prev" : "next";
      const targetTab = resolveAdjacentTab(tabsRef.current, activeTabIdRef.current, direction);

      if (targetTab && e.cancelable) {
        e.preventDefault();
      }

      const content = contentRef?.current;
      if (content) {
        const dampedX = applyRubberBand(dx, targetTab ? 28 : 10);
        content.style.transform = `translate3d(${dampedX}px, 0, 0)`;
      }

      if (!targetTab) {
        clearPreview();
        didHapticReady = false;
        return;
      }

      const width = container.offsetWidth || window.innerWidth || 390;
      const ready = shouldCommitTabSwipe(dx, velocityX, width);
      if (ready && !didHapticReady) {
        didHapticReady = true;
        triggerLightHaptic(8);
      } else if (!ready && Math.abs(dx) < 28) {
        didHapticReady = false;
      }

      const nextKey = `${targetTab.id}:${direction}:${ready ? 1 : 0}`;
      if (nextKey !== lastPreviewKey) {
        lastPreviewKey = nextKey;
        setPreview({ direction, targetTab, ready });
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
      const targetTab = resolveAdjacentTab(tabsRef.current, activeTabIdRef.current, direction);
      const width = container.offsetWidth || window.innerWidth || 390;
      const shouldCommit =
        !cancelled && Boolean(targetTab) && shouldCommitTabSwipe(currentDx, velocityX, width);

      if (shouldCommit && targetTab) {
        clearContentTransform(false);
        onSwitchTabRef.current(targetTab.id, direction);
      } else {
        clearContentTransform(true);
      }
    };

    const onTouchEnd = (): void => finish(false);
    const onTouchCancel = (): void => finish(true);

    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: false });
    container.addEventListener("touchend", onTouchEnd, { passive: true });
    container.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
      clearContentTransform(false);
      setPreview(null);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [containerRef, contentRef, enabled, maxViewportWidth]);

  return preview;
}
