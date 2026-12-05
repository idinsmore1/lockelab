import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import type { CalcTrainerQueue } from "./components/DamageCalcWorkspace";
import { EncounterModal } from "./components/EncounterModal";
import { Footer } from "./components/Footer";
import { LegalModal, type LegalSection } from "./components/LegalModal";
import { MobileBottomNav } from "./components/MobileBottomNav";
import { MobileSidebarSheet } from "./components/MobileSidebarSheet";
import { NewRunModal } from "./components/NewRunModal";
import { OmnisearchModal } from "./components/OmnisearchModal";
import { PokemonSetModal } from "./components/PokemonSetModal";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { TopBar, type WorkspaceMode } from "./components/TopBar";
import { isTouchPrimaryViewport } from "./hooks/useIsTouchDevice";
import {
  KeyboardShortcutsModal,
  ShortcutsWalkthrough,
  hasSeenShortcutsTour,
  markShortcutsTourSeen,
  type WalkthroughShortcutAction,
} from "./components/KeyboardShortcutsModal";
import {
  buildDerivedDexIndex,
  formatTrainerDisplayName,
  getActiveLevelCap,
  getBadgesEarned,
  getNextBoss,
  getTrainerRouteQueue,
} from "./data/dex";
import { buildFeedbackIssueUrl } from "./data/feedback";
import { fetchGameBundle, fetchGameCatalog } from "./data/loader";
import { buildOmnisearchIndex } from "./data/search";
import { RunProvider, useRunStore } from "./state/runStore";
import { SettingsProvider, useSettingsStore } from "./state/settingsStore";
import { TabProvider, useTabStore } from "./state/tabStore";
import type { GameBundle, GameCatalog } from "./types/bundle";
import { ROSTER_TAB, RUN_TAB, type RunState, type TabKind } from "./types/run";
import { LocationView } from "./views/LocationView";
import { NewTabView } from "./views/NewTabView";
import { PokemonView } from "./views/PokemonView";
import { AbilityView, ItemView, MoveView, TypeView } from "./views/ReferenceViews";
import { RosterView } from "./views/RosterView";
import { RunView } from "./views/RunView";
import { TrainerView } from "./views/TrainerView";

// The calculator pulls in @smogon/calc (all-generation data, ~700 KB of the
// bundle), so it is fetched only when Calc mode is first opened.
const DamageCalcWorkspace = lazy(() =>
  import("./components/DamageCalcWorkspace").then((module) => ({
    default: module.DamageCalcWorkspace,
  })),
);

interface ToastMessage {
  kind: "info" | "error";
  text: string;
}

function resolveEntityLabel(bundle: GameBundle, kind: TabKind, slug: string): string | null {
  switch (kind) {
    case "run":
      return "Run";
    case "roster":
      return "Roster";
    case "new":
      return "New tab";
    case "pokemon":
      return bundle.pokemon[slug]?.display_name ?? null;
    case "location":
      return bundle.locations[slug]?.name ?? null;
    case "trainer":
      return bundle.trainers[slug]
        ? formatTrainerDisplayName(bundle.trainers[slug])
        : null;
    case "move":
      return bundle.moves[slug]?.name ?? null;
    case "type":
      return bundle.types[slug]?.name ?? null;
    case "item":
      return bundle.items[slug]?.name ?? null;
    case "ability":
      return bundle.abilities[slug]?.name ?? null;
  }
}

interface WorkspaceShellProps {
  bundle: GameBundle;
  activeRun: RunState;
  isLegalModalOpen: boolean;
  isNewRunOpen: boolean;
  onOpenNewRun: () => void;
  onImportRunFile: (file: File) => void;
  onExportRun: () => void;
  onOpenLegal: (section: LegalSection) => void;
}

