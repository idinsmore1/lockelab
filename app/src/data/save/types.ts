import type { StatSpread } from "../../types/bundle";
import type { EncounterRecord, PlayerGender, PokemonStatus } from "../../types/run";

export function parseGenderByte(byte: number | undefined): PlayerGender | undefined {
  if (byte === 0) return "male";
  if (byte === 1) return "female";
  return undefined;
}

export type SupportedSaveGeneration = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type Gen67Variant = "xy" | "oras" | "sm" | "usum";

export type SaveLocationTable =
  | "none" | "gen2" | "gen3" | "gen4" | "gen5" | "gen6" | "gen7" | "gen8swsh" | "gen8bdsp" | "gen9";

export interface ParsedSavePokemon {
  saveIdentity: string;
  speciesNationalId: number;
  /** Optional explicit bundle Pokémon slug when an engine encodes regional/alternate forms as distinct species IDs. */
  speciesSlug?: string;
  formIndex: number;
  nickname: string;
  level: number | null;
  exp: number;
  abilityId: number | null;
  abilitySlot: 0 | 1 | null;
  natureIndex: number | null;
  heldItemId: number;
  moveIds: number[];
  ivs: StatSpread;
  evs: StatSpread;
  metLocationId: number;
  isEgg: boolean;
  isParty: boolean;
  partySlot?: number;
  boxIndex?: number;
  boxSlot?: number;
}

export interface ParsedSaveBox {
  index: number;
  name: string;
}

export function detectGraveBoxIndex(parsed: Pick<ParsedSaveFile, "boxMeta">): number | null {
  const grave = parsed.boxMeta.find((b) =>
    /\b(dead|grave|graveyard|rip|fainted|fallen)\b/i.test(b.name),
  );
  return grave ? grave.index : null;
}

export type NonVanillaSaveSlotReason = "invalid-checksum" | "unsupported-species";

export interface NonVanillaSaveSlot {
  isParty: boolean;
  partySlot?: number;
  boxIndex?: number;
  boxSlot?: number;
  reason: NonVanillaSaveSlotReason;
  /** Raw internal species ID when `reason === "unsupported-species"`. */
  rawId?: number;
  /** Decoded nickname when the slot framing/checksum was readable. */
  nickname?: string;
}

export interface NonVanillaSaveLayout {
  /** Short, specific summary explaining why editing is disabled for this save. */
  reason: string;
  /** True when evidence includes an out-of-range species, move, or item ID. */
  hasOutOfRangeIds: boolean;
  /** Distinct structural or data anomalies detected while parsing the save. */
  signals: string[];
  /** Occupied party/box slots that could not be represented in party/boxes. */
  unrepresentedSlots: NonVanillaSaveSlot[];
}

export interface ParsedSaveFile {
  generation: SupportedSaveGeneration;
  /** Detected 3DS save layout variant when `generation` is 6 or 7. */
  gen67Variant?: Gen67Variant;
  gameHint: string;
  gameHintLabel: string;
  locationTable?: SaveLocationTable;
  trainerName: string;
  trainerId: number;
  /** 16-bit Secret ID when available in this generation (Gen 3–7). */
  secretId?: number | null;
  trainerGender?: PlayerGender;
  badgeCount: number;
  badgeNumbers?: number[];
  /** Monotonic in-game save counter when present (Gen 3 saveIndex, Gen 4 saveCount). */
  saveCounter?: number | null;
  /** Total in-game playtime in seconds when readable in this generation. */
  playtimeSeconds?: number | null;
  /** True when all PC boxes in the save were readable; false for partial or unverified PC reads. */
  pcBoxesComplete?: boolean;
  /**
   * Populated when raw save bytes contain structures or Pokémon outside the vanilla layout
   * (e.g. expanded species/moves/items, failing Pokémon checksums, or non-zero sector padding).
   * Forces read-only mode in the Save Editor regardless of the active run's game.
   */
  nonVanillaLayout?: NonVanillaSaveLayout;
  /**
   * Total occupied party + box Pokémon slots observed in raw save bytes (including Eggs and any
   * slots that could not be represented under vanilla rules), when counted by the parser.
   */
  occupiedPokemonSlots?: number;
  party: ParsedSavePokemon[];
  boxes: ParsedSavePokemon[];
  boxMeta: ParsedSaveBox[];
  fileName: string;
}

