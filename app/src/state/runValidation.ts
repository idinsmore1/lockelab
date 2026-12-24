import { STAT_KEYS } from "../data/stats";
import type { StatSpread } from "../types/bundle";
import {
  CURRENT_RUN_SCHEMA_VERSION,
  LOCKABLE_ENCOUNTER_FIELDS,
  type AcceptedSaveFingerprint,
  type ConfirmedSaveMatch,
  type CustomLocation,
  type EncounterFieldLocks,
  type EncounterRecord,
  type EndedRunMember,
  type EndedRunRecord,
  type HallOfFameMember,
  type HallOfFameRecord,
  type PlayerGender,
  type RunState,
  type TrainerProgress,
} from "../types/run";
import { isFiniteNum, isOptNullStr, isOptStr, isPlainObject, isSafeKey, isStrArr } from "./guards";

export const MAX_PARTY_SIZE = 6;

const VALID_OUTCOMES = new Set<string>(["caught", "missed", "skipped"]);
const VALID_STATUSES = new Set<string>(["party", "box", "dead", "released"]);
const VALID_ENDED_OUTCOMES = new Set<string>(["whiteout", "abandoned"]);
const VALID_ENDED_CAUSE_TYPES = new Set<string>(["trainer", "wild", "abandoned"]);
const LOCKABLE_FIELD_SET = new Set<string>(LOCKABLE_ENCOUNTER_FIELDS);

export const RUN_KNOWN_KEYS = new Set<string>([
  "id",
  "name",
  "gameId",
  "createdAt",
  "attemptNumber",
  "schemaVersion",
  "rules",
  "encounters",
  "beatenTrainers",
  "playerGender",
  "customLocations",
  "partyOrder",
  "hallOfFame",
  "endedRun",
  "confirmedSaveMatches",
  "lastSave",
  "acceptedSaveHash",
  "acceptedSaveFingerprint",
]);

export type RunValidationMode = "strict-local" | "forward-sync";
export type StrictRunFields = Omit<RunState, "id" | "createdAt"> & { id?: string; createdAt?: string };

/** Safe deep clone that drops unsafe prototype keys. */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSafeKey(k) && v !== undefined) {
        out[k] = deepClone(v);
      }
    }
    return out as T;
  }
  return value;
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

