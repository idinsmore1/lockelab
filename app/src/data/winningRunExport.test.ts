import { describe, expect, it } from "vitest";
import { MINI_BUNDLE } from "./fixtures/miniBundle";
import {
  buildDerivedDexIndex,
  hasDefeatedChampion,
  isBossVictoryPromptEligible,
  isFinalChampionBoss,
} from "./dex";
import {
  getRunExportFilename,
  getRunSummaryExportFilename,
  getWinningRunExportFilename,
  serializeRunExport,
  serializeWinningRunExport,
} from "./winningRunExport";
import { mergeRun, validateRunState } from "../sync/merge";
import {
  createNewRun,
  exportRunToJson,
  parseImportedRunJson,
  parseImportedRunsJson,
  runReducer,
} from "../state/runStore";
import { decodeTabHash, encodeTabHash } from "../state/tabStore";
import {
  HALL_OF_FAME_TAB,
  type EncounterRecord,
  type EndedRunRecord,
  type HallOfFameRecord,
  type PersistedRunsV1,
} from "../types/run";

function makeCaught(
  locationId: string,
  pokemonSlug: string,
  nickname: string,
  status: "party" | "box" | "dead" = "party",
  level = 55,
): EncounterRecord {
  return {
    locationId,
    outcome: "caught",
    pokemonSlug,
    nickname,
    level,
    status,
    deathNote: status === "dead" ? "Fell to crit" : "",
    caughtAt: "2026-12-01T12:00:00.000Z",
    ability: "blaze",
    nature: "jolly",
    heldItem: "leftovers",
    moves: ["flamethrower", "earthquake"],
  };
}

describe("Hall of Fame & Boss Victory store actions", () => {
  it("persists boss victory teams, MVPs, and Hall of Fame snapshots across JSON export/import", () => {
    const run = createNewRun(MINI_BUNDLE.meta.id, "Kanto Attempt #1", [
      "first-encounter",
      "level-caps",
    ]);
    let state: PersistedRunsV1 = {
      version: 1,
      activeRunId: run.id,
      runs: [run],
    };

    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeCaught("starter", "charmander", "Zuko", "party", 60),
    });
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeCaught("route-1", "golduck", "Splash", "party", 58),
    });

    state = runReducer(state, {
      type: "SET_TRAINER_VICTORY_DETAILS",
      trainerId: "elite-four-lance",
      teamLocationIds: ["starter", "route-1"],
      mvpLocationId: "route-1",
      notes: "Ice Beam swept",
    });

    expect(state.runs[0].beatenTrainers["elite-four-lance"]).toMatchObject({
      beaten: true,
      teamLocationIds: ["starter", "route-1"],
      mvpLocationId: "route-1",
      notes: "Ice Beam swept",
    });

    const hofRecord: HallOfFameRecord = {
      completedAt: "2026-12-06T23:00:00.000Z",
      championTrainerId: "champion-blue-charmander",
      notes: "Close finish!",
      team: [
        {
          locationId: "starter",
          pokemonSlug: "charmander",
          nickname: "Zuko",
          level: 60,
          survivedGauntlet: true,
          ability: "blaze",
          nature: "jolly",
          heldItem: "leftovers",
          moves: ["flamethrower", "earthquake"],
        },
        {
          locationId: "route-1",
          pokemonSlug: "golduck",
          nickname: "Splash",
          level: 58,
          survivedGauntlet: false,
        },
      ],
    };

    state = runReducer(state, { type: "SET_HALL_OF_FAME", record: hofRecord });
    expect(state.runs[0].hallOfFame).toEqual(hofRecord);

    const exported = exportRunToJson(state.runs[0]);
    const imported = parseImportedRunJson(exported);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.run.hallOfFame).toEqual(hofRecord);
    expect(imported.run.beatenTrainers["elite-four-lance"]?.teamLocationIds).toEqual([
      "starter",
      "route-1",
    ]);
    expect(imported.run.beatenTrainers["elite-four-lance"]?.mvpLocationId).toBe("route-1");

    state = runReducer(state, { type: "CLEAR_HALL_OF_FAME" });
    expect(state.runs[0].hallOfFame).toBeUndefined();
  });

  it("ignores SET_HALL_OF_FAME with an empty team", () => {
    const run = createNewRun("platinum", "Empty HoF", []);
    const state: PersistedRunsV1 = { version: 1, activeRunId: run.id, runs: [run] };
    const next = runReducer(state, {
      type: "SET_HALL_OF_FAME",
      record: { completedAt: "2026-01-01T00:00:00.000Z", championTrainerId: null, team: [] },
    });
    expect(next).toBe(state);
    expect(next.runs[0].hallOfFame).toBeUndefined();
  });

  it("encodes and decodes the Hall of Fame tab hash", () => {
    const hash = encodeTabHash("platinum", HALL_OF_FAME_TAB);
    expect(hash).toBe("#/platinum/hall-of-fame");
    expect(decodeTabHash(hash)).toEqual({
      gameId: "platinum",
      kind: "hallOfFame",
      slug: "",
    });
  });
});

