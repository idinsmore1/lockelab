import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useEscapeKey } from "./useEscapeKey";

/**
 * Dismisses a popover/menu when the user clicks or moves focus outside `containerRef`,
 * or presses Escape (exclusively, optionally returning focus to `triggerRef`).
 */
export function usePopoverDismiss(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  triggerRef?: RefObject<HTMLElement | null>,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: Event): void => {
      const container = containerRef.current;
      const target = event.target;
      if (!container || !(target instanceof Node)) return;
      if (!container.contains(target)) {
        onCloseRef.current();
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("focusin", handleOutside);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("focusin", handleOutside);
    };
  }, [isOpen, containerRef]);

  const handleEscape = useCallback((): void => {
    onCloseRef.current();
    triggerRef?.current?.focus();
  }, [triggerRef]);

  useEscapeKey(isOpen, handleEscape, { exclusive: true, preventDefault: true });
}
