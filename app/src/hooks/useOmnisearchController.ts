import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { OmnisearchIndex, SearchCategory, SearchResultItem } from "../data/search.ts";
import type { TabKind } from "../types/run.ts";
import { useOmnisearchResults, type VisibleGroup } from "./useOmnisearchResults";

export interface UseOmnisearchControllerOptions {
  omnisearchIndex: OmnisearchIndex | null;
  nextBossId: string | null;
  categoryLimit: number;
  enabled?: boolean;
  autoFocus?: boolean;
  scrollOnInputChange?: boolean;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
  onEscapeEmpty?: () => void;
  onEscape?: () => void;
}

export type OmnisearchScope = "all" | SearchCategory;

export interface OmnisearchController {
  query: string;
  trimmedQuery: string;
  scope: OmnisearchScope;
  safeActiveIndex: number;
  visibleGroups: VisibleGroup[];
  visibleItems: SearchResultItem[];
  baseId: string;
  listboxId: string;
  getOptionId: (index: number) => string;
  inputRef: RefObject<HTMLInputElement | null>;
  itemRefs: RefObject<Array<HTMLButtonElement | null>>;
  shouldScrollRef: RefObject<boolean>;
  handleQueryChange: (nextQuery: string) => void;
  handleScopeChange: (nextScope: OmnisearchScope) => void;
  resetQuery: (focusInput?: boolean) => void;
  expandCategory: (category: SearchCategory) => void;
  setHoveredIndex: (index: number) => void;
  selectItem: (item: SearchResultItem) => void;
  handleInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export function useOmnisearchController({
  omnisearchIndex,
  nextBossId,
  categoryLimit,
  enabled = true,
  autoFocus = true,
  scrollOnInputChange = false,
  onSelect,
  onEscapeEmpty,
  onEscape,
}: UseOmnisearchControllerOptions): OmnisearchController {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<OmnisearchScope>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [expandedCategories, setExpandedCategories] = useState<Set<SearchCategory>>(() => new Set());

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const getOptionId = useCallback((index: number): string => `${baseId}-option-${index}`, [baseId]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shouldScrollRef = useRef(false);

  const deferredQuery = useDeferredValue(query);
  const { visibleGroups, visibleItems } = useOmnisearchResults(omnisearchIndex, deferredQuery, {
    nextBossId,
    categoryLimit,
    expandedCategories,
    category: scope === "all" ? null : scope,
    enabled,
  });

  const safeActiveIndex =
    visibleItems.length > 0 ? Math.min(Math.max(activeIndex, 0), visibleItems.length - 1) : -1;

  useEffect(() => {
    if (!enabled || !autoFocus) return;
    const frameId = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frameId);
  }, [enabled, autoFocus]);

  useEffect(() => {
    if (!enabled || safeActiveIndex < 0 || !shouldScrollRef.current) return;
    shouldScrollRef.current = false;
    itemRefs.current[safeActiveIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [enabled, safeActiveIndex, visibleItems.length]);

  const clearExpanded = useCallback(() => {
    setExpandedCategories((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const handleQueryChange = useCallback(
    (nextQuery: string): void => {
      setQuery(nextQuery);
      setActiveIndex(0);
      clearExpanded();
      if (scrollOnInputChange) shouldScrollRef.current = true;
    },
    [clearExpanded, scrollOnInputChange],
  );

  const handleScopeChange = useCallback(
    (nextScope: OmnisearchScope): void => {
      setScope(nextScope);
      setActiveIndex(0);
      clearExpanded();
      if (scrollOnInputChange) shouldScrollRef.current = true;
      inputRef.current?.focus();
    },
    [clearExpanded, scrollOnInputChange],
  );

  const resetQuery = useCallback(
    (focusInput = false): void => {
      setQuery("");
      setScope("all");
      setActiveIndex(0);
      clearExpanded();
      shouldScrollRef.current = false;
      if (focusInput) inputRef.current?.focus();
    },
    [clearExpanded],
  );

  const expandCategory = useCallback((category: SearchCategory): void => {
    setExpandedCategories((prev) => new Set(prev).add(category));
    inputRef.current?.focus();
  }, []);

  const setHoveredIndex = useCallback((index: number): void => {
    shouldScrollRef.current = false;
    setActiveIndex(index);
  }, []);

  const selectItem = useCallback(
    (item: SearchResultItem): void => {
      onSelect(item.kind, item.slug, item.title);
    },
    [onSelect],
  );

  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>): void => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (visibleItems.length === 0) return;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        shouldScrollRef.current = true;
        setActiveIndex((prev) => (prev < 0 ? 0 : (prev + delta + visibleItems.length) % visibleItems.length));
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (safeActiveIndex >= 0 && safeActiveIndex < visibleItems.length) {
          selectItem(visibleItems[safeActiveIndex]);
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (onEscape) {
          onEscape();
        } else if (query.trim()) {
          resetQuery();
        } else if (onEscapeEmpty) {
          onEscapeEmpty();
        } else {
          inputRef.current?.blur();
        }
      }
    },
    [visibleItems, safeActiveIndex, selectItem, onEscape, onEscapeEmpty, query, resetQuery],
  );

  return {
    query,
    trimmedQuery: query.trim(),
    scope,
    safeActiveIndex,
    visibleGroups,
    visibleItems,
    baseId,
    listboxId,
    getOptionId,
    inputRef,
    itemRefs,
    shouldScrollRef,
    handleQueryChange,
    handleScopeChange,
    resetQuery,
    expandCategory,
    setHoveredIndex,
    selectItem,
    handleInputKeyDown,
  };
}
