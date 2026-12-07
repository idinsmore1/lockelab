import type { DerivedDexIndex } from "../data/dex";
import { getTrainerStarterVariant, isMajorStoryBattle } from "../data/dex";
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
  context?: {
    bundle: GameBundle;
    run: Pick<RunState, "encounters" | "beatenTrainers">;
  },
): { id: string; trainer: TrainerEntry } | null {
  const nextGym = index.gymLeaders.find(
    (entry) => !beatenTrainers[entry.id]?.beaten,
  );
  if (nextGym) {
    return nextGym;
  }
  const bosses = context
    ? filterBossesForStarter(context.bundle, index, context.run, index.bosses)
    : index.bosses;
  const next = bosses.find((entry) => !beatenTrainers[entry.id]?.beaten);
  return next ? { id: next.id, trainer: next.trainer } : null;
}

export interface ActiveLevelCapInfo {
  cap: number;
  trainerId: string;
  trainer: TrainerEntry;
}

function getTrainerCapLevel(trainer: TrainerEntry): number | null {
  if (trainer.level_cap !== null) {
    return trainer.level_cap;
  }
  if (trainer.party.length === 0) {
    return null;
  }
  return Math.max(...trainer.party.map((mon) => mon.level));
}

function isEliteFourBoss(trainer: TrainerEntry): boolean {
  return (
    trainer.boss_category === "elite_four" ||
    trainer.trainer_class === "Elite Four"
  );
}

export function isChampionBoss(trainer: TrainerEntry): boolean {
  return (
    trainer.boss_category === "champion" ||
    trainer.trainer_class === "Champion"
  );
}

/**
 * Return true if defeating this trainer should optionally prompt to log the winning team
 * (any Gym Leader, Elite Four, Champion, or major story battle).
 */
export function isBossVictoryPromptEligible(
  trainer: Pick<TrainerEntry, "is_boss" | "boss_category">,
): boolean {
  return trainer.is_boss || isMajorStoryBattle(trainer);
}

/**
 * Return true if marking `trainerId` as beaten completes the game's Champion / final gauntlet.
 */
export function isFinalChampionBoss(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  trainerId: string,
): boolean {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) {
    return false;
  }
  if (isChampionBoss(trainer)) {
    return true;
  }
  const nextBeaten: Record<string, TrainerProgress> = {
    ...run.beatenTrainers,
    [trainerId]: { ...(run.beatenTrainers[trainerId] ?? { beaten: false }), beaten: true },
  };
  const filteredBosses = filterBossesForStarter(
    bundle,
    index,
    { encounters: run.encounters, beatenTrainers: nextBeaten },
    index.bosses,
  );
  if (filteredBosses.length === 0) {
    return false;
  }
  const lastBoss = filteredBosses[filteredBosses.length - 1];
  return (
    lastBoss.id === trainerId &&
    filteredBosses.every(({ id }) => Boolean(nextBeaten[id]?.beaten))
  );
}

/**
 * Return true if the run has defeated the Champion (or cleared the final boss gauntlet).
 */
export function hasDefeatedChampion(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers" | "hallOfFame">,
): boolean {
  if (
    index.bosses.some(
      ({ id, trainer }) =>
        isChampionBoss(trainer) && Boolean(run.beatenTrainers[id]?.beaten),
    )
  ) {
    return true;
  }

  const filteredBosses = filterBossesForStarter(
    bundle,
    index,
    run,
    index.bosses,
  );
  if (
    filteredBosses.length > 0 &&
    filteredBosses.every(({ id }) => Boolean(run.beatenTrainers[id]?.beaten))
  ) {
    return true;
  }

  return Boolean(run.hallOfFame);
}

function getNextEligibleRivalBattle(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  minStoryOrderExclusive: number,
): { id: string; trainer: TrainerEntry } | null {
  const starterRoot = getRunStarterRootSlug(index, run);
  const rivalSlots = new Map<string, { id: string; trainer: TrainerEntry }>();

  for (const entry of index.storyBattles) {
    if (entry.trainer.boss_category !== "rival") {
      continue;
    }
    const order = entry.trainer.story_order ?? 9999;
    if (order <= minStoryOrderExclusive) {
      continue;
    }

    const variant = getTrainerStarterVariant(entry.id, entry.trainer, bundle);
    if (variant !== null) {
      if (starterRoot !== null) {
        if (variant !== starterRoot) {
          continue;
        }
        const slotKey =
          entry.trainer.story_order != null
            ? `order:${entry.trainer.story_order}`
            : entry.id;
        rivalSlots.set(slotKey, entry);
      } else {
        const slotKey =
          entry.trainer.story_order != null
            ? `order:${entry.trainer.story_order}`
            : `loc:${entry.trainer.location_id ?? entry.id}`;
        const existing = rivalSlots.get(slotKey);
        if (
          !existing ||
          (run.beatenTrainers[entry.id]?.beaten &&
            !run.beatenTrainers[existing.id]?.beaten)
        ) {
          rivalSlots.set(slotKey, entry);
        }
      }
    } else {
      rivalSlots.set(entry.id, entry);
    }
  }

  for (const entry of rivalSlots.values()) {
    if (!run.beatenTrainers[entry.id]?.beaten) {
      return entry;
    }
  }
  return null;
}

