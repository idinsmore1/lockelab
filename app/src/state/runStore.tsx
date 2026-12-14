import { saveLifecycleStore } from "../data/save/lifecycle";
import { CloudContext } from "../sync/context";
import { useCloudRuns } from "../sync/useCloudRuns";
import { deepEqual, mergeRun } from "../sync/merge";
import { guests } from "../sync/projection";
import { createContext, useCallback, useRef, useContext, useEffect, useMemo, useReducer, type ReactNode, useState } from "react";
import {
  CURRENT_RUN_SCHEMA_VERSION,
  LOCKABLE_ENCOUNTER_FIELDS,
  type AcceptedSaveFingerprint,
  type ConfirmedSaveMatch,
  type CustomLocation,
  type EncounterFieldLocks,
  type EncounterOutcome,
  type EncounterRecord,
  type EndedRunMember,
  type EndedRunRecord,
  type HallOfFameMember,
  type HallOfFameRecord,
  type LockableEncounterField,
  type PersistedRunsV1,
  type PlayerGender,
  type PokemonStatus,
  type RunState,
  type TrainerProgress,
} from "../types/run";
import type { StatSpread } from "../types/bundle";
import { isFiniteNum, isOptNullStr, isOptStr, isPlainObject, isSafeKey, isStrArr } from "./guards";
import { CALC_DRAFTS_STORAGE_PREFIX } from "./calcDrafts";
import { exportAllRunsToJson, listStorageKeys, loadJson, readWithLegacyMigration, removeStorageKeys, saveJson, saveRaw } from "./storage";

export const RUNS_STORAGE_KEY = "lockelab:runs:v1";
export const LEGACY_RUNS_STORAGE_KEY = "catchem:runs:v1";
/** Raw payloads with an unreadable list are copied here before being overwritten. */
export const RUNS_RECOVERY_KEY_PREFIX = "lockelab:runs:v1:recovery:";
const MAX_RECOVERY_COPIES = 3;
const TAB_PREFIX = "lockelab:tabs:v1:";
const LEGACY_TAB_PREFIX = "catchem:tabs:v1:";

const MAX_PARTY_SIZE = 6;
const STAT_KEYS = ["hp", "attack", "defense", "sp_atk", "sp_def", "speed"] as const;
const VALID_OUTCOMES = new Set<string>(["caught", "missed", "skipped"]);
const VALID_STATUSES = new Set<string>(["party", "box", "dead", "released"]);
const VALID_ENDED_OUTCOMES = new Set<string>(["whiteout", "abandoned"]);
const VALID_ENDED_CAUSE_TYPES = new Set<string>(["trainer", "wild", "abandoned"]);
const LOCKABLE_FIELD_SET = new Set<string>(LOCKABLE_ENCOUNTER_FIELDS);
const isPlayerGender = (v: unknown): v is PlayerGender => v === "male" || v === "female";
const ACCEPTED_EXPORT_FORMATS = new Set<unknown>(["lockelab-run-v1", "catchem-run-v1"]);
const ACCEPTED_BULK_EXPORT_FORMATS = new Set<unknown>(["lockelab-runs-v1", "catchem-runs-v1"]);

// Guest-only metadata. On disk these values occupy their original slots in the single runs array.
interface UnreadableRun { readableBefore: number; raw: unknown }
interface StoredRuns extends PersistedRunsV1 {
  unreadable?: UnreadableRun[];
  recoveryFailed?: boolean;
  /** Storage held text this version cannot read. It was copied to a recovery key and read as empty. */
  recovered?: boolean;
}

const emptyRuns = (): StoredRuns => ({ version: 1, activeRunId: null, runs: [] });
const generateRunId = (): string => `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
export const generateEncounterId = (): string => `enc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function makeLegacyEncounterId(locationId: string, usedIds?: ReadonlySet<string>): string {
  const base = `enc:${locationId}`;
  if (!usedIds || !usedIds.has(base)) return base;
  let n = 2;
  while (usedIds.has(`${base}:${n}`)) n += 1;
  return `${base}:${n}`;
}

export function isFieldLocked(
  record: Pick<EncounterRecord, "lockedFields"> | undefined | null,
  field: LockableEncounterField,
): boolean {
  return record?.lockedFields?.[field] === true;
}

export function getLockedFieldsList(
  record: Pick<EncounterRecord, "lockedFields"> | undefined | null,
): LockableEncounterField[] {
  if (!record?.lockedFields) return [];
  return LOCKABLE_ENCOUNTER_FIELDS.filter((f) => record.lockedFields?.[f] === true);
}

export function normalizeFieldLocks(locks: EncounterFieldLocks | undefined): EncounterFieldLocks | undefined {
  if (!locks) return undefined;
  const clean: EncounterFieldLocks = {};
  let count = 0;
  for (const field of LOCKABLE_ENCOUNTER_FIELDS) {
    if (locks[field] === true) {
      clean[field] = true;
      count += 1;
    }
  }
  return count > 0 ? clean : undefined;
}

const isAllZeroSpread = (s: StatSpread): boolean => STAT_KEYS.every((k) => s[k] === 0);
const sameSpreadOrUnsetZero = (a?: StatSpread, b?: StatSpread): boolean => {
  if (a === b) return true;
  if (!a && b) return isAllZeroSpread(b);
  if (a && !b) return isAllZeroSpread(a);
  return Boolean(a && b && STAT_KEYS.every((k) => a[k] === b[k]));
};

/** Returns which lockable Pokémon attributes were manually changed between `prev` and `next`. */
export function diffLockedFields(prev: EncounterRecord, next: EncounterRecord): LockableEncounterField[] {
  const changed: LockableEncounterField[] = [];
  if ((prev.pokemonSlug ?? null) !== (next.pokemonSlug ?? null)) changed.push("pokemonSlug");
  if (prev.nickname.trim() !== next.nickname.trim()) changed.push("nickname");
  if ((prev.level ?? null) !== (next.level ?? null)) changed.push("level");
  if ((prev.ability ?? null) !== (next.ability ?? null)) changed.push("ability");
  if ((prev.nature ?? null) !== (next.nature ?? null)) changed.push("nature");
  if ((prev.heldItem ?? null) !== (next.heldItem ?? null)) changed.push("heldItem");
  const prevMoves = (prev.moves ?? []).filter(Boolean).join(",");
  const nextMoves = (next.moves ?? []).filter(Boolean).join(",");
  if (prevMoves !== nextMoves) changed.push("moves");
  if (!sameSpreadOrUnsetZero(prev.ivs, next.ivs)) changed.push("ivs");
  if (!sameSpreadOrUnsetZero(prev.evs, next.evs)) changed.push("evs");
  return changed;
}

const isStatSpread = (v: unknown): boolean => isPlainObject(v) && STAT_KEYS.every((k) => isFiniteNum(v[k]));
const isOptNullFiniteNum = (v: unknown): boolean => v === undefined || v === null || isFiniteNum(v);
// Slugs/ids from untrusted run data are used to index plain-object maps (bundle.pokemon, run.encounters, ...);
// values like "constructor" resolve to inherited Object.prototype members there and crash views.
const isOptNullSafeKey = (v: unknown): boolean => v === undefined || v === null || isSafeKey(v);
const hasBuildFields = (v: Record<string, unknown>): boolean =>
  isOptNullSafeKey(v.ability) && isOptNullSafeKey(v.nature) && isOptNullSafeKey(v.heldItem) &&
  (v.moves === undefined || (Array.isArray(v.moves) && v.moves.every(isSafeKey)));

const isEncounterFieldLocks = (v: unknown): v is EncounterFieldLocks =>
  isPlainObject(v) && Object.entries(v).every(([k, val]) => LOCKABLE_FIELD_SET.has(k) && val === true);

