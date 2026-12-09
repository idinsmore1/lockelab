import { useEffect, useRef, type RefObject } from "react";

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
    let startTime = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let clearTimer: number | null = null;

    const syncModifier = (e: KeyboardEvent | MouseEvent): void => {
      newTabModifierHeldRef.current = e.metaKey || e.ctrlKey || e.altKey;
    };
    const resetAll = (): void => {
      newTabModifierHeldRef.current = false;
      longPressNewTabRef.current = false;
    };
    const resetTouch = (): void => {
      startTime = 0;
      moved = false;
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (e.pointerType !== "touch") return;
      startTime = Date.now();
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
    };
    const onPointerMove = (e: PointerEvent): void => {
      if (e.pointerType !== "touch" || !startTime || moved) return;
      if (Math.abs(e.clientX - startX) > MOVE_TOLERANCE_PX || Math.abs(e.clientY - startY) > MOVE_TOLERANCE_PX) {
        moved = true;
      }
    };
    const onPointerUp = (e: PointerEvent): void => {
      if (e.pointerType !== "touch" || !startTime) return;
      const isLongPress = !moved && Date.now() - startTime >= LONG_PRESS_MS;
      resetTouch();
      if (!isLongPress) return;
      longPressNewTabRef.current = true;
      try {
        navigator?.vibrate?.(15);
      } catch {
        // Ignore unsupported vibration
      }
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => {
        longPressNewTabRef.current = false;
        clearTimer = null;
      }, 250);
    };

    const listeners: Array<[string, EventListener, boolean]> = [
      ["mousedown", syncModifier as EventListener, true],
      ["keydown", syncModifier as EventListener, true],
      ["keyup", syncModifier as EventListener, true],
      ["pointerdown", onPointerDown as EventListener, true],
      ["pointermove", onPointerMove as EventListener, true],
      ["pointerup", onPointerUp as EventListener, true],
      ["pointercancel", resetTouch, true],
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
