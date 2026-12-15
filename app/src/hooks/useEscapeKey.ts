import { useEffect } from "react";

export interface EscapeKeyOptions {
  preventDefault?: boolean;
  exclusive?: boolean;
}

/** Calls `onEscape` when Escape is pressed anywhere in the window while `active`. */
export function useEscapeKey(
  active: boolean,
  onEscape: () => void,
  { preventDefault = false, exclusive = false }: EscapeKeyOptions = {},
): void {
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (preventDefault || exclusive) event.preventDefault();
      if (exclusive) event.stopPropagation();
      onEscape();
    };
    window.addEventListener("keydown", handleKeyDown, exclusive);
    return () => window.removeEventListener("keydown", handleKeyDown, exclusive);
  }, [active, onEscape, preventDefault, exclusive]);
}
