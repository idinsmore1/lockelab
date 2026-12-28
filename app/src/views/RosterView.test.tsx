// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { RosterView } from "./RosterView";

function makeBundle(): GameBundle {
  return {
    schema_version: "1",
    meta: {
      id: "platinum",
      name: "Platinum",
      extends: null,
      generation: 4,
      version: "platinum",
      version_group: "platinum",
      region: "sinnoh",
      pokedex: null,
      sprite_url_template: "https://example.test/{id}.png",
      sprite_fallback_url_template: "https://example.test/fallback/{id}.png",
      default_rules: [],
    },
    pokemon: {
      starly: {
        id: 396,
        species_id: 396,
        species_slug: "starly",
        regional_dex: 10,
        name: "starly",
        display_name: "Starly",
        form_name: null,
        aliases: [],
        is_default_form: true,
        is_mega: false,
        is_battle_only: false,
        other_forms: [],
        types: ["normal", "flying"],
        abilities: ["keen-eye"],
        base_stats: { hp: 40, attack: 55, defense: 30, sp_atk: 30, sp_def: 30, speed: 60, bst: 245 },
        ev_yield: { speed: 1 },
        capture_rate: 255,
        growth_rate: "medium-slow",
        evolutions: [],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
      shinx: {
        id: 403,
        species_id: 403,
        species_slug: "shinx",
        regional_dex: 17,
        name: "shinx",
        display_name: "Shinx",
        form_name: null,
        aliases: [],
        is_default_form: true,
        is_mega: false,
        is_battle_only: false,
        other_forms: [],
        types: ["electric"],
        abilities: ["intimidate"],
        base_stats: { hp: 45, attack: 65, defense: 34, sp_atk: 40, sp_def: 34, speed: 45, bst: 263 },
        ev_yield: { attack: 1 },
        capture_rate: 235,
        growth_rate: "medium-slow",
        evolutions: [],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
      bidoof: {
        id: 399,
        species_id: 399,
        species_slug: "bidoof",
        regional_dex: 13,
        name: "bidoof",
        display_name: "Bidoof",
        form_name: null,
        aliases: [],
        is_default_form: true,
        is_mega: false,
        is_battle_only: false,
        other_forms: [],
        types: ["normal"],
        abilities: ["simple"],
        base_stats: { hp: 59, attack: 45, defense: 40, sp_atk: 35, sp_def: 40, speed: 31, bst: 250 },
        ev_yield: { hp: 1 },
        capture_rate: 255,
        growth_rate: "medium",
        evolutions: [],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
    },
    moves: {
      tackle: {
        name: "Tackle",
        type: "normal",
        category: "physical",
        power: 35,
        accuracy: 95,
        pp: 35,
        priority: 0,
        short_effect: "Inflicts regular damage.",
      },
    },
    abilities: {
      "keen-eye": { name: "Keen Eye", short_effect: "Prevents accuracy drops." },
      intimidate: { name: "Intimidate", short_effect: "Lowers foe Attack." },
      simple: { name: "Simple", short_effect: "Doubles stat changes." },
    },
    types: {
      normal: { name: "Normal", damage_relations: { double_damage_to: [], half_damage_to: [], no_damage_to: [] } },
      flying: { name: "Flying", damage_relations: { double_damage_to: [], half_damage_to: [], no_damage_to: [] } },
      electric: { name: "Electric", damage_relations: { double_damage_to: [], half_damage_to: [], no_damage_to: [] } },
    },
    items: {},
    natures: {
      jolly: { name: "Jolly", increased_stat: "speed", decreased_stat: "sp_atk" },
    },
    locations: {
      "route-201": { name: "Route 201", story_order: 1, is_encounter_area: true, nearby: [], encounters: {}, trainer_ids: [] },
      "route-202": { name: "Route 202", story_order: 2, is_encounter_area: true, nearby: [], encounters: {}, trainer_ids: [] },
      "route-203": { name: "Route 203", story_order: 3, is_encounter_area: true, nearby: [], encounters: {}, trainer_ids: [] },
    },
    trainers: {},
  };
}

function makeRun(empty = false): RunState {
  return {
    id: "run-1",
    name: "Platinum Run",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    beatenTrainers: {},
    encounters: empty
      ? {}
      : {
          "route-201": {
            locationId: "route-201",
            outcome: "caught",
            pokemonSlug: "starly",
            nickname: "Ace",
            level: 10,
            status: "party",
            ability: "keen-eye",
            nature: "jolly",
            moves: ["tackle"],
            deathNote: "",
            caughtAt: "2026-01-01T00:00:00.000Z",
          },
          "route-202": {
            locationId: "route-202",
            outcome: "caught",
            pokemonSlug: "shinx",
            nickname: "Spark",
            level: 8,
            status: "box",
            ability: "intimidate",
            deathNote: "",
            caughtAt: "2026-01-01T00:00:00.000Z",
          },
          "route-203": {
            locationId: "route-203",
            outcome: "caught",
            pokemonSlug: "bidoof",
            nickname: "Rip",
            level: 6,
            status: "dead",
            deathNote: "Crit on Route 203",
            caughtAt: "2026-01-01T00:00:00.000Z",
          },
        },
  };
}

describe("RosterView (Original vs Lab Split Desk)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1280 });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute("data-ui-style");
    vi.unstubAllGlobals();
  });

  function renderView(uiStyle: "original" | "lab", run = makeRun(), selectedLocationId = "route-201") {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    document.documentElement.setAttribute("data-ui-style", uiStyle);
    const props = {
      bundle: makeBundle(),
      run,
      selectedLocationId,
      onSelectLocationId: vi.fn(),
      onOpenTab: vi.fn(),
      onSetPokemonStatus: vi.fn(),
      onSwapPartyMember: vi.fn(),
      onReorderParty: vi.fn(),
      onEvolvePokemon: vi.fn(),
      onEditPokemonSet: vi.fn(),
      onOpenEncounterModal: vi.fn(),
      onOpenCalc: vi.fn(),
      onOpenSaveImport: vi.fn(),
    };
    act(() => {
      root.render(
        <SettingsProvider>
          <main>
            <RosterView {...props} />
          </main>
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("keeps Original filter tabs (Box, Party, Graveyard, All) and omits the docked desktop Inspector", () => {
    renderView("original");

    expect(container.querySelector('aside[aria-label="Pokémon inspector"]')).toBeNull();
    const filterButtons = Array.from(container.querySelectorAll("button")).map((b) =>
      (b.textContent ?? "").replace(/\s+/g, " ").trim(),
    );
    expect(filterButtons.some((t) => t.includes("Box"))).toBe(true);
    expect(filterButtons.some((t) => t.includes("Party"))).toBe(true);
    expect(filterButtons.some((t) => t.includes("Graveyard"))).toBe(true);
    expect(filterButtons.some((t) => t.includes("All"))).toBe(true);
    expect(filterButtons.some((t) => t.includes("Released"))).toBe(false);
  });

  it("renders Lab as a 2-column Split Desk with 6-slot Active Party .ce-well, strictly Box/Graveyard/Released tabs, send-to-Box quick action, and docked Inspector", () => {
    const props = renderView("lab");

    // Semantic h2 + exact DOM structure expected by e2e_verify.ts step 2b
    const partyHeading = Array.from(container.querySelectorAll("main h2")).find((h) =>
      (h.textContent ?? "").includes("Active Party"),
    )!;
    expect(partyHeading).not.toBeUndefined();
    expect(partyHeading.textContent?.trim()).toBe("Active Party (1/6)");
    const partyWell = container.querySelector('section[aria-label="Active party"]')!;
    expect(partyWell.className).toContain("ce-well");
    const grid = partyHeading.parentElement?.parentElement?.nextElementSibling;
    expect(grid).not.toBeNull();
    expect(grid!.children.length).toBe(6);

    // Send-to-Box quick action button on party tile
    const sendToBoxBtn = partyWell.querySelector<HTMLButtonElement>('button[aria-label="Move Ace to Box"]')!;
    expect(sendToBoxBtn).not.toBeNull();
    act(() => sendToBoxBtn.click());
    expect(props.onSetPokemonStatus).toHaveBeenCalledWith("route-201", "box");

    // Single-sheet Box browser with strictly Box | Graveyard | Released tabs
    const boxSection = container.querySelector('section[aria-label="Roster box browser"]')!;
    expect(boxSection.className).toContain("ce-sheet");
    const filterGroup = boxSection.querySelector('[role="group"][aria-label="Roster filter"]')!;
    const tabLabels = Array.from(filterGroup.querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(tabLabels).toEqual(["Box 1", "Graveyard 1", "Released 0"]);

    // Switch to Graveyard and verify Rip shows up
    const graveyardTab = Array.from(filterGroup.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith("Graveyard"),
    )!;
    act(() => graveyardTab.click());
    expect(boxSection.textContent).toContain("Rip");

    // Switch to Released and verify clean empty message
    const releasedTab = Array.from(filterGroup.querySelectorAll("button")).find((b) =>
      b.textContent?.startsWith("Released"),
    )!;
    act(() => releasedTab.click());
    expect(boxSection.textContent).toContain("No released Pokémon.");

    // Always-visible docked desktop Inspector sheet
    const aside = container.querySelector('aside[aria-label="Pokémon inspector"]')!;
    expect(aside).not.toBeNull();
    expect(aside.className).toContain("ce-sheet");
    expect(aside.textContent).toContain("Ace");
    expect(aside.textContent).toContain("Base Stats");

    // Clicking a party member on desktop does NOT open a modal dialog overlay
    const aceTile = partyWell.querySelector<HTMLElement>('[aria-label^="Inspect Ace"]')!;
    act(() => aceTile.click());
    expect(props.onSelectLocationId).toHaveBeenCalledWith("route-201");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // Zero rounded-full text badges
    for (const span of Array.from(container.querySelectorAll("span"))) {
      if ((span.textContent ?? "").trim().length > 0) {
        expect(span.className).not.toContain("rounded-full");
      }
    }
  });

  it("opens the bottom-sheet ModalShell Inspector on mobile (<768px) in Lab and shows empty state cleanly", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 390 });
    renderView("lab");

    const partyWell = container.querySelector('section[aria-label="Active party"]')!;
    const aceTile = partyWell.querySelector<HTMLElement>('[aria-label^="Inspect Ace"]')!;
    act(() => aceTile.click());

    const dialog = document.body.querySelector('[role="dialog"][aria-label="Pokémon inspector"]')!;
    expect(dialog).not.toBeNull();
    const panel = dialog.querySelector(".ce-floating")!;
    expect(panel.className).toContain("max-h-[88dvh]");

    // Empty state
    const emptyProps = renderView("lab", makeRun(true), null as unknown as string);
    expect(container.textContent).toContain("No Caught Pokémon Yet");
    const logBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Log Encounters",
    )!;
    act(() => logBtn.click());
    expect(emptyProps.onOpenTab).toHaveBeenCalledWith("run", "", "Encounters");
  });
});
