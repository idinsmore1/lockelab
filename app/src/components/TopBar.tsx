import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  Calculator,
  Check,
  ChevronDown,
  MessageSquarePlus,
  Plus,
  Search,
} from "lucide-react";
import type { RunState } from "../types/run";

export type WorkspaceMode = "tracker" | "calc";

export interface TopBarProps {
  activeRun: RunState | null;
  runs: RunState[];
  gameName: string;
  badgesEarned: number;
  totalBadges: number;
  levelCap: number | null;
  levelCapTrainerName?: string | null;
  workspaceMode: WorkspaceMode;
  feedbackUrl: string;
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void;
  onOpenSearch: () => void;
  onSelectRun: (runId: string) => void;
  onOpenNewRun: () => void;
  onGoToRunTab?: () => void;
  onGoToLevelCapTrainer?: () => void;
}

/**
 * Top navigation header with run switcher, workspace mode toggle, Omnisearch trigger, and run progress stats.
 */
export function TopBar({
  activeRun,
  runs,
  gameName,
  badgesEarned,
  totalBadges,
  levelCap,
  levelCapTrainerName,
  workspaceMode,
  feedbackUrl,
  onChangeWorkspaceMode,
  onOpenSearch,
  onSelectRun,
  onOpenNewRun,
  onGoToRunTab,
  onGoToLevelCapTrainer,
}: TopBarProps): ReactElement {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent): void => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [dropdownOpen]);

  const activeLabel = activeRun ? activeRun.name : gameName || "Select run";

  return (
    <header className="bg-[#161e2e] text-white border-b border-slate-800/80">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4">
        {/* Left: Brand, Run Switcher & Mode Toggle */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onGoToRunTab}
            title="Go to Run tab"
            className="hidden cursor-pointer whitespace-nowrap rounded-md px-1.5 py-1 text-sm font-bold tracking-tight text-white transition hover:bg-slate-800/90 hover:text-indigo-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 sm:inline-flex sm:items-center"
          >
            Catch&apos;Em
          </button>
          <span className="hidden h-4 w-px bg-slate-700 sm:inline-block" />

          <div ref={dropdownRef} className="relative max-w-[130px] sm:max-w-[200px]">
            <button
              type="button"
              onClick={() => setDropdownOpen((open) => !open)}
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
              className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-100 ring-1 ring-slate-700 transition hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <span className="truncate">{activeLabel}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                  dropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {dropdownOpen && (
              <div
                role="menu"
                className="absolute left-0 z-50 mt-1.5 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl"
              >
                <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Saved Runs
                </div>
                {runs.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-500">
                    No saved runs yet
                  </div>
                ) : (
                  <div className="max-h-60 overflow-y-auto">
                    {runs.map((run) => {
                      const isActive = activeRun?.id === run.id;
                      return (
                        <button
                          key={run.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onSelectRun(run.id);
                            setDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                            isActive
                              ? "bg-indigo-50 font-semibold text-indigo-700"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span className="truncate">{run.name}</span>
                          {isActive && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDropdownOpen(false);
                    onOpenNewRun();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-indigo-600 transition hover:bg-indigo-50"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>New run</span>
                </button>
              </div>
            )}
          </div>

          <div
            role="group"
            aria-label="Workspace mode"
            className="inline-flex shrink-0 items-center rounded-lg bg-slate-800/90 p-0.5 ring-1 ring-slate-700"
          >
            <button
              type="button"
              onClick={() => onChangeWorkspaceMode("tracker")}
              aria-pressed={workspaceMode === "tracker"}
              title="Run Tracker (T)"
              className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                workspaceMode === "tracker"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-300 hover:bg-slate-700/50 hover:text-white"
              }`}
            >
              Tracker
            </button>
            <button
              type="button"
              onClick={() => onChangeWorkspaceMode("calc")}
              aria-pressed={workspaceMode === "calc"}
              title="Damage Calculator (C)"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                workspaceMode === "calc"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-300 hover:bg-slate-700/50 hover:text-white"
              }`}
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" />
              <span>Calc</span>
            </button>
          </div>
        </div>

        {/* Center: Omnisearch Trigger */}
        <div className="flex min-w-0 flex-1 justify-center px-1 sm:px-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex w-full max-w-xl items-center justify-between gap-3 rounded-lg bg-white px-3 py-1.5 text-left text-sm text-slate-500 shadow-xs ring-1 ring-slate-200/20 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate">
                Search Pokémon, trainers, routes, moves, items
              </span>
            </span>
            <kbd className="hidden shrink-0 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-500 sm:inline-block">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Run Stats & Beta Feedback */}
        <div className="flex shrink-0 items-center gap-3 text-xs text-slate-300">
          <div className="hidden items-center gap-4 md:flex">
            <button
              type="button"
              onClick={onGoToRunTab}
              title="Go to Run tab"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition hover:bg-slate-800/90 hover:text-white hover:ring-1 hover:ring-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <span className="text-slate-400">Badges</span>
              <span className="font-semibold text-white tabular-nums">
                {badgesEarned}
              </span>
              <span className="text-slate-400">of</span>
              <span className="font-semibold text-white tabular-nums">
                {totalBadges}
              </span>
            </button>

            {levelCap !== null && (
              <>
                <span className="h-3.5 w-px bg-slate-700" />
                <button
                  type="button"
                  onClick={onGoToLevelCapTrainer}
                  disabled={!onGoToLevelCapTrainer}
                  title={levelCapTrainerName ? `View ${levelCapTrainerName}` : "Go to level cap trainer"}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition hover:bg-slate-800/90 hover:text-white hover:ring-1 hover:ring-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-slate-300 disabled:hover:ring-0"
                >
                  <span className="text-slate-400">Level cap</span>
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-semibold text-indigo-200 ring-1 ring-indigo-400/30 tabular-nums">
                    {levelCap}
                  </span>
                </button>
              </>
            )}
          </div>

          <span className="hidden h-3.5 w-px bg-slate-700 md:inline-block" />

          <a
            href={feedbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Report a bug or share beta feedback on GitHub"
            aria-label="Send beta feedback on GitHub"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-800/90 px-2 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-slate-700 transition hover:bg-slate-700/80 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 lg:px-2.5"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
            <span className="hidden lg:inline">Feedback</span>
          </a>
        </div>
      </div>
    </header>
  );
}
