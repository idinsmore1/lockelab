// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import { CloudContext, type CloudState } from "../sync/context";
import { AccountMenu } from "../sync/AccountMenu";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { BattlePrepStickyNote } from "./BattlePrepStickyNote";
import { KeyboardShortcutsModal } from "./KeyboardShortcutsModal";
import { ModalShell } from "./ModalShell";
import { RunRulesBadge } from "./RunRulesBadge";
import {
  Card,
  HoverTooltip,
  INPUT_CLASS,
  NotFoundCard,
  PokemonChip,
  SearchFilterBar,
  SegmentedControl,
  SELECT_CLASS,
  StatSpreadEditor,
} from "./ui";

const LAB_COMPONENTS_CSS_PATH = path.resolve(__dirname, "../styles/lab-components.css");

function setStoredUiStyle(uiStyle: "original" | "lab"): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
  document.documentElement.setAttribute("data-ui-style", uiStyle);
}

function makeMinimalBundle(): GameBundle {
  return {
    meta: {
      id: "test-game",
      name: "Test Game",
      generation: 4,
      region: "sinnoh",
    },
    locations: {},
    pokemon: {},
    moves: {},
    items: {},
    abilities: {},
    natures: {},
    trainers: {
      roark: {
        id: "roark",
        name: "Roark",
        trainer_class: "Gym Leader",
        is_boss: true,
        boss_order: 1,
        location_id: null,
        team: [],
      },
    },
  } as unknown as GameBundle;
}

