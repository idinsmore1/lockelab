import type { StatSpread } from "../../types/bundle";
import type { PlayerGender } from "../../types/run";

export function parseGenderByte(byte: number | undefined): PlayerGender | undefined {
  if (byte === 0) return "male";
  if (byte === 1) return "female";
  return undefined;
}

export type SupportedSaveGeneration = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type SaveLocationTable =
  | "none" | "gen2" | "gen3" | "gen4" | "gen5" | "gen6" | "gen7" | "gen8swsh" | "gen8bdsp" | "gen9";

export interface ParsedSavePokemon {
  saveIdentity: string;
  speciesNationalId: number;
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

export interface ParsedSaveFile {
  generation: SupportedSaveGeneration;
  gameHint: string;
  gameHintLabel: string;
  locationTable?: SaveLocationTable;
  trainerName: string;
  trainerId: number;
  trainerGender?: PlayerGender;
  badgeCount: number;
  badgeNumbers?: number[];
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
