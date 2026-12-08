import type { DerivedDexIndex } from "../data/dex";
import { getTrainerStarterVariant, isMajorStoryBattle } from "../data/dex";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState, TrainerProgress } from "../types/run";
import {
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
} from "../types/run";

export interface ActiveLevelCapInfo {
  cap: number;
  trainerId: string;
  trainer: TrainerEntry;
}

export interface BossDisplayEntry {
  id: string;
  trainer: TrainerEntry;
  isStarterPlaceholder: boolean;
}

export interface TrainerRouteQueue {
  title: string;
  trainerIds: string[];
}

const getTrainerCapLevel = (trainer: TrainerEntry): number | null =>
  trainer.level_cap !== null
    ? trainer.level_cap
    : trainer.party.length === 0
      ? null
      : Math.max(...trainer.party.map((m) => m.level));

const capInfoFor = (
  entry: { id: string; trainer: TrainerEntry } | null | undefined,
): ActiveLevelCapInfo | null => {
  if (!entry) return null;
  const cap = getTrainerCapLevel(entry.trainer);
  return cap !== null ? { cap, trainerId: entry.id, trainer: entry.trainer } : null;
};

const isEliteFourBoss = (t: TrainerEntry): boolean =>
  t.boss_category === "elite_four" || t.trainer_class === "Elite Four";

export function isChampionBoss(trainer: TrainerEntry): boolean {
  return trainer.boss_category === "champion" || trainer.trainer_class === "Champion";
}

const isLeagueBoss = (t: TrainerEntry): boolean => isEliteFourBoss(t) || isChampionBoss(t);

const bossSortOrder = (t: TrainerEntry, fallback = 9999): number =>
  t.story_order ?? (t.boss_order != null ? t.boss_order * 10 : fallback);

const starterSlotKey = (id: string, t: TrainerEntry, includeBossOrder = true): string =>
  t.story_order != null
    ? `order:${t.story_order}`
    : includeBossOrder && t.boss_order != null
      ? `boss:${t.boss_order}`
      : `loc:${t.location_id ?? id}`;

export function isBossVictoryPromptEligible(
  trainer: Pick<TrainerEntry, "is_boss" | "boss_category">,
): boolean {
  return trainer.is_boss || isMajorStoryBattle(trainer);
}

/** Return the next unbeaten Gym Leader, or if all Gym Leaders are beaten, the next unbeaten boss. */
export function getNextBoss(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  context?: { bundle: GameBundle; run: Pick<RunState, "encounters" | "beatenTrainers"> },
): { id: string; trainer: TrainerEntry } | null {
  const nextGym = index.gymLeaders.find((e) => !beatenTrainers[e.id]?.beaten);
  if (nextGym) return nextGym;
  const bosses = context
    ? filterBossesForStarter(context.bundle, index, context.run, index.bosses)
    : index.bosses;
  const next = bosses.find((e) => !beatenTrainers[e.id]?.beaten);
  return next ? { id: next.id, trainer: next.trainer } : null;
}

export function isFinalChampionBoss(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  trainerId: string,
): boolean {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return false;
  if (isChampionBoss(trainer)) return true;
  const nextBeaten: Record<string, TrainerProgress> = {
    ...run.beatenTrainers,
    [trainerId]: { ...(run.beatenTrainers[trainerId] ?? { beaten: false }), beaten: true },
  };
  const bosses = filterBossesForStarter(
    bundle,
    index,
    { encounters: run.encounters, beatenTrainers: nextBeaten },
    index.bosses,
  );
  return (
    bosses.length > 0 &&
    bosses[bosses.length - 1].id === trainerId &&
    bosses.every(({ id }) => Boolean(nextBeaten[id]?.beaten))
  );
}

export function hasDefeatedChampion(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers" | "hallOfFame">,
): boolean {
  if (index.bosses.some(({ id, trainer }) => isChampionBoss(trainer) && run.beatenTrainers[id]?.beaten)) {
    return true;
  }
  const bosses = filterBossesForStarter(bundle, index, run, index.bosses);
  return (
    (bosses.length > 0 && bosses.every(({ id }) => Boolean(run.beatenTrainers[id]?.beaten))) ||
    Boolean(run.hallOfFame)
  );
}

function getNextEligibleRivalBattle(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  minStoryOrderExclusive: number,
): { id: string; trainer: TrainerEntry } | null {
  const rivals = index.storyBattles.filter(
    (e) => e.trainer.boss_category === "rival" && (e.trainer.story_order ?? 9999) > minStoryOrderExclusive,
  );
  const filtered = filterBossesForStarter(bundle, index, run, rivals, false);
  const next = filtered.find((e) => !run.beatenTrainers[e.id]?.beaten);
  return next ? { id: next.id, trainer: next.trainer } : null;
}

