import { canHoldItem, itemGame, itemQuantityLimit, validateBagItem, type ItemGame } from "./itemRules";
import type { BaseStats, GameBundle, StatSpread } from "../../types/bundle";
import { titleCaseSlug } from "../format";
import { unpackGen12Dv16 } from "./crypto";
import { inspectSaveContainer } from "./detect";
import type {
  BagItemSaveEdit,
  PokemonSlotTarget,
  SaveBagItemEntry,
  SaveBagPocket,
  SaveWriteContext,
} from "./editorTypes";
import { GEN67_ID_LIMITS } from "./gen67";
import {
  ABILITY_ID_TO_SLUG,
  GEN1_SPECIES_TO_NATIONAL_ID,
  GEN2_ITEM_ID_TO_SLUG,
  GEN3_ITEM_ID_TO_SLUG,
  GEN3_SPECIES_TO_NATIONAL_ID,
  GEN4_ITEM_ID_TO_SLUG,
  GEN5_ITEM_ID_TO_SLUG,
  GEN6_PLUS_ITEM_ID_TO_SLUG,
  lazyRecord,
  MOVE_ID_TO_SLUG,
  unpackSlugTable,
} from "./tables/idTables";
import {
  RADICAL_RED_ABILITY_ID_TO_SLUG,
  RADICAL_RED_ITEM_ID_TO_SLUG,
  RADICAL_RED_MAX_ABILITY_ID,
  RADICAL_RED_MAX_MOVE_ID,
  RADICAL_RED_MOVE_ID_TO_SLUG,
} from "./tables/radicalRed";
import {
  isRenegadePlatinumGame,
  RENEGADE_PLATINUM_ITEM_ID_TO_SLUG,
  RENEGADE_PLATINUM_MOVE_ID_TO_SLUG,
} from "./tables/renegadePlatinum";
import { RUN_AND_BUN_ITEM_ID_TO_SLUG } from "./tables/runAndBun";
import { GEN4_CHAR_TO_CODE, NATURE_INDEX_TO_SLUG, edgeExpForLevel, expForLevel } from "./tables/text";
import {
  SaveParseError,
  type Gen67Variant,
  type ParsedSaveFile,
  type SupportedSaveGeneration,
} from "./types";

export { edgeExpForLevel, expForLevel };

export const GEN1_ITEM_ID_TO_SLUG: Readonly<Record<number, string>> = lazyRecord(() => ({
  ...unpackSlugTable(
    "1|masterD|ultraD|greatD|pokeD|town-map|bicycle|1:safariD|pokedex|moonE|antidote|burn-heal|ice-heal|awakening|paralyze-heal|full-restore|max-potion|hyper-potion|super-potion|potion|8:escape-rope|repel|old-amber|fireE|thunderE|waterE|hp-up|protein|iron|carbos|calcium|rareB|domeX|helixX|secret-key|1:bike-voucher|x-accuracy|leafE|card-key|nugget|1:poke-doll|full-heal|revive|max-revive|guard-spec|super-repel|max-repel|dire-hit|1:fresh-water|soda-pop|lemonade|ss-ticket|gold-teeth|x-attack|x-defense|x-speed|x-special|coin-case|oaks-parcel|itemfinder|silph-scope|poke-flute|lift-key|exp-all|old-rod|good-rod|super-rod|pp-up|ether|max-ether|elixir|max-elixir",
  ),
  ...Object.fromEntries([
    ...Array.from({ length: 5 }, (_, i) => [0xc4 + i, `hm0${i + 1}`]),
    ...Array.from({ length: 50 }, (_, i) => [0xc9 + i, `tm${String(i + 1).padStart(2, "0")}`]),
  ]),
}));

function invertNumMap(forward: Readonly<Record<number, number>>): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(forward)) {
    const internalId = Number(k);
    if (out[v] === undefined) out[v] = internalId;
  }
  return out;
}

function invertSlugMap(forward: Readonly<Record<number, string>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, slug] of Object.entries(forward)) {
    const id = Number(k);
    if (slug && out[slug] === undefined) out[slug] = id;
  }
  return out;
}

export const NATIONAL_ID_TO_GEN1_SPECIES: Readonly<Record<number, number>> = lazyRecord(() =>
  invertNumMap(GEN1_SPECIES_TO_NATIONAL_ID),
);

export const NATIONAL_ID_TO_GEN3_SPECIES: Readonly<Record<number, number>> = lazyRecord(() =>
  invertNumMap(GEN3_SPECIES_TO_NATIONAL_ID),
);

export const SLUG_TO_MOVE_ID: Readonly<Record<string, number>> = lazyRecord(() =>
  invertSlugMap(MOVE_ID_TO_SLUG),
);
export const SLUG_TO_ABILITY_ID: Readonly<Record<string, number>> = lazyRecord(() =>
  invertSlugMap(ABILITY_ID_TO_SLUG),
);
export const SLUG_TO_NATURE_INDEX: Readonly<Record<string, number>> = lazyRecord(() =>
  Object.fromEntries(NATURE_INDEX_TO_SLUG.map((slug, idx) => [slug, idx])),
);

let gen67MergedItemsCache: Readonly<Record<number, string>> | null = null;
function getGen67MergedItems(): Readonly<Record<number, string>> {
  return (gen67MergedItemsCache ??= {
    ...GEN5_ITEM_ID_TO_SLUG,
    ...GEN6_PLUS_ITEM_ID_TO_SLUG,
  });
}

const SLUG_TO_ITEM_BY_KEY: Record<string, Readonly<Record<string, number>>> = {};
const SLUG_TO_MOVE_BY_KEY: Record<string, Readonly<Record<string, number>>> = {};

export function getAbilityIdToSlugMap(
  gen?: SupportedSaveGeneration,
  gameHint?: string,
): Readonly<Record<number, string>> {
  if (gen === 3 && gameHint === "radical-red") return RADICAL_RED_ABILITY_ID_TO_SLUG;
  return ABILITY_ID_TO_SLUG;
}

export function getMoveIdToSlugMap(
  gen?: SupportedSaveGeneration,
  activeGameId?: string,
  gameHint?: string,
): Readonly<Record<number, string>> {
  if (gen === 3 && gameHint === "radical-red") return RADICAL_RED_MOVE_ID_TO_SLUG;
  if ((gen === undefined || gen === 4) && isRenegadePlatinumGame(activeGameId)) {
    return RENEGADE_PLATINUM_MOVE_ID_TO_SLUG;
  }
  return MOVE_ID_TO_SLUG;
}

export function getSlugToMoveIdMap(
  gen?: SupportedSaveGeneration,
  activeGameId?: string,
  gameHint?: string,
): Readonly<Record<string, number>> {
  const key =
    gen === 3 && gameHint === "radical-red"
      ? "radical-red"
      : (gen === undefined || gen === 4) && isRenegadePlatinumGame(activeGameId)
        ? "renegade-platinum"
        : "default";
  if (!SLUG_TO_MOVE_BY_KEY[key]) {
    SLUG_TO_MOVE_BY_KEY[key] = invertSlugMap(getMoveIdToSlugMap(gen, activeGameId, gameHint));
  }
  return SLUG_TO_MOVE_BY_KEY[key];
}

export function getItemIdToSlugMap(
  gen: SupportedSaveGeneration,
  gameHint?: string,
  activeGameId?: string,
): Readonly<Record<number, string>> {
  if (gen === 3 && gameHint === "run-and-bun") return RUN_AND_BUN_ITEM_ID_TO_SLUG;
  if (gen === 3 && gameHint === "radical-red") return RADICAL_RED_ITEM_ID_TO_SLUG;
  if (gen === 4 && gameHint !== "heartgold" && gameHint !== "diamond" && isRenegadePlatinumGame(activeGameId)) {
    return RENEGADE_PLATINUM_ITEM_ID_TO_SLUG;
  }
  if (gen === 1) return GEN1_ITEM_ID_TO_SLUG;
  if (gen === 2) return GEN2_ITEM_ID_TO_SLUG;
  if (gen === 3) return GEN3_ITEM_ID_TO_SLUG;
  if (gen === 4) return GEN4_ITEM_ID_TO_SLUG;
  if (gen === 5) return GEN5_ITEM_ID_TO_SLUG;
  return getGen67MergedItems();
}

