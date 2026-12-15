import type { TabDescriptor } from "../types/run";

export type SwipeAxis = "horizontal" | "vertical" | "pending";

/** Returns true when the user has requested reduced motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

export type MobileSwipeDestination =
  | { id: string; kind: "tab"; tab: TabDescriptor; label: string }
  | { id: "mode:calc"; kind: "calc"; label: "Calc" }
  | { id: "mode:editor"; kind: "editor"; label: "Save Editor" };

/**
 * Classifies an in-progress touch drag into horizontal, vertical, or pending.
 * Uses a gentle directional ratio so horizontal swipes engage smoothly while
 * vertical scrolling still wins on vertical or diagonal gestures.
 */
export function classifySwipeAxis(
  dx: number,
  dy: number,
  lockThreshold = 10,
  ratio = 1.2,
): SwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < lockThreshold && absY < lockThreshold) return "pending";
  if (absX >= absY * ratio) return "horizontal";
  if (absY >= absX * ratio) return "vertical";
  if (Math.hypot(absX, absY) >= lockThreshold * 1.5) {
    return absX > absY * 1.15 ? "horizontal" : "vertical";
  }
  return "pending";
}

/**
 * Applies smooth asymptotic rubber-band resistance for over-scrolling or
 * dragging a non-dismissible sheet / pager boundary.
 */
export function applyRubberBand(delta: number, maxPull = 48): number {
  if (delta === 0 || maxPull <= 0) return 0;
  const sign = Math.sign(delta);
  const abs = Math.abs(delta);
  return sign * maxPull * (1 - Math.exp(-abs / (maxPull * 2.5)));
}

/**
 * Determines whether a dragged bottom sheet should commit dismissal based on
 * either displacement relative to sheet height or downward flick velocity (px/ms).
 */
export function shouldDismissSheet(
  offsetY: number,
  velocityY: number,
  sheetHeight: number,
): boolean {
  if (offsetY <= 0) return false;
  const safeHeight = sheetHeight > 0 ? sheetHeight : 400;
  const distanceThreshold = Math.min(72, Math.max(44, safeHeight * 0.16));
  return offsetY >= distanceThreshold || (offsetY >= 20 && velocityY >= 0.28);
}

/**
 * Determines whether a swiped toast should dismiss along its configured axis.
 */
export function shouldDismissToast(
  dx: number,
  dy: number,
  velocityX: number,
  velocityY: number,
  axis: "down-or-x" | "up",
): boolean {
  if (axis === "up") {
    return dy <= -36 || (dy <= -16 && velocityY <= -0.32);
  }
  return (
    dy >= 36 ||
    (dy >= 16 && velocityY >= 0.32) ||
    Math.abs(dx) >= 52 ||
    (Math.abs(dx) >= 22 && Math.abs(velocityX) >= 0.32)
  );
}

/**
 * Returns true when a touch starts inside the left or right OS edge-swipe
 * dead zone (used to avoid intercepting Android/iOS system back gestures).
 */
export function isInEdgeDeadZone(
  clientX: number,
  viewportWidth: number,
  edgePx = 20,
): boolean {
  if (viewportWidth <= 0) return false;
  return clientX <= edgePx || clientX >= viewportWidth - edgePx;
}

/**
 * Determines whether a horizontal drag on the workspace should switch views.
 */
export function shouldCommitTabSwipe(
  dx: number,
  velocityX: number,
  containerWidth: number,
): boolean {
  const absDx = Math.abs(dx);
  const absV = Math.abs(velocityX);
  const safeWidth = containerWidth > 0 ? containerWidth : 390;
  const distanceThreshold = Math.min(56, Math.max(40, safeWidth * 0.15));
  return absDx >= distanceThreshold || (absDx >= 18 && absV >= 0.26);
}

/**
 * Resolves the neighboring item to the left ("prev") or right ("next") of activeId.
 */
export function resolveAdjacentTab<T extends { id: string }>(
  items: readonly T[],
  activeId: string,
  direction: "prev" | "next",
): T | null {
  const index = items.findIndex((item) => item.id === activeId);
  if (index === -1) return null;
  const targetIndex = direction === "prev" ? index - 1 : index + 1;
  return items[targetIndex] ?? null;
}

/**
 * Builds the continuous left-to-right mobile swipe sequence matching the bottom
 * navigation bar: open tracker tabs -> Calc (and Save Editor when active/shown).
 */
export function buildMobileSwipeDestinations(
  tabs: readonly TabDescriptor[],
  includeEditor = false,
): MobileSwipeDestination[] {
  const destinations: MobileSwipeDestination[] = tabs.map((tab) => ({
    id: `tab:${tab.id}`,
    kind: "tab",
    tab,
    label: tab.label,
  }));
  destinations.push({ id: "mode:calc", kind: "calc", label: "Calc" });
  if (includeEditor) {
    destinations.push({ id: "mode:editor", kind: "editor", label: "Save Editor" });
  }
  return destinations;
}
