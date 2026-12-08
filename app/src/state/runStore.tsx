import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import type {
  CustomLocation,
  EncounterOutcome,
  EncounterRecord,
  HallOfFameMember,
  HallOfFameRecord,
  PersistedRunsV1,
  PokemonStatus,
  RunState,
  TrainerProgress,
} from "../types/run";
import { isPlainObject } from "./guards";
import { loadJson, saveJson } from "./storage";

export const RUNS_STORAGE_KEY = "lockelab:runs:v1";
export const LEGACY_RUNS_STORAGE_KEY = "catchem:runs:v1";
const TAB_STORAGE_KEY_PREFIX = "lockelab:tabs:v1:";
const LEGACY_TAB_STORAGE_KEY_PREFIX = "catchem:tabs:v1:";

const EMPTY_PERSISTED_RUNS: PersistedRunsV1 = {
  version: 1,
  activeRunId: null,
  runs: [],
};

const MAX_PARTY_SIZE = 6;
const VALID_OUTCOMES: ReadonlySet<EncounterOutcome> = new Set([
  "caught",
  "missed",
  "skipped",
]);
const VALID_STATUSES: ReadonlySet<PokemonStatus> = new Set([
  "party",
  "box",
  "dead",
]);

function generateRunId(): string {
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function isStatSpread(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const keys = ["hp", "attack", "defense", "sp_atk", "sp_def", "speed"];
  return keys.every(
    (k) => typeof value[k] === "number" && Number.isFinite(value[k]),
  );
}

function isEncounterRecord(value: unknown): value is EncounterRecord {
  if (!isPlainObject(value)) return false;
  const baseValid =
    typeof value.locationId === "string" &&
    typeof value.outcome === "string" &&
    VALID_OUTCOMES.has(value.outcome as EncounterOutcome) &&
    (value.pokemonSlug === null || typeof value.pokemonSlug === "string") &&
    typeof value.nickname === "string" &&
    (value.level === null ||
      (typeof value.level === "number" && Number.isFinite(value.level))) &&
    typeof value.status === "string" &&
    VALID_STATUSES.has(value.status as PokemonStatus) &&
    typeof value.deathNote === "string" &&
    typeof value.caughtAt === "string";
  if (!baseValid) return false;

  if (
    (["ability", "nature", "heldItem"] as const).some(
      (k) => value[k] !== undefined && value[k] !== null && typeof value[k] !== "string",
    )
  ) {
    return false;
  }
  if (
    value.moves !== undefined &&
    (!Array.isArray(value.moves) ||
      !value.moves.every((m) => typeof m === "string"))
  ) {
    return false;
  }
  if (value.ivs !== undefined && !isStatSpread(value.ivs)) {
    return false;
  }
  if (value.evs !== undefined && !isStatSpread(value.evs)) {
    return false;
  }
  if (value.saveIdentity !== undefined && typeof value.saveIdentity !== "string") {
    return false;
  }
  return true;
}

function cloneEncounterRecord(entry: EncounterRecord): EncounterRecord {
  return {
    ...entry,
    ...(entry.moves !== undefined ? { moves: [...entry.moves] } : {}),
    ...(entry.ivs !== undefined ? { ivs: { ...entry.ivs } } : {}),
    ...(entry.evs !== undefined ? { evs: { ...entry.evs } } : {}),
  };
}

function isTrainerProgress(value: unknown): value is TrainerProgress {
  if (!isPlainObject(value)) return false;
  if (typeof value.beaten !== "boolean") return false;
  if (value.notes !== undefined && typeof value.notes !== "string") return false;
  if (
    value.teamLocationIds !== undefined &&
    (!Array.isArray(value.teamLocationIds) ||
      !value.teamLocationIds.every((id) => typeof id === "string"))
  ) {
    return false;
  }
  if (
    value.mvpLocationId !== undefined &&
    value.mvpLocationId !== null &&
    typeof value.mvpLocationId !== "string"
  ) {
    return false;
  }
  if (value.beatenAt !== undefined && typeof value.beatenAt !== "string") {
    return false;
  }
  return true;
}

function cloneTrainerProgress(entry: TrainerProgress): TrainerProgress {
  return {
    beaten: entry.beaten,
    ...(entry.notes !== undefined ? { notes: entry.notes } : {}),
    ...(entry.teamLocationIds !== undefined
      ? { teamLocationIds: [...entry.teamLocationIds] }
      : {}),
    ...(entry.mvpLocationId !== undefined
      ? { mvpLocationId: entry.mvpLocationId }
      : {}),
    ...(entry.beatenAt !== undefined ? { beatenAt: entry.beatenAt } : {}),
  };
}

function isHallOfFameMember(value: unknown): value is HallOfFameMember {
  if (!isPlainObject(value)) return false;
  if (
    typeof value.locationId !== "string" ||
    typeof value.pokemonSlug !== "string" ||
    typeof value.nickname !== "string" ||
    (value.level !== null &&
      (typeof value.level !== "number" || !Number.isFinite(value.level))) ||
    typeof value.survivedGauntlet !== "boolean"
  ) {
    return false;
  }
  if (
    (["ability", "nature", "heldItem"] as const).some(
      (k) => value[k] !== undefined && value[k] !== null && typeof value[k] !== "string",
    )
  ) {
    return false;
  }
  if (
    value.moves !== undefined &&
    (!Array.isArray(value.moves) || !value.moves.every((m) => typeof m === "string"))
  ) {
    return false;
  }
  return true;
}

function isHallOfFameRecord(value: unknown): value is HallOfFameRecord {
  if (!isPlainObject(value)) return false;
  if (typeof value.completedAt !== "string") return false;
  if (value.championTrainerId !== null && typeof value.championTrainerId !== "string") {
    return false;
  }
  if (value.notes !== undefined && typeof value.notes !== "string") {
    return false;
  }
  if (!Array.isArray(value.team) || !value.team.every(isHallOfFameMember)) {
    return false;
  }
  return true;
}

function cloneHallOfFameRecord(record: HallOfFameRecord): HallOfFameRecord {
  return {
    completedAt: record.completedAt,
    championTrainerId: record.championTrainerId,
    ...(record.notes !== undefined ? { notes: record.notes } : {}),
    team: record.team.map((member) => ({
      ...member,
      ...(member.moves !== undefined ? { moves: [...member.moves] } : {}),
    })),
  };
}

function isCustomLocation(value: unknown): value is CustomLocation {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0
  );
}