export function getActiveLevelCapInfo(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers" | "rules">,
): ActiveLevelCapInfo | null {
  const hasGymCap = run.rules.includes("level-caps");
  const hasRivalCap = run.rules.includes("rival-level-caps");
  const hasFinalE4Cap = run.rules.includes("final-e4-level-cap");
  if (!hasGymCap && !hasRivalCap && !hasFinalE4Cap) return null;

  let lastBeatenGymOrder = -1;
  for (const gym of index.gymLeaders) {
    if (run.beatenTrainers[gym.id]?.beaten && gym.trainer.story_order != null) {
      lastBeatenGymOrder = Math.max(lastBeatenGymOrder, gym.trainer.story_order);
    }
  }

  const nextGym = index.gymLeaders.find((e) => !run.beatenTrainers[e.id]?.beaten) ?? null;
  const nextRival = hasRivalCap
    ? getNextEligibleRivalBattle(bundle, index, run, lastBeatenGymOrder)
    : null;

  if (nextGym) {
    if (
      nextRival &&
      (!hasGymCap || (nextRival.trainer.story_order ?? 9999) < (nextGym.trainer.story_order ?? 9999))
    ) {
      return capInfoFor(nextRival);
    }
    return hasGymCap ? capInfoFor(nextGym) : null;
  }

  const leagueBosses = filterBossesForStarter(
    bundle,
    index,
    run,
    index.bosses.filter(({ trainer }) => isLeagueBoss(trainer)),
  );
  const firstLeagueOrder = leagueBosses.reduce(
    (min, e) => Math.min(min, e.trainer.story_order ?? 9999),
    9999,
  );
  if (nextRival && (nextRival.trainer.story_order ?? 9999) < firstLeagueOrder) {
    return capInfoFor(nextRival);
  }

  const nextLeagueBoss = leagueBosses.find((e) => !run.beatenTrainers[e.id]?.beaten) ?? null;
  if (!nextLeagueBoss) return null;

  if (hasFinalE4Cap) {
    const e4 = leagueBosses.filter(({ trainer }) => isEliteFourBoss(trainer));
    return capInfoFor(e4[e4.length - 1] ?? nextLeagueBoss);
  }
  return hasGymCap ? capInfoFor(nextLeagueBoss) : null;
}

export function getActiveLevelCap(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  context?: { bundle: GameBundle; run: Pick<RunState, "encounters" | "beatenTrainers" | "rules"> },
): number | null {
  if (context) return getActiveLevelCapInfo(context.bundle, index, context.run)?.cap ?? null;
  return getNextBoss(index, beatenTrainers)?.trainer.level_cap ?? null;
}

export function getBadgesEarned(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): number {
  return index.gymLeaders.reduce((n, g) => n + (beatenTrainers[g.id]?.beaten ? 1 : 0), 0);
}

export function findDupeEncounter(
  index: DerivedDexIndex,
  encounters: Record<string, EncounterRecord>,
  pokemonSlug: string,
): EncounterRecord | null {
  const targetRoot = index.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  for (const rec of Object.values(encounters)) {
    if (rec.outcome === "caught" && rec.pokemonSlug) {
      if ((index.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug) === targetRoot) {
        return rec;
      }
    }
  }
  return null;
}

export function getRunStarterRootSlug(
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
): string | null {
  const rec =
    run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? run.encounters[STARTER_LOCATION_ID] ?? null;
  if (!rec || rec.outcome !== "caught" || !rec.pokemonSlug) return null;
  return index.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
}

export function filterTrainersForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
  trainerIds: string[],
): string[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  if (!starterRoot) return trainerIds;
  return trainerIds.filter((tid) => {
    const trainer = bundle.trainers[tid];
    if (!trainer) return false;
    const variant = getTrainerStarterVariant(tid, trainer, bundle);
    return variant === null || variant === starterRoot;
  });
}

function filterBossesForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  candidates: Array<{ id: string; trainer: TrainerEntry }>,
  includeBossOrderInSlotKey = true,
): BossDisplayEntry[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  const seenIds = new Set<string>();
  const seenSlots = new Map<string, number>();
  const entries: BossDisplayEntry[] = [];

  for (const { id, trainer } of candidates) {
    if (seenIds.has(id)) continue;
    const variant = getTrainerStarterVariant(id, trainer, bundle);
    if (variant === null) {
      seenIds.add(id);
      entries.push({ id, trainer, isStarterPlaceholder: false });
      continue;
    }
    if (starterRoot !== null) {
      if (variant === starterRoot) {
        seenIds.add(id);
        entries.push({ id, trainer, isStarterPlaceholder: false });
      }
      continue;
    }
    const slotKey = starterSlotKey(id, trainer, includeBossOrderInSlotKey);
    const existingIdx = seenSlots.get(slotKey);
    if (existingIdx === undefined) {
      seenIds.add(id);
      seenSlots.set(slotKey, entries.length);
      entries.push({ id, trainer, isStarterPlaceholder: true });
    } else if (
      run.beatenTrainers[id]?.beaten &&
      !run.beatenTrainers[entries[existingIdx].id]?.beaten
    ) {
      seenIds.delete(entries[existingIdx].id);
      seenIds.add(id);
      entries[existingIdx] = { id, trainer, isStarterPlaceholder: true };
    }
  }
  return entries;
}

