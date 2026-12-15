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

const KNOWN_ROM_HACK_BASE_GENERATION: Record<string, number> = {
  "radical-red": 3,
  "radical-red-hardcore": 3,
  "run-and-bun": 3,
  "renegade-platinum": 4,
  "renegade-platinum-demo": 4,
};

/** New run creation and cloud sync launch with Generations 1–7 and their ROM hacks. */
export const MAX_SYNC_ELIGIBLE_GENERATION = 7;

type CatalogGenerationRef = Pick<GameCatalogEntry, "id" | "generation" | "extends">;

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

export function suggestNextRunName(
  gameName: string,
  gameId: string,
  existingRuns: ReadonlyArray<{ gameId: string; name: string }>,
  preferredNumber?: number,
): string {
  const shortName = formatGameDisplayName(gameName);
  const existingNames = new Set(existingRuns.map((run) => run.name.trim().toLowerCase()));
  let num = Math.max(
    preferredNumber ?? 1,
    existingRuns.filter((run) => run.gameId === gameId).length + 1,
  );
  while (existingNames.has(`${shortName}, run ${num}`.toLowerCase())) num += 1;
  return `${shortName}, run ${num}`;
}

export function getMechanicsGeneration(meta: {
  generation: number;
  mechanics_generation?: number | null;
}): number {
  return meta.mechanics_generation ?? meta.generation;
}

export function getKnownGameBaseGeneration(gameId: string): number | null {
  const mainlineOrder = MAINLINE_GAME_ORDER[gameId];
  if (mainlineOrder !== undefined) return Math.floor(mainlineOrder / 100);
  const hackGen = KNOWN_ROM_HACK_BASE_GENERATION[gameId];
  return hackGen !== undefined ? hackGen : null;
}

export function isBaseGenerationSyncEligible(generation: number): boolean {
  return Number.isInteger(generation) && generation >= 1 && generation <= MAX_SYNC_ELIGIBLE_GENERATION;
}

export function resolveCatalogBaseGeneration(
  entry: CatalogGenerationRef,
  catalogById?: ReadonlyMap<string, CatalogGenerationRef>,
): number {
  let current = entry;
  const visited = new Set<string>([current.id]);
  while (current.extends) {
    if (visited.has(current.extends)) break;
    visited.add(current.extends);
    const parent = catalogById?.get(current.extends);
    if (!parent) {
      const knownParentGen = getKnownGameBaseGeneration(current.extends);
      if (knownParentGen !== null) return knownParentGen;
      break;
    }
    current = parent;
  }
  return current.generation;
}

const catalogByIdCache = new WeakMap<readonly CatalogGenerationRef[], Map<string, CatalogGenerationRef>>();

function getCatalogById(catalog: readonly CatalogGenerationRef[]): Map<string, CatalogGenerationRef> {
  let map = catalogByIdCache.get(catalog);
  if (map) return map;
  map = new Map<string, CatalogGenerationRef>();
  for (let i = 0; i < catalog.length; i += 1) {
    const item = catalog[i];
    map.set(item.id, item);
  }
  catalogByIdCache.set(catalog, map);
  return map;
}

export function isCatalogEntrySyncEligible(
  entry: CatalogGenerationRef,
  catalog?: readonly CatalogGenerationRef[],
): boolean {
  const catalogById = catalog ? getCatalogById(catalog) : undefined;
  return isBaseGenerationSyncEligible(resolveCatalogBaseGeneration(entry, catalogById));
}

export function filterSyncEligibleCatalog(catalog: readonly GameCatalogEntry[]): GameCatalogEntry[] {
  const catalogById = getCatalogById(catalog);
  return catalog.filter((entry) =>
    isBaseGenerationSyncEligible(resolveCatalogBaseGeneration(entry, catalogById)),
  );
}

/**
 * Single eligibility rule for Gen 1–7 new run creation and cloud sync.
 * Always evaluates ROM hacks by their base generation, never mechanics_generation.
 */
export function isSyncEligible(
  gameId: string,
  catalog?: readonly CatalogGenerationRef[],
): boolean {
  if (!gameId) return false;
  if (catalog) {
    const catalogById = getCatalogById(catalog);
    const entry = catalogById.get(gameId);
    if (entry) return isBaseGenerationSyncEligible(resolveCatalogBaseGeneration(entry, catalogById));
  }
  const knownGen = getKnownGameBaseGeneration(gameId);
  return knownGen !== null ? isBaseGenerationSyncEligible(knownGen) : false;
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
