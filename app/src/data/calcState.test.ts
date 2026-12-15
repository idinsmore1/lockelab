import { describe, expect, it } from "vitest";
import type { RunState } from "../types/run.ts";
import * as calcMod from "./calc.ts";
import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  buildCalcStateFromTrainerPokemon,
  DEFAULT_FIELD_STATE,
  DEFAULT_SIDE_FIELD,
  getDefaultPokemonSlug,
  getLevelUpMovesAtOrBelow,
  NO_CRITS,
  resolveHeldItemTransformation,
  ZERO_BOOSTS,
} from "./calcState.ts";
import {
  buildDerivedDexIndex,
  formatRivalDisplayName,
  resolveTrainerLocation,
  summarizeRunCounts,
} from "./dex.ts";
import { formatByteSize, formatPlaytime } from "./format.ts";
import { loadTestBundle } from "./testBundle.ts";

const platinumBundle = loadTestBundle("platinum");
const platinumIndex = buildDerivedDexIndex(platinumBundle);

describe("calcState.ts parity & helpers", () => {
  it("re-exports identical references from calc.ts", () => {
    expect(calcMod.ZERO_BOOSTS).toBe(ZERO_BOOSTS);
    expect(calcMod.DEFAULT_SIDE_FIELD).toBe(DEFAULT_SIDE_FIELD);
    expect(calcMod.DEFAULT_FIELD_STATE).toBe(DEFAULT_FIELD_STATE);
    expect(calcMod.NO_CRITS).toBe(NO_CRITS);
    expect(calcMod.getDefaultPokemonSlug).toBe(getDefaultPokemonSlug);
    expect(calcMod.getLevelUpMovesAtOrBelow).toBe(getLevelUpMovesAtOrBelow);
    expect(calcMod.resolveHeldItemTransformation).toBe(resolveHeldItemTransformation);
    expect(calcMod.buildCalcStateFromPokemon).toBe(buildCalcStateFromPokemon);
    expect(calcMod.buildCalcStateFromEncounter).toBe(buildCalcStateFromEncounter);
    expect(calcMod.buildCalcStateFromTrainerPokemon).toBe(buildCalcStateFromTrainerPokemon);
  });

  it("finds the minimum-id default pokemon slug in O(N) and caches per bundle", () => {
    const expected = Object.entries(platinumBundle.pokemon)
      .sort(([, a], [, b]) => a.id - b.id || a.display_name.localeCompare(b.display_name))[0][0];
    expect(getDefaultPokemonSlug(platinumBundle)).toBe(expected);
    expect(getDefaultPokemonSlug(platinumBundle)).toBe(expected);
  });

  it("returns identical level-up moves for monotonic and unsorted learnsets", () => {
    const garchomp = platinumBundle.pokemon["garchomp"];
    expect(garchomp).toBeDefined();
    const first4 = getLevelUpMovesAtOrBelow(garchomp, 48, "first");
    const latest4 = getLevelUpMovesAtOrBelow(garchomp, 48, "latest");
    expect(first4.length).toBeGreaterThan(0);
    expect(latest4.length).toBeGreaterThan(0);

    // Move a higher-level entry to the front while preserving intra-level order
    const lu = garchomp.learnset.level_up;
    const unsorted = {
      ...garchomp,
      learnset: {
        ...garchomp.learnset,
        level_up: [lu[lu.length - 1], ...lu.slice(0, -1)],
      },
    };
    expect(getLevelUpMovesAtOrBelow(unsorted, 48, "first")).toEqual(first4);
    expect(getLevelUpMovesAtOrBelow(unsorted, 48, "latest")).toEqual(latest4);
  });
});

describe("Wave 2 data helpers (summarizeRunCounts, resolveTrainerLocation, formatRivalDisplayName, format)", () => {
  it("summarizes party, box, dead, alive, and caught counts and caches per RunState", () => {
    const run = {
      id: "run-1",
      name: "Test Run",
      gameId: "platinum",
      createdAt: "2026-01-01T00:00:00.000Z",
      rules: [],
      encounters: {
        starter: {
          locationId: "starter", outcome: "caught", pokemonSlug: "chimchar",
          nickname: "Blaze", level: 12, status: "party", deathNote: "", caughtAt: "2026-01-01T00:00:00.000Z",
        },
        "sinnoh-route-201": {
          locationId: "sinnoh-route-201", outcome: "caught", pokemonSlug: "starly",
          nickname: "Jet", level: 8, status: "box", deathNote: "", caughtAt: "2026-01-01T00:00:00.000Z",
        },
        "sinnoh-route-202": {
          locationId: "sinnoh-route-202", outcome: "caught", pokemonSlug: "bidoof",
          nickname: "Doof", level: 6, status: "dead", deathNote: "Crit", caughtAt: "2026-01-01T00:00:00.000Z",
        },
        "sinnoh-route-203": {
          locationId: "sinnoh-route-203", outcome: "missed", pokemonSlug: null,
          nickname: "", level: null, status: "box", deathNote: "", caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
      beatenTrainers: {},
      partyOrder: ["starter"],
    } as unknown as RunState;

    const first = summarizeRunCounts(run);
    expect(first).toEqual({
      partyCount: 1,
      boxCount: 1,
      deadCount: 1,
      aliveCount: 2,
      caughtCount: 3,
    });
    expect(summarizeRunCounts(run)).toBe(first);
    expect(summarizeRunCounts(null)).toEqual({
      partyCount: 0,
      boxCount: 0,
      deadCount: 0,
      aliveCount: 0,
      caughtCount: 0,
    });
  });

  it("resolves trainer locations via direct location_id and lazy locationByTrainerId index", () => {
    const roark = resolveTrainerLocation(platinumBundle, platinumIndex, "leader-roark");
    expect(roark.locationId).toBeTruthy();
    expect(roark.locationName).toBeTruthy();
    expect(platinumIndex.locationByTrainerId["leader-roark"]).toBe(roark.locationId);

    const missing = resolveTrainerLocation(platinumBundle, platinumIndex, "nonexistent-trainer");
    expect(missing).toEqual({ locationId: null, locationName: null });
  });

  it("indexes evolutionsByItem lazily on DerivedDexIndex", () => {
    expect(platinumIndex.evolutionsByItem["thunder-stone"]?.length).toBeGreaterThan(0);
    expect(
      platinumIndex.evolutionsByItem["thunder-stone"]?.some((e) => e.fromSlug === "pikachu" && e.toSlug === "raichu"),
    ).toBe(true);
  });

  it("formats Gen 4 Sinnoh generic rival name as Barry", () => {
    expect(formatRivalDisplayName(platinumBundle, { name: "Rival 1", trainer_class: "Rival" })).toBe("Barry");
    expect(formatRivalDisplayName(platinumBundle, { name: "Cynthia", trainer_class: "Champion" })).toBe("Champion Cynthia");
  });

  it("formats playtime and byte sizes cleanly", () => {
    expect(formatPlaytime(3665, "colon")).toBe("1:01");
    expect(formatPlaytime(3665, "hm")).toBe("1h 1m");
    expect(formatPlaytime(300, "hm")).toBe("5m");
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(1572864)).toBe("1.50 MB");
  });
});