describe("Boss victory eligibility & final Champion detection", () => {
  const dexIndex = buildDerivedDexIndex(MINI_BUNDLE);

  it("identifies Champion bosses as final gauntlet completions", () => {
    const run = createNewRun(MINI_BUNDLE.meta.id, "Test", ["level-caps"]);
    expect(
      isFinalChampionBoss(MINI_BUNDLE, dexIndex, run, "champion-blue-charmander"),
    ).toBe(true);
    expect(
      isFinalChampionBoss(MINI_BUNDLE, dexIndex, run, "elite-four-lorelei"),
    ).toBe(false);
  });

  it("marks bosses and major story battles eligible for the victory popup", () => {
    expect(
      isBossVictoryPromptEligible(MINI_BUNDLE.trainers["story-boss-giovanni"]),
    ).toBe(true);
    expect(
      isBossVictoryPromptEligible(MINI_BUNDLE.trainers["elite-four-lorelei"]),
    ).toBe(true);
  });

  it("reports hasDefeatedChampion only after a Champion is beaten or Hall of Fame is recorded", () => {
    const run = createNewRun(MINI_BUNDLE.meta.id, "Test", ["level-caps"]);
    expect(hasDefeatedChampion(MINI_BUNDLE, dexIndex, run)).toBe(false);

    const afterEliteFour = {
      ...run,
      beatenTrainers: {
        "elite-four-lorelei": { beaten: true },
      },
    };
    expect(hasDefeatedChampion(MINI_BUNDLE, dexIndex, afterEliteFour)).toBe(false);

    const afterChampion = {
      ...afterEliteFour,
      beatenTrainers: {
        ...afterEliteFour.beatenTrainers,
        "champion-blue-charmander": { beaten: true },
      },
    };
    expect(hasDefeatedChampion(MINI_BUNDLE, dexIndex, afterChampion)).toBe(true);

    const afterUncheckingChampion = {
      ...afterChampion,
      beatenTrainers: {
        ...afterChampion.beatenTrainers,
        "champion-blue-charmander": { beaten: false },
      },
    };
    expect(hasDefeatedChampion(MINI_BUNDLE, dexIndex, afterUncheckingChampion)).toBe(
      false,
    );
  });
});

