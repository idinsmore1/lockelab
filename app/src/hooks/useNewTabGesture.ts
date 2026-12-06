import { useEffect, useRef, type RefObject } from "react";

const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE_PX = 10;

export interface NewTabGestureRefs {
  newTabModifierHeldRef: RefObject<boolean>;
  longPressNewTabRef: RefObject<boolean>;
}

/**
 * Tracks modifier keys (Cmd / Ctrl / Alt) on desktop and touch long-press (>= 450ms)
 * on mobile so either opens any clicked entity link in a new tab.
 */
export function useNewTabGesture(): NewTabGestureRefs {
  const newTabModifierHeldRef = useRef(false);
  const longPressNewTabRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let touchStartTime = 0;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchMoved = false;
    let clearLongPressTimer: number | null = null;

    const syncModifier = (event: KeyboardEvent | MouseEvent): void => {
      newTabModifierHeldRef.current =
        event.metaKey || event.ctrlKey || event.altKey;
    };
    const resetModifier = (): void => {
      newTabModifierHeldRef.current = false;
      longPressNewTabRef.current = false;
    };

    const handlePointerDown = (event: PointerEvent): void => {
      if (event.pointerType !== "touch") return;
      touchStartTime = Date.now();
      touchStartX = event.clientX;
      touchStartY = event.clientY;
      touchMoved = false;
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (event.pointerType !== "touch" || touchStartTime === 0 || touchMoved) {
        return;
      }
      if (
        Math.abs(event.clientX - touchStartX) > MOVE_TOLERANCE_PX ||
        Math.abs(event.clientY - touchStartY) > MOVE_TOLERANCE_PX
      ) {
        touchMoved = true;
      }
    };

    const handlePointerUp = (event: PointerEvent): void => {
      if (event.pointerType !== "touch" || touchStartTime === 0) return;
      const wasLongPress =
        !touchMoved && Date.now() - touchStartTime >= LONG_PRESS_MS;
      touchStartTime = 0;
      touchMoved = false;

      if (!wasLongPress) return;
      longPressNewTabRef.current = true;
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate(15);
        } catch {
          // Ignore unsupported vibration
        }
      }
      if (clearLongPressTimer !== null) {
        window.clearTimeout(clearLongPressTimer);
      }
      clearLongPressTimer = window.setTimeout(() => {
        longPressNewTabRef.current = false;
        clearLongPressTimer = null;
      }, 250);
    };

    const handlePointerCancel = (): void => {
      touchStartTime = 0;
      touchMoved = false;
    };

    window.addEventListener("mousedown", syncModifier, true);
    window.addEventListener("keydown", syncModifier, true);
    window.addEventListener("keyup", syncModifier, true);
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointermove", handlePointerMove, true);
    window.addEventListener("pointerup", handlePointerUp, true);
    window.addEventListener("pointercancel", handlePointerCancel, true);
    window.addEventListener("blur", resetModifier);
    return () => {
      if (clearLongPressTimer !== null) {
        window.clearTimeout(clearLongPressTimer);
      }
      window.removeEventListener("mousedown", syncModifier, true);
      window.removeEventListener("keydown", syncModifier, true);
      window.removeEventListener("keyup", syncModifier, true);
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointermove", handlePointerMove, true);
      window.removeEventListener("pointerup", handlePointerUp, true);
      window.removeEventListener("pointercancel", handlePointerCancel, true);
      window.removeEventListener("blur", resetModifier);
    };
  }, []);

  return { newTabModifierHeldRef, longPressNewTabRef };
}
