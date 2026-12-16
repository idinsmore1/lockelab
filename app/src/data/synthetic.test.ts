import { describe, expect, it } from "vitest";
import {
  buildCalcStateFromPokemon,
  calculateMatchup,
  DEFAULT_FIELD_STATE,
  type CalcPokemonState,
} from "./calc.ts";
import {
  buildDerivedDexIndex,
  getDisplayedBossEntries,
  getTrainerRouteQueue,
  getTrainerStarterVariant,
} from "./dex.ts";
import { MINI_BUNDLE } from "./fixtures/miniBundle.ts";
import { buildOmnisearchIndex, fuzzyScore, searchOmnisearch } from "./search.ts";
import { MAX_IV_SPREAD, parseShowdownSet } from "./stats.ts";
import { getActiveLevelCapInfo } from "../state/runQueries.ts";
import type { GameBundle, TrainerEntry } from "../types/bundle.ts";
import { STARTER_LOCATION_ID, type EncounterRecord } from "../types/run.ts";

function makeStarterEncounter(pokemonSlug: string): EncounterRecord {
  return {
    locationId: STARTER_LOCATION_ID,
    outcome: "caught",
    pokemonSlug,
    nickname: "",
    level: 5,
    status: "party",
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
  };
}

function withStarters(bundle: GameBundle, starterSlugs: string[]): GameBundle {
  return {
    ...bundle,
    locations: {
      ...bundle.locations,
      starter: {
        ...bundle.locations.starter,
        encounters: {
          gift: starterSlugs.map((pokemon_id) => ({
            pokemon_id,
            min_level: 5,
            max_level: 5,
            rate: 100,
            conditions: [],
          })),
        },
      },
    },
  };
}

describe("dex.ts (synthetic)", () => {
  it("matches non-'rival' starter-variant trainer IDs and parenthetical names", () => {
    const unovaBundle = withStarters(MINI_BUNDLE, ["snivy", "tepig", "oshawott"]);
    const galarBundle = withStarters(MINI_BUNDLE, ["grookey", "scorbunny", "sobble"]);
    const baseTrainer: TrainerEntry = MINI_BUNDLE.trainers["youngster-joey"];

    expect(
      getTrainerStarterVariant(
        "bianca-route-2-snivy",
        { ...baseTrainer, name: "Bianca" },
        unovaBundle,
      ),
    ).toBe("snivy");

    expect(
      getTrainerStarterVariant(
        "hop-1-grookey-postwick",
        { ...baseTrainer, name: "Hop" },
        galarBundle,
      ),
    ).toBe("grookey");

    expect(
      getTrainerStarterVariant(
        "custom-boss",
        { ...baseTrainer, name: "Rival 2 (Charmander, Route 22)" },
        MINI_BUNDLE,
      ),
    ).toBe("charmander");

    expect(
      getTrainerStarterVariant(
        "champion-blue-bulbasaur",
        MINI_BUNDLE.trainers["champion-blue-bulbasaur"],
        MINI_BUNDLE,
      ),
    ).toBe("bulbasaur");

    expect(
      getTrainerStarterVariant("youngster-joey", baseTrainer, MINI_BUNDLE),
    ).toBeNull();
  });
});

describe("search.ts (synthetic)", () => {
  const index = buildOmnisearchIndex(MINI_BUNDLE);

  it("strips NFD diacritics for fuzzyScore and Omnisearch ('flabebe' -> 'Flabébé', 'poke ball' -> 'Poké Ball')", () => {
    expect(fuzzyScore("flabebe", "Flabébé")).toBe(1000);
    expect(fuzzyScore("poke ball", "Poké Ball")).toBe(1000);

    const flabebeGroups = searchOmnisearch(index, "flabebe");
    const pokemonGroup = flabebeGroups.find((g) => g.category === "pokemon");
    expect(pokemonGroup?.items[0].slug).toBe("flabebe");
    expect(pokemonGroup?.items[0].title).toBe("Flabébé");

    const pokeBallGroups = searchOmnisearch(index, "poke ball");
    const itemGroup = pokeBallGroups.find((g) => g.category === "item");
    expect(itemGroup?.items[0].slug).toBe("poke-ball");
    expect(itemGroup?.items[0].title).toBe("Poké Ball");
  });

  it("ranks exact > prefix > word-start > typo > no-match in fuzzyScore", () => {
    const exact = fuzzyScore("Gengar", "Gengar");
    const prefix = fuzzyScore("Gen", "Gengar");
    const wordStart = fuzzyScore("Ball", "Shadow Ball");
    const typo = fuzzyScore("gngar", "Gengar");

    expect(exact).toBe(1000);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(typo);
    expect(typo).toBeGreaterThan(0);
    expect(fuzzyScore("zzzzz", "Gengar")).toBe(0);
  });
});

