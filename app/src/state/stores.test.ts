import { describe, expect, it } from "vitest";
import {
  INITIAL_TAB_STATE,
  decodeTabHash,
  encodeTabHash,
  loadPersistedTabs,
  makeUniqueNewTabId,
  tabReducer,
} from "./tabStore.tsx";
import {
  LEGACY_RUNS_STORAGE_KEY,
  RUNS_RECOVERY_KEY_PREFIX,
  RUNS_STORAGE_KEY,
  createNewRun,
  exportAllRunsToJson,
  exportRunToJson,
  loadPersistedRuns,
  migrateRunState,
  parseImportedRunJson,
  parseImportedRunsJson,
  runReducer,
  runStoreReducer,
  savePersistedRuns,
  type RunStoreInternalState,
} from "./runStore.tsx";
import {
  requestPersistentStorage,
  resetPersistentStorageRequestForTests,
} from "./storage.ts";
import { warmBundleCacheOnFirstVisit } from "../data/loader.ts";
import {
  DEFAULT_SETTINGS,
  LEGACY_SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  THEMES,
  loadPersistedSettings,
  parsePersistedSettings,
  resolveEffectiveTheme,
} from "./settingsStore.tsx";
import {
  BOSSES_TAB,
  CURRENT_RUN_SCHEMA_VERSION,
  ENCOUNTERS_TAB,
  HALL_OF_FAME_TAB,
  ROSTER_TAB,
  makeTabId,
  type EncounterRecord,
  type PersistedRunsV1,
  type RunState,
  type TabDescriptor,
} from "../types/run.ts";

function makeEncounter(
  locationId: string,
  pokemonSlug: string,
  status: EncounterRecord["status"] = "party",
): EncounterRecord {
  return {
    locationId,
    outcome: "caught",
    pokemonSlug,
    nickname: pokemonSlug.toUpperCase(),
    level: 5,
    status,
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
  };
}

const EMPTY_RUNS: PersistedRunsV1 = {
  version: 1,
  activeRunId: null,
  runs: [],
};

describe("runReducer", () => {
  it("creates and selects runs and enforces the 6-Pokémon party limit", () => {
    const run1 = createNewRun("platinum", "Platinum Attempt 1", [
      "first-encounter",
      "dupes-clause",
    ]);
    const run2 = createNewRun("platinum", "Platinum Attempt 2", [
      "first-encounter",
    ]);

    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });
    expect(state.activeRunId).toBe(run1.id);
    expect(state.runs).toHaveLength(1);

    state = runReducer(state, { type: "CREATE_RUN", run: run2 });
    expect(state.activeRunId).toBe(run2.id);
    expect(state.runs).toHaveLength(2);

    state = runReducer(state, { type: "SELECT_RUN", runId: run1.id });
    expect(state.activeRunId).toBe(run1.id);

    // Fill 6 party slots
    const partyPicks = [
      ["__starter__", "chimchar"],
      ["sinnoh-route-201", "starly"],
      ["sinnoh-route-202", "shinx"],
      ["sinnoh-route-203", "abra"],
      ["sinnoh-route-204", "budew"],
      ["oreburgh-gate", "psyduck"],
    ] as const;

    for (const [loc, slug] of partyPicks) {
      state = runReducer(state, {
        type: "UPSERT_ENCOUNTER",
        record: makeEncounter(loc, slug, "party"),
      });
    }

    // 7th caught Pokémon requesting "party" must automatically land in "box"
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("oreburgh-mine", "geodude", "party"),
    });

    const active = state.runs.find((r) => r.id === state.activeRunId)!;
    expect(active.encounters["oreburgh-mine"].status).toBe("box");
    const partyMembers = Object.values(active.encounters).filter(
      (e) => e.outcome === "caught" && e.status === "party",
    );
    expect(partyMembers).toHaveLength(6);
  });

  it("handles marking a Pokémon dead with deathNote, evolving, and deleting active runs", () => {
    const run1 = createNewRun("platinum", "Run One", ["first-encounter"]);
    const run2 = createNewRun("platinum", "Run Two", ["first-encounter"]);

    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });
    state = runReducer(state, { type: "CREATE_RUN", run: run2 });
    state = runReducer(state, { type: "SELECT_RUN", runId: run1.id });

    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("sinnoh-route-201", "starly", "party"),
    });

    state = runReducer(state, {
      type: "EVOLVE_ENCOUNTER",
      locationId: "sinnoh-route-201",
      newPokemonSlug: "staravia",
    });
    expect(
      state.runs.find((r) => r.id === run1.id)!.encounters["sinnoh-route-201"]
        .pokemonSlug,
    ).toBe("staravia");

    state = runReducer(state, {
      type: "SET_POKEMON_STATUS",
      locationId: "sinnoh-route-201",
      status: "dead",
      deathNote: "Crit by Cranidos",
    });
    const updatedEncounter = state.runs.find((r) => r.id === run1.id)!
      .encounters["sinnoh-route-201"];
    expect(updatedEncounter.status).toBe("dead");
    expect(updatedEncounter.deathNote).toBe("Crit by Cranidos");

    // Deleting active run1 falls back to remaining run2
    state = runReducer(state, { type: "DELETE_RUN", runId: run1.id });
    expect(state.runs).toHaveLength(1);
    expect(state.activeRunId).toBe(run2.id);

    // Deleting last remaining run2 sets activeRunId to null
    state = runReducer(state, { type: "DELETE_RUN", runId: run2.id });
    expect(state.runs).toHaveLength(0);
    expect(state.activeRunId).toBeNull();
  });

  it("adds, deduplicates, and removes custom encounter locations", () => {
    const run1 = createNewRun("platinum", "Egg Clause Run", [
      "first-encounter",
      "egg-hatch-clause",
    ]);

    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });
    state = runReducer(state, {
      type: "ADD_CUSTOM_LOCATION",
      location: { id: "jubilife-city", name: "Jubilife City" },
    });
    state = runReducer(state, {
      type: "ADD_CUSTOM_LOCATION",
      location: { id: "custom:hearthome-city-egg", name: "  Hearthome City (Egg)  " },
    });
    // Duplicate id should be ignored
    state = runReducer(state, {
      type: "ADD_CUSTOM_LOCATION",
      location: { id: "jubilife-city", name: "Jubilife City" },
    });

    const afterAdd = state.runs.find((r) => r.id === run1.id)!;
    expect(afterAdd.customLocations).toEqual([
      { id: "jubilife-city", name: "Jubilife City" },
      { id: "custom:hearthome-city-egg", name: "Hearthome City (Egg)" },
    ]);

    // Logging an encounter on the added location works independently
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("jubilife-city", "happiny", "box"),
    });
    expect(
      state.runs.find((r) => r.id === run1.id)!.encounters["jubilife-city"]
        .pokemonSlug,
    ).toBe("happiny");

    // Removing the unlogged custom location leaves Jubilife City intact
    state = runReducer(state, {
      type: "REMOVE_CUSTOM_LOCATION",
      locationId: "custom:hearthome-city-egg",
    });
    expect(state.runs.find((r) => r.id === run1.id)!.customLocations).toEqual([
      { id: "jubilife-city", name: "Jubilife City" },
    ]);
  });

  it("swaps a boxed Pokémon into a full 6-member party atomically", () => {
    const run1 = createNewRun("platinum", "Swap Test", ["first-encounter"]);
    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });

    const partyPicks = [
      ["loc-1", "p1"],
      ["loc-2", "p2"],
      ["loc-3", "p3"],
      ["loc-4", "p4"],
      ["loc-5", "p5"],
      ["loc-6", "p6"],
    ] as const;

    for (const [loc, slug] of partyPicks) {
      state = runReducer(state, {
        type: "UPSERT_ENCOUNTER",
        record: makeEncounter(loc, slug, "party"),
      });
    }

    // Add a boxed Pokémon
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-box", "incoming-mon", "box"),
    });

    // Swap boxed incoming-mon into party, replacing p1
    state = runReducer(state, {
      type: "SWAP_PARTY_MEMBER",
      incomingLocationId: "loc-box",
      outgoingLocationId: "loc-1",
    });

    const active = state.runs.find((r) => r.id === state.activeRunId)!;
    expect(active.encounters["loc-box"].status).toBe("party");
    expect(active.encounters["loc-1"].status).toBe("box");
    expect(active.partyOrder?.[0]).toBe("loc-box");
  });

  it("reorders party members without removing or boxing them", () => {
    const run1 = createNewRun("platinum", "Reorder Test", ["first-encounter"]);
    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });

    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-1", "chimchar", "party"),
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-2", "starly", "party"),
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-3", "shinx", "party"),
    });

    // Drag loc-3 (index 2) to slot 0
    state = runReducer(state, {
      type: "REORDER_PARTY",
      locationId: "loc-3",
      toIndex: 0,
    });

    let active = state.runs.find((r) => r.id === state.activeRunId)!;
    expect(active.partyOrder).toEqual(["loc-3", "loc-1", "loc-2"]);
    expect(active.encounters["loc-1"].status).toBe("party");
    expect(active.encounters["loc-2"].status).toBe("party");
    expect(active.encounters["loc-3"].status).toBe("party");

    // Drag loc-3 (index 0) to slot 1
    state = runReducer(state, {
      type: "REORDER_PARTY",
      locationId: "loc-3",
      toIndex: 1,
    });
    active = state.runs.find((r) => r.id === state.activeRunId)!;
    expect(active.partyOrder).toEqual(["loc-1", "loc-3", "loc-2"]);
  });

  it("enforces RENAME_RUN trimming/non-empty guard, SWAP_PARTY_MEMBER status/outcome guards, REMOVE_CUSTOM_LOCATION encounter cleanup, and EVOLVE_ENCOUNTER ability validation", () => {
    const run1 = createNewRun("platinum", "Original Name", ["first-encounter"]);
    let state = runReducer(EMPTY_RUNS, { type: "CREATE_RUN", run: run1 });

    // Empty/whitespace rename leaves state unchanged; valid rename trims whitespace
    const unchanged = runReducer(state, {
      type: "RENAME_RUN",
      runId: run1.id,
      name: "   ",
    });
    expect(unchanged).toBe(state);

    state = runReducer(state, {
      type: "RENAME_RUN",
      runId: run1.id,
      name: "  Trimmed Name  ",
    });
    expect(state.runs[0].name).toBe("Trimmed Name");

    // SWAP_PARTY_MEMBER rejects invalid outcomes/statuses
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-party", "starly", "party"),
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-dead", "shinx", "dead"),
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: { ...makeEncounter("loc-missed", "abra", "box"), outcome: "missed" },
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-box", "bidoof", "box"),
    });

    expect(
      runReducer(state, {
        type: "SWAP_PARTY_MEMBER",
        incomingLocationId: "loc-dead",
        outgoingLocationId: "loc-party",
      }),
    ).toBe(state);
    expect(
      runReducer(state, {
        type: "SWAP_PARTY_MEMBER",
        incomingLocationId: "loc-missed",
        outgoingLocationId: "loc-party",
      }),
    ).toBe(state);
    expect(
      runReducer(state, {
        type: "SWAP_PARTY_MEMBER",
        incomingLocationId: "loc-box",
        outgoingLocationId: "loc-dead",
      }),
    ).toBe(state);

    // REMOVE_CUSTOM_LOCATION removes associated encounter and cleans partyOrder
    state = runReducer(state, {
      type: "ADD_CUSTOM_LOCATION",
      location: { id: "custom:egg-1", name: "Egg 1" },
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("custom:egg-1", "togepi", "party"),
    });
    expect(state.runs[0].partyOrder).toContain("custom:egg-1");

    state = runReducer(state, {
      type: "REMOVE_CUSTOM_LOCATION",
      locationId: "custom:egg-1",
    });
    expect(state.runs[0].customLocations).toEqual([]);
    expect(state.runs[0].encounters["custom:egg-1"]).toBeUndefined();
    expect(state.runs[0].partyOrder).not.toContain("custom:egg-1");

    // EVOLVE_ENCOUNTER preserves ability unless validAbilities excludes it
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: { ...makeEncounter("loc-evo", "eevee", "party"), ability: "run-away" },
    });
    state = runReducer(state, {
      type: "EVOLVE_ENCOUNTER",
      locationId: "loc-evo",
      newPokemonSlug: "vaporeon",
      validAbilities: ["water-absorb", "hydration"],
    });
    expect(state.runs[0].encounters["loc-evo"].pokemonSlug).toBe("vaporeon");
    expect(state.runs[0].encounters["loc-evo"].ability).toBeNull();
  });
});