function validateAndCloneRunFields(
  raw: unknown,
): { ok: true; data: Omit<RunState, "id" | "createdAt"> & { id?: string; createdAt?: string } } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Run data must be a JSON object." };
  }
  if (typeof raw.gameId !== "string" || raw.gameId.trim().length === 0) {
    return { ok: false, error: "Missing or invalid 'gameId' field." };
  }
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
    return { ok: false, error: "Missing or invalid 'name' field." };
  }
  if (
    !Array.isArray(raw.rules) ||
    !raw.rules.every((rule) => typeof rule === "string")
  ) {
    return { ok: false, error: "Missing or invalid 'rules' array." };
  }
  if (!isPlainObject(raw.encounters)) {
    return { ok: false, error: "Missing or invalid 'encounters' object." };
  }
  if (!isPlainObject(raw.beatenTrainers)) {
    return { ok: false, error: "Missing or invalid 'beatenTrainers' object." };
  }

  const encounters: Record<string, EncounterRecord> = {};
  for (const [locationId, entry] of Object.entries(raw.encounters)) {
    if (!isEncounterRecord(entry)) {
      return {
        ok: false,
        error: `Invalid encounter record for location '${locationId}'.`,
      };
    }
    encounters[locationId] = cloneEncounterRecord(entry);
  }

  const beatenTrainers: Record<string, TrainerProgress> = {};
  for (const [trainerId, entry] of Object.entries(raw.beatenTrainers)) {
    if (!isTrainerProgress(entry)) {
      return {
        ok: false,
        error: `Invalid trainer progress for trainer '${trainerId}'.`,
      };
    }
    beatenTrainers[trainerId] = cloneTrainerProgress(entry);
  }

  let customLocations: CustomLocation[] | undefined;
  if (raw.customLocations !== undefined) {
    if (!Array.isArray(raw.customLocations)) {
      return {
        ok: false,
        error: "Invalid 'customLocations' array.",
      };
    }
    const seenIds = new Set<string>();
    customLocations = [];
    for (const item of raw.customLocations) {
      if (!isCustomLocation(item)) {
        return {
          ok: false,
          error: "Invalid entry in 'customLocations'.",
        };
      }
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        customLocations.push({ id: item.id, name: item.name.trim() });
      }
    }
  }

  let partyOrder: string[] | undefined;
  if (raw.partyOrder !== undefined) {
    if (
      !Array.isArray(raw.partyOrder) ||
      !raw.partyOrder.every((id) => typeof id === "string")
    ) {
      return {
        ok: false,
        error: "Invalid 'partyOrder' array.",
      };
    }
    const seenPartyIds = new Set<string>();
    partyOrder = [];
    for (const id of raw.partyOrder) {
      if (id.trim().length > 0 && !seenPartyIds.has(id)) {
        seenPartyIds.add(id);
        partyOrder.push(id);
      }
    }
  }

  const candidateOrder = normalizePartyOrder(encounters, partyOrder);
  if (candidateOrder.length > MAX_PARTY_SIZE) {
    for (const overflowLocationId of candidateOrder.slice(MAX_PARTY_SIZE)) {
      const overflowRecord = encounters[overflowLocationId];
      if (overflowRecord) {
        encounters[overflowLocationId] = {
          ...overflowRecord,
          status: "box",
        };
      }
    }
  }
  const normalizedPartyOrder = normalizePartyOrder(encounters, partyOrder);

  let hallOfFame: HallOfFameRecord | undefined;
  if (raw.hallOfFame !== undefined) {
    if (!isHallOfFameRecord(raw.hallOfFame)) {
      return {
        ok: false,
        error: "Invalid 'hallOfFame' record.",
      };
    }
    hallOfFame = cloneHallOfFameRecord(raw.hallOfFame);
  }

  return {
    ok: true,
    data: {
      id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : undefined,
      createdAt:
        typeof raw.createdAt === "string" && raw.createdAt.length > 0
          ? raw.createdAt
          : undefined,
      name: raw.name,
      gameId: raw.gameId,
      rules: [...raw.rules],
      encounters,
      beatenTrainers,
      ...(customLocations !== undefined ? { customLocations } : {}),
      ...(partyOrder !== undefined || normalizedPartyOrder.length > 0
        ? { partyOrder: normalizedPartyOrder }
        : {}),
      ...(hallOfFame !== undefined ? { hallOfFame } : {}),
    },
  };
}

