// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import { BOSSES_TAB, ENCOUNTERS_TAB, ROSTER_TAB, type TabDescriptor } from "../types/run";
import { MobileTabSwitcherSheet } from "./MobileTabSwitcherSheet";

const RESEARCH_TABS: TabDescriptor[] = [
  { id: "pokemon:garchomp", kind: "pokemon", slug: "garchomp", label: "Garchomp" },
  { id: "location:route-201", kind: "location", slug: "route-201", label: "Route 201" },
];

const ALL_TABS: TabDescriptor[] = [ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB, ...RESEARCH_TABS];

describe("MobileTabSwitcherSheet (Lab vs Original)", () => {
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
    document.body.style.overflow = "";
    vi.unstubAllGlobals();
  });

  function setStoredUiStyle(uiStyle: "original" | "lab"): void {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
  }

  it("keeps Original untouched with 2-column research cards while inheriting ModalShell's unified .ce-scrim/.ce-floating", () => {
    setStoredUiStyle("original");
    act(() => {
      root.render(
        <SettingsProvider>
          <MobileTabSwitcherSheet
            isOpen
            tabs={ALL_TABS}
            activeDestinationId={`tab:${ENCOUNTERS_TAB.id}`}
            workspaceMode="tracker"
            partyCount={4}
            badgesEarned={3}
            totalBadges={8}
            onNavigateDestination={vi.fn()}
            onCloseTab={vi.fn()}
            onCloseAllResearchTabs={vi.fn()}
            onGoToEditor={vi.fn()}
            onOpenSearch={vi.fn()}
            onClose={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    // ModalShell unifies .ce-scrim and .ce-floating across both Original and Lab via CSS inheritance
    expect(dialog.className).toContain("ce-scrim");
    expect(dialog.querySelector(".ce-floating")).not.toBeNull();
    // Original keeps its own 2-column research card grid rather than Lab's single-column .divide-y list
    expect(dialog.querySelector(".divide-y")).toBeNull();
    expect(dialog.textContent).toContain("Tap any card to jump");
  });

  it("renders Lab compact 2x2 Core & Calc tiles, single-column Research Tabs with rectangular kind tags, and 40px+ controls", () => {
    setStoredUiStyle("lab");
    const onNavigateDestination = vi.fn();
    const onCloseTab = vi.fn();
    const onCloseAllResearchTabs = vi.fn();
    const onGoToEditor = vi.fn();
    const onOpenSearch = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <SettingsProvider>
          <MobileTabSwitcherSheet
            isOpen
            tabs={ALL_TABS}
            activeDestinationId={`tab:${RESEARCH_TABS[0].id}`}
            workspaceMode="tracker"
            partyCount={4}
            badgesEarned={3}
            totalBadges={8}
            onNavigateDestination={onNavigateDestination}
            onCloseTab={onCloseTab}
            onCloseAllResearchTabs={onCloseAllResearchTabs}
            onGoToEditor={onGoToEditor}
            onOpenSearch={onOpenSearch}
            onClose={onClose}
          />
        </SettingsProvider>,
      );
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.className).toContain("ce-scrim");
    expect(dialog.querySelector(".ce-floating")).not.toBeNull();

    // Body scroll lock active while open
    expect(document.body.style.overflow).toBe("hidden");

    // Header close button has 40px+ touch target
    const closeSheetBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close workspace deck"]')!;
    expect(closeSheetBtn).not.toBeNull();
    expect(closeSheetBtn.className).toContain("min-h-[40px]");
    expect(closeSheetBtn.className).toContain("min-w-[40px]");

    // Top section: 2x2 Core & Calc tiles
    const sections = Array.from(dialog.querySelectorAll("section"));
    expect(sections).toHaveLength(2);
    const coreButtons = Array.from(sections[0].querySelectorAll("button"));
    expect(coreButtons).toHaveLength(4); // Encounters, Bosses, Roster, Damage Calc
    expect(sections[0].textContent).toContain("4/6 in party");
    expect(sections[0].textContent).toContain("3/8 badges");
    expect(sections[0].textContent).toContain("Damage Calc");

    // Bottom section: single-column research list with rectangular kind tags and 40px+ close buttons
    const researchList = sections[1].querySelector(".divide-y")!;
    expect(researchList).not.toBeNull();
    const garchompClose = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close Garchomp tab"]')!;
    expect(garchompClose).not.toBeNull();
    expect(garchompClose.className).toContain("min-h-[40px]");
    expect(garchompClose.className).toContain("min-w-[40px]");

    // Verify rectangular kind tag (no rounded-full on any text span inside the sheet)
    const kindTag = Array.from(researchList.querySelectorAll("span")).find(
      (s) => s.textContent?.trim() === "Pokémon",
    )!;
    expect(kindTag).toBeDefined();
    expect(kindTag.className).toContain("rounded");
    expect(kindTag.className).not.toContain("rounded-full");

    for (const span of Array.from(dialog.querySelectorAll("span"))) {
      if ((span.textContent ?? "").trim().length > 0) {
        expect(span.className).not.toContain("rounded-full");
      }
    }

    // Every button inside the sheet has >= 40px min-height class
    for (const btn of Array.from(dialog.querySelectorAll("button"))) {
      expect(btn.className).toMatch(/(?:^|\s)(?:min-h-\[40px\]|min-h-\[44px\]|min-h-\[48px\]|h-10|h-12)(?=\s|$)/);
    }

    // Exercise actions
    act(() => {
      garchompClose.click();
    });
    expect(onCloseTab).toHaveBeenCalledWith("pokemon:garchomp");

    const calcBtn = coreButtons.find((b) => b.textContent?.includes("Damage Calc"))!;
    act(() => {
      calcBtn.click();
    });
    expect(onNavigateDestination).toHaveBeenCalledWith({ id: "mode:calc", kind: "calc", label: "Calc" });

    const saveEditorBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Editor"),
    )!;
    const clearBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Clear (2)"),
    )!;
    const newTabBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("New Tab"),
    )!;

    act(() => {
      saveEditorBtn.click();
      clearBtn.click();
      newTabBtn.click();
    });

    expect(onGoToEditor).toHaveBeenCalledTimes(1);
    expect(onCloseAllResearchTabs).toHaveBeenCalledTimes(1);
    expect(onOpenSearch).toHaveBeenCalledTimes(1);

    // Escape key dismisses the sheet
    const callsBeforeEsc = onClose.mock.calls.length;
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(callsBeforeEsc + 1);
  });

  it("renders empty research state cleanly and releases body scroll lock when closed", () => {
    setStoredUiStyle("lab");
    const onClose = vi.fn();

    act(() => {
      root.render(
        <SettingsProvider>
          <MobileTabSwitcherSheet
            isOpen
            tabs={[ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB]}
            activeDestinationId={`tab:${ENCOUNTERS_TAB.id}`}
            workspaceMode="tracker"
            partyCount={1}
            badgesEarned={0}
            totalBadges={8}
            onNavigateDestination={vi.fn()}
            onCloseTab={vi.fn()}
            onCloseAllResearchTabs={vi.fn()}
            onGoToEditor={vi.fn()}
            onOpenSearch={vi.fn()}
            onClose={onClose}
          />
        </SettingsProvider>,
      );
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain("No research tabs open yet.");
    expect(document.body.style.overflow).toBe("hidden");

    // Backdrop click closes sheet
    act(() => {
      dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      dialog.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Closing releases scroll lock
    act(() => {
      root.render(
        <SettingsProvider>
          <MobileTabSwitcherSheet
            isOpen={false}
            tabs={[ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB]}
            activeDestinationId={`tab:${ENCOUNTERS_TAB.id}`}
            workspaceMode="tracker"
            partyCount={1}
            badgesEarned={0}
            totalBadges={8}
            onNavigateDestination={vi.fn()}
            onCloseTab={vi.fn()}
            onCloseAllResearchTabs={vi.fn()}
            onGoToEditor={vi.fn()}
            onOpenSearch={vi.fn()}
            onClose={onClose}
          />
        </SettingsProvider>,
      );
    });
    expect(document.body.style.overflow).toBe("");
  });
});