describe("exportRunToJson and parseImportedRunJson", () => {
  it("round-trips a populated RunState in canonical lockelab-runs-v1 format preserving run id", () => {
    const baseRun = createNewRun("platinum", "Exported Run", [
      "first-encounter",
      "level-caps",
    ]);
    baseRun.encounters["sinnoh-route-201"] = makeEncounter(
      "sinnoh-route-201",
      "starly",
      "party",
    );
    baseRun.beatenTrainers["leader-roark"] = {
      beaten: true,
      notes: "Clean sweep",
    };
    baseRun.customLocations = [
      { id: "jubilife-city", name: "Jubilife City" },
      { id: "custom:solaceon-egg", name: "Solaceon Town (Egg)" },
    ];

    const json = exportRunToJson(baseRun);
    const envelope = JSON.parse(json) as { format: string; activeRunId: string; runs: Array<{ id: string }> };
    expect(envelope.format).toBe("lockelab-runs-v1");
    expect(envelope.activeRunId).toBe(baseRun.id);
    expect(envelope.runs).toHaveLength(1);
    const parsed = parseImportedRunJson(json);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.run.id).toBe(baseRun.id);
    expect(parsed.run.name).toBe(baseRun.name);
    expect(parsed.run.gameId).toBe(baseRun.gameId);
    expect(parsed.run.rules).toEqual(baseRun.rules);
    expect(parsed.run.encounters).toEqual(baseRun.encounters);
    expect(parsed.run.beatenTrainers).toEqual(baseRun.beatenTrainers);
    expect(parsed.run.customLocations).toEqual(baseRun.customLocations);
  });

  it("upserts matching run IDs on bulk restore while assigning fresh IDs to intra-bundle diverged duplicates", () => {
    const run1 = createNewRun("platinum", "Run 1", ["first-encounter"]);
    const run2 = createNewRun("emerald", "Run 2", ["first-encounter"]);
    const json = exportAllRunsToJson({
      version: 1,
      activeRunId: run2.id,
      runs: [
        { ...run1, name: "Run 1 Restored" },
        run2,
        { ...run2, name: "Run 2 Offline Diverged" },
      ],
    });
    const imported = parseImportedRunsJson(json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.runs).toHaveLength(3);
    expect(imported.runs[0].id).toBe(run1.id);
    expect(imported.runs[1].id).toBe(run2.id);
    expect(imported.runs[2].id).not.toBe(run2.id);

    const existingState: PersistedRunsV1 = {
      version: 1,
      activeRunId: run1.id,
      runs: [run1, run2],
    };
    const mergedState = runReducer(existingState, {
      type: "IMPORT_RUNS",
      runs: imported.runs,
      activeRunIndex: imported.activeRunIndex,
    });
    expect(mergedState.runs).toHaveLength(3);
    expect(mergedState.runs.map((r) => r.name)).toEqual([
      "Run 1 Restored",
      "Run 2",
      "Run 2 Offline Diverged",
    ]);
  });

  it("restores legacy lockelab-raw-storage-v1 backups and descriptively rejects legacy summary exports", () => {
    const savedRun = createNewRun("platinum", "Crash Recovery Run", ["level-caps"]);
    const legacyCrashBackup = JSON.stringify({
      format: "lockelab-raw-storage-v1",
      exportedAt: "2026-12-01T00:00:00.000Z",
      entries: {
        "lockelab:runs:v1": JSON.stringify({
          version: 1,
          activeRunId: savedRun.id,
          runs: [savedRun],
        }),
      },
    });
    const restored = parseImportedRunsJson(legacyCrashBackup);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.runs).toHaveLength(1);
      expect(restored.runs[0].id).toBe(savedRun.id);
      expect(restored.runs[0].name).toBe("Crash Recovery Run");
    }

    const legacySummary = parseImportedRunsJson(
      JSON.stringify({ schema: "lockelab-run-summary/v1", outcome: "champion" }),
    );
    expect(legacySummary.ok).toBe(false);
    if (!legacySummary.ok) {
      expect(legacySummary.error).toContain("legacy summary export");
    }
  });

  it("requests navigator.storage.persist() idempotently and warms SW bundle cache on first uncontrolled visit", async () => {
    resetPersistentStorageRequestForTests();
    let persistCalls = 0;
    const prevNav = globalThis.navigator;
    const prevCaches = (globalThis as { caches?: unknown }).caches;
    const putCalls: Array<{ url: string; body: string }> = [];
    try {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          storage: {
            persist: async () => {
              persistCalls += 1;
              return true;
            },
          },
          serviceWorker: {
            controller: null,
            ready: Promise.resolve({}),
          },
        },
      });
      Object.defineProperty(globalThis, "caches", {
        configurable: true,
        value: {
          open: async (name: string) => {
            expect(name).toBe("lockelab-game-bundles");
            return {
              put: async (url: string, res: Response) => {
                putCalls.push({ url, body: await res.text() });
              },
            };
          },
        },
      });

      requestPersistentStorage();
      requestPersistentStorage();
      expect(persistCalls).toBe(1);

      const response = new Response('{"games":[]}', { status: 200 });
      warmBundleCacheOnFirstVisit("/games/index.json", response);
      await new Promise((r) => setTimeout(r, 10));
      expect(putCalls).toEqual([{ url: "/games/index.json", body: '{"games":[]}' }]);
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
      Object.defineProperty(globalThis, "caches", { configurable: true, value: prevCaches });
      resetPersistentStorageRequestForTests();
    }
  });

  it("rejects malformed JSON or missing required fields", () => {
    const badSyntax = parseImportedRunJson("{not valid json");
    expect(badSyntax.ok).toBe(false);
    if (!badSyntax.ok) {
      expect(badSyntax.error.length).toBeGreaterThan(0);
    }

    const missingFields = parseImportedRunJson(
      JSON.stringify({
        format: "lockelab-run-v1",
        run: {
          name: "Missing gameId",
          rules: [],
          encounters: {},
          beatenTrainers: {},
        },
      }),
    );
    expect(missingFields.ok).toBe(false);
    if (!missingFields.ok) {
      expect(missingFields.error).toContain("gameId");
    }
  });

  it("normalizes partyOrder and enforces MAX_PARTY_SIZE (6) on corrupted/hand-edited imports", () => {
    const rawRun = {
      format: "lockelab-run-v1",
      run: {
        name: "Hand Edited Run",
        gameId: "platinum",
        rules: ["first-encounter"],
        encounters: {
          "loc-1": makeEncounter("loc-1", "chimchar", "party"),
          "loc-2": makeEncounter("loc-2", "starly", "party"),
          "loc-3": makeEncounter("loc-3", "shinx", "party"),
          "loc-4": makeEncounter("loc-4", "abra", "party"),
          "loc-5": makeEncounter("loc-5", "budew", "party"),
          "loc-6": makeEncounter("loc-6", "psyduck", "party"),
          "loc-7": makeEncounter("loc-7", "geodude", "party"),
          "loc-8": makeEncounter("loc-8", "ponyta", "party"),
          "loc-box": makeEncounter("loc-box", "bidoof", "box"),
        },
        partyOrder: ["missing-loc", "loc-2", "loc-box", "loc-2", "loc-1"],
        beatenTrainers: {},
      },
    };

    const parsed = parseImportedRunJson(JSON.stringify(rawRun));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const partyMembers = Object.entries(parsed.run.encounters).filter(
      ([, rec]) => rec.outcome === "caught" && rec.status === "party",
    );
    expect(partyMembers).toHaveLength(6);
    expect(parsed.run.partyOrder).toEqual([
      "loc-2",
      "loc-1",
      "loc-3",
      "loc-4",
      "loc-5",
      "loc-6",
    ]);
    expect(parsed.run.encounters["loc-7"].status).toBe("box");
    expect(parsed.run.encounters["loc-8"].status).toBe("box");
  });

  it("serializes all runs via exportAllRunsToJson", () => {
    const run1 = createNewRun("platinum", "Run 1", ["first-encounter"]);
    const run2 = createNewRun("emerald", "Run 2", ["first-encounter"]);
    const json = exportAllRunsToJson({
      version: 1,
      activeRunId: run2.id,
      runs: [run1, run2],
    });
    const parsed = JSON.parse(json) as {
      format: string;
      activeRunId: string;
      runs: Array<{ id: string }>;
    };
    expect(parsed.format).toBe("lockelab-runs-v1");
    expect(parsed.activeRunId).toBe(run2.id);
    expect(parsed.runs.map((r) => r.id)).toEqual([run1.id, run2.id]);

    const imported = parseImportedRunsJson(json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.runs).toHaveLength(2);
    expect(imported.runs.map((r) => r.name)).toEqual(["Run 1", "Run 2"]);
    expect(imported.activeRunIndex).toBe(1);

    const nextState = runReducer(
      { version: 1, activeRunId: null, runs: [] },
      { type: "IMPORT_RUNS", runs: imported.runs, activeRunIndex: imported.activeRunIndex },
    );
    expect(nextState.runs).toHaveLength(2);
    expect(nextState.activeRunId).toBe(imported.runs[1].id);
  });

  it("imports legacy catchem-run-v1 JSON backups cleanly", () => {
    const baseRun = createNewRun("emerald", "Legacy Run", ["first-encounter"]);
    baseRun.encounters["hoenn-route-101"] = makeEncounter(
      "hoenn-route-101",
      "poochyena",
      "party",
    );

    const legacyJson = JSON.stringify({
      format: "catchem-run-v1",
      run: baseRun,
    });
    const parsed = parseImportedRunJson(legacyJson);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.run.id).toBe(baseRun.id);
    expect(parsed.run.name).toBe("Legacy Run");
    expect(parsed.run.gameId).toBe("emerald");
    expect(parsed.run.encounters).toEqual(baseRun.encounters);
  });
});

