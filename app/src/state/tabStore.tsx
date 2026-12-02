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
import {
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
  tabs: [RUN_TAB, ROSTER_TAB],
  activeTabId: RUN_TAB.id,
};

const VALID_TAB_KINDS: ReadonlySet<string> = new Set<TabKind>([
  "run",
  "roster",
  "new",
  "pokemon",
  "location",
  "trainer",
  "move",
  "type",
  "item",
  "ability",
]);

function isValidTabKind(value: string): value is TabKind {
  return VALID_TAB_KINDS.has(value);
}

/**
 * Encodes a gameId and tab descriptor into a deterministic URL hash fragment.
 */
export function encodeTabHash(gameId: string, tab: TabDescriptor): string {
  const encodedGame = encodeURIComponent(gameId);
  if (tab.kind === "run") {
    return `#/${encodedGame}/run`;
  }
  if (tab.kind === "roster") {
    return `#/${encodedGame}/roster`;
  }
  if (tab.kind === "new") {
    return `#/${encodedGame}/new`;
  }
  return `#/${encodedGame}/${tab.kind}/${encodeURIComponent(tab.slug)}`;
}

/**
 * Parses a URL hash fragment (`#/<gameId>/run`, `#/<gameId>/roster`, `#/<gameId>/new`, or `#/<gameId>/<kind>/<slug>`).
 * Returns null if the hash is malformed or references an unknown TabKind.
 */
export function decodeTabHash(
  hash: string,
): { gameId: string; kind: TabKind; slug: string } | null {
  if (!hash.startsWith("#/")) {
    return null;
  }

  const body = hash.slice(2);
  if (!body) {
    return null;
  }

  const parts = body.split("/");
  if (parts.length === 2) {
    const [rawGameId, rawKind] = parts;
    if (
      !rawGameId ||
      (rawKind !== "run" && rawKind !== "roster" && rawKind !== "new")
    ) {
      return null;
    }
    try {
      const gameId = decodeURIComponent(rawGameId);
      if (!gameId) {
        return null;
      }
      return { gameId, kind: rawKind, slug: "" };
    } catch {
      return null;
    }
  }

  if (parts.length === 3) {
    const [rawGameId, rawKind, rawSlug] = parts;
    if (!rawGameId || !rawKind || !rawSlug) {
      return null;
    }
    if (
      rawKind === "run" ||
      rawKind === "roster" ||
      rawKind === "new" ||
      !isValidTabKind(rawKind)
    ) {
      return null;
    }
    try {
      const gameId = decodeURIComponent(rawGameId);
      const slug = decodeURIComponent(rawSlug);
      if (!gameId || !slug) {
        return null;
      }
      return { gameId, kind: rawKind, slug };
    } catch {
      return null;
    }
  }

  return null;
}

export type TabAction =
  | { type: "OPEN_TAB"; tab: TabDescriptor; replaceActive?: boolean }
  | { type: "ACTIVATE_TAB"; tabId: string }
  | { type: "CLOSE_TAB"; tabId: string }
  | { type: "RESTORE_STATE"; state: TabWorkspaceState }
  | { type: "RESET" };

function normalizeWorkspaceState(
  candidate: TabWorkspaceState,
): TabWorkspaceState {
  const seen = new Set<string>([RUN_TAB.id, ROSTER_TAB.id]);
  const extraTabs: TabDescriptor[] = [];

  for (const tab of candidate.tabs) {
    if (
      tab.id === RUN_TAB.id ||
      tab.id === ROSTER_TAB.id ||
      tab.kind === "run" ||
      tab.kind === "roster"
    ) {
      continue;
    }
    if (seen.has(tab.id)) {
      continue;
    }
    seen.add(tab.id);
    extraTabs.push(tab);
  }

  const tabs: TabDescriptor[] = [RUN_TAB, ROSTER_TAB, ...extraTabs];
  const activeExists = tabs.some((t) => t.id === candidate.activeTabId);
  const activeTabId = activeExists ? candidate.activeTabId : RUN_TAB.id;

  return { tabs, activeTabId };
}

/**
 * Pure reducer managing open tabs and the active tab selection.
 */