/** Build a `RunState` from validated fields, filling in the id and a missing timestamp. */
function toRunState(
  data: Omit<RunState, "id" | "createdAt"> & { createdAt?: string },
  id: string,
): RunState {
  return { ...data, id, createdAt: data.createdAt ?? new Date().toISOString() };
}

/**
 * Build a deduplicated, valid list of party locationIds preserving any existing
 * custom ordering and appending newly added party members in caughtAt order.
 */
export function normalizePartyOrder(
  encounters: Record<string, EncounterRecord>,
  existingOrder?: string[],
): string[] {
  const partyMap = new Map<string, EncounterRecord>();
  for (const [locationId, record] of Object.entries(encounters)) {
    if (record.outcome === "caught" && record.status === "party") {
      partyMap.set(locationId, record);
    }
  }

  const ordered: string[] = [];
  const seen = new Set<string>();
  if (existingOrder) {
    for (const id of existingOrder) {
      if (partyMap.has(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
  }

  const remaining = Array.from(partyMap.entries())
    .filter(([id]) => !seen.has(id))
    .sort(([, a], [, b]) => a.caughtAt.localeCompare(b.caughtAt));

  for (const [id] of remaining) {
    ordered.push(id);
  }

  return ordered;
}

/**
 * Sort an array of party items according to `run.partyOrder`, falling back to
 * `caughtAt` order for any members not listed yet.
 */
export function sortPartyByOrder<
  T extends { locationId: string; caughtAt?: string; record?: { caughtAt: string } },
>(items: T[], partyOrder?: string[]): T[] {
  const indexMap = new Map<string, number>();
  if (partyOrder) {
    partyOrder.forEach((id, idx) => indexMap.set(id, idx));
  }
  return [...items].sort((a, b) => {
    const idxA = indexMap.get(a.locationId);
    const idxB = indexMap.get(b.locationId);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    const ca = a.caughtAt ?? a.record?.caughtAt ?? "";
    const cb = b.caughtAt ?? b.record?.caughtAt ?? "";
    return ca.localeCompare(cb);
  });
}

/**
 * Count caught party Pokémon in a run's encounter map, optionally excluding one location.
 */
export function countPartyMembers(
  encounters: Record<string, EncounterRecord>,
  excludeLocationId?: string,
): number {
  let count = 0;
  for (const [locationId, record] of Object.entries(encounters)) {
    if (locationId === excludeLocationId) continue;
    if (record.outcome === "caught" && record.status === "party") {
      count += 1;
    }
  }
  return count;
}

function withEncounters(
  run: RunState,
  encounters: Record<string, EncounterRecord>,
  partyOrder = run.partyOrder,
): RunState {
  return {
    ...run,
    encounters,
    partyOrder: normalizePartyOrder(encounters, partyOrder),
  };
}

/**
 * Update the currently active run in state, returning state unchanged if no active run exists.
 */
function updateActiveRun(
  state: PersistedRunsV1,
  updater: (run: RunState) => RunState,
): PersistedRunsV1 {
  if (state.activeRunId === null) {
    return state;
  }
  let changed = false;
  const nextRuns = state.runs.map((run) => {
    if (run.id !== state.activeRunId) return run;
    const updated = updater(run);
    if (updated !== run) {
      changed = true;
    }
    return updated;
  });
  return changed ? { ...state, runs: nextRuns } : state;
}

/**
 * Create a new blank Nuzlocke run with a unique id and ISO timestamp.
 */
export function createNewRun(
  gameId: string,
  name: string,
  defaultRules: string[],
): RunState {
  return {
    id: generateRunId(),
    name,
    gameId,
    createdAt: new Date().toISOString(),
    rules: [...defaultRules],
    encounters: {},
    beatenTrainers: {},
  };
}

export type RunAction =
  | { type: "CREATE_RUN"; run: RunState }
  | { type: "SELECT_RUN"; runId: string }
  | { type: "RENAME_RUN"; runId: string; name: string }
  | { type: "DELETE_RUN"; runId: string }
  | { type: "SET_RULES"; rules: string[] }
  | { type: "UPSERT_ENCOUNTER"; record: EncounterRecord }
  | { type: "DELETE_ENCOUNTER"; locationId: string }
  | {
      type: "SET_POKEMON_STATUS";
      locationId: string;
      status: PokemonStatus;
      deathNote?: string;
    }
  | {
      type: "EVOLVE_ENCOUNTER";
      locationId: string;
      newPokemonSlug: string;
      validAbilities?: string[];
    }
  | {
      type: "SET_TRAINER_BEATEN";
      trainerId: string;
      beaten: boolean;
      notes?: string;
    }
  | {
      type: "SET_TRAINER_VICTORY_DETAILS";
      trainerId: string;
      teamLocationIds?: string[];
      mvpLocationId?: string | null;
      notes?: string;
    }
  | { type: "SET_HALL_OF_FAME"; record: HallOfFameRecord }
  | { type: "CLEAR_HALL_OF_FAME" }
  | { type: "ADD_CUSTOM_LOCATION"; location: CustomLocation }
  | { type: "REMOVE_CUSTOM_LOCATION"; locationId: string }
  | {
      type: "SWAP_PARTY_MEMBER";
      incomingLocationId: string;
      outgoingLocationId: string;
    }
  | {
      type: "REORDER_PARTY";
      locationId: string;
      toIndex: number;
    }
  | { type: "IMPORT_RUN"; run: RunState }
  | { type: "SYNC_FROM_SAVE"; updatedRun: RunState; summaryLabel: string };

/**
 * Pure reducer managing all Nuzlocke runs and the active run's encounters/trainers.
 */
export function runReducer(
  state: PersistedRunsV1,
  action: RunAction,
): PersistedRunsV1 {
  switch (action.type) {
    case "CREATE_RUN": {
      return {
        ...state,
        activeRunId: action.run.id,
        runs: [...state.runs, action.run],
      };
    }

    case "SELECT_RUN": {
      if (!state.runs.some((run) => run.id === action.runId)) {
        return state;
      }
      return {
        ...state,
        activeRunId: action.runId,
      };
    }

    case "RENAME_RUN": {
      const trimmed = action.name.trim();
      if (!trimmed) {
        return state;
      }
      return {
        ...state,
        runs: state.runs.map((run) =>
          run.id === action.runId ? { ...run, name: trimmed } : run,
        ),
      };
    }

    case "DELETE_RUN": {
      const remaining = state.runs.filter((run) => run.id !== action.runId);
      const nextActiveRunId =
        state.activeRunId === action.runId
          ? (remaining[0]?.id ?? null)
          : state.activeRunId;
      return {
        ...state,
        activeRunId: nextActiveRunId,
        runs: remaining,
      };
    }

    case "SET_RULES": {
      return updateActiveRun(state, (run) => ({
        ...run,
        rules: [...action.rules],
      }));
    }

    case "UPSERT_ENCOUNTER": {
      return updateActiveRun(state, (run) => {
        const nextRecord: EncounterRecord = { ...action.record };
        if (
          nextRecord.outcome === "caught" &&
          nextRecord.status === "party" &&
          countPartyMembers(run.encounters, nextRecord.locationId) >=
            MAX_PARTY_SIZE
        ) {
          nextRecord.status = "box";
        }
        return withEncounters(run, {
          ...run.encounters,
          [nextRecord.locationId]: nextRecord,
        });
      });
    }

    case "DELETE_ENCOUNTER": {
      return updateActiveRun(state, (run) => {
        if (!(action.locationId in run.encounters)) {
          return run;
        }
        const nextEncounters = { ...run.encounters };
        delete nextEncounters[action.locationId];
        return withEncounters(run, nextEncounters);
      });
    }

    case "SET_POKEMON_STATUS": {
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.locationId];
        if (!existing) {
          return run;
        }
        const nextStatus =
          action.status === "party" &&
          countPartyMembers(run.encounters, action.locationId) >= MAX_PARTY_SIZE
            ? "box"
            : action.status;
        const nextDeathNote =
          nextStatus === "dead" && action.deathNote !== undefined
            ? action.deathNote
            : existing.deathNote;
        return withEncounters(run, {
          ...run.encounters,
          [action.locationId]: {
            ...existing,
            status: nextStatus,
            deathNote: nextDeathNote,
          },
        });
      });
    }

    case "EVOLVE_ENCOUNTER": {
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.locationId];
        if (!existing) {
          return run;
        }
        const shouldClearAbility =
          action.validAbilities !== undefined &&
          existing.ability !== undefined &&
          existing.ability !== null &&
          !action.validAbilities.includes(existing.ability);
        return {
          ...run,
          encounters: {
            ...run.encounters,
            [action.locationId]: {
              ...existing,
              pokemonSlug: action.newPokemonSlug,
              ...(shouldClearAbility ? { ability: null } : {}),
            },
          },
        };
      });
    }

    case "SET_TRAINER_BEATEN": {
      return updateActiveRun(state, (run) => {
        const existing = run.beatenTrainers[action.trainerId];
        const nextNotes =
          action.notes !== undefined ? action.notes : existing?.notes;
        const nextBeatenAt = action.beaten
          ? (existing?.beatenAt ?? new Date().toISOString())
          : existing?.beatenAt;
        const nextProgress: TrainerProgress = {
          beaten: action.beaten,
          ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
          ...(existing?.teamLocationIds !== undefined
            ? { teamLocationIds: [...existing.teamLocationIds] }
            : {}),
          ...(existing?.mvpLocationId !== undefined
            ? { mvpLocationId: existing.mvpLocationId }
            : {}),
          ...(nextBeatenAt !== undefined ? { beatenAt: nextBeatenAt } : {}),
        };
        return {
          ...run,
          beatenTrainers: {
            ...run.beatenTrainers,
            [action.trainerId]: nextProgress,
          },
        };
      });
    }

    case "SET_TRAINER_VICTORY_DETAILS": {
      return updateActiveRun(state, (run) => {
        const existing = run.beatenTrainers[action.trainerId];
        const nextTeam =
          action.teamLocationIds !== undefined
            ? Array.from(new Set(action.teamLocationIds))
            : existing?.teamLocationIds;
        const nextMvp =
          action.mvpLocationId !== undefined
            ? action.mvpLocationId
            : existing?.mvpLocationId;
        const trimmedNotes =
          action.notes !== undefined ? action.notes.trim() : existing?.notes;
        const nextProgress: TrainerProgress = {
          beaten: true,
          beatenAt: existing?.beatenAt ?? new Date().toISOString(),
          ...(trimmedNotes ? { notes: trimmedNotes } : {}),
          ...(nextTeam !== undefined ? { teamLocationIds: nextTeam } : {}),
          ...(nextMvp !== undefined ? { mvpLocationId: nextMvp } : {}),
        };
        return {
          ...run,
          beatenTrainers: {
            ...run.beatenTrainers,
            [action.trainerId]: nextProgress,
          },
        };
      });
    }

    case "SET_HALL_OF_FAME": {
      return updateActiveRun(state, (run) => ({
        ...run,
        hallOfFame: cloneHallOfFameRecord(action.record),
      }));
    }

    case "CLEAR_HALL_OF_FAME": {
      return updateActiveRun(state, (run) => {
        if (!run.hallOfFame) return run;
        const next = { ...run };
        delete next.hallOfFame;
        return next;
      });
    }

    case "ADD_CUSTOM_LOCATION": {
      return updateActiveRun(state, (run) => {
        const existing = run.customLocations ?? [];
        const trimmedName = action.location.name.trim();
        if (
          !action.location.id.trim() ||
          !trimmedName ||
          existing.some((loc) => loc.id === action.location.id)
        ) {
          return run;
        }
        return {
          ...run,
          customLocations: [
            ...existing,
            { id: action.location.id, name: trimmedName },
          ],
        };
      });
    }

    case "REMOVE_CUSTOM_LOCATION": {
      return updateActiveRun(state, (run) => {
        const existing = run.customLocations ?? [];
        if (!existing.some((loc) => loc.id === action.locationId)) {
          return run;
        }
        const nextLocations = existing.filter(
          (loc) => loc.id !== action.locationId,
        );
        if (action.locationId in run.encounters) {
          const nextEncounters = { ...run.encounters };
          delete nextEncounters[action.locationId];
          return withEncounters(
            { ...run, customLocations: nextLocations },
            nextEncounters,
          );
        }
        return {
          ...run,
          customLocations: nextLocations,
        };
      });
    }

    case "SWAP_PARTY_MEMBER": {
      return updateActiveRun(state, (run) => {
        const incoming = run.encounters[action.incomingLocationId];
        const outgoing = run.encounters[action.outgoingLocationId];
        if (
          !incoming ||
          !outgoing ||
          action.incomingLocationId === action.outgoingLocationId ||
          incoming.outcome !== "caught" ||
          incoming.status !== "box" ||
          outgoing.outcome !== "caught" ||
          outgoing.status !== "party"
        ) {
          return run;
        }
        const prevOrder = normalizePartyOrder(run.encounters, run.partyOrder);
        const nextEncounters = {
          ...run.encounters,
          [action.outgoingLocationId]: {
            ...outgoing,
            status: "box" as const,
          },
          [action.incomingLocationId]: {
            ...incoming,
            status: "party" as const,
          },
        };
        const replacedOrder = prevOrder.map((id) =>
          id === action.outgoingLocationId ? action.incomingLocationId : id,
        );
        return withEncounters(run, nextEncounters, replacedOrder);
      });
    }

    case "REORDER_PARTY": {
      return updateActiveRun(state, (run) => {
        const currentOrder = normalizePartyOrder(run.encounters, run.partyOrder);
        const fromIndex = currentOrder.indexOf(action.locationId);
        if (fromIndex === -1) {
          return run;
        }
        const clampedTarget = Math.max(
          0,
          Math.min(action.toIndex, currentOrder.length - 1),
        );
        if (fromIndex === clampedTarget) {
          return run;
        }
        const nextOrder = [...currentOrder];
        const [moved] = nextOrder.splice(fromIndex, 1);
        nextOrder.splice(clampedTarget, 0, moved);
        return {
          ...run,
          partyOrder: nextOrder,
        };
      });
    }

    case "IMPORT_RUN": {
      const exists = state.runs.some((run) => run.id === action.run.id);
      const nextRuns = exists
        ? state.runs.map((run) =>
            run.id === action.run.id ? action.run : run,
          )
        : [...state.runs, action.run];
      return {
        ...state,
        activeRunId: action.run.id,
        runs: nextRuns,
      };
    }

    case "SYNC_FROM_SAVE": {
      const targetId = action.updatedRun.id;
      if (!state.runs.some((run) => run.id === targetId)) {
        return state;
      }
      const normalizedRun = withEncounters(
        action.updatedRun,
        action.updatedRun.encounters,
        action.updatedRun.partyOrder,
      );
      return {
        ...state,
        runs: state.runs.map((run) => (run.id === targetId ? normalizedRun : run)),
      };
    }

    default: {
      return state;
    }
  }
}