const isConfirmedSaveMatch = (v: unknown): v is ConfirmedSaveMatch =>
  isPlainObject(v) &&
  isSafeKey(v.saveIdentity) && v.saveIdentity.trim().length > 0 &&
  isSafeKey(v.encounterId) && v.encounterId.trim().length > 0 &&
  (v.pokemonSlug === undefined || isSafeKey(v.pokemonSlug)) &&
  typeof v.confirmedAt === "string";

const isAcceptedSaveFingerprint = (v: unknown): v is AcceptedSaveFingerprint =>
  isPlainObject(v) &&
  typeof v.hash === "string" && v.hash.trim().length > 0 &&
  typeof v.fileName === "string" &&
  isFiniteNum(v.byteLength) && v.byteLength >= 0 &&
  typeof v.acceptedAt === "string" &&
  isFiniteNum(v.generation) &&
  typeof v.gameHint === "string" &&
  typeof v.gameHintLabel === "string" &&
  typeof v.trainerName === "string" &&
  isFiniteNum(v.trainerId) &&
  isOptNullFiniteNum(v.secretId) &&
  isOptNullFiniteNum(v.saveCounter) &&
  isOptNullFiniteNum(v.playtimeSeconds) &&
  isFiniteNum(v.badgeCount) &&
  isOptNullFiniteNum(v.totalPokemonCount) &&
  isOptNullFiniteNum(v.maxLevel) &&
  isOptNullFiniteNum(v.totalExp) &&
  typeof v.pcBoxesComplete === "boolean";

const isEncounterRecord = (v: unknown): v is EncounterRecord =>
  isPlainObject(v) &&
  (v.encounterId === undefined || (isSafeKey(v.encounterId) && v.encounterId.trim().length > 0)) &&
  isSafeKey(v.locationId) &&
  typeof v.outcome === "string" && VALID_OUTCOMES.has(v.outcome) &&
  (v.pokemonSlug === null || isSafeKey(v.pokemonSlug)) &&
  typeof v.nickname === "string" &&
  (v.level === null || isFiniteNum(v.level)) &&
  typeof v.status === "string" && VALID_STATUSES.has(v.status) &&
  typeof v.deathNote === "string" &&
  typeof v.caughtAt === "string" &&
  hasBuildFields(v) &&
  (v.ivs === undefined || isStatSpread(v.ivs)) &&
  (v.evs === undefined || isStatSpread(v.evs)) &&
  isOptStr(v.saveIdentity) &&
  (v.lockedFields === undefined || isEncounterFieldLocks(v.lockedFields));

const isTrainerProgress = (v: unknown): v is TrainerProgress =>
  isPlainObject(v) &&
  typeof v.beaten === "boolean" &&
  isOptStr(v.notes) &&
  (v.teamLocationIds === undefined || isStrArr(v.teamLocationIds)) &&
  isOptNullStr(v.mvpLocationId) &&
  (v.fallenLocationIds === undefined || isStrArr(v.fallenLocationIds)) &&
  isOptStr(v.beatenAt);

const isHallOfFameMember = (v: unknown): v is HallOfFameMember =>
  isPlainObject(v) &&
  isSafeKey(v.locationId) &&
  isSafeKey(v.pokemonSlug) &&
  typeof v.nickname === "string" &&
  (v.level === null || isFiniteNum(v.level)) &&
  typeof v.survivedGauntlet === "boolean" &&
  hasBuildFields(v);

const isHallOfFameRecord = (v: unknown): v is HallOfFameRecord =>
  isPlainObject(v) &&
  typeof v.completedAt === "string" &&
  (v.championTrainerId === null || typeof v.championTrainerId === "string") &&
  isOptStr(v.notes) &&
  Array.isArray(v.team) && v.team.every(isHallOfFameMember);

const isEndedRunMember = (v: unknown): v is EndedRunMember =>
  isPlainObject(v) &&
  isSafeKey(v.locationId) &&
  isSafeKey(v.pokemonSlug) &&
  typeof v.nickname === "string" &&
  (v.level === null || isFiniteNum(v.level)) &&
  typeof v.faintedInFinalBattle === "boolean" &&
  hasBuildFields(v);

const isEndedRunRecord = (v: unknown): v is EndedRunRecord =>
  isPlainObject(v) &&
  typeof v.outcome === "string" && VALID_ENDED_OUTCOMES.has(v.outcome) &&
  typeof v.endedAt === "string" &&
  typeof v.causeType === "string" && VALID_ENDED_CAUSE_TYPES.has(v.causeType) &&
  isOptNullStr(v.trainerId) &&
  isOptStr(v.trainerName) &&
  isOptStr(v.killerPokemon) &&
  isOptStr(v.killerMove) &&
  isOptNullStr(v.locationId) &&
  isOptStr(v.locationName) &&
  isOptStr(v.reason) &&
  isOptStr(v.notes) &&
  Array.isArray(v.team) && v.team.every(isEndedRunMember);

const isCustomLocation = (v: unknown): v is CustomLocation =>
  isPlainObject(v) && isSafeKey(v.id) && v.id.trim().length > 0 && typeof v.name === "string" && v.name.trim().length > 0;

const cloneEncounter = (e: EncounterRecord): EncounterRecord => {
  const cleanLocks = normalizeFieldLocks(e.lockedFields);
  const copy: EncounterRecord = {
    ...e,
    ...(e.moves !== undefined ? { moves: [...e.moves] } : {}),
    ...(e.ivs !== undefined ? { ivs: { ...e.ivs } } : {}),
    ...(e.evs !== undefined ? { evs: { ...e.evs } } : {}),
  };
  if (cleanLocks) copy.lockedFields = cleanLocks;
  else delete copy.lockedFields;
  return copy;
};
const cloneConfirmedSaveMatch = (m: ConfirmedSaveMatch): ConfirmedSaveMatch => ({ ...m });
const cloneAcceptedSaveFingerprint = (f: AcceptedSaveFingerprint): AcceptedSaveFingerprint => ({ ...f });
const cloneTrainerProgress = (e: TrainerProgress): TrainerProgress => ({
  ...e,
  ...(e.teamLocationIds !== undefined ? { teamLocationIds: [...e.teamLocationIds] } : {}),
  ...(e.fallenLocationIds !== undefined ? { fallenLocationIds: [...e.fallenLocationIds] } : {}),
});
const cloneHallOfFame = (r: HallOfFameRecord): HallOfFameRecord => ({
  ...r,
  team: r.team.map((m) => ({ ...m, ...(m.moves !== undefined ? { moves: [...m.moves] } : {}) })),
});
const cloneEndedRun = (r: EndedRunRecord): EndedRunRecord => ({
  ...r,
  team: r.team.map((m) => ({ ...m, ...(m.moves !== undefined ? { moves: [...m.moves] } : {}) })),
});

function validateRecordMap<T>(
  raw: unknown,
  guard: (v: unknown) => v is T,
  clone: (v: T) => T,
  label: string,
  entryNoun: string,
): { ok: true; map: Record<string, T> } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: `Missing or invalid '${label}' object.` };
  const map: Record<string, T> = {};
  for (const [key, entry] of Object.entries(raw)) {
    // `map["__proto__"] = x` would replace the map's prototype instead of adding an entry.
    if (!isSafeKey(key) || !guard(entry)) return { ok: false, error: `Invalid ${entryNoun} '${key}'.` };
    map[key] = clone(entry);
  }
  return { ok: true, map };
}

