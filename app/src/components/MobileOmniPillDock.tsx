import { memo, useEffect, useRef, type ReactElement, type TouchEvent as ReactTouchEvent } from "react";
import { Layers, Search, X } from "lucide-react";
import { applyRubberBand, prefersReducedMotion, resolveAdjacentTab, type MobileSwipeDestination } from "../hooks/swipeMath";
import { useIsLab } from "../state/settingsStore";
import { triggerLightHaptic } from "../utils/haptics";
import { isPinnedTab, renderDestinationIcon } from "./tabIcons";

export interface MobileOmniPillDockProps {
  destinations: readonly MobileSwipeDestination[];
  activeDestinationId: string;
  onNavigate: (target: MobileSwipeDestination, dir?: "prev" | "next") => void;
  onCloseTab: (tabId: string) => void;
  onOpenGrid: () => void;
  onOpenSearch: () => void;
}

function getDestinationGroup(dest: MobileSwipeDestination): "core" | "research" | "calc" | "editor" {
  if (dest.kind === "calc") return "calc";
  if (dest.kind === "editor") return "editor";
  return isPinnedTab(dest.tab.kind) ? "core" : "research";
}

function getGroupToneClass(group: "core" | "research" | "calc" | "editor"): string {
  switch (group) {
    case "calc":
      return "bg-rose-500 text-white";
    case "editor":
      return "bg-emerald-600 text-white";
    case "research":
      return "bg-amber-500 text-white";
    default:
      return "bg-[var(--ce-accent)] text-white";
  }
}

function getDotColorClass(group: "core" | "research" | "calc" | "editor"): string {
  switch (group) {
    case "calc":
      return "bg-rose-500";
    case "editor":
      return "bg-emerald-600";
    case "research":
      return "bg-amber-500";
    default:
      return "bg-[var(--ce-accent)]";
  }
}

/**
 * Unified Safari/Arc-style floating bottom dock for mobile. Replaces stacked
 * bottom nav + tab pill with a single thumb-zone swipeable pill carousel,
 * spatial dot indicator strip, deck trigger, and Omnisearch button.
 */
