// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DamageCalcWorkspace } from "../components/DamageCalcWorkspace";
import {
  buildDerivedDexIndex,
  formatTrainerSectionTitle,
  getOrderedTrainerLocationGroups,
  getTrainerRouteQueue,
} from "../data/dex";
import { MINI_BUNDLE } from "../data/fixtures/miniBundle";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { RunState } from "../types/run";
import { LocationView } from "../views/LocationView";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "./settingsStore";

const RAW_FORBIDDEN_RE = /\b(?:bg-white(?:\/\d+)?|bg-slate-50(?:\/\d+)?|border-slate-200(?:\/\d+)?|shadow-(?:2xs|xs|sm|md|lg|xl|2xl))\b/;

function makeTrainer(
  name: string,
  trainer_class: string,
  level: number,
  extra: Partial<TrainerEntry> = {},
): TrainerEntry {
  return {
    name,
    trainer_class,
    location_id: null,
    battle_format: "singles",
    is_boss: false,
    boss_category: null,
    boss_order: null,
    story_order: null,
    badge_number: null,
    level_cap: null,
    specialty_type: null,
    notes: null,
    party: [
      {
        pokemon_id: "bulbasaur",
        level,
        ability: "overgrow",
        held_item: null,
        moves: ["tackle"],
        nature: "hardy",
        ivs: null,
        evs: null,
      },
    ],
    ...extra,
  };
}

