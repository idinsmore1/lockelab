import { useEffect, useRef, type ReactElement } from "react";
import { Search, X } from "lucide-react";
import type { OmnisearchIndex } from "../data/search.ts";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useOmnisearchController, type OmnisearchScope } from "../hooks/useOmnisearchController";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import type { TabKind } from "../types/run.ts";
import { OverlayBackdrop } from "./ModalShell";
import { OmnisearchResultsList } from "./OmnisearchResultsList";

const DEFAULT_CATEGORY_LIMIT = 4;

const LAB_QUICK_SCOPES: ReadonlyArray<{ id: OmnisearchScope; label: string }> = [
  { id: "all", label: "All" },
  { id: "pokemon", label: "Pokémon" },
  { id: "trainer", label: "Trainers" },
  { id: "location", label: "Routes" },
  { id: "move", label: "Moves" },
];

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

  const {
    query,
    trimmedQuery,
    scope,
    safeActiveIndex,
    visibleGroups,
    visibleItems,
    baseId,
    listboxId,
    getOptionId,
    inputRef,
    itemRefs,
    handleQueryChange,
    handleScopeChange,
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

  const activeScopeLabel =
    scope === "all"
      ? null
      : LAB_QUICK_SCOPES.find((sc) => sc.id === scope)?.label ?? scope;
  const emptyState = !omnisearchIndex
    ? `Indexing ${gameName}…`
    : trimmedQuery
      ? activeScopeLabel
        ? `No ${activeScopeLabel} matches for "${trimmedQuery}" in ${gameName}.`
        : `No matches for "${trimmedQuery}" in ${gameName}.`
      : activeScopeLabel
        ? `No ${activeScopeLabel} entries indexed for ${gameName}.`
        : `No entries indexed for ${gameName}.`;

  return (
    <OverlayBackdrop
      isOpen={isOpen}
      onClose={() => onClose("dismiss")}
      closeOnEscape={false}
      backdropRef={backdropRef}
      backdropClassName="ce-scrim fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-start sm:pt-[9vh] sm:px-4 sm:backdrop-blur-xs"
      ariaLabel={`Search ${gameName}`}
    >
      <div
        ref={panelRef}
        className="ce-floating ce-sheet-enter flex h-[calc(var(--ce-vv-h,100dvh)-max(0.5rem,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-b-none sm:h-auto sm:max-w-2xl sm:rounded-[var(--ce-radius-floating)]"
      >
        <div
          data-sheet-drag-handle
          className="ce-chrome-no-select flex shrink-0 touch-none flex-col border-b border-[var(--ce-border)] bg-[var(--ce-floating)]"
        >
          <div className="flex justify-center pt-2 pb-1 sm:hidden">
            <span className="h-1 w-10 rounded-full bg-[var(--ce-border)]" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-2 px-3.5 py-2.5 sm:gap-2.5 sm:px-4 sm:py-3">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ce-accent-text)]" aria-hidden="true" />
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
                className="ce-input pl-9 pr-11 font-medium sm:pr-9"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => resetQuery(true)}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0.5 inline-flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] sm:right-1 sm:h-7 sm:w-7"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <span className="hidden shrink-0 rounded-md border border-[var(--ce-border)] bg-[var(--ce-well)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ce-text-muted)] whitespace-nowrap sm:inline-block">
              {gameName}
            </span>
            <button
              type="button"
              onClick={() => onClose("dismiss")}
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center rounded-md px-2.5 text-xs font-semibold text-[var(--ce-accent-text)] transition hover:bg-[var(--ce-accent-soft)] sm:hidden sm:min-h-0"
            >
              Done
            </button>
          </div>
          <div
            role="group"
            aria-label="Filter search category"
            className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--ce-border)] bg-[var(--ce-well)] px-3.5 py-1.5 no-scrollbar sm:px-4"
          >
            {LAB_QUICK_SCOPES.map((sc) => {
              const isSelected = scope === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleScopeChange(sc.id)}
                  className={`shrink-0 cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                    isSelected
                      ? "border-[var(--ce-accent)] bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]"
                      : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-[var(--ce-text-muted)] hover:text-[var(--ce-text)]"
                  }`}
                >
                  {sc.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          ref={resultsScrollRef}
          className="flex-1 overflow-y-auto overscroll-contain bg-[var(--ce-floating)] py-2 sm:max-h-[58dvh]"
        >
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
            emptyState={emptyState}
            onHoverItem={setHoveredIndex}
            onSelectItem={selectItem}
            onExpandCategory={expandCategory}
          />
        </div>

        <div className="hidden items-center justify-between border-t border-[var(--ce-border)] bg-[var(--ce-well)] px-4 py-2 text-[11px] text-[var(--ce-text-muted)] sm:flex">
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ce-text)]">↑↓</kbd>
            <span>navigate</span>
            <span aria-hidden="true">·</span>
            <kbd className="rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ce-text)]">Enter</kbd>
            <span>opens in a new tab</span>
            <span aria-hidden="true">·</span>
            <kbd className="rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ce-text)]">Esc</kbd>
            <span>closes</span>
          </span>
          <span className="font-semibold text-[var(--ce-accent-text)]">Command Palette</span>
        </div>
      </div>
    </OverlayBackdrop>
  );
}
