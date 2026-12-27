import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import { BattlePrepStickyNote } from "./components/BattlePrepStickyNote";
import type { CalcTrainerQueue } from "./components/DamageCalcWorkspace";
import type { EndRunCleanupOptions } from "./components/EndRunModal";
import { ErrorBoundary, ViewErrorFallback } from "./components/ErrorBoundary";
import { Footer } from "./components/Footer";
import type { LegalSection } from "./components/LegalModal";
import type { WalkthroughShortcutAction } from "./components/KeyboardShortcutsModal";
import { MobileOmniPillDock } from "./components/MobileOmniPillDock";
import { MobileSwipePreviewTracker } from "./components/MobileSwipePreviewTracker";
import type { NewRunPreset } from "./components/NewRunModal";
import { PwaUpdateToast } from "./components/PwaUpdateToast";
import { RunWorkspaceHeader } from "./components/RunWorkspaceHeader";
import type { EditorCommitPayload, EditorDraftController } from "./components/SaveEditorWorkspace";
import type { AcceptedImportPayload, StagedImportCandidate } from "./components/SaveImportModal";
import { isSaveMonitorAttentionStatus, SaveMonitorBar, SaveMonitorPill } from "./components/SaveMonitorBar";
import { TabBar } from "./components/TabBar";
import { isPinnedTab } from "./components/tabIcons";
import { TopBar, type WorkspaceMode } from "./components/TopBar";
import type { UpNextBossNotice } from "./components/UpNextBossToast";
import { FOCUS_RING, ViewLoadingFallback } from "./components/ui";
import {
  buildDerivedDexIndex, formatRivalDisplayName, formatTrainerDisplayName, getActiveLevelCapInfo, getBadgesEarned,
  getNextBoss, getTotalBadges, getTrainerRouteQueue, getUpNextBossAfterDefeat, hasDefeatedChampion,
  isBossVictoryPromptEligible, isChampionBoss, isFinalChampionBoss, summarizeRunCounts,
  type DerivedDexIndex,
} from "./data/dex";
import { forgetProvider, lastProvider, providerLabel, rememberProvider } from "./sync/ProviderBrand";
import { authErrorMessage } from "./sync/authError";
import { useCloudSave } from "./sync/useCloudSave";
import { useCloud } from "./sync/context";
import { SYNC_NOTICE_EVENT } from "./sync/useCloudRuns";
import { isSyncEligible, suggestNextRunName } from "./data/catalog";
import { buildFeedbackUrl } from "./data/feedback";
import { fetchGameBundle } from "./data/loader";
import { saveLifecycleStore } from "./data/save/lifecycle";
import { deleteMonitorPref } from "./data/save/monitorPrefs";
import type { OmnisearchIndex } from "./data/search";
import { markWhatsNewSeen, shouldAutoShowWhatsNew, type WhatsNewActionId } from "./data/whatsNew";
import {
  DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS,
  getRunExportFilename,
  serializeRunExport,
  type RunSummaryExportOptions,
} from "./data/winningRunExport";
import { buildMobileSwipeDestinations, type MobileSwipeDestination } from "./hooks/swipeMath";
import { useAppShortcuts } from "./hooks/useAppShortcuts";
import { useGameBundle } from "./hooks/useGameBundle";
import { useOverlayHistory } from "./hooks/useOverlayHistory";
import {
  clearLinkedSaveFileForRun,
  useSaveFileHandle,
  type FileSystemFileHandleLike,
} from "./hooks/useSaveFileHandle";
import { useSaveMonitor, type AutoSyncCommitPayload } from "./hooks/useSaveMonitor";
import { useToastSwipeDismiss } from "./hooks/useToastSwipeDismiss";
import { isPlainObject } from "./state/guards";
import { RunProvider, useRunStore } from "./state/runStore";
import { SettingsProvider, useSettingsStore } from "./state/settingsStore";
import { PrototypeProvider, usePrototype } from "./prototype/prototypeContext";
import { PrototypeSwitcher } from "./prototype/PrototypeSwitcher";
import { downloadJsonFile } from "./state/storage";
import { TabProvider, useTabStore } from "./state/tabStore";
import type { GameBundle } from "./types/bundle";
import { BOSSES_TAB, ENCOUNTERS_TAB, getRunAttemptNumber, ROSTER_TAB, type EndedRunOutcome, type EndedRunRecord, type RunState, type TabKind } from "./types/run";
import { preloadWorkspaces } from "./utils/preloadWorkspaces";
import { RunView } from "./views/RunView";

const lazyNamed = <K extends string, T extends Record<K, ComponentType<any>>>(loader: () => Promise<T>, name: K) => lazy(() => loader().then((m) => ({ default: m[name] })));
const D = () => import("./components/KeyboardShortcutsModal");
const R = () => import("./views/ReferenceViews");
const loadBosses = () => import("./views/BossesView");
const loadRoster = () => import("./views/RosterView");
const loadCalc = () => import("./components/DamageCalcWorkspace");
const DamageCalcWorkspace = lazyNamed(loadCalc, "DamageCalcWorkspace");
const SaveEditorWorkspace = lazyNamed(() => import("./components/SaveEditorWorkspace"), "SaveEditorWorkspace");
const SaveImportModal = lazyNamed(() => import("./components/SaveImportModal"), "SaveImportModal");
const NewRunModal = lazyNamed(() => import("./components/NewRunModal"), "NewRunModal");
const EncounterModal = lazyNamed(() => import("./components/EncounterModal"), "EncounterModal");
const PokemonSetModal = lazyNamed(() => import("./components/PokemonSetModal"), "PokemonSetModal");
const BossVictoryModal = lazyNamed(() => import("./components/BossVictoryModal"), "BossVictoryModal");
const HallOfFameModal = lazyNamed(() => import("./components/HallOfFameModal"), "HallOfFameModal");
const EndRunModal = lazyNamed(() => import("./components/EndRunModal"), "EndRunModal");
const AccountDrawer = lazyNamed(() => import("./sync/AccountDrawer"), "AccountDrawer");
const CloudPrompts = lazyNamed(() => import("./sync/CloudPanel"), "CloudPrompts");
const SettingsDrawer = lazyNamed(() => import("./components/SettingsDrawer"), "SettingsDrawer");
const KeyboardShortcutsModal = lazyNamed(D, "KeyboardShortcutsModal");
const ShortcutsWalkthrough = lazyNamed(D, "ShortcutsWalkthrough");
const LegalModal = lazyNamed(() => import("./components/LegalModal"), "LegalModal");
const WhatsNewModal = lazyNamed(() => import("./components/WhatsNewModal"), "WhatsNewModal");
const OmnisearchModal = lazyNamed(() => import("./components/OmnisearchModal"), "OmnisearchModal");
const MobileTabSwitcherSheet = lazyNamed(() => import("./components/MobileTabSwitcherSheet"), "MobileTabSwitcherSheet");
const UpNextBossToast = lazyNamed(() => import("./components/UpNextBossToast"), "UpNextBossToast");
const RosterView = lazyNamed(loadRoster, "RosterView");
const BossesView = lazyNamed(loadBosses, "BossesView");
const PokemonView = lazyNamed(() => import("./views/PokemonView"), "PokemonView");
const LocationView = lazyNamed(() => import("./views/LocationView"), "LocationView");
const TrainerView = lazyNamed(() => import("./views/TrainerView"), "TrainerView");
const HallOfFameView = lazyNamed(() => import("./views/HallOfFameView"), "HallOfFameView");
const NewTabView = lazyNamed(() => import("./views/NewTabView"), "NewTabView");
const REFERENCE_VIEWS = { move: lazyNamed(R, "MoveView"), type: lazyNamed(R, "TypeView"), item: lazyNamed(R, "ItemView"), ability: lazyNamed(R, "AbilityView") } as const;

interface ToastMessage { kind: "info" | "error"; text: string; durationMs?: number }
type WorkspaceOverlay =
  | { kind: "none" } | { kind: "account" | "backups" } | { kind: "settings" } | { kind: "tabSwitcher" } | { kind: "shortcuts" } | { kind: "whatsNew" }
  | { kind: "search"; openNewTab?: boolean } | { kind: "encounter"; locationId: string } | { kind: "pokemonSet"; locationId: string }
  | {
      kind: "saveImport";
      manualOnly?: boolean;
      initialFile?: File | null;
      initialHandle?: FileSystemFileHandleLike | null;
      initialCandidate?: StagedImportCandidate | null;
    }
  | {
      kind: "bossVictory";
      trainerId: string;
      isEditing: boolean;
      pendingUpNext?: UpNextBossNotice | null;
      queue?: string[];
      queueIndex?: number;
    }
  | { kind: "hallOfFame"; championTrainerId: string | null }
  | { kind: "endRun"; initialOutcome?: EndedRunOutcome; initialTrainerId?: string | null };

function collectNewlyDefeatedBossIds(prevRun: RunState, updatedRun: RunState, bundle: GameBundle): string[] {
  const orderOf = (t: GameBundle["trainers"][string]): number =>
    t.story_order ?? (t.boss_order != null ? t.boss_order * 10 : 9999);
  return Object.keys(updatedRun.beatenTrainers)
    .filter((id) => {
      if (prevRun.beatenTrainers[id]?.beaten || !updatedRun.beatenTrainers[id]?.beaten) return false;
      const trainer = bundle.trainers[id];
      return Boolean(trainer && isBossVictoryPromptEligible(trainer));
    })
    .sort((a, b) => {
      const ta = bundle.trainers[a]!;
      const tb = bundle.trainers[b]!;
      const diff = orderOf(ta) - orderOf(tb);
      return diff !== 0 ? diff : (ta.badge_number ?? 99) - (tb.badge_number ?? 99);
    });
}

function resolveEntityLabel(b: GameBundle, kind: TabKind, slug: string): string | null {
  if (kind === "run") return "Encounters";
  if (kind === "bosses") return "Bosses";
  if (kind === "roster") return "Roster";
  if (kind === "hallOfFame") return "Hall of Fame";
  if (kind === "new") return "New tab";
  if (kind === "trainer") return b.trainers[slug] ? formatTrainerDisplayName(b.trainers[slug]) : null;
  return { pokemon: b.pokemon[slug]?.display_name, location: b.locations[slug]?.name, move: b.moves[slug]?.name, type: b.types[slug]?.name, item: b.items[slug]?.name, ability: b.abilities[slug]?.name }[kind] ?? null;
}

export interface WorkspaceShellProps {
  bundle: GameBundle; dexIndex: DerivedDexIndex; activeRun: RunState;
  isLegalModalOpen: boolean; isNewRunOpen: boolean;
  pendingEndRun?: boolean; onConsumePendingEndRun?: () => void;
  onOpenEndRunForRunId?: (runId: string) => void;
  onOpenNewRun: (preset?: NewRunPreset | null) => void; onImportRunFile: (file: File) => void;
  onExportRun: () => void; onExportAllRuns: () => void; onOpenLegal: (section?: LegalSection) => void;
  onShowToast: (kind: ToastMessage["kind"], text: string) => void;
}

