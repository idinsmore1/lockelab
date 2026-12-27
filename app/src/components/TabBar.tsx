import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { prefersReducedMotion } from "../hooks/swipeMath";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { usePrototype } from "../prototype/prototypeContext";
import { useIsCompact } from "../state/settingsStore";
import type { TabDescriptor } from "../types/run";
import { isPinnedTab, renderTabIcon } from "./tabIcons";

export interface TabBarProps {
  tabs: TabDescriptor[];
  activeTabId: string;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onCloseClosableTabs?: (keepTabId?: string) => void;
  onOpenSearch: () => void;
  rightSlot?: ReactNode;
}

export const TabBar = memo(function TabBar({ tabs, activeTabId, onActivate, onClose, onCloseClosableTabs, onOpenSearch, rightSlot }: TabBarProps): ReactElement {
  const isCompact = useIsCompact();
  const { shellVariant: variant, isLab } = usePrototype();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [activeSpan, setActiveSpan] = useState<{ left: number; right: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const closableTabs = tabs.filter((tab) => !isPinnedTab(tab.kind));
  const activeIsClosable = closableTabs.some((tab) => tab.id === activeTabId);

  const closeMenu = useCallback(() => setMenuOpen(false), []);
  usePopoverDismiss(menuOpen, menuWrapRef, closeMenu, menuTriggerRef);

  useEffect(() => {
    if (closableTabs.length === 0 && menuOpen) setMenuOpen(false);
  }, [closableTabs.length, menuOpen]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || container.offsetParent === null) return;
    tabRefs.current[activeTabId]?.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [activeTabId, tabs.length]);

  useLayoutEffect(() => {
    const measure = () => {
      const container = containerRef.current;
      const activeEl = tabRefs.current[activeTabId];
      if (!container || container.offsetParent === null || !activeEl) {
        setActiveSpan((prev) => (prev === null ? prev : null));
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

  const handleCloseAll = () => {
    setMenuOpen(false);
    if (onCloseClosableTabs) onCloseClosableTabs();
    else closableTabs.forEach((t) => onClose(t.id));
  };

  const handleCloseOthers = () => {
    setMenuOpen(false);
    if (onCloseClosableTabs) onCloseClosableTabs(activeIsClosable ? activeTabId : undefined);
    else closableTabs.forEach((t) => { if (t.id !== activeTabId) onClose(t.id); });
  };

  // THROWAWAY PROTOTYPE: Structurally distinct Lab TabBar variants (A: Index Folder, B: Top-Accent Bookmark, C: Recessed Pill-Well)
  if (isLab) {
    const isFolder = variant === "A";
    const isBookmark = variant === "B";
    const isWell = variant === "C";

    return (
      <div
        ref={containerRef}
        className={`ce-chrome-no-select relative z-0 hidden bg-[var(--ce-tabbar)] md:block ${
          isWell ? "border-b border-[var(--ce-border)]" : ""
        }`}
      >
        {isFolder && (
          activeSpan ? (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-0 border-b border-[var(--ce-border)]"
                style={{ width: `${Math.max(0, activeSpan.left + 1)}px` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 right-0 bottom-0 border-b border-[var(--ce-border)]"
                style={{ left: `${Math.max(0, activeSpan.right - 1)}px` }}
              />
            </>
          ) : (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 border-b border-[var(--ce-border)]" />
          )
        )}
        {isBookmark && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 border-b border-[var(--ce-border)]" />
        )}

        <div className="relative z-10 flex items-end">
          <nav
            ref={navRef}
            aria-label="Workspace tabs"
            className={`flex min-w-0 flex-1 items-end overflow-x-auto overflow-y-hidden overscroll-x-contain no-scrollbar ${
              rightSlot || closableTabs.length > 0 ? "pl-4 pr-2" : "px-4"
            } ${
              isWell
                ? isCompact ? "gap-1.5 py-1.5" : "gap-1.5 py-2"
                : isCompact ? "gap-1 pt-1" : "gap-1 pt-1.5"
            }`}
          >
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const canClose = !isPinnedTab(tab.kind);

              let tabShellCls = "";
              if (isFolder) {
                tabShellCls = isActive
                  ? "relative rounded-t-[10px] border border-b-0 border-[var(--ce-border)] bg-[var(--ce-bg)] pb-px font-bold text-[var(--ce-text)] shadow-[inset_0_2px_0_var(--ce-accent)]"
                  : "mb-px rounded-t-[8px] text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]";
              } else if (isBookmark) {
                tabShellCls = isActive
                  ? "relative rounded-t-[6px] bg-[var(--ce-surface)] font-bold text-[var(--ce-text)] shadow-[inset_0_2.5px_0_var(--ce-accent)] border-x border-t border-[var(--ce-border)] -mb-px pb-px"
                  : "rounded-t-[6px] text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]";
              } else {
                // Variant C · Recessed Well elevated rectangular cards
                tabShellCls = isActive
                  ? "rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] font-bold text-[var(--ce-text)] shadow-xs"
                  : "rounded-md border border-transparent text-[var(--ce-text-muted)] hover:border-[var(--ce-border)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]";
              }

              return (
                <div
                  key={tab.id}
                  ref={(el) => { tabRefs.current[tab.id] = el; }}
                  className={`group flex shrink-0 items-center transition-colors ${tabShellCls}`}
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
                    className={`flex cursor-pointer items-center gap-1.5 text-xs whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                      isCompact ? "py-1" : "py-1.5"
                    } ${canClose ? (isCompact ? "pl-2.5 pr-1" : "pl-3 pr-1.5") : isCompact ? "px-2.5" : "px-3.5"}`}
                  >
                    {isWell && isActive && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ce-accent)]" aria-hidden="true" />
                    )}
                    {renderTabIcon(tab.kind, undefined, tab.label)}
                    <span>{tab.label}</span>
                  </button>
                  {canClose && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onClose(tab.id); }}
                      aria-label={`Close ${tab.label} tab`}
                      title="Close tab (X)"
                      className="mr-1.5 inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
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
              className={`${isWell ? "" : "mb-1"} ml-0.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--ce-text-muted)] transition hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]`}
            >
              <Plus className="h-4 w-4" />
            </button>
          </nav>

          {closableTabs.length > 0 && (
            <div
              ref={menuWrapRef}
              className={`relative flex shrink-0 items-center border-l border-[var(--ce-border)] px-2 ${
                isCompact ? "py-1" : "py-1.5"
              }`}
            >
              <button
                ref={menuTriggerRef}
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={`Clear tabs (${closableTabs.length} open)`}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-semibold transition whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] ${
                  menuOpen
                    ? "bg-[var(--ce-well)] text-[var(--ce-text)]"
                    : "text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)] hover:text-[var(--ce-text)]"
                }`}
              >
                <span>Clear</span>
                <span className="inline-flex min-w-[18px] items-center justify-center rounded bg-[var(--ce-accent-soft)] px-1 py-0.5 text-[10px] leading-none font-bold text-[var(--ce-accent-text)] tabular-nums">
                  {closableTabs.length}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 opacity-70 transition-transform ${menuOpen ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Clear tabs"
                  className="lab-floating absolute top-full right-2 z-50 mt-1 w-48 rounded-xl border border-[var(--ce-border)] p-1"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleCloseAll}
                    className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-rose-500 transition hover:bg-rose-500/10"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Close all tabs</span>
                    </span>
                    <span className="text-[11px] font-medium tabular-nums opacity-80">{closableTabs.length}</span>
                  </button>
                  {activeIsClosable && closableTabs.length > 1 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleCloseOthers}
                      className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[var(--ce-text)] transition hover:bg-[var(--ce-well)]"
                    >
                      <span>Close other tabs</span>
                      <span className="text-[11px] tabular-nums text-[var(--ce-text-muted)]">{closableTabs.length - 1}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {rightSlot && (
            <div
              className={`flex shrink-0 items-center border-l border-[var(--ce-border)] pl-2.5 pr-4 ${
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
            rightSlot || closableTabs.length > 0 ? "pl-4 pr-2" : "px-4"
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
        </nav>

        {closableTabs.length > 0 && (
          <div
            ref={menuWrapRef}
            className={`relative flex shrink-0 items-center border-l border-slate-300/60 px-2 ${
              isCompact ? "py-1" : "py-1.5"
            }`}
          >
            <button
              ref={menuTriggerRef}
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Clear tabs (${closableTabs.length} open)`}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                menuOpen
                  ? "bg-slate-200/90 text-slate-900"
                  : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              }`}
            >
              <span>Clear</span>
              <span className="inline-flex min-w-[18px] items-center justify-center rounded bg-slate-300/70 px-1 py-0.5 text-[10px] leading-none font-bold text-slate-700 tabular-nums">
                {closableTabs.length}
              </span>
              <ChevronDown className={`h-3.5 w-3.5 opacity-70 transition-transform ${menuOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label="Clear tabs"
                className="absolute top-full right-2 z-50 mt-1 w-48 rounded-xl border border-slate-200 bg-white p-1 shadow-lg ring-1 ring-slate-900/5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCloseAll}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-rose-600 transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Close all tabs</span>
                  </span>
                  <span className="text-[11px] font-medium tabular-nums opacity-80">{closableTabs.length}</span>
                </button>
                {activeIsClosable && closableTabs.length > 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleCloseOthers}
                    className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <span>Close other tabs</span>
                    <span className="text-[11px] tabular-nums text-slate-500">{closableTabs.length - 1}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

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
});
