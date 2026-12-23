import { normalizeSlug } from "./format";
import { exportRunToJson, normalizePartyOrder, type RunExportOptions } from "../state/runStore";
import type { GameBundle } from "../types/bundle";
import {
  getRunAttemptNumber,
  type EndedRunMember,
  type HallOfFameMember,
  type RunState,
} from "../types/run";

export type RunSummaryOutcome = "champion" | "whiteout" | "abandoned";

export type RunSummaryExportOptions = Required<RunExportOptions>;
export type WinningRunExportOptions = RunSummaryExportOptions;

export const DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS: RunSummaryExportOptions = {
  stripNicknames: false,
};
export const DEFAULT_WINNING_RUN_EXPORT_OPTIONS: RunSummaryExportOptions = DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS;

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

export const serializeRunExport = (
  run: RunState,
  options: RunSummaryExportOptions = DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS,
): string => exportRunToJson(run, options);

export const getRunExportFilename = (bundle: GameBundle, run: RunState): string => {
  const game = normalizeSlug(bundle.meta.id) || "game";
  const name = normalizeSlug(run.name) || "run";
  const attempt = getRunAttemptNumber(run);
  return `${game}-${name}-attempt-${attempt}.json`;
};

export const serializeRunSummaryExport = serializeRunExport;
export const serializeWinningRunExport = serializeRunExport;
export const getRunSummaryExportFilename = getRunExportFilename;
export const getWinningRunExportFilename = getRunExportFilename;
