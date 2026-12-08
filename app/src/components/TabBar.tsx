import { useEffect, useRef, type ReactElement } from "react";
import { Backpack, Boxes, Compass, LayoutDashboard, MapPin, Plus, Search, Swords, Tag, Trophy, User, X, type LucideIcon } from "lucide-react";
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
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h6" />
      <path d="M15 12h6" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

const TAB_ICONS: Partial<Record<TabKind, LucideIcon>> = {
  run: LayoutDashboard,
  roster: Boxes,
  new: Search,
  location: MapPin,
  trainer: User,
  move: Swords,
  type: Tag,
  item: Backpack,
  ability: Compass,
};

function renderTabIcon(kind: TabKind): ReactElement {
  if (kind === "hallOfFame") return <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" />;
  if (kind === "pokemon") return <PokeBallIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />;
  const Icon = TAB_ICONS[kind] ?? Search;
  return <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" />;
}

const isPinnedTab = (kind: TabKind): boolean => kind === "run" || kind === "roster" || kind === "hallOfFame";

export function TabBar({ tabs, activeTabId, onActivate, onClose, onOpenSearch }: TabBarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    tabRefs.current[activeTabId]?.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [activeTabId, tabs.length]);

  const closableTabs = tabs.filter((tab) => !isPinnedTab(tab.kind));
  const hasMobileVisibleTabs = tabs.some((tab) => tab.kind !== "run" && tab.kind !== "roster");

  return (
    <nav
      aria-label="Workspace tabs"
      className={`flex items-center gap-1 overflow-x-auto overscroll-x-contain no-scrollbar border-b border-slate-200 bg-[var(--ce-tabbar)] px-3 sm:px-4 ${
        hasMobileVisibleTabs ? (isCompact ? "pt-1" : "pt-1.5") : isCompact ? "py-1 md:pt-1 md:pb-0" : "py-1 md:pt-1.5 md:pb-0"
      }`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const canClose = !isPinnedTab(tab.kind);
        return (
          <div
            key={tab.id}
            ref={(el) => { tabRefs.current[tab.id] = el; }}
            className={`group ${hasMobileVisibleTabs ? "flex" : "hidden md:flex"} shrink-0 items-center rounded-t-lg transition-colors ${
              isActive ? "border border-b-0 border-slate-200 bg-white font-semibold text-slate-900 shadow-xs" : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
            }`}
            onMouseDown={(e) => {
              if (canClose && e.button === 1) {
                e.preventDefault();
                onClose(tab.id);
              }
            }}
          >
            <button
              type="button"
              onClick={() => onActivate(tab.id)}
              aria-current={isActive ? "page" : undefined}
              title={tab.kind === "run" ? "Jump to Run tab (R)" : tab.kind === "roster" ? "Jump to Roster tab (B)" : undefined}
              className={`flex items-center gap-1.5 text-xs whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isCompact ? "py-1.5 sm:py-1" : "py-2.5 sm:py-1.5"
              } ${canClose ? (isCompact ? "pl-2.5 pr-1" : "pl-3 pr-1 sm:pr-1.5") : isCompact ? "px-2.5" : "px-3.5"}`}
            >
              {renderTabIcon(tab.kind)}
              <span className="max-w-[140px] truncate sm:max-w-none">{tab.label}</span>
            </button>
            {canClose && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onClose(tab.id); }}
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
          hasMobileVisibleTabs ? "mb-0.5 ml-0.5 h-8 w-8 sm:h-7 sm:w-7" : "h-7 gap-1 px-2 text-xs font-medium md:mb-0.5 md:ml-0.5 md:w-7 md:px-0"
        }`}
      >
        <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        {!hasMobileVisibleTabs && <span className="md:hidden">New tab</span>}
      </button>

      {closableTabs.length > 1 && (
        <button
          type="button"
          onClick={() => closableTabs.forEach((t) => t.id !== activeTabId && onClose(t.id))}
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
