import { useEffect, useRef, type RefObject } from "react";
import { triggerLightHaptic } from "../utils/haptics";
import { applyRubberBand, shouldDismissToast } from "./swipeMath";

export interface UseToastSwipeDismissOptions {
  toastRef: RefObject<HTMLElement | null>;
  axis: "down-or-x" | "up";
  enabled?: boolean;
  onDismiss: () => void;
}

/**
 * Enables swipe-to-dismiss on floating toasts (swipe down/sideways for bottom
 * toasts, swipe up for top toasts).
 */
export function useToastSwipeDismiss({
  toastRef,
  axis,
  enabled = true,
  onDismiss,
}: UseToastSwipeDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const el = toastRef.current;
    if (!el) return;

    let active = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityX = 0;
    let velocityY = 0;
    let currentDx = 0;
    let currentDy = 0;
    let dismissTimer: number | null = null;
    let cleanupTimer: number | null = null;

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
      el.style.transition = "";
      el.style.transform = "";
      el.style.opacity = "";
    };

    const onTouchStart = (e: TouchEvent): void => {
      if (dismissTimer !== null || e.touches.length !== 1) return;
      const touch = e.touches[0];
      active = true;
      dragging = false;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      lastTime = performance.now();
      velocityX = 0;
      velocityY = 0;
      currentDx = 0;
      currentDy = 0;
      clearTimers();
    };

    const onTouchMove = (e: TouchEvent): void => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!dragging) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (axis === "up" && Math.abs(dx) > Math.abs(dy) * 1.2) {
          active = false;
          return;
        }
        dragging = true;
        el.style.transition = "none";
      }

      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityX = ((touch.clientX - lastX) / dt) * 0.65 + velocityX * 0.35;
      velocityY = ((touch.clientY - lastY) / dt) * 0.65 + velocityY * 0.35;
      lastX = touch.clientX;
      lastY = touch.clientY;
      lastTime = now;

      if (axis === "up") {
        currentDx = 0;
        currentDy = dy > 0 ? applyRubberBand(dy, 20) : dy;
        el.style.transform = `translate3d(0, ${currentDy}px, 0)`;
        el.style.opacity = String(Math.max(0.25, 1 - Math.max(0, -currentDy) / 110));
      } else {
        if (Math.abs(dx) > Math.abs(dy) * 1.15) {
          currentDx = dx;
          currentDy = 0;
          el.style.transform = `translate3d(${currentDx}px, 0, 0)`;
          el.style.opacity = String(Math.max(0.25, 1 - Math.abs(currentDx) / 160));
        } else {
          currentDx = 0;
          currentDy = dy < 0 ? applyRubberBand(dy, 18) : dy;
          el.style.transform = `translate3d(0, ${currentDy}px, 0)`;
          el.style.opacity = String(Math.max(0.25, 1 - Math.max(0, currentDy) / 110));
        }
      }
    };

    const finish = (cancelled: boolean): void => {
      if (!active) return;
      active = false;
      if (!dragging) return;
      dragging = false;

      const reducedMotion = Boolean(
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
      );
      const dismiss =
        !cancelled && shouldDismissToast(currentDx, currentDy, velocityX, velocityY, axis);

      if (dismiss) {
        triggerLightHaptic(8);
        if (reducedMotion) {
          resetStyles();
          onDismissRef.current();
          return;
        }
        el.style.transition = "transform 160ms ease-out, opacity 160ms ease-out";
        if (axis === "up") {
          el.style.transform = "translate3d(0, -120%, 0)";
        } else if (Math.abs(currentDx) > Math.abs(currentDy)) {
          el.style.transform = `translate3d(${currentDx >= 0 ? "110%" : "-110%"}, 0, 0)`;
        } else {
          el.style.transform = "translate3d(0, 120%, 0)";
        }
        el.style.opacity = "0";
        dismissTimer = window.setTimeout(() => {
          dismissTimer = null;
          onDismissRef.current();
        }, 160);
        return;
      }

      if (reducedMotion) {
        resetStyles();
        return;
      }
      el.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out";
      el.style.transform = "translate3d(0, 0, 0)";
      el.style.opacity = "1";
      cleanupTimer = window.setTimeout(() => {
        cleanupTimer = null;
        resetStyles();
      }, 210);
    };

    const onTouchEnd = (): void => finish(false);
    const onTouchCancel = (): void => finish(true);

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      clearTimers();
      resetStyles();
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [toastRef, axis, enabled]);
}
