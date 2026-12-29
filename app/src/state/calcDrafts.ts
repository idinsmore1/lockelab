import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  getDefaultPokemonSlug,
  ZERO_BOOSTS,
  type CalcBoosts,
  type CalcPokemonState,
  type CalcStatus,
} from "../data/calcState";
import { MAX_IV_SPREAD, STAT_KEYS, ZERO_SPREAD } from "../data/stats";
import type { GameBundle, StatSpread } from "../types/bundle";
import type { EncounterRecord, RunState } from "../types/run";
import { isPlainObject, isSafeKey } from "./guards";
import { loadJson, removeStorageKeys, saveJson } from "./storage";

export const CALC_DRAFTS_STORAGE_PREFIX = "lockelab:calc-drafts:v1:";

export interface PersistedCalcDrafts {
  drafts: Record<string, CalcPokemonState>;
  selectedLocId?: string | null;
  customPlayerState?: CalcPokemonState | null;
  saveHash?: string | null;
}

const VALID_STATUSES = new Set<CalcStatus>(["", "brn", "par", "psn", "tox", "slp", "fbt"]);

function isSpreadEq(a: StatSpread, b: StatSpread): boolean {
  return STAT_KEYS.every((k) => a[k] === b[k]);
}

function isMovesEq(a?: string[], b?: string[]): boolean {
  const ca = (a ?? []).filter(Boolean);
  const cb = (b ?? []).filter(Boolean);
  return ca.length === cb.length && ca.every((m, i) => m === cb[i]);
}

function sanitizeSpread(raw: unknown, fallback: StatSpread): StatSpread {
  if (!isPlainObject(raw)) return { ...fallback };
  const out: StatSpread = { ...fallback };
  for (const k of STAT_KEYS) {
    const v = raw[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.trunc(v);
  }
  return out;
}

function sanitizeBoosts(raw: unknown): CalcBoosts {
  if (!isPlainObject(raw)) return { ...ZERO_BOOSTS };
  const out: CalcBoosts = { ...ZERO_BOOSTS };
  for (const k of ["attack", "defense", "sp_atk", "sp_def", "speed"] as const) {
    const v = raw[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.max(-6, Math.min(6, Math.trunc(v)));
  }
  return out;
}

function sanitizeCalcPokemonState(raw: unknown): CalcPokemonState | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.pokemonSlug !== "string" || !raw.pokemonSlug) return null;
  const level = typeof raw.level === "number" && Number.isFinite(raw.level) ? Math.max(1, Math.min(100, Math.trunc(raw.level))) : 50;
  const curHpPercent = typeof raw.curHpPercent === "number" && Number.isFinite(raw.curHpPercent) ? Math.max(1, Math.min(100, Math.trunc(raw.curHpPercent))) : 100;
  const movesRaw = Array.isArray(raw.moves) ? raw.moves : [];
  const moves = [0, 1, 2, 3].map((i) => (typeof movesRaw[i] === "string" ? movesRaw[i] : ""));
  const status = typeof raw.status === "string" && VALID_STATUSES.has(raw.status as CalcStatus) ? (raw.status as CalcStatus) : "";
  return {
    pokemonSlug: raw.pokemonSlug,
    label: typeof raw.label === "string" && raw.label ? raw.label : raw.pokemonSlug,
    level,
    ability: typeof raw.ability === "string" && raw.ability ? raw.ability : null,
    nature: typeof raw.nature === "string" && raw.nature ? raw.nature : "hardy",
    heldItem: typeof raw.heldItem === "string" && raw.heldItem ? raw.heldItem : null,
    moves,
    ivs: sanitizeSpread(raw.ivs, MAX_IV_SPREAD),
    evs: sanitizeSpread(raw.evs, ZERO_SPREAD),
    boosts: sanitizeBoosts(raw.boosts),
    status,
    curHpPercent,
    ...(typeof raw.curHp === "number" && Number.isFinite(raw.curHp) && raw.curHp >= 1 ? { curHp: Math.trunc(raw.curHp) } : {}),
    ...(typeof raw.abilityOn === "boolean" ? { abilityOn: raw.abilityOn } : {}),
    ...(typeof raw.useZ === "boolean" ? { useZ: raw.useZ } : {}),
  };
}

