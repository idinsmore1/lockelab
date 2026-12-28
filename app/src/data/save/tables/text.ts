export const NATURE_INDEX_TO_SLUG: readonly string[] =
  "hardy|lonely|brave|adamant|naughty|bold|docile|relaxed|impish|lax|timid|hasty|serious|jolly|naive|modest|mild|quiet|bashful|rash|calm|gentle|sassy|careful|quirky".split(
    "|",
  );

const GEN3_EXTRA: Readonly<Record<number, string>> = {
  0x00: " ", 0x1b: "é", 0xab: "!", 0xac: "?", 0xad: ".", 0xae: "-", 0xb0: "…",
  0xb1: "“", 0xb2: "”", 0xb3: "‘", 0xb4: "'", 0xb5: "♂", 0xb6: "♀", 0xb8: ",", 0xba: "/",
};

export function decodeGen3String(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const c = bytes[i];
    if (c === 0xff) break;
    if (c >= 0xa1 && c <= 0xaa) out += String.fromCharCode(48 + c - 0xa1);
    else if (c >= 0xbb && c <= 0xd4) out += String.fromCharCode(65 + c - 0xbb);
    else if (c >= 0xd5 && c <= 0xee) out += String.fromCharCode(97 + c - 0xd5);
    else out += GEN3_EXTRA[c] ?? "";
  }
  return out.trim();
}

/**
 * Generation 4 international (half-width Western) character table.
 *
 * Verified against PKHeX `StringConverter4Util.TableINT` (0x0121..0x01E9) and
 * `pret/pokeplatinum` `tools/msgenc/charmap.txt` (which confirms the half-width
 * glyphs PKHeX replaces with circled-number placeholders to avoid colliding with
 * full-width Japanese entries: 0x0176 ×, 0x0196 ÷, 0x01AF …, 0x01C6–0x01CA
 * ♠♣♥♦★, 0x01D1 ♪).
 */
const GEN4_WESTERN_RANGES: readonly (readonly [startCode: number, chars: string])[] = [
  [0x0121, "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"],
  [0x015f, "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿŒœŞşªº"],
  [0x01a8, "$¡¿!?,.…･/‘'“”„«»()♂♀+-*#=&~:;♠♣♥♦★"],
  [0x01d0, "@♪%"],
  [0x01de, " "],
  [0x01e8, "°_"],
];

/** Input-only Unicode aliases accepted when encoding Gen 4 strings. */
const GEN4_ENCODE_ALIASES: Readonly<Record<string, number>> = {
  "’": 0x01b3, // PKHeX StringConverter4Util.ConvertChar2ValueG4: ’ -> ' (e.g. "Farfetch’d")
  "·": 0x01b0, // Latin-1 middle dot (pokeplatinum charmap 01B0) -> half-width middle dot (PKHeX 0x01B0 ･)
};

export const GEN4_CODE_TO_CHAR: ReadonlyMap<number, string> = (() => {
  const map = new Map<number, string>();
  for (const [start, chars] of GEN4_WESTERN_RANGES) {
    let code = start;
    for (const ch of chars) {
      map.set(code, ch);
      code += 1;
    }
  }
  return map;
})();

export const GEN4_CHAR_TO_CODE: ReadonlyMap<string, number> = (() => {
  const map = new Map<string, number>();
  for (const [code, ch] of GEN4_CODE_TO_CHAR) {
    map.set(ch, code);
  }
  for (const [alias, code] of Object.entries(GEN4_ENCODE_ALIASES)) {
    map.set(alias, code);
  }
  return map;
})();

export function decodeGen4String(view: DataView, byteOffset: number, maxChars: number): string {
  let out = "";
  for (let i = 0; i < maxChars; i += 1) {
    const off = byteOffset + i * 2;
    if (off + 2 > view.byteLength) break;
    const c = view.getUint16(off, true);
    if (c === 0xffff || c === 0x0000) break;
    const ch = GEN4_CODE_TO_CHAR.get(c);
    if (ch !== undefined) out += ch;
  }
  return out.trim();
}

/**
 * Legacy pre-fix Gen 4 punctuation table (0x01AB..0x01C3, with `\0` dropped).
 * Kept ONLY to recognise Gen 4 trainer/nickname strings stored by older app
 * versions before `decodeGen4String` was fixed; never used to decode or encode saves.
 */
const LEGACY_GEN4_PUNCT = "!?,.\u2026\0/\u2018'\u201c\u201d'()\u2642\u2640+-*#=&~:;";

/**
 * Returns true iff `stored` matches what the legacy pre-fix Gen 4 decoder
 * would have produced for the codes that now decode to `current` (trimmed,
 * case-insensitive). Returns false if any character of `current` (NFC) has no
 * Gen 4 code.
 *
 * Identical strings: ASCII/unshifted pairs (e.g. `"Dawn"`, `"Dawn"`) return
 * true because the old decoder produced the same output, whereas shifted or
 * accented pairs (e.g. `"Élea"`, `"Élea"`) return false because the old
 * decoder dropped or shifted those codes. Callers testing equality must still
 * check direct equality first.
 */
