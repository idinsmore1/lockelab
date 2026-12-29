import {
  defineLazy,
  formatGrowthRate,
  normalizeSlug,
  resolveBundleSlug,
  stripLeadingTrainerClass,
  titleCaseSlug,
} from "./format";
import { STAT_LABELS, type StatKey } from "./stats";
import type {
  EvolutionStep, GameBundle, LocationAreaEntry, LocationEntry, PokemonEntry, TrainerEntry,
} from "../types/bundle";

export interface PokemonLocationAppearance {
  locationId: string; locationName: string; storyOrder: number | null;
  methods: string[]; minLevel: number; maxLevel: number;
}
export interface PokemonObtainableLocationAppearance extends PokemonLocationAppearance {
  /** True when this exact stage appears in the location's encounter tables. */
  isDirect: boolean;
  /** Pre-evolution slugs obtainable at this location (base-to-evolved order); empty when only direct. */
  viaPokemonSlugs: string[];
}
export interface PokemonMoveLearn { pokemonSlug: string; methods: string[]; level?: number; }
export interface ItemEvolutionUsage { fromSlug: string; toSlug: string; conditionText: string; }
export interface DerivedDexIndex {
  pokemonLocations: Record<string, PokemonLocationAppearance[]>;
  pokemonObtainableLocations: Record<string, PokemonObtainableLocationAppearance[]>;
  familyRootByPokemon: Record<string, string>;
  familyMembersByRoot: Record<string, string[]>;
  preEvolutionByPokemon: Record<string, { fromSlug: string; step: EvolutionStep } | null>;
  preEvolutionSlugsByPokemon: Record<string, string[]>;
  bosses: Array<{ id: string; trainer: TrainerEntry }>;
  gymLeaders: Array<{ id: string; trainer: TrainerEntry }>;
  totalBadges: number;
  starterVariantBadgeNumbers: ReadonlySet<number>;
  storyBattles: Array<{ id: string; trainer: TrainerEntry }>;
  storyLocations: Array<{ id: string; location: LocationEntry }>;
  pokemonByType: Record<string, string[]>;
  pokemonByAbility: Record<string, string[]>;
  pokemonByMove: Record<string, PokemonMoveLearn[]>;
  trainersByHeldItem: Record<string, string[]>;
  locationByTrainerId: Record<string, string>;
  evolutionsByItem: Record<string, ItemEvolutionUsage[]>;
}

const METHOD_DISPLAY_NAMES: Record<string, string> = {
  walk: "Grass", horde: "Horde", surf: "Surf", seaweed: "Underwater",
  "old-rod": "Old Rod", "good-rod": "Good Rod", "super-rod": "Super Rod", "rock-smash": "Rock Smash",
  trade: "In-Game Trade", "npc-trade": "In-Game Trade",
};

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
            if (e.min_level > 0) {
              cur.minLevel = cur.minLevel > 0 ? Math.min(cur.minLevel, e.min_level) : e.min_level;
            }
            if (e.max_level > 0) {
              cur.maxLevel = Math.max(cur.maxLevel, e.max_level);
            }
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

function buildPokemonObtainableLocations(
  bundle: GameBundle,
  pokemonLocations: Record<string, PokemonLocationAppearance[]>,
  preEvolutionSlugsByPokemon: Record<string, string[]>,
): Record<string, PokemonObtainableLocationAppearance[]> {
  type MutObtainable = Omit<PokemonObtainableLocationAppearance, "methods" | "viaPokemonSlugs"> & {
    methods: Set<string>;
    viaPokemonSlugs: string[];
  };
  const result: Record<string, PokemonObtainableLocationAppearance[]> = {};

  for (const slug of Object.keys(bundle.pokemon)) {
    const locMap = new Map<string, MutObtainable>();
    for (const loc of pokemonLocations[slug] ?? []) {
      locMap.set(loc.locationId, {
        ...loc,
        methods: new Set(loc.methods),
        isDirect: true,
        viaPokemonSlugs: [],
      });
    }

    const preSlugs = preEvolutionSlugsByPokemon[slug] ?? [];
    for (let i = preSlugs.length - 1; i >= 0; i -= 1) {
      const preSlug = preSlugs[i];
      for (const loc of pokemonLocations[preSlug] ?? []) {
        const cur = locMap.get(loc.locationId);
        if (cur) {
          for (const method of loc.methods) cur.methods.add(method);
          if (!cur.isDirect) {
            if (loc.minLevel > 0) {
              cur.minLevel = cur.minLevel > 0 ? Math.min(cur.minLevel, loc.minLevel) : loc.minLevel;
            }
            if (loc.maxLevel > 0) {
              cur.maxLevel = Math.max(cur.maxLevel, loc.maxLevel);
            }
            if (!cur.viaPokemonSlugs.includes(preSlug)) {
              cur.viaPokemonSlugs.push(preSlug);
            }
          }
        } else {
          locMap.set(loc.locationId, {
            ...loc,
            methods: new Set(loc.methods),
            isDirect: false,
            viaPokemonSlugs: [preSlug],
          });
        }
      }
    }

    result[slug] = Array.from(locMap.values())
      .map((item) => ({ ...item, methods: Array.from(item.methods) }))
      .sort((a, b) => (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) || a.locationName.localeCompare(b.locationName));
  }
  return result;
}

