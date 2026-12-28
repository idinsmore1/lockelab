// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider, type UiStyle } from "../state/settingsStore";
import type { TabDescriptor } from "../types/run";
import { TabBar, type TabBarProps } from "./TabBar";

const SAMPLE_TABS: TabDescriptor[] = [
  { id: "run", kind: "run", slug: "run", label: "Encounters" },
  { id: "bosses", kind: "bosses", slug: "bosses", label: "Bosses" },
  { id: "roster", kind: "roster", slug: "roster", label: "Roster" },
  { id: "pokemon:garchomp", kind: "pokemon", slug: "garchomp", label: "Garchomp" },
  { id: "location:route-201", kind: "location", slug: "route-201", label: "Route 201" },
];

function makeProps(overrides: Partial<TabBarProps> = {}): TabBarProps {
  return {
    tabs: SAMPLE_TABS,
    activeTabId: "run",
    onActivate: vi.fn(),
    onClose: vi.fn(),
    onCloseClosableTabs: vi.fn(),
    onOpenSearch: vi.fn(),
    ...overrides,
  };
}

describe("TabBar Original vs Lab Top-Accent Bookmarks", () => {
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

  function renderTabBar(uiStyle: UiStyle, propsOverrides: Partial<TabBarProps> = {}) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    const props = makeProps(propsOverrides);
    act(() => {
      root.render(
        <SettingsProvider>
          <TabBar {...props} />
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("keeps Original TabBar untouched with elevated shadow rule", () => {
    renderTabBar("original");
    expect(container.querySelector(".ce-tabbar-elevated")).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Workspace tabs"] button[title$="(E)"]')).not.toBeNull();
  });

  it("renders Lab Top-Accent Bookmarks with --ce-surface active tab, 2.5px --ce-accent top indicator, and preserved (E)/(B)/(R) shortcut titles", () => {
    const props = renderTabBar("lab", { activeTabId: "pokemon:garchomp" });
    expect(container.querySelector(".ce-tabbar-elevated")).toBeNull();

    const nav = container.querySelector('nav[aria-label="Workspace tabs"]')!;
    expect(nav.querySelector('button[title="Jump to Encounters tab (E)"]')).not.toBeNull();
    expect(nav.querySelector('button[title="Jump to Bosses tab (B)"]')).not.toBeNull();
    expect(nav.querySelector('button[title="Jump to Roster tab (R)"]')).not.toBeNull();

    const activeBtn = nav.querySelector<HTMLButtonElement>('button[aria-current="page"]')!;
    expect(activeBtn.textContent).toContain("Garchomp");
    const activeWrapper = activeBtn.parentElement!;
    expect(activeWrapper.className).toContain("bg-[var(--ce-surface)]");
    expect(activeWrapper.className).toContain("shadow-[inset_0_2.5px_0_var(--ce-accent)]");

    // Switching tabs works
    const bossesBtn = nav.querySelector<HTMLButtonElement>('button[title="Jump to Bosses tab (B)"]')!;
    act(() => {
      bossesBtn.click();
    });
    expect(props.onActivate).toHaveBeenCalledWith("bosses");

    // Closing a closable tab via X button works
    const closeGarchomp = nav.querySelector<HTMLButtonElement>('button[aria-label="Close Garchomp tab"]')!;
    act(() => {
      closeGarchomp.click();
    });
    expect(props.onClose).toHaveBeenCalledWith("pokemon:garchomp");

    // Middle-click closes closable tab
    act(() => {
      activeWrapper.dispatchEvent(new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));
    });
    expect(props.onClose).toHaveBeenCalledTimes(2);

    // Clear (N) dropdown uses .ce-floating and triggers close callbacks
    const clearTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Clear tabs (2 open)"]')!;
    act(() => {
      clearTrigger.click();
    });
    const clearMenu = container.querySelector<HTMLElement>('[role="menu"][aria-label="Clear tabs"]')!;
    expect(clearMenu).not.toBeNull();
    expect(clearMenu.className).toContain("ce-floating");

    const closeOthersBtn = Array.from(clearMenu.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Close other tabs"),
    )!;
    act(() => {
      closeOthersBtn.click();
    });
    expect(props.onCloseClosableTabs).toHaveBeenCalledWith("pokemon:garchomp");
  });
});
