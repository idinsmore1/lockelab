import { memo, type ReactElement } from "react";
import { Search, Sparkles, X } from "lucide-react";
import { OmnisearchResultsList } from "../components/OmnisearchResultsList";
import type { OmnisearchIndex } from "../data/search.ts";
import { useOmnisearchController } from "../hooks/useOmnisearchController";
import type { TabKind } from "../types/run.ts";

const DEFAULT_CATEGORY_LIMIT = 5;
const KEYBOARD_HINTS = [["↑↓", "navigate"], ["Enter", "open in this tab"], ["Esc", "clear / unfocus"]] as const;
const KBD_CLASS = "rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 font-mono text-[10px] text-slate-600 lab:rounded-[var(--ce-radius-tag)] lab:font-semibold lab:text-[var(--ce-text)]";

export interface NewTabViewProps {
  gameName: string;
  omnisearchIndex: OmnisearchIndex | null;
  nextBossId: string | null;
  autoFocus?: boolean;
  onSelect: (kind: TabKind, slug: string, label: string) => void;
}

export const NewTabView = memo(function NewTabView({ gameName, omnisearchIndex, nextBossId, autoFocus = true, onSelect }: NewTabViewProps): ReactElement {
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
    autoFocus,
    onSelect,
  });

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center pt-3 pb-6 sm:pt-14 sm:pb-12">
      <div className="mb-4 text-center sm:mb-6">
        <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-2xs lab:rounded-[var(--ce-radius-sheet)] lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 lab:text-[var(--ce-text)]">Open in this tab</h1>
        <p className="mt-1 text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">
          Search {gameName} for any Pokémon, trainer, route, move, type, item, or ability
        </p>
      </div>

      <div className="ce-sheet w-full overflow-hidden rounded-2xl ring-1 ring-slate-900/5 lab:rounded-[var(--ce-radius-sheet)] lab:ring-0">
        <div className="border-b border-slate-100 px-3 py-2.5 lab:border-[var(--ce-border)] sm:px-4 sm:py-3">
          <div className="ce-well flex items-center gap-2.5 px-3 py-2 transition focus-within:border-[var(--ce-accent)] focus-within:ring-2 focus-within:ring-[color-mix(in_srgb,var(--ce-accent)_22%,transparent)]">
            <Search className="h-5 w-5 shrink-0 text-indigo-500 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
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
              placeholder="Type a Pokémon, trainer, route, move, item…"
              aria-label={`Search ${gameName} to open in this tab`}
              className="w-full bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none lab:font-medium lab:text-[var(--ce-text)] lab:placeholder:text-[var(--ce-text-muted)]"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => resetQuery(true)}
                aria-label="Clear search"
                className="ce-btn-ghost min-h-[36px] min-w-[36px] shrink-0 p-1 sm:min-h-0 sm:min-w-0"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="max-h-[58dvh] overflow-y-auto overscroll-contain px-2 py-2 sm:max-h-[55vh]">
          <OmnisearchResultsList
            variant="page"
            gameName={gameName}
            baseId={baseId}
            listboxId={listboxId}
            getOptionId={getOptionId}
            visibleGroups={visibleGroups}
            visibleItems={visibleItems}
            safeActiveIndex={safeActiveIndex}
            itemRefs={itemRefs}
            emptyState={
              trimmedQuery ? (
                <>No matches for <span className="font-semibold text-slate-700 lab:text-[var(--ce-text)]">&ldquo;{trimmedQuery}&rdquo;</span> in {gameName}.</>
              ) : (
                `No entries indexed for ${gameName}.`
              )
            }
            onHoverItem={setHoveredIndex}
            onSelectItem={selectItem}
            onExpandCategory={expandCategory}
          />
        </div>

        <div className="ce-well hidden flex-wrap items-center justify-between gap-2 rounded-none border-0 border-t px-4 py-2 text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)] sm:flex">
          <div className="flex items-center gap-3">
            {KEYBOARD_HINTS.map(([key, label]) => <span key={key}><kbd className={KBD_CLASS}>{key}</kbd> {label}</span>)}
          </div>
          <span>Press <kbd className={KBD_CLASS}>X</kbd> to close tab</span>
        </div>
      </div>
    </div>
  );
});