describe("runStoreReducer undo support", () => {
  it("captures and restores snapshots for deleteRun, deleteEncounter, and overwriting caught encounters", () => {
    const run1 = createNewRun("platinum", "Run One", ["first-encounter"]);
    const run2 = createNewRun("emerald", "Run Two", ["first-encounter"]);
    let store: RunStoreInternalState = {
      persisted: EMPTY_RUNS,
      undoSnapshot: null,
    };

    store = runStoreReducer(store, { type: "CREATE_RUN", run: run1 });
    store = runStoreReducer(store, { type: "CREATE_RUN", run: run2 });
    store = runStoreReducer(store, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-1", "treecko", "party"),
    });
    expect(store.undoSnapshot).toBeNull();

    // Non-destructive build update (same species/outcome/caughtAt) does not create undo snapshot
    store = runStoreReducer(store, {
      type: "UPSERT_ENCOUNTER",
      record: { ...makeEncounter("loc-1", "treecko", "party"), level: 16 },
    });
    expect(store.undoSnapshot).toBeNull();

    // Overwriting an existing caught encounter captures undo snapshot
    store = runStoreReducer(store, {
      type: "UPSERT_ENCOUNTER",
      record: makeEncounter("loc-1", "poochyena", "party"),
    });
    expect(store.undoSnapshot?.label).toContain("TREECKO");
    expect(store.persisted.runs[1].encounters["loc-1"].pokemonSlug).toBe(
      "poochyena",
    );

    store = runStoreReducer(store, { type: "UNDO" });
    expect(store.undoSnapshot).toBeNull();
    expect(store.persisted.runs[1].encounters["loc-1"].pokemonSlug).toBe(
      "treecko",
    );
    expect(store.persisted.runs[1].encounters["loc-1"].level).toBe(16);

    // Deleting an encounter captures undo snapshot and restores cleanly
    store = runStoreReducer(store, {
      type: "DELETE_ENCOUNTER",
      locationId: "loc-1",
    });
    expect(store.undoSnapshot?.label).toContain("TREECKO");
    expect(store.persisted.runs[1].encounters["loc-1"]).toBeUndefined();

    store = runStoreReducer(store, { type: "UNDO" });
    expect(store.persisted.runs[1].encounters["loc-1"].pokemonSlug).toBe(
      "treecko",
    );

    // Deleting a run captures undo snapshot, restores on UNDO, and clears on CLEAR_UNDO
    store = runStoreReducer(store, { type: "DELETE_RUN", runId: run2.id });
    expect(store.undoSnapshot?.label).toContain("Run Two");
    expect(store.persisted.runs).toHaveLength(1);
    expect(store.persisted.activeRunId).toBe(run1.id);

    store = runStoreReducer(store, { type: "UNDO" });
    expect(store.persisted.runs).toHaveLength(2);
    expect(store.persisted.activeRunId).toBe(run2.id);

    store = runStoreReducer(store, { type: "DELETE_RUN", runId: run2.id });
    expect(store.undoSnapshot).not.toBeNull();
    store = runStoreReducer(store, { type: "CLEAR_UNDO" });
    expect(store.undoSnapshot).toBeNull();
  });
});