export function tabReducer(
  state: TabWorkspaceState,
  action: TabAction,
): TabWorkspaceState {
  switch (action.type) {
    case "OPEN_TAB": {
      const incoming =
        action.tab.kind === "run" || action.tab.id === RUN_TAB.id
          ? { ...RUN_TAB, label: action.tab.label || RUN_TAB.label }
          : action.tab.kind === "roster" || action.tab.id === ROSTER_TAB.id
            ? { ...ROSTER_TAB, label: action.tab.label || ROSTER_TAB.label }
            : action.tab;

      const existingIndex = state.tabs.findIndex((t) => t.id === incoming.id);
      if (existingIndex !== -1) {
        const existing = state.tabs[existingIndex];
        const labelChanged = existing.label !== incoming.label;
        if (!labelChanged && state.activeTabId === incoming.id) {
          return state;
        }
        const nextTabs = labelChanged
          ? state.tabs.map((t, i) =>
              i === existingIndex ? { ...t, label: incoming.label } : t,
            )
          : state.tabs;
        return {
          tabs: nextTabs,
          activeTabId: incoming.id,
        };
      }

      if (action.replaceActive && state.activeTabId !== RUN_TAB.id && state.activeTabId !== ROSTER_TAB.id) {
        const activeIndex = state.tabs.findIndex(
          (t) => t.id === state.activeTabId,
        );
        if (activeIndex !== -1) {
          const nextTabs = state.tabs.map((t, i) =>
            i === activeIndex ? incoming : t,
          );
          return {
            tabs: nextTabs,
            activeTabId: incoming.id,
          };
        }
      }

      return {
        tabs: [...state.tabs, incoming],
        activeTabId: incoming.id,
      };
    }

    case "ACTIVATE_TAB": {
      if (state.activeTabId === action.tabId) {
        return state;
      }
      const exists = state.tabs.some((t) => t.id === action.tabId);
      if (!exists) {
        return state;
      }
      return {
        ...state,
        activeTabId: action.tabId,
      };
    }

    case "CLOSE_TAB": {
      if (action.tabId === RUN_TAB.id || action.tabId === ROSTER_TAB.id) {
        return state;
      }
      const index = state.tabs.findIndex((t) => t.id === action.tabId);
      if (index === -1) {
        return state;
      }
      const nextTabs = state.tabs.filter((t) => t.id !== action.tabId);
      let nextActiveId = state.activeTabId;
      if (state.activeTabId === action.tabId) {
        const previousTab = nextTabs[index - 1];
        nextActiveId = previousTab ? previousTab.id : RUN_TAB.id;
      }
      return {
        tabs: nextTabs,
        activeTabId: nextActiveId,
      };
    }

    case "RESTORE_STATE": {
      return normalizeWorkspaceState(action.state);
    }

    case "RESET": {
      return INITIAL_TAB_STATE;
    }
  }
}

const TAB_STORAGE_PREFIX = "catchem:tabs:v1:";

function getTabStorageKey(runId: string): string {
  return `${TAB_STORAGE_PREFIX}${runId}`;
}

function isTabDescriptor(value: unknown): value is TabDescriptor {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.kind === "string" &&
    isValidTabKind(candidate.kind) &&
    typeof candidate.slug === "string" &&
    typeof candidate.label === "string"
  );
}

function loadPersistedTabs(runId: string): TabWorkspaceState | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(getTabStorageKey(runId));
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.tabs) || typeof record.activeTabId !== "string") {
      return null;
    }
    const validTabs = record.tabs.filter(isTabDescriptor);
    return normalizeWorkspaceState({
      tabs: validTabs,
      activeTabId: record.activeTabId,
    });
  } catch {
    return null;
  }
}

