import { useEffect, useRef } from "react";
import type { WalkthroughShortcutAction } from "../components/KeyboardShortcutsModal";
import type { WorkspaceMode } from "../components/TopBar";
import {
  BOSSES_TAB,
  HALL_OF_FAME_TAB,
  ROSTER_TAB,
  RUN_TAB,
  type TabDescriptor,
  type TabKind,
} from "../types/run";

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

const PINNED_TAB_IDS = new Set([RUN_TAB.id, BOSSES_TAB.id, ROSTER_TAB.id, HALL_OF_FAME_TAB.id]);
const INPUT_TAGS = new Set(["input", "textarea", "select"]);

export function useAppShortcuts(opts: UseAppShortcutsOptions): void {
  const { tabs, activeTabId, workspaceMode, anyOverlayOpen, isSearchOpen, isWalkthroughOpen, walkthroughStepAction } = opts;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const lastActiveRef = useRef<string>(activeTabId);
  const prevTabRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastActiveRef.current !== activeTabId) {
      prevTabRef.current = lastActiveRef.current;
      lastActiveRef.current = activeTabId;
    }
  }, [activeTabId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const o = optsRef.current;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === "k") {
        if (e.defaultPrevented || (anyOverlayOpen && !isSearchOpen)) return;
        e.preventDefault();
        o.onToggleSearch();
        return;
      }
      if (e.defaultPrevented || anyOverlayOpen) return;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && key === "c") {
        e.preventDefault();
        o.onSetWorkspaceMode((prev) => (prev === "tracker" ? "calc" : "tracker"));
        return;
      }
      const target = e.target as HTMLElement | null;
      if (INPUT_TAGS.has(target?.tagName?.toLowerCase() ?? "") || target?.isContentEditable) return;

      const isUnmodified = !e.metaKey && !e.ctrlKey && !e.altKey;
      const isPlain = isUnmodified && !e.shiftKey;
      const fire = (action: WalkthroughShortcutAction, fn?: () => void): void => {
        e.preventDefault();
        fn?.();
        o.onNotifyWalkthrough(action);
      };
      const switchTab = (tabId: string, action: WalkthroughShortcutAction): void =>
        fire(action, () => {
          o.onSetWorkspaceMode("tracker");
          o.onActivateTab(tabId);
        });

      if (isUnmodified && e.key === "/") return fire("search", o.onOpenSearch);
      if (isUnmodified && e.key === ",") {
        e.preventDefault();
        return o.onOpenSettings();
      }
      if (isPlain && e.key >= "1" && e.key <= "9") {
        const digit = Number(e.key);
        const targetTab = digit === 9 ? tabs[tabs.length - 1] : tabs[digit - 1];
        if (targetTab) switchTab(targetTab.id, "jump-tab");
        else if (isWalkthroughOpen && walkthroughStepAction === "jump-tab") fire("jump-tab");
        return;
      }
      if (isPlain && (e.key === "[" || e.key === "]")) {
        if (tabs.length > 1) {
          const cur = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
          const next = (cur + (e.key === "]" ? 1 : -1) + tabs.length) % tabs.length;
          switchTab(tabs[next].id, "cycle-tab");
        }
        return;
      }
      if (isPlain && e.key === "`") {
        const prev = prevTabRef.current;
        if (prev && prev !== activeTabId && tabs.some((t) => t.id === prev)) switchTab(prev, "flip-tab");
        else if (isWalkthroughOpen && walkthroughStepAction === "flip-tab") fire("flip-tab");
        return;
      }
      if (!isUnmodified) return;

      switch (key) {
        case "n":
          return fire("new-tab", () => {
            o.onSetWorkspaceMode("tracker");
            o.onOpenTab("new", "", "New tab", { newTab: true });
          });
        case "escape":
          return fire("shortcuts", o.onOpenShortcuts);
        case "r":
          return switchTab(RUN_TAB.id, "run");
        case "g": {
          e.preventDefault();
          o.onSetWorkspaceMode("tracker");
          o.onActivateTab(tabs.some((t) => t.id === BOSSES_TAB.id) ? BOSSES_TAB.id : RUN_TAB.id);
          return;
        }
        case "b":
          return switchTab(ROSTER_TAB.id, "roster");
        case "t":
          return fire("tracker", () => o.onSetWorkspaceMode("tracker"));
        case "c":
          return fire("calc", () => o.onSetWorkspaceMode("calc"));
        case "e":
          e.preventDefault();
          o.onSetWorkspaceMode("editor");
          return;
        case "x":
          if (workspaceMode === "tracker" && !PINNED_TAB_IDS.has(activeTabId)) {
            fire("close-tab", () => o.onCloseTab(activeTabId));
          } else if (isWalkthroughOpen && walkthroughStepAction === "close-tab") {
            fire("close-tab");
          }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tabs, activeTabId, workspaceMode, anyOverlayOpen, isSearchOpen, isWalkthroughOpen, walkthroughStepAction]);
}
