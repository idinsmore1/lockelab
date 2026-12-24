import type { StatSpread } from "./bundle";

export type EncounterOutcome = "caught" | "missed" | "skipped";
export type PokemonStatus = "party" | "box" | "dead" | "released";
export type PlayerGender = "male" | "female";

export const CURRENT_RUN_SCHEMA_VERSION = 2;

export const LOCKABLE_ENCOUNTER_FIELDS = [
  "pokemonSlug",
  "nickname",
  "level",
  "ability",
  "nature",
  "heldItem",
  "moves",
  "ivs",
  "evs",
] as const;

export type LockableEncounterField = (typeof LOCKABLE_ENCOUNTER_FIELDS)[number];
export type EncounterFieldLocks = Partial<Record<LockableEncounterField, true>>;

export const STARTER_LOCATION_ID = "__starter__";
export const BUNDLE_STARTER_LOCATION_ID = "starter";

export function isStarterLocationId(locationId: string): boolean {
  return locationId === STARTER_LOCATION_ID || locationId === BUNDLE_STARTER_LOCATION_ID;
}

export interface EncounterRecord {
  /** Stable unique identifier for this encounter across moves, location edits, and cross-device sync. */
  encounterId?: string;
  locationId: string;
  outcome: EncounterOutcome;
  pokemonSlug: string | null;
  nickname: string;
  level: number | null;
  status: PokemonStatus;
  deathNote: string;
  caughtAt: string;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
  ivs?: StatSpread;
  evs?: StatSpread;
  saveIdentity?: string;
  /** Manually edited tracker fields protected from save-import overwrites until unlocked. */
  lockedFields?: EncounterFieldLocks;
}

export interface ConfirmedSaveMatch {
  /** Save Pokémon identity string (e.g. `g4:pid:otid` or Gen 1–2 `g1:otid:dv:otHash`). */
  saveIdentity: string;
  /** Stable `encounterId` of the confirmed tracker encounter. */
  encounterId: string;
  /** Species slug at confirmation time, used to detect Gen 1–2 identity reuse across unrelated catches. */
  pokemonSlug?: string;
  /** ISO timestamp when the player confirmed the match. */
  confirmedAt: string;
}

export interface AcceptedSaveFingerprint {
  /** Lowercase hex SHA-256 digest of the exact accepted save bytes. */
  hash: string;
  /** Original filename of the accepted save. */
  fileName: string;
  /** Exact byte length of the accepted save file. */
  byteLength: number;
  /** ISO timestamp when this save was accepted. */
  acceptedAt: string;
  /** Parsed save generation (1–9). */
  generation: number;
  /** Parser layout-verified game hint (e.g. "platinum", "emerald"). */
  gameHint: string;
  /** Human-readable game hint label (e.g. "Gen 4 · Platinum"). */
  gameHintLabel: string;
  /** Trainer name read from the save. */
  trainerName: string;
  /** 16-bit Trainer ID (TID) read from the save. */
  trainerId: number;
  /** 16-bit Secret ID (SID) when available for this generation. */
  secretId?: number | null;
  /** Monotonic in-game save counter when available (Gen 3 saveIndex, Gen 4 saveCount). */
  saveCounter?: number | null;
  /** Total in-game playtime in seconds when readable in this generation. */
  playtimeSeconds?: number | null;
  /** Badge count read from the save. */
  badgeCount: number;
  /** Total Pokémon count (party + boxes) when PC boxes were completely read. */
  totalPokemonCount?: number | null;
  /** Highest Pokémon level observed in the save. */
  maxLevel?: number | null;
  /** Sum of EXP across Pokémon observed in the save. */
  totalExp?: number | null;
  /** True when PC boxes were completely included and readable. */
  pcBoxesComplete: boolean;
}

export interface TrainerProgress {
  beaten: boolean;
  notes?: string;
  prepNotes?: string;
  teamLocationIds?: string[];
  mvpLocationId?: string | null;
  fallenLocationIds?: string[];
  beatenAt?: string;
}

export interface HallOfFameMember {
  locationId: string;
  pokemonSlug: string;
  nickname: string;
  level: number | null;
  survivedGauntlet: boolean;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
}

export interface HallOfFameRecord {
  completedAt: string;
  championTrainerId: string | null;
  notes?: string;
  team: HallOfFameMember[];
}

export type EndedRunOutcome = "whiteout" | "abandoned";
export type EndedRunCauseType = "trainer" | "wild" | "abandoned";

export interface EndedRunMember {
  locationId: string;
  pokemonSlug: string;
  nickname: string;
  level: number | null;
  faintedInFinalBattle: boolean;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
}

