import { AccountMenu } from "../sync/AccountMenu";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactElement } from "react";
import { Award, Calculator, Check, ChevronDown, ChevronRight, ClipboardList, Download, FilePenLine, Flag, MessageSquarePlus, NotebookPen, Pencil, Plus, Search, Settings, Skull, Trash2, Trophy, Upload, X } from "lucide-react";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { useIsCompact } from "../state/settingsStore";
import { deepEqual } from "../sync/merge";
import { getRunAttemptNumber, isArchivedRun, type RunState } from "../types/run";
import { FOCUS_RING } from "./ui";

export type WorkspaceMode = "tracker" | "calc" | "editor";

export interface TopBarProps {
  activeRun: RunState | null; runs: RunState[]; gameName: string; badgesEarned: number; totalBadges: number;
  levelCap: number | null; levelCapTrainerName?: string | null; workspaceMode: WorkspaceMode; feedbackUrl: string;
  onOpenAccount?: (view: "account" | "backups") => void;
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void; onOpenSearch: () => void; onOpenSettings: () => void;
  onSelectRun: (runId: string) => void; onRenameRun?: (runId: string, name: string) => void;
  onEndRun?: (runId: string) => void;
  onDeleteRun?: (runId: string) => void; onOpenNewRun: () => void; onGoToRunTab?: () => void; onGoToBossesTab?: () => void;
  onGoToLevelCapTrainer?: () => void;
  onExportRun?: () => void; onExportAllRuns?: () => void; onImportRunFile?: (file: File) => void;
  prepNoteOpen?: boolean; prepNoteLineCount?: number; onTogglePrepNote?: () => void;
}

