import { beforeEach, describe, expect, it } from "vitest";
import { buildCalcStateFromEncounter, buildCalcStateFromPokemon } from "../data/calc";
import { loadTestBundle } from "../data/testBundle";
import type { EncounterRecord, RunState } from "../types/run";
import {
  clearCalcDrafts,
  doesCalcStateDifferFromEncounter,
  evolveCalcPokemonState,
  getMismatchedCalcLocationIds,
  loadCalcDrafts,
  parsePersistedCalcDrafts,
  resolveInitialCalcPlayer,
  saveCalcDrafts,
} from "./calcDrafts";

const platinumBundle = loadTestBundle("platinum");

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeEncounter(overrides: Partial<EncounterRecord> & { locationId: string; pokemonSlug: string }): EncounterRecord {
  return {
    outcome: "caught",
    status: "party",
    nickname: "",
    level: 14,
    ability: null,
    nature: "hardy",
    heldItem: null,
    moves: ["tackle", "growl"],
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRun(encounters: Record<string, EncounterRecord>): RunState {
  return {
    id: "run-test-1",
    gameId: "platinum",
    name: "Test Run",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters,
    beatenTrainers: {},
    customLocations: [],
  };
}

describe("calcDrafts persistence & sync detection", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: makeMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it("skips a released Pokémon even when its calculator draft was selected", () => {
    const released = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", status: "released" });
    const alive = makeEncounter({ locationId: "route-202", pokemonSlug: "bidoof" });
    const run = makeRun({ "route-201": released, "route-202": alive });
    const saved = { selectedLocId: released.locationId, drafts: { "route-201": buildCalcStateFromEncounter(platinumBundle, released) } };
    expect(resolveInitialCalcPlayer(platinumBundle, run, saved, 50).locationId).toBe(alive.locationId);
  });

  it("persists, reloads, and clears drafts per run in localStorage", () => {
    const rec = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12, moves: ["quick-attack", "wing-attack"] });
    const draft = { ...buildCalcStateFromEncounter(platinumBundle, rec), level: 20, heldItem: "choice-band" };

    expect(saveCalcDrafts("run-1", { drafts: { "route-201": draft }, selectedLocId: "route-201", customPlayerState: null })).toBe(true);

    const loaded = loadCalcDrafts("run-1");
    expect(loaded.selectedLocId).toBe("route-201");
    expect(loaded.drafts["route-201"]?.level).toBe(20);
    expect(loaded.drafts["route-201"]?.heldItem).toBe("choice-band");
    expect(loadCalcDrafts("run-2").drafts).toEqual({});

    clearCalcDrafts("run-1");
    expect(loadCalcDrafts("run-1")).toEqual({ drafts: {} });
  });

  it("gracefully handles malformed persisted payloads", () => {
    expect(parsePersistedCalcDrafts("not json")).toEqual({ drafts: {} });
    expect(parsePersistedCalcDrafts(JSON.stringify({ drafts: { bad: { level: 50 } } }))).toEqual({
      drafts: {},
      selectedLocId: undefined,
      customPlayerState: null,
    });
  });

  it("detects mismatches across level, moves, item, nature, ability, IVs, and EVs", () => {
    const rec = makeEncounter({
      locationId: "route-201",
      pokemonSlug: "starly",
      level: 12,
      ability: "keen-eye",
      nature: "jolly",
      heldItem: null,
      moves: ["quick-attack", "wing-attack"],
    });
    const base = buildCalcStateFromEncounter(platinumBundle, rec);

    expect(doesCalcStateDifferFromEncounter(platinumBundle, base, rec)).toBe(false);
    expect(doesCalcStateDifferFromEncounter(platinumBundle, { ...base, level: 15 }, rec)).toBe(true);
    expect(doesCalcStateDifferFromEncounter(platinumBundle, { ...base, moves: ["quick-attack", "aerial-ace", "", ""] }, rec)).toBe(true);
    expect(doesCalcStateDifferFromEncounter(platinumBundle, { ...base, heldItem: "oran-berry" }, rec)).toBe(true);
    expect(doesCalcStateDifferFromEncounter(platinumBundle, { ...base, nature: "adamant" }, rec)).toBe(true);
    expect(doesCalcStateDifferFromEncounter(platinumBundle, { ...base, evs: { ...base.evs, attack: 252 } }, rec)).toBe(true);
  });

  it("reports mismatched location IDs across multiple edited Pokémon and when the save changes underneath", () => {
    const r1 = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12 });
    const r2 = makeEncounter({ locationId: "route-202", pokemonSlug: "shinx", level: 13 });
    const run = makeRun({ "route-201": r1, "route-202": r2 });

    const unmodified1 = buildCalcStateFromEncounter(platinumBundle, r1);
    const modified2 = { ...buildCalcStateFromEncounter(platinumBundle, r2), level: 18 };

    const mismatched = getMismatchedCalcLocationIds(
      platinumBundle,
      run,
      { "route-201": unmodified1, "route-202": modified2 },
      { locationId: "route-201", state: unmodified1 },
    );
    expect(Array.from(mismatched)).toEqual(["route-202"]);

    // Save updates route-201 level underneath while calc still holds level 12
    const updatedRun = makeRun({
      "route-201": { ...r1, level: 16 },
      "route-202": r2,
    });
    const afterSaveChange = getMismatchedCalcLocationIds(
      platinumBundle,
      updatedRun,
      {},
      { locationId: "route-201", state: unmodified1 },
    );
    expect(Array.from(afterSaveChange)).toEqual(["route-201"]);
  });

  it("restores persisted draft or custom species on initial load", () => {
    const r1 = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12 });
    const r2 = makeEncounter({ locationId: "route-202", pokemonSlug: "shinx", level: 13 });
    const run = makeRun({ "route-201": r1, "route-202": r2 });

    const draft2 = { ...buildCalcStateFromEncounter(platinumBundle, r2), level: 25 };
    const restoredDraft = resolveInitialCalcPlayer(platinumBundle, run, {
      drafts: { "route-202": draft2 },
      selectedLocId: "route-202",
    });
    expect(restoredDraft.locationId).toBe("route-202");
    expect(restoredDraft.state.level).toBe(25);

    const custom = buildCalcStateFromPokemon(platinumBundle, "garchomp", 50);
    const restoredCustom = resolveInitialCalcPlayer(platinumBundle, run, {
      drafts: {},
      selectedLocId: null,
      customPlayerState: custom,
    });
    expect(restoredCustom.locationId).toBeNull();
    expect(restoredCustom.state.pokemonSlug).toBe("garchomp");
  });

  it("evolves a calc Pokémon in-place while preserving stats, moves, item, nickname, and mapping ability", () => {
    const rec = makeEncounter({
      locationId: "route-201",
      pokemonSlug: "starly",
      nickname: "FLYONLY",
      level: 14,
      ability: "keen-eye",
      nature: "jolly",
      heldItem: "oran-berry",
      moves: ["quick-attack", "wing-attack"],
      ivs: { hp: 20, attack: 31, defense: 15, sp_atk: 5, sp_def: 12, speed: 31 },
      evs: { hp: 0, attack: 100, defense: 0, sp_atk: 0, sp_def: 0, speed: 120 },
    });
    const initial = buildCalcStateFromEncounter(platinumBundle, rec);
    const evolved = evolveCalcPokemonState(platinumBundle, initial, "staravia");

    expect(evolved.pokemonSlug).toBe("staravia");
    expect(evolved.label).toBe("FLYONLY");
    expect(evolved.level).toBe(14);
    expect(evolved.nature).toBe("jolly");
    expect(evolved.heldItem).toBe("oran-berry");
    expect(evolved.moves).toEqual(initial.moves);
    expect(evolved.ivs).toEqual(initial.ivs);
    expect(evolved.evs).toEqual(initial.evs);
    expect(evolved.ability).toBe("intimidate");
    expect(doesCalcStateDifferFromEncounter(platinumBundle, evolved, rec)).toBe(true);

    // Un-nicknamed species updates label to evolved display name and keeps valid shared ability
    const kirlia = { ...buildCalcStateFromPokemon(platinumBundle, "kirlia", 30), ability: "trace" };
    const gardevoir = evolveCalcPokemonState(platinumBundle, kirlia, "gardevoir");
    expect(gardevoir.label).toBe("Gardevoir");
    expect(gardevoir.ability).toBe("trace");

    const gallade = evolveCalcPokemonState(platinumBundle, kirlia, "gallade");
    expect(gallade.label).toBe("Gallade");
    expect(gallade.ability).toBe("steadfast");
  });
});
