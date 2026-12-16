import {
  formatTrainerDisplayName, getBadgesEarned, getDisplayedBossEntries, getLocationDisplayName, getTotalBadges, type DerivedDexIndex,
} from "./dex";
import { normalizeSlug } from "./format";
import { normalizePartyOrder } from "../state/runStore";
import type { GameBundle } from "../types/bundle";
import {
  getRunAttemptNumber,
  type EndedRunCauseType,
  type EndedRunMember,
  type HallOfFameMember,
  type RunState,
} from "../types/run";

export type RunSummaryOutcome = "champion" | "whiteout" | "abandoned";

export interface RunSummaryExportOptions {
  includeBuilds: boolean;
  includeBosses: boolean;
  includeDeaths: boolean;
  stripNicknames: boolean;
}
/** @deprecated Use `RunSummaryExportOptions`. */
export type WinningRunExportOptions = RunSummaryExportOptions;

export const DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS: RunSummaryExportOptions = {
  includeBuilds: true,
  includeBosses: true,
  includeDeaths: true,
  stripNicknames: false,
};
export const DEFAULT_WINNING_RUN_EXPORT_OPTIONS: RunSummaryExportOptions = DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS;

export interface RunSummaryTeamMember {
  pokemonSlug: string;
  nickname?: string;
  level: number | null;
  locationId: string;
  locationName: string;
  survivedFinalBattle: boolean;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
}

export interface RunSummaryBossExportEntry {
  trainerId: string;
  trainerName: string;
  category: string;
  teamSlugs: string[];
  mvpSlug: string | null;
  fallenSlugs?: string[];
  notes?: string;
  beatenAt?: string;
}

export interface RunSummaryDeathExportEntry {
  pokemonSlug: string;
  nickname?: string;
  level: number | null;
  locationId: string;
  locationName: string;
  fallenAgainst?: string;
  note: string;
}

export interface RunSummaryEndedBy {
  type: EndedRunCauseType;
  trainerId?: string | null;
  trainerName?: string;
  pokemon?: string;
  move?: string;
  locationId?: string | null;
  locationName?: string;
  reason?: string;
}

export interface RunSummaryExportV1 {
  schema: "lockelab-run-summary/v1";
  exportedAt: string;
  outcome: RunSummaryOutcome;
  run: {
    id: string;
    name: string;
    attemptNumber: number;
    gameId: string;
    gameName: string;
    generation: number;
    region: string;
    startedAt: string;
    endedAt: string;
    playtimeSeconds: number | null;
    championTrainerId?: string | null;
    endedBy?: RunSummaryEndedBy;
    rules: string[];
    notes?: string;
    summary: {
      badgesEarned: number;
      totalBadges: number;
      bossesBeaten: number;
      totalBosses: number;
      encountersCaught: number;
      encountersMissed: number;
      encountersSkipped: number;
      totalDeaths: number;
      finalTeamSurvivors: number;
    };
  };
  finalTeam: RunSummaryTeamMember[];
  bossBattles?: RunSummaryBossExportEntry[];
  deaths?: RunSummaryDeathExportEntry[];
}

interface PartySnapshotBase {
  locationId: string;
  pokemonSlug: string;
  nickname: string;
  level: number | null;
  ability: string | null;
  nature: string | null;
  heldItem: string | null;
  moves: string[];
}

function buildPartySnapshot<T>(
  run: RunState,
  mapEntry: (base: PartySnapshotBase, isDead: boolean) => T,
): T[] {
  const members: T[] = [];
  for (const locationId of normalizePartyOrder(run.encounters, run.partyOrder)) {
    const rec = run.encounters[locationId];
    if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) continue;
    members.push(
      mapEntry(
        {
          locationId,
          pokemonSlug: rec.pokemonSlug,
          nickname: rec.nickname,
          level: rec.level,
          ability: rec.ability ?? null,
          nature: rec.nature ?? null,
          heldItem: rec.heldItem ?? null,
          moves: rec.moves ? [...rec.moves] : [],
        },
        rec.status === "dead",
      ),
    );
  }
  return members;
}

export function buildDefaultHallOfFameTeam(run: RunState): HallOfFameMember[] {
  return buildPartySnapshot(run, (base, isDead) => ({
    ...base,
    survivedGauntlet: !isDead,
  }));
}

export function buildDefaultEndedRunTeam(run: RunState, defaultFainted = true): EndedRunMember[] {
  return buildPartySnapshot(run, (base, isDead) => ({
    ...base,
    faintedInFinalBattle: defaultFainted || isDead,
  }));
}

export function getRunSummaryOutcome(run: RunState): RunSummaryOutcome {
  if (run.endedRun) return run.endedRun.outcome;
  return "champion";
}

