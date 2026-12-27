import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  ArrowLeft, Award, Calculator, Check, ChevronLeft, ChevronRight,
  MapPin, NotebookPen, Shield, Skull, Swords, Trophy,
} from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import {
  formatBossCardTitle, formatBossSpecialty, getBossLocationSubtitle, getBossTypeStyle,
} from "../components/BossesSection";
import { RunCompletionBanner } from "../components/RunCompletionBanner";
import { TrainerSprite } from "../components/TrainerSprite";
import { TypeBadge } from "../components/TypeBadge";
import { WinningTeamStrip } from "../components/WinningTeamStrip";
import { Card, FOCUS_RING, SegmentedControl, StatusPill } from "../components/ui";
import {
  formatTrainerDisplayName, getActiveLevelCapInfo, getBossLevelBadge, getDisplayedBossEntries,
  getNextBoss, isBossVictoryPromptEligible, resolveTrainerLocation,
  type BossDisplayEntry, type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { extractBadgeName, getGymBadgeIconUrl } from "../data/sprites";
import { useSettingsStore } from "../state/settingsStore";
import { usePrototype } from "../prototype/prototypeContext";
import { LabBossesView } from "../prototype/BossesViewVariants";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";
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
  onWipedHere?: (trainerId: string) => void;
  focusedBossRequest?: { trainerId: string; seq: number } | null;
  onActiveBossChange?: (trainerId: string | null) => void;
}

const LIST_FILTER_OPTIONS = [
  { value: "all", label: "All", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "remaining", label: "Remaining", activeClass: "bg-indigo-600 text-white shadow-xs" },
] as const;

const MOBILE_BOSS_ROW_CV_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 64px",
};