describe("encodeTabHash / decodeTabHash and tabReducer", () => {
  it("round-trips run and entity tab hashes", () => {
    const runHash = encodeTabHash("platinum", ENCOUNTERS_TAB);
    expect(runHash).toBe("#/platinum/run");
    expect(decodeTabHash(runHash)).toEqual({
      gameId: "platinum",
      kind: "run",
      slug: "",
    });

    const bossesHash = encodeTabHash("platinum", BOSSES_TAB);
    expect(bossesHash).toBe("#/platinum/bosses");
    expect(decodeTabHash(bossesHash)).toEqual({
      gameId: "platinum",
      kind: "bosses",
      slug: "",
    });

    const rosterHash = encodeTabHash("platinum", ROSTER_TAB);
    expect(rosterHash).toBe("#/platinum/roster");
    expect(decodeTabHash(rosterHash)).toEqual({
      gameId: "platinum",
      kind: "roster",
      slug: "",
    });

    const giratinaTab: TabDescriptor = {
      id: makeTabId("pokemon", "giratina-origin"),
      kind: "pokemon",
      slug: "giratina-origin",
      label: "Giratina (Origin)",
    };
    const giratinaHash = encodeTabHash("platinum", giratinaTab);
    expect(giratinaHash).toBe("#/platinum/pokemon/giratina-origin");
    expect(decodeTabHash(giratinaHash)).toEqual({
      gameId: "platinum",
      kind: "pokemon",
      slug: "giratina-origin",
    });
  });

  it("prevents closing the run and roster tabs, activates adjacent tab on close, and deduplicates OPEN_TAB", () => {
    const starlyTab: TabDescriptor = {
      id: makeTabId("pokemon", "starly"),
      kind: "pokemon",
      slug: "starly",
      label: "Starly",
    };
    const roarkTab: TabDescriptor = {
      id: makeTabId("trainer", "leader-roark"),
      kind: "trainer",
      slug: "leader-roark",
      label: "Roark",
    };

    let state = tabReducer(INITIAL_TAB_STATE, {
      type: "OPEN_TAB",
      tab: starlyTab,
    });
    state = tabReducer(state, { type: "OPEN_TAB", tab: roarkTab });
    expect(state.tabs).toHaveLength(5); // [ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB, starlyTab, roarkTab]
    expect(state.activeTabId).toBe(roarkTab.id);

    // OPEN_TAB on an already-open tab activates it without duplicating
    state = tabReducer(state, { type: "OPEN_TAB", tab: starlyTab });
    expect(state.tabs).toHaveLength(5);
    expect(state.activeTabId).toBe(starlyTab.id);

    // CLOSE_TAB never closes "run", "bosses", or "roster"
    const afterCloseRun = tabReducer(state, {
      type: "CLOSE_TAB",
      tabId: ENCOUNTERS_TAB.id,
    });
    expect(afterCloseRun).toBe(state);
    expect(afterCloseRun.tabs.some((t) => t.id === ENCOUNTERS_TAB.id)).toBe(true);

    const afterCloseBosses = tabReducer(state, {
      type: "CLOSE_TAB",
      tabId: BOSSES_TAB.id,
    });
    expect(afterCloseBosses).toBe(state);
    expect(afterCloseBosses.tabs.some((t) => t.id === BOSSES_TAB.id)).toBe(true);

    const afterCloseRoster = tabReducer(state, {
      type: "CLOSE_TAB",
      tabId: ROSTER_TAB.id,
    });
    expect(afterCloseRoster).toBe(state);
    expect(afterCloseRoster.tabs.some((t) => t.id === ROSTER_TAB.id)).toBe(true);

    // Closing the first closable tab activates the next closable tab (not Roster)
    state = tabReducer(state, { type: "ACTIVATE_TAB", tabId: starlyTab.id });
    state = tabReducer(state, { type: "CLOSE_TAB", tabId: starlyTab.id });
    expect(state.tabs).toHaveLength(4);
    expect(state.activeTabId).toBe(roarkTab.id);

    // Re-open starlyTab (now after roarkTab), activate it, then close -> activates previous closable tab (roarkTab)
    state = tabReducer(state, { type: "OPEN_TAB", tab: starlyTab });
    state = tabReducer(state, { type: "CLOSE_TAB", tabId: starlyTab.id });
    expect(state.tabs).toHaveLength(4);
    expect(state.activeTabId).toBe(roarkTab.id);

    // Closing the last remaining closable tab falls back to Encounters (not Roster)
    state = tabReducer(state, { type: "CLOSE_TAB", tabId: roarkTab.id });
    expect(state.tabs).toHaveLength(3);
    expect(state.activeTabId).toBe(ENCOUNTERS_TAB.id);
  });

  it("replaces active non-Run/Roster tab in place when replaceActive is true, but preserves pinned Run and Roster tabs", () => {
    const starlyTab: TabDescriptor = {
      id: makeTabId("pokemon", "starly"),
      kind: "pokemon",
      slug: "starly",
      label: "Starly",
    };
    const roarkTab: TabDescriptor = {
      id: makeTabId("trainer", "leader-roark"),
      kind: "trainer",
      slug: "leader-roark",
      label: "Roark",
    };
    const scizorTab: TabDescriptor = {
      id: makeTabId("pokemon", "scizor"),
      kind: "pokemon",
      slug: "scizor",
      label: "Scizor",
    };

    // From pinned Roster tab, replaceActive still opens a new tab instead of overwriting Roster
    let state = tabReducer(INITIAL_TAB_STATE, {
      type: "ACTIVATE_TAB",
      tabId: ROSTER_TAB.id,
    });
    state = tabReducer(state, {
      type: "OPEN_TAB",
      tab: starlyTab,
      replaceActive: true,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      starlyTab.id,
    ]);
    expect(state.activeTabId).toBe(starlyTab.id);

    // From non-Run tab (Starly), replaceActive switches that tab in place to Roark
    state = tabReducer(state, {
      type: "OPEN_TAB",
      tab: roarkTab,
      replaceActive: true,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      roarkTab.id,
    ]);
    expect(state.activeTabId).toBe(roarkTab.id);

    // Explicit new tab (replaceActive: false) appends a separate tab
    state = tabReducer(state, {
      type: "OPEN_TAB",
      tab: scizorTab,
      replaceActive: false,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      roarkTab.id,
      scizorTab.id,
    ]);
    expect(state.activeTabId).toBe(scizorTab.id);

    // Clicking an already-open tab with replaceActive activates it without deleting the current tab
    state = tabReducer(state, {
      type: "OPEN_TAB",
      tab: roarkTab,
      replaceActive: true,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      roarkTab.id,
      scizorTab.id,
    ]);
    expect(state.activeTabId).toBe(roarkTab.id);
  });

  it("supports multiple open New Tabs and cleans up an empty New Tab when selecting an already-open tab", () => {
    const newTab1: TabDescriptor = {
      id: makeUniqueNewTabId(INITIAL_TAB_STATE.tabs),
      kind: "new",
      slug: "",
      label: "New tab",
    };
    expect(newTab1.id).toBe("new");

    let state = tabReducer(INITIAL_TAB_STATE, { type: "OPEN_TAB", tab: newTab1, replaceActive: false });
    const newTab2: TabDescriptor = {
      id: makeUniqueNewTabId(state.tabs),
      kind: "new",
      slug: "",
      label: "New tab",
    };
    expect(newTab2.id).toBe("new:2");
    expect(encodeTabHash("platinum", newTab2)).toBe("#/platinum/new");

    state = tabReducer(state, { type: "OPEN_TAB", tab: newTab2, replaceActive: false });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      "new",
      "new:2",
    ]);
    expect(state.activeTabId).toBe("new:2");

    // Selecting a new destination inside new:2 replaces only new:2 in place
    const starlyTab: TabDescriptor = { id: makeTabId("pokemon", "starly"), kind: "pokemon", slug: "starly", label: "Starly" };
    state = tabReducer(state, { type: "OPEN_TAB", tab: starlyTab, replaceActive: true });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      "new",
      starlyTab.id,
    ]);
    expect(state.activeTabId).toBe(starlyTab.id);

    // Selecting an already-open destination from an empty New Tab focuses it and closes the empty New Tab
    state = tabReducer(state, { type: "ACTIVATE_TAB", tabId: "new" });
    state = tabReducer(state, { type: "OPEN_TAB", tab: starlyTab, replaceActive: true });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      starlyTab.id,
    ]);
    expect(state.activeTabId).toBe(starlyTab.id);
  });

  it("closes all or other closable tabs atomically via CLOSE_CLOSABLE_TABS while keeping pinned tabs", () => {
    const starlyTab: TabDescriptor = { id: makeTabId("pokemon", "starly"), kind: "pokemon", slug: "starly", label: "Starly" };
    const roarkTab: TabDescriptor = { id: makeTabId("trainer", "leader-roark"), kind: "trainer", slug: "leader-roark", label: "Roark" };
    const newTab: TabDescriptor = { id: "new", kind: "new", slug: "", label: "New tab" };

    let state = tabReducer(INITIAL_TAB_STATE, { type: "OPEN_TAB", tab: starlyTab, replaceActive: false });
    state = tabReducer(state, { type: "OPEN_TAB", tab: roarkTab, replaceActive: false });
    state = tabReducer(state, { type: "OPEN_TAB", tab: newTab, replaceActive: false });

    // Close other tabs keeping roarkTab active
    const keepRoark = tabReducer(state, { type: "CLOSE_CLOSABLE_TABS", keepTabId: roarkTab.id });
    expect(keepRoark.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      roarkTab.id,
    ]);
    expect(keepRoark.activeTabId).toBe(roarkTab.id);

    // Close all closable tabs when a closable tab is active -> falls back to Encounters
    const clearAllFromClosable = tabReducer(state, { type: "CLOSE_CLOSABLE_TABS" });
    expect(clearAllFromClosable.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
    ]);
    expect(clearAllFromClosable.activeTabId).toBe(ENCOUNTERS_TAB.id);

    // Close all closable tabs when a pinned tab (Bosses) is active -> stays on Bosses
    const onBosses = tabReducer(state, { type: "ACTIVATE_TAB", tabId: BOSSES_TAB.id });
    const clearAllFromBosses = tabReducer(onBosses, { type: "CLOSE_CLOSABLE_TABS" });
    expect(clearAllFromBosses.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
    ]);
    expect(clearAllFromBosses.activeTabId).toBe(BOSSES_TAB.id);
  });

  it("pins the Hall of Fame tab next to Roster only when Champion is defeated", () => {
    const starlyTab: TabDescriptor = {
      id: makeTabId("pokemon", "starly"),
      kind: "pokemon",
      slug: "starly",
      label: "Starly",
    };
    const roarkTab: TabDescriptor = {
      id: makeTabId("trainer", "leader-roark"),
      kind: "trainer",
      slug: "leader-roark",
      label: "Roark",
    };

    // Start with Encounters, Bosses, Roster, and Starly open (Champion not yet defeated)
    let state = tabReducer(INITIAL_TAB_STATE, {
      type: "OPEN_TAB",
      tab: starlyTab,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      starlyTab.id,
    ]);

    // Defeating Champion pins Hall of Fame immediately after Roster while keeping active tab
    state = tabReducer(state, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame: true,
    });
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      HALL_OF_FAME_TAB.id,
      starlyTab.id,
    ]);
    expect(state.activeTabId).toBe(starlyTab.id);

    // Hall of Fame cannot be closed while pinned
    const afterCloseHof = tabReducer(
      state,
      { type: "CLOSE_TAB", tabId: HALL_OF_FAME_TAB.id },
      { pinHallOfFame: true },
    );
    expect(afterCloseHof).toBe(state);

    // Navigating from Hall of Fame with replaceActive preserves Hall of Fame and opens a new tab
    state = tabReducer(
      state,
      { type: "ACTIVATE_TAB", tabId: HALL_OF_FAME_TAB.id },
      { pinHallOfFame: true },
    );
    state = tabReducer(
      state,
      { type: "OPEN_TAB", tab: roarkTab, replaceActive: true },
      { pinHallOfFame: true },
    );
    expect(state.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      HALL_OF_FAME_TAB.id,
      starlyTab.id,
      roarkTab.id,
    ]);
    expect(state.activeTabId).toBe(roarkTab.id);

    // Restoring persisted tabs that lacked Hall of Fame re-inserts it right after Roster
    const restored = tabReducer(
      INITIAL_TAB_STATE,
      {
        type: "RESTORE_STATE",
        state: {
          tabs: [ENCOUNTERS_TAB, ROSTER_TAB, starlyTab],
          activeTabId: starlyTab.id,
        },
      },
      { pinHallOfFame: true },
    );
    expect(restored.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      HALL_OF_FAME_TAB.id,
      starlyTab.id,
    ]);
    expect(restored.activeTabId).toBe(starlyTab.id);

    // Unpinning (e.g. Champion unchecked) removes Hall of Fame and falls back to Run if active
    const activeHof = tabReducer(
      state,
      { type: "ACTIVATE_TAB", tabId: HALL_OF_FAME_TAB.id },
      { pinHallOfFame: true },
    );
    const unpinned = tabReducer(activeHof, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame: false,
    });
    expect(unpinned.tabs.map((t) => t.id)).toEqual([
      ENCOUNTERS_TAB.id,
      BOSSES_TAB.id,
      ROSTER_TAB.id,
      starlyTab.id,
      roarkTab.id,
    ]);
    expect(unpinned.activeTabId).toBe(ENCOUNTERS_TAB.id);
  });
});

