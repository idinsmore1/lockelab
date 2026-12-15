import { memo, type ReactElement } from "react";
import { Flag, Skull, Trophy } from "lucide-react";
import { hasDefeatedChampion, type DerivedDexIndex } from "../data/dex";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { FOCUS_RING } from "./ui";

export interface RunCompletionBannerProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenHallOfFame?: () => void;
  onOpenHallOfFameModal?: () => void;
}

export const RunCompletionBanner = memo(function RunCompletionBanner({
  bundle,
  dexIndex,
  run,
  onOpenHallOfFame,
  onOpenHallOfFameModal,
}: RunCompletionBannerProps): ReactElement | null {
  if (run.endedRun) {
    const isWhiteout = run.endedRun.outcome === "whiteout";
    return (
      <section
        className={`flex flex-col gap-3 rounded-xl border px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between ${
          isWhiteout ? "border-rose-200/90 bg-rose-50/50" : "border-slate-300/90 bg-slate-100/70"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
              isWhiteout
                ? "border-rose-300/80 bg-rose-100 text-rose-700"
                : "border-slate-300 bg-slate-200/80 text-slate-700"
            }`}
          >
            {isWhiteout ? (
              <Skull className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Flag className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900">
              {isWhiteout
                ? `Run Ended — Whiteout${run.endedRun.trainerName ? ` vs. ${run.endedRun.trainerName}` : ""}`
                : "Run Archived — Abandoned"}
            </div>
            <p className="truncate text-[11px] text-slate-600">
              View your full run summary, export stats, or start your next attempt.
            </p>
          </div>
        </div>
        {onOpenHallOfFame && (
          <button
            type="button"
            onClick={onOpenHallOfFame}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
          >
            {isWhiteout ? (
              <Skull className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Open Run Summary</span>
          </button>
        )}
      </section>
    );
  }

  if (!hasDefeatedChampion(bundle, dexIndex, run)) {
    return null;
  }

  const hofAction =
    run.hallOfFame && onOpenHallOfFame
      ? { label: "Open Hall of Fame", onClick: onOpenHallOfFame }
      : onOpenHallOfFameModal
        ? { label: "Record Hall of Fame", onClick: onOpenHallOfFameModal }
        : null;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-amber-200/90 bg-gradient-to-r from-amber-50 via-indigo-50/35 to-emerald-50/35 px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-300/80 bg-amber-100 text-amber-600">
          <Trophy className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-extrabold text-slate-900">
            {run.hallOfFame ? "Champion Run Cleared — Hall of Fame Ready" : "Champion Defeated!"}
          </div>
          <p className="truncate text-[11px] text-slate-600">
            {run.hallOfFame
              ? `${run.hallOfFame.team.length} Hall of Fame Pokémon recorded · Export your winning run for stats anytime.`
              : "Record your Final Gauntlet team and export your winning run."}
          </p>
        </div>
      </div>
      {hofAction && (
        <button
          type="button"
          onClick={hofAction.onClick}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
        >
          <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{hofAction.label}</span>
        </button>
      )}
    </section>
  );
});
