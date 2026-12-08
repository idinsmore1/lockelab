/** Returns true on touch-primary or compact mobile viewports. */
export function isTouchPrimaryViewport(): boolean {
  if (typeof window === "undefined") return false;
  return (
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: none) and (pointer: coarse)").matches) ||
    window.innerWidth < 768
  );
}
