import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { useNewTabGesture } from "../hooks/useNewTabGesture";
import { consumeSuppressedOverlayPop, isOverlayHistoryState } from "../hooks/useOverlayHistory";
import { isPlainObject, isSafeKey } from "./guards";
import { loadJson, saveJson } from "./storage";
import {
  BOSSES_TAB,
  ENCOUNTERS_TAB,
  HALL_OF_FAME_TAB,
  makeTabId,
  RUN_TAB,
  ROSTER_TAB,
  type TabDescriptor,
  type TabKind,
} from "../types/run.ts";

export interface TabWorkspaceState {
  tabs: TabDescriptor[];
  activeTabId: string;
}

export const INITIAL_TAB_STATE: TabWorkspaceState = {
  tabs: [ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB],
  activeTabId: ENCOUNTERS_TAB.id,
};

const VALID_TAB_KINDS = new Set<string>([
  "run", "bosses", "roster", "hallOfFame", "new", "pokemon", "location", "trainer", "move", "type", "item", "ability",
]);
const SINGLETON_HASH_KINDS = new Set<string>(["run", "bosses", "roster", "hallOfFame", "new"]);
const PINNED_IDS = new Set<string>([RUN_TAB.id, BOSSES_TAB.id, ROSTER_TAB.id, HALL_OF_FAME_TAB.id]);
const PINNED_BY_KIND: Partial<Record<TabKind, TabDescriptor>> = {
  run: ENCOUNTERS_TAB,
  bosses: BOSSES_TAB,
  roster: ROSTER_TAB,
  hallOfFame: HALL_OF_FAME_TAB,
};

const isValidTabKind = (v: string): v is TabKind => VALID_TAB_KINDS.has(v);

/** Encodes a gameId and tab descriptor into a deterministic URL hash fragment. */
export function encodeTabHash(gameId: string, tab: TabDescriptor): string {
  const g = encodeURIComponent(gameId);
  if (tab.kind === "hallOfFame") return `#/${g}/hall-of-fame`;
  if (SINGLETON_HASH_KINDS.has(tab.kind)) return `#/${g}/${tab.kind}`;
  return `#/${g}/${tab.kind}/${encodeURIComponent(tab.slug)}`;
}

/** Parses `#/<gameId>/run|roster|hall-of-fame|new` or `#/<gameId>/<kind>/<slug>`. */
export function decodeTabHash(hash: string): { gameId: string; kind: TabKind; slug: string } | null {
  if (!hash.startsWith("#/")) return null;
  const parts = hash.slice(2).split("/");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const [rawGame, rawKind, rawSlug] = parts;
  if (!rawGame || !rawKind) return null;
  const kind = rawKind === "hall-of-fame" ? "hallOfFame" : rawKind;
  try {
    const gameId = decodeURIComponent(rawGame);
    if (!gameId) return null;
    if (parts.length === 2) {
      return SINGLETON_HASH_KINDS.has(kind) ? { gameId, kind: kind as TabKind, slug: "" } : null;
    }
    if (!rawSlug || SINGLETON_HASH_KINDS.has(rawKind) || !isValidTabKind(rawKind)) return null;
    const slug = decodeURIComponent(rawSlug);
    // Slugs index plain-object bundle maps; "constructor"/"__proto__"/... would resolve to Object.prototype members.
    return slug && isSafeKey(slug) ? { gameId, kind: rawKind, slug } : null;
  } catch {
    return null;
  }
}

export interface TabReducerOptions { pinHallOfFame?: boolean; unifiedRunTab?: boolean }
export type TabAction =
  | { type: "OPEN_TAB"; tab: TabDescriptor; replaceActive?: boolean }
  | { type: "ACTIVATE_TAB"; tabId: string }
  | { type: "CLOSE_TAB"; tabId: string }
  | { type: "RESTORE_STATE"; state: TabWorkspaceState }
  | { type: "SYNC_PINNED_TABS"; pinHallOfFame: boolean; unifiedRunTab?: boolean }
  | { type: "RESET" };

const areWorkspacesEqual = (a: TabWorkspaceState, b: TabWorkspaceState): boolean =>
  a.activeTabId === b.activeTabId &&
  a.tabs.length === b.tabs.length &&
  a.tabs.every((t, i) => {
    const o = b.tabs[i];
    return t.id === o.id && t.kind === o.kind && t.slug === o.slug && t.label === o.label;
  });