function makeSectionedBundle(): GameBundle {
  return {
    ...MINI_BUNDLE,
    locations: {
      starter: MINI_BUNDLE.locations.starter,
      "jubilife-city": {
        name: "Jubilife City",
        story_order: 11,
        is_encounter_area: false,
        nearby: [],
        encounters: {},
        trainer_ids: [],
      },
      "trainers-school": {
        name: "Trainers' School",
        story_order: null,
        is_encounter_area: false,
        nearby: [{ location_id: "jubilife-city", direction: null }],
        encounters: {},
        trainer_ids: ["school-kid-harrison"],
      },
      "sinnoh-route-204": {
        name: "Route 204",
        story_order: 12,
        is_encounter_area: true,
        nearby: [],
        encounters: {
          walk: [{ pokemon_id: "flabebe", min_level: 3, max_level: 5, rate: 50, conditions: [] }],
        },
        trainer_ids: [
          "youngster-tyler",
          "lass-samantha",
          "lass-sarah",
          "aroma-lady-taylor",
          "bug-catcher-brandon",
          "twins-liv-and-liz",
        ],
        trainer_sections: [
          {
            id: "south",
            name: "South",
            story_order: 12,
            trainer_ids: ["youngster-tyler", "lass-samantha", "lass-sarah"],
          },
          {
            id: "north",
            name: "North",
            story_order: 13.5,
            trainer_ids: ["aroma-lady-taylor", "bug-catcher-brandon", "twins-liv-and-liz"],
          },
        ],
      },
      "ravaged-path": {
        name: "Ravaged Path",
        story_order: 13,
        is_encounter_area: true,
        nearby: [],
        encounters: {},
        trainer_ids: ["hiker-daniel"],
      },
      "oreburgh-gym": {
        name: "Oreburgh Gym",
        story_order: null,
        is_encounter_area: false,
        nearby: [],
        encounters: {},
        trainer_ids: ["youngster-jonathon", "youngster-darius", "leader-roark"],
      },
      "mystery-house": {
        name: "Mystery House",
        story_order: null,
        is_encounter_area: false,
        nearby: [],
        encounters: {},
        trainer_ids: ["ace-trainer-quinn"],
      },
      "route-1": MINI_BUNDLE.locations["route-1"],
      "pokemon-league": MINI_BUNDLE.locations["pokemon-league"],
    },
    trainers: {
      ...MINI_BUNDLE.trainers,
      "school-kid-harrison": makeTrainer("Harrison", "School Kid", 6, { location_id: "trainers-school" }),
      "youngster-tyler": makeTrainer("Tyler", "Youngster", 7, { location_id: "sinnoh-route-204" }),
      "lass-samantha": makeTrainer("Samantha", "Lass", 7, { location_id: "sinnoh-route-204" }),
      "lass-sarah": makeTrainer("Sarah", "Lass", 8, { location_id: "sinnoh-route-204" }),
      "hiker-daniel": makeTrainer("Daniel", "Hiker", 11, { location_id: "ravaged-path" }),
      "aroma-lady-taylor": makeTrainer("Taylor", "Aroma Lady", 14, { location_id: "sinnoh-route-204" }),
      "bug-catcher-brandon": makeTrainer("Brandon", "Bug Catcher", 14, { location_id: "sinnoh-route-204" }),
      "twins-liv-and-liz": makeTrainer("Liv & Liz", "Twins", 15, {
        location_id: "sinnoh-route-204",
        battle_format: "doubles",
      }),
      "youngster-jonathon": makeTrainer("Jonathon", "Youngster", 10, { location_id: "oreburgh-gym" }),
      "youngster-darius": makeTrainer("Darius", "Youngster", 11, { location_id: "oreburgh-gym" }),
      "leader-roark": makeTrainer("Roark", "Leader", 14, {
        location_id: "oreburgh-gym",
        is_boss: true,
        boss_category: "gym",
        boss_order: 1,
        story_order: 20,
        badge_number: 1,
        level_cap: 14,
        specialty_type: "rock",
      }),
      "ace-trainer-quinn": makeTrainer("Quinn", "Ace Trainer", 35, { location_id: "mystery-house" }),
      "orphan-wanderer": makeTrainer("Wanderer", "Hiker", 18, { location_id: null }),
    },
  };
}

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-sections",
    gameId: MINI_BUNDLE.meta.id,
    name: "Sectioned Run",
    rules: ["first-encounter", "dupes-clause", "level-caps"],
    createdAt: "2026-01-01T00:00:00.000Z",
    encounters: {
      starter: {
        locationId: "starter",
        outcome: "caught",
        pokemonSlug: "bulbasaur",
        nickname: "Sprout",
        level: 10,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
      },
    },
    beatenTrainers: {},
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Unable to locate HTMLInputElement value setter");
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Trainer sections & ordered location groups", () => {
  const bundle = makeSectionedBundle();
  const dexIndex = buildDerivedDexIndex(bundle);

  it("formats section titles without duplicating location prefixes", () => {
    expect(formatTrainerSectionTitle("Route 204", "South")).toBe("Route 204 (South)");
    expect(formatTrainerSectionTitle("Route 204", "Route 204 (North)")).toBe("Route 204 (North)");
    expect(formatTrainerSectionTitle("Route 204", "route 204 — North")).toBe("route 204 — North");
    expect(formatTrainerSectionTitle("Route 204", "")).toBe("Route 204");
  });

  it("scopes getTrainerRouteQueue to the active trainer_section", () => {
    const run = makeRun();

    expect(getTrainerRouteQueue(bundle, dexIndex, run, "youngster-tyler")).toEqual({
      title: "Route 204 (South)",
      trainerIds: ["youngster-tyler", "lass-samantha", "lass-sarah"],
    });

    expect(getTrainerRouteQueue(bundle, dexIndex, run, "bug-catcher-brandon")).toEqual({
      title: "Route 204 (North)",
      trainerIds: ["aroma-lady-taylor", "bug-catcher-brandon", "twins-liv-and-liz"],
    });

    // Flat routes still return their location queue filtered for starter
    expect(getTrainerRouteQueue(bundle, dexIndex, run, "youngster-joey")).toEqual({
      title: "Route 1",
      trainerIds: ["youngster-joey", "rival-1-bulbasaur"],
    });

    // Elite Four & Champion block keeps league handling
    expect(getTrainerRouteQueue(bundle, dexIndex, run, "elite-four-lorelei")).toEqual({
      title: "Elite Four & Champion",
      trainerIds: ["elite-four-lorelei", "elite-four-lance", "champion-blue-bulbasaur"],
    });
  });

  it("orders trainer location groups by story_order, fractional section order, nearby/trainer fallback, and orphan group", () => {
    const run = makeRun();
    const groups = getOrderedTrainerLocationGroups(bundle, dexIndex, run);

    expect(groups.map((g) => g.title)).toEqual([
      "Route 1", // story_order: 2
      "Indigo Plateau", // story_order: 10
      "Trainers' School", // story_order: null -> nearby jubilife-city (11) -> 11.1
      "Route 204 (South)", // section story_order: 12
      "Ravaged Path", // story_order: 13
      "Route 204 (North)", // section story_order: 13.5
      "Oreburgh Gym", // story_order: null -> trainer story_order: 20
      "Mystery House", // story_order: null -> fallback by min ace level
      "Other Trainers", // orphan trainers not in any location
    ]);

    // Preserves fight order inside groups
    expect(groups.find((g) => g.title === "Oreburgh Gym")?.trainerIds).toEqual([
      "youngster-jonathon",
      "youngster-darius",
      "leader-roark",
    ]);

    // Filtered-out rival starter variants do NOT leak into Other Trainers
    const otherGroup = groups.find((g) => g.title === "Other Trainers");
    expect(otherGroup?.trainerIds).toContain("orphan-wanderer");
    expect(otherGroup?.trainerIds).not.toContain("rival-1-charmander");
    expect(otherGroup?.trainerIds).not.toContain("rival-1-squirtle");
  });

  it("keeps selectedTrainerId in its group even when starter-filtered", () => {
    const run = makeRun();
    const groups = getOrderedTrainerLocationGroups(bundle, dexIndex, run, {
      selectedTrainerId: "rival-1-charmander",
    });
    const route1 = groups.find((g) => g.title === "Route 1");
    expect(route1?.trainerIds).toEqual(["youngster-joey", "rival-1-bulbasaur", "rival-1-charmander"]);
  });
});

