import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  ArrowLeft, Award, Calculator, Check, ChevronLeft, ChevronRight,
  ExternalLink, MapPin, Pencil, Shield, Star, Trophy,
} from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import {
  formatBossCardTitle, formatBossSpecialty, getBossLocationSubtitle, getBossTypeStyle,
} from "../components/BossesSection";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, SegmentedControl, StatusPill } from "../components/ui";
import {
  formatTrainerDisplayName, getActiveLevelCapInfo, getBossLevelBadge, getDisplayedBossEntries,
  getNextBoss, hasDefeatedChampion, isBossVictoryPromptEligible, isMajorStoryBattle,
  type BossDisplayEntry, type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import { KNOWN_RULES, type RunState, type TabKind } from "../types/run";
import { PartyPokemonCard } from "./TrainerView";

export interface BossesViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForTrainer?: (trainerId: string, partyIndex?: number) => void;
  onEditBossTeam?: (trainerId: string) => void;
  onGoToEncounters?: () => void;
  onOpenHallOfFame?: () => void;
  onOpenHallOfFameModal?: () => void;
}

const LIST_FILTER_OPTIONS = [
  { value: "all", label: "All", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "remaining", label: "Remaining", activeClass: "bg-indigo-600 text-white shadow-xs" },
] as const;

function resolveTrainerLocation(bundle: GameBundle, trainerId: string, trainer: TrainerEntry) {
  if (trainer.location_id) {
    return {
      id: trainer.location_id,
      name: bundle.locations[trainer.location_id]?.name ?? titleCaseSlug(trainer.location_id),
      isNavigable: Boolean(bundle.locations[trainer.location_id]),
    };
  }
  const found = Object.entries(bundle.locations).find(([, loc]) => loc.trainer_ids.includes(trainerId));
  return found ? { id: found[0], name: found[1].name, isNavigable: true } : null;
}