describe("stats.ts (synthetic)", () => {
  it("leaves unrecognized item/ability/nature undefined and treats explicit '@ (No Item)' as null", () => {
    const unrecognized = parseShowdownSet(
      `
      Gengar @ MadeUp Berry
      Ability: Fake Ability
      Bogus Nature
      - Shadow Ball
      `,
      MINI_BUNDLE,
    );
    expect(unrecognized.heldItem).toBeUndefined();
    expect(unrecognized.ability).toBeUndefined();
    expect(unrecognized.nature).toBeUndefined();
    expect(unrecognized.moves).toEqual(["shadow-ball"]);

    const explicitNoItem = parseShowdownSet(
      `
      Gengar @ (No Item)
      Ability: Levitate
      Timid Nature
      - Shadow Ball
      `,
      MINI_BUNDLE,
    );
    expect(explicitNoItem.heldItem).toBeNull();
    expect(explicitNoItem.ability).toBe("levitate");
    expect(explicitNoItem.nature).toBe("timid");
  });

  it("does not mistake form name in 'Giratina (Origin)' for a nickname", () => {
    const formOnly = parseShowdownSet(
      `
      Giratina (Origin) @ Griseous Orb
      Ability: Levitate
      Adamant Nature
      - Shadow Ball
      `,
      MINI_BUNDLE,
    );
    expect(formOnly.nickname).toBeUndefined();
    expect(formOnly.heldItem).toBe("griseous-orb");

    const nicknamed = parseShowdownSet(
      `
      Spooky (Giratina) (M) @ Griseous Orb
      Ability: Pressure
      `,
      MINI_BUNDLE,
    );
    expect(nicknamed.nickname).toBe("Spooky");
  });
});

