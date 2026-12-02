import type {
  EvolutionStep,
  GameBundle,
  LocationAreaEntry,
  LocationEntry,
  TrainerEntry,
} from "../types/bundle";
import type {
  EncounterRecord,
  RunState,
  TrainerProgress,
} from "../types/run";
import { STARTER_LOCATION_ID } from "../types/run";

export interface PokemonLocationAppearance {
  locationId: string;
  locationName: string;
  storyOrder: number | null;
  methods: string[];
  minLevel: number;
  maxLevel: number;
}

export interface PokemonMoveLearn {
  pokemonSlug: string;
  methods: string[];
  level?: number;
}

export interface DerivedDexIndex {
  pokemonLocations: Record<string, PokemonLocationAppearance[]>;
  familyRootByPokemon: Record<string, string>;
  familyMembersByRoot: Record<string, string[]>;
  preEvolutionByPokemon: Record<
    string,
    { fromSlug: string; step: EvolutionStep } | null
  >;
  bosses: Array<{ id: string; trainer: TrainerEntry }>;
  gymLeaders: Array<{ id: string; trainer: TrainerEntry }>;
  storyLocations: Array<{ id: string; location: LocationEntry }>;
  pokemonByType: Record<string, string[]>;
  pokemonByAbility: Record<string, string[]>;
  pokemonByMove: Record<string, PokemonMoveLearn[]>;
  trainersByHeldItem: Record<string, string[]>;
}

const METHOD_DISPLAY_NAMES: Record<string, string> = {
  walk: "Grass",
  surf: "Surf",
  "old-rod": "Old Rod",
  "good-rod": "Good Rod",
  "super-rod": "Super Rod",
  "rock-smash": "Rock Smash",
};

const STAT_DISPLAY_NAMES: Record<string, string> = {
  hp: "HP",
  attack: "Attack",
  defense: "Defense",
  sp_atk: "Sp. Atk",
  sp_def: "Sp. Def",
  speed: "Speed",
  "special-attack": "Sp. Atk",
  "special-defense": "Sp. Def",
};

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Return the encounter sub-areas for a location. Multi-area locations (e.g.
 * Route 204 North/South, Mt. Coronet floors) expose distinct `areas`; single-area
 * locations fall back to a single implicit area backed by `location.encounters`.
 */
export function getLocationEncounterAreas(
  location: LocationEntry,
): LocationAreaEntry[] {
  if (location.areas && location.areas.length > 0) {
    return location.areas;
  }
  if (Object.keys(location.encounters).length > 0) {
    return [
      {
        id: "default",
        name: location.name,
        encounters: location.encounters,
      },
    ];
  }
  return [];
}

export function hasLocationEncounters(location: LocationEntry): boolean {
  return getLocationEncounterAreas(location).some((area) =>
    Object.values(area.encounters).some((entries) => entries.length > 0),
  );
}