export function getSlugToItemIdMap(
  gen: SupportedSaveGeneration,
  gameHint?: string,
  activeGameId?: string,
): Readonly<Record<string, number>> {
  const key =
    gen === 3 && gameHint === "run-and-bun"
      ? "run-and-bun"
      : gen === 3 && gameHint === "radical-red"
        ? "radical-red"
        : gen === 4 && gameHint !== "heartgold" && gameHint !== "diamond" && isRenegadePlatinumGame(activeGameId)
          ? "renegade-platinum"
          : String(gen <= 5 ? gen : 6);
  if (!SLUG_TO_ITEM_BY_KEY[key]) {
    SLUG_TO_ITEM_BY_KEY[key] = invertSlugMap(getItemIdToSlugMap(gen, gameHint, activeGameId));
  }
  return SLUG_TO_ITEM_BY_KEY[key];
}

export interface SaveEditorCatalogEntry {
  id: number;
  slug: string;
  name: string;
}

export interface SaveEditorCatalogs {
  bagItems: SaveEditorCatalogEntry[];
  heldItems: SaveEditorCatalogEntry[];
  moves: SaveEditorCatalogEntry[];
  abilities: SaveEditorCatalogEntry[];
}

export interface SaveEditorCatalogBundleNames {
  items?: Readonly<Record<string, { name: string }>>;
  moves?: Readonly<Record<string, { name: string }>>;
  abilities?: Readonly<Record<string, { name: string }>>;
}

export function getSaveEditorMaxSpeciesId(
  gen: SupportedSaveGeneration,
  gen67Variant?: Gen67Variant,
): number {
  if (gen === 6 || gen === 7) {
    return GEN67_ID_LIMITS[gen67Variant ?? (gen === 6 ? "xy" : "sm")].maxSpeciesId;
  }
  if (gen === 1) return 151;
  if (gen === 2) return 251;
  if (gen === 3) return 386;
  if (gen === 4) return 493;
  if (gen === 5) return 649;
  return 1025;
}

/**
 * Build sorted Held Item, Move, and Ability option catalogs for the Save Editor.
 * Gen 6–7 catalogs are capped by the active 3DS game pair's PKHeX limits (`GEN67_ID_LIMITS`);
 * held items must also be available to give in the detected game.
 */
