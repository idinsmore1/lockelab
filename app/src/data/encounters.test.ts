import { describe, expect, it } from "vitest";
import { getLocationEncounterAreas } from "./dex";
import {
  buildAggregatedWildRows,
  buildLocationFilterOptions,
  buildPivotedEncounterSections,
  formatConditionBadge,
  formatLvRange,
  getLocationMethodInfo,
  matchesLocationFilter,
} from "./encounters";
import { loadTestBundle } from "./testBundle";
import type { GameBundle, LocationEntry } from "../types/bundle";

const platinumBundle: GameBundle = loadTestBundle("platinum");

const mockPokemonMap = {
  bidoof: { display_name: "Bidoof" },
  growlithe: { display_name: "Growlithe" },
  sentret: { display_name: "Sentret" },
  magikarp: { display_name: "Magikarp" },
  gyarados: { display_name: "Gyarados" },
  kricketot: { display_name: "Kricketot" },
} as unknown as GameBundle["pokemon"];

describe("formatConditionBadge", () => {
  it("hides radar-off, swarm-no, and slot2-none", () => {
    expect(formatConditionBadge("radar-off")).toBeNull();
    expect(formatConditionBadge("swarm-no")).toBeNull();
    expect(formatConditionBadge("slot2-none")).toBeNull();
  });

  it("formats time, radar, swarm, and GBA slot conditions cleanly", () => {
    expect(formatConditionBadge("time-morning")?.label).toBe("Morning");
    expect(formatConditionBadge("time-day")?.label).toBe("Day");
    expect(formatConditionBadge("time-night")?.label).toBe("Night");
    expect(formatConditionBadge("radar-on")?.label).toBe("Poké Radar");
    expect(formatConditionBadge("swarm-yes")?.label).toBe("Swarm");
    expect(formatConditionBadge("slot2-firered")?.label).toBe(
      "GBA Slot: FireRed",
    );
    expect(formatConditionBadge("slot2-leafgreen")?.label).toBe(
      "GBA Slot: LeafGreen",
    );
    expect(formatConditionBadge("slot2-emerald")?.label).toBe(
      "GBA Slot: Emerald",
    );
  });
});

describe("getLocationMethodInfo", () => {
  it("collapses old/good/super rods into Fishing with rod annotation", () => {
    const oldRod = getLocationMethodInfo("old-rod");
    const goodRod = getLocationMethodInfo("good-rod");
    const superRod = getLocationMethodInfo("super-rod");

    expect(oldRod.groupKey).toBe("fishing");
    expect(oldRod.label).toBe("Fishing");
    expect(oldRod.annotation).toBe("Old Rod");

    expect(goodRod.label).toBe("Fishing");
    expect(goodRod.annotation).toBe("Good Rod");

    expect(superRod.label).toBe("Fishing");
    expect(superRod.annotation).toBe("Super Rod");
  });

  it("formats horde and underwater seaweed encounter methods cleanly", () => {
    const horde = getLocationMethodInfo("horde");
    const underwater = getLocationMethodInfo("seaweed");

    expect(horde.groupKey).toBe("horde");
    expect(horde.label).toBe("Horde");
    expect(horde.annotation).toBeNull();

    expect(underwater.groupKey).toBe("underwater");
    expect(underwater.label).toBe("Underwater");
    expect(underwater.annotation).toBeNull();
  });

  it("formats trade and npc-trade encounter methods, trade-for conditions, and matched trade levels cleanly", () => {
    const trade = getLocationMethodInfo("trade");
    const npcTrade = getLocationMethodInfo("npc-trade");

    expect(trade.groupKey).toBe("trade");
    expect(trade.label).toBe("In-Game Trade");
    expect(trade.annotation).toBeNull();
    expect(npcTrade.groupKey).toBe("trade");
    expect(npcTrade.label).toBe("In-Game Trade");
    expect(npcTrade.badgeClass).toBe(trade.badgeClass);

    expect(formatConditionBadge("trade-for-bunnelby")?.label).toBe("For Bunnelby");
    expect(formatConditionBadge("trade-for-any-pokemon")?.label).toBe("For Any Pokemon");
    expect(formatLvRange(0, 0)).toBe("Matches trade");
    expect(formatLvRange(10, 10)).toBe("Lv. 10");
  });
});

