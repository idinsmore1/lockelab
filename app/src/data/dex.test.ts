import { describe, expect, it } from "vitest";
import { formatBossCardTitle } from "../components/BossesSection.tsx";
import type { GameBundle, GameBundleV2, TrainerEntry } from "../types/bundle.ts";
import type { EncounterRecord, TrainerProgress } from "../types/run.ts";
import {
  buildDerivedDexIndex,
  filterTrainersForStarter,
  findDupeEncounter,
  formatTrainerDisplayName,
  getActiveLevelCapInfo,
  getBadgesEarned,
  getBossLevelBadge,
  getDisplayedBossEntries,
  getGameStarterSlugs,
  getLocationDisplayName,
  getLocationEncounterAreas,
  getNextBoss,
  getTotalBadges,
  getTrainerRouteQueue,
  getTypeEffectiveness,
  getUpNextBossAfterDefeat,
  hasDefeatedChampion,
  isFinalChampionBoss,
} from "./dex.ts";
import { decodeGameBundle } from "./loader.ts";
import {
  getBossVsSpriteUrls,
  getPokemonSpriteUrls,
  getTrainerOverworldSpriteUrls,
  getTrainerSpriteUrls,
} from "./sprites.ts";
import { loadTestBundle } from "./testBundle.ts";

const platinumBundle = loadTestBundle("platinum");

const dexIndex = buildDerivedDexIndex(platinumBundle);

describe("buildDerivedDexIndex", () => {
  it("indexes sinnoh-route-201 in pokemonLocations for starly", () => {
    const starlyLocations = dexIndex.pokemonLocations["starly"];
    expect(starlyLocations).toBeDefined();
    expect(
      starlyLocations.some(
        (loc) => loc.locationId === "sinnoh-route-201",
      ),
    ).toBe(true);
  });

  it("indexes multi-area locations like sinnoh-route-204 in pokemonLocations and exposes separate areas", () => {
    const r204 = platinumBundle.locations["sinnoh-route-204"];
    const areas = getLocationEncounterAreas(r204);
    expect(areas.map((a) => a.id)).toEqual([
      "south-towards-jubilife-city",
      "north-towards-floaroma-town",
    ]);

    const starlyLocations = dexIndex.pokemonLocations["starly"];
    expect(
      starlyLocations.some((loc) => loc.locationId === "sinnoh-route-204"),
    ).toBe(true);

    const sunkernLocations = dexIndex.pokemonLocations["sunkern"];
    expect(
      sunkernLocations.some((loc) => loc.locationId === "sinnoh-route-204"),
    ).toBe(true);
  });
});

describe("findDupeEncounter", () => {
  it("matches caught starly across the entire starly evolutionary family", () => {
    const starlyEncounter: EncounterRecord = {
      locationId: "sinnoh-route-201",
      outcome: "caught",
      pokemonSlug: "starly",
      nickname: "Jet",
      level: 3,
      status: "party",
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    };

    const encounters: Record<string, EncounterRecord> = {
      "sinnoh-route-201": starlyEncounter,
    };

    expect(findDupeEncounter(dexIndex, encounters, "starly")).toEqual(
      starlyEncounter,
    );
    expect(findDupeEncounter(dexIndex, encounters, "staravia")).toEqual(
      starlyEncounter,
    );
    expect(findDupeEncounter(dexIndex, encounters, "staraptor")).toEqual(
      starlyEncounter,
    );
    expect(findDupeEncounter(dexIndex, encounters, "bidoof")).toBeNull();
  });
});

describe("getTypeEffectiveness (Gen 4 accuracy)", () => {
  it("treats Steel as resisting Ghost and Dark in Gen 4", () => {
    expect(getTypeEffectiveness(platinumBundle, "ghost", ["steel"])).toBe(0.5);
    expect(getTypeEffectiveness(platinumBundle, "dark", ["steel"])).toBe(0.5);
  });
});

describe("Boss & level cap progression", () => {
  it("starts at 0 badges with Roark (cap 14) and advances to Gardenia (cap 22)", () => {
    const initialBeaten: Record<string, TrainerProgress> = {};
    expect(getBadgesEarned(dexIndex, initialBeaten)).toBe(0);

    const firstBoss = getNextBoss(dexIndex, initialBeaten);
    expect(firstBoss).not.toBeNull();
    expect(firstBoss!.id).toBe("leader-roark");
    expect(firstBoss!.trainer.level_cap).toBe(14);

    const afterRoark: Record<string, TrainerProgress> = {
      "leader-roark": { beaten: true },
    };
    expect(getBadgesEarned(dexIndex, afterRoark)).toBe(1);

    const secondBoss = getNextBoss(dexIndex, afterRoark);
    expect(secondBoss).not.toBeNull();
    expect(secondBoss!.id).toBe("leader-gardenia");
    expect(secondBoss!.trainer.level_cap).toBe(22);
  });
});

describe("getPokemonSpriteUrls", () => {
  it("interpolates {id} for both primary and fallback sprite URLs", () => {
    const starly = platinumBundle.pokemon["starly"];
    const urls = getPokemonSpriteUrls(platinumBundle.meta, starly);

    expect(urls.primary).toBe(
      `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-iv/platinum/${starly.id}.png`,
    );
    expect(urls.fallback).toBe(
      `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${starly.id}.png`,
    );
    expect(urls.primary).not.toContain("{id}");
    expect(urls.fallback).not.toContain("{id}");
  });
});

describe("starter-dependent rival trainer filtering", () => {
  it("exposes Platinum's 3 starter slugs and filters Route 203 rival variants (even after evolution)", () => {
    const starters = getGameStarterSlugs(platinumBundle);
    expect(starters).toEqual(["turtwig", "chimchar", "piplup"]);

    const route203Trainers = platinumBundle.locations["sinnoh-route-203"].trainer_ids;
    expect(route203Trainers).toContain("rival-2-chimchar-r203");
    expect(route203Trainers).toContain("rival-2-piplup-r203");
    expect(route203Trainers).toContain("rival-2-turtwig-r203");

    // No starter logged yet -> all variants preserved
    expect(
      filterTrainersForStarter(platinumBundle, dexIndex, { encounters: {} }, route203Trainers),
    ).toEqual(route203Trainers);

    // Chimchar evolved to Infernape -> only Chimchar rival variant remains
    const withInfernape = filterTrainersForStarter(
      platinumBundle,
      dexIndex,
      {
        encounters: {
          starter: {
            locationId: "starter",
            outcome: "caught",
            pokemonSlug: "infernape",
            nickname: "Ember",
            level: 36,
            status: "party",
            deathNote: "",
            caughtAt: "2026-11-30T00:00:00.000Z",
          },
        },
      },
      route203Trainers,
    );

    expect(withInfernape).toContain("rival-2-chimchar-r203");
    expect(withInfernape).not.toContain("rival-2-piplup-r203");
    expect(withInfernape).not.toContain("rival-2-turtwig-r203");
    expect(withInfernape.length).toBe(route203Trainers.length - 2);
  });

  it("formats clean trainer display names with trainer class and without starter qualifiers", () => {
    expect(
      formatTrainerDisplayName(platinumBundle.trainers["rival-2-chimchar-r203"]),
    ).toBe("Barry");
    expect(
      formatTrainerDisplayName({ name: "Michael", trainer_class: "Youngster" }),
    ).toBe("Youngster Michael");
    expect(
      formatTrainerDisplayName({ name: "Kaitlin", trainer_class: "Lass" }),
    ).toBe("Lass Kaitlin");
    expect(
      formatTrainerDisplayName({ name: "Galactic Grunt 1", trainer_class: "Galactic Grunt" }),
    ).toBe("Galactic Grunt 1");
  });
});