describe("settingsStore helpers", () => {
  it("exposes all 4 light themes and 8 dark themes", () => {
    const light = THEMES.filter((t) => t.mode === "light");
    const dark = THEMES.filter((t) => t.mode === "dark");
    expect(light).toHaveLength(4);
    expect(dark).toHaveLength(8);
  });

  it("parses valid settings and falls back safely on invalid persisted values", () => {
    expect(parsePersistedSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parsePersistedSettings("{not json")).toEqual(DEFAULT_SETTINGS);
    expect(
      parsePersistedSettings(
        JSON.stringify({
          version: 1,
          theme: "gengar",
          accent: "emerald",
          density: "compact",
          followSystem: true,
          showLeagueBosses: true,
          showStoryBattles: true,
          promptBossVictoryTeam: false,
          mobileSwipeTabs: false,
          calcRollLedgerStyle: "distribution",
        }),
      ),
    ).toEqual({
      version: 1,
      theme: "gengar",
      accent: "emerald",
      density: "compact",
      followSystem: true,
      showLeagueBosses: true,
      showStoryBattles: true,
      promptBossVictoryTeam: false,
      mobileSwipeTabs: false,
      calcRollLedgerStyle: "distribution",
    });

    expect(
      parsePersistedSettings(
        JSON.stringify({
          theme: "unknown-theme",
          accent: "neon",
          density: "ultra",
          followSystem: false,
          calcRollLedgerStyle: "unknown-style",
        }),
      ),
    ).toEqual(DEFAULT_SETTINGS);
  });

  it("resolves effective theme based on followSystem and OS preference", () => {
    expect(
      resolveEffectiveTheme(
        { ...DEFAULT_SETTINGS, theme: "gengar", followSystem: false },
        false,
      ),
    ).toBe("gengar");

    expect(
      resolveEffectiveTheme(
        { ...DEFAULT_SETTINGS, theme: "classic", followSystem: true },
        true,
      ),
    ).toBe("midnight");

    expect(
      resolveEffectiveTheme(
        { ...DEFAULT_SETTINGS, theme: "oled", followSystem: true },
        false,
      ),
    ).toBe("classic");

    expect(
      resolveEffectiveTheme(
        { ...DEFAULT_SETTINGS, theme: "viridian", followSystem: true },
        true,
      ),
    ).toBe("viridian");
  });
});

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