export function buildSaveEditorCatalogs(
  gen: SupportedSaveGeneration,
  bundleNames: SaveEditorCatalogBundleNames = {},
  gen67Variant?: Gen67Variant,
  gameHint?: string,
  activeGameId?: string,
): SaveEditorCatalogs {
  const gen67Limits =
    gen === 6 || gen === 7
      ? GEN67_ID_LIMITS[gen67Variant ?? (gen === 6 ? "xy" : "sm")]
      : null;
  const isRunAndBun = gen === 3 && gameHint === "run-and-bun";
  const isRadicalRed = gen === 3 && gameHint === "radical-red";
  const game = itemGame(gen, gen67Variant, gameHint, activeGameId);
  const maxMoveId =
    gen67Limits?.maxMoveId ??
    (isRadicalRed
      ? RADICAL_RED_MAX_MOVE_ID
      : isRunAndBun
        ? 850
        : gen === 1 ? 165 : gen === 2 ? 251 : gen === 3 ? 354 : gen === 4 ? 467 : gen === 5 ? 559 : 742);
  const maxAbilId =
    gen67Limits?.maxAbilityId ??
    (isRadicalRed
      ? RADICAL_RED_MAX_ABILITY_ID
      : isRunAndBun
        ? 267
        : gen <= 2 ? 0 : gen === 3 ? 77 : gen === 4 ? 123 : gen === 5 ? 164 : 233);

  const bagItems = Object.entries(getItemIdToSlugMap(gen, gameHint, activeGameId))
    .map(([idStr, slug]) => ({
      id: Number(idStr),
      slug,
      name: bundleNames.items?.[slug]?.name ?? titleCaseSlug(slug),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const moves = Object.entries(getMoveIdToSlugMap(gen, activeGameId, gameHint))
    .map(([idStr, slug]) => ({
      id: Number(idStr),
      slug,
      name: bundleNames.moves?.[slug]?.name ?? titleCaseSlug(slug),
    }))
    .filter((mv) => mv.id >= 1 && mv.id <= maxMoveId && !mv.slug.includes("--"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const abilities = Object.entries(getAbilityIdToSlugMap(gen, gameHint))
    .map(([idStr, slug]) => ({
      id: Number(idStr),
      slug,
      name: bundleNames.abilities?.[slug]?.name ?? titleCaseSlug(slug),
    }))
    .filter((ab) => ab.id >= 1 && ab.id <= maxAbilId)
    .sort((a, b) => a.name.localeCompare(b.name));

  const heldItems = bagItems.filter((it) => canHoldItem(gen, game, it.id));
  return { bagItems, heldItems, moves, abilities };
}

export function splitEmulatorFooter(raw: Uint8Array): { payload: Uint8Array; footer: Uint8Array } {
  const { payload, footer } = inspectSaveContainer(raw);
  return {
    payload: payload.slice(),
    footer: footer.slice(),
  };
}

export function reattachFooter(payload: Uint8Array, footer: Uint8Array): Uint8Array {
  if (footer.length === 0) return payload;
  const out = new Uint8Array(payload.length + footer.length);
  out.set(payload, 0);
  out.set(footer, payload.length);
  return out;
}

export function makeSlotKey(slot: {
  isParty: boolean;
  partySlot?: number;
  boxIndex?: number;
  boxSlot?: number;
}): string {
  return slot.isParty ? `party:${slot.partySlot ?? 0}` : `box:${slot.boxIndex ?? 0}:${slot.boxSlot ?? 0}`;
}

export function parseSlotKey(
  slotKey: string,
  maxBoxes: number,
  maxBoxSlots = 30,
): PokemonSlotTarget | null {
  const parts = slotKey.split(":");
  if (parts[0] === "party" && parts.length === 2) {
    const slot = Number(parts[1]);
    if (Number.isInteger(slot) && slot >= 0 && slot < 6) {
      return { isParty: true, partySlot: slot };
    }
    return null;
  }
  if (parts[0] === "box" && parts.length === 3) {
    const boxIndex = Number(parts[1]);
    const boxSlot = Number(parts[2]);
    if (
      Number.isInteger(boxIndex) &&
      boxIndex >= 0 &&
      boxIndex < maxBoxes &&
      Number.isInteger(boxSlot) &&
      boxSlot >= 0 &&
      boxSlot < maxBoxSlots
    ) {
      return { isParty: false, boxIndex, boxSlot };
    }
  }
  return null;
}

export function isSameSlotTarget(a: PokemonSlotTarget, b: PokemonSlotTarget): boolean {
  if (a.isParty && b.isParty) return a.partySlot === b.partySlot;
  if (!a.isParty && !b.isParty) return a.boxIndex === b.boxIndex && a.boxSlot === b.boxSlot;
  return false;
}

export function unpackBadgesByte(byte: number, count = 8): boolean[] {
  return Array.from({ length: count }, (_, i) => ((byte >>> i) & 1) === 1);
}

export function packBadgesByte(badges: readonly boolean[], fallbackByte = 0, count = 8): number {
  let byte = fallbackByte & 0xff;
  const limit = Math.min(count, badges.length);
  for (let i = 0; i < limit; i += 1) {
    if (badges[i]) byte |= 1 << i;
    else byte &= ~(1 << i);
  }
  return byte & 0xff;
}

export function reconcileEditedCurrentHp(
  prevCurHp: number,
  prevMaxHp: number,
  nextMaxHp: number,
  wasParty = true,
): number {
  if (!wasParty || prevMaxHp <= 0) return nextMaxHp;
  if (prevCurHp === 0) return 0;
  if (prevCurHp >= prevMaxHp) return nextMaxHp;
  return Math.max(1, Math.min(nextMaxHp, prevCurHp + Math.max(0, nextMaxHp - prevMaxHp)));
}

export function toHex16(val: number): string {
  return `0x${(val & 0xffff).toString(16).toUpperCase().padStart(4, "0")}`;
}

export function toHex8(val: number): string {
  return `0x${(val & 0xff).toString(16).toUpperCase().padStart(2, "0")}`;
}

const GEN12_CHAR_TO_BYTE: Readonly<Record<string, number>> = {
  " ": 0x7f, "(": 0x9a, ")": 0x9b, ":": 0x9c, ";": 0x9d, "[": 0x9e, "]": 0x9f,
  "é": 0xba, "Ä": 0xc0, "Ö": 0xc1, "Ü": 0xc2, "ä": 0xc3, "ö": 0xc4, "ü": 0xc5,
  "'": 0xe0, "’": 0xe0, "-": 0xe3, "?": 0xe6, "!": 0xe7, ".": 0xe8, "&": 0xe9,
  "♂": 0xef, "¥": 0xf0, "×": 0xf1, "/": 0xf3, ",": 0xf4, "♀": 0xf5,
};

export function encodeGen12String(str: string, byteLen: number): Uint8Array {
  const out = new Uint8Array(byteLen).fill(0x50);
  const maxChars = Math.max(0, byteLen - 1);
  const trimmed = str.slice(0, maxChars);
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) out[i] = 0x80 + (code - 65);
    else if (code >= 97 && code <= 122) out[i] = 0xa0 + (code - 97);
    else if (code >= 48 && code <= 57) out[i] = 0xf6 + (code - 48);
    else out[i] = GEN12_CHAR_TO_BYTE[ch] ?? 0x7f;
  }
  return out;
}

const GEN3_CHAR_TO_BYTE: Readonly<Record<string, number>> = {
  " ": 0x00, "é": 0x1b, "!": 0xab, "?": 0xac, ".": 0xad, "-": 0xae, "…": 0xb0,
  "“": 0xb1, "”": 0xb2, "‘": 0xb3, "'": 0xb4, "’": 0xb4, "♂": 0xb5, "♀": 0xb6,
  ",": 0xb8, "/": 0xba,
};

export function encodeGen3String(str: string, byteLen: number): Uint8Array {
  const out = new Uint8Array(byteLen).fill(0xff);
  const trimmed = str.slice(0, byteLen);
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) out[i] = 0xa1 + (code - 48);
    else if (code >= 65 && code <= 90) out[i] = 0xbb + (code - 65);
    else if (code >= 97 && code <= 122) out[i] = 0xd5 + (code - 97);
    else out[i] = GEN3_CHAR_TO_BYTE[ch] ?? 0x00;
  }
  return out;
}

export function encodeGen4String(view: DataView, byteOffset: number, str: string, maxChars: number): void {
  const limit = Math.max(0, maxChars - 1);
  const chars = Array.from(str.normalize("NFC")).slice(0, limit);
  const codes: number[] = [];
  const unsupported: string[] = [];
  for (const ch of chars) {
    const code = GEN4_CHAR_TO_CODE.get(ch);
    if (code === undefined) {
      if (!unsupported.includes(ch)) unsupported.push(ch);
    } else {
      codes.push(code);
    }
  }
  if (unsupported.length > 0) {
    const formatted = unsupported.map((ch) => `"${ch}"`).join(", ");
    throw new SaveParseError(
      `Cannot write "${str}" to a Gen 4 save: unsupported character${unsupported.length > 1 ? "s" : ""} ${formatted}.`,
    );
  }
  for (let i = 0; i < maxChars; i += 1) {
    view.setUint16(byteOffset + i * 2, i < codes.length ? codes[i] : 0xffff, true);
  }
}

export function encodeGen5String(view: DataView, byteOffset: number, str: string, maxChars: number): void {
  const limit = Math.max(0, maxChars - 1);
  const trimmed = str.slice(0, limit);
  for (let i = 0; i < maxChars; i += 1) {
    if (i < trimmed.length) {
      const ch = trimmed[i];
      const code = ch === "♂" ? 0x246d : ch === "♀" ? 0x246e : ch.charCodeAt(0);
      view.setUint16(byteOffset + i * 2, code, true);
    } else {
      view.setUint16(byteOffset + i * 2, 0xffff, true);
    }
  }
}

export function encodeGen67String(view: DataView, byteOffset: number, str: string, maxChars: number): void {
  const limit = Math.max(0, maxChars - 1);
  const trimmed = str.slice(0, limit);
  for (let i = 0; i < maxChars; i += 1) {
    if (i < trimmed.length) {
      const ch = trimmed[i];
      const code = ch === "♂" ? 0xe08e : ch === "♀" ? 0xe08f : ch.charCodeAt(0);
      view.setUint16(byteOffset + i * 2, code, true);
    } else {
      view.setUint16(byteOffset + i * 2, 0x0000, true);
    }
  }
}

// Trainer and OT fields must receive exactly the same bytes. Unlike nickname edits,
// a rename must never silently truncate or substitute a space for an unknown glyph.
export function encodeTrainerName(
  gen: 1 | 2 | 3 | 4 | 5 | 6 | 7,
  name: string,
  words = gen >= 6 ? 13 : 8,
): Uint8Array {
  const text = gen === 4 ? name.normalize("NFC") : name;
  if (text.length >= words) {
    throw new SaveParseError(`Trainer names must fit in ${words - 1} characters.`);
  }
  if (gen <= 3) {
    const encoded = gen === 3 ? encodeGen3String(text, words) : encodeGen12String(text, words);
    const space = gen === 3 ? 0 : 0x7f;
    if (encoded.some((b, i) => b === space && text[i] !== " ")) {
      throw new SaveParseError(`Unsupported character in Gen ${gen} trainer name.`);
    }
    return encoded;
  }
  if (gen !== 4 && /[\u0000-\u001f\ud800-\udfff\ufffe\uffff]/.test(text)) {
    throw new SaveParseError(`Unsupported character in Gen ${gen} trainer name.`);
  }
  const encoded = new Uint8Array(words * 2);
  const encode = gen === 4 ? encodeGen4String : gen === 5 ? encodeGen5String : encodeGen67String;
  encode(new DataView(encoded.buffer), 0, text, words);
  return encoded;
}

export function packIvWord(ivs: StatSpread, isEgg: boolean, bit31: 0 | 1 | boolean): number {
  const clamp = (v: number) => Math.max(0, Math.min(31, Math.round(v)));
  return (
    (clamp(ivs.hp) |
      (clamp(ivs.attack) << 5) |
      (clamp(ivs.defense) << 10) |
      (clamp(ivs.speed) << 15) |
      (clamp(ivs.sp_atk) << 20) |
      (clamp(ivs.sp_def) << 25) |
      (isEgg ? 1 << 30 : 0) |
      (bit31 ? 1 << 31 : 0)) >>>
    0
  );
}

export function packGen12Dv16(ivs: StatSpread): number {
  const toDv = (iv: number) => Math.max(0, Math.min(15, Math.floor(Math.max(0, iv) / 2)));
  const atk = toDv(ivs.attack);
  const def = toDv(ivs.defense);
  const spe = toDv(ivs.speed);
  const spc = toDv(ivs.sp_atk);
  return ((atk << 12) | (def << 8) | (spe << 4) | spc) & 0xffff;
}

export function evToStatExp(ev: number): number {
  const clamped = Math.max(0, Math.min(252, Math.floor(Math.max(0, ev) / 4) * 4));
  return clamped === 0 ? 0 : Math.min(65535, clamped * clamped);
}

export function isGen2ShinyDv16(dv16: number): boolean {
  const atk = (dv16 >>> 12) & 0xf;
  const def = (dv16 >>> 8) & 0xf;
  const spe = (dv16 >>> 4) & 0xf;
  const spc = dv16 & 0xf;
  return def === 10 && spe === 10 && spc === 10 && (atk & 2) === 2;
}

export function applyGen2ShinyDv16(dv16: number, wantShiny: boolean): number {
  if (isGen2ShinyDv16(dv16) === wantShiny) return dv16;
  if (wantShiny) {
    let atk = (dv16 >>> 12) & 0xf;
    atk |= 0x2;
    return ((atk << 12) | (10 << 8) | (10 << 4) | 10) & 0xffff;
  }
  return (dv16 ^ 0x0001) & 0xffff;
}

export function isPidShiny(pid: number, otid: number, gen: 3 | 4 | 5 | 6 | 7): boolean {
  const tid = otid & 0xffff;
  const sid = (otid >>> 16) & 0xffff;
  const pLow = pid & 0xffff;
  const pHigh = (pid >>> 16) & 0xffff;
  const xor = tid ^ sid ^ pLow ^ pHigh;
  return xor < (gen >= 6 ? 16 : 8);
}

export function solvePidForNatureAndShiny(opts: {
  currentPid: number;
  otid: number;
  targetNature: number;
  targetShiny: boolean;
  gen: 3 | 4;
  targetGen3AbilitySlot?: 0 | 1 | null;
}): number {
  const { currentPid, otid, targetNature, targetShiny, gen, targetGen3AbilitySlot } = opts;
  const wantNat = ((targetNature % 25) + 25) % 25;
  const wantAbil =
    gen === 3
      ? (targetGen3AbilitySlot ?? ((currentPid & 1) as 0 | 1))
      : ((currentPid & 1) as 0 | 1);

  if (
    currentPid % 25 === wantNat &&
    isPidShiny(currentPid, otid, gen) === targetShiny &&
    (gen !== 3 || (currentPid & 1) === wantAbil)
  ) {
    return currentPid >>> 0;
  }

  const tid = otid & 0xffff;
  const sid = (otid >>> 16) & 0xffff;
  const genderByte = currentPid & 0xff;
  // Preserve gender byte (lowest 8 bits), adjusting bit 0 only if Gen 3 ability slot specifically changed
  const lowByte = gen === 3 ? (genderByte & 0xfe) | (wantAbil & 1) : genderByte;

  if (targetShiny) {
    for (let midByte = 0; midByte < 256; midByte += 1) {
      const pLow = ((midByte << 8) | lowByte) & 0xffff;
      for (let shinyXor = 0; shinyXor < 8; shinyXor += 1) {
        const pHigh = (tid ^ sid ^ pLow ^ shinyXor) & 0xffff;
        const candidate = ((pHigh << 16) | pLow) >>> 0;
        if (candidate !== 0 && candidate % 25 === wantNat) return candidate;
      }
    }
  } else {
    const baseHigh = (currentPid >>> 16) & 0xffff;
    for (let step = 0; step < 2000; step += 1) {
      const midByte = (((currentPid >>> 8) & 0xff) + step) & 0xff;
      const pHigh = (baseHigh + Math.floor(step / 256)) & 0xffff;
      const pLow = ((midByte << 8) | lowByte) & 0xffff;
      const candidate = ((pHigh << 16) | pLow) >>> 0;
      if (candidate !== 0 && candidate % 25 === wantNat && !isPidShiny(candidate, otid, gen)) {
        return candidate;
      }
    }
  }
  return currentPid >>> 0;
}

export function adjustPidForShinyOnly(
  currentPid: number,
  otid: number,
  targetShiny: boolean,
  gen: 5 | 6 | 7,
): number {
  if (isPidShiny(currentPid, otid, gen) === targetShiny) return currentPid >>> 0;
  const tid = otid & 0xffff;
  const sid = (otid >>> 16) & 0xffff;
  const pLow = currentPid & 0xffff;
  if (targetShiny) {
    const pHigh = (tid ^ sid ^ pLow) & 0xffff;
    return (((pHigh << 16) | pLow) >>> 0) || 1;
  }
  return ((currentPid ^ 0x10000000) >>> 0) || 1;
}

// Nature stat modifiers: [increasedIndex, decreasedIndex] over (atk=0, def=1, spe=2, spa=3, spd=4)
// Index = Math.floor(nature / 5) increased, nature % 5 decreased
export function getNatureMultiplier(natureIndex: number | null, statIdx: 0 | 1 | 2 | 3 | 4): number {
  if (natureIndex === null || natureIndex < 0 || natureIndex >= 25) return 1;
  const inc = Math.floor(natureIndex / 5);
  const dec = natureIndex % 5;
  if (inc === dec) return 1;
  if (statIdx === inc) return 1.1;
  if (statIdx === dec) return 0.9;
  return 1;
}

export interface ComputedPartyStats {
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  spAtk: number;
  spDef: number;
}

export function computeGen3PlusPartyStats(
  base: BaseStats | undefined,
  ivs: StatSpread,
  evs: StatSpread,
  level: number,
  natureIndex: number | null,
  speciesNationalId?: number,
): ComputedPartyStats | null {
  if (!base) return null;
  const lv = Math.max(1, Math.min(100, Math.round(level)));
  const maxHp =
    speciesNationalId === 292
      ? 1
      : Math.floor(((2 * base.hp + ivs.hp + Math.floor(evs.hp / 4)) * lv) / 100) + lv + 10;
  const calc = (b: number, iv: number, ev: number, natIdx: 0 | 1 | 2 | 3 | 4) => {
    const raw = Math.floor(((2 * b + iv + Math.floor(ev / 4)) * lv) / 100) + 5;
    return Math.floor(raw * getNatureMultiplier(natureIndex, natIdx));
  };
  return {
    maxHp,
    attack: calc(base.attack, ivs.attack, evs.attack, 0),
    defense: calc(base.defense, ivs.defense, evs.defense, 1),
    speed: calc(base.speed, ivs.speed, evs.speed, 2),
    spAtk: calc(base.sp_atk, ivs.sp_atk, evs.sp_atk, 3),
    spDef: calc(base.sp_def, ivs.sp_def, evs.sp_def, 4),
  };
}

export function computeGen12PartyStats(
  base: BaseStats | undefined,
  dv16: number,
  statExp: { hp: number; attack: number; defense: number; speed: number; special: number },
  level: number,
): ComputedPartyStats | null {
  if (!base) return null;
  const lv = Math.max(1, Math.min(100, Math.round(level)));
  const ivs = unpackGen12Dv16(dv16);
  const hpDv = Math.floor(ivs.hp / 2);
  const atkDv = Math.floor(ivs.attack / 2);
  const defDv = Math.floor(ivs.defense / 2);
  const speDv = Math.floor(ivs.speed / 2);
  const spcDv = Math.floor(ivs.sp_atk / 2);
  const bonus = (sx: number) => Math.min(63, Math.floor(Math.ceil(Math.sqrt(Math.max(0, sx))) / 4));

  const maxHp = Math.floor((((base.hp + hpDv) * 2 + bonus(statExp.hp)) * lv) / 100) + lv + 10;
  const calc = (b: number, dv: number, sx: number) =>
    Math.floor((((b + dv) * 2 + bonus(sx)) * lv) / 100) + 5;

  return {
    maxHp,
    attack: calc(base.attack, atkDv, statExp.attack),
    defense: calc(base.defense, defDv, statExp.defense),
    speed: calc(base.speed, speDv, statExp.speed),
    spAtk: calc(base.sp_atk, spcDv, statExp.special),
    spDef: calc(base.sp_def, spcDv, statExp.special),
  };
}

export function decodeBcd24(bytes: Uint8Array, offset: number): number {
  let val = 0;
  for (let i = 0; i < 3; i += 1) {
    const b = bytes[offset + i];
    const hi = (b >>> 4) & 0xf;
    const lo = b & 0xf;
    val = val * 100 + (hi <= 9 ? hi : 9) * 10 + (lo <= 9 ? lo : 9);
  }
  return val;
}

export function encodeBcd24(value: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(999999, Math.floor(value)));
  const d = String(clamped).padStart(6, "0");
  return [
    ((Number(d[0]) << 4) | Number(d[1])) & 0xff,
    ((Number(d[2]) << 4) | Number(d[3])) & 0xff,
    ((Number(d[4]) << 4) | Number(d[5])) & 0xff,
  ];
}

