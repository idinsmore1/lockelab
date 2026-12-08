/**
 * Character set decoders, nature index table, and EXP-to-level math for Gen 1–9 saves.
 */

export const NATURE_INDEX_TO_SLUG: readonly string[] = [
  "hardy",
  "lonely",
  "brave",
  "adamant",
  "naughty",
  "bold",
  "docile",
  "relaxed",
  "impish",
  "lax",
  "timid",
  "hasty",
  "serious",
  "jolly",
  "naive",
  "modest",
  "mild",
  "quiet",
  "bashful",
  "rash",
  "calm",
  "gentle",
  "sassy",
  "careful",
  "quirky",
];

const GEN3_CHAR_MAP: Readonly<Record<number, string>> = {
  0x00: " ",
  0xa1: "0",
  0xa2: "1",
  0xa3: "2",
  0xa4: "3",
  0xa5: "4",
  0xa6: "5",
  0xa7: "6",
  0xa8: "7",
  0xa9: "8",
  0xaa: "9",
  0xab: "!",
  0xac: "?",
  0xad: ".",
  0xae: "-",
  0xb0: "…",
  0xb1: "“",
  0xb2: "”",
  0xb3: "‘",
  0xb4: "'",
  0xb5: "♂",
  0xb6: "♀",
  0xb8: ",",
  0xba: "/",
  0xbb: "A",
  0xbc: "B",
  0xbd: "C",
  0xbe: "D",
  0xbf: "E",
  0xc0: "F",
  0xc1: "G",
  0xc2: "H",
  0xc3: "I",
  0xc4: "J",
  0xc5: "K",
  0xc6: "L",
  0xc7: "M",
  0xc8: "N",
  0xc9: "O",
  0xca: "P",
  0xcb: "Q",
  0xcc: "R",
  0xcd: "S",
  0xce: "T",
  0xcf: "U",
  0xd0: "V",
  0xd1: "W",
  0xd2: "X",
  0xd3: "Y",
  0xd4: "Z",
  0xd5: "a",
  0xd6: "b",
  0xd7: "c",
  0xd8: "d",
  0xd9: "e",
  0xda: "f",
  0xdb: "g",
  0xdc: "h",
  0xdd: "i",
  0xde: "j",
  0xdf: "k",
  0xe0: "l",
  0xe1: "m",
  0xe2: "n",
  0xe3: "o",
  0xe4: "p",
  0xe5: "q",
  0xe6: "r",
  0xe7: "s",
  0xe8: "t",
  0xe9: "u",
  0xea: "v",
  0xeb: "w",
  0xec: "x",
  0xed: "y",
  0xee: "z",
  0x1b: "é",
};

/**
 * Decode a Gen 3 international string (terminated by 0xFF).
 */
export function decodeGen3String(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes[i];
    if (code === 0xff) break;
    out += GEN3_CHAR_MAP[code] ?? "";
  }
  return out.trim();
}

const GEN4_PUNCTUATION: Readonly<Record<number, string>> = {
  0x01ab: "!",
  0x01ac: "?",
  0x01ad: ",",
  0x01ae: ".",
  0x01af: "…",
  0x01b1: "/",
  0x01b2: "‘",
  0x01b3: "'",
  0x01b4: "“",
  0x01b5: "”",
  0x01b6: "'",
  0x01b7: "(",
  0x01b8: ")",
  0x01b9: "♂",
  0x01ba: "♀",
  0x01bb: "+",
  0x01bc: "-",
  0x01bd: "*",
  0x01be: "#",
  0x01bf: "=",
  0x01c0: "&",
  0x01c1: "~",
  0x01c2: ":",
  0x01c3: ";",
  0x01de: " ",
};

/**
 * Decode a Gen 4 16-bit little-endian proprietary string (terminated by 0xFFFF or 0x0000).
 */
export function decodeGen4String(view: DataView, byteOffset: number, maxChars: number): string {
  let out = "";
  for (let i = 0; i < maxChars; i += 1) {
    const offset = byteOffset + i * 2;
    if (offset + 2 > view.byteLength) break;
    const code = view.getUint16(offset, true);
    if (code === 0xffff || code === 0x0000) break;

    if (code >= 0x0121 && code <= 0x012a) {
      out += String.fromCharCode(48 + (code - 0x0121)); // 0-9
    } else if (code >= 0x012b && code <= 0x0144) {
      out += String.fromCharCode(65 + (code - 0x012b)); // A-Z
    } else if (code >= 0x0145 && code <= 0x015e) {
      out += String.fromCharCode(97 + (code - 0x0145)); // a-z
    } else if (code === 0x01c6) {
      out += "é";
    } else if (GEN4_PUNCTUATION[code] !== undefined) {
      out += GEN4_PUNCTUATION[code];
    }
  }
  return out.trim();
}