/** Build a deduplicated, valid list of party locationIds preserving custom ordering. */
export function normalizePartyOrder(encounters: Record<string, EncounterRecord>, existingOrder?: string[]): string[] {
  const partyMap = new Map<string, EncounterRecord>();
  for (const [id, rec] of Object.entries(encounters)) {
    if (rec.outcome === "caught" && rec.status === "party") partyMap.set(id, rec);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of existingOrder ?? []) {
    if (partyMap.has(id) && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  const remaining = Array.from(partyMap.entries())
    .filter(([id]) => !seen.has(id))
    .sort(([, a], [, b]) => a.caughtAt.localeCompare(b.caughtAt));
  for (const [id] of remaining) ordered.push(id);
  return ordered;
}

const isPlayerGender = (v: unknown): v is PlayerGender => v === "male" || v === "female";
const isStatSpread = (v: unknown): v is StatSpread => isPlainObject(v) && STAT_KEYS.every((k) => isFiniteNum(v[k]));
const isOptNullFiniteNum = (v: unknown): boolean => v === undefined || v === null || isFiniteNum(v);
// Slugs/ids from untrusted run data are used to index plain-object maps (bundle.pokemon, run.encounters, ...);
// values like "constructor" resolve to inherited Object.prototype members there and crash views.
const isOptNullSafeKey = (v: unknown): boolean => v === undefined || v === null || isSafeKey(v);

const hasBuildFields = (v: Record<string, unknown>): boolean =>
  isOptNullSafeKey(v.ability) &&
  isOptNullSafeKey(v.nature) &&
  isOptNullSafeKey(v.heldItem) &&
  (v.moves === undefined || (Array.isArray(v.moves) && v.moves.every(isSafeKey)));

const isStrictEncounterFieldLocks = (v: unknown): v is EncounterFieldLocks =>
  isPlainObject(v) && Object.entries(v).every(([k, val]) => LOCKABLE_FIELD_SET.has(k) && val === true);

const isForwardLockMap = (v: unknown): boolean => {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.every(isSafeKey);
  if (isPlainObject(v)) return Object.entries(v).every(([k, val]) => isSafeKey(k) && typeof val === "boolean");
  return false;
};

const isStrictConfirmedSaveMatch = (v: unknown): v is ConfirmedSaveMatch =>
  isPlainObject(v) &&
  isSafeKey(v.saveIdentity) &&
  v.saveIdentity.trim().length > 0 &&
  isSafeKey(v.encounterId) &&
  v.encounterId.trim().length > 0 &&
  (v.pokemonSlug === undefined || isSafeKey(v.pokemonSlug)) &&
  typeof v.confirmedAt === "string";

const isForwardConfirmedSaveMatch = (v: unknown): v is ConfirmedSaveMatch =>
  isPlainObject(v) &&
  typeof v.saveIdentity === "string" &&
  typeof v.encounterId === "string" &&
  typeof v.confirmedAt === "string" &&
  isOptStr(v.pokemonSlug);

const isStrictAcceptedSaveFingerprint = (v: unknown): v is AcceptedSaveFingerprint =>
  isPlainObject(v) &&
  typeof v.hash === "string" &&
  v.hash.trim().length > 0 &&
  typeof v.fileName === "string" &&
  isFiniteNum(v.byteLength) &&
  v.byteLength >= 0 &&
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

const isForwardAcceptedSaveFingerprint = (v: unknown): v is AcceptedSaveFingerprint =>
  isPlainObject(v) &&
  typeof v.hash === "string" &&
  typeof v.fileName === "string" &&
  isFiniteNum(v.byteLength) &&
  typeof v.acceptedAt === "string";

const isEncounterRecord = (v: unknown, mode: RunValidationMode): v is EncounterRecord => {
  if (!isPlainObject(v)) return false;
  if (!isSafeKey(v.locationId)) return false;
  if (typeof v.outcome !== "string" || !VALID_OUTCOMES.has(v.outcome)) return false;
  if (v.pokemonSlug !== null && !isSafeKey(v.pokemonSlug)) return false;
  if (typeof v.nickname !== "string") return false;
  if (v.level !== null && !isFiniteNum(v.level)) return false;
  if (typeof v.status !== "string" || !VALID_STATUSES.has(v.status)) return false;
  if (typeof v.deathNote !== "string") return false;
  if (typeof v.caughtAt !== "string") return false;
  if (!hasBuildFields(v)) return false;
  if (v.ivs !== undefined && !isStatSpread(v.ivs)) return false;
  if (v.evs !== undefined && !isStatSpread(v.evs)) return false;
  if (!isOptStr(v.saveIdentity)) return false;

  if (mode === "strict-local") {
    return (
      (v.encounterId === undefined || (isSafeKey(v.encounterId) && v.encounterId.trim().length > 0)) &&
      (v.lockedFields === undefined || isStrictEncounterFieldLocks(v.lockedFields))
    );
  }
  return (
    isOptStr(v.encounterId) &&
    isForwardLockMap(v.fieldLocks) &&
    isForwardLockMap(v.lockedFields) &&
    Object.keys(v).every(isSafeKey)
  );
};

const isTrainerProgress = (v: unknown, mode: RunValidationMode): v is TrainerProgress =>
  isPlainObject(v) &&
  typeof v.beaten === "boolean" &&
  isOptStr(v.notes) &&
  isOptStr(v.prepNotes) &&
  (v.teamLocationIds === undefined || isStrArr(v.teamLocationIds)) &&
  isOptNullStr(v.mvpLocationId) &&
  (v.fallenLocationIds === undefined || isStrArr(v.fallenLocationIds)) &&
  isOptStr(v.beatenAt) &&
  (mode === "strict-local" || Object.keys(v).every(isSafeKey));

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
  Array.isArray(v.team) &&
  v.team.every(isHallOfFameMember);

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
  typeof v.outcome === "string" &&
  VALID_ENDED_OUTCOMES.has(v.outcome) &&
  typeof v.endedAt === "string" &&
  typeof v.causeType === "string" &&
  VALID_ENDED_CAUSE_TYPES.has(v.causeType) &&
  isOptNullStr(v.trainerId) &&
  isOptStr(v.trainerName) &&
  isOptStr(v.killerPokemon) &&
  isOptStr(v.killerMove) &&
  isOptNullStr(v.locationId) &&
  isOptStr(v.locationName) &&
  isOptStr(v.reason) &&
  isOptStr(v.notes) &&
  Array.isArray(v.team) &&
  v.team.every(isEndedRunMember);

const isCustomLocation = (v: unknown): v is CustomLocation =>
  isPlainObject(v) && isSafeKey(v.id) && v.id.trim().length > 0 && typeof v.name === "string" && v.name.trim().length > 0;

const cloneEncounterStrict = (e: EncounterRecord): EncounterRecord => {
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

const cloneConfirmedSaveMatchStrict = (m: ConfirmedSaveMatch): ConfirmedSaveMatch => ({ ...m });
const cloneAcceptedSaveFingerprintStrict = (f: AcceptedSaveFingerprint): AcceptedSaveFingerprint => ({ ...f });
const cloneTrainerProgressStrict = (e: TrainerProgress): TrainerProgress => ({
  ...e,
  ...(e.teamLocationIds !== undefined ? { teamLocationIds: [...e.teamLocationIds] } : {}),
  ...(e.fallenLocationIds !== undefined ? { fallenLocationIds: [...e.fallenLocationIds] } : {}),
});

export const cloneHallOfFame = (r: HallOfFameRecord): HallOfFameRecord => ({
  ...r,
  team: r.team.map((m) => ({ ...m, ...(m.moves !== undefined ? { moves: [...m.moves] } : {}) })),
});

export const cloneEndedRun = (r: EndedRunRecord): EndedRunRecord => ({
  ...r,
  team: r.team.map((m) => ({ ...m, ...(m.moves !== undefined ? { moves: [...m.moves] } : {}) })),
});

function validateRecordMap<T>(
  raw: unknown,
  guard: (v: unknown) => v is T,
  clone: (v: T) => T,
  invalidMapError: string,
  invalidEntryError: (key: string) => string,
): { ok: true; map: Record<string, T> } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: invalidMapError };
  const map: Record<string, T> = {};
  for (const [key, entry] of Object.entries(raw)) {
    // `map["__proto__"] = x` would replace the map's prototype instead of adding an entry.
    if (!isSafeKey(key) || !guard(entry)) return { ok: false, error: invalidEntryError(key) };
    map[key] = clone(entry);
  }
  return { ok: true, map };
}

export function validateRunData(
  raw: unknown,
  mode: "strict-local",
): { ok: true; data: StrictRunFields } | { ok: false; error: string };
export function validateRunData(
  raw: unknown,
  mode: "forward-sync",
): { ok: true; run: RunState } | { ok: false; error: string };
export function validateRunData(
  raw: unknown,
  mode: RunValidationMode,
): { ok: true; data: StrictRunFields } | { ok: true; run: RunState } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: "Run data must be a JSON object." };

  const strict = mode === "strict-local";
  if (!strict) {
    for (const k of Object.keys(raw)) {
      if (!isSafeKey(k)) return { ok: false, error: `Unsafe key '${k}' in run data.` };
    }
    if (typeof raw.id !== "string" || !raw.id.trim() || !isSafeKey(raw.id)) {
      return { ok: false, error: "Missing or invalid 'id' field." };
    }
    if (typeof raw.createdAt !== "string" || !raw.createdAt.trim()) {
      return { ok: false, error: "Missing or invalid 'createdAt' field." };
    }
  }

  if (typeof raw.gameId !== "string" || !raw.gameId.trim()) return { ok: false, error: "Missing or invalid 'gameId' field." };
  if (typeof raw.name !== "string" || !raw.name.trim()) return { ok: false, error: "Missing or invalid 'name' field." };
  if (!isStrArr(raw.rules)) return { ok: false, error: "Missing or invalid 'rules' array." };

  const encRes = validateRecordMap(
    raw.encounters,
    (v): v is EncounterRecord => isEncounterRecord(v, mode),
    strict ? cloneEncounterStrict : deepClone,
    "Missing or invalid 'encounters' object.",
    (key) => `Invalid encounter record for location '${key}'.`,
  );
  if (!encRes.ok) return encRes;

  const trRes = validateRecordMap(
    raw.beatenTrainers,
    (v): v is TrainerProgress => isTrainerProgress(v, mode),
    strict ? cloneTrainerProgressStrict : deepClone,
    "Missing or invalid 'beatenTrainers' object.",
    (key) => `Invalid trainer progress for trainer '${key}'.`,
  );
  if (!trRes.ok) return trRes;

  let customLocations: CustomLocation[] | undefined;
  if (raw.customLocations !== undefined) {
    if (!Array.isArray(raw.customLocations)) return { ok: false, error: "Invalid 'customLocations' array." };
    const seen = new Set<string>();
    customLocations = [];
    for (const item of raw.customLocations) {
      if (!isCustomLocation(item)) return { ok: false, error: "Invalid entry in 'customLocations'." };
      if (!seen.has(item.id)) {
        seen.add(item.id);
        customLocations.push({ id: item.id, name: item.name.trim() });
      }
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
    hallOfFame = strict ? cloneHallOfFame(raw.hallOfFame) : deepClone(raw.hallOfFame);
  }

  let endedRun: EndedRunRecord | undefined;
  if (raw.endedRun !== undefined) {
    if (!isEndedRunRecord(raw.endedRun)) return { ok: false, error: "Invalid 'endedRun' record." };
    endedRun = strict ? cloneEndedRun(raw.endedRun) : deepClone(raw.endedRun);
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
    if (strict && (!Number.isInteger(raw.schemaVersion) || raw.schemaVersion < 1 || raw.schemaVersion > CURRENT_RUN_SCHEMA_VERSION)) {
      return { ok: false, error: `Unsupported run 'schemaVersion': ${String(raw.schemaVersion)}.` };
    }
    schemaVersion = raw.schemaVersion;
  }

  let confirmedSaveMatches: Record<string, ConfirmedSaveMatch> | undefined;
  if (raw.confirmedSaveMatches !== undefined) {
    const cmRes = validateRecordMap(
      raw.confirmedSaveMatches,
      strict ? isStrictConfirmedSaveMatch : isForwardConfirmedSaveMatch,
      strict ? cloneConfirmedSaveMatchStrict : deepClone,
      strict ? "Missing or invalid 'confirmedSaveMatches' object." : "Invalid 'confirmedSaveMatches' object.",
      (key) => (strict ? `Invalid confirmed save match '${key}'.` : `Invalid confirmedSaveMatches entry '${key}'.`),
    );
    if (!cmRes.ok) return cmRes;
    if (!strict || Object.keys(cmRes.map).length > 0) confirmedSaveMatches = cmRes.map;
  }

  let lastSave: AcceptedSaveFingerprint | undefined;
  if (raw.lastSave !== undefined) {
    const validLastSave = strict
      ? isStrictAcceptedSaveFingerprint(raw.lastSave)
      : isForwardAcceptedSaveFingerprint(raw.lastSave);
    if (!validLastSave) return { ok: false, error: "Invalid 'lastSave' fingerprint." };
    lastSave = strict
      ? cloneAcceptedSaveFingerprintStrict(raw.lastSave as AcceptedSaveFingerprint)
      : deepClone(raw.lastSave as AcceptedSaveFingerprint);
  }

  if (strict) {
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

  const run: RunState & Record<string, unknown> = {
    id: raw.id as string,
    name: raw.name,
    gameId: raw.gameId,
    createdAt: raw.createdAt as string,
    ...(schemaVersion !== undefined ? { schemaVersion } : {}),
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
  };

  // Preserve safe forward-compatible Phase 2 properties (e.g. acceptedSaveHash, confirmedMatches).
  for (const [k, v] of Object.entries(raw)) {
    if (!RUN_KNOWN_KEYS.has(k) && v !== undefined) {
      run[k] = deepClone(v);
    } else if ((k === "acceptedSaveHash" || k === "acceptedSaveFingerprint") && v !== undefined) {
      run[k] = deepClone(v);
    }
  }

  return { ok: true, run };
}
