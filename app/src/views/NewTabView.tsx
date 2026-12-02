import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { searchOmnisearch } from "../data/search.ts";
import type {
  OmnisearchIndex,
  SearchCategory,
  SearchResultItem,
} from "../data/search.ts";
import type { TabKind } from "../types/run.ts";

const DEFAULT_CATEGORY_LIMIT = 5;
const MAX_RESULTS_PER_CATEGORY = 200;

const CATEGORY_SINGULAR: Record<SearchCategory, string> = {
  trainer: "trainer",
  pokemon: "Pokémon",
  location: "location",
  move: "move",
  type: "type",
  item: "item",
  ability: "ability",
};

const CATEGORY_PLURAL: Record<SearchCategory, string> = {
  trainer: "trainers",
  pokemon: "Pokémon",
  location: "locations",
  move: "moves",
  type: "types",
  item: "items",
  ability: "abilities",
};

export interface NewTabViewProps {
  gameName: string;
  omnisearchIndex: OmnisearchIndex;
  nextBossId: string | null;
  autoFocus?: boolean;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
}

interface VisibleGroup {
  category: SearchCategory;
  label: string;
  items: SearchResultItem[];
  hiddenCount: number;
  startIndex: number;
}

function formatShowMoreLabel(category: SearchCategory, count: number): string {
  const noun =
    count === 1 ? CATEGORY_SINGULAR[category] : CATEGORY_PLURAL[category];
  return `Show ${count} more ${noun}`;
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
  const [expandedCategories, setExpandedCategories] = useState<
    Set<SearchCategory>
  >(() => new Set());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shouldScrollRef = useRef(false);

  // Auto-focus the centered search bar on normal visits, but skip during the
  // interactive keyboard walkthrough so single-key shortcuts like X keep working.
  useEffect(() => {
    if (!autoFocus) {
      return;
    }
    const frameId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frameId);
  }, [autoFocus]);

  const allGroups = useMemo(
    () =>
      searchOmnisearch(omnisearchIndex, query, {
        nextBossId,
        maxPerCategory: MAX_RESULTS_PER_CATEGORY,
      }),
    [omnisearchIndex, query, nextBossId],
  );

  const { visibleGroups, visibleItems } = useMemo(() => {
    const groups: VisibleGroup[] = [];
    const items: SearchResultItem[] = [];

    for (const group of allGroups) {
      const isExpanded = expandedCategories.has(group.category);
      const sliced = isExpanded
        ? group.items
        : group.items.slice(0, DEFAULT_CATEGORY_LIMIT);
      const startIndex = items.length;
      items.push(...sliced);
      groups.push({
        category: group.category,
        label: group.label,
        items: sliced,
        hiddenCount: group.items.length - sliced.length,
        startIndex,
      });
    }

    return { visibleGroups: groups, visibleItems: items };
  }, [allGroups, expandedCategories]);

  const safeActiveIndex =
    visibleItems.length > 0
      ? Math.min(Math.max(activeIndex, 0), visibleItems.length - 1)
      : -1;

  useEffect(() => {
    if (safeActiveIndex < 0 || !shouldScrollRef.current) {
      return;
    }
    shouldScrollRef.current = false;
    const activeEl = itemRefs.current[safeActiveIndex];
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [safeActiveIndex]);

  const handleSelectItem = (item: SearchResultItem): void => {
    onSelect(item.kind, item.slug, item.title);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (visibleItems.length === 0) return;
      shouldScrollRef.current = true;
      setActiveIndex((prev) => (prev + 1) % visibleItems.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (visibleItems.length === 0) return;
      shouldScrollRef.current = true;
      setActiveIndex((prev) =>
        prev <= 0 ? visibleItems.length - 1 : prev - 1,
      );
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const selected =
        safeActiveIndex >= 0 ? visibleItems[safeActiveIndex] : undefined;
      if (selected) {
        handleSelectItem(selected);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query.trim().length > 0) {
        setQuery("");
        setActiveIndex(0);
      } else {
        inputRef.current?.blur();
      }
    }
  };

  const handleExpandCategory = (category: SearchCategory): void => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      next.add(category);
      return next;
    });
    inputRef.current?.focus();
  };

  const trimmedQuery = query.trim();

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center pt-3 pb-6 sm:pt-14 sm:pb-12">
      <div className="mb-4 text-center sm:mb-6">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-2xs">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          Open in this tab
        </h1>
        <p className="mt-1 text-xs text-slate-500">
          Search {gameName} for any Pokémon, trainer, route, move, type, item,
          or ability
        </p>
      </div>

      {/* Centered Omnisearch Box */}
      <div className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ring-1 ring-slate-900/5">
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5">
          <Search
            className="h-5 w-5 shrink-0 text-indigo-500"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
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
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Live Grouped Results */}
        <div className="max-h-[58dvh] overflow-y-auto overscroll-contain px-2 py-2 sm:max-h-[55vh]">
          {visibleGroups.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              No results found for{" "}
              <span className="font-semibold text-slate-700">
                &ldquo;{trimmedQuery}&rdquo;
              </span>
              .
            </div>
          ) : (
            <div className="space-y-3">
              {visibleGroups.map((group) => (
                <div key={group.category}>
                  <div className="px-3 py-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {trimmedQuery.length === 0 && group.category === "trainer"
                      ? "Suggested"
                      : group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item, idx) => {
                      const flatIndex = group.startIndex + idx;
                      const isActive = flatIndex === safeActiveIndex;
                      return (
                        <button
                          key={`${item.kind}:${item.slug}`}
                          ref={(el) => {
                            itemRefs.current[flatIndex] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={() => handleSelectItem(item)}
                          className={`flex min-h-[44px] sm:min-h-0 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                            isActive
                              ? "bg-indigo-50 text-indigo-950"
                              : "text-slate-800 hover:bg-slate-50"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">
                              {item.title}
                            </div>
                            {item.subtitle && (
                              <div className="truncate text-xs text-slate-500">
                                {item.subtitle}
                              </div>
                            )}
                          </div>
                          {item.badge && (
                            <span className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              {item.badge}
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
              ))}
            </div>
          )}
        </div>

        {/* Subtle Keyboard Hint Footer */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                ↑↓
              </kbd>{" "}
              navigate
            </span>
            <span>
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                Enter
              </kbd>{" "}
              open in this tab
            </span>
            <span>
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                Esc
              </kbd>{" "}
              clear / unfocus
            </span>
          </div>
          <span>
            Press{" "}
            <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
              X
            </kbd>{" "}
            to close tab
          </span>
        </div>
      </div>
    </div>
  );
}
