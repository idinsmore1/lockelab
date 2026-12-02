import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  Award,
  Calculator,
  Check,
  ChevronDown,
  MessageSquarePlus,
  PanelRight,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { useSettingsStore } from "../state/settingsStore";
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
  onOpenSettings: () => void;
  onSelectRun: (runId: string) => void;
  onOpenNewRun: () => void;
  onGoToRunTab?: () => void;
  onGoToLevelCapTrainer?: () => void;
  onOpenMobileSidebar?: () => void;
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
  onOpenSettings,
  onSelectRun,
  onOpenNewRun,
  onGoToRunTab,
  onGoToLevelCapTrainer,
  onOpenMobileSidebar,
}: TopBarProps): ReactElement {
  const { isCompact } = useSettingsStore();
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
    <header className="sticky top-0 z-30 pt-safe border-b border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)] transition-colors">
      <div
        className={`mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4 ${
          isCompact ? "h-12 md:h-11" : "h-14"
        }`}
      >
        {/* Left: Brand, Run Switcher & Mode Toggle */}
        <div className="flex min-w-0 shrink items-center gap-2 sm:gap-3 md:shrink-0">
          <button
            type="button"
            onClick={onGoToRunTab}
            title="Go to Run tab"
            className="hidden cursor-pointer whitespace-nowrap rounded-md px-1.5 py-1 text-sm font-bold tracking-tight text-[var(--ce-header-text)] transition hover:bg-[var(--ce-header-chip)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] lg:inline-flex lg:items-center"
          >
            Catch&apos;Em
          </button>
          <span className="hidden h-4 w-px bg-[var(--ce-header-chip-border)] lg:inline-block" />

          <div ref={dropdownRef} className="relative min-w-0 max-w-[168px] sm:max-w-[210px] md:max-w-[140px] lg:max-w-[200px]">
            <button
              type="button"
              onClick={() => setDropdownOpen((open) => !open)}
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
              className={`inline-flex min-h-[36px] md:min-h-0 max-w-full items-center gap-1.5 rounded-md bg-[var(--ce-header-chip)] px-2.5 text-xs font-medium text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] transition hover:bg-[var(--ce-header-chip-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] cursor-pointer ${
                isCompact ? "py-1" : "py-1.5"
              }`}
            >
              <span className="truncate">{activeLabel}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[var(--ce-header-muted)] transition-transform ${
                  dropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {dropdownOpen && (
              <div
                role="menu"
                className="absolute left-0 z-50 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl"
              >
                <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Saved Runs
                </div>
                {runs.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-500">
                    No saved runs yet
                  </div>
                ) : (
                  <div className="max-h-60 overflow-y-auto overscroll-contain">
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
                          className={`flex min-h-[40px] md:min-h-0 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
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
                  className="flex min-h-[40px] md:min-h-0 w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-indigo-600 transition hover:bg-indigo-50"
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
            className="hidden md:inline-flex shrink-0 items-center rounded-lg bg-[var(--ce-header-chip)] p-0.5 ring-1 ring-[var(--ce-header-chip-border)]"
          >
            <button
              type="button"
              onClick={() => onChangeWorkspaceMode("tracker")}
              aria-pressed={workspaceMode === "tracker"}
              title="Run Tracker (T)"
              className={`inline-flex items-center rounded-md px-2.5 text-xs font-medium transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                isCompact ? "py-0.5" : "py-1"
              } ${
                workspaceMode === "tracker"
                  ? "bg-[var(--ce-accent)] text-white shadow-xs"
                  : "text-[var(--ce-header-muted)] hover:bg-[var(--ce-header-chip-hover)] hover:text-[var(--ce-header-text)]"
              }`}
            >
              Tracker
            </button>
            <button
              type="button"
              onClick={() => onChangeWorkspaceMode("calc")}
              aria-pressed={workspaceMode === "calc"}
              title="Damage Calculator (C)"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                isCompact ? "py-0.5" : "py-1"
              } ${
                workspaceMode === "calc"
                  ? "bg-[var(--ce-accent)] text-white shadow-xs"
                  : "text-[var(--ce-header-muted)] hover:bg-[var(--ce-header-chip-hover)] hover:text-[var(--ce-header-text)]"
              }`}
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" />
              <span>Calc</span>
            </button>
          </div>
        </div>

        {/* Center: Omnisearch Trigger (Desktop / Tablet; Mobile uses Bottom Nav Search) */}
        <div className="hidden md:flex min-w-0 flex-1 justify-center px-1 sm:px-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className={`flex w-full max-w-xl items-center justify-between gap-3 rounded-lg bg-[var(--ce-search-bg)] px-3 text-left text-[var(--ce-search-text)] shadow-xs ring-1 ring-white/10 transition hover:bg-[var(--ce-search-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
              isCompact ? "py-1 text-xs" : "py-1.5 text-sm"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-4 w-4 shrink-0 opacity-70" />
              <span className="truncate">
                Search Pokémon, trainers, routes, moves, items
              </span>
            </span>
            <kbd className="hidden shrink-0 rounded border border-[var(--ce-search-kbd-border)] bg-[var(--ce-search-kbd-bg)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--ce-search-text)] lg:inline-block">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Run Stats, Settings & Beta Feedback */}
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--ce-header-muted)] sm:gap-2">
          {/* Compact Badges & Level Cap (Mobile & Tablet < lg) */}
          <div className="flex items-center gap-1.5 lg:hidden">
            <button
              type="button"
              onClick={onGoToRunTab}
              title="Badges earned — go to Run tab"
              aria-label={`Badges: ${badgesEarned} of ${totalBadges}`}
              className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-header-chip)] px-2 py-1 text-[11px] font-semibold text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] tabular-nums transition active:scale-95"
            >
              <Award className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>
                {badgesEarned}/{totalBadges}
              </span>
            </button>

            {levelCap !== null && (
              <button
                type="button"
                onClick={onGoToLevelCapTrainer}
                disabled={!onGoToLevelCapTrainer}
                title={levelCapTrainerName ? `View ${levelCapTrainerName}` : "Go to level cap trainer"}
                className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-accent)] px-2 py-1 text-[11px] font-bold text-white tabular-nums shadow-xs transition active:scale-95 disabled:cursor-default"
              >
                <span className="opacity-85">Cap</span>
                <span>{levelCap}</span>
              </button>
            )}
          </div>

          <div className="hidden items-center gap-3 lg:flex">
            <button
              type="button"
              onClick={onGoToRunTab}
              title="Go to Run tab"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)] hover:ring-1 hover:ring-[var(--ce-header-chip-border)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
            >
              <span>Badges</span>
              <span className="font-semibold text-[var(--ce-header-text)] tabular-nums">
                {badgesEarned}
              </span>
              <span>of</span>
              <span className="font-semibold text-[var(--ce-header-text)] tabular-nums">
                {totalBadges}
              </span>
            </button>

            {levelCap !== null && (
              <>
                <span className="h-3.5 w-px bg-[var(--ce-header-chip-border)]" />
                <button
                  type="button"
                  onClick={onGoToLevelCapTrainer}
                  disabled={!onGoToLevelCapTrainer}
                  title={levelCapTrainerName ? `View ${levelCapTrainerName}` : "Go to level cap trainer"}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)] hover:ring-1 hover:ring-[var(--ce-header-chip-border)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] disabled:cursor-default disabled:hover:bg-transparent disabled:hover:ring-0"
                >
                  <span>Level cap</span>
                  <span className="rounded bg-[var(--ce-accent)] px-1.5 py-0.5 font-semibold text-white tabular-nums">
                    {levelCap}
                  </span>
                </button>
              </>
            )}
          </div>

          <span className="hidden h-3.5 w-px bg-[var(--ce-header-chip-border)] lg:inline-block" />

          {onOpenMobileSidebar && (
            <button
              type="button"
              onClick={onOpenMobileSidebar}
              title="Open Team & Run Info"
              aria-label="Open Team and Run Info"
              className={`hidden md:inline-flex lg:hidden items-center gap-1.5 rounded-md bg-[var(--ce-header-chip)] px-2 text-xs font-medium text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] transition hover:bg-[var(--ce-header-chip-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                isCompact ? "py-1" : "py-1.5"
              }`}
            >
              <PanelRight className="h-3.5 w-3.5 shrink-0 opacity-85" />
              <span>Team</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            title="Appearance & Settings (,)"
            aria-label="Open Appearance and Settings"
            className={`inline-flex min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 items-center justify-center gap-1.5 rounded-md bg-[var(--ce-header-chip)] px-2 text-xs font-medium text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] transition hover:bg-[var(--ce-header-chip-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] lg:px-2.5 ${
              isCompact ? "py-1" : "py-1.5"
            }`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span className="hidden lg:inline">Settings</span>
          </button>

          <a
            href={feedbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Report a bug or share beta feedback on GitHub"
            aria-label="Send beta feedback on GitHub"
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-md bg-[var(--ce-header-chip)] px-2 text-xs font-medium text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] transition hover:bg-[var(--ce-header-chip-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] lg:px-2.5 ${
              isCompact ? "py-1" : "py-1.5"
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span className="hidden xl:inline">Feedback</span>
          </a>
        </div>
      </div>
    </header>
  );
}