describe("runQueries.ts (synthetic)", () => {
  const dexIndex = buildDerivedDexIndex(MINI_BUNDLE);

  it("locks cap to final E4 through the League gauntlet until Champion is beaten under final-e4-level-cap", () => {
    const baseRun = {
      encounters: {
        [STARTER_LOCATION_ID]: makeStarterEncounter("charmander"),
      },
      rules: ["level-caps", "final-e4-level-cap"],
    };

    // Gym leaders beaten, story checkpoint Giovanni unbeaten -> cap is Giovanni (50)
    const atStoryBoss = getActiveLevelCapInfo(MINI_BUNDLE, dexIndex, {
      ...baseRun,
      beatenTrainers: {
        "leader-brock": { beaten: true },
        "leader-misty": { beaten: true },
      },
    });
    expect(atStoryBoss?.trainerId).toBe("story-boss-giovanni");
    expect(atStoryBoss?.cap).toBe(50);

    // Gym leaders + story boss beaten, Lorelei & Lance unbeaten -> cap is final E4 (Lance: 60)
    const beforeE4 = getActiveLevelCapInfo(MINI_BUNDLE, dexIndex, {
      ...baseRun,
      beatenTrainers: {
        "leader-brock": { beaten: true },
        "leader-misty": { beaten: true },
        "story-boss-giovanni": { beaten: true },
      },
    });
    expect(beforeE4?.trainerId).toBe("elite-four-lance");
    expect(beforeE4?.cap).toBe(60);

    // All E4 beaten, Champion still unbeaten -> still locked to final E4 (60)
    const atChampion = getActiveLevelCapInfo(MINI_BUNDLE, dexIndex, {
      ...baseRun,
      beatenTrainers: {
        "leader-brock": { beaten: true },
        "leader-misty": { beaten: true },
        "elite-four-lorelei": { beaten: true },
        "elite-four-lance": { beaten: true },
      },
    });
    expect(atChampion?.trainerId).toBe("elite-four-lance");
    expect(atChampion?.cap).toBe(60);

    // Champion beaten -> level cap clears
    const afterChampion = getActiveLevelCapInfo(MINI_BUNDLE, dexIndex, {
      ...baseRun,
      beatenTrainers: {
        "leader-brock": { beaten: true },
        "leader-misty": { beaten: true },
        "elite-four-lorelei": { beaten: true },
        "elite-four-lance": { beaten: true },
        "champion-blue-charmander": { beaten: true },
      },
    });
    expect(afterChampion).toBeNull();
  });

  it("deduplicates trainers with both is_boss: true and boss_category: 'story'", () => {
    const displayed = getDisplayedBossEntries(
      MINI_BUNDLE,
      dexIndex,
      {
        encounters: { [STARTER_LOCATION_ID]: makeStarterEncounter("charmander") },
        beatenTrainers: {},
      },
      { showLeague: true, showStoryBattles: true },
    );

    const giovanniMatches = displayed.filter(
      (entry) => entry.id === "story-boss-giovanni",
    );
    expect(giovanniMatches).toHaveLength(1);
  });

  it("filters starter-variant Champion Blue bosses before and after starter selection", () => {
    const noStarterDisplayed = getDisplayedBossEntries(
      MINI_BUNDLE,
      dexIndex,
      { encounters: {}, beatenTrainers: {} },
      { showLeague: true, showStoryBattles: false },
    );
    const placeholderBlues = noStarterDisplayed.filter((e) =>
      e.id.startsWith("champion-blue-"),
    );
    expect(placeholderBlues).toHaveLength(1);
    expect(placeholderBlues[0].isStarterPlaceholder).toBe(true);

    const charmanderDisplayed = getDisplayedBossEntries(
      MINI_BUNDLE,
      dexIndex,
      {
        encounters: { [STARTER_LOCATION_ID]: makeStarterEncounter("charmander") },
        beatenTrainers: {},
      },
      { showLeague: true, showStoryBattles: false },
    );
    const filteredBlues = charmanderDisplayed.filter((e) =>
      e.id.startsWith("champion-blue-"),
    );
    expect(filteredBlues).toHaveLength(1);
    expect(filteredBlues[0].id).toBe("champion-blue-charmander");
    expect(filteredBlues[0].isStarterPlaceholder).toBe(false);
  });

  it("builds Elite Four & Champion route queue using both boss_category and trainer_class fallback", () => {
    const run = {
      encounters: { [STARTER_LOCATION_ID]: makeStarterEncounter("squirtle") },
      beatenTrainers: {},
    };

    const leagueQueue = getTrainerRouteQueue(
      MINI_BUNDLE,
      dexIndex,
      run,
      "elite-four-lorelei",
    );
    expect(leagueQueue).toEqual({
      title: "Elite Four & Champion",
      trainerIds: [
        "elite-four-lorelei",
        "elite-four-lance",
        "champion-blue-squirtle",
      ],
    });

    // Verify trainer_class fallback when boss_category is null
    const classOnlyBundle: GameBundle = {
      ...MINI_BUNDLE,
      trainers: {
        ...MINI_BUNDLE.trainers,
        "elite-four-lorelei": {
          ...MINI_BUNDLE.trainers["elite-four-lorelei"],
          boss_category: null,
          trainer_class: "Elite Four",
        },
        "champion-blue-squirtle": {
          ...MINI_BUNDLE.trainers["champion-blue-squirtle"],
          boss_category: null,
          trainer_class: "Champion",
        },
      },
    };
    const classOnlyIndex = buildDerivedDexIndex(classOnlyBundle);
    const fallbackQueue = getTrainerRouteQueue(
      classOnlyBundle,
      classOnlyIndex,
      run,
      "champion-blue-squirtle",
    );
    expect(fallbackQueue?.title).toBe("Elite Four & Champion");
    expect(fallbackQueue?.trainerIds).toContain("elite-four-lorelei");
    expect(fallbackQueue?.trainerIds).toContain("champion-blue-squirtle");

    // Non-league trainer returns location's starter-filtered queue
    const routeQueue = getTrainerRouteQueue(
      MINI_BUNDLE,
      dexIndex,
      run,
      "youngster-joey",
    );
    expect(routeQueue).toEqual({
      title: "Route 1",
      trainerIds: ["youngster-joey", "rival-1-squirtle"],
    });
  });
});

