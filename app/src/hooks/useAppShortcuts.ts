import { useEffect, useRef } from "react";
import type { WalkthroughShortcutAction } from "../components/KeyboardShortcutsModal";
import type { WorkspaceMode } from "../components/TopBar";
import { HALL_OF_FAME_TAB, ROSTER_TAB, RUN_TAB, type TabDescriptor, type TabKind } from "../types/run";

export interface UseAppShortcutsOptions {
  tabs: TabDescriptor[];
  activeTabId: string;
  workspaceMode: WorkspaceMode;
  anyOverlayOpen: boolean;
  isSearchOpen: boolean;
  isWalkthroughOpen: boolean;
  walkthroughStepAction: WalkthroughShortcutAction | null;
  onSetWorkspaceMode: (mode: WorkspaceMode | ((prev: WorkspaceMode) => WorkspaceMode)) => void;
  onActivateTab: (tabId: string) => void;
  onOpenTab: (kind: TabKind, slug: string, label: string, options?: { newTab?: boolean }) => void;
  onCloseTab: (tabId: string) => void;
  onToggleSearch: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onNotifyWalkthrough: (action: WalkthroughShortcutAction) => void;
}

/**
 * Registers global workspace keyboard shortcuts (mode toggle, Omnisearch,
 * settings, tab switching/closing, and walkthrough triggers).
 */
export function useAppShortcuts({
  tabs,
  activeTabId,
  workspaceMode,
  anyOverlayOpen,
  isSearchOpen,
  isWalkthroughOpen,
  walkthroughStepAction,
  onSetWorkspaceMode,
  onActivateTab,
  onOpenTab,
  onCloseTab,
  onToggleSearch,
  onOpenSearch,
  onOpenSettings,
  onOpenShortcuts,
  onNotifyWalkthrough,
}: UseAppShortcutsOptions): void {
  const lastActiveTabIdRef = useRef<string>(activeTabId);
  const previousTabIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastActiveTabIdRef.current !== activeTabId) {
      previousTabIdRef.current = lastActiveTabIdRef.current;
      lastActiveTabIdRef.current = activeTabId;
    }
  }, [activeTabId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const keyLower = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && keyLower === "k") {
        if (event.defaultPrevented || (anyOverlayOpen && !isSearchOpen)) return;
        event.preventDefault();
        onToggleSearch();
        return;
      }

      if (event.defaultPrevented || anyOverlayOpen) return;

      if ((event.metaKey || event.ctrlKey) && event.shiftKey && keyLower === "c") {
        event.preventDefault();
        onSetWorkspaceMode((prev) => (prev === "tracker" ? "calc" : "tracker"));
        return;
      }

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      if (tag === "input" || tag === "textarea" || tag === "select" || Boolean(target?.isContentEditable)) {
        return;
      }

      const isUnmodified = !event.metaKey && !event.ctrlKey && !event.altKey;
      const isPlain = isUnmodified && !event.shiftKey;

      if (isUnmodified && event.key === "/") {
        event.preventDefault();
        onOpenSearch();
        onNotifyWalkthrough("search");
        return;
      }
      if (isUnmodified && event.key === ",") {
        event.preventDefault();
        onOpenSettings();
        return;
      }
      if (isPlain && event.key >= "1" && event.key <= "9") {
        const digit = Number(event.key);
        const targetTab = digit === 9 ? tabs[tabs.length - 1] : tabs[digit - 1];
        if (targetTab) {
          event.preventDefault();
          onSetWorkspaceMode("tracker");
          onActivateTab(targetTab.id);
          onNotifyWalkthrough("jump-tab");
        } else if (isWalkthroughOpen && walkthroughStepAction === "jump-tab") {
          event.preventDefault();
          onNotifyWalkthrough("jump-tab");
        }
        return;
      }
      if (isPlain && (event.key === "[" || event.key === "]")) {
        if (tabs.length > 1) {
          const currentIdx = tabs.findIndex((t) => t.id === activeTabId);
          const baseIdx = currentIdx === -1 ? 0 : currentIdx;
          const nextIdx = (baseIdx + (event.key === "]" ? 1 : -1) + tabs.length) % tabs.length;
          event.preventDefault();
          onSetWorkspaceMode("tracker");
          onActivateTab(tabs[nextIdx].id);
          onNotifyWalkthrough("cycle-tab");
        }
        return;
      }
      if (isPlain && event.key === "`") {
        const prevId = previousTabIdRef.current;
        if (prevId && prevId !== activeTabId && tabs.some((t) => t.id === prevId)) {
          event.preventDefault();
          onSetWorkspaceMode("tracker");
          onActivateTab(prevId);
          onNotifyWalkthrough("flip-tab");
        } else if (isWalkthroughOpen && walkthroughStepAction === "flip-tab") {
          event.preventDefault();
          onNotifyWalkthrough("flip-tab");
        }
        return;
      }
      if (!isUnmodified) return;

      const switchToTab = (tabId: string, action: WalkthroughShortcutAction): void => {
        event.preventDefault();
        onSetWorkspaceMode("tracker");
        onActivateTab(tabId);
        onNotifyWalkthrough(action);
      };

      switch (keyLower) {
        case "n":
          event.preventDefault();
          onSetWorkspaceMode("tracker");
          onOpenTab("new", "", "New tab", { newTab: true });
          onNotifyWalkthrough("new-tab");
          break;
        case "escape":
          event.preventDefault();
          onOpenShortcuts();
          onNotifyWalkthrough("shortcuts");
          break;
        case "r":
          switchToTab(RUN_TAB.id, "run");
          break;
        case "b":
          switchToTab(ROSTER_TAB.id, "roster");
          break;
        case "t":
          event.preventDefault();
          onSetWorkspaceMode("tracker");
          onNotifyWalkthrough("tracker");
          break;
        case "c":
          event.preventDefault();
          onSetWorkspaceMode("calc");
          onNotifyWalkthrough("calc");
          break;
        case "x":
          if (
            workspaceMode === "tracker" &&
            activeTabId !== RUN_TAB.id &&
            activeTabId !== ROSTER_TAB.id &&
            activeTabId !== HALL_OF_FAME_TAB.id
          ) {
            event.preventDefault();
            onCloseTab(activeTabId);
            onNotifyWalkthrough("close-tab");
          } else if (isWalkthroughOpen && walkthroughStepAction === "close-tab") {
            event.preventDefault();
            onNotifyWalkthrough("close-tab");
          }
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    tabs,
    activeTabId,
    workspaceMode,
    anyOverlayOpen,
    isSearchOpen,
    isWalkthroughOpen,
    walkthroughStepAction,
    onSetWorkspaceMode,
    onActivateTab,
    onOpenTab,
    onCloseTab,
    onToggleSearch,
    onOpenSearch,
    onOpenSettings,
    onOpenShortcuts,
    onNotifyWalkthrough,
  ]);
}