describe("getLocationDisplayName", () => {
  it("resolves starter, bundle locations, custom locations, and fallback ids", () => {
    const run = {
      customLocations: [
        { id: "jubilife-city", name: "Jubilife City" },
        { id: "custom:hearthome-egg", name: "Hearthome City (Egg)" },
      ],
    };

    expect(getLocationDisplayName(platinumBundle, run, "__starter__")).toBe("Starter");
    expect(getLocationDisplayName(platinumBundle, run, "starter")).toBe("Starter");
    expect(getLocationDisplayName(platinumBundle, run, "jubilife-city")).toBe("Jubilife City");
    expect(getLocationDisplayName(platinumBundle, run, "custom:hearthome-egg")).toBe(
      "Hearthome City (Egg)",
    );
    expect(getLocationDisplayName(platinumBundle, run, "unknown-loc")).toBe("unknown-loc");
  });
});

describe("getDisplayedBossEntries", () => {
  it("supports Gym Leaders, Elite Four & Champion, and chronologically interleaved Major Story Battles", () => {
    const emptyRun = { encounters: {}, beatenTrainers: {} };

    // Indexes all 27 raw Platinum story battle entries (6x3 Rival + 9 Evil Team)
    expect(dexIndex.storyBattles).toHaveLength(27);

    // Default: Gym Leaders only (8)
    const gymsOnly = getDisplayedBossEntries(platinumBundle, dexIndex, emptyRun, {
      showLeague: false,
      showStoryBattles: false,
    });
    expect(gymsOnly).toHaveLength(8);
    expect(gymsOnly[0].id).toBe("leader-roark");
    expect(gymsOnly[7].id).toBe("leader-volkner");

    // Elite Four & Champion toggled on (13)
    const withLeague = getDisplayedBossEntries(platinumBundle, dexIndex, emptyRun, {
      showLeague: true,
      showStoryBattles: false,
    });
    expect(withLeague).toHaveLength(13);
    expect(withLeague[12].id).toBe("champion-cynthia");

    // Major Story Battles toggled on without starter logged -> deduplicates Rival slots (8 + 6 + 9 = 23)
    const withStoryNoStarter = getDisplayedBossEntries(platinumBundle, dexIndex, emptyRun, {
      showLeague: false,
      showStoryBattles: true,
    });
    expect(withStoryNoStarter).toHaveLength(23);
    expect(withStoryNoStarter[0].trainer.boss_category).toBe("rival");
    expect(withStoryNoStarter[0].isStarterPlaceholder).toBe(true);
    expect(withStoryNoStarter[2].id).toBe("leader-roark");
    expect(withStoryNoStarter[3].id).toBe("mars-1-valley-windworks");
    expect(withStoryNoStarter[4].id).toBe("leader-gardenia");
    expect(withStoryNoStarter[5].id).toBe("jupiter-1-tgeb");

    // Both toggles on with a logged evolved starter (Empoleon -> piplup family) -> 28 chronological fights
    const piplupRun = {
      encounters: {
        starter: {
          locationId: "starter",
          outcome: "caught" as const,
          pokemonSlug: "empoleon",
          nickname: "Pip",
          level: 36,
          status: "party" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
      beatenTrainers: {},
    };
    const allFights = getDisplayedBossEntries(platinumBundle, dexIndex, piplupRun, {
      showLeague: true,
      showStoryBattles: true,
    });
    expect(allFights).toHaveLength(28);
    expect(allFights[0].id).toBe("rival-1-piplup-r201");
    expect(allFights[0].isStarterPlaceholder).toBe(false);
    expect(allFights[1].id).toBe("rival-2-piplup-r203");
    expect(allFights[2].id).toBe("leader-roark");
    expect(allFights[19].id).toBe("mars-and-jupiter-spear-pillar");
    expect(allFights[20].id).toBe("cyrus-3-distortion-world");
    expect(allFights[22].id).toBe("rival-6-piplup-pokemon-league");
    expect(allFights[27].id).toBe("champion-cynthia");

    // Progression helpers remain strictly governed by Gym/League bosses
    expect(getNextBoss(dexIndex, {})?.id).toBe("leader-roark");
  });
});

describe("getActiveLevelCapInfo", () => {
  const allGymsBeaten: Record<string, TrainerProgress> = Object.fromEntries(
    dexIndex.gymLeaders.map(({ id }) => [id, { beaten: true }]),
  );

  it("enforces Gym Leader caps, Rival battle caps, and Final E4 level cap rules", () => {
    // 1. No level-cap rules enabled -> null
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: {},
        rules: ["first-encounter"],
      }),
    ).toBeNull();

    // 2. Gym Leader caps only (without Final E4 cap) -> Roark (14), then Champion Cynthia (62) once all Gyms are beaten
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: {},
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 14, trainerId: "leader-roark" });

    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: allGymsBeaten,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 62, trainerId: "champion-cynthia" });

    // 3. Final E4 level cap -> once all Gyms are beaten, cap locks to Lucian (59) until Cynthia is defeated
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: allGymsBeaten,
        rules: ["level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 59, trainerId: "elite-four-lucian" });

    // Still 59 after beating all 4 E4 members before Cynthia
    const allE4Beaten: Record<string, TrainerProgress> = {
      ...allGymsBeaten,
      "elite-four-aaron": { beaten: true },
      "elite-four-bertha": { beaten: true },
      "elite-four-flint": { beaten: true },
      "elite-four-lucian": { beaten: true },
    };
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: allE4Beaten,
        rules: ["level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 59, trainerId: "elite-four-lucian" });

    // Null after beating Champion Cynthia
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: { ...allE4Beaten, "champion-cynthia": { beaten: true } },
        rules: ["level-caps", "final-e4-level-cap"],
      }),
    ).toBeNull();

    // 4. Rival battle level caps -> Barry R201 (5) -> Barry R203 (9) -> Roark (14)
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: {},
        rules: ["level-caps", "rival-level-caps"],
      }),
    ).toMatchObject({ cap: 5, trainerId: "rival-1-chimchar-r201" });

    // Skipping early rival checkoffs doesn't get stuck once Roark is beaten -> advances to Gardenia (22)
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: { "leader-roark": { beaten: true } },
        rules: ["level-caps", "rival-level-caps"],
      }),
    ).toMatchObject({ cap: 22, trainerId: "leader-gardenia" });

    // After all 8 Gyms with Rival + Final E4 caps -> Barry Pokémon League (51) -> then Lucian (59)
    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: allGymsBeaten,
        rules: ["level-caps", "rival-level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 51, trainerId: "rival-6-chimchar-pokemon-league" });

    expect(
      getActiveLevelCapInfo(platinumBundle, dexIndex, {
        encounters: {},
        beatenTrainers: {
          ...allGymsBeaten,
          "rival-6-chimchar-pokemon-league": { beaten: true },
        },
        rules: ["level-caps", "rival-level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 59, trainerId: "elite-four-lucian" });
  });

  it("never enforces non-boss Evil Team or Story battles as caps, enforces is_boss checkpoints, and never regresses Rival caps below prior Gyms", () => {
    const capRules = ["level-caps", "rival-level-caps"];

    // Non-boss Evil Team & Story battles (`is_boss: false`, even when level_cap is populated) always display as "ace"
    const jupiter = platinumBundle.trainers["jupiter-1-tgeb"];
    expect(getBossLevelBadge(jupiter, capRules, dexIndex)).toEqual({ kind: "ace", level: 23 });
    expect(
      getBossLevelBadge(
        { ...jupiter, is_boss: false, level_cap: 23 },
        capRules,
        dexIndex,
      ),
    ).toEqual({ kind: "ace", level: 23 });
    expect(
      getBossLevelBadge(
        { ...jupiter, boss_category: "story", is_boss: false, level_cap: 18 },
        capRules,
        dexIndex,
      ),
    ).toEqual({ kind: "ace", level: 23 });

    // Explicit progression bosses (`is_boss: true`, e.g. Radical Red Rocket checkpoints, Run & Bun bosses, Alola Totems) enforce their cap under `level-caps`
    const rrBundle = loadTestBundle("radical-red");
    const rrIndex = buildDerivedDexIndex(rrBundle);
    const rrArcher = rrBundle.trainers["rocket-admin-archer-mt-moon"];
    expect(getBossLevelBadge(rrArcher, ["level-caps"], rrIndex)).toEqual({ kind: "cap", level: 22 });
    expect(getBossLevelBadge(rrArcher, ["first-encounter"], rrIndex)).toEqual({ kind: "ace", level: 21 });
    expect(
      getActiveLevelCapInfo(rrBundle, rrIndex, {
        encounters: {},
        beatenTrainers: { "leader-brock": { beaten: true } },
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 22, trainerId: "rocket-admin-archer-mt-moon" });
    // Skipping Mt. Moon Archer and beating Misty directly advances cleanly to Lt. Surge (34)
    expect(
      getActiveLevelCapInfo(rrBundle, rrIndex, {
        encounters: {},
        beatenTrainers: { "leader-brock": { beaten: true }, "leader-misty": { beaten: true } },
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 34, trainerId: "leader-lt-surge" });

    // Run & Bun: non-gym hard-cap checkpoint, in-game hard caps vs ace levels, & distinct badge total (8, not 9 despite Tate + Liza)
    const rnbBundle = loadTestBundle("run-and-bun");
    const rnbIndex = buildDerivedDexIndex(rnbBundle);
    expect(getTotalBadges(rnbIndex)).toBe(8);
    expect(
      getActiveLevelCapInfo(rnbBundle, rnbIndex, {
        encounters: {},
        beatenTrainers: {},
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 12, trainerId: "team-aqua-grunt-petalburg-woods" });
    expect(getBossLevelBadge(rnbBundle.trainers["team-aqua-grunt-museum-1"], ["level-caps"], rnbIndex)).toEqual({
      kind: "cap",
      level: 17,
    });
    expect(getBossLevelBadge(rnbBundle.trainers["team-aqua-grunt-museum-1"], ["first-encounter"], rnbIndex)).toEqual({
      kind: "ace",
      level: 16,
    });
    expect(getBossLevelBadge(rnbBundle.trainers["leader-flannery"], ["level-caps"], rnbIndex)).toEqual({
      kind: "cap",
      level: 57,
    });
    expect(getBossLevelBadge(rnbBundle.trainers["leader-flannery"], ["first-encounter"], rnbIndex)).toEqual({
      kind: "ace",
      level: 58,
    });
    expect(getBossLevelBadge(rnbBundle.trainers["champion-wallace"], ["level-caps"], rnbIndex)).toEqual({
      kind: "cap",
      level: 99,
    });
    expect(getBossLevelBadge(rnbBundle.trainers["champion-wallace"], ["first-encounter"], rnbIndex)).toEqual({
      kind: "ace",
      level: 100,
    });

    // Gym Leaders report "cap" when level-caps is enabled, and "ace" when disabled
    const gardenia = platinumBundle.trainers["leader-gardenia"];
    expect(getBossLevelBadge(gardenia, ["level-caps"], dexIndex)).toEqual({ kind: "cap", level: 22 });
    expect(getBossLevelBadge(gardenia, ["first-encounter"], dexIndex)).toEqual({ kind: "ace", level: 22 });

    // Rival whose level dips below an already-beaten Gym Leader (e.g. Black 2 Hugh Lv. 8 after Cheren Lv. 13)
    const b2Bundle = loadTestBundle("black-2");
    const b2Index = buildDerivedDexIndex(b2Bundle);
    const hughFloccesy = b2Bundle.trainers["hugh-2-snivy-floccesy"];
    expect(getBossLevelBadge(hughFloccesy, capRules, b2Index)).toEqual({ kind: "ace", level: 8 });
    expect(
      getActiveLevelCapInfo(b2Bundle, b2Index, {
        encounters: {},
        beatenTrainers: { "leader-cheren": { beaten: true } },
        rules: capRules,
      }),
    ).toMatchObject({ cap: 18, trainerId: "leader-roxie" });
  });

  it("handles Johto post-League Kanto gyms (Gold & HeartGold) without skipping the Elite Four & Lance", () => {
    const goldBundle = loadTestBundle("gold");
    const goldIndex = buildDerivedDexIndex(goldBundle);
    const johtoGymsBeaten: Record<string, TrainerProgress> = Object.fromEntries(
      goldIndex.gymLeaders
        .filter(({ trainer }) => (trainer.badge_number ?? 99) <= 8)
        .map(({ id }) => [id, { beaten: true }]),
    );

    expect(getTotalBadges(goldIndex)).toBe(16);
    expect(getNextBoss(goldIndex, johtoGymsBeaten)?.id).toBe("elite-four-will");
    expect(
      getActiveLevelCapInfo(goldBundle, goldIndex, {
        encounters: {},
        beatenTrainers: johtoGymsBeaten,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 50, trainerId: "champion-lance" });
    expect(
      getActiveLevelCapInfo(goldBundle, goldIndex, {
        encounters: {},
        beatenTrainers: johtoGymsBeaten,
        rules: ["level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 47, trainerId: "elite-four-karen" });
    expect(
      isFinalChampionBoss(goldBundle, goldIndex, { encounters: {}, beatenTrainers: johtoGymsBeaten }, "champion-lance"),
    ).toBe(true);

    // Beating Lance (even without checking off Will..Karen) advances cleanly to Kanto Badge 9 (Lt. Surge, cap 46)
    const afterLance = { ...johtoGymsBeaten, "champion-lance": { beaten: true } };
    expect(
      getActiveLevelCapInfo(goldBundle, goldIndex, {
        encounters: {},
        beatenTrainers: afterLance,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 46, trainerId: "leader-lt-surge" });

    // After all 16 gyms + Lance, advances to Champion Red (81)
    const all16GymsAndLance: Record<string, TrainerProgress> = {
      ...afterLance,
      ...Object.fromEntries(goldIndex.gymLeaders.map(({ id }) => [id, { beaten: true }])),
    };
    expect(
      getActiveLevelCapInfo(goldBundle, goldIndex, {
        encounters: {},
        beatenTrainers: all16GymsAndLance,
        rules: ["level-caps", "final-e4-level-cap"],
      }),
    ).toMatchObject({ cap: 81, trainerId: "champion-red" });
    expect(
      isFinalChampionBoss(goldBundle, goldIndex, { encounters: {}, beatenTrainers: all16GymsAndLance }, "champion-red"),
    ).toBe(true);
    expect(
      getActiveLevelCapInfo(goldBundle, goldIndex, {
        encounters: {},
        beatenTrainers: { ...all16GymsAndLance, "champion-red": { beaten: true } },
        rules: ["level-caps"],
      }),
    ).toBeNull();
  });

  it("handles Black/White starter-filtered Striaton Gym and back-to-back N -> Ghetsis Champions", () => {
    const blackBundle = loadTestBundle("black");
    const blackIndex = buildDerivedDexIndex(blackBundle);
    const snivyEncounters: Record<string, EncounterRecord> = {
      starter: {
        locationId: "starter",
        outcome: "caught",
        pokemonSlug: "snivy",
        nickname: "Leaf",
        level: 5,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
      },
    };

    expect(getTotalBadges(blackIndex)).toBe(8);
    expect(
      getActiveLevelCapInfo(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: {},
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 14, trainerId: "leader-chili-snivy" });
    expect(
      getNextBoss(blackIndex, {}, { bundle: blackBundle, run: { encounters: snivyEncounters, beatenTrainers: {} } })?.id,
    ).toBe("leader-chili-snivy");

    // Beating Chili alone earns Badge 1 (1/8) and advances to Lenora (20)
    const afterChili = { "leader-chili-snivy": { beaten: true } };
    expect(getBadgesEarned(blackIndex, afterChili)).toBe(1);
    expect(
      getActiveLevelCapInfo(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: afterChili,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 20, trainerId: "leader-lenora" });

    // After all 8 gyms, cap is N (52); beating N advances cap to Ghetsis (54) without triggering Hall of Fame yet
    const allBwGyms: Record<string, TrainerProgress> = {
      ...afterChili,
      ...Object.fromEntries(
        blackIndex.gymLeaders
          .filter(({ trainer }) => (trainer.badge_number ?? 0) >= 2)
          .map(({ id }) => [id, { beaten: true }]),
      ),
    };
    expect(getBadgesEarned(blackIndex, allBwGyms)).toBe(8);
    expect(
      getActiveLevelCapInfo(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: allBwGyms,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 52, trainerId: "n-castle" });
    expect(
      isFinalChampionBoss(blackBundle, blackIndex, { encounters: snivyEncounters, beatenTrainers: allBwGyms }, "n-castle"),
    ).toBe(false);

    const afterN = { ...allBwGyms, "n-castle": { beaten: true } };
    expect(
      hasDefeatedChampion(blackBundle, blackIndex, { encounters: snivyEncounters, beatenTrainers: afterN }),
    ).toBe(false);
    expect(
      getActiveLevelCapInfo(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: afterN,
        rules: ["level-caps"],
      }),
    ).toMatchObject({ cap: 54, trainerId: "ghetsis-castle" });
    expect(
      isFinalChampionBoss(blackBundle, blackIndex, { encounters: snivyEncounters, beatenTrainers: afterN }, "ghetsis-castle"),
    ).toBe(true);
    expect(
      hasDefeatedChampion(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: { ...afterN, "ghetsis-castle": { beaten: true } },
      }),
    ).toBe(true);
    expect(
      getActiveLevelCapInfo(blackBundle, blackIndex, {
        encounters: snivyEncounters,
        beatenTrainers: { ...afterN, "ghetsis-castle": { beaten: true } },
        rules: ["level-caps"],
      }),
    ).toBeNull();
  });

  it("treats beating any single Renegade Platinum Cynthia team variant as completing the Champion slot", () => {
    const rpBundle = loadTestBundle("renegade-platinum");
    const rpIndex = buildDerivedDexIndex(rpBundle);
    const allGyms = Object.fromEntries(rpIndex.gymLeaders.map(({ id }) => [id, { beaten: true }]));
    expect(
      isFinalChampionBoss(rpBundle, rpIndex, { encounters: {}, beatenTrainers: allGyms }, "champion-cynthia3"),
    ).toBe(true);
    expect(
      getActiveLevelCapInfo(rpBundle, rpIndex, {
        encounters: {},
        beatenTrainers: { ...allGyms, "champion-cynthia3": { beaten: true } },
        rules: ["level-caps"],
      }),
    ).toBeNull();
  });
});

describe("getUpNextBossAfterDefeat", () => {
  it("always resolves the next chronological boss across all categories", () => {
    const emptyRun = { encounters: {}, beatenTrainers: {} };

    // Beating Barry on Route 203 -> Up Next is Roark (even if Barry R201 wasn't checked off)
    expect(
      getUpNextBossAfterDefeat(
        platinumBundle,
        dexIndex,
        emptyRun,
        "rival-2-chimchar-r203",
      )?.id,
    ).toBe("leader-roark");

    // Beating Roark always advances to Mars (Valley Windworks), regardless of toggles or level cap rules
    expect(
      getUpNextBossAfterDefeat(
        platinumBundle,
        dexIndex,
        emptyRun,
        "leader-roark",
      )?.id,
    ).toBe("mars-1-valley-windworks");

    // Beating Mars (Valley Windworks) advances to Gardenia
    expect(
      getUpNextBossAfterDefeat(
        platinumBundle,
        dexIndex,
        emptyRun,
        "mars-1-valley-windworks",
      )?.id,
    ).toBe("leader-gardenia");

    // Regular route trainer does not trigger an Up Next boss pop-up
    expect(
      getUpNextBossAfterDefeat(
        platinumBundle,
        dexIndex,
        emptyRun,
        "lass-natalie",
      ),
    ).toBeNull();
  });
});

describe("getTrainerRouteQueue", () => {
  it("resolves route trainer queues, gym queues, and Elite Four gauntlet queues", () => {
    const dex = buildDerivedDexIndex(platinumBundle);
    const run = { encounters: {} };

    const r202Queue = getTrainerRouteQueue(platinumBundle, dex, run, "lass-natalie");
    expect(r202Queue).toEqual({
      title: "Route 202",
      trainerIds: ["youngster-tristan", "lass-natalie", "youngster-logan"],
    });

    const oreburghQueue = getTrainerRouteQueue(platinumBundle, dex, run, "leader-roark");
    expect(oreburghQueue?.title).toBe("Oreburgh Gym");
    expect(oreburghQueue?.trainerIds).toContain("leader-roark");
    expect(oreburghQueue?.trainerIds.length).toBeGreaterThan(1);

    const veilstoneGymQueue = getTrainerRouteQueue(platinumBundle, dex, run, "leader-maylene");
    expect(veilstoneGymQueue?.title).toBe("Veilstone Gym");
    expect(veilstoneGymQueue?.trainerIds).toHaveLength(5);
    expect(veilstoneGymQueue?.trainerIds).not.toContain("cyrus-2-tghq");

    const galacticHqQueue = getTrainerRouteQueue(platinumBundle, dex, run, "cyrus-2-tghq");
    expect(galacticHqQueue?.title).toBe("Team Galactic HQ");
    expect(galacticHqQueue?.trainerIds).toContain("saturn-2-tghq");
    expect(galacticHqQueue?.trainerIds).not.toContain("leader-maylene");

    const e4Queue = getTrainerRouteQueue(platinumBundle, dex, run, "elite-four-aaron");
    expect(e4Queue?.title).toBe("Elite Four & Champion");
    expect(e4Queue?.trainerIds).toHaveLength(5);
  });
});

describe("getTrainerSpriteUrls", () => {
  it("resolves portraits for Gym Leaders, Elite Four, Champion, and generic route trainers", () => {
    const roark = getTrainerSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["leader-roark"],
    );
    expect(roark?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/roark.png",
    );

    const wake = getTrainerSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["leader-wake"],
    );
    expect(wake?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/crasherwake.png",
    );

    const cynthia = getTrainerSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["champion-cynthia"],
    );
    expect(cynthia?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/cynthia-gen4.png",
    );
    expect(cynthia?.fallback).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/cynthia.png",
    );

    const youngster = getTrainerSpriteUrls(platinumBundle.meta, {
      name: "Michael",
      trainer_class: "Youngster",
      is_boss: false,
      badge_number: null,
    });
    expect(youngster).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/youngster-gen4.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/youngster.png",
    });

    const psychic = getTrainerSpriteUrls(platinumBundle.meta, {
      name: "Abigail",
      trainer_class: "Psychic",
      is_boss: false,
      badge_number: null,
    });
    expect(psychic).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/psychic-gen4.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/psychic.png",
    });

    const fisherman = getTrainerSpriteUrls(platinumBundle.meta, {
      name: "Alec",
      trainer_class: "Fisherman",
      is_boss: false,
      badge_number: null,
    });
    expect(fisherman).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/fisherman-gen4.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/fisherman.png",
    });

    expect(
      getBossVsSpriteUrls(platinumBundle.meta, {
        name: "Michael",
        trainer_class: "Youngster",
        is_boss: false,
        badge_number: null,
      }),
    ).toBeNull();

    // Major Story Battles resolve Showdown portraits for boss cards
    expect(
      getBossVsSpriteUrls(
        platinumBundle.meta,
        platinumBundle.trainers["rival-1-chimchar-r201"],
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/barry.png");
    expect(
      getBossVsSpriteUrls(
        platinumBundle.meta,
        platinumBundle.trainers["mars-1-valley-windworks"],
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/mars.png");
    expect(
      getBossVsSpriteUrls(
        platinumBundle.meta,
        platinumBundle.trainers["cyrus-3-distortion-world"],
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/cyrus.png");
    expect(
      getBossVsSpriteUrls(
        platinumBundle.meta,
        platinumBundle.trainers["mars-and-jupiter-spear-pillar"],
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/mars.png");
  });

  it("resolves Showdown trainer sprites consistently for Platinum Gym Leaders, E4, and Champion", () => {
    const roarkVs = getBossVsSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["leader-roark"],
    );
    expect(roarkVs?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/roark.png",
    );
    expect(roarkVs?.fallback).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/roark.png",
    );

    const wakeVs = getBossVsSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["leader-wake"],
    );
    expect(wakeVs?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/crasherwake.png",
    );

    const cynthiaVs = getBossVsSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["champion-cynthia"],
    );
    expect(cynthiaVs?.primary).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/cynthia-gen4.png",
    );
    expect(cynthiaVs?.fallback).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/cynthia.png",
    );
  });
});