export function isLegacyGen4Decoding(stored: string, current: string): boolean {
  let legacy = "";
  for (const ch of current.normalize("NFC")) {
    const c = GEN4_CHAR_TO_CODE.get(ch);
    if (c === undefined) return false;
    if (c >= 0x0121 && c <= 0x012a) legacy += String.fromCharCode(48 + c - 0x0121);
    else if (c >= 0x012b && c <= 0x0144) legacy += String.fromCharCode(65 + c - 0x012b);
    else if (c >= 0x0145 && c <= 0x015e) legacy += String.fromCharCode(97 + c - 0x0145);
    else if (c >= 0x01ab && c <= 0x01c3) {
      const legacyCh = LEGACY_GEN4_PUNCT[c - 0x01ab];
      if (legacyCh !== "\0") legacy += legacyCh;
    } else if (c === 0x01c6) legacy += "é";
    else if (c === 0x01de) legacy += " ";
  }
  return legacy.trim().toLowerCase() === stored.normalize("NFC").trim().toLowerCase();
}

const GEN12_EXTRA: Readonly<Record<number, string>> = {
  0x5d: "TRAINER", 0x70: "Po", 0x71: "Ke", 0x72: "“", 0x73: "”", 0x75: "…", 0x7f: " ",
  0x9a: "(", 0x9b: ")", 0x9c: ":", 0x9d: ";", 0x9e: "[", 0x9f: "]", 0xba: "é",
  0xbb: "'d", 0xbc: "'l", 0xbd: "'s", 0xbe: "'t", 0xbf: "'v",
  0xc0: "Ä", 0xc1: "Ö", 0xc2: "Ü", 0xc3: "ä", 0xc4: "ö", 0xc5: "ü",
  0xdf: "'", 0xe0: "'", 0xe1: "Pk", 0xe2: "Mn", 0xe3: "-", 0xe6: "?", 0xe7: "!",
  0xe8: ".", 0xe9: "&", 0xea: "é", 0xef: "♂", 0xf0: "¥", 0xf1: "×", 0xf2: ".",
  0xf3: "/", 0xf4: ",", 0xf5: "♀",
};

export function decodeGen12String(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const c = bytes[i];
    if (c === 0x50 || c === 0x00) break;
    if (c >= 0x80 && c <= 0x99) out += String.fromCharCode(65 + c - 0x80);
    else if (c >= 0xa0 && c <= 0xb9) out += String.fromCharCode(97 + c - 0xa0);
    else if (c >= 0xf6) out += String.fromCharCode(48 + c - 0xf6);
    else out += GEN12_EXTRA[c] ?? "";
  }
  return out.trim();
}

export function decodeGen5String(view: DataView, byteOffset: number, maxChars: number): string {
  let out = "";
  for (let i = 0; i < maxChars; i += 1) {
    const off = byteOffset + i * 2;
    if (off + 2 > view.byteLength) break;
    const c = view.getUint16(off, true);
    if (c === 0xffff || c === 0x0000) break;
    if (c === 0x246d || c === 0xe08e) out += "♂";
    else if (c === 0x246e || c === 0xe08f) out += "♀";
    else if (c >= 0x0020 && c <= 0xd7ff) out += String.fromCharCode(c);
  }
  return out.trim();
}

export function expForLevel(level: number, growthRate: string): number {
  const n = Math.max(1, Math.min(100, Math.floor(level)));
  if (n <= 1) return 0;
  const n3 = n * n * n;
  switch (growthRate) {
    case "fast": return Math.floor((4 * n3) / 5);
    case "slow": return Math.floor((5 * n3) / 4);
    case "medium slow": // English growth rate used by generated game bundles
    case "medium-slow": return Math.max(0, Math.floor((6 / 5) * n3 - 15 * n * n + 100 * n - 140));
    case "slow-then-very-fast":
    case "erratic":
      if (n < 50) return Math.floor((n3 * (100 - n)) / 50);
      if (n < 68) return Math.floor((n3 * (150 - n)) / 100);
      if (n < 98) return Math.floor((n3 * Math.floor((1911 - 10 * n) / 3)) / 500);
      return Math.floor((n3 * (160 - n)) / 100);
    case "fast-then-very-slow":
    case "fluctuating":
      if (n < 15) return Math.floor((n3 * (Math.floor((n + 1) / 3) + 24)) / 50);
      if (n < 36) return Math.floor((n3 * (n + 14)) / 50);
      return Math.floor((n3 * (Math.floor(n / 2) + 32)) / 50);
    default: return n3;
  }
}

/**
 * Experience total for edging a Pokémon to `level`: 1 EXP short of `level + 1`
 * when `level < 100`, or the level 100 threshold when `level >= 100`.
 */
export function edgeExpForLevel(level: number, growthRate: string): number {
  const n = Math.max(1, Math.min(100, Math.floor(level)));
  if (n >= 100) return expForLevel(100, growthRate);
  return Math.max(0, expForLevel(n + 1, growthRate) - 1);
}

export function levelFromExp(exp: number, growthRate = "medium"): number {
  if (!Number.isFinite(exp) || exp <= 0) return 1;
  let low = 1;
  let high = 100;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (expForLevel(mid, growthRate) <= exp) low = mid;
    else high = mid - 1;
  }
  return low;
}

// Party records carry an explicit level. Box records only carry accumulated EXP.
export function savedPokemonLevel(
  mon: { level: number | null; exp: number },
  species?: { growth_rate: string } | null,
): number {
  return mon.level ?? levelFromExp(mon.exp, species?.growth_rate);
}