export interface UndoSnapshot {
  label: string;
  state: PersistedRunsV1;
}

export interface RunStoreInternalState {
  persisted: PersistedRunsV1;
  undoSnapshot: UndoSnapshot | null;
}

export type RunStoreAction =
  | RunAction
  | { type: "UNDO" }
  | { type: "CLEAR_UNDO" };

function encounterDisplayLabel(record: EncounterRecord, fallback: string): string {
  return record.nickname.trim() || record.pokemonSlug || fallback;
}

/**
 * Undo-aware wrapper around `runReducer` capturing in-memory snapshots for
 * destructive actions (`DELETE_RUN`, `DELETE_ENCOUNTER`, and overwriting an
 * existing caught encounter).
 */
export function runStoreReducer(
  state: RunStoreInternalState,
  action: RunStoreAction,
): RunStoreInternalState {
  if (action.type === "UNDO") {
    if (!state.undoSnapshot) {
      return state;
    }
    return {
      persisted: state.undoSnapshot.state,
      undoSnapshot: null,
    };
  }

  if (action.type === "CLEAR_UNDO") {
    if (!state.undoSnapshot) {
      return state;
    }
    return {
      ...state,
      undoSnapshot: null,
    };
  }

  const nextPersisted = runReducer(state.persisted, action);
  if (nextPersisted === state.persisted) {
    return state;
  }

  if (action.type === "DELETE_RUN") {
    const deleted = state.persisted.runs.find((r) => r.id === action.runId);
    if (deleted) {
      return {
        persisted: nextPersisted,
        undoSnapshot: {
          label: `Deleted "${deleted.name}"`,
          state: state.persisted,
        },
      };
    }
  }

  if (action.type === "DELETE_ENCOUNTER") {
    const activeRun = state.persisted.runs.find(
      (r) => r.id === state.persisted.activeRunId,
    );
    const existing = activeRun?.encounters[action.locationId];
    if (existing) {
      return {
        persisted: nextPersisted,
        undoSnapshot: {
          label: `Removed ${encounterDisplayLabel(existing, "encounter")}`,
          state: state.persisted,
        },
      };
    }
  }

  if (action.type === "UPSERT_ENCOUNTER") {
    const activeRun = state.persisted.runs.find(
      (r) => r.id === state.persisted.activeRunId,
    );
    const existing = activeRun?.encounters[action.record.locationId];
    const isDestructiveOverwrite =
      existing !== undefined &&
      existing.outcome === "caught" &&
      (existing.pokemonSlug !== action.record.pokemonSlug ||
        existing.outcome !== action.record.outcome ||
        existing.caughtAt !== action.record.caughtAt);
    if (isDestructiveOverwrite && existing) {
      return {
        persisted: nextPersisted,
        undoSnapshot: {
          label: `Replaced ${encounterDisplayLabel(existing, "encounter")}`,
          state: state.persisted,
        },
      };
    }
  }

  if (action.type === "SYNC_FROM_SAVE") {
    return {
      persisted: nextPersisted,
      undoSnapshot: {
        label: action.summaryLabel,
        state: state.persisted,
      },
    };
  }

  return {
    persisted: nextPersisted,
    undoSnapshot: action.type === "SELECT_RUN" ? state.undoSnapshot : null,
  };
}