function validateAndCloneRunFields(
  raw: unknown,
): { ok: true; data: Omit<RunState, "id" | "createdAt"> & { id?: string; createdAt?: string } } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: "Run data must be a JSON object." };
  if (typeof raw.gameId !== "string" || !raw.gameId.trim()) return { ok: false, error: "Missing or invalid 'gameId' field." };
  if (typeof raw.name !== "string" || !raw.name.trim()) return { ok: false, error: "Missing or invalid 'name' field." };
  if (!isStrArr(raw.rules)) return { ok: false, error: "Missing or invalid 'rules' array." };

  const encRes = validateRecordMap(raw.encounters, isEncounterRecord, cloneEncounter, "encounters", "encounter record for location");
  if (!encRes.ok) return encRes;
  const trRes = validateRecordMap(raw.beatenTrainers, isTrainerProgress, cloneTrainerProgress, "beatenTrainers", "trainer progress for trainer");
  if (!trRes.ok) return trRes;

  let customLocations: CustomLocation[] | undefined;
  if (raw.customLocations !== undefined) {
    if (!Array.isArray(raw.customLocations)) return { ok: false, error: "Invalid 'customLocations' array." };
    const seen = new Set<string>();
    customLocations = [];
    for (const item of raw.customLocations) {
      if (!isCustomLocation(item)) return { ok: false, error: "Invalid entry in 'customLocations'." };
      if (!seen.has(item.id)) { seen.add(item.id); customLocations.push({ id: item.id, name: item.name.trim() }); }
    }
  }

  let partyOrder: string[] | undefined;
  if (raw.partyOrder !== undefined) {
    if (!isStrArr(raw.partyOrder)) return { ok: false, error: "Invalid 'partyOrder' array." };
    partyOrder = Array.from(new Set(raw.partyOrder.filter((id) => id.trim().length > 0)));
  }

  const encounters = encRes.map;
  for (const overflowId of normalizePartyOrder(encounters, partyOrder).slice(MAX_PARTY_SIZE)) {
    if (encounters[overflowId]) encounters[overflowId] = { ...encounters[overflowId], status: "box" };
  }
  const normalizedPartyOrder = normalizePartyOrder(encounters, partyOrder);

  let playerGender: PlayerGender | undefined;
  if (raw.playerGender !== undefined) {
    if (!isPlayerGender(raw.playerGender)) return { ok: false, error: "Invalid 'playerGender' field." };
    playerGender = raw.playerGender;
  }

  let hallOfFame: HallOfFameRecord | undefined;
  if (raw.hallOfFame !== undefined) {
    if (!isHallOfFameRecord(raw.hallOfFame)) return { ok: false, error: "Invalid 'hallOfFame' record." };
    hallOfFame = cloneHallOfFame(raw.hallOfFame);
  }

  let endedRun: EndedRunRecord | undefined;
  if (raw.endedRun !== undefined) {
    if (!isEndedRunRecord(raw.endedRun)) return { ok: false, error: "Invalid 'endedRun' record." };
    endedRun = cloneEndedRun(raw.endedRun);
  }

  let attemptNumber: number | undefined;
  if (raw.attemptNumber !== undefined) {
    if (!isFiniteNum(raw.attemptNumber) || !Number.isInteger(raw.attemptNumber) || raw.attemptNumber < 1) {
      return { ok: false, error: "Invalid 'attemptNumber' field." };
    }
    attemptNumber = raw.attemptNumber;
  }

  let schemaVersion: number | undefined;
  if (raw.schemaVersion !== undefined) {
    if (!isFiniteNum(raw.schemaVersion)) return { ok: false, error: "Invalid 'schemaVersion' field." };
    if (!Number.isInteger(raw.schemaVersion) || raw.schemaVersion < 1 || raw.schemaVersion > CURRENT_RUN_SCHEMA_VERSION) {
      return { ok: false, error: `Unsupported run 'schemaVersion': ${String(raw.schemaVersion)}.` };
    }
    schemaVersion = raw.schemaVersion;
  }

  let confirmedSaveMatches: Record<string, ConfirmedSaveMatch> | undefined;
  if (raw.confirmedSaveMatches !== undefined) {
    const cmRes = validateRecordMap(
      raw.confirmedSaveMatches,
      isConfirmedSaveMatch,
      cloneConfirmedSaveMatch,
      "confirmedSaveMatches",
      "confirmed save match",
    );
    if (!cmRes.ok) return cmRes;
    if (Object.keys(cmRes.map).length > 0) confirmedSaveMatches = cmRes.map;
  }

  let lastSave: AcceptedSaveFingerprint | undefined;
  if (raw.lastSave !== undefined) {
    if (!isAcceptedSaveFingerprint(raw.lastSave)) return { ok: false, error: "Invalid 'lastSave' fingerprint." };
    lastSave = cloneAcceptedSaveFingerprint(raw.lastSave);
  }

  return {
    ok: true,
    data: {
      id: typeof raw.id === "string" && raw.id ? raw.id : undefined,
      createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : undefined,
      name: raw.name,
      gameId: raw.gameId,
      rules: [...raw.rules],
      encounters,
      beatenTrainers: trRes.map,
      ...(attemptNumber !== undefined ? { attemptNumber } : {}),
      ...(playerGender !== undefined ? { playerGender } : {}),
      ...(customLocations !== undefined ? { customLocations } : {}),
      ...(partyOrder !== undefined || normalizedPartyOrder.length > 0 ? { partyOrder: normalizedPartyOrder } : {}),
      ...(hallOfFame !== undefined ? { hallOfFame } : {}),
      ...(endedRun !== undefined ? { endedRun } : {}),
      ...(confirmedSaveMatches !== undefined ? { confirmedSaveMatches } : {}),
      ...(lastSave !== undefined ? { lastSave } : {}),
      // Migration appends the version. Keep its position stable on the next reload.
      ...(schemaVersion !== undefined ? { schemaVersion } : {}),
    },
  };
}

/**
 * In-place idempotent migration to the current run schema (`CURRENT_RUN_SCHEMA_VERSION`).
 * Never regenerates `run.id`; assigns deterministic stable `encounterId`s to legacy encounters,
 * normalizes field lock maps, and prunes orphaned `confirmedSaveMatches`.
 */
export function migrateRunState(run: RunState): RunState {
  const usedEncounterIds = new Set<string>();
  const nextEncounters: Record<string, EncounterRecord> = {};
  let changed = run.schemaVersion !== CURRENT_RUN_SCHEMA_VERSION;

  for (const [locId, rec] of Object.entries(run.encounters)) {
    const cleanLocks = normalizeFieldLocks(rec.lockedFields);
    let encounterId = rec.encounterId?.trim();
    if (!encounterId || usedEncounterIds.has(encounterId)) {
      encounterId = makeLegacyEncounterId(locId, usedEncounterIds);
      changed = true;
    }
    usedEncounterIds.add(encounterId);

    const locksChanged =
      (cleanLocks === undefined && rec.lockedFields !== undefined) ||
      (cleanLocks !== undefined && rec.lockedFields === undefined);
    if (locksChanged) changed = true;

    const nextRec: EncounterRecord = { ...rec, encounterId };
    if (cleanLocks) nextRec.lockedFields = cleanLocks;
    else delete nextRec.lockedFields;
    nextEncounters[locId] = nextRec;
  }

  let nextConfirmedMatches = run.confirmedSaveMatches;
  if (run.confirmedSaveMatches) {
    const filtered: Record<string, ConfirmedSaveMatch> = {};
    let keptCount = 0;
    const origCount = Object.keys(run.confirmedSaveMatches).length;
    for (const [key, match] of Object.entries(run.confirmedSaveMatches)) {
      if (usedEncounterIds.has(match.encounterId)) {
        filtered[key] = match;
        keptCount += 1;
      }
    }
    if (keptCount !== origCount) {
      changed = true;
      nextConfirmedMatches = keptCount > 0 ? filtered : undefined;
    }
  }

  if (!changed) return run;

  const migrated: RunState = {
    ...run,
    schemaVersion: CURRENT_RUN_SCHEMA_VERSION,
    encounters: nextEncounters,
  };
  if (nextConfirmedMatches && Object.keys(nextConfirmedMatches).length > 0) {
    migrated.confirmedSaveMatches = nextConfirmedMatches;
  } else {
    delete migrated.confirmedSaveMatches;
  }
  return migrated;
}

const toRunState = (data: Omit<RunState, "id" | "createdAt"> & { createdAt?: string }, id: string): RunState =>
  ({ ...data, id, createdAt: data.createdAt ?? new Date().toISOString() });