describe("DamageCalcWorkspace opponent trainer combobox & LocationView multi-section UI", () => {
  const bundle = makeSectionedBundle();
  const dexIndex = buildDerivedDexIndex(bundle);
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() { return store.size; },
    } satisfies Storage);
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

  it("groups opponent trainers by story-ordered locations, shows Roark in Bosses and Oreburgh Gym when browsing, and deduplicates on search", () => {
    const run = makeRun();
    act(() => {
      root.render(
        <SettingsProvider>
          <DamageCalcWorkspace
            bundle={bundle}
            dexIndex={dexIndex}
            run={run}
            isActive
          />
        </SettingsProvider>,
      );
    });

    const trainerCombo = container.querySelector<HTMLInputElement>('input[role="combobox"][aria-label="Opponent trainer"]');
    expect(trainerCombo).not.toBeNull();

    // Open dropdown to browse full grouped list
    act(() => {
      trainerCombo!.focus();
      trainerCombo!.click();
    });

    const listbox = container.querySelector<HTMLElement>('[role="listbox"][aria-label="Opponent trainer options"]');
    expect(listbox).not.toBeNull();

    const groupHeaders = Array.from(listbox!.querySelectorAll('[role="presentation"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(groupHeaders[0]).toBe("Bosses (Gyms & E4)");
    expect(groupHeaders).toContain("Route 204 (South)");
    expect(groupHeaders).toContain("Ravaged Path");
    expect(groupHeaders).toContain("Route 204 (North)");
    expect(groupHeaders).toContain("Oreburgh Gym");
    expect(groupHeaders.indexOf("Route 204 (South)")).toBeLessThan(groupHeaders.indexOf("Ravaged Path"));
    expect(groupHeaders.indexOf("Ravaged Path")).toBeLessThan(groupHeaders.indexOf("Route 204 (North)"));

    // Leader Roark appears twice when browsing (once in Bosses, once at the end of Oreburgh Gym)
    const browseOptions = Array.from(listbox!.querySelectorAll('[role="option"]')).map((el) =>
      el.textContent?.trim() ?? "",
    );
    const roarkBrowseMatches = browseOptions.filter((text) => text.includes("Leader Roark"));
    expect(roarkBrowseMatches).toHaveLength(2);

    // Searching "roark" deduplicates to a single match
    setInputValue(trainerCombo!, "roark");
    const roarkSearchMatches = Array.from(listbox!.querySelectorAll('[role="option"]')).map((el) =>
      el.textContent?.trim() ?? "",
    );
    expect(roarkSearchMatches).toHaveLength(1);
    expect(roarkSearchMatches[0]).toContain("Leader Roark");

    // Searching "204 north" filters directly to Route 204 (North) trainers in fight order
    setInputValue(trainerCombo!, "204 north");
    const northMatches = Array.from(listbox!.querySelectorAll('[role="option"]')).map((el) =>
      el.textContent?.trim() ?? "",
    );
    expect(northMatches).toHaveLength(3);
    expect(northMatches[0]).toContain("Aroma Lady Taylor");
    expect(northMatches[1]).toContain("Bug Catcher Brandon");
    expect(northMatches[2]).toContain("Twins Liv & Liz");
  });

  it("renders multi-section TrainerGauntletStrip in LocationView and launches section-scoped calc queues", () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle: "lab" }));
    document.documentElement.setAttribute("data-ui-style", "lab");
    const onOpenCalcForRoute = vi.fn();
    const run = makeRun({
      beatenTrainers: {
        "youngster-tyler": { beaten: true },
      },
    });

    act(() => {
      root.render(
        <SettingsProvider>
          <LocationView
            bundle={bundle}
            dexIndex={dexIndex}
            run={run}
            locationId="sinnoh-route-204"
            onOpenTab={vi.fn()}
            onOpenEncounterModal={vi.fn()}
            onToggleTrainerBeaten={vi.fn()}
            onOpenCalcForRoute={onOpenCalcForRoute}
          />
        </SettingsProvider>,
      );
    });

    const trainersSection = container.querySelector<HTMLElement>('section[aria-label="Trainers"]')!;
    expect(trainersSection).not.toBeNull();
    expect(trainersSection.textContent).toContain("6 Trainers");
    expect(trainersSection.textContent).toContain("2 sections · Lv. 7–15");
    expect(trainersSection.textContent).not.toContain("1/6 defeated");

    // Collapsed header Calc button opens the first unbeaten section (South)
    const headerCalcBtn = Array.from(trainersSection.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Calc South (3)"),
    )!;
    expect(headerCalcBtn).toBeDefined();
    act(() => {
      headerCalcBtn.click();
    });
    expect(onOpenCalcForRoute).toHaveBeenLastCalledWith(
      "Route 204 (South)",
      ["youngster-tyler", "lass-samantha", "lass-sarah"],
    );

    // Expand the gauntlet strip
    const toggleBtn = trainersSection.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    act(() => {
      toggleBtn.click();
    });

    expect(trainersSection.textContent).toContain("South");
    expect(trainersSection.textContent).toContain("Lv. 7–8");
    expect(trainersSection.textContent).toContain("1/3 defeated");
    expect(trainersSection.textContent).toContain("North");
    expect(trainersSection.textContent).toContain("Lv. 14–15");
    expect(trainersSection.textContent).toContain("0/3 defeated");

    // Click section-scoped Calc North (3) button
    const calcNorthBtn = Array.from(trainersSection.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Calc North (3)"),
    )!;
    expect(calcNorthBtn).toBeDefined();
    act(() => {
      calcNorthBtn.click();
    });
    expect(onOpenCalcForRoute).toHaveBeenLastCalledWith(
      "Route 204 (North)",
      ["aroma-lady-taylor", "bug-catcher-brandon", "twins-liv-and-liz"],
    );

    // Click row-level Calc button on Bug Catcher Brandon -> opens Route 204 (North) starting at Brandon
    const brandonNameBtn = Array.from(trainersSection.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Bug Catcher Brandon"),
    )!;
    const brandonRow = brandonNameBtn.closest("div.flex.flex-col")!;
    const brandonCalcBtn = Array.from(brandonRow.querySelectorAll("button")).find(
      (b) => b.getAttribute("title") === "Calc starting from this trainer",
    )!;
    act(() => {
      brandonCalcBtn.click();
    });
    expect(onOpenCalcForRoute).toHaveBeenLastCalledWith(
      "Route 204 (North)",
      ["aroma-lady-taylor", "bug-catcher-brandon", "twins-liv-and-liz"],
      "bug-catcher-brandon",
    );

    // Verify Lab primitive contract (no raw conflicting utilities on .ce-sheet / .ce-well / .ce-btn-*)
    const primitives = container.querySelectorAll(
      ".ce-sheet, .ce-sheet-lab, .ce-well, .ce-floating, .ce-input, .ce-btn-primary, .ce-btn-secondary, .ce-btn-ghost",
    );
    for (const el of Array.from(primitives)) {
      expect(el.className).not.toMatch(RAW_FORBIDDEN_RE);
    }
  });

  it("advances collapsed header Calc button to North when all South trainers are defeated", () => {
    const onOpenCalcForRoute = vi.fn();
    const run = makeRun({
      beatenTrainers: {
        "youngster-tyler": { beaten: true },
        "lass-samantha": { beaten: true },
        "lass-sarah": { beaten: true },
      },
    });

    act(() => {
      root.render(
        <SettingsProvider>
          <LocationView
            bundle={bundle}
            dexIndex={dexIndex}
            run={run}
            locationId="sinnoh-route-204"
            onOpenTab={vi.fn()}
            onOpenEncounterModal={vi.fn()}
            onToggleTrainerBeaten={vi.fn()}
            onOpenCalcForRoute={onOpenCalcForRoute}
          />
        </SettingsProvider>,
      );
    });

    const trainersSection = container.querySelector<HTMLElement>('section[aria-label="Trainers"]')!;
    const headerCalcBtn = Array.from(trainersSection.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Calc North (3)"),
    )!;
    expect(headerCalcBtn).toBeDefined();
    act(() => {
      headerCalcBtn.click();
    });
    expect(onOpenCalcForRoute).toHaveBeenCalledWith(
      "Route 204 (North)",
      ["aroma-lady-taylor", "bug-catcher-brandon", "twins-liv-and-liz"],
    );
  });
});
