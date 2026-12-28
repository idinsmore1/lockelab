import type { ReactElement, ReactNode } from "react";
import type { SearchCategory, SearchResultItem } from "../data/search.ts";
import { formatShowMoreLabel, type VisibleGroup } from "../hooks/useOmnisearchResults";

export interface OmnisearchResultsListProps {
  variant: "modal" | "page";
  gameName: string;
  baseId: string;
  listboxId: string;
  getOptionId: (index: number) => string;
  visibleGroups: VisibleGroup[];
  visibleItems: SearchResultItem[];
  safeActiveIndex: number;
  itemRefs: { current: Array<HTMLButtonElement | null> };
  emptyState: ReactNode;
  onHoverItem: (index: number) => void;
  onSelectItem: (item: SearchResultItem) => void;
  onExpandCategory: (category: SearchCategory) => void;
}

const VARIANT_CLASSES = {
  modal: {
    listbox: "flex flex-col gap-2",
    heading: "px-4 pt-2 pb-1 text-xs font-semibold uppercase tracking-wider text-slate-400 lab:text-[11px] lab:text-ce-text-muted",
    items: "flex flex-col",
    option:
      "w-full min-h-[44px] sm:min-h-0 px-4 py-2.5 sm:py-2 text-left flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 transition-colors cursor-pointer",
    title: "font-semibold text-sm text-slate-900 lab:text-ce-text truncate",
    subtitle: "text-xs text-slate-500 lab:text-ce-text-muted truncate sm:shrink-0 sm:max-w-[50%] sm:text-right",
    showMoreWrapper: "px-4 pt-1 pb-1",
    showMoreButton:
      "min-h-[36px] sm:min-h-0 text-xs font-medium text-indigo-600 hover:text-indigo-700 lab:font-semibold lab:text-ce-accent-text lab:hover:underline cursor-pointer",
  },
  page: {
    listbox: "space-y-3",
    heading: "px-3 py-1 text-[11px] font-semibold tracking-wider text-slate-400 lab:text-ce-text-muted uppercase",
    items: "space-y-0.5",
    option:
      "flex min-h-[44px] w-full cursor-pointer flex-col gap-0.5 rounded-xl px-3 py-2.5 text-left transition-colors sm:min-h-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:py-2 lab:rounded-lg",
    title: "truncate text-sm font-semibold text-slate-900 lab:text-ce-text",
    subtitle: "truncate text-xs text-slate-500 lab:text-ce-text-muted sm:max-w-[50%] sm:shrink-0 sm:text-right",
    showMoreWrapper: "",
    showMoreButton:
      "mt-1 w-full cursor-pointer rounded-lg px-3 py-1.5 text-left text-xs font-medium text-indigo-600 transition hover:bg-indigo-50/70 lab:font-semibold lab:text-ce-accent-text lab:hover:bg-ce-accent-soft",
  },
} as const;

export function OmnisearchResultsList({
  variant,
  gameName,
  baseId,
  listboxId,
  getOptionId,
  visibleGroups,
  visibleItems,
  safeActiveIndex,
  itemRefs,
  emptyState,
  onHoverItem,
  onSelectItem,
  onExpandCategory,
}: OmnisearchResultsListProps): ReactElement {
  const cls = VARIANT_CLASSES[variant];
  const ariaLabel = `Search results in ${gameName}`;

  if (visibleItems.length === 0) {
    return (
      <div id={listboxId} role="listbox" aria-label={ariaLabel} className="px-4 py-10 text-center text-sm text-slate-500 lab:text-ce-text-muted">
        {emptyState}
      </div>
    );
  }

  return (
    <div id={listboxId} role="listbox" aria-label={ariaLabel} className={cls.listbox}>
      {visibleGroups.map((group) => {
        const groupHeadingId = `${baseId}-group-${group.category}`;
        const showMoreButton = (
          <button
            type="button"
            onClick={() => onExpandCategory(group.category)}
            className={cls.showMoreButton}
          >
            {formatShowMoreLabel(group.category, group.hiddenCount)}
          </button>
        );
        return (
          <div key={group.category} role="group" aria-labelledby={groupHeadingId}>
            <div id={groupHeadingId} role="presentation" className={cls.heading}>
              {group.label}
            </div>
            <div className={cls.items}>
              {group.items.map((item, offset) => {
                const flatIndex = group.startIndex + offset;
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
                    onMouseEnter={() => onHoverItem(flatIndex)}
                    onClick={() => onSelectItem(item)}
                    className={`${cls.option} ${isActive ? "bg-indigo-50/90 lab:bg-ce-accent-soft" : "hover:bg-slate-50 lab:hover:bg-ce-well"}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={cls.title}>{item.title}</span>
                      {item.badge && (
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 lab:border lab:border-ce-border lab:bg-ce-well lab:text-ce-text-muted">
                          {item.badge}
                        </span>
                      )}
                    </span>
                    {item.subtitle && <span className={cls.subtitle}>{item.subtitle}</span>}
                  </button>
                );
              })}
            </div>
            {group.hiddenCount > 0 &&
              (cls.showMoreWrapper ? (
                <div className={cls.showMoreWrapper}>{showMoreButton}</div>
              ) : (
                showMoreButton
              ))}
          </div>
        );
      })}
    </div>
  );
}
