/**
 * Returns true when running on a touch-primary or compact mobile viewport
 * where desktop-only keyboard tours should not auto-launch.
 */
export function isTouchPrimaryViewport(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const isCoarsePointer =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  return isCoarsePointer || window.innerWidth < 768;
}
