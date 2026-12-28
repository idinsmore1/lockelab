// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileSwipeDestination } from "../hooks/swipeMath";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import { BOSSES_TAB, ENCOUNTERS_TAB, ROSTER_TAB, type TabDescriptor } from "../types/run";
import { MobileOmniPillDock } from "./MobileOmniPillDock";

const RESEARCH_TAB: TabDescriptor = {
  id: "pokemon:garchomp",
  kind: "pokemon",
  slug: "garchomp",
  label: "Garchomp",
};

const DESTINATIONS: MobileSwipeDestination[] = [
  { id: `tab:${ENCOUNTERS_TAB.id}`, kind: "tab", tab: ENCOUNTERS_TAB, label: ENCOUNTERS_TAB.label },
  { id: `tab:${BOSSES_TAB.id}`, kind: "tab", tab: BOSSES_TAB, label: BOSSES_TAB.label },
  { id: `tab:${ROSTER_TAB.id}`, kind: "tab", tab: ROSTER_TAB, label: ROSTER_TAB.label },
  { id: "mode:calc", kind: "calc", label: "Calc" },
  { id: `tab:${RESEARCH_TAB.id}`, kind: "tab", tab: RESEARCH_TAB, label: RESEARCH_TAB.label },
];

function createTouchEvent(type: "touchstart" | "touchmove" | "touchend", clientX: number, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touch = { clientX, clientY };
  Object.defineProperty(event, "touches", {
    value: type === "touchend" ? [] : [touch],
  });
  return event;
}