function savePersistedTabs(runId: string, state: TabWorkspaceState): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(
      getTabStorageKey(runId),
      JSON.stringify({ tabs: state.tabs, activeTabId: state.activeTabId }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

interface HistoryTabState {
  tab: TabDescriptor;
  runId: string | null;
  gameId: string;
}

function isHistoryTabState(value: unknown): value is HistoryTabState {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    isTabDescriptor(record.tab) &&
    typeof record.gameId === "string" &&
    (record.runId === null || typeof record.runId === "string")
  );
}

function pushTabHistory(
  tab: TabDescriptor,
  runId: string | null,
  gameId: string | null,
): void {
  if (typeof window === "undefined" || !gameId) {
    return;
  }
  const historyState: HistoryTabState = { tab, runId, gameId };
  window.history.pushState(historyState, "", encodeTabHash(gameId, tab));
}

function replaceTabHistory(
  tab: TabDescriptor,
  runId: string | null,
  gameId: string | null,
): void {
  if (typeof window === "undefined" || !gameId) {
    return;
  }
  const historyState: HistoryTabState = { tab, runId, gameId };
  window.history.replaceState(historyState, "", encodeTabHash(gameId, tab));
}

interface InternalProviderState {
  ownerRunId: string | null;
  workspace: TabWorkspaceState;
}

type InternalProviderAction =
  | TabAction
  | {
      type: "HYDRATE_RUN";
      runId: string | null;
      workspace: TabWorkspaceState;
    };

function internalProviderReducer(
  state: InternalProviderState,
  action: InternalProviderAction,
): InternalProviderState {
  if (action.type === "HYDRATE_RUN") {
    return {
      ownerRunId: action.runId,
      workspace: normalizeWorkspaceState(action.workspace),
    };
  }
  const nextWorkspace = tabReducer(state.workspace, action);
  if (nextWorkspace === state.workspace) {
    return state;
  }
  return {
    ownerRunId: state.ownerRunId,
    workspace: nextWorkspace,
  };
}

export interface TabProviderProps {
  runId: string | null;
  gameId: string | null;
  resolveLabel?: (kind: TabKind, slug: string) => string | null;
  onLongPressNewTab?: (tab: TabDescriptor) => void;
  children: ReactNode;
}

export interface OpenTabOptions {
  newTab?: boolean;
}

export interface TabStoreContextValue {
  tabs: TabDescriptor[];
  activeTab: TabDescriptor;
  activeTabId: string;
  openTab: (
    kind: TabKind,
    slug: string,
    label: string,
    options?: OpenTabOptions,
  ) => void;
  activateTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  openRunTab: () => void;
}

const TabStoreContext = createContext<TabStoreContextValue | null>(null);

/**
 * Provides multi-tab workspace state synced with localStorage and the browser History API.
 */
export function TabProvider({
  runId,
  gameId,
  resolveLabel,
  onLongPressNewTab,
  children,
}: TabProviderProps): ReactElement {
  const [internalState, dispatch] = useReducer(internalProviderReducer, {
    ownerRunId: null,
    workspace: INITIAL_TAB_STATE,
  });

  const resolveLabelRef = useRef(resolveLabel);
  resolveLabelRef.current = resolveLabel;

  const onLongPressNewTabRef = useRef(onLongPressNewTab);
  onLongPressNewTabRef.current = onLongPressNewTab;

  const workspaceRef = useRef(internalState.workspace);
  workspaceRef.current = internalState.workspace;

  const newTabModifierHeldRef = useRef(false);
  const longPressNewTabRef = useRef(false);

  // Track modifier keys (Cmd / Ctrl / Alt) on desktop and touch long-press (>= 450ms)
  // on mobile so either opens any clicked entity link in a new tab.
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const LONG_PRESS_MS = 450;
    const MOVE_TOLERANCE_PX = 10;

    let touchStartTime = 0;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchMoved = false;
    let clearLongPressTimer: number | null = null;

    const syncModifier = (event: KeyboardEvent | MouseEvent): void => {
      newTabModifierHeldRef.current =
        event.metaKey || event.ctrlKey || event.altKey;
    };
    const resetModifier = (): void => {
      newTabModifierHeldRef.current = false;
      longPressNewTabRef.current = false;
    };

    const handlePointerDown = (event: PointerEvent): void => {
      if (event.pointerType !== "touch") {
        return;
      }
      touchStartTime = Date.now();
      touchStartX = event.clientX;
      touchStartY = event.clientY;
      touchMoved = false;
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (event.pointerType !== "touch" || touchStartTime === 0 || touchMoved) {
        return;
      }
      if (
        Math.abs(event.clientX - touchStartX) > MOVE_TOLERANCE_PX ||
        Math.abs(event.clientY - touchStartY) > MOVE_TOLERANCE_PX
      ) {
        touchMoved = true;
      }
    };

    const handlePointerUp = (event: PointerEvent): void => {
      if (event.pointerType !== "touch" || touchStartTime === 0) {
        return;
      }
      const heldMs = Date.now() - touchStartTime;
      const wasLongPress = !touchMoved && heldMs >= LONG_PRESS_MS;
      touchStartTime = 0;
      touchMoved = false;

      if (wasLongPress) {
        longPressNewTabRef.current = true;
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          try {
            navigator.vibrate(15);
          } catch {
            // Ignore unsupported vibration
          }
        }
        if (clearLongPressTimer !== null) {
          window.clearTimeout(clearLongPressTimer);
        }
        clearLongPressTimer = window.setTimeout(() => {
          longPressNewTabRef.current = false;
          clearLongPressTimer = null;
        }, 250);
      }
    };

    const handlePointerCancel = (): void => {
      touchStartTime = 0;
      touchMoved = false;
    };

    window.addEventListener("mousedown", syncModifier, true);
    window.addEventListener("keydown", syncModifier, true);
    window.addEventListener("keyup", syncModifier, true);
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointermove", handlePointerMove, true);
    window.addEventListener("pointerup", handlePointerUp, true);
    window.addEventListener("pointercancel", handlePointerCancel, true);
    window.addEventListener("blur", resetModifier);
    return () => {
      if (clearLongPressTimer !== null) {
        window.clearTimeout(clearLongPressTimer);
      }
      window.removeEventListener("mousedown", syncModifier, true);
      window.removeEventListener("keydown", syncModifier, true);
      window.removeEventListener("keyup", syncModifier, true);
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointermove", handlePointerMove, true);
      window.removeEventListener("pointerup", handlePointerUp, true);
      window.removeEventListener("pointercancel", handlePointerCancel, true);
      window.removeEventListener("blur", resetModifier);
    };
  }, []);

  const initialHashRef = useRef<string>(
    typeof window !== "undefined" ? window.location.hash : "",
  );
  const firstHashPairRef = useRef<string | null>(null);

  // Hydrate persisted tabs for the active run and apply initial URL hash if matching gameId.
  useEffect(() => {
    if (!runId) {
      if (firstHashPairRef.current !== null) {
        initialHashRef.current = "";
      }
      dispatch({
        type: "HYDRATE_RUN",
        runId: null,
        workspace: INITIAL_TAB_STATE,
      });
      return;
    }

    let restored = loadPersistedTabs(runId) ?? INITIAL_TAB_STATE;

    if (gameId) {
      const pairKey = `${runId}::${gameId}`;
      if (firstHashPairRef.current === null) {
        firstHashPairRef.current = pairKey;
      } else if (firstHashPairRef.current !== pairKey) {
        initialHashRef.current = "";
      }

      if (initialHashRef.current) {
        const decoded = decodeTabHash(initialHashRef.current);
        if (decoded && decoded.gameId === gameId) {
          if (decoded.kind === "run") {
            restored = tabReducer(restored, {
              type: "ACTIVATE_TAB",
              tabId: RUN_TAB.id,
            });
          } else {
            const resolved =
              resolveLabelRef.current?.(decoded.kind, decoded.slug) ??
              decoded.slug;
            restored = tabReducer(restored, {
              type: "OPEN_TAB",
              tab: {
                id: makeTabId(decoded.kind, decoded.slug),
                kind: decoded.kind,
                slug: decoded.slug,
                label: resolved,
              },
            });
          }
        }
      }
    }

    dispatch({
      type: "HYDRATE_RUN",
      runId,
      workspace: restored,
    });

    const activeTab =
      restored.tabs.find((t) => t.id === restored.activeTabId) ??
      restored.tabs[0] ??
      RUN_TAB;
    replaceTabHistory(activeTab, runId, gameId);
  }, [runId, gameId]);

  // Persist open tabs whenever workspace changes for the owning runId.
  useEffect(() => {
    if (!internalState.ownerRunId) {
      return;
    }
    savePersistedTabs(internalState.ownerRunId, internalState.workspace);
  }, [internalState]);

  // Handle Browser Back / Forward navigation across tabs without pushing duplicate history entries.
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handlePopState = (event: PopStateEvent): void => {
      const eventState = event.state;
      if (isHistoryTabState(eventState)) {
        if (gameId && eventState.gameId !== gameId) {
          return;
        }
        if (runId && eventState.runId && eventState.runId !== runId) {
          return;
        }
        if (eventState.tab.kind === "run" || eventState.tab.id === RUN_TAB.id) {
          dispatch({ type: "ACTIVATE_TAB", tabId: RUN_TAB.id });
        } else {
          dispatch({
            type: "OPEN_TAB",
            tab: eventState.tab,
            replaceActive: true,
          });
        }
        return;
      }

      if (!gameId) {
        return;
      }
      const decoded = decodeTabHash(window.location.hash);
      if (!decoded || decoded.gameId !== gameId) {
        return;
      }
      if (decoded.kind === "run") {
        dispatch({ type: "ACTIVATE_TAB", tabId: RUN_TAB.id });
        return;
      }
      const label =
        resolveLabelRef.current?.(decoded.kind, decoded.slug) ?? decoded.slug;
      dispatch({
        type: "OPEN_TAB",
        tab: {
          id: makeTabId(decoded.kind, decoded.slug),
          kind: decoded.kind,
          slug: decoded.slug,
          label,
        },
        replaceActive: true,
      });
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [runId, gameId]);

  const openTab = useCallback(
    (
      kind: TabKind,
      slug: string,
      label: string,
      options?: OpenTabOptions,
    ): void => {
      const tab: TabDescriptor =
        kind === "run"
          ? RUN_TAB
          : {
              id: makeTabId(kind, slug),
              kind,
              slug,
              label,
            };

      const triggeredByLongPress = longPressNewTabRef.current;
      longPressNewTabRef.current = false;

      const openInNewTab =
        Boolean(options?.newTab) ||
        newTabModifierHeldRef.current ||
        triggeredByLongPress;
      const replaceActive = !openInNewTab;

      const current = workspaceRef.current;
      const wasAlreadyOpen = current.tabs.some((t) => t.id === tab.id);
      const next = tabReducer(current, {
        type: "OPEN_TAB",
        tab,
        replaceActive,
      });
      if (next === current) {
        return;
      }

      workspaceRef.current = next;
      dispatch({ type: "OPEN_TAB", tab, replaceActive });

      if (triggeredByLongPress && !wasAlreadyOpen && tab.kind !== "run") {
        onLongPressNewTabRef.current?.(tab);
      }

      if (next.activeTabId !== current.activeTabId) {
        pushTabHistory(tab, runId, gameId);
      } else {
        replaceTabHistory(tab, runId, gameId);
      }
    },
    [runId, gameId],
  );

  const activateTab = useCallback(
    (tabId: string): void => {
      const current = workspaceRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (!target || current.activeTabId === tabId) {
        return;
      }

      const next = tabReducer(current, { type: "ACTIVATE_TAB", tabId });
      workspaceRef.current = next;
      dispatch({ type: "ACTIVATE_TAB", tabId });
      pushTabHistory(target, runId, gameId);
    },
    [runId, gameId],
  );

  const closeTab = useCallback(
    (tabId: string): void => {
      const current = workspaceRef.current;
      const next = tabReducer(current, { type: "CLOSE_TAB", tabId });
      if (next === current) {
        return;
      }

      workspaceRef.current = next;
      dispatch({ type: "CLOSE_TAB", tabId });

      if (next.activeTabId !== current.activeTabId) {
        const nextActive =
          next.tabs.find((t) => t.id === next.activeTabId) ?? RUN_TAB;
        replaceTabHistory(nextActive, runId, gameId);
      }
    },
    [runId, gameId],
  );

  const openRunTab = useCallback((): void => {
    activateTab(RUN_TAB.id);
  }, [activateTab]);

  const { tabs, activeTabId } = internalState.workspace;
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? RUN_TAB,
    [tabs, activeTabId],
  );

  const value = useMemo<TabStoreContextValue>(
    () => ({
      tabs,
      activeTab,
      activeTabId,
      openTab,
      activateTab,
      closeTab,
      openRunTab,
    }),
    [tabs, activeTab, activeTabId, openTab, activateTab, closeTab, openRunTab],
  );

  return (
    <TabStoreContext.Provider value={value}>
      {children}
    </TabStoreContext.Provider>
  );
}

/**
 * Returns the current multi-tab workspace store from TabProvider.
 */
export function useTabStore(): TabStoreContextValue {
  const ctx = useContext(TabStoreContext);
  if (!ctx) {
    throw new Error("useTabStore must be used within a TabProvider");
  }
  return ctx;
}
