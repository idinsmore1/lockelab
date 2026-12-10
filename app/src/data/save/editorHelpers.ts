import type { BaseStats, GameBundle, StatSpread } from "../../types/bundle";
import { unpackGen12Dv16 } from "./crypto";
import type { SaveWriteContext } from "./editorTypes";
import {
  ABILITY_ID_TO_SLUG,
  GEN1_SPECIES_TO_NATIONAL_ID,
  GEN2_ITEM_ID_TO_SLUG,
  GEN3_ITEM_ID_TO_SLUG,
  GEN3_SPECIES_TO_NATIONAL_ID,
  GEN4_ITEM_ID_TO_SLUG,
  GEN5_ITEM_ID_TO_SLUG,
  GEN6_PLUS_ITEM_ID_TO_SLUG,
  MOVE_ID_TO_SLUG,
  unpackSlugTable,
} from "./tables/idTables";
import { NATURE_INDEX_TO_SLUG, expForLevel } from "./tables/text";
import type { SupportedSaveGeneration } from "./types";

export { expForLevel };

export const GEN1_ITEM_ID_TO_SLUG: Readonly<Record<number, string>> = {
  ...unpackSlugTable(
    "1|masterD|ultraD|greatD|pokeD|town-map|bicycle|1:safariD|pokedex|moonE|antidote|burn-heal|ice-heal|awakening|paralyze-heal|full-restore|max-potion|hyper-potion|super-potion|potion|9:escape-rope|repel|old-amber|fireE|thunderE|waterE|hp-up|protein|iron|carbos|calcium|rareB|domeX|helixX|secret-key|1:bike-voucher|x-accuracy|leafE|card-key|nugget|pp-up|poke-doll|full-heal|revive|max-revive|guard-spec|super-repel|max-repel|dire-hit|1:fresh-water|soda-pop|lemonade|ss-ticket|gold-teeth|x-attack|x-defense|x-speed|x-special|coin-case|oaks-parcel|itemfinder|silph-scope|poke-flute|lift-key|exp-all|old-rod|good-rod|super-rod|pp-up|ether|max-ether|elixir|max-elixir",
  ),
  ...Object.fromEntries([
    ...Array.from({ length: 5 }, (_, i) => [0xc4 + i, `hm0${i + 1}`]),
    ...Array.from({ length: 50 }, (_, i) => [0xc9 + i, `tm${String(i + 1).padStart(2, "0")}`]),
  ]),
};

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

export const NATIONAL_ID_TO_GEN1_SPECIES: Readonly<Record<number, number>> = invertNumMap(
  GEN1_SPECIES_TO_NATIONAL_ID,
);

export const NATIONAL_ID_TO_GEN3_SPECIES: Readonly<Record<number, number>> = invertNumMap(
  GEN3_SPECIES_TO_NATIONAL_ID,
);

export const SLUG_TO_MOVE_ID: Readonly<Record<string, number>> = invertSlugMap(MOVE_ID_TO_SLUG);
export const SLUG_TO_ABILITY_ID: Readonly<Record<string, number>> = invertSlugMap(ABILITY_ID_TO_SLUG);
export const SLUG_TO_NATURE_INDEX: Readonly<Record<string, number>> = Object.fromEntries(
  NATURE_INDEX_TO_SLUG.map((slug, idx) => [slug, idx]),
);

const GEN67_MERGED_ITEMS: Readonly<Record<number, string>> = {
  ...GEN5_ITEM_ID_TO_SLUG,
  ...GEN6_PLUS_ITEM_ID_TO_SLUG,
};

const SLUG_TO_ITEM_BY_GEN: Record<number, Readonly<Record<string, number>>> = {};

export function getItemIdToSlugMap(gen: SupportedSaveGeneration): Readonly<Record<number, string>> {
  if (gen === 1) return GEN1_ITEM_ID_TO_SLUG;
  if (gen === 2) return GEN2_ITEM_ID_TO_SLUG;
  if (gen === 3) return GEN3_ITEM_ID_TO_SLUG;
  if (gen === 4) return GEN4_ITEM_ID_TO_SLUG;
  if (gen === 5) return GEN5_ITEM_ID_TO_SLUG;
  return GEN67_MERGED_ITEMS;
}

export function getSlugToItemIdMap(gen: SupportedSaveGeneration): Readonly<Record<string, number>> {
  const key = gen <= 5 ? gen : 6;
  if (!SLUG_TO_ITEM_BY_GEN[key]) {
    SLUG_TO_ITEM_BY_GEN[key] = invertSlugMap(getItemIdToSlugMap(gen));
  }
  return SLUG_TO_ITEM_BY_GEN[key];
}

export function splitEmulatorFooter(raw: Uint8Array): { payload: Uint8Array; footer: Uint8Array } {
  let payloadLen = raw.length;
  if (raw.length >= 0x80000 + 122) {
    const tail = new TextDecoder("ascii").decode(raw.subarray(raw.length - 16));
    if (tail === "|-DESMUME SAVE-|") payloadLen = 0x80000;
  } else if (raw.length === 0x20010) {
    payloadLen = 0x20000;
  } else if (raw.length === 0x802c || raw.length === 0x8030) {
    payloadLen = 0x8000;
  } else if (raw.length === 0x1002c || raw.length === 0x10030) {
    payloadLen = 0x10000;
  }
  return {
    payload: raw.slice(0, payloadLen),
    footer: raw.slice(payloadLen),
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

const GEN4_PUNCT_STR = "!?,.\u2026\0/\u2018'\u201c\u201d'()\u2642\u2640+-*#=&~:;" ;

export function encodeGen4String(view: DataView, byteOffset: number, str: string, maxChars: number): void {
  const limit = Math.max(0, maxChars - 1);
  const trimmed = str.slice(0, limit);
  for (let i = 0; i < maxChars; i += 1) {
    if (i < trimmed.length) {
      const ch = trimmed[i];
      const c = ch.charCodeAt(0);
      let word = 0x01de;
      if (c >= 48 && c <= 57) word = 0x0121 + (c - 48);
      else if (c >= 65 && c <= 90) word = 0x012b + (c - 65);
      else if (c >= 97 && c <= 122) word = 0x0145 + (c - 97);
      else if (ch === "é") word = 0x01c6;
      else if (ch === " ") word = 0x01de;
      else {
        const pIdx = GEN4_PUNCT_STR.indexOf(ch);
        if (pIdx >= 0 && GEN4_PUNCT_STR[pIdx] !== "\0") word = 0x01ab + pIdx;
      }
      view.setUint16(byteOffset + i * 2, word, true);
    } else {
      view.setUint16(byteOffset + i * 2, 0xffff, true);
    }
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
  parsedGeneration: SupportedSaveGeneration,
  ctx?: SaveWriteContext,
): string | null {
  if (parsedGeneration >= 8) {
    return `Generation ${parsedGeneration} saves are currently read-only in the Save Editor (write support covers Generations 1–7).`;
  }
  if (ctx?.activeGameId && KNOWN_CUSTOM_SAVE_LAYOUT_HACKS.has(ctx.activeGameId)) {
    return `ROM Hack Save Guard: ${ctx.activeGameId} uses a custom expanded GBA save layout (CFRU / pokeemerald-expansion). Editing is locked to read-only so your save cannot be corrupted.`;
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

export function buildSaveWriteContext(bundle: GameBundle): SaveWriteContext {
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
  for (const [slug, move] of Object.entries(bundle.moves)) {
    const id = SLUG_TO_MOVE_ID[slug];
    if (id !== undefined) movePpById[id] = move.pp;
  }
  return {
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
}
