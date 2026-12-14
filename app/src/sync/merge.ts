import type { StatSpread } from "../types/bundle";
import type {
  AcceptedSaveFingerprint,
  ConfirmedSaveMatch,
  CustomLocation,
  EncounterRecord,
  EndedRunMember,
  EndedRunRecord,
  HallOfFameMember,
  HallOfFameRecord,
  PlayerGender,
  RunState,
  TrainerProgress,
} from "../types/run";
import { isFiniteNum, isOptNullStr, isOptStr, isPlainObject, isSafeKey, isStrArr } from "../state/guards";
import { normalizePartyOrder } from "../state/runStore";

export const MAX_PARTY_SIZE = 6;

const STAT_KEYS = ["hp", "attack", "defense", "sp_atk", "sp_def", "speed"] as const;
const VALID_OUTCOMES = new Set<string>(["caught", "missed", "skipped"]);
// Include "released" forward-compatibly for Phase 2 save-import release status.
const VALID_STATUSES = new Set<string>(["party", "box", "dead", "released"]);
const VALID_ENDED_OUTCOMES = new Set<string>(["whiteout", "abandoned"]);
const VALID_ENDED_CAUSE_TYPES = new Set<string>(["trainer", "wild", "abandoned"]);

const ENCOUNTER_KNOWN_KEYS = new Set<string>([
  "locationId",
  "outcome",
  "pokemonSlug",
  "nickname",
  "level",
  "status",
  "deathNote",
  "caughtAt",
  "ability",
  "nature",
  "heldItem",
  "moves",
  "ivs",
  "evs",
  "saveIdentity",
  "encounterId",
  "fieldLocks",
  "lockedFields",
]);