function withMockLocalStorage(fn: (storage: Storage) => void): void {
  const storage = createMemoryStorage();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  try {
    fn(storage);
  } finally {
    if (original) {
      Object.defineProperty(globalThis, "localStorage", original);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
}

describe("legacy localStorage migration", () => {
  it("migrates legacy catchem:runs:v1 and catchem:tabs:v1:* keys to lockelab:* on load", () => {
    withMockLocalStorage((storage) => {
      const legacyRun = createNewRun("platinum", "Migrated Run", [
        "first-encounter",
      ]);
      const legacyRunsPayload: PersistedRunsV1 = {
        version: 1,
        activeRunId: legacyRun.id,
        runs: [legacyRun],
      };
      storage.setItem(
        LEGACY_RUNS_STORAGE_KEY,
        JSON.stringify(legacyRunsPayload),
      );

      const loadedRuns = loadPersistedRuns();
      expect(loadedRuns.activeRunId).toBe(legacyRun.id);
      expect(loadedRuns.runs).toHaveLength(1);
      expect(loadedRuns.runs[0].name).toBe("Migrated Run");
      expect(storage.getItem(RUNS_STORAGE_KEY)).not.toBeNull();
      expect(storage.getItem(LEGACY_RUNS_STORAGE_KEY)).toBeNull();

      const legacyTab: TabDescriptor = {
        id: makeTabId("pokemon", "starly"),
        kind: "pokemon",
        slug: "starly",
        label: "Starly",
      };
      storage.setItem(
        `catchem:tabs:v1:${legacyRun.id}`,
        JSON.stringify({
          tabs: [ENCOUNTERS_TAB, ROSTER_TAB, legacyTab],
          activeTabId: legacyTab.id,
        }),
      );

      const loadedTabs = loadPersistedTabs(legacyRun.id);
      expect(loadedTabs?.activeTabId).toBe(legacyTab.id);
      expect(storage.getItem(`lockelab:tabs:v1:${legacyRun.id}`)).not.toBeNull();
      expect(storage.getItem(`catchem:tabs:v1:${legacyRun.id}`)).toBeNull();
    });
  });

  it("migrates legacy catchem:settings:v1 to lockelab:settings:v1 on load", () => {
    withMockLocalStorage((storage) => {
      storage.setItem(
        LEGACY_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          theme: "gengar",
          accent: "violet",
          density: "compact",
          runLayout: "stacked",
          followSystem: false,
          showLeagueBosses: true,
          showStoryBattles: true,
          promptBossVictoryTeam: false,
        }),
      );

      const loaded = loadPersistedSettings();
      expect(loaded.theme).toBe("gengar");
      expect(loaded.accent).toBe("violet");
      expect(loaded.density).toBe("compact");
      expect(loaded.showLeagueBosses).toBe(true);
      expect(loaded.promptBossVictoryTeam).toBe(false);
      expect(storage.getItem(SETTINGS_STORAGE_KEY)).not.toBeNull();
      expect(storage.getItem(LEGACY_SETTINGS_STORAGE_KEY)).toBeNull();
    });
  });
});

