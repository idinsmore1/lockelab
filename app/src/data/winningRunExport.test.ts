import { describe, expect, it } from "vitest";
import { MINI_BUNDLE } from "./fixtures/miniBundle";
import {
  buildDerivedDexIndex,
  hasDefeatedChampion,
  isBossVictoryPromptEligible,
  isFinalChampionBoss,
} from "./dex";
import {
  buildRunSummaryExport,
  buildWinningRunExport,
  getRunSummaryExportFilename,
  getWinningRunExportFilename,
} from "./winningRunExport";
import { mergeRun, validateRunState } from "../sync/merge";
import {
  createNewRun,
  exportRunToJson,
  parseImportedRunJson,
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

describe("buildRunSummaryExport (lockelab-run-summary/v1)", () => {
  const dexIndex = buildDerivedDexIndex(MINI_BUNDLE);

  it("produces a lockelab-run-summary/v1 payload for Champion runs honoring all export options", () => {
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

    const full = buildWinningRunExport(MINI_BUNDLE, dexIndex, run, {
      includeBuilds: true,
      includeBosses: true,
      includeDeaths: true,
      stripNicknames: false,
    });

    expect(full.schema).toBe("lockelab-run-summary/v1");
    expect(full.outcome).toBe("champion");
    expect(full.run.attemptNumber).toBe(4);
    expect(full.run.gameId).toBe(MINI_BUNDLE.meta.id);
    expect(full.run.summary.finalTeamSurvivors).toBe(1);
    expect(full.run.summary.totalDeaths).toBe(1);
    expect(full.finalTeam[0]).toMatchObject({
      pokemonSlug: "charmander",
      nickname: "Zuko",
      survivedFinalBattle: true,
      ability: "blaze",
      heldItem: "leftovers",
      moves: ["flamethrower"],
    });
    expect(full.bossBattles).toEqual([
      expect.objectContaining({
        trainerId: "elite-four-lance",
        teamSlugs: ["charmander"],
        mvpSlug: "charmander",
        notes: "Clean sweep",
      }),
    ]);
    expect(full.deaths).toHaveLength(1);
    expect(full.deaths?.[0].pokemonSlug).toBe("golduck");

    const stripped = buildWinningRunExport(MINI_BUNDLE, dexIndex, run, {
      includeBuilds: false,
      includeBosses: false,
      includeDeaths: false,
      stripNicknames: true,
    });

    expect(stripped.finalTeam[0].nickname).toBeUndefined();
    expect(stripped.finalTeam[0].moves).toBeUndefined();
    expect(stripped.bossBattles).toBeUndefined();
    expect(stripped.deaths).toBeUndefined();

    expect(getWinningRunExportFilename(MINI_BUNDLE, run)).toBe(
      `${MINI_BUNDLE.meta.id}-kanto-attempt-4-attempt-4-summary.json`,
    );
  });

  it("exports whiteout and abandoned runs with endedBy details, attempt number, and final fainted team", () => {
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

    // Round-trip through run export/import and sync merge validation
    const rawJson = exportRunToJson(state.runs[0]);
    const parsed = parseImportedRunJson(rawJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.run.endedRun).toEqual(endedRecord);
    expect(parsed.run.attemptNumber).toBe(3);

    const validated = validateRunState(state.runs[0]);
    expect(validated.ok).toBe(true);

    const merged = mergeRun(baseRun, state.runs[0], baseRun);
    expect(merged.status).toBe("merged");
    if (merged.status === "merged") {
      expect(merged.merged.endedRun).toEqual(endedRecord);
      expect(merged.merged.attemptNumber).toBe(3);
    }

    const summary = buildRunSummaryExport(MINI_BUNDLE, dexIndex, state.runs[0]);
    expect(summary.schema).toBe("lockelab-run-summary/v1");
    expect(summary.outcome).toBe("whiteout");
    expect(summary.run.attemptNumber).toBe(3);
    expect(summary.run.endedBy).toMatchObject({
      type: "trainer",
      trainerId: "elite-four-lance",
      trainerName: "Elite Four Lance",
      pokemon: "Dragonite (Lv. 50)",
      move: "Outrage (crit)",
    });
    expect(summary.run.summary.totalDeaths).toBe(1);
    expect(summary.run.summary.finalTeamSurvivors).toBe(0);
    expect(summary.finalTeam[0].survivedFinalBattle).toBe(false);
    expect(summary.deaths?.[0]).toMatchObject({
      pokemonSlug: "charmander",
      fallenAgainst: "Elite Four Lance",
    });
    expect(getRunSummaryExportFilename(MINI_BUNDLE, state.runs[0])).toBe(
      `${MINI_BUNDLE.meta.id}-kanto-run-attempt-3-summary.json`,
    );

    // Resume run clears endedRun cleanly without mutating encounters
    const resumed = runReducer(state, { type: "CLEAR_ENDED_RUN" });
    expect(resumed.runs[0].endedRun).toBeUndefined();
    expect(resumed.runs[0].encounters.starter?.status).toBe("party");
  });
});