export function WorkspaceShell({
  bundle, dexIndex, activeRun, isLegalModalOpen, isNewRunOpen,
  pendingEndRun, onConsumePendingEndRun, onOpenEndRunForRunId,
  onOpenNewRun, onImportRunFile, onExportRun, onExportAllRuns, onOpenLegal, onShowToast,
}: WorkspaceShellProps): ReactElement {
  const {
    runs, createRun, selectRun, renameRun, deleteRun, setRules, upsertEncounter, deleteEncounter,
    setPokemonStatus, swapPartyMember, reorderParty, evolveEncounter,
    setTrainerBeaten, setTrainerPrepNotes, setTrainerVictoryDetails, setHallOfFame, setEndedRun, clearEndedRun, saveLocalArchiveCopy,
    addCustomLocation, removeCustomLocation, syncRunFromSave, importRunState,
  } = useRunStore();
  const {
    canUseNativePicker,
    canWriteLinkedFile,
    linkedFileName,
    linkedHandle,
    storedHandleFileName,
    permissionStatus,
    pickSaveFileCandidate,
    extractSaveFileCandidateFromDrop,
    commitLinkedSaveFile,
    reconnectStoredHandle,
    readLinkedSaveFile,
    writeLinkedSaveFile,
    clearLinkedSaveFile,
  } = useSaveFileHandle(activeRun.id);
  const { tabs, activeTab, activeTabId, openTab, activateTab, closeTab, closeClosableTabs, subscribePopTab } = useTabStore();
  const { isCompact, settings } = useSettingsStore();

  const acceptedSave = useSyncExternalStore(
    useCallback((listener) => saveLifecycleStore.subscribe(activeRun.id, listener), [activeRun.id]),
    useCallback(() => saveLifecycleStore.getAcceptedSave(activeRun.id), [activeRun.id]),
    () => null,
  );
  const acceptedSaveRevision = useSyncExternalStore(
    useCallback((listener) => saveLifecycleStore.subscribe(activeRun.id, listener), [activeRun.id]),
    useCallback(() => saveLifecycleStore.getRevision(activeRun.id), [activeRun.id]),
    () => 0,
  );

  useEffect(() => {
    saveLifecycleStore.setActiveRunId(activeRun.id);
  }, [activeRun.id]);

  useEffect(() => preloadWorkspaces([loadBosses, loadRoster, loadCalc]), []);

  const [hasEditorDraft, setHasEditorDraft] = useState(false);
  const [isEditorExportOpen, setIsEditorExportOpen] = useState(false);
  useEffect(() => {
    if (!hasEditorDraft) return;
    // Provider sign-in navigates away from the app, including when linking.
    const protectDraft = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [hasEditorDraft]);
  const editorDraftControllerRef = useRef<EditorDraftController | null>(null);
  const quickResyncReqIdRef = useRef(0);
  const activeRunRef = useRef(activeRun);
  activeRunRef.current = activeRun;
  const activeRunIdRef = useRef(activeRun.id);
  activeRunIdRef.current = activeRun.id;

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("tracker");
  const [hasOpenedCalc, setHasOpenedCalc] = useState(false);
  const [hasOpenedEditor, setHasOpenedEditor] = useState(false);
  const [hasOpenedSearch, setHasOpenedSearch] = useState(false);
  const [searchBuilder, setSearchBuilder] = useState<((b: GameBundle) => OmnisearchIndex) | null>(null);
  const [overlay, setOverlay] = useState<WorkspaceOverlay>({ kind: "none" });
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const { surface: protoSurface, protoTab } = usePrototype();
  useEffect(() => {
    if (protoTab === "editor") {
      setHasOpenedEditor(true);
      setWorkspaceMode("editor");
      return;
    }
    if (protoTab === "calc") {
      setHasOpenedCalc(true);
      setWorkspaceMode("calc");
      return;
    }
    const targetId =
      protoTab === "pokemon"
        ? "pokemon:gabite"
        : protoTab === "bosses"
          ? BOSSES_TAB.id
          : protoTab === "roster"
            ? "roster"
            : ENCOUNTERS_TAB.id;
    setWorkspaceMode("tracker");
    window.setTimeout(() => activateTab(targetId), 0);
  }, [protoTab, activateTab]);
  useEffect(() => {
    if (protoSurface === "search") {
      setHasOpenedSearch(true);
      setOverlay({ kind: "search" });
    } else if (protoSurface === "settings") {
      setOverlay({ kind: "settings" });
    } else if (protoSurface === "deck") {
      setOverlay({ kind: "tabSwitcher" });
    } else if (protoSurface === "none") {
      setOverlay((prev) =>
        prev.kind === "search" || prev.kind === "settings" || prev.kind === "tabSwitcher"
          ? { kind: "none" }
          : prev,
      );
    }
  }, [protoSurface]);
  const [upNextNotice, setUpNextNotice] = useState<UpNextBossNotice | null>(null);
  const [calcTarget, setCalcTarget] = useState<{ trainerId: string | null; partyIndex?: number; trainerQueue?: CalcTrainerQueue | null }>({ trainerId: null });
  const [calcPlayerRequest, setCalcPlayerRequest] = useState<{ locationId: string; nonce: number } | null>(null);
  const [selectedRosterLocationId, setSelectedRosterLocationId] = useState<string | null>(null);
  const [rosterInspectorRequest, setRosterInspectorRequest] = useState<{ locationId: string; nonce: number } | null>(null);
  const [focusedBossRequest, setFocusedBossRequest] = useState<{ trainerId: string; seq: number } | null>(null);
  const [isWalkthroughOpen, setIsWalkthroughOpen] = useState(false);
  const [walkthroughTrigger, setWalkthroughTrigger] = useState<{ action: WalkthroughShortcutAction; seq: number } | null>(null);
  const [walkthroughStepAction, setWalkthroughStepAction] = useState<WalkthroughShortcutAction | null>(null);
  const [tabTransition, setTabTransition] = useState<{ dir: "prev" | "next"; seq: number } | null>(null);
  const workspaceSwipeContainerRef = useRef<HTMLDivElement | null>(null);
  const workspaceSwipeContentRef = useRef<HTMLDivElement | null>(null);

  const includeEditorInMobile = workspaceMode === "editor";
  const mobileDestinations = useMemo(
    () => buildMobileSwipeDestinations(tabs, includeEditorInMobile),
    [tabs, includeEditorInMobile],
  );
  const activeMobileDestinationId =
    workspaceMode === "calc"
      ? "mode:calc"
      : workspaceMode === "editor"
        ? "mode:editor"
        : `tab:${activeTabId}`;

  const runDirectionalTransition = useCallback(
    (dir: "prev" | "next" | undefined, releaseDx: number, commit: () => void) => {
      const clearInlineTransform = (): void => {
        const content = workspaceSwipeContentRef.current;
        if (content) {
          content.style.transition = "";
          content.style.transform = "";
          content.style.willChange = "";
        }
      };

      const reducedMotion =
        typeof window !== "undefined" &&
        Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

      if (!dir || reducedMotion || typeof document === "undefined") {
        clearInlineTransform();
        commit();
        return;
      }

      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { finished: Promise<void> };
      };
      const contentHeight = workspaceSwipeContainerRef.current?.offsetHeight ?? 0;
      const viewportHeight = window.innerHeight || 800;
      const canUseViewTransition =
        typeof doc.startViewTransition === "function" && contentHeight <= viewportHeight * 2.2;
      if (canUseViewTransition) {
        const root = document.documentElement;
        root.dataset.swipeTransition = dir;
        root.style.setProperty("--ce-swipe-offset-x", `${releaseDx}px`);
        try {
          const vt = doc.startViewTransition(() => {
            flushSync(() => {
              clearInlineTransform();
              commit();
            });
          });
          void vt.finished.finally(() => {
            delete root.dataset.swipeTransition;
            root.style.removeProperty("--ce-swipe-offset-x");
          });
          return;
        } catch {
          delete root.dataset.swipeTransition;
          root.style.removeProperty("--ce-swipe-offset-x");
        }
      }

      clearInlineTransform();
      commit();
      setTabTransition((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }));
    },
    [],
  );

  const navigateToDestination = useCallback(
    (target: MobileSwipeDestination, dirOverride?: "prev" | "next", releaseDx = 0) => {
      if (target.id === activeMobileDestinationId && !dirOverride) return;
      let dir = dirOverride;
      if (!dir) {
        const currentIdx = mobileDestinations.findIndex((d) => d.id === activeMobileDestinationId);
        const targetIdx = mobileDestinations.findIndex((d) => d.id === target.id);
        if (currentIdx !== -1 && targetIdx !== -1 && targetIdx !== currentIdx) {
          dir = targetIdx > currentIdx ? "next" : "prev";
        }
      }
      runDirectionalTransition(dir, releaseDx, () => {
        setOverlay({ kind: "none" });
        if (target.kind === "calc") {
          setWorkspaceMode("calc");
        } else if (target.kind === "editor") {
          setWorkspaceMode("editor");
        } else {
          setWorkspaceMode("tracker");
          activateTab(target.tab.id, { history: "replace" });
        }
      });
    },
    [activeMobileDestinationId, activateTab, mobileDestinations, runDirectionalTransition],
  );

  const closeOverlay = useCallback(() => setOverlay({ kind: "none" }), []);
  const openEncounterModal = useCallback((locationId: string) => setOverlay({ kind: "encounter", locationId }), []);
  const openPokemonSetModal = useCallback((locationId: string) => setOverlay({ kind: "pokemonSet", locationId }), []);
  const openCalc = useCallback((locationId?: string) => {
    if (locationId) setCalcPlayerRequest({ locationId, nonce: Date.now() });
    setWorkspaceMode("calc");
  }, []);
  const handleConsumeCalcPlayerRequest = useCallback(() => setCalcPlayerRequest(null), []);
  const openSaveImportModal = useCallback(
    () => setOverlay({ kind: "saveImport", initialFile: null, initialHandle: null, initialCandidate: null }),
    [],
  );
  const openManualSaveImportModal = useCallback(
    () => setOverlay({ kind: "saveImport", manualOnly: true }),
    [],
  );
  const openAccountOverlay = useCallback((kind: "account" | "backups") => setOverlay({ kind }), []);
  const openSearchOverlay = useCallback(() => setOverlay({ kind: "search", openNewTab: true }), []);
  const openSettingsOverlay = useCallback(() => setOverlay({ kind: "settings" }), []);
  const openTabSwitcherOverlay = useCallback(() => setOverlay({ kind: "tabSwitcher" }), []);
  const handleOpenNewRunNull = useCallback(() => onOpenNewRun(null), [onOpenNewRun]);
  const handleGoToRunTab = useCallback(() => {
    setWorkspaceMode("tracker");
    activateTab(ENCOUNTERS_TAB.id);
  }, [activateTab]);
  const handleGoToBossesTab = useCallback(() => {
    setWorkspaceMode("tracker");
    activateTab(BOSSES_TAB.id);
  }, [activateTab]);
  const handleGoToEncounters = useCallback(() => activateTab(ENCOUNTERS_TAB.id), [activateTab]);
  const handleOpenNewTabSearch = useCallback(() => {
    setWorkspaceMode("tracker");
    openTab("new", "", "New tab", { newTab: true });
  }, [openTab]);
  const handleActivateTrainerQueue = useCallback(
    (q: CalcTrainerQueue) => setCalcTarget((p) => ({ ...p, trainerQueue: q })),
    [],
  );
  const handleClearTrainerQueue = useCallback(
    () => setCalcTarget((p) => ({ ...p, trainerQueue: null })),
    [],
  );
  const handleNavigateDock = useCallback(
    (target: MobileSwipeDestination, dir?: "prev" | "next") => navigateToDestination(target, dir, 0),
    [navigateToDestination],
  );
  const handleNewTabSelect = useCallback(
    (k: TabKind, s: string, l: string) => openTab(k, s, l),
    [openTab],
  );
  const handleQuickResyncSave = useCallback(() => {
    const reqId = (quickResyncReqIdRef.current += 1);
    const targetRunId = activeRunIdRef.current;
    const targetHandle = linkedHandle;
    void readLinkedSaveFile().then(
      (f) => {
        if (reqId !== quickResyncReqIdRef.current || activeRunIdRef.current !== targetRunId) return;
        setOverlay({
          kind: "saveImport",
          initialFile: f ?? null,
          initialHandle: f ? targetHandle : null,
          initialCandidate: null,
        });
      },
      () => {
        if (reqId !== quickResyncReqIdRef.current || activeRunIdRef.current !== targetRunId) return;
        setOverlay({ kind: "saveImport", initialFile: null, initialHandle: null, initialCandidate: null });
      },
    );
  }, [linkedHandle, readLinkedSaveFile]);

  const cloud = useCloud();
  const wantsSave = overlay.kind === "saveImport"
    ? !overlay.manualOnly && !overlay.initialFile && !overlay.initialCandidate && !overlay.initialHandle
    : workspaceMode === "editor";
  const cloudSave = useCloudSave(cloud, activeRun,
    wantsSave && !acceptedSave && !linkedHandle && !storedHandleFileName && !hasEditorDraft,
  );
  const handleDeleteRunWithCleanup = useCallback(
    (runId: string) => {
      if (cloud?.enrolled.includes(runId)) {
        deleteRun(runId);
        return;
      }
      saveLifecycleStore.deleteRun(runId);
      clearLinkedSaveFileForRun(runId);
      deleteMonitorPref(runId);
      deleteRun(runId);
    },
    [cloud, deleteRun],
  );
  const handleEvolve = useCallback((locId: string, slug: string, validAbilities?: string[]) => evolveEncounter(locId, slug, validAbilities ?? bundle.pokemon[slug]?.abilities), [evolveEncounter, bundle.pokemon]);
  const notifyWalkthrough = useCallback((action: WalkthroughShortcutAction) => setWalkthroughTrigger((p) => ({ action, seq: (p?.seq ?? 0) + 1 })), []);

  const anyOverlayOpen = overlay.kind !== "none" || isLegalModalOpen || isNewRunOpen || isEditorExportOpen;

  const whatsNewCheckedRef = useRef(false);
  useEffect(() => {
    if (whatsNewCheckedRef.current) return;
    if (anyOverlayOpen || isWalkthroughOpen) return;
    whatsNewCheckedRef.current = true;
    if (!import.meta.env.DEV && shouldAutoShowWhatsNew({ hasExistingRuns: runs.length > 0 })) {
      setOverlay({ kind: "whatsNew" });
    }
  }, [anyOverlayOpen, isWalkthroughOpen, runs.length]);

  const handleCloseWhatsNew = useCallback(() => {
    markWhatsNewSeen();
    closeOverlay();
  }, [closeOverlay]);

  const handleWhatsNewAction = useCallback((actionId: WhatsNewActionId) => {
    if (actionId === "open-editor") setWorkspaceMode("editor");
    else if (actionId === "open-calc") setWorkspaceMode("calc");
    else if (actionId === "open-settings") setOverlay({ kind: "settings" });
    else if (actionId === "open-search") setOverlay({ kind: "search", openNewTab: false });
  }, []);

  useOverlayHistory(overlay.kind !== "none", closeOverlay);

  useEffect(
    () =>
      subscribePopTab(() => {
        setWorkspaceMode((mode) => (mode === "tracker" ? mode : "tracker"));
      }),
    [subscribePopTab],
  );

  const scrollViewKey = workspaceMode === "tracker" ? `tracker:${activeTabId}` : workspaceMode;
  const prevScrollViewKeyRef = useRef(scrollViewKey);
  useLayoutEffect(() => {
    if (prevScrollViewKeyRef.current === scrollViewKey) return;
    prevScrollViewKeyRef.current = scrollViewKey;
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [scrollViewKey]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.style.setProperty("--ce-mobile-bottom-offset", "5.5rem");
    return () => {
      document.documentElement.style.removeProperty("--ce-mobile-bottom-offset");
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const launchMode = params.get("mode");
    if (!launchMode) return;
    // This child effect runs before TabProvider's mount effect, which then
    // hydrates the persisted tab workspace (HYDRATE_RUN) and would overwrite an
    // activation made here. Defer tab activation to a macrotask so it lands
    // after hydration; no cleanup so StrictMode's simulated unmount (which runs
    // after the URL param is already stripped) cannot cancel it.
    const activateAfterHydration = (tabId: string): void => { window.setTimeout(() => activateTab(tabId), 0); };
    if (launchMode === "calc") setWorkspaceMode("calc");
    else if (launchMode === "editor") setWorkspaceMode("editor");
    else if (launchMode === "roster") {
      setWorkspaceMode("tracker");
      activateAfterHydration(ROSTER_TAB.id);
    } else if (launchMode === "tracker") {
      setWorkspaceMode("tracker");
      activateAfterHydration(ENCOUNTERS_TAB.id);
    }
    params.delete("mode");
    const nextSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", cleanUrl);
  }, [activateTab]);

  useEffect(() => {
    if (workspaceMode === "calc") setHasOpenedCalc(true);
    if (workspaceMode === "editor") setHasOpenedEditor(true);
  }, [workspaceMode]);
  const shouldBuildSearch = hasOpenedSearch || overlay.kind === "search" || activeTab.kind === "new";
  useEffect(() => {
    if (!shouldBuildSearch) return;
    if (!hasOpenedSearch) setHasOpenedSearch(true);
    if (!searchBuilder) void import("./data/search").then((m) => setSearchBuilder(() => m.buildOmnisearchIndex));
  }, [shouldBuildSearch, hasOpenedSearch, searchBuilder]);

  const omnisearchIndex = useMemo(() => (shouldBuildSearch && searchBuilder ? searchBuilder(bundle) : null), [bundle, shouldBuildSearch, searchBuilder]);

  const badgesEarned = useMemo(() => getBadgesEarned(dexIndex, activeRun.beatenTrainers), [dexIndex, activeRun.beatenTrainers]);
  const totalBadges = getTotalBadges(dexIndex);
  const nextBoss = useMemo(() => getNextBoss(dexIndex, activeRun.beatenTrainers, { bundle, run: activeRun }), [bundle, dexIndex, activeRun]);
  const levelCapInfo = useMemo(() => getActiveLevelCapInfo(bundle, dexIndex, activeRun), [bundle, dexIndex, activeRun]);

  const maybeQueueSyncedBossVictories = useCallback(
    (prevRun: RunState, updatedRun: RunState) => {
      if (!settings.promptBossVictoryTeam) return;
      const newlyDefeated = collectNewlyDefeatedBossIds(prevRun, updatedRun, bundle);
      if (newlyDefeated.length === 0) return;
      setOverlay({
        kind: "bossVictory",
        trainerId: newlyDefeated[0],
        isEditing: false,
        queue: newlyDefeated,
        queueIndex: 0,
      });
    },
    [bundle, settings.promptBossVictoryTeam],
  );

  const handleCommitAutoSync = useCallback(
    (payload: AutoSyncCommitPayload): number => {
      const record = saveLifecycleStore.acceptSave({
        runId: activeRun.id,
        fileName: payload.fileName,
        bytes: payload.bytes,
        sha256: payload.sha256,
        source: "auto-sync",
        hasPersistentLink: Boolean(payload.handle ?? linkedHandle),
        parsed: payload.parsed,
      });
      if (payload.updatedRun && payload.summaryLabel) {
        syncRunFromSave(payload.updatedRun, payload.summaryLabel);
        maybeQueueSyncedBossVictories(activeRun, payload.updatedRun);
      }
      return record.revision;
    },
    [activeRun, linkedHandle, maybeQueueSyncedBossVictories, syncRunFromSave],
  );

  const handleOpenImportWithCandidate = useCallback((candidate: StagedImportCandidate) => {
    setOverlay({
      kind: "saveImport",
      initialFile: null,
      initialHandle: candidate.handle,
      initialCandidate: candidate,
    });
  }, []);

  const saveMonitor = useSaveMonitor({
    run: activeRun,
    bundle,
    badgesEarned,
    canUseNativePicker,
    linkedHandle,
    linkedFileName,
    storedHandleFileName,
    permissionStatus,
    hasEditorDraft,
    onCommitAutoSync: handleCommitAutoSync,
    onReconnectStoredHandle: reconnectStoredHandle,
    onPickCandidateFile: pickSaveFileCandidate,
    onOpenImportWithCandidate: handleOpenImportWithCandidate,
    onCommitLinkedHandle: commitLinkedSaveFile,
    onNotify: onShowToast,
  });

  const handleAcceptImportSave = useCallback(
    (payload: AcceptedImportPayload) => {
      commitLinkedSaveFile(payload.handle);
      const record = saveLifecycleStore.acceptSave({
        runId: activeRun.id,
        fileName: payload.fileName,
        bytes: payload.bytes,
        sha256: payload.sha256,
        source: "manual-import",
        hasPersistentLink: Boolean(payload.handle),
        parsed: payload.parsed,
      });
      saveMonitor.notifyAcceptedAcrossTabs(activeRun.id, payload.sha256, record.revision, payload.fileName);
      if (payload.updatedRun) {
        syncRunFromSave(payload.updatedRun, payload.summaryLabel);
        maybeQueueSyncedBossVictories(activeRun, payload.updatedRun);
      } else {
        onShowToast("info", payload.summaryLabel);
      }
    },
    [activeRun, commitLinkedSaveFile, maybeQueueSyncedBossVictories, onShowToast, saveMonitor, syncRunFromSave],
  );

  const handleCreateSeparateRunFromSave = useCallback(
    (separateRun: RunState, payload: AcceptedImportPayload) => {
      const created = importRunState(separateRun);
      saveLifecycleStore.acceptSave({
        runId: created.id,
        fileName: payload.fileName,
        bytes: payload.bytes,
        sha256: payload.sha256,
        source: "manual-import",
        hasPersistentLink: false,
        parsed: payload.parsed,
      });
      onShowToast("info", payload.summaryLabel);
    },
    [importRunState, onShowToast],
  );

  const handleCommitEditorSave = useCallback(
    (payload: EditorCommitPayload) => {
      if (payload.separateRun) {
        handleCreateSeparateRunFromSave(payload.separateRun, {
          ...payload, handle: null, summaryLabel: payload.summaryLabel ?? "Created separate run",
        });
        return;
      }
      if (payload.linkAction.kind === "set") {
        commitLinkedSaveFile(payload.linkAction.handle);
      } else if (payload.linkAction.kind === "clear") {
        commitLinkedSaveFile(null);
      }
      const hasPersistentLink =
        payload.linkAction.kind === "set"
          ? true
          : payload.linkAction.kind === "clear"
            ? false
            : Boolean(linkedHandle);

      const record = saveLifecycleStore.acceptSave({
        runId: activeRun.id,
        fileName: payload.fileName,
        bytes: payload.bytes,
        sha256: payload.sha256,
        source:
          payload.mode === "write-linked"
            ? "editor-write"
            : payload.mode === "download-active"
              ? "editor-download-active"
              : "editor-open",
        hasPersistentLink,
        parsed: payload.parsed,
        markEditorHandled: payload.markEditorHandled,
      });

      if (payload.markEditorHandled) {
        saveMonitor.notifyEditorHandledAcrossTabs(activeRun.id, payload.sha256);
      }
      if (payload.mode === "download-active") {
        saveMonitor.pauseAfterActiveDownload(payload.fileName);
      } else if (payload.mode === "write-linked") {
        saveMonitor.notifyAcceptedAcrossTabs(activeRun.id, payload.sha256, record.revision, payload.fileName);
      }

      if (payload.updatedRun && payload.summaryLabel) {
        syncRunFromSave(payload.updatedRun, payload.summaryLabel);
      }
    },
    [activeRun.id, commitLinkedSaveFile, linkedHandle, saveMonitor, syncRunFromSave, handleCreateSeparateRunFromSave],
  );

  const handleDownloadDraftCopy = useCallback(() => {
    editorDraftControllerRef.current?.downloadDraftCopy();
  }, []);

  const handleDiscardDraftAndLoadIncoming = useCallback(() => {
    editorDraftControllerRef.current?.discardDraftAndLoadLatest();
    void saveMonitor.continuePendingAfterDraftDiscarded();
  }, [saveMonitor]);

  const { partyCount, caughtCount } = summarizeRunCounts(activeRun);

  const feedbackUrl = useMemo(
    () => buildFeedbackUrl({ gameId: bundle.meta.id, gameName: bundle.meta.name, workspaceMode, activeTab, badgesEarned, totalBadges, partyCount, caughtCount }),
    [bundle.meta.id, bundle.meta.name, workspaceMode, activeTab, badgesEarned, totalBadges, partyCount, caughtCount],
  );

  useAppShortcuts({
    tabs, activeTabId, workspaceMode, anyOverlayOpen,
    isSearchOpen: overlay.kind === "search" && !isLegalModalOpen && !isNewRunOpen && !isEditorExportOpen,
    isWalkthroughOpen, walkthroughStepAction,
    onSetWorkspaceMode: setWorkspaceMode, onActivateTab: activateTab, onOpenTab: openTab, onCloseTab: closeTab,
    onToggleSearch: () => setOverlay((p) => (p.kind === "search" ? { kind: "none" } : (notifyWalkthrough("search"), { kind: "search", openNewTab: true }))),
    onOpenSearch: () => setOverlay({ kind: "search", openNewTab: true }),
    onOpenSettings: () => setOverlay({ kind: "settings" }),
    onOpenShortcuts: () => setOverlay({ kind: "shortcuts" }),
    onNotifyWalkthrough: notifyWalkthrough,
  });

  const handleOpenBossInBossesTab = useCallback(
    (trainerId: string) => {
      setWorkspaceMode("tracker");
      setFocusedBossRequest({ trainerId, seq: Date.now() });
      activateTab(BOSSES_TAB.id);
    },
    [activateTab],
  );

  const handleOpenInRoster = useCallback(
    (locationId: string) => {
      setWorkspaceMode("tracker");
      setSelectedRosterLocationId(locationId);
      setRosterInspectorRequest({ locationId, nonce: Date.now() });
      activateTab(ROSTER_TAB.id);
    },
    [activateTab],
  );
  const handleConsumeRosterInspectorRequest = useCallback(() => setRosterInspectorRequest(null), []);

  const handleOpenCalcForTrainer = useCallback((trainerId: string, partyIndex?: number) => {
    setCalcTarget({ trainerId, partyIndex, trainerQueue: getTrainerRouteQueue(bundle, dexIndex, activeRun, trainerId) });
    setWorkspaceMode("calc");
  }, [activeRun, bundle, dexIndex]);

  const handleOpenCalcForRoute = useCallback((locationName: string, trainerIds: string[], startTrainerId?: string) => {
    const firstUnbeaten = trainerIds.find((id) => !activeRun.beatenTrainers[id]?.beaten);
    setCalcTarget({ trainerId: startTrainerId ?? firstUnbeaten ?? trainerIds[0] ?? null, partyIndex: 0, trainerQueue: { title: locationName, trainerIds } });
    setWorkspaceMode("calc");
  }, [activeRun.beatenTrainers]);

  const handleOpenTabAndReturnToTracker = useCallback((kind: TabKind, slug: string, label: string) => {
    const curOverlay = overlayRef.current;
    openTab(kind, slug, label, curOverlay.kind === "search" && curOverlay.openNewTab ? { newTab: true } : undefined);
    setOverlay({ kind: "none" });
    setWorkspaceMode("tracker");
  }, [openTab]);

  const handleExportWinningRun = useCallback((options: RunSummaryExportOptions, runOverride?: RunState) => {
    const targetRun = runOverride ?? activeRunRef.current;
    downloadJsonFile(getRunExportFilename(bundle, targetRun), serializeRunExport(targetRun, options));
  }, [bundle]);
  const handleExportWinningRunDefault = useCallback(
    (opts: RunSummaryExportOptions) => handleExportWinningRun(opts),
    [handleExportWinningRun],
  );

  const handleOpenHallOfFameTab = useCallback(() => {
    setWorkspaceMode("tracker");
    openTab("hallOfFame", "", activeRun.endedRun ? "Run Summary" : "Hall of Fame", { newTab: true });
  }, [activeRun.endedRun, openTab]);
  const handleOpenHallOfFameModal = useCallback(() => {
    const beatenChamps = dexIndex.bosses.filter(({ id, trainer }) => isChampionBoss(trainer) && Boolean(activeRun.beatenTrainers[id]?.beaten));
    const champ = beatenChamps[beatenChamps.length - 1];
    setOverlay({ kind: "hallOfFame", championTrainerId: activeRun.hallOfFame?.championTrainerId ?? champ?.id ?? null });
  }, [activeRun.beatenTrainers, activeRun.hallOfFame?.championTrainerId, dexIndex.bosses]);
  const handleOpenEndRunModal = useCallback((initialOutcome?: EndedRunOutcome, initialTrainerId?: string | null) => {
    setOverlay({ kind: "endRun", initialOutcome, initialTrainerId: initialTrainerId ?? null });
  }, []);
  const handleWipedHere = useCallback((trainerId: string) => {
    handleOpenEndRunModal("whiteout", trainerId);
  }, [handleOpenEndRunModal]);
  const handleEditEndedRun = useCallback(() => {
    handleOpenEndRunModal();
  }, [handleOpenEndRunModal]);
  const handleEndRunFromTopBar = useCallback((runId: string) => {
    if (runId === activeRunIdRef.current) handleOpenEndRunModal();
    else onOpenEndRunForRunId?.(runId);
  }, [handleOpenEndRunModal, onOpenEndRunForRunId]);
  const handleGoToLevelCapTrainer = useMemo(() => {
    if (!levelCapInfo) return undefined;
    const trainerId = levelCapInfo.trainerId;
    const trainerLabel = formatTrainerDisplayName(levelCapInfo.trainer);
    return () => {
      setWorkspaceMode("tracker");
      openTab("trainer", trainerId, trainerLabel);
    };
  }, [levelCapInfo, openTab]);
  const handleStartNextAttempt = useCallback((attemptOverride?: number) => {
    const currentAttempt = attemptOverride ?? getRunAttemptNumber(activeRun);
    const nextAttempt = currentAttempt + 1;
    const nextName = suggestNextRunName(bundle.meta.name, activeRun.gameId, runs, nextAttempt);
    createRun(activeRun.gameId, nextName, [...activeRun.rules], nextAttempt);
    onShowToast("info", `Started "${nextName}" (Attempt #${nextAttempt}) with the same rules.`);
  }, [activeRun.gameId, activeRun.rules, bundle.meta.name, createRun, onShowToast, runs]);
  const handleStartNextAttemptDefault = useCallback(() => {
    handleStartNextAttempt();
  }, [handleStartNextAttempt]);
  const handleResumeEndedRun = useCallback(() => {
    clearEndedRun();
    setWorkspaceMode("tracker");
    activateTab(ENCOUNTERS_TAB.id);
    onShowToast("info", `Resumed "${activeRun.name}".`);
  }, [activateTab, activeRun.name, clearEndedRun, onShowToast]);
  const handleConfirmEndRun = useCallback(async (
    record: EndedRunRecord,
    attemptNumber: number,
    cleanup: EndRunCleanupOptions,
    nextAction: "summary" | "next-attempt",
  ) => {
    const finalizedRun: RunState = { ...activeRun, attemptNumber, endedRun: record };
    delete finalizedRun.hallOfFame;

    if (cleanup.unlinkLocalSave) {
      clearLinkedSaveFile();
    }
    if (cleanup.wipeCloudBackup && cloud?.accountId && !cleanup.backupAlreadyWiped) {
      try {
        const [{ inspectBackup, transfer }, { removeBackup }, { cancelBackup }] = await Promise.all([
          import("./sync/backupSession"),
          import("./sync/backup"),
          import("./sync/pendingBackup"),
        ]);
        await cancelBackup(cloud.accountId, activeRun.id);
        const { info } = await inspectBackup(cloud.accountId, activeRun.id);
        if (info) await removeBackup(activeRun.id, info.revision, transfer(cloud.accountId));
      } catch {
        onShowToast("error", "Ended run, but could not wipe the cloud backup. You can wipe it from Run Summary.");
      }
    }

    if (cleanup.removeCloudRunJson && cloud?.removeFromCloud) {
      saveLocalArchiveCopy(finalizedRun, { activate: nextAction === "summary" });
      await cloud.removeFromCloud(activeRun.id);
    } else {
      setEndedRun(record, attemptNumber);
    }

    closeOverlay();
    const outcomeLabel =
      record.outcome === "whiteout"
        ? record.trainerName
          ? `Wiped vs. ${record.trainerName}`
          : "Whiteout"
        : "Abandoned";

    if (nextAction === "next-attempt") {
      const nextAttempt = attemptNumber + 1;
      const nextName = suggestNextRunName(bundle.meta.name, activeRun.gameId, runs, nextAttempt);
      createRun(activeRun.gameId, nextName, [...activeRun.rules], nextAttempt);
      onShowToast("info", `Archived "${finalizedRun.name}" (${outcomeLabel}) and started "${nextName}" (Attempt #${nextAttempt}).`);
      return;
    }

    handleOpenHallOfFameTab();
    onShowToast("info", `Archived "${finalizedRun.name}" (${outcomeLabel}).`);
  }, [
    activeRun,
    bundle.meta.name,
    clearLinkedSaveFile,
    closeOverlay,
    cloud,
    createRun,
    handleOpenHallOfFameTab,
    onShowToast,
    runs,
    saveLocalArchiveCopy,
    setEndedRun,
  ]);

  useEffect(() => {
    if (!pendingEndRun) return;
    onConsumePendingEndRun?.();
    setOverlay({ kind: "endRun" });
  }, [onConsumePendingEndRun, pendingEndRun]);

  const handleEditBossTeam = useCallback((trainerId: string) => setOverlay({ kind: "bossVictory", trainerId, isEditing: true }), []);

  const handleToggleTrainerBeaten = useCallback((trainerId: string, beaten: boolean) => {
    const curRun = activeRunRef.current;
    setTrainerBeaten(trainerId, beaten);
    const defeated = beaten ? bundle.trainers[trainerId] : undefined;
    if (!defeated) return;
    if (isFinalChampionBoss(bundle, dexIndex, curRun, trainerId)) {
      setUpNextNotice(null); setOverlay({ kind: "hallOfFame", championTrainerId: trainerId });
      return;
    }
    const upNext = getUpNextBossAfterDefeat(bundle, dexIndex, curRun, trainerId);
    const nextNotice: UpNextBossNotice | null = upNext ? {
      id: Date.now(),
      defeatedLabel: defeated.boss_category === "rival"
        ? formatRivalDisplayName(bundle, defeated)
        : formatTrainerDisplayName(defeated),
      nextBossId: upNext.id, nextTrainer: upNext.trainer, treatRivalAsCap: curRun.rules.includes("rival-level-caps"),
    } : null;
    if (isBossVictoryPromptEligible(defeated) && settings.promptBossVictoryTeam) setOverlay({ kind: "bossVictory", trainerId, isEditing: false, pendingUpNext: nextNotice });
    else if (nextNotice) setUpNextNotice(nextNotice);
  }, [bundle, dexIndex, setTrainerBeaten, settings.promptBossVictoryTeam]);

  const renderActiveView = (): ReactElement => {
    switch (activeTab.kind) {
      case "run":
        return <RunView bundle={bundle} dexIndex={dexIndex} run={activeRun} onOpenTab={openTab} onOpenInRoster={handleOpenInRoster} onOpenEncounterModal={openEncounterModal} onEditPokemonSet={openPokemonSetModal} onSetPokemonStatus={setPokemonStatus} onAddCustomLocation={addCustomLocation} onRemoveCustomLocation={removeCustomLocation} onOpenHallOfFame={handleOpenHallOfFameTab} onOpenHallOfFameModal={handleOpenHallOfFameModal} onOpenSaveImport={openSaveImportModal} onQuickResyncSave={handleQuickResyncSave} linkedSaveFileName={linkedFileName} />;
      case "bosses":
        return <BossesView bundle={bundle} dexIndex={dexIndex} run={activeRun} onOpenTab={openTab} onToggleTrainerBeaten={handleToggleTrainerBeaten} onOpenCalcForTrainer={handleOpenCalcForTrainer} onEditBossTeam={handleEditBossTeam} onGoToEncounters={handleGoToEncounters} onOpenHallOfFame={handleOpenHallOfFameTab} onOpenHallOfFameModal={handleOpenHallOfFameModal} onWipedHere={handleWipedHere} focusedBossRequest={focusedBossRequest} onActiveBossChange={setActiveBossTabTrainerId} />;
      case "hallOfFame":
        return <HallOfFameView bundle={bundle} dexIndex={dexIndex} run={activeRun} onOpenTab={openTab} onEditHallOfFame={handleOpenHallOfFameModal} onEditEndedRun={handleEditEndedRun} onResumeRun={handleResumeEndedRun} onStartNextAttempt={handleStartNextAttemptDefault} onEditBossTeam={handleEditBossTeam} onExportWinningRun={handleExportWinningRunDefault} />;
      case "roster":
        return <RosterView bundle={bundle} run={activeRun} selectedLocationId={selectedRosterLocationId} onSelectLocationId={setSelectedRosterLocationId} inspectorOpenRequest={rosterInspectorRequest} onConsumeInspectorRequest={handleConsumeRosterInspectorRequest} onOpenTab={openTab} onSetPokemonStatus={setPokemonStatus} onSwapPartyMember={swapPartyMember} onReorderParty={reorderParty} onEvolvePokemon={handleEvolve} onEditPokemonSet={openPokemonSetModal} onOpenEncounterModal={openEncounterModal} onOpenCalc={openCalc} onOpenSaveImport={openSaveImportModal} onQuickResyncSave={handleQuickResyncSave} linkedSaveFileName={linkedFileName} />;
      case "new":
        return omnisearchIndex ? <NewTabView key={activeTab.id} gameName={bundle.meta.name} omnisearchIndex={omnisearchIndex} nextBossId={nextBoss?.id ?? null} autoFocus={!isWalkthroughOpen} onSelect={handleNewTabSelect} /> : <ViewLoadingFallback />;
      case "pokemon":
        return <PokemonView bundle={bundle} dexIndex={dexIndex} run={activeRun} pokemonSlug={activeTab.slug} onOpenTab={openTab} onOpenInRoster={handleOpenInRoster} onEditPokemonSet={openPokemonSetModal} />;
      case "location":
        return <LocationView bundle={bundle} dexIndex={dexIndex} run={activeRun} locationId={activeTab.slug} onOpenTab={openTab} onOpenEncounterModal={openEncounterModal} onToggleTrainerBeaten={handleToggleTrainerBeaten} onOpenCalcForRoute={handleOpenCalcForRoute} />;
      case "trainer":
        return <TrainerView bundle={bundle} dexIndex={dexIndex} run={activeRun} trainerId={activeTab.slug} onOpenTab={openTab} onToggleTrainerBeaten={handleToggleTrainerBeaten} onOpenCalcForTrainer={handleOpenCalcForTrainer} onEditBossTeam={handleEditBossTeam} />;
      case "move": case "type": case "item": case "ability": {
        const RefView = REFERENCE_VIEWS[activeTab.kind];
        return <RefView bundle={bundle} dexIndex={dexIndex} slug={activeTab.slug} onOpenTab={openTab} />;
      }
    }
  };

  const setModalRecord = overlay.kind === "pokemonSet" ? activeRun.encounters[overlay.locationId] : undefined;
  const closeBossVictory = (pending?: UpNextBossNotice | null) => { closeOverlay(); if (pending) setUpNextNotice(pending); };
  const isLockedTrackerWorkspace = workspaceMode === "tracker" && (activeTab.kind === "bosses" || activeTab.kind === "run" || activeTab.kind === "roster");
  const mainPad = isLockedTrackerWorkspace
    ? `mx-auto w-full max-w-[1440px] flex-1 ${isCompact ? "px-0 pt-2 pb-0 md:px-4 md:py-3" : "px-0 pt-2 pb-0 md:px-6 md:py-5"}`
    : `mx-auto w-full max-w-[1440px] flex-1 ${isCompact ? "px-3 py-3 sm:px-4" : "px-3 py-4 sm:px-6 sm:py-6"}`;
  const showAttentionSaveMonitor = isSaveMonitorAttentionStatus(saveMonitor.status);
  const mobileUpNextTrainer = levelCapInfo?.trainer ?? nextBoss?.trainer ?? null;
  const mobileUpNextTrainerId = levelCapInfo?.trainerId ?? nextBoss?.id ?? null;
  const handleSaveMonitorCheckNow = useCallback(() => {
    void saveMonitor.checkNow();
  }, [saveMonitor.checkNow]);
  const handleSaveMonitorReconnect = useCallback(() => {
    saveMonitor.reconnect();
  }, [saveMonitor.reconnect]);

  const saveMonitorProps = useMemo(
    () => ({
      enabled: saveMonitor.enabled,
      status: saveMonitor.status,
      statusDetail: saveMonitor.statusDetail,
      canUseNativePicker,
      linkedFileName,
      pausedAfterActiveDownload: saveMonitor.pausedAfterActiveDownload,
      pendingCandidate: saveMonitor.pendingCandidate,
      isCompact,
      onToggleEnabled: saveMonitor.setEnabled,
      onCheckNow: handleSaveMonitorCheckNow,
      onReconnect: handleSaveMonitorReconnect,
      onResumePreviousFile: saveMonitor.resumeWatchingCurrentHandle,
      onOpenSaveImport: openSaveImportModal,
      onOpenManualImport: openManualSaveImportModal,
      onUnlink: clearLinkedSaveFile,
      onOpenPendingReview: saveMonitor.openPendingReview,
      onCancelPending: saveMonitor.cancelPendingCandidate,
      onDownloadDraftCopy: handleDownloadDraftCopy,
      onDiscardDraftAndLoadIncoming: handleDiscardDraftAndLoadIncoming,
    }),
    [
      saveMonitor.enabled,
      saveMonitor.status,
      saveMonitor.statusDetail,
      canUseNativePicker,
      linkedFileName,
      saveMonitor.pausedAfterActiveDownload,
      saveMonitor.pendingCandidate,
      isCompact,
      saveMonitor.setEnabled,
      handleSaveMonitorCheckNow,
      handleSaveMonitorReconnect,
      saveMonitor.resumeWatchingCurrentHandle,
      openSaveImportModal,
      openManualSaveImportModal,
      clearLinkedSaveFile,
      saveMonitor.openPendingReview,
      saveMonitor.cancelPendingCandidate,
      handleDownloadDraftCopy,
      handleDiscardDraftAndLoadIncoming,
    ],
  );

  const [prepNoteOpen, setPrepNoteOpen] = useState(false);
  const [prepNoteTrainerOverride, setPrepNoteTrainerOverride] = useState<string | null>(null);
  const [activeBossTabTrainerId, setActiveBossTabTrainerId] = useState<string | null>(null);

  const effectivePrepNoteTrainerId = useMemo<string | null>(() => {
    if (prepNoteTrainerOverride && bundle.trainers[prepNoteTrainerOverride]) return prepNoteTrainerOverride;
    if (workspaceMode === "calc" && calcTarget.trainerId && bundle.trainers[calcTarget.trainerId]) return calcTarget.trainerId;
    if (activeTab.kind === "trainer" && activeTab.slug && bundle.trainers[activeTab.slug]) return activeTab.slug;
    if (activeTab.kind === "bosses" && activeBossTabTrainerId && bundle.trainers[activeBossTabTrainerId]) return activeBossTabTrainerId;
    return levelCapInfo?.trainerId ?? nextBoss?.id ?? null;
  }, [prepNoteTrainerOverride, bundle.trainers, workspaceMode, calcTarget.trainerId, activeTab.kind, activeTab.slug, activeBossTabTrainerId, levelCapInfo?.trainerId, nextBoss?.id]);

  const prepNoteLineCount = useMemo(() => {
    if (!effectivePrepNoteTrainerId) return 0;
    const raw = activeRun.beatenTrainers[effectivePrepNoteTrainerId]?.prepNotes?.trim() ?? "";
    return raw ? raw.split("\n").filter((l) => l.trim().length > 0).length : 0;
  }, [activeRun.beatenTrainers, effectivePrepNoteTrainerId]);

  const handleTogglePrepNote = useCallback(() => {
    setPrepNoteOpen((prev) => {
      if (!prev) setPrepNoteTrainerOverride(null);
      return !prev;
    });
  }, []);

  const handlePinCalcNote = useCallback((trainerId: string, line: string) => {
    const existing = activeRun.beatenTrainers[trainerId]?.prepNotes?.trim() ?? "";
    const next = existing ? `${existing}\n• ${line}` : `• ${line}`;
    setTrainerPrepNotes(trainerId, next);
    setPrepNoteTrainerOverride(trainerId);
    setPrepNoteOpen(true);
  }, [activeRun.beatenTrainers, setTrainerPrepNotes]);

  const handleOpenCalcFromPrepNote = useCallback((trainerId: string) => {
    handleOpenCalcForTrainer(trainerId, 0);
  }, [handleOpenCalcForTrainer]);

  return (
    <div className={`ce-lab-canvas min-h-screen min-h-[100dvh] bg-slate-100 text-slate-900 flex flex-col ${isLockedTrackerWorkspace ? "h-dvh overflow-clip" : ""}`}>
      <div className={`ce-chrome-top z-30 bg-[var(--ce-header-bg)] ${isLockedTrackerWorkspace ? "relative shrink-0 md:sticky md:top-0" : "fixed inset-x-0 top-0 md:sticky md:inset-x-auto"}`}>
        <TopBar
          activeRun={activeRun} runs={runs} gameName={bundle.meta.name} badgesEarned={badgesEarned} totalBadges={totalBadges}
          levelCap={levelCapInfo?.cap ?? null} levelCapTrainerName={levelCapInfo ? formatTrainerDisplayName(levelCapInfo.trainer) : null}
          workspaceMode={workspaceMode} feedbackUrl={feedbackUrl} onChangeWorkspaceMode={setWorkspaceMode}
          onOpenAccount={openAccountOverlay}
          onOpenSearch={openSearchOverlay} onOpenSettings={openSettingsOverlay}
          onSelectRun={selectRun} onRenameRun={renameRun}
          onEndRun={handleEndRunFromTopBar}
          onDeleteRun={handleDeleteRunWithCleanup} onOpenNewRun={handleOpenNewRunNull}
          onGoToRunTab={handleGoToRunTab}
          onGoToBossesTab={handleGoToBossesTab}
          onGoToLevelCapTrainer={handleGoToLevelCapTrainer}
          onExportRun={onExportRun}
          onExportAllRuns={onExportAllRuns}
          onImportRunFile={onImportRunFile}
          prepNoteOpen={prepNoteOpen}
          prepNoteLineCount={prepNoteLineCount}
          onTogglePrepNote={handleTogglePrepNote}
        />

        {workspaceMode === "tracker" && (
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onActivate={activateTab}
            onClose={closeTab}
            onCloseClosableTabs={closeClosableTabs}
            onOpenSearch={handleOpenNewTabSearch}
            rightSlot={<SaveMonitorPill {...saveMonitorProps} />}
          />
        )}

        <div className="ce-chrome-no-select flex h-9 items-center justify-between gap-2 border-b border-[var(--ce-border)] bg-[var(--ce-tabbar)] px-3 md:hidden">
          {mobileUpNextTrainer && mobileUpNextTrainerId ? (
            <button
              type="button"
              onClick={() => handleOpenBossInBossesTab(mobileUpNextTrainerId)}
              title={`Jump to ${formatTrainerDisplayName(mobileUpNextTrainer)} in Bosses`}
              className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md py-0.5 text-xs transition hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <span className="shrink-0 text-slate-500">Next:</span>
              <span className="truncate font-semibold text-slate-800">{formatTrainerDisplayName(mobileUpNextTrainer)}</span>
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-500">
              {workspaceMode === "calc" ? "Damage Calculator" : workspaceMode === "editor" ? "Save Editor" : "All bosses defeated"}
            </span>
          )}
          <div className="shrink-0">
            <SaveMonitorPill {...saveMonitorProps} />
          </div>
        </div>
      </div>
      {!isLockedTrackerWorkspace && (
        <div aria-hidden="true" className="pt-safe shrink-0 border-b border-transparent md:hidden">
          <div className={isCompact ? "h-12" : "h-14"} />
          <div className="h-9 border-b border-transparent" />
        </div>
      )}

      <div ref={workspaceSwipeContainerRef} className={`ce-swipe-viewport flex flex-1 flex-col overflow-x-clip touch-pan-y ${isLockedTrackerWorkspace ? "min-h-0" : ""}`}>
        <div
          ref={workspaceSwipeContentRef}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setTabTransition(null);
          }}
          className={`flex flex-1 flex-col pb-[calc(var(--ce-mobile-bottom-offset,5.5rem)+env(safe-area-inset-bottom))] md:pb-0 ${
            isLockedTrackerWorkspace ? "min-h-0" : ""
          } ${
            tabTransition ? (tabTransition.dir === "next" ? "ce-tab-enter-from-right" : "ce-tab-enter-from-left") : ""
          }`}
        >
          <div className={workspaceMode === "tracker" ? `flex flex-1 flex-col ${isLockedTrackerWorkspace ? "min-h-0" : ""}` : "hidden"}>
            <main className={`${mainPad} ${isLockedTrackerWorkspace ? "flex min-h-0 flex-col" : ""}`}>
              <ErrorBoundary
                name={`tab "${activeTab.label}"`}
                resetKey={activeTabId}
                fallback={({ error, reset }) => (
                  <ViewErrorFallback
                    error={error}
                    reset={reset}
                    scopeLabel={`The "${activeTab.label}" tab`}
                    onCloseTab={isPinnedTab(activeTab.kind) ? undefined : () => closeTab(activeTab.id)}
                  />
                )}
              >
              {(activeTab.kind === "run" || activeTab.kind === "bosses" || activeTab.kind === "roster") && (
                <>
                  <RunWorkspaceHeader
                    tabKind={activeTab.kind}
                    bundle={bundle}
                    dexIndex={dexIndex}
                    run={activeRun}
                    badgesEarned={badgesEarned}
                    totalBadges={totalBadges}
                    nextBoss={nextBoss}
                    levelCapInfo={levelCapInfo}
                    isCompact={isCompact}
                    onOpenNextBoss={handleOpenBossInBossesTab}
                    onUpdateRules={setRules}
                  />
                  {showAttentionSaveMonitor && (
                    <div className={isLockedTrackerWorkspace ? "shrink-0 px-3 md:px-0" : undefined}>
                      <SaveMonitorBar {...saveMonitorProps} />
                    </div>
                  )}
                </>
              )}
              <div className={`min-w-0 ${isLockedTrackerWorkspace ? "flex min-h-0 flex-1 flex-col" : ""}`}><Suspense fallback={<ViewLoadingFallback />}>{renderActiveView()}</Suspense></div>
              </ErrorBoundary>
            </main>
          </div>

          {(hasOpenedCalc || workspaceMode === "calc") && (
            <main className={`${workspaceMode === "calc" ? "block" : "hidden"} ${mainPad}`}>
              <ErrorBoundary name="damage calculator" fallback={(p) => <ViewErrorFallback {...p} scopeLabel="The damage calculator" />}>
              <Suspense fallback={<ViewLoadingFallback label="Loading damage calculator…" />}>
                {(saveMonitor.enabled || linkedFileName || saveMonitor.pendingCandidate) && (
                  <SaveMonitorBar
                    {...saveMonitorProps}
                    className={showAttentionSaveMonitor ? "" : "hidden md:block"}
                  />
                )}
                <DamageCalcWorkspace
                  bundle={bundle} dexIndex={dexIndex} run={activeRun} isActive={workspaceMode === "calc"} levelCap={levelCapInfo?.cap ?? null}
                  initialTrainerId={calcTarget.trainerId} initialPartyIndex={calcTarget.partyIndex}
                  playerRequest={calcPlayerRequest} onConsumePlayerRequest={handleConsumeCalcPlayerRequest}
                  trainerQueue={calcTarget.trainerQueue ?? null} onActivateTrainerQueue={handleActivateTrainerQueue}
                  onClearTrainerQueue={handleClearTrainerQueue} onToggleTrainerBeaten={handleToggleTrainerBeaten}
                  onPinCalcNote={handlePinCalcNote}
                  onOpenTab={handleOpenTabAndReturnToTracker}
                />
              </Suspense>
              </ErrorBoundary>
            </main>
          )}

          {(hasOpenedEditor || workspaceMode === "editor") && (
            <main className={`${workspaceMode === "editor" ? "block" : "hidden"} ${mainPad}`}>
              <ErrorBoundary name="save editor" fallback={(p) => <ViewErrorFallback {...p} scopeLabel="The save editor" />}>
              <Suspense fallback={<ViewLoadingFallback label="Loading save editor…" />}>
                {(saveMonitor.enabled || linkedFileName || saveMonitor.pendingCandidate) && (
                  <SaveMonitorBar
                    {...saveMonitorProps}
                    className={showAttentionSaveMonitor ? "" : "hidden md:block"}
                  />
                )}
                <SaveEditorWorkspace
                  bundle={bundle}
                  dexIndex={dexIndex}
                  run={activeRun}
                  isActive={workspaceMode === "editor"}
                  acceptedSave={acceptedSave}
                  cloudSave={cloudSave}
                  levelCap={levelCapInfo?.cap ?? null}
                  levelCapTrainerName={levelCapInfo ? formatTrainerDisplayName(levelCapInfo.trainer) : null}
                  canUseNativePicker={canUseNativePicker}
                  canWriteLinkedFile={canWriteLinkedFile}
                  linkedFileName={linkedFileName}
                  onPickNativeCandidate={pickSaveFileCandidate}
                  onDropSaveCandidate={extractSaveFileCandidateFromDrop}
                  onReadLinkedFile={readLinkedSaveFile}
                  onWriteLinkedFile={writeLinkedSaveFile}
                  onCommitEditorSave={handleCommitEditorSave}
                  onDraftStateChange={setHasEditorDraft}
                  onExportDialogOpenChange={setIsEditorExportOpen}
                  draftControllerRef={editorDraftControllerRef}
                  onOpenTab={handleOpenTabAndReturnToTracker}
                />
              </Suspense>
              </ErrorBoundary>
            </main>
          )}
        </div>
      </div>

      <Footer onOpenLegal={onOpenLegal} onOpenWhatsNew={() => setOverlay({ kind: "whatsNew" })} />

      <BattlePrepStickyNote
        isOpen={prepNoteOpen}
        bundle={bundle}
        run={activeRun}
        trainerId={effectivePrepNoteTrainerId}
        onSelectTrainer={setPrepNoteTrainerOverride}
        onChangePrepNotes={setTrainerPrepNotes}
        onClose={() => setPrepNoteOpen(false)}
        onOpenCalc={handleOpenCalcFromPrepNote}
      />

      <MobileSwipePreviewTracker
        containerRef={workspaceSwipeContainerRef}
        contentRef={workspaceSwipeContentRef}
        destinations={mobileDestinations}
        activeId={activeMobileDestinationId}
        enabled={!anyOverlayOpen && settings.mobileSwipeTabs}
        onSwitch={navigateToDestination}
      />

      <MobileOmniPillDock
        destinations={mobileDestinations}
        activeDestinationId={activeMobileDestinationId}
        onNavigate={handleNavigateDock}
        onCloseTab={closeTab}
        onOpenGrid={openTabSwitcherOverlay}
        onOpenSearch={openSearchOverlay}
      />

      <ErrorBoundary
        name={`popup "${overlay.kind}"`}
        resetKey={overlay.kind}
        fallback={({ error, reset }) => (
          <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-900/50 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:items-center sm:p-4">
            <ViewErrorFallback
              error={error}
              reset={reset}
              scopeLabel="This window"
              closeLabel="Close"
              onCloseTab={() => { closeOverlay(); setUpNextNotice(null); setIsWalkthroughOpen(false); reset(); }}
            />
          </div>
        )}
      >
      <Suspense fallback={null}>
        {overlay.kind === "tabSwitcher" && (
          <MobileTabSwitcherSheet
            isOpen
            tabs={tabs}
            activeDestinationId={activeMobileDestinationId}
            workspaceMode={workspaceMode}
            partyCount={partyCount}
            badgesEarned={badgesEarned}
            totalBadges={totalBadges}
            onNavigateDestination={(target) => navigateToDestination(target)}
            onCloseTab={closeTab}
            onCloseAllResearchTabs={closeClosableTabs}
            onGoToEditor={() => navigateToDestination({ id: "mode:editor", kind: "editor", label: "Save Editor" })}
            onOpenSearch={() => setOverlay({ kind: "search", openNewTab: true })}
            onClose={closeOverlay}
          />
        )}
        {(overlay.kind === "account" || overlay.kind === "backups") && (
          <AccountDrawer backups={overlay.kind === "backups"} onClose={closeOverlay} />
        )}
        {overlay.kind === "settings" && (
          <SettingsDrawer
            isOpen
            feedbackUrl={feedbackUrl}
            workspaceMode={workspaceMode}
            onGoToEditor={() => setWorkspaceMode("editor")}
            onExportRun={onExportRun}
            onExportAllRuns={onExportAllRuns}
            onImportRunFile={onImportRunFile}
            onOpenWhatsNew={() => setOverlay({ kind: "whatsNew" })}
            onOpenLegal={onOpenLegal}
            runCount={runs.length}
            onClose={closeOverlay}
          />
        )}
        {overlay.kind === "whatsNew" && (
          <WhatsNewModal isOpen onClose={handleCloseWhatsNew} onAction={handleWhatsNewAction} />
        )}
        {overlay.kind === "search" && (
          <OmnisearchModal
            isOpen gameName={bundle.meta.name} omnisearchIndex={omnisearchIndex} nextBossId={nextBoss?.id ?? null} onSelect={handleOpenTabAndReturnToTracker}
            onClose={(reason) => { closeOverlay(); if (reason === "escape" && isWalkthroughOpen && walkthroughStepAction === "shortcuts") { setOverlay({ kind: "shortcuts" }); notifyWalkthrough("shortcuts"); } }}
          />
        )}
        {overlay.kind === "shortcuts" && <KeyboardShortcutsModal isOpen onClose={closeOverlay} onReplayWalkthrough={() => { closeOverlay(); setIsWalkthroughOpen(true); }} />}
        {isWalkthroughOpen && (
          <ShortcutsWalkthrough
            isOpen triggeredAction={walkthroughTrigger} onStepActionChange={setWalkthroughStepAction}
            onManualNext={(from) => { if (from === "new-tab" || from === "search") setOverlay((p) => (p.kind === "search" ? { kind: "none" } : p)); }}
            onComplete={() => setIsWalkthroughOpen(false)} onDismiss={() => setIsWalkthroughOpen(false)}
          />
        )}
        {upNextNotice && (
          <UpNextBossToast
            bundle={bundle} dexIndex={dexIndex} rules={activeRun.rules} notice={upNextNotice}
            onViewTrainer={(id, label) => { setWorkspaceMode("tracker"); openTab("trainer", id, label); }}
            onOpenCalc={(trainerId) => { setCalcTarget({ trainerId, trainerQueue: getTrainerRouteQueue(bundle, dexIndex, activeRun, trainerId) }); setWorkspaceMode("calc"); }}
            onDismiss={() => setUpNextNotice(null)}
          />
        )}
        {overlay.kind === "encounter" && (
          <EncounterModal
            key={overlay.locationId} bundle={bundle} dexIndex={dexIndex} run={activeRun} locationId={overlay.locationId}
            existing={activeRun.encounters[overlay.locationId]} onSave={(r) => { upsertEncounter(r); closeOverlay(); }}
            onDelete={(locId) => { deleteEncounter(locId); closeOverlay(); }}
            onOpenInRoster={handleOpenInRoster} onClose={closeOverlay}
          />
        )}
        {setModalRecord && (
          <PokemonSetModal key={setModalRecord.locationId} bundle={bundle} record={setModalRecord} onEvolve={handleEvolve} onSave={(u) => { upsertEncounter(u); closeOverlay(); }} onClose={closeOverlay} />
        )}
        {overlay.kind === "bossVictory" && bundle.trainers[overlay.trainerId] && (() => {
          const queue = overlay.queue;
          const queueIndex = overlay.queueIndex ?? 0;
          const advanceQueue = () => {
            if (queue && queueIndex + 1 < queue.length) {
              const nextIdx = queueIndex + 1;
              setOverlay({
                kind: "bossVictory",
                trainerId: queue[nextIdx],
                isEditing: false,
                pendingUpNext: overlay.pendingUpNext,
                queue,
                queueIndex: nextIdx,
              });
            } else {
              closeBossVictory(overlay.pendingUpNext);
            }
          };
          const goBackQueue = () => {
            if (queue && queueIndex > 0) {
              const prevIdx = queueIndex - 1;
              setOverlay({
                kind: "bossVictory",
                trainerId: queue[prevIdx],
                isEditing: false,
                pendingUpNext: overlay.pendingUpNext,
                queue,
                queueIndex: prevIdx,
              });
            }
          };
          const nextId = queue?.[queueIndex + 1];
          const queueInfo =
            queue && queue.length > 1
              ? {
                  current: queueIndex + 1,
                  total: queue.length,
                  nextTrainerName: nextId && bundle.trainers[nextId] ? formatTrainerDisplayName(bundle.trainers[nextId]) : null,
                  onGoBack: queueIndex > 0 ? goBackQueue : undefined,
                  onSkipAll: () => closeBossVictory(overlay.pendingUpNext),
                }
              : undefined;
          return (
            <BossVictoryModal
              key={overlay.trainerId}
              bundle={bundle}
              run={activeRun}
              trainerId={overlay.trainerId}
              trainer={bundle.trainers[overlay.trainerId]}
              isEditing={overlay.isEditing}
              queue={queueInfo}
              onSave={(d) => { setTrainerVictoryDetails(overlay.trainerId, d); advanceQueue(); }}
              onClose={advanceQueue}
            />
          );
        })()}
        {overlay.kind === "saveImport" && (
          <SaveImportModal
            isOpen
            bundle={bundle}
            run={activeRun}
            acceptedSave={acceptedSave}
            cloudSave={cloudSave}
            onOpenEditor={() => { closeOverlay(); setWorkspaceMode("editor"); }}
            currentRevision={acceptedSaveRevision}
            initialFile={overlay.initialFile ?? null}
            initialHandle={overlay.initialHandle ?? null}
            initialCandidate={overlay.initialCandidate ?? null}
            canUseNativePicker={canUseNativePicker && !overlay.manualOnly}
            onPickNativeCandidate={pickSaveFileCandidate}
            onDropSaveCandidate={extractSaveFileCandidateFromDrop}
            hasDraft={hasEditorDraft}
            onDownloadDraft={handleDownloadDraftCopy}
            onDiscardDraft={() => editorDraftControllerRef.current?.discardDraftAndLoadLatest()}
            onLinkMatchingFile={
              linkedHandle &&
              saveMonitor.status !== "paused_permission" &&
              saveMonitor.status !== "paused_reconnect"
                ? undefined
                : (handle) => {
                    commitLinkedSaveFile(handle);
                    saveMonitor.resumeWatchingCurrentHandle();
                    onShowToast("info", `Linked ${handle.name} on this device. Tracker unchanged.`);
                  }
            }
            onAcceptSave={handleAcceptImportSave}
            onCreateSeparateRun={handleCreateSeparateRunFromSave}
            onClose={() => setOverlay((p) => (p.kind === "saveImport" ? { kind: "none" } : p))}
          />
        )}
        {overlay.kind === "hallOfFame" && (
          <HallOfFameModal
            bundle={bundle} dexIndex={dexIndex} run={activeRun} championTrainerId={overlay.championTrainerId}
            onSaveAndView={(record, exportOpts) => {
              setHallOfFame(record);
              if (exportOpts) handleExportWinningRun(exportOpts, { ...activeRun, hallOfFame: record });
              closeOverlay();
              handleOpenHallOfFameTab();
            }}
            onClose={closeOverlay}
          />
        )}
        {overlay.kind === "endRun" && (
          <EndRunModal
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            initialOutcome={overlay.initialOutcome}
            initialTrainerId={overlay.initialTrainerId}
            linkedSaveFileName={linkedFileName}
            onExportDraft={(record, attemptNumber) => {
              const draftRun: RunState = { ...activeRun, attemptNumber, endedRun: record };
              delete draftRun.hallOfFame;
              handleExportWinningRun(DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS, draftRun);
              onShowToast("info", `Exported "${activeRun.name}".`);
            }}
            onConfirmEnd={handleConfirmEndRun}
            onClose={closeOverlay}
          />
        )}
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

