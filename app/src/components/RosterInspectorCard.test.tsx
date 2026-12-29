// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { RosterInspectorCard } from "./RosterInspectorCard";
import { getBstBadgeClass } from "./ui";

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
        evolutions: [{ to_species: "staravia", trigger: "level-up", min_level: 14, item: null, condition_text: null }],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
      staravia: {
        id: 397,
        species_id: 397,
        species_slug: "staravia",
        regional_dex: 11,
        name: "staravia",
        display_name: "Staravia",
        form_name: null,
        aliases: [],
        is_default_form: true,
        is_mega: false,
        is_battle_only: false,
        other_forms: [],
        types: ["normal", "flying"],
        abilities: ["intimidate"],
        base_stats: { hp: 55, attack: 75, defense: 50, sp_atk: 40, sp_def: 40, speed: 80, bst: 340 },
        ev_yield: { speed: 2 },
        capture_rate: 120,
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
      "wing-attack": {
        name: "Wing Attack",
        type: "flying",
        category: "physical",
        power: 60,
        accuracy: 100,
        pp: 35,
        priority: 0,
        short_effect: "Inflicts regular damage with no additional effect.",
      },
      "quick-attack": {
        name: "Quick Attack",
        type: "normal",
        category: "physical",
        power: 40,
        accuracy: 100,
        pp: 30,
        priority: 1,
        short_effect: "Inflicts regular damage. Usually goes first.",
      },
    },
    abilities: {
      "keen-eye": { name: "Keen Eye", short_effect: "Prevents accuracy from being lowered." },
    },
    types: {
      normal: { name: "Normal", damage_relations: { double_damage_to: [], half_damage_to: [], no_damage_to: [] } },
      flying: { name: "Flying", damage_relations: { double_damage_to: [], half_damage_to: [], no_damage_to: [] } },
    },
    items: {
      "silk-scarf": { name: "Silk Scarf", category: "held-items", short_effect: "Boosts Normal-type moves by 20%." },
    },
    natures: {
      adamant: { name: "Adamant", increased_stat: "attack", decreased_stat: "sp_atk" },
    },
    locations: {
      "route-201": { name: "Route 201", story_order: 1, is_encounter_area: true, nearby: [], encounters: {}, trainer_ids: [] },
      "route-202": { name: "Route 202", story_order: 2, is_encounter_area: true, nearby: [], encounters: {}, trainer_ids: [] },
    },
    trainers: {},
  };
}

function makeRun(overrides?: Record<string, RunState["encounters"][string]>, fullParty = false): RunState {
  const baseParty: RunState["encounters"] = {
    "route-201": {
      locationId: "route-201",
      outcome: "caught",
      pokemonSlug: "starly",
      nickname: "Pip",
      level: 12,
      status: "party",
      ability: "keen-eye",
      nature: "adamant",
      heldItem: "silk-scarf",
      moves: ["wing-attack", "quick-attack"],
      ivs: { hp: 31, attack: 28, defense: 10, sp_atk: 0, sp_def: 15, speed: 31 },
      evs: { hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 },
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    },
  };

  if (fullParty) {
    for (let i = 1; i <= 5; i += 1) {
      baseParty[`slot-${i}`] = {
        locationId: `slot-${i}`,
        outcome: "caught",
        pokemonSlug: "bidoof",
        nickname: `Pal ${i}`,
        level: 10 + i,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
      };
    }
    baseParty["route-202"] = {
      locationId: "route-202",
      outcome: "caught",
      pokemonSlug: "starly",
      nickname: "Spare",
      level: 8,
      status: "box",
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    };
  }

  return {
    id: "run-1",
    name: "Test Run",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: { ...baseParty, ...(overrides ?? {}) },
    beatenTrainers: {},
  };
}