function getPinnedDescriptor(kind: TabKind, unifiedRunTab: boolean): TabDescriptor | undefined {
  if (kind === "run") return unifiedRunTab ? RUN_TAB : ENCOUNTERS_TAB;
  if (kind === "bosses") return unifiedRunTab ? RUN_TAB : BOSSES_TAB;
  return PINNED_BY_KIND[kind];
}

function normalizeWorkspaceState(
  candidate: TabWorkspaceState,
  pinHallOfFame = false,
  unifiedRunTab = false,
): TabWorkspaceState {
  const primaryTab = unifiedRunTab ? RUN_TAB : ENCOUNTERS_TAB;
  const basePinned = unifiedRunTab ? [RUN_TAB, ROSTER_TAB] : [ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB];
  const pinned = pinHallOfFame ? [...basePinned, HALL_OF_FAME_TAB] : basePinned;
  const seen = new Set(pinned.map((t) => t.id));
  const extra: TabDescriptor[] = [];
  for (const tab of candidate.tabs) {
    if (PINNED_IDS.has(tab.id) || tab.kind in PINNED_BY_KIND || seen.has(tab.id)) continue;
    seen.add(tab.id);
    extra.push(tab);
  }
  const tabs = [...pinned, ...extra];
  return { tabs, activeTabId: tabs.some((t) => t.id === candidate.activeTabId) ? candidate.activeTabId : primaryTab.id };
}

/** Pure reducer managing open tabs and the active tab selection. */
export function tabReducer(
  state: TabWorkspaceState,
  action: TabAction,
  options: TabReducerOptions = {},
): TabWorkspaceState {
  const pinHallOfFame = Boolean(options.pinHallOfFame);
  const unifiedRunTab = Boolean(options.unifiedRunTab);
  switch (action.type) {
    case "OPEN_TAB": {
      const pinned = getPinnedDescriptor(action.tab.kind, unifiedRunTab);
      const incoming = pinned ?? action.tab;
      const idx = state.tabs.findIndex((t) => t.id === incoming.id);
      if (idx !== -1) {
        const labelChanged = state.tabs[idx].label !== incoming.label;
        if (!labelChanged && state.activeTabId === incoming.id) return state;
        return {
          tabs: labelChanged ? state.tabs.map((t, i) => (i === idx ? { ...t, label: incoming.label } : t)) : state.tabs,
          activeTabId: incoming.id,
        };
      }
      if (incoming.id === HALL_OF_FAME_TAB.id) {
        const rosterIdx = state.tabs.findIndex((t) => t.id === ROSTER_TAB.id);
        const insertAt = rosterIdx !== -1 ? rosterIdx + 1 : state.tabs.length;
        return { tabs: [...state.tabs.slice(0, insertAt), incoming, ...state.tabs.slice(insertAt)], activeTabId: incoming.id };
      }
      if (action.replaceActive && !PINNED_IDS.has(state.activeTabId)) {
        const activeIdx = state.tabs.findIndex((t) => t.id === state.activeTabId);
        if (activeIdx !== -1) {
          return { tabs: state.tabs.map((t, i) => (i === activeIdx ? incoming : t)), activeTabId: incoming.id };
        }
      }
      return { tabs: [...state.tabs, incoming], activeTabId: incoming.id };
    }
    case "ACTIVATE_TAB":
      return state.activeTabId === action.tabId || !state.tabs.some((t) => t.id === action.tabId)
        ? state
        : { ...state, activeTabId: action.tabId };
    case "CLOSE_TAB": {
      if (
        action.tabId === RUN_TAB.id ||
        action.tabId === ROSTER_TAB.id ||
        (!unifiedRunTab && action.tabId === BOSSES_TAB.id) ||
        (pinHallOfFame && action.tabId === HALL_OF_FAME_TAB.id)
      ) {
        return state;
      }
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx === -1) return state;
      const tabs = state.tabs.filter((t) => t.id !== action.tabId);
      return { tabs, activeTabId: state.activeTabId === action.tabId ? (tabs[idx - 1]?.id ?? RUN_TAB.id) : state.activeTabId };
    }
    case "RESTORE_STATE":
      return normalizeWorkspaceState(action.state, pinHallOfFame, unifiedRunTab);
    case "SYNC_PINNED_TABS": {
      const next = normalizeWorkspaceState(state, action.pinHallOfFame, action.unifiedRunTab ?? unifiedRunTab);
      return areWorkspacesEqual(state, next) ? state : next;
    }
    case "RESET":
      return normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame, unifiedRunTab);
  }
}

