import { describe, expect, it } from "vitest";
import { ENCOUNTERS_TAB, ROSTER_TAB } from "../types/run";
import { consumeSuppressedOverlayPop, isOverlayHistoryState } from "./useOverlayHistory";
import {
  applyRubberBand,
  buildMobileSwipeDestinations,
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
    expect(classifySwipeAxis(18, 5)).toBe("horizontal");
    expect(classifySwipeAxis(-24, 8)).toBe("horizontal");
    expect(classifySwipeAxis(5, 18)).toBe("vertical");
    expect(classifySwipeAxis(10, -24)).toBe("vertical");
    // Ambiguous diagonal defaults safely to vertical scroll once beyond 1.5x threshold
    expect(classifySwipeAxis(14, 14)).toBe("vertical");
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

  it("evaluates bottom sheet dismissal with snappy distance and flick thresholds", () => {
    // Small drag without velocity should not dismiss
    expect(shouldDismissSheet(24, 0.08, 500)).toBe(false);
    // Upward drag never dismisses
    expect(shouldDismissSheet(-100, -1, 500)).toBe(false);
    // Moderate pull (72px max) dismisses effortlessly even at zero velocity
    expect(shouldDismissSheet(74, 0, 600)).toBe(true);
    // Shorter sheet uses proportional 16% (min 44px)
    expect(shouldDismissSheet(46, 0, 240)).toBe(true);
    // Light downward flick dismisses once >= 20px
    expect(shouldDismissSheet(24, 0.35, 600)).toBe(true);
    expect(shouldDismissSheet(12, 0.5, 600)).toBe(false);
  });

  it("evaluates toast swipe dismissal for bottom and top toasts", () => {
    expect(shouldDismissToast(0, 40, 0, 0.1, "down-or-x")).toBe(true);
    expect(shouldDismissToast(56, 0, 0.1, 0, "down-or-x")).toBe(true);
    expect(shouldDismissToast(0, 20, 0, 0.4, "down-or-x")).toBe(true);
    expect(shouldDismissToast(0, 12, 0, 0.1, "down-or-x")).toBe(false);

    expect(shouldDismissToast(0, -40, 0, -0.1, "up")).toBe(true);
    expect(shouldDismissToast(0, -20, 0, -0.4, "up")).toBe(true);
    expect(shouldDismissToast(0, 50, 0, 0.8, "up")).toBe(false);
  });

  it("protects left and right OS edge-swipe dead zones", () => {
    expect(isInEdgeDeadZone(10, 390, 20)).toBe(true);
    expect(isInEdgeDeadZone(20, 390, 20)).toBe(true);
    expect(isInEdgeDeadZone(375, 390, 20)).toBe(true);
    expect(isInEdgeDeadZone(195, 390, 20)).toBe(false);
    expect(isInEdgeDeadZone(21, 390, 20)).toBe(false);
    expect(isInEdgeDeadZone(369, 390, 20)).toBe(false);
  });

  it("evaluates horizontal tab swipe commits with snappy distance and flick thresholds", () => {
    expect(shouldCommitTabSwipe(14, 0.08, 390)).toBe(false);
    expect(shouldCommitTabSwipe(60, 0.05, 390)).toBe(true);
    expect(shouldCommitTabSwipe(-60, -0.05, 390)).toBe(true);
    expect(shouldCommitTabSwipe(22, 0.35, 390)).toBe(true);
    expect(shouldCommitTabSwipe(-22, -0.35, 390)).toBe(true);
  });

  it("resolves adjacent prev/next items cleanly without wrapping", () => {
    const items = [{ id: "run" }, { id: "roster" }, { id: "mode:calc" }, { id: "mode:team" }];
    expect(resolveAdjacentTab(items, "run", "prev")).toBeNull();
    expect(resolveAdjacentTab(items, "run", "next")?.id).toBe("roster");
    expect(resolveAdjacentTab(items, "roster", "next")?.id).toBe("mode:calc");
    expect(resolveAdjacentTab(items, "mode:calc", "next")?.id).toBe("mode:team");
    expect(resolveAdjacentTab(items, "mode:team", "next")).toBeNull();
    expect(resolveAdjacentTab(items, "missing", "next")).toBeNull();
  });

  it("builds a continuous mobile swipe chain from tracker tabs through Calc and optional Editor", () => {
    const base = buildMobileSwipeDestinations([ENCOUNTERS_TAB, ROSTER_TAB]);
    expect(base.map((d) => d.id)).toEqual(["tab:run", "tab:roster", "mode:calc"]);

    const withEditor = buildMobileSwipeDestinations([ENCOUNTERS_TAB, ROSTER_TAB], true);
    expect(withEditor.map((d) => d.id)).toEqual([
      "tab:run",
      "tab:roster",
      "mode:calc",
      "mode:editor",
    ]);
  });

  it("identifies overlay history sentinel states safely", () => {
    expect(isOverlayHistoryState({ __lockelabOverlay: true, token: 1 })).toBe(true);
    expect(isOverlayHistoryState({ __lockelabOverlay: true, token: "bad" })).toBe(false);
    expect(isOverlayHistoryState({ tab: { id: "run" } })).toBe(false);
    expect(isOverlayHistoryState(null)).toBe(false);
    expect(consumeSuppressedOverlayPop()).toBe(false);
  });
});