function emptyRuns(): PersistedRunsV1 {
  return { ...EMPTY_PERSISTED_RUNS, runs: [] };
}

/**
 * Safely load persisted runs from `localStorage`, validating shape and falling back cleanly.
 */
export function loadPersistedRuns(): PersistedRunsV1 {
  return loadJson(
    RUNS_STORAGE_KEY,
    (raw) => {
      if (!raw) return emptyRuns();
      try {
        const parsed: unknown = JSON.parse(raw);
        if (
          !isPlainObject(parsed) ||
          parsed.version !== 1 ||
          !Array.isArray(parsed.runs)
        ) {
          return emptyRuns();
        }

        const runs: RunState[] = [];
        for (const item of parsed.runs) {
          const validated = validateAndCloneRunFields(item);
          if (validated.ok && validated.data.id) {
            runs.push(toRunState(validated.data, validated.data.id));
          }
        }

        const activeRunId =
          typeof parsed.activeRunId === "string" &&
          runs.some((run) => run.id === parsed.activeRunId)
            ? parsed.activeRunId
            : (runs[0]?.id ?? null);

        return { version: 1, activeRunId, runs };
      } catch {
        return emptyRuns();
      }
    },
    LEGACY_RUNS_STORAGE_KEY,
  );
}

/**
 * Safely persist runs state to `localStorage`.
 */