describe("getTrainerOverworldSpriteUrls", () => {
  it("resolves Gen 4 Bulbagarden overworld sprites for every mapped Platinum trainer", () => {
    const tristan = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["youngster-tristan"],
    );
    expect(tristan?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/2/23/Youngster_DPPt_OD.png",
    );

    const roark = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["leader-roark"],
    );
    expect(roark?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/b/bc/Roark_IV_OD.png",
    );

    const rival = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["rival-2-chimchar-r203"],
    );
    expect(rival?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/9/91/Barry_OD.png",
    );

    const femaleAce = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["ace-trainer-catherine"],
    );
    expect(femaleAce?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/4/47/Ace_Trainer_f_IV_OD.png",
    );

    const maleAce = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["ace-trainer-allen"],
    );
    expect(maleAce?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/f/f4/Ace_Trainer_m_IV_OD.png",
    );

    const grunt = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      platinumBundle.trainers["grunt-1-valley-windworks"],
    );
    expect(grunt?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/e/e8/Galactic_Grunt_m_OD.png",
    );

    for (const loc of Object.values(platinumBundle.locations)) {
      for (const tid of loc.trainer_ids) {
        const trainer = platinumBundle.trainers[tid];
        expect(trainer, `missing trainer ${tid}`).toBeDefined();
        const urls = getTrainerOverworldSpriteUrls(platinumBundle.meta, trainer);
        expect(urls?.primary, `missing overworld sprite for ${tid}`).toBeTruthy();
      }
    }
  });
});

