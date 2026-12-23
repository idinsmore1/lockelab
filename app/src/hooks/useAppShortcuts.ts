import { useEffect, useRef } from "react";
import type { WalkthroughShortcutAction } from "../components/KeyboardShortcutsModal";
import { isPinnedTabId } from "../components/tabIcons";
import type { WorkspaceMode } from "../components/TopBar";
import {
  BOSSES_TAB,
  ENCOUNTERS_TAB,
  ROSTER_TAB,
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

const INPUT_TAGS = new Set(["input", "textarea", "select"]);

export function useAppShortcuts(opts: UseAppShortcutsOptions): void {
  const { activeTabId } = opts;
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
      const modalDialogs = typeof document !== "undefined" ? document.querySelectorAll('[role="dialog"][aria-modal="true"]') : null;
      const modalCount = modalDialogs?.length ?? 0;
      const overlayBlocked = o.anyOverlayOpen || modalCount > 0;
      if ((e.metaKey || e.ctrlKey) && key === "k") {
        if (e.defaultPrevented || (overlayBlocked && !(o.isSearchOpen && modalCount <= 1))) return;
        e.preventDefault();
        o.onToggleSearch();
        return;
      }
      if (e.defaultPrevented || overlayBlocked) return;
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
        const targetTab = digit === 9 ? o.tabs[o.tabs.length - 1] : o.tabs[digit - 1];
        if (targetTab) switchTab(targetTab.id, "jump-tab");
        else if (o.isWalkthroughOpen && o.walkthroughStepAction === "jump-tab") fire("jump-tab");
        return;
      }
      if (isPlain && (e.key === "[" || e.key === "]")) {
        if (o.tabs.length > 1) {
          const cur = Math.max(0, o.tabs.findIndex((t) => t.id === o.activeTabId));
          const next = (cur + (e.key === "]" ? 1 : -1) + o.tabs.length) % o.tabs.length;
          switchTab(o.tabs[next].id, "cycle-tab");
        }
        return;
      }
      if (isPlain && e.key === "`") {
        const prev = prevTabRef.current;
        if (prev && prev !== o.activeTabId && o.tabs.some((t) => t.id === prev)) switchTab(prev, "flip-tab");
        else if (o.isWalkthroughOpen && o.walkthroughStepAction === "flip-tab") fire("flip-tab");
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
        case "e":
          return switchTab(ENCOUNTERS_TAB.id, "run");
        case "b":
          return switchTab(BOSSES_TAB.id, "bosses");
        case "r":
          return switchTab(ROSTER_TAB.id, "roster");
        case "t":
          return fire("tracker", () => o.onSetWorkspaceMode("tracker"));
        case "c":
          return fire("calc", () => o.onSetWorkspaceMode("calc"));
        case "s":
          return fire("editor", () => o.onSetWorkspaceMode("editor"));
        case "x":
          if (o.workspaceMode === "tracker" && !isPinnedTabId(o.activeTabId)) {
            fire("close-tab", () => o.onCloseTab(o.activeTabId));
          } else if (o.isWalkthroughOpen && o.walkthroughStepAction === "close-tab") {
            fire("close-tab");
          }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