const RUN_KNOWN_KEYS = new Set<string>([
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

const LOCK_MAP_KEYS = ["lockedFields", "fieldLocks"] as const;
type LockMapKey = (typeof LOCK_MAP_KEYS)[number];

export type ConflictReason =
  | "concurrent-edit"
  | "missing-base"
  | "deleted-remotely"
  | "deleted-locally-edited-remotely"
  | "party-overflow"
  | "conflicting-identity"
  | "diverged-save";

export interface ConflictField {
  /** Dot-separated path inside RunState, e.g. `encounters.route-1.nickname` or `partyOrder`. */
  path: string;
  reason: ConflictReason;
  base: unknown;
  local: unknown;
  remote: unknown;
  message: string;
}

export type MergeResult =
  | { status: "merged"; merged: RunState; conflicts: [] }
  | { status: "conflict"; merged: null; reason: ConflictReason; conflicts: ConflictField[] };

export type RunValidationResult =
  | { ok: true; run: RunState }
  | { ok: false; error: string };

/** Deep structural equality for JSON-compatible values. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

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

const isPlayerGender = (v: unknown): v is PlayerGender => v === "male" || v === "female";
const isStatSpread = (v: unknown): v is StatSpread =>
  isPlainObject(v) && STAT_KEYS.every((k) => isFiniteNum(v[k]));
const isOptNullSafeKey = (v: unknown): boolean => v === undefined || v === null || isSafeKey(v);

function hasBuildFields(v: Record<string, unknown>): boolean {
  return (
    isOptNullSafeKey(v.ability) &&
    isOptNullSafeKey(v.nature) &&
    isOptNullSafeKey(v.heldItem) &&
    (v.moves === undefined || (Array.isArray(v.moves) && v.moves.every(isSafeKey)))
  );
}

function isValidLockMap(v: unknown): boolean {
  if (v === undefined) return true;
  if (Array.isArray(v)) return v.every(isSafeKey);
  if (isPlainObject(v)) {
    return Object.entries(v).every(([k, val]) => isSafeKey(k) && typeof val === "boolean");
  }
  return false;
}

function isEncounterRecord(v: unknown): v is EncounterRecord {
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
  if (!isOptStr(v.encounterId)) return false;
  if (!isValidLockMap(v.fieldLocks) || !isValidLockMap(v.lockedFields)) return false;
  for (const key of Object.keys(v)) {
    if (!isSafeKey(key)) return false;
  }
  return true;
}

function isTrainerProgress(v: unknown): v is TrainerProgress {
  if (!isPlainObject(v)) return false;
  return (
    typeof v.beaten === "boolean" &&
    isOptStr(v.notes) &&
    (v.teamLocationIds === undefined || isStrArr(v.teamLocationIds)) &&
    isOptNullStr(v.mvpLocationId) &&
    isOptStr(v.beatenAt) &&
    Object.keys(v).every(isSafeKey)
  );
}

function isHallOfFameMember(v: unknown): v is HallOfFameMember {
  return (
    isPlainObject(v) &&
    isSafeKey(v.locationId) &&
    isSafeKey(v.pokemonSlug) &&
    typeof v.nickname === "string" &&
    (v.level === null || isFiniteNum(v.level)) &&
    typeof v.survivedGauntlet === "boolean" &&
    hasBuildFields(v)
  );
}

function isHallOfFameRecord(v: unknown): v is HallOfFameRecord {
  return (
    isPlainObject(v) &&
    typeof v.completedAt === "string" &&
    (v.championTrainerId === null || typeof v.championTrainerId === "string") &&
    isOptStr(v.notes) &&
    Array.isArray(v.team) &&
    v.team.every(isHallOfFameMember)
  );
}

function isEndedRunMember(v: unknown): v is EndedRunMember {
  return (
    isPlainObject(v) &&
    isSafeKey(v.locationId) &&
    isSafeKey(v.pokemonSlug) &&
    typeof v.nickname === "string" &&
    (v.level === null || isFiniteNum(v.level)) &&
    typeof v.faintedInFinalBattle === "boolean" &&
    hasBuildFields(v)
  );
}

function isEndedRunRecord(v: unknown): v is EndedRunRecord {
  return (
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
    v.team.every(isEndedRunMember)
  );
}

function isCustomLocation(v: unknown): v is CustomLocation {
  return (
    isPlainObject(v) &&
    isSafeKey(v.id) &&
    v.id.trim().length > 0 &&
    typeof v.name === "string" &&
    v.name.trim().length > 0
  );
}

/**
 * Validate and clone a `RunState` without regenerating `id` or `createdAt`.
 * Mirrors `runStore.tsx` validation rules and preserves safe forward-compatible fields.
 */
export function validateRunState(raw: unknown): RunValidationResult {
  if (!isPlainObject(raw)) return { ok: false, error: "Run data must be a JSON object." };
  for (const k of Object.keys(raw)) {
    if (!isSafeKey(k)) return { ok: false, error: `Unsafe key '${k}' in run data.` };
  }
  if (typeof raw.id !== "string" || !raw.id.trim() || !isSafeKey(raw.id)) {
    return { ok: false, error: "Missing or invalid 'id' field." };
  }
  if (typeof raw.createdAt !== "string" || !raw.createdAt.trim()) {
    return { ok: false, error: "Missing or invalid 'createdAt' field." };
  }
  if (typeof raw.gameId !== "string" || !raw.gameId.trim()) {
    return { ok: false, error: "Missing or invalid 'gameId' field." };
  }
  if (typeof raw.name !== "string" || !raw.name.trim()) {
    return { ok: false, error: "Missing or invalid 'name' field." };
  }
  if (!isStrArr(raw.rules)) return { ok: false, error: "Missing or invalid 'rules' array." };

  if (!isPlainObject(raw.encounters)) {
    return { ok: false, error: "Missing or invalid 'encounters' object." };
  }
  const encounters: Record<string, EncounterRecord> = {};
  for (const [key, entry] of Object.entries(raw.encounters)) {
    if (!isSafeKey(key) || !isEncounterRecord(entry)) {
      return { ok: false, error: `Invalid encounter record for location '${key}'.` };
    }
    encounters[key] = deepClone(entry);
  }

  if (!isPlainObject(raw.beatenTrainers)) {
    return { ok: false, error: "Missing or invalid 'beatenTrainers' object." };
  }
  const beatenTrainers: Record<string, TrainerProgress> = {};
  for (const [key, entry] of Object.entries(raw.beatenTrainers)) {
    if (!isSafeKey(key) || !isTrainerProgress(entry)) {
      return { ok: false, error: `Invalid trainer progress for trainer '${key}'.` };
    }
    beatenTrainers[key] = deepClone(entry);
  }

  let customLocations: CustomLocation[] | undefined;
  if (raw.customLocations !== undefined) {
    if (!Array.isArray(raw.customLocations)) {
      return { ok: false, error: "Invalid 'customLocations' array." };
    }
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

  const normalizedPartyOrder = normalizePartyOrder(encounters, partyOrder);
  for (const overflowId of normalizedPartyOrder.slice(MAX_PARTY_SIZE)) {
    if (encounters[overflowId]) {
      encounters[overflowId] = { ...encounters[overflowId], status: "box" };
    }
  }
  const finalPartyOrder = normalizePartyOrder(encounters, partyOrder);

  let playerGender: PlayerGender | undefined;
  if (raw.playerGender !== undefined) {
    if (!isPlayerGender(raw.playerGender)) return { ok: false, error: "Invalid 'playerGender' field." };
    playerGender = raw.playerGender;
  }

  let hallOfFame: HallOfFameRecord | undefined;
  if (raw.hallOfFame !== undefined) {
    if (!isHallOfFameRecord(raw.hallOfFame)) return { ok: false, error: "Invalid 'hallOfFame' record." };
    hallOfFame = deepClone(raw.hallOfFame);
  }

  let endedRun: EndedRunRecord | undefined;
  if (raw.endedRun !== undefined) {
    if (!isEndedRunRecord(raw.endedRun)) return { ok: false, error: "Invalid 'endedRun' record." };
    endedRun = deepClone(raw.endedRun);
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
    schemaVersion = raw.schemaVersion;
  }

  let confirmedSaveMatches: Record<string, ConfirmedSaveMatch> | undefined;
  if (raw.confirmedSaveMatches !== undefined) {
    if (!isPlainObject(raw.confirmedSaveMatches)) {
      return { ok: false, error: "Invalid 'confirmedSaveMatches' object." };
    }
    confirmedSaveMatches = {};
    for (const [k, entry] of Object.entries(raw.confirmedSaveMatches)) {
      if (
        !isSafeKey(k) ||
        !isPlainObject(entry) ||
        typeof entry.saveIdentity !== "string" ||
        typeof entry.encounterId !== "string" ||
        typeof entry.confirmedAt !== "string" ||
        !isOptStr(entry.pokemonSlug)
      ) {
        return { ok: false, error: `Invalid confirmedSaveMatches entry '${k}'.` };
      }
      confirmedSaveMatches[k] = deepClone(entry as unknown as ConfirmedSaveMatch);
    }
  }

  let lastSave: AcceptedSaveFingerprint | undefined;
  if (raw.lastSave !== undefined) {
    if (
      !isPlainObject(raw.lastSave) ||
      typeof raw.lastSave.hash !== "string" ||
      typeof raw.lastSave.fileName !== "string" ||
      !isFiniteNum(raw.lastSave.byteLength) ||
      typeof raw.lastSave.acceptedAt !== "string"
    ) {
      return { ok: false, error: "Invalid 'lastSave' fingerprint." };
    }
    lastSave = deepClone(raw.lastSave as unknown as AcceptedSaveFingerprint);
  }

  const run: RunState & Record<string, unknown> = {
    id: raw.id,
    name: raw.name,
    gameId: raw.gameId,
    createdAt: raw.createdAt,
    ...(schemaVersion !== undefined ? { schemaVersion } : {}),
    rules: [...raw.rules],
    encounters,
    beatenTrainers,
    ...(attemptNumber !== undefined ? { attemptNumber } : {}),
    ...(playerGender !== undefined ? { playerGender } : {}),
    ...(customLocations !== undefined ? { customLocations } : {}),
    ...(partyOrder !== undefined || finalPartyOrder.length > 0 ? { partyOrder: finalPartyOrder } : {}),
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

type FieldMergeOutcome<T> =
  | { ok: true; value: T }
  | { ok: false };

function mergeAtomic<T>(
  hasBase: boolean,
  baseVal: T,
  localVal: T,
  remoteVal: T,
): FieldMergeOutcome<T> {
  if (deepEqual(localVal, remoteVal)) {
    return { ok: true, value: deepClone(localVal) };
  }
  if (hasBase) {
    if (deepEqual(localVal, baseVal)) return { ok: true, value: deepClone(remoteVal) };
    if (deepEqual(remoteVal, baseVal)) return { ok: true, value: deepClone(localVal) };
  }
  return { ok: false };
}

function getRecordExtra(obj: unknown): Record<string, unknown> {
  return isPlainObject(obj) ? obj : {};
}

function detectLockMapStyle(
  ...records: Array<EncounterRecord | undefined>
): { key: LockMapKey; style: "array" | "record" } | null {
  for (const rec of records) {
    if (!rec) continue;
    const raw = getRecordExtra(rec);
    for (const key of LOCK_MAP_KEYS) {
      const val = raw[key];
      if (Array.isArray(val)) return { key, style: "array" };
      if (isPlainObject(val)) return { key, style: "record" };
    }
  }
  return null;
}

function extractLockSet(rec: EncounterRecord | undefined): Set<string> {
  const set = new Set<string>();
  if (!rec) return set;
  const raw = getRecordExtra(rec);
  for (const key of LOCK_MAP_KEYS) {
    const val = raw[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string") set.add(item);
      }
    } else if (isPlainObject(val)) {
      for (const [field, locked] of Object.entries(val)) {
        if (locked === true) set.add(field);
      }
    }
  }
  return set;
}

function writeLockSet(
  target: Record<string, unknown>,
  lockSet: Set<string>,
  styleInfo: { key: LockMapKey; style: "array" | "record" } | null,
): void {
  if (!styleInfo) return;
  if (styleInfo.style === "array") {
    const arr = Array.from(lockSet).sort();
    if (arr.length > 0) target[styleInfo.key] = arr;
    else delete target[styleInfo.key];
  } else {
    const obj: Record<string, boolean> = {};
    for (const field of Array.from(lockSet).sort()) {
      obj[field] = true;
    }
    if (Object.keys(obj).length > 0) target[styleInfo.key] = obj;
    else delete target[styleInfo.key];
  }
}

function mergeStatSpread(
  hasBase: boolean,
  baseVal: StatSpread | undefined,
  localVal: StatSpread | undefined,
  remoteVal: StatSpread | undefined,
): FieldMergeOutcome<StatSpread | undefined> {
  const atomic = mergeAtomic(hasBase, baseVal, localVal, remoteVal);
  if (atomic.ok) return atomic;
  if (!hasBase || !baseVal || !localVal || !remoteVal) return { ok: false };
  const merged: StatSpread = { ...baseVal };
  for (const k of STAT_KEYS) {
    const m = mergeAtomic(true, baseVal[k], localVal[k], remoteVal[k]);
    if (!m.ok) return { ok: false };
    merged[k] = m.value;
  }
  return { ok: true, value: merged };
}

function getEncounterIdentity(rec: EncounterRecord | undefined): {
  saveIdentity: string | undefined;
  encounterId: string | undefined;
} {
  if (!rec) return { saveIdentity: undefined, encounterId: undefined };
  const raw = getRecordExtra(rec);
  return {
    saveIdentity: typeof rec.saveIdentity === "string" ? rec.saveIdentity : undefined,
    encounterId: typeof raw.encounterId === "string" ? raw.encounterId : undefined,
  };
}

function mergeEncounter(
  locationId: string,
  base: EncounterRecord | undefined,
  local: EncounterRecord | undefined,
  remote: EncounterRecord | undefined,
  hasRunBase: boolean,
  conflicts: ConflictField[],
): EncounterRecord | undefined {
  // Exact match (both present identically or both absent).
  if (deepEqual(local, remote)) {
    return local ? deepClone(local) : undefined;
  }

  // Deletion / addition cases.
  if (hasRunBase) {
    if (deepEqual(local, base)) return remote ? deepClone(remote) : undefined;
    if (deepEqual(remote, base)) return local ? deepClone(local) : undefined;
  }

  // Both sides changed from base (or no base exists).
  if (!local || !remote) {
    const reason: ConflictReason = hasRunBase ? "concurrent-edit" : "missing-base";
    conflicts.push({
      path: `encounters.${locationId}`,
      reason,
      base: base ?? null,
      local: local ?? null,
      remote: remote ?? null,
      message: !local
        ? `Encounter at '${locationId}' was removed locally but modified remotely.`
        : `Encounter at '${locationId}' was modified locally but removed remotely.`,
    });
    return local ? deepClone(local) : undefined;
  }

  // Both local and remote added a brand new encounter at the same location with different contents.
  if (!base) {
    const reason: ConflictReason = hasRunBase ? "concurrent-edit" : "missing-base";
    conflicts.push({
      path: `encounters.${locationId}`,
      reason,
      base: null,
      local: deepClone(local),
      remote: deepClone(remote),
      message: hasRunBase
        ? `Both devices added different encounters at '${locationId}'.`
        : `Encounter at '${locationId}' differs and has no shared base.`,
    });
    return deepClone(local);
  }

  // Both modified an existing encounter from `base`.
  const baseId = getEncounterIdentity(base);
  const localId = getEncounterIdentity(local);
  const remoteId = getEncounterIdentity(remote);

  const localOutcomeChanged = local.outcome !== base.outcome;
  const remoteOutcomeChanged = remote.outcome !== base.outcome;
  const localIdentityChanged =
    localId.saveIdentity !== baseId.saveIdentity ||
    localId.encounterId !== baseId.encounterId ||
    local.caughtAt !== base.caughtAt;
  const remoteIdentityChanged =
    remoteId.saveIdentity !== baseId.saveIdentity ||
    remoteId.encounterId !== baseId.encounterId ||
    remote.caughtAt !== base.caughtAt;

  // Related-change guard: outcome changed on one side while anything else changed on the other.
  if (localOutcomeChanged || remoteOutcomeChanged) {
    if (local.outcome !== remote.outcome) {
      conflicts.push({
        path: `encounters.${locationId}.outcome`,
        reason: "concurrent-edit",
        base: base.outcome,
        local: local.outcome,
        remote: remote.outcome,
        message: `Outcome at '${locationId}' changed incompatibly with concurrent edits.`,
      });
      return deepClone(local);
    }
  }

  // Related-change guard: identity replacement on one side while the other side edited the old Pokémon.
  if (
    (localIdentityChanged && !deepEqual(remote, base)) ||
    (remoteIdentityChanged && !deepEqual(local, base))
  ) {
    // Allow if BOTH sides made the exact same identity change and edited independent fields.
    const sameIdentity =
      localId.saveIdentity === remoteId.saveIdentity &&
      localId.encounterId === remoteId.encounterId &&
      local.caughtAt === remote.caughtAt;
    if (!sameIdentity) {
      conflicts.push({
        path: `encounters.${locationId}`,
        reason: "conflicting-identity",
        base: deepClone(base),
        local: deepClone(local),
        remote: deepClone(remote),
        message: `Encounter identity at '${locationId}' diverged alongside concurrent edits.`,
      });
      return deepClone(local);
    }
  }

  // Related-change guard: deathNote edited while the Pokémon was revived on the other side.
  const localRevived = base.status === "dead" && local.status !== "dead";
  const remoteRevived = base.status === "dead" && remote.status !== "dead";
  const localDeathNoteChanged = local.deathNote !== base.deathNote;
  const remoteDeathNoteChanged = remote.deathNote !== base.deathNote;
  if ((localRevived && remoteDeathNoteChanged) || (remoteRevived && localDeathNoteChanged)) {
    conflicts.push({
      path: `encounters.${locationId}.status`,
      reason: "concurrent-edit",
      base: { status: base.status, deathNote: base.deathNote },
      local: { status: local.status, deathNote: local.deathNote },
      remote: { status: remote.status, deathNote: remote.deathNote },
      message: `Death status and death note at '${locationId}' changed incompatibly.`,
    });
    return deepClone(local);
  }

  // Merge fields individually while coupling each field with its lock flag!
  const baseLocks = extractLockSet(base);
  const localLocks = extractLockSet(local);
  const remoteLocks = extractLockSet(remote);
  const lockStyle = detectLockMapStyle(local, remote, base);
  const mergedLocks = new Set<string>();

  const merged: EncounterRecord & Record<string, unknown> = {
    locationId: local.locationId,
    outcome: local.outcome,
    pokemonSlug: base.pokemonSlug,
    nickname: base.nickname,
    level: base.level,
    status: base.status,
    deathNote: base.deathNote,
    caughtAt: local.caughtAt,
  };

  // Helper to merge a field coupled with its lock bit.
  const mergeCoupledField = <T>(
    fieldName: string,
    bVal: T,
    lVal: T,
    rVal: T,
    statSpread = false,
  ): { ok: true; value: T; locked: boolean } | { ok: false } => {
    const bLocked = baseLocks.has(fieldName);
    const lLocked = localLocks.has(fieldName);
    const rLocked = remoteLocks.has(fieldName);

    const bPair = { v: bVal, l: bLocked };
    const lPair = { v: lVal, l: lLocked };
    const rPair = { v: rVal, l: rLocked };

    if (deepEqual(lPair, rPair)) {
      return { ok: true, value: deepClone(lVal), locked: lLocked };
    }
    if (deepEqual(lPair, bPair)) {
      return { ok: true, value: deepClone(rVal), locked: rLocked };
    }
    if (deepEqual(rPair, bPair)) {
      return { ok: true, value: deepClone(lVal), locked: lLocked };
    }

    // If neither side touched the lock bit and this is a StatSpread, try stat-by-stat merge.
    if (statSpread && bLocked === lLocked && bLocked === rLocked) {
      const spreadMerge = mergeStatSpread(
        true,
        bVal as unknown as StatSpread | undefined,
        lVal as unknown as StatSpread | undefined,
        rVal as unknown as StatSpread | undefined,
      );
      if (spreadMerge.ok) {
        return { ok: true, value: spreadMerge.value as unknown as T, locked: lLocked };
      }
    }

    conflicts.push({
      path: `encounters.${locationId}.${fieldName}`,
      reason: "concurrent-edit",
      base: bLocked ? { value: bVal, locked: bLocked } : bVal,
      local: lLocked || rLocked ? { value: lVal, locked: lLocked } : lVal,
      remote: lLocked || rLocked ? { value: rVal, locked: rLocked } : rVal,
      message: `Conflicting edits to '${fieldName}' on encounter '${locationId}'.`,
    });
    return { ok: false };
  };

  const applyCoupled = <K extends keyof EncounterRecord>(
    fieldName: K,
    statSpread = false,
  ): void => {
    const res = mergeCoupledField(
      String(fieldName),
      base[fieldName],
      local[fieldName],
      remote[fieldName],
      statSpread,
    );
    if (res.ok) {
      if (res.value !== undefined) {
        (merged as Record<string, unknown>)[String(fieldName)] = res.value;
      } else {
        delete (merged as Record<string, unknown>)[String(fieldName)];
      }
      if (res.locked) mergedLocks.add(String(fieldName));
    }
  };

  applyCoupled("pokemonSlug");
  applyCoupled("nickname");
  applyCoupled("level");
  applyCoupled("status");
  applyCoupled("deathNote");
  applyCoupled("ability");
  applyCoupled("nature");
  applyCoupled("heldItem");
  applyCoupled("moves");
  applyCoupled("ivs", true);
  applyCoupled("evs", true);

  // Merge identity fields (already validated for compatibility above).
  const saveIdRes = mergeAtomic(true, base.saveIdentity, local.saveIdentity, remote.saveIdentity);
  if (saveIdRes.ok && saveIdRes.value !== undefined) {
    merged.saveIdentity = saveIdRes.value;
  }
  const encIdRes = mergeAtomic(true, base.encounterId, local.encounterId, remote.encounterId);
  if (encIdRes.ok && encIdRes.value !== undefined) {
    merged.encounterId = encIdRes.value;
  }

  // Merge any extra forward-compatible fields on EncounterRecord.
  const extraKeys = new Set<string>([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ]);
  for (const key of extraKeys) {
    if (ENCOUNTER_KNOWN_KEYS.has(key) || !isSafeKey(key)) continue;
    const res = mergeCoupledField(
      key,
      getRecordExtra(base)[key],
      getRecordExtra(local)[key],
      getRecordExtra(remote)[key],
    );
    if (res.ok) {
      if (res.value !== undefined) merged[key] = res.value;
      if (res.locked) mergedLocks.add(key);
    }
  }

  // Preserve locks on any non-standard lock names that only appeared in lock maps.
  const handledLockFields = new Set<string>([
    "pokemonSlug",
    "nickname",
    "level",
    "status",
    "deathNote",
    "ability",
    "nature",
    "heldItem",
    "moves",
    "ivs",
    "evs",
    ...extraKeys,
  ]);
  const extraLockNames = new Set<string>([...baseLocks, ...localLocks, ...remoteLocks]);
  for (const lockName of extraLockNames) {
    if (handledLockFields.has(lockName)) continue;
    const m = mergeAtomic(
      true,
      baseLocks.has(lockName),
      localLocks.has(lockName),
      remoteLocks.has(lockName),
    );
    if (m.ok && m.value) mergedLocks.add(lockName);
  }

  writeLockSet(merged, mergedLocks, lockStyle);
  return merged;
}

function mergeTrainer(
  trainerId: string,
  base: TrainerProgress | undefined,
  local: TrainerProgress | undefined,
  remote: TrainerProgress | undefined,
  hasRunBase: boolean,
  conflicts: ConflictField[],
): TrainerProgress | undefined {
  if (deepEqual(local, remote)) return local ? deepClone(local) : undefined;
  if (hasRunBase) {
    if (deepEqual(local, base)) return remote ? deepClone(remote) : undefined;
    if (deepEqual(remote, base)) return local ? deepClone(local) : undefined;
  }

  if (!local || !remote) {
    conflicts.push({
      path: `beatenTrainers.${trainerId}`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base ?? null,
      local: local ?? null,
      remote: remote ?? null,
      message: `Trainer progress for '${trainerId}' was removed on one device and edited on another.`,
    });
    return local ? deepClone(local) : undefined;
  }

  const b: TrainerProgress = base ?? { beaten: false };
  const hasEntryBase = hasRunBase && base !== undefined;

  // Check beaten flag first.
  const beatenRes = mergeAtomic(hasEntryBase, b.beaten, local.beaten, remote.beaten);
  if (!beatenRes.ok) {
    conflicts.push({
      path: `beatenTrainers.${trainerId}.beaten`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base?.beaten ?? null,
      local: local.beaten,
      remote: remote.beaten,
      message: `Trainer '${trainerId}' beaten status diverged.`,
    });
    return deepClone(local);
  }

  const merged: TrainerProgress = { beaten: beatenRes.value };

  // If one side cleared `beaten` to false while the other modified notes/team/mvp, conflict.
  const localUnbeat = hasEntryBase && b.beaten && !local.beaten;
  const remoteUnbeat = hasEntryBase && b.beaten && !remote.beaten;
  if (
    (localUnbeat &&
      (!deepEqual(remote.notes, b.notes) ||
        !deepEqual(remote.teamLocationIds, b.teamLocationIds) ||
        !deepEqual(remote.mvpLocationId, b.mvpLocationId))) ||
    (remoteUnbeat &&
      (!deepEqual(local.notes, b.notes) ||
        !deepEqual(local.teamLocationIds, b.teamLocationIds) ||
        !deepEqual(local.mvpLocationId, b.mvpLocationId)))
  ) {
    conflicts.push({
      path: `beatenTrainers.${trainerId}`,
      reason: "concurrent-edit",
      base: deepClone(b),
      local: deepClone(local),
      remote: deepClone(remote),
      message: `Trainer '${trainerId}' was unbeaten on one device while details were updated on another.`,
    });
    return deepClone(local);
  }

  const notesRes = mergeAtomic(hasEntryBase, b.notes, local.notes, remote.notes);
  if (notesRes.ok) {
    if (notesRes.value !== undefined) merged.notes = notesRes.value;
  } else {
    conflicts.push({
      path: `beatenTrainers.${trainerId}.notes`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base?.notes ?? null,
      local: local.notes ?? null,
      remote: remote.notes ?? null,
      message: `Trainer '${trainerId}' notes diverged.`,
    });
  }

  const teamRes = mergeAtomic(
    hasEntryBase,
    b.teamLocationIds,
    local.teamLocationIds,
    remote.teamLocationIds,
  );
  if (teamRes.ok) {
    if (teamRes.value !== undefined) merged.teamLocationIds = teamRes.value;
  } else {
    conflicts.push({
      path: `beatenTrainers.${trainerId}.teamLocationIds`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base?.teamLocationIds ?? null,
      local: local.teamLocationIds ?? null,
      remote: remote.teamLocationIds ?? null,
      message: `Trainer '${trainerId}' team diverged.`,
    });
  }

  const mvpRes = mergeAtomic(
    hasEntryBase,
    b.mvpLocationId,
    local.mvpLocationId,
    remote.mvpLocationId,
  );
  if (mvpRes.ok) {
    if (mvpRes.value !== undefined) merged.mvpLocationId = mvpRes.value;
  } else {
    conflicts.push({
      path: `beatenTrainers.${trainerId}.mvpLocationId`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base?.mvpLocationId ?? null,
      local: local.mvpLocationId ?? null,
      remote: remote.mvpLocationId ?? null,
      message: `Trainer '${trainerId}' MVP diverged.`,
    });
  }

  const fallenRes = mergeAtomic(
    hasEntryBase,
    b.fallenLocationIds,
    local.fallenLocationIds,
    remote.fallenLocationIds,
  );
  if (fallenRes.ok) {
    if (fallenRes.value !== undefined) merged.fallenLocationIds = fallenRes.value;
  } else {
    conflicts.push({
      path: `beatenTrainers.${trainerId}.fallenLocationIds`,
      reason: hasRunBase ? "concurrent-edit" : "missing-base",
      base: base?.fallenLocationIds ?? null,
      local: local.fallenLocationIds ?? null,
      remote: remote.fallenLocationIds ?? null,
      message: `Trainer '${trainerId}' fallen Pokémon diverged.`,
    });
  }

  // `beatenAt`: if both devices marked the same trainer beaten concurrently, pick the earlier timestamp
  // so identical "beat trainer" actions merge once without spurious timestamp conflicts.
  const beatenAtRes = mergeAtomic(hasEntryBase, b.beatenAt, local.beatenAt, remote.beatenAt);
  if (beatenAtRes.ok) {
    if (beatenAtRes.value !== undefined) merged.beatenAt = beatenAtRes.value;
  } else if (merged.beaten && local.beatenAt && remote.beatenAt) {
    merged.beatenAt =
      local.beatenAt.localeCompare(remote.beatenAt) <= 0 ? local.beatenAt : remote.beatenAt;
  } else if (local.beatenAt ?? remote.beatenAt) {
    merged.beatenAt = local.beatenAt ?? remote.beatenAt;
  }

  return merged;
}

function mergeRules(
  base: RunState | null,
  localRules: string[],
  remoteRules: string[],
  conflicts: ConflictField[],
): string[] {
  if (deepEqual(localRules, remoteRules)) return [...localRules];
  if (!base) {
    const localSet = new Set(localRules);
    const remoteSet = new Set(remoteRules);
    if (localSet.size === remoteSet.size && [...localSet].every((r) => remoteSet.has(r))) {
      return [...localRules];
    }
    conflicts.push({
      path: "rules",
      reason: "missing-base",
      base: null,
      local: [...localRules],
      remote: [...remoteRules],
      message: "Run rules differ and have no shared base.",
    });
    return [...localRules];
  }
  const baseSet = new Set(base.rules);
  const localSet = new Set(localRules);
  const remoteSet = new Set(remoteRules);

  const removedByLocal = new Set(base.rules.filter((r) => !localSet.has(r)));
  const removedByRemote = new Set(base.rules.filter((r) => !remoteSet.has(r)));

  const result: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (rule: string): void => {
    if (!seen.has(rule)) {
      seen.add(rule);
      result.push(rule);
    }
  };

  for (const r of base.rules) {
    if (!removedByLocal.has(r) && !removedByRemote.has(r)) pushUnique(r);
  }
  // Sort additions deterministically so merging in either order produces the same array.
  const additions = new Set<string>();
  for (const r of localRules) {
    if (!baseSet.has(r)) additions.add(r);
  }
  for (const r of remoteRules) {
    if (!baseSet.has(r)) additions.add(r);
  }
  for (const r of Array.from(additions).sort()) {
    pushUnique(r);
  }
  return result;
}

function mergeCustomLocations(
  base: RunState | null,
  local: CustomLocation[] | undefined,
  remote: CustomLocation[] | undefined,
  mergedEncounters: Record<string, EncounterRecord>,
  conflicts: ConflictField[],
): CustomLocation[] | undefined {
  if (deepEqual(local, remote)) return local ? deepClone(local) : undefined;
  const baseMap = new Map((base?.customLocations ?? []).map((l) => [l.id, l]));
  const localMap = new Map((local ?? []).map((l) => [l.id, l]));
  const remoteMap = new Map((remote ?? []).map((l) => [l.id, l]));

  const allIds = Array.from(new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])).sort();
  const merged: CustomLocation[] = [];

  for (const id of allIds) {
    const bLoc = baseMap.get(id);
    const lLoc = localMap.get(id);
    const rLoc = remoteMap.get(id);
    const res = mergeAtomic(base !== null, bLoc, lLoc, rLoc);
    if (res.ok) {
      if (res.value) {
        merged.push(res.value);
      } else if (id in mergedEncounters) {
        // Related-change guard: custom location deleted on one device while an encounter was added to it on another.
        conflicts.push({
          path: `customLocations.${id}`,
          reason: "concurrent-edit",
          base: bLoc ?? null,
          local: lLoc ?? null,
          remote: rLoc ?? null,
          message: `Custom location '${id}' was removed on one device while an encounter exists for it on another.`,
        });
      }
    } else {
      conflicts.push({
        path: `customLocations.${id}`,
        reason: base ? "concurrent-edit" : "missing-base",
        base: bLoc ?? null,
        local: lLoc ?? null,
        remote: rLoc ?? null,
        message: `Custom location '${id}' diverged.`,
      });
      if (lLoc) merged.push(deepClone(lLoc));
    }
  }

  if (merged.length === 0 && local === undefined && remote === undefined) return undefined;
  return merged;
}

function mergePartyOrder(
  base: RunState | null,
  local: RunState,
  remote: RunState,
  mergedEncounters: Record<string, EncounterRecord>,
  conflicts: ConflictField[],
): string[] | undefined {
  const partyIds = Object.entries(mergedEncounters)
    .filter(([, rec]) => rec.outcome === "caught" && rec.status === "party")
    .map(([id]) => id);

  // Guard: concurrent additions to party exceeding MAX_PARTY_SIZE (6) must conflict!
  if (partyIds.length > MAX_PARTY_SIZE) {
    conflicts.push({
      path: "partyOrder",
      reason: "party-overflow",
      base: base ? normalizePartyOrder(base.encounters, base.partyOrder) : null,
      local: normalizePartyOrder(local.encounters, local.partyOrder),
      remote: normalizePartyOrder(remote.encounters, remote.partyOrder),
      message: `Merged party has ${partyIds.length} Pokémon (maximum is ${MAX_PARTY_SIZE}).`,
    });
    return normalizePartyOrder(local.encounters, local.partyOrder);
  }

  const partySet = new Set(partyIds);
  const localOrder = normalizePartyOrder(local.encounters, local.partyOrder);
  const remoteOrder = normalizePartyOrder(remote.encounters, remote.partyOrder);

  if (!base) {
    if (deepEqual(localOrder, remoteOrder)) {
      return localOrder.length > 0 || local.partyOrder !== undefined || remote.partyOrder !== undefined
        ? localOrder
        : undefined;
    }
    conflicts.push({
      path: "partyOrder",
      reason: "missing-base",
      base: null,
      local: localOrder,
      remote: remoteOrder,
      message: "Party order differs and has no shared base.",
    });
    return localOrder;
  }

  const baseOrder = normalizePartyOrder(base.encounters, base.partyOrder);
  const baseSet = new Set(baseOrder);

  // Compare relative order of members that were in `baseOrder` AND remain in the merged party.
  const baseSurviving = baseOrder.filter((id) => partySet.has(id));
  const localSurviving = localOrder.filter((id) => baseSet.has(id) && partySet.has(id));
  const remoteSurviving = remoteOrder.filter((id) => baseSet.has(id) && partySet.has(id));

  const localReordered = !deepEqual(localSurviving, baseSurviving);
  const remoteReordered = !deepEqual(remoteSurviving, baseSurviving);

  let orderedSurviving: string[];
  if (localReordered && remoteReordered) {
    if (deepEqual(localSurviving, remoteSurviving)) {
      orderedSurviving = localSurviving;
    } else {
      conflicts.push({
        path: "partyOrder",
        reason: "concurrent-edit",
        base: baseOrder,
        local: localOrder,
        remote: remoteOrder,
        message: "Both devices reordered the party differently.",
      });
      return localOrder;
    }
  } else if (localReordered) {
    orderedSurviving = localSurviving;
  } else if (remoteReordered) {
    orderedSurviving = remoteSurviving;
  } else {
    orderedSurviving = baseSurviving;
  }

  // Handle newly added party members (added by local, remote, or both).
  // If one side swapped member X out for Y at X's slot (preserving slot position), respect that if unambiguous;
  // otherwise append new party members deterministically by (caughtAt, locationId) for commutativity!
  const survivingSet = new Set(orderedSurviving);
  const newMembers = partyIds
    .filter((id) => !survivingSet.has(id))
    .sort((a, b) => {
      const ca = mergedEncounters[a]?.caughtAt ?? "";
      const cb = mergedEncounters[b]?.caughtAt ?? "";
      const cmp = ca.localeCompare(cb);
      return cmp !== 0 ? cmp : a.localeCompare(b);
    });

  // If ONLY local added new members (remote didn't change partyOrder), preserve local's exact ordering!
  const localChangedOrder = !deepEqual(localOrder, baseOrder);
  const remoteChangedOrder = !deepEqual(remoteOrder, baseOrder);
  if (localChangedOrder && !remoteChangedOrder) {
    return normalizePartyOrder(mergedEncounters, localOrder);
  }
  if (remoteChangedOrder && !localChangedOrder) {
    return normalizePartyOrder(mergedEncounters, remoteOrder);
  }

  const combined = [...orderedSurviving, ...newMembers];
  const normalized = normalizePartyOrder(mergedEncounters, combined);
  if (
    normalized.length === 0 &&
    local.partyOrder === undefined &&
    remote.partyOrder === undefined &&
    base.partyOrder === undefined
  ) {
    return undefined;
  }
  return normalized;
}

function checkDuplicateIdentities(
  base: RunState | null,
  mergedEncounters: Record<string, EncounterRecord>,
  local: RunState,
  remote: RunState,
  conflicts: ConflictField[],
): void {
  const baseSaveIdOwners = new Map<string, Set<string>>();
  const baseEncIdOwners = new Map<string, Set<string>>();
  if (base) {
    for (const [locId, rec] of Object.entries(base.encounters)) {
      const id = getEncounterIdentity(rec);
      if (id.saveIdentity) {
        let s = baseSaveIdOwners.get(id.saveIdentity);
        if (!s) baseSaveIdOwners.set(id.saveIdentity, (s = new Set()));
        s.add(locId);
      }
      if (id.encounterId) {
        let s = baseEncIdOwners.get(id.encounterId);
        if (!s) baseEncIdOwners.set(id.encounterId, (s = new Set()));
        s.add(locId);
      }
    }
  }

  const saveIdMap = new Map<string, string[]>();
  const encIdMap = new Map<string, string[]>();
  for (const [locId, rec] of Object.entries(mergedEncounters)) {
    const id = getEncounterIdentity(rec);
    if (id.saveIdentity) {
      const list = saveIdMap.get(id.saveIdentity) ?? [];
      list.push(locId);
      saveIdMap.set(id.saveIdentity, list);
    }
    if (id.encounterId) {
      const list = encIdMap.get(id.encounterId) ?? [];
      list.push(locId);
      encIdMap.set(id.encounterId, list);
    }
  }

  for (const [saveId, locIds] of saveIdMap.entries()) {
    if (locIds.length > 1) {
      const baseOwners = baseSaveIdOwners.get(saveId);
      const alreadyDupedInBase =
        baseOwners !== undefined && locIds.every((id) => baseOwners.has(id));
      if (!alreadyDupedInBase) {
        const sorted = [...locIds].sort();
        conflicts.push({
          path: `encounters.${sorted[0]}.saveIdentity`,
          reason: "conflicting-identity",
          base: base ? sorted.map((id) => base.encounters[id]?.saveIdentity ?? null) : null,
          local: sorted.map((id) => local.encounters[id]?.saveIdentity ?? null),
          remote: sorted.map((id) => remote.encounters[id]?.saveIdentity ?? null),
          message: `Duplicate saveIdentity '${saveId}' assigned to multiple locations: ${sorted.join(", ")}.`,
        });
      }
    }
  }

  for (const [encId, locIds] of encIdMap.entries()) {
    if (locIds.length > 1) {
      const baseOwners = baseEncIdOwners.get(encId);
      const alreadyDupedInBase =
        baseOwners !== undefined && locIds.every((id) => baseOwners.has(id));
      if (!alreadyDupedInBase) {
        const sorted = [...locIds].sort();
        conflicts.push({
          path: `encounters.${sorted[0]}.encounterId`,
          reason: "conflicting-identity",
          base: base ? sorted.map((id) => getEncounterIdentity(base.encounters[id]).encounterId ?? null) : null,
          local: sorted.map((id) => getEncounterIdentity(local.encounters[id]).encounterId ?? null),
          remote: sorted.map((id) => getEncounterIdentity(remote.encounters[id]).encounterId ?? null),
          message: `Duplicate encounterId '${encId}' assigned to multiple locations: ${sorted.join(", ")}.`,
        });
      }
    }
  }
}

function summarizeConflictReason(base: RunState | null, conflicts: ConflictField[]): ConflictReason {
  if (!base) return "missing-base";
  if (conflicts.some((c) => c.reason === "diverged-save")) return "diverged-save";
  if (conflicts.some((c) => c.reason === "conflicting-identity")) return "conflicting-identity";
  if (conflicts.some((c) => c.reason === "party-overflow")) return "party-overflow";
  return conflicts[0]?.reason ?? "concurrent-edit";
}

export interface MergeRunOptions {
  /** Optional emulator save hashes if tracked alongside metadata rather than inside RunState. */
  baseAcceptedHash?: string | null;
  localAcceptedHash?: string | null;
  remoteAcceptedHash?: string | null;
}

/**
 * Three-way merge of a Nuzlocke `RunState`.
 *
 * - Merges independent tracker edits cleanly and applies identical edits once.
 * - Keeps field locks coupled with their values.
 * - Validates related changes together (party size <= 6, partyOrder, deaths, encounter identities, custom locations).
 * - When `base` is null (missing-base recovery), merges cleanly only if `local` and `remote` are identical;
 *   otherwise returns a `"missing-base"` conflict with field-level diffs.
 */
export function mergeRun(
  base: RunState | null,
  local: RunState,
  remote: RunState,
  options?: MergeRunOptions,
): MergeResult {
  if (local.id !== remote.id) {
    return {
      status: "conflict",
      merged: null,
      reason: "conflicting-identity",
      conflicts: [
        {
          path: "id",
          reason: "conflicting-identity",
          base: base?.id ?? null,
          local: local.id,
          remote: remote.id,
          message: `Cannot merge runs with different IDs ('${local.id}' vs '${remote.id}').`,
        },
      ],
    };
  }

  // Fast path: identical local and remote (even if base is missing) -> apply once, zero conflicts.
  if (
    deepEqual(local, remote) &&
    (options?.localAcceptedHash === undefined ||
      options?.remoteAcceptedHash === undefined ||
      options.localAcceptedHash === options.remoteAcceptedHash)
  ) {
    return { status: "merged", merged: deepClone(remote), conflicts: [] };
  }

  const conflicts: ConflictField[] = [];
  const hasBase = base !== null;

  // Guard: emulator file divergence passed via options.
  if (
    options?.localAcceptedHash !== undefined &&
    options?.remoteAcceptedHash !== undefined &&
    options.localAcceptedHash !== options.remoteAcceptedHash
  ) {
    const hashMerge = mergeAtomic(
      hasBase && options.baseAcceptedHash !== undefined,
      options.baseAcceptedHash ?? null,
      options.localAcceptedHash,
      options.remoteAcceptedHash,
    );
    if (!hashMerge.ok) {
      conflicts.push({
        path: "acceptedSaveHash",
        reason: "diverged-save",
        base: options.baseAcceptedHash ?? null,
        local: options.localAcceptedHash,
        remote: options.remoteAcceptedHash,
        message: "Emulator save files diverged across devices and cannot be combined.",
      });
    }
  }

  // Scalar top-level fields.
  const mergeTopScalar = <
    K extends "name" | "gameId" | "createdAt" | "attemptNumber" | "playerGender" | "hallOfFame" | "endedRun",
  >(
    key: K,
    label: string,
  ): RunState[K] => {
    const res = mergeAtomic<RunState[K] | undefined>(hasBase, base?.[key], local[key], remote[key]);
    if (res.ok) return res.value as RunState[K];
    conflicts.push({
      path: key,
      reason: hasBase ? "concurrent-edit" : "missing-base",
      base: base?.[key] ?? null,
      local: local[key] ?? null,
      remote: remote[key] ?? null,
      message: `${label} changed on both devices.`,
    });
    return deepClone(local[key]);
  };

  const name = mergeTopScalar("name", "Run name");
  const gameId = mergeTopScalar("gameId", "Game");
  const createdAt = mergeTopScalar("createdAt", "Creation timestamp");
  const attemptNumber = mergeTopScalar("attemptNumber", "Attempt number");
  const playerGender = mergeTopScalar("playerGender", "Player gender");
  const hallOfFame = mergeTopScalar("hallOfFame", "Hall of Fame");
  const endedRun = mergeTopScalar("endedRun", "Ended run record");

  // Schema version: take highest when migrating cleanly.
  const schemaVersion =
    local.schemaVersion !== undefined || remote.schemaVersion !== undefined
      ? Math.max(local.schemaVersion ?? 0, remote.schemaVersion ?? 0)
      : undefined;

  // Last accepted emulator save fingerprint: never combine diverging emulator saves!
  let lastSave: AcceptedSaveFingerprint | undefined;
  if (base?.lastSave !== undefined || local.lastSave !== undefined || remote.lastSave !== undefined) {
    const saveRes = mergeAtomic(hasBase, base?.lastSave, local.lastSave, remote.lastSave);
    if (saveRes.ok) {
      lastSave = saveRes.value;
    } else if (
      local.lastSave &&
      remote.lastSave &&
      local.lastSave.hash === remote.lastSave.hash
    ) {
      // Same exact save file bytes accepted on both devices -> keep deterministic copy.
      lastSave =
        local.lastSave.acceptedAt.localeCompare(remote.lastSave.acceptedAt) <= 0
          ? deepClone(local.lastSave)
          : deepClone(remote.lastSave);
    } else {
      conflicts.push({
        path: "lastSave",
        reason: "diverged-save",
        base: base?.lastSave ?? null,
        local: local.lastSave ?? null,
        remote: remote.lastSave ?? null,
        message: "Emulator save files diverged across devices and cannot be combined.",
      });
      lastSave = local.lastSave ? deepClone(local.lastSave) : undefined;
    }
  }

  // Confirmed save matches: keyed 3-way merge by saveIdentity.
  let confirmedSaveMatches: Record<string, ConfirmedSaveMatch> | undefined;
  if (
    base?.confirmedSaveMatches !== undefined ||
    local.confirmedSaveMatches !== undefined ||
    remote.confirmedSaveMatches !== undefined
  ) {
    const matchKeys = Array.from(
      new Set([
        ...Object.keys(base?.confirmedSaveMatches ?? {}),
        ...Object.keys(local.confirmedSaveMatches ?? {}),
        ...Object.keys(remote.confirmedSaveMatches ?? {}),
      ]),
    ).sort();
    const mergedMatches: Record<string, ConfirmedSaveMatch> = {};
    for (const k of matchKeys) {
      if (!isSafeKey(k)) continue;
      const bM = base?.confirmedSaveMatches?.[k];
      const lM = local.confirmedSaveMatches?.[k];
      const rM = remote.confirmedSaveMatches?.[k];
      const mRes = mergeAtomic(hasBase, bM, lM, rM);
      if (mRes.ok) {
        if (mRes.value) mergedMatches[k] = mRes.value;
      } else if (lM && rM && lM.encounterId === rM.encounterId && lM.pokemonSlug === rM.pokemonSlug) {
        // Both confirmed the exact same identity -> pick earlier confirmedAt.
        mergedMatches[k] =
          lM.confirmedAt.localeCompare(rM.confirmedAt) <= 0 ? deepClone(lM) : deepClone(rM);
      } else {
        conflicts.push({
          path: `confirmedSaveMatches.${k}`,
          reason: "conflicting-identity",
          base: bM ?? null,
          local: lM ?? null,
          remote: rM ?? null,
          message: `Confirmed save match for '${k}' diverged across devices.`,
        });
      }
    }
    if (
      Object.keys(mergedMatches).length > 0 ||
      local.confirmedSaveMatches !== undefined ||
      remote.confirmedSaveMatches !== undefined
    ) {
      confirmedSaveMatches = mergedMatches;
    }
  }

  // Save fingerprint / acceptedSaveHash if stored directly on RunState.
  const extraRunFields: Record<string, unknown> = {};
  for (const saveKey of ["acceptedSaveHash", "acceptedSaveFingerprint"] as const) {
    const bVal = base ? getRecordExtra(base)[saveKey] : undefined;
    const lVal = getRecordExtra(local)[saveKey];
    const rVal = getRecordExtra(remote)[saveKey];
    if (bVal !== undefined || lVal !== undefined || rVal !== undefined) {
      const res = mergeAtomic(hasBase, bVal, lVal, rVal);
      if (res.ok) {
        if (res.value !== undefined) extraRunFields[saveKey] = res.value;
      } else {
        conflicts.push({
          path: saveKey,
          reason: "diverged-save",
          base: bVal ?? null,
          local: lVal ?? null,
          remote: rVal ?? null,
          message: "Emulator save fingerprint diverged across devices.",
        });
      }
    }
  }

  // Merge extra forward-compatible top-level RunState properties.
  const allTopKeys = new Set<string>([
    ...(base ? Object.keys(base) : []),
    ...Object.keys(local),
    ...Object.keys(remote),
  ]);
  for (const key of allTopKeys) {
    if (RUN_KNOWN_KEYS.has(key) || !isSafeKey(key)) continue;
    const bVal = base ? getRecordExtra(base)[key] : undefined;
    const lVal = getRecordExtra(local)[key];
    const rVal = getRecordExtra(remote)[key];
    const res = mergeAtomic(hasBase, bVal, lVal, rVal);
    if (res.ok) {
      if (res.value !== undefined) extraRunFields[key] = res.value;
    } else {
      conflicts.push({
        path: key,
        reason: hasBase ? "concurrent-edit" : "missing-base",
        base: bVal ?? null,
        local: lVal ?? null,
        remote: rVal ?? null,
        message: `Field '${key}' changed on both devices.`,
      });
    }
  }

  // Merge rules.
  const rules = mergeRules(base, local.rules, remote.rules, conflicts);

  // Merge encounters (sorted keys for deterministic output).
  const encounterKeys = Array.from(
    new Set([
      ...(base ? Object.keys(base.encounters) : []),
      ...Object.keys(local.encounters),
      ...Object.keys(remote.encounters),
    ]),
  ).sort();
  const mergedEncounters: Record<string, EncounterRecord> = {};
  for (const locId of encounterKeys) {
    if (!isSafeKey(locId)) continue;
    const m = mergeEncounter(
      locId,
      base?.encounters[locId],
      local.encounters[locId],
      remote.encounters[locId],
      hasBase,
      conflicts,
    );
    if (m) mergedEncounters[locId] = m;
  }

  if (confirmedSaveMatches) {
    const surviving = new Set(Object.values(mergedEncounters).map(r => r.encounterId));
    const assigned = new Set<string>();
    for (const [key, match] of Object.entries(confirmedSaveMatches)) {
      if (!surviving.has(match.encounterId)) {
        delete confirmedSaveMatches[key];
        continue;
      }
      if (assigned.has(match.encounterId)) conflicts.push({
        path: "confirmedSaveMatches", reason: "conflicting-identity",
        base: base?.confirmedSaveMatches, local: local.confirmedSaveMatches, remote: remote.confirmedSaveMatches,
        message: "Two different save identities were assigned to the same encounter.",
      });
      assigned.add(match.encounterId);
    }
  }

  // Cross-location duplicate identity validation.
  checkDuplicateIdentities(base, mergedEncounters, local, remote, conflicts);

  // Merge beatenTrainers.
  const trainerKeys = Array.from(
    new Set([
      ...(base ? Object.keys(base.beatenTrainers) : []),
      ...Object.keys(local.beatenTrainers),
      ...Object.keys(remote.beatenTrainers),
    ]),
  ).sort();
  const mergedTrainers: Record<string, TrainerProgress> = {};
  for (const trainerId of trainerKeys) {
    if (!isSafeKey(trainerId)) continue;
    const m = mergeTrainer(
      trainerId,
      base?.beatenTrainers[trainerId],
      local.beatenTrainers[trainerId],
      remote.beatenTrainers[trainerId],
      hasBase,
      conflicts,
    );
    if (m) mergedTrainers[trainerId] = m;
  }

  // Merge customLocations (validates against newly added encounters).
  const customLocations = mergeCustomLocations(
    base,
    local.customLocations,
    remote.customLocations,
    mergedEncounters,
    conflicts,
  );

  // Merge partyOrder (validates <= 6 party size & concurrent reorders).
  const partyOrder = mergePartyOrder(base, local, remote, mergedEncounters, conflicts);

  if (conflicts.length > 0) {
    return {
      status: "conflict",
      merged: null,
      reason: summarizeConflictReason(base, conflicts),
      conflicts,
    };
  }

  const merged: RunState & Record<string, unknown> = {
    id: local.id,
    name,
    gameId,
    createdAt,
    ...(schemaVersion !== undefined ? { schemaVersion } : {}),
    rules,
    encounters: mergedEncounters,
    beatenTrainers: mergedTrainers,
    ...(attemptNumber !== undefined ? { attemptNumber } : {}),
    ...(playerGender !== undefined ? { playerGender } : {}),
    ...(customLocations !== undefined ? { customLocations } : {}),
    ...(partyOrder !== undefined ? { partyOrder } : {}),
    ...(hallOfFame !== undefined ? { hallOfFame } : {}),
    ...(endedRun !== undefined ? { endedRun } : {}),
    ...(confirmedSaveMatches !== undefined ? { confirmedSaveMatches } : {}),
    ...(lastSave !== undefined ? { lastSave } : {}),
    ...extraRunFields,
  };

  return { status: "merged", merged, conflicts: [] };
}