describe("decodeGameBundle v2 & lazy DerivedDexIndex", () => {
  it("hydrates GameBundleV2 defaults, bst getter, lazy learnset, and lazy index getters", () => {
    const v2: GameBundleV2 = {
      v: 2,
      meta: { ...platinumBundle.meta, id: "test-v2" },
      mIds: ["tackle", "flamethrower", "protect"],
      pokemon: {
        starly: {
          i: 396,
          sp: 396,
          n: "Starly",
          t: ["normal", "flying"],
          ab: ["keen-eye"],
          bs: [40, 55, 30, 30, 30, 60],
          cr: 255,
          gr: "medium-slow",
          lu: [1, 0, 5, 2],
          tm: [1],
        },
        "giratina-origin": {
          i: 10007,
          sp: 487,
          ss: "giratina",
          n: "Giratina",
          dn: "Giratina (Origin)",
          fn: "origin",
          al: ["giratina origin"],
          df: 0,
          bo: 1,
          of: ["giratina-altered"],
          t: ["ghost", "dragon"],
          bs: [150, 120, 100, 120, 100, 90],
          ev: { hp: 3 },
          cr: 3,
          gr: "slow",
        },
      },
      moves: {
        tackle: ["Tackle", "normal", 0, 35, 40, 100],
        flamethrower: ["Flamethrower", "fire", 1, 15, 90, 100, 0, "May burn."],
        protect: ["Protect", "normal", 2, 10, null, null, 4],
      },
      abilities: {
        "keen-eye": "Keen Eye",
        levitate: ["Levitate", "Immune to Ground."],
      },
      types: {
        normal: ["Normal", [], ["rock", "steel"], ["ghost"]],
        fire: ["Fire", ["grass", "ice"], ["fire", "water"], []],
      },
      items: {
        "poke-ball": ["Poké Ball", "standard-balls"],
        "leftovers": ["Leftovers", "held-items", "Restores HP."],
      },
      natures: {
        hardy: ["Hardy"],
        jolly: ["Jolly", "speed", "sp_atk"],
      },
      locations: {
        "route-201": {
          n: "Route 201",
          so: 1,
          nb: ["twinleaf-town", ["sandgem-town", "east"]],
          enc: { walk: [["starly", 2, 4, 50, "time-day"]] },
          tr: ["rival-1"],
        },
        "twinleaf-town": {
          n: "Twinleaf Town",
          ea: 0,
        },
      },
      trainers: {
        "rival-1": {
          n: "Barry",
          tc: "Rival",
          loc: "route-201",
          b: 1,
          bc: "rival",
          bo: 1,
          so: 1,
          lc: 5,
          p: [{ p: "starly", l: 5, ab: "keen-eye", it: "leftovers", mv: [0, 2], na: "jolly", iv: [31, 31, 31, 0, 31, 31] }],
        },
      },
    };

    const decoded = decodeGameBundle(v2);
    expect(decoded.schema_version).toBe("2.0.0");
    expect(decoded.pokemon.starly.species_slug).toBe("starly");
    expect(decoded.pokemon.starly.is_default_form).toBe(true);
    expect(decoded.pokemon.starly.base_stats.bst).toBe(245);
    expect(decoded.pokemon["giratina-origin"].is_default_form).toBe(false);
    expect(decoded.pokemon["giratina-origin"].is_battle_only).toBe(true);

    // Lazy learnset descriptor before access
    const desc = Object.getOwnPropertyDescriptor(decoded.pokemon.starly, "learnset");
    expect(desc?.enumerable).toBe(true);
    expect(typeof desc?.get).toBe("function");
    expect(decoded.pokemon.starly.learnset).toEqual({
      level_up: [{ level: 1, move: "tackle" }, { level: 5, move: "protect" }],
      machine: ["flamethrower"],
      tutor: [],
      egg: [],
    });
    expect(decoded.pokemon["giratina-origin"].learnset.level_up).toEqual([]);

    expect(decoded.moves.protect).toMatchObject({ category: "status", power: null, priority: 4, short_effect: "" });
    expect(decoded.abilities["keen-eye"]).toEqual({ name: "Keen Eye", short_effect: "" });
    expect(decoded.abilities.levitate).toEqual({ name: "Levitate", short_effect: "Immune to Ground." });
    expect(decoded.trainers["rival-1"].party[0].moves).toEqual(["tackle", "protect"]);

    const idx = buildDerivedDexIndex(decoded);
    const lazyProp = Object.getOwnPropertyDescriptor(idx, "pokemonByMove");
    expect(lazyProp?.enumerable).toBe(true);
    expect(typeof lazyProp?.get).toBe("function");
    expect(idx.pokemonByMove.protect).toEqual([{ pokemonSlug: "starly", methods: ["level-up"], level: 5 }]);
    expect(idx.pokemonByMove.flamethrower).toEqual([{ pokemonSlug: "starly", methods: ["machine"] }]);
    expect(idx.trainersByHeldItem.leftovers).toEqual(["rival-1"]);
    expect(idx.pokemonLocations.starly[0].locationId).toBe("route-201");
  });
});