describe("bughunt regressions: untrusted ids, recovery, and cross-tab sync", () => {
  const importWith = (mutate: (run: Record<string, unknown>) => void) => {
    const run = createNewRun("platinum", "Crafted", ["first-encounter"]) as unknown as Record<string, unknown>;
    run.encounters = { "sinnoh-route-201": makeEncounter("sinnoh-route-201", "starly", "party") };
    mutate(run);
    return parseImportedRunJson(JSON.stringify({ format: "lockelab-run-v1", run }));
  };

  it("rejects imported runs whose ids/slugs resolve to Object.prototype members (crash RunView/lookups)", () => {
    expect(importWith(() => {}).ok).toBe(true);
    expect(importWith((r) => { r.customLocations = [{ id: "constructor", name: "Boom" }]; }).ok).toBe(false);
    expect(importWith((r) => { r.encounters = { "route-1": makeEncounter("route-1", "constructor", "box") }; }).ok).toBe(false);
    expect(importWith((r) => { r.encounters = { "route-1": { ...makeEncounter("route-1", "starly"), moves: ["tackle", "toString"] } }; }).ok).toBe(false);
    expect(importWith((r) => { r.encounters = { "route-1": { ...makeEncounter("route-1", "starly"), ability: "hasOwnProperty" } }; }).ok).toBe(false);
    expect(importWith((r) => {
      r.hallOfFame = { completedAt: "2026-01-01", championTrainerId: null, team: [{ locationId: "route-1", pokemonSlug: "valueOf", nickname: "", level: 5, survivedGauntlet: true }] };
    }).ok).toBe(false);
  });

  it("rejects a '__proto__' encounter key instead of silently swapping the encounters map prototype", () => {
    const raw = `{"format":"lockelab-run-v1","run":{"name":"X","gameId":"platinum","rules":[],"beatenTrainers":{},"encounters":{"__proto__":${JSON.stringify(makeEncounter("__proto__", "starly"))}}}}`;
    const parsed = parseImportedRunJson(raw);
    expect(parsed.ok).toBe(false);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it("preserves invalid entries in place and backs up only an unreadable list", () => {
    withMockLocalStorage((storage) => {
      const good = createNewRun("platinum", "Good", []);
      const bad = { ...createNewRun("platinum", "Bad", []), encounters: { "route-1": { ...makeEncounter("route-1", "starly"), level: "5" } } };
      const raw = JSON.stringify({ version: 1, activeRunId: bad.id, runs: [good, bad] });
      storage.setItem(RUNS_STORAGE_KEY, raw);
      const loaded = loadPersistedRuns();
      expect(loaded.runs.map((r) => r.id)).toEqual([good.id]);
      expect(loaded.activeRunId).toBe(good.id);
      expect(savePersistedRuns(loaded)).toBe(true);
      expect(storage.length).toBe(1);
      expect(JSON.parse(storage.getItem(RUNS_STORAGE_KEY)!)).toEqual({ version: 1, activeRunId: good.id, runs: [good, bad] });
    });
    withMockLocalStorage((storage) => {
      const raw = JSON.stringify({ version: 2, runs: [] });
      storage.setItem(RUNS_STORAGE_KEY, raw);
      expect(loadPersistedRuns().runs).toHaveLength(0);
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
      expect(keys.some((k) => k?.startsWith(RUNS_RECOVERY_KEY_PREFIX) && storage.getItem(k) === raw)).toBe(true);
    });
    withMockLocalStorage((storage) => {
      const good = createNewRun("platinum", "Good", []);
      storage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: good.id, runs: [good] }));
      loadPersistedRuns();
      expect(storage.length).toBe(1);
    });
  });

  it("preserves raw values in their slots across readable reordering and account projection", () => {
    withMockLocalStorage((storage) => {
      const a = createNewRun("platinum", "A", []);
      const b = createNewRun("emerald", "B", []);
      const badStatus = { ...createNewRun("platinum", "Unknown", []), encounters: { lake: { ...makeEncounter("lake", "starly"), status: "resting" } } };
      const noId: Partial<RunState> = { ...a, name: "Missing ID" };
      delete noId.id;
      const invalidVersion = { ...a, schemaVersion: { toString: null } };
      const raw = ["old", a, 42, null, noId, b, badStatus, invalidVersion];
      storage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: a.id, runs: raw }));
      const loaded = loadPersistedRuns();
      expect(loaded.runs).toEqual([a, b]);
      const reordered = runStoreReducer({ persisted: loaded, undoSnapshot: null }, {
        type: "ACCOUNT_SYNC", persisted: { version: 1, activeRunId: b.id, runs: [b, a] },
      });
      expect(savePersistedRuns(reordered.persisted)).toBe(true);
      expect(JSON.parse(storage.getItem(RUNS_STORAGE_KEY)!)).toStrictEqual({
        version: 1, activeRunId: b.id, runs: ["old", b, 42, null, noId, a, badStatus, invalidVersion],
      });
      expect(JSON.parse(exportAllRunsToJson(reordered.persisted)).runs).toEqual([b, a]);
    });
  });

  it("keeps duplicate run ids out of the editable list so edits cannot hit a twin", () => {
    withMockLocalStorage((storage) => {
      const run = createNewRun("platinum", "Twin", []);
      storage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: run.id, runs: [run, { ...run, name: "Twin copy" }] }));
      const loaded = loadPersistedRuns();
      expect(loaded.runs).toHaveLength(1);
      expect(loaded.runs[0].name).toBe("Twin");
      savePersistedRuns(runReducer(loaded, { type: "RENAME_RUN", runId: run.id, name: "Renamed" }));
      expect(JSON.parse(storage.getItem(RUNS_STORAGE_KEY)!).runs).toEqual([{ ...run, name: "Renamed" }, { ...run, name: "Twin copy" }]);
    });
  });

  it("EXTERNAL_SYNC adopts another tab's runs, keeps the local active run, clears undo, and is flagged to skip write-back", () => {
    const runA = createNewRun("platinum", "A", []);
    const runB = createNewRun("emerald", "B", []);
    let store: RunStoreInternalState = { persisted: { version: 1, activeRunId: runA.id, runs: [runA, runB] }, undoSnapshot: null };
    store = runStoreReducer(store, { type: "DELETE_ENCOUNTER", locationId: "nope" });
    store = runStoreReducer(store, { type: "DELETE_RUN", runId: runB.id });
    expect(store.undoSnapshot).not.toBeNull();

    const runC = createNewRun("platinum", "C (other tab)", []);
    const otherTab: PersistedRunsV1 = { version: 1, activeRunId: runC.id, runs: [runA, runB, runC] };
    store = runStoreReducer(store, { type: "EXTERNAL_SYNC", persisted: otherTab });
    expect(store.persisted.runs.map((r) => r.name)).toEqual(["A", "B", "C (other tab)"]);
    expect(store.persisted.activeRunId).toBe(runA.id);
    expect(store.undoSnapshot).toBeNull();
    expect(store.fromExternalSync).toBe(true);

    store = runStoreReducer(store, { type: "RENAME_RUN", runId: runA.id, name: "A2" });
    expect(store.fromExternalSync).toBeFalsy();

    store = runStoreReducer(store, { type: "EXTERNAL_SYNC", persisted: { version: 1, activeRunId: runC.id, runs: [runC] } });
    expect(store.persisted.activeRunId).toBe(runC.id);
  });

  it("decodeTabHash and persisted tabs reject slugs that are Object.prototype members", () => {
    expect(decodeTabHash("#/platinum/move/constructor")).toBeNull();
    expect(decodeTabHash("#/platinum/trainer/toString")).toBeNull();
    expect(decodeTabHash("#/platinum/pokemon/%5F%5Fproto%5F%5F")).toBeNull();
    expect(decodeTabHash("#/platinum/move/tackle")).toEqual({ gameId: "platinum", kind: "move", slug: "tackle" });
    withMockLocalStorage((storage) => {
      const evil: TabDescriptor = { id: "move:constructor", kind: "move", slug: "constructor", label: "x" };
      storage.setItem("lockelab:tabs:v1:run-x", JSON.stringify({ tabs: [ENCOUNTERS_TAB, evil], activeTabId: evil.id }));
      const loaded = loadPersistedTabs("run-x");
      expect(loaded?.tabs.some((t) => t.id === evil.id)).toBe(false);
      expect(loaded?.activeTabId).toBe(ENCOUNTERS_TAB.id);
    });
  });
});