function makeMinimalRun(): RunState {
  return {
    id: "run-1",
    gameId: "test-game",
    name: "Test Run",
    rules: ["permadeath", "level-caps"],
    encounters: {},
    beatenTrainers: {
      roark: {
        beatenAt: "2026-01-01T00:00:00.000Z",
        prepNotes: "Lead Turtwig\nSwitch on Stealth Rock",
      },
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as unknown as RunState;
}

describe("Shared UI primitives, additive ModalShell, and overlays (Original vs Lab)", () => {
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
    document.documentElement.removeAttribute("data-ui-style");
    vi.unstubAllGlobals();
  });

  it("upgrades ui.tsx primitives to .ce-* classes with stripped raw utilities and 40px+/16px mobile ergonomics", () => {
    setStoredUiStyle("lab");
    expect(INPUT_CLASS).toBe("ce-input");
    expect(SELECT_CLASS).toContain("ce-input");

    const ivs = { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 };
    const evs = { hp: 252, attack: 0, defense: 4, sp_atk: 0, sp_def: 0, speed: 252 };

    act(() => {
      root.render(
        <SettingsProvider>
          <Card title="Card Title">
            <NotFoundCard entityLabel="Trainer" slug="missing" gameName="Test Game" />
            <SearchFilterBar value="garchomp" onChange={vi.fn()} placeholder="Search roster" />
            <SegmentedControl
              ariaLabel="Filter mode"
              value="all"
              onChange={vi.fn()}
              options={[
                { value: "all", label: "All" },
                { value: "party", label: "Party" },
              ]}
            />
            <PokemonChip label="Garchomp" sublabel="Lv. 48" active onClick={vi.fn()} />
            <StatSpreadEditor
              ivs={ivs}
              evs={evs}
              onChangeIv={vi.fn()}
              onChangeEv={vi.fn()}
              onPresetIvs={vi.fn()}
              onResetEvs={vi.fn()}
            />
          </Card>
        </SettingsProvider>,
      );
    });

    const card = container.querySelector("section")!;
    expect(card.className).toContain("ce-sheet");
    expect(card.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-xs)\b/);

    const notFound = container.querySelector(".ce-sheet.text-center")!;
    expect(notFound).not.toBeNull();
    expect(notFound.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-xs)\b/);

    const searchInput = container.querySelector<HTMLInputElement>('input[placeholder="Search roster"]')!;
    expect(searchInput.className).toContain("ce-input");
    expect(searchInput.className).toContain("text-base");
    expect(searchInput.className).toContain("pl-8");
    expect(searchInput.className).toContain("pr-10");
    expect(searchInput.className).toContain("sm:pr-7");
    expect(searchInput.className).not.toMatch(/\b(?:bg-white|border-slate-200)\b/);

    const clearBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Clear filter"]')!;
    expect(clearBtn.className).toContain("ce-btn-ghost");
    expect(clearBtn.className).toContain("min-h-[40px]");
    expect(clearBtn.className).toContain("min-w-[40px]");

    const segGroup = container.querySelector<HTMLElement>('[role="group"][aria-label="Filter mode"]')!;
    expect(segGroup.className).toContain("ce-well");
    expect(segGroup.className).toContain("ce-segmented-track");
    expect(segGroup.className).not.toMatch(/\b(?:bg-slate-100|border-slate-200)\b/);

    const activeSeg = segGroup.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!;
    expect(activeSeg.className).toContain("ce-segmented-active");
    expect(activeSeg.className).toContain("min-h-[40px]");
    expect(activeSeg.className).not.toMatch(/\b(?:bg-white|shadow-2xs)\b/);

    const chip = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Garchomp"),
    )!;
    expect(chip.className).toContain("ce-btn-secondary");
    expect(chip.className).toContain("ce-chip-active");
    expect(chip.className).not.toMatch(/\b(?:bg-white|border-slate-200)\b/);

    const statWells = container.querySelectorAll(".ce-well");
    // SegmentedControl track + EV well + IV well
    expect(statWells.length).toBeGreaterThanOrEqual(3);
    const evInput = container.querySelector<HTMLInputElement>('input[aria-label="HP EV"]')!;
    expect(evInput.className).toContain("ce-input");
    expect(evInput.className).toContain("text-base");
    expect(evInput.className).not.toContain("bg-white");

    const all31Btn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "All 31",
    )!;
    expect(all31Btn.className).toContain("ce-btn-secondary");
  });

  it("renders HoverTooltip bubble with .ce-floating and rounded-lg (8px radius)", () => {
    setStoredUiStyle("lab");
    act(() => {
      root.render(
        <HoverTooltip heading="Earthquake" text="Hits adjacent Pokémon.">
          <button type="button">EQ</button>
        </HoverTooltip>,
      );
    });

    const trigger = container.querySelector<HTMLElement>("[data-tooltip-trigger]")!;
    Object.defineProperty(trigger, "getBoundingClientRect", {
      value: () => ({ left: 200, top: 200, right: 240, bottom: 224, width: 40, height: 24 }),
    });

    act(() => {
      trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });

    const tooltip = document.body.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip).not.toBeNull();
    expect(tooltip.className).toContain("ce-floating");
    expect(tooltip.className).toContain("rounded-lg");
    expect(tooltip.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-lg)\b/);
  });

  it("makes ModalShell panelClassName strictly additive across modal and drawer variants with .ce-scrim, .ce-floating, .ce-well footer, and 40px+ close button", () => {
    for (const style of ["original", "lab"] as const) {
      setStoredUiStyle(style);
      act(() => {
        root.render(
          <ModalShell
            isOpen
            onClose={vi.fn()}
            variant="modal"
            title="Test Modal"
            subtitle="Additive panel delta"
            panelClassName="h-[94dvh] sm:h-auto"
            footer={<button type="button">Save</button>}
          >
            <p>Modal body</p>
          </ModalShell>,
        );
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.className).toContain("ce-scrim");
      const panel = dialog.querySelector<HTMLElement>('[data-modal-variant="modal"]')!;
      expect(panel).not.toBeNull();
      expect(panel.className).toContain("ce-floating");
      expect(panel.className).toContain("ce-sheet-enter");
      // Caller delta is appended rather than replacing .ce-floating
      expect(panel.className).toContain("h-[94dvh]");
      expect(panel.className).toContain("sm:h-auto");
      expect(panel.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-xl)\b/);

      const footer = panel.querySelector<HTMLElement>(".ce-modal-footer")!;
      expect(footer.className).toContain("ce-well");
      expect(footer.className).toContain("rounded-none");
      expect(footer.className).toContain("border-0");
      expect(footer.className).toContain("border-t");

      const closeBtn = panel.querySelector<HTMLButtonElement>('button[aria-label="Close modal"]')!;
      expect(closeBtn.className).toContain("ce-modal-close");
      expect(closeBtn.className).toContain("min-h-[40px]");
      expect(closeBtn.className).toContain("min-w-[40px]");

      // Drawer variant also unifies on .ce-scrim, .ce-floating, .ce-well footer, and .ce-modal-close
      act(() => {
        root.render(
          <ModalShell
            isOpen
            onClose={vi.fn()}
            variant="drawer"
            title="Test Drawer"
            panelClassName="max-w-lg"
            footer={<button type="button">Done</button>}
          >
            <p>Drawer body</p>
          </ModalShell>,
        );
      });

      const drawerDialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(drawerDialog.className).toContain("ce-scrim");
      const drawerPanel = drawerDialog.querySelector<HTMLElement>('aside[data-modal-variant="drawer"]')!;
      expect(drawerPanel.className).toContain("ce-floating");
      expect(drawerPanel.className).toContain("max-w-lg");
      expect(drawerPanel.className).toContain("sm:border-l");
      expect(drawerPanel.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-2xl)\b/);
    }
  });

  it("scopes KeyboardShortcutsModal tone='dark' purely via CSS (no .ce-force-dark-slate, .ce-well rows, tactile <kbd>, .ce-btn-primary CTA)", () => {
    for (const style of ["original", "lab"] as const) {
      setStoredUiStyle(style);
      act(() => {
        root.render(
          <KeyboardShortcutsModal isOpen onClose={vi.fn()} onReplayWalkthrough={vi.fn()} />,
        );
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      const panel = dialog.querySelector<HTMLElement>('[data-modal-tone="dark"]')!;
      expect(panel).not.toBeNull();
      expect(panel.className).toContain("ce-floating");
      expect(panel.className).not.toContain("ce-force-dark-slate");
      expect(panel.className).not.toMatch(/\b(?:bg-\[#161e2e\]|border-slate-700)\b/);

      const rows = panel.querySelectorAll(".ce-shortcut-row");
      expect(rows.length).toBeGreaterThan(5);
      expect(rows[0].className).toContain("ce-well");

      const kbds = panel.querySelectorAll("kbd");
      expect(kbds.length).toBeGreaterThan(5);
      for (const kbd of Array.from(kbds)) {
        expect(kbd.className).toContain("ce-shortcut-kbd");
        expect(kbd.className).not.toContain("rounded-full");
      }

      const cta = Array.from(panel.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Take Interactive Tour"),
      )!;
      expect(cta.className).toContain("ce-btn-primary");
      expect(cta.className).toContain("min-h-[40px]");
    }

    const css = readFileSync(LAB_COMPONENTS_CSS_PATH, "utf8");
    expect(css).toContain(':root:not([data-ui-style="lab"]) .ce-floating[data-modal-tone="dark"]');
    expect(css).toContain('[data-ui-style="lab"] .ce-shortcut-kbd');
    expect(css).toContain('[data-ui-style="lab"] .ce-sticky-amber');
    expect(css).toContain('[data-ui-style="lab"][data-theme-mode="dark"] .ce-sticky-amber');
  });

  it("upgrades BattlePrepStickyNote to .ce-floating.ce-sticky-amber with 16px mobile inputs and 40px+ buttons", () => {
    setStoredUiStyle("lab");
    act(() => {
      root.render(
        <BattlePrepStickyNote
          isOpen
          bundle={makeMinimalBundle()}
          run={makeMinimalRun()}
          trainerId="roark"
          onSelectTrainer={vi.fn()}
          onChangePrepNotes={vi.fn()}
          onClose={vi.fn()}
          onOpenCalc={vi.fn()}
        />,
      );
    });

    const note = document.body.querySelector<HTMLElement>('aside[aria-label="Battle Prep Notes"]')!;
    expect(note).not.toBeNull();
    expect(note.className).toContain("ce-floating");
    expect(note.className).toContain("ce-sticky-amber");
    expect(note.className).not.toMatch(/\b(?:bg-white|border-amber-300|shadow-2xl)\b/);

    const select = note.querySelector<HTMLSelectElement>('select[aria-label="Trainer for prep notes"]')!;
    expect(select.className).toContain("ce-input");
    expect(select.className).toContain("text-base");

    const textarea = note.querySelector<HTMLTextAreaElement>('textarea[aria-label="Battle prep notes"]')!;
    expect(textarea.className).toContain("ce-input");
    expect(textarea.className).toContain("text-base");

    const closeBtn = note.querySelector<HTMLButtonElement>('button[aria-label="Close Battle Prep Notes"]')!;
    expect(closeBtn.className).toContain("min-h-[40px]");
    expect(closeBtn.className).toContain("min-w-[40px]");

    const clearBtn = note.querySelector<HTMLButtonElement>('button[aria-label="Clear prep notes for this trainer"]')!;
    expect(clearBtn.className).toContain("min-h-[40px]");
    expect(clearBtn.className).toContain("min-w-[40px]");
  });

  it("upgrades AccountMenu and RunRulesBadge desktop popovers to .ce-floating rounded-xl with stripped raw utilities", () => {
    setStoredUiStyle("lab");
    const mockCloud = {
      accountId: "acc-1",
      providers: ["github"],
      busy: false,
      status: "Synced",
      refresh: vi.fn(),
      logout: vi.fn(),
    } as unknown as CloudState;

    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width: 640px"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    act(() => {
      root.render(
        <CloudContext.Provider value={mockCloud}>
          <div>
            <AccountMenu onOpen={vi.fn()} className="acct-trigger" />
            <RunRulesBadge rules={["permadeath", "level-caps"]} onUpdateRules={vi.fn()} />
          </div>
        </CloudContext.Provider>,
      );
    });

    const acctTrigger = container.querySelector<HTMLButtonElement>(".acct-trigger")!;
    act(() => {
      acctTrigger.click();
    });

    const acctPopover = acctTrigger.parentElement!.querySelector<HTMLElement>(".ce-floating")!;
    expect(acctPopover).not.toBeNull();
    expect(acctPopover.className).toContain("rounded-xl");
    expect(acctPopover.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-xl)\b/);

    const rulesTrigger = Array.from(container.querySelectorAll("button")).find((b) =>
      b.getAttribute("aria-expanded") !== null && b !== acctTrigger,
    )!;
    expect(rulesTrigger.className).not.toMatch(/\b(?:bg-white|border-slate-200)\b/);

    act(() => {
      rulesTrigger.click();
    });

    const rulesPopover = container.querySelector<HTMLElement>('[role="region"][aria-label="Active Run Rules"]')!;
    expect(rulesPopover).not.toBeNull();
    expect(rulesPopover.className).toContain("ce-floating");
    expect(rulesPopover.className).toContain("rounded-xl");
    expect(rulesPopover.className).not.toMatch(/\b(?:bg-white|border-slate-200|shadow-lg)\b/);

    const editBtn = Array.from(rulesPopover.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Edit Rules"),
    )!;
    expect(editBtn.className).toContain("ce-btn-secondary");
    expect(editBtn.className).toContain("min-h-[40px]");
  });
});