export function savePersistedRuns(state: PersistedRunsV1): void {
  saveJson(RUNS_STORAGE_KEY, state);
}

/**
 * Serialize a run into a pretty-printed versioned JSON string for export.
 */
export function exportRunToJson(run: RunState): string {
  return JSON.stringify(
    {
      format: "lockelab-run-v1",
      run,
    },
    null,
    2,
  );
}

/**
 * Serialize all persisted runs into a pretty-printed versioned JSON backup string.
 */
export function exportAllRunsToJson(state: PersistedRunsV1): string {
  return JSON.stringify(
    {
      format: "lockelab-runs-v1",
      exportedAt: new Date().toISOString(),
      activeRunId: state.activeRunId,
      runs: state.runs,
    },
    null,
    2,
  );
}

const ACCEPTED_RUN_EXPORT_FORMATS: ReadonlySet<unknown> = new Set([
  "lockelab-run-v1",
  "catchem-run-v1",
]);

/**
 * Parse and validate an imported run JSON string, assigning a fresh run id on success.
 */
export function parseImportedRunJson(
  raw: string,
): { ok: true; run: RunState } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: "Imported JSON must be an object." };
  }

  let candidate: unknown = parsed;
  if ("format" in parsed) {
    if (!ACCEPTED_RUN_EXPORT_FORMATS.has(parsed.format)) {
      return {
        ok: false,
        error: `Unsupported export format: '${String(parsed.format)}'.`,
      };
    }
    candidate = parsed.run;
  }

  const validated = validateAndCloneRunFields(candidate);
  if (!validated.ok) {
    return validated;
  }

  return {
    ok: true,
    run: toRunState(validated.data, generateRunId()),
  };
}

