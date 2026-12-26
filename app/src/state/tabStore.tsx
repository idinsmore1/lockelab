import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { isPinnedTabId } from "../components/tabIcons";
import { useNewTabGesture } from "../hooks/useNewTabGesture";
import { consumeSuppressedOverlayPop, isOverlayHistoryState } from "../hooks/useOverlayHistory";
import { isPlainObject, isSafeKey } from "./guards";
import { createPrototypeDemoTabs, PROTOTYPE_DEMO_RUN_ID } from "../prototype/demoSeed";
import { loadJson, saveJson } from "./storage";
import {
  BOSSES_TAB,
  ENCOUNTERS_TAB,
  HALL_OF_FAME_TAB,
  makeTabId,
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
const isPinnedTabForRun = (id: string, pinHallOfFame: boolean): boolean =>
  isPinnedTabId(id) && (pinHallOfFame || id !== HALL_OF_FAME_TAB.id);
const PINNED_BY_KIND: Partial<Record<TabKind, TabDescriptor>> = {
  run: ENCOUNTERS_TAB,
  bosses: BOSSES_TAB,
  roster: ROSTER_TAB,
  hallOfFame: HALL_OF_FAME_TAB,
};

const isValidTabKind = (v: string): v is TabKind => VALID_TAB_KINDS.has(v);

/** Generates a unique tab ID for a newly opened "new" tab without colliding with open tabs. */
export function makeUniqueNewTabId(tabs: ReadonlyArray<Pick<TabDescriptor, "id">>): string {
  const existing = new Set(tabs.map((t) => t.id));
  if (!existing.has("new")) return "new";
  let n = 2;
  while (existing.has(`new:${n}`)) n += 1;
  return `new:${n}`;
}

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
  const kind = rawKind === "hall-of-fame" || rawKind === "summary" ? "hallOfFame" : rawKind;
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

export interface TabReducerOptions { pinHallOfFame?: boolean; hallOfFameLabel?: string }
export type TabAction =
  | { type: "OPEN_TAB"; tab: TabDescriptor; replaceActive?: boolean }
  | { type: "ACTIVATE_TAB"; tabId: string }
  | { type: "CLOSE_TAB"; tabId: string }
  | { type: "CLOSE_CLOSABLE_TABS"; keepTabId?: string }
  | { type: "RESTORE_STATE"; state: TabWorkspaceState }
  | { type: "SYNC_PINNED_TABS"; pinHallOfFame: boolean; hallOfFameLabel?: string }
  | { type: "RESET" };

const areWorkspacesEqual = (a: TabWorkspaceState, b: TabWorkspaceState): boolean =>
  a.activeTabId === b.activeTabId &&
  a.tabs.length === b.tabs.length &&
  a.tabs.every((t, i) => {
    const o = b.tabs[i];
    return t.id === o.id && t.kind === o.kind && t.slug === o.slug && t.label === o.label;
  });

function normalizeWorkspaceState(
  candidate: TabWorkspaceState,
  pinHallOfFame = false,
  hallOfFameLabel?: string,
): TabWorkspaceState {
  const basePinned = [ENCOUNTERS_TAB, BOSSES_TAB, ROSTER_TAB];
  const summaryTab = hallOfFameLabel ? { ...HALL_OF_FAME_TAB, label: hallOfFameLabel } : HALL_OF_FAME_TAB;
  const pinned = pinHallOfFame ? [...basePinned, summaryTab] : basePinned;
  const seen = new Set(pinned.map((t) => t.id));
  const extra: TabDescriptor[] = [];
  for (const tab of candidate.tabs) {
    if (isPinnedTabId(tab.id) || tab.kind in PINNED_BY_KIND || seen.has(tab.id)) continue;
    seen.add(tab.id);
    extra.push(tab);
  }
  const tabs = [...pinned, ...extra];
  return { tabs, activeTabId: tabs.some((t) => t.id === candidate.activeTabId) ? candidate.activeTabId : ENCOUNTERS_TAB.id };
}

/** Pure reducer managing open tabs and the active tab selection. */
export function tabReducer(
  state: TabWorkspaceState,
  action: TabAction,
  options: TabReducerOptions = {},
): TabWorkspaceState {
  const pinHallOfFame = Boolean(options.pinHallOfFame);
  const hallOfFameLabel = options.hallOfFameLabel;
  switch (action.type) {
    case "OPEN_TAB": {
      const pinned = PINNED_BY_KIND[action.tab.kind];
      const incoming =
        pinned && action.tab.kind === "hallOfFame"
          ? { ...pinned, label: hallOfFameLabel ?? action.tab.label ?? pinned.label }
          : (pinned ?? action.tab);
      const idx = state.tabs.findIndex((t) => t.id === incoming.id);
      if (idx !== -1) {
        const labelChanged = state.tabs[idx].label !== incoming.label;
        const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
        const dropReplacedNewTab = Boolean(
          action.replaceActive && activeTab?.kind === "new" && incoming.kind !== "new" && activeTab.id !== incoming.id,
        );
        if (!labelChanged && state.activeTabId === incoming.id && !dropReplacedNewTab) return state;
        const nextTabs = state.tabs
          .filter((t) => !dropReplacedNewTab || t.id !== activeTab!.id)
          .map((t) => (t.id === incoming.id && labelChanged ? { ...t, label: incoming.label } : t));
        return { tabs: nextTabs, activeTabId: incoming.id };
      }
      if (incoming.id === HALL_OF_FAME_TAB.id) {
        const rosterIdx = state.tabs.findIndex((t) => t.id === ROSTER_TAB.id);
        const insertAt = rosterIdx !== -1 ? rosterIdx + 1 : state.tabs.length;
        return { tabs: [...state.tabs.slice(0, insertAt), incoming, ...state.tabs.slice(insertAt)], activeTabId: incoming.id };
      }
      if (action.replaceActive && !isPinnedTabId(state.activeTabId)) {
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
      if (isPinnedTabForRun(action.tabId, pinHallOfFame)) return state;
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx === -1) return state;
      const tabs = state.tabs.filter((t) => t.id !== action.tabId);
      if (state.activeTabId !== action.tabId) return { tabs, activeTabId: state.activeTabId };
      const nextClosable = tabs[idx] && !isPinnedTabForRun(tabs[idx].id, pinHallOfFame) ? tabs[idx] : null;
      const prevClosable = tabs[idx - 1] && !isPinnedTabForRun(tabs[idx - 1].id, pinHallOfFame) ? tabs[idx - 1] : null;
      return { tabs, activeTabId: nextClosable?.id ?? prevClosable?.id ?? ENCOUNTERS_TAB.id };
    }
    case "CLOSE_CLOSABLE_TABS": {
      const keepId = action.keepTabId;
      const tabs = state.tabs.filter((t) => isPinnedTabForRun(t.id, pinHallOfFame) || (keepId !== undefined && t.id === keepId));
      if (tabs.length === state.tabs.length) return state;
      const activeStillOpen = tabs.some((t) => t.id === state.activeTabId);
      return {
        tabs,
        activeTabId: activeStillOpen
          ? state.activeTabId
          : (keepId && tabs.some((t) => t.id === keepId) ? keepId : ENCOUNTERS_TAB.id),
      };
    }
    case "RESTORE_STATE":
      return normalizeWorkspaceState(action.state, pinHallOfFame, hallOfFameLabel);
    case "SYNC_PINNED_TABS": {
      const next = normalizeWorkspaceState(state, action.pinHallOfFame, action.hallOfFameLabel ?? hallOfFameLabel);
      return areWorkspacesEqual(state, next) ? state : next;
    }
    case "RESET":
      return normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame, hallOfFameLabel);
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
  hallOfFameLabel?: string,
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
          hallOfFameLabel,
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
  resolveLabel?: (kind: TabKind, slug: string) => string | null,
  replaceActive = false,
  currentWorkspace?: TabWorkspaceState,
): TabAction | null {
  const pinned = PINNED_BY_KIND[kind];
  if (pinned) return kind === "hallOfFame" && !pinHallOfFame ? null : { type: "ACTIVATE_TAB", tabId: pinned.id };
  if (kind === "new" && currentWorkspace) {
    const active = currentWorkspace.tabs.find((t) => t.id === currentWorkspace.activeTabId);
    if (active?.kind === "new") return { type: "ACTIVATE_TAB", tabId: active.id };
    const existingNew = currentWorkspace.tabs.find((t) => t.kind === "new");
    if (existingNew) return { type: "ACTIVATE_TAB", tabId: existingNew.id };
  }
  const id = kind === "new" ? makeUniqueNewTabId(currentWorkspace?.tabs ?? []) : makeTabId(kind, slug);
  return {
    type: "OPEN_TAB",
    tab: { id, kind, slug, label: resolveLabel?.(kind, slug) ?? slug },
    ...(replaceActive ? { replaceActive: true } : {}),
  };
}

interface InternalProviderState {
  ownerRunId: string | null;
  pinHallOfFame: boolean;
  hallOfFameLabel?: string;
  workspace: TabWorkspaceState;
}

type InternalProviderAction =
  | TabAction
  | { type: "HYDRATE_RUN"; runId: string | null; pinHallOfFame: boolean; hallOfFameLabel?: string; workspace: TabWorkspaceState }
  | { type: "SET_PINNED_CONFIG"; pinHallOfFame: boolean; hallOfFameLabel?: string };

function internalProviderReducer(state: InternalProviderState, action: InternalProviderAction): InternalProviderState {
  if (action.type === "HYDRATE_RUN") {
    return {
      ownerRunId: action.runId,
      pinHallOfFame: action.pinHallOfFame,
      hallOfFameLabel: action.hallOfFameLabel,
      workspace: normalizeWorkspaceState(action.workspace, action.pinHallOfFame, action.hallOfFameLabel),
    };
  }
  if (action.type === "SET_PINNED_CONFIG") {
    const workspace = tabReducer(state.workspace, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame: action.pinHallOfFame,
      hallOfFameLabel: action.hallOfFameLabel,
    });
    return state.pinHallOfFame === action.pinHallOfFame &&
      state.hallOfFameLabel === action.hallOfFameLabel &&
      workspace === state.workspace
      ? state
      : { ownerRunId: state.ownerRunId, pinHallOfFame: action.pinHallOfFame, hallOfFameLabel: action.hallOfFameLabel, workspace };
  }
  const workspace = tabReducer(state.workspace, action, {
    pinHallOfFame: state.pinHallOfFame,
    hallOfFameLabel: state.hallOfFameLabel,
  });
  return workspace === state.workspace ? state : { ...state, workspace };
}