/** Dedicated Bosses tab (Concept B): chronological gauntlet rail with trainer sprites + sticky live Boss Prep Inspector. */
function BossesViewImpl({
  bundle, dexIndex, run, onOpenTab, onToggleTrainerBeaten,
  onOpenCalcForTrainer, onEditBossTeam, onGoToEncounters,
  onOpenHallOfFame, onOpenHallOfFameModal,
}: BossesViewProps): ReactElement {
  const { isCompact, settings, setShowLeagueBosses, setShowStoryBattles } = useSettingsStore();
  const showAllBosses = settings.showLeagueBosses;
  const showStoryBattles = settings.showStoryBattles;

  const [listFilter, setListFilter] = useState<"all" | "remaining">("all");
  const [selectedBossId, setSelectedBossId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const railRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const didInitialScrollRef = useRef<string | null>(null);

  const displayedBosses = useMemo(
    () => getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: showAllBosses, showStoryBattles }),
    [bundle, dexIndex, run, showAllBosses, showStoryBattles],
  );

  const badgesEarned = useMemo(
    () => dexIndex.gymLeaders.filter(({ id }) => run.beatenTrainers[id]?.beaten).length,
    [dexIndex.gymLeaders, run.beatenTrainers],
  );
  const totalBadges = dexIndex.gymLeaders.length;
  const levelCapInfo = useMemo(() => getActiveLevelCapInfo(bundle, dexIndex, run), [bundle, dexIndex, run]);
  const nextBoss = useMemo(() => getNextBoss(dexIndex, run.beatenTrainers), [dexIndex, run.beatenTrainers]);

  const upcomingBosses = useMemo(
    () => displayedBosses.filter((e) => !run.beatenTrainers[e.id]?.beaten),
    [displayedBosses, run.beatenTrainers],
  );
  const defeatedShownCount = displayedBosses.length - upcomingBosses.length;

  const highlightedBossId = useMemo(() => {
    const isE4 = (t: TrainerEntry) => t.boss_category === "elite_four" || t.trainer_class === "Elite Four";
    const capEntry = levelCapInfo ? upcomingBosses.find((e) => e.id === levelCapInfo.trainerId) : undefined;
    const firstE4 = upcomingBosses.find((e) => isE4(e.trainer));
    if (capEntry && !(isE4(capEntry.trainer) && firstE4 && firstE4.id !== capEntry.id)) return capEntry.id;
    if (nextBoss && upcomingBosses.some((e) => e.id === nextBoss.id)) return nextBoss.id;
    return upcomingBosses[0]?.id ?? null;
  }, [levelCapInfo, nextBoss, upcomingBosses]);

  const visibleRailBosses = useMemo<BossDisplayEntry[]>(
    () => (listFilter === "remaining" ? upcomingBosses : displayedBosses),
    [displayedBosses, listFilter, upcomingBosses],
  );

  useEffect(() => {
    setSelectedBossId(null);
    setMobileDetailOpen(false);
    didInitialScrollRef.current = null;
  }, [run.id]);

  const activeBoss = useMemo<BossDisplayEntry | null>(() => {
    if (visibleRailBosses.length === 0) return displayedBosses[0] ?? null;
    if (selectedBossId) {
      const hit = visibleRailBosses.find((b) => b.id === selectedBossId);
      if (hit) return hit;
    }
    if (highlightedBossId) {
      const nextHit = visibleRailBosses.find((b) => b.id === highlightedBossId);
      if (nextHit) return nextHit;
    }
    return visibleRailBosses[0] ?? null;
  }, [displayedBosses, highlightedBossId, selectedBossId, visibleRailBosses]);

  useEffect(() => {
    if (!activeBoss || didInitialScrollRef.current === run.id) return;
    const el = railRowRefs.current[activeBoss.id];
    if (el) {
      didInitialScrollRef.current = run.id;
      el.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeBoss, run.id]);

  const hasStarterPlaceholderRivals = showStoryBattles && displayedBosses.some((e) => e.isStarterPlaceholder);
  const filterToggles = [
    dexIndex.bosses.length > dexIndex.gymLeaders.length && dexIndex.gymLeaders.length > 0 && {
      label: "Elite Four & Champion",
      checked: showAllBosses,
      onChange: setShowLeagueBosses,
    },
    dexIndex.storyBattles.length > 0 && {
      label: "Major Story Battles",
      checked: showStoryBattles,
      onChange: setShowStoryBattles,
    },
  ].filter((x): x is { label: string; checked: boolean; onChange: (next: boolean) => void } => Boolean(x));

  const hofAction = run.hallOfFame && onOpenHallOfFame
    ? { label: "Open Hall of Fame", onClick: onOpenHallOfFame }
    : onOpenHallOfFameModal ? { label: "Record Hall of Fame", onClick: onOpenHallOfFameModal } : null;

  const activeIdxInRail = activeBoss ? visibleRailBosses.findIndex((b) => b.id === activeBoss.id) : -1;
  const prevRailBoss = activeIdxInRail > 0 ? visibleRailBosses[activeIdxInRail - 1] : null;
  const nextRailBoss = activeIdxInRail !== -1 && activeIdxInRail < visibleRailBosses.length - 1
    ? visibleRailBosses[activeIdxInRail + 1]
    : null;

  const selectBoss = (bossId: string, openMobile = false): void => {
    setSelectedBossId(bossId);
    if (openMobile) setMobileDetailOpen(true);
  };

  return (
    <div className={isCompact ? "space-y-3" : "space-y-5"}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className={isCompact ? "space-y-0.5" : "space-y-1"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl" : "text-2xl sm:text-3xl"}`}>
            {run.name}
          </h1>
          <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>
            {totalBadges > 0
              ? `${badgesEarned} of ${totalBadges} badges`
              : `${defeatedShownCount} of ${displayedBosses.length} bosses defeated`}
            {levelCapInfo ? ` · Active cap: Lv. ${levelCapInfo.cap} (${formatTrainerDisplayName(levelCapInfo.trainer)})` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end">
          {run.rules.map((ruleId) => (
            <StatusPill key={ruleId} tone="slate" size={isCompact ? "xs" : "sm"} title={KNOWN_RULES[ruleId]?.description} className={`bg-white font-medium ${isCompact ? "px-2 text-[11px]" : "py-1"}`}>
              {KNOWN_RULES[ruleId]?.label ?? ruleId}
            </StatusPill>
          ))}
        </div>
      </header>

      {hasDefeatedChampion(bundle, dexIndex, run) && (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-200/90 bg-gradient-to-r from-amber-50 via-indigo-50/35 to-emerald-50/35 px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-300/80 bg-amber-100 text-amber-600"><Trophy className="h-4 w-4" aria-hidden="true" /></div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-slate-900">{run.hallOfFame ? "Champion Run Cleared — Hall of Fame Ready" : "Champion Defeated!"}</div>
              <p className="truncate text-[11px] text-slate-600">
                {run.hallOfFame ? `${run.hallOfFame.team.length} Hall of Fame Pokémon recorded · Export your winning run for stats anytime.` : "Record your Final Gauntlet team and export your winning run."}
              </p>
            </div>
          </div>
          {hofAction && (
            <button type="button" onClick={hofAction.onClick} className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}>
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" /><span>{hofAction.label}</span>
            </button>
          )}
        </section>
      )}

      {displayedBosses.length === 0 ? (
        <Card compact={isCompact}>
          <p className="py-8 text-center text-sm text-slate-500">No boss battles configured for this game.</p>
        </Card>
      ) : (
        <>
          {/* Filter & Progress Toolbar */}
          <Card compact={isCompact} className={isCompact ? "!px-3.5 !py-2.5" : "!px-4 !py-3"}>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={`font-bold text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>Boss Gauntlet</h2>
                <StatusPill tone="indigo" size="xs" className="tabular-nums">
                  {defeatedShownCount} / {displayedBosses.length} defeated
                </StatusPill>
                {hasStarterPlaceholderRivals && (
                  <span className="text-[11px] text-slate-500">
                    Log your starter on the{" "}
                    {onGoToEncounters ? (
                      <button type="button" onClick={onGoToEncounters} className={`cursor-pointer font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900 ${FOCUS_RING}`}>
                        Encounters tab
                      </button>
                    ) : "Encounters tab"}{" "}
                    to match your rival&apos;s exact team
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:justify-end">
                {filterToggles.map((t) => (
                  <label key={t.label} className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
                    <input
                      type="checkbox"
                      checked={t.checked}
                      onChange={(e) => t.onChange(e.target.checked)}
                      className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
                    />
                    {t.label}
                  </label>
                ))}
                <SegmentedControl ariaLabel="Boss list filter" value={listFilter} onChange={setListFilter} options={LIST_FILTER_OPTIONS} />
              </div>
            </div>
          </Card>

          {/* Concept B: Split Chronological Rail + Sticky Boss Prep Inspector */}
          <div className={`grid grid-cols-1 md:grid-cols-[minmax(265px,0.88fr)_minmax(0,1.45fr)] md:items-start ${isCompact ? "gap-3" : "gap-4 xl:gap-5"}`}>
            {/* Left Pane: Strict Top-to-Bottom Gauntlet Rail with Trainer Sprites */}
            <div className={`${mobileDetailOpen ? "hidden md:block" : "block"} overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs`}>
              {visibleRailBosses.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-xs font-semibold text-emerald-700">All shown boss fights defeated!</p>
                  <button
                    type="button"
                    onClick={() => setListFilter("all")}
                    className={`mt-2 inline-flex cursor-pointer items-center rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
                  >
                    Show all bosses
                  </button>
                </div>
              ) : (
                <div role="listbox" aria-label="Boss progression order" className="divide-y divide-slate-100 md:max-h-[calc(100dvh-14.5rem)] md:overflow-y-auto overscroll-contain">
                  {visibleRailBosses.map((boss, idx) => {
                    const isSelected = activeBoss?.id === boss.id;
                    const isBeaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
                    const isNext = !isBeaten && highlightedBossId === boss.id;
                    const cardTitle = formatBossCardTitle(bundle, boss.trainer);
                    const locationSub = getBossLocationSubtitle(bundle, boss.trainer);
                    const specialty = formatBossSpecialty(boss.trainer);
                    const typeStyle = getBossTypeStyle(boss.trainer);
                    const levelInfo = getBossLevelBadge(boss.trainer, run.rules, dexIndex);

                    return (
                      <div
                        key={boss.id}
                        ref={(el) => { railRowRefs.current[boss.id] = el; }}
                        role="option"
                        aria-selected={isSelected}
                        className={`group relative flex items-center gap-2.5 transition ${
                          isCompact ? "px-2.5 py-2" : "px-3 py-2.5"
                        } ${
                          isSelected
                            ? "bg-indigo-50/85"
                            : isNext
                              ? "bg-amber-50/45 hover:bg-slate-50"
                              : "hover:bg-slate-50"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectBoss(boss.id, true)}
                          aria-label={`Inspect ${cardTitle}`}
                          className={`absolute inset-0 z-0 cursor-pointer text-left ${FOCUS_RING}`}
                        />

                        {/* Type / Category color spine */}
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: typeStyle.badgeBg }}
                          className={`pointer-events-none relative z-10 w-1 shrink-0 rounded-full ${isCompact ? "h-9" : "h-11"} ${isBeaten && !isSelected ? "opacity-55" : ""}`}
                        />

                        {/* Framed Trainer Sprite thumbnail */}
                        <div className={`pointer-events-none relative z-10 shrink-0 ${isBeaten && !isSelected ? "opacity-75" : ""}`}>
                          <TrainerSprite
                            meta={bundle.meta}
                            trainer={boss.trainer}
                            size={isCompact ? 38 : 44}
                            className="!rounded-lg"
                          />
                        </div>

                        {/* Boss name, location, specialty */}
                        <div className="pointer-events-none relative z-10 min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-semibold text-slate-400 tabular-nums">
                              {boss.trainer.badge_number != null ? `#${boss.trainer.badge_number}` : `${idx + 1}.`}
                            </span>
                            <span className={`truncate text-xs font-bold ${isBeaten ? "text-slate-500 line-through decoration-slate-300" : "text-slate-900"}`}>
                              {cardTitle}
                            </span>
                            {isNext && (
                              <span className="shrink-0 rounded bg-[var(--ce-accent)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                                Next
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-slate-500">
                            <span
                              style={{ backgroundColor: typeStyle.badgeBg, textShadow: "0 1px 1px rgba(0,0,0,0.38)" }}
                              className="inline-flex shrink-0 items-center rounded px-1.5 py-0.2 text-[10px] font-bold tracking-wide text-white uppercase"
                            >
                              {specialty}
                            </span>
                            {locationSub && <span className="truncate">{locationSub}</span>}
                          </div>
                        </div>

                        {/* Level Cap / Ace + Quick Defeat Toggle */}
                        <div className="relative z-20 flex shrink-0 items-center gap-2">
                          {levelInfo && (
                            <div className="pointer-events-none text-right leading-tight tabular-nums">
                              <div className={`text-[9px] font-semibold tracking-wider uppercase ${levelInfo.kind === "cap" ? "text-indigo-600" : "text-slate-400"}`}>
                                {levelInfo.kind === "cap" ? "Cap" : "Ace"}
                              </div>
                              <div className={`text-xs ${levelInfo.kind === "cap" ? "font-extrabold text-slate-900" : "font-semibold text-slate-600"}`}>
                                Lv.{levelInfo.level}
                              </div>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleTrainerBeaten(boss.id, !isBeaten);
                            }}
                            title={isBeaten ? `Mark ${cardTitle} as undefeated` : `Mark ${cardTitle} as defeated`}
                            aria-label={isBeaten ? `Mark ${cardTitle} as undefeated` : `Mark ${cardTitle} as defeated`}
                            className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border transition ${FOCUS_RING} ${
                              isBeaten
                                ? "border-emerald-300 bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                                : "border-slate-300 bg-white text-transparent hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-600"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Pane: Sticky Live Boss Prep Inspector */}
            {activeBoss && (
              <div className={`${mobileDetailOpen ? "block" : "hidden md:block"} min-w-0 space-y-3 md:sticky md:top-4`}>
                {/* Mobile Back / Prev / Next Bar */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-xs md:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileDetailOpen(false)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-indigo-700 ${FOCUS_RING}`}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>All Bosses ({defeatedShownCount}/{displayedBosses.length})</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!prevRailBoss}
                      onClick={() => prevRailBoss && selectBoss(prevRailBoss.id)}
                      aria-label="Previous boss"
                      className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={!nextRailBoss}
                      onClick={() => nextRailBoss && selectBoss(nextRailBoss.id)}
                      aria-label="Next boss"
                      className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <BossInspectorPane
                  bundle={bundle}
                  dexIndex={dexIndex}
                  run={run}
                  entry={activeBoss}
                  isNext={!run.beatenTrainers[activeBoss.id]?.beaten && highlightedBossId === activeBoss.id}
                  isCompact={isCompact}
                  onOpenTab={onOpenTab}
                  onToggleTrainerBeaten={onToggleTrainerBeaten}
                  onOpenCalcForTrainer={onOpenCalcForTrainer}
                  onEditBossTeam={onEditBossTeam}
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function BossInspectorPane({
  bundle, dexIndex, run, entry, isNext, isCompact,
  onOpenTab, onToggleTrainerBeaten, onOpenCalcForTrainer, onEditBossTeam,
}: {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  entry: BossDisplayEntry;
  isNext: boolean;
  isCompact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForTrainer?: (trainerId: string, partyIndex?: number) => void;
  onEditBossTeam?: (trainerId: string) => void;
}): ReactElement {
  const { id: trainerId, trainer } = entry;
  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const displayName = formatTrainerDisplayName(trainer);
  const cardTitle = formatBossCardTitle(bundle, trainer);
  const locationSub = getBossLocationSubtitle(bundle, trainer);
  const tabLabel = isMajorStoryBattle(trainer) && locationSub ? `${cardTitle} (${locationSub})` : cardTitle;
  const trainerLocation = resolveTrainerLocation(bundle, trainerId, trainer);
  const specialtyTypeSlug = trainer.specialty_type?.trim().toLowerCase() ?? null;
  const specialtyTypeName = specialtyTypeSlug ? (bundle.types[specialtyTypeSlug]?.name ?? titleCaseSlug(specialtyTypeSlug)) : null;
  const typeStyle = getBossTypeStyle(trainer);
  const levelBadge = getBossLevelBadge(trainer, run.rules, dexIndex);
  const battleFormatLabel = trainer.battle_format === "doubles" ? "Doubles" : trainer.battle_format === "multi" ? "Multi Battle" : null;

  const progress = run.beatenTrainers[trainerId];
  const loggedMembers = (progress?.teamLocationIds ?? [])
    .map((locId) => ({ locId, rec: run.encounters[locId] }))
    .filter((item): item is { locId: string; rec: NonNullable<typeof item.rec> } => Boolean(item.rec?.pokemonSlug));

  const aceIndex = useMemo(() => {
    if (trainer.party.length === 0) return -1;
    let bestIdx = 0;
    for (let i = 1; i < trainer.party.length; i += 1) {
      if (trainer.party[i].level >= trainer.party[bestIdx].level) bestIdx = i;
    }
    return bestIdx;
  }, [trainer.party]);

  return (
    <div className={isCompact ? "space-y-3" : "space-y-4"}>
      <Card compact={isCompact}>
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3.5">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={null} className="h-20 w-20 sm:h-24 sm:w-24" />
            <div className="min-w-0 space-y-1.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-lg sm:text-xl" : "text-xl sm:text-2xl"}`}>
                    {displayName}
                  </h2>
                  <button
                    type="button"
                    onClick={() => onOpenTab("trainer", trainerId, tabLabel)}
                    title={`Open ${displayName} in a dedicated tab`}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
                  >
                    <span>Tab</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>

                {(trainerLocation || locationSub) && (
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 sm:text-sm">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    {trainerLocation?.isNavigable ? (
                      <button
                        type="button"
                        onClick={() => onOpenTab("location", trainerLocation.id, trainerLocation.name)}
                        className={`cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 hover:underline ${FOCUS_RING}`}
                      >
                        {locationSub && locationSub !== trainerLocation.name ? `${locationSub} (${trainerLocation.name})` : trainerLocation.name}
                      </button>
                    ) : (
                      <span className="font-medium text-slate-600">{locationSub ?? trainerLocation?.name}</span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {specialtyTypeSlug && specialtyTypeName ? (
                  <TypeBadge type={specialtyTypeSlug} onClick={() => onOpenTab("type", specialtyTypeSlug, specialtyTypeName)} />
                ) : (
                  <span
                    style={{ backgroundColor: typeStyle.badgeBg, textShadow: "0 1px 2px rgba(0,0,0,0.4)" }}
                    className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase"
                  >
                    {formatBossSpecialty(trainer)}
                  </span>
                )}
                {levelBadge && (
                  <span
                    title={
                      levelBadge.kind === "cap"
                        ? "Enforced by your run's level cap rules"
                        : "Highest Pokémon level (not an enforced level cap)"
                    }
                    className={`inline-flex items-baseline gap-1 rounded-md border px-2 py-0.5 text-xs tabular-nums ${
                      levelBadge.kind === "cap"
                        ? "border-indigo-200 bg-indigo-50/70 font-extrabold text-indigo-950"
                        : "border-slate-200 bg-slate-50 font-bold text-slate-700"
                    }`}
                  >
                    <span className={`text-[10px] font-semibold tracking-wider uppercase ${levelBadge.kind === "cap" ? "text-indigo-600" : "text-slate-500"}`}>
                      {levelBadge.kind === "cap" ? "Cap" : "Ace"}
                    </span>
                    Lv. {levelBadge.level}
                  </span>
                )}
                {isNext && <StatusPill tone="indigo" size="xs"><Shield className="h-3 w-3" />Up Next</StatusPill>}
                {trainer.badge_number !== null && <StatusPill tone="amber" size="xs"><Award className="h-3 w-3" />Badge #{trainer.badge_number}</StatusPill>}
                {battleFormatLabel && (
                  <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">
                    {battleFormatLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
            {onOpenCalcForTrainer && (
              <button
                type="button"
                onClick={() => onOpenCalcForTrainer(trainerId, 0)}
                className={`inline-flex min-h-[38px] flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:min-h-0 sm:flex-none ${FOCUS_RING}`}
              >
                <Calculator className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>Calc vs Boss</span>
              </button>
            )}
            <BeatenToggleButton resetKey={trainerId} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(trainerId, next)} variant="primary" />
          </div>
        </div>

        {trainer.notes?.trim() && (
          <p className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs leading-relaxed text-slate-600">
            <span className="font-semibold text-slate-800">Scouting Note:</span> {trainer.notes.trim()}
          </p>
        )}

        {isBeaten && isBossVictoryPromptEligible(trainer) && onEditBossTeam && (
          <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Winning Team:</span>
              {loggedMembers.length > 0 ? loggedMembers.map(({ locId, rec }) => {
                const mon = bundle.pokemon[rec.pokemonSlug!];
                const isMvp = progress?.mvpLocationId === locId;
                const label = rec.nickname.trim() || mon?.display_name || titleCaseSlug(rec.pokemonSlug!);
                return (
                  <button
                    key={locId}
                    type="button"
                    onClick={() => onOpenTab("pokemon", rec.pokemonSlug!, mon?.display_name ?? titleCaseSlug(rec.pokemonSlug!))}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition hover:border-indigo-300 ${
                      isMvp ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-700"
                    } ${FOCUS_RING}`}
                  >
                    {mon && <PokemonBoxIcon pokemon={mon} />}
                    <span>{label}</span>
                    {isMvp && <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" />}
                  </button>
                );
              }) : <span className="text-xs text-slate-400">Not logged yet</span>}
            </div>
            <button
              type="button"
              onClick={() => onEditBossTeam(trainerId)}
              className={`inline-flex cursor-pointer items-center gap-1 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:self-auto ${FOCUS_RING}`}
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>{loggedMembers.length > 0 ? "Edit team" : "Log team"}</span>
            </button>
          </div>
        )}
      </Card>

      <section className={isCompact ? "space-y-2" : "space-y-2.5"}>
        <div className="flex items-center justify-between px-0.5">
          <h3 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
            Opponent Party ({trainer.party.length})
          </h3>
        </div>
        {trainer.party.length === 0 ? (
          <Card compact={isCompact} className="py-6 text-center text-xs text-slate-500">
            No party data available for this boss.
          </Card>
        ) : (
          <div className={`grid grid-cols-1 xl:grid-cols-2 ${isCompact ? "gap-2.5" : "gap-3.5"}`}>
            {trainer.party.map((mon, idx) => (
              <PartyPokemonCard
                key={`${mon.pokemon_id}-${idx}`}
                mon={mon}
                bundle={bundle}
                isCompact={isCompact}
                isAce={idx === aceIndex}
                onOpenTab={onOpenTab}
                onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(trainerId, idx) : undefined}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export const BossesView = memo(BossesViewImpl);
