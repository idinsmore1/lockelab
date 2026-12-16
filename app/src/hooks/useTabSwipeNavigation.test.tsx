// @vitest-environment happy-dom
import { act, memo, useCallback, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileSwipePreviewTracker } from "../components/MobileSwipePreviewTracker";
import { BOSSES_TAB, ENCOUNTERS_TAB, ROSTER_TAB } from "../types/run";
import { buildMobileSwipeDestinations } from "./swipeMath";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createTouchEvent(type: string, clientX: number, clientY: number): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as unknown as {
    touches: Array<{ clientX: number; clientY: number }>;
  };
  evt.touches = type === "touchend" || type === "touchcancel" ? [] : [{ clientX, clientY }];
  return evt as unknown as Event;
}

describe("useTabSwipeNavigation and MobileSwipePreviewTracker", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("isolates mid-drag preview updates from parent renders and clears willChange on cancel", () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const destinations = buildMobileSwipeDestinations([ENCOUNTERS_TAB, ROSTER_TAB]);
    const onSwitch = vi.fn();
    let parentRenderCount = 0;

    const ParentShell = memo(function ParentShell() {
      parentRenderCount += 1;
      const swipeContainerRef = useRef<HTMLDivElement | null>(null);
      const swipeContentRef = useRef<HTMLDivElement | null>(null);
      const handleSwitch = useCallback(onSwitch, []);
      return (
        <div>
          <div ref={swipeContainerRef} data-testid="swipe-container">
            <div ref={swipeContentRef} data-testid="swipe-content">
              Content
            </div>
          </div>
          <MobileSwipePreviewTracker
            containerRef={swipeContainerRef}
            contentRef={swipeContentRef}
            destinations={destinations}
            activeId={`tab:${ENCOUNTERS_TAB.id}`}
            enabled
            onSwitch={handleSwitch}
          />
        </div>
      );
    });

    act(() => {
      root.render(<ParentShell />);
    });

    expect(parentRenderCount).toBe(1);
    const swipeContainer = container.querySelector<HTMLDivElement>('[data-testid="swipe-container"]')!;
    const swipeContent = container.querySelector<HTMLDivElement>('[data-testid="swipe-content"]')!;
    Object.defineProperty(swipeContainer, "offsetWidth", { value: 390, configurable: true });

    // Start touch in safe interior, drag left past axis lock (10px) and ready threshold (60px).
    act(() => {
      swipeContainer.dispatchEvent(createTouchEvent("touchstart", 260, 200));
      swipeContainer.dispatchEvent(createTouchEvent("touchmove", 240, 200));
    });
    expect(swipeContent.style.willChange).toBe("transform");
    expect(container.textContent).toContain("Roster");

    act(() => {
      swipeContainer.dispatchEvent(createTouchEvent("touchmove", 180, 200));
    });
    // ParentShell did not re-render when preview appeared or changed readiness.
    expect(parentRenderCount).toBe(1);

    // Cancel animates back and clears preview + willChange cleanly after transition.
    act(() => {
      swipeContainer.dispatchEvent(createTouchEvent("touchcancel", 180, 200));
      vi.advanceTimersByTime(220);
    });
    expect(swipeContent.style.willChange).toBe("");
    expect(onSwitch).not.toHaveBeenCalled();

    // Drag past commit threshold and release -> invokes onSwitch.
    act(() => {
      swipeContainer.dispatchEvent(createTouchEvent("touchstart", 260, 200));
      swipeContainer.dispatchEvent(createTouchEvent("touchmove", 180, 200));
      swipeContainer.dispatchEvent(createTouchEvent("touchend", 180, 200));
    });
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(onSwitch.mock.calls[0][0].id).toBe(`tab:${ROSTER_TAB.id}`);
    expect(parentRenderCount).toBe(1);
  });

  it("does not attach touch listeners when viewport is desktop (>= 768px)", () => {
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true, writable: true });
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      media: "(max-width: 767px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const destinations = buildMobileSwipeDestinations([ENCOUNTERS_TAB, BOSSES_TAB]);
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");

    function DesktopHarness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      const contentRef = useRef<HTMLDivElement | null>(null);
      return (
        <div ref={containerRef}>
          <div ref={contentRef} />
          <MobileSwipePreviewTracker
            containerRef={containerRef}
            contentRef={contentRef}
            destinations={destinations}
            activeId={`tab:${ENCOUNTERS_TAB.id}`}
            enabled
            onSwitch={vi.fn()}
          />
        </div>
      );
    }

    act(() => {
      root.render(<DesktopHarness />);
    });

    const touchMoveCalls = addSpy.mock.calls.filter(([event]) => event === "touchmove");
    expect(touchMoveCalls).toHaveLength(0);
  });
});
