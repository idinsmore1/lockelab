import { useMemo, type ReactElement } from "react";
import { ChevronRight, FileUp, PanelRight, RefreshCw } from "lucide-react";
import {
  formatTrainerDisplayName,
  type ActiveLevelCapInfo,
  type DerivedDexIndex,
} from "../data/dex";
import type { TrainerEntry } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { RunRulesBadge } from "./RunRulesBadge";
import { useSettingsStore } from "../state/settingsStore";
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
  onOpenSaveImport: () => void;
  onQuickResyncSave?: () => void;
  linkedSaveFileName?: string | null;
  onOpenTeamDrawer: () => void;
  onUpdateRules?: (rules: string[]) => void;
}

export function RunWorkspaceHeader({
  tabKind,
  dexIndex,
  run,
  badgesEarned,
  totalBadges,
  nextBoss,
  levelCapInfo,
  isCompact,
  onOpenNextBoss,
  onOpenSaveImport,
  onQuickResyncSave,
  linkedSaveFileName,
  onOpenTeamDrawer,
  onUpdateRules,
}: RunWorkspaceHeaderProps): ReactElement {
  const counts = useMemo(() => {
    let party = 0;
    let box = 0;
    let dead = 0;
    for (const r of Object.values(run.encounters)) {
      if (r.outcome !== "caught" || !r.pokemonSlug) continue;
      if (r.status === "dead") dead += 1;
      else if (r.status === "party") party += 1;
      else box += 1;
    }

    const customLocations = run.customLocations ?? [];
    const customIdSet = new Set(customLocations.map((l) => l.id));
    const includedIds = new Set<string>();
    let open = 0;

    const hasBundleStarter = dexIndex.storyLocations.some(({ id }) => id === BUNDLE_STARTER_LOCATION_ID);
    if (!hasBundleStarter) {
      const id =
        !(STARTER_LOCATION_ID in run.encounters) && BUNDLE_STARTER_LOCATION_ID in run.encounters
          ? BUNDLE_STARTER_LOCATION_ID
          : STARTER_LOCATION_ID;
      includedIds.add(STARTER_LOCATION_ID);
      if (id === BUNDLE_STARTER_LOCATION_ID) includedIds.add(BUNDLE_STARTER_LOCATION_ID);
      if (!(STARTER_LOCATION_ID in run.encounters) && !(BUNDLE_STARTER_LOCATION_ID in run.encounters)) open += 1;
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
      if (!(effectiveId in run.encounters)) open += 1;
    }

    for (const customLoc of customLocations) {
      if (includedIds.has(customLoc.id)) continue;
      includedIds.add(customLoc.id);
      if (!(customLoc.id in run.encounters)) open += 1;
    }

    return { alive: party + box, party, box, dead, open };
  }, [dexIndex.storyLocations, run.customLocations, run.encounters]);

  const bossCounts = useMemo(() => {
    const total = dexIndex.bosses.length;
    let defeated = 0;
    for (const b of dexIndex.bosses) {
      if (run.beatenTrainers[b.id]?.beaten) defeated += 1;
    }
    return { defeated, total };
  }, [dexIndex.bosses, run.beatenTrainers]);

  const { settings } = useSettingsStore();
  const title =
    tabKind === "roster"
      ? "Roster"
      : tabKind === "bosses"
        ? "Bosses"
        : settings.unifiedRunTab
          ? "Run"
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

  return (
    <header className={`flex flex-wrap items-center justify-between gap-3 ${isCompact ? "mb-3" : "mb-5"}`}>
      <div className={isCompact ? "space-y-0.5" : "space-y-1"}>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl" : "text-2xl sm:text-3xl"}`}>
            {title}
          </h1>
          <RunRulesBadge rules={run.rules} isCompact={isCompact} onUpdateRules={onUpdateRules} />
        </div>
        <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>{subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {linkedSaveFileName && onQuickResyncSave && (
          <button
            type="button"
            onClick={onQuickResyncSave}
            title={`Re-read ${linkedSaveFileName} and review changes`}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Re-sync</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSaveImport}
          title="Import or sync a Gen 1–9 save file (.sav, .dsv, .srm, main, SaveData.bin)"
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 ${FOCUS_RING}`}
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sync Save</span>
        </button>

        {upNextTrainer && upNextTrainerId && (
          <button
            type="button"
            onClick={() => onOpenNextBoss(upNextTrainerId, formatTrainerDisplayName(upNextTrainer))}
            title={`Jump to ${formatTrainerDisplayName(upNextTrainer)} in Bosses`}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}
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

        <button
          type="button"
          onClick={onOpenTeamDrawer}
          title="Open Team & Run Info"
          aria-label="Open Team and Run Info"
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-slate-50 hover:text-slate-900 ${FOCUS_RING}`}
        >
          <PanelRight className="h-3.5 w-3.5 shrink-0 opacity-85" aria-hidden="true" />
          <span>Team</span>
        </button>
      </div>
    </header>
  );
}
