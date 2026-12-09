import { useRef, type ReactElement, type TouchEvent as ReactTouchEvent } from "react";
import { ChevronLeft, ChevronRight, Layers, X } from "lucide-react";
import { applyRubberBand, resolveAdjacentTab } from "../hooks/swipeMath";
import type { TabDescriptor } from "../types/run";
import { triggerLightHaptic } from "../utils/haptics";
import { isPinnedTab, renderTabIcon } from "./tabIcons";

export interface MobileTabPillProps {
  tabs: TabDescriptor[];
  activeTab: TabDescriptor;
  onActivateTab: (tabId: string, swipeDir?: "prev" | "next") => void;
  onCloseTab: (tabId: string) => void;
  onOpenSwitcher: () => void;
}

/**
 * Thumb-reachable bottom tab bar docked directly above MobileBottomNav on phones
 * whenever extra research tabs are open. Supports direct horizontal swiping to
 * switch tabs and upward swipe / tap to open the MobileTabSwitcherSheet.
 */
export function MobileTabPill({
  tabs,
  activeTab,
  onActivateTab,
  onCloseTab,
  onOpenSwitcher,
}: MobileTabPillProps): ReactElement {
  const pillCardRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    dx: number;
    dy: number;
    locked: "x" | "y" | null;
    swiped: boolean;
  } | null>(null);

  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTab.id));
  const prevTab = resolveAdjacentTab(tabs, activeTab.id, "prev");
  const nextTab = resolveAdjacentTab(tabs, activeTab.id, "next");
  const canCloseActive = !isPinnedTab(activeTab.kind);

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>): void => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    gestureRef.current = { startX: t.clientX, startY: t.clientY, dx: 0, dy: 0, locked: null, swiped: false };
    if (pillCardRef.current) pillCardRef.current.style.transition = "none";
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>): void => {
    const g = gestureRef.current;
    if (!g || e.touches.length !== 1) return;
    const t = e.touches[0];
    g.dx = t.clientX - g.startX;
    g.dy = t.clientY - g.startY;

    if (!g.locked) {
      if (Math.abs(g.dx) < 8 && Math.abs(g.dy) < 8) return;
      g.locked = Math.abs(g.dx) >= Math.abs(g.dy) ? "x" : "y";
    }

    const card = pillCardRef.current;
    if (!card) return;
    if (g.locked === "x") {
      g.swiped = true;
      const canMove = (g.dx > 0 && prevTab !== null) || (g.dx < 0 && nextTab !== null);
      const visualX = canMove ? applyRubberBand(g.dx, 32) : applyRubberBand(g.dx, 12);
      card.style.transform = `translate3d(${visualX}px, 0, 0)`;
    } else if (g.locked === "y" && g.dy < 0) {
      g.swiped = true;
      const visualY = applyRubberBand(g.dy, 16);
      card.style.transform = `translate3d(0, ${visualY}px, 0)`;
    }
  };

  const resetPillTransform = (): void => {
    const card = pillCardRef.current;
    if (!card) return;
    card.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
    card.style.transform = "translate3d(0, 0, 0)";
  };

  const handleTouchEnd = (): void => {
    const g = gestureRef.current;
    gestureRef.current = null;
    resetPillTransform();
    if (!g || !g.locked) return;

    if (g.locked === "x") {
      if (g.dx >= 24 && prevTab) {
        triggerLightHaptic(8);
        onActivateTab(prevTab.id, "prev");
      } else if (g.dx <= -24 && nextTab) {
        triggerLightHaptic(8);
        onActivateTab(nextTab.id, "next");
      }
    } else if (g.locked === "y" && g.dy <= -20) {
      triggerLightHaptic(8);
      onOpenSwitcher();
    }
  };

  return (
    <div
      aria-label="Open tabs bar"
      className="ce-chrome-pill ce-chrome-no-select fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] z-30 border-t border-slate-200/80 bg-white/95 px-2.5 py-1.5 backdrop-blur-md md:hidden"
    >
      <div
        ref={pillCardRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className="mx-auto flex h-9 max-w-lg items-center gap-1 rounded-xl border border-slate-200/90 bg-slate-50/90 px-1 shadow-2xs touch-pan-y"
      >
        <button
          type="button"
          disabled={!prevTab}
          onClick={() => prevTab && onActivateTab(prevTab.id, "prev")}
          aria-label={prevTab ? `Previous tab: ${prevTab.label}` : "No previous tab"}
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-white hover:text-slate-900 disabled:cursor-default disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenSwitcher}
          aria-label={`Active tab ${activeTab.label}, ${activeIndex + 1} of ${tabs.length}. Open tab switcher`}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold text-slate-900 transition active:bg-white/70"
        >
          {renderTabIcon(activeTab.kind, "h-3.5 w-3.5 shrink-0 text-[var(--ce-accent)]", activeTab.label)}
          <span className="truncate">{activeTab.label}</span>
          <span className="shrink-0 rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 tabular-nums">
            {activeIndex + 1}/{tabs.length}
          </span>
        </button>

        {canCloseActive && (
          <button
            type="button"
            onClick={() => onCloseTab(activeTab.id)}
            aria-label={`Close ${activeTab.label} tab`}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white hover:text-rose-600"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          disabled={!nextTab}
          onClick={() => nextTab && onActivateTab(nextTab.id, "next")}
          aria-label={nextTab ? `Next tab: ${nextTab.label}` : "No next tab"}
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-white hover:text-slate-900 disabled:cursor-default disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>

        <span className="h-4 w-px shrink-0 bg-slate-200" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenSwitcher}
          aria-label={`Show all ${tabs.length} open tabs`}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-white px-2 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200/80 transition hover:text-[var(--ce-accent)] active:scale-95"
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="tabular-nums">{tabs.length}</span>
        </button>
      </div>
    </div>
  );
}
