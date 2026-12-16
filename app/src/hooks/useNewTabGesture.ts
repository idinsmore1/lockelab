import { useEffect, useRef, type RefObject } from "react";
import { triggerLightHaptic } from "../utils/haptics";

const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE_PX = 10;

export interface NewTabGestureRefs {
  newTabModifierHeldRef: RefObject<boolean>;
  longPressNewTabRef: RefObject<boolean>;
}

/**
 * Tracks Cmd/Ctrl/Alt modifiers on desktop and touch long-press (>= 450ms)
 * on mobile so either opens clicked entity links in a new tab.
 */
export function useNewTabGesture(): NewTabGestureRefs {
  const newTabModifierHeldRef = useRef(false);
  const longPressNewTabRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let activePointerId: number | null = null;
    let startTime = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let clearTimer: number | null = null;

    const syncModifier = (e: KeyboardEvent | MouseEvent): void => {
      newTabModifierHeldRef.current = e.metaKey || e.ctrlKey || e.altKey;
    };
    const resetTouch = (): void => {
      activePointerId = null;
      startTime = 0;
      moved = false;
    };
    const resetAll = (): void => {
      newTabModifierHeldRef.current = false;
      longPressNewTabRef.current = false;
      resetTouch();
    };
    const onPointerMove = (e: PointerEvent): void => {
      if (activePointerId === null || e.pointerId !== activePointerId || moved) return;
      if (Math.abs(e.clientX - startX) > MOVE_TOLERANCE_PX || Math.abs(e.clientY - startY) > MOVE_TOLERANCE_PX) {
        moved = true;
      }
    };
    const onPointerUp = (e: PointerEvent): void => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const isLongPress = !moved && Date.now() - startTime >= LONG_PRESS_MS;
      resetTouch();
      if (!isLongPress) return;
      longPressNewTabRef.current = true;
      triggerLightHaptic(15);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => {
        longPressNewTabRef.current = false;
        clearTimer = null;
      }, 250);
    };
    const onPointerCancel = (e: PointerEvent): void => {
      if (activePointerId !== null && e.pointerId === activePointerId) resetTouch();
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-tooltip-trigger], [aria-label='Info'], [data-swipe-ignore]")) return;
      if (!target.closest("button, a, [role='button'], [role='link'], [role='option']")) return;
      activePointerId = e.pointerId;
      startTime = Date.now();
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
    };

    const listeners: Array<[string, EventListener, boolean | AddEventListenerOptions]> = [
      ["mousedown", syncModifier as EventListener, true],
      ["keydown", syncModifier as EventListener, true],
      ["keyup", syncModifier as EventListener, true],
      ["pointerdown", onPointerDown as EventListener, { capture: true, passive: true }],
      ["pointermove", onPointerMove as EventListener, { capture: true, passive: true }],
      ["pointerup", onPointerUp as EventListener, { capture: true, passive: true }],
      ["pointercancel", onPointerCancel as EventListener, { capture: true, passive: true }],
      ["blur", resetAll, false],
    ];
    for (const [ev, fn, cap] of listeners) window.addEventListener(ev, fn, cap);
    return () => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      for (const [ev, fn, cap] of listeners) window.removeEventListener(ev, fn, cap);
    };
  }, []);

  return { newTabModifierHeldRef, longPressNewTabRef };
}