function ShellErrorCard({ title, message, footer }: { title: string; message: string; footer: ReactNode }): ReactElement {
  return (
    <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
      <h1 className="text-lg font-semibold text-red-700">{title}</h1>
      <p className="mt-2 text-sm text-slate-600">{message}</p>
      {footer}
    </div>
  );
}

function UnreadableRunsNotice(): ReactElement | null {
  const { state: { unreadable }, removeUnreadable } = useRunStore();
  const [dismissed, setDismissed] = useState<typeof unreadable>();
  if (!unreadable?.length || unreadable === dismissed) return null;

  const count = `${unreadable.length} ${unreadable.length === 1 ? "run" : "runs"}`;
  const names = unreadable.map(({ raw }, i) =>
    isPlainObject(raw) && typeof raw.name === "string" && raw.name.trim() ? `“${raw.name}”` : `Unnamed run #${i + 1}`,
  ).join(", ");
  const download = () => downloadJsonFile(
    `lockelab-unreadable-runs-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(unreadable.map(({ raw }) => raw), null, 2),
  );
  const remove = () => {
    if (window.confirm(`Permanently remove ${count} from this browser?\n\n${names}\n\nThis cannot be undone.`)) {
      removeUnreadable(unreadable);
    }
  };
  const button = `min-h-10 cursor-pointer rounded-md bg-white px-2.5 font-semibold hover:bg-slate-50 sm:min-h-8 ${FOCUS_RING}`;
  return (
    <div role="alert" className="border-b border-amber-200 bg-white text-center text-xs text-amber-900">
      <div className="flex flex-wrap items-center justify-center gap-2 bg-amber-100 px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <p className="min-w-0 max-w-2xl text-pretty">
          <strong>This version of LockeLab can’t read {count}.</strong>{" "}
          We’ve kept the data untouched. Updating or reloading LockeLab may make it readable.
          <span className="block max-h-[15dvh] overflow-y-auto overscroll-contain font-medium wrap-anywhere">{names}</span>
        </p>
        <button type="button" className={button} onClick={download}>Download JSON</button>
        <button type="button" className={`${button} text-red-700`} onClick={remove}>Remove</button>
        <button type="button" className={button} onClick={() => setDismissed(unreadable)}>Dismiss</button>
      </div>
    </div>
  );
}

function AppContent(): ReactElement {
  const cloud = useCloud();
  const { runs, activeRun, saveFailed, selectRun, createRun, importRunJson, exportActiveRunJson, exportAllRunsJson, undo, undoLabel, clearUndo } = useRunStore();
  const { catalog, catalogError, bundle, bundleError, setBundle, retry: retryGameData } = useGameBundle(activeRun?.gameId ?? null);
  const [isNewRunOpen, setIsNewRunOpen] = useState(false);
  const [newRunPreset, setNewRunPreset] = useState<NewRunPreset | null>(null);
  const [pendingEndRunId, setPendingEndRunId] = useState<string | null>(null);
  const [returnToAccount, setReturnToAccount] = useState(false);
  const accountOpen = returnToAccount && !!cloud?.accountId && !cloud.prompt;
  const closeAccount = useCallback(() => setReturnToAccount(false), []);
  const [isCreatingRun, setIsCreatingRun] = useState(false);
  const [legalSection, setLegalSection] = useState<LegalSection | null>(null);
  const openLegal = useCallback((section: LegalSection = "credits") => setLegalSection(section), []);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const undoToastRef = useRef<HTMLDivElement | null>(null);
  const statusToastRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((kind: ToastMessage["kind"], text: string, durationMs?: number) => setToast({ kind, text, durationMs }), []);
  useEffect(() => {
    const onSyncNotice = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "string" && detail) {
        showToast("info", detail);
      } else if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") {
        const { message, durationMs } = detail as { message: string; durationMs?: number };
        if (message) showToast("info", message, durationMs);
      }
    };
    window.addEventListener(SYNC_NOTICE_EVENT, onSyncNotice);
    return () => window.removeEventListener(SYNC_NOTICE_EVENT, onSyncNotice);
  }, [showToast]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const error = url.searchParams.get("auth_error");
    const status = url.searchParams.get("auth_status");
    if (!error && !status) return;
    const provider = url.searchParams.get("provider") ?? "";
    if (error) {
      showToast(error === "cancelled" ? "info" : "error", authErrorMessage(error));
    } else if (providerLabel(provider)) {
      if (status === "signed_in" || status === "reauthenticated") rememberProvider(provider);
      if (status === "unlinked" && lastProvider() === provider) forgetProvider();
      if (["signed_in", "linked", "unlinked", "reauthenticated"].includes(status ?? "") && typeof BroadcastChannel === "function") {
        const events = new BroadcastChannel("lockelab-session");
        events.postMessage("recheck");
        events.close();
      }
      if (status === "linked") showToast("info", providerLabel(provider) + " connected. You can now sign in with any linked method.");
      if (status === "unlinked") showToast("info", providerLabel(provider) + " disconnected.");
      if (status === "reauthenticated") {
        setReturnToAccount(true);
        showToast("info", "Account verified. Confirm your change in Manage account.");
      }
    }
    for (const key of ["auth_error", "auth_status", "provider"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
  }, [showToast]);
  const dismissToast = useCallback(() => setToast(null), []);
  useToastSwipeDismiss({ toastRef: undoToastRef, axis: "down-or-x", enabled: Boolean(undoLabel), onDismiss: clearUndo });
  useToastSwipeDismiss({ toastRef: statusToastRef, axis: "down-or-x", enabled: Boolean(toast), onDismiss: dismissToast });
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), toast.durationMs ?? 4000); return () => window.clearTimeout(t); }, [toast]);
  useEffect(() => { if (!undoLabel) return; const t = window.setTimeout(() => clearUndo(), 6000); return () => window.clearTimeout(t); }, [undoLabel, clearUndo]);

  const handleOpenNewRun = useCallback((preset?: NewRunPreset | null) => {
    if (preset === null && isNewRunOpen) {
      setIsNewRunOpen(false);
      setNewRunPreset(null);
      return;
    }
    setNewRunPreset(preset ?? null);
    setIsNewRunOpen(true);
  }, [isNewRunOpen]);

  const handleCreateRun = useCallback((gameId: string, name: string, rules: string[], attemptNumber?: number) => {
    if (!catalog || isCreatingRun) return;
    if (!isSyncEligible(gameId, catalog.games)) {
      showToast("error", "New runs are limited to Generations 1–7 and supported ROM hacks.");
      return;
    }
    const entry = catalog.games.find((g) => g.id === gameId);
    if (!entry) { showToast("error", `Game '${gameId}' not found.`); return; }
    setIsCreatingRun(true);
    fetchGameBundle(entry.bundle_file)
      .then((loaded) => { if (runs.length === 0) markWhatsNewSeen(); createRun(gameId, name, rules, attemptNumber); setBundle(loaded); setIsNewRunOpen(false); setNewRunPreset(null); showToast("info", `Started "${name}".`); })
      .catch((err: unknown) => showToast("error", `Could not start "${name}": ${err instanceof Error ? err.message : "Failed to load game bundle."}`))
      .finally(() => setIsCreatingRun(false));
  }, [catalog, createRun, isCreatingRun, runs.length, setBundle, showToast]);

  const handleExportRun = useCallback(() => {
    const json = exportActiveRunJson();
    if (!json || !activeRun) return;
    const safeName = activeRun.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    downloadJsonFile(`${safeName || "nuzlocke-run"}.json`, json);
    showToast("info", `Exported "${activeRun.name}".`);
  }, [activeRun, exportActiveRunJson, showToast]);

  const handleExportAllRuns = useCallback(() => {
    const json = exportAllRunsJson();
    if (!json) return;
    downloadJsonFile(`lockelab-all-runs-${new Date().toISOString().slice(0, 10)}.json`, json);
    showToast("info", `Exported ${runs.length} ${runs.length === 1 ? "run" : "runs"}.`);
  }, [exportAllRunsJson, runs.length, showToast]);

  const handleImportRunFile = useCallback((file: File) => {
    file.text().then((raw) => {
      const res = importRunJson(raw);
      if (res.ok) {
        setIsNewRunOpen(false);
        showToast(
          "info",
          res.runs.length > 1 ? `Imported ${res.runs.length} runs.` : `Imported "${res.run.name}".`,
        );
      } else {
        showToast("error", res.error);
      }
    }).catch(() => showToast("error", "Could not read the selected file."));
  }, [importRunJson, showToast]);

  const resolveLabel = useCallback((kind: TabKind, slug: string) => (bundle ? resolveEntityLabel(bundle, kind, slug) : null), [bundle]);
  const dexIndex = useMemo(() => (bundle ? buildDerivedDexIndex(bundle) : null), [bundle]);
  const championDefeated = useMemo(() => Boolean(activeRun && bundle && dexIndex && bundle.meta.id === activeRun.gameId && hasDefeatedChampion(bundle, dexIndex, activeRun)), [activeRun, bundle, dexIndex]);
  const pinSummaryTab = Boolean(activeRun?.endedRun || activeRun?.hallOfFame || championDefeated);
  const summaryTabLabel = activeRun?.endedRun ? "Run Summary" : "Hall of Fame";
  const mustCreateRun = Boolean(catalog) && !activeRun;

  useOverlayHistory(
    accountOpen || legalSection !== null || (isNewRunOpen && !mustCreateRun),
    useCallback(() => {
      setLegalSection(null);
      setReturnToAccount(false);
      setIsNewRunOpen(false);
    }, []),
  );

  // With no readable run, the mandatory new-run dialog owns keyboard focus.
  const storageNotice = (
    <>
      {saveFailed && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-red-600 px-4 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-center text-xs font-medium text-white">
          <span>Your changes are not being saved: this browser's storage is full or blocked. Back up now or progress will be lost when the app closes.</span>
          <button type="button" onClick={handleExportAllRuns} className="cursor-pointer rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Back up all runs</button>
        </div>
      )}
      <UnreadableRunsNotice />
    </>
  );

  const fallbackBody = catalogError ? (
    <ShellErrorCard title="Failed to load game catalog" message={catalogError} footer={<><p className="mt-3 text-xs text-slate-500">Check your connection and try again. (Developers: make sure you have compiled the bundles with <code className="rounded bg-slate-100 px-1.5 py-0.5">uv run lockelab build --all</code>.)</p><button type="button" onClick={retryGameData} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">Try again</button></>} />
  ) : !catalog ? (
    <div className="text-sm text-slate-500">Loading games…</div>
  ) : activeRun && bundleError ? (
    <ShellErrorCard title="Could not load game bundle" message={bundleError} footer={<><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={retryGameData} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">Try again</button><button type="button" onClick={() => setIsNewRunOpen(true)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Start a new run</button><button type="button" onClick={handleExportAllRuns} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Back up all runs</button></div>
      {runs.length > 1 && (
        <div className="mt-4 border-t border-slate-200 pt-3">
          <p className="text-xs font-medium text-slate-500">Or switch to another run</p>
          <ul className="mt-2 space-y-1">
            {runs.filter((r) => r.id !== activeRun.id).map((r) => (
              <li key={r.id}><button type="button" onClick={() => selectRun(r.id)} className="w-full truncate rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100">{r.name}</button></li>
            ))}
          </ul>
        </div>
      )}
    </>} />
  ) : activeRun ? (
    <div className="text-sm text-slate-500">Loading game data into memory…</div>
  ) : null;

  return (
    <>
      {!cloud?.accountId && cloud?.status.startsWith("Sign in again") && (
        <div role="alert" className="sticky top-0 z-[60] bg-amber-100 p-2 text-center text-xs text-amber-900">{cloud.status}</div>
      )}
      {!mustCreateRun && <div className="sticky top-0 z-[60]">{storageNotice}</div>}
      {activeRun && bundle && dexIndex && bundle.meta.id === activeRun.gameId && catalog && !catalogError ? (
        <TabProvider runId={activeRun.id} gameId={bundle.meta.id} pinHallOfFame={pinSummaryTab} hallOfFameLabel={summaryTabLabel} resolveLabel={resolveLabel} onLongPressNewTab={(tab) => showToast("info", `Opened ${tab.label} in new tab`)}>
          <WorkspaceShell
            key={activeRun.id} bundle={bundle} dexIndex={dexIndex} activeRun={activeRun} isLegalModalOpen={legalSection !== null} isNewRunOpen={isNewRunOpen || accountOpen}
            pendingEndRun={pendingEndRunId === activeRun.id}
            onConsumePendingEndRun={() => setPendingEndRunId(null)}
            onOpenEndRunForRunId={(runId) => { setPendingEndRunId(runId); selectRun(runId); }}
            onOpenNewRun={handleOpenNewRun} onImportRunFile={handleImportRunFile} onExportRun={handleExportRun} onExportAllRuns={handleExportAllRuns} onOpenLegal={openLegal} onShowToast={showToast}
          />
        </TabProvider>
      ) : (
        <div className="min-h-screen bg-slate-100 flex flex-col"><div className="flex flex-1 items-center justify-center p-6">{fallbackBody}</div><Footer onOpenLegal={openLegal} /></div>
      )}

      <Suspense fallback={null}>
        {import.meta.env.VITE_CLOUD_ENABLED === "true" && <CloudPrompts />}
        {accountOpen && <AccountDrawer onClose={closeAccount} />}
        {!accountOpen && catalog && (mustCreateRun || isNewRunOpen) && <NewRunModal isOpen storageNotice={mustCreateRun ? storageNotice : null} catalog={catalog.games} existingRuns={runs} canClose={!mustCreateRun} isSubmitting={isCreatingRun} initialPreset={newRunPreset} onCreateRun={handleCreateRun} onImportRunFile={handleImportRunFile} onOpenLegal={openLegal} onClose={() => { setIsNewRunOpen(false); setNewRunPreset(null); }} />}
        {legalSection !== null && <LegalModal initialSection={legalSection} onClose={() => setLegalSection(null)} />}
      </Suspense>

      {undoLabel && (
        <div ref={undoToastRef} role="status" aria-live="polite" className="fixed right-4 bottom-[calc(var(--ce-mobile-bottom-offset,4.75rem)+env(safe-area-inset-bottom))] left-4 z-[55] flex touch-none items-center justify-between gap-3 rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3.5 py-2.5 text-sm text-[var(--ce-header-text)] shadow-xl md:right-auto md:bottom-4 md:left-4 md:max-w-sm">
          <span className="min-w-0 truncate text-xs font-medium">{undoLabel}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={undo} className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-accent)] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"><RotateCcw className="h-3 w-3" aria-hidden="true" /><span>Undo</span></button>
            <button type="button" onClick={clearUndo} aria-label="Dismiss undo notification" className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ce-header-muted)] transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)]"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
          </div>
        </div>
      )}

      {toast && (
        <div ref={statusToastRef} role="status" className={`fixed right-4 bottom-[calc(var(--ce-mobile-bottom-offset,4.75rem)+env(safe-area-inset-bottom))] left-4 z-50 touch-none rounded-lg px-4 py-2.5 text-center text-sm font-medium shadow-lg md:right-4 md:bottom-4 md:left-auto md:max-w-md md:text-left ${toast.kind === "error" ? "bg-red-600 text-white" : "border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)]"}`}>{toast.text}</div>
      )}
      <PwaUpdateToast />
    </>
  );
}

function PrototypeHost({ children }: { children: ReactNode }): ReactElement {
  const { setTheme, setAccent, setDensity } = useSettingsStore();
  const handleExternalSync = useCallback(
    (msg: {
      theme?: Parameters<typeof setTheme>[0];
      accent?: Parameters<typeof setAccent>[0];
      density?: Parameters<typeof setDensity>[0];
    }) => {
      if (msg.theme) setTheme(msg.theme);
      if (msg.accent) setAccent(msg.accent);
      if (msg.density) setDensity(msg.density);
    },
    [setTheme, setAccent, setDensity],
  );
  return (
    <PrototypeProvider onExternalSettingsSync={handleExternalSync}>
      {children}
      <PrototypeSwitcher />
    </PrototypeProvider>
  );
}

export const App = (): ReactElement => (
  <SettingsProvider>
    <PrototypeHost>
      <RunProvider>
        <AppContent />
      </RunProvider>
    </PrototypeHost>
  </SettingsProvider>
);