describe("RosterInspectorCard (Lab & Original coexistence)", () => {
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
    document.documentElement.removeAttribute("data-ui-style");
    vi.unstubAllGlobals();
  });

  function renderInspector(
    uiStyle: "original" | "lab",
    run: RunState,
    selectedLocationId = "route-201",
    overrides: Partial<Parameters<typeof RosterInspectorCard>[0]> = {},
  ) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    document.documentElement.setAttribute("data-ui-style", uiStyle);
    const props = {
      bundle: makeBundle(),
      run,
      selectedLocationId,
      onOpenTab: vi.fn(),
      onSetPokemonStatus: vi.fn(),
      onSwapPartyMember: vi.fn(),
      onEvolvePokemon: vi.fn(),
      onEditPokemonSet: vi.fn(),
      onOpenEncounterModal: vi.fn(),
      onOpenCalc: vi.fn(),
      embedded: true,
      ...overrides,
    };
    act(() => {
      root.render(
        <SettingsProvider>
          <RosterInspectorCard {...props} />
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("renders Base Stats with aligned right-side IV/EV columns, BST, EVs X/510, emerald/rose nature tinting, and mobile-only status bar in Lab", () => {
    const props = renderInspector("lab", makeRun());

    const text = container.textContent ?? "";
    expect(text).toContain("Pip");
    expect(text).toContain("Starly");
    expect(text).toContain("Base Stats");
    expect(text).toContain("BST 245");
    expect(text).toContain("EVs 508/510");

    // Aligned IV and EV columns after the stat bar
    const headerCells = Array.from(container.querySelectorAll("div")).find(
      (el) => el.textContent?.trim() === "StatBaseIVEVAct",
    );
    expect(headerCells).not.toBeUndefined();
    const headerLabels = Array.from(headerCells!.children).map((c) => c.textContent?.trim());
    expect(headerLabels).toEqual(["Stat", "Base", "", "IV", "EV", "Act"]);

    // Emerald/rose nature +/- stat tinting classes
    const html = container.innerHTML;
    expect(html).toContain("lab:text-emerald-600");
    expect(html).toContain("lab:dark:text-emerald-400");
    expect(html).toContain("lab:text-rose-600");
    expect(html).toContain("lab:dark:text-rose-400");
    expect(text).toContain("Atk+");
    expect(text).toContain("SpA−");

    // 4-way status bar is strictly mobile-only in Lab (lab:md:hidden)
    const statusGroup = container.querySelector('[role="group"][aria-label="Pokémon status"]')!;
    expect(statusGroup).not.toBeNull();
    expect(statusGroup.parentElement?.className).toContain("lab:md:hidden");
    expect(Array.from(statusGroup.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "Party",
      "Box",
      "Graveyard",
      "Released",
    ]);

    // Edit Set action in Moves header & footer
    const editSetBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Edit Set",
    )!;
    expect(editSetBtn).not.toBeUndefined();
    act(() => editSetBtn.click());
    expect(props.onEditPokemonSet).toHaveBeenCalledWith("route-201");

    // Pokédex & Location links
    const locationBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Route 201"),
    )!;
    act(() => locationBtn.click());
    expect(props.onOpenTab).toHaveBeenCalledWith("location", "route-201", "Route 201");

    const pokedexBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Pokédex",
    )!;
    act(() => pokedexBtn.click());
    expect(props.onOpenTab).toHaveBeenCalledWith("pokemon", "starly", "Starly");

    // Zero rounded-full text badges
    for (const span of Array.from(container.querySelectorAll("span"))) {
      if ((span.textContent ?? "").trim().length > 0) {
        expect(span.className).not.toContain("rounded-full");
      }
    }
  });

  it("shows HoverTooltip popovers for ability, held item, and moves on hover", () => {
    renderInspector("lab", makeRun());

    const abilityTrigger = Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Keen Eye"))!
      .closest("[data-tooltip-trigger]")!;
    act(() => {
      abilityTrigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Prevents accuracy from being lowered.");
    act(() => {
      abilityTrigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });

    const itemTrigger = Array.from(container.querySelectorAll("span"))
      .find((s) => s.textContent?.trim() === "Silk Scarf")!
      .closest("[data-tooltip-trigger]")!;
    act(() => {
      itemTrigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Boosts Normal-type moves by 20%.");
    act(() => {
      itemTrigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });

    const moveTrigger = Array.from(container.querySelectorAll("span"))
      .find((s) => s.textContent?.trim() === "Wing Attack")!
      .closest("[data-tooltip-trigger]")!;
    act(() => {
      moveTrigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Inflicts regular damage with no additional effect.");
  });

  it("supports EvolutionModal (.ce-* primitives), party swap flow, and memorial loss notes", () => {
    const props = renderInspector("lab", makeRun());

    const evoBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Evolve",
    )!;
    act(() => evoBtn.click());
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Evolve Pip?");
    const confirmEvo = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Evolve into Staravia"),
    )!;
    expect(confirmEvo.className).toContain("ce-btn-primary");
    act(() => confirmEvo.click());
    expect(props.onEvolvePokemon).toHaveBeenCalledWith("route-201", "staravia");

    // Full party swap flow
    const swapProps = renderInspector("lab", makeRun(undefined, true), "route-202");
    const partyStatusBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Pokémon status"] button'),
    ).find((b) => b.textContent === "Party")!;
    act(() => partyStatusBtn.click());
    expect(container.textContent).toContain("Party is full (6/6)");
    const firstSwapBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Pal 1"),
    )!;
    act(() => firstSwapBtn.click());
    expect(swapProps.onSwapPartyMember).toHaveBeenCalledWith("route-202", "slot-1");

    // Dead Pokémon memorial note flow
    const deadRun = makeRun({
      "route-201": {
        locationId: "route-201",
        outcome: "caught",
        pokemonSlug: "starly",
        nickname: "Pip",
        level: 12,
        status: "dead",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const deadProps = renderInspector("lab", deadRun, "route-201");
    const textarea = container.querySelector("textarea")!;
    expect(textarea).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      nativeSetter.call(textarea, "Fell to Roark");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveNoteBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Save Note",
    )!;
    act(() => saveNoteBtn.click());
    expect(deadProps.onSetPokemonStatus).toHaveBeenCalledWith("route-201", "dead", "Fell to Roark");
  });

  it("color-codes the BST badge using BST tier cutoffs with readable contrast text", () => {
    expect(getBstBadgeClass(299)).toBe("border-black/15 bg-red-600 text-white");
    expect(getBstBadgeClass(300)).toBe("border-black/15 bg-orange-500 text-[#0f172a]");
    expect(getBstBadgeClass(349)).toBe("border-black/15 bg-orange-500 text-[#0f172a]");
    expect(getBstBadgeClass(350)).toBe("border-black/15 bg-amber-400 text-[#0f172a]");
    expect(getBstBadgeClass(449)).toBe("border-black/15 bg-amber-400 text-[#0f172a]");
    expect(getBstBadgeClass(450)).toBe("border-black/15 bg-lime-500 text-[#0f172a]");
    expect(getBstBadgeClass(499)).toBe("border-black/15 bg-lime-500 text-[#0f172a]");
    expect(getBstBadgeClass(500)).toBe("border-black/15 bg-emerald-500 text-[#0f172a]");
    expect(getBstBadgeClass(599)).toBe("border-black/15 bg-emerald-500 text-[#0f172a]");
    expect(getBstBadgeClass(600)).toBe("border-black/15 bg-cyan-500 text-[#0f172a]");

    renderInspector("lab", makeRun());
    const bstBadge = Array.from(container.querySelectorAll("span")).find(
      (s) => s.textContent?.trim() === "BST 245",
    )!;
    expect(bstBadge).not.toBeUndefined();
    expect(bstBadge.className).toContain("bg-red-600");
    expect(bstBadge.className).toContain("text-white");
    expect(bstBadge.className).not.toContain("rounded-full");
  });
});