/** Dedicated Bosses tab (Concept B): chronological gauntlet rail with trainer sprites + sticky live Boss Prep Inspector. */
function BossesViewImpl({
  bundle, dexIndex, run, onOpenTab, onToggleTrainerBeaten,
  onOpenCalcForTrainer, onEditBossTeam, onGoToEncounters,
  onOpenHallOfFame, onOpenHallOfFameModal, onWipedHere, focusedBossRequest, onActiveBossChange,
}: BossesViewProps): ReactElement {
  const { isCompact, settings, setShowLeagueBosses, setShowStoryBattles } = useSettingsStore();
  const showAllBosses = settings.showLeagueBosses;
  const showStoryBattles = settings.showStoryBattles;

  const [listFilter, setListFilter] = useState<"all" | "remaining">("all");
  const [selectedBossId, setSelectedBossId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const railRowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const railListRef = useRef<HTMLUListElement | null>(null);
  const didInitialScrollRef = useRef<string | null>(null);

  const scrollRailToBoss = (trainerId: string): void => {
    const container = railListRef.current;
    const el = railRowRefs.current[trainerId];
    if (!container || !el || container.scrollHeight <= container.clientHeight) return;
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const relativeTop = elRect.top - containerRect.top + container.scrollTop;
    const targetTop = relativeTop - (container.clientHeight - elRect.height) / 2;
    container.scrollTop = Math.max(0, targetTop);
  };

  const displayedBosses = useMemo(
    () => getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: showAllBosses, showStoryBattles }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle, dexIndex, run.beatenTrainers, run.encounters, run.playerGender, showAllBosses, showStoryBattles],
  );

  const levelCapInfo = useMemo(
    () => getActiveLevelCapInfo(bundle, dexIndex, run),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle, dexIndex, run.beatenTrainers, run.encounters, run.playerGender, run.rules],
  );
  const nextBoss = useMemo(
    () => getNextBoss(dexIndex, run.beatenTrainers, { bundle, run }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle, dexIndex, run.beatenTrainers, run.encounters, run.playerGender],
  );

  const upcomingBosses = useMemo(
    () => displayedBosses.filter((e) => !run.beatenTrainers[e.id]?.beaten),
    [displayedBosses, run.beatenTrainers],
  );
  const defeatedShownCount = displayedBosses.length - upcomingBosses.length;
  const defeatedPct = displayedBosses.length > 0 ? Math.round((defeatedShownCount / displayedBosses.length) * 100) : 0;
  const allShownDefeated = displayedBosses.length > 0 && defeatedShownCount === displayedBosses.length;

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

  useEffect(() => {
    if (!focusedBossRequest) return;
    setSelectedBossId(focusedBossRequest.trainerId);
    setMobileDetailOpen(true);
    scrollRailToBoss(focusedBossRequest.trainerId);
  }, [focusedBossRequest]);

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
    onActiveBossChange?.(activeBoss?.id ?? null);
  }, [activeBoss?.id, onActiveBossChange]);

  useEffect(() => {
    if (!activeBoss || didInitialScrollRef.current === run.id) return;
    if (railRowRefs.current[activeBoss.id]) {
      didInitialScrollRef.current = run.id;
      scrollRailToBoss(activeBoss.id);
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
    <div className={`flex min-h-0 flex-1 flex-col ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
      <RunCompletionBanner
        bundle={bundle}
        dexIndex={dexIndex}
        run={run}
        onOpenHallOfFame={onOpenHallOfFame}
        onOpenHallOfFameModal={onOpenHallOfFameModal}
      />

      {displayedBosses.length === 0 ? (
        <Card compact={isCompact}>
          <p className="py-8 text-center text-sm text-slate-500">No boss battles configured for this game.</p>
        </Card>
      ) : (
        <>
          {/* Mobile Full-Bleed Progress & Compact Filter Strip */}
          {!mobileDetailOpen && (
            <div className="shrink-0 border-y border-slate-200 bg-white md:hidden">
              <div
                role="progressbar"
                aria-label="Bosses defeated"
                aria-valuenow={defeatedShownCount}
                aria-valuemin={0}
                aria-valuemax={displayedBosses.length}
                className="h-1 w-full bg-slate-100"
              >
                <div
                  style={{ width: `${defeatedPct}%` }}
                  className={`h-full transition-[width] duration-500 ease-out ${
                    allShownDefeated ? "bg-amber-500" : "bg-indigo-600"
                  }`}
                />
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {filterToggles.map((t) => {
                    const shortLabel = t.label.startsWith("Elite Four") ? "E4" : t.label.startsWith("Major Story") ? "Story" : t.label;
                    return (
                      <button
                        key={t.label}
                        type="button"
                        aria-pressed={t.checked}
                        onClick={() => t.onChange(!t.checked)}
                        className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-semibold transition ${FOCUS_RING} ${
                          t.checked
                            ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                            : "border-slate-200 bg-white text-slate-500"
                        }`}
                      >
                        {t.checked && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                        <span>{shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5" role="group" aria-label="Boss list filter">
                  <button
                    type="button"
                    aria-pressed={listFilter === "all"}
                    onClick={() => setListFilter("all")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      listFilter === "all" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600"
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    aria-pressed={listFilter === "remaining"}
                    onClick={() => setListFilter("remaining")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      listFilter === "remaining" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600"
                    }`}
                  >
                    Rem
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Filter & Progress Toolbar (Desktop) */}
          <Card compact={isCompact} className={`hidden shrink-0 md:block ${isCompact ? "!px-0 !py-2.5" : "!px-0 !py-3"}`}>
            <div className={`grid grid-cols-1 items-center gap-y-2.5 md:grid-cols-[minmax(280px,0.78fr)_minmax(0,1.55fr)] ${isCompact ? "md:gap-x-3" : "md:gap-x-3.5 xl:gap-x-4"}`}>
              <div className="flex items-center justify-center px-3.5 md:border-r md:border-slate-200/80">
                <div className="w-full max-w-[260px]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border shadow-2xs ${
                          allShownDefeated
                            ? "border-amber-300 bg-amber-50 text-amber-600"
                            : "border-indigo-200/80 bg-indigo-50 text-indigo-600"
                        }`}
                        aria-hidden="true"
                      >
                        {allShownDefeated ? <Trophy className="h-3.5 w-3.5" /> : <Swords className="h-3.5 w-3.5" />}
                      </span>
                      <div className="leading-none tabular-nums">
                        <span className={`font-extrabold tracking-tight text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>
                          {defeatedShownCount}
                        </span>
                        {" "}
                        <span className="text-xs font-semibold text-slate-400">
                          / {displayedBosses.length}
                        </span>
                        {" "}
                        <span className="text-xs font-semibold text-slate-600">
                          defeated
                        </span>
                      </div>
                    </div>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        allShownDefeated
                          ? "border-amber-200 bg-amber-50 text-amber-700"
                          : "border-indigo-200/80 bg-indigo-50 text-indigo-700"
                      }`}
                    >
                      {defeatedPct}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Bosses defeated"
                    aria-valuenow={defeatedShownCount}
                    aria-valuemin={0}
                    aria-valuemax={displayedBosses.length}
                    className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80"
                  >
                    <div
                      style={{ width: `${defeatedPct}%` }}
                      className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                        allShownDefeated
                          ? "bg-gradient-to-r from-amber-500 to-amber-400"
                          : "bg-gradient-to-r from-indigo-600 to-indigo-400"
                      }`}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-slate-100 px-3.5 pt-2.5 md:border-t-0 md:pt-0 md:pl-0 md:pr-4">
                {hasStarterPlaceholderRivals ? (
                  <span className="text-[11px] text-slate-500">
                    Log your starter on the{" "}
                    {onGoToEncounters ? (
                      <button type="button" onClick={onGoToEncounters} className={`cursor-pointer font-semibold text-indigo-700 hover:text-indigo-900 ${FOCUS_RING}`}>
                        Encounters tab
                      </button>
                    ) : "Encounters tab"}{" "}
                    to match your rival&apos;s exact team
                  </span>
                ) : <span aria-hidden="true" className="hidden md:block" />}

                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 w-full sm:w-auto sm:justify-end">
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
            </div>
          </Card>

          {/* Viewport-locked Split Chronological Rail + Boss Prep Inspector */}
          <div className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] items-stretch md:grid-cols-[minmax(280px,0.78fr)_minmax(0,1.55fr)] ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-3.5 xl:gap-4"}`}>
            {/* Left Pane: Strict Top-to-Bottom Gauntlet Rail with Trainer Sprites */}
            <div className={`${mobileDetailOpen ? "hidden md:flex" : "flex"} h-full min-h-0 flex-col overflow-hidden bg-white md:rounded-xl md:border md:border-slate-200 md:shadow-xs`}>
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
                <ul ref={railListRef} role="list" aria-label="Boss progression order" className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain pb-6 [mask-image:linear-gradient(to_bottom,black_92%,transparent_100%)] md:pb-0 md:[mask-image:none]">
                  {visibleRailBosses.map((boss, idx) => {
                    const isSelected = activeBoss?.id === boss.id;
                    const isBeaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
                    const hasPrepNote = Boolean(run.beatenTrainers[boss.id]?.prepNotes?.trim());
                    const isNext = !isBeaten && highlightedBossId === boss.id;
                    const cardTitle = formatBossCardTitle(bundle, boss.trainer);
                    const locationSub = getBossLocationSubtitle(bundle, boss.trainer);
                    const specialty = formatBossSpecialty(boss.trainer);
                    const typeStyle = getBossTypeStyle(boss.trainer);
                    const levelInfo = getBossLevelBadge(boss.trainer, run.rules, dexIndex);

                    return (
                      <li
                        key={boss.id}
                        ref={(el) => { railRowRefs.current[boss.id] = el; }}
                        style={visibleRailBosses.length > 16 ? MOBILE_BOSS_ROW_CV_STYLE : undefined}
                        className={`group relative flex items-center gap-2 lg:gap-2.5 transition ${
                          isCompact ? "px-2.5 py-2" : "px-2.5 py-2.5 lg:px-3"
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
                          aria-current={isSelected ? "true" : undefined}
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
                            {hasPrepNote && (
                              <span title="Has prep notes" aria-label="Has prep notes" className="inline-flex shrink-0 items-center text-amber-500">
                                <NotebookPen className="h-3 w-3" aria-hidden="true" />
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
                            className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition ${FOCUS_RING} ${
                              isBeaten
                                ? "border-emerald-300 bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
                                : "border-slate-300 bg-white text-transparent hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-600"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Right Pane: Live Boss Prep Inspector */}
            {activeBoss && (
              <div className={`${mobileDetailOpen ? "flex" : "hidden md:flex"} h-full min-h-0 min-w-0 flex-col gap-0 overflow-clip`}>
                {/* Mobile Back / Prev / Next Bar */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-y border-slate-200 bg-white px-3 py-2 md:hidden">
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
                  onWipedHere={onWipedHere}
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function BossGymBadge({ meta, badgeNumber, notes }: { meta: GameBundle["meta"]; badgeNumber: number; notes?: string | null }): ReactElement {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const badgeName = extractBadgeName(notes);
  const iconUrl = badgeName ? getGymBadgeIconUrl(meta, badgeName) : null;

  if (!badgeName || !iconUrl || failedUrl === iconUrl) {
    return <StatusPill tone="amber" size="xs" className="whitespace-nowrap"><Award className="h-3 w-3 shrink-0" />Badge #{badgeNumber}</StatusPill>;
  }

  const label = `${badgeName} (Badge #${badgeNumber})`;
  return (
    <img
      src={iconUrl}
      alt={label}
      title={label}
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(iconUrl)}
      className="h-6 w-6 shrink-0 object-contain"
    />
  );
}

function BossInspectorPane({
  bundle, dexIndex, run, entry, isNext, isCompact,
  onOpenTab, onToggleTrainerBeaten, onOpenCalcForTrainer, onEditBossTeam, onWipedHere,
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
  onWipedHere?: (trainerId: string) => void;
}): ReactElement {
  const { id: trainerId, trainer } = entry;
  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const displayName = formatTrainerDisplayName(trainer);
  const locationSub = getBossLocationSubtitle(bundle, trainer);
  const resolvedLoc = resolveTrainerLocation(bundle, dexIndex, trainerId, trainer);
  const trainerLocation = resolvedLoc.locationId && resolvedLoc.locationName
    ? { id: resolvedLoc.locationId, name: resolvedLoc.locationName, isNavigable: true }
    : trainer.location_id
      ? { id: trainer.location_id, name: titleCaseSlug(trainer.location_id), isNavigable: false }
      : null;
  const specialtyTypeSlug = trainer.specialty_type?.trim().toLowerCase() ?? null;
  const specialtyTypeName = specialtyTypeSlug ? (bundle.types[specialtyTypeSlug]?.name ?? titleCaseSlug(specialtyTypeSlug)) : null;
  const typeStyle = getBossTypeStyle(trainer);
  const battleFormatLabel = trainer.battle_format === "doubles" ? "Doubles" : trainer.battle_format === "multi" ? "Multi Battle" : null;

  const progress = run.beatenTrainers[trainerId];

  const aceIndex = useMemo(() => {
    if (trainer.party.length === 0) return -1;
    let bestIdx = 0;
    for (let i = 1; i < trainer.party.length; i += 1) {
      if (trainer.party[i].level >= trainer.party[bestIdx].level) bestIdx = i;
    }
    return bestIdx;
  }, [trainer.party]);

  const useThreeCols = trainer.party.length >= 5;

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${isCompact ? "gap-0 md:gap-2" : "gap-0 md:gap-2.5"}`}>
      <Card compact className={`@container shrink-0 rounded-none border-x-0 border-t-0 !px-3.5 shadow-none md:rounded-xl md:border md:shadow-xs ${isCompact ? "!py-2.5" : "!py-3"}`}>
        <div className="flex flex-col gap-3 @[45rem]:flex-row @[45rem]:items-center @[45rem]:justify-between @[45rem]:gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={null} className="h-14 w-14 @sm:h-16 @sm:w-16" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base leading-tight font-bold tracking-tight text-slate-900 @sm:text-lg">
                {displayName}
              </h2>

              {(trainerLocation || locationSub) && (
                <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-slate-500">
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                  {trainerLocation?.isNavigable ? (
                    <button
                      type="button"
                      onClick={() => onOpenTab("location", trainerLocation.id, trainerLocation.name)}
                      className={`min-w-0 truncate cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 ${FOCUS_RING}`}
                    >
                      {locationSub && locationSub !== trainerLocation.name ? `${locationSub} (${trainerLocation.name})` : trainerLocation.name}
                    </button>
                  ) : (
                    <span className="min-w-0 truncate font-medium text-slate-600">{locationSub ?? trainerLocation?.name}</span>
                  )}
                </div>
              )}

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {specialtyTypeSlug && specialtyTypeName ? (
                  <TypeBadge type={specialtyTypeSlug} onClick={() => onOpenTab("type", specialtyTypeSlug, specialtyTypeName)} />
                ) : (
                  <span
                    style={{ backgroundColor: typeStyle.badgeBg, textShadow: "0 1px 2px rgba(0,0,0,0.4)" }}
                    className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase whitespace-nowrap"
                  >
                    {formatBossSpecialty(trainer)}
                  </span>
                )}
                {isNext && <StatusPill tone="indigo" size="xs" className="whitespace-nowrap"><Shield className="h-3 w-3 shrink-0" />Up Next</StatusPill>}
                {trainer.badge_number !== null && (
                  <BossGymBadge meta={bundle.meta} badgeNumber={trainer.badge_number} notes={trainer.notes} />
                )}
                {battleFormatLabel && (
                  <span className="inline-flex items-center rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-800 whitespace-nowrap">
                    {battleFormatLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 @[45rem]:shrink-0 @[45rem]:gap-2 @[45rem]:border-t-0 @[45rem]:pt-0">
            {onOpenCalcForTrainer && (
              <button
                type="button"
                onClick={() => onOpenCalcForTrainer(trainerId, 0)}
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:px-3 ${FOCUS_RING}`}
              >
                <Calculator className="h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
                <span>Calc vs Boss</span>
              </button>
            )}
            <BeatenToggleButton resetKey={trainerId} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(trainerId, next)} variant="primary" />
            {!isBeaten && !run.endedRun && onWipedHere && (
              <button
                type="button"
                onClick={() => onWipedHere(trainerId)}
                title={`Record whiteout against ${displayName}`}
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border border-rose-200/90 bg-rose-50/60 px-2 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100 sm:px-2.5 @[26rem]:ml-auto @[45rem]:ml-0 ${FOCUS_RING}`}
              >
                <Skull className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Wiped here</span>
                <span className="sm:hidden">Wiped</span>
              </button>
            )}
          </div>
        </div>

        {isBeaten && isBossVictoryPromptEligible(trainer) && onEditBossTeam && (
          <WinningTeamStrip
            bundle={bundle}
            run={run}
            progress={progress}
            variant="tiles"
            onOpenTab={onOpenTab}
            onEditTeam={() => onEditBossTeam(trainerId)}
            className="mt-2.5"
          />
        )}
      </Card>

      <section className="flex min-h-0 flex-1 flex-col gap-1.5 px-3 pt-2.5 md:px-0 md:pt-0">
        <div className="flex shrink-0 items-center justify-between px-0.5">
          <h3 className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
            Opponent Party ({trainer.party.length})
          </h3>
        </div>
        {trainer.party.length === 0 ? (
          <Card compact={isCompact} className="py-6 text-center text-xs text-slate-500">
            No party data available for this boss.
          </Card>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 pr-0.5 [mask-image:linear-gradient(to_bottom,black_92%,transparent_100%)] md:pb-1 md:[mask-image:none]">
            <div className={`grid grid-cols-1 lg:grid-cols-2 ${useThreeCols ? "xl:grid-cols-3" : ""} ${isCompact ? "gap-2" : "gap-2.5"}`}>
              {trainer.party.map((mon, idx) => (
                <PartyPokemonCard
                  key={`${trainerId}-${mon.pokemon_id}-${idx}`}
                  mon={mon}
                  bundle={bundle}
                  isCompact={isCompact}
                  isAce={idx === aceIndex}
                  dense={useThreeCols}
                  onOpenTab={onOpenTab}
                  onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(trainerId, idx) : undefined}
                />
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export const BossesView = memo(function BossesView(props: BossesViewProps): ReactElement {
  const { variant, isLab } = usePrototype();
  if (isLab && variant !== "orig") {
    return (
      <LabBossesView
        variant={variant}
        bundle={props.bundle}
        dexIndex={props.dexIndex}
        run={props.run}
        onOpenTab={props.onOpenTab}
        onToggleTrainerBeaten={props.onToggleTrainerBeaten}
        onOpenCalcForTrainer={props.onOpenCalcForTrainer}
        onWipedHere={props.onWipedHere}
      />
    );
  }
  return <BossesViewImpl {...props} />;
});