/** Build a deduplicated, valid list of party locationIds preserving custom ordering. */
export function normalizePartyOrder(encounters: Record<string, EncounterRecord>, existingOrder?: string[]): string[] {
  const partyMap = new Map<string, EncounterRecord>();
  for (const [id, rec] of Object.entries(encounters)) {
    if (rec.outcome === "caught" && rec.status === "party") partyMap.set(id, rec);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of existingOrder ?? []) {
    if (partyMap.has(id) && !seen.has(id)) { seen.add(id); ordered.push(id); }
  }
  const remaining = Array.from(partyMap.entries()).filter(([id]) => !seen.has(id)).sort(([, a], [, b]) => a.caughtAt.localeCompare(b.caughtAt));
  for (const [id] of remaining) ordered.push(id);
  return ordered;
}

/** Sort party items according to `run.partyOrder`, falling back to `caughtAt`. */
export function sortPartyByOrder<T extends { locationId: string; caughtAt?: string; record?: { caughtAt: string } }>(
  items: T[],
  partyOrder?: string[],
): T[] {
  const idxMap = new Map((partyOrder ?? []).map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ia = idxMap.get(a.locationId);
    const ib = idxMap.get(b.locationId);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return (a.caughtAt ?? a.record?.caughtAt ?? "").localeCompare(b.caughtAt ?? b.record?.caughtAt ?? "");
  });
}

/** Count caught party Pokémon in a run's encounter map, optionally excluding one location. */
export function countPartyMembers(encounters: Record<string, EncounterRecord>, excludeLocationId?: string): number {
  let count = 0;
  for (const [id, rec] of Object.entries(encounters)) {
    if (id !== excludeLocationId && rec.outcome === "caught" && rec.status === "party") count += 1;
  }
  return count;
}

const withEncounters = (run: RunState, encounters: Record<string, EncounterRecord>, partyOrder = run.partyOrder): RunState =>
  ({ ...run, encounters, partyOrder: normalizePartyOrder(encounters, partyOrder) });

const clampPartyStatus = (
  encounters: Record<string, EncounterRecord>,
  locationId: string,
  outcome: EncounterOutcome,
  status: PokemonStatus,
): PokemonStatus =>
  outcome === "caught" && status === "party" && countPartyMembers(encounters, locationId) >= MAX_PARTY_SIZE ? "box" : status;

function updateActiveRun(state: StoredRuns, updater: (run: RunState) => RunState): StoredRuns {
  if (state.activeRunId === null) return state;
  let changed = false;
  const runs = state.runs.map((run) => {
    if (run.id !== state.activeRunId) return run;
    const updated = updater(run);
    if (updated !== run) changed = true;
    return updated;
  });
  return changed ? { ...state, runs } : state;
}

