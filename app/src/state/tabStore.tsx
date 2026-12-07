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
import { loadJson, saveJson } from "./storage";
import {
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
  tabs: [RUN_TAB, ROSTER_TAB],
  activeTabId: RUN_TAB.id,
};

const VALID_TAB_KINDS: ReadonlySet<string> = new Set<TabKind>([
  "run",
  "roster",
  "hallOfFame",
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
  if (tab.kind === "hallOfFame") {
    return `#/${encodedGame}/hall-of-fame`;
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
    const normalizedKind =
      rawKind === "hall-of-fame" ? "hallOfFame" : rawKind;
    if (
      !rawGameId ||
      (normalizedKind !== "run" &&
        normalizedKind !== "roster" &&
        normalizedKind !== "hallOfFame" &&
        normalizedKind !== "new")
    ) {
      return null;
    }
    try {
      const gameId = decodeURIComponent(rawGameId);
      if (!gameId) {
        return null;
      }
      return { gameId, kind: normalizedKind, slug: "" };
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
      rawKind === "hallOfFame" ||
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

export interface TabReducerOptions {
  pinHallOfFame?: boolean;
}

export type TabAction =
  | { type: "OPEN_TAB"; tab: TabDescriptor; replaceActive?: boolean }
  | { type: "ACTIVATE_TAB"; tabId: string }
  | { type: "CLOSE_TAB"; tabId: string }
  | { type: "RESTORE_STATE"; state: TabWorkspaceState }
  | { type: "SYNC_PINNED_TABS"; pinHallOfFame: boolean }
  | { type: "RESET" };

function areWorkspacesEqual(
  a: TabWorkspaceState,
  b: TabWorkspaceState,
): boolean {
  return (
    a.activeTabId === b.activeTabId &&
    a.tabs.length === b.tabs.length &&
    a.tabs.every((tab, index) => {
      const other = b.tabs[index];
      return (
        tab.id === other.id &&
        tab.kind === other.kind &&
        tab.slug === other.slug &&
        tab.label === other.label
      );
    })
  );
}

function normalizeWorkspaceState(
  candidate: TabWorkspaceState,
  pinHallOfFame = false,
): TabWorkspaceState {
  const pinnedTabs: TabDescriptor[] = pinHallOfFame
    ? [RUN_TAB, ROSTER_TAB, HALL_OF_FAME_TAB]
    : [RUN_TAB, ROSTER_TAB];
  const seen = new Set<string>(pinnedTabs.map((t) => t.id));
  const extraTabs: TabDescriptor[] = [];

  for (const tab of candidate.tabs) {
    if (
      tab.id === RUN_TAB.id ||
      tab.id === ROSTER_TAB.id ||
      tab.id === HALL_OF_FAME_TAB.id ||
      tab.kind === "run" ||
      tab.kind === "roster" ||
      tab.kind === "hallOfFame"
    ) {
      continue;
    }
    if (seen.has(tab.id)) {
      continue;
    }
    seen.add(tab.id);
    extraTabs.push(tab);
  }

  const tabs: TabDescriptor[] = [...pinnedTabs, ...extraTabs];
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
  options: TabReducerOptions = {},
): TabWorkspaceState {
  const pinHallOfFame = Boolean(options.pinHallOfFame);

  switch (action.type) {
    case "OPEN_TAB": {
      const incoming =
        action.tab.kind === "run" || action.tab.id === RUN_TAB.id
          ? { ...RUN_TAB, label: action.tab.label || RUN_TAB.label }
          : action.tab.kind === "roster" || action.tab.id === ROSTER_TAB.id
            ? { ...ROSTER_TAB, label: action.tab.label || ROSTER_TAB.label }
            : action.tab.kind === "hallOfFame" || action.tab.id === HALL_OF_FAME_TAB.id
              ? { ...HALL_OF_FAME_TAB, label: action.tab.label || HALL_OF_FAME_TAB.label }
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

      if (incoming.id === HALL_OF_FAME_TAB.id) {
        const rosterIndex = state.tabs.findIndex((t) => t.id === ROSTER_TAB.id);
        const insertAt = rosterIndex !== -1 ? rosterIndex + 1 : state.tabs.length;
        const nextTabs = [
          ...state.tabs.slice(0, insertAt),
          incoming,
          ...state.tabs.slice(insertAt),
        ];
        return {
          tabs: nextTabs,
          activeTabId: incoming.id,
        };
      }

      if (
        action.replaceActive &&
        state.activeTabId !== RUN_TAB.id &&
        state.activeTabId !== ROSTER_TAB.id &&
        state.activeTabId !== HALL_OF_FAME_TAB.id
      ) {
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
      if (
        action.tabId === RUN_TAB.id ||
        action.tabId === ROSTER_TAB.id ||
        (pinHallOfFame && action.tabId === HALL_OF_FAME_TAB.id)
      ) {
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
      return normalizeWorkspaceState(action.state, pinHallOfFame);
    }

    case "SYNC_PINNED_TABS": {
      const next = normalizeWorkspaceState(state, action.pinHallOfFame);
      return areWorkspacesEqual(state, next) ? state : next;
    }

    case "RESET": {
      return normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame);
    }
  }
}

const TAB_STORAGE_PREFIX = "lockelab:tabs:v1:";
const LEGACY_TAB_STORAGE_PREFIX = "catchem:tabs:v1:";

function getTabStorageKey(runId: string): string {
  return `${TAB_STORAGE_PREFIX}${runId}`;
}

function getLegacyTabStorageKey(runId: string): string {
  return `${LEGACY_TAB_STORAGE_PREFIX}${runId}`;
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

export function loadPersistedTabs(
  runId: string,
  pinHallOfFame = false,
): TabWorkspaceState | null {
  return loadJson(
    getTabStorageKey(runId),
    (raw) => {
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return null;
        const record = parsed as Record<string, unknown>;
        if (!Array.isArray(record.tabs) || typeof record.activeTabId !== "string") {
          return null;
        }
        return normalizeWorkspaceState(
          {
            tabs: record.tabs.filter(isTabDescriptor),
            activeTabId: record.activeTabId,
          },
          pinHallOfFame,
        );
      } catch {
        return null;
      }
    },
    getLegacyTabStorageKey(runId),
  );
}

function savePersistedTabs(runId: string, state: TabWorkspaceState): void {
  saveJson(getTabStorageKey(runId), {
    tabs: state.tabs,
    activeTabId: state.activeTabId,
  });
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
  pinHallOfFame: boolean;
  workspace: TabWorkspaceState;
}

type InternalProviderAction =
  | TabAction
  | {
      type: "HYDRATE_RUN";
      runId: string | null;
      pinHallOfFame: boolean;
      workspace: TabWorkspaceState;
    }
  | {
      type: "SET_PIN_HALL_OF_FAME";
      pinHallOfFame: boolean;
    };

function internalProviderReducer(
  state: InternalProviderState,
  action: InternalProviderAction,
): InternalProviderState {
  if (action.type === "HYDRATE_RUN") {
    return {
      ownerRunId: action.runId,
      pinHallOfFame: action.pinHallOfFame,
      workspace: normalizeWorkspaceState(action.workspace, action.pinHallOfFame),
    };
  }
  if (action.type === "SET_PIN_HALL_OF_FAME") {
    const nextWorkspace = tabReducer(state.workspace, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame: action.pinHallOfFame,
    });
    if (
      state.pinHallOfFame === action.pinHallOfFame &&
      nextWorkspace === state.workspace
    ) {
      return state;
    }
    return {
      ownerRunId: state.ownerRunId,
      pinHallOfFame: action.pinHallOfFame,
      workspace: nextWorkspace,
    };
  }
  const nextWorkspace = tabReducer(state.workspace, action, {
    pinHallOfFame: state.pinHallOfFame,
  });
  if (nextWorkspace === state.workspace) {
    return state;
  }
  return {
    ownerRunId: state.ownerRunId,
    pinHallOfFame: state.pinHallOfFame,
    workspace: nextWorkspace,
  };
}

export interface TabProviderProps {
  runId: string | null;
  gameId: string | null;
  pinHallOfFame?: boolean;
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
  pinHallOfFame = false,
  resolveLabel,
  onLongPressNewTab,
  children,
}: TabProviderProps): ReactElement {
  const [internalState, dispatch] = useReducer(internalProviderReducer, {
    ownerRunId: null,
    pinHallOfFame,
    workspace: normalizeWorkspaceState(INITIAL_TAB_STATE, pinHallOfFame),
  });

  const pinHallOfFameRef = useRef(pinHallOfFame);
  pinHallOfFameRef.current = pinHallOfFame;

  const resolveLabelRef = useRef(resolveLabel);
  resolveLabelRef.current = resolveLabel;

  const onLongPressNewTabRef = useRef(onLongPressNewTab);
  onLongPressNewTabRef.current = onLongPressNewTab;

  const workspaceRef = useRef(internalState.workspace);
  workspaceRef.current = internalState.workspace;

  const { newTabModifierHeldRef, longPressNewTabRef } = useNewTabGesture();

  const initialHashRef = useRef<string>(
    typeof window !== "undefined" ? window.location.hash : "",
  );
  const firstHashPairRef = useRef<string | null>(null);

  // Hydrate persisted tabs for the active run and apply initial URL hash if matching gameId.
  useEffect(() => {
    const shouldPinHof = pinHallOfFameRef.current;

    if (!runId) {
      if (firstHashPairRef.current !== null) {
        initialHashRef.current = "";
      }
      const emptyWorkspace = normalizeWorkspaceState(
        INITIAL_TAB_STATE,
        shouldPinHof,
      );
      workspaceRef.current = emptyWorkspace;
      dispatch({
        type: "HYDRATE_RUN",
        runId: null,
        pinHallOfFame: shouldPinHof,
        workspace: emptyWorkspace,
      });
      return;
    }

    let restored =
      loadPersistedTabs(runId, shouldPinHof) ??
      normalizeWorkspaceState(INITIAL_TAB_STATE, shouldPinHof);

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
            restored = tabReducer(
              restored,
              { type: "ACTIVATE_TAB", tabId: RUN_TAB.id },
              { pinHallOfFame: shouldPinHof },
            );
          } else if (decoded.kind === "roster") {
            restored = tabReducer(
              restored,
              { type: "ACTIVATE_TAB", tabId: ROSTER_TAB.id },
              { pinHallOfFame: shouldPinHof },
            );
          } else if (decoded.kind === "hallOfFame") {
            if (shouldPinHof) {
              restored = tabReducer(
                restored,
                { type: "ACTIVATE_TAB", tabId: HALL_OF_FAME_TAB.id },
                { pinHallOfFame: shouldPinHof },
              );
            }
          } else {
            const resolved =
              resolveLabelRef.current?.(decoded.kind, decoded.slug) ??
              decoded.slug;
            restored = tabReducer(
              restored,
              {
                type: "OPEN_TAB",
                tab: {
                  id: makeTabId(decoded.kind, decoded.slug),
                  kind: decoded.kind,
                  slug: decoded.slug,
                  label: resolved,
                },
              },
              { pinHallOfFame: shouldPinHof },
            );
          }
        }
      }
    }

    workspaceRef.current = restored;
    dispatch({
      type: "HYDRATE_RUN",
      runId,
      pinHallOfFame: shouldPinHof,
      workspace: restored,
    });

    const activeTab =
      restored.tabs.find((t) => t.id === restored.activeTabId) ??
      restored.tabs[0] ??
      RUN_TAB;
    replaceTabHistory(activeTab, runId, gameId);
  }, [runId, gameId]);

  // Keep the pinned Hall of Fame tab in sync if Champion status changes mid-run.
  useEffect(() => {
    const current = workspaceRef.current;
    const next = tabReducer(current, {
      type: "SYNC_PINNED_TABS",
      pinHallOfFame,
    });
    if (next !== current) {
      workspaceRef.current = next;
      if (!pinHallOfFame && current.activeTabId === HALL_OF_FAME_TAB.id) {
        const fallback =
          next.tabs.find((t) => t.id === next.activeTabId) ?? RUN_TAB;
        replaceTabHistory(fallback, runId, gameId);
      }
    }
    dispatch({ type: "SET_PIN_HALL_OF_FAME", pinHallOfFame });
  }, [pinHallOfFame, runId, gameId]);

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
        } else if (
          eventState.tab.kind === "roster" ||
          eventState.tab.id === ROSTER_TAB.id
        ) {
          dispatch({ type: "ACTIVATE_TAB", tabId: ROSTER_TAB.id });
        } else if (
          eventState.tab.kind === "hallOfFame" ||
          eventState.tab.id === HALL_OF_FAME_TAB.id
        ) {
          if (pinHallOfFameRef.current) {
            dispatch({ type: "ACTIVATE_TAB", tabId: HALL_OF_FAME_TAB.id });
          }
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
      if (decoded.kind === "roster") {
        dispatch({ type: "ACTIVATE_TAB", tabId: ROSTER_TAB.id });
        return;
      }
      if (decoded.kind === "hallOfFame") {
        if (pinHallOfFameRef.current) {
          dispatch({ type: "ACTIVATE_TAB", tabId: HALL_OF_FAME_TAB.id });
        }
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

  const actions = useMemo(() => {
    const activateTab = (tabId: string): void => {
      const current = workspaceRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (!target || current.activeTabId === tabId) {
        return;
      }

      const next = tabReducer(
        current,
        { type: "ACTIVATE_TAB", tabId },
        { pinHallOfFame: pinHallOfFameRef.current },
      );
      workspaceRef.current = next;
      dispatch({ type: "ACTIVATE_TAB", tabId });
      pushTabHistory(target, runId, gameId);
    };

    return {
      openTab: (
        kind: TabKind,
        slug: string,
        label: string,
        options?: OpenTabOptions,
      ): void => {
        const tab: TabDescriptor =
          kind === "run"
            ? RUN_TAB
            : kind === "roster"
              ? ROSTER_TAB
              : kind === "hallOfFame"
                ? HALL_OF_FAME_TAB
                : { id: makeTabId(kind, slug), kind, slug, label };

        const triggeredByLongPress = longPressNewTabRef.current;
        longPressNewTabRef.current = false;

        const openInNewTab =
          Boolean(options?.newTab) ||
          newTabModifierHeldRef.current ||
          triggeredByLongPress;
        const replaceActive = !openInNewTab;

        const current = workspaceRef.current;
        const wasAlreadyOpen = current.tabs.some((t) => t.id === tab.id);
        const next = tabReducer(
          current,
          {
            type: "OPEN_TAB",
            tab,
            replaceActive,
          },
          { pinHallOfFame: pinHallOfFameRef.current },
        );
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
      activateTab,
      closeTab: (tabId: string): void => {
        const current = workspaceRef.current;
        const next = tabReducer(
          current,
          { type: "CLOSE_TAB", tabId },
          { pinHallOfFame: pinHallOfFameRef.current },
        );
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
      openRunTab: (): void => {
        activateTab(RUN_TAB.id);
      },
    };
  }, [runId, gameId, longPressNewTabRef, newTabModifierHeldRef]);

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
      ...actions,
    }),
    [tabs, activeTab, activeTabId, actions],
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