function buildPokemonLocations(
  bundle: GameBundle,
): Record<string, PokemonLocationAppearance[]> {
  interface MutableAppearance {
    locationId: string;
    locationName: string;
    storyOrder: number | null;
    methods: Set<string>;
    minLevel: number;
    maxLevel: number;
  }

  const byPokemonAndLocation = new Map<string, Map<string, MutableAppearance>>();

  for (const pokemonSlug of Object.keys(bundle.pokemon)) {
    byPokemonAndLocation.set(pokemonSlug, new Map());
  }

  for (const [locationId, location] of Object.entries(bundle.locations)) {
    for (const area of getLocationEncounterAreas(location)) {
      for (const [method, entries] of Object.entries(area.encounters)) {
        for (const entry of entries) {
          let locMap = byPokemonAndLocation.get(entry.pokemon_id);
          if (!locMap) {
            locMap = new Map();
            byPokemonAndLocation.set(entry.pokemon_id, locMap);
          }

          const existing = locMap.get(locationId);
          if (existing) {
            existing.methods.add(method);
            existing.minLevel = Math.min(existing.minLevel, entry.min_level);
            existing.maxLevel = Math.max(existing.maxLevel, entry.max_level);
          } else {
            locMap.set(locationId, {
              locationId,
              locationName: location.name,
              storyOrder: location.story_order,
              methods: new Set([method]),
              minLevel: entry.min_level,
              maxLevel: entry.max_level,
            });
          }
        }
      }
    }
  }

  const result: Record<string, PokemonLocationAppearance[]> = {};
  for (const [pokemonSlug, locMap] of byPokemonAndLocation.entries()) {
    const appearances: PokemonLocationAppearance[] = Array.from(
      locMap.values(),
    ).map((item) => ({
      locationId: item.locationId,
      locationName: item.locationName,
      storyOrder: item.storyOrder,
      methods: Array.from(item.methods),
      minLevel: item.minLevel,
      maxLevel: item.maxLevel,
    }));

    appearances.sort(
      (a, b) =>
        (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) ||
        a.locationName.localeCompare(b.locationName),
    );
    result[pokemonSlug] = appearances;
  }

  return result;
}

function buildEvolutionIndices(bundle: GameBundle): {
  familyRootByPokemon: Record<string, string>;
  familyMembersByRoot: Record<string, string[]>;
  preEvolutionByPokemon: Record<
    string,
    { fromSlug: string; step: EvolutionStep } | null
  >;
} {
  const defaultFormBySpecies: Record<string, string> = {};
  for (const [slug, pokemon] of Object.entries(bundle.pokemon)) {
    const existing = defaultFormBySpecies[pokemon.species_slug];
    if (!existing || pokemon.is_default_form) {
      defaultFormBySpecies[pokemon.species_slug] = slug;
    }
  }

  const preEvolutionByPokemon: Record<
    string,
    { fromSlug: string; step: EvolutionStep } | null
  > = {};
  for (const slug of Object.keys(bundle.pokemon)) {
    preEvolutionByPokemon[slug] = null;
  }

  for (const [fromSlug, pokemon] of Object.entries(bundle.pokemon)) {
    for (const step of pokemon.evolutions) {
      const targetSlug =
        step.to_species in bundle.pokemon
          ? step.to_species
          : defaultFormBySpecies[step.to_species];
      if (!targetSlug || !(targetSlug in bundle.pokemon)) {
        continue;
      }

      const current = preEvolutionByPokemon[targetSlug];
      if (
        !current ||
        (pokemon.is_default_form && !bundle.pokemon[current.fromSlug]?.is_default_form)
      ) {
        preEvolutionByPokemon[targetSlug] = { fromSlug, step };
      }
    }
  }

  // Alternate forms (e.g. wormadam-sandy) share their species_slug's pre-evolution.
  for (const [slug, pokemon] of Object.entries(bundle.pokemon)) {
    if (preEvolutionByPokemon[slug]) {
      continue;
    }
    const defaultSlug = defaultFormBySpecies[pokemon.species_slug];
    if (defaultSlug && preEvolutionByPokemon[defaultSlug]) {
      preEvolutionByPokemon[slug] = preEvolutionByPokemon[defaultSlug];
    }
  }

  const familyRootByPokemon: Record<string, string> = {};
  const familyMembersByRoot: Record<string, string[]> = {};

  for (const [slug, pokemon] of Object.entries(bundle.pokemon)) {
    let current = defaultFormBySpecies[pokemon.species_slug] ?? slug;
    const visited = new Set<string>();

    while (preEvolutionByPokemon[current] && !visited.has(current)) {
      visited.add(current);
      const parentSlug = preEvolutionByPokemon[current]!.fromSlug;
      const parentEntry = bundle.pokemon[parentSlug];
      current = parentEntry
        ? (defaultFormBySpecies[parentEntry.species_slug] ?? parentSlug)
        : parentSlug;
    }

    familyRootByPokemon[slug] = current;
    if (!familyMembersByRoot[current]) {
      familyMembersByRoot[current] = [];
    }
    familyMembersByRoot[current].push(slug);
  }

  return {
    familyRootByPokemon,
    familyMembersByRoot,
    preEvolutionByPokemon,
  };
}

