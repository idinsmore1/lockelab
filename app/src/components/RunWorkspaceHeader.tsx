import { memo, useMemo, type ReactElement } from "react";
import { ChevronRight, Shield } from "lucide-react";
import {
  formatTrainerDisplayName,
  type ActiveLevelCapInfo,
  type DerivedDexIndex,
} from "../data/dex";
import { getDualTrainerSpriteUrls, getTrainerSpriteUrls } from "../data/sprites";
import { summarizeRunCounts } from "../state/runQueries";
import { useIsLab } from "../state/settingsStore";
import type { GameMeta, TrainerEntry } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { getBossSpineColor } from "./BossesSection";
import { RunRulesBadge } from "./RunRulesBadge";
import { TrainerSprite } from "./TrainerSprite";
import { FOCUS_RING } from "./ui";

export type RunWorkspaceHeaderTab = "run" | "bosses" | "roster";

export interface RunWorkspaceHeaderProps {
  tabKind: RunWorkspaceHeaderTab;
  gameMeta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>;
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
  gameMeta,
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
  const isLab = useIsLab();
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
  const labUpNextLevelLabel = levelCapInfo ? `Lv. ${levelCapInfo.cap}` : null;

  const compactSubtitle =
    tabKind === "roster"
      ? `${counts.party} party · ${counts.box} box · ${counts.dead} dead`
      : tabKind === "bosses"
        ? totalBadges > 0
          ? `${badgesEarned}/${totalBadges} badges`
          : `${bossCounts.defeated}/${bossCounts.total} defeated`
        : `${counts.alive} alive · ${counts.open} open`;

  const labSubtitle =
    tabKind === "run"
      ? `${counts.alive} alive · ${counts.dead} dead · ${counts.open} open`
      : compactSubtitle;

  if (isLab) {
    const upNextSpineColor = upNextTrainer
      ? (upNextTrainer.specialty_type?.trim() ? getBossSpineColor(upNextTrainer) : "var(--ce-accent)")
      : "var(--ce-accent)";
    const upNextHasSprite = Boolean(
      upNextTrainer &&
      (getDualTrainerSpriteUrls(gameMeta, upNextTrainer) || getTrainerSpriteUrls(gameMeta, upNextTrainer)),
    );

    return (
      <header className={`shrink-0 ${isCompact ? "mb-2 px-3 md:mb-3 md:px-0" : "mb-2.5 px-3 md:mb-4 md:px-0"}`}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className={`font-bold tracking-tight text-[var(--ce-text)] ${isCompact ? "text-lg md:text-xl" : "text-xl md:text-2xl"}`}>
                {title}
              </h1>
              <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
            </div>
            <p className={`mt-0.5 hidden text-xs font-medium text-[var(--ce-text-muted)] tabular-nums md:block ${isCompact ? "" : "md:text-[13px]"}`}>
              {labSubtitle}
            </p>
          </div>

          <span className="shrink-0 text-xs font-medium text-[var(--ce-text-muted)] tabular-nums md:hidden">{compactSubtitle}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
              className={`ce-sheet hidden cursor-pointer items-center gap-2.5 overflow-hidden py-1.5 pr-2.5 pl-0 text-xs transition hover:border-[var(--ce-accent)] md:inline-flex ${FOCUS_RING}`}
            >
              <span
                aria-hidden="true"
                className="w-1 shrink-0 self-stretch"
                style={{ backgroundColor: upNextSpineColor }}
              />
              {upNextHasSprite ? (
                <TrainerSprite meta={gameMeta} trainer={upNextTrainer} size={32} zoom className="!rounded-md" />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]"
                >
                  <Shield className="h-3.5 w-3.5" />
                </span>
              )}
              <div className="text-left leading-tight">
                <div className="text-[10px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">Up Next</div>
                <div className="font-bold text-[var(--ce-text)]">{formatTrainerDisplayName(upNextTrainer)}</div>
              </div>
              {labUpNextLevelLabel && (
                <span className="ml-1 rounded-md border border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--ce-accent-text)] tabular-nums">
                  {labUpNextLevelLabel}
                </span>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-[var(--ce-text-muted)]" aria-hidden="true" />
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
        <span className="shrink-0 text-xs font-medium text-slate-500 tabular-nums md:hidden">{compactSubtitle}</span>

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
