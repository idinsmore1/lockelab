import {
  formatTrainerDisplayName, getBadgesEarned, getDisplayedBossEntries, getLocationDisplayName, type DerivedDexIndex,
} from "./dex";
import { normalizeSlug } from "./format";
import { normalizePartyOrder } from "../state/runStore";
import type { GameBundle } from "../types/bundle";
import type { HallOfFameMember, RunState } from "../types/run";

export interface WinningRunExportOptions {
  includeBuilds: boolean; includeBosses: boolean; includeDeaths: boolean; stripNicknames: boolean;
}
export const DEFAULT_WINNING_RUN_EXPORT_OPTIONS: WinningRunExportOptions = {
  includeBuilds: true, includeBosses: true, includeDeaths: true, stripNicknames: false,
};
export interface WinningTeamExportMember {
  pokemonSlug: string; nickname?: string; level: number | null; locationId: string; locationName: string;
  survivedGauntlet: boolean; ability?: string | null; nature?: string | null; heldItem?: string | null; moves?: string[];
}
export interface WinningRunBossExportEntry {
  trainerId: string; trainerName: string; category: string; teamSlugs: string[];
  mvpSlug: string | null; notes?: string; beatenAt?: string;
}
export interface WinningRunDeathExportEntry {
  pokemonSlug: string; nickname?: string; level: number | null; locationId: string; locationName: string; note: string;
}
export interface WinningRunExportV1 {
  schema: "lockelab-winning-run/v1"; exportedAt: string;
  run: {
    id: string; name: string; gameId: string; gameName: string; generation: number; region: string;
    startedAt: string; completedAt: string; championTrainerId: string | null; rules: string[]; notes?: string;
    summary: {
      badgesEarned: number; totalBadges: number; encountersCaught: number; encountersMissed: number;
      encountersSkipped: number; totalDeaths: number; gauntletSurvivors: number;
    };
  };
  winningTeam: WinningTeamExportMember[]; bossBattles?: WinningRunBossExportEntry[]; deaths?: WinningRunDeathExportEntry[];
}

export function buildDefaultHallOfFameTeam(run: RunState): HallOfFameMember[] {
  const members: HallOfFameMember[] = [];
  for (const locationId of normalizePartyOrder(run.encounters, run.partyOrder)) {
    const rec = run.encounters[locationId];
    if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) continue;
    members.push({
      locationId, pokemonSlug: rec.pokemonSlug, nickname: rec.nickname, level: rec.level,
      survivedGauntlet: rec.status !== "dead", ability: rec.ability ?? null, nature: rec.nature ?? null,
      heldItem: rec.heldItem ?? null, moves: rec.moves ? [...rec.moves] : [],
    });
  }
  return members;
}