function buildReverseIndices(bundle: GameBundle): {
  pokemonByType: Record<string, string[]>;
  pokemonByAbility: Record<string, string[]>;
  pokemonByMove: Record<string, PokemonMoveLearn[]>;
  trainersByHeldItem: Record<string, string[]>;
} {
  const pokemonByType: Record<string, string[]> = {};
  const pokemonByAbility: Record<string, string[]> = {};
  const pokemonByMove: Record<string, PokemonMoveLearn[]> = {};
  const trainersByHeldItem: Record<string, string[]> = {};

  for (const [slug, pokemon] of Object.entries(bundle.pokemon)) {
    for (const typeSlug of new Set(pokemon.types)) {
      if (!pokemonByType[typeSlug]) {
        pokemonByType[typeSlug] = [];
      }
      pokemonByType[typeSlug].push(slug);
    }

    for (const abilitySlug of new Set(pokemon.abilities)) {
      if (!pokemonByAbility[abilitySlug]) {
        pokemonByAbility[abilitySlug] = [];
      }
      pokemonByAbility[abilitySlug].push(slug);
    }

    const moveLearning = new Map<
      string,
      { methods: Set<string>; level?: number }
    >();

    const recordMove = (
      moveSlug: string,
      method: string,
      level?: number,
    ): void => {
      let info = moveLearning.get(moveSlug);
      if (!info) {
        info = { methods: new Set<string>() };
        moveLearning.set(moveSlug, info);
      }
      info.methods.add(method);
      if (level !== undefined) {
        info.level =
          info.level === undefined ? level : Math.min(info.level, level);
      }
    };

    for (const lvlMove of pokemon.learnset.level_up) {
      recordMove(lvlMove.move, "level-up", lvlMove.level);
    }
    for (const moveSlug of pokemon.learnset.machine) {
      recordMove(moveSlug, "machine");
    }
    for (const moveSlug of pokemon.learnset.tutor) {
      recordMove(moveSlug, "tutor");
    }
    for (const moveSlug of pokemon.learnset.egg) {
      recordMove(moveSlug, "egg");
    }

    for (const [moveSlug, info] of moveLearning.entries()) {
      if (!pokemonByMove[moveSlug]) {
        pokemonByMove[moveSlug] = [];
      }
      const entry: PokemonMoveLearn = {
        pokemonSlug: slug,
        methods: Array.from(info.methods),
      };
      if (info.level !== undefined) {
        entry.level = info.level;
      }
      pokemonByMove[moveSlug].push(entry);
    }
  }

  for (const [trainerId, trainer] of Object.entries(bundle.trainers)) {
    const heldItems = new Set<string>();
    for (const mon of trainer.party) {
      if (mon.held_item) {
        heldItems.add(mon.held_item);
      }
    }
    for (const itemSlug of heldItems) {
      if (!trainersByHeldItem[itemSlug]) {
        trainersByHeldItem[itemSlug] = [];
      }
      trainersByHeldItem[itemSlug].push(trainerId);
    }
  }

  return {
    pokemonByType,
    pokemonByAbility,
    pokemonByMove,
    trainersByHeldItem,
  };
}

/**
 * Build derived lookup indices and sorted progression lists from a loaded `GameBundle`.
 */