const GEN12_CHAR_MAP_EN: Readonly<Record<number, string>> = {
  0x5d: "TRAINER",
  0x70: "Po",
  0x71: "Ke",
  0x72: "“",
  0x73: "”",
  0x75: "…",
  0x7f: " ",
  0x80: "A", 0x81: "B", 0x82: "C", 0x83: "D", 0x84: "E", 0x85: "F", 0x86: "G", 0x87: "H",
  0x88: "I", 0x89: "J", 0x8a: "K", 0x8b: "L", 0x8c: "M", 0x8d: "N", 0x8e: "O", 0x8f: "P",
  0x90: "Q", 0x91: "R", 0x92: "S", 0x93: "T", 0x94: "U", 0x95: "V", 0x96: "W", 0x97: "X",
  0x98: "Y", 0x99: "Z", 0x9a: "(", 0x9b: ")", 0x9c: ":", 0x9d: ";", 0x9e: "[", 0x9f: "]",
  0xa0: "a", 0xa1: "b", 0xa2: "c", 0xa3: "d", 0xa4: "e", 0xa5: "f", 0xa6: "g", 0xa7: "h",
  0xa8: "i", 0xa9: "j", 0xaa: "k", 0xab: "l", 0xac: "m", 0xad: "n", 0xae: "o", 0xaf: "p",
  0xb0: "q", 0xb1: "r", 0xb2: "s", 0xb3: "t", 0xb4: "u", 0xb5: "v", 0xb6: "w", 0xb7: "x",
  0xb8: "y", 0xb9: "z", 0xba: "é", 0xbb: "'d", 0xbc: "'l", 0xbd: "'s", 0xbe: "'t", 0xbf: "'v",
  0xc0: "Ä", 0xc1: "Ö", 0xc2: "Ü", 0xc3: "ä", 0xc4: "ö", 0xc5: "ü",
  0xdf: "'",
  0xe0: "'", 0xe1: "Pk", 0xe2: "Mn", 0xe3: "-", 0xe6: "?", 0xe7: "!", 0xe8: ".", 0xe9: "&",
  0xea: "é", 0xef: "♂",
  0xf0: "¥", 0xf1: "×", 0xf2: ".", 0xf3: "/", 0xf4: ",", 0xf5: "♀",
  0xf6: "0", 0xf7: "1", 0xf8: "2", 0xf9: "3", 0xfa: "4", 0xfb: "5", 0xfc: "6", 0xfd: "7",
  0xfe: "8", 0xff: "9",
};

/**
 * Decode a Gen 1–2 international Game Boy string (terminated by 0x50 or 0x00).
 */
export function decodeGen12String(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes[i];
    if (code === 0x50 || code === 0x00) break;
    out += GEN12_CHAR_MAP_EN[code] ?? "";
  }
  return out.trim();
}

/**
 * Decode a Gen 5–9 UTF-16LE string (terminated by 0xFFFF or 0x0000).
 */
export function decodeGen5String(view: DataView, byteOffset: number, maxChars: number): string {
  let out = "";
  for (let i = 0; i < maxChars; i += 1) {
    const offset = byteOffset + i * 2;
    if (offset + 2 > view.byteLength) break;
    const code = view.getUint16(offset, true);
    if (code === 0xffff || code === 0x0000) break;
    // Gen 5–9 private-use codepoints for gender symbols
    if (code === 0x246d || code === 0xe08e) {
      out += "♂";
    } else if (code === 0x246e || code === 0xe08f) {
      out += "♀";
    } else if (code >= 0x0020 && code <= 0xd7ff) {
      out += String.fromCharCode(code);
    }
  }
  return out.trim();
}

function expForLevel(level: number, growthRate: string): number {
  const n = Math.max(1, Math.min(100, Math.floor(level)));
  if (n <= 1) return 0;
  const n3 = n * n * n;

  switch (growthRate) {
    case "fast":
      return Math.floor((4 * n3) / 5);
    case "slow":
      return Math.floor((5 * n3) / 4);
    case "medium-slow":
      return Math.max(0, Math.floor((6 / 5) * n3 - 15 * n * n + 100 * n - 140));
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
    case "medium":
    default:
      return n3;
  }
}

/**
 * Derive a Pokémon's level (1–100) from its total EXP and PokeAPI growth rate.
 * Used for PC-boxed Pokémon in Gen 3–5 saves (whose stored struct omits level).
 */
export function levelFromExp(exp: number, growthRate: string = "medium"): number {
  if (!Number.isFinite(exp) || exp <= 0) return 1;
  let low = 1;
  let high = 100;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (expForLevel(mid, growthRate) <= exp) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}
