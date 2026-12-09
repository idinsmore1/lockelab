import { describe, expect, it } from "vitest";
import { consumeSuppressedOverlayPop, isOverlayHistoryState } from "./useOverlayHistory";
import {
  applyRubberBand,
  classifySwipeAxis,
  isInEdgeDeadZone,
  resolveAdjacentTab,
  shouldCommitTabSwipe,
  shouldDismissSheet,
  shouldDismissToast,
} from "./swipeMath";

describe("swipeMath", () => {
  it("classifies horizontal, vertical, and pending swipe axes accurately", () => {
    expect(classifySwipeAxis(4, 6)).toBe("pending");
    expect(classifySwipeAxis(24, 6)).toBe("horizontal");
    expect(classifySwipeAxis(-30, 8)).toBe("horizontal");
    expect(classifySwipeAxis(5, 24)).toBe("vertical");
    expect(classifySwipeAxis(12, -28)).toBe("vertical");
    // Ambiguous diagonal defaults safely to vertical scroll once beyond 1.5x threshold
    expect(classifySwipeAxis(16, 16)).toBe("vertical");
  });

  it("applies monotonic asymptotic rubber-band damping", () => {
    expect(applyRubberBand(0)).toBe(0);
    const small = applyRubberBand(20, 48);
    const large = applyRubberBand(200, 48);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(20);
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(48);
    expect(applyRubberBand(-20, 48)).toBeCloseTo(-small, 6);
  });

  it("evaluates bottom sheet dismissal by distance or downward flick velocity", () => {
    // Small drag without velocity should not dismiss
    expect(shouldDismissSheet(30, 0.1, 500)).toBe(false);
    // Upward drag never dismisses
    expect(shouldDismissSheet(-100, -1, 500)).toBe(false);
    // Distance past 28% (capped at 120px) dismisses even at zero velocity
    expect(shouldDismissSheet(125, 0, 600)).toBe(true);
    // Shorter sheet uses proportional 28% (min 64px)
    expect(shouldDismissSheet(85, 0, 280)).toBe(true);
    // Fast downward flick dismisses once >= 36px
    expect(shouldDismissSheet(42, 0.7, 600)).toBe(true);
    expect(shouldDismissSheet(20, 0.9, 600)).toBe(false);
  });

  it("evaluates toast swipe dismissal for bottom and top toasts", () => {
    expect(shouldDismissToast(0, 50, 0, 0.1, "down-or-x")).toBe(true);
    expect(shouldDismissToast(70, 0, 0.1, 0, "down-or-x")).toBe(true);
    expect(shouldDismissToast(0, 24, 0, 0.6, "down-or-x")).toBe(true);
    expect(shouldDismissToast(0, 12, 0, 0.1, "down-or-x")).toBe(false);

    expect(shouldDismissToast(0, -50, 0, -0.1, "up")).toBe(true);
    expect(shouldDismissToast(0, -24, 0, -0.6, "up")).toBe(true);
    expect(shouldDismissToast(0, 50, 0, 0.8, "up")).toBe(false);
  });

  it("protects left and right OS edge-swipe dead zones", () => {
    expect(isInEdgeDeadZone(10, 390, 28)).toBe(true);
    expect(isInEdgeDeadZone(28, 390, 28)).toBe(true);
    expect(isInEdgeDeadZone(370, 390, 28)).toBe(true);
    expect(isInEdgeDeadZone(195, 390, 28)).toBe(false);
    expect(isInEdgeDeadZone(29, 390, 28)).toBe(false);
    expect(isInEdgeDeadZone(361, 390, 28)).toBe(false);
  });

  it("evaluates horizontal tab swipe commits by distance or flick velocity", () => {
    expect(shouldCommitTabSwipe(20, 0.1, 390)).toBe(false);
    expect(shouldCommitTabSwipe(90, 0.05, 390)).toBe(true);
    expect(shouldCommitTabSwipe(-90, -0.05, 390)).toBe(true);
    expect(shouldCommitTabSwipe(32, 0.6, 390)).toBe(true);
    expect(shouldCommitTabSwipe(-32, -0.6, 390)).toBe(true);
  });

  it("resolves adjacent prev/next tabs cleanly without wrapping", () => {
    const tabs = [{ id: "run" }, { id: "roster" }, { id: "trainer:roark" }];
    expect(resolveAdjacentTab(tabs, "run", "prev")).toBeNull();
    expect(resolveAdjacentTab(tabs, "run", "next")?.id).toBe("roster");
    expect(resolveAdjacentTab(tabs, "roster", "prev")?.id).toBe("run");
    expect(resolveAdjacentTab(tabs, "roster", "next")?.id).toBe("trainer:roark");
    expect(resolveAdjacentTab(tabs, "trainer:roark", "next")).toBeNull();
    expect(resolveAdjacentTab(tabs, "missing", "next")).toBeNull();
  });

  it("identifies overlay history sentinel states safely", () => {
    expect(isOverlayHistoryState({ __lockelabOverlay: true, token: 1 })).toBe(true);
    expect(isOverlayHistoryState({ __lockelabOverlay: true, token: "bad" })).toBe(false);
    expect(isOverlayHistoryState({ tab: { id: "run" } })).toBe(false);
    expect(isOverlayHistoryState(null)).toBe(false);
    expect(consumeSuppressedOverlayPop()).toBe(false);
  });
});
