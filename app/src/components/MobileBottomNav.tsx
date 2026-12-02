import type { ReactElement } from "react";
import {
  Boxes,
  Calculator,
  LayoutDashboard,
  PanelRight,
  Search,
} from "lucide-react";
import type { TabKind } from "../types/run";
import type { WorkspaceMode } from "./TopBar";

export interface MobileBottomNavProps {
  workspaceMode: WorkspaceMode;
  activeTabKind: TabKind;
  partyCount: number;
  isSidebarOpen: boolean;
  onGoToRun: () => void;
  onGoToRoster: () => void;
  onOpenSearch: () => void;
  onGoToCalc: () => void;
  onToggleSidebar: () => void;
}

/**
 * Fixed thumb-zone bottom navigation bar shown exclusively on mobile (< md).
 * Gives instant one-tap access to Run, Roster, Omnisearch, Damage Calc, and the
 * contextual Team/Run Sidebar sheet.
 */
export function MobileBottomNav({
  workspaceMode,
  activeTabKind,
  partyCount,
  isSidebarOpen,
  onGoToRun,
  onGoToRoster,
  onOpenSearch,
  onGoToCalc,
  onToggleSidebar,
}: MobileBottomNavProps): ReactElement {
  const isRunActive =
    !isSidebarOpen && workspaceMode === "tracker" && activeTabKind === "run";
  const isRosterActive =
    !isSidebarOpen && workspaceMode === "tracker" && activeTabKind === "roster";
  const isCalcActive = !isSidebarOpen && workspaceMode === "calc";

  const navItemBase =
    "relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 min-h-[56px] text-[11px] font-medium transition active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)] cursor-pointer select-none";

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 pb-safe shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto flex max-w-lg items-stretch justify-around px-1">
        <button
          type="button"
          onClick={onGoToRun}
          aria-current={isRunActive ? "page" : undefined}
          className={`${navItemBase} ${
            isRunActive
              ? "font-semibold text-[var(--ce-accent)]"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
          <span>Run</span>
        </button>

        <button
          type="button"
          onClick={onGoToRoster}
          aria-current={isRosterActive ? "page" : undefined}
          className={`${navItemBase} ${
            isRosterActive
              ? "font-semibold text-[var(--ce-accent)]"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <span className="relative">
            <Boxes className="h-5 w-5" aria-hidden="true" />
            {partyCount > 0 && (
              <span className="absolute -top-1 -right-2.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--ce-accent)] px-1 text-[9px] font-bold text-white tabular-nums">
                {partyCount}
              </span>
            )}
          </span>
          <span>Roster</span>
        </button>

        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Open Omnisearch"
          className={`${navItemBase} text-slate-600 hover:text-slate-900`}
        >
          <span className="inline-flex h-8 w-11 items-center justify-center rounded-full bg-[var(--ce-accent)] text-white shadow-xs">
            <Search className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="sr-only">Search</span>
        </button>

        <button
          type="button"
          onClick={onGoToCalc}
          aria-current={isCalcActive ? "page" : undefined}
          className={`${navItemBase} ${
            isCalcActive
              ? "font-semibold text-[var(--ce-accent)]"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <Calculator className="h-5 w-5" aria-hidden="true" />
          <span>Calc</span>
        </button>

        <button
          type="button"
          onClick={onToggleSidebar}
          aria-expanded={isSidebarOpen}
          className={`${navItemBase} ${
            isSidebarOpen
              ? "font-semibold text-[var(--ce-accent)]"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <PanelRight className="h-5 w-5" aria-hidden="true" />
          <span>Team</span>
        </button>
      </div>
    </nav>
  );
}