export interface RunStoreValue {
  state: PersistedRunsV1;
  runs: RunState[];
  activeRun: RunState | null;
  createRun: (gameId: string, name: string, defaultRules: string[]) => RunState;
  selectRun: (runId: string) => void;
  renameRun: (runId: string, name: string) => void;
  deleteRun: (runId: string) => void;
  setRules: (rules: string[]) => void;
  upsertEncounter: (record: EncounterRecord) => void;
  deleteEncounter: (locationId: string) => void;
  setPokemonStatus: (
    locationId: string,
    status: PokemonStatus,
    deathNote?: string,
  ) => void;
  swapPartyMember: (
    incomingLocationId: string,
    outgoingLocationId: string,
  ) => void;
  reorderParty: (locationId: string, toIndex: number) => void;
  evolveEncounter: (
    locationId: string,
    newPokemonSlug: string,
    validAbilities?: string[],
  ) => void;
  setTrainerBeaten: (
    trainerId: string,
    beaten: boolean,
    notes?: string,
  ) => void;
  setTrainerVictoryDetails: (
    trainerId: string,
    details: {
      teamLocationIds?: string[];
      mvpLocationId?: string | null;
      notes?: string;
    },
  ) => void;
  setHallOfFame: (record: HallOfFameRecord) => void;
  clearHallOfFame: () => void;
  addCustomLocation: (location: CustomLocation) => void;
  removeCustomLocation: (locationId: string) => void;
  importRunJson: (
    raw: string,
  ) => { ok: true; run: RunState } | { ok: false; error: string };
  importRunState: (run: RunState) => RunState;
  syncRunFromSave: (updatedRun: RunState, summaryLabel: string) => void;
  exportActiveRunJson: () => string | null;
  exportAllRunsJson: () => string;
  undo: () => void;
  undoLabel: string | null;
  clearUndo: () => void;
  partyCount: number;
}

const RunStoreContext = createContext<RunStoreValue | null>(null);

export interface RunProviderProps {
  children: ReactNode;
}

function initRunStoreState(): RunStoreInternalState {
  return {
    persisted: loadPersistedRuns(),
    undoSnapshot: null,
  };
}

/**
 * React context provider managing persisted Nuzlocke run state.
 */