export const TopBar = memo(function TopBar({
  activeRun, runs, gameName, badgesEarned, totalBadges, levelCap, levelCapTrainerName,
  workspaceMode, feedbackUrl, onOpenAccount, onChangeWorkspaceMode, onOpenSearch, onOpenSettings,
  onSelectRun, onRenameRun, onEndRun, onDeleteRun, onOpenNewRun, onGoToRunTab, onGoToBossesTab, onGoToLevelCapTrainer,
  onExportRun, onExportAllRuns, onImportRunFile,
  prepNoteOpen = false, prepNoteLineCount = 0, onTogglePrepNote,
}: TopBarProps): ReactElement {
  const isCompact = useIsCompact();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [pastRunsOpen, setPastRunsOpen] = useState(true);
  const [editingRunId, setEditingRunId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteRun, setConfirmDeleteRun] = useState<RunState | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const closeDropdown = useCallback(() => {
    setDropdownOpen(false);
    setEditingRunId(null);
    setConfirmDeleteRun(null);
  }, []);

  usePopoverDismiss(dropdownOpen, dropdownRef, closeDropdown, triggerRef);

  useEffect(() => {
    if (!editingRunId) return;
    const f = requestAnimationFrame(() => { renameInputRef.current?.focus(); renameInputRef.current?.select(); });
    return () => cancelAnimationFrame(f);
  }, [editingRunId]);

  const handleCommitRename = (e: FormEvent<HTMLFormElement>, runId: string) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    if (trimmed && onRenameRun) onRenameRun(runId, trimmed);
    setEditingRunId(null);
  };

  const activeLabel = activeRun ? activeRun.name : gameName || "Select run";
  const levelCapTitle = levelCapTrainerName ? `View ${levelCapTrainerName}` : "Go to level cap trainer";
  const { activeRunsList, pastRunsList } = useMemo(() => {
    const active: RunState[] = [];
    const past: RunState[] = [];
    for (const r of runs) {
      if (isArchivedRun(r)) past.push(r);
      else active.push(r);
    }
    return { activeRunsList: active, pastRunsList: past };
  }, [runs]);
  const activeRunIsArchived = Boolean(activeRun && isArchivedRun(activeRun));

  const renderRunRow = (run: RunState) => {
    const isActive = activeRun?.id === run.id;
    const archived = isArchivedRun(run);
    const attempt = getRunAttemptNumber(run);
    const showAttemptBadge = run.attemptNumber !== undefined || archived;
    if (editingRunId === run.id) {
      return (
        <form key={run.id} onSubmit={(e) => handleCommitRename(e, run.id)} className="flex items-center gap-1.5 px-2.5 py-1.5">
          <input
            ref={renameInputRef}
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            aria-label={`Rename ${run.name}`}
            className="ce-input min-w-0 flex-1 !min-h-0 px-2 py-1 text-base sm:text-xs"
          />
          <button
            type="submit"
            aria-label="Save run name"
            title="Save"
            disabled={!renameDraft.trim()}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-[var(--ce-accent)] text-[var(--ce-accent-fg)] transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setEditingRunId(null)}
            aria-label="Cancel rename"
            title="Cancel"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      );
    }
    // Background sync replaces run objects. Keep the question open while the run reads the same.
    if (confirmDeleteRun?.id === run.id && deepEqual(confirmDeleteRun, run)) {
      return (
        <div
          key={run.id}
          className="flex items-center justify-between gap-2 bg-rose-500/10 px-3 py-2 text-xs"
        >
          <span className="min-w-0 truncate font-medium text-[var(--ce-text)]">
            Delete &ldquo;{run.name}&rdquo;?
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => { onDeleteRun?.(run.id); setConfirmDeleteRun(null); if (runs.length <= 1) setDropdownOpen(false); }}
              className="cursor-pointer rounded-md bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-700"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteRun(null)}
              className="cursor-pointer rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] px-2 py-1 text-[11px] font-medium text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]"
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }
    const statusSub = run.hallOfFame
      ? "Champion"
      : run.endedRun
        ? run.endedRun.outcome === "whiteout"
          ? run.endedRun.trainerName ? `Wiped vs. ${run.endedRun.trainerName}` : "Whiteout"
          : "Abandoned"
        : null;
    const outcomePill = run.hallOfFame ? (
      <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
        Won
      </span>
    ) : run.endedRun?.outcome === "whiteout" ? (
      <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
        Wiped
      </span>
    ) : run.endedRun ? (
      <span className="shrink-0 rounded bg-[var(--ce-well)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ce-text-muted)]">
        Ended
      </span>
    ) : null;

    return (
      <div key={run.id} className="group flex items-center gap-1 px-1.5 py-0.5">
        <button
          type="button"
          role="menuitem"
          onClick={() => { onSelectRun(run.id); setDropdownOpen(false); }}
          className={`flex min-h-[38px] md:min-h-0 flex-1 min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition cursor-pointer ${
            isActive
              ? "bg-[var(--ce-accent-soft)] font-semibold text-[var(--ce-accent-text)]"
              : "text-[var(--ce-text)] hover:bg-[var(--ce-well)]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {run.hallOfFame ? (
                <Trophy className="h-3 w-3 shrink-0 text-amber-500" aria-hidden="true" />
              ) : run.endedRun?.outcome === "whiteout" ? (
                <Skull className="h-3 w-3 shrink-0 text-rose-500" aria-hidden="true" />
              ) : run.endedRun ? (
                <Flag className="h-3 w-3 shrink-0 text-[var(--ce-text-muted)]" aria-hidden="true" />
              ) : (
                <span className={`h-2 w-2 shrink-0 rounded-full ${isActive ? "bg-emerald-500" : "bg-[var(--ce-border)]"}`} aria-hidden="true" />
              )}
              <span className="truncate">{run.name}</span>
              {showAttemptBadge && (
                <span className="shrink-0 text-[10px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                  #{attempt}
                </span>
              )}
            </div>
            {statusSub && (
              <div className="truncate pl-4.5 text-[11px] font-normal text-[var(--ce-text-muted)]">
                {statusSub}
              </div>
            )}
          </div>
          {outcomePill ?? (isActive && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--ce-accent-text)]" />)}
        </button>
        {onRenameRun && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setConfirmDeleteRun(null); setEditingRunId(run.id); setRenameDraft(run.name); }}
            aria-label={`Rename ${run.name}`}
            title="Rename run"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
        {onEndRun && !archived && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setDropdownOpen(false); onEndRun(run.id); }}
            aria-label={`End or abandon ${run.name}`}
            title="End / Abandon run (saves stats)"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition hover:bg-rose-500/10 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:hover:text-rose-400"
          >
            <Flag className="h-3.5 w-3.5" />
          </button>
        )}
        {onDeleteRun && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setEditingRunId(null); setConfirmDeleteRun(run); }}
            aria-label={`Delete ${run.name}`}
            title="Delete run permanently"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition hover:bg-rose-500/10 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };

  const labHeight = isCompact ? "h-12 md:h-11" : "h-14";
  const labCtrlH = isCompact ? "md:h-[30px]" : "md:h-[34px]";
  const labChipCls = `inline-flex items-center gap-1.5 rounded-md border border-[var(--ce-header-chip-border)] bg-[var(--ce-header-chip)] px-2 text-xs font-semibold text-[var(--ce-header-text)] transition hover:bg-[var(--ce-header-chip-hover)] cursor-pointer ${FOCUS_RING} ${isCompact ? "py-1" : "py-1.5"} ${labCtrlH} md:py-0`;
  const labModeBtnCls = (mode: WorkspaceMode) =>
    `inline-flex h-full items-center gap-1.5 rounded-[6px] px-2 lg:px-2.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
      workspaceMode === mode
        ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]"
        : "text-[var(--ce-header-muted)] hover:bg-[var(--ce-header-chip-hover)] hover:text-[var(--ce-header-text)]"
    }`;

  return (
    <header className="ce-chrome-no-select relative z-20 pt-[calc(env(safe-area-inset-top,0px)+4px)] md:pt-0 border-b border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)] transition-colors">
      <div className={`mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 sm:gap-2.5 sm:px-4 ${labHeight}`}>
        <div className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onGoToRunTab}
            title="LockeLab — Go to Encounters tab"
            aria-label="LockeLab — Go to Encounters tab"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md p-0.5 text-sm font-extrabold tracking-tight text-[var(--ce-header-text)] transition hover:bg-[var(--ce-header-chip)] lg:px-1.5 lg:py-0.5 ${FOCUS_RING}`}
          >
            <img
              src="/icons/pwa-192x192.png"
              alt=""
              aria-hidden="true"
              className={`h-[34px] w-[34px] shrink-0 rounded-md ring-1 ring-[var(--ce-header-chip-border)] ${isCompact ? "md:h-[28px] md:w-[28px]" : "md:h-[32px] md:w-[32px]"}`}
            />
            <span className="hidden lg:inline">LockeLab</span>
          </button>
          <span className="hidden h-4 w-px shrink-0 bg-[var(--ce-header-chip-border)] sm:inline-block" aria-hidden="true" />

          <div ref={dropdownRef} className="relative min-w-0 max-w-[120px] max-[380px]:max-w-[84px] sm:max-w-[180px] md:max-w-[136px] lg:max-w-[168px] xl:max-w-[210px]">
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setDropdownOpen((o) => !o)}
              aria-expanded={dropdownOpen}
              aria-haspopup="menu"
              className={`min-h-[34px] md:min-h-0 max-w-full px-2 sm:px-2.5 ${labChipCls}`}
            >
              {activeRun?.hallOfFame && <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />}
              {activeRun?.endedRun?.outcome === "whiteout" && <Skull className="h-3.5 w-3.5 shrink-0 text-rose-500" aria-hidden="true" />}
              {activeRun?.endedRun?.outcome === "abandoned" && <Flag className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />}
              <span className="truncate">{activeLabel}</span>
              <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[var(--ce-header-muted)] transition-transform ${dropdownOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>

            {dropdownOpen && (
              <div role="menu" className="ce-floating absolute left-0 z-50 mt-1.5 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl py-1 lab:rounded-[var(--ce-radius-popover)]">
                {(onExportRun || onImportRunFile) && (
                  <div className="grid grid-cols-2 gap-1.5 border-b border-[var(--ce-border)] px-2 py-1.5">
                    {onExportRun && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { onExportRun(); setDropdownOpen(false); }}
                        className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--ce-border)] bg-[var(--ce-well)] px-2 py-1.5 text-xs font-medium text-[var(--ce-text)] transition hover:bg-[var(--ce-surface)]"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0 text-[var(--ce-text-muted)]" /><span>Export run</span>
                      </button>
                    )}
                    {onImportRunFile && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setDropdownOpen(false); importInputRef.current?.click(); }}
                        className="inline-flex min-h-[34px] md:min-h-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--ce-border)] bg-[var(--ce-well)] px-2 py-1.5 text-xs font-medium text-[var(--ce-text)] transition hover:bg-[var(--ce-surface)]"
                      >
                        <Upload className="h-3.5 w-3.5 shrink-0 text-[var(--ce-text-muted)]" /><span>Import run</span>
                      </button>
                    )}
                  </div>
                )}
                {runs.length === 0 ? (
                  <>
                    <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">Saved Runs</div>
                    <div className="px-3 py-2 text-xs text-[var(--ce-text-muted)]">No saved runs yet</div>
                  </>
                ) : (
                  <div className="max-h-72 overflow-y-auto overscroll-contain">
                    {activeRunsList.length > 0 && (
                      <>
                        <div className="px-3 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                          {pastRunsList.length > 0 ? `Active Runs (${activeRunsList.length})` : "Saved Runs"}
                        </div>
                        {activeRunsList.map(renderRunRow)}
                      </>
                    )}
                    {pastRunsList.length > 0 && (
                      <div className={activeRunsList.length > 0 ? "mt-1 border-t border-[var(--ce-border)] pt-1" : ""}>
                        <button
                          type="button"
                          onClick={() => setPastRunsOpen((o) => !o)}
                          className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase transition hover:text-[var(--ce-text)]"
                        >
                          <span>Past Runs ({pastRunsList.length})</span>
                          {pastRunsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                        </button>
                        {pastRunsOpen && pastRunsList.map(renderRunRow)}
                      </div>
                    )}
                  </div>
                )}
                <div className="my-1 border-t border-[var(--ce-border)]" />
                {onEndRun && activeRun && !activeRunIsArchived && (
                  <div className="px-2 pb-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setDropdownOpen(false); onEndRun(activeRun.id); }}
                      className="flex min-h-[38px] md:min-h-0 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 transition hover:bg-rose-500/15"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Flag className="h-3.5 w-3.5 shrink-0" />
                        <span>End / Abandon active run…</span>
                      </span>
                      <span className="text-[11px] font-medium opacity-80">Saves stats</span>
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setDropdownOpen(false); onOpenNewRun(); }}
                  className="flex min-h-[40px] md:min-h-0 w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-[var(--ce-accent-text)] transition hover:bg-[var(--ce-accent-soft)] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" /><span>New run</span>
                </button>
                {onExportAllRuns && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { onExportAllRuns(); setDropdownOpen(false); }}
                    className="flex min-h-[40px] md:min-h-0 w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0 opacity-75" /><span>Export all runs{runs.length > 1 ? ` (${runs.length})` : ""}</span>
                  </button>
                )}
              </div>
            )}
            {onImportRunFile && (
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) onImportRunFile(f); e.target.value = ""; }}
                className="hidden"
                aria-label="Import run JSON file"
              />
            )}
          </div>

          <div className={`inline-flex shrink-0 items-center overflow-hidden rounded-md border border-[var(--ce-header-chip-border)] bg-[var(--ce-header-chip)] ${labCtrlH}`}>
            <button
              type="button"
              onClick={onGoToBossesTab ?? onGoToRunTab}
              title="Badges earned — view Bosses"
              aria-label={`Badges: ${badgesEarned} of ${totalBadges}`}
              className={`inline-flex h-full min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 px-2 text-[11px] md:text-xs font-bold text-[var(--ce-header-text)] tabular-nums transition hover:bg-[var(--ce-header-chip-hover)] ${FOCUS_RING}`}
            >
              <Award className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>{badgesEarned}/{totalBadges}</span>
            </button>
            {levelCap !== null && (
              <button
                type="button"
                onClick={onGoToLevelCapTrainer}
                disabled={!onGoToLevelCapTrainer}
                title={levelCapTitle}
                className={`inline-flex h-full min-h-[34px] md:min-h-0 cursor-pointer items-center gap-1 border-l border-[var(--ce-header-chip-border)] bg-[var(--ce-accent)] px-2 text-[11px] md:text-xs font-bold text-[var(--ce-accent-fg)] tabular-nums transition hover:bg-[var(--ce-accent-hover)] disabled:cursor-default disabled:hover:bg-[var(--ce-accent)] ${FOCUS_RING}`}
              >
                <span className="opacity-90">Lv.</span>{" "}<span>{levelCap}</span>
              </button>
            )}
          </div>
        </div>

        <div className="hidden md:flex min-w-[110px] flex-1 justify-center px-1 lg:px-2">
          <div className="@container w-full max-w-xl">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search Pokémon, trainers, routes, moves, items"
              className={`flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--ce-border)] bg-[var(--ce-search-bg)] px-2.5 lg:px-3 text-left text-[var(--ce-search-text)] transition hover:bg-[var(--ce-search-hover)] cursor-pointer ${FOCUS_RING} ${labCtrlH} ${isCompact ? "text-xs" : "text-[13px]"}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
                <span className="truncate">Search Pokémon, trainers, routes, moves, items</span>
              </span>
              <kbd className="hidden shrink-0 rounded border border-[var(--ce-search-kbd-border)] bg-[var(--ce-search-kbd-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ce-text-muted)] @[110px]:inline-block">⌘K</kbd>
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            role="group"
            aria-label="Workspace mode"
            className={`hidden md:inline-flex shrink-0 items-center rounded-lg border border-[var(--ce-header-chip-border)] bg-[var(--ce-well)] p-0.5 ${labCtrlH}`}
          >
            <button type="button" onClick={() => onChangeWorkspaceMode("tracker")} aria-pressed={workspaceMode === "tracker"} title="Run Tracker (T)" className={labModeBtnCls("tracker")}>
              <ClipboardList className="h-3.5 w-3.5 shrink-0" /><span>Tracker</span>
            </button>
            <button type="button" onClick={() => onChangeWorkspaceMode("calc")} aria-pressed={workspaceMode === "calc"} title="Damage Calculator (C)" className={labModeBtnCls("calc")}>
              <Calculator className="h-3.5 w-3.5 shrink-0" /><span>Calc</span>
            </button>
            <button type="button" onClick={() => onChangeWorkspaceMode("editor")} aria-pressed={workspaceMode === "editor"} title="Save Editor (S)" className={labModeBtnCls("editor")}>
              <FilePenLine className="h-3.5 w-3.5 shrink-0" /><span>Editor</span>
            </button>
          </div>

          <span className="hidden h-4 w-px bg-[var(--ce-header-chip-border)] md:inline-block" aria-hidden="true" />

          {onTogglePrepNote && (
            <button
              type="button"
              onClick={onTogglePrepNote}
              aria-pressed={prepNoteOpen}
              aria-label={prepNoteOpen ? "Close Battle Prep Notes" : "Open Battle Prep Notes"}
              title={prepNoteOpen ? "Close Battle Prep Notes" : "Battle Prep Notes (floating sticky note)"}
              className={`inline-flex min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 justify-center items-center gap-1.5 rounded-md px-2 xl:px-2.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${labCtrlH} ${
                prepNoteOpen
                  ? "border border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]"
                  : "border border-[var(--ce-header-chip-border)] bg-[var(--ce-header-chip)] text-[var(--ce-header-text)] hover:bg-[var(--ce-header-chip-hover)]"
              }`}
            >
              <NotebookPen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">Notes</span>
              {prepNoteLineCount > 0 && (
                <span className="rounded bg-[var(--ce-accent-soft)] px-1 text-[10px] font-bold leading-tight text-[var(--ce-accent-text)] tabular-nums">
                  {prepNoteLineCount}
                </span>
              )}
            </button>
          )}
          <a
            href={feedbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Report a bug or share feedback"
            aria-label="Send feedback"
            className={`hidden sm:inline-flex min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 justify-center px-2 ${labChipCls}`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 opacity-85" />
          </a>
          {import.meta.env.VITE_CLOUD_ENABLED === "true" && onOpenAccount && (
            <AccountMenu onOpen={onOpenAccount} className={`inline-flex min-h-[34px] min-w-[34px] md:min-h-0 justify-center ${labChipCls}`} />
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            title="Appearance & Settings (,)"
            aria-label="Open Appearance and Settings"
            className={`inline-flex min-h-[34px] min-w-[34px] md:min-h-0 md:min-w-0 justify-center px-2 xl:px-2.5 ${labChipCls}`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0 opacity-85" />
            <span className="hidden xl:inline">Settings</span>
          </button>
        </div>
      </div>
    </header>
  );
});