export function createNewRun(
  gameId: string,
  name: string,
  defaultRules: string[],
  attemptNumber?: number,
): RunState {
  const cleanAttempt =
    typeof attemptNumber === "number" && Number.isInteger(attemptNumber) && attemptNumber >= 1
      ? attemptNumber
      : 1;
  return {
    id: generateRunId(),
    name,
    gameId,
    createdAt: new Date().toISOString(),
    attemptNumber: cleanAttempt,
    schemaVersion: CURRENT_RUN_SCHEMA_VERSION,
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
  | { type: "SET_POKEMON_STATUS"; locationId: string; status: PokemonStatus; deathNote?: string }
  | { type: "SET_ENCOUNTER_FIELD_LOCK"; locationId: string; field: LockableEncounterField; locked: boolean }
  | { type: "EVOLVE_ENCOUNTER"; locationId: string; newPokemonSlug: string; validAbilities?: string[] }
  | { type: "SET_TRAINER_BEATEN"; trainerId: string; beaten: boolean; notes?: string }
  | { type: "SET_TRAINER_VICTORY_DETAILS"; trainerId: string; teamLocationIds?: string[]; mvpLocationId?: string | null; fallenLocationIds?: string[]; notes?: string }
  | { type: "SET_HALL_OF_FAME"; record: HallOfFameRecord }
  | { type: "CLEAR_HALL_OF_FAME" }
  | { type: "SET_ENDED_RUN"; record: EndedRunRecord; attemptNumber?: number }
  | { type: "CLEAR_ENDED_RUN" }
  | { type: "SET_ATTEMPT_NUMBER"; attemptNumber: number }
  | { type: "SAVE_LOCAL_ARCHIVE_COPY"; run: RunState; activate?: boolean }
  | { type: "ADD_CUSTOM_LOCATION"; location: CustomLocation }
  | { type: "REMOVE_CUSTOM_LOCATION"; locationId: string }
  | { type: "SWAP_PARTY_MEMBER"; incomingLocationId: string; outgoingLocationId: string }
  | { type: "REORDER_PARTY"; locationId: string; toIndex: number }
  | { type: "IMPORT_RUN"; run: RunState }
  | { type: "IMPORT_RUNS"; runs: RunState[]; activeRunIndex?: number }
  | { type: "SYNC_FROM_SAVE"; updatedRun: RunState; summaryLabel: string };

/** Pure reducer managing all Nuzlocke runs and the active run's encounters/trainers. */
export function runReducer(state: StoredRuns, action: RunAction): StoredRuns {
  switch (action.type) {
    case "CREATE_RUN": {
      const migrated = migrateRunState(action.run);
      return { ...state, activeRunId: migrated.id, runs: [...state.runs, migrated] };
    }
    case "SELECT_RUN":
      return state.runs.some((r) => r.id === action.runId) ? { ...state, activeRunId: action.runId } : state;
    case "RENAME_RUN": {
      const trimmed = action.name.trim();
      return trimmed ? { ...state, runs: state.runs.map((r) => (r.id === action.runId ? { ...r, name: trimmed } : r)) } : state;
    }
    case "DELETE_RUN": {
      const index = state.runs.findIndex((r) => r.id === action.runId);
      if (index < 0) return state;
      const runs = state.runs.filter((r) => r.id !== action.runId);
      const unreadable = state.unreadable?.map((entry) =>
        entry.readableBefore > index ? { ...entry, readableBefore: entry.readableBefore - 1 } : entry,
      );
      return { ...state, unreadable, activeRunId: state.activeRunId === action.runId ? (runs[0]?.id ?? null) : state.activeRunId, runs };
    }
    case "SET_RULES":
      return updateActiveRun(state, (run) => ({ ...run, rules: [...action.rules] }));
    case "UPSERT_ENCOUNTER":
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.record.locationId];
        const status = clampPartyStatus(run.encounters, action.record.locationId, action.record.outcome, action.record.status);
        const isSameEncounter = Boolean(
          existing &&
          (
            (action.record.encounterId && existing.encounterId === action.record.encounterId) ||
            existing.caughtAt === action.record.caughtAt
          ),
        );
        const encounterId =
          action.record.encounterId?.trim() ||
          (isSameEncounter ? existing?.encounterId : undefined) ||
          generateEncounterId();

        // Automatically lock any Pokémon attribute manually changed on an existing caught encounter.
        let nextLocks: EncounterFieldLocks | undefined;
        if (existing && existing.outcome === "caught" && action.record.outcome === "caught" && isSameEncounter) {
          const baseLocks: EncounterFieldLocks =
            action.record.lockedFields !== undefined
              ? { ...action.record.lockedFields }
              : { ...(existing.lockedFields ?? {}) };
          for (const changedField of diffLockedFields(existing, action.record)) {
            baseLocks[changedField] = true;
          }
          nextLocks = normalizeFieldLocks(baseLocks);
        } else {
          nextLocks = normalizeFieldLocks(action.record.lockedFields);
        }

        const nextRecord: EncounterRecord = {
          ...action.record,
          encounterId,
          status,
        };
        if (nextLocks) nextRecord.lockedFields = nextLocks;
        else delete nextRecord.lockedFields;

        return withEncounters(run, { ...run.encounters, [action.record.locationId]: nextRecord });
      });
    case "DELETE_ENCOUNTER":
      return updateActiveRun(state, (run) => {
        if (!(action.locationId in run.encounters)) return run;
        const removed = run.encounters[action.locationId];
        const next = { ...run.encounters };
        delete next[action.locationId];
        let nextRun = withEncounters(run, next);
        if (removed?.encounterId && nextRun.confirmedSaveMatches) {
          const filtered: Record<string, ConfirmedSaveMatch> = {};
          for (const [k, m] of Object.entries(nextRun.confirmedSaveMatches)) {
            if (m.encounterId !== removed.encounterId) filtered[k] = m;
          }
          nextRun = { ...nextRun };
          if (Object.keys(filtered).length > 0) nextRun.confirmedSaveMatches = filtered;
          else delete nextRun.confirmedSaveMatches;
        }
        return nextRun;
      });
    case "SET_POKEMON_STATUS":
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.locationId];
        if (!existing) return run;
        const status = clampPartyStatus(run.encounters, action.locationId, existing.outcome, action.status);
        const deathNote = status === "dead" && action.deathNote !== undefined ? action.deathNote : existing.deathNote;
        return withEncounters(run, { ...run.encounters, [action.locationId]: { ...existing, status, deathNote } });
      });
    case "SET_ENCOUNTER_FIELD_LOCK":
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.locationId];
        if (!existing) return run;
        const currentLocked = isFieldLocked(existing, action.field);
        if (currentLocked === action.locked) return run;
        const nextLocksObj: EncounterFieldLocks = { ...(existing.lockedFields ?? {}) };
        if (action.locked) nextLocksObj[action.field] = true;
        else delete nextLocksObj[action.field];
        const cleanLocks = normalizeFieldLocks(nextLocksObj);
        const nextRec: EncounterRecord = { ...existing };
        if (cleanLocks) nextRec.lockedFields = cleanLocks;
        else delete nextRec.lockedFields;
        return { ...run, encounters: { ...run.encounters, [action.locationId]: nextRec } };
      });
    case "EVOLVE_ENCOUNTER":
      return updateActiveRun(state, (run) => {
        const existing = run.encounters[action.locationId];
        if (!existing) return run;
        const clearAbility =
          !isFieldLocked(existing, "ability") &&
          action.validAbilities !== undefined &&
          existing.ability != null &&
          !action.validAbilities.includes(existing.ability);
        return {
          ...run,
          encounters: { ...run.encounters, [action.locationId]: { ...existing, pokemonSlug: action.newPokemonSlug, ...(clearAbility ? { ability: null } : {}) } },
        };
      });
    case "SET_TRAINER_BEATEN":
    case "SET_TRAINER_VICTORY_DETAILS":
      return updateActiveRun(state, (run) => {
        const ex = run.beatenTrainers[action.trainerId];
        const beaten = action.type === "SET_TRAINER_VICTORY_DETAILS" ? true : action.beaten;
        const notes = action.type === "SET_TRAINER_VICTORY_DETAILS"
          ? (action.notes !== undefined ? action.notes.trim() || undefined : ex?.notes)
          : (action.notes !== undefined ? action.notes : ex?.notes);
        const team = action.type === "SET_TRAINER_VICTORY_DETAILS" && action.teamLocationIds !== undefined
          ? Array.from(new Set(action.teamLocationIds))
          : ex?.teamLocationIds ? [...ex.teamLocationIds] : undefined;
        const mvp = action.type === "SET_TRAINER_VICTORY_DETAILS" && action.mvpLocationId !== undefined ? action.mvpLocationId : ex?.mvpLocationId;
        const rawFallen = action.type === "SET_TRAINER_VICTORY_DETAILS" && action.fallenLocationIds !== undefined
          ? Array.from(new Set(action.fallenLocationIds)).filter((id) => !team || team.includes(id))
          : ex?.fallenLocationIds ? [...ex.fallenLocationIds] : undefined;
        const fallen = rawFallen && rawFallen.length > 0 ? rawFallen : undefined;
        const beatenAt = beaten ? (ex?.beatenAt ?? new Date().toISOString()) : ex?.beatenAt;
        return {
          ...run,
          beatenTrainers: {
            ...run.beatenTrainers,
            [action.trainerId]: {
              beaten,
              ...(notes !== undefined ? { notes } : {}),
              ...(team !== undefined ? { teamLocationIds: team } : {}),
              ...(mvp !== undefined ? { mvpLocationId: mvp } : {}),
              ...(fallen !== undefined ? { fallenLocationIds: fallen } : {}),
              ...(beatenAt !== undefined ? { beatenAt } : {}),
            },
          },
        };
      });
    case "SET_HALL_OF_FAME":
      // A Hall of Fame entry needs at least one team member; ignore empty-team saves.
      if (action.record.team.length === 0) return state;
      return updateActiveRun(state, (run) => {
        const next: RunState = { ...run, hallOfFame: cloneHallOfFame(action.record) };
        delete next.endedRun;
        return next;
      });
    case "CLEAR_HALL_OF_FAME":
      return updateActiveRun(state, (run) => {
        if (!run.hallOfFame) return run;
        const next = { ...run };
        delete next.hallOfFame;
        return next;
      });
    case "SET_ENDED_RUN":
      return updateActiveRun(state, (run) => {
        const cleanAttempt =
          action.attemptNumber !== undefined && Number.isInteger(action.attemptNumber) && action.attemptNumber >= 1
            ? action.attemptNumber
            : run.attemptNumber;
        const next: RunState = {
          ...run,
          ...(cleanAttempt !== undefined ? { attemptNumber: cleanAttempt } : {}),
          endedRun: cloneEndedRun(action.record),
        };
        delete next.hallOfFame;
        return next;
      });
    case "CLEAR_ENDED_RUN":
      return updateActiveRun(state, (run) => {
        if (!run.endedRun) return run;
        const next = { ...run };
        delete next.endedRun;
        return next;
      });
    case "SET_ATTEMPT_NUMBER": {
      if (!Number.isInteger(action.attemptNumber) || action.attemptNumber < 1) return state;
      return updateActiveRun(state, (run) =>
        run.attemptNumber === action.attemptNumber ? run : { ...run, attemptNumber: action.attemptNumber },
      );
    }
    case "SAVE_LOCAL_ARCHIVE_COPY": {
      const migrated = migrateRunState(action.run);
      const exists = state.runs.some((r) => r.id === migrated.id);
      const runs = exists ? state.runs.map((r) => (r.id === migrated.id ? migrated : r)) : [...state.runs, migrated];
      return {
        ...state,
        activeRunId: action.activate ? migrated.id : state.activeRunId,
        runs,
      };
    }
    case "ADD_CUSTOM_LOCATION":
      return updateActiveRun(state, (run) => {
        const existing = run.customLocations ?? [];
        const name = action.location.name.trim();
        return !action.location.id.trim() || !name || existing.some((l) => l.id === action.location.id)
          ? run
          : { ...run, customLocations: [...existing, { id: action.location.id, name }] };
      });
    case "REMOVE_CUSTOM_LOCATION":
      return updateActiveRun(state, (run) => {
        const existing = run.customLocations ?? [];
        if (!existing.some((l) => l.id === action.locationId)) return run;
        const customLocations = existing.filter((l) => l.id !== action.locationId);
        if (!(action.locationId in run.encounters)) return { ...run, customLocations };
        const next = { ...run.encounters };
        delete next[action.locationId];
        return withEncounters({ ...run, customLocations }, next);
      });
    case "SWAP_PARTY_MEMBER":
      return updateActiveRun(state, (run) => {
        const inc = run.encounters[action.incomingLocationId];
        const out = run.encounters[action.outgoingLocationId];
        if (!inc || !out || action.incomingLocationId === action.outgoingLocationId || inc.outcome !== "caught" || inc.status !== "box" || out.outcome !== "caught" || out.status !== "party") return run;
        const prevOrder = normalizePartyOrder(run.encounters, run.partyOrder);
        return withEncounters(
          run,
          { ...run.encounters, [action.outgoingLocationId]: { ...out, status: "box" }, [action.incomingLocationId]: { ...inc, status: "party" } },
          prevOrder.map((id) => (id === action.outgoingLocationId ? action.incomingLocationId : id)),
        );
      });
    case "REORDER_PARTY":
      return updateActiveRun(state, (run) => {
        const order = normalizePartyOrder(run.encounters, run.partyOrder);
        const from = order.indexOf(action.locationId);
        if (from === -1) return run;
        const to = Math.max(0, Math.min(action.toIndex, order.length - 1));
        if (from === to) return run;
        const nextOrder = [...order];
        nextOrder.splice(to, 0, nextOrder.splice(from, 1)[0]);
        return { ...run, partyOrder: nextOrder };
      });
    case "IMPORT_RUN": {
      const migrated = migrateRunState(action.run);
      const exists = state.runs.some((r) => r.id === migrated.id);
      return {
        ...state,
        activeRunId: migrated.id,
        runs: exists ? state.runs.map((r) => (r.id === migrated.id ? migrated : r)) : [...state.runs, migrated],
      };
    }
    case "IMPORT_RUNS": {
      if (action.runs.length === 0) return state;
      const migratedRuns = action.runs.map(migrateRunState);
      const nextRuns = [...state.runs];
      for (const incoming of migratedRuns) {
        const idx = nextRuns.findIndex((r) => r.id === incoming.id);
        if (idx >= 0) nextRuns[idx] = incoming;
        else nextRuns.push(incoming);
      }
      const activeIdx = action.activeRunIndex ?? 0;
      const activeTarget = migratedRuns[activeIdx] ?? migratedRuns[0];
      return { ...state, activeRunId: activeTarget.id, runs: nextRuns };
    }
    case "SYNC_FROM_SAVE": {
      const targetId = action.updatedRun.id;
      if (!state.runs.some((r) => r.id === targetId)) return state;
      const migrated = migrateRunState(action.updatedRun);
      const norm = withEncounters(migrated, migrated.encounters, migrated.partyOrder);
      return { ...state, runs: state.runs.map((r) => (r.id === targetId ? norm : r)) };
    }
    default:
      return state;
  }
}