export function RunProvider({ children }: RunProviderProps): ReactNode {
  const [storeState, dispatch] = useReducer(
    runStoreReducer,
    undefined,
    initRunStoreState,
  );
  const state = storeState.persisted;

  useEffect(() => {
    savePersistedRuns(state);
  }, [state]);

  const activeRun = useMemo(
    () => state.runs.find((run) => run.id === state.activeRunId) ?? null,
    [state.runs, state.activeRunId],
  );

  const partyCount = useMemo(
    () => (activeRun ? countPartyMembers(activeRun.encounters) : 0),
    [activeRun],
  );

  const actions = useMemo(
    () => ({
      createRun: (
        gameId: string,
        name: string,
        defaultRules: string[],
      ): RunState => {
        const run = createNewRun(gameId, name, defaultRules);
        dispatch({ type: "CREATE_RUN", run });
        return run;
      },
      selectRun: (runId: string) => dispatch({ type: "SELECT_RUN", runId }),
      renameRun: (runId: string, name: string) =>
        dispatch({ type: "RENAME_RUN", runId, name }),
      deleteRun: (runId: string) => {
        try {
          if (typeof globalThis !== "undefined" && globalThis.localStorage) {
            globalThis.localStorage.removeItem(`${TAB_STORAGE_KEY_PREFIX}${runId}`);
            globalThis.localStorage.removeItem(
              `${LEGACY_TAB_STORAGE_KEY_PREFIX}${runId}`,
            );
          }
        } catch {
          // Ignore storage errors in restricted environments
        }
        dispatch({ type: "DELETE_RUN", runId });
      },
      setRules: (rules: string[]) => dispatch({ type: "SET_RULES", rules }),
      upsertEncounter: (record: EncounterRecord) =>
        dispatch({ type: "UPSERT_ENCOUNTER", record }),
      deleteEncounter: (locationId: string) =>
        dispatch({ type: "DELETE_ENCOUNTER", locationId }),
      setPokemonStatus: (
        locationId: string,
        status: PokemonStatus,
        deathNote?: string,
      ) => dispatch({ type: "SET_POKEMON_STATUS", locationId, status, deathNote }),
      swapPartyMember: (
        incomingLocationId: string,
        outgoingLocationId: string,
      ) =>
        dispatch({
          type: "SWAP_PARTY_MEMBER",
          incomingLocationId,
          outgoingLocationId,
        }),
      reorderParty: (locationId: string, toIndex: number) =>
        dispatch({ type: "REORDER_PARTY", locationId, toIndex }),
      evolveEncounter: (
        locationId: string,
        newPokemonSlug: string,
        validAbilities?: string[],
      ) =>
        dispatch({
          type: "EVOLVE_ENCOUNTER",
          locationId,
          newPokemonSlug,
          validAbilities,
        }),
      setTrainerBeaten: (
        trainerId: string,
        beaten: boolean,
        notes?: string,
      ) => dispatch({ type: "SET_TRAINER_BEATEN", trainerId, beaten, notes }),
      setTrainerVictoryDetails: (
        trainerId: string,
        details: {
          teamLocationIds?: string[];
          mvpLocationId?: string | null;
          notes?: string;
        },
      ) =>
        dispatch({
          type: "SET_TRAINER_VICTORY_DETAILS",
          trainerId,
          teamLocationIds: details.teamLocationIds,
          mvpLocationId: details.mvpLocationId,
          notes: details.notes,
        }),
      setHallOfFame: (record: HallOfFameRecord) =>
        dispatch({ type: "SET_HALL_OF_FAME", record }),
      clearHallOfFame: () => dispatch({ type: "CLEAR_HALL_OF_FAME" }),
      addCustomLocation: (location: CustomLocation) =>
        dispatch({ type: "ADD_CUSTOM_LOCATION", location }),
      removeCustomLocation: (locationId: string) =>
        dispatch({ type: "REMOVE_CUSTOM_LOCATION", locationId }),
      importRunJson: (
        raw: string,
      ): { ok: true; run: RunState } | { ok: false; error: string } => {
        const result = parseImportedRunJson(raw);
        if (result.ok) {
          dispatch({ type: "IMPORT_RUN", run: result.run });
        }
        return result;
      },
      importRunState: (run: RunState): RunState => {
        const withId: RunState = { ...run, id: run.id || generateRunId() };
        dispatch({ type: "IMPORT_RUN", run: withId });
        return withId;
      },
      syncRunFromSave: (updatedRun: RunState, summaryLabel: string) =>
        dispatch({ type: "SYNC_FROM_SAVE", updatedRun, summaryLabel }),
      undo: () => dispatch({ type: "UNDO" }),
      clearUndo: () => dispatch({ type: "CLEAR_UNDO" }),
    }),
    [],
  );

  const value = useMemo<RunStoreValue>(
    () => ({
      state,
      runs: state.runs,
      activeRun,
      ...actions,
      exportActiveRunJson: () => (activeRun ? exportRunToJson(activeRun) : null),
      exportAllRunsJson: () => exportAllRunsToJson(state),
      undoLabel: storeState.undoSnapshot?.label ?? null,
      partyCount,
    }),
    [state, activeRun, actions, storeState.undoSnapshot, partyCount],
  );

  return (
    <RunStoreContext.Provider value={value}>
      {children}
    </RunStoreContext.Provider>
  );
}

/**
 * Access the Nuzlocke run store from inside a `RunProvider`.
 */
export function useRunStore(): RunStoreValue {
  const context = useContext(RunStoreContext);
  if (!context) {
    throw new Error("useRunStore must be used within a RunProvider");
  }
  return context;
}
