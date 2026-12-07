/**
 * Stats-ready Hall of Fame / Winning Run export (`lockelab-winning-run/v1`).
 *
 * Designed for ingestion by a future winning-runs statistics application:
 * uses canonical game, rule, Pokémon, ability, nature, item, move, and trainer slugs.
 */

import {
  formatTrainerDisplayName,
  getBadgesEarned,
  getDisplayedBossEntries,
  getLocationDisplayName,
  type DerivedDexIndex,
} from "./dex";
import { normalizeSlug } from "./format";
import { normalizePartyOrder } from "../state/runStore";
import type { GameBundle } from "../types/bundle";
import type { HallOfFameMember, RunState } from "../types/run";

export interface WinningRunExportOptions {
  includeBuilds: boolean;
  includeBosses: boolean;
  includeDeaths: boolean;
  stripNicknames: boolean;
}

export const DEFAULT_WINNING_RUN_EXPORT_OPTIONS: WinningRunExportOptions = {
  includeBuilds: true,
  includeBosses: true,
  includeDeaths: true,
  stripNicknames: false,
};

export interface WinningTeamExportMember {
  pokemonSlug: string;
  nickname?: string;
  level: number | null;
  locationId: string;
  locationName: string;
  survivedGauntlet: boolean;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
}

export interface WinningRunBossExportEntry {
  trainerId: string;
  trainerName: string;
  category: string;
  teamSlugs: string[];
  mvpSlug: string | null;
  notes?: string;
  beatenAt?: string;
}

export interface WinningRunDeathExportEntry {
  pokemonSlug: string;
  nickname?: string;
  level: number | null;
  locationId: string;
  locationName: string;
  note: string;
}

export interface WinningRunExportV1 {
  schema: "lockelab-winning-run/v1";
  exportedAt: string;
  run: {
    id: string;
    name: string;
    gameId: string;
    gameName: string;
    generation: number;
    region: string;
    startedAt: string;
    completedAt: string;
    championTrainerId: string | null;
    rules: string[];
    notes?: string;
    summary: {
      badgesEarned: number;
      totalBadges: number;
      encountersCaught: number;
      encountersMissed: number;
      encountersSkipped: number;
      totalDeaths: number;
      gauntletSurvivors: number;
    };
  };
  winningTeam: WinningTeamExportMember[];
  bossBattles?: WinningRunBossExportEntry[];
  deaths?: WinningRunDeathExportEntry[];
}

/**
 * Derive a default Hall of Fame team list from the run's current active party.
 */
export function buildDefaultHallOfFameTeam(run: RunState): HallOfFameMember[] {
  const orderedIds = normalizePartyOrder(run.encounters, run.partyOrder);
  const members: HallOfFameMember[] = [];
  for (const locationId of orderedIds) {
    const rec = run.encounters[locationId];
    if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) continue;
    members.push({
      locationId,
      pokemonSlug: rec.pokemonSlug,
      nickname: rec.nickname,
      level: rec.level,
      survivedGauntlet: rec.status !== "dead",
      ability: rec.ability ?? null,
      nature: rec.nature ?? null,
      heldItem: rec.heldItem ?? null,
      moves: rec.moves ? [...rec.moves] : [],
    });
  }
  return members;
}

/**
 * Build the structured `lockelab-winning-run/v1` export payload for a completed run.
 */