export function decodeBcd16(bytes: Uint8Array, offset: number): number {
  let val = 0;
  for (let i = 0; i < 2; i += 1) {
    const b = bytes[offset + i];
    const hi = (b >>> 4) & 0xf;
    const lo = b & 0xf;
    val = val * 100 + (hi <= 9 ? hi : 9) * 10 + (lo <= 9 ? lo : 9);
  }
  return val;
}

export function encodeBcd16(value: number): [number, number] {
  const clamped = Math.max(0, Math.min(9999, Math.floor(value)));
  const d = String(clamped).padStart(4, "0");
  return [
    ((Number(d[0]) << 4) | Number(d[1])) & 0xff,
    ((Number(d[2]) << 4) | Number(d[3])) & 0xff,
  ];
}

const KNOWN_CUSTOM_SAVE_LAYOUT_HACKS = new Set([
  "radical-red",
  "radical-red-hardcore",
  "run-and-bun",
]);

export function isRomHackWriteGuarded(
  parsedOrGeneration:
    | SupportedSaveGeneration
    | Pick<ParsedSaveFile, "generation" | "nonVanillaLayout">
    | Pick<ParsedSaveFile, "generation" | "gameHint" | "nonVanillaLayout">,
  ctx?: SaveWriteContext,
): string | null {
  const parsedGeneration =
    typeof parsedOrGeneration === "number" ? parsedOrGeneration : parsedOrGeneration.generation;
  const parsedGameHint =
    typeof parsedOrGeneration === "number" || !("gameHint" in parsedOrGeneration)
      ? undefined
      : parsedOrGeneration.gameHint;
  const nonVanilla =
    typeof parsedOrGeneration === "number" ? undefined : parsedOrGeneration.nonVanillaLayout;

  if (parsedGeneration >= 8) {
    return `Generation ${parsedGeneration} saves are currently read-only in the Save Editor (write support covers Generations 1–7).`;
  }
  if (nonVanilla) {
    return nonVanilla.reason;
  }
  const customLayoutHackId =
    parsedGameHint && KNOWN_CUSTOM_SAVE_LAYOUT_HACKS.has(parsedGameHint)
      ? parsedGameHint
      : ctx?.activeGameId && KNOWN_CUSTOM_SAVE_LAYOUT_HACKS.has(ctx.activeGameId)
        ? ctx.activeGameId
        : null;
  if (customLayoutHackId) {
    return `ROM Hack Save Guard: ${customLayoutHackId} uses a custom expanded GBA save layout (CFRU / pokeemerald-expansion). Editing is locked to read-only so your save cannot be corrupted.`;
  }
  if (
    parsedGeneration === 3 &&
    ctx?.baseGeneration === 3 &&
    ctx.mechanicsGeneration != null &&
    ctx.mechanicsGeneration > 3
  ) {
    return "ROM Hack Save Guard: Custom cross-gen GBA ROM hack detected. Writing vanilla Gen 3 structures is disabled to protect custom save sectors.";
  }
  return null;
}