describe("buildAggregatedWildRows", () => {
  const sampleLocation: LocationEntry = {
    name: "Route 202",
    story_order: 2,
    is_encounter_area: true,
    nearby: [],
    trainer_ids: [],
    encounters: {
      grass: [
        { pokemon_id: "bidoof", min_level: 3, max_level: 3, rate: 20, conditions: ["swarm-no"] },
        { pokemon_id: "bidoof", min_level: 2, max_level: 3, rate: 11, conditions: ["radar-off"] },
        { pokemon_id: "bidoof", min_level: 4, max_level: 4, rate: 5, conditions: [] },
        { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-none"] },
        // Redundant fallback slot2 rows identical to slot2-none
        { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-ruby"] },
        { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-emerald"] },
        // True GBA slot exclusive
        { pokemon_id: "growlithe", min_level: 2, max_level: 2, rate: 8, conditions: ["slot2-firered"] },
        { pokemon_id: "sentret", min_level: 2, max_level: 4, rate: 22, conditions: ["radar-on"] },
        { pokemon_id: "kricketot", min_level: 3, max_level: 3, rate: 10, conditions: ["time-morning"] },
      ],
      "old-rod": [
        { pokemon_id: "magikarp", min_level: 3, max_level: 15, rate: 100, conditions: [] },
      ],
      "super-rod": [
        { pokemon_id: "gyarados", min_level: 30, max_level: 55, rate: 55, conditions: [] },
      ],
    },
  };

  it("merges hidden default conditions into base rate and omits redundant slot2 fallbacks", () => {
    const rows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);

    const bidoofRows = rows.filter((r) => r.pokemonId === "bidoof");
    expect(bidoofRows).toHaveLength(1);
    expect(bidoofRows[0].rate).toBe(40);
    expect(bidoofRows[0].minLevel).toBe(2);
    expect(bidoofRows[0].maxLevel).toBe(4);
    expect(bidoofRows[0].conditions).toEqual([]);

    const growlithe = rows.find((r) => r.pokemonId === "growlithe");
    expect(growlithe?.conditions.map((c) => c.label)).toEqual([
      "GBA Slot: FireRed",
    ]);

    const sentret = rows.find((r) => r.pokemonId === "sentret");
    expect(sentret?.method).toBe("poke-radar");
    expect(sentret?.locationInfo.label).toBe("Poké Radar");
    expect(sentret?.conditions).toEqual([]);
  });

  it("flattens all methods into long format and supports fishing group filtering", () => {
    const rows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);
    const options = buildLocationFilterOptions(rows);

    expect(options.map((o) => o.label)).toEqual([
      "Grass",
      "Fishing (All)",
      "Fishing — Old Rod",
      "Fishing — Super Rod",
      "Poké Radar",
    ]);

    const allFishing = rows.filter((r) =>
      matchesLocationFilter(r, "group:fishing"),
    );
    expect(allFishing).toHaveLength(2);
    expect(allFishing.map((r) => r.locationInfo.annotation)).toEqual([
      "Old Rod",
      "Super Rod",
    ]);

    const oldRodOnly = rows.filter((r) =>
      matchesLocationFilter(r, "method:old-rod"),
    );
    expect(oldRodOnly).toHaveLength(1);
    expect(oldRodOnly[0].pokemonId).toBe("magikarp");
  });

  it("separates swarm-yes encounters into their own Swarm section", () => {
    const r202 = platinumBundle.locations["sinnoh-route-202"];
    const rows = buildAggregatedWildRows(r202, platinumBundle.pokemon);

    const swarmRows = rows.filter((r) => r.method === "swarm");
    expect(swarmRows).toHaveLength(1);
    expect(swarmRows[0].pokemonId).toBe("zigzagoon");
    expect(swarmRows[0].locationInfo.label).toBe("Swarm");
    expect(swarmRows[0].conditions).toEqual([]);

    // Grass rows should no longer include Zigzagoon
    const grassRows = rows.filter((r) => r.method === "grass");
    expect(grassRows.some((r) => r.pokemonId === "zigzagoon")).toBe(false);

    // Location filter should expose Swarm as its own option
    const options = buildLocationFilterOptions(rows);
    expect(options.some((o) => o.value === "group:swarm" && o.label === "Swarm")).toBe(true);
  });

  it("groups same-species condition variants together sorted by max rate, name, and condition", () => {
    const timedLocation: LocationEntry = {
      name: "Route 204",
      story_order: 4,
      is_encounter_area: true,
      nearby: [],
      trainer_ids: [],
      encounters: {
        grass: [
          { pokemon_id: "bidoof", min_level: 4, max_level: 4, rate: 25, conditions: [] },
          { pokemon_id: "kricketot", min_level: 4, max_level: 4, rate: 10, conditions: ["time-night"] },
          { pokemon_id: "kricketot", min_level: 4, max_level: 4, rate: 10, conditions: ["time-morning"] },
          { pokemon_id: "sentret", min_level: 4, max_level: 4, rate: 15, conditions: ["time-night"] },
          { pokemon_id: "sentret", min_level: 4, max_level: 4, rate: 25, conditions: ["time-day"] },
          { pokemon_id: "sentret", min_level: 4, max_level: 4, rate: 25, conditions: ["time-morning"] },
          { pokemon_id: "sentret", min_level: 4, max_level: 4, rate: 15, conditions: [] },
        ],
      },
    };

    const rows = buildAggregatedWildRows(timedLocation, mockPokemonMap);
    expect(
      rows.map((r) => `${r.pokemonId}:${r.conditions.map((c) => c.label).join(",") || "Any"}`),
    ).toEqual([
      "bidoof:Any",
      "sentret:Any",
      "sentret:Morning",
      "sentret:Day",
      "sentret:Night",
      "kricketot:Morning",
      "kricketot:Night",
    ]);
  });

  it("preserves exact 100% encounter rate sums across every standard wild table in Platinum", () => {
    const standardMethods = new Set([
      "grass",
      "walk",
      "dark-grass",
      "cave",
      "surf",
      "old-rod",
      "good-rod",
      "super-rod",
      "rock-smash",
      "headbutt",
    ]);
    const timeConditions = ["time-morning", "time-day", "time-night"] as const;

    let checkedTables = 0;

    for (const [locId, loc] of Object.entries(platinumBundle.locations)) {
      for (const area of getLocationEncounterAreas(loc)) {
        const rows = buildAggregatedWildRows(area, platinumBundle.pokemon);
        const byMethod = new Map<string, typeof rows>();
        for (const row of rows) {
          const list = byMethod.get(row.method) ?? [];
          list.push(row);
          byMethod.set(row.method, list);
        }

        for (const [method, methodRows] of byMethod.entries()) {
          if (!standardMethods.has(method)) continue;
          checkedTables += 1;

          const baseSum = methodRows
            .filter((r) => r.conditions.length === 0)
            .reduce((acc, r) => acc + r.rate, 0);

          const hasTime = methodRows.some((r) =>
            r.conditions.some((c) =>
              (timeConditions as readonly string[]).includes(c.key),
            ),
          );

          if (hasTime) {
            for (const tod of timeConditions) {
              const todSum =
                baseSum +
                methodRows
                  .filter(
                    (r) =>
                      r.conditions.length === 1 && r.conditions[0].key === tod,
                  )
                  .reduce((acc, r) => acc + r.rate, 0);
              expect(
                todSum,
                `${locId}/${area.id}/${method} (${tod})`,
              ).toBe(100);
            }
          } else {
            expect(baseSum, `${locId}/${area.id}/${method}`).toBe(100);
          }
        }
      }
    }

    expect(checkedTables).toBeGreaterThan(100);
  });

  it("verifies Route-like Grass data collapses Bidoof correctly", () => {
    const sampleLocation: LocationEntry = {
      name: "Route 202 Test",
      story_order: 2,
      is_encounter_area: true,
      nearby: [],
      trainer_ids: [],
      encounters: {
        grass: [
          { pokemon_id: "bidoof", min_level: 2, max_level: 4, rate: 40, conditions: [] },
          { pokemon_id: "bidoof", min_level: 3, max_level: 3, rate: 10, conditions: ["time-day"] },
          { pokemon_id: "bidoof", min_level: 3, max_level: 3, rate: 10, conditions: ["time-night"] },
          { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-ruby"] },
          { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-sapphire"] },
          { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-emerald"] },
          { pokemon_id: "bidoof", min_level: 2, max_level: 2, rate: 4, conditions: ["slot2-firered"] },
        ],
      },
    };

    const aggRows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);
    const sections = buildPivotedEncounterSections(aggRows);

    expect(sections).toHaveLength(1);
    const grassSec = sections[0];
    expect(grassSec.hasTimeSplit).toBe(true);
    expect(grassSec.rows).toHaveLength(1);

    const bidoofRow = grassSec.rows[0];
    expect(bidoofRow.morning?.rate).toBe(40);
    expect(bidoofRow.morning?.boosted).toBe(false);
    expect(bidoofRow.day?.rate).toBe(50);
    expect(bidoofRow.day?.boosted).toBe(true);
    expect(bidoofRow.night?.rate).toBe(50);
    expect(bidoofRow.night?.boosted).toBe(true);

    expect(bidoofRow.notes).toContain("Day & Night: Lv. 3 (+10%)");
    expect(bidoofRow.notes).toContain("GBA Emerald / FireRed / Ruby / Sapphire: +4% (Lv. 2)");
  });

  it("verifies Surf / Rod sections have hasTimeSplit: false and collapse cleanly to a single baseRate", () => {
    const sampleLocation: LocationEntry = {
      name: "Water Test",
      story_order: 3,
      is_encounter_area: true,
      nearby: [],
      trainer_ids: [],
      encounters: {
        surf: [
          { pokemon_id: "gyarados", min_level: 20, max_level: 40, rate: 100, conditions: [] },
        ],
      },
    };

    const aggRows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);
    const sections = buildPivotedEncounterSections(aggRows);

    expect(sections).toHaveLength(1);
    const surfSec = sections[0];
    expect(surfSec.hasTimeSplit).toBe(false);
    expect(surfSec.rows).toHaveLength(1);
    expect(surfSec.rows[0].baseRate).toBe(100);
    expect(surfSec.rows[0].morning).toBeNull();
  });

  it("computes time-of-day boosts relative to each species baseline in explicit ROM hack tables (Morning/Day/Night)", () => {
    const sampleLocation: LocationEntry = {
      name: "Renegade Route 202 Test",
      story_order: 6,
      is_encounter_area: true,
      nearby: [],
      trainer_ids: [],
      encounters: {
        walk: [
          // Constant 20% across all 3 time periods -> none boosted, no redundant notes
          { pokemon_id: "shinx", min_level: 5, max_level: 6, rate: 20, conditions: ["time-morning"] },
          { pokemon_id: "shinx", min_level: 5, max_level: 6, rate: 20, conditions: ["time-day"] },
          { pokemon_id: "shinx", min_level: 5, max_level: 6, rate: 20, conditions: ["time-night"] },
          // Morning & Day only (20% / 20% / 0%) -> boosted in Morning & Day, "Morning & Day only" note
          { pokemon_id: "sentret", min_level: 5, max_level: 6, rate: 20, conditions: ["time-morning"] },
          { pokemon_id: "sentret", min_level: 5, max_level: 6, rate: 20, conditions: ["time-day"] },
          // Night only (0% / 0% / 20%) -> boosted at Night, "Night only" note
          { pokemon_id: "hoothoot", min_level: 5, max_level: 6, rate: 20, conditions: ["time-night"] },
          // Elevated in Day (10% / 20% / 10%) -> only Day boosted (+10%)
          { pokemon_id: "starly", min_level: 5, max_level: 6, rate: 10, conditions: ["time-morning"] },
          { pokemon_id: "starly", min_level: 5, max_level: 6, rate: 20, conditions: ["time-day"] },
          { pokemon_id: "starly", min_level: 5, max_level: 6, rate: 10, conditions: ["time-night"] },
        ],
      },
    };

    const aggRows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);
    const sections = buildPivotedEncounterSections(aggRows);
    expect(sections).toHaveLength(1);
    const byId = new Map(sections[0].rows.map((r) => [r.pokemonId, r]));

    const shinx = byId.get("shinx")!;
    expect(shinx.morning).toEqual({ rate: 20, boosted: false });
    expect(shinx.day).toEqual({ rate: 20, boosted: false });
    expect(shinx.night).toEqual({ rate: 20, boosted: false });
    expect(shinx.notes).toEqual([]);

    const sentret = byId.get("sentret")!;
    expect(sentret.morning).toEqual({ rate: 20, boosted: true });
    expect(sentret.day).toEqual({ rate: 20, boosted: true });
    expect(sentret.night).toBeNull();
    expect(sentret.notes).toEqual(["Morning & Day only (Lv. 5–6)"]);

    const hoothoot = byId.get("hoothoot")!;
    expect(hoothoot.morning).toBeNull();
    expect(hoothoot.day).toBeNull();
    expect(hoothoot.night).toEqual({ rate: 20, boosted: true });
    expect(hoothoot.notes).toEqual(["Night only (Lv. 5–6)"]);

    const starly = byId.get("starly")!;
    expect(starly.morning).toEqual({ rate: 10, boosted: false });
    expect(starly.day).toEqual({ rate: 20, boosted: true });
    expect(starly.night).toEqual({ rate: 10, boosted: false });
    expect(starly.notes).toEqual(["Day: Lv. 5–6 (+10%)"]);
  });

  it("computes time-of-day boosts relative to active buckets in Day/Night-only ROM hacks (e.g. Radical Red)", () => {
    const sampleLocation: LocationEntry = {
      name: "Radical Red Route 1 Test",
      story_order: 3,
      is_encounter_area: true,
      nearby: [],
      trainer_ids: [],
      encounters: {
        grass: [
          // Constant 10% in both Day and Night (no Morning in game) -> not boosted
          { pokemon_id: "pidgey", min_level: 3, max_level: 5, rate: 10, conditions: ["time-day"] },
          { pokemon_id: "pidgey", min_level: 3, max_level: 5, rate: 10, conditions: ["time-night"] },
          // Day only -> boosted in Day
          { pokemon_id: "bidoof", min_level: 2, max_level: 4, rate: 20, conditions: ["time-day"] },
          // Night only -> boosted at Night
          { pokemon_id: "poochyena", min_level: 2, max_level: 4, rate: 20, conditions: ["time-night"] },
        ],
      },
    };

    const aggRows = buildAggregatedWildRows(sampleLocation, mockPokemonMap);
    const sections = buildPivotedEncounterSections(aggRows);
    expect(sections).toHaveLength(1);
    const byId = new Map(sections[0].rows.map((r) => [r.pokemonId, r]));

    const pidgey = byId.get("pidgey")!;
    expect(pidgey.morning).toBeNull();
    expect(pidgey.day).toEqual({ rate: 10, boosted: false });
    expect(pidgey.night).toEqual({ rate: 10, boosted: false });
    expect(pidgey.notes).toEqual([]);

    const bidoof = byId.get("bidoof")!;
    expect(bidoof.day).toEqual({ rate: 20, boosted: true });
    expect(bidoof.night).toBeNull();
    expect(bidoof.notes).toEqual(["Day only (Lv. 2–4)"]);

    const poochyena = byId.get("poochyena")!;
    expect(poochyena.day).toBeNull();
    expect(poochyena.night).toEqual({ rate: 20, boosted: true });
    expect(poochyena.notes).toEqual(["Night only (Lv. 2–4)"]);
  });
});