export interface SaveFileFingerprintInput {
  /** Lowercase hex SHA-256 digest of the exact raw save bytes. */
  hash: string;
  /** Exact byte length of the raw save file. */
  byteLength: number;
  /** Original filename (defaults to `parsed.fileName`). */
  fileName?: string;
}

export type SaveSyncSource = "manual" | "auto" | "editor";

export type SaveProgressSignalStatus = "newer" | "same" | "older" | "mismatch" | "unavailable";

export interface SaveProgressComparison {
  signal: "game" | "trainer" | "saveCounter" | "playtime" | "badges" | "pokemonCount" | "maxLevel" | "totalExp";
  label: string;
  previous: string | null;
  incoming: string | null;
  status: SaveProgressSignalStatus;
  detail?: string;
}

export type SaveReviewSeverity = "none" | "info" | "warning" | "conflict";

export interface SaveProgressAssessment {
  /** True when the incoming file has the exact same SHA-256 hash as `run.lastSave?.hash`. */
  isDuplicateFile: boolean;
  /** True when the save belongs to a different trainer than the last accepted save. */
  isTrainerMismatch: boolean;
  /** True when the save looks like a different game or generation than the active run. */
  isGameMismatch: boolean;
  /** True when in-game counters, playtime, badges, or team progress look older / rolled back. */
  isPossibleRollback: boolean;
  /** True when progress signals conflict (e.g. higher save counter but fewer badges or shorter playtime). */
  hasConflictingSignals: boolean;
  /** Highest severity across all checks. */
  severity: SaveReviewSeverity;
  /** Human-readable reasons explaining why review is needed. */
  reasons: string[];
  /** Per-signal comparison rows for showing differences to the player. */
  comparisons: SaveProgressComparison[];
}

export interface AmbiguousMatchCandidate {
  encounterId: string;
  locationId: string;
  pokemonSlug: string | null;
  nickname: string;
  level: number | null;
  status: PokemonStatus;
  reason: string;
  score: number;
}

export interface AmbiguousSaveMatch {
  /** Key identifying this save Pokémon in the plan (`item.id`). */
  saveItemId: string;
  saveIdentity: string;
  source: ParsedSavePokemon;
  pokemonSlug: string;
  displayName: string;
  nickname: string;
  level: number | null;
  /** Why automatic matching paused (multiple entries fit, nickname/species-only match, or Gen 1–2 collision). */
  reason: string;
  isIdentityCollision: boolean;
  candidates: AmbiguousMatchCandidate[];
  /** Default choice: an existing `locationId` or `"new"`. */
  suggestedTarget: string | "new";
}

export type MissingPokemonResolution = "dead" | "released" | "keep";

export interface MissingSavePokemon {
  encounterId: string;
  locationId: string;
  record: EncounterRecord;
  defaultResolution: MissingPokemonResolution;
}

export type SaveRollbackDecision = "keep-current" | "accept-save" | "create-separate-run";

export interface SaveSyncDecisions {
  /** Choice when a rollback, trainer mismatch, or conflicting progress is flagged. */
  rollbackAction?: SaveRollbackDecision;
  /** Optional custom name when `rollbackAction === "create-separate-run"`. */
  separateRunName?: string;
  /**
   * Player decision for each ambiguous match keyed by `AmbiguousSaveMatch.saveItemId`:
   * either an existing `locationId` (to bind & remember) or `"new"` (to create a new entry).
   */
  matchChoices?: Record<string, string | "new">;
  /** Location override for newly added Pokémon keyed by `item.id` (`saveIdentity`). */
  locationOverrides?: Record<string, string>;
  /** Resolution for each missing previously-matched Pokémon keyed by `locationId`. */
  missingChoices?: Record<string, MissingPokemonResolution>;
  /** Exact accepted save fingerprint to record in `run.lastSave`. */
  fingerprint?: SaveFileFingerprintInput;
}

export class SaveParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveParseError";
  }
}