export interface TabProviderProps {
  runId: string | null;
  gameId: string | null;
  pinHallOfFame?: boolean;
  hallOfFameLabel?: string;
  resolveLabel?: (kind: TabKind, slug: string) => string | null;
  onLongPressNewTab?: (tab: TabDescriptor) => void;
  children: ReactNode;
}

export interface OpenTabOptions { newTab?: boolean }
export interface ActivateTabOptions { history?: "push" | "replace" }

export interface TabStoreContextValue {
  tabs: TabDescriptor[];
  activeTab: TabDescriptor;
  activeTabId: string;
  openTab: (kind: TabKind, slug: string, label: string, options?: OpenTabOptions) => void;
  activateTab: (tabId: string, options?: ActivateTabOptions) => void;
  closeTab: (tabId: string) => void;
  closeClosableTabs: (keepTabId?: string) => void;
  openRunTab: () => void;
  subscribePopTab: (listener: () => void) => () => void;
}

const TabStoreContext = createContext<TabStoreContextValue | null>(null);

export function TabProvider({
  runId,
  gameId,
  pinHallOfFame = false,
  hallOfFameLabel,
  resolveLabel,
  onLongPressNewTab,
  children,
}: TabProviderProps): ReactElement {
  const [internalState, dispatch] = useReducer(internalProviderReducer, {
    ownerRunId: null,
    pinHallOfFame,
    hallOfFameLabel,
    workspace: normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame, hallOfFameLabel),
  });

  const pinHofRef = useRef(pinHallOfFame);
  pinHofRef.current = pinHallOfFame;
  const hofLabelRef = useRef(hallOfFameLabel);
  hofLabelRef.current = hallOfFameLabel;
  const resolveLabelRef = useRef(resolveLabel);
  resolveLabelRef.current = resolveLabel;
  const onLongPressRef = useRef(onLongPressNewTab);
  onLongPressRef.current = onLongPressNewTab;
  const workspaceRef = useRef(internalState.workspace);
  workspaceRef.current = internalState.workspace;

  const { newTabModifierHeldRef, longPressNewTabRef } = useNewTabGesture();
  const initialHashRef = useRef(typeof window !== "undefined" ? window.location.hash : "");
  const firstHashPairRef = useRef<string | null>(null);
  const popListenersRef = useRef(new Set<() => void>());
  const lastSavedRef = useRef<{ runId: string; workspace: TabWorkspaceState } | null>(null);
  const pendingSaveRef = useRef<{ runId: string; workspace: TabWorkspaceState } | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const flushPendingTabSave = useCallback(() => {
    if (saveTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    lastSavedRef.current = pending;
    saveJson(`${TAB_STORAGE_PREFIX}${pending.runId}`, {
      tabs: pending.workspace.tabs,
      activeTabId: pending.workspace.activeTabId,
    });
  }, []);

  useEffect(() => {
    const shouldPin = pinHofRef.current;
    const hofLabel = hofLabelRef.current;
    if (!runId) {
      if (firstHashPairRef.current !== null) initialHashRef.current = "";
      const empty = normalizeWorkspaceState(INITIAL_TAB_STATE, shouldPin, hofLabel);
      workspaceRef.current = empty;
      dispatch({ type: "HYDRATE_RUN", runId: null, pinHallOfFame: shouldPin, hallOfFameLabel: hofLabel, workspace: empty });
      return;
    }

    const fallbackWorkspace =
      runId === PROTOTYPE_DEMO_RUN_ID
        ? { tabs: createPrototypeDemoTabs(), activeTabId: ENCOUNTERS_TAB.id }
        : INITIAL_TAB_STATE;
    let restored = loadPersistedTabs(runId, shouldPin, hofLabel) ?? normalizeWorkspaceState(fallbackWorkspace, shouldPin, hofLabel);
    if (gameId) {
      const pairKey = `${runId}::${gameId}`;
      if (firstHashPairRef.current === null) firstHashPairRef.current = pairKey;
      else if (firstHashPairRef.current !== pairKey) initialHashRef.current = "";
      const decoded = initialHashRef.current ? decodeTabHash(initialHashRef.current) : null;
      if (decoded?.gameId === gameId) {
        const routeAction = actionFromRoute(decoded.kind, decoded.slug, shouldPin, resolveLabelRef.current, false, restored);
        if (routeAction) restored = tabReducer(restored, routeAction, { pinHallOfFame: shouldPin, hallOfFameLabel: hofLabel });
      }
    }

    workspaceRef.current = restored;
    dispatch({ type: "HYDRATE_RUN", runId, pinHallOfFame: shouldPin, hallOfFameLabel: hofLabel, workspace: restored });
    const active = restored.tabs.find((t) => t.id === restored.activeTabId) ?? restored.tabs[0] ?? ENCOUNTERS_TAB;
    syncTabHistory("replace", active, runId, gameId);
  }, [runId, gameId]);

  useEffect(() => {
    const current = workspaceRef.current;
    const next = tabReducer(current, { type: "SYNC_PINNED_TABS", pinHallOfFame, hallOfFameLabel });
    if (next !== current) {
      workspaceRef.current = next;
      if (next.activeTabId !== current.activeTabId) {
        syncTabHistory("replace", next.tabs.find((t) => t.id === next.activeTabId) ?? ENCOUNTERS_TAB, runId, gameId);
      }
    }
    dispatch({ type: "SET_PINNED_CONFIG", pinHallOfFame, hallOfFameLabel });
  }, [pinHallOfFame, hallOfFameLabel, runId, gameId]);

  useEffect(() => {
    if (!internalState.ownerRunId) return;
    if (pendingSaveRef.current && pendingSaveRef.current.runId !== internalState.ownerRunId) {
      flushPendingTabSave();
    }
    const prevSaved = lastSavedRef.current;
    if (
      prevSaved &&
      prevSaved.runId === internalState.ownerRunId &&
      areWorkspacesEqual(prevSaved.workspace, internalState.workspace)
    ) {
      return;
    }
    pendingSaveRef.current = {
      runId: internalState.ownerRunId,
      workspace: internalState.workspace,
    };
    if (typeof window === "undefined") {
      flushPendingTabSave();
      return;
    }
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushPendingTabSave, 180);
  }, [internalState, flushPendingTabSave]);

  useEffect(() => {
    if (typeof window === "undefined") return flushPendingTabSave;
    window.addEventListener("pagehide", flushPendingTabSave);
    return () => {
      window.removeEventListener("pagehide", flushPendingTabSave);
      flushPendingTabSave();
    };
  }, [flushPendingTabSave]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const notifyPopListeners = (): void => {
      for (const listener of popListenersRef.current) listener();
    };
    const handlePopState = (event: PopStateEvent): void => {
      if (consumeSuppressedOverlayPop() || isOverlayHistoryState(event.state)) return;
      const es = event.state;
      if (isHistoryTabState(es)) {
        if ((gameId && es.gameId !== gameId) || (runId && es.runId && es.runId !== runId)) return;
        const pinned = PINNED_BY_KIND[es.tab.kind];
        if (pinned) {
          if (es.tab.kind !== "hallOfFame" || pinHofRef.current) {
            dispatch({ type: "ACTIVATE_TAB", tabId: pinned.id });
            notifyPopListeners();
          }
        } else {
          dispatch({ type: "OPEN_TAB", tab: es.tab, replaceActive: true });
          notifyPopListeners();
        }
        return;
      }
      if (!gameId) return;
      const decoded = decodeTabHash(window.location.hash);
      if (decoded?.gameId !== gameId) return;
      const routeAction = actionFromRoute(decoded.kind, decoded.slug, pinHofRef.current, resolveLabelRef.current, true, workspaceRef.current);
      if (routeAction) {
        dispatch(routeAction);
        notifyPopListeners();
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [runId, gameId]);

  const actions = useMemo(() => {
    const commit = (action: TabAction): [TabWorkspaceState, TabWorkspaceState] | null => {
      const current = workspaceRef.current;
      const next = tabReducer(current, action, { pinHallOfFame: pinHofRef.current, hallOfFameLabel: hofLabelRef.current });
      if (next === current) return null;
      workspaceRef.current = next;
      dispatch(action);
      return [current, next];
    };
    const activateTab = (tabId: string, options?: ActivateTabOptions): void => {
      const current = workspaceRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (target && current.activeTabId !== tabId && commit({ type: "ACTIVATE_TAB", tabId })) {
        syncTabHistory(options?.history ?? "push", target, runId, gameId);
      }
    };
    return {
      openTab: (kind: TabKind, slug: string, label: string, options?: OpenTabOptions): void => {
        const tab = PINNED_BY_KIND[kind] ?? {
          id: kind === "new" ? makeUniqueNewTabId(workspaceRef.current.tabs) : makeTabId(kind, slug),
          kind,
          slug,
          label,
        };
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
          syncTabHistory("replace", res[1].tabs.find((t) => t.id === res[1].activeTabId) ?? ENCOUNTERS_TAB, runId, gameId);
        }
      },
      closeClosableTabs: (keepTabId?: string): void => {
        const res = commit({ type: "CLOSE_CLOSABLE_TABS", keepTabId });
        if (res && res[1].activeTabId !== res[0].activeTabId) {
          syncTabHistory("replace", res[1].tabs.find((t) => t.id === res[1].activeTabId) ?? ENCOUNTERS_TAB, runId, gameId);
        }
      },
      openRunTab: () => activateTab(ENCOUNTERS_TAB.id),
      subscribePopTab: (listener: () => void): (() => void) => {
        popListenersRef.current.add(listener);
        return () => {
          popListenersRef.current.delete(listener);
        };
      },
    };
  }, [runId, gameId, longPressNewTabRef, newTabModifierHeldRef]);

  const { tabs, activeTabId } = internalState.workspace;
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? ENCOUNTERS_TAB, [tabs, activeTabId]);
  const value = useMemo<TabStoreContextValue>(() => ({ tabs, activeTab, activeTabId, ...actions }), [tabs, activeTab, activeTabId, actions]);

  return <TabStoreContext.Provider value={value}>{children}</TabStoreContext.Provider>;
}

export function useTabStore(): TabStoreContextValue {
  const ctx = useContext(TabStoreContext);
  if (!ctx) throw new Error("useTabStore must be used within a TabProvider");
  return ctx;
}
