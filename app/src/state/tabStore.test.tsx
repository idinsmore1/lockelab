// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suppressTabPop } from "../hooks/useOverlayHistory";
import { BOSSES_TAB, ENCOUNTERS_TAB, ROSTER_TAB } from "../types/run";
import { TabProvider, useTabStore } from "./tabStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TabProvider deferred persistence, history mode, and popstate subscription", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, String(value)),
    });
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("supports history replace mode on activateTab and defers localStorage writes until timer/pagehide/unmount", () => {
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    const onPopTab = vi.fn();
    let api!: ReturnType<typeof useTabStore>;

    function Harness() {
      api = useTabStore();
      return <div data-testid="active">{api.activeTabId}</div>;
    }

    act(() => {
      root.render(
        <TabProvider runId="run-tab-1" gameId="platinum" onLongPressNewTab={vi.fn()}>
          <Harness />
        </TabProvider>,
      );
    });

    const unsub = api.subscribePopTab(onPopTab);

    // Initial hydration uses replaceState and schedules deferred persistence.
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("lockelab:tabs:v1:run-tab-1")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(JSON.parse(localStorage.getItem("lockelab:tabs:v1:run-tab-1")!)).toMatchObject({
      activeTabId: ENCOUNTERS_TAB.id,
    });

    // Swipe-style activation with { history: "replace" } replaces history without pushing.
    pushSpy.mockClear();
    replaceSpy.mockClear();
    act(() => {
      api.activateTab(BOSSES_TAB.id, { history: "replace" });
    });
    expect(api.activeTabId).toBe(BOSSES_TAB.id);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    // Not written synchronously on the commit frame.
    expect(JSON.parse(localStorage.getItem("lockelab:tabs:v1:run-tab-1")!).activeTabId).toBe(
      ENCOUNTERS_TAB.id,
    );

    // Flushing on pagehide persists immediately.
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(JSON.parse(localStorage.getItem("lockelab:tabs:v1:run-tab-1")!).activeTabId).toBe(
      BOSSES_TAB.id,
    );

    // Default activateTab still uses pushState.
    pushSpy.mockClear();
    act(() => {
      api.activateTab(ROSTER_TAB.id);
    });
    expect(pushSpy).toHaveBeenCalledTimes(1);

    // Suppressed overlay popstate does NOT notify subscribePopTab.
    act(() => {
      suppressTabPop(false);
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { tab: ENCOUNTERS_TAB, runId: "run-tab-1", gameId: "platinum" },
        }),
      );
    });
    expect(onPopTab).not.toHaveBeenCalled();

    // Non-suppressed tab popstate notifies subscribePopTab and updates active tab.
    act(() => {
      vi.runAllTimers();
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { tab: ENCOUNTERS_TAB, runId: "run-tab-1", gameId: "platinum" },
        }),
      );
    });
    expect(onPopTab).toHaveBeenCalledTimes(1);
    expect(api.activeTabId).toBe(ENCOUNTERS_TAB.id);

    // Unmount flushes any pending write immediately.
    act(() => {
      api.activateTab(BOSSES_TAB.id, { history: "replace" });
    });
    unsub();
    act(() => {
      root.unmount();
    });
    expect(JSON.parse(localStorage.getItem("lockelab:tabs:v1:run-tab-1")!).activeTabId).toBe(
      BOSSES_TAB.id,
    );
  });
});
