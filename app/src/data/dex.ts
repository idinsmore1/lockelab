import { formatGrowthRate, stripLeadingTrainerClass, titleCaseSlug } from "./format";
import { STAT_LABELS, type StatKey } from "./stats";
import type {
  EvolutionStep, GameBundle, LocationAreaEntry, LocationEntry, PokemonEntry, TrainerEntry,
} from "../types/bundle";

export interface PokemonLocationAppearance {
  locationId: string; locationName: string; storyOrder: number | null;
  methods: string[]; minLevel: number; maxLevel: number;
}
export interface PokemonMoveLearn { pokemonSlug: string; methods: string[]; level?: number; }
export interface DerivedDexIndex {
  pokemonLocations: Record<string, PokemonLocationAppearance[]>;
  familyRootByPokemon: Record<string, string>;
  familyMembersByRoot: Record<string, string[]>;
  preEvolutionByPokemon: Record<string, { fromSlug: string; step: EvolutionStep } | null>;
  bosses: Array<{ id: string; trainer: TrainerEntry }>;
  gymLeaders: Array<{ id: string; trainer: TrainerEntry }>;
  storyBattles: Array<{ id: string; trainer: TrainerEntry }>;
  storyLocations: Array<{ id: string; location: LocationEntry }>;
  pokemonByType: Record<string, string[]>;
  pokemonByAbility: Record<string, string[]>;
  pokemonByMove: Record<string, PokemonMoveLearn[]>;
  trainersByHeldItem: Record<string, string[]>;
}

const METHOD_DISPLAY_NAMES: Record<string, string> = {
  walk: "Grass", surf: "Surf", "old-rod": "Old Rod",
  "good-rod": "Good Rod", "super-rod": "Super Rod", "rock-smash": "Rock Smash",
};

function defineLazy<T extends object, K extends keyof T>(obj: T, key: K, compute: () => T[K]): void {
  Object.defineProperty(obj, key, {
    enumerable: true, configurable: true,
    get() {
      const value = compute();
      Object.defineProperty(this, key, { value, enumerable: true, configurable: true, writable: true });
      return value;
    },
  });
}

export function getLocationEncounterAreas(location: LocationEntry): LocationAreaEntry[] {
  if (location.areas?.length) return location.areas;
  return Object.keys(location.encounters).length > 0
    ? [{ id: "default", name: location.name, encounters: location.encounters }]
    : [];
}

function buildPokemonLocations(bundle: GameBundle): Record<string, PokemonLocationAppearance[]> {
  type MutApp = Omit<PokemonLocationAppearance, "methods"> & { methods: Set<string> };
  const byMon = new Map<string, Map<string, MutApp>>();
  for (const slug of Object.keys(bundle.pokemon)) byMon.set(slug, new Map());

  for (const [locationId, loc] of Object.entries(bundle.locations)) {
    for (const area of getLocationEncounterAreas(loc)) {
      for (const [method, entries] of Object.entries(area.encounters)) {
        for (const e of entries) {
          let locMap = byMon.get(e.pokemon_id);
          if (!locMap) byMon.set(e.pokemon_id, (locMap = new Map()));
          const cur = locMap.get(locationId);
          if (cur) {
            cur.methods.add(method);
            cur.minLevel = Math.min(cur.minLevel, e.min_level);
            cur.maxLevel = Math.max(cur.maxLevel, e.max_level);
          } else {
            locMap.set(locationId, {
              locationId, locationName: loc.name, storyOrder: loc.story_order,
              methods: new Set([method]), minLevel: e.min_level, maxLevel: e.max_level,
            });
          }
        }
      }
    }
  }

  const result: Record<string, PokemonLocationAppearance[]> = {};
  for (const [slug, locMap] of byMon.entries()) {
    result[slug] = Array.from(locMap.values())
      .map((item) => ({ ...item, methods: Array.from(item.methods) }))
      .sort((a, b) => (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) || a.locationName.localeCompare(b.locationName));
  }
  return result;
}

function buildEvolutionIndices(bundle: GameBundle) {
  const defaultBySpecies: Record<string, string> = {};
  const preEvolutionByPokemon: Record<string, { fromSlug: string; step: EvolutionStep } | null> = {};

  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    if (!defaultBySpecies[p.species_slug] || p.is_default_form) defaultBySpecies[p.species_slug] = slug;
    preEvolutionByPokemon[slug] = null;
  }
  for (const [fromSlug, p] of Object.entries(bundle.pokemon)) {
    for (const step of p.evolutions) {
      const target = step.to_species in bundle.pokemon ? step.to_species : defaultBySpecies[step.to_species];
      if (!target || !(target in bundle.pokemon)) continue;
      const cur = preEvolutionByPokemon[target];
      if (!cur || (p.is_default_form && !bundle.pokemon[cur.fromSlug]?.is_default_form)) {
        preEvolutionByPokemon[target] = { fromSlug, step };
      }
    }
  }
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    if (!preEvolutionByPokemon[slug]) {
      const def = defaultBySpecies[p.species_slug];
      if (def && preEvolutionByPokemon[def]) preEvolutionByPokemon[slug] = preEvolutionByPokemon[def];
    }
  }

  const familyRootByPokemon: Record<string, string> = {};
  const familyMembersByRoot: Record<string, string[]> = {};
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    let cur = defaultBySpecies[p.species_slug] ?? slug;
    const seen = new Set<string>();
    while (preEvolutionByPokemon[cur] && !seen.has(cur)) {
      seen.add(cur);
      const parentSlug = preEvolutionByPokemon[cur]!.fromSlug;
      const parent = bundle.pokemon[parentSlug];
      cur = parent ? (defaultBySpecies[parent.species_slug] ?? parentSlug) : parentSlug;
    }
    familyRootByPokemon[slug] = cur;
    (familyMembersByRoot[cur] ??= []).push(slug);
  }
  return { familyRootByPokemon, familyMembersByRoot, preEvolutionByPokemon };
}