function buildEvolutionIndices(bundle: GameBundle) {
  const defaultBySpecies: Record<string, string> = {};
  const preEvolutionByPokemon: Record<string, { fromSlug: string; step: EvolutionStep } | null> = {};
  const directParentsByTarget = new Map<string, string[]>();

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
      if (target !== fromSlug) {
        let parents = directParentsByTarget.get(target);
        if (!parents) directParentsByTarget.set(target, (parents = []));
        if (!parents.includes(fromSlug)) parents.push(fromSlug);
      }
    }
  }
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    if (!preEvolutionByPokemon[slug]) {
      const def = defaultBySpecies[p.species_slug];
      if (def && preEvolutionByPokemon[def]) preEvolutionByPokemon[slug] = preEvolutionByPokemon[def];
    }
  }

  const REGIONAL_FORM_SUFFIXES = new Set(["-alola", "-galar", "-hisui", "-paldea"]);
  const resolveRawParents = (target: string): string[] => {
    const rawParents = directParentsByTarget.get(target) ?? [];
    const targetEntry = bundle.pokemon[target];
    if (rawParents.length <= 1 || !targetEntry?.is_default_form) return rawParents;

    const nonBattleParents = rawParents.filter((parent) => {
      const pEntry = bundle.pokemon[parent];
      return pEntry && !pEntry.is_mega && !pEntry.is_battle_only;
    });
    const candidates = nonBattleParents.length > 0 ? nonBattleParents : rawParents;
    if (candidates.length <= 1) return candidates;

    const defaultParents = candidates.filter((parent) => bundle.pokemon[parent]?.is_default_form);
    const nonDefaultParents = candidates.filter((parent) => !bundle.pokemon[parent]?.is_default_form);
    if (defaultParents.length === 0 || nonDefaultParents.length === 0) return candidates;

    const targetOtherFormSuffixes = new Set(
      targetEntry.other_forms
        .map((formSlug) => formSlug.slice(targetEntry.species_slug.length))
        .filter(Boolean),
    );
    const defaultSpecies = new Set(defaultParents.map((parent) => bundle.pokemon[parent]?.species_slug).filter(Boolean));
    const regionalOverrides = nonDefaultParents.filter((parent) => {
      const pEntry = bundle.pokemon[parent];
      if (!pEntry) return false;
      const suffix = parent.slice(pEntry.species_slug.length);
      if (!suffix || targetOtherFormSuffixes.has(suffix)) return false;
      return REGIONAL_FORM_SUFFIXES.has(suffix) && defaultSpecies.has(pEntry.species_slug);
    });
    return regionalOverrides.length > 0 ? regionalOverrides : defaultParents;
  };

  const getImmediateParents = (target: string): string[] => {
    const rawParents = resolveRawParents(target);
    if (rawParents.length > 0) return rawParents;
    const entry = bundle.pokemon[target];
    if (!entry) return [];
    const def = defaultBySpecies[entry.species_slug];
    if (!def || def === target) return [];
    return entry.is_mega || entry.is_battle_only ? [def] : resolveRawParents(def);
  };

  const preEvolutionSlugsByPokemon: Record<string, string[]> = {};
  for (const slug of Object.keys(bundle.pokemon)) {
    const ancestors: string[] = [];
    const visited = new Set<string>([slug]);
    const queue = [...getImmediateParents(slug)];
    while (queue.length > 0) {
      const parent = queue.shift()!;
      if (visited.has(parent)) continue;
      visited.add(parent);
      ancestors.push(parent);
      for (const nextParent of getImmediateParents(parent)) {
        if (!visited.has(nextParent)) queue.push(nextParent);
      }
    }
    preEvolutionSlugsByPokemon[slug] = ancestors;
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
  return {
    defaultBySpecies,
    familyRootByPokemon,
    familyMembersByRoot,
    preEvolutionByPokemon,
    preEvolutionSlugsByPokemon,
  };
}