/**
 * In-save form index → bundle Pokémon slug, for Gen 4–7 species whose out-of-battle forms can have
 * different base stats. Index order verified against PKHeX `FormConverter` (GetFormsGen3/4/5/7,
 * GetFormsAlolan, GetFormsFloette, GetFormsZygarde, GetFormsGreninja). Battle-only forms (Megas,
 * Primal, Castform weathers, Cherrim, Darmanitan Zen, Meloetta Pirouette, Aegislash Blade,
 * Wishiwashi School, Minior Core, Zygarde Complete, Ash-Greninja, Ultra Necrozma) and Totem forms
 * are intentionally omitted, so they fall back to "preserve stored stats".
 * Floette colours 1–4 and Greninja Battle Bond share their species' default stats.
 */
const ALOLAN_FORM_SPECIES = [19, 20, 26, 27, 28, 37, 38, 50, 51, 52, 53, 74, 75, 76, 88, 89, 103, 105] as const;
const ALOLAN_SLUG_BY_SPECIES: Readonly<Record<number, string>> = {
  19: "rattata", 20: "raticate", 26: "raichu", 27: "sandshrew", 28: "sandslash", 37: "vulpix",
  38: "ninetales", 50: "diglett", 51: "dugtrio", 52: "meowth", 53: "persian", 74: "geodude",
  75: "graveler", 76: "golem", 88: "grimer", 89: "muk", 103: "exeggutor", 105: "marowak",
};
const FORM_INDEX_SLUGS: Readonly<Record<number, readonly (string | null)[]>> = {
  386: ["deoxys-normal", "deoxys-attack", "deoxys-defense", "deoxys-speed"],
  413: ["wormadam-plant", "wormadam-sandy", "wormadam-trash"],
  479: ["rotom", "rotom-heat", "rotom-wash", "rotom-frost", "rotom-fan", "rotom-mow"],
  487: ["giratina-altered", "giratina-origin"],
  492: ["shaymin-land", "shaymin-sky"],
  641: ["tornadus-incarnate", "tornadus-therian"],
  642: ["thundurus-incarnate", "thundurus-therian"],
  645: ["landorus-incarnate", "landorus-therian"],
  646: ["kyurem", "kyurem-white", "kyurem-black"],
  658: ["greninja", "greninja-battle-bond"],
  670: ["floette", "floette", "floette", "floette", "floette", "floette-eternal"],
  710: ["pumpkaboo-average", "pumpkaboo-small", "pumpkaboo-large", "pumpkaboo-super"],
  711: ["gourgeist-average", "gourgeist-small", "gourgeist-large", "gourgeist-super"],
  718: ["zygarde-50", "zygarde-10", "zygarde-10-power-construct", "zygarde-50-power-construct"],
  720: ["hoopa", "hoopa-unbound"],
  745: ["lycanroc-midday", "lycanroc-midnight", "lycanroc-dusk"],
  774: [
    "minior-red-meteor", "minior-orange-meteor", "minior-yellow-meteor", "minior-green-meteor",
    "minior-blue-meteor", "minior-indigo-meteor", "minior-violet-meteor",
  ],
  800: ["necrozma", "necrozma-dusk", "necrozma-dawn"],
  ...Object.fromEntries(
    ALOLAN_FORM_SPECIES.map((sp) => [sp, [ALOLAN_SLUG_BY_SPECIES[sp], `${ALOLAN_SLUG_BY_SPECIES[sp]}-alola`]]),
  ),
};

const sameBaseStats = (a: BaseStats, b: BaseStats): boolean =>
  a.hp === b.hp && a.attack === b.attack && a.defense === b.defense &&
  a.sp_atk === b.sp_atk && a.sp_def === b.sp_def && a.speed === b.speed;

/**
 * Base stats to use when recalculating a party Pokémon's stored stats.
 * - `stats`: the base stats for this species + form (undefined when no data is available at all).
 * - `formUnresolved`: true when the form's base stats are unknown and differ from the default form,
 *   so callers must preserve the existing stored stats instead of writing default-form stats.
 */
export function resolvePartyBaseStats(
  ctx: SaveWriteContext | undefined,
  speciesNationalId: number,
  formIndex: number,
): { stats: BaseStats | undefined; formUnresolved: boolean } {
  if (formIndex > 0) {
    const formStats = ctx?.formBaseStatsByNationalId?.[speciesNationalId]?.[formIndex];
    if (formStats) return { stats: formStats, formUnresolved: false };
    if (ctx?.statVaryingFormSpecies?.[speciesNationalId]) return { stats: undefined, formUnresolved: true };
  }
  return { stats: ctx?.baseStatsByNationalId?.[speciesNationalId], formUnresolved: false };
}

const saveWriteContextCache = new WeakMap<GameBundle, SaveWriteContext>();

export function buildSaveWriteContext(bundle: GameBundle): SaveWriteContext {
  const cached = saveWriteContextCache.get(bundle);
  if (cached) return cached;
  const baseStatsByNationalId: Record<number, BaseStats> = {};
  const growthRateByNationalId: Record<number, string> = {};
  const typesByNationalId: Record<number, readonly string[]> = {};
  const firstStatsBySpecies: Record<number, BaseStats> = {};
  const statVaryingFormSpecies: Record<number, true> = {};
  for (const entry of Object.values(bundle.pokemon)) {
    if (entry.is_default_form || !baseStatsByNationalId[entry.species_id]) {
      baseStatsByNationalId[entry.species_id] = entry.base_stats;
      growthRateByNationalId[entry.species_id] = entry.growth_rate;
      typesByNationalId[entry.species_id] = entry.types;
    }
    const first = firstStatsBySpecies[entry.species_id];
    if (!first) firstStatsBySpecies[entry.species_id] = entry.base_stats;
    else if (!sameBaseStats(first, entry.base_stats)) statVaryingFormSpecies[entry.species_id] = true;
  }
  const formBaseStatsByNationalId: Record<number, Record<number, BaseStats>> = {};
  for (const [speciesKey, slugs] of Object.entries(FORM_INDEX_SLUGS)) {
    const speciesId = Number(speciesKey);
    slugs.forEach((slug, formIndex) => {
      const entry = slug ? bundle.pokemon[slug] : undefined;
      if (!entry || entry.species_id !== speciesId) return;
      (formBaseStatsByNationalId[speciesId] ??= {})[formIndex] = entry.base_stats;
    });
  }
  const movePpById: Record<number, number> = {};
  const slugToMoveId = getSlugToMoveIdMap(bundle.meta.generation as SupportedSaveGeneration, bundle.meta.id);
  for (const [slug, move] of Object.entries(bundle.moves)) {
    const id = slugToMoveId[slug];
    if (id !== undefined) movePpById[id] = move.pp;
  }
  const ctx: SaveWriteContext = {
    activeGameId: bundle.meta.id,
    baseVersion: bundle.meta.version,
    baseGeneration: bundle.meta.generation,
    mechanicsGeneration: bundle.meta.mechanics_generation ?? null,
    baseStatsByNationalId,
    formBaseStatsByNationalId,
    statVaryingFormSpecies,
    growthRateByNationalId,
    typesByNationalId,
    movePpById,
  };
  saveWriteContextCache.set(bundle, ctx);
  return ctx;
}