describe("Phase 2 run migration, stable encounter IDs, field locks, and recovery", () => {
  it("migrates legacy runs without regenerating run IDs and assigns stable encounter IDs", () => {
    withMockLocalStorage((storage) => {
      const legacyRun: RunState = {
        id: "run-original-stable-id",
        name: "Legacy Platinum",
        gameId: "platinum",
        createdAt: "2025-12-01T00:00:00.000Z",
        rules: ["first-encounter"],
        encounters: {
          "__starter__": makeEncounter("__starter__", "chimchar", "party"),
          "sinnoh-route-201": makeEncounter("sinnoh-route-201", "starly", "box"),
        },
        beatenTrainers: {},
      };
      storage.setItem(
        RUNS_STORAGE_KEY,
        JSON.stringify({ version: 1, activeRunId: legacyRun.id, runs: [legacyRun] }),
      );

      const loaded = loadPersistedRuns();
      expect(loaded.activeRunId).toBe("run-original-stable-id");
      expect(loaded.runs).toHaveLength(1);
      expect(loaded.runs[0].id).toBe("run-original-stable-id");
      expect(loaded.runs[0].schemaVersion).toBe(CURRENT_RUN_SCHEMA_VERSION);
      expect(loaded.runs[0].encounters["__starter__"].encounterId).toBeTruthy();
      expect(loaded.runs[0].encounters["sinnoh-route-201"].encounterId).toBeTruthy();
      expect(loaded.runs[0].encounters["__starter__"].encounterId).not.toBe(
        loaded.runs[0].encounters["sinnoh-route-201"].encounterId,
      );
      // Idempotent migration keeps the exact same encounter IDs
      const migratedAgain = migrateRunState(loaded.runs[0]);
      expect(migratedAgain).toBe(loaded.runs[0]);
    });
  });

  it("validates Phase 2 JSON export fields (locks, confirmed matches, released status, lastSave.hash) and rejects corrupt payloads", () => {
    const baseRun = createNewRun("platinum", "Phase 2 Run", ["first-encounter"]);
    baseRun.encounters["sinnoh-route-201"] = {
      ...makeEncounter("sinnoh-route-201", "starly", "released"),
      encounterId: "enc-starly-1",
      ability: "keen-eye",
      lockedFields: { ability: true, nickname: true },
      saveIdentity: "g4:00001234:54321",
    };
    baseRun.confirmedSaveMatches = {
      "g4:00001234:54321": {
        saveIdentity: "g4:00001234:54321",
        encounterId: "enc-starly-1",
        pokemonSlug: "starly",
        confirmedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    baseRun.lastSave = {
      hash: "a".repeat(64),
      fileName: "platinum.dsv",
      byteLength: 524410,
      acceptedAt: "2026-01-01T00:00:00.000Z",
      generation: 4,
      gameHint: "platinum",
      gameHintLabel: "Gen 4 · Platinum",
      trainerName: "Dawn",
      trainerId: 54321,
      secretId: 12345,
      saveCounter: 12,
      playtimeSeconds: 3665,
      badgeCount: 4,
      totalPokemonCount: 8,
      maxLevel: 30,
      totalExp: 45000,
      pcBoxesComplete: true,
    };

    const parsed = parseImportedRunJson(exportRunToJson(baseRun));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.run.encounters["sinnoh-route-201"].status).toBe("released");
    expect(parsed.run.encounters["sinnoh-route-201"].lockedFields).toEqual({ ability: true, nickname: true });
    expect(parsed.run.confirmedSaveMatches?.["g4:00001234:54321"]?.encounterId).toBe("enc-starly-1");
    expect(parsed.run.lastSave?.hash).toBe("a".repeat(64));

    // Reject unknown future schemaVersion and preserve original raw storage on migration failure
    withMockLocalStorage((storage) => {
      const futureRaw = JSON.stringify({
        version: 1,
        activeRunId: "run-future",
        runs: [{ ...baseRun, id: "run-future", schemaVersion: 99 }],
      });
      storage.setItem(RUNS_STORAGE_KEY, futureRaw);
      const loaded = loadPersistedRuns();
      expect(loaded.runs).toHaveLength(0);
      expect(savePersistedRuns(loaded)).toBe(true);
      expect(JSON.parse(storage.getItem(RUNS_STORAGE_KEY)!).runs).toEqual(JSON.parse(futureRaw).runs);
      expect(storage.length).toBe(1);
    });

    // Reject invalid lockedFields keys or non-true values
    const badLocks = parseImportedRunJson(
      JSON.stringify({
        format: "lockelab-run-v1",
        run: {
          ...baseRun,
          encounters: {
            "sinnoh-route-201": { ...makeEncounter("sinnoh-route-201", "starly"), lockedFields: { unknownField: true } },
          },
        },
      }),
    );
    expect(badLocks.ok).toBe(false);
  });

  it("auto-locks manually edited fields on existing encounters, supports explicit unlock, preserves locks on evolve, and supports undo on save sync", () => {
    const run = createNewRun("platinum", "Lock Test", ["first-encounter"]);
    let store: RunStoreInternalState = { persisted: EMPTY_RUNS, undoSnapshot: null };
    store = runStoreReducer(store, { type: "CREATE_RUN", run });

    // Initial catch creation does not lock attributes
    store = runStoreReducer(store, {
      type: "UPSERT_ENCOUNTER",
      record: { ...makeEncounter("sinnoh-route-201", "starly", "party"), ability: "keen-eye", level: 5 },
    });
    const initial = store.persisted.runs[0].encounters["sinnoh-route-201"];
    expect(initial.encounterId).toBeTruthy();
    expect(initial.lockedFields).toBeUndefined();

    // Manually changing ability auto-locks ONLY ability
    store = runStoreReducer(store, {
      type: "UPSERT_ENCOUNTER",
      record: { ...initial, ability: "reckless" },
    });
    const afterManualEdit = store.persisted.runs[0].encounters["sinnoh-route-201"];
    expect(afterManualEdit.encounterId).toBe(initial.encounterId);
    expect(afterManualEdit.ability).toBe("reckless");
    expect(afterManualEdit.lockedFields).toEqual({ ability: true });

    // Evolving preserves encounterId and locked ability even when validAbilities excludes it
    store = runStoreReducer(store, {
      type: "EVOLVE_ENCOUNTER",
      locationId: "sinnoh-route-201",
      newPokemonSlug: "staravia",
      validAbilities: ["intimidate"],
    });
    const afterEvo = store.persisted.runs[0].encounters["sinnoh-route-201"];
    expect(afterEvo.pokemonSlug).toBe("staravia");
    expect(afterEvo.ability).toBe("reckless");
    expect(afterEvo.lockedFields).toEqual({ ability: true });

    // Explicit unlock clears the field lock
    store = runStoreReducer(store, {
      type: "SET_ENCOUNTER_FIELD_LOCK",
      locationId: "sinnoh-route-201",
      field: "ability",
      locked: false,
    });
    expect(store.persisted.runs[0].encounters["sinnoh-route-201"].lockedFields).toBeUndefined();

    // SYNC_FROM_SAVE records undo snapshot and UNDO restores prior encounters & lastSave cleanly
    const preSyncRun = store.persisted.runs[0];
    const syncedRun: RunState = {
      ...preSyncRun,
      encounters: {
        ...preSyncRun.encounters,
        "sinnoh-route-201": { ...preSyncRun.encounters["sinnoh-route-201"], status: "released" },
      },
      lastSave: {
        hash: "b".repeat(64),
        fileName: "pt.dsv",
        byteLength: 524410,
        acceptedAt: "2026-01-02T00:00:00.000Z",
        generation: 4,
        gameHint: "platinum",
        gameHintLabel: "Gen 4 · Platinum",
        trainerName: "Dawn",
        trainerId: 54321,
        badgeCount: 1,
        pcBoxesComplete: true,
      },
    };
    store = runStoreReducer(store, { type: "SYNC_FROM_SAVE", updatedRun: syncedRun, summaryLabel: "Synced pt.dsv" });
    expect(store.persisted.runs[0].encounters["sinnoh-route-201"].status).toBe("released");
    expect(store.persisted.runs[0].lastSave?.hash).toBe("b".repeat(64));

    store = runStoreReducer(store, { type: "UNDO" });
    expect(store.persisted.runs[0].encounters["sinnoh-route-201"].status).toBe("party");
    expect(store.persisted.runs[0].lastSave).toBeUndefined();
  });
});