export function buildWinningRunExport(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  options: WinningRunExportOptions = DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
): WinningRunExportV1 {
  const hof = run.hallOfFame;
  const teamSource = hof?.team ?? buildDefaultHallOfFameTeam(run);

  let encountersCaught = 0;
  let encountersMissed = 0;
  let encountersSkipped = 0;
  let deadEncounters = 0;

  for (const rec of Object.values(run.encounters)) {
    if (rec.outcome === "caught" && rec.pokemonSlug) {
      encountersCaught += 1;
      if (rec.status === "dead") {
        deadEncounters += 1;
      }
    } else if (rec.outcome === "missed") {
      encountersMissed += 1;
    } else if (rec.outcome === "skipped") {
      encountersSkipped += 1;
    }
  }

  // Count any gauntlet deaths that weren't already marked dead in encounters
  const gauntletExtraDeaths = teamSource.filter((m) => {
    if (m.survivedGauntlet) return false;
    const rec = run.encounters[m.locationId];
    return !rec || rec.status !== "dead";
  }).length;

  const winningTeam: WinningTeamExportMember[] = teamSource.map((member) => {
    const encounter = run.encounters[member.locationId];
    const entry: WinningTeamExportMember = {
      pokemonSlug: member.pokemonSlug,
      ...(!options.stripNicknames && member.nickname.trim()
        ? { nickname: member.nickname.trim() }
        : {}),
      level: member.level ?? encounter?.level ?? null,
      locationId: member.locationId,
      locationName: getLocationDisplayName(bundle, run, member.locationId),
      survivedGauntlet: member.survivedGauntlet,
    };

    if (options.includeBuilds) {
      const ability = member.ability ?? encounter?.ability ?? null;
      const nature = member.nature ?? encounter?.nature ?? null;
      const heldItem = member.heldItem ?? encounter?.heldItem ?? null;
      const moves = member.moves?.length
        ? member.moves
        : (encounter?.moves ?? []);
      entry.ability = ability;
      entry.nature = nature;
      entry.heldItem = heldItem;
      entry.moves = [...moves];
    }

    return entry;
  });

  const payload: WinningRunExportV1 = {
    schema: "lockelab-winning-run/v1",
    exportedAt: new Date().toISOString(),
    run: {
      id: run.id,
      name: run.name,
      gameId: bundle.meta.id,
      gameName: bundle.meta.name,
      generation: bundle.meta.generation,
      region: bundle.meta.region,
      startedAt: run.createdAt,
      completedAt: hof?.completedAt ?? new Date().toISOString(),
      championTrainerId: hof?.championTrainerId ?? null,
      rules: [...run.rules],
      ...(hof?.notes?.trim() ? { notes: hof.notes.trim() } : {}),
      summary: {
        badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
        totalBadges: dexIndex.gymLeaders.length || 8,
        encountersCaught,
        encountersMissed,
        encountersSkipped,
        totalDeaths: deadEncounters + gauntletExtraDeaths,
        gauntletSurvivors: winningTeam.filter((m) => m.survivedGauntlet).length,
      },
    },
    winningTeam,
  };

  if (options.includeBosses) {
    const displayedBosses = getDisplayedBossEntries(bundle, dexIndex, run, {
      showLeague: true,
      showStoryBattles: true,
    });
    const bossBattles: WinningRunBossExportEntry[] = [];
    for (const { id, trainer } of displayedBosses) {
      const progress = run.beatenTrainers[id];
      if (!progress?.beaten) continue;
      const teamSlugs = (progress.teamLocationIds ?? [])
        .map((locId) => run.encounters[locId]?.pokemonSlug ?? null)
        .filter((slug): slug is string => Boolean(slug));
      const mvpSlug =
        progress.mvpLocationId
          ? (run.encounters[progress.mvpLocationId]?.pokemonSlug ?? null)
          : null;
      bossBattles.push({
        trainerId: id,
        trainerName: formatTrainerDisplayName(trainer),
        category: trainer.boss_category ?? (trainer.badge_number !== null ? "gym" : "boss"),
        teamSlugs,
        mvpSlug,
        ...(progress.notes?.trim() ? { notes: progress.notes.trim() } : {}),
        ...(progress.beatenAt ? { beatenAt: progress.beatenAt } : {}),
      });
    }
    payload.bossBattles = bossBattles;
  }

  if (options.includeDeaths) {
    const deaths: WinningRunDeathExportEntry[] = [];
    const includedDeadLocs = new Set<string>();
    for (const [locationId, rec] of Object.entries(run.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug || rec.status !== "dead") {
        continue;
      }
      includedDeadLocs.add(locationId);
      deaths.push({
        pokemonSlug: rec.pokemonSlug,
        ...(!options.stripNicknames && rec.nickname.trim()
          ? { nickname: rec.nickname.trim() }
          : {}),
        level: rec.level,
        locationId,
        locationName: getLocationDisplayName(bundle, run, locationId),
        note: rec.deathNote.trim(),
      });
    }
    for (const member of teamSource) {
      if (member.survivedGauntlet || includedDeadLocs.has(member.locationId)) {
        continue;
      }
      deaths.push({
        pokemonSlug: member.pokemonSlug,
        ...(!options.stripNicknames && member.nickname.trim()
          ? { nickname: member.nickname.trim() }
          : {}),
        level: member.level,
        locationId: member.locationId,
        locationName: getLocationDisplayName(bundle, run, member.locationId),
        note: "Fell during the final gauntlet",
      });
    }
    payload.deaths = deaths;
  }

  return payload;
}

/**
 * Serialize a winning run export to pretty-printed JSON.
 */
export function serializeWinningRunExport(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  options: WinningRunExportOptions = DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
): string {
  return JSON.stringify(
    buildWinningRunExport(bundle, dexIndex, run, options),
    null,
    2,
  );
}

/**
 * Build a clean filename for a Hall of Fame / Winning Run JSON export.
 */
export function getWinningRunExportFilename(
  bundle: GameBundle,
  run: RunState,
): string {
  const gameSlug = normalizeSlug(bundle.meta.id) || "game";
  const runSlug = normalizeSlug(run.name) || "run";
  return `${gameSlug}-${runSlug}-hof.json`;
}
