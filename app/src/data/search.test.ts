import { describe, expect, it } from "vitest";
import type { GameBundle } from "../types/bundle.ts";
import {
  buildOmnisearchIndex,
  fuzzyScore,
  searchOmnisearch,
} from "./search.ts";
import { loadTestBundle } from "./testBundle.ts";

const platinumBundle = loadTestBundle("platinum");

const platinumIndex = buildOmnisearchIndex(platinumBundle);

function createRegionalAliasFixture(): GameBundle {
  return {
    schema_version: "1.0.0",
    meta: {
      id: "synthetic-alola",
      name: "Synthetic Alola Test",
      extends: null,
      generation: 7,
      version: "ultra-moon",
      version_group: "ultra-sun-ultra-moon",
      region: "alola",
      pokedex: "alola",
      sprite_url_template: "https://example.com/sprites/{id}.png",
      sprite_fallback_url_template: "https://example.com/fallback/{id}.png",
      default_rules: ["first-encounter", "dupes-clause"],
    },
    pokemon: {
      rattata: {
        id: 19,
        species_id: 19,
        species_slug: "rattata",
        regional_dex: 15,
        name: "Rattata",
        display_name: "Rattata",
        form_name: null,
        aliases: [],
        is_default_form: true,
        is_mega: false,
        is_battle_only: false,
        other_forms: ["rattata-alola"],
        types: ["normal"],
        abilities: ["run-away", "guts"],
        base_stats: {
          hp: 30,
          attack: 56,
          defense: 35,
          sp_atk: 25,
          sp_def: 35,
          speed: 72,
          bst: 253,
        },
        ev_yield: { speed: 1 },
        capture_rate: 255,
        growth_rate: "medium",
        evolutions: [],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
      "rattata-alola": {
        id: 10091,
        species_id: 19,
        species_slug: "rattata",
        regional_dex: 15,
        name: "Rattata",
        display_name: "Rattata (Alola)",
        form_name: "alola",
        aliases: ["alolan rattata", "alola rattata"],
        is_default_form: false,
        is_mega: false,
        is_battle_only: false,
        other_forms: ["rattata"],
        types: ["dark", "normal"],
        abilities: ["gluttony", "hustle"],
        base_stats: {
          hp: 30,
          attack: 56,
          defense: 35,
          sp_atk: 25,
          sp_def: 35,
          speed: 72,
          bst: 253,
        },
        ev_yield: { speed: 1 },
        capture_rate: 255,
        growth_rate: "medium",
        evolutions: [],
        learnset: { level_up: [], machine: [], tutor: [], egg: [] },
      },
    },
    moves: {},
    abilities: {},
    types: {},
    items: {},
    natures: {},
    locations: {},
    trainers: {},
  };
}

describe("fuzzyScore", () => {
  it("ranks exact > prefix > word-start > substring/fuzzy matches", () => {
    const exact = fuzzyScore("Starly", "Starly");
    const prefix = fuzzyScore("Star", "Starly");
    const wordStart = fuzzyScore("Atk", "Wing Atk");
    const typo = fuzzyScore("strly", "Starly");

    expect(exact).toBe(1000);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(typo);
    expect(typo).toBeGreaterThan(0);
  });

  it("matches subsequence queries like strly and wng atk", () => {
    expect(fuzzyScore("strly", "Starly")).toBeGreaterThan(0);
    expect(fuzzyScore("wng atk", "Wing Attack")).toBeGreaterThan(0);
  });

  it("matches 1-2 edit typos like roak, chmchar, and ratata", () => {
    expect(fuzzyScore("roak", "Roark")).toBeGreaterThan(0);
    expect(fuzzyScore("chmchar", "Chimchar")).toBeGreaterThan(0);
    expect(fuzzyScore("ratata", "Rattata")).toBeGreaterThan(0);
  });

  it("returns 0 when query does not match target", () => {
    expect(fuzzyScore("zzzzzz", "Starly")).toBe(0);
    expect(fuzzyScore("", "Starly")).toBe(0);
  });
});

describe("searchOmnisearch", () => {
  it("surfaces Roark at the top of Trainers with next boss subtitle when searching 'rock'", () => {
    const groups = searchOmnisearch(platinumIndex, "rock", {
      nextBossId: "leader-roark",
    });

    const trainerGroup = groups.find((g) => g.category === "trainer");
    expect(trainerGroup).toBeDefined();
    expect(trainerGroup!.items[0].slug).toBe("leader-roark");
    expect(trainerGroup!.items[0].subtitle).toContain(", next boss");

    const moveGroup = groups.find((g) => g.category === "move");
    expect(moveGroup).toBeDefined();
    expect(moveGroup!.items.length).toBeGreaterThan(0);

    const typeGroup = groups.find((g) => g.category === "type");
    expect(typeGroup).toBeDefined();
    expect(typeGroup!.items.some((item) => item.slug === "rock")).toBe(true);
  });

  it("finds alternate forms for 'giratina origin' and 'rotom wash'", () => {
    const giratinaGroups = searchOmnisearch(platinumIndex, "giratina origin");
    const giratinaPokemon = giratinaGroups.find((g) => g.category === "pokemon");
    expect(giratinaPokemon).toBeDefined();
    expect(
      giratinaPokemon!.items.some((item) => item.slug === "giratina-origin"),
    ).toBe(true);

    const rotomGroups = searchOmnisearch(platinumIndex, "rotom wash");
    const rotomPokemon = rotomGroups.find((g) => g.category === "pokemon");
    expect(rotomPokemon).toBeDefined();
    expect(
      rotomPokemon!.items.some((item) => item.slug === "rotom-wash"),
    ).toBe(true);
  });

  it("finds regional alternate form via typoed alias 'alolan ratata'", () => {
    const fixtureIndex = buildOmnisearchIndex(createRegionalAliasFixture());
    const groups = searchOmnisearch(fixtureIndex, "alolan ratata");
    const pokemonGroup = groups.find((g) => g.category === "pokemon");

    expect(pokemonGroup).toBeDefined();
    expect(pokemonGroup!.items[0].slug).toBe("rattata-alola");
  });

  it("returns quick-jump bosses and locations for an empty query", () => {
    const groups = searchOmnisearch(platinumIndex, "", {
      nextBossId: "leader-roark",
    });

    const trainerGroup = groups.find((g) => g.category === "trainer");
    const locationGroup = groups.find((g) => g.category === "location");

    expect(trainerGroup).toBeDefined();
    expect(trainerGroup!.items.length).toBeGreaterThan(0);
    expect(trainerGroup!.items[0].slug).toBe("leader-roark");
    expect(trainerGroup!.items[0].subtitle).toContain(", next boss");

    expect(locationGroup).toBeDefined();
    expect(locationGroup!.items.length).toBeGreaterThan(0);
  });

  it("filters results by category scope for both empty and non-empty queries", () => {
    const emptyPokemon = searchOmnisearch(platinumIndex, "", { category: "pokemon" });
    expect(emptyPokemon).toHaveLength(1);
    expect(emptyPokemon[0].category).toBe("pokemon");
    expect(emptyPokemon[0].items.length).toBeGreaterThan(0);

    const emptyMoves = searchOmnisearch(platinumIndex, "", { category: "move" });
    expect(emptyMoves).toHaveLength(1);
    expect(emptyMoves[0].category).toBe("move");
    expect(emptyMoves[0].items.length).toBeGreaterThan(0);

    const emptyLocations = searchOmnisearch(platinumIndex, "", { category: "location" });
    expect(emptyLocations).toHaveLength(1);
    expect(emptyLocations[0].category).toBe("location");
    expect(emptyLocations[0].items.length).toBeGreaterThan(0);

    const emptyTrainers = searchOmnisearch(platinumIndex, "", {
      nextBossId: "leader-roark",
      category: "trainer",
    });
    expect(emptyTrainers).toHaveLength(1);
    expect(emptyTrainers[0].category).toBe("trainer");
    expect(emptyTrainers[0].items[0].slug).toBe("leader-roark");

    const scopedMoves = searchOmnisearch(platinumIndex, "rock", { category: "move" });
    expect(scopedMoves).toHaveLength(1);
    expect(scopedMoves[0].category).toBe("move");
    expect(scopedMoves[0].items.every((item) => item.kind === "move")).toBe(true);

    const noMatchesInScope = searchOmnisearch(platinumIndex, "garchomp", { category: "move" });
    expect(noMatchesInScope).toEqual([]);
  });

  it("caches buildOmnisearchIndex per GameBundle reference via WeakMap", () => {
    const first = buildOmnisearchIndex(platinumBundle);
    const second = buildOmnisearchIndex(platinumBundle);
    expect(first).toBe(second);
  });

  it("handles long strings (>63 chars) in fuzzyScore without throwing and preserves ranking", () => {
    const longTarget = "a".repeat(80) + "charizard";
    const longQuery = "a".repeat(80) + "charizrd";
    expect(fuzzyScore(longQuery, longTarget)).toBeGreaterThan(0);
    expect(fuzzyScore("flamthrw", "Flamethrower")).toBeGreaterThan(0);
    expect(fuzzyScore("garcho", "Garchomp")).toBeGreaterThan(0);
  });

  it("executes typical single- and multi-token queries quickly on a full bundle", () => {
    const queries = ["gar", "garcho", "flamthrw", "choice scarf", "giratina origin", "rock"];
    // Warm up JIT
    for (const q of queries) searchOmnisearch(platinumIndex, q);
    const t0 = performance.now();
    for (const q of queries) {
      const res = searchOmnisearch(platinumIndex, q);
      expect(res.length).toBeGreaterThan(0);
    }
    const avgMs = (performance.now() - t0) / queries.length;
    expect(avgMs).toBeLessThan(15);
  });
});
