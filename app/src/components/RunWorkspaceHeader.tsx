import { memo, useMemo, type ReactElement } from "react";
import { ChevronRight } from "lucide-react";
import {
  formatTrainerDisplayName,
  type ActiveLevelCapInfo,
  type DerivedDexIndex,
} from "../data/dex";
import { summarizeRunCounts } from "../state/runQueries";
import type { TrainerEntry } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { RunRulesBadge } from "./RunRulesBadge";
import { usePrototypeVariant } from "../prototype/prototypeContext";
import { FOCUS_RING } from "./ui";

export type RunWorkspaceHeaderTab = "run" | "bosses" | "roster";

export interface RunWorkspaceHeaderProps {
  tabKind: RunWorkspaceHeaderTab;
  dexIndex: DerivedDexIndex;
  run: RunState;
  badgesEarned: number;
  totalBadges: number;
  nextBoss: { id: string; trainer: TrainerEntry } | null;
  levelCapInfo: ActiveLevelCapInfo | null;
  isCompact: boolean;
  onOpenNextBoss: (trainerId: string, trainerName: string) => void;
  onUpdateRules?: (rules: string[]) => void;
}

export const RunWorkspaceHeader = memo(function RunWorkspaceHeader({
  tabKind,
  dexIndex,
  run,
  badgesEarned,
  totalBadges,
  nextBoss,
  levelCapInfo,
  isCompact,
  onOpenNextBoss,
  onUpdateRules,
}: RunWorkspaceHeaderProps): ReactElement {
  const { partyCount: party, boxCount: box, deadCount: dead, aliveCount: alive } = summarizeRunCounts(run);
  const open = useMemo(() => {
    const customLocations = run.customLocations ?? [];
    const customIdSet = new Set(customLocations.map((l) => l.id));
    const includedIds = new Set<string>();
    let openCount = 0;

    const hasBundleStarter = dexIndex.storyLocations.some(({ id }) => id === BUNDLE_STARTER_LOCATION_ID);
    if (!hasBundleStarter) {
      const id =
        !(STARTER_LOCATION_ID in run.encounters) && BUNDLE_STARTER_LOCATION_ID in run.encounters
          ? BUNDLE_STARTER_LOCATION_ID
          : STARTER_LOCATION_ID;
      includedIds.add(STARTER_LOCATION_ID);
      if (id === BUNDLE_STARTER_LOCATION_ID) includedIds.add(BUNDLE_STARTER_LOCATION_ID);
      if (!(STARTER_LOCATION_ID in run.encounters) && !(BUNDLE_STARTER_LOCATION_ID in run.encounters)) openCount += 1;
    }

    for (const { id, location } of dexIndex.storyLocations) {
      const isBundleStarter = id === BUNDLE_STARTER_LOCATION_ID;
      const effectiveId =
        isBundleStarter && !(BUNDLE_STARTER_LOCATION_ID in run.encounters) && STARTER_LOCATION_ID in run.encounters
          ? STARTER_LOCATION_ID
          : id;
      const isAdded = customIdSet.has(id);
      if ((!location.is_encounter_area && !isAdded && !(effectiveId in run.encounters)) || includedIds.has(effectiveId)) {
        continue;
      }
      includedIds.add(id);
      if (isBundleStarter) includedIds.add(STARTER_LOCATION_ID);
      if (!(effectiveId in run.encounters)) openCount += 1;
    }

    for (const customLoc of customLocations) {
      if (includedIds.has(customLoc.id)) continue;
      includedIds.add(customLoc.id);
      if (!(customLoc.id in run.encounters)) openCount += 1;
    }

    return openCount;
  }, [dexIndex.storyLocations, run.customLocations, run.encounters]);
  const counts = { alive, party, box, dead, open };

  const bossCounts = useMemo(() => {
    const total = dexIndex.bosses.length;
    let defeated = 0;
    for (const b of dexIndex.bosses) {
      if (run.beatenTrainers[b.id]?.beaten) defeated += 1;
    }
    return { defeated, total };
  }, [dexIndex.bosses, run.beatenTrainers]);

  const title =
    tabKind === "roster"
      ? "Roster"
      : tabKind === "bosses"
        ? "Bosses"
        : "Encounters";
  const subtitle =
    tabKind === "roster"
      ? `${counts.party} in party, ${counts.box} in box, ${counts.dead} dead`
      : tabKind === "bosses"
        ? totalBadges > 0
          ? `${badgesEarned} of ${totalBadges} badges`
          : `${bossCounts.defeated} of ${bossCounts.total} bosses defeated`
        : `${counts.alive} alive, ${counts.dead} dead, ${counts.open} encounters open`;

  const upNextTrainer = levelCapInfo?.trainer ?? nextBoss?.trainer ?? null;
  const upNextTrainerId = levelCapInfo?.trainerId ?? nextBoss?.id ?? null;
  const upNextLevel =
    levelCapInfo?.cap ??
    (upNextTrainer && upNextTrainer.party.length > 0
      ? Math.max(...upNextTrainer.party.map((p) => p.level))
      : null);
  const upNextLevelLabel = levelCapInfo ? `Cap ${upNextLevel}` : upNextLevel ? `Lv. ${upNextLevel}` : null;

  const compactSubtitle =
    tabKind === "roster"
      ? `${counts.party} party · ${counts.box} box · ${counts.dead} dead`
      : tabKind === "bosses"
        ? totalBadges > 0
          ? `${badgesEarned}/${totalBadges} badges`
          : `${bossCounts.defeated}/${bossCounts.total} defeated`
        : `${counts.alive} alive · ${counts.open} open`;

  const { variant } = usePrototypeVariant();
  const isOriginal = variant === "original";
  const isA = variant === "A";
  const isB = variant === "B";
  const isAB = variant === "AB";

  const statChips = useMemo<Array<{ label: string; value: number | string; danger?: boolean }>>(() => {
    if (tabKind === "roster") {
      return [
        { label: "Party", value: counts.party },
        { label: "Box", value: counts.box },
        { label: "Dead", value: counts.dead, danger: counts.dead > 0 },
      ];
    }
    if (tabKind === "bosses") {
      return totalBadges > 0
        ? [
            { label: "Badges", value: `${badgesEarned}/${totalBadges}` },
            { label: "Defeated", value: `${bossCounts.defeated}/${bossCounts.total}` },
          ]
        : [{ label: "Defeated", value: `${bossCounts.defeated}/${bossCounts.total}` }];
    }
    return [
      { label: "Alive", value: counts.alive },
      { label: "Dead", value: counts.dead, danger: counts.dead > 0 },
      { label: "Open", value: counts.open },
    ];
  }, [tabKind, counts.party, counts.box, counts.dead, counts.alive, counts.open, totalBadges, badgesEarned, bossCounts.defeated, bossCounts.total]);

  if (isA) {
    return (
      <header className={`${isCompact ? "mb-2 px-3 md:mb-2.5 md:px-0" : "mb-2 px-3 md:mb-3 md:px-0"} shrink-0 md:border-b md:border-[var(--proto-hairline)] md:pb-2.5`}>
        <div className="flex items-center justify-between gap-2 md:flex-wrap md:gap-3">
          <div className="flex min-w-0 items-center gap-2.5 md:flex-wrap">
            <h1 className={`proto-heading text-slate-900 ${isCompact ? "text-lg md:text-lg" : "text-xl md:text-[22px]"}`}>
              {title}
            </h1>
            <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
            <span className="hidden h-3.5 w-px bg-[var(--proto-hairline-strong)] md:inline-block" aria-hidden="true" />
            <div className="hidden md:flex items-center gap-2">
              {statChips.map((chip) => (
                <span key={chip.label} className="inline-flex items-baseline gap-1 text-[11px] proto-mono">
                  <span className={`font-semibold ${chip.danger ? "text-rose-600" : "text-slate-900"}`}>{chip.value}</span>
                  <span className="text-[10px] tracking-wider text-slate-500 uppercase">{chip.label}</span>
                </span>
              ))}
            </div>
          </div>
          <span className="shrink-0 text-[11px] font-medium text-slate-500 proto-mono md:hidden">{compactSubtitle}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
              className={`hidden md:inline-flex cursor-pointer items-center gap-2 rounded-md border border-[var(--proto-hairline-strong)] bg-[var(--ce-surface)] px-2.5 py-1 text-xs transition hover:border-[var(--ce-accent)] ${FOCUS_RING}`}
            >
              <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase proto-mono">Next</span>
              <span className="font-semibold text-slate-900">{formatTrainerDisplayName(upNextTrainer)}</span>
              {upNextLevelLabel && (
                <span className="rounded bg-[var(--ce-accent-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--ce-accent)] proto-mono">
                  {upNextLevelLabel}
                </span>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
    );
  }

  if (isB) {
    return (
      <header className={`${isCompact ? "mb-2.5 px-3 md:mb-3 md:px-0" : "mb-2.5 px-3 md:mb-4 md:px-0"} shrink-0 md:border-b md:border-[var(--ce-border)] md:pb-3`}>
        <div className="flex items-center justify-between gap-2 md:flex-wrap md:gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2.5 md:flex-wrap">
              <h1 className={`proto-heading text-slate-900 ${isCompact ? "text-xl md:text-2xl" : "text-2xl md:text-[32px] leading-tight"}`}>
                {title}
              </h1>
              <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
            </div>
            <p className={`hidden md:block mt-0.5 ${isCompact ? "text-xs" : "text-[13px]"} text-slate-500`}>
              {subtitle}
            </p>
          </div>
          <span className="shrink-0 text-xs font-medium text-slate-500 proto-mono md:hidden">{compactSubtitle}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
              className={`proto-tactile-chip hidden md:inline-flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--ce-border)] border-l-[3px] border-l-[var(--ce-accent)] bg-[var(--ce-surface)] px-3 py-1.5 text-xs transition hover:border-[var(--ce-accent)]/60 ${FOCUS_RING}`}
            >
              <span className="text-left leading-tight">
                <span className="block text-[10px] font-medium tracking-wider text-slate-500 uppercase proto-mono">Up Next</span>
                <span className="font-semibold text-slate-900">{formatTrainerDisplayName(upNextTrainer)}</span>
              </span>
              {upNextLevelLabel && (
                <span className="rounded bg-[var(--ce-accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ce-accent)] proto-mono">
                  {upNextLevelLabel}
                </span>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
    );
  }

  if (isAB) {
    return (
      <header className={`${isCompact ? "mb-2 px-3 md:mb-3 md:px-0" : "mb-2.5 px-3 md:mb-3.5 md:px-0"} shrink-0`}>
        <div className="flex items-center justify-between gap-2 md:flex-wrap md:gap-3">
          <div className="flex min-w-0 items-center gap-2.5 md:flex-wrap">
            <h1 className={`proto-heading text-slate-900 ${isCompact ? "text-lg md:text-xl" : "text-xl sm:text-2xl md:text-[26px]"}`}>
              {title}
            </h1>
            <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
            <div className="hidden md:flex items-center gap-1.5">
              {statChips.map((chip) => (
                <span
                  key={chip.label}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--proto-hairline)] bg-[var(--ce-surface)]/80 px-2 py-0.5 text-[11px] text-slate-600"
                >
                  <span className={`font-semibold proto-mono ${chip.danger ? "text-rose-600" : "text-slate-900"}`}>{chip.value}</span>
                  <span>{chip.label}</span>
                </span>
              ))}
            </div>
          </div>
          <span className="shrink-0 text-xs font-medium text-slate-500 proto-mono md:hidden">{compactSubtitle}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
              className={`hidden md:inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--proto-hairline-strong)] bg-[var(--ce-surface)] px-2.5 py-1.5 text-xs shadow-2xs transition hover:border-[var(--ce-accent)]/50 hover:shadow-xs ${FOCUS_RING}`}
            >
              <span className="text-slate-500">Next</span>
              <span className="font-semibold text-slate-900">{formatTrainerDisplayName(upNextTrainer)}</span>
              {upNextLevelLabel && (
                <span className="rounded bg-[var(--ce-accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ce-accent)] proto-mono">
                  {upNextLevelLabel}
                </span>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
    );
  }

  return (
    <header className={`${isCompact ? "mb-2 px-3 md:mb-3 md:px-0" : "mb-2 px-3 md:mb-4 md:px-0"} space-y-0 md:space-y-1.5 shrink-0`}>
      <div className="flex items-center justify-between gap-2 md:flex-wrap md:gap-3">
        <div className="flex min-w-0 items-center gap-2 md:flex-wrap">
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-lg md:text-xl" : "text-xl sm:text-2xl md:text-3xl"}`}>
            {title}
          </h1>
          <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
        </div>
        <span className={`shrink-0 text-xs font-medium text-slate-500 tabular-nums md:hidden ${!isOriginal ? "proto-mono" : ""}`}>{compactSubtitle}</span>

        {upNextTrainer && upNextTrainerId && (
          <button
            type="button"
            onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
            title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
            className={`hidden md:inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}
          >
            <span className="text-slate-500">Next:</span>
            <span className="font-semibold text-slate-900">{formatTrainerDisplayName(upNextTrainer)}</span>
            {upNextLevelLabel && (
              <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                {upNextLevelLabel}
              </span>
            )}
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </button>
        )}
      </div>

      <p className={`hidden md:block ${isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}`}>{subtitle}</p>
    </header>
  );
});