export function buildDerivedDexIndex(bundle: GameBundle): DerivedDexIndex {
  const pokemonLocations = buildPokemonLocations(bundle);
  const {
    familyRootByPokemon,
    familyMembersByRoot,
    preEvolutionByPokemon,
  } = buildEvolutionIndices(bundle);
  const {
    pokemonByType,
    pokemonByAbility,
    pokemonByMove,
    trainersByHeldItem,
  } = buildReverseIndices(bundle);

  const bosses = Object.entries(bundle.trainers)
    .filter(([, trainer]) => trainer.is_boss)
    .map(([id, trainer]) => ({ id, trainer }))
    .sort(
      (a, b) =>
        (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999) ||
        a.trainer.name.localeCompare(b.trainer.name),
    );

  const gymLeaders = bosses
    .filter(({ trainer }) => trainer.badge_number !== null)
    .sort(
      (a, b) =>
        (a.trainer.badge_number ?? 999) - (b.trainer.badge_number ?? 999) ||
        (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999),
    );

  const storyLocations = Object.entries(bundle.locations)
    .filter(
      ([, location]) =>
        location.is_encounter_area || location.story_order !== null,
    )
    .map(([id, location]) => ({ id, location }))
    .sort(
      (a, b) =>
        (a.location.story_order ?? 9999) - (b.location.story_order ?? 9999) ||
        a.location.name.localeCompare(b.location.name),
    );

  return {
    pokemonLocations,
    familyRootByPokemon,
    familyMembersByRoot,
    preEvolutionByPokemon,
    bosses,
    gymLeaders,
    storyLocations,
    pokemonByType,
    pokemonByAbility,
    pokemonByMove,
    trainersByHeldItem,
  };
}

/**
 * Compute the type effectiveness multiplier of `attackType` against `defenderTypes`.
 * Returns `1` for `"unknown"` or missing types.
 */
export function getTypeEffectiveness(
  bundle: GameBundle,
  attackType: string,
  defenderTypes: string[],
): number {
  if (attackType === "unknown") {
    return 1;
  }
  const typeEntry = bundle.types[attackType];
  if (!typeEntry || defenderTypes.length === 0) {
    return 1;
  }

  const { double_damage_to, half_damage_to, no_damage_to } =
    typeEntry.damage_relations;

  let multiplier = 1;
  for (const defType of defenderTypes) {
    if (no_damage_to.includes(defType)) {
      multiplier *= 0;
    } else if (double_damage_to.includes(defType)) {
      multiplier *= 2;
    } else if (half_damage_to.includes(defType)) {
      multiplier *= 0.5;
    }
  }
  return multiplier;
}

/**
 * Compute defensive damage multipliers for every type in `bundle.types` against `defenderTypes`.
 */
export function getDefensiveMatchups(
  bundle: GameBundle,
  defenderTypes: string[],
): Record<string, number> {
  const matchups: Record<string, number> = {};
  for (const attackType of Object.keys(bundle.types)) {
    matchups[attackType] = getTypeEffectiveness(
      bundle,
      attackType,
      defenderTypes,
    );
  }
  return matchups;
}

/**
 * Return the next unbeaten Gym Leader, or if all Gym Leaders are beaten, the next unbeaten boss.
 */
export function getNextBoss(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): { id: string; trainer: TrainerEntry } | null {
  const nextGym = index.gymLeaders.find(
    (entry) => !beatenTrainers[entry.id]?.beaten,
  );
  if (nextGym) {
    return nextGym;
  }
  return (
    index.bosses.find((entry) => !beatenTrainers[entry.id]?.beaten) ?? null
  );
}

/**
 * Return the active Nuzlocke level cap from the next unbeaten boss, or `null` if none.
 */
export function getActiveLevelCap(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): number | null {
  const nextBoss = getNextBoss(index, beatenTrainers);
  return nextBoss?.trainer.level_cap ?? null;
}

/**
 * Count the number of Gym Leaders marked as beaten in the current run.
 */
export function getBadgesEarned(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): number {
  let count = 0;
  for (const gym of index.gymLeaders) {
    if (beatenTrainers[gym.id]?.beaten) {
      count += 1;
    }
  }
  return count;
}

/**
 * Find an already-caught encounter in the same evolutionary family as `pokemonSlug`.
 */
