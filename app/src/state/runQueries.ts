import type { DerivedDexIndex } from "../data/dex";
import {
  formatTrainerDisplayName,
  getGameStarterSlugs,
  getTrainerStarterVariant,
  isMajorStoryBattle,
} from "../data/dex";
import { stripLeadingTrainerClass } from "../data/format";
import type { GameBundle, LocationEntry, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, PlayerGender, RunState, TrainerProgress } from "../types/run";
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

export interface BossLevelBadge {
  kind: "cap" | "ace";
  level: number;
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

export interface TrainerLocationGroup {
  id: string;
  locationId: string | null;
  locationName: string;
  sectionId: string | null;
  sectionName: string | null;
  title: string;
  storyOrder: number | null;
  trainerIds: string[];
}

export interface RunCountsSummary {
  partyCount: number;
  boxCount: number;
  deadCount: number;
  aliveCount: number;
  caughtCount: number;
}

const EMPTY_RUN_COUNTS: RunCountsSummary = Object.freeze({
  partyCount: 0,
  boxCount: 0,
  deadCount: 0,
  aliveCount: 0,
  caughtCount: 0,
});

const runCountsCache = new WeakMap<RunState, RunCountsSummary>();

export function summarizeRunCounts(run: RunState | null | undefined): RunCountsSummary {
  if (!run) return EMPTY_RUN_COUNTS;
  const cached = runCountsCache.get(run);
  if (cached) return cached;

  let partyCount = 0;
  let boxCount = 0;
  let deadCount = 0;
  let caughtCount = 0;
  for (const key in run.encounters) {
    const rec = run.encounters[key];
    if (rec.outcome !== "caught") continue;
    caughtCount += 1;
    if (rec.status === "party") partyCount += 1;
    else if (rec.status === "box") boxCount += 1;
    else if (rec.status === "dead") deadCount += 1;
  }
  const summary: RunCountsSummary = {
    partyCount,
    boxCount,
    deadCount,
    aliveCount: partyCount + boxCount,
    caughtCount,
  };
  runCountsCache.set(run, summary);
  return summary;
}

const getTrainerAceLevel = (trainer: TrainerEntry): number | null =>
  trainer.party.length > 0
    ? Math.max(...trainer.party.map((m) => m.level))
    : trainer.level_cap;

const getTrainerCapLevel = (trainer: TrainerEntry): number | null =>
  trainer.level_cap !== null ? trainer.level_cap : getTrainerAceLevel(trainer);

const isNonCapStoryBoss = (
  trainer: Pick<TrainerEntry, "is_boss" | "boss_category">,
): boolean =>
  !trainer.is_boss &&
  (trainer.boss_category === "evil_team" || trainer.boss_category === "story");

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

export type RivalFilterRunContext = Pick<RunState, "encounters"> &
  Partial<Pick<RunState, "beatenTrainers" | "playerGender">>;

export type BossFilterRunContext = Pick<RunState, "encounters" | "beatenTrainers"> &
  Partial<Pick<RunState, "playerGender">>;

function isBossSlotBeaten(
  bosses: ReadonlyArray<{ id: string; trainer: TrainerEntry }>,
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  entry: { id: string; trainer: TrainerEntry },
): boolean {
  if (beatenTrainers[entry.id]?.beaten) return true;
  if (isLeagueBoss(entry.trainer) && entry.trainer.story_order != null) {
    const isChamp = isChampionBoss(entry.trainer);
    const order = entry.trainer.story_order;
    if (
      bosses.some(
        (b) =>
          isLeagueBoss(b.trainer) &&
          isChampionBoss(b.trainer) === isChamp &&
          b.trainer.story_order === order &&
          Boolean(beatenTrainers[b.id]?.beaten),
      )
    ) {
      return true;
    }
  }
  const badgeNum = entry.trainer.badge_number;
  if (badgeNum !== null && index.starterVariantBadgeNumbers.has(badgeNum)) {
    return index.gymLeaders.some(
      (g) => g.trainer.badge_number === badgeNum && Boolean(beatenTrainers[g.id]?.beaten),
    );
  }
  return false;
}

function getLeagueBlockBounds(
  bosses: ReadonlyArray<{ id: string; trainer: TrainerEntry }>,
  idx: number,
): { start: number; end: number } {
  let start = idx;
  while (start > 0 && isLeagueBoss(bosses[start - 1].trainer)) start -= 1;
  let end = idx;
  while (end + 1 < bosses.length && isLeagueBoss(bosses[end + 1].trainer)) end += 1;
  return { start, end };
}

function isFinishingChampionInBlock(
  bosses: ReadonlyArray<{ id: string; trainer: TrainerEntry }>,
  idx: number,
): boolean {
  const entry = bosses[idx];
  if (!entry || !isChampionBoss(entry.trainer)) return false;
  const { start, end } = getLeagueBlockBounds(bosses, idx);
  const order = bossSortOrder(entry.trainer);
  for (let i = start; i <= end; i += 1) {
    if (isChampionBoss(bosses[i].trainer) && bossSortOrder(bosses[i].trainer) > order) {
      return false;
    }
  }
  return true;
}

function isLeagueBlockCompleted(
  bosses: ReadonlyArray<{ id: string; trainer: TrainerEntry }>,
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  start: number,
  end: number,
): boolean {
  let hasFinishingChamp = false;
  for (let i = start; i <= end; i += 1) {
    if (isFinishingChampionInBlock(bosses, i)) {
      hasFinishingChamp = true;
      if (isBossSlotBeaten(bosses, index, beatenTrainers, bosses[i])) return true;
    }
  }
  if (hasFinishingChamp) return false;
  for (let i = start; i <= end; i += 1) {
    if (!isBossSlotBeaten(bosses, index, beatenTrainers, bosses[i])) return false;
  }
  return true;
}

function findNextUnbeatenProgressionIndex(
  bosses: ReadonlyArray<{ id: string; trainer: TrainerEntry }>,
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): number {
  let highestBeatenGymOrLeagueIdx = -1;
  for (let i = 0; i < bosses.length; i += 1) {
    const t = bosses[i].trainer;
    if (
      (t.badge_number !== null || t.boss_category === "gym" || isLeagueBoss(t)) &&
      isBossSlotBeaten(bosses, index, beatenTrainers, bosses[i])
    ) {
      highestBeatenGymOrLeagueIdx = i;
    }
  }
  let i = 0;
  while (i < bosses.length) {
    const entry = bosses[i];
    if (isLeagueBoss(entry.trainer)) {
      const { start, end } = getLeagueBlockBounds(bosses, i);
      if (isLeagueBlockCompleted(bosses, index, beatenTrainers, start, end)) {
        i = end + 1;
        continue;
      }
      for (let j = i; j <= end; j += 1) {
        if (!isBossSlotBeaten(bosses, index, beatenTrainers, bosses[j])) return j;
      }
      i = end + 1;
      continue;
    }
    const isGym = entry.trainer.badge_number !== null || entry.trainer.boss_category === "gym";
    if (!isGym && i < highestBeatenGymOrLeagueIdx) {
      i += 1;
      continue;
    }
    if (!isBossSlotBeaten(bosses, index, beatenTrainers, entry)) return i;
    i += 1;
  }
  return -1;
}

/** Return the next unbeaten progression boss in chronological boss_order (gyms, hack/trial checkpoints, and League blocks). */
export function getNextBoss(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  context?: { bundle: GameBundle; run: BossFilterRunContext },
): { id: string; trainer: TrainerEntry } | null {
  const bosses = context
    ? filterBossesForStarter(context.bundle, index, context.run, index.bosses)
    : index.bosses;
  const nextIdx = findNextUnbeatenProgressionIndex(bosses, index, beatenTrainers);
  if (nextIdx === -1) return null;
  const next = bosses[nextIdx];
  return { id: next.id, trainer: next.trainer };
}

export function isFinalChampionBoss(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: BossFilterRunContext,
  trainerId: string,
): boolean {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return false;
  const nextBeaten: Record<string, TrainerProgress> = {
    ...run.beatenTrainers,
    [trainerId]: { ...(run.beatenTrainers[trainerId] ?? { beaten: false }), beaten: true },
  };
  const bosses = filterBossesForStarter(
    bundle,
    index,
    { encounters: run.encounters, beatenTrainers: nextBeaten, playerGender: run.playerGender },
    index.bosses,
  );
  if (isChampionBoss(trainer)) {
    const idx = bosses.findIndex((b) => b.id === trainerId);
    if (idx !== -1) return isFinishingChampionInBlock(bosses, idx);
    const rawIdx = index.bosses.findIndex((b) => b.id === trainerId);
    return rawIdx !== -1 ? isFinishingChampionInBlock(index.bosses, rawIdx) : true;
  }
  return (
    bosses.length > 0 &&
    bosses[bosses.length - 1].id === trainerId &&
    findNextUnbeatenProgressionIndex(bosses, index, nextBeaten) === -1
  );
}

export function hasDefeatedChampion(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: BossFilterRunContext & Pick<RunState, "hallOfFame">,
): boolean {
  const bosses = filterBossesForStarter(bundle, index, run, index.bosses);
  if (
    bosses.some(
      (b, idx) =>
        isFinishingChampionInBlock(bosses, idx) &&
        isBossSlotBeaten(bosses, index, run.beatenTrainers, b),
    )
  ) {
    return true;
  }
  if (
    index.bosses.some(
      (b, idx) =>
        isFinishingChampionInBlock(index.bosses, idx) && Boolean(run.beatenTrainers[b.id]?.beaten),
    )
  ) {
    return true;
  }
  return (
    (bosses.length > 0 && findNextUnbeatenProgressionIndex(bosses, index, run.beatenTrainers) === -1) ||
    Boolean(run.hallOfFame)
  );
}

function getPriorProgressionMaxCap(
  index: Pick<DerivedDexIndex, "gymLeaders"> & Partial<Pick<DerivedDexIndex, "bosses">>,
  storyOrder: number | null | undefined,
): number {
  if (storyOrder == null) return 0;
  let maxCap = 0;
  const list = index.bosses ?? index.gymLeaders;
  for (const boss of list) {
    if (isLeagueBoss(boss.trainer)) continue;
    if (boss.trainer.story_order != null && boss.trainer.story_order < storyOrder) {
      const cap = getTrainerCapLevel(boss.trainer);
      if (cap !== null && cap > maxCap) maxCap = cap;
    }
  }
  return maxCap;
}

/**
 * Resolve whether a trainer displays an enforced Level Cap ("cap") or their Ace level ("ace").
 * Non-boss Evil Team and Story battles (`is_boss = false`) always display as "ace".
 * Explicit progression bosses (`is_boss = true`, including Gyms, Alola Totems, ROM-hack checkpoints,
 * and League bosses) enforce their cap under `level-caps`. Optional non-boss Rivals only enforce
 * caps when `rival-level-caps` is enabled and their cap does not dip below a prior progression boss.
 */
export function getBossLevelBadge(
  trainer: TrainerEntry,
  rules: readonly string[],
  index?: Pick<DerivedDexIndex, "gymLeaders"> & Partial<Pick<DerivedDexIndex, "bosses">>,
): BossLevelBadge | null {
  const aceLevel = getTrainerAceLevel(trainer);
  const capLevel = getTrainerCapLevel(trainer);
  if (isNonCapStoryBoss(trainer)) {
    return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
  }

  const hasGymCap = rules.includes("level-caps");
  const hasRivalCap = rules.includes("rival-level-caps");
  const hasFinalE4Cap = rules.includes("final-e4-level-cap");

  if (isLeagueBoss(trainer)) {
    if ((hasGymCap || hasFinalE4Cap) && capLevel !== null) return { kind: "cap", level: capLevel };
    return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
  }

  if (trainer.is_boss) {
    if (hasGymCap && capLevel !== null) return { kind: "cap", level: capLevel };
    return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
  }

  if (trainer.boss_category === "rival") {
    const priorCap = index ? getPriorProgressionMaxCap(index, trainer.story_order) : 0;
    if (hasRivalCap && capLevel !== null && capLevel >= priorCap) {
      return { kind: "cap", level: capLevel };
    }
    return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
  }

  const isGym = trainer.badge_number !== null || trainer.boss_category === "gym";
  if (isGym) {
    if (hasGymCap && capLevel !== null) return { kind: "cap", level: capLevel };
    return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
  }

  return aceLevel !== null ? { kind: "ace", level: aceLevel } : null;
}

function getNextEligibleRivalBattle(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: BossFilterRunContext,
  minStoryOrderExclusive: number,
  minCapLevel: number,
): { id: string; trainer: TrainerEntry } | null {
  const rivals = index.storyBattles.filter(
    (e) =>
      !e.trainer.is_boss &&
      e.trainer.boss_category === "rival" &&
      (e.trainer.story_order ?? 9999) > minStoryOrderExclusive,
  );
  const filtered = filterBossesForStarter(bundle, index, run, rivals, false);
  const next = filtered.find((e) => {
    if (run.beatenTrainers[e.id]?.beaten) return false;
    const cap = getTrainerCapLevel(e.trainer);
    const priorCap = getPriorProgressionMaxCap(index, e.trainer.story_order);
    return cap !== null && cap >= Math.max(minCapLevel, priorCap);
  });
  return next ? { id: next.id, trainer: next.trainer } : null;
}

export function getActiveLevelCapInfo(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: BossFilterRunContext & Pick<RunState, "rules">,
): ActiveLevelCapInfo | null {
  const hasGymCap = run.rules.includes("level-caps");
  const hasRivalCap = run.rules.includes("rival-level-caps");
  const hasFinalE4Cap = run.rules.includes("final-e4-level-cap");
  if (!hasGymCap && !hasRivalCap && !hasFinalE4Cap) return null;

  const bosses = filterBossesForStarter(bundle, index, run, index.bosses);
  const nextIdx = findNextUnbeatenProgressionIndex(bosses, index, run.beatenTrainers);
  if (nextIdx === -1) return null;

  let lastBeatenOrder = -1;
  let highestBeatenCap = 0;
  for (let i = 0; i < nextIdx; i += 1) {
    const boss = bosses[i];
    if (boss.trainer.story_order != null) {
      lastBeatenOrder = Math.max(lastBeatenOrder, boss.trainer.story_order);
    }
    if (hasGymCap) {
      const cap = getTrainerCapLevel(boss.trainer);
      if (cap !== null) highestBeatenCap = Math.max(highestBeatenCap, cap);
    }
  }
  for (const boss of bosses) {
    if (run.beatenTrainers[boss.id]?.beaten) {
      if (boss.trainer.story_order != null) {
        lastBeatenOrder = Math.max(lastBeatenOrder, boss.trainer.story_order);
      }
      if (hasGymCap) {
        const cap = getTrainerCapLevel(boss.trainer);
        if (cap !== null) highestBeatenCap = Math.max(highestBeatenCap, cap);
      }
    }
  }
  if (hasRivalCap) {
    for (const rival of index.storyBattles) {
      if (!rival.trainer.is_boss && rival.trainer.boss_category === "rival" && run.beatenTrainers[rival.id]?.beaten) {
        const cap = getTrainerCapLevel(rival.trainer);
        if (cap !== null) highestBeatenCap = Math.max(highestBeatenCap, cap);
      }
    }
  }

  const nextBoss = bosses[nextIdx];
  const nextRival = hasRivalCap
    ? getNextEligibleRivalBattle(bundle, index, run, lastBeatenOrder, highestBeatenCap)
    : null;

  if (!isLeagueBoss(nextBoss.trainer)) {
    if (
      nextRival &&
      (!hasGymCap || (nextRival.trainer.story_order ?? 9999) < (nextBoss.trainer.story_order ?? 9999))
    ) {
      return capInfoFor(nextRival);
    }
    return hasGymCap ? capInfoFor(nextBoss) : null;
  }

  const { start, end } = getLeagueBlockBounds(bosses, nextIdx);
  const leagueBlock = bosses.slice(start, end + 1);
  const firstLeagueOrder = leagueBlock.reduce(
    (min, e) => Math.min(min, e.trainer.story_order ?? 9999),
    9999,
  );
  if (nextRival && (nextRival.trainer.story_order ?? 9999) < firstLeagueOrder) {
    return capInfoFor(nextRival);
  }

  if (hasFinalE4Cap) {
    const e4 = leagueBlock.filter(({ trainer }) => isEliteFourBoss(trainer));
    if (e4.length > 0) return capInfoFor(e4[e4.length - 1]);
    return capInfoFor(nextBoss);
  }
  if (!hasGymCap) return null;
  const nextChampion =
    leagueBlock.find(
      (e) =>
        isChampionBoss(e.trainer) &&
        !isBossSlotBeaten(bosses, index, run.beatenTrainers, e),
    ) ??
    leagueBlock[leagueBlock.length - 1] ??
    nextBoss;
  return capInfoFor(nextChampion);
}

export function getActiveLevelCap(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
  context?: { bundle: GameBundle; run: BossFilterRunContext & Pick<RunState, "rules"> },
): number | null {
  if (context) return getActiveLevelCapInfo(context.bundle, index, context.run)?.cap ?? null;
  return getNextBoss(index, beatenTrainers)?.trainer.level_cap ?? null;
}

export function getTotalBadges(index: DerivedDexIndex): number {
  return index.totalBadges || 8;
}

export function getBadgesEarned(
  index: DerivedDexIndex,
  beatenTrainers: Record<string, TrainerProgress>,
): number {
  const badgeGroups = new Map<number, boolean[]>();
  for (const g of index.gymLeaders) {
    const num = g.trainer.badge_number;
    if (num === null) continue;
    let list = badgeGroups.get(num);
    if (!list) badgeGroups.set(num, (list = []));
    list.push(Boolean(beatenTrainers[g.id]?.beaten));
  }
  let earned = 0;
  for (const [num, states] of badgeGroups.entries()) {
    const isStarterGroup = index.starterVariantBadgeNumbers.has(num);
    if (isStarterGroup ? states.some(Boolean) : states.every(Boolean)) {
      earned += 1;
    }
  }
  return earned;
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

const starterRootByIndexCache = new WeakMap<DerivedDexIndex, WeakMap<object, string | null>>();

export function getRunStarterRootSlug(
  index: DerivedDexIndex,
  run: Pick<RunState, "encounters">,
): string | null {
  let byEncounters = starterRootByIndexCache.get(index);
  if (byEncounters && byEncounters.has(run.encounters)) {
    return byEncounters.get(run.encounters) ?? null;
  }
  const rec =
    run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? run.encounters[STARTER_LOCATION_ID] ?? null;
  const result =
    !rec || rec.outcome !== "caught" || !rec.pokemonSlug
      ? null
      : (index.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug);
  if (!byEncounters) {
    byEncounters = new WeakMap<object, string | null>();
    starterRootByIndexCache.set(index, byEncounters);
  }
  byEncounters.set(run.encounters, result);
  return result;
}

const STARTER_ELEMENTAL_TYPES = new Set(["grass", "fire", "water"]);

function doesVariantMatchStarter(
  bundle: GameBundle,
  variantSlug: string,
  starterRootSlug: string,
): boolean {
  if (variantSlug === starterRootSlug) return true;
  if (getGameStarterSlugs(bundle).length <= 3) return false;
  const variantType = bundle.pokemon[variantSlug]?.types[0]?.toLowerCase();
  const starterType = bundle.pokemon[starterRootSlug]?.types[0]?.toLowerCase();
  return Boolean(
    variantType &&
      starterType &&
      variantType === starterType &&
      STARTER_ELEMENTAL_TYPES.has(variantType),
  );
}

interface OppositeGenderRivalPair {
  /** Rival fought when the player protagonist is male. */
  malePlayerRival: string;
  /** Rival fought when the player protagonist is female. */
  femalePlayerRival: string;
}

const OPPOSITE_GENDER_RIVAL_PAIRS: readonly OppositeGenderRivalPair[] = [
  { malePlayerRival: "dawn", femalePlayerRival: "lucas" },
  { malePlayerRival: "may", femalePlayerRival: "brendan" },
  { malePlayerRival: "serena", femalePlayerRival: "calem" },
];

const RIVAL_COUNTERPART_CLASS_RE = /^(?:rival|pok[eé]mon trainer|pkmn trainer)$/i;

interface BundleRivalCounterpartMeta {
  activePairs: OppositeGenderRivalPair[];
  sideByTrainerId: Map<string, { pair: OppositeGenderRivalPair; side: string }>;
}

const rivalCounterpartCache = new WeakMap<GameBundle, BundleRivalCounterpartMeta>();

function classifyRivalCounterpartCandidate(
  trainerId: string,
  trainer: TrainerEntry,
  bundle: GameBundle,
): { pair: OppositeGenderRivalPair; side: string } | null {
  const cls = trainer.trainer_class.trim();
  if (trainer.boss_category !== "rival" && cls !== "" && !RIVAL_COUNTERPART_CLASS_RE.test(cls)) {
    return null;
  }
  const withoutParens = trainer.name.replace(/\s*\([^)]*\)/g, "").trim();
  if (withoutParens.includes("/")) return null;
  const base = stripLeadingTrainerClass(withoutParens, cls)
    .toLowerCase()
    .replace(/\s+\d+$/, "")
    .trim();

  const hasStarterVariant = lazyHasStarterSuffix(trainerId, trainer, bundle);
  for (const pair of OPPOSITE_GENDER_RIVAL_PAIRS) {
    for (const side of [pair.malePlayerRival, pair.femalePlayerRival]) {
      if (base === side) return { pair, side };
      if (cls === "" && hasStarterVariant && base.endsWith(` ${side}`)) {
        const prefix = base.slice(0, -(side.length + 1)).trim();
        if (/^[a-z0-9-]+$/.test(prefix)) return { pair, side };
      }
    }
  }
  return null;
}

function lazyHasStarterSuffix(trainerId: string, trainer: TrainerEntry, bundle: GameBundle): boolean {
  return getTrainerStarterVariant(trainerId, trainer, bundle) !== null;
}

function getBundleRivalCounterpartMeta(bundle: GameBundle): BundleRivalCounterpartMeta {
  const cached = rivalCounterpartCache.get(bundle);
  if (cached) return cached;

  const candidatesByPair = new Map<
    OppositeGenderRivalPair,
    {
      locsMalePlayerRival: Set<string>;
      locsFemalePlayerRival: Set<string>;
      entries: Array<{ trainerId: string; side: string }>;
    }
  >();

  for (const [trainerId, trainer] of Object.entries(bundle.trainers)) {
    const match = classifyRivalCounterpartCandidate(trainerId, trainer, bundle);
    if (!match) continue;
    let bucket = candidatesByPair.get(match.pair);
    if (!bucket) {
      bucket = {
        locsMalePlayerRival: new Set<string>(),
        locsFemalePlayerRival: new Set<string>(),
        entries: [],
      };
      candidatesByPair.set(match.pair, bucket);
    }
    bucket.entries.push({ trainerId, side: match.side });
    if (trainer.location_id) {
      if (match.side === match.pair.malePlayerRival) {
        bucket.locsMalePlayerRival.add(trainer.location_id);
      } else {
        bucket.locsFemalePlayerRival.add(trainer.location_id);
      }
    }
  }

  const activePairs: OppositeGenderRivalPair[] = [];
  const sideByTrainerId = new Map<string, { pair: OppositeGenderRivalPair; side: string }>();

  for (const [pair, bucket] of candidatesByPair.entries()) {
    let sharesCheckpointLocation = false;
    for (const loc of bucket.locsMalePlayerRival) {
      if (bucket.locsFemalePlayerRival.has(loc)) {
        sharesCheckpointLocation = true;
        break;
      }
    }
    if (!sharesCheckpointLocation) continue;
    activePairs.push(pair);
    for (const entry of bucket.entries) {
      sideByTrainerId.set(entry.trainerId, { pair, side: entry.side });
    }
  }

  const meta: BundleRivalCounterpartMeta = { activePairs, sideByTrainerId };
  rivalCounterpartCache.set(bundle, meta);
  return meta;
}

/**
 * Determine which opposite-gender rival counterpart is excluded for the current run, if any.
 * - First checks `beatenTrainers`: if the player has defeated one counterpart (and not the other),
 *   auto-locks to that rival and excludes the unchosen counterpart across the rest of the run.
 * - Otherwise falls back to `playerGender` (e.g. detected from a synced `.sav` file):
 *   a male protagonist fights the female rival (`dawn` / `may` / `serena`), and vice versa.
 */
const excludedRivalsByBundleCache = new WeakMap<GameBundle, WeakMap<object, ReadonlySet<string>>>();

export function getExcludedRivalCounterparts(
  bundle: GameBundle,
  context: {
    beatenTrainers?: Record<string, TrainerProgress>;
    playerGender?: PlayerGender;
  },
): ReadonlySet<string> {
  let byContext = excludedRivalsByBundleCache.get(bundle);
  if (byContext) {
    const cached = byContext.get(context);
    if (cached) return cached;
  }

  const meta = getBundleRivalCounterpartMeta(bundle);
  if (meta.activePairs.length === 0) {
    const empty = new Set<string>();
    if (!byContext) {
      byContext = new WeakMap<object, ReadonlySet<string>>();
      excludedRivalsByBundleCache.set(bundle, byContext);
    }
    byContext.set(context, empty);
    return empty;
  }

  const beatenSidesByPair = new Map<OppositeGenderRivalPair, Set<string>>();
  if (context.beatenTrainers) {
    for (const [trainerId, progress] of Object.entries(context.beatenTrainers)) {
      if (!progress?.beaten) continue;
      const match = meta.sideByTrainerId.get(trainerId);
      if (!match) continue;
      let set = beatenSidesByPair.get(match.pair);
      if (!set) {
        set = new Set<string>();
        beatenSidesByPair.set(match.pair, set);
      }
      set.add(match.side);
    }
  }

  const excluded = new Set<string>();
  for (const pair of meta.activePairs) {
    const beatenSides = beatenSidesByPair.get(pair);
    if (beatenSides && beatenSides.size === 1) {
      const activeSide = beatenSides.has(pair.malePlayerRival)
        ? pair.malePlayerRival
        : pair.femalePlayerRival;
      excluded.add(
        activeSide === pair.malePlayerRival ? pair.femalePlayerRival : pair.malePlayerRival,
      );
      continue;
    }
    if (beatenSides && beatenSides.size > 1) {
      // Both sides manually marked beaten — do not hide either side.
      continue;
    }
    if (context.playerGender === "male") {
      excluded.add(pair.femalePlayerRival);
    } else if (context.playerGender === "female") {
      excluded.add(pair.malePlayerRival);
    }
  }
  if (!byContext) {
    byContext = new WeakMap<object, ReadonlySet<string>>();
    excludedRivalsByBundleCache.set(bundle, byContext);
  }
  byContext.set(context, excluded);
  return excluded;
}

export function isTrainerExcludedByRivalCounterpart(
  bundle: GameBundle,
  trainerId: string,
  context: {
    beatenTrainers?: Record<string, TrainerProgress>;
    playerGender?: PlayerGender;
  },
  excludedSides?: ReadonlySet<string>,
): boolean {
  if (context.beatenTrainers?.[trainerId]?.beaten) return false;
  const meta = getBundleRivalCounterpartMeta(bundle);
  const match = meta.sideByTrainerId.get(trainerId);
  if (!match) return false;
  const set = excludedSides ?? getExcludedRivalCounterparts(bundle, context);
  return set.has(match.side);
}

export function filterTrainersForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: RivalFilterRunContext,
  trainerIds: string[],
): string[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  const excludedRivals = getExcludedRivalCounterparts(bundle, run);
  if (!starterRoot && excludedRivals.size === 0) return trainerIds;
  return trainerIds.filter((tid) => {
    const trainer = bundle.trainers[tid];
    if (!trainer) return false;
    if (isTrainerExcludedByRivalCounterpart(bundle, tid, run, excludedRivals)) return false;
    if (!starterRoot) return true;
    const variant = getTrainerStarterVariant(tid, trainer, bundle);
    return variant === null || doesVariantMatchStarter(bundle, variant, starterRoot);
  });
}

