import type { BaseStats, StatSpread } from "../../types/bundle";
import type { ParsedSaveFile, ParsedSavePokemon } from "./types";

export interface EditableSavePokemon extends ParsedSavePokemon {
  slotKey: string;
  pid: number;
  otid: number;
  shiny: boolean;
  friendship: number | null;
  currentHp: number | null;
}

export interface SaveBagItemEntry {
  itemId: number;
  slug: string | null;
  count: number;
  slotIndex: number;
}

export interface SaveBagPocket {
  id: string;
  label: string;
  capacity: number;
  maxQty: number;
  canInsertNew: boolean;
  items: SaveBagItemEntry[];
}

export interface SaveBagSnapshot {
  supported: boolean;
  reason?: string;
  pockets: SaveBagPocket[];
}

export interface SaveTrainerSnapshot {
  name: string;
  maxNameLength: number;
  trainerId: number;
  secretId: number | null;
  money: number | null;
  maxMoney: number;
  coins: number | null;
  maxCoins: number;
  badges: boolean[];
  kantoBadges?: boolean[];
}

export interface SaveEditorSnapshot {
  rawBytes: Uint8Array;
  payloadLength: number;
  footerBytes: Uint8Array;
  parsed: ParsedSaveFile;
  writable: boolean;
  readOnlyReason: string | null;
  pokemon: EditableSavePokemon[];
  bag: SaveBagSnapshot;
  trainer: SaveTrainerSnapshot;
}

export type PokemonSlotTarget =
  | { isParty: true; partySlot: number }
  | { isParty: false; boxIndex: number; boxSlot: number };

export interface PokemonSaveEdit {
  speciesId?: number;
  nickname?: string;
  level?: number;
  exp?: number;
  natureIndex?: number;
  abilityId?: number | null;
  abilitySlot?: 0 | 1 | null;
  heldItemId?: number;
  moveIds?: number[];
  ivs?: StatSpread;
  evs?: StatSpread;
  shiny?: boolean;
  friendship?: number;
  moveTo?: PokemonSlotTarget;
}

export interface BagItemSaveEdit {
  pocketId: string;
  itemId: number;
  count: number;
}

export interface TrainerSaveEdit {
  name?: string;
  money?: number;
  coins?: number;
  badges?: boolean[];
  kantoBadges?: boolean[];
}

export interface SaveEditPatch {
  pokemonEdits?: Record<string, PokemonSaveEdit>;
  bagEdits?: BagItemSaveEdit[];
  trainerEdit?: TrainerSaveEdit;
}

export interface SaveWriteContext {
  activeGameId?: string;
  /** Bundle `meta.version`: the base game (also set on ROM hacks), e.g. "firered" or "leafgreen". */
  baseVersion?: string;
  baseGeneration?: number;
  mechanicsGeneration?: number | null;
  /** Default-form base stats per National Dex species. */
  baseStatsByNationalId?: Readonly<Record<number, BaseStats>>;
  /**
   * Base stats per (species, in-save form index) for forms whose index → bundle entry mapping is
   * known (Gen 4–7 form numbering, see FORM_INDEX_SLUGS in editorHelpers).
   */
  formBaseStatsByNationalId?: Readonly<Record<number, Readonly<Record<number, BaseStats>>>>;
  /**
   * Species whose bundle forms do not all share the same base stats. For these, a non-zero form
   * index without a known mapping means party stats must NOT be recalculated from default stats.
   */
  statVaryingFormSpecies?: Readonly<Record<number, true>>;
  growthRateByNationalId?: Readonly<Record<number, string>>;
  typesByNationalId?: Readonly<Record<number, readonly string[]>>;
  movePpById?: Readonly<Record<number, number>>;
}

export interface SaveChecksumChange {
  block: string;
  before: string;
  after: string;
}

export interface SaveWriteResult {
  bytes: Uint8Array;
  reparsed: ParsedSaveFile;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
}
