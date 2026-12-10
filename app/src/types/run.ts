import type { StatSpread } from "./bundle";

export type EncounterOutcome = "caught" | "missed" | "skipped";
export type PokemonStatus = "party" | "box" | "dead";
export type PlayerGender = "male" | "female";

export const STARTER_LOCATION_ID = "__starter__";
export const BUNDLE_STARTER_LOCATION_ID = "starter";

export function isStarterLocationId(locationId: string): boolean {
  return locationId === STARTER_LOCATION_ID || locationId === BUNDLE_STARTER_LOCATION_ID;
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
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
  ivs?: StatSpread;
  evs?: StatSpread;
  saveIdentity?: string;
}

export interface TrainerProgress {
  beaten: boolean;
  notes?: string;
  teamLocationIds?: string[];
  mvpLocationId?: string | null;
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
  playerGender?: PlayerGender;
  customLocations?: CustomLocation[];
  partyOrder?: string[];
  hallOfFame?: HallOfFameRecord;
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

export const RUN_TAB: TabDescriptor = { id: "run", kind: "run", slug: "", label: "Run" };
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