export function buildWinningRunExport(
  bundle: GameBundle, dexIndex: DerivedDexIndex, run: RunState,
  options: WinningRunExportOptions = DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
): WinningRunExportV1 {
  const hof = run.hallOfFame;
  const teamSource = hof?.team ?? buildDefaultHallOfFameTeam(run);
  const nickField = (nick: string) => (!options.stripNicknames && nick.trim() ? { nickname: nick.trim() } : {});

  let encountersCaught = 0, encountersMissed = 0, encountersSkipped = 0, deadEncounters = 0;
  for (const rec of Object.values(run.encounters)) {
    if (rec.outcome === "caught" && rec.pokemonSlug) {
      encountersCaught += 1;
      if (rec.status === "dead") deadEncounters += 1;
    } else if (rec.outcome === "missed") encountersMissed += 1;
    else if (rec.outcome === "skipped") encountersSkipped += 1;
  }

  const gauntletExtraDeaths = teamSource.filter((m) => !m.survivedGauntlet && run.encounters[m.locationId]?.status !== "dead").length;
  const winningTeam: WinningTeamExportMember[] = teamSource.map((m) => {
    const enc = run.encounters[m.locationId];
    return {
      pokemonSlug: m.pokemonSlug, ...nickField(m.nickname), level: m.level ?? enc?.level ?? null,
      locationId: m.locationId, locationName: getLocationDisplayName(bundle, run, m.locationId),
      survivedGauntlet: m.survivedGauntlet,
      ...(options.includeBuilds ? {
        ability: m.ability ?? enc?.ability ?? null, nature: m.nature ?? enc?.nature ?? null,
        heldItem: m.heldItem ?? enc?.heldItem ?? null, moves: [...(m.moves?.length ? m.moves : (enc?.moves ?? []))],
      } : {}),
    };
  });

  const payload: WinningRunExportV1 = {
    schema: "lockelab-winning-run/v1", exportedAt: new Date().toISOString(),
    run: {
      id: run.id, name: run.name, gameId: bundle.meta.id, gameName: bundle.meta.name,
      generation: bundle.meta.generation, region: bundle.meta.region, startedAt: run.createdAt,
      completedAt: hof?.completedAt ?? new Date().toISOString(), championTrainerId: hof?.championTrainerId ?? null,
      rules: [...run.rules], ...(hof?.notes?.trim() ? { notes: hof.notes.trim() } : {}),
      summary: {
        badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers), totalBadges: dexIndex.gymLeaders.length || 8,
        encountersCaught, encountersMissed, encountersSkipped, totalDeaths: deadEncounters + gauntletExtraDeaths,
        gauntletSurvivors: winningTeam.filter((m) => m.survivedGauntlet).length,
      },
    },
    winningTeam,
  };

  if (options.includeBosses) {
    const bossBattles: WinningRunBossExportEntry[] = [];
    for (const { id, trainer } of getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: true, showStoryBattles: true })) {
      const p = run.beatenTrainers[id];
      if (!p?.beaten) continue;
      bossBattles.push({
        trainerId: id, trainerName: formatTrainerDisplayName(trainer),
        category: trainer.boss_category ?? (trainer.badge_number !== null ? "gym" : "boss"),
        teamSlugs: (p.teamLocationIds ?? []).map((locId) => run.encounters[locId]?.pokemonSlug ?? null).filter((s): s is string => Boolean(s)),
        mvpSlug: p.mvpLocationId ? (run.encounters[p.mvpLocationId]?.pokemonSlug ?? null) : null,
        ...(p.notes?.trim() ? { notes: p.notes.trim() } : {}), ...(p.beatenAt ? { beatenAt: p.beatenAt } : {}),
      });
    }
    payload.bossBattles = bossBattles;
  }

  if (options.includeDeaths) {
    const deaths: WinningRunDeathExportEntry[] = [];
    const seen = new Set<string>();
    for (const [locationId, rec] of Object.entries(run.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug || rec.status !== "dead") continue;
      seen.add(locationId);
      deaths.push({
        pokemonSlug: rec.pokemonSlug, ...nickField(rec.nickname), level: rec.level,
        locationId, locationName: getLocationDisplayName(bundle, run, locationId), note: rec.deathNote.trim(),
      });
    }
    for (const m of teamSource) {
      if (m.survivedGauntlet || seen.has(m.locationId)) continue;
      deaths.push({
        pokemonSlug: m.pokemonSlug, ...nickField(m.nickname), level: m.level,
        locationId: m.locationId, locationName: getLocationDisplayName(bundle, run, m.locationId), note: "Fell during the final gauntlet",
      });
    }
    payload.deaths = deaths;
  }

  return payload;
}

export const serializeWinningRunExport = (
  bundle: GameBundle, dexIndex: DerivedDexIndex, run: RunState,
  options: WinningRunExportOptions = DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
): string => JSON.stringify(buildWinningRunExport(bundle, dexIndex, run, options), null, 2);

export const getWinningRunExportFilename = (bundle: GameBundle, run: RunState): string =>
  `${normalizeSlug(bundle.meta.id) || "game"}-${normalizeSlug(run.name) || "run"}-hof.json`;
