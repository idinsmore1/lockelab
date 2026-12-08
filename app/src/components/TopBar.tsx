import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import {
  Award,
  Calculator,
  Check,
  ChevronDown,
  MessageSquarePlus,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useEscapeKey } from "../hooks/useEscapeKey";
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
  onRenameRun?: (runId: string, name: string) => void;
  onDeleteRun?: (runId: string) => void;
  onOpenNewRun: () => void;
  onGoToRunTab?: () => void;
  onGoToLevelCapTrainer?: () => void;
  onOpenMobileSidebar?: () => void;
}

const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]";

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
  onRenameRun,
  onDeleteRun,
  onOpenNewRun,
  onGoToRunTab,
  onGoToLevelCapTrainer,
  onOpenMobileSidebar,
}: TopBarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [editingRunId, setEditingRunId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteRunId, setConfirmDeleteRunId] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEscapeKey(
    dropdownOpen,
    () => {
      if (editingRunId) {
        setEditingRunId(null);
      } else if (confirmDeleteRunId) {
        setConfirmDeleteRunId(null);
      } else {
        setDropdownOpen(false);
        triggerRef.current?.focus();
      }
    },
    { exclusive: true, preventDefault: true },
  );

  useEffect(() => {
    if (!dropdownOpen) {
      setEditingRunId(null);
      setConfirmDeleteRunId(null);
      return;
    }
    const handlePointerDown = (event: MouseEvent): void => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [dropdownOpen]);

  useEffect(() => {
    if (!editingRunId) return;
    const frameId = requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frameId);
  }, [editingRunId]);

  const handleCommitRename = (event: FormEvent<HTMLFormElement>, runId: string): void => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (trimmed && onRenameRun) {
      onRenameRun(runId, trimmed);
    }
    setEditingRunId(null);
  };

  const padY = isCompact ? "py-1" : "py-1.5";
  const chipClass = `items-center gap-1.5 rounded-md bg-[var(--ce-header-chip)] px-2 text-xs font-medium text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] transition hover:bg-[var(--ce-header-chip-hover)] cursor-pointer ${FOCUS_RING} ${padY}`;
  const statBtnClass = `inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)] hover:ring-1 hover:ring-[var(--ce-header-chip-border)] ${FOCUS_RING}`;
  const modeBtnClass = (mode: WorkspaceMode): string =>
    `inline-flex items-center gap-1.5 rounded-md px-2 lg:px-2.5 text-xs font-medium transition cursor-pointer ${FOCUS_RING} ${
      isCompact ? "py-0.5" : "py-1"
    } ${
      workspaceMode === mode
        ? "bg-[var(--ce-accent)] text-white shadow-xs"
        : "text-[var(--ce-header-muted)] hover:bg-[var(--ce-header-chip-hover)] hover:text-[var(--ce-header-text)]"
    }`;

  const activeLabel = activeRun ? activeRun.name : gameName || "Select run";
  const levelCapTitle = levelCapTrainerName ? `View ${levelCapTrainerName}` : "Go to level cap trainer";

  return (
    <header className="sticky top-0 z-30 pt-safe border-b border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)] transition-colors">
      <div
        className={`mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4 ${
          isCompact ? "h-12 md:h-11" : "h-14"
        }`}
      >
        {/* Left: Brand, Run Switcher & Mode Toggle */}
        <div className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2.5 lg:gap-3 lg:shrink-0">
          <button
            type="button"
            onClick={onGoToRunTab}
            title="Go to Run tab"
            aria-label="LockeLab — Go to Run tab"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md p-1 text-sm font-bold tracking-tight text-[var(--ce-header-text)] transition hover:bg-[var(--ce-header-chip)] lg:px-1.5 lg:py-1 ${FOCUS_RING}`}
          >
            <img
              src="/icons/pwa-192x192.png"
              alt=""
              aria-hidden="true"
              className={`shrink-0 rounded-md ring-1 ring-white/15 ${
                isCompact ? "h-6 w-6" : "h-7 w-7"
              }`}
            />
            <span className="hidden lg:inline">LockeLab</span>
          </button>
          <span className="hidden h-4 w-px shrink-0 bg-[var(--ce-header-chip-border)] sm:inline-block" />

          <div ref={dropdownRef} className="relative min-w-0 max-w-[148px] sm:max-w-[210px] md:max-w-[132px] lg:max-w-[200px]">
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setDropdownOpen((open) => !open)}
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
              className={`inline-flex min-h-[36px] md:min-h-0 max-w-full px-2.5 ${chipClass}`}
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
                className="absolute left-0 z-50 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl"
              >
                <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Saved Runs
                </div>
                {runs.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-500">No saved runs yet</div>
                ) : (
                  <div className="max-h-64 overflow-y-auto overscroll-contain">
                    {runs.map((run) => {
                      const isActive = activeRun?.id === run.id;
                      const isEditing = editingRunId === run.id;
                      const isConfirmingDelete = confirmDeleteRunId === run.id;

                      if (isEditing) {
                        return (
                          <form
                            key={run.id}
                            onSubmit={(event) => handleCommitRename(event, run.id)}
                            className="flex items-center gap-1.5 px-2.5 py-1.5"
                          >
                            <input
                              ref={renameInputRef}
                              type="text"
                              value={renameDraft}
                              onChange={(event) => setRenameDraft(event.target.value)}
                              aria-label={`Rename ${run.name}`}
                              className="min-w-0 flex-1 rounded-md border border-indigo-400 bg-white px-2 py-1 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500/25 focus:outline-none"
                            />
                            <button
                              type="submit"
                              aria-label="Save run name"
                              title="Save"
                              disabled={!renameDraft.trim()}
                              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-indigo-600 text-white transition hover:bg-indigo-700 disabled:opacity-40"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingRunId(null)}
                              aria-label="Cancel rename"
                              title="Cancel"
                              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        );
                      }

                      if (isConfirmingDelete) {
                        return (
                          <div
                            key={run.id}
                            className="flex items-center justify-between gap-2 bg-red-50/70 px-3 py-2 text-xs"
                          >
                            <span className="min-w-0 truncate font-medium text-red-800">
                              Delete &ldquo;{run.name}&rdquo;?
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteRun?.(run.id);
                                  setConfirmDeleteRunId(null);
                                  if (runs.length <= 1) {
                                    setDropdownOpen(false);
                                  }
                                }}
                                className="cursor-pointer rounded-md bg-red-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-red-700"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRunId(null)}
                                className="cursor-pointer rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={run.id} className="group flex items-center gap-1 px-1.5 py-0.5">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onSelectRun(run.id);
                              setDropdownOpen(false);
                            }}
                            className={`flex min-h-[38px] md:min-h-0 flex-1 min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition cursor-pointer ${
                              isActive ? "bg-indigo-50 font-semibold text-indigo-700" : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="truncate">{run.name}</span>
                            {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />}
                          </button>

                          {onRenameRun && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDeleteRunId(null);
                                setEditingRunId(run.id);
                                setRenameDraft(run.name);
                              }}
                              aria-label={`Rename ${run.name}`}
                              title="Rename run"
                              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {onDeleteRun && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setEditingRunId(null);
                                setConfirmDeleteRunId(run.id);
                              }}
                              aria-label={`Delete ${run.name}`}
                              title="Delete run"
                              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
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
                  className="flex min-h-[40px] md:min-h-0 w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-indigo-600 transition hover:bg-indigo-50 cursor-pointer"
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
              className={modeBtnClass("tracker")}
            >
              Tracker
            </button>
            <button
              type="button"
              onClick={() => onChangeWorkspaceMode("calc")}
              aria-pressed={workspaceMode === "calc"}
              title="Damage Calculator (C)"
              className={modeBtnClass("calc")}
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" />
              <span>Calc</span>
            </button>
          </div>
        </div>

        {/* Center: Omnisearch Trigger */}
        <div className="hidden md:flex min-w-[160px] flex-1 justify-center px-1 lg:px-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className={`flex w-full max-w-xl items-center justify-between gap-2 lg:gap-3 rounded-lg bg-[var(--ce-search-bg)] px-2.5 lg:px-3 text-left text-[var(--ce-search-text)] shadow-xs ring-1 ring-white/10 transition hover:bg-[var(--ce-search-hover)] cursor-pointer ${FOCUS_RING} ${
              isCompact ? "py-1 text-xs" : "py-1.5 text-sm"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-4 w-4 shrink-0 opacity-70" />
              <span className="truncate">Search Pokémon, trainers, routes, moves, items</span>
            </span>
            <kbd className="hidden shrink-0 rounded border border-[var(--ce-search-kbd-border)] bg-[var(--ce-search-kbd-bg)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--ce-search-text)] lg:inline-block">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Run Stats, Settings & Beta Feedback */}
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--ce-header-muted)] sm:gap-2">
          <div className="flex items-center gap-1.5 lg:hidden">
            <button
              type="button"
              onClick={onGoToRunTab}
              title="Badges earned — go to Run tab"
              aria-label={`Badges: ${badgesEarned} of ${totalBadges}`}
              className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-header-chip)] px-2 py-1 text-[11px] font-semibold text-[var(--ce-header-text)] ring-1 ring-[var(--ce-header-chip-border)] tabular-nums transition active:scale-95"
            >
              <Award className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>{badgesEarned}/{totalBadges}</span>
            </button>

            {levelCap !== null && (
              <button
                type="button"
                onClick={onGoToLevelCapTrainer}
                disabled={!onGoToLevelCapTrainer}
                title={levelCapTitle}
                className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-accent)] px-2 py-1 text-[11px] font-bold text-white tabular-nums shadow-xs transition active:scale-95 disabled:cursor-default"
              >
                <span className="opacity-85">Cap</span>
                <span>{levelCap}</span>
              </button>
            )}
          </div>

          <div className="hidden items-center gap-3 lg:flex">
            <button type="button" onClick={onGoToRunTab} title="Go to Run tab" className={statBtnClass}>
              <span>Badges</span>
              <span className="font-semibold text-[var(--ce-header-text)] tabular-nums">{badgesEarned}</span>
              <span>of</span>
              <span className="font-semibold text-[var(--ce-header-text)] tabular-nums">{totalBadges}</span>
            </button>

            {levelCap !== null && (
              <>
                <span className="h-3.5 w-px bg-[var(--ce-header-chip-border)]" />
                <button
                  type="button"
                  onClick={onGoToLevelCapTrainer}
                  disabled={!onGoToLevelCapTrainer}
                  title={levelCapTitle}
                  className={`${statBtnClass} disabled:cursor-default disabled:hover:bg-transparent disabled:hover:ring-0`}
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
              className={`hidden md:inline-flex lg:hidden ${chipClass}`}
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
            className={`inline-flex min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 justify-center lg:px-2.5 ${chipClass}`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span className="hidden lg:inline">Settings</span>
          </button>

          <a
            href={feedbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Report a bug or share beta feedback"
            aria-label="Send beta feedback"
            className={`hidden sm:inline-flex lg:px-2.5 ${chipClass}`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span className="hidden xl:inline">Feedback</span>
          </a>
        </div>
      </div>
    </header>
  );
}
