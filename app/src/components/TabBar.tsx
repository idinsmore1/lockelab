import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { useSettingsStore } from "../state/settingsStore";
import type { TabDescriptor } from "../types/run";
import { isPinnedTab, renderTabIcon } from "./tabIcons";

export interface TabBarProps {
  tabs: TabDescriptor[];
  activeTabId: string;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onOpenSearch: () => void;
  rightSlot?: ReactNode;
}

export function TabBar({ tabs, activeTabId, onActivate, onClose, onOpenSearch, rightSlot }: TabBarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [activeSpan, setActiveSpan] = useState<{ left: number; right: number } | null>(null);

  useEffect(() => {
    tabRefs.current[activeTabId]?.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [activeTabId, tabs.length]);

  useLayoutEffect(() => {
    const measure = () => {
      const container = containerRef.current;
      const activeEl = tabRefs.current[activeTabId];
      if (!container || !activeEl) {
        setActiveSpan(null);
        return;
      }
      const cRect = container.getBoundingClientRect();
      const navRect = navRef.current?.getBoundingClientRect();
      const tRect = activeEl.getBoundingClientRect();
      if (cRect.width === 0 || tRect.width === 0) {
        setActiveSpan(null);
        return;
      }
      const maxRight = navRect ? Math.min(cRect.width, navRect.right - cRect.left) : cRect.width;
      const left = Math.max(0, Math.min(maxRight, tRect.left - cRect.left));
      const right = Math.max(left, Math.min(maxRight, tRect.right - cRect.left));
      setActiveSpan((prev) => (prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.right - right) < 0.5 ? prev : { left, right }));
    };

    measure();
    const nav = navRef.current;
    const container = containerRef.current;
    nav?.addEventListener("scroll", measure, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && container) {
      ro = new ResizeObserver(measure);
      ro.observe(container);
    } else if (typeof window !== "undefined") {
      window.addEventListener("resize", measure);
    }
    return () => {
      nav?.removeEventListener("scroll", measure);
      ro?.disconnect();
      if (!ro && typeof window !== "undefined") {
        window.removeEventListener("resize", measure);
      }
    };
  }, [activeTabId, tabs, isCompact]);

  const closableTabs = tabs.filter((tab) => !isPinnedTab(tab.kind));

  return (
    <div ref={containerRef} className="ce-chrome-no-select relative z-0 hidden bg-[var(--ce-tabbar)] md:block">
      {activeSpan ? (
        <>
          <div
            aria-hidden="true"
            className="ce-tabbar-elevated pointer-events-none absolute top-0 bottom-0 left-0 border-b border-slate-300"
            style={{ width: `${Math.max(0, activeSpan.left + 1)}px`, clipPath: "inset(0 0 -24px 0)" }}
          />
          <div
            aria-hidden="true"
            className="ce-tabbar-elevated pointer-events-none absolute top-0 right-0 bottom-0 border-b border-slate-300"
            style={{ left: `${Math.max(0, activeSpan.right - 1)}px`, clipPath: "inset(0 0 -24px 0)" }}
          />
        </>
      ) : (
        <div aria-hidden="true" className="ce-tabbar-elevated pointer-events-none absolute inset-0 border-b border-slate-300" />
      )}
      <div className="relative z-10 flex items-end">
        <nav
          ref={navRef}
          aria-label="Workspace tabs"
          className={`flex min-w-0 flex-1 items-end gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain no-scrollbar ${
            rightSlot ? "pl-4 pr-2" : "px-4"
          } ${isCompact ? "pt-1" : "pt-1.5"}`}
        >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const canClose = !isPinnedTab(tab.kind);
          return (
            <div
              key={tab.id}
              ref={(el) => { tabRefs.current[tab.id] = el; }}
              className={`group flex shrink-0 items-center rounded-t-lg transition-colors ${
                isActive
                  ? "relative border border-b-0 border-slate-300 bg-[var(--ce-bg)] pb-px font-semibold text-slate-900"
                  : "mb-px text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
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
                title={
                  tab.kind === "run"
                    ? `Jump to ${tab.label} tab (E)`
                    : tab.kind === "bosses"
                      ? "Jump to Bosses tab (B)"
                      : tab.kind === "roster"
                        ? "Jump to Roster tab (R)"
                        : undefined
                }
                className={`flex items-center gap-1.5 text-xs whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isCompact ? "py-1" : "py-1.5"
                } ${canClose ? (isCompact ? "pl-2.5 pr-1" : "pl-3 pr-1.5") : isCompact ? "px-2.5" : "px-3.5"}`}
              >
                {renderTabIcon(tab.kind, undefined, tab.label)}
                <span>{tab.label}</span>
              </button>
              {canClose && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onClose(tab.id); }}
                  aria-label={`Close ${tab.label} tab`}
                  title="Close tab (X)"
                  className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded text-slate-400 transition hover:bg-slate-200/80 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="h-3 w-3" />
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
          className="mb-1 ml-0.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-300/70 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Plus className="h-4 w-4" />
        </button>

        {closableTabs.length > 1 && (
          <button
            type="button"
            onClick={() => closableTabs.forEach((t) => t.id !== activeTabId && onClose(t.id))}
            title="Close all other tabs"
            className="mb-1 ml-auto inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X className="h-3 w-3" />
            <span>Close other tabs</span>
          </button>
        )}
        </nav>

        {rightSlot && (
          <div
            className={`flex shrink-0 items-center border-l border-slate-300/60 pl-2.5 pr-4 ${
              isCompact ? "py-1" : "py-1.5"
            }`}
          >
            {rightSlot}
          </div>
        )}
      </div>
    </div>
  );
}
