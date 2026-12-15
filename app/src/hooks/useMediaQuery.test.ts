// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useMediaQuery } from "./useMediaQuery";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockMediaQueryList {
  matches: boolean;
  media: string;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  dispatchChange: (nextMatches: boolean) => void;
}

function createMockMatchMedia(initialMatches: boolean): {
  matchMedia: (query: string) => MediaQueryList;
  setMatches: (next: boolean) => void;
  listenerCount: () => number;
} {
  const listeners = new Set<() => void>();
  let current = initialMatches;

  const list: MockMediaQueryList = {
    get matches() {
      return current;
    },
    media: "(min-width: 640px)",
    addEventListener(_type: string, listener: () => void) {
      listeners.add(listener);
    },
    removeEventListener(_type: string, listener: () => void) {
      listeners.delete(listener);
    },
    dispatchChange(nextMatches: boolean) {
      current = nextMatches;
      for (const cb of Array.from(listeners)) cb();
    },
  };

  return {
    matchMedia: () => list as unknown as MediaQueryList,
    setMatches: (next: boolean) => list.dispatchChange(next),
    listenerCount: () => listeners.size,
  };
}

function Probe({ query, fallback }: { query: string; fallback?: boolean }) {
  const matches = useMediaQuery(query, fallback);
  return createElement("div", { "data-matches": String(matches) }, matches ? "desktop" : "mobile");
}

const originalMatchMedia = window.matchMedia;
let activeRoot: Root | null = null;
let activeContainer: HTMLDivElement | null = null;

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  if (activeContainer) {
    activeContainer.remove();
    activeContainer = null;
  }
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
});

describe("useMediaQuery", () => {
  it("returns serverFallback (true by default) when matchMedia is unavailable", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const html = renderToStaticMarkup(createElement(Probe, { query: "(min-width: 640px)" }));
    expect(html).toContain("desktop");

    const htmlFalse = renderToStaticMarkup(createElement(Probe, { query: "(min-width: 640px)", fallback: false }));
    expect(htmlFalse).toContain("mobile");
  });

  it("tracks live matchMedia change events and cleans up listeners on unmount", () => {
    const mock = createMockMatchMedia(false);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: mock.matchMedia,
    });

    activeContainer = document.createElement("div");
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);

    act(() => {
      activeRoot!.render(createElement(Probe, { query: "(min-width: 640px)" }));
    });
    expect(activeContainer.textContent).toBe("mobile");
    expect(mock.listenerCount()).toBe(1);

    act(() => {
      mock.setMatches(true);
    });
    expect(activeContainer.textContent).toBe("desktop");

    act(() => {
      mock.setMatches(false);
    });
    expect(activeContainer.textContent).toBe("mobile");

    act(() => {
      activeRoot!.unmount();
    });
    activeRoot = null;
    expect(mock.listenerCount()).toBe(0);
  });
});
