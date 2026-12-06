import type { GameCatalogEntry } from "../types/bundle";

const ROMAN_NUMERALS: Record<number, string> = {
  1: "I",
  2: "II",
  3: "III",
  4: "IV",
  5: "V",
  6: "VI",
  7: "VII",
  8: "VIII",
  9: "IX",
};

/**
 * Canonical release order for mainline games so each generation tab lists
 * paired versions and third versions/remakes in a familiar sequence.
 */
const MAINLINE_GAME_ORDER: Record<string, number> = {
  // Gen 1
  red: 101,
  blue: 102,
  yellow: 103,
  // Gen 2
  gold: 201,
  silver: 202,
  crystal: 203,
  // Gen 3
  ruby: 301,
  sapphire: 302,
  emerald: 303,
  firered: 304,
  leafgreen: 305,
  // Gen 4
  diamond: 401,
  pearl: 402,
  platinum: 403,
  heartgold: 404,
  soulsilver: 405,
  // Gen 5
  black: 501,
  white: 502,
  "black-2": 503,
  "white-2": 504,
  // Gen 6
  x: 601,
  y: 602,
  "omega-ruby": 603,
  "alpha-sapphire": 604,
  // Gen 7
  sun: 701,
  moon: 702,
  "ultra-sun": 703,
  "ultra-moon": 704,
  // Gen 8
  sword: 801,
  shield: 802,
  "brilliant-diamond": 803,
  "shining-pearl": 804,
  // Gen 9
  scarlet: 901,
  violet: 902,
};

export interface GenerationGroup {
  generation: number;
  roman: string;
  label: string;
  games: GameCatalogEntry[];
}

export function formatGenerationTabLabel(generation: number): string {
  return `Gen ${ROMAN_NUMERALS[generation] ?? String(generation)}`;
}

export function compareCatalogGames(a: GameCatalogEntry, b: GameCatalogEntry): number {
  const aIsHack = a.extends !== null;
  const bIsHack = b.extends !== null;
  if (aIsHack !== bIsHack) {
    return aIsHack ? 1 : -1;
  }

  const orderA = MAINLINE_GAME_ORDER[a.id];
  const orderB = MAINLINE_GAME_ORDER[b.id];
  if (orderA !== undefined && orderB !== undefined) {
    return orderA - orderB;
  }
  if (orderA !== undefined) return -1;
  if (orderB !== undefined) return 1;

  return a.name.localeCompare(b.name);
}

/**
 * Group catalog entries by generation (ascending) with mainline games in
 * canonical release order followed by any ROM hacks for that generation.
 */
export function groupCatalogByGeneration(
  catalog: GameCatalogEntry[],
): GenerationGroup[] {
  const byGen = new Map<number, GameCatalogEntry[]>();
  for (const entry of catalog) {
    const list = byGen.get(entry.generation);
    if (list) {
      list.push(entry);
    } else {
      byGen.set(entry.generation, [entry]);
    }
  }

  return Array.from(byGen.entries())
    .sort(([genA], [genB]) => genA - genB)
    .map(([generation, games]) => ({
      generation,
      roman: ROMAN_NUMERALS[generation] ?? String(generation),
      label: formatGenerationTabLabel(generation),
      games: [...games].sort(compareCatalogGames),
    }));
}
