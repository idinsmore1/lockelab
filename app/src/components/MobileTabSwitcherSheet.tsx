import { useRef, type ReactElement, type TouchEvent as ReactTouchEvent } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { classifySwipeAxis } from "../hooks/swipeMath";
import type { TabDescriptor } from "../types/run";
import { triggerLightHaptic } from "../utils/haptics";
import { ModalShell } from "./ModalShell";
import { isPinnedTab, renderTabIcon, TAB_KIND_LABELS } from "./tabIcons";

export interface MobileTabSwitcherSheetProps {
  isOpen: boolean;
  tabs: TabDescriptor[];
  activeTabId: string;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseAllResearchTabs: () => void;
  onOpenSearch: () => void;
  onClose: () => void;
}

interface SwipeableTabRowProps {
  tab: TabDescriptor;
  isActive: boolean;
  onSelect: () => void;
  onCloseTab: () => void;
}

function SwipeableTabRow({ tab, isActive, onSelect, onCloseTab }: SwipeableTabRowProps): ReactElement {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const underlayRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<{
    startX: number;
    startY: number;
    dx: number;
    locked: "horizontal" | "vertical" | null;
    crossed: boolean;
    didDrag: boolean;
  } | null>(null);

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>): void => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    stateRef.current = { startX: t.clientX, startY: t.clientY, dx: 0, locked: null, crossed: false, didDrag: false };
    if (cardRef.current) cardRef.current.style.transition = "none";
    if (underlayRef.current) underlayRef.current.style.transition = "none";
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>): void => {
    const s = stateRef.current;
    if (!s || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;

    if (!s.locked) {
      const axis = classifySwipeAxis(dx, dy, 10, 1.25);
      if (axis === "pending") return;
      if (axis === "vertical" || dx >= 0) {
        s.locked = "vertical";
        return;
      }
      s.locked = "horizontal";
    }

    if (s.locked !== "horizontal") return;
    s.didDrag = true;
    s.dx = Math.min(0, dx);
    if (cardRef.current) {
      cardRef.current.style.transform = `translate3d(${s.dx}px, 0, 0)`;
    }
    if (underlayRef.current) {
      underlayRef.current.style.opacity = String(Math.min(1, Math.abs(s.dx) / 28));
    }
    const crossed = s.dx <= -64;
    if (crossed && !s.crossed) {
      s.crossed = true;
      triggerLightHaptic(8);
    } else if (!crossed && s.dx > -48) {
      s.crossed = false;
    }
  };

  const handleTouchEnd = (): void => {
    const s = stateRef.current;
    stateRef.current = null;
    const card = cardRef.current;
    const underlay = underlayRef.current;
    if (!s || !card) return;

    if (s.locked === "horizontal" && s.dx <= -64) {
      card.style.transition = "transform 160ms ease-out, opacity 160ms ease-out";
      card.style.transform = "translate3d(-105%, 0, 0)";
      card.style.opacity = "0";
      if (underlay) underlay.style.opacity = "1";
      window.setTimeout(onCloseTab, 155);
      return;
    }

    card.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
    card.style.transform = "translate3d(0, 0, 0)";
    if (underlay) {
      underlay.style.transition = "opacity 180ms ease-out";
      underlay.style.opacity = "0";
    }
  };

  return (
    <div className="relative overflow-hidden rounded-xl">
      <div
        ref={underlayRef}
        aria-hidden="true"
        style={{ opacity: 0 }}
        className="pointer-events-none absolute inset-px flex items-center justify-end gap-1.5 rounded-[11px] bg-rose-600 pr-4 text-xs font-semibold text-white"
      >
        <Trash2 className="h-4 w-4" />
        <span>Close</span>
      </div>
      <div
        ref={cardRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={
          isActive
            ? { background: "linear-gradient(var(--ce-accent-soft), var(--ce-accent-soft)), var(--ce-surface)" }
            : undefined
        }
        className={`relative flex min-h-[52px] items-center gap-2 rounded-xl border px-3 py-2 transition-colors ${
          isActive
            ? "border-[var(--ce-accent)] ring-1 ring-inset ring-[var(--ce-accent)]"
            : "border-slate-200 bg-white hover:bg-slate-50"
        }`}
      >
        <button
          type="button"
          onClick={onSelect}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
        >
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              isActive ? "bg-[var(--ce-accent)] text-white" : "bg-slate-100 text-slate-600"
            }`}
          >
            {renderTabIcon(tab.kind, "h-4 w-4 shrink-0", tab.label)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-slate-900">{tab.label}</span>
            <span className="block text-[11px] font-medium text-slate-500">
              {TAB_KIND_LABELS[tab.kind]}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCloseTab();
          }}
          aria-label={`Close ${tab.label} tab`}
          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-rose-600"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function MobileTabSwitcherSheet({
  isOpen,
  tabs,
  activeTabId,
  onActivateTab,
  onCloseTab,
  onCloseAllResearchTabs,
  onOpenSearch,
  onClose,
}: MobileTabSwitcherSheetProps): ReactElement | null {
  const pinnedTabs = tabs.filter((t) => isPinnedTab(t.kind));
  const researchTabs = tabs.filter((t) => !isPinnedTab(t.kind));

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      escapeOptions={{ exclusive: true }}
      titleId="mobile-tab-switcher-title"
      title={`Open Tabs (${tabs.length})`}
      subtitle={researchTabs.length > 0 ? "Tap to switch · Swipe a research tab left to close" : "Jump between views or open a new search tab"}
      closeLabel="Close tab switcher"
      bodyClassName="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
      footerClassName="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      footer={
        <>
          {researchTabs.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                onCloseAllResearchTabs();
                onClose();
              }}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Close research ({researchTabs.length})</span>
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Tab</span>
          </button>
        </>
      }
    >
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Pinned</h3>
        <div className={`grid gap-2 ${pinnedTabs.length >= 3 ? "grid-cols-3" : "grid-cols-2"}`}>
          {pinnedTabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onActivateTab(tab.id);
                  onClose();
                }}
                className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                  isActive
                    ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent)] ring-1 ring-[var(--ce-accent)]"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {renderTabIcon(tab.kind, "h-3.5 w-3.5 shrink-0", tab.label)}
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Research Tabs{researchTabs.length > 0 ? ` (${researchTabs.length})` : ""}
        </h3>
        {researchTabs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
            <Search className="mx-auto h-5 w-5 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-600">No extra research tabs open yet.</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Search any Pokémon, trainer, route, move, or item to keep it open as a swipeable tab.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {researchTabs.map((tab) => (
              <SwipeableTabRow
                key={tab.id}
                tab={tab}
                isActive={tab.id === activeTabId}
                onSelect={() => {
                  onActivateTab(tab.id);
                  onClose();
                }}
                onCloseTab={() => onCloseTab(tab.id)}
              />
            ))}
          </div>
        )}
      </section>
    </ModalShell>
  );
}
