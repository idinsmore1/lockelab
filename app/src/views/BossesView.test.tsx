// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBossRoleMeta, getBossSpineColor } from "../components/BossesSection";
import { POKEMONDB_TYPE_COLORS } from "../components/TypeBadge";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import {
  BOSSES_RAIL_WIDTH_STORAGE_KEY,
  BossesView,
  DEFAULT_RAIL_WIDTH,
  MIN_RAIL_WIDTH,
  getBossRailMode,
  getTypePipStyle,
  type BossesViewProps,
} from "./BossesView";

const platinumBundle = loadTestBundle("platinum");
const platinumIndex = buildDerivedDexIndex(platinumBundle);

describe("BossesSection Lab role markers and spine rules", () => {
  it("maps all 6 boss role archetypes plus custom trainer_class fallback", () => {
    expect(getBossRoleMeta({ boss_category: "gym", trainer_class: "Leader", badge_number: 1 }).label).toBe("Leader");
    expect(getBossRoleMeta({ boss_category: "gym", trainer_class: "Leader", badge_number: 1 }).className).toContain("emerald");

    expect(getBossRoleMeta({ boss_category: "rival", trainer_class: "Rival", badge_number: null }).label).toBe("Rival");
    expect(getBossRoleMeta({ boss_category: "rival", trainer_class: "Rival", badge_number: null }).className).toContain("sky");

    expect(getBossRoleMeta({ boss_category: "evil_team", trainer_class: "Commander", badge_number: null }).label).toBe("Evil Team");
    expect(getBossRoleMeta({ boss_category: "evil_team", trainer_class: "Commander", badge_number: null }).className).toContain("rose");

    expect(getBossRoleMeta({ boss_category: "elite_four", trainer_class: "Elite Four", badge_number: null }).label).toBe("E4");
    expect(getBossRoleMeta({ boss_category: "elite_four", trainer_class: "Elite Four", badge_number: null }).className).toContain("violet");

    expect(getBossRoleMeta({ boss_category: "champion", trainer_class: "Champion", badge_number: null }).label).toBe("Champion");
    expect(getBossRoleMeta({ boss_category: "champion", trainer_class: "Champion", badge_number: null }).className).toContain("amber");

    expect(getBossRoleMeta({ boss_category: "story", trainer_class: "Boss", badge_number: null }).label).toBe("Story");
    expect(getBossRoleMeta({ boss_category: null, trainer_class: "Kahuna", badge_number: null }).label).toBe("Kahuna");
  });

  it("reserves colored left rail spines strictly for type specialists", () => {
    expect(getBossSpineColor({ specialty_type: "rock", boss_category: "gym" })).not.toBe("var(--ce-border)");
    expect(getBossSpineColor({ specialty_type: null, boss_category: "rival" })).toBe("var(--ce-border)");
    expect(getBossSpineColor({ specialty_type: null, boss_category: "evil_team" })).toBe("var(--ce-border)");
    expect(getBossSpineColor({ specialty_type: null, boss_category: "champion" })).toBe("var(--ce-border)");
    expect(getBossSpineColor({ specialty_type: null, boss_category: "story" })).toBe("var(--ce-border)");
  });
});