export function findDupeEncounter(
  index: DerivedDexIndex,
  encounters: Record<string, EncounterRecord>,
  pokemonSlug: string,
): EncounterRecord | null {
  const targetRoot = index.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  for (const record of Object.values(encounters)) {
    if (record.outcome !== "caught" || !record.pokemonSlug) {
      continue;
    }
    const recordRoot =
      index.familyRootByPokemon[record.pokemonSlug] ?? record.pokemonSlug;
    if (recordRoot === targetRoot) {
      return record;
    }
  }
  return null;
}

/**
 * Return the base starter Pokémon slugs defined for this game (from `bundle.locations.starter.encounters`).
 */
export function getGameStarterSlugs(bundle: GameBundle): string[] {
  const starterLoc = bundle.locations["starter"];
  if (!starterLoc) {
    return [];
  }
  const slugs = new Set<string>();
  for (const entries of Object.values(starterLoc.encounters)) {
    for (const entry of entries) {
      slugs.add(entry.pokemon_id);
    }
  }
  return Array.from(slugs);
}

/**
 * Resolve the evolutionary family root slug of the player's logged starter in `run`, or `null` if not logged yet.
 */
export function getRunStarterRootSlug(
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
): string | null {
  const rec =
    run.encounters["starter"] ?? run.encounters[STARTER_LOCATION_ID] ?? null;
  if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) {
    return null;
  }
  return index.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
}

/**
 * Detect whether a trainer entry is a starter-dependent rival variant (e.g. `2 (Chimchar, R203)`).
 * Returns the player-starter root slug this trainer corresponds to, or `null` if starter-independent.
 */
export function getTrainerStarterVariant(
  trainerId: string,
  trainer: TrainerEntry,
  bundle: GameBundle,
): string | null {
  const starterSlugs = getGameStarterSlugs(bundle);
  if (starterSlugs.length === 0) {
    return null;
  }

  // Match parenthetical starter label in trainer name, e.g. "(Chimchar, R203)" or "(Piplup)"
  const parenMatches = trainer.name.match(/\(([^)]+)\)/g);
  if (parenMatches) {
    for (const rawParen of parenMatches) {
      const tokens = rawParen
        .slice(1, -1)
        .toLowerCase()
        .split(/[\s,/]+/)
        .filter(Boolean);
      for (const starter of starterSlugs) {
        if (tokens.includes(starter)) {
          return starter;
        }
      }
    }
  }

  // Fallback: match slug segment in trainer ID (e.g. `rival-2-chimchar-r203`)
  const idParts = trainerId.toLowerCase().split("-");
  if (idParts.includes("rival")) {
    for (const starter of starterSlugs) {
      if (idParts.includes(starter)) {
        return starter;
      }
    }
  }

  return null;
}

/**
 * Filter a list of trainer IDs using the player's logged starter so starter-dependent rival variants
 * are not duplicated on a route or in the Damage Calculator route queue.
 * If no starter has been logged yet, all trainers are preserved.
 */
export function filterTrainersForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
  trainerIds: string[],
): string[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  if (!starterRoot) {
    return trainerIds;
  }
  return trainerIds.filter((tid) => {
    const trainer = bundle.trainers[tid];
    if (!trainer) return false;
    const variant = getTrainerStarterVariant(tid, trainer, bundle);
    return variant === null || variant === starterRoot;
  });
}

/**
 * Format a trainer's clean player-facing display name:
 * - Strips parenthetical starter/location qualifiers like "(Chimchar, R203)"
 * - Simplifies numbered rival labels like "Rival 2" to "Rival"
 * - Prepends `trainer_class` when not already present (e.g. "Youngster Michael", "Lass Kaitlin")
 */