export type BagStackRuleVariant =
  | "gen1"
  | "gen2"
  | "gen3-rs"
  | "gen3-emerald"
  | "gen3-frlg"
  | "gen4-dp-pt"
  | "gen4-hgss"
  | "gen5"
  | "gen6"
  | "gen7";

export interface BagPocketStackRule {
  allowMultiStack: boolean;
  maxQty: number;
}

/**
 * Single source of truth for per-variant, per-pocket bag stacking rules and per-stack quantity
 * caps across Generations 1–7, used identically by snapshot inspection and save writers.
 *
 * Verified against pret disassemblies and PKHeX:
 * - Gen 1 (RBY): `pokered` `engine/items/inventory.asm` `AddItemToInventory_` — caps each slot
 *   at 99 (`cp 100` / `sub 99`) and overflows the remainder into a new slot in the bag and PC.
 * - Gen 2 (GSC): `pokecrystal` `engine/items/items.asm` `_ReceiveItem` -> `PutItemInPocket` —
 *   caps each slot at `MAX_ITEM_STACK` (99) and spills into `.newstack` for Items and Balls.
 * - Gen 3 Ruby/Sapphire: `pokeruby` `src/item.c` `AddBagItem` — `slotCapacity` is 99 for
 *   Items/Balls/TMHM and 999 for Berries; overflows into new slots for Items and Poké Balls,
 *   but returns `FALSE` without creating a second stack when `pocket == POCKET_TM_HM - 1 ||
 *   pocket == POCKET_BERRIES - 1`.
 * - Gen 3 Emerald: `pokeemerald` `src/item.c` `AddBagItem` — `MAX_BAG_ITEM_CAPACITY` (99) for
 *   Items/Balls/TMHM and `MAX_BERRY_CAPACITY` (999) for Berries; overflows for Items and Poké
 *   Balls, but refuses a second stack when `pocket == TMHM_POCKET || pocket == BERRIES_POCKET`.
 * - Gen 3 FireRed/LeafGreen: `pokefirered` `src/item.c` `AddBagItem` — single stack per item
 *   across every pocket (cap 999: `if (quantity + count <= 999) ... else return FALSE;`);
 *   `CheckBagHasItem` and `RemoveBagItem` only inspect the first matching slot.
 * - Gen 4 DP/Pt: `pokeplatinum` `src/bag.c` `Bag_FindSlotToAddItem` -> `Pocket_FindSlotToAddItem` —
 *   single stack per item; `BAG_MAX_QUANTITY_ITEM` (999) for Items/Medicine/Berries/Balls and
 *   `BAG_MAX_QUANTITY_TMHM` (99) for TMs & HMs.
 * - Gen 4 HGSS: `pokeheartgold` `src/bag.c` `Bag_GetItemSlotForAdd` -> `Pocket_GetItemSlotForAdd` —
 *   single stack per item; `BAG_SLOT_QUANTITY_MAX` (999) for editable pockets.
 * - Gen 5 BW/B2W2: PKHeX `PlayerBag5BW` / `PlayerBag5B2W2` (`InventoryPouch4`) — single stack per
 *   item; 999 for Items/Medicine/Berries, 1 for reusable TMs & HMs.
 * - Gen 6 XY/ORAS: PKHeX `PlayerBag6XY` / `PlayerBag6AO` (`InventoryPouch4`) — single stack per
 *   item, max 999 across Items, Medicine, and Berries.
 * - Gen 7 SM/USUM: PKHeX `PlayerBag7SM` / `PlayerBag7USUM` (`InventoryPouch7`) — single stack per
 *   item; 999 for Items/Medicine/Berries/Rotom Powers, 1 for reusable TMs and Z-Crystals,
 *   and up to 2 for Key Items (Z-Ring; other Key Items capped at 1 by `itemQuantityLimit`).
 */
export const BAG_POCKET_STACK_RULES: Readonly<
  Record<BagStackRuleVariant, Readonly<Record<string, BagPocketStackRule>>>
> = {
  gen1: {
    items: { allowMultiStack: true, maxQty: 99 },
  },
  gen2: {
    items: { allowMultiStack: true, maxQty: 99 },
    balls: { allowMultiStack: true, maxQty: 99 },
  },
  "gen3-rs": {
    items: { allowMultiStack: true, maxQty: 99 },
    balls: { allowMultiStack: true, maxQty: 99 },
    tms: { allowMultiStack: false, maxQty: 99 },
    berries: { allowMultiStack: false, maxQty: 999 },
  },
  "gen3-emerald": {
    items: { allowMultiStack: true, maxQty: 99 },
    balls: { allowMultiStack: true, maxQty: 99 },
    tms: { allowMultiStack: false, maxQty: 99 },
    berries: { allowMultiStack: false, maxQty: 999 },
  },
  "gen3-frlg": {
    items: { allowMultiStack: false, maxQty: 999 },
    balls: { allowMultiStack: false, maxQty: 999 },
    tms: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
  },
  "gen4-dp-pt": {
    items: { allowMultiStack: false, maxQty: 999 },
    tms: { allowMultiStack: false, maxQty: 99 },
    medicine: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
    balls: { allowMultiStack: false, maxQty: 999 },
  },
  "gen4-hgss": {
    items: { allowMultiStack: false, maxQty: 999 },
    medicine: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
    balls: { allowMultiStack: false, maxQty: 999 },
  },
  gen5: {
    items: { allowMultiStack: false, maxQty: 999 },
    tms: { allowMultiStack: false, maxQty: 1 },
    medicine: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
  },
  gen6: {
    items: { allowMultiStack: false, maxQty: 999 },
    medicine: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
  },
  gen7: {
    items: { allowMultiStack: false, maxQty: 999 },
    medicine: { allowMultiStack: false, maxQty: 999 },
    berries: { allowMultiStack: false, maxQty: 999 },
    tms: { allowMultiStack: false, maxQty: 1 },
    roto: { allowMultiStack: false, maxQty: 999 },
    crystals: { allowMultiStack: false, maxQty: 1 },
    keys: { allowMultiStack: false, maxQty: 2 },
  },
};

export function getBagPocketStackRule(
  variant: BagStackRuleVariant,
  pocketId: string,
): BagPocketStackRule {
  const rule = BAG_POCKET_STACK_RULES[variant][pocketId];
  if (!rule) {
    throw new SaveParseError(
      `No bag stacking rule defined for variant "${variant}" pocket "${pocketId}".`,
    );
  }
  return rule;
}

export interface RawBagSlot {
  itemId: number;
  count: number;
}

export interface RawBagSlotEntry extends RawBagSlot {
  slotIndex: number;
}

export interface RebuildPocketOptions {
  pocket?: { game: ItemGame; id: string };
  pocketLabel: string;
  capacity: number;
  maxQty: number;
  allowMultiStack: boolean;
}

export interface RebuildPocketResult {
  slots: RawBagSlot[];
  changed: boolean;
}

export interface BagPocketItemSummary {
  itemId: number;
  count: number;
  stackCount: number;
}

export interface BagPocketSlotPlan {
  usedSlots: number;
  fits: boolean;
  changedItemIds: Set<number>;
  targetTotals: Map<number, number>;
  slotCountsByItem: Map<number, number>;
  exceedsMaxQtyItemIds: Set<number>;
}

/**
 * Detects whether a single-stack pocket (`allowMultiStack === false`) already holds multiple
 * slots for the same item ID. Returns a clear read-only reason for the first duplicated item,
 * or `undefined` when every item occupies at most one slot (or multi-stacking is allowed).
 */
export function findSingleStackDuplicateReason(
  slots: readonly RawBagSlot[],
  allowMultiStack: boolean,
): string | undefined {
  if (allowMultiStack) return undefined;
  const counts = new Map<number, number>();
  for (const slot of slots) {
    if (slot.itemId <= 0 || slot.count <= 0) continue;
    counts.set(slot.itemId, (counts.get(slot.itemId) ?? 0) + 1);
  }
  for (const [itemId, stackCount] of counts.entries()) {
    if (stackCount > 1) {
      return `Item #${itemId} occupies ${stackCount} slots in a pocket that allows one stack per item.`;
    }
  }
  return undefined;
}

/**
 * Marks duplicated entries in a single-stack pocket as read-only and returns the corresponding
 * pocket-level `readOnlyReason` (since compacting writers cannot guarantee leaving duplicate slots
 * byte-identical when neighbours are deleted or re-packed).
 */