export function buildRunSummaryExport(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  options: RunSummaryExportOptions = DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS,
): RunSummaryExportV1 {
  const ended = run.endedRun;
  const hof = run.hallOfFame;
  const outcome: RunSummaryOutcome = ended ? ended.outcome : "champion";

  const normalizedTeam: Array<{
    locationId: string;
    pokemonSlug: string;
    nickname: string;
    level: number | null;
    survivedFinalBattle: boolean;
    ability?: string | null;
    nature?: string | null;
    heldItem?: string | null;
    moves?: string[];
  }> = ended
    ? (ended.team.length > 0 ? ended.team : buildDefaultEndedRunTeam(run, ended.outcome === "whiteout")).map((m) => ({
        locationId: m.locationId,
        pokemonSlug: m.pokemonSlug,
        nickname: m.nickname,
        level: m.level,
        survivedFinalBattle: !m.faintedInFinalBattle,
        ability: m.ability,
        nature: m.nature,
        heldItem: m.heldItem,
        moves: m.moves,
      }))
    : (hof?.team ?? buildDefaultHallOfFameTeam(run)).map((m) => ({
        locationId: m.locationId,
        pokemonSlug: m.pokemonSlug,
        nickname: m.nickname,
        level: m.level,
        survivedFinalBattle: m.survivedGauntlet,
        ability: m.ability,
        nature: m.nature,
        heldItem: m.heldItem,
        moves: m.moves,
      }));

  const nickField = (nick: string) => (!options.stripNicknames && nick.trim() ? { nickname: nick.trim() } : {});

  let encountersCaught = 0;
  let encountersMissed = 0;
  let encountersSkipped = 0;
  let deadEncounters = 0;
  for (const rec of Object.values(run.encounters)) {
    if (rec.outcome === "caught" && rec.pokemonSlug) {
      encountersCaught += 1;
      if (rec.status === "dead") deadEncounters += 1;
    } else if (rec.outcome === "missed") encountersMissed += 1;
    else if (rec.outcome === "skipped") encountersSkipped += 1;
  }

  const finalExtraDeaths = normalizedTeam.filter(
    (m) => !m.survivedFinalBattle && run.encounters[m.locationId]?.status !== "dead",
  ).length;

  const finalTeam: RunSummaryTeamMember[] = normalizedTeam.map((m) => {
    const enc = run.encounters[m.locationId];
    return {
      pokemonSlug: m.pokemonSlug,
      ...nickField(m.nickname),
      level: m.level ?? enc?.level ?? null,
      locationId: m.locationId,
      locationName: getLocationDisplayName(bundle, run, m.locationId),
      survivedFinalBattle: m.survivedFinalBattle,
      ...(options.includeBuilds
        ? {
            ability: m.ability ?? enc?.ability ?? null,
            nature: m.nature ?? enc?.nature ?? null,
            heldItem: m.heldItem ?? enc?.heldItem ?? null,
            moves: [...(m.moves?.length ? m.moves : (enc?.moves ?? []))],
          }
        : {}),
    };
  });

  const displayedBosses = getDisplayedBossEntries(bundle, dexIndex, run, {
    showLeague: true,
    showStoryBattles: true,
  });
  let bossesBeaten = 0;
  const fallenBossByLocationId = new Map<string, string>();
  for (const { id, trainer } of displayedBosses) {
    const p = run.beatenTrainers[id];
    if (!p?.beaten) continue;
    bossesBeaten += 1;
    const trainerName = formatTrainerDisplayName(trainer);
    for (const locId of p.fallenLocationIds ?? []) {
      if (!fallenBossByLocationId.has(locId)) fallenBossByLocationId.set(locId, trainerName);
    }
  }

  const endedBy: RunSummaryEndedBy | undefined = ended
    ? {
        type: ended.causeType,
        ...(ended.trainerId !== undefined ? { trainerId: ended.trainerId } : {}),
        ...(ended.trainerName?.trim() ? { trainerName: ended.trainerName.trim() } : {}),
        ...(ended.killerPokemon?.trim() ? { pokemon: ended.killerPokemon.trim() } : {}),
        ...(ended.killerMove?.trim() ? { move: ended.killerMove.trim() } : {}),
        ...(ended.locationId !== undefined ? { locationId: ended.locationId } : {}),
        ...(ended.locationName?.trim() ? { locationName: ended.locationName.trim() } : {}),
        ...(ended.reason?.trim() ? { reason: ended.reason.trim() } : {}),
      }
    : undefined;

  const notesText = (ended ? ended.notes : hof?.notes)?.trim();
  const endedAt = ended?.endedAt ?? hof?.completedAt ?? new Date().toISOString();

  const payload: RunSummaryExportV1 = {
    schema: "lockelab-run-summary/v1",
    exportedAt: new Date().toISOString(),
    outcome,
    run: {
      id: run.id,
      name: run.name,
      attemptNumber: getRunAttemptNumber(run),
      gameId: bundle.meta.id,
      gameName: bundle.meta.name,
      generation: bundle.meta.generation,
      region: bundle.meta.region,
      startedAt: run.createdAt,
      endedAt,
      playtimeSeconds: run.lastSave?.playtimeSeconds ?? null,
      ...(outcome === "champion" ? { championTrainerId: hof?.championTrainerId ?? null } : {}),
      ...(endedBy ? { endedBy } : {}),
      rules: [...run.rules],
      ...(notesText ? { notes: notesText } : {}),
      summary: {
        badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
        totalBadges: getTotalBadges(dexIndex),
        bossesBeaten,
        totalBosses: displayedBosses.length,
        encountersCaught,
        encountersMissed,
        encountersSkipped,
        totalDeaths: deadEncounters + finalExtraDeaths,
        finalTeamSurvivors: finalTeam.filter((m) => m.survivedFinalBattle).length,
      },
    },
    finalTeam,
  };

  if (options.includeBosses) {
    const bossBattles: RunSummaryBossExportEntry[] = [];
    for (const { id, trainer } of displayedBosses) {
      const p = run.beatenTrainers[id];
      if (!p?.beaten) continue;
      const fallenSlugs = (p.fallenLocationIds ?? [])
        .map((locId) => run.encounters[locId]?.pokemonSlug ?? null)
        .filter((s): s is string => Boolean(s));
      bossBattles.push({
        trainerId: id,
        trainerName: formatTrainerDisplayName(trainer),
        category: trainer.boss_category ?? (trainer.badge_number !== null ? "gym" : "boss"),
        teamSlugs: (p.teamLocationIds ?? [])
          .map((locId) => run.encounters[locId]?.pokemonSlug ?? null)
          .filter((s): s is string => Boolean(s)),
        mvpSlug: p.mvpLocationId ? (run.encounters[p.mvpLocationId]?.pokemonSlug ?? null) : null,
        ...(fallenSlugs.length > 0 ? { fallenSlugs } : {}),
        ...(p.notes?.trim() ? { notes: p.notes.trim() } : {}),
        ...(p.beatenAt ? { beatenAt: p.beatenAt } : {}),
      });
    }
    payload.bossBattles = bossBattles;
  }

  if (options.includeDeaths) {
    const deaths: RunSummaryDeathExportEntry[] = [];
    const seen = new Set<string>();
    const finalCauseName =
      ended?.causeType === "trainer"
        ? ended.trainerName?.trim() || "Final battle"
        : ended?.causeType === "wild"
          ? ended.killerPokemon?.trim() || "Wild Pokémon"
          : undefined;

    for (const [locationId, rec] of Object.entries(run.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug || rec.status !== "dead") continue;
      seen.add(locationId);
      const inFinalFainted = normalizedTeam.some((m) => m.locationId === locationId && !m.survivedFinalBattle);
      const fallenAgainst = fallenBossByLocationId.get(locationId) ?? (inFinalFainted ? finalCauseName : undefined);
      deaths.push({
        pokemonSlug: rec.pokemonSlug,
        ...nickField(rec.nickname),
        level: rec.level,
        locationId,
        locationName: getLocationDisplayName(bundle, run, locationId),
        ...(fallenAgainst ? { fallenAgainst } : {}),
        note: rec.deathNote.trim(),
      });
    }
    for (const m of normalizedTeam) {
      if (m.survivedFinalBattle || seen.has(m.locationId)) continue;
      const fallenAgainst = fallenBossByLocationId.get(m.locationId) ?? finalCauseName;
      deaths.push({
        pokemonSlug: m.pokemonSlug,
        ...nickField(m.nickname),
        level: m.level,
        locationId: m.locationId,
        locationName: getLocationDisplayName(bundle, run, m.locationId),
        ...(fallenAgainst ? { fallenAgainst } : {}),
        note:
          outcome === "champion"
            ? "Fell during the final gauntlet"
            : finalCauseName
              ? `Fainted against ${finalCauseName}`
              : "Fainted in the final battle",
      });
    }
    payload.deaths = deaths;
  }

  return payload;
}

export const serializeRunSummaryExport = (
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  options: RunSummaryExportOptions = DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS,
): string => JSON.stringify(buildRunSummaryExport(bundle, dexIndex, run, options), null, 2);

export const getRunSummaryExportFilename = (bundle: GameBundle, run: RunState): string => {
  const game = normalizeSlug(bundle.meta.id) || "game";
  const name = normalizeSlug(run.name) || "run";
  const attempt = getRunAttemptNumber(run);
  return `${game}-${name}-attempt-${attempt}-summary.json`;
};

// Compatibility aliases so callers can migrate smoothly
export const buildWinningRunExport = buildRunSummaryExport;
export const serializeWinningRunExport = serializeRunSummaryExport;
export const getWinningRunExportFilename = getRunSummaryExportFilename;