describe("Unified lockelab-runs-v1 export across Champion, Whiteout, and Abandoned runs", () => {
  it("exports Champion Hall of Fame runs in canonical restorable lockelab-runs-v1 format with optional nickname stripping", () => {
    const run = createNewRun(MINI_BUNDLE.meta.id, "Kanto Attempt #4", [
      "first-encounter",
      "set-mode",
    ], 4);
    run.encounters.starter = makeCaught("starter", "charmander", "Zuko", "party", 62);
    run.encounters["route-1"] = makeCaught("route-1", "golduck", "Splash", "dead", 40);
    run.beatenTrainers["elite-four-lance"] = {
      beaten: true,
      teamLocationIds: ["starter"],
      mvpLocationId: "starter",
      notes: "Clean sweep",
    };
    run.hallOfFame = {
      completedAt: "2026-12-06T23:05:00.000Z",
      championTrainerId: "champion-blue-charmander",
      notes: "First clear!",
      team: [
        {
          locationId: "starter",
          pokemonSlug: "charmander",
          nickname: "Zuko",
          level: 62,
          survivedGauntlet: true,
          ability: "blaze",
          nature: "jolly",
          heldItem: "leftovers",
          moves: ["flamethrower"],
        },
      ],
    };

    const rawFull = serializeWinningRunExport(run, { stripNicknames: false });
    const parsedEnvelope = JSON.parse(rawFull) as { format: string; activeRunId: string; runs: unknown[] };
    expect(parsedEnvelope.format).toBe("lockelab-runs-v1");
    expect(parsedEnvelope.activeRunId).toBe(run.id);
    expect(parsedEnvelope.runs).toHaveLength(1);

    const restored = parseImportedRunsJson(rawFull);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.runs[0].id).toBe(run.id);
    expect(restored.runs[0].hallOfFame).toEqual(run.hallOfFame);
    expect(restored.runs[0].encounters["route-1"]?.status).toBe("dead");

    const rawStripped = serializeRunExport(run, { stripNicknames: true });
    const restoredStripped = parseImportedRunJson(rawStripped);
    expect(restoredStripped.ok).toBe(true);
    if (!restoredStripped.ok) return;
    expect(restoredStripped.run.encounters.starter?.nickname).toBe("");
    expect(restoredStripped.run.encounters["route-1"]?.nickname).toBe("");
    expect(restoredStripped.run.hallOfFame?.team[0].nickname).toBe("");
    // Original run was not mutated
    expect(run.encounters.starter?.nickname).toBe("Zuko");

    expect(getWinningRunExportFilename(MINI_BUNDLE, run)).toBe(
      `${MINI_BUNDLE.meta.id}-kanto-attempt-4-attempt-4.json`,
    );
    expect(getRunExportFilename(MINI_BUNDLE, run)).toBe(
      getRunSummaryExportFilename(MINI_BUNDLE, run),
    );
  });

  it("exports whiteout and abandoned runs in canonical lockelab-runs-v1 format and round-trips cleanly", () => {
    const baseRun = createNewRun(MINI_BUNDLE.meta.id, "Kanto Run", ["level-caps"], 2);
    let state: PersistedRunsV1 = { version: 1, activeRunId: baseRun.id, runs: [baseRun] };
    state = runReducer(state, {
      type: "UPSERT_ENCOUNTER",
      record: makeCaught("starter", "charmander", "Zuko", "party", 48),
    });

    const endedRecord: EndedRunRecord = {
      outcome: "whiteout",
      endedAt: "2026-12-14T05:10:00.000Z",
      causeType: "trainer",
      trainerId: "elite-four-lance",
      trainerName: "Elite Four Lance",
      killerPokemon: "Dragonite (Lv. 50)",
      killerMove: "Outrage (crit)",
      locationId: "route-1",
      locationName: "Indigo Plateau",
      notes: "Missed Will-O-Wisp",
      team: [
        {
          locationId: "starter",
          pokemonSlug: "charmander",
          nickname: "Zuko",
          level: 48,
          faintedInFinalBattle: true,
        },
      ],
    };

    state = runReducer(state, { type: "SET_ENDED_RUN", record: endedRecord, attemptNumber: 3 });
    expect(state.runs[0].endedRun).toEqual(endedRecord);
    expect(state.runs[0].attemptNumber).toBe(3);

    const rawJson = serializeRunExport(state.runs[0], { stripNicknames: true });
    expect((JSON.parse(rawJson) as { format: string }).format).toBe("lockelab-runs-v1");
    const parsed = parseImportedRunJson(rawJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.run.endedRun?.team[0].nickname).toBe("");
    expect(parsed.run.endedRun?.killerMove).toBe("Outrage (crit)");
    expect(parsed.run.attemptNumber).toBe(3);

    const fullJson = exportRunToJson(state.runs[0]);
    const fullParsed = parseImportedRunJson(fullJson);
    expect(fullParsed.ok).toBe(true);
    if (!fullParsed.ok) return;
    expect(fullParsed.run.endedRun).toEqual(endedRecord);

    const validated = validateRunState(state.runs[0]);
    expect(validated.ok).toBe(true);

    const merged = mergeRun(baseRun, state.runs[0], baseRun);
    expect(merged.status).toBe("merged");
    if (merged.status === "merged") {
      expect(merged.merged.endedRun).toEqual(endedRecord);
      expect(merged.merged.attemptNumber).toBe(3);
    }

    expect(getRunSummaryExportFilename(MINI_BUNDLE, state.runs[0])).toBe(
      `${MINI_BUNDLE.meta.id}-kanto-run-attempt-3.json`,
    );

    // Resume run clears endedRun cleanly without mutating encounters
    const resumed = runReducer(state, { type: "CLEAR_ENDED_RUN" });
    expect(resumed.runs[0].endedRun).toBeUndefined();
    expect(resumed.runs[0].encounters.starter?.status).toBe("party");
  });
});