export const MobileOmniPillDock = memo(function MobileOmniPillDock({
  destinations,
  activeDestinationId,
  onNavigate,
  onCloseTab,
  onOpenGrid,
  onOpenSearch,
}: MobileOmniPillDockProps): ReactElement {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const isLab = useIsLab();
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    dx: number;
    dy: number;
    locked: "x" | "y" | null;
    swiped: boolean;
  } | null>(null);

  useEffect(() => () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const activeIndex = Math.max(0, destinations.findIndex((d) => d.id === activeDestinationId));
  const activeDestination = destinations[activeIndex] ?? destinations[0];
  const prevDestination = activeDestination ? resolveAdjacentTab(destinations, activeDestination.id, "prev") : null;
  const nextDestination = activeDestination ? resolveAdjacentTab(destinations, activeDestination.id, "next") : null;
  const activeGroup = activeDestination ? getDestinationGroup(activeDestination) : "core";
  const canCloseActive = activeDestination?.kind === "tab" && !isPinnedTab(activeDestination.tab.kind);

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>): void => {
    if (e.touches.length !== 1) return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    const t = e.touches[0];
    gestureRef.current = { startX: t.clientX, startY: t.clientY, dx: 0, dy: 0, locked: null, swiped: false };
    if (pillRef.current) pillRef.current.style.transition = "none";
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

    const card = pillRef.current;
    if (!card) return;
    if (g.locked === "x") {
      g.swiped = true;
      const canMove = (g.dx > 0 && prevDestination !== null) || (g.dx < 0 && nextDestination !== null);
      const visualX = canMove ? applyRubberBand(g.dx, 32) : applyRubberBand(g.dx, 12);
      card.style.transform = `translate3d(${visualX}px, 0, 0)`;
    } else if (g.locked === "y" && g.dy < 0) {
      g.swiped = true;
      const visualY = applyRubberBand(g.dy, 20);
      card.style.transform = `translate3d(0, ${visualY}px, 0)`;
    }
  };

  const resetPillTransform = (): void => {
    const card = pillRef.current;
    if (!card) return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (prefersReducedMotion()) {
      card.style.transition = "";
      card.style.transform = "";
      return;
    }
    card.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
    card.style.transform = "translate3d(0, 0, 0)";
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      card.style.transition = "";
      card.style.transform = "";
    }, 190);
  };

  const handleTouchEnd = (): void => {
    const g = gestureRef.current;
    gestureRef.current = null;
    resetPillTransform();
    if (!g || !g.locked) return;

    if (g.locked === "x") {
      if (g.dx >= 24 && prevDestination) {
        triggerLightHaptic(8);
        onNavigate(prevDestination, "prev");
      } else if (g.dx <= -24 && nextDestination) {
        triggerLightHaptic(8);
        onNavigate(nextDestination, "next");
      }
    } else if (g.locked === "y" && g.dy <= -20) {
      triggerLightHaptic(8);
      onOpenGrid();
    }
  };

  if (!activeDestination) return <></>;

  if (isLab) {
    return (
      <nav
        aria-label="Mobile navigation dock"
        className="ce-chrome-bottom ce-chrome-no-select pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[var(--ce-bg)] via-[var(--ce-bg)]/92 to-transparent px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:hidden"
      >
        <div className="pointer-events-auto mx-auto max-w-lg">
          <div className="ce-floating overflow-hidden">
            {/* Integrated top spatial segment progress bar */}
            <div
              role="progressbar"
              aria-label="Open views"
              aria-valuemin={1}
              aria-valuemax={destinations.length}
              aria-valuenow={activeIndex + 1}
              aria-valuetext={`${activeDestination.label}, ${activeIndex + 1} of ${destinations.length}`}
              className="flex max-w-full items-center justify-center gap-1 overflow-x-auto border-b border-[var(--ce-border)] bg-[var(--ce-well)] px-3 py-1.5 no-scrollbar"
            >
              {destinations.map((dest, idx) => {
                const isActive = idx === activeIndex;
                const group = getDestinationGroup(dest);
                return (
                  <span
                    key={dest.id}
                    aria-hidden="true"
                    data-segment-active={isActive ? "true" : "false"}
                    className={`block h-1 shrink-0 rounded-xs transition-[width,background-color] duration-[var(--ce-dur-micro,140ms)] ${
                      isActive ? `w-6 ${getDotColorClass(group)}` : "w-2 bg-[var(--ce-border)]"
                    }`}
                  />
                );
              })}
            </div>

            {/* Single zero-gap divided action row */}
            <div className="flex h-12 items-center divide-x divide-[var(--ce-border)]">
              {/* Left: Deck count trigger */}
              <button
                type="button"
                onClick={onOpenGrid}
                aria-label={`Open tab deck (${destinations.length} open)`}
                className="inline-flex h-12 w-12 shrink-0 cursor-pointer flex-col items-center justify-center text-[var(--ce-text)] transition-colors hover:bg-[var(--ce-well)] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)]"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="mt-0.5 text-[10px] leading-none font-bold tabular-nums text-[var(--ce-text-muted)]">
                  {destinations.length}
                </span>
              </button>

              {/* Center: Swipeable active view display with prev/next tap targets */}
              <div className="h-full min-w-0 flex-1 overflow-hidden">
                <div
                  ref={pillRef}
                  onTouchStart={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={handleTouchEnd}
                  onTouchCancel={handleTouchEnd}
                  className="flex h-full min-w-0 items-center justify-between gap-1 px-1.5 touch-pan-y"
                >
                  <button
                    type="button"
                    disabled={!prevDestination}
                    onClick={() => prevDestination && onNavigate(prevDestination, "prev")}
                    aria-label={prevDestination ? `Previous: ${prevDestination.label}` : "No previous view"}
                    className="inline-flex h-full min-h-[40px] min-w-0 flex-1 cursor-pointer items-center justify-start px-1 text-left text-[11px] font-medium text-[var(--ce-text-muted)] transition-colors hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)] disabled:cursor-default disabled:opacity-0"
                  >
                    <span className="truncate">{prevDestination?.label ?? ""}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onOpenGrid}
                    aria-label={`Active view ${activeDestination.label}, ${activeIndex + 1} of ${destinations.length}. Tap or swipe up for tab deck`}
                    className="inline-flex h-full min-h-[40px] min-w-0 max-w-[54%] shrink-0 cursor-pointer items-center justify-center gap-1.5 px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)]"
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${getGroupToneClass(activeGroup)}`}
                    >
                      {renderDestinationIcon(activeDestination, "h-3.5 w-3.5 shrink-0")}
                    </span>
                    <span className="truncate text-xs font-bold text-[var(--ce-text)]">
                      {activeDestination.label}
                    </span>
                  </button>

                  {canCloseActive && activeDestination.kind === "tab" ? (
                    <div className="flex h-full min-w-0 flex-1 items-center justify-end">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab(activeDestination.tab.id);
                        }}
                        aria-label={`Close ${activeDestination.label} tab`}
                        className="group inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
                      >
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--ce-well)] text-[var(--ce-text-muted)] transition-colors group-hover:bg-rose-500/15 group-hover:text-rose-500 group-active:scale-95">
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!nextDestination}
                      onClick={() => nextDestination && onNavigate(nextDestination, "next")}
                      aria-label={nextDestination ? `Next: ${nextDestination.label}` : "No next view"}
                      className="inline-flex h-full min-h-[40px] min-w-0 flex-1 cursor-pointer items-center justify-end px-1 text-right text-[11px] font-medium text-[var(--ce-text-muted)] transition-colors hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent)] disabled:cursor-default disabled:opacity-0"
                    >
                      <span className="truncate">{nextDestination?.label ?? ""}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Right: Primary accent Search button */}
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Open Omnisearch"
                className="inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center bg-[var(--ce-accent)] text-[var(--ce-accent-fg,#ffffff)] transition-colors hover:bg-[var(--ce-accent-hover)] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ce-accent-fg,#ffffff)]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Mobile navigation dock"
      className="ce-chrome-bottom ce-chrome-no-select pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[var(--ce-bg)] via-[var(--ce-bg)]/92 to-transparent px-3 pt-3 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:hidden"
    >
      <div className="pointer-events-auto mx-auto flex max-w-lg flex-col items-center gap-1.5">
        {/* Live Spatial Segment Indicator Strip */}
        <div className="flex max-w-full items-center justify-center overflow-x-auto no-scrollbar" role="tablist" aria-label="Open views">
          {destinations.map((dest, idx) => {
            const isActive = idx === activeIndex;
            const group = getDestinationGroup(dest);
            return (
              <button
                key={dest.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={dest.label}
                onClick={() => onNavigate(dest)}
                className="group inline-flex min-h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center px-1 focus:outline-none"
              >
                <span
                  aria-hidden="true"
                  className={`block h-1.5 rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--ce-accent)] group-focus-visible:ring-offset-1 ${
                    isActive ? `w-5 ${getDotColorClass(group)}` : "w-1.5 bg-slate-300 group-hover:bg-slate-400"
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Unified Floating Pill Row */}
        <div className="flex w-full items-center gap-2">
          {/* Left: Visual Tab Grid / Deck */}
          <button
            type="button"
            onClick={onOpenGrid}
            aria-label={`Open tab deck (${destinations.length} open)`}
            className="inline-flex h-12 w-12 shrink-0 cursor-pointer flex-col items-center justify-center rounded-2xl border border-slate-200/90 bg-white text-slate-700 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.18)] transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            <span className="mt-0.5 text-[10px] leading-none font-bold tabular-nums">{destinations.length}</span>
          </button>

          {/* Center: Swipeable Omni-Pill */}
          <div
            ref={pillRef}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchEnd}
            className="relative flex h-12 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-2xl border border-slate-200/90 bg-white px-2.5 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.18)] touch-pan-y"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 left-1/2 h-[3px] w-7 -translate-x-1/2 rounded-full bg-slate-300/80"
            />

            <button
              type="button"
              disabled={!prevDestination}
              onClick={() => prevDestination && onNavigate(prevDestination, "prev")}
              aria-label={prevDestination ? `Previous: ${prevDestination.label}` : "No previous view"}
              className="min-w-0 flex-1 cursor-pointer truncate text-left text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-600 disabled:cursor-default disabled:opacity-0"
            >
              {prevDestination?.label ?? ""}
            </button>

            <button
              type="button"
              onClick={onOpenGrid}
              aria-label={`Active view ${activeDestination.label}, ${activeIndex + 1} of ${destinations.length}. Tap or swipe up for tab deck`}
              className="flex min-w-0 max-w-[54%] shrink-0 cursor-pointer items-center justify-center gap-1.5 pt-0.5 focus:outline-none"
            >
              <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${getGroupToneClass(activeGroup)}`}>
                {renderDestinationIcon(activeDestination, "h-3.5 w-3.5 shrink-0")}
              </span>
              <span className="truncate text-xs font-bold text-slate-900">{activeDestination.label}</span>
            </button>

            {canCloseActive && activeDestination.kind === "tab" ? (
              <div className="flex min-w-0 flex-1 justify-end">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(activeDestination.tab.id);
                  }}
                  aria-label={`Close ${activeDestination.label} tab`}
                  className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-slate-100 text-slate-500 transition-[transform,background-color,color] hover:bg-rose-50 hover:text-rose-600 active:scale-95"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!nextDestination}
                onClick={() => nextDestination && onNavigate(nextDestination, "next")}
                aria-label={nextDestination ? `Next: ${nextDestination.label}` : "No next view"}
                className="min-w-0 flex-1 cursor-pointer truncate text-right text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-600 disabled:cursor-default disabled:opacity-0"
              >
                {nextDestination?.label ?? ""}
              </button>
            )}
          </div>

          {/* Right: Omnisearch / New Tab */}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Open Omnisearch"
            className="inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl bg-[var(--ce-accent)] text-white shadow-[0_8px_24px_-6px_rgba(79,70,229,0.45)] transition-[transform,background-color] hover:bg-[var(--ce-accent-hover)] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  );
});
