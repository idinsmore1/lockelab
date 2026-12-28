// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider, type UiStyle } from "../state/settingsStore";
import type { RunState } from "../types/run";
import { TopBar, type TopBarProps } from "./TopBar";

const SAMPLE_RUN: RunState = {
  id: "run-1",
  name: "Platinum Attempt 1",
  gameId: "platinum",
  createdAt: "2026-01-01T00:00:00.000Z",
  rules: ["first-encounter", "level-cap"],
  encounters: {},
  beatenTrainers: {},
};

function makeProps(overrides: Partial<TopBarProps> = {}): TopBarProps {
  return {
    activeRun: SAMPLE_RUN,
    runs: [SAMPLE_RUN],
    gameName: "Platinum",
    badgesEarned: 3,
    totalBadges: 8,
    levelCap: 26,
    levelCapTrainerName: "Fantina",
    workspaceMode: "tracker",
    feedbackUrl: "https://example.com/feedback",
    onChangeWorkspaceMode: vi.fn(),
    onOpenSearch: vi.fn(),
    onOpenSettings: vi.fn(),
    onSelectRun: vi.fn(),
    onRenameRun: vi.fn(),
    onDeleteRun: vi.fn(),
    onOpenNewRun: vi.fn(),
    onGoToRunTab: vi.fn(),
    onGoToBossesTab: vi.fn(),
    onGoToLevelCapTrainer: vi.fn(),
    onTogglePrepNote: vi.fn(),
    prepNoteLineCount: 2,
    ...overrides,
  };
}

describe("TopBar Original vs Lab Integrated Ledger", () => {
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

  function renderTopBar(uiStyle: UiStyle, propsOverrides: Partial<TopBarProps> = {}) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    const props = makeProps(propsOverrides);
    act(() => {
      root.render(
        <SettingsProvider>
          <TopBar {...props} />
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("preserves Original layout and Cap button copy when uiStyle is original", () => {
    renderTopBar("original");
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Cap26");
    expect(header.textContent).not.toContain("Lv. 26");
    expect(header.querySelector('[aria-label="Badges: 3 of 8"]')).not.toBeNull();
    expect(header.querySelector('[role="group"][aria-label="Workspace mode"]')).not.toBeNull();
  });

  it("renders Lab Integrated Ledger with fused Badges / Lv. XX pill, center Omnisearch trigger, and right mode switcher + utilities", () => {
    const props = renderTopBar("lab", { levelCap: 26 });
    const header = container.querySelector("header")!;

    // Fused telemetry pill contains both Badges and Lv. 26 with tabular-nums
    const badgesBtn = header.querySelector<HTMLButtonElement>('[aria-label="Badges: 3 of 8"]')!;
    expect(badgesBtn).not.toBeNull();
    expect(badgesBtn.textContent).toContain("3/8");

    const fusedPill = badgesBtn.parentElement!;
    expect(fusedPill.textContent).toContain("Lv. 26");
    const capBtn = Array.from(fusedPill.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Lv. 26"),
    )!;
    expect(capBtn).toBeDefined();
    expect(capBtn.className).toContain("tabular-nums");

    act(() => {
      capBtn.click();
    });
    expect(props.onGoToLevelCapTrainer).toHaveBeenCalledTimes(1);

    // Center Omnisearch trigger preserves E2E-compatible text and aria-label
    const searchBtn = header.querySelector<HTMLButtonElement>(
      'button[aria-label="Search Pokémon, trainers, routes, moves, items"]',
    )!;
    expect(searchBtn).not.toBeNull();
    expect(searchBtn.textContent).toContain("Search Pokémon, trainers, routes, moves, items");
    act(() => {
      searchBtn.click();
    });
    expect(props.onOpenSearch).toHaveBeenCalledTimes(1);

    // Right zone has segmented Workspace mode switcher + utilities
    const modeGroup = header.querySelector('[role="group"][aria-label="Workspace mode"]')!;
    expect(modeGroup).not.toBeNull();
    const calcBtn = Array.from(modeGroup.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Calc"),
    )!;
    act(() => {
      calcBtn.click();
    });
    expect(props.onChangeWorkspaceMode).toHaveBeenCalledWith("calc");

    // Zero rounded-full text pills in Lab header
    for (const el of Array.from(header.querySelectorAll("button, span, a"))) {
      if ((el.textContent || "").trim().length > 0) {
        expect(el.className).not.toContain("rounded-full");
      }
    }
  });

  it("omits the Lv. segment from the Lab fused telemetry pill when levelCap is null", () => {
    renderTopBar("lab", { levelCap: null });
    const header = container.querySelector("header")!;
    const badgesBtn = header.querySelector<HTMLButtonElement>('[aria-label="Badges: 3 of 8"]')!;
    expect(badgesBtn).not.toBeNull();
    const fusedPill = badgesBtn.parentElement!;
    expect(fusedPill.querySelectorAll("button")).toHaveLength(1);
    expect(fusedPill.textContent).not.toContain("Lv.");
  });

  it("uses .ce-floating for the Lab run switcher popover with working rename and delete confirmation", () => {
    const props = renderTopBar("lab");
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;

    act(() => {
      trigger.click();
    });

    const menu = container.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.className).toContain("ce-floating");

    // Rename flow uses .ce-input and commits on submit
    const renameBtn = menu.querySelector<HTMLButtonElement>('button[aria-label="Rename Platinum Attempt 1"]')!;
    act(() => {
      renameBtn.click();
    });
    const renameInput = menu.querySelector<HTMLInputElement>('input[aria-label="Rename Platinum Attempt 1"]')!;
    expect(renameInput).not.toBeNull();
    expect(renameInput.className).toContain("ce-input");

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(renameInput, "Platinum HC");
      renameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      menu.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(props.onRenameRun).toHaveBeenCalledWith("run-1", "Platinum HC");

    // Delete confirm flow
    const deleteBtn = menu.querySelector<HTMLButtonElement>('button[aria-label="Delete Platinum Attempt 1"]')!;
    act(() => {
      deleteBtn.click();
    });
    expect(menu.textContent).toContain('Delete');
    const confirmBtn = Array.from(menu.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Confirm",
    )!;
    act(() => {
      confirmBtn.click();
    });
    expect(props.onDeleteRun).toHaveBeenCalledWith("run-1");
  });
});