export interface EndedRunRecord {
  outcome: EndedRunOutcome;
  endedAt: string;
  causeType: EndedRunCauseType;
  trainerId?: string | null;
  trainerName?: string;
  killerPokemon?: string;
  killerMove?: string;
  locationId?: string | null;
  locationName?: string;
  reason?: string;
  notes?: string;
  team: EndedRunMember[];
}

export interface CustomLocation {
  id: string;
  name: string;
}

export interface RunState {
  id: string;
  name: string;
  gameId: string;
  createdAt: string;
  /** Attempt counter for this game (defaults to 1 when omitted). */
  attemptNumber?: number;
  /** Schema version for in-place migrations (undefined / 1 = legacy, 2 = Phase 2 sync metadata). */
  schemaVersion?: number;
  rules: string[];
  encounters: Record<string, EncounterRecord>;
  beatenTrainers: Record<string, TrainerProgress>;
  playerGender?: PlayerGender;
  customLocations?: CustomLocation[];
  partyOrder?: string[];
  hallOfFame?: HallOfFameRecord;
  /** Archived outcome when a run ends via whiteout or manual abandonment. */
  endedRun?: EndedRunRecord;
  /** Remembered player-confirmed save identity → encounter mappings, keyed by saveIdentity. */
  confirmedSaveMatches?: Record<string, ConfirmedSaveMatch>;
  /** Fingerprint and progress signals of the last accepted save file for this run. */
  lastSave?: AcceptedSaveFingerprint;
}

export function getRunAttemptNumber(run: Pick<RunState, "attemptNumber">): number {
  return typeof run.attemptNumber === "number" && Number.isInteger(run.attemptNumber) && run.attemptNumber >= 1
    ? run.attemptNumber
    : 1;
}

export function isArchivedRun(run: Pick<RunState, "hallOfFame" | "endedRun">): boolean {
  return Boolean(run.hallOfFame || run.endedRun);
}

export interface PersistedRunsV1 {
  version: 1;
  activeRunId: string | null;
  runs: RunState[];
}

export type TabKind =
  | "run"
  | "bosses"
  | "roster"
  | "hallOfFame"
  | "new"
  | "pokemon"
  | "location"
  | "trainer"
  | "move"
  | "type"
  | "item"
  | "ability";

export interface TabDescriptor {
  id: string;
  kind: TabKind;
  slug: string;
  label: string;
}

export const ENCOUNTERS_TAB: TabDescriptor = { id: "run", kind: "run", slug: "", label: "Encounters" };
export const BOSSES_TAB: TabDescriptor = { id: "bosses", kind: "bosses", slug: "", label: "Bosses" };
export const ROSTER_TAB: TabDescriptor = { id: "roster", kind: "roster", slug: "", label: "Roster" };
export const HALL_OF_FAME_TAB: TabDescriptor = {
  id: "hallOfFame",
  kind: "hallOfFame",
  slug: "",
  label: "Hall of Fame",
};

export function makeTabId(kind: TabKind, slug: string): string {
  return kind === "run" || kind === "bosses" || kind === "roster" || kind === "hallOfFame" || kind === "new"
    ? kind
    : `${kind}:${slug}`;
}

export const KNOWN_RULES: Record<string, { label: string; description: string }> = {
  "first-encounter": {
    label: "First encounter only",
    description: "You may only catch the first wild Pokémon encountered in each area.",
  },
  "dupes-clause": {
    label: "Dupes clause",
    description: "Skip wild encounters from an evolutionary line you have already caught.",
  },
  "level-caps": {
    label: "Gym Leader level caps",
    description: "Do not level Pokémon past the next Gym Leader's ace level.",
  },
  "rival-level-caps": {
    label: "Rival battle level caps",
    description: "Also enforce level caps for upcoming Rival battles before each Gym.",
  },
  "final-e4-level-cap": {
    label: "Final E4 level cap",
    description:
      "Once you reach the Elite Four, cap Pokémon at the final Elite Four trainer's ace level before the Champion.",
  },
  nicknames: {
    label: "Nicknames",
    description: "Nickname every Pokémon you catch.",
  },
  "set-mode": {
    label: "Set mode",
    description: "Keep battle style on Set (no free switches on KO).",
  },
  "no-items-in-battle": {
    label: "No items in battle",
    description: "No healing items from the bag during trainer battles.",
  },
  "egg-hatch-clause": {
    label: "Egg hatch locations",
    description: "Eggs hatched in a unique named location count as that location's encounter.",
  },
};