describe("MobileOmniPillDock (Lab vs Original)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  function setStoredUiStyle(uiStyle: "original" | "lab"): void {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
  }

  it("keeps Original untouched with the 3-piece dock and tablist dot strip", () => {
    setStoredUiStyle("original");
    act(() => {
      root.render(
        <SettingsProvider>
          <MobileOmniPillDock
            destinations={DESTINATIONS}
            activeDestinationId={`tab:${BOSSES_TAB.id}`}
            onNavigate={vi.fn()}
            onCloseTab={vi.fn()}
            onOpenGrid={vi.fn()}
            onOpenSearch={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    const nav = container.querySelector('nav[aria-label="Mobile navigation dock"]')!;
    expect(nav).not.toBeNull();
    expect(nav.querySelector(".ce-floating")).toBeNull();
    expect(nav.querySelector('[role="tablist"][aria-label="Open views"]')).not.toBeNull();
    expect(nav.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("renders Lab as a unified .ce-floating capsule with spatial segment bar, divided actions, and 40px+ touch targets", () => {
    setStoredUiStyle("lab");
    const onNavigate = vi.fn();
    const onCloseTab = vi.fn();
    const onOpenGrid = vi.fn();
    const onOpenSearch = vi.fn();

    act(() => {
      root.render(
        <SettingsProvider>
          <MobileOmniPillDock
            destinations={DESTINATIONS}
            activeDestinationId={`tab:${BOSSES_TAB.id}`}
            onNavigate={onNavigate}
            onCloseTab={onCloseTab}
            onOpenGrid={onOpenGrid}
            onOpenSearch={onOpenSearch}
          />
        </SettingsProvider>,
      );
    });

    const nav = container.querySelector('nav[aria-label="Mobile navigation dock"]')!;
    const capsule = nav.querySelector(".ce-floating");
    expect(capsule).not.toBeNull();

    // Integrated top spatial segment progress bar (non-button segments)
    const progress = capsule!.querySelector('[role="progressbar"][aria-label="Open views"]')!;
    expect(progress).not.toBeNull();
    expect(progress.getAttribute("aria-valuemin")).toBe("1");
    expect(progress.getAttribute("aria-valuemax")).toBe(String(DESTINATIONS.length));
    expect(progress.getAttribute("aria-valuenow")).toBe("2");
    expect(progress.getAttribute("aria-valuetext")).toContain("Bosses, 2 of 5");
    expect(progress.querySelectorAll("button")).toHaveLength(0);
    expect(progress.querySelectorAll('[data-segment-active="true"]')).toHaveLength(1);

    // Divided action row controls
    const deckBtn = nav.querySelector<HTMLButtonElement>('button[aria-label="Open tab deck (5 open)"]')!;
    const prevBtn = nav.querySelector<HTMLButtonElement>('button[aria-label="Previous: Encounters"]')!;
    const activeBtn = nav.querySelector<HTMLButtonElement>(
      'button[aria-label="Active view Bosses, 2 of 5. Tap or swipe up for tab deck"]',
    )!;
    const nextBtn = nav.querySelector<HTMLButtonElement>('button[aria-label="Next: Roster"]')!;
    const searchBtn = nav.querySelector<HTMLButtonElement>('button[aria-label="Open Omnisearch"]')!;

    expect(deckBtn).not.toBeNull();
    expect(prevBtn).not.toBeNull();
    expect(activeBtn).not.toBeNull();
    expect(nextBtn).not.toBeNull();
    expect(searchBtn).not.toBeNull();

    // Verify 40px+ sizing classes on every button and zero rounded-full badges
    for (const btn of Array.from(nav.querySelectorAll("button"))) {
      expect(btn.className).toMatch(/(?:^|\s)(?:h-12|h-10|min-h-\[40px\])(?=\s|$)/);
    }
    for (const span of Array.from(nav.querySelectorAll("span"))) {
      expect(span.className).not.toContain("rounded-full");
    }

    act(() => {
      deckBtn.click();
      prevBtn.click();
      nextBtn.click();
      activeBtn.click();
      searchBtn.click();
    });

    expect(onOpenGrid).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenCalledWith(DESTINATIONS[0], "prev");
    expect(onNavigate).toHaveBeenCalledWith(DESTINATIONS[2], "next");
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it("renders a 40px+ close button for closable research tabs and supports horizontal & swipe-up gestures in Lab", () => {
    setStoredUiStyle("lab");
    const onNavigate = vi.fn();
    const onCloseTab = vi.fn();
    const onOpenGrid = vi.fn();

    act(() => {
      root.render(
        <SettingsProvider>
          <MobileOmniPillDock
            destinations={DESTINATIONS}
            activeDestinationId={`tab:${RESEARCH_TAB.id}`}
            onNavigate={onNavigate}
            onCloseTab={onCloseTab}
            onOpenGrid={onOpenGrid}
            onOpenSearch={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    const closeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Close Garchomp tab"]')!;
    expect(closeBtn).not.toBeNull();
    expect(closeBtn.className).toContain("min-h-[40px]");
    expect(closeBtn.className).toContain("min-w-[40px]");

    act(() => {
      closeBtn.click();
    });
    expect(onCloseTab).toHaveBeenCalledWith(RESEARCH_TAB.id);

    // Swipe right -> navigate to previous destination (Calc)
    const swipeSurface = container.querySelector<HTMLDivElement>(".touch-pan-y")!;
    expect(swipeSurface).not.toBeNull();

    act(() => {
      swipeSurface.dispatchEvent(createTouchEvent("touchstart", 100, 100));
      swipeSurface.dispatchEvent(createTouchEvent("touchmove", 150, 102));
      swipeSurface.dispatchEvent(createTouchEvent("touchend", 150, 102));
    });
    expect(onNavigate).toHaveBeenCalledWith(DESTINATIONS[3], "prev");

    // Swipe up -> open tab deck
    act(() => {
      swipeSurface.dispatchEvent(createTouchEvent("touchstart", 120, 140));
      swipeSurface.dispatchEvent(createTouchEvent("touchmove", 122, 100));
      swipeSurface.dispatchEvent(createTouchEvent("touchend", 122, 100));
    });
    expect(onOpenGrid).toHaveBeenCalledTimes(1);
  });
});