export interface UndoSnapshot { label: string; state: StoredRuns }
export interface RunStoreInternalState {
  persisted: StoredRuns;
  undoSnapshot: UndoSnapshot | null;
  /** True when `persisted` was just adopted from another browser tab's write and must not be written back. */
  fromExternalSync?: boolean;
}
export type RunStoreAction =
  | RunAction
  | { type: "UNDO" }
  | { type: "CLEAR_UNDO" }
  | { type: "ACCOUNT_SYNC"; persisted: PersistedRunsV1 }
  | { type: "EXTERNAL_SYNC"; persisted: StoredRuns }
  | { type: "REMOVE_UNREADABLE"; confirmed: UnreadableRun[] };

const encLabel = (r: EncounterRecord): string => r.nickname.trim() || r.pokemonSlug || "encounter";

function getUndoLabel(prev: PersistedRunsV1, action: RunAction): string | null {
  if (action.type === "DELETE_RUN") {
    const deleted = prev.runs.find((r) => r.id === action.runId);
    return deleted ? `Deleted "${deleted.name}"` : null;
  }
  if (action.type === "SYNC_FROM_SAVE") return action.summaryLabel;
  const activeRun = prev.runs.find((r) => r.id === prev.activeRunId);
  if (action.type === "DELETE_ENCOUNTER") {
    const existing = activeRun?.encounters[action.locationId];
    return existing ? `Removed ${encLabel(existing)}` : null;
  }
  if (action.type === "UPSERT_ENCOUNTER") {
    const ex = activeRun?.encounters[action.record.locationId];
    if (ex?.outcome === "caught" && (ex.pokemonSlug !== action.record.pokemonSlug || ex.outcome !== action.record.outcome || ex.caughtAt !== action.record.caughtAt)) {
      return `Replaced ${encLabel(ex)}`;
    }
  }
  return null;
}

/** Undo-aware wrapper around `runReducer`. */
export function runStoreReducer(state: RunStoreInternalState, action: RunStoreAction): RunStoreInternalState {
  if (action.type === "UNDO") return state.undoSnapshot ? { persisted: state.undoSnapshot.state, undoSnapshot: null } : state;
  if (action.type === "CLEAR_UNDO") return state.undoSnapshot ? { ...state, undoSnapshot: null } : state;
  if (action.type === "REMOVE_UNREADABLE") {
    if (action.confirmed !== state.persisted.unreadable) return state;
    return { persisted: { ...state.persisted, unreadable: undefined }, undoSnapshot: null };
  }
  // Account sync owns only the run list and selection. Its snapshot can be a render behind another tab's
  // write, so guest-only fields (unreadable entries, a failed recovery copy) must stay as this store has them.
  if (action.type === "ACCOUNT_SYNC") {
    const { runs, activeRunId } = action.persisted;
    return { persisted: { ...state.persisted, runs, activeRunId }, undoSnapshot: null };
  }
  if (action.type === "EXTERNAL_SYNC") {
    // Another tab wrote runs: adopt them (keeping this tab's selected run when it still exists) and drop
    // the undo snapshot, which would otherwise restore a pre-sync copy over the other tab's changes.
    const localActive = state.persisted.activeRunId;
    const keepActive = localActive !== null && action.persisted.runs.some((r) => r.id === localActive);
    return {
      persisted: { ...action.persisted, activeRunId: keepActive ? localActive : action.persisted.activeRunId },
      undoSnapshot: null,
      fromExternalSync: true,
    };
  }
  const nextPersisted = runReducer(state.persisted, action);
  if (nextPersisted === state.persisted) return state;
  const undoLabel = getUndoLabel(state.persisted, action);
  return {
    persisted: nextPersisted,
    undoSnapshot: undoLabel ? { label: undoLabel, state: state.persisted } : action.type === "SELECT_RUN" ? state.undoSnapshot : null,
  };
}

function recoverList(raw: string): StoredRuns {
  const stamp = (key: string): number => Number(key.slice(RUNS_RECOVERY_KEY_PREFIX.length)) || 0;
  const existing = listStorageKeys(RUNS_RECOVERY_KEY_PREFIX).sort((a, b) => stamp(a) - stamp(b));
  // The unreadable text stays in storage until the next guest edit, so every reload lands here again.
  // A second identical copy would only push an older, different copy out of the last three.
  if (existing.length > 0 && readWithLegacyMigration(existing[existing.length - 1]) === raw) return { ...emptyRuns(), recovered: true };
  if (!saveRaw(`${RUNS_RECOVERY_KEY_PREFIX}${Date.now()}`, raw)) return { ...emptyRuns(), recoveryFailed: true };
  const copies = listStorageKeys(RUNS_RECOVERY_KEY_PREFIX).sort((a, b) => stamp(a) - stamp(b));
  removeStorageKeys(...copies.slice(0, Math.max(0, copies.length - MAX_RECOVERY_COPIES)));
  return { ...emptyRuns(), recovered: true };
}

export function loadPersistedRuns(): StoredRuns {
  return loadJson(
    RUNS_STORAGE_KEY,
    (raw) => {
      if (raw === null) return emptyRuns();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return recoverList(raw);
      }
      if (!isPlainObject(parsed) || parsed.version !== 1 || !Array.isArray(parsed.runs)) return recoverList(raw);

      const runs: RunState[] = [];
      const unreadable: UnreadableRun[] = [];
      const seenIds = new Set<string>();
      for (const item of parsed.runs) {
        const v = validateAndCloneRunFields(item);
        if (v.ok && v.data.id && !seenIds.has(v.data.id)) {
          seenIds.add(v.data.id);
          runs.push(migrateRunState(toRunState(v.data, v.data.id)));
        } else {
          unreadable.push({ readableBefore: runs.length, raw: item });
        }
      }
      const activeRunId = typeof parsed.activeRunId === "string" && seenIds.has(parsed.activeRunId) ? parsed.activeRunId : (runs[0]?.id ?? null);
      return { version: 1, activeRunId, runs, unreadable };
    },
    LEGACY_RUNS_STORAGE_KEY,
  );
}

