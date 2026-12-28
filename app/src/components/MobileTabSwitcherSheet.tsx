import type { ReactElement } from "react";
import { Calculator, FilePenLine, Plus, Search, X } from "lucide-react";
import type { MobileSwipeDestination } from "../hooks/swipeMath";
import { useIsLab } from "../state/settingsStore";
import type { TabDescriptor } from "../types/run";
import { ModalShell } from "./ModalShell";
import { isPinnedTab, renderTabIcon, TAB_KIND_LABELS } from "./tabIcons";
import type { WorkspaceMode } from "./TopBar";

export interface MobileTabSwitcherSheetProps {
  isOpen: boolean;
  tabs: TabDescriptor[];
  activeDestinationId: string;
  workspaceMode: WorkspaceMode;
  partyCount: number;
  badgesEarned: number;
  totalBadges: number;
  onNavigateDestination: (target: MobileSwipeDestination) => void;
  onCloseTab: (tabId: string) => void;
  onCloseAllResearchTabs: () => void;
  onGoToEditor: () => void;
  onOpenSearch: () => void;
  onClose: () => void;
}

export function MobileTabSwitcherSheet({
  isOpen,
  tabs,
  activeDestinationId,
  workspaceMode,
  partyCount,
  badgesEarned,
  totalBadges,
  onNavigateDestination,
  onCloseTab,
  onCloseAllResearchTabs,
  onGoToEditor,
  onOpenSearch,
  onClose,
}: MobileTabSwitcherSheetProps): ReactElement | null {
  const pinnedTabs = tabs.filter((t) => isPinnedTab(t.kind));
  const researchTabs = tabs.filter((t) => !isPinnedTab(t.kind));
  const isLab = useIsLab();
  const isCalcActive = activeDestinationId === "mode:calc";
  const isEditorActive = workspaceMode === "editor";
  const totalOpenCount = tabs.length + 1 + (isEditorActive ? 1 : 0);

  const getPinnedSubtitle = (tab: TabDescriptor): string => {
    if (tab.kind === "roster") return `${partyCount}/6 in party`;
    if (tab.kind === "bosses") return totalBadges > 0 ? `${badgesEarned}/${totalBadges} badges` : "Boss gauntlet";
    if (tab.kind === "hallOfFame") return "Champion archive";
    return tab.label === "Run" ? "Routes & bosses" : "Route checklist";
  };

  if (isLab) {
    return (
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        escapeOptions={{ exclusive: true }}
        titleId="mobile-tab-switcher-title"
        backdropClassName="ce-scrim fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4 sm:backdrop-blur-[1px]"
        panelClassName="ce-floating ce-sheet-enter flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:max-h-[90dvh] sm:rounded-2xl"
        header={
          <div className="ce-chrome-no-select flex shrink-0 items-start justify-between gap-3 border-b border-[var(--ce-border)] bg-[var(--ce-floating)] px-4 py-3">
            <div className="min-w-0">
              <h2
                id="mobile-tab-switcher-title"
                className="text-base font-bold tracking-[var(--ce-text-heading-tracking,-0.015em)] text-[var(--ce-text)]"
              >
                Workspace Deck ({totalOpenCount})
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ce-text-muted)]">
                Tap to switch · Close research tabs anytime
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close workspace deck"
              className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ce-text-muted)] transition-colors hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        }
        bodyClassName="flex-1 space-y-4 overflow-y-auto overscroll-contain bg-[var(--ce-bg)] px-4 py-4"
        footerClassName="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--ce-border)] bg-[var(--ce-floating)] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        footer={
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToEditor();
                }}
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                  isEditorActive
                    ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                    : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-[var(--ce-text)] hover:bg-[var(--ce-well)]"
                }`}
              >
                <FilePenLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Save Editor</span>
              </button>

              {researchTabs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseAllResearchTabs();
                    onClose();
                  }}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--ce-border)] bg-[var(--ce-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ce-text-muted)] transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear ({researchTabs.length})</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-4 py-1.5 text-xs font-semibold text-[var(--ce-accent-fg,#ffffff)] transition-colors hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Tab</span>
            </button>
          </>
        }
      >
        {/* Top section: Compact 2x2 Core & Calc horizontal tiles */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold tracking-[var(--ce-text-eyebrow-tracking,0.05em)] text-[var(--ce-text-muted)] uppercase">
            Core &amp; Calc
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {pinnedTabs.map((tab) => {
              const destId = `tab:${tab.id}`;
              const isActive = destId === activeDestinationId;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateDestination({ id: destId, kind: "tab", tab, label: tab.label });
                  }}
                  className={`flex min-h-[48px] cursor-pointer items-center gap-2.5 overflow-hidden rounded-[var(--ce-radius-sheet,14px)] border px-2.5 py-2 text-left transition active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                    isActive
                      ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
                      : "border-[var(--ce-border)] bg-[var(--ce-surface)] hover:bg-[var(--ce-well)]"
                  }`}
                >
                  <span
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                      isActive
                        ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg,#ffffff)]"
                        : "bg-[var(--ce-well)] text-[var(--ce-text-muted)]"
                    }`}
                  >
                    {renderTabIcon(tab.kind, "h-3.5 w-3.5 shrink-0", tab.label)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-[var(--ce-text)]">
                      {tab.label}
                    </span>
                    <span className="block truncate text-[11px] font-medium text-[var(--ce-text-muted)]">
                      {getPinnedSubtitle(tab)}
                    </span>
                  </span>
                </button>
              );
            })}

            {/* Damage Calculator Tile */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateDestination({ id: "mode:calc", kind: "calc", label: "Calc" });
              }}
              className={`flex min-h-[48px] cursor-pointer items-center gap-2.5 overflow-hidden rounded-[var(--ce-radius-sheet,14px)] border px-2.5 py-2 text-left transition active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                isCalcActive
                  ? "border-rose-500 bg-rose-500/15"
                  : "border-[var(--ce-border)] bg-[var(--ce-surface)] hover:bg-[var(--ce-well)]"
              }`}
            >
              <span
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                  isCalcActive ? "bg-rose-500 text-white" : "bg-rose-500/15 text-rose-500"
                }`}
              >
                <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-[var(--ce-text)]">
                  Damage Calc
                </span>
                <span className="block truncate text-[11px] font-medium text-[var(--ce-text-muted)]">
                  Matchups &amp; queues
                </span>
              </span>
            </button>
          </div>
        </section>

        {/* Bottom section: Scannable single-column Research Tabs list */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold tracking-[var(--ce-text-eyebrow-tracking,0.05em)] text-[var(--ce-text-muted)] uppercase">
            Research Tabs{researchTabs.length > 0 ? ` (${researchTabs.length})` : ""}
          </h3>
          {researchTabs.length === 0 ? (
            <div className="rounded-[var(--ce-radius-sheet,14px)] border border-dashed border-[var(--ce-border)] bg-[var(--ce-well)] px-4 py-6 text-center">
              <Search className="mx-auto h-5 w-5 text-[var(--ce-text-muted)]" aria-hidden="true" />
              <p className="mt-2 text-xs font-semibold text-[var(--ce-text)]">
                No research tabs open yet.
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--ce-text-muted)]">
                Search any Pokémon, trainer, route, move, or item to keep it open in your swipe deck.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--ce-border)] overflow-hidden rounded-[var(--ce-radius-sheet,14px)] border border-[var(--ce-border)] bg-[var(--ce-surface)]">
              {researchTabs.map((tab) => {
                const destId = `tab:${tab.id}`;
                const isActive = destId === activeDestinationId;
                return (
                  <div
                    key={tab.id}
                    className={`flex min-h-[44px] items-center gap-1 pl-2.5 pr-1 ${
                      isActive ? "bg-[var(--ce-accent-soft)]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigateDestination({ id: destId, kind: "tab", tab, label: tab.label });
                      }}
                      className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)]"
                    >
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                          isActive
                            ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg,#ffffff)]"
                            : "bg-[var(--ce-well)] text-[var(--ce-text-muted)]"
                        }`}
                      >
                        {renderTabIcon(tab.kind, "h-3.5 w-3.5 shrink-0", tab.label)}
                      </span>
                      <span className="truncate text-xs font-bold text-[var(--ce-text)]">
                        {tab.label}
                      </span>
                      <span className="ml-auto shrink-0 rounded bg-[var(--ce-well)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ce-text-muted)]">
                        {TAB_KIND_LABELS[tab.kind]}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCloseTab(tab.id)}
                      aria-label={`Close ${tab.label} tab`}
                      className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition-colors hover:bg-[var(--ce-well)] hover:text-rose-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </ModalShell>
    );
  }

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      escapeOptions={{ exclusive: true }}
      titleId="mobile-tab-switcher-title"
      title={`Workspace Deck (${totalOpenCount})`}
      subtitle="Tap any card to jump · Close research tabs anytime"
      closeLabel="Close workspace deck"
      bodyClassName="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
      footerClassName="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      footer={
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToEditor();
              }}
              className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                isEditorActive
                  ? "border-emerald-500 bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <FilePenLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Save Editor</span>
            </button>

            {researchTabs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onCloseAllResearchTabs();
                  onClose();
                }}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear ({researchTabs.length})</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--ce-accent)] px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Tab</span>
          </button>
        </>
      }
    >
      {/* Core Views & Damage Calc 2-Column Visual Grid */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Core &amp; Calc</h3>
        <div className="grid grid-cols-2 gap-2.5">
          {pinnedTabs.map((tab) => {
            const destId = `tab:${tab.id}`;
            const isActive = destId === activeDestinationId;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateDestination({ id: destId, kind: "tab", tab, label: tab.label });
                }}
                className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left transition active:scale-[0.98] ${
                  isActive
                    ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <span className="h-1.5 w-full bg-[var(--ce-accent)]" aria-hidden="true" />
                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        isActive ? "bg-[var(--ce-accent)] text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {renderTabIcon(tab.kind, "h-3.5 w-3.5 shrink-0", tab.label)}
                    </span>
                    <span className="truncate text-xs font-bold text-slate-900">{tab.label}</span>
                  </div>
                  <span className="truncate text-[11px] font-medium text-slate-500">
                    {getPinnedSubtitle(tab)}
                  </span>
                </div>
              </button>
            );
          })}

          {/* Damage Calculator Card */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigateDestination({ id: "mode:calc", kind: "calc", label: "Calc" });
            }}
            className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left transition active:scale-[0.98] ${
              isCalcActive
                ? "border-rose-500 bg-rose-50 ring-1 ring-rose-500"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <span className="h-1.5 w-full bg-rose-500" aria-hidden="true" />
            <div className="flex flex-1 flex-col gap-1.5 p-3">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                    isCalcActive ? "bg-rose-500 text-white" : "bg-rose-50 text-rose-600"
                  }`}
                >
                  <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </span>
                <span className="truncate text-xs font-bold text-slate-900">Damage Calc</span>
              </div>
              <span className="truncate text-[11px] font-medium text-slate-500">
                Matchups &amp; boss queues
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Research Tabs 2-Column Visual Grid */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Research Tabs{researchTabs.length > 0 ? ` (${researchTabs.length})` : ""}
        </h3>
        {researchTabs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
            <Search className="mx-auto h-5 w-5 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-600">No research tabs open yet.</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Search any Pokémon, trainer, route, move, or item to keep it open in your swipe deck.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {researchTabs.map((tab) => {
              const destId = `tab:${tab.id}`;
              const isActive = destId === activeDestinationId;
              return (
                <div
                  key={tab.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border transition ${
                    isActive
                      ? "border-amber-500 bg-amber-50/70 ring-1 ring-amber-500"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <span className="h-1.5 w-full bg-amber-500" aria-hidden="true" />
                  <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                    <div className="flex items-start justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateDestination({ id: destId, kind: "tab", tab, label: tab.label });
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                      >
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            isActive ? "bg-amber-500 text-white" : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {renderTabIcon(tab.kind, "h-3.5 w-3.5 shrink-0", tab.label)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-slate-900">{tab.label}</span>
                          <span className="block truncate text-[11px] font-medium text-slate-500">
                            {TAB_KIND_LABELS[tab.kind]}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCloseTab(tab.id)}
                        aria-label={`Close ${tab.label} tab`}
                        className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </ModalShell>
  );
}
