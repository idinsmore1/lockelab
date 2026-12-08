import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { RotateCcw, X } from "lucide-react";
import { BossVictoryModal } from "./components/BossVictoryModal";
import type { CalcTrainerQueue } from "./components/DamageCalcWorkspace";
import { EncounterModal } from "./components/EncounterModal";
import { Footer } from "./components/Footer";
import { HallOfFameModal } from "./components/HallOfFameModal";
import {
  KeyboardShortcutsModal,
  ShortcutsWalkthrough,
  hasSeenShortcutsTour,
  markShortcutsTourSeen,
  type WalkthroughShortcutAction,
} from "./components/KeyboardShortcutsModal";
import { LegalModal, type LegalSection } from "./components/LegalModal";
import { MobileBottomNav } from "./components/MobileBottomNav";
import { MobileSidebarSheet } from "./components/MobileSidebarSheet";
import { NewRunModal } from "./components/NewRunModal";
import { OmnisearchModal } from "./components/OmnisearchModal";
import { PokemonSetModal } from "./components/PokemonSetModal";
import { PwaUpdateToast } from "./components/PwaUpdateToast";
import { SaveImportModal } from "./components/SaveImportModal";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { TopBar, type WorkspaceMode } from "./components/TopBar";
import { UpNextBossToast, type UpNextBossNotice } from "./components/UpNextBossToast";
import {
  buildDerivedDexIndex,
  formatTrainerDisplayName,
  getActiveLevelCapInfo,
  getBadgesEarned,
  getNextBoss,
  getTrainerRouteQueue,
  getUpNextBossAfterDefeat,
  hasDefeatedChampion,
  isBossVictoryPromptEligible,
  isChampionBoss,
  isFinalChampionBoss,
  type DerivedDexIndex,
} from "./data/dex";
import {
  getWinningRunExportFilename,
  serializeWinningRunExport,
  type WinningRunExportOptions,
} from "./data/winningRunExport";
import { buildFeedbackUrl } from "./data/feedback";
import { fetchGameBundle } from "./data/loader";
import { buildOmnisearchIndex } from "./data/search";
import { useAppShortcuts } from "./hooks/useAppShortcuts";
import { useGameBundle } from "./hooks/useGameBundle";
import { isTouchPrimaryViewport } from "./hooks/useIsTouchDevice";
import { useSaveFileHandle } from "./hooks/useSaveFileHandle";
import { RunProvider, useRunStore } from "./state/runStore";
import { SettingsProvider, useSettingsStore } from "./state/settingsStore";
import { TabProvider, useTabStore } from "./state/tabStore";
import type { GameBundle } from "./types/bundle";
import { ROSTER_TAB, RUN_TAB, type RunState, type TabKind } from "./types/run";
import { HallOfFameView } from "./views/HallOfFameView";
import { LocationView } from "./views/LocationView";
import { NewTabView } from "./views/NewTabView";
import { PokemonView } from "./views/PokemonView";
import { AbilityView, ItemView, MoveView, TypeView } from "./views/ReferenceViews";
import { RosterView } from "./views/RosterView";
import { RunView } from "./views/RunView";
import { TrainerView } from "./views/TrainerView";

// The calculator pulls in @smogon/calc (~700 KB), so it is fetched only when Calc mode is first opened.
const DamageCalcWorkspace = lazy(() =>
  import("./components/DamageCalcWorkspace").then((m) => ({ default: m.DamageCalcWorkspace })),
);

interface ToastMessage {
  kind: "info" | "error";
  text: string;
}

type WorkspaceOverlay =
  | { kind: "none" }
  | { kind: "settings" }
  | { kind: "mobileSidebar" }
  | { kind: "search"; openNewTab?: boolean }
  | { kind: "shortcuts" }
  | { kind: "encounter"; locationId: string }
  | { kind: "pokemonSet"; locationId: string }
  | { kind: "saveImport"; initialFile?: File | null }
  | {
      kind: "bossVictory";
      trainerId: string;
      isEditing: boolean;
      pendingUpNext?: UpNextBossNotice | null;
    }
  | { kind: "hallOfFame"; championTrainerId: string | null };

const REFERENCE_VIEWS = {
  move: MoveView,
  type: TypeView,
  item: ItemView,
  ability: AbilityView,
} as const;