/** Project only readable runs through account filtering. Keep guest metadata with the list. */
function guestRuns(state: StoredRuns, owned: ReadonlySet<string>): StoredRuns {
  return { ...state, ...guests(state, owned) };
}

// Storage events can arrive after the next edit. Apply just this tab's changes
// to the latest list, preserving the other tab's insertions and deletions.
function mergeGuests(base: StoredRuns, local: StoredRuns, disk: StoredRuns): StoredRuns {
  const sameUnreadable = deepEqual(base.unreadable ?? [], disk.unreadable ?? []);
  if (sameUnreadable && deepEqual(base.runs, disk.runs)) return local;

  const before = new Map(base.runs.map(run => [run.id, run]));
  const here = new Map(local.runs.map(run => [run.id, run]));
  const runs = new Map(disk.runs.map(run => [run.id, run]));
  for (const run of base.runs) {
    if (!here.has(run.id) && deepEqual(run, runs.get(run.id))) runs.delete(run.id);
  }
  let activeRunId = local.activeRunId;
  for (const run of local.runs) {
    const original = before.get(run.id);
    const other = runs.get(run.id);
    if (deepEqual(run, original) || deepEqual(run, other)) continue;
    if (deepEqual(original, other)) {
      runs.set(run.id, run);
      continue;
    }
    const merged = other && mergeRun(original ?? null, run, other);
    if (merged?.status === "merged") {
      runs.set(run.id, merged.merged);
    } else {
      // Also give edits to a deleted run a new identity.
      const copy = { ...run, id: generateRunId(), name: run.name + " (local copy)" };
      runs.set(copy.id, copy);
      if (activeRunId === run.id) activeRunId = copy.id;
    }
  }
  if (!activeRunId || !runs.has(activeRunId)) activeRunId = runs.keys().next().value ?? null;
  return { ...local, runs: [...runs.values()], activeRunId, unreadable: sameUnreadable ? local.unreadable : disk.unreadable };
}

function saveGuestCopy(copy: RunState, known: StoredRuns): RunState | null {
  // An unreadable list reads as empty. Add to this tab's list, not to nothing.
  const stored = loadPersistedRuns();
  const disk = stored.recovered ? known : stored;
  const run = migrateRunState(copy);
  if (disk.runs.some(r => r.id === run.id)) return null;
  return savePersistedRuns({ ...disk, runs: [...disk.runs, run], activeRunId: run.id }) ? run : null;
}

export function savePersistedRuns(state: StoredRuns): boolean {
  if (state.recoveryFailed) return false;
  const runs: unknown[] = [...state.runs];
  state.unreadable?.forEach(({ readableBefore, raw }, i) => runs.splice(readableBefore + i, 0, raw));
  return saveJson(RUNS_STORAGE_KEY, { version: 1, activeRunId: state.activeRunId, runs });
}

export const exportRunToJson = (run: RunState): string => JSON.stringify({ format: "lockelab-run-v1", run }, null, 2);
export { exportAllRunsToJson };

export function parseImportedRunJson(raw: string): { ok: true; run: RunState } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }
  if (!isPlainObject(parsed)) return { ok: false, error: "Imported JSON must be an object." };
  let candidate: unknown = parsed;
  if ("format" in parsed) {
    if (!ACCEPTED_EXPORT_FORMATS.has(parsed.format)) return { ok: false, error: `Unsupported export format: '${String(parsed.format)}'.` };
    candidate = parsed.run;
  }
  const validated = validateAndCloneRunFields(candidate);
  return validated.ok ? { ok: true, run: toRunState(validated.data, generateRunId()) } : validated;
}

export function parseImportedRunsJson(
  raw: string,
): { ok: true; runs: RunState[]; activeRunIndex: number } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }
  if (!isPlainObject(parsed)) return { ok: false, error: "Imported JSON must be an object." };
  if ("format" in parsed && ACCEPTED_BULK_EXPORT_FORMATS.has(parsed.format)) {
    if (!Array.isArray(parsed.runs) || parsed.runs.length === 0) {
      return { ok: false, error: "Exported runs bundle contains no runs." };
    }
    const runs: RunState[] = [];
    let activeRunIndex = 0;
    const rawActiveId = typeof parsed.activeRunId === "string" ? parsed.activeRunId : null;
    for (let i = 0; i < parsed.runs.length; i += 1) {
      const item = parsed.runs[i];
      const validated = validateAndCloneRunFields(item);
      if (!validated.ok) return { ok: false, error: `Run #${i + 1}: ${validated.error}` };
      if (rawActiveId && isPlainObject(item) && item.id === rawActiveId) activeRunIndex = i;
      runs.push(toRunState(validated.data, generateRunId()));
    }
    return { ok: true, runs, activeRunIndex };
  }
  const single = parseImportedRunJson(raw);
  return single.ok ? { ok: true, runs: [single.run], activeRunIndex: 0 } : single;
}

