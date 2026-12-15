import { useEffect } from "react";

let lockCount = 0;
let previousOverflow = "";
let previousPaddingRight = "";
let previousHtmlOverscroll = "";

/** Reference-counted body scroll lock compensating for scrollbar width and iOS overscroll. */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked || typeof document === "undefined" || typeof window === "undefined") return;
    if (lockCount === 0) {
      const { body, documentElement } = document;
      const isCoarsePointer = Boolean(window.matchMedia?.("(pointer: coarse)").matches);
      const scrollbarWidth = isCoarsePointer ? 0 : window.innerWidth - documentElement.clientWidth;
      previousOverflow = body.style.overflow;
      previousPaddingRight = body.style.paddingRight;
      previousHtmlOverscroll = documentElement.style.overscrollBehavior;
      body.style.overflow = "hidden";
      documentElement.style.overscrollBehavior = "none";
      if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
    }
    lockCount += 1;
    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        document.body.style.overflow = previousOverflow;
        document.body.style.paddingRight = previousPaddingRight;
        document.documentElement.style.overscrollBehavior = previousHtmlOverscroll;
      }
    };
  }, [locked]);
}
