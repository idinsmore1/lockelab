import type { GameCatalogEntry } from "../types/bundle";

const ROMAN_NUMERALS = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];

const MAINLINE_GAME_ORDER: Record<string, number> = {
  red: 101, blue: 102, yellow: 103,
  gold: 201, silver: 202, crystal: 203,
  ruby: 301, sapphire: 302, emerald: 303, firered: 304, leafgreen: 305,
  diamond: 401, pearl: 402, platinum: 403, heartgold: 404, soulsilver: 405,
  black: 501, white: 502, "black-2": 503, "white-2": 504,
  x: 601, y: 602, "omega-ruby": 603, "alpha-sapphire": 604,
  sun: 701, moon: 702, "ultra-sun": 703, "ultra-moon": 704,
  sword: 801, shield: 802, "brilliant-diamond": 803, "shining-pearl": 804,
  scarlet: 901, violet: 902,
};

export interface GenerationGroup {
  generation: number;
  roman: string;
  label: string;
  games: GameCatalogEntry[];
}

export function formatGenerationTabLabel(generation: number): string {
  return `Gen ${ROMAN_NUMERALS[generation] || String(generation)}`;
}

export function formatGameDisplayName(name: string): string {
  return name.replace(/^Pok[eé]mon\s+/i, "").trim() || name;
}

export function getMechanicsGeneration(meta: {
  generation: number;
  mechanics_generation?: number | null;
}): number {
  return meta.mechanics_generation ?? meta.generation;
}

export function compareCatalogGames(a: GameCatalogEntry, b: GameCatalogEntry): number {
  if ((a.extends !== null) !== (b.extends !== null)) return a.extends !== null ? 1 : -1;
  const orderA = MAINLINE_GAME_ORDER[a.id];
  const orderB = MAINLINE_GAME_ORDER[b.id];
  if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
  if (orderA !== undefined) return -1;
  if (orderB !== undefined) return 1;
  return a.name.localeCompare(b.name);
}

export function groupCatalogByGeneration(catalog: GameCatalogEntry[]): GenerationGroup[] {
  const byGen = new Map<number, GameCatalogEntry[]>();
  for (const entry of catalog) {
    let list = byGen.get(entry.generation);
    if (!list) byGen.set(entry.generation, (list = []));
    list.push(entry);
  }
  return Array.from(byGen.entries())
    .sort(([a], [b]) => a - b)
    .map(([generation, games]) => ({
      generation,
      roman: ROMAN_NUMERALS[generation] || String(generation),
      label: formatGenerationTabLabel(generation),
      games: [...games].sort(compareCatalogGames),
    }));
}
