import type { DerivedDexIndex } from "../data/dex";
import { getTrainerStarterVariant } from "../data/dex";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type {
  EncounterRecord,
  RunState,
  TrainerProgress,
} from "../types/run";
import {
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
} from "../types/run";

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
 * Resolve the evolutionary family root slug of the player's logged starter in `run`, or `null` if not logged yet.
 */
export function getRunStarterRootSlug(
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
): string | null {
  const rec =
    run.encounters[BUNDLE_STARTER_LOCATION_ID] ??
    run.encounters[STARTER_LOCATION_ID] ??
    null;
  if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) {
    return null;
  }
  return index.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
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

export interface BossDisplayEntry {
  id: string;
  trainer: TrainerEntry;
  /** True when this entry is a starter-dependent rival battle shown as a fallback before a starter is logged. */
  isStarterPlaceholder: boolean;
}

/**
 * Resolve the ordered list of boss cards for the Run overview based on the active toggles:
 * - Default: Gym Leaders only (or all bosses if the game defines no badge gym leaders).
 * - `showLeague`: includes Elite Four & Champion alongside Gym Leaders.
 * - `showStoryBattles`: interleaves Major Story Battles (Rival, Evil Team, Story) in
 *   chronological `story_order`, automatically filtering starter-dependent rival fights to
 *   the player's logged starter (or collapsing to one representative slot if no starter is logged).
 */
export function getDisplayedBossEntries(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  options: { showLeague: boolean; showStoryBattles: boolean },
): BossDisplayEntry[] {
  const baseBosses =
    options.showLeague || index.gymLeaders.length === 0
      ? index.bosses
      : index.gymLeaders;

  const entries: BossDisplayEntry[] = baseBosses.map(({ id, trainer }) => ({
    id,
    trainer,
    isStarterPlaceholder: false,
  }));

  if (!options.showStoryBattles || index.storyBattles.length === 0) {
    return entries;
  }

  const starterRoot = getRunStarterRootSlug(index, run);
  const seenRivalSlots = new Map<string, number>();

  for (const { id, trainer } of index.storyBattles) {
    const variant = getTrainerStarterVariant(id, trainer, bundle);
    if (variant !== null) {
      if (starterRoot !== null) {
        if (variant !== starterRoot) {
          continue;
        }
        entries.push({ id, trainer, isStarterPlaceholder: false });
      } else {
        const slotKey =
          trainer.story_order != null
            ? `order:${trainer.story_order}`
            : `loc:${trainer.location_id ?? id}`;
        const existingIndex = seenRivalSlots.get(slotKey);
        const isBeaten = Boolean(run.beatenTrainers[id]?.beaten);
        if (existingIndex === undefined) {
          seenRivalSlots.set(slotKey, entries.length);
          entries.push({ id, trainer, isStarterPlaceholder: true });
        } else if (
          isBeaten &&
          !run.beatenTrainers[entries[existingIndex].id]?.beaten
        ) {
          entries[existingIndex] = { id, trainer, isStarterPlaceholder: true };
        }
      }
      continue;
    }

    entries.push({ id, trainer, isStarterPlaceholder: false });
  }

  entries.sort((a, b) => {
    const orderA =
      a.trainer.story_order ??
      (a.trainer.boss_order != null ? a.trainer.boss_order * 10 : 9999);
    const orderB =
      b.trainer.story_order ??
      (b.trainer.boss_order != null ? b.trainer.boss_order * 10 : 9999);
    return (
      orderA - orderB ||
      (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999) ||
      a.trainer.name.localeCompare(b.trainer.name)
    );
  });

  return entries;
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
  if (isStarterLocationId(locationId)) {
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