export function parsePersistedCalcDrafts(raw: string | null): PersistedCalcDrafts {
  if (!raw) return { drafts: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return { drafts: {} };
    const drafts: Record<string, CalcPokemonState> = {};
    if (isPlainObject(parsed.drafts)) {
      for (const [locId, val] of Object.entries(parsed.drafts)) {
        if (!isSafeKey(locId)) continue;
        const clean = sanitizeCalcPokemonState(val);
        if (clean) drafts[locId] = clean;
      }
    }
    const selectedLocId = parsed.selectedLocId === null || typeof parsed.selectedLocId === "string" ? parsed.selectedLocId : undefined;
    const customPlayerState = parsed.customPlayerState ? sanitizeCalcPokemonState(parsed.customPlayerState) : null;
    const saveHash = parsed.saveHash === null || typeof parsed.saveHash === "string" ? parsed.saveHash : undefined;
    return { drafts, selectedLocId, customPlayerState, ...(saveHash !== undefined ? { saveHash } : {}) };
  } catch {
    return { drafts: {} };
  }
}

export function loadCalcDrafts(runId: string): PersistedCalcDrafts {
  return loadJson(`${CALC_DRAFTS_STORAGE_PREFIX}${runId}`, parsePersistedCalcDrafts);
}

export function saveCalcDrafts(runId: string, state: PersistedCalcDrafts): boolean {
  return saveJson(`${CALC_DRAFTS_STORAGE_PREFIX}${runId}`, state);
}

export function clearCalcDrafts(runId: string): void {
  removeStorageKeys(`${CALC_DRAFTS_STORAGE_PREFIX}${runId}`);
}

export function isAliveCaughtEncounter(bundle: GameBundle, rec: EncounterRecord | undefined): rec is EncounterRecord {
  return Boolean(rec && rec.outcome === "caught" && rec.status !== "dead" && rec.status !== "released" && rec.pokemonSlug && bundle.pokemon[rec.pokemonSlug]);
}

export function doesCalcStateDifferFromEncounter(
  bundle: GameBundle,
  calcState: CalcPokemonState,
  rec: EncounterRecord,
): boolean {
  const base = buildCalcStateFromEncounter(bundle, rec);
  return (
    calcState.pokemonSlug !== base.pokemonSlug ||
    calcState.level !== base.level ||
    (calcState.ability ?? null) !== (base.ability ?? null) ||
    (calcState.nature ?? "hardy") !== (base.nature ?? "hardy") ||
    (calcState.heldItem ?? null) !== (base.heldItem ?? null) ||
    !isMovesEq(calcState.moves, base.moves) ||
    !isSpreadEq(calcState.ivs, base.ivs) ||
    !isSpreadEq(calcState.evs, base.evs)
  );
}

export function getMismatchedCalcLocationIds(
  bundle: GameBundle,
  run: RunState,
  drafts: Record<string, CalcPokemonState>,
  active?: { locationId: string | null; state: CalcPokemonState },
): Set<string> {
  const mismatched = new Set<string>();
  for (const [locId, draft] of Object.entries(drafts)) {
    const rec = run.encounters[locId];
    if (!isAliveCaughtEncounter(bundle, rec)) {
      mismatched.add(locId);
    } else if (doesCalcStateDifferFromEncounter(bundle, draft, rec)) {
      mismatched.add(locId);
    }
  }
  if (active?.locationId) {
    const rec = run.encounters[active.locationId];
    if (!isAliveCaughtEncounter(bundle, rec)) {
      mismatched.add(active.locationId);
    } else if (doesCalcStateDifferFromEncounter(bundle, active.state, rec)) {
      mismatched.add(active.locationId);
    }
  }
  return mismatched;
}

export function doesEncounterCalcDataDiffer(
  bundle: GameBundle,
  prevRec: EncounterRecord,
  nextRec: EncounterRecord,
): boolean {
  const prev = buildCalcStateFromEncounter(bundle, prevRec);
  const next = buildCalcStateFromEncounter(bundle, nextRec);
  return prev.label !== next.label || doesCalcStateDifferFromEncounter(bundle, prev, nextRec);
}

/**
 * Drops persisted calc drafts that were created against an older synced save hash,
 * while preserving `selectedLocId` and `customPlayerState`.
 */