export interface RunStoreValue {
  state: StoredRuns;
  removeUnreadable: (confirmed: UnreadableRun[]) => void;
  /** True when the latest change could not be written to browser storage and would be lost on reload. */
  saveFailed: boolean;
  runs: RunState[];
  activeRun: RunState | null;
  createRun: (gameId: string, name: string, defaultRules: string[], attemptNumber?: number) => RunState;
  selectRun: (runId: string) => void;
  renameRun: (runId: string, name: string) => void;
  deleteRun: (runId: string) => void;
  setRules: (rules: string[]) => void;
  upsertEncounter: (record: EncounterRecord) => void;
  deleteEncounter: (locationId: string) => void;
  setPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  setEncounterFieldLock: (locationId: string, field: LockableEncounterField, locked: boolean) => void;
  swapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => void;
  reorderParty: (locationId: string, toIndex: number) => void;
  evolveEncounter: (locationId: string, newPokemonSlug: string, validAbilities?: string[]) => void;
  setTrainerBeaten: (trainerId: string, beaten: boolean, notes?: string) => void;
  setTrainerVictoryDetails: (trainerId: string, details: { teamLocationIds?: string[]; mvpLocationId?: string | null; fallenLocationIds?: string[]; notes?: string }) => void;
  setHallOfFame: (record: HallOfFameRecord) => void;
  clearHallOfFame: () => void;
  setEndedRun: (record: EndedRunRecord, attemptNumber?: number) => void;
  clearEndedRun: () => void;
  setAttemptNumber: (attemptNumber: number) => void;
  saveLocalArchiveCopy: (run: RunState, options?: { activate?: boolean }) => RunState;
  addCustomLocation: (location: CustomLocation) => void;
  removeCustomLocation: (locationId: string) => void;
  importRunJson: (raw: string) => { ok: true; run: RunState; runs: RunState[] } | { ok: false; error: string };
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
export interface RunProviderProps { children: ReactNode }

export function RunProvider({ children }: RunProviderProps): ReactNode {
  const [storeState, dispatch] = useReducer(runStoreReducer, undefined, () => ({ persisted: loadPersistedRuns(), undoSnapshot: null }));
  const state = storeState.persisted;
  const adopt = useCallback((persisted: PersistedRunsV1) => dispatch({type: "ACCOUNT_SYNC", persisted}), []);
  const lastGuests = useRef(state);
  const { cloud, owned, created, remove, failed } = useCloudRuns(state, adopt, copy =>
    lastGuests.current.recoveryFailed ? null : saveGuestCopy(copy, lastGuests.current));
  const undoState = useRef(storeState.undoSnapshot);
  undoState.current = storeState.undoSnapshot;
  const current = useRef(state);
  current.current = state;
  const skipSave = storeState.fromExternalSync === true;
  // Writing back a state adopted from another tab would ping-pong between tabs with different active runs.
  const [saveFailed, setSaveFailed] = useState(false);
  // Account-only changes must not rewrite a stale guest list before its storage event arrives.
  const adoptGuests = useCallback((local: StoredRuns) => {
    const privateRuns = current.current.runs.filter(r => owned.current.has(r.id));
    dispatch({ type: "EXTERNAL_SYNC", persisted: { ...local, runs: [...local.runs, ...privateRuns] } });
  }, [owned]);
  useEffect(() => {
    const local = guestRuns(state, owned.current);
    // An adopted list is already what storage holds. Leave the banner alone: an earlier failed write still stands.
    if (skipSave) { lastGuests.current = local; return; }
    // Storage holds a list we could not back up. Nothing is written; `state.recoveryFailed` drives the banner.
    const previous = lastGuests.current;
    if (local.recoveryFailed || previous.recoveryFailed) return;
    if (local.activeRunId === previous.activeRunId && local.unreadable === previous.unreadable &&
        local.runs.length === previous.runs.length && local.runs.every((run, i) => run === previous.runs[i])) return;
    const disk = guestRuns(loadPersistedRuns(), owned.current);
    if (disk.recoveryFailed) {
      lastGuests.current = disk;
      setSaveFailed(true);
      return;
    }
    // localStorage has no atomic read-then-write. Two tabs that both read and then both
    // write inside this effect still leave the later list; the merge only narrows that window.
    // An unreadable list reads as empty, so merging with it would drop every run this tab did
    // not just edit. Its text is already in a recovery key: write this tab's list as it is.
    const merged = disk.recovered ? local : mergeGuests(previous, local, disk);
    const saved = savePersistedRuns(merged);
    if (saved) {
      lastGuests.current = merged;
      if (merged !== local) adoptGuests(merged);
    }
    setSaveFailed(!saved);
  }, [state, skipSave, owned, adoptGuests]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent): void => {
      if (e.key !== RUNS_STORAGE_KEY || e.newValue === null) return;
      adoptGuests(guestRuns(loadPersistedRuns(), owned.current));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [adoptGuests, owned]);

  const activeRun = useMemo(() => state.runs.find((r) => r.id === state.activeRunId) ?? null, [state.runs, state.activeRunId]);
  const partyCount = useMemo(() => (activeRun ? countPartyMembers(activeRun.encounters) : 0), [activeRun]);

  const actions = useMemo(() => ({
    createRun: (gameId: string, name: string, defaultRules: string[], attemptNumber?: number): RunState => { const run = createNewRun(gameId, name, defaultRules, attemptNumber); dispatch({ type: "CREATE_RUN", run }); created(run); return run; },
    removeUnreadable: (confirmed: UnreadableRun[]) => dispatch({ type: "REMOVE_UNREADABLE", confirmed }),
    selectRun: (runId: string) => dispatch({ type: "SELECT_RUN", runId }),
    renameRun: (runId: string, name: string) => dispatch({ type: "RENAME_RUN", runId, name }),
    deleteRun: (runId: string) => { if (remove(runId)) return; removeStorageKeys(`${TAB_PREFIX}${runId}`, `${LEGACY_TAB_PREFIX}${runId}`, `${CALC_DRAFTS_STORAGE_PREFIX}${runId}`); dispatch({ type: "DELETE_RUN", runId }); },
    setRules: (rules: string[]) => dispatch({ type: "SET_RULES", rules }),
    upsertEncounter: (record: EncounterRecord) => dispatch({ type: "UPSERT_ENCOUNTER", record }),
    deleteEncounter: (locationId: string) => dispatch({ type: "DELETE_ENCOUNTER", locationId }),
    setPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => dispatch({ type: "SET_POKEMON_STATUS", locationId, status, deathNote }),
    setEncounterFieldLock: (locationId: string, field: LockableEncounterField, locked: boolean) => dispatch({ type: "SET_ENCOUNTER_FIELD_LOCK", locationId, field, locked }),
    swapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => dispatch({ type: "SWAP_PARTY_MEMBER", incomingLocationId, outgoingLocationId }),
    reorderParty: (locationId: string, toIndex: number) => dispatch({ type: "REORDER_PARTY", locationId, toIndex }),
    evolveEncounter: (locationId: string, newPokemonSlug: string, validAbilities?: string[]) => dispatch({ type: "EVOLVE_ENCOUNTER", locationId, newPokemonSlug, validAbilities }),
    setTrainerBeaten: (trainerId: string, beaten: boolean, notes?: string) => dispatch({ type: "SET_TRAINER_BEATEN", trainerId, beaten, notes }),
    setTrainerVictoryDetails: (trainerId: string, details: { teamLocationIds?: string[]; mvpLocationId?: string | null; fallenLocationIds?: string[]; notes?: string }) => dispatch({ type: "SET_TRAINER_VICTORY_DETAILS", trainerId, ...details }),
    setHallOfFame: (record: HallOfFameRecord) => dispatch({ type: "SET_HALL_OF_FAME", record }),
    clearHallOfFame: () => dispatch({ type: "CLEAR_HALL_OF_FAME" }),
    setEndedRun: (record: EndedRunRecord, attemptNumber?: number) => dispatch({ type: "SET_ENDED_RUN", record, attemptNumber }),
    clearEndedRun: () => dispatch({ type: "CLEAR_ENDED_RUN" }),
    setAttemptNumber: (attemptNumber: number) => dispatch({ type: "SET_ATTEMPT_NUMBER", attemptNumber }),
    saveLocalArchiveCopy: (run: RunState, options?: { activate?: boolean }): RunState => {
      const copy: RunState = { ...run, id: generateRunId() };
      dispatch({ type: "SAVE_LOCAL_ARCHIVE_COPY", run: copy, activate: options?.activate });
      return copy;
    },
    addCustomLocation: (location: CustomLocation) => dispatch({ type: "ADD_CUSTOM_LOCATION", location }),
    removeCustomLocation: (locationId: string) => dispatch({ type: "REMOVE_CUSTOM_LOCATION", locationId }),
    importRunJson: (raw: string) => {
      const res = parseImportedRunsJson(raw);
      if (!res.ok) return res;
      dispatch({ type: "IMPORT_RUNS", runs: res.runs, activeRunIndex: res.activeRunIndex });
      const active = res.runs[res.activeRunIndex] ?? res.runs[0];
      return { ok: true as const, run: active, runs: res.runs };
    },
    importRunState: (run: RunState): RunState => { const withId: RunState = { ...run, id: run.id || generateRunId() }; dispatch({ type: "IMPORT_RUN", run: withId }); return withId; },
    syncRunFromSave: (updatedRun: RunState, summaryLabel: string) => dispatch({ type: "SYNC_FROM_SAVE", updatedRun, summaryLabel }),
    undo: () => {
      const prior = undoState.current?.state;
      if (prior) {
        for (const run of current.current.runs) {
          const old = prior.runs.find(r => r.id === run.id);
          if (old && old.lastSave?.hash !== run.lastSave?.hash) {
            saveLifecycleStore.deleteRun(run.id);
            if (run.lastSave) saveLifecycleStore.markDismissedCandidate(run.id, run.lastSave.hash);
          }
        }
      }
      dispatch({ type: "UNDO" });
    },
    clearUndo: () => dispatch({ type: "CLEAR_UNDO" }),
  }), [created, remove]);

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
      saveFailed: saveFailed || failed || state.recoveryFailed === true,
    }),
    [state, activeRun, actions, storeState.undoSnapshot, partyCount, saveFailed, failed],
  );

  return <CloudContext.Provider value={cloud}><RunStoreContext.Provider value={value}>{children}</RunStoreContext.Provider></CloudContext.Provider>;
}

export function useRunStore(): RunStoreValue {
  const ctx = useContext(RunStoreContext);
  if (!ctx) throw new Error("useRunStore must be used within a RunProvider");
  return ctx;
}

export function useOptionalRunStore(): RunStoreValue | null {
  return useContext(RunStoreContext);
}
