/**
 * Run state, encounter tracking, and multi-tab workspace types.
 */

import type { StatSpread } from "./bundle";

export type EncounterOutcome = "caught" | "missed" | "skipped";
export type PokemonStatus = "party" | "box" | "dead";

/** Key the run store files the starter encounter under. */
export const STARTER_LOCATION_ID = "__starter__";
/** Id of the starter pseudo-location in the game bundle. */
export const BUNDLE_STARTER_LOCATION_ID = "starter";

/** True for either id that refers to the starter slot. */
export function isStarterLocationId(locationId: string): boolean {
  return (
    locationId === STARTER_LOCATION_ID ||
    locationId === BUNDLE_STARTER_LOCATION_ID
  );
}

export interface EncounterRecord {
  locationId: string;
  outcome: EncounterOutcome;
  pokemonSlug: string | null;
  nickname: string;
  level: number | null;
  status: PokemonStatus;
  deathNote: string;
  caughtAt: string;
  /** Optional caught Pokémon build fields (Phase 2.5 / Phase 3 Damage Calc ready) */
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
  ivs?: StatSpread;
  evs?: StatSpread;
  /** Stable save-file identity (e.g. "g4:pid:otid") for accurate repeat .sav syncing. */
  saveIdentity?: string;
}

export interface TrainerProgress {
  beaten: boolean;
  notes?: string;
  /** Optional ordered list of encounter locationIds used to win this battle. */
  teamLocationIds?: string[];
  /** Optional encounter locationId flagged as MVP for this battle. */
  mvpLocationId?: string | null;
  /** ISO timestamp when the trainer victory was recorded. */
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

export interface CustomLocation {
  id: string;
  name: string;
}

export interface RunState {
  id: string;
  name: string;
  gameId: string;
  createdAt: string;
  rules: string[];
  encounters: Record<string, EncounterRecord>;
  beatenTrainers: Record<string, TrainerProgress>;
  /** Extra user-added encounter locations (e.g. towns for egg hatches or custom areas). */
  customLocations?: CustomLocation[];
  /** Ordered list of locationIds currently in the Active Party (slots 1–6). */
  partyOrder?: string[];
  /** Saved Hall of Fame snapshot once the Champion / final gauntlet is cleared. */
  hallOfFame?: HallOfFameRecord;
}

export interface PersistedRunsV1 {
  version: 1;
  activeRunId: string | null;
  runs: RunState[];
}

export type TabKind =
  | "run"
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
  /** Stable unique tab id, e.g. "run" or "pokemon:starly" */
  id: string;
  kind: TabKind;
  /** Entity slug (empty string for the pinned "run" tab) */
  slug: string;
  label: string;
}

export const RUN_TAB: TabDescriptor = {
  id: "run",
  kind: "run",
  slug: "",
  label: "Run",
};

export const ROSTER_TAB: TabDescriptor = {
  id: "roster",
  kind: "roster",
  slug: "",
  label: "Roster",
};

export const HALL_OF_FAME_TAB: TabDescriptor = {
  id: "hallOfFame",
  kind: "hallOfFame",
  slug: "",
  label: "Hall of Fame",
};

export function makeTabId(kind: TabKind, slug: string): string {
  if (kind === "run") return "run";
  if (kind === "roster") return "roster";
  if (kind === "hallOfFame") return "hallOfFame";
  if (kind === "new") return "new";
  return `${kind}:${slug}`;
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
    description: "Once you reach the Elite Four, cap Pokémon at the final Elite Four trainer's ace level before the Champion.",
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