function groupPokemonByField(bundle: GameBundle, pick: (p: PokemonEntry) => string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    const items = pick(p);
    if (items.length === 1) {
      (out[items[0]] ??= []).push(slug);
    } else if (items.length === 2) {
      (out[items[0]] ??= []).push(slug);
      if (items[1] !== items[0]) (out[items[1]] ??= []).push(slug);
    } else if (items.length > 2) {
      for (const key of new Set(items)) (out[key] ??= []).push(slug);
    }
  }
  return out;
}

const LEARN_LEVEL_UP = 1;
const LEARN_MACHINE = 2;
const LEARN_TUTOR = 4;
const LEARN_EGG = 8;

function buildPokemonByMove(bundle: GameBundle): Record<string, PokemonMoveLearn[]> {
  const out: Record<string, PokemonMoveLearn[]> = {};
  const maskByMove = new Map<string, number>();
  const levelByMove = new Map<string, number>();

  for (const slug in bundle.pokemon) {
    const p = bundle.pokemon[slug];
    const ls = p.learnset;
    maskByMove.clear();
    levelByMove.clear();

    const lu = ls.level_up;
    for (let i = 0; i < lu.length; i += 1) {
      const m = lu[i];
      maskByMove.set(m.move, (maskByMove.get(m.move) ?? 0) | LEARN_LEVEL_UP);
      const prev = levelByMove.get(m.move);
      if (prev === undefined || m.level < prev) levelByMove.set(m.move, m.level);
    }
    const ma = ls.machine;
    for (let i = 0; i < ma.length; i += 1) {
      const move = ma[i];
      maskByMove.set(move, (maskByMove.get(move) ?? 0) | LEARN_MACHINE);
    }
    const tu = ls.tutor;
    for (let i = 0; i < tu.length; i += 1) {
      const move = tu[i];
      maskByMove.set(move, (maskByMove.get(move) ?? 0) | LEARN_TUTOR);
    }
    const eg = ls.egg;
    for (let i = 0; i < eg.length; i += 1) {
      const move = eg[i];
      maskByMove.set(move, (maskByMove.get(move) ?? 0) | LEARN_EGG);
    }

    for (const [move, mask] of maskByMove.entries()) {
      const methods: string[] = [];
      if (mask & LEARN_LEVEL_UP) methods.push("level-up");
      if (mask & LEARN_MACHINE) methods.push("machine");
      if (mask & LEARN_TUTOR) methods.push("tutor");
      if (mask & LEARN_EGG) methods.push("egg");
      const level = levelByMove.get(move);
      (out[move] ??= []).push(
        level !== undefined ? { pokemonSlug: slug, methods, level } : { pokemonSlug: slug, methods },
      );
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

function buildLocationByTrainerId(bundle: GameBundle): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [locId, loc] of Object.entries(bundle.locations)) {
    for (const tid of loc.trainer_ids) {
      if (!(tid in out)) out[tid] = locId;
    }
  }
  for (const [tid, trainer] of Object.entries(bundle.trainers)) {
    if (trainer.location_id && trainer.location_id in bundle.locations && !(tid in out)) {
      out[tid] = trainer.location_id;
    }
  }
  return out;
}

const HOLDING_PART_RE = /^holding\s+(.+)$/i;

function buildEvolutionsByItem(
  bundle: GameBundle,
  defaultBySpecies: Record<string, string>,
): Record<string, ItemEvolutionUsage[]> {
  const out: Record<string, ItemEvolutionUsage[]> = {};
  const seenPerItem = new Map<string, Set<string>>();

  for (const [fromSlug, p] of Object.entries(bundle.pokemon)) {
    for (const step of p.evolutions) {
      let rawItem = step.item;
      if (!rawItem && step.condition_text) {
        for (const rawPart of step.condition_text.split(",")) {
          const match = HOLDING_PART_RE.exec(rawPart.trim());
          if (match) {
            rawItem = match[1].trim();
            break;
          }
        }
      }
      if (!rawItem) continue;
      const itemSlug = resolveBundleSlug(rawItem, bundle.items) ?? normalizeSlug(rawItem);
      if (!itemSlug) continue;
      const toSlug = step.to_species in bundle.pokemon ? step.to_species : defaultBySpecies[step.to_species];
      if (!toSlug || !(toSlug in bundle.pokemon)) continue;

      let seen = seenPerItem.get(itemSlug);
      if (!seen) seenPerItem.set(itemSlug, (seen = new Set()));
      const dedupeKey = `${fromSlug}|${toSlug}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const conditionText =
        step.condition_text?.trim() ||
        (step.min_level !== null ? `Lv. ${step.min_level}` : titleCaseSlug(step.trigger));
      (out[itemSlug] ??= []).push({ fromSlug, toSlug, conditionText });
    }
  }
  return out;
}

export function isMajorStoryBattle(trainer: Pick<TrainerEntry, "boss_category">): boolean {
  return trainer.boss_category === "rival" || trainer.boss_category === "evil_team" || trainer.boss_category === "story";
}

const derivedDexIndexCache = new WeakMap<GameBundle, DerivedDexIndex>();

export function buildDerivedDexIndex(bundle: GameBundle): DerivedDexIndex {
  const cached = derivedDexIndexCache.get(bundle);
  if (cached) return cached;

  const { defaultBySpecies, ...evo } = buildEvolutionIndices(bundle);
  const trainers = Object.entries(bundle.trainers).map(([id, trainer]) => ({ id, trainer }));
  const bosses = trainers
    .filter(({ trainer }) => trainer.is_boss)
    .sort((a, b) => (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999) || a.trainer.name.localeCompare(b.trainer.name));
  const gymLeaders = bosses
    .filter(({ trainer }) => trainer.badge_number !== null)
    .sort((a, b) => (a.trainer.badge_number ?? 999) - (b.trainer.badge_number ?? 999) || (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999));
  const distinctBadges = new Set<number>();
  const starterVariantBadgeNumbers = new Set<number>();
  for (const { id, trainer } of gymLeaders) {
    if (trainer.badge_number === null) continue;
    distinctBadges.add(trainer.badge_number);
    if (getTrainerStarterVariant(id, trainer, bundle) !== null) {
      starterVariantBadgeNumbers.add(trainer.badge_number);
    }
  }
  const totalBadges = distinctBadges.size;
  const storyBattles = trainers
    .filter(({ trainer }) => isMajorStoryBattle(trainer))
    .sort((a, b) => (a.trainer.story_order ?? 999) - (b.trainer.story_order ?? 999) || a.trainer.name.localeCompare(b.trainer.name));
  const storyLocations = Object.entries(bundle.locations)
    .filter(([, loc]) => loc.is_encounter_area || loc.story_order !== null)
    .map(([id, location]) => ({ id, location }))
    .sort((a, b) => (a.location.story_order ?? 9999) - (b.location.story_order ?? 9999) || a.location.name.localeCompare(b.location.name));

  const index = {
    ...evo, bosses, gymLeaders, totalBadges, starterVariantBadgeNumbers, storyBattles, storyLocations,
  } as unknown as DerivedDexIndex;
  defineLazy(index, "pokemonLocations", () => buildPokemonLocations(bundle));
  defineLazy(index, "pokemonObtainableLocations", () =>
    buildPokemonObtainableLocations(bundle, index.pokemonLocations, index.preEvolutionSlugsByPokemon),
  );
  defineLazy(index, "pokemonByType", () => groupPokemonByField(bundle, (p) => p.types));
  defineLazy(index, "pokemonByAbility", () => groupPokemonByField(bundle, (p) => p.abilities));
  defineLazy(index, "pokemonByMove", () => buildPokemonByMove(bundle));
  defineLazy(index, "trainersByHeldItem", () => buildTrainersByHeldItem(bundle));
  defineLazy(index, "locationByTrainerId", () => buildLocationByTrainerId(bundle));
  defineLazy(index, "evolutionsByItem", () => buildEvolutionsByItem(bundle, defaultBySpecies));
  derivedDexIndexCache.set(bundle, index);
  return index;
}

export function resolveTrainerLocation(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex | null | undefined,
  trainerId: string,
  trainer?: { location?: string | null; location_id?: string | null },
): { locationId: string | null; locationName: string | null } {
  const entry = bundle.trainers[trainerId];
  const directId = trainer?.location_id ?? trainer?.location ?? entry?.location_id ?? null;
  if (directId && bundle.locations[directId]) {
    return { locationId: directId, locationName: bundle.locations[directId].name };
  }
  const indexedId = dexIndex?.locationByTrainerId[trainerId];
  if (indexedId && bundle.locations[indexedId]) {
    return { locationId: indexedId, locationName: bundle.locations[indexedId].name };
  }
  if (!dexIndex) {
    for (const [locId, loc] of Object.entries(bundle.locations)) {
      if (loc.trainer_ids.includes(trainerId)) {
        return { locationId: locId, locationName: loc.name };
      }
    }
  }
  return { locationId: null, locationName: null };
}

export function getTypeEffectiveness(bundle: GameBundle, attackType: string, defenderTypes: string[]): number {
  const entry = attackType === "unknown" ? undefined : bundle.types[attackType];
  if (!entry || defenderTypes.length === 0) return 1;
  const { double_damage_to, half_damage_to, no_damage_to } = entry.damage_relations;
  let mult = 1;
  for (const def of defenderTypes) {
    if (no_damage_to.includes(def)) return 0;
    if (double_damage_to.includes(def)) mult *= 2;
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
  filterTrainersForStarter, findDupeEncounter, formatTrainerSectionTitle, getActiveLevelCap,
  getActiveLevelCapInfo, getBadgesEarned, getBossLevelBadge, getDisplayedBossEntries,
  getExcludedRivalCounterparts, getLocationDisplayName, getNextBoss,
  getOrderedTrainerLocationGroups, getRunStarterRootSlug, getTotalBadges, getTrainerRouteQueue,
  getUpNextBossAfterDefeat, hasDefeatedChampion, isBossVictoryPromptEligible, isChampionBoss,
  isFinalChampionBoss, isTrainerExcludedByRivalCounterpart, summarizeRunCounts,
  type ActiveLevelCapInfo, type BossDisplayEntry, type BossLevelBadge, type RunCountsSummary,
  type TrainerLocationGroup, type TrainerRouteQueue,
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

const trainerDisplayNameCache = new WeakMap<Pick<TrainerEntry, "name" | "trainer_class">, string>();

export function formatTrainerDisplayName(trainer: Pick<TrainerEntry, "name" | "trainer_class">): string {
  const cached = trainerDisplayNameCache.get(trainer);
  if (cached !== undefined) return cached;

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
  let result: string;
  if (!cls) {
    result = cleaned ? `${cleaned}${suffix}` : trainer.name;
  } else if (cls.toLowerCase() === "rival" && cleaned && cleaned.toLowerCase() !== "rival") {
    result = `${cleaned}${suffix}`;
  } else if (cleaned.toLowerCase().startsWith(cls.toLowerCase())) {
    result = `${cleaned}${suffix}`;
  } else {
    result = `${cleaned ? `${cls} ${cleaned}` : cls}${suffix}`;
  }
  trainerDisplayNameCache.set(trainer, result);
  return result;
}

export function isGenericRivalName(trainer: Pick<TrainerEntry, "name" | "trainer_class">): boolean {
  const display = formatTrainerDisplayName(trainer);
  const withoutParens = display.replace(/\s*\([^)]*\)/g, "").trim();
  const base = stripLeadingTrainerClass(withoutParens, trainer.trainer_class);
  return base === "" || /^rival(?:\s+\d+)?$/i.test(base);
}

export function formatRivalDisplayName(
  bundle: GameBundle,
  trainer: { name: string; trainer_class?: string | null },
  displayName?: string,
): string {
  const normalized = { name: trainer.name, trainer_class: trainer.trainer_class ?? "" };
  const resolvedDisplay = displayName ?? formatTrainerDisplayName(normalized);
  if (bundle.meta.generation === 4 && isGenericRivalName(normalized)) {
    if (bundle.meta.region === "sinnoh") return "Barry";
    if (bundle.meta.region === "johto" || bundle.meta.id === "heartgold" || bundle.meta.id === "soulsilver") {
      return "Silver";
    }
  }
  return resolvedDisplay;
}

export const formatMethodName = (method: string): string => METHOD_DISPLAY_NAMES[method] ?? titleCaseSlug(method);
export function formatStatName(stat: string): string {
  if (stat === "special-attack") return STAT_LABELS.sp_atk;
  if (stat === "special-defense") return STAT_LABELS.sp_def;
  return STAT_LABELS[stat as StatKey] ?? titleCaseSlug(stat);
}
export { formatGrowthRate };
