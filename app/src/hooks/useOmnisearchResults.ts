import { useMemo } from "react";
import { searchOmnisearch } from "../data/search.ts";
import type { OmnisearchIndex, SearchCategory, SearchResultItem } from "../data/search.ts";

const MAX_RESULTS_PER_CATEGORY = 200;

const CATEGORY_NOUNS: Record<SearchCategory, readonly [string, string]> = {
  trainer: ["trainer", "trainers"],
  pokemon: ["Pokémon", "Pokémon"],
  location: ["location", "locations"],
  move: ["move", "moves"],
  type: ["type", "types"],
  item: ["item", "items"],
  ability: ["ability", "abilities"],
};

export interface VisibleGroup {
  category: SearchCategory;
  label: string;
  items: SearchResultItem[];
  hiddenCount: number;
  startIndex: number;
}

export function formatShowMoreLabel(category: SearchCategory, count: number): string {
  const [singular, plural] = CATEGORY_NOUNS[category];
  return `Show ${count} more ${count === 1 ? singular : plural}`;
}

export interface OmnisearchResultsOptions {
  nextBossId: string | null;
  categoryLimit: number;
  expandedCategories: ReadonlySet<SearchCategory>;
  category?: SearchCategory | null;
  enabled?: boolean;
}

export function useOmnisearchResults(
  index: OmnisearchIndex | null,
  query: string,
  { nextBossId, categoryLimit, expandedCategories, category = null, enabled = true }: OmnisearchResultsOptions,
): { visibleGroups: VisibleGroup[]; visibleItems: SearchResultItem[] } {
  const allGroups = useMemo(
    () =>
      !enabled || !index
        ? []
        : searchOmnisearch(index, query, { nextBossId, maxPerCategory: MAX_RESULTS_PER_CATEGORY, category }),
    [enabled, index, query, nextBossId, category],
  );

  return useMemo(() => {
    const visibleGroups: VisibleGroup[] = [];
    const visibleItems: SearchResultItem[] = [];
    for (const group of allGroups) {
      const sliced = expandedCategories.has(group.category)
        ? group.items
        : group.items.slice(0, categoryLimit);
      visibleGroups.push({
        category: group.category,
        label: group.label,
        items: sliced,
        hiddenCount: group.items.length - sliced.length,
        startIndex: visibleItems.length,
      });
      visibleItems.push(...sliced);
    }
    return { visibleGroups, visibleItems };
  }, [allGroups, expandedCategories, categoryLimit]);
}