export function applySingleStackDuplicateGuards(
  items: SaveBagItemEntry[],
  allowMultiStack: boolean,
): { items: SaveBagItemEntry[]; pocketReadOnlyReason?: string } {
  if (allowMultiStack) return { items };
  let pocketReadOnlyReason: string | undefined;
  const guardedItems = items.map((entry) => {
    if (entry.stackCount <= 1) return entry;
    pocketReadOnlyReason ??= `Item #${entry.itemId} occupies ${entry.stackCount} slots in a pocket that allows one stack per item.`;
    return {
      ...entry,
      readOnlyReason: `Occupies ${entry.stackCount} slots in a pocket that allows one stack per item — read-only`,
    };
  });
  return pocketReadOnlyReason ? { items: guardedItems, pocketReadOnlyReason } : { items };
}

/**
 * Shared slot-accounting planner used by both `rebuildPocketSlots` (save writers) and the
 * Save Editor UI helpers so live slot counts, maximums, and export capacity checks always agree.
 */
export function planBagPocketSlots(
  existingItems: readonly BagPocketItemSummary[],
  requestedTotals: ReadonlyMap<number, number>,
  options: {
    pocketLabel?: string;
    capacity: number;
    maxQty: number;
    allowMultiStack: boolean;
  },
): BagPocketSlotPlan {
  const { pocketLabel = "Bag", capacity, maxQty, allowMultiStack } = options;
  const existingById = new Map<number, BagPocketItemSummary>();
  const slotCountsByItem = new Map<number, number>();
  let usedSlots = 0;
  // Items held in several slots of a pocket that allows one stack per item can never be changed.
  // Whether their neighbours may be is the pocket's call: writers that re-pack the pocket mark it
  // read-only as a whole, while Gen 6–7 edit single slots in place and leave it editable.
  const duplicatedItemIds = new Set<number>();

  for (const entry of existingItems) {
    existingById.set(entry.itemId, entry);
    slotCountsByItem.set(entry.itemId, entry.stackCount);
    usedSlots += entry.stackCount;
    if (!allowMultiStack && entry.stackCount > 1) {
      duplicatedItemIds.add(entry.itemId);
    }
  }

  const changedItemIds = new Set<number>();
  const targetTotals = new Map<number, number>();
  const exceedsMaxQtyItemIds = new Set<number>();

  for (const [itemId, rawRequested] of requestedTotals.entries()) {
    if (itemId <= 0) continue;
    if (!Number.isFinite(rawRequested)) {
      throw new SaveParseError(`Invalid item quantity for item #${itemId} in "${pocketLabel}".`);
    }
    const existing = existingById.get(itemId);
    const existingTotal = existing?.count ?? 0;
    const existingStacks = existing?.stackCount ?? 0;
    const requested = Math.max(0, Math.round(rawRequested));

    if (requested === existingTotal) continue;

    if (!allowMultiStack && requested > maxQty) {
      exceedsMaxQtyItemIds.add(itemId);
      changedItemIds.add(itemId);
      targetTotals.set(itemId, requested);
      slotCountsByItem.set(itemId, 1);
      usedSlots += 1 - existingStacks;
      continue;
    }

    const neededStacks =
      requested === 0 ? 0 : allowMultiStack ? Math.ceil(requested / maxQty) : 1;

    changedItemIds.add(itemId);
    targetTotals.set(itemId, requested);
    slotCountsByItem.set(itemId, neededStacks);
    usedSlots += neededStacks - existingStacks;
  }

  return {
    usedSlots,
    fits:
      usedSlots <= capacity &&
      exceedsMaxQtyItemIds.size === 0 &&
      ![...changedItemIds].some((itemId) => duplicatedItemIds.has(itemId)),
    changedItemIds,
    targetTotals,
    slotCountsByItem,
    exceedsMaxQtyItemIds,
  };
}

/**
 * Collapses raw bag pocket slots into one snapshot entry per distinct itemId,
 * preserving first-seen order and summing quantities across split stacks.
 */
export function aggregateBagItems(
  rawSlots: readonly RawBagSlotEntry[],
  slugMap: Readonly<Record<number, string>>,
): SaveBagItemEntry[] {
  const byId = new Map<number, SaveBagItemEntry>();
  const out: SaveBagItemEntry[] = [];
  for (const slot of rawSlots) {
    if (slot.itemId <= 0 || slot.count <= 0) continue;
    const existing = byId.get(slot.itemId);
    if (existing) {
      existing.count += slot.count;
      existing.stackCount += 1;
    } else {
      const entry: SaveBagItemEntry = {
        itemId: slot.itemId,
        slug: slugMap[slot.itemId] ?? null,
        count: slot.count,
        slotIndex: slot.slotIndex,
        stackCount: 1,
      };
      byId.set(slot.itemId, entry);
      out.push(entry);
    }
  }
  return out;
}

/**
 * Deduplicates bag edits for a single pocket into a map of itemId -> requested total
 * (last edit wins), ignoring out-of-range item IDs.
 */
export function collectRequestedBagTotals(
  edits: readonly BagItemSaveEdit[],
  maxItemId = 0xffff,
): Map<number, number> {
  const totals = new Map<number, number>();
  for (const edit of edits) {
    if (!Number.isInteger(edit.itemId) || edit.itemId <= 0 || edit.itemId > maxItemId) {
      throw new SaveParseError("Invalid bag item ID. Choose a listed item.");
    }
    totals.set(edit.itemId, edit.count);
  }
  return totals;
}

/**
 * Splits a target item total into per-slot quantities capped at `maxQty`.
 * Returns an empty array for total <= 0. When `allowMultiStack` is false, throws
 * `SaveParseError` if `target > maxQty` instead of silently clamping.
 */
export function splitBagItemQuantity(
  total: number,
  maxQty: number,
  allowMultiStack: boolean,
): number[] {
  const target = Math.max(0, Math.round(total));
  if (target === 0) return [];
  if (!allowMultiStack) {
    if (target > maxQty) {
      throw new SaveParseError(
        `Quantity ${target} exceeds single-stack maximum (${maxQty}).`,
      );
    }
    return [target];
  }
  const stacks: number[] = [];
  let remaining = target;
  while (remaining > 0) {
    const qty = Math.min(maxQty, remaining);
    stacks.push(qty);
    remaining -= qty;
  }
  return stacks;
}

/**
 * Rebuilds a bag pocket's raw slot array from requested per-item totals.
 *
 * - Items not edited, or whose requested total matches their current summed total, keep
 *   their exact existing slot entries untouched.
 * - Edited items whose total changed are split into stacks of up to `maxQty` (single stack
 *   when `allowMultiStack` is false). Existing slot positions are reused in order so the item's
 *   first stack stays where it was and unedited neighbours do not shift when stacks grow; excess
 *   slots are dropped (or all slots when total is 0) and overflow/new stacks are appended.
 * - Throws `SaveParseError` when a single-stack pocket already holds duplicate stacks, when a
 *   requested total exceeds `maxQty` in a single-stack pocket, or when the final slot count
 *   exceeds `capacity`.
 */