function filterBossesForStarter(
  bundle: GameBundle,
  index: DerivedDexIndex,
  run: BossFilterRunContext,
  candidates: Array<{ id: string; trainer: TrainerEntry }>,
  includeBossOrderInSlotKey = true,
): BossDisplayEntry[] {
  const starterRoot = getRunStarterRootSlug(index, run);
  const excludedRivals = getExcludedRivalCounterparts(bundle, run);
  const seenIds = new Set<string>();
  const seenSlots = new Map<string, number>();
  const entries: BossDisplayEntry[] = [];

  for (const { id, trainer } of candidates) {
    if (seenIds.has(id)) continue;
    if (isTrainerExcludedByRivalCounterpart(bundle, id, run, excludedRivals)) continue;
    const variant = getTrainerStarterVariant(id, trainer, bundle);
    if (variant === null) {
      seenIds.add(id);
      entries.push({ id, trainer, isStarterPlaceholder: false });
      continue;
    }
    if (starterRoot !== null) {
      if (doesVariantMatchStarter(bundle, variant, starterRoot)) {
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
  run: BossFilterRunContext,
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
  run: BossFilterRunContext,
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
    { encounters: run.encounters, beatenTrainers: nextBeaten, playerGender: run.playerGender },
    { showLeague: true, showStoryBattles: true },
  );
  const defeatedOrder = bossSortOrder(defeated, -1);
  const pick =
    candidates.find(
      (e) => !nextBeaten[e.id]?.beaten && bossSortOrder(e.trainer) > defeatedOrder,
    ) ?? candidates.find((e) => !nextBeaten[e.id]?.beaten);
  return pick ? { id: pick.id, trainer: pick.trainer } : null;
}

export function formatTrainerSectionTitle(locationName: string, sectionName: string): string {
  const loc = locationName.trim();
  const sec = sectionName.trim();
  if (!sec) return loc;
  if (!loc) return sec;
  if (sec.toLowerCase().startsWith(loc.toLowerCase())) return sec;
  return `${loc} (${sec})`;
}

function filterGroupTrainerIds(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RivalFilterRunContext,
  rawTrainerIds: string[],
  selectedTrainerId?: string | null,
): string[] {
  const visible = filterTrainersForStarter(bundle, dexIndex, run, rawTrainerIds);
  if (
    !selectedTrainerId ||
    !bundle.trainers[selectedTrainerId] ||
    !rawTrainerIds.includes(selectedTrainerId) ||
    visible.includes(selectedTrainerId)
  ) {
    return visible;
  }
  const visibleSet = new Set(visible);
  return rawTrainerIds.filter((id) => id === selectedTrainerId || visibleSet.has(id));
}

function getGroupMinAceLevel(bundle: GameBundle, trainerIds: readonly string[]): number {
  let minLevel = 9999;
  for (const tid of trainerIds) {
    const trainer = bundle.trainers[tid];
    if (!trainer) continue;
    const ace = getTrainerAceLevel(trainer);
    if (ace !== null && ace < minLevel) minLevel = ace;
  }
  return minLevel;
}

function resolveGroupSortOrder(
  bundle: GameBundle,
  location: LocationEntry,
  rawStoryOrder: number | null,
  trainerIds: readonly string[],
): { sortKey: number; hasStoryOrder: boolean } {
  if (rawStoryOrder !== null) {
    return { sortKey: rawStoryOrder, hasStoryOrder: true };
  }
  let minNeighborOrder = Infinity;
  for (const nearby of location.nearby) {
    const neighborOrder = bundle.locations[nearby.location_id]?.story_order;
    if (neighborOrder != null && neighborOrder < minNeighborOrder) {
      minNeighborOrder = neighborOrder;
    }
  }
  if (Number.isFinite(minNeighborOrder)) {
    return { sortKey: minNeighborOrder + 0.1, hasStoryOrder: true };
  }
  let minTrainerOrder = Infinity;
  for (const tid of trainerIds) {
    const trainerOrder = bundle.trainers[tid]?.story_order;
    if (trainerOrder != null && trainerOrder < minTrainerOrder) {
      minTrainerOrder = trainerOrder;
    }
  }
  if (Number.isFinite(minTrainerOrder)) {
    return { sortKey: minTrainerOrder, hasStoryOrder: true };
  }
  return { sortKey: Infinity, hasStoryOrder: false };
}

export function getOrderedTrainerLocationGroups(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RivalFilterRunContext,
  options?: { selectedTrainerId?: string | null },
): TrainerLocationGroup[] {
  const selectedTrainerId = options?.selectedTrainerId ?? null;
  const assignedTrainerIds = new Set<string>();

  interface SortableGroup extends TrainerLocationGroup {
    sortKey: number;
    hasStoryOrder: boolean;
    sectionIndex: number | null;
    minAceLevel: number;
  }

  const groups: SortableGroup[] = [];

  for (const [locationId, location] of Object.entries(bundle.locations)) {
    for (const tid of location.trainer_ids) assignedTrainerIds.add(tid);

    if (location.trainer_sections && location.trainer_sections.length > 0) {
      location.trainer_sections.forEach((section, sectionIndex) => {
        for (const tid of section.trainer_ids) assignedTrainerIds.add(tid);
        const trainerIds = filterGroupTrainerIds(
          bundle,
          dexIndex,
          run,
          section.trainer_ids,
          selectedTrainerId,
        );
        if (trainerIds.length === 0) return;
        const rawStoryOrder = section.story_order ?? location.story_order;
        const { sortKey, hasStoryOrder } = resolveGroupSortOrder(
          bundle,
          location,
          rawStoryOrder,
          trainerIds,
        );
        groups.push({
          id: `${locationId}:${section.id}`,
          locationId,
          locationName: location.name,
          sectionId: section.id,
          sectionName: section.name,
          title: formatTrainerSectionTitle(location.name, section.name),
          storyOrder: rawStoryOrder,
          trainerIds,
          sortKey,
          hasStoryOrder,
          sectionIndex,
          minAceLevel: getGroupMinAceLevel(bundle, trainerIds),
        });
      });
    } else if (location.trainer_ids.length > 0) {
      const trainerIds = filterGroupTrainerIds(
        bundle,
        dexIndex,
        run,
        location.trainer_ids,
        selectedTrainerId,
      );
      if (trainerIds.length === 0) continue;
      const { sortKey, hasStoryOrder } = resolveGroupSortOrder(
        bundle,
        location,
        location.story_order,
        trainerIds,
      );
      groups.push({
        id: locationId,
        locationId,
        locationName: location.name,
        sectionId: null,
        sectionName: null,
        title: location.name,
        storyOrder: location.story_order,
        trainerIds,
        sortKey,
        hasStoryOrder,
        sectionIndex: null,
        minAceLevel: getGroupMinAceLevel(bundle, trainerIds),
      });
    }
  }

  groups.sort((a, b) => {
    if (a.sortKey !== b.sortKey) {
      return a.sortKey - b.sortKey;
    }
    if (
      a.locationId !== null &&
      a.locationId === b.locationId &&
      a.sectionIndex !== null &&
      b.sectionIndex !== null
    ) {
      return a.sectionIndex - b.sectionIndex;
    }
    if (a.minAceLevel !== b.minAceLevel) {
      return a.minAceLevel - b.minAceLevel;
    }
    return a.title.localeCompare(b.title);
  });

  const result: TrainerLocationGroup[] = groups.map(
    ({ id, locationId, locationName, sectionId, sectionName, title, storyOrder, trainerIds }) => ({
      id,
      locationId,
      locationName,
      sectionId,
      sectionName,
      title,
      storyOrder,
      trainerIds,
    }),
  );

  const orphanIds = Object.keys(bundle.trainers).filter((tid) => !assignedTrainerIds.has(tid));
  if (orphanIds.length > 0) {
    const visibleOrphans = filterGroupTrainerIds(
      bundle,
      dexIndex,
      run,
      orphanIds,
      selectedTrainerId,
    ).sort((a, b) => {
      const ta = bundle.trainers[a];
      const tb = bundle.trainers[b];
      const lvA = ta ? (getTrainerAceLevel(ta) ?? 9999) : 9999;
      const lvB = tb ? (getTrainerAceLevel(tb) ?? 9999) : 9999;
      if (lvA !== lvB) return lvA - lvB;
      return (ta ? formatTrainerDisplayName(ta) : a).localeCompare(
        tb ? formatTrainerDisplayName(tb) : b,
      );
    });
    if (visibleOrphans.length > 0) {
      result.push({
        id: "__other__",
        locationId: null,
        locationName: "Other Trainers",
        sectionId: null,
        sectionName: null,
        title: "Other Trainers",
        storyOrder: null,
        trainerIds: visibleOrphans,
      });
    }
  }

  return result;
}

export function getTrainerRouteQueue(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RivalFilterRunContext,
  trainerId: string,
): TrainerRouteQueue | null {
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return null;

  const rawLeague = dexIndex.bosses.filter(({ trainer: b }) => isLeagueBoss(b));
  const filteredLeague = filterBossesForStarter(
    bundle,
    dexIndex,
    { encounters: run.encounters, beatenTrainers: run.beatenTrainers ?? {}, playerGender: run.playerGender },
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

  const resolvedLocId = trainer.location_id ?? dexIndex.locationByTrainerId[trainerId];
  const location =
    (resolvedLocId ? bundle.locations[resolvedLocId] : undefined) ??
    Object.values(bundle.locations).find((loc) => loc.trainer_ids.includes(trainerId));
  if (!location || location.trainer_ids.length === 0) return null;

  if (location.trainer_sections && location.trainer_sections.length > 0) {
    const section = location.trainer_sections.find((s) => s.trainer_ids.includes(trainerId));
    if (section) {
      const visibleIds = filterTrainersForStarter(bundle, dexIndex, run, section.trainer_ids);
      if (visibleIds.length === 0) return null;
      return {
        title: formatTrainerSectionTitle(location.name, section.name),
        trainerIds: visibleIds.includes(trainerId) ? visibleIds : [trainerId, ...visibleIds],
      };
    }
  }

  const visibleIds = filterTrainersForStarter(bundle, dexIndex, run, location.trainer_ids);
  if (visibleIds.length === 0) return null;
  return {
    title: location.name,
    trainerIds: visibleIds.includes(trainerId) ? visibleIds : [trainerId, ...visibleIds],
  };
}

const customLocationNameByIdCache = new WeakMap<object, Map<string, string>>();

function getCustomLocationNameMap(
  customLocations: NonNullable<RunState["customLocations"]>,
): Map<string, string> {
  let map = customLocationNameByIdCache.get(customLocations);
  if (map) return map;
  map = new Map<string, string>();
  for (let i = 0; i < customLocations.length; i += 1) {
    const loc = customLocations[i];
    if (!map.has(loc.id)) map.set(loc.id, loc.name);
  }
  customLocationNameByIdCache.set(customLocations, map);
  return map;
}

export function getLocationDisplayName(
  bundle: GameBundle,
  run: Pick<RunState, "customLocations">,
  locationId: string,
): string {
  if (isStarterLocationId(locationId)) return "Starter";
  const bundleLoc = bundle.locations[locationId];
  if (bundleLoc) return bundleLoc.name;
  if (run.customLocations?.length) {
    const customName = getCustomLocationNameMap(run.customLocations).get(locationId);
    if (customName !== undefined) return customName;
  }
  return locationId;
}
