import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Search, X } from "lucide-react";
import { formatShowMoreLabel, useOmnisearchResults } from "../hooks/useOmnisearchResults";
import type { OmnisearchIndex, SearchCategory, SearchResultItem } from "../data/search.ts";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import type { TabKind } from "../types/run.ts";
import { OverlayBackdrop } from "./ModalShell";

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
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [expandedCategories, setExpandedCategories] = useState<Set<SearchCategory>>(() => new Set());
  const [mobileViewportHeight, setMobileViewportHeight] = useState<number | null>(null);

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const getOptionId = (index: number): string => `${baseId}-option-${index}`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shouldScrollRef = useRef(false);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const resultsScrollRef = useRef<HTMLDivElement | null>(null);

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
    if (!isOpen || typeof window === "undefined") {
      setMobileViewportHeight(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = (): void => {
      if (window.innerWidth >= 640) {
        setMobileViewportHeight(null);
        return;
      }
      setMobileViewportHeight(Math.round(vv.height));
    };
    syncViewport();
    vv.addEventListener("resize", syncViewport);
    vv.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    return () => {
      vv.removeEventListener("resize", syncViewport);
      vv.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setActiveIndex(0);
    setExpandedCategories(new Set());
    shouldScrollRef.current = false;
    const frameId = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frameId);
  }, [isOpen]);

  const { visibleGroups, visibleItems } = useOmnisearchResults(omnisearchIndex, query, {
    nextBossId,
    categoryLimit: DEFAULT_CATEGORY_LIMIT,
    expandedCategories,
    enabled: isOpen,
  });

  const safeActiveIndex = visibleItems.length > 0 ? Math.min(Math.max(activeIndex, 0), visibleItems.length - 1) : -1;

  useEffect(() => {
    if (!isOpen || safeActiveIndex < 0 || !shouldScrollRef.current) return;
    shouldScrollRef.current = false;
    itemRefs.current[safeActiveIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [isOpen, safeActiveIndex, visibleItems.length]);

  useEscapeKey(isOpen, () => onClose("escape"), { exclusive: true, preventDefault: true });

  const selectItem = (item: SearchResultItem): void => onSelect(item.kind, item.slug, item.title);

  const stepActive = (delta: number): void => {
    if (visibleItems.length === 0) return;
    shouldScrollRef.current = true;
    setActiveIndex((prev) => (prev < 0 ? 0 : (prev + delta + visibleItems.length) % visibleItems.length));
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") { event.preventDefault(); stepActive(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); stepActive(-1); }
    else if (event.key === "Enter") {
      event.preventDefault();
      if (safeActiveIndex >= 0 && safeActiveIndex < visibleItems.length) selectItem(visibleItems[safeActiveIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose("escape");
    }
  };

  const trimmedQuery = query.trim();

  return (
    <OverlayBackdrop
      isOpen={isOpen}
      onClose={() => onClose("dismiss")}
      closeOnEscape={false}
      backdropRef={backdropRef}
      backdropClassName="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-end justify-center p-0 sm:items-start sm:pt-[10vh] sm:px-4"
      ariaLabel={`Search ${gameName}`}
    >
      <div
        ref={panelRef}
        style={
          mobileViewportHeight !== null
            ? { height: `calc(${mobileViewportHeight}px - max(0.5rem, env(safe-area-inset-top)))` }
            : undefined
        }
        className="ce-sheet-enter flex h-[calc(100dvh-max(0.5rem,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-t-2xl bg-slate-100 shadow-2xl sm:h-auto sm:max-w-2xl sm:gap-2.5 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:shadow-none"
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
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
              setExpandedCategories(new Set());
              shouldScrollRef.current = true;
            }}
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
              onClick={() => { setQuery(""); setActiveIndex(0); setExpandedCategories(new Set()); inputRef.current?.focus(); }}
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
            {visibleItems.length === 0 ? (
              <div id={listboxId} role="listbox" aria-label={`Search results in ${gameName}`} className="px-4 py-10 text-center text-sm text-slate-500">
                {!omnisearchIndex
                  ? `Indexing ${gameName}…`
                  : trimmedQuery
                    ? `No matches for "${trimmedQuery}" in ${gameName}.`
                    : `No entries indexed for ${gameName}.`}
              </div>
            ) : (
              <div id={listboxId} role="listbox" aria-label={`Search results in ${gameName}`} className="flex flex-col gap-2">
                {visibleGroups.map((group) => {
                  const groupHeadingId = `${baseId}-group-${group.category}`;
                  return (
                    <div key={group.category} role="group" aria-labelledby={groupHeadingId}>
                      <div id={groupHeadingId} role="presentation" className="px-4 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        {group.label}
                      </div>
                      <div className="flex flex-col">
                        {group.items.map((item, offset) => {
                          const flatIndex = group.startIndex + offset;
                          const isActive = flatIndex === safeActiveIndex;
                          return (
                            <button
                              key={`${item.kind}:${item.slug}`}
                              id={getOptionId(flatIndex)}
                              ref={(el) => { itemRefs.current[flatIndex] = el; }}
                              type="button"
                              role="option"
                              aria-selected={isActive}
                              onMouseEnter={() => { shouldScrollRef.current = false; setActiveIndex(flatIndex); }}
                              onClick={() => selectItem(item)}
                              className={`w-full min-h-[44px] sm:min-h-0 px-4 py-2.5 sm:py-2 text-left flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 transition-colors cursor-pointer ${
                                isActive ? "bg-indigo-50/90" : "hover:bg-slate-50"
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span className="font-semibold text-sm text-slate-900 truncate">{item.title}</span>
                                {item.badge && (
                                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{item.badge}</span>
                                )}
                              </span>
                              {item.subtitle && (
                                <span className="text-xs text-slate-500 truncate sm:shrink-0 sm:max-w-[50%] sm:text-right">{item.subtitle}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {group.hiddenCount > 0 && (
                        <div className="px-4 pt-1 pb-1">
                          <button
                            type="button"
                            onClick={() => { setExpandedCategories((prev) => new Set(prev).add(group.category)); inputRef.current?.focus(); }}
                            className="min-h-[36px] sm:min-h-0 text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline cursor-pointer"
                          >
                            {formatShowMoreLabel(group.category, group.hiddenCount)}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="hidden sm:block border-t border-slate-100 bg-slate-50/90 px-4 py-2 text-xs text-slate-500">
            Enter opens the highlighted result in a new tab. Arrow keys move between results.
          </div>
        </div>
      </div>
    </OverlayBackdrop>
  );
}