const TAB_STORAGE_PREFIX = "lockelab:tabs:v1:";
const LEGACY_TAB_STORAGE_PREFIX = "catchem:tabs:v1:";

const isTabDescriptor = (v: unknown): v is TabDescriptor =>
  isPlainObject(v) &&
  typeof v.id === "string" &&
  typeof v.kind === "string" &&
  isValidTabKind(v.kind) &&
  isSafeKey(v.slug) &&
  typeof v.label === "string";

export function loadPersistedTabs(
  runId: string,
  pinHallOfFame = false,
  unifiedRunTab = false,
): TabWorkspaceState | null {
  return loadJson(
    `${TAB_STORAGE_PREFIX}${runId}`,
    (raw) => {
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isPlainObject(parsed) || !Array.isArray(parsed.tabs) || typeof parsed.activeTabId !== "string") return null;
        return normalizeWorkspaceState(
          { tabs: parsed.tabs.filter(isTabDescriptor), activeTabId: parsed.activeTabId },
          pinHallOfFame,
          unifiedRunTab,
        );
      } catch {
        return null;
      }
    },
    `${LEGACY_TAB_STORAGE_PREFIX}${runId}`,
  );
}

interface HistoryTabState { tab: TabDescriptor; runId: string | null; gameId: string }

const isHistoryTabState = (v: unknown): v is HistoryTabState =>
  isPlainObject(v) &&
  isTabDescriptor(v.tab) &&
  typeof v.gameId === "string" &&
  (v.runId === null || typeof v.runId === "string");

function syncTabHistory(
  mode: "push" | "replace",
  tab: TabDescriptor,
  runId: string | null,
  gameId: string | null,
): void {
  if (typeof window === "undefined" || !gameId) return;
  const effectiveMode =
    mode === "push" && isOverlayHistoryState(window.history.state) ? "replace" : mode;
  window.history[effectiveMode === "push" ? "pushState" : "replaceState"](
    { tab, runId, gameId } satisfies HistoryTabState,
    "",
    encodeTabHash(gameId, tab),
  );
}

function actionFromRoute(
  kind: TabKind,
  slug: string,
  pinHallOfFame: boolean,
  unifiedRunTab: boolean,
  resolveLabel?: (kind: TabKind, slug: string) => string | null,
  replaceActive = false,
): TabAction | null {
  const pinned = getPinnedDescriptor(kind, unifiedRunTab);
  if (pinned) return kind === "hallOfFame" && !pinHallOfFame ? null : { type: "ACTIVATE_TAB", tabId: pinned.id };
  return {
    type: "OPEN_TAB",
    tab: { id: makeTabId(kind, slug), kind, slug, label: resolveLabel?.(kind, slug) ?? slug },
    ...(replaceActive ? { replaceActive: true } : {}),
  };
}

interface InternalProviderState {
  ownerRunId: string | null;
  pinHallOfFame: boolean;
  unifiedRunTab: boolean;
  workspace: TabWorkspaceState;
}

type InternalProviderAction =
  | TabAction
  | { type: "HYDRATE_RUN"; runId: string | null; pinHallOfFame: boolean; unifiedRunTab: boolean; workspace: TabWorkspaceState }
  | { type: "SET_PINNED_CONFIG"; pinHallOfFame: boolean; unifiedRunTab: boolean };

function internalProviderReducer(state: InternalProviderState, action: InternalProviderAction): InternalProviderState {
  if (action.type === "HYDRATE_RUN") {
    return {
      ownerRunId: action.runId,
      pinHallOfFame: action.pinHallOfFame,
      unifiedRunTab: action.unifiedRunTab,
      workspace: normalizeWorkspaceState(action.workspace, action.pinHallOfFame, action.unifiedRunTab),
    };
  }
  if (action.type === "SET_PINNED_CONFIG") {
    const workspace = tabReducer(state.workspace, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame: action.pinHallOfFame,
      unifiedRunTab: action.unifiedRunTab,
    });
    return state.pinHallOfFame === action.pinHallOfFame &&
      state.unifiedRunTab === action.unifiedRunTab &&
      workspace === state.workspace
      ? state
      : { ownerRunId: state.ownerRunId, pinHallOfFame: action.pinHallOfFame, unifiedRunTab: action.unifiedRunTab, workspace };
  }
  const workspace = tabReducer(state.workspace, action, {
    pinHallOfFame: state.pinHallOfFame,
    unifiedRunTab: state.unifiedRunTab,
  });
  return workspace === state.workspace ? state : { ...state, workspace };
}