describe("ROM hack trainer display names, boss card titles, multi-gen starters, shared badges, and sprites", () => {
  const makeTrainer = (overrides: Partial<TrainerEntry>): TrainerEntry => ({
    name: "Trainer",
    trainer_class: "",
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
    party: [],
    ...overrides,
  });

  it("formatTrainerDisplayName keeps disambiguator parentheticals and strips starter/route qualifiers", () => {
    expect(formatTrainerDisplayName({ name: "Lorelei (Rain Team)", trainer_class: "Elite Four" })).toBe(
      "Elite Four Lorelei (Rain Team)",
    );
    expect(formatTrainerDisplayName({ name: "Sidney (Doubles)", trainer_class: "Elite Four" })).toBe(
      "Elite Four Sidney (Doubles)",
    );
    expect(formatTrainerDisplayName({ name: "Roark (Rematch 2)", trainer_class: "Leader" })).toBe(
      "Leader Roark (Rematch 2)",
    );
    expect(formatTrainerDisplayName({ name: "Dawn (Post-Game)", trainer_class: "PkMn Trainer" })).toBe(
      "PkMn Trainer Dawn (Post-Game)",
    );
    expect(formatTrainerDisplayName({ name: "Riley (Partner)", trainer_class: "PkMn Trainer" })).toBe(
      "PkMn Trainer Riley (Partner)",
    );
    expect(formatTrainerDisplayName({ name: "Blissey (Speed EVs)", trainer_class: "" })).toBe(
      "Blissey (Speed EVs)",
    );
    expect(formatTrainerDisplayName({ name: "Rival 2 (Chimchar, R203)", trainer_class: "Rival" })).toBe(
      "Rival",
    );
    expect(formatTrainerDisplayName({ name: "Lass (Route 13)", trainer_class: "Lass" })).toBe("Lass");
  });

  it("formatBossCardTitle handles named Sinnoh rivals, generic rivals, disambiguated bosses, and duplicated classes", () => {
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Dawn", trainer_class: "Pokémon Trainer", boss_category: "rival" }),
      ),
    ).toBe("Dawn");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Lucas (Route 203)", trainer_class: "PkMn Trainer", boss_category: "rival" }),
      ),
    ).toBe("Lucas");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Rival 1 (Chimchar, R201)", trainer_class: "Rival", boss_category: "rival" }),
      ),
    ).toBe("Barry");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Lorelei (Rain Team)", trainer_class: "Elite Four", is_boss: true, boss_category: "elite_four" }),
      ),
    ).toBe("Lorelei (Rain Team)");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Sidney (Doubles)", trainer_class: "Elite Four", is_boss: true, boss_category: "elite_four" }),
      ),
    ).toBe("Sidney (Doubles)");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Leader Roark", trainer_class: "Leader", is_boss: true, boss_category: "gym", badge_number: 1 }),
      ),
    ).toBe("Roark");
    expect(
      formatBossCardTitle(
        platinumBundle,
        makeTrainer({ name: "Champion Blue (Charmander)", trainer_class: "Champion", is_boss: true, boss_category: "champion" }),
      ),
    ).toBe("Blue");
  });

  it("matches multi-gen (>3) starters by elemental type across rival variants", () => {
    const baseMon = platinumBundle.pokemon["chimchar"];
    const syntheticBundle: GameBundle = {
      ...platinumBundle,
      pokemon: {
        ...platinumBundle.pokemon,
        bulbasaur: { ...baseMon, id: 1, species_id: 1, species_slug: "bulbasaur", name: "Bulbasaur", display_name: "Bulbasaur", types: ["grass", "poison"], evolutions: [] },
        charmander: { ...baseMon, id: 4, species_id: 4, species_slug: "charmander", name: "Charmander", display_name: "Charmander", types: ["fire"], evolutions: [] },
        squirtle: { ...baseMon, id: 7, species_id: 7, species_slug: "squirtle", name: "Squirtle", display_name: "Squirtle", types: ["water"], evolutions: [] },
        treecko: { ...baseMon, id: 252, species_id: 252, species_slug: "treecko", name: "Treecko", display_name: "Treecko", types: ["grass"], evolutions: [] },
        torchic: { ...baseMon, id: 255, species_id: 255, species_slug: "torchic", name: "Torchic", display_name: "Torchic", types: ["fire"], evolutions: [] },
        mudkip: { ...baseMon, id: 258, species_id: 258, species_slug: "mudkip", name: "Mudkip", display_name: "Mudkip", types: ["water"], evolutions: [] },
      },
      locations: {
        ...platinumBundle.locations,
        starter: {
          name: "Starter",
          story_order: 0,
          is_encounter_area: true,
          nearby: [],
          encounters: {
            gift: [
              { pokemon_id: "bulbasaur", min_level: 5, max_level: 5, rate: 100, conditions: [] },
              { pokemon_id: "charmander", min_level: 5, max_level: 5, rate: 100, conditions: [] },
              { pokemon_id: "squirtle", min_level: 5, max_level: 5, rate: 100, conditions: [] },
              { pokemon_id: "treecko", min_level: 5, max_level: 5, rate: 100, conditions: [] },
              { pokemon_id: "torchic", min_level: 5, max_level: 5, rate: 100, conditions: [] },
              { pokemon_id: "mudkip", min_level: 5, max_level: 5, rate: 100, conditions: [] },
            ],
          },
          trainer_ids: [],
        },
      },
      trainers: {
        "rival-bulbasaur": makeTrainer({ name: "Blue (Bulbasaur)", trainer_class: "Rival", boss_category: "rival", story_order: 10 }),
        "rival-charmander": makeTrainer({ name: "Blue (Charmander)", trainer_class: "Rival", boss_category: "rival", story_order: 10 }),
        "rival-squirtle": makeTrainer({ name: "Blue (Squirtle)", trainer_class: "Rival", boss_category: "rival", story_order: 10 }),
      },
    };
    const multiIndex = buildDerivedDexIndex(syntheticBundle);
    const torchicRun = {
      encounters: {
        starter: {
          locationId: "starter",
          outcome: "caught" as const,
          pokemonSlug: "torchic",
          nickname: "Blaze",
          level: 5,
          status: "party" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
      beatenTrainers: {},
    };

    expect(
      filterTrainersForStarter(
        syntheticBundle,
        multiIndex,
        torchicRun,
        ["rival-bulbasaur", "rival-charmander", "rival-squirtle"],
      ),
    ).toEqual(["rival-charmander"]);

    const displayed = getDisplayedBossEntries(syntheticBundle, multiIndex, torchicRun, {
      showLeague: true,
      showStoryBattles: true,
    });
    expect(displayed.map((e) => e.id)).toEqual(["rival-charmander"]);
  });

  it("getBadgesEarned counts shared badge_number = 7 (Tate & Liza) as 1 badge only once both are beaten", () => {
    const sharedBadgeBundle: GameBundle = {
      ...platinumBundle,
      trainers: {
        "leader-tate": makeTrainer({
          name: "Tate",
          trainer_class: "Leader",
          is_boss: true,
          boss_category: "gym",
          boss_order: 7,
          badge_number: 7,
          level_cap: 42,
        }),
        "leader-liza": makeTrainer({
          name: "Liza",
          trainer_class: "Leader",
          is_boss: true,
          boss_category: "gym",
          boss_order: 7,
          badge_number: 7,
          level_cap: 42,
        }),
      },
    };
    const sharedIndex = buildDerivedDexIndex(sharedBadgeBundle);
    expect(getBadgesEarned(sharedIndex, {})).toBe(0);
    expect(getBadgesEarned(sharedIndex, { "leader-tate": { beaten: true } })).toBe(0);
    expect(getBadgesEarned(sharedIndex, { "leader-liza": { beaten: true } })).toBe(0);
    expect(
      getBadgesEarned(sharedIndex, {
        "leader-tate": { beaten: true },
        "leader-liza": { beaten: true },
      }),
    ).toBe(1);
  });

  it("getTrainerSpriteUrls resolves Swimmer♂, Swimmer♀, PkMn Trainer Brendan, and duplicated Leader class names", () => {
    const swimmerM = getTrainerSpriteUrls(
      platinumBundle.meta,
      makeTrainer({ name: "Swimmer♂ Evan", trainer_class: "Swimmer♂" }),
    );
    expect(swimmerM).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/swimmer-gen4.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/swimmer.png",
    });

    const swimmerF = getTrainerSpriteUrls(
      platinumBundle.meta,
      makeTrainer({ name: "Swimmer♀ Haley", trainer_class: "Swimmer♀" }),
    );
    expect(swimmerF).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/swimmerf-gen4.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/swimmerf.png",
    });

    const swimmerMOw = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      makeTrainer({ name: "Swimmer♂ Evan", trainer_class: "Swimmer♂" }),
    );
    expect(swimmerMOw?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/2/2c/Swimmer_m_IV_OD.png",
    );

    const swimmerFOw = getTrainerOverworldSpriteUrls(
      platinumBundle.meta,
      makeTrainer({ name: "Swimmer♀ Haley", trainer_class: "Swimmer♀" }),
    );
    expect(swimmerFOw?.primary).toBe(
      "https://archives.bulbagarden.net/media/upload/9/97/Swimmer_f_IV_OD.png",
    );

    const brendan = getTrainerSpriteUrls(
      { ...platinumBundle.meta, generation: 3, id: "emerald" },
      makeTrainer({ name: "PkMn Trainer Brendan", trainer_class: "PkMn Trainer" }),
    );
    expect(brendan).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/brendan-e.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/brendan.png",
    });

    const leaderRoark = getTrainerSpriteUrls(
      platinumBundle.meta,
      makeTrainer({ name: "Leader Roark", trainer_class: "Leader", is_boss: true, badge_number: 1 }),
    );
    expect(leaderRoark).toEqual({
      primary: "https://play.pokemonshowdown.com/sprites/trainers/roark.png",
      fallback: "https://play.pokemonshowdown.com/sprites/trainers/roark.png",
    });
  });
});

