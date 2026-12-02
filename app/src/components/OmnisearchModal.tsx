import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import { Search, X } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { searchOmnisearch } from "../data/search.ts";
import type {
  OmnisearchIndex,
  SearchCategory,
  SearchResultItem,
} from "../data/search.ts";
import type { TabKind } from "../types/run.ts";

const DEFAULT_CATEGORY_LIMIT = 4;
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

export interface OmnisearchModalProps {
  isOpen: boolean;
  gameName: string;
  omnisearchIndex: OmnisearchIndex;
  nextBossId: string | null;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
  onClose: () => void;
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
 * Fuzzy-by-default keyboard-navigable Omnisearch modal for jumping to any
 * trainer, Pokémon, location, move, type, item, or ability in the active game.
 */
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
  const [expandedCategories, setExpandedCategories] = useState<
    Set<SearchCategory>
  >(() => new Set());

  useBodyScrollLock(isOpen);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shouldScrollRef = useRef(false);

  // Reset search state and focus the input whenever the modal opens.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setQuery("");
    setActiveIndex(0);
    setExpandedCategories(new Set());
    shouldScrollRef.current = false;

    const frameId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [isOpen]);

  // Allow Escape to close the modal even if focus moved off the input.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown);
    };
  }, [isOpen, onClose]);

  const allGroups = useMemo(() => {
    if (!isOpen) {
      return [];
    }
    return searchOmnisearch(omnisearchIndex, query, {
      nextBossId,
      maxPerCategory: MAX_RESULTS_PER_CATEGORY,
    });
  }, [isOpen, omnisearchIndex, query, nextBossId]);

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

  // Keep the keyboard-highlighted row visible inside the scrollable results pane.
  useEffect(() => {
    if (!isOpen || safeActiveIndex < 0 || !shouldScrollRef.current) {
      return;
    }
    shouldScrollRef.current = false;
    const activeEl = itemRefs.current[safeActiveIndex];
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [isOpen, safeActiveIndex, visibleItems.length]);

  if (!isOpen) {
    return null;
  }

  const trimmedQuery = query.trim();

  const selectItem = (item: SearchResultItem): void => {
    onSelect(item.kind, item.slug, item.title);
    onClose();
  };

  const handleInputKeyDown = (
    event: KeyboardEvent<HTMLInputElement>
  ): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (visibleItems.length === 0) {
        return;
      }
      shouldScrollRef.current = true;
      setActiveIndex((prev) =>
        prev < 0 ? 0 : (prev + 1) % visibleItems.length
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (visibleItems.length === 0) {
        return;
      }
      shouldScrollRef.current = true;
      setActiveIndex((prev) =>
        prev <= 0 ? visibleItems.length - 1 : prev - 1
      );
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (safeActiveIndex >= 0 && safeActiveIndex < visibleItems.length) {
        selectItem(visibleItems[safeActiveIndex]);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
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

  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-stretch justify-center p-0 sm:items-start sm:pt-[10vh] sm:px-4"
      onMouseDown={handleBackdropMouseDown}
      role="dialog"
      aria-modal="true"
      aria-label={`Search ${gameName}`}
    >
      <div className="flex h-[100dvh] w-full flex-col bg-slate-100 sm:h-auto sm:max-w-2xl sm:gap-2.5 sm:bg-transparent">
        {/* Top search input bar */}
        <div className="bg-white px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 border-b border-slate-200/80 flex items-center gap-2.5 sm:rounded-xl sm:border sm:px-4 sm:py-3 sm:shadow-2xl">
          <Search
            className="h-5 w-5 shrink-0 text-slate-400"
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
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <span className="hidden shrink-0 text-xs font-medium text-slate-400 whitespace-nowrap sm:inline">
            {gameName}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg px-2.5 text-sm font-medium text-indigo-600 transition hover:bg-indigo-50 sm:hidden cursor-pointer"
          >
            Cancel
          </button>
        </div>

        {/* Results panel + footer */}
        <div className="flex flex-1 min-h-0 flex-col bg-white overflow-hidden sm:flex-none sm:rounded-xl sm:border sm:border-slate-200/80 sm:shadow-2xl">
          <div className="flex-1 overflow-y-auto overscroll-contain py-2 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-h-[65dvh] sm:pb-2">
            {visibleItems.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-slate-500">
                {trimmedQuery
                  ? `No matches for "${trimmedQuery}" in ${gameName}.`
                  : `No entries indexed for ${gameName}.`}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {visibleGroups.map((group) => (
                  <section key={group.category} aria-label={group.label}>
                    <div className="px-4 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                      {group.label}
                    </div>
                    <div className="flex flex-col">
                      {group.items.map((item, offset) => {
                        const flatIndex = group.startIndex + offset;
                        const isActive = flatIndex === safeActiveIndex;

                        return (
                          <button
                            key={`${item.kind}:${item.slug}`}
                            ref={(el) => {
                              itemRefs.current[flatIndex] = el;
                            }}
                            type="button"
                            onMouseEnter={() => {
                              shouldScrollRef.current = false;
                              setActiveIndex(flatIndex);
                            }}
                            onClick={() => selectItem(item)}
                            className={`w-full min-h-[44px] sm:min-h-0 px-4 py-2.5 sm:py-2 text-left flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 transition-colors cursor-pointer ${
                              isActive
                                ? "bg-indigo-50/90"
                                : "hover:bg-slate-50"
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
                    {group.hiddenCount > 0 ? (
                      <div className="px-4 pt-1 pb-1">
                        <button
                          type="button"
                          onClick={() => handleExpandCategory(group.category)}
                          className="min-h-[36px] sm:min-h-0 text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline cursor-pointer"
                        >
                          {formatShowMoreLabel(
                            group.category,
                            group.hiddenCount
                          )}
                        </button>
                      </div>
                    ) : null}
                  </section>
                ))}
              </div>
            )}
          </div>

          <div className="hidden sm:block border-t border-slate-100 bg-slate-50/90 px-4 py-2 text-xs text-slate-500">
            Enter opens the highlighted result in a new tab. Arrow keys move
            between results.
          </div>
        </div>
      </div>
    </div>
  );
}
