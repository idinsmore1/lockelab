export type SwipeAxis = "horizontal" | "vertical" | "pending";

/**
 * Classifies an in-progress touch drag into horizontal, vertical, or pending.
 * Uses a directional ratio bias so slightly diagonal vertical scrolling never
 * accidentally triggers a horizontal tab switch.
 */
export function classifySwipeAxis(
  dx: number,
  dy: number,
  lockThreshold = 14,
  ratio = 1.35,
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
 * dragging a non-dismissible sheet.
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
  const distanceThreshold = Math.min(120, Math.max(64, safeHeight * 0.28));
  return offsetY >= distanceThreshold || (offsetY >= 36 && velocityY >= 0.55);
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
    return dy <= -44 || (dy <= -20 && velocityY <= -0.45);
  }
  return (
    dy >= 44 ||
    (dy >= 20 && velocityY >= 0.45) ||
    Math.abs(dx) >= 64 ||
    (Math.abs(dx) >= 28 && Math.abs(velocityX) >= 0.45)
  );
}

/**
 * Returns true when a touch starts inside the left or right OS edge-swipe
 * dead zone (used to avoid intercepting Android/iOS system back gestures).
 */
export function isInEdgeDeadZone(
  clientX: number,
  viewportWidth: number,
  edgePx = 28,
): boolean {
  if (viewportWidth <= 0) return false;
  return clientX <= edgePx || clientX >= viewportWidth - edgePx;
}

/**
 * Determines whether a horizontal drag on the workspace should switch tabs.
 */
export function shouldCommitTabSwipe(
  dx: number,
  velocityX: number,
  containerWidth: number,
): boolean {
  const absDx = Math.abs(dx);
  const absV = Math.abs(velocityX);
  const safeWidth = containerWidth > 0 ? containerWidth : 390;
  const distanceThreshold = Math.min(84, Math.max(48, safeWidth * 0.24));
  return absDx >= distanceThreshold || (absDx >= 28 && absV >= 0.45);
}

/**
 * Resolves the neighboring tab to the left ("prev") or right ("next") of activeTabId.
 */
export function resolveAdjacentTab<T extends { id: string }>(
  tabs: readonly T[],
  activeTabId: string,
  direction: "prev" | "next",
): T | null {
  const index = tabs.findIndex((tab) => tab.id === activeTabId);
  if (index === -1) return null;
  const targetIndex = direction === "prev" ? index - 1 : index + 1;
  return tabs[targetIndex] ?? null;
}