function groupPokemonByField(bundle: GameBundle, pick: (p: PokemonEntry) => string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    for (const key of new Set(pick(p))) (out[key] ??= []).push(slug);
  }
  return out;
}

function buildPokemonByMove(bundle: GameBundle): Record<string, PokemonMoveLearn[]> {
  const out: Record<string, PokemonMoveLearn[]> = {};
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    const byMove = new Map<string, { methods: Set<string>; level?: number }>();
    const add = (move: string, method: string, level?: number) => {
      let info = byMove.get(move);
      if (!info) byMove.set(move, (info = { methods: new Set() }));
      info.methods.add(method);
      if (level !== undefined) info.level = info.level === undefined ? level : Math.min(info.level, level);
    };
    for (const m of p.learnset.level_up) add(m.move, "level-up", m.level);
    for (const m of p.learnset.machine) add(m, "machine");
    for (const m of p.learnset.tutor) add(m, "tutor");
    for (const m of p.learnset.egg) add(m, "egg");
    for (const [move, info] of byMove.entries()) {
      (out[move] ??= []).push({
        pokemonSlug: slug, methods: Array.from(info.methods),
        ...(info.level !== undefined ? { level: info.level } : {}),
      });
    }
  }
  return out;
}

function buildTrainersByHeldItem(bundle: GameBundle): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, trainer] of Object.entries(bundle.trainers)) {
    for (const item of new Set(trainer.party.map((m) => m.held_item).filter((x): x is string => Boolean(x)))) {
      (out[item] ??= []).push(id);
    }
  }
  return out;
}

export function isMajorStoryBattle(trainer: Pick<TrainerEntry, "boss_category">): boolean {
  return trainer.boss_category === "rival" || trainer.boss_category === "evil_team" || trainer.boss_category === "story";
}

export function buildDerivedDexIndex(bundle: GameBundle): DerivedDexIndex {
  const evo = buildEvolutionIndices(bundle);
  const trainers = Object.entries(bundle.trainers).map(([id, trainer]) => ({ id, trainer }));
  const bosses = trainers
    .filter(({ trainer }) => trainer.is_boss)
    .sort((a, b) => (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999) || a.trainer.name.localeCompare(b.trainer.name));
  const gymLeaders = bosses
    .filter(({ trainer }) => trainer.badge_number !== null)
    .sort((a, b) => (a.trainer.badge_number ?? 999) - (b.trainer.badge_number ?? 999) || (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999));
  const storyBattles = trainers
    .filter(({ trainer }) => isMajorStoryBattle(trainer))
    .sort((a, b) => (a.trainer.story_order ?? 999) - (b.trainer.story_order ?? 999) || a.trainer.name.localeCompare(b.trainer.name));
  const storyLocations = Object.entries(bundle.locations)
    .filter(([, loc]) => loc.is_encounter_area || loc.story_order !== null)
    .map(([id, location]) => ({ id, location }))
    .sort((a, b) => (a.location.story_order ?? 9999) - (b.location.story_order ?? 9999) || a.location.name.localeCompare(b.location.name));

  const index = { ...evo, bosses, gymLeaders, storyBattles, storyLocations } as DerivedDexIndex;
  defineLazy(index, "pokemonLocations", () => buildPokemonLocations(bundle));
  defineLazy(index, "pokemonByType", () => groupPokemonByField(bundle, (p) => p.types));
  defineLazy(index, "pokemonByAbility", () => groupPokemonByField(bundle, (p) => p.abilities));
  defineLazy(index, "pokemonByMove", () => buildPokemonByMove(bundle));
  defineLazy(index, "trainersByHeldItem", () => buildTrainersByHeldItem(bundle));
  return index;
}

export function getTypeEffectiveness(bundle: GameBundle, attackType: string, defenderTypes: string[]): number {
  const entry = attackType === "unknown" ? undefined : bundle.types[attackType];
  if (!entry || defenderTypes.length === 0) return 1;
  const { double_damage_to, half_damage_to, no_damage_to } = entry.damage_relations;
  let mult = 1;
  for (const def of defenderTypes) {
    if (no_damage_to.includes(def)) mult *= 0;
    else if (double_damage_to.includes(def)) mult *= 2;
    else if (half_damage_to.includes(def)) mult *= 0.5;
  }
  return mult;
}

