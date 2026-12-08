import type { StatSpread } from "../../types/bundle";

export type SupportedSaveGeneration = 3 | 4 | 5;

export interface ParsedSavePokemon {
  /** Stable save-file identity for reliable repeat syncing (e.g. "g4:a1b2c3d4:12345"). */
  saveIdentity: string;
  /** National Pokédex species ID (1..649). */
  speciesNationalId: number;
  /** Alternate form index (0 for default form). */
  formIndex: number;
  /** Decoded nickname (empty string if blank). */
  nickname: string;
  /** Exact level for party Pokémon, or null for boxed Pokémon (derived from `exp` + growth rate). */
  level: number | null;
  /** Total experience points. */
  exp: number;
  /** Direct PokeAPI ability ID (Gen 4–5), or null in Gen 3. */
  abilityId: number | null;
  /** Ability slot bit (0 or 1) in Gen 3, or null in Gen 4–5. */
  abilitySlot: 0 | 1 | null;
  /** Nature index (0..24). */
  natureIndex: number;
  /** Generation-specific held item ID (0 = none). */
  heldItemId: number;
  /** Up to 4 PokeAPI move IDs (non-zero only). */
  moveIds: number[];
  ivs: StatSpread;
  evs: StatSpread;
  /** Generation-specific met location ID. */
  metLocationId: number;
  isEgg: boolean;
  isParty: boolean;
  /** 0-based slot in party (0..5) when `isParty` is true. */
  partySlot?: number;
  /** 0-based PC box index when `isParty` is false. */
  boxIndex?: number;
  /** 0-based slot inside PC box (0..29) when `isParty` is false. */
  boxSlot?: number;
}

export interface ParsedSaveBox {
  index: number;
  name: string;
}

export interface ParsedSaveFile {
  generation: SupportedSaveGeneration;
  /** Best-effort LockeLab game ID hint (e.g. "emerald", "firered", "platinum", "heartgold", "black-2"). */
  gameHint: string;
  /** Human-readable detected format label (e.g. "Gen 4 · Platinum"). */
  gameHintLabel: string;
  trainerName: string;
  trainerId: number;
  badgeCount: number;
  party: ParsedSavePokemon[];
  boxes: ParsedSavePokemon[];
  boxMeta: ParsedSaveBox[];
  fileName: string;
}

export class SaveParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveParseError";
  }
}