export function pruneStalePersistedDrafts(
  persisted: PersistedCalcDrafts,
  run: Pick<RunState, "lastSave">,
): PersistedCalcDrafts {
  const currentHash = run.lastSave?.hash ?? null;
  if (!persisted.saveHash || !currentHash || persisted.saveHash === currentHash) {
    return persisted;
  }
  return {
    ...persisted,
    drafts: {},
    saveHash: currentHash,
  };
}

export interface ReconcileCalcStateParams {
  bundle: GameBundle;
  prevRun: RunState;
  nextRun: RunState;
  calcDrafts: Record<string, CalcPokemonState>;
  selectedLocId: string | null;
  playerState: CalcPokemonState;
  customPlayerState: CalcPokemonState | null;
  defaultLevel?: number;
}

export interface ReconcileCalcStateResult {
  changed: boolean;
  draftsChanged: boolean;
  drafts: Record<string, CalcPokemonState>;
  selectedLocId: string | null;
  playerState: CalcPokemonState;
  resetPlayerCrits: boolean;
}

/**
 * Reconciles active calculator state and per-Pokémon drafts when `run` updates
 * (for example, via save auto-sync, manual save import, or tracker edits).
 *
 * - Drafts whose underlying encounter changed or is no longer alive are cleared.
 * - Drafts whose underlying encounter is unchanged are preserved.
 * - An unmodified selected Pokémon (or one whose stale draft was just cleared)
 *   automatically refreshes to match the updated encounter.
 */
export function reconcileCalcStateWithRun({
  bundle,
  prevRun,
  nextRun,
  calcDrafts,
  selectedLocId,
  playerState,
  customPlayerState,
  defaultLevel = 50,
}: ReconcileCalcStateParams): ReconcileCalcStateResult {
  let draftsChanged = false;
  const nextDrafts: Record<string, CalcPokemonState> = {};

  for (const [locId, draft] of Object.entries(calcDrafts)) {
    const nextRec = nextRun.encounters[locId];
    if (!isAliveCaughtEncounter(bundle, nextRec)) {
      draftsChanged = true;
      continue;
    }
    const prevRec = prevRun.encounters[locId];
    if (
      !prevRec ||
      !isAliveCaughtEncounter(bundle, prevRec) ||
      doesEncounterCalcDataDiffer(bundle, prevRec, nextRec)
    ) {
      draftsChanged = true;
      continue;
    }
    nextDrafts[locId] = draft;
  }

  let nextSelectedLocId = selectedLocId;
  let nextPlayerState = playerState;
  let playerChanged = false;
  let resetPlayerCrits = false;

  if (selectedLocId !== null) {
    const nextRec = nextRun.encounters[selectedLocId];
    if (!isAliveCaughtEncounter(bundle, nextRec)) {
      const fallback = getDefaultCalcPlayer(bundle, nextRun, defaultLevel);
      const fallbackDraft = fallback.locationId ? nextDrafts[fallback.locationId] : undefined;
      nextSelectedLocId = fallback.locationId;
      nextPlayerState =
        fallbackDraft && bundle.pokemon[fallbackDraft.pokemonSlug] ? fallbackDraft : fallback.state;
      playerChanged = true;
      resetPlayerCrits = true;
    } else if (!(selectedLocId in nextDrafts)) {
      const expected = buildCalcStateFromEncounter(bundle, nextRec);
      if (
        playerState.label !== expected.label ||
        doesCalcStateDifferFromEncounter(bundle, playerState, nextRec)
      ) {
        nextPlayerState = expected;
        playerChanged = true;
        if (playerState.pokemonSlug !== expected.pokemonSlug) {
          resetPlayerCrits = true;
        }
      }
    }
  } else if (!customPlayerState && getAliveCaughtEncounters(bundle, nextRun).length > 0) {
    const fallback = getDefaultCalcPlayer(bundle, nextRun, defaultLevel);
    nextSelectedLocId = fallback.locationId;
    nextPlayerState = fallback.state;
    playerChanged = true;
    resetPlayerCrits = true;
  }

  const changed = draftsChanged || playerChanged || nextSelectedLocId !== selectedLocId;
  return {
    changed,
    draftsChanged,
    drafts: draftsChanged ? nextDrafts : calcDrafts,
    selectedLocId: nextSelectedLocId,
    playerState: nextPlayerState,
    resetPlayerCrits,
  };
}

