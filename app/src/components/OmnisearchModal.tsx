import { useEffect, useRef, type ReactElement } from "react";
import { Search, X } from "lucide-react";
import type { OmnisearchIndex } from "../data/search.ts";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useOmnisearchController } from "../hooks/useOmnisearchController";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import { usePrototype } from "../prototype/prototypeContext";
import type { TabKind } from "../types/run.ts";
import { OverlayBackdrop } from "./ModalShell";
import { OmnisearchResultsList } from "./OmnisearchResultsList";

const DEFAULT_CATEGORY_LIMIT = 4;

export interface OmnisearchModalProps {
  isOpen: boolean;
  gameName: string;
  omnisearchIndex: OmnisearchIndex | null;
  nextBossId: string | null;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
  onClose: (reason?: "escape" | "dismiss") => void;
}

export function OmnisearchModal({
  isOpen,
  gameName,
  omnisearchIndex,
  nextBossId,
  onSelect,
  onClose,
}: OmnisearchModalProps): ReactElement | null {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const resultsScrollRef = useRef<HTMLDivElement | null>(null);
  const { shellVariant: variant, isLab } = usePrototype();

  const {
    query,
    trimmedQuery,
    safeActiveIndex,
    visibleGroups,
    visibleItems,
    baseId,
    listboxId,
    getOptionId,
    inputRef,
    itemRefs,
    handleQueryChange,
    resetQuery,
    expandCategory,
    setHoveredIndex,
    selectItem,
    handleInputKeyDown,
  } = useOmnisearchController({
    omnisearchIndex,
    nextBossId,
    categoryLimit: DEFAULT_CATEGORY_LIMIT,
    enabled: isOpen,
    autoFocus: true,
    scrollOnInputChange: true,
    onSelect,
    onEscape: () => onClose("escape"),
  });

  useSheetSwipeDismiss({
    panelRef,
    backdropRef,
    scrollRef: resultsScrollRef,
    enabled: isOpen,
    canClose: true,
    maxViewportWidth: 640,
    onClose: () => onClose("dismiss"),
  });

  useEffect(() => {
    const panel = panelRef.current;
    if (!isOpen || typeof window === "undefined") {
      panel?.style.removeProperty("--ce-vv-h");
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    let rafId: number | null = null;
    const applyViewport = (): void => {
      rafId = null;
      const el = panelRef.current;
      if (!el) return;
      if (window.innerWidth >= 640) {
        el.style.removeProperty("--ce-vv-h");
      } else {
        el.style.setProperty("--ce-vv-h", `${Math.round(vv.height)}px`);
      }
    };
    const scheduleSync = (): void => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(applyViewport);
    };
    applyViewport();
    vv.addEventListener("resize", scheduleSync);
    vv.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      vv.removeEventListener("resize", scheduleSync);
      vv.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      panelRef.current?.style.removeProperty("--ce-vv-h");
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) resetQuery();
  }, [isOpen, resetQuery]);

  useEscapeKey(isOpen, () => onClose("escape"), { exclusive: true, preventDefault: true });

  // THROWAWAY PROTOTYPE: Structurally distinct Lab Omnisearch variants (A: 2-part spotlight, B: unified command palette, C: scope-bar spotlight)
  if (isLab) {
    const isUnified = variant === "B";
    const isScoped = variant === "C";
    const quickScopes = [
      { label: "All", prefix: "" },
      { label: "Pokémon", prefix: "garchomp" },
      { label: "Trainers", prefix: "cynthia" },
      { label: "Routes", prefix: "route " },
      { label: "Moves", prefix: "earthquake" },
    ];

    const resultsList = (
      <OmnisearchResultsList
        variant="modal"
        gameName={gameName}
        baseId={baseId}
        listboxId={listboxId}
        getOptionId={getOptionId}
        visibleGroups={visibleGroups}
        visibleItems={visibleItems}
        safeActiveIndex={safeActiveIndex}
        itemRefs={itemRefs}
        emptyState={
          !omnisearchIndex
            ? `Indexing ${gameName}…`
            : trimmedQuery
              ? `No matches for "${trimmedQuery}" in ${gameName}.`
              : `No entries indexed for ${gameName}.`
        }
        onHoverItem={setHoveredIndex}
        onSelectItem={selectItem}
        onExpandCategory={expandCategory}
      />
    );

    if (isUnified) {
      // Variant B · Unified Single-Sheet Command Palette (top-anchored on mobile, single cohesive floating card on desktop)
      return (
        <OverlayBackdrop
          isOpen={isOpen}
          onClose={() => onClose("dismiss")}
          closeOnEscape={false}
          backdropRef={backdropRef}
          backdropClassName="fixed inset-0 z-50 bg-black/55 flex items-end justify-center p-0 sm:items-start sm:pt-[9vh] sm:px-4 sm:backdrop-blur-xs"
          ariaLabel={`Search ${gameName}`}
        >
          <div
            ref={panelRef}
            className="lab-floating ce-sheet-enter flex h-[calc(var(--ce-vv-h,100dvh)-max(0.5rem,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-t-2xl sm:h-auto sm:max-w-2xl sm:rounded-2xl"
          >
            <div data-sheet-drag-handle className="ce-chrome-no-select flex shrink-0 touch-none flex-col border-b border-[var(--ce-border)] bg-[var(--ce-floating)]">
              <div className="flex justify-center pt-2 pb-1 sm:hidden">
                <span className="h-1 w-10 rounded-full bg-[var(--ce-border)]" aria-hidden="true" />
              </div>
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 sm:px-4 sm:py-3">
                <Search className="h-4 w-4 shrink-0 text-[var(--ce-accent-text)]" aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={visibleItems.length > 0}
                  aria-controls={listboxId}
                  aria-activedescendant={safeActiveIndex >= 0 ? getOptionId(safeActiveIndex) : undefined}
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder={`Jump to anything in ${gameName}…`}
                  aria-label="Search Pokémon, trainers, routes, moves, items"
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 bg-transparent text-base sm:text-sm font-medium text-[var(--ce-text)] placeholder:text-[var(--ce-text-muted)] focus:outline-none"
                />
                {query.length > 0 && (
                  <button type="button" onClick={() => resetQuery(true)} aria-label="Clear search" className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <span className="hidden shrink-0 rounded-md border border-[var(--ce-border)] bg-[var(--ce-well)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ce-text-muted)] sm:inline-block">{gameName}</span>
                <button type="button" onClick={() => onClose("dismiss")} className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center rounded-md px-2 text-xs font-semibold text-[var(--ce-accent-text)] hover:bg-[var(--ce-accent-soft)] sm:hidden">
                  Done
                </button>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--ce-border)] bg-[var(--ce-well)] px-3.5 py-1.5 no-scrollbar sm:px-4">
                {quickScopes.map((sc) => (
                  <button
                    key={sc.label}
                    type="button"
                    onClick={() => handleQueryChange(sc.prefix)}
                    className={`shrink-0 cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                      (sc.prefix === "" && !trimmedQuery) || (sc.prefix !== "" && trimmedQuery.toLowerCase() === sc.prefix.trim())
                        ? "border-[var(--ce-accent)] bg-[var(--ce-accent)] text-[var(--ce-accent-fg,#fff)]"
                        : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-[var(--ce-text-muted)] hover:text-[var(--ce-text)]"
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
            </div>

            <div ref={resultsScrollRef} className="flex-1 overflow-y-auto overscroll-contain bg-[var(--ce-floating)] py-2 sm:max-h-[58dvh]">
              {resultsList}
            </div>

            <div className="hidden sm:flex items-center justify-between border-t border-[var(--ce-border)] bg-[var(--ce-well)] px-4 py-2 text-[11px] text-[var(--ce-text-muted)]">
              <span>↑↓ navigate · Enter opens in a new tab · Esc closes</span>
              <span className="font-semibold text-[var(--ce-accent-text)]">Command Palette</span>
            </div>
          </div>
        </OverlayBackdrop>
      );
    }

    // Variant A (2-part Archival Spotlight) & Variant C (Scope-bar Instrument Spotlight)
    return (
      <OverlayBackdrop
        isOpen={isOpen}
        onClose={() => onClose("dismiss")}
        closeOnEscape={false}
        backdropRef={backdropRef}
        backdropClassName="fixed inset-0 z-50 bg-black/55 flex items-end justify-center p-0 sm:items-start sm:pt-[10vh] sm:px-4 sm:backdrop-blur-xs"
        ariaLabel={`Search ${gameName}`}
      >
        <div
          ref={panelRef}
          className="ce-sheet-enter flex h-[calc(var(--ce-vv-h,100dvh)-max(0.5rem,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-t-2xl bg-[var(--ce-bg)] shadow-2xl sm:h-auto sm:max-w-2xl sm:gap-2.5 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:shadow-none"
        >
          <div
            data-sheet-drag-handle
            className="ce-chrome-no-select order-1 flex shrink-0 touch-none flex-col border-b border-[var(--ce-border)] bg-[var(--ce-floating)] sm:hidden"
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <span className="h-1 w-10 rounded-full bg-[var(--ce-border)]" aria-hidden="true" />
            </div>
            <div className="flex items-center justify-between gap-2 px-4 pt-0.5 pb-2.5">
              <span className="truncate text-xs font-bold tracking-wider text-[var(--ce-text-muted)] uppercase">
                Search {gameName}
              </span>
              <button type="button" onClick={() => onClose("dismiss")} aria-label="Close search" className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            data-sheet-drag-handle
            className="lab-floating order-3 flex shrink-0 touch-none items-center gap-2.5 border-t border-[var(--ce-border)] px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:order-1 sm:touch-auto sm:rounded-2xl sm:border sm:px-4 sm:py-3"
          >
            <Search className="h-5 w-5 shrink-0 text-[var(--ce-accent-text)]" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={visibleItems.length > 0}
              aria-controls={listboxId}
              aria-activedescendant={safeActiveIndex >= 0 ? getOptionId(safeActiveIndex) : undefined}
              enterKeyHint="search"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="Search Pokémon, trainers, routes, moves, items..."
              aria-label="Search Pokémon, trainers, routes, moves, items"
              autoComplete="off"
              spellCheck={false}
              className="flex-1 min-w-0 bg-transparent text-base text-[var(--ce-text)] placeholder:text-[var(--ce-text-muted)] focus:outline-none"
            />
            {query.length > 0 && (
              <button type="button" onClick={() => resetQuery(true)} aria-label="Clear search" className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]">
                <X className="h-4 w-4" />
              </button>
            )}
            <span className="hidden shrink-0 rounded-md bg-[var(--ce-accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--ce-accent-text)] whitespace-nowrap sm:inline">{gameName}</span>
            <button type="button" onClick={() => onClose("dismiss")} className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center rounded-lg px-2.5 text-sm font-semibold text-[var(--ce-accent-text)] hover:bg-[var(--ce-accent-soft)] sm:hidden">
              Cancel
            </button>
          </div>

          <div className="lab-floating order-2 flex flex-1 min-h-0 flex-col overflow-hidden sm:flex-none sm:rounded-2xl sm:border">
            {isScoped && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ce-border)] bg-[var(--ce-well)] px-3.5 py-1.5">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {quickScopes.map((sc) => (
                    <button
                      key={sc.label}
                      type="button"
                      onClick={() => handleQueryChange(sc.prefix)}
                      className={`shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                        (sc.prefix === "" && !trimmedQuery) || (sc.prefix !== "" && trimmedQuery.toLowerCase() === sc.prefix.trim())
                          ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg,#fff)]"
                          : "text-[var(--ce-text-muted)] hover:bg-[var(--ce-surface)] hover:text-[var(--ce-text)]"
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
                <span className="hidden sm:inline text-[10px] font-semibold uppercase tracking-wider text-[var(--ce-text-muted)]">Scope</span>
              </div>
            )}
            <div ref={resultsScrollRef} className="flex-1 overflow-y-auto overscroll-contain py-2 sm:max-h-[62dvh]">
              {resultsList}
            </div>
            <div className="hidden sm:flex items-center justify-between border-t border-[var(--ce-border)] bg-[var(--ce-well)] px-4 py-2 text-xs text-[var(--ce-text-muted)]">
              <span>Enter opens the highlighted result in a new tab. Arrow keys move between results.</span>
              <kbd className="rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-semibold">ESC</kbd>
            </div>
          </div>
        </div>
      </OverlayBackdrop>
    );
  }

  return (
    <OverlayBackdrop
      isOpen={isOpen}
      onClose={() => onClose("dismiss")}
      closeOnEscape={false}
      backdropRef={backdropRef}
      backdropClassName="fixed inset-0 z-50 bg-slate-900/75 flex items-end justify-center p-0 sm:items-start sm:pt-[10vh] sm:px-4 sm:backdrop-blur-xs"
      ariaLabel={`Search ${gameName}`}
    >
      <div
        ref={panelRef}
        className="ce-sheet-enter flex h-[calc(var(--ce-vv-h,100dvh)-max(0.5rem,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-t-2xl bg-slate-100 shadow-2xl sm:h-auto sm:max-w-2xl sm:gap-2.5 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:shadow-none"
      >
        <div
          data-sheet-drag-handle
          className="ce-chrome-no-select order-1 flex shrink-0 touch-none flex-col border-b border-slate-200/80 bg-white sm:hidden"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
          </div>
          <div className="flex items-center justify-between gap-2 px-4 pt-0.5 pb-2.5">
            <span className="truncate text-xs font-semibold tracking-wider text-slate-500 uppercase">
              Search {gameName}
            </span>
            <button
              type="button"
              onClick={() => onClose("dismiss")}
              aria-label="Close search"
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          data-sheet-drag-handle
          className="order-3 flex shrink-0 touch-none items-center gap-2.5 border-t border-slate-200/90 bg-white px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] sm:order-1 sm:touch-auto sm:rounded-xl sm:border sm:px-4 sm:py-3 sm:shadow-2xl"
        >
          <Search className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={visibleItems.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={safeActiveIndex >= 0 ? getOptionId(safeActiveIndex) : undefined}
            enterKeyHint="search"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search Pokémon, trainers, routes, moves, items..."
            aria-label="Search Pokémon, trainers, routes, moves, items"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => resetQuery(true)}
              aria-label="Clear search"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-50 hover:text-slate-600 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <span className="hidden shrink-0 text-xs font-medium text-slate-400 whitespace-nowrap sm:inline">{gameName}</span>
          <button
            type="button"
            onClick={() => onClose("dismiss")}
            className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg px-2.5 text-sm font-medium text-indigo-600 transition hover:bg-indigo-50 sm:hidden cursor-pointer"
          >
            Cancel
          </button>
        </div>

        <div className="order-2 flex flex-1 min-h-0 flex-col bg-white overflow-hidden sm:flex-none sm:rounded-xl sm:border sm:border-slate-200/80 sm:shadow-2xl">
          <div ref={resultsScrollRef} className="flex-1 overflow-y-auto overscroll-contain py-2 sm:max-h-[65dvh]">
            <OmnisearchResultsList
              variant="modal"
              gameName={gameName}
              baseId={baseId}
              listboxId={listboxId}
              getOptionId={getOptionId}
              visibleGroups={visibleGroups}
              visibleItems={visibleItems}
              safeActiveIndex={safeActiveIndex}
              itemRefs={itemRefs}
              emptyState={
                !omnisearchIndex
                  ? `Indexing ${gameName}…`
                  : trimmedQuery
                    ? `No matches for "${trimmedQuery}" in ${gameName}.`
                    : `No entries indexed for ${gameName}.`
              }
              onHoverItem={setHoveredIndex}
              onSelectItem={selectItem}
              onExpandCategory={expandCategory}
            />
          </div>
          <div className="hidden sm:block border-t border-slate-100 bg-slate-50/90 px-4 py-2 text-xs text-slate-500">
            Enter opens the highlighted result in a new tab. Arrow keys move between results.
          </div>
        </div>
      </div>
    </OverlayBackdrop>
  );
}