export function rebuildPocketSlots(
  currentSlots: readonly RawBagSlot[],
  requestedTotals: ReadonlyMap<number, number>,
  options: RebuildPocketOptions,
): RebuildPocketResult {
  const { pocketLabel, capacity, maxQty, allowMultiStack } = options;

  const existingById = new Map<number, BagPocketItemSummary>();
  for (const slot of currentSlots) {
    if (slot.itemId <= 0 || slot.count <= 0) {
      throw new SaveParseError(
        `Bag pocket "${pocketLabel}" contains an unrecognized slot (item #${slot.itemId}, qty ${slot.count}); refusing to modify pocket.`,
      );
    }
    const entry = existingById.get(slot.itemId);
    if (entry) {
      entry.count += slot.count;
      entry.stackCount += 1;
    } else {
      existingById.set(slot.itemId, { itemId: slot.itemId, count: slot.count, stackCount: 1 });
    }
  }

  const duplicateReason = findSingleStackDuplicateReason(currentSlots, allowMultiStack);
  if (duplicateReason) {
    throw new SaveParseError(`Cannot edit bag pocket "${pocketLabel}": ${duplicateReason}`);
  }
  for (const [itemId, requested] of requestedTotals.entries()) {
    if (!Number.isInteger(requested)) {
      throw new SaveParseError(`Invalid item quantity for item #${itemId} in "${pocketLabel}".`);
    }
  }

  const plan = planBagPocketSlots(Array.from(existingById.values()), requestedTotals, options);

  if (plan.exceedsMaxQtyItemIds.size > 0) {
    const firstItemId = plan.exceedsMaxQtyItemIds.values().next().value!;
    const requested = plan.targetTotals.get(firstItemId)!;
    throw new SaveParseError(
      `Cannot set item #${firstItemId} to ${requested} in "${pocketLabel}": maximum quantity is ${maxQty} per single stack.`,
    );
  }

  if (plan.changedItemIds.size === 0) {
    return { slots: currentSlots.map((s) => ({ ...s })), changed: false };
  }

  if (!plan.fits) {
    throw new SaveParseError(`Bag pocket "${pocketLabel}" is full (capacity ${capacity}).`);
  }

  const { changedItemIds, targetTotals } = plan;

  if (options.pocket) {
    for (const id of changedItemIds) {
      // Taking a stack out is always safe, including one this editor does not recognise.
      if (targetTotals.get(id) === 0) continue;
      validateBagItem(options.pocket.game, options.pocket.id, id, targetTotals.get(id)!);
    }
  }

  const stackQueues = new Map<number, number[]>();
  const stackCursors = new Map<number, number>();
  for (const itemId of changedItemIds) {
    stackQueues.set(itemId, splitBagItemQuantity(targetTotals.get(itemId)!, maxQty, allowMultiStack));
    stackCursors.set(itemId, 0);
  }

  const nextSlots: RawBagSlot[] = [];
  for (const slot of currentSlots) {
    if (slot.itemId <= 0 || slot.count <= 0) continue;
    if (!changedItemIds.has(slot.itemId)) {
      nextSlots.push({ itemId: slot.itemId, count: slot.count });
      continue;
    }
    const queue = stackQueues.get(slot.itemId)!;
    const cursor = stackCursors.get(slot.itemId)!;
    if (cursor < queue.length) {
      nextSlots.push({ itemId: slot.itemId, count: queue[cursor] });
      stackCursors.set(slot.itemId, cursor + 1);
    }
  }

  for (const itemId of changedItemIds) {
    const queue = stackQueues.get(itemId)!;
    const cursor = stackCursors.get(itemId)!;
    for (let i = cursor; i < queue.length; i += 1) {
      nextSlots.push({ itemId, count: queue[i] });
    }
  }

  return { slots: nextSlots, changed: true };
}

function buildDraftRequestedMap(
  pocket: Pick<SaveBagPocket, "items">,
  draftCounts: Readonly<Record<number, number>>,
  override?: { itemId: number; count: number },
): Map<number, number> {
  const requested = new Map<number, number>();
  for (const entry of pocket.items) {
    requested.set(entry.itemId, draftCounts[entry.itemId] ?? 0);
  }
  for (const [idStr, qty] of Object.entries(draftCounts)) {
    const id = Number(idStr);
    if (Number.isInteger(id) && id > 0) {
      requested.set(id, qty);
    }
  }
  if (override) {
    requested.set(override.itemId, override.count);
  }
  return requested;
}

/**
 * Physical bag slots an item will occupy given its draft total.
 * Delegates to `planBagPocketSlots` so unedited items preserve their exact original `stackCount`.
 */
export function countBagItemSlots(
  pocket: Pick<SaveBagPocket, "maxQty" | "allowMultiStack" | "items">,
  itemId: number,
  draftCount: number,
): number {
  const plan = planBagPocketSlots(pocket.items, new Map([[itemId, draftCount]]), {
    capacity: Number.POSITIVE_INFINITY,
    maxQty: pocket.maxQty,
    allowMultiStack: pocket.allowMultiStack,
  });
  return plan.slotCountsByItem.get(itemId) ?? 0;
}

/**
 * Total physical slots currently used in a pocket across all draft item counts.
 */
export function countPocketSlotsUsed(
  pocket: Pick<SaveBagPocket, "maxQty" | "allowMultiStack" | "items">,
  draftCounts: Readonly<Record<number, number>>,
  excludeItemId?: number,
): number {
  const requested = buildDraftRequestedMap(
    pocket,
    draftCounts,
    excludeItemId !== undefined ? { itemId: excludeItemId, count: 0 } : undefined,
  );
  return planBagPocketSlots(pocket.items, requested, {
    capacity: Number.POSITIVE_INFINITY,
    maxQty: pocket.maxQty,
    allowMultiStack: pocket.allowMultiStack,
  }).usedSlots;
}

/**
 * Whether the full set of draft counts fits `pocket.capacity` under `rebuildPocketSlots`.
 */
export function canPocketFitBagDraft(
  pocket: Pick<SaveBagPocket, "capacity" | "maxQty" | "allowMultiStack" | "items">,
  draftCounts: Readonly<Record<number, number>>,
): boolean {
  return planBagPocketSlots(pocket.items, buildDraftRequestedMap(pocket, draftCounts), {
    capacity: pocket.capacity,
    maxQty: pocket.maxQty,
    allowMultiStack: pocket.allowMultiStack,
  }).fits;
}

/**
 * Hard maximum editable total for `itemId` in `pocket` given the current draft counts
 * of all other items in the pocket:
 * - Multi-stack pockets: `(capacity - otherSlotsUsed) * maxQty`
 * - Single-stack pockets: `maxQty` if at least 1 slot is available, else `0`
 *
 * When returning `itemId` to its unedited original total would re-expand it to more slots than
 * fit (e.g. an uncompacted 40 + 30 split across 2 slots when only 1 slot remains) and the draft
 * is currently at or below that original total, caps the maximum below `original.count` so the
 * UI maximum cannot admit a total `rebuildPocketSlots` will reject.
 */
export function getMaxEditableBagItemTotal(
  pocket: Pick<SaveBagPocket, "itemGame" | "capacity" | "maxQty" | "allowMultiStack" | "items">,
  draftCounts: Readonly<Record<number, number>>,
  itemId: number,
): number {
  const otherUsed = countPocketSlotsUsed(pocket, draftCounts, itemId);
  const availableSlots = Math.max(0, pocket.capacity - otherUsed);
  if (availableSlots === 0) return 0;
  const rawMax = Math.min(
    pocket.allowMultiStack ? availableSlots * pocket.maxQty : pocket.maxQty,
    itemQuantityLimit(pocket.itemGame, itemId),
  );

  const original = pocket.items.find((entry) => entry.itemId === itemId);
  if (original && original.count <= rawMax) {
    const originalFits = planBagPocketSlots(
      pocket.items,
      buildDraftRequestedMap(pocket, draftCounts, { itemId, count: original.count }),
      {
        capacity: pocket.capacity,
        maxQty: pocket.maxQty,
        allowMultiStack: pocket.allowMultiStack,
      },
    ).fits;
    if (!originalFits) {
      const currentQty = Math.max(0, Math.round(draftCounts[itemId] ?? 0));
      if (currentQty <= original.count) {
        return Math.max(0, original.count - 1);
      }
    }
  }
  return rawMax;
}

/**
 * Clamps a proposed quantity for `itemId` so the resulting whole-pocket draft is guaranteed to
 * fit `rebuildPocketSlots` (never admitting an unedited multi-stack spike that overflows capacity).
 */
export function clampEditableBagItemTotal(
  pocket: Pick<SaveBagPocket, "itemGame" | "capacity" | "maxQty" | "allowMultiStack" | "items">,
  draftCounts: Readonly<Record<number, number>>,
  itemId: number,
  rawNext: number,
  minVal = 0,
): number {
  const prevQty = Math.max(0, Math.round(draftCounts[itemId] ?? 0));
  const maxTotal = getMaxEditableBagItemTotal(pocket, draftCounts, itemId);
  const fits = (candidate: number): boolean =>
    planBagPocketSlots(
      pocket.items,
      buildDraftRequestedMap(pocket, draftCounts, { itemId, count: candidate }),
      {
        capacity: pocket.capacity,
        maxQty: pocket.maxQty,
        allowMultiStack: pocket.allowMultiStack,
      },
    ).fits;

  const safeTarget = Number.isFinite(rawNext) ? Math.floor(rawNext) : minVal;
  if (maxTotal < minVal) {
    return fits(prevQty) ? prevQty : minVal;
  }
  const clamped = Math.max(minVal, Math.min(maxTotal, safeTarget));
  if (fits(clamped)) return clamped;

  const stepDir = clamped < prevQty ? -1 : 1;
  for (const candidate of [clamped + stepDir, clamped - stepDir]) {
    if (candidate >= minVal && candidate <= maxTotal && fits(candidate)) {
      return candidate;
    }
  }
  return fits(prevQty) ? prevQty : minVal;
}