describe("mutually-exclusive opposite-gender rival counterpart auto-lock", () => {
  const renPlatBundle = loadTestBundle("renegade-platinum");
  const renPlatIndex = buildDerivedDexIndex(renPlatBundle);

  const makeStarterEncounters = (slug: string) => ({
    starter: {
      locationId: "starter",
      outcome: "caught" as const,
      pokemonSlug: slug,
      nickname: "",
      level: 5,
      status: "party" as const,
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    },
  });

  it("shows both Dawn and Lucas before either is beaten or gender is synced, then locks after first win", () => {
    const encounters = makeStarterEncounters("piplup");
    const initialBosses = getDisplayedBossEntries(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: {} },
      { showLeague: true, showStoryBattles: true },
    );
    const initialIds = initialBosses.map((e) => e.id);
    expect(initialIds).toContain("dawn-route-202-piplup");
    expect(initialIds).toContain("lucas-route-202-piplup");
    expect(initialIds).toContain("dawn-route-207-piplup");
    expect(initialIds).toContain("lucas-route-207-piplup");

    // Defeating Dawn on Route 202 hides ALL Lucas fights across Bosses, Up Next, and Location trainer lists
    const afterDawnBeaten = { "dawn-route-202-piplup": { beaten: true } };
    const dawnLockedBosses = getDisplayedBossEntries(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: afterDawnBeaten },
      { showLeague: true, showStoryBattles: true },
    );
    const dawnLockedIds = dawnLockedBosses.map((e) => e.id);
    expect(dawnLockedIds).toContain("dawn-route-202-piplup");
    expect(dawnLockedIds).toContain("dawn-route-207-piplup");
    expect(dawnLockedIds).toContain("dawn-route-210-piplup");
    expect(dawnLockedIds.some((id) => id.startsWith("lucas-"))).toBe(false);

    // Up-next after beating Dawn on Route 202 skips Lucas (Route 202) and points directly to Barry (Route 203)
    const upNext = getUpNextBossAfterDefeat(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: {} },
      "dawn-route-202-piplup",
    );
    expect(upNext?.id).toBe("rival-2-piplup-r203");

    // Non-boss locations (e.g. Route 224 & Jubilife City) also filter out Lucas once Dawn is locked
    const r224Filtered = filterTrainersForStarter(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: afterDawnBeaten },
      renPlatBundle.locations["sinnoh-route-224"].trainer_ids,
    );
    expect(r224Filtered).toContain("dawn-route-224-piplup");
    expect(r224Filtered.some((id) => id.startsWith("lucas-"))).toBe(false);

    // Conversely, defeating Lucas on Route 202 hides ALL Dawn fights
    const afterLucasBeaten = { "lucas-route-202-piplup": { beaten: true } };
    const lucasLockedBosses = getDisplayedBossEntries(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: afterLucasBeaten },
      { showLeague: true, showStoryBattles: true },
    );
    const lucasLockedIds = lucasLockedBosses.map((e) => e.id);
    expect(lucasLockedIds).toContain("lucas-route-202-piplup");
    expect(lucasLockedIds).toContain("lucas-route-207-piplup");
    expect(lucasLockedIds).toContain("lucas-route-210-piplup");
    expect(lucasLockedIds.some((id) => id.startsWith("dawn-"))).toBe(false);
  });

  it("locks immediately from playerGender even at 0 beaten trainers", () => {
    const encounters = makeStarterEncounters("turtwig");
    const maleBossIds = getDisplayedBossEntries(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: {}, playerGender: "male" },
      { showLeague: true, showStoryBattles: true },
    ).map((e) => e.id);
    expect(maleBossIds).toContain("dawn-route-202-turtwig");
    expect(maleBossIds.some((id) => id.startsWith("lucas-"))).toBe(false);

    const femaleBossIds = getDisplayedBossEntries(
      renPlatBundle,
      renPlatIndex,
      { encounters, beatenTrainers: {}, playerGender: "female" },
      { showLeague: true, showStoryBattles: true },
    ).map((e) => e.id);
    expect(femaleBossIds).toContain("lucas-route-202-turtwig");
    expect(femaleBossIds.some((id) => id.startsWith("dawn-"))).toBe(false);
  });

  it("applies counterpart filtering to Brilliant Diamond, Emerald Rustboro/Route 119, and Calem/Serena pairs, while preserving both Brendan & May in Radical Red", () => {
    // Brilliant Diamond: Dawn vs Lucas on Route 202 / Veilstone / Sandgem
    const bdBundle = loadTestBundle("brilliant-diamond");
    const bdIndex = buildDerivedDexIndex(bdBundle);
    const bdRoute202 = filterTrainersForStarter(
      bdBundle,
      bdIndex,
      { encounters: makeStarterEncounters("chimchar"), playerGender: "male" },
      bdBundle.locations["sinnoh-route-202"].trainer_ids,
    );
    expect(bdRoute202).toContain("dawn-1-chimchar");
    expect(bdRoute202.some((id) => id.startsWith("lucas-"))).toBe(false);

    // Emerald: Brendan vs May where their teams differ (Rustboro Torchic & Route 119 Mudkip)
    const emeraldBundle = loadTestBundle("emerald");
    const emeraldIndex = buildDerivedDexIndex(emeraldBundle);
    const rustboroFemale = filterTrainersForStarter(
      emeraldBundle,
      emeraldIndex,
      { encounters: makeStarterEncounters("torchic"), playerGender: "female" },
      emeraldBundle.locations["rustboro-city"].trainer_ids,
    );
    expect(rustboroFemale).toContain("rival-rustboro-torchic-brendan");
    expect(rustboroFemale).not.toContain("rival-rustboro-torchic-may");

    const r119Male = filterTrainersForStarter(
      emeraldBundle,
      emeraldIndex,
      { encounters: makeStarterEncounters("mudkip"), playerGender: "male" },
      emeraldBundle.locations["hoenn-route-119"].trainer_ids,
    );
    expect(r119Male).toContain("rival-3-mudkip-r119-may");
    expect(r119Male).not.toContain("rival-3-mudkip-r119");

    // Calem vs Serena counterpart pair filtering
    const xBase = loadTestBundle("x");
    const sampleRival = xBase.trainers["rival-5-froakie-victory-road"];
    const xBundle: GameBundle = {
      ...xBase,
      trainers: {
        ...xBase.trainers,
        "serena-5-froakie-vr": { ...sampleRival, name: "Serena (Froakie)" },
        "calem-5-froakie-vr": { ...sampleRival, name: "Calem (Froakie)" },
      },
    };
    const xIndex = buildDerivedDexIndex(xBundle);
    const vrMale = filterTrainersForStarter(
      xBundle,
      xIndex,
      { encounters: makeStarterEncounters("froakie"), playerGender: "male" },
      ["serena-5-froakie-vr", "calem-5-froakie-vr"],
    );
    expect(vrMale).toContain("serena-5-froakie-vr");
    expect(vrMale).not.toContain("calem-5-froakie-vr");

    // Radical Red: you fight BOTH Brendan AND May in the same run — beating Brendan or setting playerGender MUST NOT hide May!
    const rrBundle = loadTestBundle("radical-red");
    const rrIndex = buildDerivedDexIndex(rrBundle);
    const rrBossIds = getDisplayedBossEntries(
      rrBundle,
      rrIndex,
      {
        encounters: makeStarterEncounters("charmander"),
        beatenTrainers: { "pkmn-trainer-brendan-viridian-forest": { beaten: true } },
        playerGender: "female",
      },
      { showLeague: true, showStoryBattles: true },
    ).map((e) => e.id);
    expect(rrBossIds).toContain("pkmn-trainer-brendan-viridian-forest");
    expect(rrBossIds).toContain("pkmn-trainer-may-cinnabar");
  });
});