export function getDefensiveMatchups(bundle: GameBundle, defenderTypes: string[]): Record<string, number> {
  const matchups: Record<string, number> = {};
  for (const attackType of Object.keys(bundle.types)) matchups[attackType] = getTypeEffectiveness(bundle, attackType, defenderTypes);
  return matchups;
}

export {
  filterTrainersForStarter, findDupeEncounter, getActiveLevelCap, getActiveLevelCapInfo,
  getBadgesEarned, getBossLevelBadge, getDisplayedBossEntries, getExcludedRivalCounterparts,
  getLocationDisplayName, getNextBoss, getRunStarterRootSlug, getTrainerRouteQueue,
  getUpNextBossAfterDefeat, hasDefeatedChampion, isBossVictoryPromptEligible, isChampionBoss,
  isFinalChampionBoss, isTrainerExcludedByRivalCounterpart,
  type ActiveLevelCapInfo, type BossDisplayEntry, type BossLevelBadge, type TrainerRouteQueue,
} from "../state/runQueries";

export function getGameStarterSlugs(bundle: GameBundle): string[] {
  const starterLoc = bundle.locations.starter;
  if (!starterLoc) return [];
  const slugs = new Set<string>();
  for (const entries of Object.values(starterLoc.encounters)) for (const e of entries) slugs.add(e.pokemon_id);
  return Array.from(slugs);
}

export function getTrainerStarterVariant(trainerId: string, trainer: TrainerEntry, bundle: GameBundle): string | null {
  const starters = getGameStarterSlugs(bundle);
  if (starters.length === 0) return null;
  for (const rawParen of trainer.name.match(/\(([^)]+)\)/g) ?? []) {
    const tokens = rawParen.slice(1, -1).toLowerCase().split(/[\s,/]+/).filter(Boolean);
    const hit = starters.find((s) => tokens.includes(s));
    if (hit) return hit;
  }
  const idParts = trainerId.toLowerCase().split("-");
  return starters.find((s) => idParts.includes(s)) ?? null;
}

const DISAMBIGUATOR_PAREN_RE =
  /^(?:.*?\bteam(?:\s+\d+)?\b|doubles|multi|rematch(?:\s+\d+)?|post-game|battleground|partner|round\s+\d+|tier\s+\d+|.*?\bevs?(?:\s+\d+)?\b|exp\b.*)$/i;

export function formatTrainerDisplayName(trainer: Pick<TrainerEntry, "name" | "trainer_class">): string {
  const keptParens: string[] = [];
  let cleaned = trainer.name
    .replace(/\s*\(([^)]*)\)/g, (_, inner: string) => {
      const trimmedInner = inner.trim();
      if (DISAMBIGUATOR_PAREN_RE.test(trimmedInner)) keptParens.push(`(${trimmedInner})`);
      return "";
    })
    .replace(/\s+/g, " ")
    .trim();
  if (/^rival\s+\d+$/i.test(cleaned)) cleaned = "Rival";
  let cls = trainer.trainer_class.trim();
  const cmd = cleaned.match(/^(jupiter|mars|saturn)(?:\s+\d+)?$/i);
  if (cmd) {
    cleaned = cmd[1][0].toUpperCase() + cmd[1].slice(1).toLowerCase();
    if (!cls) cls = "Commander";
  } else if (/^cyrus(?:\s+\d+)?$/i.test(cleaned)) {
    cleaned = "Cyrus";
    if (!cls) cls = "Galactic Boss";
  }
  const suffix = keptParens.length > 0 ? ` ${keptParens.join(" ")}` : "";
  if (!cls) return cleaned ? `${cleaned}${suffix}` : trainer.name;
  if (cls.toLowerCase() === "rival" && cleaned && cleaned.toLowerCase() !== "rival") {
    return `${cleaned}${suffix}`;
  }
  if (cleaned.toLowerCase().startsWith(cls.toLowerCase())) return `${cleaned}${suffix}`;
  return `${cleaned ? `${cls} ${cleaned}` : cls}${suffix}`;
}

export function isGenericRivalName(trainer: Pick<TrainerEntry, "name" | "trainer_class">): boolean {
  const display = formatTrainerDisplayName(trainer);
  const withoutParens = display.replace(/\s*\([^)]*\)/g, "").trim();
  const base = stripLeadingTrainerClass(withoutParens, trainer.trainer_class);
  return base === "" || /^rival(?:\s+\d+)?$/i.test(base);
}

export const formatMethodName = (method: string): string => METHOD_DISPLAY_NAMES[method] ?? titleCaseSlug(method);
export function formatStatName(stat: string): string {
  if (stat === "special-attack") return STAT_LABELS.sp_atk;
  if (stat === "special-defense") return STAT_LABELS.sp_def;
  return STAT_LABELS[stat as StatKey] ?? titleCaseSlug(stat);
}
export { formatGrowthRate };
