import { useEffect, useRef, type ReactElement } from "react";
import {
  Backpack,
  Boxes,
  Compass,
  LayoutDashboard,
  MapPin,
  Plus,
  Search,
  Swords,
  Tag,
  Trophy,
  User,
  X,
} from "lucide-react";
import { useSettingsStore } from "../state/settingsStore";
import type { TabDescriptor, TabKind } from "../types/run";

export interface TabBarProps {
  tabs: TabDescriptor[];
  activeTabId: string;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onOpenSearch: () => void;
}

function PokeBallIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h6" />
      <path d="M15 12h6" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function renderTabIcon(kind: TabKind): ReactElement {
  const iconClass = "h-3.5 w-3.5 shrink-0 opacity-70";
  switch (kind) {
    case "run":
      return <LayoutDashboard className={iconClass} />;
    case "roster":
      return <Boxes className={iconClass} />;
    case "hallOfFame":
      return <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" />;
    case "new":
      return <Search className={iconClass} />;
    case "pokemon":
      return <PokeBallIcon className={iconClass} />;
    case "location":
      return <MapPin className={iconClass} />;
    case "trainer":
      return <User className={iconClass} />;
    case "move":
      return <Swords className={iconClass} />;
    case "type":
      return <Tag className={iconClass} />;
    case "item":
      return <Backpack className={iconClass} />;
    case "ability":
      return <Compass className={iconClass} />;
  }
}

/**
 * Multi-tab workspace bar with pinned Run tab, entity detail tabs, and Omnisearch trigger.
 */
export function TabBar({
  tabs,
  activeTabId,
  onActivate,
  onClose,
  onOpenSearch,
}: TabBarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const activeEl = tabRefs.current[activeTabId];
    activeEl?.scrollIntoView?.({
      inline: "nearest",
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeTabId, tabs.length]);

  const isPinnedTab = (kind: TabKind): boolean =>
    kind === "run" || kind === "roster" || kind === "hallOfFame";

  const closableTabs = tabs.filter((tab) => !isPinnedTab(tab.kind));
  const hasMobileVisibleTabs = tabs.some(
    (tab) => tab.kind !== "run" && tab.kind !== "roster",
  );

  const handleCloseOtherTabs = (): void => {
    for (const tab of closableTabs) {
      if (tab.id !== activeTabId) {
        onClose(tab.id);
      }
    }
  };

  return (
    <nav
      aria-label="Workspace tabs"
      className={`flex items-center gap-1 overflow-x-auto overscroll-x-contain no-scrollbar border-b border-slate-200 bg-[var(--ce-tabbar)] px-3 sm:px-4 ${
        hasMobileVisibleTabs
          ? isCompact
            ? "pt-1"
            : "pt-1.5"
          : isCompact
            ? "py-1 md:pt-1 md:pb-0"
            : "py-1 md:pt-1.5 md:pb-0"
      }`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const canClose = !isPinnedTab(tab.kind);

        return (
          <div
            key={tab.id}
            ref={(el) => {
              tabRefs.current[tab.id] = el;
            }}
            className={`group ${hasMobileVisibleTabs ? "flex" : "hidden md:flex"} shrink-0 items-center transition-colors ${
              isActive
                ? "rounded-t-lg border border-b-0 border-slate-200 bg-white font-semibold text-slate-900 shadow-xs"
                : "rounded-t-lg text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
            }`}
            onMouseDown={(event) => {
              if (canClose && event.button === 1) {
                event.preventDefault();
                onClose(tab.id);
              }
            }}
          >
            <button
              type="button"
              onClick={() => onActivate(tab.id)}
              aria-current={isActive ? "page" : undefined}
              title={
                tab.kind === "run"
                  ? "Jump to Run tab (R)"
                  : tab.kind === "roster"
                    ? "Jump to Roster tab (B)"
                    : undefined
              }
              className={`flex items-center gap-1.5 text-xs whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isCompact ? "py-1.5 sm:py-1" : "py-2.5 sm:py-1.5"
              } ${
                canClose
                  ? isCompact
                    ? "pl-2.5 pr-1"
                    : "pl-3 pr-1 sm:pr-1.5"
                  : isCompact
                    ? "px-2.5"
                    : "px-3.5"
              }`}
            >
              {renderTabIcon(tab.kind)}
              <span className="max-w-[140px] truncate sm:max-w-none">{tab.label}</span>
            </button>

            {canClose && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
                aria-label={`Close ${tab.label} tab`}
                title="Close tab (X)"
                className="mr-1 inline-flex h-8 w-8 items-center justify-center rounded text-slate-400 transition hover:bg-slate-200/80 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:mr-1.5 sm:h-4 sm:w-4"
              >
                <X className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
              </button>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Open a new tab"
        title="New tab (N)"
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-300/70 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
          hasMobileVisibleTabs
            ? "mb-0.5 ml-0.5 h-8 w-8 sm:h-7 sm:w-7"
            : "h-7 gap-1 px-2 text-xs font-medium md:mb-0.5 md:ml-0.5 md:w-7 md:px-0"
        }`}
      >
        <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        {!hasMobileVisibleTabs && <span className="md:hidden">New tab</span>}
      </button>

      {closableTabs.length > 1 && (
        <button
          type="button"
          onClick={handleCloseOtherTabs}
          title="Close all other tabs"
          className="mb-0.5 ml-auto inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <X className="h-3 w-3" />
          <span>Close other tabs</span>
        </button>
      )}
    </nav>
  );
}