describe("preEvolutionSlugsByPokemon and pokemonObtainableLocations", () => {
  const rnbBundle = loadTestBundle("run-and-bun");
  const rnbIndex = buildDerivedDexIndex(rnbBundle);

  it("tracks 3-stage linear chains in nearest-first order and aggregates obtainable locations", () => {
    expect(dexIndex.preEvolutionSlugsByPokemon["staraptor"]).toEqual(["staravia", "starly"]);
    expect(dexIndex.preEvolutionSlugsByPokemon["starly"]).toEqual([]);
    const staraptorLocs = dexIndex.pokemonObtainableLocations["staraptor"];
    expect(
      staraptorLocs.some(
        (loc) => loc.locationId === "sinnoh-route-201" && !loc.isDirect && loc.viaPokemonSlugs.includes("starly"),
      ),
    ).toBe(true);

    expect(rnbIndex.preEvolutionSlugsByPokemon["aggron"]).toEqual(["lairon", "aron"]);
    const aggronLocs = rnbIndex.pokemonObtainableLocations["aggron"];
    const byId = new Map(aggronLocs.map((loc) => [loc.locationId, loc]));
    expect(byId.get("granite-cave")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["aron"],
    });
    expect(byId.get("mirage-tower")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["lairon"],
    });
    expect(byId.get("fallarbor-town")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["lairon"],
    });
    expect(aggronLocs.some((loc) => loc.isDirect && loc.viaPokemonSlugs.length === 0)).toBe(true);
    // Direct-only index stays unchanged
    expect(rnbIndex.pokemonLocations["aggron"].some((loc) => loc.locationId === "granite-cave")).toBe(false);
  });

  it("surfaces pre-evolution locations for evolved forms that have no direct encounters", () => {
    expect(rnbIndex.preEvolutionSlugsByPokemon["masquerain"]).toEqual(["surskit"]);
    expect(rnbIndex.pokemonLocations["masquerain"]).toEqual([]);
    const masquerainLocs = rnbIndex.pokemonObtainableLocations["masquerain"];
    const byId = new Map(masquerainLocs.map((loc) => [loc.locationId, loc]));
    expect(byId.get("littleroot-town")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["surskit"],
    });
    expect(byId.get("hoenn-route-102")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["surskit"],
    });
    expect(byId.get("petalburg-city")).toMatchObject({
      isDirect: false,
      viaPokemonSlugs: ["surskit"],
    });
  });

  it("excludes sibling branches in branching evolutions", () => {
    expect(dexIndex.preEvolutionSlugsByPokemon["gallade"]).toEqual(["kirlia", "ralts"]);
    expect(dexIndex.preEvolutionSlugsByPokemon["gallade"]).not.toContain("gardevoir");

    expect(dexIndex.preEvolutionSlugsByPokemon["vaporeon"]).toEqual(["eevee"]);
    expect(dexIndex.preEvolutionSlugsByPokemon["vaporeon"]).not.toContain("jolteon");
  });

  it("resolves regional form evolutions without mixing regional and default chains", () => {
    expect(rnbIndex.preEvolutionSlugsByPokemon["obstagoon"]).toEqual(["linoone-galar", "zigzagoon-galar"]);
    expect(rnbIndex.preEvolutionSlugsByPokemon["obstagoon"]).not.toContain("linoone");
    expect(rnbIndex.preEvolutionSlugsByPokemon["obstagoon"]).not.toContain("zigzagoon");

    expect(rnbIndex.preEvolutionSlugsByPokemon["perrserker"]).toEqual(["meowth-galar"]);
    expect(rnbIndex.preEvolutionSlugsByPokemon["ninetales-alola"]).toEqual(["vulpix-alola"]);
  });

  it("deduplicates locations where both direct and pre-evolution appear", () => {
    const gliscorLocs = rnbIndex.pokemonObtainableLocations["gliscor"];
    const route120Matches = gliscorLocs.filter((loc) => loc.locationId === "hoenn-route-120");
    expect(route120Matches).toHaveLength(1);
    expect(route120Matches[0]).toMatchObject({
      locationId: "hoenn-route-120",
      isDirect: true,
      viaPokemonSlugs: [],
    });
  });
});
