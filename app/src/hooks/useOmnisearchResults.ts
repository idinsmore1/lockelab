import { useMemo } from "react";
import { searchOmnisearch } from "../data/search.ts";
import type {
  OmnisearchIndex,
  SearchCategory,
  SearchResultItem,
} from "../data/search.ts";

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

export interface VisibleGroup {
  category: SearchCategory;
  label: string;
  items: SearchResultItem[];
  hiddenCount: number;
  /** Index of this group's first item within the flat `visibleItems` list. */
  startIndex: number;
}

export function formatShowMoreLabel(category: SearchCategory, count: number): string {
  const noun =
    count === 1 ? CATEGORY_SINGULAR[category] : CATEGORY_PLURAL[category];
  return `Show ${count} more ${noun}`;
}

export interface OmnisearchResultsOptions {
  nextBossId: string | null;
  /** How many results a collapsed category shows. */
  categoryLimit: number;
  expandedCategories: ReadonlySet<SearchCategory>;
  /** When false the search is skipped and the result is empty. */
  enabled?: boolean;
}

/**
 * Runs the omnisearch and slices each category down to what is visible, shared
 * by the search modal and the New Tab page.
 */
export function useOmnisearchResults(
  index: OmnisearchIndex,
  query: string,
  { nextBossId, categoryLimit, expandedCategories, enabled = true }: OmnisearchResultsOptions,
): { visibleGroups: VisibleGroup[]; visibleItems: SearchResultItem[] } {
  const allGroups = useMemo(() => {
    if (!enabled) {
      return [];
    }
    return searchOmnisearch(index, query, {
      nextBossId,
      maxPerCategory: MAX_RESULTS_PER_CATEGORY,
    });
  }, [enabled, index, query, nextBossId]);

  return useMemo(() => {
    const groups: VisibleGroup[] = [];
    const items: SearchResultItem[] = [];

    for (const group of allGroups) {
      const sliced = expandedCategories.has(group.category)
        ? group.items
        : group.items.slice(0, categoryLimit);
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
  }, [allGroups, expandedCategories, categoryLimit]);
}