function resolveEntityLabel(bundle: GameBundle, kind: TabKind, slug: string): string | null {
  switch (kind) {
    case "run":
      return "Run";
    case "roster":
      return "Roster";
    case "hallOfFame":
      return "Hall of Fame";
    case "new":
      return "New tab";
    case "pokemon":
      return bundle.pokemon[slug]?.display_name ?? null;
    case "location":
      return bundle.locations[slug]?.name ?? null;
    case "trainer":
      return bundle.trainers[slug] ? formatTrainerDisplayName(bundle.trainers[slug]) : null;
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

function downloadJsonFile(filename: string, json: string): void {
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface WorkspaceShellProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  activeRun: RunState;
  isLegalModalOpen: boolean;
  isNewRunOpen: boolean;
  onOpenNewRun: () => void;
  onImportRunFile: (file: File) => void;
  onExportRun: () => void;
  onExportAllRuns: () => void;
  onOpenLegal: (section: LegalSection) => void;
}

function WorkspaceShell({
  bundle,
  dexIndex,
  activeRun,
  isLegalModalOpen,
  isNewRunOpen,
  onOpenNewRun,
  onImportRunFile,
  onExportRun,
  onExportAllRuns,
  onOpenLegal,
}: WorkspaceShellProps): ReactElement {
  const {
    runs,
    selectRun,
    renameRun,
    deleteRun,
    upsertEncounter,
    deleteEncounter,
    setPokemonStatus,
    swapPartyMember,
    reorderParty,
    evolveEncounter,
    setTrainerBeaten,
    setTrainerVictoryDetails,
    setHallOfFame,
    addCustomLocation,
    removeCustomLocation,
    syncRunFromSave,
  } = useRunStore();
  const {
    canUseNativePicker,
    linkedFileName,
    pickAndLinkSaveFile,
    readLinkedSaveFile,
  } = useSaveFileHandle(activeRun.id);
  const { tabs, activeTab, activeTabId, openTab, activateTab, closeTab } = useTabStore();
  const { isCompact, settings } = useSettingsStore();

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("tracker");
  const [hasOpenedCalc, setHasOpenedCalc] = useState(false);
  const [overlay, setOverlay] = useState<WorkspaceOverlay>({ kind: "none" });
  const [upNextNotice, setUpNextNotice] = useState<UpNextBossNotice | null>(null);
  const [calcTarget, setCalcTarget] = useState<{
    trainerId: string | null;
    partyIndex?: number;
    trainerQueue?: CalcTrainerQueue | null;
  }>({ trainerId: null });
  const [selectedRosterLocationId, setSelectedRosterLocationId] = useState<string | null>(null);
  const [isWalkthroughOpen, setIsWalkthroughOpen] = useState(false);
  const [walkthroughTrigger, setWalkthroughTrigger] = useState<{
    action: WalkthroughShortcutAction;
    seq: number;
  } | null>(null);
  const [walkthroughStepAction, setWalkthroughStepAction] =
    useState<WalkthroughShortcutAction | null>(null);

  const closeOverlay = useCallback(() => setOverlay({ kind: "none" }), []);
  const openEncounterModal = useCallback(
    (locationId: string) => setOverlay({ kind: "encounter", locationId }),
    [],
  );
  const openPokemonSetModal = useCallback(
    (locationId: string) => setOverlay({ kind: "pokemonSet", locationId }),
    [],
  );
  const openCalc = useCallback(() => setWorkspaceMode("calc"), []);
  const openSaveImportModal = useCallback(
    () => setOverlay({ kind: "saveImport", initialFile: null }),
    [],
  );
  const handleQuickResyncSave = useCallback(() => {
    void readLinkedSaveFile()
      .then((file) => {
        if (file) {
          setOverlay({ kind: "saveImport", initialFile: file });
        } else {
          setOverlay({ kind: "saveImport", initialFile: null });
        }
      })
      .catch(() => {
        setOverlay({ kind: "saveImport", initialFile: null });
      });
  }, [readLinkedSaveFile]);

  const notifyWalkthrough = useCallback((action: WalkthroughShortcutAction) => {
    setWalkthroughTrigger((prev) => ({ action, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const anyOverlayOpen = overlay.kind !== "none" || isLegalModalOpen || isNewRunOpen;
  const anyOverlayOpenRef = useRef(anyOverlayOpen);
  anyOverlayOpenRef.current = anyOverlayOpen;

  useEffect(() => {
    if (workspaceMode === "calc") {
      setHasOpenedCalc(true);
    }
  }, [workspaceMode]);

  useEffect(() => {
    if (anyOverlayOpenRef.current) return;
    if (!hasSeenShortcutsTour() && !isTouchPrimaryViewport()) {
      const timer = window.setTimeout(() => {
        if (!anyOverlayOpenRef.current) {
          setIsWalkthroughOpen(true);
        }
      }, 800);
      return () => window.clearTimeout(timer);
    }
  }, []);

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
  const levelCapInfo = useMemo(
    () => getActiveLevelCapInfo(bundle, dexIndex, activeRun),
    [bundle, dexIndex, activeRun],
  );
  const levelCap = levelCapInfo?.cap ?? null;

  const { partyCount, caughtCount } = useMemo(() => {
    let party = 0;
    let caught = 0;
    for (const rec of Object.values(activeRun.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        caught += 1;
        if (rec.status === "party") party += 1;
      }
    }
    return { partyCount: party, caughtCount: caught };
  }, [activeRun.encounters]);

  const feedbackUrl = useMemo(
    () =>
      buildFeedbackUrl({
        gameId: bundle.meta.id,
        gameName: bundle.meta.name,
        workspaceMode,
        activeTab,
        badgesEarned,
        totalBadges,
        partyCount,
        caughtCount,
      }),
    [bundle.meta.id, bundle.meta.name, workspaceMode, activeTab, badgesEarned, totalBadges, partyCount, caughtCount],
  );

  useAppShortcuts({
    tabs,
    activeTabId,
    workspaceMode,
    anyOverlayOpen,
    isSearchOpen: overlay.kind === "search" && !isLegalModalOpen && !isNewRunOpen,
    isWalkthroughOpen,
    walkthroughStepAction,
    onSetWorkspaceMode: setWorkspaceMode,
    onActivateTab: activateTab,
    onOpenTab: openTab,
    onCloseTab: closeTab,
    onToggleSearch: () =>
      setOverlay((prev) => {
        if (prev.kind === "search") return { kind: "none" };
        notifyWalkthrough("search");
        return { kind: "search", openNewTab: true };
      }),
    onOpenSearch: () => setOverlay({ kind: "search", openNewTab: true }),
    onOpenSettings: () => setOverlay({ kind: "settings" }),
    onOpenShortcuts: () => setOverlay({ kind: "shortcuts" }),
    onNotifyWalkthrough: notifyWalkthrough,
  });

  const handleFinishWalkthrough = useCallback(() => {
    markShortcutsTourSeen();
    setIsWalkthroughOpen(false);
  }, []);

  const handleOpenCalcForTrainer = useCallback(
    (trainerId: string, partyIndex?: number) => {
      setCalcTarget({
        trainerId,
        partyIndex,
        trainerQueue: getTrainerRouteQueue(bundle, dexIndex, activeRun, trainerId),
      });
      setWorkspaceMode("calc");
    },
    [activeRun, bundle, dexIndex],
  );

  const handleOpenCalcForRoute = useCallback(
    (locationName: string, trainerIds: string[], startTrainerId?: string) => {
      const firstUnbeatenId = trainerIds.find((id) => !activeRun.beatenTrainers[id]?.beaten);
      setCalcTarget({
        trainerId: startTrainerId ?? firstUnbeatenId ?? trainerIds[0] ?? null,
        partyIndex: 0,
        trainerQueue: { title: locationName, trainerIds },
      });
      setWorkspaceMode("calc");
    },
    [activeRun.beatenTrainers],
  );

  const handleOpenTabAndReturnToTracker = useCallback(
    (kind: TabKind, slug: string, label: string) => {
      const openNewTab = overlay.kind === "search" && Boolean(overlay.openNewTab);
      openTab(kind, slug, label, openNewTab ? { newTab: true } : undefined);
      setOverlay({ kind: "none" });
      setWorkspaceMode("tracker");
    },
    [openTab, overlay],
  );

  const handleExportWinningRun = useCallback(
    (options: WinningRunExportOptions, runOverride?: RunState) => {
      const targetRun = runOverride ?? activeRun;
      const json = serializeWinningRunExport(bundle, dexIndex, targetRun, options);
      downloadJsonFile(getWinningRunExportFilename(bundle, targetRun), json);
    },
    [activeRun, bundle, dexIndex],
  );

  const handleOpenHallOfFameTab = useCallback(() => {
    setWorkspaceMode("tracker");
    openTab("hallOfFame", "", "Hall of Fame", { newTab: true });
  }, [openTab]);

  const handleOpenHallOfFameModal = useCallback(() => {
    const championEntry = dexIndex.bosses.find(
      ({ id, trainer }) => isChampionBoss(trainer) && Boolean(activeRun.beatenTrainers[id]?.beaten),
    );
    setOverlay({
      kind: "hallOfFame",
      championTrainerId: activeRun.hallOfFame?.championTrainerId ?? championEntry?.id ?? null,
    });
  }, [activeRun.beatenTrainers, activeRun.hallOfFame?.championTrainerId, dexIndex.bosses]);

  const handleEditBossTeam = useCallback((trainerId: string) => {
    setOverlay({ kind: "bossVictory", trainerId, isEditing: true });
  }, []);

  const handleToggleTrainerBeaten = useCallback(
    (trainerId: string, beaten: boolean) => {
      setTrainerBeaten(trainerId, beaten);
      if (!beaten) {
        return;
      }
      const defeated = bundle.trainers[trainerId];
      if (!defeated) {
        return;
      }

      if (isFinalChampionBoss(bundle, dexIndex, activeRun, trainerId)) {
        setUpNextNotice(null);
        setOverlay({ kind: "hallOfFame", championTrainerId: trainerId });
        return;
      }

      const upNext = getUpNextBossAfterDefeat(
        bundle,
        dexIndex,
        activeRun,
        trainerId,
      );
      const nextNotice: UpNextBossNotice | null = upNext
        ? {
            id: Date.now(),
            defeatedLabel:
              defeated.boss_category === "rival" && bundle.meta.generation === 4
                ? bundle.meta.region === "sinnoh"
                  ? "Barry"
                  : bundle.meta.region === "johto"
                    ? "Silver"
                    : formatTrainerDisplayName(defeated)
                : formatTrainerDisplayName(defeated),
            nextBossId: upNext.id,
            nextTrainer: upNext.trainer,
            treatRivalAsCap: activeRun.rules.includes("rival-level-caps"),
          }
        : null;

      if (isBossVictoryPromptEligible(defeated) && settings.promptBossVictoryTeam) {
        setOverlay({
          kind: "bossVictory",
          trainerId,
          isEditing: false,
          pendingUpNext: nextNotice,
        });
        return;
      }

      if (nextNotice) {
        setUpNextNotice(nextNotice);
      }
    },
    [activeRun, bundle, dexIndex, setTrainerBeaten, settings.promptBossVictoryTeam],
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
            onOpenEncounterModal={openEncounterModal}
            onSetPokemonStatus={setPokemonStatus}
            onToggleTrainerBeaten={handleToggleTrainerBeaten}
            onAddCustomLocation={addCustomLocation}
            onRemoveCustomLocation={removeCustomLocation}
            onOpenHallOfFame={handleOpenHallOfFameTab}
            onOpenHallOfFameModal={handleOpenHallOfFameModal}
            onOpenSaveImport={openSaveImportModal}
            onQuickResyncSave={handleQuickResyncSave}
            linkedSaveFileName={linkedFileName}
          />
        );
      case "hallOfFame":
        return (
          <HallOfFameView
            bundle={bundle}
            dexIndex={dexIndex}
            run={activeRun}
            onOpenTab={openTab}
            onEditHallOfFame={handleOpenHallOfFameModal}
            onEditBossTeam={handleEditBossTeam}
            onExportWinningRun={(options) => handleExportWinningRun(options)}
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
            onEditPokemonSet={openPokemonSetModal}
            onOpenEncounterModal={openEncounterModal}
            onOpenCalc={openCalc}
            onOpenSaveImport={openSaveImportModal}
            onQuickResyncSave={handleQuickResyncSave}
            linkedSaveFileName={linkedFileName}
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
            onEditPokemonSet={openPokemonSetModal}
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
            onOpenEncounterModal={openEncounterModal}
            onToggleTrainerBeaten={handleToggleTrainerBeaten}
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
            onToggleTrainerBeaten={handleToggleTrainerBeaten}
            onOpenCalcForTrainer={handleOpenCalcForTrainer}
            onEditBossTeam={handleEditBossTeam}
          />
        );
      case "move":
      case "type":
      case "item":
      case "ability": {
        const RefView = REFERENCE_VIEWS[activeTab.kind];
        return <RefView bundle={bundle} dexIndex={dexIndex} slug={activeTab.slug} onOpenTab={openTab} />;
      }
    }
  };

  const sharedSidebarProps = {
    bundle,
    dexIndex,
    run: activeRun,
    activeTab,
    selectedRosterLocationId,
    onEditPokemonSet: openPokemonSetModal,
    onSetPokemonStatus: setPokemonStatus,
    onSwapPartyMember: swapPartyMember,
    onEvolvePokemon: evolveEncounter,
    onOpenEncounterModal: openEncounterModal,
    onOpenCalc: openCalc,
    onExportRun,
    onExportAllRuns,
    runCount: runs.length,
    onImportRunFile,
  };

  const hasMountedCalc = hasOpenedCalc || workspaceMode === "calc";

  const encounterLocationId = overlay.kind === "encounter" ? overlay.locationId : null;
  const setModalRecord =
    overlay.kind === "pokemonSet" ? activeRun.encounters[overlay.locationId] : undefined;

  return (
    <div className="min-h-screen min-h-[100dvh] overflow-x-clip bg-slate-100 text-slate-900 flex flex-col">
      <TopBar
        activeRun={activeRun}
        runs={runs}
        gameName={bundle.meta.name}
        badgesEarned={badgesEarned}
        totalBadges={totalBadges}
        levelCap={levelCap}
        levelCapTrainerName={levelCapInfo ? formatTrainerDisplayName(levelCapInfo.trainer) : null}
        workspaceMode={workspaceMode}
        feedbackUrl={feedbackUrl}
        onChangeWorkspaceMode={setWorkspaceMode}
        onOpenSearch={() => setOverlay({ kind: "search", openNewTab: true })}
        onOpenSettings={() => setOverlay({ kind: "settings" })}
        onSelectRun={selectRun}
        onRenameRun={renameRun}
        onDeleteRun={deleteRun}
        onOpenNewRun={onOpenNewRun}
        onGoToRunTab={() => {
          setWorkspaceMode("tracker");
          activateTab(RUN_TAB.id);
        }}
        onGoToLevelCapTrainer={
          levelCapInfo
            ? () => {
                setWorkspaceMode("tracker");
                openTab("trainer", levelCapInfo.trainerId, formatTrainerDisplayName(levelCapInfo.trainer));
              }
            : undefined
        }
        onOpenMobileSidebar={() => setOverlay({ kind: "mobileSidebar" })}
      />

      <div className={workspaceMode === "tracker" ? "flex flex-1 flex-col" : "hidden"}>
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
          <div className={`flex flex-col lg:flex-row lg:items-start ${isCompact ? "gap-4" : "gap-6"}`}>
            <div className="min-w-0 flex-1">{renderActiveView()}</div>
            <aside
              className={`hidden w-full shrink-0 lg:block ${
                isCompact ? "lg:w-64 2xl:w-72" : "lg:w-72 2xl:w-80"
              }`}
            >
              <Sidebar {...sharedSidebarProps} onOpenTab={openTab} />
            </aside>
          </div>
        </main>
      </div>

      {hasMountedCalc && (
        <main
          className={`${
            workspaceMode === "calc" ? "block" : "hidden"
          } mx-auto w-full max-w-[1440px] flex-1 ${
            isCompact ? "px-3 py-3 sm:px-4" : "px-3 py-4 sm:px-6 sm:py-6"
          }`}
        >
          <Suspense fallback={<p className="py-10 text-center text-sm text-slate-500">Loading damage calculator…</p>}>
            <DamageCalcWorkspace
              bundle={bundle}
              dexIndex={dexIndex}
              run={activeRun}
              initialTrainerId={calcTarget.trainerId}
              initialPartyIndex={calcTarget.partyIndex}
              trainerQueue={calcTarget.trainerQueue ?? null}
              onActivateTrainerQueue={(queue) => setCalcTarget((prev) => ({ ...prev, trainerQueue: queue }))}
              onClearTrainerQueue={() => setCalcTarget((prev) => ({ ...prev, trainerQueue: null }))}
              onToggleTrainerBeaten={handleToggleTrainerBeaten}
              onUpdateEncounter={(locationId, patch) => {
                const existing = activeRun.encounters[locationId];
                if (!existing) return;
                upsertEncounter({ ...existing, ...patch });
              }}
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
        isSidebarOpen={overlay.kind === "mobileSidebar"}
        onGoToRun={() => {
          closeOverlay();
          setWorkspaceMode("tracker");
          activateTab(RUN_TAB.id);
        }}
        onGoToRoster={() => {
          closeOverlay();
          setWorkspaceMode("tracker");
          activateTab(ROSTER_TAB.id);
        }}
        onOpenSearch={() => setOverlay({ kind: "search", openNewTab: true })}
        onGoToCalc={() => {
          closeOverlay();
          setWorkspaceMode("calc");
        }}
        onToggleSidebar={() =>
          setOverlay((prev) => (prev.kind === "mobileSidebar" ? { kind: "none" } : { kind: "mobileSidebar" }))
        }
      />

      <MobileSidebarSheet
        isOpen={overlay.kind === "mobileSidebar"}
        onClose={closeOverlay}
        {...sharedSidebarProps}
        onOpenTab={(kind, slug, label) => {
          openTab(kind, slug, label);
          setWorkspaceMode("tracker");
        }}
      />

      <SettingsDrawer
        isOpen={overlay.kind === "settings"}
        feedbackUrl={feedbackUrl}
        onClose={closeOverlay}
      />

      <OmnisearchModal
        isOpen={overlay.kind === "search"}
        gameName={bundle.meta.name}
        omnisearchIndex={omnisearchIndex}
        nextBossId={nextBoss?.id ?? null}
        onSelect={handleOpenTabAndReturnToTracker}
        onClose={(reason) => {
          closeOverlay();
          if (reason === "escape" && isWalkthroughOpen && walkthroughStepAction === "shortcuts") {
            setOverlay({ kind: "shortcuts" });
            notifyWalkthrough("shortcuts");
          }
        }}
      />

      <KeyboardShortcutsModal
        isOpen={overlay.kind === "shortcuts"}
        onClose={closeOverlay}
        onReplayWalkthrough={() => {
          closeOverlay();
          setIsWalkthroughOpen(true);
        }}
      />

      <ShortcutsWalkthrough
        isOpen={isWalkthroughOpen}
        triggeredAction={walkthroughTrigger}
        onStepActionChange={setWalkthroughStepAction}
        onManualNext={(fromAction) => {
          if (fromAction === "new-tab" || fromAction === "search") {
            setOverlay((prev) => (prev.kind === "search" ? { kind: "none" } : prev));
          }
        }}
        onComplete={handleFinishWalkthrough}
        onDismiss={handleFinishWalkthrough}
      />

      <UpNextBossToast
        bundle={bundle}
        notice={upNextNotice}
        onViewTrainer={(trainerId, label) => {
          setWorkspaceMode("tracker");
          openTab("trainer", trainerId, label);
        }}
        onOpenCalc={(trainerId) => {
          setCalcTarget({
            trainerId,
            trainerQueue: getTrainerRouteQueue(bundle, dexIndex, activeRun, trainerId),
          });
          setWorkspaceMode("calc");
        }}
        onDismiss={() => setUpNextNotice(null)}
      />

      {encounterLocationId !== null && (
        <EncounterModal
          key={encounterLocationId}
          bundle={bundle}
          dexIndex={dexIndex}
          run={activeRun}
          locationId={encounterLocationId}
          existing={activeRun.encounters[encounterLocationId]}
          onSave={(record) => {
            upsertEncounter(record);
            closeOverlay();
          }}
          onDelete={(locationId) => {
            deleteEncounter(locationId);
            closeOverlay();
          }}
          onClose={closeOverlay}
        />
      )}

      {setModalRecord && (
        <PokemonSetModal
          key={setModalRecord.locationId}
          bundle={bundle}
          record={setModalRecord}
          onEvolve={evolveEncounter}
          onSave={(updated) => {
            upsertEncounter(updated);
            closeOverlay();
          }}
          onClose={closeOverlay}
        />
      )}

      {overlay.kind === "bossVictory" && bundle.trainers[overlay.trainerId] && (
        <BossVictoryModal
          key={overlay.trainerId}
          bundle={bundle}
          run={activeRun}
          trainerId={overlay.trainerId}
          trainer={bundle.trainers[overlay.trainerId]}
          isEditing={overlay.isEditing}
          onSave={(details) => {
            setTrainerVictoryDetails(overlay.trainerId, details);
            const nextNotice = overlay.pendingUpNext;
            closeOverlay();
            if (nextNotice) {
              setUpNextNotice(nextNotice);
            }
          }}
          onClose={() => {
            const nextNotice = overlay.pendingUpNext;
            closeOverlay();
            if (nextNotice) {
              setUpNextNotice(nextNotice);
            }
          }}
        />
      )}

      <SaveImportModal
        isOpen={overlay.kind === "saveImport"}
        bundle={bundle}
        run={activeRun}
        initialFile={overlay.kind === "saveImport" ? (overlay.initialFile ?? null) : null}
        canUseNativePicker={canUseNativePicker}
        onPickNativeFile={pickAndLinkSaveFile}
        onApplySync={(updatedRun, summaryLabel) => {
          syncRunFromSave(updatedRun, summaryLabel);
        }}
        onClose={closeOverlay}
      />

      {overlay.kind === "hallOfFame" && (
        <HallOfFameModal
          bundle={bundle}
          dexIndex={dexIndex}
          run={activeRun}
          championTrainerId={overlay.championTrainerId}
          onSaveAndView={(record, exportOptions) => {
            setHallOfFame(record);
            if (exportOptions) {
              handleExportWinningRun(exportOptions, {
                ...activeRun,
                hallOfFame: record,
              });
            }
            closeOverlay();
            handleOpenHallOfFameTab();
          }}
          onClose={closeOverlay}
        />
      )}
    </div>
  );
}

function ShellFallback({
  onOpenLegal,
  children,
}: {
  onOpenLegal: (section: LegalSection) => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      <div className="flex flex-1 items-center justify-center p-6">{children}</div>
      <Footer onOpenLegal={onOpenLegal} />
    </div>
  );
}

function AppContent(): ReactElement {
  const {
    runs,
    activeRun,
    createRun,
    importRunJson,
    exportActiveRunJson,
    exportAllRunsJson,
    undo,
    undoLabel,
    clearUndo,
  } = useRunStore();
  const { catalog, catalogError, bundle, bundleError, setBundle } = useGameBundle(activeRun?.gameId ?? null);

  const [isNewRunOpen, setIsNewRunOpen] = useState(false);
  const [isCreatingRun, setIsCreatingRun] = useState(false);
  const [legalSection, setLegalSection] = useState<LegalSection | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((kind: ToastMessage["kind"], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!undoLabel) return;
    const timer = window.setTimeout(() => clearUndo(), 6000);
    return () => window.clearTimeout(timer);
  }, [undoLabel, clearUndo]);

  const handleCreateRun = useCallback(
    (gameId: string, name: string, rules: string[]) => {
      if (!catalog || isCreatingRun) return;
      const entry = catalog.games.find((g) => g.id === gameId);
      if (!entry) {
        showToast("error", `Game '${gameId}' not found.`);
        return;
      }
      setIsCreatingRun(true);
      fetchGameBundle(entry.bundle_file)
        .then((loaded) => {
          createRun(gameId, name, rules);
          setBundle(loaded);
          setIsNewRunOpen(false);
          showToast("info", `Started "${name}".`);
        })
        .catch((err: unknown) => {
          const detail = err instanceof Error ? err.message : "Failed to load game bundle.";
          showToast("error", `Could not start "${name}": ${detail}`);
        })
        .finally(() => {
          setIsCreatingRun(false);
        });
    },
    [catalog, createRun, isCreatingRun, setBundle, showToast],
  );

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
    const date = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`lockelab-all-runs-${date}.json`, json);
    showToast("info", `Exported ${runs.length} ${runs.length === 1 ? "run" : "runs"}.`);
  }, [exportAllRunsJson, runs.length, showToast]);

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
        .catch(() => showToast("error", "Could not read the selected file."));
    },
    [importRunJson, showToast],
  );

  const resolveLabel = useCallback(
    (kind: TabKind, slug: string): string | null => (bundle ? resolveEntityLabel(bundle, kind, slug) : null),
    [bundle],
  );

  const dexIndex = useMemo(
    () => (bundle ? buildDerivedDexIndex(bundle) : null),
    [bundle],
  );
  const championDefeated = useMemo(
    () =>
      activeRun && bundle && dexIndex && bundle.meta.id === activeRun.gameId
        ? hasDefeatedChampion(bundle, dexIndex, activeRun)
        : false,
    [activeRun, bundle, dexIndex],
  );

  const mustCreateRun = Boolean(catalog) && !activeRun;

  return (
    <>
      {catalogError ? (
        <ShellFallback onOpenLegal={setLegalSection}>
          <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
            <h1 className="text-lg font-semibold text-red-700">Failed to load game catalog</h1>
            <p className="mt-2 text-sm text-slate-600">{catalogError}</p>
            <p className="mt-3 text-xs text-slate-500">
              Make sure you have compiled the bundles with{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5">uv run lockelab build --all</code>.
            </p>
          </div>
        </ShellFallback>
      ) : !catalog ? (
        <ShellFallback onOpenLegal={setLegalSection}>
          <div className="text-sm text-slate-500">Loading games…</div>
        </ShellFallback>
      ) : activeRun && bundle && dexIndex && bundle.meta.id === activeRun.gameId ? (
        <TabProvider
          runId={activeRun.id}
          gameId={bundle.meta.id}
          pinHallOfFame={championDefeated}
          resolveLabel={resolveLabel}
          onLongPressNewTab={(tab) => showToast("info", `Opened ${tab.label} in new tab`)}
        >
          <WorkspaceShell
            key={activeRun.id}
            bundle={bundle}
            dexIndex={dexIndex}
            activeRun={activeRun}
            isLegalModalOpen={legalSection !== null}
            isNewRunOpen={isNewRunOpen}
            onOpenNewRun={() => setIsNewRunOpen(true)}
            onImportRunFile={handleImportRunFile}
            onExportRun={handleExportRun}
            onExportAllRuns={handleExportAllRuns}
            onOpenLegal={setLegalSection}
          />
        </TabProvider>
      ) : activeRun && bundleError ? (
        <ShellFallback onOpenLegal={setLegalSection}>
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
        </ShellFallback>
      ) : activeRun ? (
        <ShellFallback onOpenLegal={setLegalSection}>
          <div className="text-sm text-slate-500">Loading game data into memory…</div>
        </ShellFallback>
      ) : (
        <ShellFallback onOpenLegal={setLegalSection} />
      )}

      {catalog && (
        <NewRunModal
          isOpen={mustCreateRun || isNewRunOpen}
          catalog={catalog.games}
          existingRuns={runs}
          canClose={!mustCreateRun}
          isSubmitting={isCreatingRun}
          onCreateRun={handleCreateRun}
          onImportRunFile={handleImportRunFile}
          onClose={() => setIsNewRunOpen(false)}
        />
      )}

      <LegalModal
        activeSection={legalSection}
        onChangeSection={setLegalSection}
        onClose={() => setLegalSection(null)}
      />

      {undoLabel && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-[55] flex items-center justify-between gap-3 rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3.5 py-2.5 text-sm text-[var(--ce-header-text)] shadow-xl md:right-auto md:bottom-4 md:left-4 md:max-w-sm"
        >
          <span className="min-w-0 truncate text-xs font-medium">{undoLabel}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={undo}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-accent)] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={clearUndo}
              aria-label="Dismiss undo notification"
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ce-header-muted)] transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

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

      <PwaUpdateToast />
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