export function formatTrainerDisplayName(
  trainer: Pick<TrainerEntry, "name" | "trainer_class">,
): string {
  let cleaned = trainer.name.replace(/\s*\([^)]*\)/g, "").trim();
  if (/^rival\s+\d+$/i.test(cleaned)) {
    cleaned = "Rival";
  }
  const galacticCommanderMatch = cleaned.match(/^(jupiter|mars|saturn)(?:\s+\d+)?$/i);
  const galacticBossMatch = cleaned.match(/^cyrus(?:\s+\d+)?$/i);
  let cls = trainer.trainer_class.trim();
  if (galacticCommanderMatch) {
    cleaned =
      galacticCommanderMatch[1].charAt(0).toUpperCase() +
      galacticCommanderMatch[1].slice(1).toLowerCase();
    if (!cls) {
      cls = "Commander";
    }
  } else if (galacticBossMatch) {
    cleaned = "Cyrus";
    if (!cls) {
      cls = "Galactic Boss";
    }
  }
  if (!cls) {
    return cleaned || trainer.name;
  }
  if (cleaned.toLowerCase().startsWith(cls.toLowerCase())) {
    return cleaned;
  }
  return cleaned ? `${cls} ${cleaned}` : cls;
}

export interface TrainerRouteQueue {
  title: string;
  trainerIds: string[];
}

/**
 * Resolve the flippable Calc trainer queue for a given trainer:
 * - Elite Four / Champion bosses share the "Elite Four & Champion" gauntlet queue.
 * - Any trainer associated with a location returns that location's starter-filtered
 *   trainer list so the user can flip through the entire route or gym in Calc.
 */
export function getTrainerRouteQueue(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
  trainerId: string,
): TrainerRouteQueue | null {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) {
    return null;
  }

  const leagueBossIds = dexIndex.bosses
    .filter(
      ({ trainer: boss }) =>
        boss.trainer_class === "Elite Four" ||
        boss.trainer_class === "Champion",
    )
    .map(({ id }) => id);
  if (leagueBossIds.length > 1 && leagueBossIds.includes(trainerId)) {
    return { title: "Elite Four & Champion", trainerIds: leagueBossIds };
  }

  const location =
    (trainer.location_id ? bundle.locations[trainer.location_id] : undefined) ??
    Object.values(bundle.locations).find((loc) =>
      loc.trainer_ids.includes(trainerId),
    );
  if (!location || location.trainer_ids.length === 0) {
    return null;
  }

  const visibleTrainerIds = filterTrainersForStarter(
    bundle,
    dexIndex,
    run,
    location.trainer_ids,
  );
  if (visibleTrainerIds.length === 0) {
    return null;
  }

  return {
    title: location.name,
    trainerIds: visibleTrainerIds.includes(trainerId)
      ? visibleTrainerIds
      : [trainerId, ...visibleTrainerIds],
  };
}

/**
 * Resolve a human-readable location name for any encounter `locationId`,
 * checking starter slots, `bundle.locations`, and user-added `run.customLocations`.
 */
export function getLocationDisplayName(
  bundle: GameBundle,
  run: Pick<RunState, "customLocations">,
  locationId: string,
): string {
  if (locationId === STARTER_LOCATION_ID || locationId === "starter") {
    return "Starter";
  }
  const bundleLoc = bundle.locations[locationId];
  if (bundleLoc) {
    return bundleLoc.name;
  }
  const customLoc = run.customLocations?.find((loc) => loc.id === locationId);
  if (customLoc) {
    return customLoc.name;
  }
  return locationId;
}

/**
 * Format an encounter method slug into a human-readable label.
 */
export function formatMethodName(method: string): string {
  return METHOD_DISPLAY_NAMES[method] ?? toTitleCase(method);
}

/**
 * Format a stat key or slug into a human-readable label.
 */
export function formatStatName(stat: string): string {
  return STAT_DISPLAY_NAMES[stat] ?? toTitleCase(stat);
}

/**
 * Format a Pokémon growth-rate slug into a human-readable label.
 */
export function formatGrowthRate(rate: string): string {
  return toTitleCase(rate);
}
