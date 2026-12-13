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

const GEN4_PUNCT = "!?,.\u2026\0/\u2018'\u201c\u201d'()\u2642\u2640+-*#=&~:;" ;

export function decodeGen4String(view: DataView, byteOffset: number, maxChars: number): string {
  let out = "";
  for (let i = 0; i < maxChars; i += 1) {
    const off = byteOffset + i * 2;
    if (off + 2 > view.byteLength) break;
    const c = view.getUint16(off, true);
    if (c === 0xffff || c === 0x0000) break;
    if (c >= 0x0121 && c <= 0x012a) out += String.fromCharCode(48 + c - 0x0121);
    else if (c >= 0x012b && c <= 0x0144) out += String.fromCharCode(65 + c - 0x012b);
    else if (c >= 0x0145 && c <= 0x015e) out += String.fromCharCode(97 + c - 0x0145);
    else if (c >= 0x01ab && c <= 0x01c3) {
      const ch = GEN4_PUNCT[c - 0x01ab];
      if (ch !== "\0") out += ch;
    } else if (c === 0x01c6) out += "é";
    else if (c === 0x01de) out += " ";
  }
  return out.trim();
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