/**
 * Resolve the active Nuzlocke level cap and the boss/rival defining it, respecting
 * the run's configured level cap rules (`level-caps`, `rival-level-caps`, `final-e4-level-cap`).
 */
export function getActiveLevelCapInfo(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers" | "rules">,
): ActiveLevelCapInfo | null {
  const hasGymCap = run.rules.includes("level-caps");
  const hasRivalCap = run.rules.includes("rival-level-caps");
  const hasFinalE4Cap = run.rules.includes("final-e4-level-cap");

  if (!hasGymCap && !hasRivalCap && !hasFinalE4Cap) {
    return null;
  }

  let lastBeatenGymOrder = -1;
  for (const gym of index.gymLeaders) {
    if (run.beatenTrainers[gym.id]?.beaten && gym.trainer.story_order != null) {
      lastBeatenGymOrder = Math.max(lastBeatenGymOrder, gym.trainer.story_order);
    }
  }

  const nextGym =
    index.gymLeaders.find((entry) => !run.beatenTrainers[entry.id]?.beaten) ??
    null;

  const nextRival = hasRivalCap
    ? getNextEligibleRivalBattle(bundle, index, run, lastBeatenGymOrder)
    : null;

  // Before the Elite Four: Gym Leader and/or Rival caps
  if (nextGym) {
    if (
      nextRival &&
      (!hasGymCap ||
        (nextRival.trainer.story_order ?? 9999) <
          (nextGym.trainer.story_order ?? 9999))
    ) {
      const cap = getTrainerCapLevel(nextRival.trainer);
      if (cap !== null) {
        return { cap, trainerId: nextRival.id, trainer: nextRival.trainer };
      }
    }
    if (hasGymCap) {
      const cap = getTrainerCapLevel(nextGym.trainer);
      if (cap !== null) {
        return { cap, trainerId: nextGym.id, trainer: nextGym.trainer };
      }
    }
    return null;
  }

  // All Gym Leaders defeated: check pre-League Rival cap first (e.g., Barry at Pokémon League)
  const leagueBosses = filterBossesForStarter(
    bundle,
    index,
    run,
    index.bosses.filter(
      ({ trainer }) => isEliteFourBoss(trainer) || isChampionBoss(trainer),
    ),
  );
  const firstLeagueOrder = leagueBosses.reduce(
    (min, entry) => Math.min(min, entry.trainer.story_order ?? 9999),
    9999,
  );
  if (
    nextRival &&
    (nextRival.trainer.story_order ?? 9999) < firstLeagueOrder
  ) {
    const cap = getTrainerCapLevel(nextRival.trainer);
    if (cap !== null) {
      return { cap, trainerId: nextRival.id, trainer: nextRival.trainer };
    }
  }

  // Elite Four & Champion phase
  const nextLeagueBoss =
    leagueBosses.find((entry) => !run.beatenTrainers[entry.id]?.beaten) ?? null;
  if (!nextLeagueBoss) {
    return null;
  }

  if (hasFinalE4Cap) {
    const e4Members = leagueBosses.filter(({ trainer }) =>
      isEliteFourBoss(trainer),
    );
    const finalE4 = e4Members[e4Members.length - 1] ?? nextLeagueBoss;
    const cap = getTrainerCapLevel(finalE4.trainer);
    if (cap !== null) {
      return { cap, trainerId: finalE4.id, trainer: finalE4.trainer };
    }
  }

  if (hasGymCap) {
    const cap = getTrainerCapLevel(nextLeagueBoss.trainer);
    if (cap !== null) {
      return {
        cap,
        trainerId: nextLeagueBoss.id,
        trainer: nextLeagueBoss.trainer,
      };
    }
  }

  return null;
}

/**
 * Return the active Nuzlocke level cap from the next unbeaten boss (respecting run level-cap rules
 * when `context` is provided), or `null` if none.
 */