describe("calc.ts (synthetic)", () => {
  it("clears slot-0 ability when state.ability is null (explicit (None))", () => {
    const excadrillSandRush: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "excadrill", 50),
      ability: "sand-rush",
    };
    const excadrillNoAbility: CalcPokemonState = {
      ...excadrillSandRush,
      ability: null,
    };
    // Golduck's slot-0 ability in @smogon/calc is Cloud Nine; passing null must
    // clear it instead of silently falling back to Cloud Nine.
    const golduckNoAbility: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "golduck", 50),
      ability: null,
    };
    const golduckCloudNine: CalcPokemonState = {
      ...golduckNoAbility,
      ability: "cloud-nine",
    };

    const sandField = { ...DEFAULT_FIELD_STATE, weather: "Sand" as const };
    const clearBase = calculateMatchup(
      MINI_BUNDLE,
      excadrillSandRush,
      golduckNoAbility,
    ).playerSpeed;

    // With explicit (None) on Golduck, Cloud Nine is cleared so Sand Rush doubles speed
    const sandWithNullDefender = calculateMatchup(
      MINI_BUNDLE,
      excadrillSandRush,
      golduckNoAbility,
      sandField,
    ).playerSpeed;
    expect(sandWithNullDefender).toBe(clearBase * 2);

    // With explicit (None) on Excadrill, Sand Rush is cleared so Sandstorm does not double speed
    const sandWithNullAttacker = calculateMatchup(
      MINI_BUNDLE,
      excadrillNoAbility,
      golduckNoAbility,
      sandField,
    ).playerSpeed;
    expect(sandWithNullAttacker).toBe(clearBase);

    // Confirm Cloud Nine when selected actually suppresses Sandstorm
    const sandSuppressed = calculateMatchup(
      MINI_BUNDLE,
      excadrillSandRush,
      golduckCloudNine,
      sandField,
    ).playerSpeed;
    expect(sandSuppressed).toBe(clearBase);
  });

  it("resolves dynamic move types for Weather Ball and handles Hidden Power", () => {
    const gengar: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "gengar", 50),
      ivs: { ...MAX_IV_SPREAD, speed: 30 },
      moves: ["weather-ball", "hidden-power"],
    };
    const dragonite = buildCalcStateFromPokemon(MINI_BUNDLE, "dragonite", 50);

    const clearResult = calculateMatchup(MINI_BUNDLE, gengar, dragonite);
    expect(clearResult.playerMoves[0].moveType).toBe("normal");
    expect(clearResult.playerMoves[1].maxDamage).toBeGreaterThan(0);

    const rainResult = calculateMatchup(MINI_BUNDLE, gengar, dragonite, {
      ...DEFAULT_FIELD_STATE,
      weather: "Rain",
    });
    expect(rainResult.playerMoves[0].moveType).toBe("water");

    const sunResult = calculateMatchup(MINI_BUNDLE, gengar, dragonite, {
      ...DEFAULT_FIELD_STATE,
      weather: "Sun",
    });
    expect(sunResult.playerMoves[0].moveType).toBe("fire");

    const hailResult = calculateMatchup(MINI_BUNDLE, gengar, dragonite, {
      ...DEFAULT_FIELD_STATE,
      weather: "Hail",
    });
    expect(hailResult.playerMoves[0].moveType).toBe("ice");
  });

  it("computes effective speed for Quick Feet, Sand Rush, Iron Ball, and Cloud Nine", () => {
    const jolteon: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "jolteon", 50),
      ability: "quick-feet",
    };
    const excadrill: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "excadrill", 50),
      ability: "sand-rush",
    };
    const golduckNeutral: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "golduck", 50),
      ability: null,
    };
    const golduckCloudNine: CalcPokemonState = {
      ...buildCalcStateFromPokemon(MINI_BUNDLE, "golduck", 50),
      ability: "cloud-nine",
    };

    // Quick Feet: 1.5x when statused, and ignores paralysis speed penalty
    const jolteonBase = calculateMatchup(MINI_BUNDLE, jolteon, golduckNeutral).playerSpeed;
    const jolteonBurned = calculateMatchup(
      MINI_BUNDLE,
      { ...jolteon, status: "brn" },
      golduckNeutral,
    ).playerSpeed;
    const jolteonParalyzed = calculateMatchup(
      MINI_BUNDLE,
      { ...jolteon, status: "par" },
      golduckNeutral,
    ).playerSpeed;
    expect(jolteonBurned).toBe(Math.floor(jolteonBase * 1.5));
    expect(jolteonParalyzed).toBe(Math.floor(jolteonBase * 1.5));

    // Iron Ball: 0.5x speed
    const jolteonIronBall = calculateMatchup(
      MINI_BUNDLE,
      { ...jolteon, heldItem: "iron-ball" },
      golduckNeutral,
    ).playerSpeed;
    expect(jolteonIronBall).toBe(Math.floor(jolteonBase * 0.5));

    // Sand Rush: 2x speed in Sandstorm, suppressed by Cloud Nine
    const excadrillBase = calculateMatchup(MINI_BUNDLE, excadrill, golduckNeutral).playerSpeed;
    const excadrillSand = calculateMatchup(MINI_BUNDLE, excadrill, golduckNeutral, {
      ...DEFAULT_FIELD_STATE,
      weather: "Sand",
    }).playerSpeed;
    expect(excadrillSand).toBe(excadrillBase * 2);

    const excadrillSuppressed = calculateMatchup(MINI_BUNDLE, excadrill, golduckCloudNine, {
      ...DEFAULT_FIELD_STATE,
      weather: "Sand",
    }).playerSpeed;
    expect(excadrillSuppressed).toBe(excadrillBase);
  });
});