export interface TabProviderProps {
  runId: string | null;
  gameId: string | null;
  pinHallOfFame?: boolean;
  unifiedRunTab?: boolean;
  resolveLabel?: (kind: TabKind, slug: string) => string | null;
  onLongPressNewTab?: (tab: TabDescriptor) => void;
  children: ReactNode;
}

export interface OpenTabOptions { newTab?: boolean }

export interface TabStoreContextValue {
  tabs: TabDescriptor[];
  activeTab: TabDescriptor;
  activeTabId: string;
  openTab: (kind: TabKind, slug: string, label: string, options?: OpenTabOptions) => void;
  activateTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  openRunTab: () => void;
}

const TabStoreContext = createContext<TabStoreContextValue | null>(null);

export function TabProvider({
  runId,
  gameId,
  pinHallOfFame = false,
  unifiedRunTab = false,
  resolveLabel,
  onLongPressNewTab,
  children,
}: TabProviderProps): ReactElement {
  const [internalState, dispatch] = useReducer(internalProviderReducer, {
    ownerRunId: null,
    pinHallOfFame,
    unifiedRunTab,
    workspace: normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame, unifiedRunTab),
  });

  const pinHofRef = useRef(pinHallOfFame);
  pinHofRef.current = pinHallOfFame;
  const unifiedRunRef = useRef(unifiedRunTab);
  unifiedRunRef.current = unifiedRunTab;
  const resolveLabelRef = useRef(resolveLabel);
  resolveLabelRef.current = resolveLabel;
  const onLongPressRef = useRef(onLongPressNewTab);
  onLongPressRef.current = onLongPressNewTab;
  const workspaceRef = useRef(internalState.workspace);
  workspaceRef.current = internalState.workspace;

  const { newTabModifierHeldRef, longPressNewTabRef } = useNewTabGesture();
  const initialHashRef = useRef(typeof window !== "undefined" ? window.location.hash : "");
  const firstHashPairRef = useRef<string | null>(null);

  useEffect(() => {
    const shouldPin = pinHofRef.current;
    const isUnified = unifiedRunRef.current;
    if (!runId) {
      if (firstHashPairRef.current !== null) initialHashRef.current = "";
      const empty = normalizeWorkspaceState(INITIAL_TAB_STATE, shouldPin, isUnified);
      workspaceRef.current = empty;
      dispatch({ type: "HYDRATE_RUN", runId: null, pinHallOfFame: shouldPin, unifiedRunTab: isUnified, workspace: empty });
      return;
    }

    let restored = loadPersistedTabs(runId, shouldPin, isUnified) ?? normalizeWorkspaceState(INITIAL_TAB_STATE, shouldPin, isUnified);
    if (gameId) {
      const pairKey = `${runId}::${gameId}`;
      if (firstHashPairRef.current === null) firstHashPairRef.current = pairKey;
      else if (firstHashPairRef.current !== pairKey) initialHashRef.current = "";
      const decoded = initialHashRef.current ? decodeTabHash(initialHashRef.current) : null;
      if (decoded?.gameId === gameId) {
        const routeAction = actionFromRoute(decoded.kind, decoded.slug, shouldPin, isUnified, resolveLabelRef.current);
        if (routeAction) restored = tabReducer(restored, routeAction, { pinHallOfFame: shouldPin, unifiedRunTab: isUnified });
      }
    }

    workspaceRef.current = restored;
    dispatch({ type: "HYDRATE_RUN", runId, pinHallOfFame: shouldPin, unifiedRunTab: isUnified, workspace: restored });
    const active = restored.tabs.find((t) => t.id === restored.activeTabId) ?? restored.tabs[0] ?? (isUnified ? RUN_TAB : ENCOUNTERS_TAB);
    syncTabHistory("replace", active, runId, gameId);
  }, [runId, gameId]);

  useEffect(() => {
    const current = workspaceRef.current;
    const next = tabReducer(current, { type: "SYNC_PINNED_TABS", pinHallOfFame, unifiedRunTab });
    if (next !== current) {
      workspaceRef.current = next;
      if (next.activeTabId !== current.activeTabId) {
        syncTabHistory("replace", next.tabs.find((t) => t.id === next.activeTabId) ?? (unifiedRunTab ? RUN_TAB : ENCOUNTERS_TAB), runId, gameId);
      }
    }
    dispatch({ type: "SET_PINNED_CONFIG", pinHallOfFame, unifiedRunTab });
  }, [pinHallOfFame, unifiedRunTab, runId, gameId]);

  useEffect(() => {
    if (internalState.ownerRunId) {
      const { tabs, activeTabId } = internalState.workspace;
      saveJson(`${TAB_STORAGE_PREFIX}${internalState.ownerRunId}`, { tabs, activeTabId });
    }
  }, [internalState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = (event: PopStateEvent): void => {
      if (consumeSuppressedOverlayPop() || isOverlayHistoryState(event.state)) return;
      const es = event.state;
      if (isHistoryTabState(es)) {
        if ((gameId && es.gameId !== gameId) || (runId && es.runId && es.runId !== runId)) return;
        const pinned = getPinnedDescriptor(es.tab.kind, unifiedRunRef.current);
        if (pinned) {
          if (es.tab.kind !== "hallOfFame" || pinHofRef.current) dispatch({ type: "ACTIVATE_TAB", tabId: pinned.id });
        } else {
          dispatch({ type: "OPEN_TAB", tab: es.tab, replaceActive: true });
        }
        return;
      }
      if (!gameId) return;
      const decoded = decodeTabHash(window.location.hash);
      if (decoded?.gameId !== gameId) return;
      const routeAction = actionFromRoute(decoded.kind, decoded.slug, pinHofRef.current, unifiedRunRef.current, resolveLabelRef.current, true);
      if (routeAction) dispatch(routeAction);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [runId, gameId]);

  const actions = useMemo(() => {
    const commit = (action: TabAction): [TabWorkspaceState, TabWorkspaceState] | null => {
      const current = workspaceRef.current;
      const next = tabReducer(current, action, { pinHallOfFame: pinHofRef.current, unifiedRunTab: unifiedRunRef.current });
      if (next === current) return null;
      workspaceRef.current = next;
      dispatch(action);
      return [current, next];
    };
    const activateTab = (tabId: string): void => {
      const current = workspaceRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (target && current.activeTabId !== tabId && commit({ type: "ACTIVATE_TAB", tabId })) {
        syncTabHistory("push", target, runId, gameId);
      }
    };
    return {
      openTab: (kind: TabKind, slug: string, label: string, options?: OpenTabOptions): void => {
        const tab = getPinnedDescriptor(kind, unifiedRunRef.current) ?? { id: makeTabId(kind, slug), kind, slug, label };
        const triggeredByLongPress = longPressNewTabRef.current;
        longPressNewTabRef.current = false;
        const openInNewTab = Boolean(options?.newTab) || newTabModifierHeldRef.current || triggeredByLongPress;
        const wasOpen = workspaceRef.current.tabs.some((t) => t.id === tab.id);
        const res = commit({ type: "OPEN_TAB", tab, replaceActive: !openInNewTab });
        if (!res) return;
        const [current, next] = res;
        if (triggeredByLongPress && !wasOpen && tab.kind !== "run" && tab.kind !== "bosses") onLongPressRef.current?.(tab);
        syncTabHistory(next.activeTabId !== current.activeTabId ? "push" : "replace", tab, runId, gameId);
      },
      activateTab,
      closeTab: (tabId: string): void => {
        const res = commit({ type: "CLOSE_TAB", tabId });
        if (res && res[1].activeTabId !== res[0].activeTabId) {
          syncTabHistory("replace", res[1].tabs.find((t) => t.id === res[1].activeTabId) ?? (unifiedRunRef.current ? RUN_TAB : ENCOUNTERS_TAB), runId, gameId);
        }
      },
      openRunTab: () => activateTab(RUN_TAB.id),
    };
  }, [runId, gameId, longPressNewTabRef, newTabModifierHeldRef]);

  const { tabs, activeTabId } = internalState.workspace;
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? RUN_TAB, [tabs, activeTabId]);
  const value = useMemo<TabStoreContextValue>(() => ({ tabs, activeTab, activeTabId, ...actions }), [tabs, activeTab, activeTabId, actions]);

  return <TabStoreContext.Provider value={value}>{children}</TabStoreContext.Provider>;
}

export function useTabStore(): TabStoreContextValue {
  const ctx = useContext(TabStoreContext);
  if (!ctx) throw new Error("useTabStore must be used within a TabProvider");
  return ctx;
}