export function getDisplayedBossEntries(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  options: { showLeague: boolean; showStoryBattles: boolean },
): BossDisplayEntry[] {
  const baseBosses =
    options.showLeague || index.gymLeaders.length === 0 ? index.bosses : index.gymLeaders;
  if (!options.showStoryBattles || index.storyBattles.length === 0) {
    return filterBossesForStarter(bundle, index, run, baseBosses);
  }
  return filterBossesForStarter(bundle, index, run, [...baseBosses, ...index.storyBattles]).sort(
    (a, b) =>
      bossSortOrder(a.trainer) - bossSortOrder(b.trainer) ||
      (a.trainer.boss_order ?? 999) - (b.trainer.boss_order ?? 999) ||
      a.trainer.name.localeCompare(b.trainer.name),
  );
}

export function getUpNextBossAfterDefeat(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters" | "beatenTrainers">,
  defeatedTrainerId: string,
): { id: string; trainer: TrainerEntry } | null {
  const defeated = bundle.trainers[defeatedTrainerId];
  if (!defeated || (!defeated.is_boss && !isMajorStoryBattle(defeated))) return null;

  const nextBeaten: Record<string, TrainerProgress> = {
    ...run.beatenTrainers,
    [defeatedTrainerId]: { ...run.beatenTrainers[defeatedTrainerId], beaten: true },
  };
  const candidates = getDisplayedBossEntries(
    bundle,
    index,
    { encounters: run.encounters, beatenTrainers: nextBeaten },
    { showLeague: true, showStoryBattles: true },
  );
  const defeatedOrder = bossSortOrder(defeated, -1);
  const pick =
    candidates.find(
      (e) => !nextBeaten[e.id]?.beaten && bossSortOrder(e.trainer) > defeatedOrder,
    ) ?? candidates.find((e) => !nextBeaten[e.id]?.beaten);
  return pick ? { id: pick.id, trainer: pick.trainer } : null;
}

export function getTrainerRouteQueue(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: Pick<RunState, "encounters"> & Partial<Pick<RunState, "beatenTrainers">>,
  trainerId: string,
): TrainerRouteQueue | null {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return null;

  const rawLeague = dexIndex.bosses.filter(({ trainer: b }) => isLeagueBoss(b));
  const filteredLeague = filterBossesForStarter(
    bundle,
    dexIndex,
    { encounters: run.encounters, beatenTrainers: run.beatenTrainers ?? {} },
    rawLeague,
  );
  const leagueIds = filteredLeague.map(({ id }) => id);
  if (
    leagueIds.length > 1 &&
    (leagueIds.includes(trainerId) || rawLeague.some(({ id }) => id === trainerId))
  ) {
    if (!leagueIds.includes(trainerId) && getRunStarterRootSlug(dexIndex, run) === null) {
      const targetVariant = getTrainerStarterVariant(trainerId, trainer, bundle);
      const targetSlot = starterSlotKey(trainerId, trainer);
      const adjustedIds = filteredLeague.map(({ id, trainer: boss }) =>
        targetVariant !== null &&
        getTrainerStarterVariant(id, boss, bundle) !== null &&
        starterSlotKey(id, boss) === targetSlot
          ? trainerId
          : id,
      );
      if (adjustedIds.includes(trainerId)) {
        return { title: "Elite Four & Champion", trainerIds: adjustedIds };
      }
    }
    if (leagueIds.includes(trainerId)) {
      return { title: "Elite Four & Champion", trainerIds: leagueIds };
    }
  }

  const location =
    (trainer.location_id ? bundle.locations[trainer.location_id] : undefined) ??
    Object.values(bundle.locations).find((loc) => loc.trainer_ids.includes(trainerId));
  if (!location || location.trainer_ids.length === 0) return null;

  const visibleIds = filterTrainersForStarter(bundle, dexIndex, run, location.trainer_ids);
  if (visibleIds.length === 0) return null;
  return {
    title: location.name,
    trainerIds: visibleIds.includes(trainerId) ? visibleIds : [trainerId, ...visibleIds],
  };
}

export function getLocationDisplayName(
  bundle: GameBundle,
  run: Pick<RunState, "customLocations">,
  locationId: string,
): string {
  if (isStarterLocationId(locationId)) return "Starter";
  return (
    bundle.locations[locationId]?.name ??
    run.customLocations?.find((l) => l.id === locationId)?.name ??
    locationId
  );
}
