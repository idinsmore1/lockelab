import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Search, Sparkles, X } from "lucide-react";
import {
  formatShowMoreLabel,
  useOmnisearchResults,
} from "../hooks/useOmnisearchResults";
import type {
  OmnisearchIndex,
  SearchCategory,
  SearchResultItem,
} from "../data/search.ts";
import type { TabKind } from "../types/run.ts";

const DEFAULT_CATEGORY_LIMIT = 5;

const KEYBOARD_HINTS = [
  { key: "↑↓", label: "navigate" },
  { key: "Enter", label: "open in this tab" },
  { key: "Esc", label: "clear / unfocus" },
] as const;

const KBD_CLASS =
  "rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600";

export interface NewTabViewProps {
  gameName: string;
  omnisearchIndex: OmnisearchIndex;
  nextBossId: string | null;
  autoFocus?: boolean;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
}

/**
 * Browser-style empty New Tab page with a centered Omnisearch bar that replaces
 * this tab in-place once the user selects a Pokémon, trainer, location, move,
 * type, item, or ability.
 */
export function NewTabView({
  gameName,
  omnisearchIndex,
  nextBossId,
  autoFocus = true,
  onSelect,
}: NewTabViewProps): ReactElement {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [expandedCategories, setExpandedCategories] = useState<Set<SearchCategory>>(() => new Set());

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const getOptionId = (index: number): string => `${baseId}-option-${index}`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shouldScrollRef = useRef(false);

  // Auto-focus the centered search bar on normal visits, but skip during the
  // interactive keyboard walkthrough so single-key shortcuts like X keep working.
  useEffect(() => {
    if (!autoFocus) return;
    const frameId = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frameId);
  }, [autoFocus]);

  const { visibleGroups, visibleItems } = useOmnisearchResults(omnisearchIndex, query, {
    nextBossId,
    categoryLimit: DEFAULT_CATEGORY_LIMIT,
    expandedCategories,
  });

  const safeActiveIndex =
    visibleItems.length > 0 ? Math.min(Math.max(activeIndex, 0), visibleItems.length - 1) : -1;

  useEffect(() => {
    if (safeActiveIndex < 0 || !shouldScrollRef.current) return;
    shouldScrollRef.current = false;
    itemRefs.current[safeActiveIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [safeActiveIndex]);

  const handleSelectItem = (item: SearchResultItem): void => {
    onSelect(item.kind, item.slug, item.title);
  };

  const resetQuery = (focusInput = false): void => {
    setQuery("");
    setActiveIndex(0);
    if (focusInput) inputRef.current?.focus();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (visibleItems.length === 0) return;
      shouldScrollRef.current = true;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((prev) => (prev + delta + visibleItems.length) % visibleItems.length);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const selected = safeActiveIndex >= 0 ? visibleItems[safeActiveIndex] : undefined;
      if (selected) handleSelectItem(selected);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query.trim().length > 0) resetQuery();
      else inputRef.current?.blur();
    }
  };

  const handleExpandCategory = (category: SearchCategory): void => {
    setExpandedCategories((prev) => new Set(prev).add(category));
    inputRef.current?.focus();
  };

  const trimmedQuery = query.trim();

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center pt-3 pb-6 sm:pt-14 sm:pb-12">
      <div className="mb-4 text-center sm:mb-6">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-2xs">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Open in this tab</h1>
        <p className="mt-1 text-xs text-slate-500">
          Search {gameName} for any Pokémon, trainer, route, move, type, item, or ability
        </p>
      </div>

      {/* Centered Omnisearch Box */}
      <div className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ring-1 ring-slate-900/5">
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5">
          <Search className="h-5 w-5 shrink-0 text-indigo-500" aria-hidden="true" />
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
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
              setExpandedCategories(new Set());
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Type a Pokémon, trainer, route, move, item…"
            aria-label={`Search ${gameName} to open in this tab`}
            className="w-full bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => resetQuery(true)}
              aria-label="Clear search"
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-50 hover:text-slate-600 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Live Grouped Results */}
        <div className="max-h-[58dvh] overflow-y-auto overscroll-contain px-2 py-2 sm:max-h-[55vh]">
          {visibleItems.length === 0 ? (
            <div
              id={listboxId}
              role="listbox"
              aria-label={`Search results in ${gameName}`}
              className="px-4 py-10 text-center text-sm text-slate-500"
            >
              {trimmedQuery ? (
                <>
                  No matches for <span className="font-semibold text-slate-700">&ldquo;{trimmedQuery}&rdquo;</span> in{" "}
                  {gameName}.
                </>
              ) : (
                `No entries indexed for ${gameName}.`
              )}
            </div>
          ) : (
            <div
              id={listboxId}
              role="listbox"
              aria-label={`Search results in ${gameName}`}
              className="space-y-3"
            >
              {visibleGroups.map((group) => {
                const groupHeadingId = `${baseId}-group-${group.category}`;
                return (
                  <div key={group.category} role="group" aria-labelledby={groupHeadingId}>
                    <div
                      id={groupHeadingId}
                      role="presentation"
                      className="px-3 py-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
                    >
                      {group.label}
                    </div>
                    <div className="space-y-0.5">
                      {group.items.map((item, idx) => {
                        const flatIndex = group.startIndex + idx;
                        const isActive = flatIndex === safeActiveIndex;
                        return (
                          <button
                            key={`${item.kind}:${item.slug}`}
                            id={getOptionId(flatIndex)}
                            ref={(el) => {
                              itemRefs.current[flatIndex] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => {
                              shouldScrollRef.current = false;
                              setActiveIndex(flatIndex);
                            }}
                            onClick={() => handleSelectItem(item)}
                            className={`w-full min-h-[44px] sm:min-h-0 rounded-xl px-3 py-2.5 sm:py-2 text-left flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 transition-colors cursor-pointer ${
                              isActive ? "bg-indigo-50/90" : "hover:bg-slate-50"
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-sm text-slate-900 truncate">
                                {item.title}
                              </span>
                              {item.badge ? (
                                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                  {item.badge}
                                </span>
                              ) : null}
                            </span>
                            {item.subtitle && (
                              <span className="text-xs text-slate-500 truncate sm:shrink-0 sm:max-w-[50%] sm:text-right">
                                {item.subtitle}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {group.hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleExpandCategory(group.category)}
                        className="mt-1 w-full cursor-pointer rounded-lg px-3 py-1.5 text-left text-xs font-medium text-indigo-600 transition hover:bg-indigo-50/70"
                      >
                        {formatShowMoreLabel(group.category, group.hiddenCount)}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Subtle Keyboard Hint Footer */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            {KEYBOARD_HINTS.map((hint) => (
              <span key={hint.key}>
                <kbd className={KBD_CLASS}>{hint.key}</kbd> {hint.label}
              </span>
            ))}
          </div>
          <span>
            Press <kbd className={KBD_CLASS}>X</kbd> to close tab
          </span>
        </div>
      </div>
    </div>
  );
}