export function getActiveLevelCap(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  context?: {
    bundle: GameBundle;
    run: Pick<RunState, "encounters" | "beatenTrainers" | "rules">;
  },
): number | null {
  if (context) {
    return getActiveLevelCapInfo(context.bundle, index, context.run)?.cap ?? null;
  }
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

function filterBossesForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  candidates: Array<{ id: string; trainer: TrainerEntry }>,
): BossDisplayEntry[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  const seenIds = new Set<string>();
  const seenSlots = new Map<string, number>();
  const entries: BossDisplayEntry[] = [];

  for (const { id, trainer } of candidates) {
    if (seenIds.has(id)) {
      continue;
    }

    const variant = getTrainerStarterVariant(id, trainer, bundle);
    if (variant !== null) {
      if (starterRoot !== null) {
        if (variant !== starterRoot) {
          continue;
        }
        seenIds.add(id);
        entries.push({ id, trainer, isStarterPlaceholder: false });
      } else {
        const slotKey =
          trainer.story_order != null
            ? `order:${trainer.story_order}`
            : trainer.boss_order != null
              ? `boss:${trainer.boss_order}`
              : `loc:${trainer.location_id ?? id}`;
        const existingIndex = seenSlots.get(slotKey);
        const isBeaten = Boolean(run.beatenTrainers[id]?.beaten);
        if (existingIndex === undefined) {
          seenIds.add(id);
          seenSlots.set(slotKey, entries.length);
          entries.push({ id, trainer, isStarterPlaceholder: true });
        } else if (
          isBeaten &&
          !run.beatenTrainers[entries[existingIndex].id]?.beaten
        ) {
          seenIds.delete(entries[existingIndex].id);
          seenIds.add(id);
          entries[existingIndex] = { id, trainer, isStarterPlaceholder: true };
        }
      }
      continue;
    }

    seenIds.add(id);
    entries.push({ id, trainer, isStarterPlaceholder: false });
  }

  return entries;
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

  if (!options.showStoryBattles || index.storyBattles.length === 0) {
    return filterBossesForStarter(bundle, index, run, baseBosses);
  }

  const entries = filterBossesForStarter(bundle, index, run, [
    ...baseBosses,
    ...index.storyBattles,
  ]);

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

/**
 * Resolve the "Up Next" boss battle immediately after marking `defeatedTrainerId` as defeated.
 * Always considers all boss categories (Gym Leaders, Rivals, Evil Team, Story, Elite Four,
 * Champion) in chronological progression order, regardless of active level-cap rules or
 * Run overview display toggles. Returns `null` if the defeated trainer is not a boss / major
 * story battle, or if no unbeaten boss remains.
 */
export function getUpNextBossAfterDefeat(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  defeatedTrainerId: string,
): { id: string; trainer: TrainerEntry } | null {
  const defeatedTrainer = bundle.trainers[defeatedTrainerId];
  if (
    !defeatedTrainer ||
    (!defeatedTrainer.is_boss && !isMajorStoryBattle(defeatedTrainer))
  ) {
    return null;
  }

  const nextBeaten: Record<string, TrainerProgress> = {
    ...run.beatenTrainers,
    [defeatedTrainerId]: {
      ...run.beatenTrainers[defeatedTrainerId],
      beaten: true,
    },
  };

  const candidates = getDisplayedBossEntries(
    bundle,
    index,
    { encounters: run.encounters, beatenTrainers: nextBeaten },
    {
      showLeague: true,
      showStoryBattles: true,
    },
  );

  const defeatedOrder =
    defeatedTrainer.story_order ??
    (defeatedTrainer.boss_order != null
      ? defeatedTrainer.boss_order * 10
      : -1);

  const nextAfter = candidates.find((entry) => {
    if (nextBeaten[entry.id]?.beaten) {
      return false;
    }
    const entryOrder =
      entry.trainer.story_order ??
      (entry.trainer.boss_order != null ? entry.trainer.boss_order * 10 : 9999);
    return entryOrder > defeatedOrder;
  });

  if (nextAfter) {
    return { id: nextAfter.id, trainer: nextAfter.trainer };
  }

  const firstRemaining = candidates.find(
    (entry) => !nextBeaten[entry.id]?.beaten,
  );
  return firstRemaining
    ? { id: firstRemaining.id, trainer: firstRemaining.trainer }
    : null;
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
  run: Pick<RunState, "encounters"> & Partial<Pick<RunState, "beatenTrainers">>,
  trainerId: string,
): TrainerRouteQueue | null {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) {
    return null;
  }

  const rawLeagueBosses = dexIndex.bosses.filter(
    ({ trainer: boss }) => isEliteFourBoss(boss) || isChampionBoss(boss),
  );
  const filteredLeagueBosses = filterBossesForStarter(
    bundle,
    dexIndex,
    { encounters: run.encounters, beatenTrainers: run.beatenTrainers ?? {} },
    rawLeagueBosses,
  );
  const leagueBossIds = filteredLeagueBosses.map(({ id }) => id);
  if (
    leagueBossIds.length > 1 &&
    (leagueBossIds.includes(trainerId) ||
      rawLeagueBosses.some(({ id }) => id === trainerId))
  ) {
    if (
      !leagueBossIds.includes(trainerId) &&
      getRunStarterRootSlug(dexIndex, run) === null
    ) {
      const targetVariant = getTrainerStarterVariant(trainerId, trainer, bundle);
      const targetSlot =
        trainer.story_order ?? trainer.boss_order ?? trainer.location_id;
      const adjustedIds = filteredLeagueBosses.map(({ id, trainer: boss }) => {
        if (
          targetVariant !== null &&
          getTrainerStarterVariant(id, boss, bundle) !== null &&
          (boss.story_order ?? boss.boss_order ?? boss.location_id) === targetSlot
        ) {
          return trainerId;
        }
        return id;
      });
      if (adjustedIds.includes(trainerId)) {
        return { title: "Elite Four & Champion", trainerIds: adjustedIds };
      }
    }
    if (leagueBossIds.includes(trainerId)) {
      return { title: "Elite Four & Champion", trainerIds: leagueBossIds };
    }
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