describe("BossesView Original vs Lab Split Gauntlet", () => {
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

  function renderBosses(
    overrides: Partial<BossesViewProps> = {},
    settingsExtra: Record<string, unknown> = {},
  ) {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ version: 1, showLeagueBosses: true, showStoryBattles: true, ...settingsExtra }),
    );
    const run = overrides.run ?? createNewRun(platinumBundle.meta.id, "Platinum Boss Test", ["level-caps"]);
    const props: BossesViewProps = {
      bundle: platinumBundle,
      dexIndex: platinumIndex,
      run,
      onOpenTab: vi.fn(),
      onToggleTrainerBeaten: vi.fn(),
      onOpenCalcForTrainer: vi.fn(),
      onEditBossTeam: vi.fn(),
      onGoToEncounters: vi.fn(),
      onWipedHere: vi.fn(),
      ...overrides,
    };
    act(() => {
      root.render(
        <SettingsProvider>
          <BossesView {...props} />
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("renders Lab Split Gauntlet rail with folded progress/filters, role markers, type-only spines/badges, and no OPPONENT PARTY eyebrow", () => {
    const props = renderBosses();

    const rail = container.querySelector("aside.ce-sheet")!;
    expect(rail).not.toBeNull();
    // Progress bar folded into rail header and matches E2E regex `/N \/ M defeated/`
    expect(rail.textContent).toMatch(/0\s*\/\s*\d+ defeated/);
    expect(rail.querySelector('[role="progressbar"][aria-label="Bosses defeated"]')).not.toBeNull();

    // E4 & Story checkbox-backed filter labels preserve exact E2E label text
    const labels = Array.from(rail.querySelectorAll("label"));
    expect(labels.some((l) => l.textContent?.includes("Elite Four & Champion") && l.querySelector("input[type='checkbox']"))).toBe(true);
    expect(labels.some((l) => l.textContent?.includes("Major Story Battles") && l.querySelector("input[type='checkbox']"))).toBe(true);

    // Role markers appear across bosses and never use rounded-full
    const list = rail.querySelector('[role="list"][aria-label="Boss progression order"]')!;
    expect(list.textContent).toContain("Leader");
    expect(list.textContent).toContain("E4");
    expect(list.textContent).toContain("Champion");
    const roundedFullTextBadges = Array.from(container.querySelectorAll("span.rounded-full")).filter(
      (el) => (el.textContent?.trim() ?? "").length > 0,
    );
    expect(roundedFullTextBadges).toEqual([]);

    // Verify Roark (type specialist) has colored spine; Cynthia (non-type Champion) has neutral hairline spine
    const items = Array.from(list.querySelectorAll("li"));
    const roarkRow = items.find((li) => li.textContent?.includes("Roark"))!;
    const roarkSpine = roarkRow.querySelector<HTMLSpanElement>('span[aria-hidden="true"]')!;
    expect(roarkSpine.className).toContain("w-1");
    expect(roarkSpine.style.backgroundColor).not.toBe("var(--ce-border)");

    const cynthiaRow = items.find((li) => li.textContent?.includes("Cynthia"))!;
    const cynthiaSpine = cynthiaRow.querySelector<HTMLSpanElement>('span[aria-hidden="true"]')!;
    expect(cynthiaSpine.className).toContain("w-[2px]");
    expect(cynthiaSpine.style.backgroundColor).toBe("var(--ce-border)");

    // Inspect Roark in the right Prep Desk
    const inspectRoark = list.querySelector<HTMLButtonElement>('button[aria-label="Inspect Roark"]')!;
    act(() => {
      inspectRoark.click();
    });

    const desk = container.querySelector('section[aria-label*="prep desk"]')!;
    expect(desk).not.toBeNull();
    expect(desk.className).toContain("ce-sheet");
    expect(desk.className).toContain("flex-1");
    expect(desk.querySelector(".ce-well")).not.toBeNull();
    // Redundant OPPONENT PARTY eyebrow is omitted in Lab
    expect(desk.textContent?.toUpperCase()).not.toContain("OPPONENT PARTY");

    // HoverTooltip triggers preserved inside opponent tiles (abilities, moves, held items)
    const tooltips = desk.querySelectorAll("[data-tooltip-trigger]");
    expect(tooltips.length).toBeGreaterThan(0);

    // Calc vs Boss, Mark defeated, and Wiped here actions work
    const calcBtn = Array.from(desk.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Calc vs Boss"),
    )!;
    act(() => {
      calcBtn.click();
    });
    expect(props.onOpenCalcForTrainer).toHaveBeenCalled();

    const markRoark = list.querySelector<HTMLButtonElement>('button[aria-label="Mark Roark as defeated"]')!;
    act(() => {
      markRoark.click();
    });
    expect(props.onToggleTrainerBeaten).toHaveBeenCalledWith(expect.any(String), true);

    const wipedBtn = Array.from(desk.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Wiped"),
    )!;
    act(() => {
      wipedBtn.click();
    });
    expect(props.onWipedHere).toHaveBeenCalled();
  });

  it("maps rail width thresholds and splits dual-type party pips diagonally (top-left -> bottom-right)", () => {
    expect(getBossRailMode(72)).toBe("icon");
    expect(getBossRailMode(119)).toBe("icon");
    expect(getBossRailMode(120)).toBe("compact");
    expect(getBossRailMode(239)).toBe("compact");
    expect(getBossRailMode(240)).toBe("standard");
    expect(getBossRailMode(419)).toBe("standard");
    expect(getBossRailMode(420)).toBe("wide");

    const monoStyle = getTypePipStyle(["grass"]);
    expect(monoStyle.backgroundColor).toBe(POKEMONDB_TYPE_COLORS.grass);
    expect(monoStyle.backgroundImage).toBeUndefined();

    const dualStyle = getTypePipStyle(["grass", "poison"]);
    expect(dualStyle.backgroundColor).toBe(POKEMONDB_TYPE_COLORS.grass);
    expect(dualStyle.backgroundImage).toBe(
      `linear-gradient(135deg, ${POKEMONDB_TYPE_COLORS.grass} 0% 49%, ${POKEMONDB_TYPE_COLORS.poison} 51% 100%)`,
    );
  });

  it("resizes the split divider via keyboard/double-click, persists width, and renders diagonal dual-type pips in wide mode", () => {
    renderBosses();

    const rail = container.querySelector<HTMLElement>("aside.ce-sheet")!;
    const separator = container.querySelector<HTMLElement>('[role="separator"]')!;
    expect(separator).not.toBeNull();
    expect(separator.getAttribute("aria-orientation")).toBe("vertical");
    expect(separator.getAttribute("aria-valuenow")).toBe(String(DEFAULT_RAIL_WIDTH));
    expect(rail.getAttribute("data-rail-mode")).toBe("standard");
    expect(rail.querySelectorAll("[data-party-type-pip]").length).toBe(0);

    // Home collapses to icon strip
    act(() => {
      separator.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(rail.getAttribute("data-rail-mode")).toBe("icon");
    expect(separator.getAttribute("aria-valuenow")).toBe(String(MIN_RAIL_WIDTH));
    expect(localStorage.getItem(BOSSES_RAIL_WIDTH_STORAGE_KEY)).toBe(String(MIN_RAIL_WIDTH));

    // End expands to wide mode with party type color pips instead of "# mon"
    act(() => {
      separator.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(rail.getAttribute("data-rail-mode")).toBe("wide");
    expect(rail.textContent).not.toMatch(/\b\d+\s+mon\b/i);

    const pips = Array.from(rail.querySelectorAll<HTMLSpanElement>("[data-party-type-pip]"));
    expect(pips.length).toBeGreaterThan(0);

    // Platinum Gardenia has Roserade (Grass / Poison) -> diagonal linear-gradient(135deg, ...)
    const roseradePip = pips.find((el) => el.title.includes("Roserade"));
    expect(roseradePip).toBeDefined();
    expect(roseradePip!.style.backgroundImage).toContain("135deg");
    expect(roseradePip!.style.backgroundImage).toContain(POKEMONDB_TYPE_COLORS.grass);
    expect(roseradePip!.style.backgroundImage).toContain(POKEMONDB_TYPE_COLORS.poison);

    // Double-click resets back to default balanced split
    act(() => {
      separator.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(rail.getAttribute("data-rail-mode")).toBe("standard");
    expect(separator.getAttribute("aria-valuenow")).toBe(String(DEFAULT_RAIL_WIDTH));
    expect(localStorage.getItem(BOSSES_RAIL_WIDTH_STORAGE_KEY)).toBe(String(DEFAULT_RAIL_WIDTH));
  });
});