function WorkspaceShell({
  bundle,
  activeRun,
  isLegalModalOpen,
  isNewRunOpen,
  onOpenNewRun,
  onImportRunFile,
  onExportRun,
  onOpenLegal,
}: WorkspaceShellProps): ReactElement {
  const {
    runs,
    selectRun,
    upsertEncounter,
    deleteEncounter,
    setPokemonStatus,
    swapPartyMember,
    reorderParty,
    evolveEncounter,
    setTrainerBeaten,
    addCustomLocation,
    removeCustomLocation,
  } = useRunStore();
  const { tabs, activeTab, activeTabId, openTab, activateTab, closeTab } = useTabStore();
  const { isCompact } = useSettingsStore();

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("tracker");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [calcTarget, setCalcTarget] = useState<{
    trainerId: string | null;
    partyIndex?: number;
    trainerQueue?: CalcTrainerQueue | null;
  }>({ trainerId: null });
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchOpensNewTab, setSearchOpensNewTab] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isWalkthroughOpen, setIsWalkthroughOpen] = useState(false);
  const [walkthroughTrigger, setWalkthroughTrigger] = useState<{
    action: WalkthroughShortcutAction;
    seq: number;
  } | null>(null);
  const [walkthroughStepAction, setWalkthroughStepAction] =
    useState<WalkthroughShortcutAction | null>(null);

  const lastActiveTabIdRef = useRef<string>(activeTabId);
  const previousTabIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastActiveTabIdRef.current !== activeTabId) {
      previousTabIdRef.current = lastActiveTabIdRef.current;
      lastActiveTabIdRef.current = activeTabId;
    }
  }, [activeTabId]);

  const notifyWalkthrough = useCallback((action: WalkthroughShortcutAction) => {
    setWalkthroughTrigger((prev) => ({ action, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Check first-visit walkthrough on mount (skip on touch-only mobile viewports)
  useEffect(() => {
    if (!hasSeenShortcutsTour() && !isTouchPrimaryViewport()) {
      // Small timeout to let initial render settle
      const timer = window.setTimeout(() => {
        setIsWalkthroughOpen(true);
      }, 800);
      return () => window.clearTimeout(timer);
    }
  }, []);
  const [encounterModalLocationId, setEncounterModalLocationId] = useState<string | null>(null);
  const [setModalLocationId, setSetModalLocationId] = useState<string | null>(null);
  const [selectedRosterLocationId, setSelectedRosterLocationId] = useState<string | null>(null);

  const dexIndex = useMemo(() => buildDerivedDexIndex(bundle), [bundle]);
  const omnisearchIndex = useMemo(() => buildOmnisearchIndex(bundle), [bundle]);

  const badgesEarned = useMemo(
    () => getBadgesEarned(dexIndex, activeRun.beatenTrainers),
    [dexIndex, activeRun.beatenTrainers],
  );
  const totalBadges = dexIndex.gymLeaders.length || 8;
  const nextBoss = useMemo(
    () => getNextBoss(dexIndex, activeRun.beatenTrainers),
    [dexIndex, activeRun.beatenTrainers],
  );
  const levelCap = useMemo(
    () => getActiveLevelCap(dexIndex, activeRun.beatenTrainers),
    [dexIndex, activeRun.beatenTrainers],
  );

  const { partyCount, caughtCount } = useMemo(() => {
    let party = 0;
    let caught = 0;
    for (const rec of Object.values(activeRun.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        caught += 1;
        if (rec.status === "party") {
          party += 1;
        }
      }
    }
    return { partyCount: party, caughtCount: caught };
  }, [activeRun.encounters]);

  const feedbackUrl = useMemo(
    () =>
      buildFeedbackIssueUrl({
        gameId: bundle.meta.id,
        gameName: bundle.meta.name,
        workspaceMode,
        activeTab,
        badgesEarned,
        totalBadges,
        partyCount,
        caughtCount,
      }),
    [
      bundle.meta.id,
      bundle.meta.name,
      workspaceMode,
      activeTab,
      badgesEarned,
      totalBadges,
      partyCount,
      caughtCount,
    ],
  );

  // Global keyboard shortcuts: T (Tracker mode), C (Calc mode), R (Run tab), X (close tab); Cmd+K / Ctrl+K or '/' opens Omnisearch; Esc opens shortcuts modal
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "c"
      ) {
        event.preventDefault();
        setWorkspaceMode((prev) => (prev === "tracker" ? "calc" : "tracker"));
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsSearchOpen((prev) => {
          const next = !prev;
          if (next) {
            notifyWalkthrough("search");
          }
          return next;
        });
        return;
      }
      const keyLower = event.key.toLowerCase();
      const isUnmodified = !event.metaKey && !event.ctrlKey && !event.altKey;
      const isTabDigit =
        isUnmodified &&
        !event.shiftKey &&
        event.key >= "1" &&
        event.key <= "9";
      const isTabNavKey =
        isUnmodified &&
        !event.shiftKey &&
        (event.key === "[" || event.key === "]" || event.key === "`");
      const anyOverlayOpen =
        isSearchOpen ||
        isSettingsOpen ||
        isMobileSidebarOpen ||
        isLegalModalOpen ||
        isNewRunOpen ||
        isShortcutsModalOpen ||
        encounterModalLocationId !== null ||
        setModalLocationId !== null;
      if (event.defaultPrevented || anyOverlayOpen) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      const isTyping =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable);
      if (isTyping) {
        return;
      }

      if (event.key === "/") {
        event.preventDefault();
        setIsSearchOpen(true);
        notifyWalkthrough("search");
      } else if (event.key === ",") {
        event.preventDefault();
        setIsSettingsOpen(true);
      } else if (isTabDigit) {
        const digit = Number(event.key);
        const targetTab =
          digit === 9 ? tabs[tabs.length - 1] : tabs[digit - 1];
        if (targetTab) {
          event.preventDefault();
          setWorkspaceMode("tracker");
          activateTab(targetTab.id);
          notifyWalkthrough("jump-tab");
        } else if (isWalkthroughOpen && walkthroughStepAction === "jump-tab") {
          event.preventDefault();
          notifyWalkthrough("jump-tab");
        }
      } else if (isTabNavKey && event.key !== "`") {
        if (tabs.length > 1) {
          const currentIdx = tabs.findIndex((t) => t.id === activeTabId);
          const baseIdx = currentIdx === -1 ? 0 : currentIdx;
          const delta = event.key === "]" ? 1 : -1;
          const nextIdx = (baseIdx + delta + tabs.length) % tabs.length;
          event.preventDefault();
          setWorkspaceMode("tracker");
          activateTab(tabs[nextIdx].id);
          notifyWalkthrough("cycle-tab");
        }
      } else if (isTabNavKey) {
        const prevId = previousTabIdRef.current;
        if (
          prevId &&
          prevId !== activeTabId &&
          tabs.some((t) => t.id === prevId)
        ) {
          event.preventDefault();
          setWorkspaceMode("tracker");
          activateTab(prevId);
          notifyWalkthrough("flip-tab");
        } else if (isWalkthroughOpen && walkthroughStepAction === "flip-tab") {
          event.preventDefault();
          notifyWalkthrough("flip-tab");
        }
      } else if (!isUnmodified) {
        // The letter shortcuts below only fire without Cmd/Ctrl/Alt.
      } else if (keyLower === "n") {
        event.preventDefault();
        setWorkspaceMode("tracker");
        openTab("new", "", "New tab", { newTab: true });
        notifyWalkthrough("new-tab");
      } else if (keyLower === "escape") {
        event.preventDefault();
        setIsShortcutsModalOpen(true);
        notifyWalkthrough("shortcuts");
      } else if (keyLower === "r") {
        event.preventDefault();
        setWorkspaceMode("tracker");
        activateTab(RUN_TAB.id);
        notifyWalkthrough("run");
      } else if (keyLower === "b") {
        event.preventDefault();
        setWorkspaceMode("tracker");
        activateTab(ROSTER_TAB.id);
        notifyWalkthrough("roster");
      } else if (keyLower === "t") {
        event.preventDefault();
        setWorkspaceMode("tracker");
        notifyWalkthrough("tracker");
      } else if (keyLower === "c") {
        event.preventDefault();
        setWorkspaceMode("calc");
        notifyWalkthrough("calc");
      } else if (keyLower === "x") {
        if (
          workspaceMode === "tracker" &&
          activeTabId !== RUN_TAB.id &&
          activeTabId !== ROSTER_TAB.id
        ) {
          event.preventDefault();
          closeTab(activeTabId);
          notifyWalkthrough("close-tab");
        } else if (
          isWalkthroughOpen &&
          walkthroughStepAction === "close-tab"
        ) {
          event.preventDefault();
          notifyWalkthrough("close-tab");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activateTab,
    activeTabId,
    tabs,
    closeTab,
    openTab,
    isSearchOpen,
    isSettingsOpen,
    isMobileSidebarOpen,
    isLegalModalOpen,
    isNewRunOpen,
    isShortcutsModalOpen,
    isWalkthroughOpen,
    walkthroughStepAction,
    encounterModalLocationId,
    setModalLocationId,
    workspaceMode,
    notifyWalkthrough,
  ]);

  const handleOpenEncounterModal = useCallback((locationId: string) => {
    setEncounterModalLocationId(locationId);
  }, []);

  const handleCloseEncounterModal = useCallback(() => {
    setEncounterModalLocationId(null);
  }, []);

  const handleOpenCalc = useCallback(() => {
    setWorkspaceMode("calc");
  }, []);

  const handleFinishWalkthrough = useCallback(() => {
    markShortcutsTourSeen();
    setIsWalkthroughOpen(false);
  }, []);

  const handleOpenCalcForTrainer = useCallback(
    (trainerId: string, partyIndex?: number) => {
      const queue = getTrainerRouteQueue(bundle, dexIndex, activeRun, trainerId);
      setCalcTarget({
        trainerId,
        partyIndex,
        trainerQueue: queue,
      });
      setWorkspaceMode("calc");
    },
    [activeRun, bundle, dexIndex],
  );

  const handleOpenCalcForRoute = useCallback(
    (locationName: string, trainerIds: string[], startTrainerId?: string) => {
      const firstUnbeatenId = trainerIds.find(
        (id) => !activeRun.beatenTrainers[id]?.beaten,
      );
      const targetId =
        startTrainerId ?? firstUnbeatenId ?? trainerIds[0] ?? null;
      setCalcTarget({
        trainerId: targetId,
        partyIndex: 0,
        trainerQueue: { title: locationName, trainerIds },
      });
      setWorkspaceMode("calc");
    },
    [activeRun.beatenTrainers],
  );

  const handleOpenTabAndReturnToTracker = useCallback(
    (kind: TabKind, slug: string, label: string) => {
      openTab(kind, slug, label, searchOpensNewTab ? { newTab: true } : undefined);
      setSearchOpensNewTab(false);
      setWorkspaceMode("tracker");
    },
    [openTab, searchOpensNewTab],
  );

  const renderActiveView = (): ReactElement => {
    switch (activeTab.kind) {
      case "run":
        return (
          <RunView
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            onOpenTab={openTab}
            onOpenEncounterModal={handleOpenEncounterModal}
            onSetPokemonStatus={setPokemonStatus}
            onToggleTrainerBeaten={setTrainerBeaten}
            onAddCustomLocation={addCustomLocation}
            onRemoveCustomLocation={removeCustomLocation}
          />
        );
      case "roster":
        return (
          <RosterView
            bundle={bundle}
            run={activeRun}
            selectedLocationId={selectedRosterLocationId}
            onSelectLocationId={setSelectedRosterLocationId}
            onOpenTab={openTab}
            onSetPokemonStatus={setPokemonStatus}
            onSwapPartyMember={swapPartyMember}
            onReorderParty={reorderParty}
            onEvolvePokemon={evolveEncounter}
            onEditPokemonSet={setSetModalLocationId}
            onOpenEncounterModal={handleOpenEncounterModal}
            onOpenCalc={handleOpenCalc}
          />
        );
      case "new":
        return (
          <NewTabView
            gameName={bundle.meta.name}
            omnisearchIndex={omnisearchIndex}
            nextBossId={nextBoss?.id ?? null}
            autoFocus={!isWalkthroughOpen}
            onSelect={(kind, slug, label) => openTab(kind, slug, label)}
          />
        );
      case "pokemon":
        return (
          <PokemonView
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            pokemonSlug={activeTab.slug}
            onOpenTab={openTab}
            onEditPokemonSet={setSetModalLocationId}
          />
        );
      case "location":
        return (
          <LocationView
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            locationId={activeTab.slug}
            onOpenTab={openTab}
            onOpenEncounterModal={handleOpenEncounterModal}
            onToggleTrainerBeaten={setTrainerBeaten}
            onOpenCalcForRoute={handleOpenCalcForRoute}
          />
        );
      case "trainer":
        return (
          <TrainerView
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            trainerId={activeTab.slug}
            onOpenTab={openTab}
            onToggleTrainerBeaten={setTrainerBeaten}
            onOpenCalcForTrainer={handleOpenCalcForTrainer}
          />
        );
      case "move":
        return (
          <MoveView
            bundle={bundle}
            dexIndex={dexIndex}
            slug={activeTab.slug}
            onOpenTab={openTab}
          />
        );
      case "type":
        return (
          <TypeView
            bundle={bundle}
            dexIndex={dexIndex}
            slug={activeTab.slug}
            onOpenTab={openTab}
          />
        );
      case "item":
        return (
          <ItemView
            bundle={bundle}
            dexIndex={dexIndex}
            slug={activeTab.slug}
            onOpenTab={openTab}
          />
        );
      case "ability":
        return (
          <AbilityView
            bundle={bundle}
            dexIndex={dexIndex}
            slug={activeTab.slug}
            onOpenTab={openTab}
          />
        );
    }
  };

  return (
    <div className="min-h-screen min-h-[100dvh] overflow-x-clip bg-slate-100 text-slate-900 flex flex-col">
      <TopBar
        activeRun={activeRun}
        runs={runs}
        gameName={bundle.meta.name}
        badgesEarned={badgesEarned}
        totalBadges={totalBadges}
        levelCap={levelCap}
        levelCapTrainerName={nextBoss ? formatTrainerDisplayName(nextBoss.trainer) : null}
        workspaceMode={workspaceMode}
        feedbackUrl={feedbackUrl}
        onChangeWorkspaceMode={setWorkspaceMode}
        onOpenSearch={() => setIsSearchOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onSelectRun={selectRun}
        onOpenNewRun={onOpenNewRun}
        onGoToRunTab={() => {
          setWorkspaceMode("tracker");
          activateTab(RUN_TAB.id);
        }}
        onGoToLevelCapTrainer={
          nextBoss
            ? () => {
                setWorkspaceMode("tracker");
                openTab("trainer", nextBoss.id, formatTrainerDisplayName(nextBoss.trainer));
              }
            : undefined
        }
        onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
      />

      {workspaceMode === "tracker" ? (
        <>
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onActivate={activateTab}
            onClose={closeTab}
            onOpenSearch={() => {
              setWorkspaceMode("tracker");
              openTab("new", "", "New tab", { newTab: true });
            }}
          />

          <main
            className={`mx-auto w-full max-w-[1440px] flex-1 ${
              isCompact ? "px-3 py-3 sm:px-4" : "px-3 py-4 sm:px-6 sm:py-6"
            }`}
          >
            <div
              className={`flex flex-col lg:flex-row lg:items-start ${
                isCompact ? "gap-4" : "gap-6"
              }`}
            >
              <div className="min-w-0 flex-1">{renderActiveView()}</div>
              <aside
                className={`hidden w-full shrink-0 lg:block ${
                  isCompact ? "lg:w-64 2xl:w-72" : "lg:w-72 2xl:w-80"
                }`}
              >
                <Sidebar
                  bundle={bundle}
                  dexIndex={dexIndex}
                  run={activeRun}
                  activeTab={activeTab}
                  selectedRosterLocationId={selectedRosterLocationId}
                  onOpenTab={openTab}
                  onEditPokemonSet={setSetModalLocationId}
                  onSetPokemonStatus={setPokemonStatus}
                  onSwapPartyMember={swapPartyMember}
                  onEvolvePokemon={evolveEncounter}
                  onOpenEncounterModal={handleOpenEncounterModal}
                  onOpenCalc={handleOpenCalc}
                  onExportRun={onExportRun}
                  onImportRunFile={onImportRunFile}
                />
              </aside>
            </div>
          </main>
        </>
      ) : (
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-6 sm:py-6">
          <Suspense
            fallback={
              <p className="py-10 text-center text-sm text-slate-500">
                Loading damage calculator…
              </p>
            }
          >
            <DamageCalcWorkspace
              bundle={bundle}
              dexIndex={dexIndex}
              run={activeRun}
              initialTrainerId={calcTarget.trainerId}
              initialPartyIndex={calcTarget.partyIndex}
              trainerQueue={calcTarget.trainerQueue ?? null}
              onActivateTrainerQueue={(queue) =>
                setCalcTarget((prev) => ({ ...prev, trainerQueue: queue }))
              }
              onClearTrainerQueue={() =>
                setCalcTarget((prev) => ({ ...prev, trainerQueue: null }))
              }
              onToggleTrainerBeaten={setTrainerBeaten}
              onOpenTab={handleOpenTabAndReturnToTracker}
            />
          </Suspense>
        </main>
      )}

      <Footer onOpenLegal={onOpenLegal} />

      <MobileBottomNav
        workspaceMode={workspaceMode}
        activeTabKind={activeTab.kind}
        partyCount={partyCount}
        isSidebarOpen={isMobileSidebarOpen}
        onGoToRun={() => {
          setIsMobileSidebarOpen(false);
          setWorkspaceMode("tracker");
          activateTab(RUN_TAB.id);
        }}
        onGoToRoster={() => {
          setIsMobileSidebarOpen(false);
          setWorkspaceMode("tracker");
          activateTab(ROSTER_TAB.id);
        }}
        onOpenSearch={() => {
          setIsMobileSidebarOpen(false);
          setIsSearchOpen(true);
        }}
        onGoToCalc={() => {
          setIsMobileSidebarOpen(false);
          setWorkspaceMode("calc");
        }}
        onToggleSidebar={() => setIsMobileSidebarOpen((open) => !open)}
      />

      <MobileSidebarSheet
        isOpen={isMobileSidebarOpen}
        onClose={() => setIsMobileSidebarOpen(false)}
        bundle={bundle}
        dexIndex={dexIndex}
        run={activeRun}
        activeTab={activeTab}
        selectedRosterLocationId={selectedRosterLocationId}
        onOpenTab={(kind, slug, label) => {
          openTab(kind, slug, label);
          setWorkspaceMode("tracker");
        }}
        onEditPokemonSet={setSetModalLocationId}
        onSetPokemonStatus={setPokemonStatus}
        onSwapPartyMember={swapPartyMember}
        onEvolvePokemon={evolveEncounter}
        onOpenEncounterModal={handleOpenEncounterModal}
        onOpenCalc={handleOpenCalc}
        onExportRun={onExportRun}
        onImportRunFile={onImportRunFile}
      />

      <SettingsDrawer
        isOpen={isSettingsOpen}
        feedbackUrl={feedbackUrl}
        onClose={() => setIsSettingsOpen(false)}
      />

      <OmnisearchModal
        isOpen={isSearchOpen}
        gameName={bundle.meta.name}
        omnisearchIndex={omnisearchIndex}
        nextBossId={nextBoss?.id ?? null}
        onSelect={handleOpenTabAndReturnToTracker}
        onClose={() => {
          setIsSearchOpen(false);
          setSearchOpensNewTab(false);
          if (isWalkthroughOpen && walkthroughStepAction === "shortcuts") {
            setIsShortcutsModalOpen(true);
            notifyWalkthrough("shortcuts");
          }
        }}
      />

      <KeyboardShortcutsModal
        isOpen={isShortcutsModalOpen}
        onClose={() => setIsShortcutsModalOpen(false)}
        onReplayWalkthrough={() => {
          setIsShortcutsModalOpen(false);
          setIsWalkthroughOpen(true);
        }}
      />

      <ShortcutsWalkthrough
        isOpen={isWalkthroughOpen}
        triggeredAction={walkthroughTrigger}
        onStepActionChange={setWalkthroughStepAction}
        onManualNext={(fromAction) => {
          if (fromAction === "new-tab" || fromAction === "search") {
            setIsSearchOpen(false);
            setSearchOpensNewTab(false);
          }
        }}
        onComplete={handleFinishWalkthrough}
        onDismiss={handleFinishWalkthrough}
      />

      {encounterModalLocationId !== null && (
        <EncounterModal
          key={encounterModalLocationId}
          bundle={bundle}
          dexIndex={dexIndex}
          run={activeRun}
          locationId={encounterModalLocationId}
          existing={activeRun.encounters[encounterModalLocationId]}
          onSave={(record) => {
            upsertEncounter(record);
            handleCloseEncounterModal();
          }}
          onDelete={(locationId) => {
            deleteEncounter(locationId);
            handleCloseEncounterModal();
          }}
          onClose={handleCloseEncounterModal}
        />
      )}
      {setModalLocationId !== null && activeRun.encounters[setModalLocationId] && (
        <PokemonSetModal
          key={setModalLocationId}
          bundle={bundle}
          record={activeRun.encounters[setModalLocationId]}
          onEvolve={evolveEncounter}
          onSave={(updated) => {
            upsertEncounter(updated);
            setSetModalLocationId(null);
          }}
          onClose={() => setSetModalLocationId(null)}
        />
      )}
    </div>
  );
}

function AppContent(): ReactElement {
  const { runs, activeRun, createRun, importRunJson, exportActiveRunJson } = useRunStore();

  const [catalog, setCatalog] = useState<GameCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<GameBundle | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [isNewRunOpen, setIsNewRunOpen] = useState(false);
  const [legalSection, setLegalSection] = useState<LegalSection | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((kind: ToastMessage["kind"], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 1. Load game catalog on startup
  useEffect(() => {
    let cancelled = false;
    fetchGameCatalog()
      .then((data) => {
        if (!cancelled) {
          setCatalog(data);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCatalogError(err instanceof Error ? err.message : "Failed to load game catalog.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Load the active run's GameBundle whenever activeRun.gameId changes
  useEffect(() => {
    if (!catalog || !activeRun) {
      setBundle(null);
      return;
    }
    const entry = catalog.games.find((g) => g.id === activeRun.gameId);
    if (!entry) {
      setBundleError(`Game '${activeRun.gameId}' was not found in the compiled catalog.`);
      setBundle(null);
      return;
    }

    let cancelled = false;
    setBundleError(null);
    fetchGameBundle(entry.bundle_file)
      .then((loaded) => {
        if (!cancelled) {
          setBundle(loaded);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setBundleError(err instanceof Error ? err.message : "Failed to load game bundle.");
          setBundle(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [catalog, activeRun?.gameId]);

  const handleCreateRun = useCallback(
    (gameId: string, name: string, rules: string[]) => {
      if (!catalog) {
        return;
      }
      const entry = catalog.games.find((g) => g.id === gameId);
      if (!entry) {
        showToast("error", `Game '${gameId}' not found.`);
        return;
      }
      fetchGameBundle(entry.bundle_file)
        .then((loaded) => {
          createRun(gameId, name, rules);
          setBundle(loaded);
          setIsNewRunOpen(false);
          showToast("info", `Started "${name}".`);
        })
        .catch(() => {
          createRun(gameId, name, rules);
          setIsNewRunOpen(false);
        });
    },
    [catalog, createRun, showToast],
  );

  const handleExportRun = useCallback(() => {
    const json = exportActiveRunJson();
    if (!json || !activeRun) {
      return;
    }
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeName = activeRun.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    link.href = url;
    link.download = `${safeName || "nuzlocke-run"}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("info", `Exported "${activeRun.name}".`);
  }, [activeRun, exportActiveRunJson, showToast]);

  const handleImportRunFile = useCallback(
    (file: File) => {
      file
        .text()
        .then((raw) => {
          const result = importRunJson(raw);
          if (result.ok) {
            setIsNewRunOpen(false);
            showToast("info", `Imported "${result.run.name}".`);
          } else {
            showToast("error", result.error);
          }
        })
        .catch(() => {
          showToast("error", "Could not read the selected file.");
        });
    },
    [importRunJson, showToast],
  );

  const resolveLabel = useCallback(
    (kind: TabKind, slug: string): string | null => {
      if (!bundle) {
        return null;
      }
      return resolveEntityLabel(bundle, kind, slug);
    },
    [bundle],
  );

  if (catalogError) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col">
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
            <h1 className="text-lg font-semibold text-red-700">Failed to load game catalog</h1>
            <p className="mt-2 text-sm text-slate-600">{catalogError}</p>
            <p className="mt-3 text-xs text-slate-500">
              Make sure you have compiled the bundles with{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5">uv run catchem build --all</code>.
            </p>
          </div>
        </div>
        <Footer onOpenLegal={setLegalSection} />
        <LegalModal
          activeSection={legalSection}
          onChangeSection={setLegalSection}
          onClose={() => setLegalSection(null)}
        />
      </div>
    );
  }

  if (!catalog) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col">
        <div className="flex flex-1 items-center justify-center">
          <div className="text-sm text-slate-500">Loading games…</div>
        </div>
        <Footer onOpenLegal={setLegalSection} />
        <LegalModal
          activeSection={legalSection}
          onChangeSection={setLegalSection}
          onClose={() => setLegalSection(null)}
        />
      </div>
    );
  }

  const mustCreateRun = !activeRun;

  return (
    <>
      {activeRun && bundle ? (
        <TabProvider
          runId={activeRun.id}
          gameId={bundle.meta.id}
          resolveLabel={resolveLabel}
          onLongPressNewTab={(tab) =>
            showToast("info", `Opened ${tab.label} in new tab`)
          }
        >
          <WorkspaceShell
            bundle={bundle}
            activeRun={activeRun}
            isLegalModalOpen={legalSection !== null}
            isNewRunOpen={isNewRunOpen}
            onOpenNewRun={() => setIsNewRunOpen(true)}
            onImportRunFile={handleImportRunFile}
            onExportRun={handleExportRun}
            onOpenLegal={setLegalSection}
          />
        </TabProvider>
      ) : activeRun && bundleError ? (
        <div className="min-h-screen bg-slate-100 flex flex-col">
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
              <h1 className="text-lg font-semibold text-red-700">Could not load game bundle</h1>
              <p className="mt-2 text-sm text-slate-600">{bundleError}</p>
              <button
                type="button"
                onClick={() => setIsNewRunOpen(true)}
                className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Start a new run
              </button>
            </div>
          </div>
          <Footer onOpenLegal={setLegalSection} />
        </div>
      ) : activeRun ? (
        <div className="min-h-screen bg-slate-100 flex flex-col">
          <div className="flex flex-1 items-center justify-center">
            <div className="text-sm text-slate-500">Loading game data into memory…</div>
          </div>
          <Footer onOpenLegal={setLegalSection} />
        </div>
      ) : (
        <div className="min-h-screen bg-slate-100 flex flex-col">
          <div className="flex-1" />
          <Footer onOpenLegal={setLegalSection} />
        </div>
      )}

      <NewRunModal
        isOpen={mustCreateRun || isNewRunOpen}
        catalog={catalog.games}
        existingRuns={runs}
        canClose={!mustCreateRun}
        onCreateRun={handleCreateRun}
        onImportRunFile={handleImportRunFile}
        onClose={() => setIsNewRunOpen(false)}
      />

      <LegalModal
        activeSection={legalSection}
        onChangeSection={setLegalSection}
        onClose={() => setLegalSection(null)}
      />

      {toast && (
        <div
          role="status"
          className={`fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-50 rounded-lg px-4 py-2.5 text-center text-sm font-medium shadow-lg md:right-4 md:bottom-4 md:left-auto md:text-left ${
            toast.kind === "error"
              ? "bg-red-600 text-white"
              : "border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)]"
          }`}
        >
          {toast.text}
        </div>
      )}
    </>
  );
}

export function App(): ReactElement {
  return (
    <SettingsProvider>
      <RunProvider>
        <AppContent />
      </RunProvider>
    </SettingsProvider>
  );
}