export function getAliveCaughtEncounters(bundle: GameBundle, run: RunState): EncounterRecord[] {
  const partyOrderIdx = new Map((run.partyOrder ?? []).map((id, idx) => [id, idx]));
  return Object.values(run.encounters)
    .filter((e) => isAliveCaughtEncounter(bundle, e))
    .sort((a, c) => {
      const partyDiff = Number(a.status !== "party") - Number(c.status !== "party");
      if (partyDiff !== 0) return partyDiff;
      if (a.status === "party" && c.status === "party") {
        const ai = partyOrderIdx.get(a.locationId);
        const ci = partyOrderIdx.get(c.locationId);
        if (ai !== undefined && ci !== undefined && ai !== ci) return ai - ci;
        if (ai !== undefined && ci === undefined) return -1;
        if (ai === undefined && ci !== undefined) return 1;
      }
      return a.caughtAt.localeCompare(c.caughtAt);
    });
}

export function getDefaultCalcPlayer(
  bundle: GameBundle,
  run: RunState,
  defaultLevel = 50,
): { locationId: string | null; state: CalcPokemonState } {
  const first = getAliveCaughtEncounters(bundle, run)[0];
  return first
    ? { locationId: first.locationId, state: buildCalcStateFromEncounter(bundle, first) }
    : { locationId: null, state: buildCalcStateFromPokemon(bundle, getDefaultPokemonSlug(bundle), defaultLevel) };
}

export function resolveInitialCalcPlayer(
  bundle: GameBundle,
  run: RunState,
  persisted: PersistedCalcDrafts,
  defaultLevel = 50,
): { locationId: string | null; state: CalcPokemonState } {
  if (persisted.selectedLocId === null && persisted.customPlayerState && bundle.pokemon[persisted.customPlayerState.pokemonSlug]) {
    return { locationId: null, state: persisted.customPlayerState };
  }
  if (persisted.selectedLocId) {
    const rec = run.encounters[persisted.selectedLocId];
    if (isAliveCaughtEncounter(bundle, rec)) {
      const draft = persisted.drafts[persisted.selectedLocId];
      if (draft && bundle.pokemon[draft.pokemonSlug]) {
        return { locationId: persisted.selectedLocId, state: draft };
      }
      return { locationId: rec.locationId, state: buildCalcStateFromEncounter(bundle, rec) };
    }
  }
  const first = getAliveCaughtEncounters(bundle, run)[0];
  if (first) {
    const draft = persisted.drafts[first.locationId];
    if (draft && bundle.pokemon[draft.pokemonSlug]) {
      return { locationId: first.locationId, state: draft };
    }
    return { locationId: first.locationId, state: buildCalcStateFromEncounter(bundle, first) };
  }
  return { locationId: null, state: buildCalcStateFromPokemon(bundle, getDefaultPokemonSlug(bundle), defaultLevel) };
}

/**
 * Evolve a calc Pokémon state in-place into `targetSlug`, preserving its level,
 * IVs, EVs, nature, held item, moves, boosts, status, and HP%, while mapping its
 * ability to the target species (keeping the same ability if valid, otherwise
 * matching ability slot index, or falling back to the target's primary ability).
 */
export function evolveCalcPokemonState(
  bundle: GameBundle,
  state: CalcPokemonState,
  targetSlug: string,
): CalcPokemonState {
  const current = bundle.pokemon[state.pokemonSlug];
  const target = bundle.pokemon[targetSlug];
  if (!target) return state;

  let nextAbility: string | null = state.ability;
  if (target.abilities.length > 0) {
    if (!nextAbility || !target.abilities.includes(nextAbility)) {
      const slotIdx = current && nextAbility ? current.abilities.indexOf(nextAbility) : -1;
      nextAbility = (slotIdx >= 0 ? target.abilities[slotIdx] : undefined) ?? target.abilities[0] ?? null;
    }
  } else {
    nextAbility = null;
  }

  const nextLabel = current && state.label === current.display_name ? target.display_name : state.label;

  return {
    ...state,
    pokemonSlug: targetSlug,
    label: nextLabel,
    ability: nextAbility,
    abilityOn: undefined,
  };
}
