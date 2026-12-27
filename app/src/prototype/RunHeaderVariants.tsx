/**
 * THROWAWAY PROTOTYPE — Wayfinder #51 RunWorkspaceHeader Variants (A, B, C)
 */
import { useMemo, type ReactElement } from "react";
import { ChevronRight, Shield, Swords } from "lucide-react";
import { getBossTypeStyle, formatBossCardTitle } from "../components/BossesSection";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { RunRulesBadge } from "../components/RunRulesBadge";
import { TrainerSprite } from "../components/TrainerSprite";
import { FOCUS_RING } from "../components/ui";
import { formatTrainerDisplayName, type ActiveLevelCapInfo, type DerivedDexIndex } from "../data/dex";
import { summarizeRunCounts } from "../state/runQueries";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import type { RunWorkspaceHeaderTab } from "../components/RunWorkspaceHeader";

export interface LabRunHeaderProps {
  variant: "A" | "B" | "C";
  tabKind: RunWorkspaceHeaderTab;
  bundle?: GameBundle;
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

export function LabRunWorkspaceHeader({
  variant,
  tabKind,
  bundle,
  dexIndex,
  run,
  badgesEarned,
  totalBadges,
  nextBoss,
  levelCapInfo,
  isCompact,
  onOpenNextBoss,
  onUpdateRules,
}: LabRunHeaderProps): ReactElement {
  const { partyCount: party, boxCount: box, deadCount: dead, aliveCount: alive } = summarizeRunCounts(run);

  const { open, totalLocations } = useMemo(() => {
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

    return { open: openCount, totalLocations: Math.max(1, includedIds.size) };
  }, [dexIndex.storyLocations, run.customLocations, run.encounters]);

  const bossCounts = useMemo(() => {
    const total = dexIndex.bosses.length;
    let defeated = 0;
    for (const b of dexIndex.bosses) {
      if (run.beatenTrainers[b.id]?.beaten) defeated += 1;
    }
    return { defeated, total: Math.max(1, total) };
  }, [dexIndex.bosses, run.beatenTrainers]);

  const title = tabKind === "roster" ? "Roster" : tabKind === "bosses" ? "Bosses" : "Encounters";
  const upNextTrainer = levelCapInfo?.trainer ?? nextBoss?.trainer ?? null;
  const upNextTrainerId = levelCapInfo?.trainerId ?? nextBoss?.id ?? null;
  const upNextLevel =
    levelCapInfo?.cap ??
    (upNextTrainer && upNextTrainer.party.length > 0
      ? Math.max(...upNextTrainer.party.map((p) => p.level))
      : null);
  const upNextLevelLabel = upNextLevel != null ? `Lv. ${upNextLevel}` : null;
  const upNextStyle = upNextTrainer ? getBossTypeStyle(upNextTrainer) : null;
  const upNextAce = useMemo(() => {
    if (!bundle || !upNextTrainer || upNextTrainer.party.length === 0) return null;
    const ace = upNextTrainer.party.reduce((best, p) => (p.level >= best.level ? p : best), upNextTrainer.party[0]);
    return bundle.pokemon[ace.pokemon_id] ?? null;
  }, [bundle, upNextTrainer]);

  const compactSummary =
    tabKind === "roster"
      ? `${party} party · ${box} box · ${dead} dead`
      : tabKind === "bosses"
        ? totalBadges > 0
          ? `${badgesEarned}/${totalBadges} badges`
          : `${bossCounts.defeated}/${bossCounts.total} defeated`
        : `${alive} alive · ${dead} dead · ${open} open`;

  /* --------------------------------------------------------------------------
     VARIANT C · Ultra-Compact 40px Instrument Strip
     -------------------------------------------------------------------------- */
  if (variant === "C") {
    return (
      <header className={`shrink-0 border-b lab-border ${isCompact ? "mb-2 px-3 py-1.5 md:mb-2.5 md:px-0" : "mb-2 px-3 py-2 md:mb-3 md:px-0"}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="text-base font-bold tracking-tight lab-text md:text-lg">{title}</h1>
            <RunRulesBadge rules={run.rules} isCompact onUpdateRules={onUpdateRules} />
            <span className="hidden h-3.5 w-px bg-[var(--ce-border)] md:inline-block" />
            <div className="hidden items-center gap-1.5 md:flex">
              {tabKind === "run" && (
                <>
                  <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[11px] font-semibold">{party} Party</span>
                  <span className="lab-badge lab-status-box px-1.5 py-0.5 text-[11px] font-semibold">{box} Box</span>
                  <span className="lab-badge lab-status-dead px-1.5 py-0.5 text-[11px] font-semibold">{dead} Dead</span>
                  <span className="lab-badge lab-status-open px-1.5 py-0.5 text-[11px] font-semibold">{open} Open</span>
                </>
              )}
              {tabKind === "bosses" && (
                <>
                  <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[11px] font-semibold">
                    {badgesEarned}/{totalBadges} Badges
                  </span>
                  <span className="lab-badge lab-status-open px-1.5 py-0.5 text-[11px] font-semibold">
                    {bossCounts.defeated}/{bossCounts.total} Defeated
                  </span>
                </>
              )}
              {tabKind === "roster" && (
                <>
                  <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[11px] font-semibold">{party}/6 Party</span>
                  <span className="lab-badge lab-status-box px-1.5 py-0.5 text-[11px] font-semibold">{box} Box</span>
                  <span className="lab-badge lab-status-dead px-1.5 py-0.5 text-[11px] font-semibold">{dead} Graveyard</span>
                </>
              )}
            </div>
          </div>

          <span className="shrink-0 text-[11px] font-semibold lab-muted tabular-nums md:hidden">{compactSummary}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              className={`hidden md:inline-flex cursor-pointer items-center gap-1.5 lab-btn px-2 py-1 text-xs ${FOCUS_RING}`}
            >
              <Swords className="h-3.5 w-3.5 lab-accent-text" aria-hidden="true" />
              <span className="lab-muted">Next:</span>
              <span className="font-bold lab-text">{bundle ? formatBossCardTitle(bundle, upNextTrainer) : formatTrainerDisplayName(upNextTrainer)}</span>
              {upNextLevelLabel && (
                <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold">{upNextLevelLabel}</span>
              )}
              <ChevronRight className="h-3.5 w-3.5 lab-muted" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT B · Unified Progress Ribbon Header
     -------------------------------------------------------------------------- */
  if (variant === "B") {
    const loggedCount = Math.max(0, totalLocations - open);
    const barPct =
      tabKind === "bosses"
        ? Math.round((bossCounts.defeated / bossCounts.total) * 100)
        : tabKind === "roster"
          ? Math.round((party / 6) * 100)
          : Math.round((loggedCount / totalLocations) * 100);

    return (
      <header className={`shrink-0 ${isCompact ? "mb-2 md:mb-3" : "mb-2.5 md:mb-4"}`}>
        <div className={`lab-well flex flex-wrap items-center justify-between gap-2.5 rounded-none border-x-0 px-3 md:rounded-xl md:border-x ${isCompact ? "py-2 md:px-3.5" : "py-2.5 md:px-4"}`}>
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className={`font-bold tracking-tight lab-text ${isCompact ? "text-lg" : "text-xl"}`}>{title}</h1>
            <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
          </div>

          {/* Center live progress bar (desktop) */}
          <div className="hidden min-w-[180px] max-w-[280px] flex-1 flex-col gap-1 lg:flex">
            <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
              <span className="lab-muted">{compactSummary}</span>
              <span className="lab-accent-text">{barPct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--ce-border)]">
              <div
                className="h-full rounded-sm transition-[width] duration-300"
                style={{ width: `${barPct}%`, backgroundColor: "var(--ce-accent)" }}
              />
            </div>
          </div>

          <span className="shrink-0 text-xs font-semibold lab-muted tabular-nums lg:hidden">{compactSummary}</span>

          {upNextTrainer && upNextTrainerId && (
            <button
              type="button"
              onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
              className={`hidden md:inline-flex cursor-pointer items-center gap-2 lab-btn px-2.5 py-1 text-xs ${FOCUS_RING}`}
            >
              {upNextAce && <PokemonBoxIcon pokemon={upNextAce} className="-my-1 shrink-0" />}
              <div className="text-left leading-tight">
                <div className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Up Next</div>
                <div className="font-bold lab-text">
                  {bundle ? formatBossCardTitle(bundle, upNextTrainer) : formatTrainerDisplayName(upNextTrainer)}
                </div>
              </div>
              {upNextLevelLabel && (
                <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[11px] font-bold">{upNextLevelLabel}</span>
              )}
              <ChevronRight className="h-3.5 w-3.5 lab-muted" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT A · Editorial Canvas Header + Bookmark-Spine Up Next Chip
     -------------------------------------------------------------------------- */
  return (
    <header className={`shrink-0 ${isCompact ? "mb-2 px-3 md:mb-3 md:px-0" : "mb-2.5 px-3 md:mb-4 md:px-0"}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className={`font-bold tracking-tight lab-text ${isCompact ? "text-lg md:text-xl" : "text-xl md:text-2xl"}`}>
              {title}
            </h1>
            <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
          </div>
          <p className={`mt-0.5 hidden text-xs font-medium lab-muted tabular-nums md:block ${isCompact ? "" : "md:text-[13px]"}`}>
            {compactSummary}
          </p>
        </div>

        <span className="shrink-0 text-xs font-semibold lab-muted tabular-nums md:hidden">{compactSummary}</span>

        {upNextTrainer && upNextTrainerId && (
          <button
            type="button"
            onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
            title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
            className={`hidden md:inline-flex cursor-pointer items-center gap-2.5 overflow-hidden lab-sheet py-1.5 pr-2.5 pl-0 text-xs transition hover:border-[var(--ce-accent)] ${FOCUS_RING}`}
          >
            <span
              aria-hidden="true"
              className="w-1 self-stretch shrink-0"
              style={{ backgroundColor: upNextStyle?.badgeBg ?? "var(--ce-accent)" }}
            />
            {bundle ? (
              <TrainerSprite meta={bundle.meta} trainer={upNextTrainer} size={30} className="!rounded-md shrink-0" />
            ) : (
              <Shield className="h-4 w-4 lab-accent-text" aria-hidden="true" />
            )}
            <div className="text-left leading-tight">
              <div className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Up Next</div>
              <div className="font-bold lab-text">{formatTrainerDisplayName(upNextTrainer)}</div>
            </div>
            {upNextLevelLabel && (
              <span className="lab-badge lab-status-party ml-1 px-1.5 py-0.5 text-[11px] font-bold">
                {upNextLevelLabel}
              </span>
            )}
            <ChevronRight className="h-3.5 w-3.5 lab-muted" aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
}
