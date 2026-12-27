/**
 * THROWAWAY PROTOTYPE — Wayfinder #55 (Save Editor Workspace)
 * Question: How should the Save Editor (top context & safety action strip,
 * 3 internal sub-tabs, 12-column roster + PokemonEditorPanel split, quick-inject
 * cards, and SaveSyncReviewPanel / Verified Save Patch Preview export dialog)
 * look and behave in Lab across full desktop (>=1280px), narrow desktop (~1024px),
 * and mobile (~390px), in light & dark themes and Comfortable/Compact density?
 *
 * Four variants switchable via `?variant=`:
 *   - orig: Original (Baseline) — untouched production SaveEditorWorkspace layout
 *   - A:    Lab Ledger — refined 4/8 split desk, unified top safety ledger strip,
 *           fused bookmark sub-tabs, clean specimen card & bag ledger
 *   - B:    Surgical Workbench — fused command header, horizontal Party/Box strip,
 *           2-column non-scrolling specimen desk + docked Live Patch & Safety Rail
 *   - C:    Compact Box Board — visual 2-col/3-col PC Box Grid, tabbed/dense specimen
 *           editor with visual stat bars, dense tabular bag, sticky bottom Safety Bar
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import {
  AlertTriangle,
  Award,
  Backpack,
  Check,
  Download,
  GitCompareArrows,
  HardDrive,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Skull,
  Sparkles,
  User,
  UserX,
} from "lucide-react";
import type { DerivedDexIndex } from "../data/dex";
import { getNextEvolutions } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { NATURE_INDEX_TO_SLUG } from "../data/save/tables/text";
import { STAT_KEYS, STAT_SHORT_LABELS, type StatKey } from "../data/stats";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry, StatSpread } from "../types/bundle";
import type { TabKind } from "../types/run";
import { ItemSprite } from "../components/ItemSprite";
import { ModalShell } from "../components/ModalShell";
import { PokemonSprite } from "../components/PokemonSprite";
import { TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING } from "../components/ui";
import { usePrototype } from "./prototypeContext";
import {
  computeDemoDiffs,
  computeDemoStat,
  createInitialDemoSave,
  DEMO_BOX_NAMES,
  DEMO_EV_BERRIES,
  DEMO_HELD_ITEMS,
  DEMO_SAFETY_SCENARIOS,
  getDemoNatureSummary,
  isMonDirty,
  sumDemoEvs,
  type DemoBagPocket,
  type DemoSavePokemon,
  type DemoSaveState,
  type SaveSafetyScenario,
} from "./saveEditorDemoData";

type EditorSubTab = "pokemon" | "bag" | "trainer";
type RosterFilter = "party" | "boxes" | "grave";

export interface SaveEditorVariantsProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  levelCap: number | null;
  levelCapTrainerName: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

interface EditorController {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  levelCap: number | null;
  levelCapTrainerName: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  isCompact: boolean;
  initial: DemoSaveState;
  state: DemoSaveState;
  subTab: EditorSubTab;
  setSubTab: (t: EditorSubTab) => void;
  rosterFilter: RosterFilter;
  setRosterFilter: (f: RosterFilter) => void;
  selectedBoxIndex: number | "all";
  setSelectedBoxIndex: (v: number | "all") => void;
  selectedSlotKey: string;
  setSelectedSlotKey: (k: string) => void;
  selectedMon: DemoSavePokemon;
  selectedEntry: PokemonEntry | undefined;
  activePocketId: string;
  setActivePocketId: (id: string) => void;
  activePocket: DemoBagPocket;
  addItemSlug: string;
  setAddItemSlug: (s: string) => void;
  autoBackup: boolean;
  setAutoBackup: (v: boolean) => void;
  scenario: SaveSafetyScenario;
  setScenario: (s: SaveSafetyScenario) => void;
  writable: boolean;
  hasMismatch: boolean;
  hasPendingIncoming: boolean;
  dismissIncoming: () => void;
  diffs: string[];
  statusNotice: string | null;
  clearNotice: () => void;
  exportOpen: boolean;
  setExportOpen: (open: boolean) => void;
  emulatorClosedAck: boolean;
  setEmulatorClosedAck: (v: boolean) => void;
  syncToRun: boolean;
  setSyncToRun: (v: boolean) => void;
  rollbackChoice: "keep-current" | "accept-save" | "create-separate-run";
  setRollbackChoice: (v: "keep-current" | "accept-save" | "create-separate-run") => void;
  missingChoice: "dead" | "released" | "keep";
  setMissingChoice: (v: "dead" | "released" | "keep") => void;
  matchChoice: string;
  setMatchChoice: (v: string) => void;
  updateMon: (slotKey: string, updater: (m: DemoSavePokemon) => DemoSavePokemon) => void;
  injectBagItem: (slug: string, name: string, pocketId: string, delta: number) => void;
  injectEvBerries: () => void;
  setBagQty: (pocketId: string, slug: string, qty: number) => void;
  updateTrainer: (updater: (t: DemoSaveState["trainer"]) => DemoSaveState["trainer"]) => void;
  revertAll: () => void;
  triggerBackup: () => void;
  triggerExportAction: (label: string) => void;
}

function useDemoSaveController(props: SaveEditorVariantsProps): EditorController {
  const { settings } = useSettingsStore();
  const isCompact = settings.density === "compact";
  const { surface, setSurface } = usePrototype();

  const initial = useMemo(() => createInitialDemoSave(), []);
  const [state, setState] = useState<DemoSaveState>(() => createInitialDemoSave());
  const [subTab, setSubTab] = useState<EditorSubTab>("pokemon");
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>("party");
  const [selectedBoxIndex, setSelectedBoxIndex] = useState<number | "all">("all");
  const [selectedSlotKey, setSelectedSlotKey] = useState<string>("party:0");
  const [activePocketId, setActivePocketId] = useState<string>("medicine");
  const [addItemSlug, setAddItemSlug] = useState<string>("rare-candy");
  const [autoBackup, setAutoBackup] = useState<boolean>(true);
  const [scenario, setScenario] = useState<SaveSafetyScenario>("normal");
  const [incomingDismissed, setIncomingDismissed] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [exportOpenLocal, setExportOpenLocal] = useState<boolean>(false);
  const [emulatorClosedAck, setEmulatorClosedAck] = useState<boolean>(false);
  const [syncToRun, setSyncToRun] = useState<boolean>(true);
  const [rollbackChoice, setRollbackChoice] = useState<"keep-current" | "accept-save" | "create-separate-run">("keep-current");
  const [missingChoice, setMissingChoice] = useState<"dead" | "released" | "keep">("dead");
  const [matchChoice, setMatchChoice] = useState<string>("sinnoh-route-202");

  // Allow PrototypeSwitcher `?surface=export` to open Export Preview across all 3 iframes
  const exportOpen = exportOpenLocal || surface === "export";
  const setExportOpen = (open: boolean) => {
    setExportOpenLocal(open);
    if (!open && surface === "export") {
      setSurface("none");
    }
  };

  useEffect(() => {
    setIncomingDismissed(false);
  }, [scenario]);

  const writable = scenario !== "readonly";
  const hasMismatch = scenario === "mismatch";
  const hasPendingIncoming = scenario === "readonly" && !incomingDismissed;

  const selectedMon = useMemo(
    () => state.pokemon.find((m) => m.slotKey === selectedSlotKey) ?? state.pokemon[0],
    [state.pokemon, selectedSlotKey],
  );
  const selectedEntry = props.bundle.pokemon[selectedMon.speciesSlug];

  const activePocket = useMemo(
    () => state.pockets.find((p) => p.id === activePocketId) ?? state.pockets[0],
    [state.pockets, activePocketId],
  );

  const diffs = useMemo(() => computeDemoDiffs(initial, state), [initial, state]);

  const updateMon = (slotKey: string, updater: (m: DemoSavePokemon) => DemoSavePokemon) => {
    if (!writable) return;
    setState((prev) => ({
      ...prev,
      pokemon: prev.pokemon.map((m) => (m.slotKey === slotKey ? updater(m) : m)),
    }));
  };

  const injectBagItem = (slug: string, name: string, pocketId: string, delta: number) => {
    if (!writable) return;
    setState((prev) => ({
      ...prev,
      pockets: prev.pockets.map((p) => {
        if (p.id !== pocketId || p.readOnlyReason) return p;
        const exists = p.items.some((i) => i.slug === slug);
        const items = exists
          ? p.items.map((i) => (i.slug === slug ? { ...i, qty: Math.min(i.maxQty, i.qty + delta) } : i))
          : [...p.items, { slug, name, qty: Math.min(999, delta), maxQty: 999 }];
        return { ...p, items };
      }),
    }));
    setStatusNotice(`Injected +${delta} ${name} into ${titleCaseSlug(pocketId)}.`);
  };

  const injectEvBerries = () => {
    if (!writable) return;
    setState((prev) => ({
      ...prev,
      pockets: prev.pockets.map((p) => {
        if (p.id !== "berries") return p;
        const nextItems = [...p.items];
        for (const b of DEMO_EV_BERRIES) {
          const idx = nextItems.findIndex((i) => i.slug === b.slug);
          if (idx >= 0) {
            nextItems[idx] = { ...nextItems[idx], qty: Math.min(999, nextItems[idx].qty + 50) };
          } else {
            nextItems.push({ slug: b.slug, name: b.name, qty: 50, maxQty: 999 });
          }
        }
        return { ...p, items: nextItems };
      }),
    }));
    setStatusNotice("Injected +50 of each EV-reducing berry (Pomeg–Tamato).");
  };

  const setBagQty = (pocketId: string, slug: string, qty: number) => {
    if (!writable) return;
    setState((prev) => ({
      ...prev,
      pockets: prev.pockets.map((p) =>
        p.id !== pocketId
          ? p
          : {
              ...p,
              items: p.items.map((i) =>
                i.slug === slug ? { ...i, qty: Math.max(0, Math.min(i.maxQty, qty)) } : i,
              ),
            },
      ),
    }));
  };

  const updateTrainer = (updater: (t: DemoSaveState["trainer"]) => DemoSaveState["trainer"]) => {
    if (!writable) return;
    setState((prev) => ({ ...prev, trainer: updater(prev.trainer) }));
  };

  const revertAll = () => {
    setState(createInitialDemoSave());
    setStatusNotice("Reverted all pending edits back to the loaded save.");
  };

  const triggerBackup = () => {
    setStatusNotice(`Downloaded untouched backup: ${state.fileName.replace(/\.sav$/, "")}.bak (512 KB).`);
  };

  const triggerExportAction = (label: string) => {
    setExportOpen(false);
    setStatusNotice(`${label} — checksums verified & re-parsed cleanly (prototype simulation).`);
  };

  return {
    ...props,
    isCompact,
    initial,
    state,
    subTab,
    setSubTab,
    rosterFilter,
    setRosterFilter,
    selectedBoxIndex,
    setSelectedBoxIndex,
    selectedSlotKey,
    setSelectedSlotKey,
    selectedMon,
    selectedEntry,
    activePocketId,
    setActivePocketId,
    activePocket,
    addItemSlug,
    setAddItemSlug,
    autoBackup,
    setAutoBackup,
    scenario,
    setScenario,
    writable,
    hasMismatch,
    hasPendingIncoming,
    dismissIncoming: () => setIncomingDismissed(true),
    diffs,
    statusNotice,
    clearNotice: () => setStatusNotice(null),
    exportOpen,
    setExportOpen,
    emulatorClosedAck,
    setEmulatorClosedAck,
    syncToRun,
    setSyncToRun,
    rollbackChoice,
    setRollbackChoice,
    missingChoice,
    setMissingChoice,
    matchChoice,
    setMatchChoice,
    updateMon,
    injectBagItem,
    injectEvBerries,
    setBagQty,
    updateTrainer,
    revertAll,
    triggerBackup,
    triggerExportAction,
  };
}

function getVisibleRoster(ctrl: EditorController): DemoSavePokemon[] {
  if (ctrl.rosterFilter === "party") {
    return ctrl.state.pokemon.filter((m) => m.container === "party");
  }
  if (ctrl.rosterFilter === "grave") {
    return ctrl.state.pokemon.filter((m) => m.container === "grave");
  }
  return ctrl.state.pokemon.filter(
    (m) =>
      m.container === "box" &&
      (ctrl.selectedBoxIndex === "all" || m.boxIndex === ctrl.selectedBoxIndex),
  );
}

function getMoveChoices(bundle: GameBundle, mon: DemoSavePokemon): string[] {
  const entry = bundle.pokemon[mon.speciesSlug];
  const set = new Set<string>(mon.moves.filter(Boolean));
  if (entry) {
    for (const lv of entry.learnset.level_up) set.add(lv.move);
    for (const tm of entry.learnset.machine.slice(0, 24)) set.add(tm);
  }
  return Array.from(set);
}

/* ============================================================================
   PROTOTYPE SCENARIO BAR (subtle inline test control so reviewer can test
   Normal / Mismatch / Rollback Review / Read-Only + Incoming Save states)
   ============================================================================ */
function ScenarioStrip({ ctrl, isLab }: { ctrl: EditorController; isLab: boolean }): ReactElement {
  return (
    <div
      className={
        isLab
          ? "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-1.5 text-[11px]"
          : "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600"
      }
      style={
        isLab
          ? {
              borderColor: "var(--ce-border)",
              backgroundColor: "color-mix(in srgb, var(--ce-well) 60%, transparent)",
              color: "var(--ce-text-muted)",
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-bold uppercase tracking-wider text-[10px] opacity-80">
          Safety Scenario:
        </span>
        {DEMO_SAFETY_SCENARIOS.map((sc) => {
          const active = ctrl.scenario === sc.id;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => ctrl.setScenario(sc.id)}
              className={
                isLab
                  ? `cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                      active ? "se-btn-primary" : "se-btn-secondary"
                    }`
                  : `cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`
              }
            >
              {sc.shortLabel}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => ctrl.setExportOpen(true)}
        className="cursor-pointer font-semibold underline underline-offset-2 opacity-85 hover:opacity-100"
      >
        Preview Export Dialog →
      </button>
    </div>
  );
}

/* ============================================================================
   SHARED LAB EXPORT PREVIEW MODAL (with SaveSyncReviewPanel rollback demo,
   Mismatch banner, EmulatorCloseConfirmation, surgical diffs, & checksums)
   ============================================================================ */
function LabExportModal({
  ctrl,
  variantStyle,
}: {
  ctrl: EditorController;
  variantStyle: "orig" | "A" | "B" | "C";
}): ReactElement {
  const isLab = variantStyle !== "orig";
  const showRollback = ctrl.scenario === "rollback";
  const canWriteLinked = ctrl.writable && !ctrl.hasMismatch && (!showRollback || ctrl.rollbackChoice === "accept-save");
  const canDownloadActive = canWriteLinked;

  const checksums = [
    { block: "Gen 4 General Block (0x00000 · CRC-16-CCITT)", before: "0xA41F", after: ctrl.diffs.length > 0 ? "0x7C92" : "0xA41F" },
    { block: "Gen 4 Storage Block (0x0C100 · CRC-16-CCITT)", before: "0x38D0", after: ctrl.diffs.length > 0 ? "0xE14B" : "0x38D0" },
  ];

  const footer = (
    <div className="flex w-full flex-col gap-2.5 text-xs">
      {!ctrl.hasMismatch && (
        <label
          className="inline-flex cursor-pointer items-center gap-2 select-none"
          style={isLab ? { color: "var(--ce-text)" } : undefined}
        >
          <input
            type="checkbox"
            checked={ctrl.syncToRun}
            onChange={(e) => ctrl.setSyncToRun(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-[var(--ce-accent)]"
          />
          <span className="font-medium">
            Also sync edited Pokémon &amp; badges into <strong>Platinum Hardcore #4</strong>
          </span>
        </label>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => ctrl.setExportOpen(false)}
          className={
            isLab
              ? `se-btn-secondary cursor-pointer px-3 py-1.5 text-xs font-semibold ${FOCUS_RING}`
              : `cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 ${FOCUS_RING}`
          }
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => ctrl.triggerExportAction("Downloaded separate copy")}
          className={
            isLab
              ? `se-btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${FOCUS_RING}`
              : `inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 ${FOCUS_RING}`
          }
        >
          <Download className="h-3.5 w-3.5" />
          <span>Download a copy</span>
        </button>
        {canDownloadActive && (
          <button
            type="button"
            onClick={() => ctrl.triggerExportAction("Downloaded & set as active save")}
            className={
              isLab
                ? `se-btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${FOCUS_RING}`
                : `inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 ${FOCUS_RING}`
            }
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download &amp; use as active</span>
          </button>
        )}
        {canWriteLinked && (
          <button
            type="button"
            disabled={!ctrl.emulatorClosedAck}
            onClick={() => ctrl.triggerExportAction("Wrote verified patch to linked .sav")}
            className={
              isLab
                ? `se-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`
                : `inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ce-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`
            }
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>Write to Linked File</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <ModalShell
      isOpen={ctrl.exportOpen}
      onClose={() => ctrl.setExportOpen(false)}
      titleId="proto-save-export-title"
      title="Verified Save Patch Preview"
      subtitle={
        ctrl.hasMismatch
          ? "Identity mismatch — only a separate copy is available."
          : showRollback
            ? "Review save progress and sync decisions before writing."
            : "Review your surgical edits and recalculated checksums before saving."
      }
      maxWidthClass="max-w-xl"
      footer={footer}
    >
      <div className="space-y-3.5 text-xs">
        {/* Integrity Verification Banner */}
        {variantStyle === "C" ? (
          <div className="grid grid-cols-3 gap-2">
            <div className="se-badge-ok px-2.5 py-2">
              <div className="text-[10px] font-semibold uppercase opacity-80">Output Size</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums">524,288 B</div>
            </div>
            <div className="se-badge-ok px-2.5 py-2">
              <div className="text-[10px] font-semibold uppercase opacity-80">Structs Parsed</div>
              <div className="mt-0.5 font-mono text-xs font-bold tabular-nums">14 Pokémon</div>
            </div>
            <div className="se-badge-ok px-2.5 py-2">
              <div className="text-[10px] font-semibold uppercase opacity-80">Checksums</div>
              <div className="mt-0.5 font-mono text-xs font-bold">2 / 2 Valid</div>
            </div>
          </div>
        ) : (
          <div
            className={
              isLab
                ? "se-badge-ok flex items-start gap-2.5 px-3 py-2.5"
                : "flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900"
            }
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Integrity Verified:</strong> Output size (524,288 bytes), 14 Pokémon structs,
              emulator footers, and all block checksums re-parsed cleanly.
            </span>
          </div>
        )}

        {/* Mismatch Warning */}
        {ctrl.hasMismatch && (
          <div
            role="alert"
            className={
              isLab
                ? "se-badge-warn flex items-start gap-2.5 px-3 py-2.5"
                : "flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950"
            }
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-bold">Different trainer than this run</div>
              <p className="opacity-90">
                Loaded trainer DAWN (TID 10442) does not match active run trainer LUCAS (TID 48219).
                Writing to the linked file and syncing into this run are disabled — only Download a copy is available.
              </p>
            </div>
          </div>
        )}

        {/* Embedded SaveSyncReviewPanel preview (Rollback scenario) */}
        {showRollback && (
          <section
            aria-label="Save progress review"
            className={
              isLab
                ? "se-badge-warn space-y-3 p-3"
                : "space-y-3 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 text-amber-950"
            }
          >
            <div className="flex items-start gap-2">
              <UserX className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <h3 className="text-xs font-bold">Potentially older save detected</h3>
                <p className="text-[11px] opacity-90">
                  Incoming save has fewer badges (2 vs 3) and lower play time (14h 12m vs 16h 40m).
                </p>
              </div>
            </div>

            <div
              className={
                isLab
                  ? "overflow-x-auto rounded-lg border"
                  : "overflow-x-auto rounded-lg border border-amber-200 bg-white"
              }
              style={isLab ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)" } : undefined}
            >
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr
                    className="border-b"
                    style={
                      isLab
                        ? { borderColor: "var(--ce-border)", color: "var(--ce-text-muted)" }
                        : undefined
                    }
                  >
                    <th className="px-2.5 py-1.5 font-semibold">Signal</th>
                    <th className="px-2.5 py-1.5 font-semibold">Current run</th>
                    <th className="px-2.5 py-1.5 font-semibold">Incoming save</th>
                    <th className="px-2.5 py-1.5 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y"
                  style={isLab ? { borderColor: "var(--ce-border)", color: "var(--ce-text)" } : undefined}
                >
                  <tr>
                    <td className="px-2.5 py-1.5 font-medium">Gym Badges</td>
                    <td className="px-2.5 py-1.5 font-mono">3</td>
                    <td className="px-2.5 py-1.5 font-mono font-semibold">2</td>
                    <td className="px-2.5 py-1.5 text-right">
                      <span className={isLab ? "se-badge-danger px-1.5 py-0.5 text-[10px] font-semibold" : "rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800"}>
                        Older
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-medium">Play Time</td>
                    <td className="px-2.5 py-1.5 font-mono">16h 40m</td>
                    <td className="px-2.5 py-1.5 font-mono font-semibold">14h 12m</td>
                    <td className="px-2.5 py-1.5 text-right">
                      <span className={isLab ? "se-badge-danger px-1.5 py-0.5 text-[10px] font-semibold" : "rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800"}>
                        Older
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {(
                [
                  ["keep-current", "Keep current", "Leave tracker unchanged"],
                  ["accept-save", "Accept save", "Apply to active run"],
                  ["create-separate-run", "Separate run", "Import as new run"],
                ] as const
              ).map(([val, title, desc]) => {
                const active = ctrl.rollbackChoice === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => ctrl.setRollbackChoice(val)}
                    className={
                      isLab
                        ? `cursor-pointer rounded-lg border px-2.5 py-2 text-left transition ${
                            active ? "se-row-active ring-1 ring-[var(--ce-accent)]" : ""
                          }`
                        : `cursor-pointer rounded-lg border px-2.5 py-2 text-left transition ${
                            active
                              ? "border-amber-600 bg-white ring-2 ring-amber-500/30"
                              : "border-amber-200 bg-white/70 hover:bg-white"
                          }`
                    }
                    style={
                      isLab && !active
                        ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)", color: "var(--ce-text)" }
                        : isLab && active
                          ? { color: "var(--ce-text)" }
                          : undefined
                    }
                  >
                    <div className="text-xs font-bold">{title}</div>
                    <div className="mt-0.5 text-[10px] opacity-75">{desc}</div>
                  </button>
                );
              })}
            </div>

            {ctrl.rollbackChoice === "accept-save" && (
              <div className="space-y-2 pt-1">
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
                  style={
                    isLab
                      ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)", color: "var(--ce-text)" }
                      : { borderColor: "#c7d2fe", backgroundColor: "#ffffff" }
                  }
                >
                  <div className="flex items-center gap-2">
                    <GitCompareArrows className="h-3.5 w-3.5 shrink-0" style={isLab ? { color: "var(--ce-accent-text)" } : undefined} />
                    <span className="font-semibold">Confirm match: Volt (Luxio Lv. 29)</span>
                  </div>
                  <select
                    value={ctrl.matchChoice}
                    onChange={(e) => ctrl.setMatchChoice(e.target.value)}
                    className={isLab ? "se-input px-2 py-1 text-[11px] font-medium" : "rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-[11px]"}
                  >
                    <option value="sinnoh-route-202">Volt (Luxio) · Route 202</option>
                    <option value="new">Create as new encounter</option>
                  </select>
                </div>

                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
                  style={
                    isLab
                      ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)", color: "var(--ce-text)" }
                      : { borderColor: "#fecdd3", backgroundColor: "#ffffff" }
                  }
                >
                  <div className="flex items-center gap-2">
                    <Skull className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                    <span className="font-semibold">Missing: Briar (Roselia · Eterna Forest)</span>
                  </div>
                  <div className="inline-flex gap-1">
                    {(["dead", "released", "keep"] as const).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => ctrl.setMissingChoice(opt)}
                        className={
                          isLab
                            ? `cursor-pointer rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                ctrl.missingChoice === opt ? "se-btn-primary" : "se-btn-secondary"
                              }`
                            : `cursor-pointer rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                ctrl.missingChoice === opt ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-600"
                              }`
                        }
                      >
                        {opt === "dead" ? "Dead" : opt === "released" ? "Released" : "Keep"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Emulator Closed Safety Acknowledgement */}
        {canWriteLinked && (
          <label
            className={
              isLab
                ? "se-badge-warn flex cursor-pointer items-start gap-2.5 px-3 py-2.5 select-none"
                : "flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950 select-none"
            }
          >
            <input
              type="checkbox"
              checked={ctrl.emulatorClosedAck}
              onChange={(e) => ctrl.setEmulatorClosedAck(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded accent-[var(--ce-accent)]"
            />
            <span>
              <strong>I have closed my emulator</strong> (or unloaded this ROM) so it cannot overwrite
              the edited <code className="font-mono">.sav</code> on exit.
            </span>
          </label>
        )}

        {/* Pending Surgical Edits */}
        <div className="space-y-1.5">
          <div className="font-semibold" style={isLab ? { color: "var(--ce-text)" } : undefined}>
            Pending Surgical Edits ({ctrl.diffs.length})
          </div>
          {ctrl.diffs.length === 0 ? (
            <p
              className={
                isLab
                  ? "se-well px-3 py-2 text-[11px]"
                  : "rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-500"
              }
              style={isLab ? { color: "var(--ce-text-muted)" } : undefined}
            >
              No field changes yet — try editing a Pokémon&apos;s level, EVs, moves, or bag items to see live surgical diffs.
            </p>
          ) : (
            <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
              {ctrl.diffs.map((line, i) => (
                <div
                  key={i}
                  className={
                    isLab
                      ? "se-well flex items-center gap-2 px-2.5 py-1.5 text-[11px]"
                      : "flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-800"
                  }
                  style={isLab ? { color: "var(--ce-text)" } : undefined}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: "var(--ce-accent)" }}
                  />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recalculated Checksums */}
        <div className="space-y-1.5">
          <div className="font-semibold" style={isLab ? { color: "var(--ce-text)" } : undefined}>
            Recalculated Checksums
          </div>
          <div
            className={
              isLab
                ? "se-well space-y-1 p-2.5 font-mono text-[11px]"
                : "space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800"
            }
          >
            {checksums.map((c) => (
              <div key={c.block} className="flex items-center justify-between gap-2">
                <span className="truncate" style={isLab ? { color: "var(--ce-text-muted)" } : undefined}>
                  {c.block}
                </span>
                <span
                  className="shrink-0 font-semibold"
                  style={isLab ? { color: "var(--lab-ok-fg)" } : { color: "#047857" }}
                >
                  {c.before} → {c.after}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

/* ============================================================================
   SHARED SAFETY BANNERS (Lab-themed)
   ============================================================================ */
function LabSafetyBanners({ ctrl }: { ctrl: EditorController }): ReactElement {
  return (
    <>
      {!ctrl.writable && (
        <div
          role="alert"
          className="se-badge-warn flex items-start gap-2.5 px-3.5 py-2.5 text-xs"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>ROM Hack Save Guard (Read-Only):</strong> Unrecognized item or move IDs detected
            in this save layout. Inspecting is safe, but writing is locked to protect your save file.
          </span>
        </div>
      )}

      {ctrl.hasMismatch && (
        <div
          role="alert"
          className="se-badge-warn flex items-start gap-2.5 px-3.5 py-2.5 text-xs"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-0.5">
            <div className="font-bold">Different trainer than this run</div>
            <p className="opacity-90">
              Loaded save belongs to trainer DAWN (TID 10442), while this run tracks LUCAS (TID 48219).
              Linked writes and run sync are disabled — you can still download a separate copy.
            </p>
          </div>
        </div>
      )}

      {ctrl.hasPendingIncoming && (
        <div
          role="alert"
          className="se-badge-warn flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-bold">
                Newer active save accepted (pokemon_platinum_hc4.sav) while you have unsaved edits
              </div>
              <p className="mt-0.5 text-[11px] opacity-90">
                Your draft is preserved and direct linked writes are blocked until you load the incoming save.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={ctrl.triggerBackup}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
            >
              <Download className="h-3 w-3" />
              <span>Download draft copy</span>
            </button>
            <button
              type="button"
              onClick={() => {
                ctrl.revertAll();
                ctrl.dismissIncoming();
              }}
              className="se-btn-primary cursor-pointer px-2.5 py-1 text-[11px] font-semibold"
            >
              Discard &amp; load incoming
            </button>
            <button
              type="button"
              onClick={ctrl.dismissIncoming}
              className="se-btn-secondary cursor-pointer px-2.5 py-1 text-[11px] font-medium"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}

      {ctrl.statusNotice && (
        <div
          role="status"
          className="se-badge-ok flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Check className="h-4 w-4 shrink-0" />
            <span className="truncate">{ctrl.statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={ctrl.clearNotice}
            className="cursor-pointer text-[11px] font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}

/* ============================================================================
   SHARED LAB SPECIMEN EDITOR BODY (configurable layout: stacked vs 2-col desk vs tabbed)
   ============================================================================ */
function LabPokemonEditor({
  ctrl,
  layout,
}: {
  ctrl: EditorController;
  layout: "stacked" | "two-col" | "tabbed";
}): ReactElement {
  const mon = ctrl.selectedMon;
  const entry = ctrl.selectedEntry;
  const nat = getDemoNatureSummary(mon.natureIndex);
  const totalEvs = sumDemoEvs(mon.evs);
  const moveChoices = useMemo(() => getMoveChoices(ctrl.bundle, mon), [ctrl.bundle, mon]);
  const nextEvos = useMemo(() => getNextEvolutions(ctrl.bundle, mon.speciesSlug), [ctrl.bundle, mon.speciesSlug]);
  const [innerTab, setInnerTab] = useState<"profile" | "stats">("profile");

  const pad = ctrl.isCompact ? "p-3" : "p-4";
  const gap = ctrl.isCompact ? "space-y-3" : "space-y-4";

  const applyEvPreset = (evs: StatSpread) => {
    ctrl.updateMon(mon.slotKey, (m) => ({ ...m, evs }));
  };

  const identityAndMoves = (
    <div className={gap}>
      {/* Core Fields */}
      <div className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${layout === "stacked" ? "xl:grid-cols-4" : ""} text-xs`}>
        <label className="space-y-1">
          <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
            Nickname
          </span>
          <input
            type="text"
            maxLength={10}
            disabled={!ctrl.writable}
            value={mon.nickname}
            onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, nickname: e.target.value }))}
            className="se-input w-full px-2.5 py-1.5 text-xs font-medium"
          />
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Level
            </span>
            <div className="flex items-center gap-1.5">
              {mon.edgedToNextLevel && mon.level < 100 && (
                <span
                  className="se-badge-warn px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
                  title={`EXP set to 1 below Lv ${mon.level + 1}`}
                >
                  −1 EXP
                </span>
              )}
              <input
                type="number"
                min={1}
                max={100}
                disabled={!ctrl.writable}
                value={mon.level}
                onChange={(e) =>
                  ctrl.updateMon(mon.slotKey, (m) => ({
                    ...m,
                    level: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    edgedToNextLevel: false,
                  }))
                }
                className="se-input w-14 px-1.5 py-0.5 text-right text-xs font-bold tabular-nums"
              />
            </div>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            disabled={!ctrl.writable}
            value={mon.level}
            onChange={(e) =>
              ctrl.updateMon(mon.slotKey, (m) => ({
                ...m,
                level: Number(e.target.value),
                edgedToNextLevel: false,
              }))
            }
            className="w-full accent-[var(--ce-accent)]"
          />
        </div>

        <label className="space-y-1">
          <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
            Nature
          </span>
          <select
            disabled={!ctrl.writable}
            value={mon.natureIndex}
            onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, natureIndex: Number(e.target.value) }))}
            className="se-input w-full px-2 py-1.5 text-xs font-medium"
          >
            {NATURE_INDEX_TO_SLUG.map((_, idx) => (
              <option key={idx} value={idx}>
                {getDemoNatureSummary(idx).label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
            Held Item
          </span>
          <select
            disabled={!ctrl.writable}
            value={mon.heldItemSlug}
            onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, heldItemSlug: e.target.value }))}
            className="se-input w-full px-2 py-1.5 text-xs font-medium"
          >
            {DEMO_HELD_ITEMS.map((it) => (
              <option key={it.slug || "none"} value={it.slug}>
                {it.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Ability, Friendship, Moveset */}
      <div className={`grid grid-cols-1 gap-3 ${layout === "stacked" ? "md:grid-cols-12" : ""} text-xs`}>
        <div className={`space-y-2.5 ${layout === "stacked" ? "md:col-span-4" : ""}`}>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Ability
            </span>
            <select
              disabled={!ctrl.writable}
              value={mon.abilitySlug}
              onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, abilitySlug: e.target.value }))}
              className="se-input w-full px-2 py-1.5 text-xs font-medium"
            >
              {Array.from(new Set([mon.abilitySlug, ...(entry?.abilities ?? [])])).map((ab) => (
                <option key={ab} value={ab}>
                  {ctrl.bundle.abilities[ab]?.name ?? titleCaseSlug(ab)}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
                Friendship
              </span>
              <span className="font-semibold tabular-nums" style={{ color: "var(--ce-text)" }}>
                {mon.friendship} / 255
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={255}
              disabled={!ctrl.writable}
              value={mon.friendship}
              onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, friendship: Number(e.target.value) }))}
              className="w-full accent-[var(--ce-accent)]"
            />
          </div>
        </div>

        <div className={`space-y-1 ${layout === "stacked" ? "md:col-span-8" : ""}`}>
          <span className="block text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
            Moveset (4 slots)
          </span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map((idx) => (
              <select
                key={idx}
                aria-label={`Move slot ${idx + 1}`}
                disabled={!ctrl.writable}
                value={mon.moves[idx]}
                onChange={(e) =>
                  ctrl.updateMon(mon.slotKey, (m) => {
                    const next: [string, string, string, string] = [...m.moves] as [string, string, string, string];
                    next[idx] = e.target.value;
                    return { ...m, moves: next };
                  })
                }
                className="se-input w-full px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="">— Empty —</option>
                {moveChoices.map((slug) => (
                  <option key={slug} value={slug}>
                    {ctrl.bundle.moves[slug]?.name ?? titleCaseSlug(slug)}
                  </option>
                ))}
              </select>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  const statsAndEvs = (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-bold" style={{ color: "var(--ce-text)" }}>
            IVs &amp; EVs
          </span>
          <span
            className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
            style={{
              backgroundColor: totalEvs >= 510 ? "var(--lab-warn-bg)" : "var(--ce-well)",
              color: totalEvs >= 510 ? "var(--lab-warn-fg)" : "var(--ce-text-muted)",
            }}
          >
            EV {totalEvs} / 510
          </span>
        </div>

        {ctrl.writable && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() =>
                ctrl.updateMon(mon.slotKey, (m) => ({
                  ...m,
                  ivs: { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
                }))
              }
              className="se-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-semibold"
            >
              31 IVs
            </button>
            <button
              type="button"
              onClick={() => applyEvPreset({ hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 })}
              className="se-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-semibold"
            >
              252 Atk/Spe
            </button>
            <button
              type="button"
              onClick={() => applyEvPreset({ hp: 4, attack: 0, defense: 0, sp_atk: 252, sp_def: 0, speed: 252 })}
              className="se-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-semibold"
            >
              252 SpA/Spe
            </button>
            <button
              type="button"
              onClick={() => applyEvPreset({ hp: 252, attack: 0, defense: 128, sp_atk: 0, sp_def: 128, speed: 0 })}
              className="se-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-semibold"
            >
              Bulk
            </button>
            <button
              type="button"
              onClick={() => applyEvPreset({ hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 })}
              className="se-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-semibold"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* EV Budget Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--lab-ev-track)" }}>
        <div
          className="h-full transition-all"
          style={{
            width: `${Math.min(100, (totalEvs / 510) * 100)}%`,
            backgroundColor: "var(--ce-accent)",
          }}
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b text-left text-[11px]" style={{ borderColor: "var(--ce-border)", color: "var(--ce-text-muted)" }}>
              <th className="py-1.5 pr-2 font-semibold">Stat</th>
              <th className="py-1.5 px-1.5 text-right font-semibold">Base</th>
              {layout === "tabbed" && <th className="hidden py-1.5 px-1.5 font-semibold sm:table-cell">Bar</th>}
              <th className="py-1.5 px-1.5 font-semibold">IV</th>
              <th className="py-1.5 px-1.5 font-semibold">EV</th>
              <th className="py-1.5 pl-2 text-right font-semibold">Final</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: "var(--ce-border)" }}>
            {STAT_KEYS.map((stat: StatKey) => {
              const isUp = nat.up === stat;
              const isDown = nat.down === stat;
              const baseVal = entry?.base_stats[stat] ?? 0;
              const finalStat = computeDemoStat(ctrl.bundle, mon, stat);
              return (
                <tr key={stat}>
                  <td
                    className="py-1.5 pr-2 font-bold"
                    style={{
                      color: isUp ? "var(--lab-stat-up)" : isDown ? "var(--lab-stat-down)" : "var(--ce-text)",
                    }}
                  >
                    {STAT_SHORT_LABELS[stat]}
                    {isUp ? " +" : isDown ? " −" : ""}
                  </td>
                  <td className="py-1.5 px-1.5 text-right tabular-nums" style={{ color: "var(--ce-text-muted)" }}>
                    {baseVal || "—"}
                  </td>
                  {layout === "tabbed" && (
                    <td className="hidden w-20 py-1.5 px-1.5 sm:table-cell">
                      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--lab-ev-track)" }}>
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, (baseVal / 160) * 100)}%`,
                            backgroundColor: isUp ? "var(--lab-stat-up)" : isDown ? "var(--lab-stat-down)" : "var(--ce-accent)",
                          }}
                        />
                      </div>
                    </td>
                  )}
                  <td className="py-1.5 px-1.5">
                    <input
                      type="number"
                      min={0}
                      max={31}
                      disabled={!ctrl.writable}
                      value={mon.ivs[stat]}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(31, Number(e.target.value) || 0));
                        ctrl.updateMon(mon.slotKey, (m) => ({ ...m, ivs: { ...m.ivs, [stat]: val } }));
                      }}
                      className="se-input w-14 px-1.5 py-1 text-xs font-semibold tabular-nums"
                    />
                  </td>
                  <td className="py-1.5 px-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="range"
                        min={0}
                        max={252}
                        step={4}
                        disabled={!ctrl.writable}
                        value={mon.evs[stat]}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          ctrl.updateMon(mon.slotKey, (m) => {
                            const others = sumDemoEvs(m.evs) - m.evs[stat];
                            const clamped = Math.min(val, Math.max(0, 510 - others));
                            return { ...m, evs: { ...m.evs, [stat]: clamped } };
                          });
                        }}
                        className="hidden w-20 sm:block xl:w-24 accent-[var(--ce-accent)]"
                      />
                      <input
                        type="number"
                        min={0}
                        max={252}
                        disabled={!ctrl.writable}
                        value={mon.evs[stat]}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(252, Number(e.target.value) || 0));
                          ctrl.updateMon(mon.slotKey, (m) => {
                            const others = sumDemoEvs(m.evs) - m.evs[stat];
                            const clamped = Math.min(val, Math.max(0, 510 - others));
                            return { ...m, evs: { ...m.evs, [stat]: clamped } };
                          });
                        }}
                        className="se-input w-14 px-1.5 py-1 text-xs font-semibold tabular-nums"
                      />
                    </div>
                  </td>
                  <td className="py-1.5 pl-2 text-right font-extrabold tabular-nums" style={{ color: "var(--ce-text)" }}>
                    {finalStat ?? "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className={`se-sheet ${pad} ${gap}`}>
      {/* Specimen Header */}
      <div
        className="flex flex-wrap items-start justify-between gap-3 border-b pb-3.5"
        style={{ borderColor: "var(--ce-border)" }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() =>
              entry && ctrl.onOpenTab("pokemon", mon.speciesSlug, entry.display_name)
            }
            title={`Open ${entry?.display_name ?? mon.speciesSlug} in Pokédex`}
            className={`se-well flex h-14 w-14 shrink-0 cursor-pointer items-center justify-center transition hover:brightness-95 ${FOCUS_RING}`}
          >
            {entry && <PokemonSprite meta={ctrl.bundle.meta} pokemon={entry} size={48} />}
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="truncate text-base font-extrabold tracking-tight" style={{ color: "var(--ce-text)" }}>
                {mon.nickname || entry?.display_name || titleCaseSlug(mon.speciesSlug)}
              </h2>
              <span className="text-xs font-medium" style={{ color: "var(--ce-text-muted)" }}>
                {entry?.display_name ?? titleCaseSlug(mon.speciesSlug)} · #{mon.speciesNationalId}
              </span>
              {entry?.types.map((t) => (
                <TypeBadge key={t} type={t} />
              ))}
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--ce-text-muted)" }}>
              {mon.container === "party" ? "Party" : mon.boxName} ·{" "}
              <span className="font-mono">PID 0x{(mon.pid >>> 0).toString(16).toUpperCase().padStart(8, "0")}</span>{" "}
              · OTID {mon.otid}
            </p>
          </div>
        </div>

        {/* Specimen Quick Actions */}
        <div className="flex flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap">
          {nextEvos.length > 0 && (
            <button
              type="button"
              disabled={!ctrl.writable}
              onClick={() =>
                ctrl.updateMon(mon.slotKey, (m) => ({
                  ...m,
                  speciesSlug: nextEvos[0].slug,
                  speciesNationalId: nextEvos[0].pokemon.species_id,
                }))
              }
              title={`Evolve into ${nextEvos[0].pokemon.display_name}`}
              className="se-badge-warn inline-flex shrink-0 cursor-pointer items-center gap-1 px-2 py-0.5 text-[11px] font-semibold disabled:opacity-45"
            >
              <Sparkles className="h-3 w-3" />
              <span>Evolve</span>
            </button>
          )}
          {ctrl.levelCap !== null && (
            <button
              type="button"
              disabled={!ctrl.writable || (mon.level === ctrl.levelCap && Boolean(mon.edgedToNextLevel))}
              onClick={() =>
                ctrl.updateMon(mon.slotKey, (m) => ({
                  ...m,
                  level: ctrl.levelCap!,
                  edgedToNextLevel: ctrl.levelCap! < 100,
                }))
              }
              title={
                ctrl.levelCap < 100
                  ? `Set to Lv ${ctrl.levelCap} with EXP 1 point below Lv ${ctrl.levelCap + 1} (edging)`
                  : `Set level to ${ctrl.levelCap}`
              }
              className="shrink-0 cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition disabled:opacity-45"
              style={{
                backgroundColor: "var(--ce-accent-soft)",
                borderColor: "var(--ce-accent-border)",
                color: "var(--ce-accent-text)",
              }}
            >
              Edge Cap ({ctrl.levelCap})
            </button>
          )}
          <button
            type="button"
            disabled={!ctrl.writable}
            onClick={() => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, shiny: !m.shiny }))}
            className={`shrink-0 cursor-pointer px-2 py-0.5 text-[11px] font-semibold disabled:opacity-45 ${
              mon.shiny ? "se-badge-warn" : "se-btn-secondary"
            }`}
          >
            ★ {mon.shiny ? "Shiny" : "Normal"}
          </button>
        </div>
      </div>

      {layout === "two-col" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6">{identityAndMoves}</div>
          <div
            className="border-t pt-3.5 lg:col-span-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4"
            style={{ borderColor: "var(--ce-border)" }}
          >
            {statsAndEvs}
          </div>
        </div>
      ) : layout === "tabbed" ? (
        <div className="space-y-3">
          <div className="flex items-center gap-4 border-b text-xs font-semibold" style={{ borderColor: "var(--ce-border)" }}>
            <button
              type="button"
              data-active={innerTab === "profile"}
              onClick={() => setInnerTab("profile")}
              className="se-tab-underline cursor-pointer pb-2"
            >
              Summary &amp; Moves
            </button>
            <button
              type="button"
              data-active={innerTab === "stats"}
              onClick={() => setInnerTab("stats")}
              className="se-tab-underline cursor-pointer pb-2"
            >
              IVs, EVs &amp; Stats ({totalEvs}/510)
            </button>
          </div>
          {innerTab === "profile" ? identityAndMoves : statsAndEvs}
        </div>
      ) : (
        <>
          {identityAndMoves}
          <div className="border-t pt-3.5" style={{ borderColor: "var(--ce-border)" }}>
            {statsAndEvs}
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================================
   SHARED LAB BAG & TRAINER SUB-VIEWS (adapted per variant structure)
   ============================================================================ */
function LabBagSubView({
  ctrl,
  layout,
}: {
  ctrl: EditorController;
  layout: "ledger" | "sidebar" | "dense-table";
}): ReactElement {
  const pad = ctrl.isCompact ? "p-3" : "p-4";
  const quickInjects = [
    {
      slug: "rare-candy",
      title: "+50 Rare Candies",
      onClick: () => ctrl.injectBagItem("rare-candy", "Rare Candy", "medicine", 50),
    },
    {
      slug: "max-repel",
      title: "+50 Max Repels",
      onClick: () => ctrl.injectBagItem("max-repel", "Max Repel", "items", 50),
    },
    {
      slug: "heart-scale",
      title: "+50 Heart Scales",
      onClick: () => ctrl.injectBagItem("heart-scale", "Heart Scale", "items", 50),
    },
    {
      slug: "pomeg-berry",
      title: "+50 EV Berries",
      onClick: ctrl.injectEvBerries,
    },
  ];

  const pocket = ctrl.activePocket;

  if (layout === "sidebar") {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        <aside className="space-y-3 lg:col-span-4">
          <div className={`se-sheet ${pad} space-y-2.5`}>
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--ce-text-muted)" }}>
              Bag Pockets
            </div>
            <div className="space-y-1">
              {ctrl.state.pockets.map((p) => {
                const active = p.id === pocket.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => ctrl.setActivePocketId(p.id)}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                      active ? "se-row-active" : "border-transparent hover:bg-black/5"
                    }`}
                    style={{ color: active ? "var(--ce-accent-text)" : "var(--ce-text)" }}
                  >
                    <span className="flex items-center gap-1.5">
                      {p.readOnlyReason && <Lock className="h-3 w-3 opacity-70" />}
                      <span>{p.label}</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums opacity-75">
                      {p.items.length}/{p.capacity}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={`se-sheet ${pad} space-y-2`}>
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--ce-text-muted)" }}>
              Nuzlocke Quick Inject
            </div>
            <div className="space-y-1.5">
              {quickInjects.map((q) => (
                <button
                  key={q.slug}
                  type="button"
                  disabled={!ctrl.writable}
                  onClick={q.onClick}
                  className="se-btn-secondary flex w-full cursor-pointer items-center gap-2.5 p-2 text-left disabled:opacity-45"
                >
                  <ItemSprite itemSlug={q.slug} itemName={q.title} size={22} />
                  <span className="truncate text-xs font-bold">{q.title}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className={`se-sheet ${pad} space-y-3 lg:col-span-8`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: "var(--ce-border)" }}>
            <div>
              <h3 className="text-sm font-bold" style={{ color: "var(--ce-text)" }}>
                {pocket.label} Pocket
              </h3>
              <p className="text-[11px]" style={{ color: "var(--ce-text-muted)" }}>
                {pocket.items.length} of {pocket.capacity} slots used
              </p>
            </div>
            {pocket.canInsertNew && !pocket.readOnlyReason && ctrl.writable && (
              <div className="flex items-center gap-1.5">
                <select
                  value={ctrl.addItemSlug}
                  onChange={(e) => ctrl.setAddItemSlug(e.target.value)}
                  className="se-input px-2 py-1 text-xs"
                >
                  <option value="rare-candy">Rare Candy</option>
                  <option value="max-repel">Max Repel</option>
                  <option value="sitrus-berry">Sitrus Berry</option>
                  <option value="ultra-ball">Ultra Ball</option>
                </select>
                <button
                  type="button"
                  onClick={() => ctrl.injectBagItem(ctrl.addItemSlug, titleCaseSlug(ctrl.addItemSlug), pocket.id, 1)}
                  className="se-btn-primary cursor-pointer px-2.5 py-1 text-xs font-semibold"
                >
                  + Add
                </button>
              </div>
            )}
          </div>

          {pocket.readOnlyReason && (
            <div className="se-badge-warn flex items-start gap-2 px-3 py-2 text-xs">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{pocket.readOnlyReason}</span>
            </div>
          )}

          <div className="divide-y" style={{ borderColor: "var(--ce-border)" }}>
            {pocket.items.map((it) => (
              <div key={it.slug} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2.5">
                  <ItemSprite itemSlug={it.slug} itemName={it.name} size={24} reserveSpace />
                  <span className="truncate font-semibold" style={{ color: "var(--ce-text)" }}>
                    {it.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!ctrl.writable || Boolean(pocket.readOnlyReason) || it.qty <= 0}
                    onClick={() => ctrl.setBagQty(pocket.id, it.slug, it.qty - 1)}
                    className="se-btn-secondary h-7 w-7 cursor-pointer font-bold disabled:opacity-40"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={0}
                    max={it.maxQty}
                    disabled={!ctrl.writable || Boolean(pocket.readOnlyReason)}
                    value={it.qty}
                    onChange={(e) => ctrl.setBagQty(pocket.id, it.slug, Number(e.target.value) || 0)}
                    className="se-input w-16 px-2 py-1 text-right text-xs font-bold tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={!ctrl.writable || Boolean(pocket.readOnlyReason) || it.qty >= it.maxQty}
                    onClick={() => ctrl.setBagQty(pocket.id, it.slug, it.qty + 1)}
                    className="se-btn-secondary h-7 w-7 cursor-pointer font-bold disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Quick Inject */}
      {layout === "dense-table" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--ce-text-muted)" }}>
            Quick Inject:
          </span>
          {quickInjects.map((q) => (
            <button
              key={q.slug}
              type="button"
              disabled={!ctrl.writable}
              onClick={q.onClick}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45"
            >
              <ItemSprite itemSlug={q.slug} itemName={q.title} size={18} />
              <span>{q.title}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className={`se-sheet ${pad} space-y-3`}>
          <div>
            <h2 className="text-sm font-bold" style={{ color: "var(--ce-text)" }}>
              Nuzlocke QoL Quick Inject
            </h2>
            <p className="text-xs" style={{ color: "var(--ce-text-muted)" }}>
              Modifies bag pocket quantities in place and recalculates block checksums.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {quickInjects.map((q) => (
              <button
                key={q.slug}
                type="button"
                disabled={!ctrl.writable}
                onClick={q.onClick}
                className="se-well flex cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition hover:brightness-95 disabled:opacity-45"
              >
                <ItemSprite itemSlug={q.slug} itemName={q.title} size={22} />
                <span className="truncate text-xs font-bold" style={{ color: "var(--ce-text)" }}>
                  {q.title}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bag Ledger */}
      <div className={`se-sheet ${pad} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" style={{ borderColor: "var(--ce-border)" }}>
          <div className="flex items-center gap-4 overflow-x-auto whitespace-nowrap text-xs font-semibold">
            {ctrl.state.pockets.map((p) => (
              <button
                key={p.id}
                type="button"
                data-active={p.id === pocket.id}
                onClick={() => ctrl.setActivePocketId(p.id)}
                className="se-tab-underline inline-flex cursor-pointer items-center gap-1 pb-2"
              >
                {p.readOnlyReason && <Lock className="h-3 w-3 opacity-70" />}
                <span>
                  {p.label} ({p.items.length}/{p.capacity})
                </span>
              </button>
            ))}
          </div>

          {pocket.canInsertNew && !pocket.readOnlyReason && ctrl.writable && (
            <div className="flex items-center gap-1.5">
              <select
                value={ctrl.addItemSlug}
                onChange={(e) => ctrl.setAddItemSlug(e.target.value)}
                className="se-input px-2 py-1 text-xs"
              >
                <option value="rare-candy">Rare Candy</option>
                <option value="max-repel">Max Repel</option>
                <option value="sitrus-berry">Sitrus Berry</option>
                <option value="ultra-ball">Ultra Ball</option>
              </select>
              <button
                type="button"
                onClick={() => ctrl.injectBagItem(ctrl.addItemSlug, titleCaseSlug(ctrl.addItemSlug), pocket.id, 1)}
                className="se-btn-primary cursor-pointer px-2.5 py-1 text-xs font-semibold"
              >
                + Add
              </button>
            </div>
          )}
        </div>

        {pocket.readOnlyReason && (
          <div className="se-badge-warn flex items-start gap-2 px-3 py-2 text-xs">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{pocket.readOnlyReason}</span>
          </div>
        )}

        {layout === "dense-table" ? (
          <div className="divide-y" style={{ borderColor: "var(--ce-border)" }}>
            {pocket.items.map((it) => (
              <div key={it.slug} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <ItemSprite itemSlug={it.slug} itemName={it.name} size={20} reserveSpace />
                  <span className="truncate font-medium" style={{ color: "var(--ce-text)" }}>
                    {it.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px]" style={{ color: "var(--ce-text-muted)" }}>
                    ×
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={it.maxQty}
                    disabled={!ctrl.writable || Boolean(pocket.readOnlyReason)}
                    value={it.qty}
                    onChange={(e) => ctrl.setBagQty(pocket.id, it.slug, Number(e.target.value) || 0)}
                    className="se-input w-16 px-2 py-0.5 text-right text-xs font-bold tabular-nums"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pocket.items.map((it) => (
              <div
                key={it.slug}
                className="se-well flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ItemSprite itemSlug={it.slug} itemName={it.name} size={24} reserveSpace />
                  <span className="truncate font-semibold" style={{ color: "var(--ce-text)" }}>
                    {it.name}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span style={{ color: "var(--ce-text-muted)" }}>×</span>
                  <input
                    type="number"
                    min={0}
                    max={it.maxQty}
                    disabled={!ctrl.writable || Boolean(pocket.readOnlyReason)}
                    value={it.qty}
                    onChange={(e) => ctrl.setBagQty(pocket.id, it.slug, Number(e.target.value) || 0)}
                    className="se-input w-16 px-2 py-1 text-right text-xs font-bold tabular-nums"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LabTrainerSubView({ ctrl }: { ctrl: EditorController }): ReactElement {
  const pad = ctrl.isCompact ? "p-3" : "p-4";
  const t = ctrl.state.trainer;
  const earnedCount = t.badges.filter(Boolean).length;

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className={`se-sheet ${pad} space-y-3`}>
        <h2 className="text-sm font-bold" style={{ color: "var(--ce-text)" }}>
          Trainer Profile
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Trainer Name (max {t.maxNameLength})
            </span>
            <input
              type="text"
              maxLength={t.maxNameLength}
              disabled={!ctrl.writable}
              value={t.name}
              onChange={(e) => ctrl.updateTrainer((prev) => ({ ...prev, name: e.target.value }))}
              className="se-input w-full px-2.5 py-1.5 text-xs font-semibold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Trainer ID / Secret ID
            </span>
            <input
              type="text"
              disabled
              value={`${t.trainerId} / ${t.secretId}`}
              className="se-input w-full px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Money (₽)
            </span>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={0}
                max={t.maxMoney}
                disabled={!ctrl.writable}
                value={t.money}
                onChange={(e) =>
                  ctrl.updateTrainer((prev) => ({
                    ...prev,
                    money: Math.max(0, Math.min(prev.maxMoney, Number(e.target.value) || 0)),
                  }))
                }
                className="se-input w-full px-2.5 py-1.5 text-xs font-semibold tabular-nums"
              />
              <button
                type="button"
                disabled={!ctrl.writable}
                onClick={() => ctrl.updateTrainer((prev) => ({ ...prev, money: prev.maxMoney }))}
                className="se-btn-secondary shrink-0 cursor-pointer px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                Max
              </button>
            </div>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--ce-text-muted)" }}>
              Game Corner Coins
            </span>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={0}
                max={t.maxCoins}
                disabled={!ctrl.writable}
                value={t.coins}
                onChange={(e) =>
                  ctrl.updateTrainer((prev) => ({
                    ...prev,
                    coins: Math.max(0, Math.min(prev.maxCoins, Number(e.target.value) || 0)),
                  }))
                }
                className="se-input w-full px-2.5 py-1.5 text-xs font-semibold tabular-nums"
              />
              <button
                type="button"
                disabled={!ctrl.writable}
                onClick={() => ctrl.updateTrainer((prev) => ({ ...prev, coins: prev.maxCoins }))}
                className="se-btn-secondary shrink-0 cursor-pointer px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                Max
              </button>
            </div>
          </label>
        </div>
      </div>

      <div className={`se-sheet ${pad} space-y-3`}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold" style={{ color: "var(--ce-text)" }}>
            Gym Badges
          </h2>
          <span className="text-xs font-semibold tabular-nums" style={{ color: "var(--ce-text-muted)" }}>
            {earnedCount} / 8 earned
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {t.badges.map((earned, idx) => {
            const leader =
              ctrl.dexIndex.gymLeaders.find((g) => g.trainer.badge_number === idx + 1)?.trainer ??
              ctrl.dexIndex.gymLeaders[idx]?.trainer;
            return (
              <button
                key={idx}
                type="button"
                disabled={!ctrl.writable}
                onClick={() =>
                  ctrl.updateTrainer((prev) => {
                    const next = [...prev.badges];
                    next[idx] = !next[idx];
                    return { ...prev, badges: next };
                  })
                }
                className={`cursor-pointer rounded-lg border p-2.5 text-left transition disabled:opacity-45 ${
                  earned ? "se-row-active" : "se-well"
                }`}
                style={{ color: earned ? "var(--ce-accent-text)" : "var(--ce-text-muted)" }}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>Badge {idx + 1}</span>
                  <Award
                    className="h-3.5 w-3.5"
                    style={{ color: earned ? "#f59e0b" : "var(--ce-border)" }}
                  />
                </div>
                {leader && <div className="mt-0.5 truncate text-[11px] opacity-80">{leader.name}</div>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   VARIANT A · LAB LEDGER (Refined Split Desk — Familiar Hierarchy, Archival Polish)
   ============================================================================ */
function VariantALabLedger({ ctrl }: { ctrl: EditorController }): ReactElement {
  const visibleRoster = getVisibleRoster(ctrl);
  const partyCount = ctrl.state.pokemon.filter((m) => m.container === "party").length;
  const boxCount = ctrl.state.pokemon.filter((m) => m.container === "box").length;
  const graveCount = ctrl.state.pokemon.filter((m) => m.container === "grave").length;

  return (
    <div className="space-y-4">
      <ScenarioStrip ctrl={ctrl} isLab />

      {/* Unified Save Context, Safety Strip & Fused Bookmark Sub-Tabs */}
      <div className="se-sheet overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="se-well inline-flex items-center gap-2 px-2.5 py-1 font-medium">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: ctrl.writable ? "#10b981" : "#f59e0b" }}
              />
              <span className="max-w-[180px] truncate font-mono font-semibold" style={{ color: "var(--ce-text)" }}>
                {ctrl.state.fileName}
              </span>
              <span style={{ color: "var(--ce-text-muted)" }}>
                512 KB · {ctrl.state.gameHintLabel}
              </span>
            </span>

            {ctrl.writable ? (
              <span className="se-badge-ok inline-flex items-center gap-1 px-2 py-1 font-semibold">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Checksums OK</span>
              </span>
            ) : (
              <span className="se-badge-warn inline-flex items-center gap-1 px-2 py-1 font-semibold">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Non-vanilla · Read-only</span>
              </span>
            )}

            {ctrl.diffs.length > 0 && (
              <span className="se-badge-warn inline-flex items-center px-2 py-1 font-bold tabular-nums">
                {ctrl.diffs.length} pending {ctrl.diffs.length === 1 ? "edit" : "edits"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 select-none"
              style={{ color: "var(--ce-text-muted)" }}
            >
              <input
                type="checkbox"
                checked={ctrl.autoBackup}
                onChange={(e) => ctrl.setAutoBackup(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--ce-accent)]"
              />
              <span>
                Auto-backup <code className="font-mono text-[11px]">.bak</code>
              </span>
            </label>

            <button
              type="button"
              onClick={ctrl.triggerBackup}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold"
            >
              <Download className="h-3.5 w-3.5 opacity-75" />
              <span className="hidden sm:inline">Backup .bak</span>
            </button>

            <button
              type="button"
              disabled={ctrl.diffs.length === 0}
              onClick={ctrl.revertAll}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Revert</span>
            </button>

            <button
              type="button"
              disabled={!ctrl.writable}
              onClick={() => ctrl.setExportOpen(true)}
              className="se-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 font-semibold disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Export .sav</span>
            </button>
          </div>
        </div>

        {ctrl.writable && (
          <div
            className="border-t px-4 py-1.5 text-[11px]"
            style={{
              borderColor: "var(--ce-border)",
              backgroundColor: "var(--ce-surface-2)",
              color: "var(--ce-text-muted)",
            }}
          >
            LockeLab keeps edits readable by the game but does not check legality. An edited save may not pass PKHeX&apos;s legality check.
          </div>
        )}

        {/* Fused Bookmark Sub-Tabs */}
        <div
          className="flex items-center gap-5 overflow-x-auto border-t px-4 whitespace-nowrap text-xs font-semibold"
          style={{ borderColor: "var(--ce-border)" }}
        >
          {(
            [
              ["pokemon", "Party & Boxes", Sparkles],
              ["bag", "Bag & Nuzlocke QoL", Backpack],
              ["trainer", "Trainer & Badges", User],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-active={ctrl.subTab === id}
              onClick={() => ctrl.setSubTab(id)}
              className="se-tab-underline inline-flex cursor-pointer items-center gap-1.5 py-2.5"
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <LabSafetyBanners ctrl={ctrl} />

      {ctrl.subTab === "pokemon" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          <aside className="space-y-3 lg:col-span-4">
            <div className={`se-sheet ${ctrl.isCompact ? "p-3" : "p-3.5"} space-y-2.5`}>
              <div className="se-well grid grid-cols-3 gap-1 p-1">
                {(
                  [
                    ["party", `Party (${partyCount})`],
                    ["boxes", `Boxes (${boxCount})`],
                    ["grave", `Grave (${graveCount})`],
                  ] as const
                ).map(([id, label]) => {
                  const active = ctrl.rosterFilter === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => ctrl.setRosterFilter(id)}
                      className={`cursor-pointer rounded-md px-2 py-1 text-xs font-semibold transition ${
                        active ? "se-btn-primary" : ""
                      }`}
                      style={!active ? { color: "var(--ce-text-muted)" } : undefined}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {ctrl.rosterFilter === "boxes" && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium" style={{ color: "var(--ce-text-muted)" }}>
                    Filter Box
                  </span>
                  <select
                    value={ctrl.selectedBoxIndex}
                    onChange={(e) =>
                      ctrl.setSelectedBoxIndex(e.target.value === "all" ? "all" : Number(e.target.value))
                    }
                    className="se-input px-2 py-1 text-xs"
                  >
                    <option value="all">All Non-Grave Boxes</option>
                    {DEMO_BOX_NAMES.slice(0, 3).map((name, i) => (
                      <option key={name} value={i}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="max-h-[520px] space-y-1.5 overflow-y-auto pr-0.5">
                {visibleRoster.map((mon) => {
                  const active = mon.slotKey === ctrl.selectedMon.slotKey;
                  const entry = ctrl.bundle.pokemon[mon.speciesSlug];
                  const initMon = ctrl.initial.pokemon.find((m) => m.slotKey === mon.slotKey);
                  const dirty = initMon ? isMonDirty(initMon, mon) : false;
                  return (
                    <button
                      key={mon.slotKey}
                      type="button"
                      onClick={() => ctrl.setSelectedSlotKey(mon.slotKey)}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-left transition ${
                        active ? "se-row-active" : ""
                      }`}
                      style={
                        !active
                          ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface-2)" }
                          : undefined
                      }
                    >
                      <div className="se-well flex h-10 w-10 shrink-0 items-center justify-center">
                        {entry && <PokemonSprite meta={ctrl.bundle.meta} pokemon={entry} size={36} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold" style={{ color: "var(--ce-text)" }}>
                            {mon.nickname || entry?.display_name}
                          </span>
                          {mon.shiny && <span className="text-xs text-amber-500">★</span>}
                          {dirty && (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: "var(--ce-accent)" }}
                              title="Modified"
                            />
                          )}
                        </div>
                        <div className="truncate text-[11px]" style={{ color: "var(--ce-text-muted)" }}>
                          {getDemoNatureSummary(mon.natureIndex).name} ·{" "}
                          {mon.heldItemSlug ? titleCaseSlug(mon.heldItemSlug) : "No item"}
                        </div>
                      </div>
                      <span
                        className="se-well shrink-0 px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={{ color: "var(--ce-text)" }}
                      >
                        Lv {mon.level}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="se-sheet p-3 text-xs space-y-1">
              <div className="flex items-center justify-between font-semibold">
                <span style={{ color: "var(--ce-text)" }}>Tracker &amp; Calc Sync</span>
                <span style={{ color: "var(--lab-ok-fg)" }}>Undoable</span>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--ce-text-muted)" }}>
                Exporting or writing your <code className="font-mono">.sav</code> can sync edited levels,
                natures, items, moves, IVs/EVs, and Grave deaths straight into your run.
              </p>
            </div>
          </aside>

          <div className="lg:col-span-8">
            <LabPokemonEditor ctrl={ctrl} layout="stacked" />
          </div>
        </div>
      )}

      {ctrl.subTab === "bag" && <LabBagSubView ctrl={ctrl} layout="ledger" />}
      {ctrl.subTab === "trainer" && <LabTrainerSubView ctrl={ctrl} />}

      <LabExportModal ctrl={ctrl} variantStyle="A" />
    </div>
  );
}

/* ============================================================================
   VARIANT B · SURGICAL WORKBENCH (Fused Command Header + Horizontal Roster Strip
   + 2-Col Non-Scrolling Specimen Desk + Docked Live Patch & Safety Rail)
   ============================================================================ */
function VariantBSurgicalWorkbench({ ctrl }: { ctrl: EditorController }): ReactElement {
  const visibleRoster = getVisibleRoster(ctrl);
  const partyCount = ctrl.state.pokemon.filter((m) => m.container === "party").length;
  const boxCount = ctrl.state.pokemon.filter((m) => m.container === "box").length;
  const graveCount = ctrl.state.pokemon.filter((m) => m.container === "grave").length;

  return (
    <div className="space-y-3.5">
      <ScenarioStrip ctrl={ctrl} isLab />

      {/* Fused Single-Row Command Header */}
      <div className="se-sheet flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-3.5 sm:py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: ctrl.writable ? "#10b981" : "#f59e0b" }}
          />
          <span className="max-w-[170px] truncate font-mono font-bold" style={{ color: "var(--ce-text)" }}>
            {ctrl.state.fileName}
          </span>
          <span className={ctrl.writable ? "se-badge-ok px-1.5 py-0.5 text-[10px] font-bold" : "se-badge-warn px-1.5 py-0.5 text-[10px] font-bold"}>
            {ctrl.writable ? "Checksums OK" : "Read-Only"}
          </span>
        </div>

        {/* Center Segmented Sub-Tabs + Mobile-Inline Revert */}
        <div className="flex w-full items-center justify-between gap-1.5 sm:w-auto sm:justify-start">
          <div className="se-well inline-flex min-w-0 items-center gap-0.5 p-0.5">
            {(
              [
                ["pokemon", "Party & Boxes", Sparkles],
                ["bag", "Bag & QoL", Backpack],
                ["trainer", "Trainer", User],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = ctrl.subTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => ctrl.setSubTab(id)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                    active ? "se-btn-primary" : ""
                  }`}
                  style={!active ? { color: "var(--ce-text-muted)" } : undefined}
                >
                  <Icon className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Mobile-only inline Revert (Export .sav lives in Live Patch Staging below on mobile) */}
          <button
            type="button"
            disabled={ctrl.diffs.length === 0}
            onClick={ctrl.revertAll}
            title="Revert all pending edits"
            aria-label="Revert all pending edits"
            className="se-btn-secondary inline-flex shrink-0 cursor-pointer items-center justify-center p-1.5 font-semibold disabled:opacity-40 sm:hidden"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Desktop Right Primary Actions */}
        <div className="hidden items-center gap-1.5 sm:flex">
          <button
            type="button"
            disabled={ctrl.diffs.length === 0}
            onClick={ctrl.revertAll}
            className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Revert</span>
          </button>
          <button
            type="button"
            disabled={!ctrl.writable}
            onClick={() => ctrl.setExportOpen(true)}
            className="se-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 font-semibold disabled:opacity-45"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Export .sav{ctrl.diffs.length > 0 ? ` (${ctrl.diffs.length})` : ""}</span>
          </button>
        </div>
      </div>

      <LabSafetyBanners ctrl={ctrl} />

      {/* Main Workbench Grid: Content + Docked Live Patch & Safety Rail on xl */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_272px] items-start">
        <div className="min-w-0 space-y-3.5">
          {ctrl.subTab === "pokemon" && (
            <>
              {/* Horizontal Party / Box Strip */}
              <div className="se-sheet p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1">
                    {(
                      [
                        ["party", `Party (${partyCount})`],
                        ["boxes", `Boxes (${boxCount})`],
                        ["grave", `Grave (${graveCount})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => ctrl.setRosterFilter(id)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                          ctrl.rosterFilter === id ? "se-btn-primary" : "se-btn-secondary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px]" style={{ color: "var(--ce-text-muted)" }}>
                    Select a specimen to inspect &amp; edit below
                  </span>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1">
                  {visibleRoster.map((mon) => {
                    const active = mon.slotKey === ctrl.selectedMon.slotKey;
                    const entry = ctrl.bundle.pokemon[mon.speciesSlug];
                    const initMon = ctrl.initial.pokemon.find((m) => m.slotKey === mon.slotKey);
                    const dirty = initMon ? isMonDirty(initMon, mon) : false;
                    return (
                      <button
                        key={mon.slotKey}
                        type="button"
                        onClick={() => ctrl.setSelectedSlotKey(mon.slotKey)}
                        className={`flex w-[142px] shrink-0 cursor-pointer items-center gap-2 rounded-lg border p-2 text-left transition ${
                          active ? "se-row-active" : ""
                        }`}
                        style={
                          !active
                            ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface-2)" }
                            : undefined
                        }
                      >
                        {entry && <PokemonSprite meta={ctrl.bundle.meta} pokemon={entry} size={34} />}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span className="truncate text-xs font-bold" style={{ color: "var(--ce-text)" }}>
                              {mon.nickname || entry?.display_name}
                            </span>
                            {dirty && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: "var(--ce-accent)" }}
                              />
                            )}
                          </div>
                          <div className="text-[10px] font-semibold tabular-nums" style={{ color: "var(--ce-text-muted)" }}>
                            Lv {mon.level} · {getDemoNatureSummary(mon.natureIndex).name}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2-Column Non-Scrolling Specimen Desk */}
              <LabPokemonEditor ctrl={ctrl} layout="two-col" />
            </>
          )}

          {ctrl.subTab === "bag" && <LabBagSubView ctrl={ctrl} layout="sidebar" />}
          {ctrl.subTab === "trainer" && <LabTrainerSubView ctrl={ctrl} />}
        </div>

        {/* Docked Live Patch & Safety Rail (right sidebar on xl, compact footer sheet below xl) */}
        <aside className="se-sheet p-3.5 space-y-3 text-xs xl:sticky xl:top-24">
          <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--ce-border)" }}>
            <div className="font-bold" style={{ color: "var(--ce-text)" }}>
              Live Patch Staging
            </div>
            <span className={ctrl.diffs.length > 0 ? "se-badge-warn px-1.5 py-0.5 text-[10px] font-bold tabular-nums" : "se-badge-ok px-1.5 py-0.5 text-[10px] font-bold"}>
              {ctrl.diffs.length > 0 ? `${ctrl.diffs.length} pending` : "Clean"}
            </span>
          </div>

          {ctrl.diffs.length === 0 ? (
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--ce-text-muted)" }}>
              No staged edits yet. Changes to Pokémon, Bag, or Trainer appear here live before you write to disk.
            </p>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
              {ctrl.diffs.map((line, i) => (
                <div
                  key={i}
                  className="se-well flex items-start gap-1.5 px-2 py-1.5 text-[11px]"
                  style={{ color: "var(--ce-text)" }}
                >
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: "var(--ce-accent)" }}
                  />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 border-t pt-2.5" style={{ borderColor: "var(--ce-border)" }}>
            <label className="flex cursor-pointer items-center gap-2 select-none" style={{ color: "var(--ce-text-muted)" }}>
              <input
                type="checkbox"
                checked={ctrl.autoBackup}
                onChange={(e) => ctrl.setAutoBackup(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--ce-accent)]"
              />
              <span>
                Auto-backup <code className="font-mono">.bak</code> on write
              </span>
            </label>

            <button
              type="button"
              onClick={ctrl.triggerBackup}
              className="se-btn-secondary flex w-full cursor-pointer items-center justify-center gap-1.5 py-1.5 font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download untouched .bak</span>
            </button>

            <button
              type="button"
              disabled={!ctrl.writable}
              onClick={() => ctrl.setExportOpen(true)}
              className="se-btn-primary flex w-full cursor-pointer items-center justify-center gap-1.5 py-1.5 font-semibold disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Verify &amp; Export .sav</span>
            </button>

            <p className="text-[10px] leading-relaxed" style={{ color: "var(--ce-text-muted)" }}>
              Edits stay game-readable but are not PKHeX legality-checked.
            </p>
          </div>
        </aside>
      </div>

      <LabExportModal ctrl={ctrl} variantStyle="B" />
    </div>
  );
}

/* ============================================================================
   VARIANT C · COMPACT BOX BOARD (Visual 2-col/3-col PC Box Grid + Tabbed Editor
   + Dense Tabular Bag + Sticky Bottom Safety & Export Bar)
   ============================================================================ */
function VariantCCompactBoxBoard({ ctrl }: { ctrl: EditorController }): ReactElement {
  const visibleRoster = getVisibleRoster(ctrl);
  const partyCount = ctrl.state.pokemon.filter((m) => m.container === "party").length;
  const boxCount = ctrl.state.pokemon.filter((m) => m.container === "box").length;
  const graveCount = ctrl.state.pokemon.filter((m) => m.container === "grave").length;

  return (
    <div className="space-y-3.5 pb-16">
      <ScenarioStrip ctrl={ctrl} isLab />

      {/* Minimal Top Identity + Sub-Tabs Bar */}
      <div className="se-sheet flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: ctrl.writable ? "#10b981" : "#f59e0b" }}
          />
          <span className="truncate font-mono font-bold" style={{ color: "var(--ce-text)" }}>
            {ctrl.state.fileName}
          </span>
          <span style={{ color: "var(--ce-text-muted)" }}>512 KB · {ctrl.state.gameHintLabel}</span>
          <span className={ctrl.writable ? "se-badge-ok px-1.5 py-0.5 text-[10px] font-bold" : "se-badge-warn px-1.5 py-0.5 text-[10px] font-bold"}>
            {ctrl.writable ? "Checksums OK" : "Read-Only"}
          </span>
        </div>

        <div className="flex items-center gap-4 overflow-x-auto whitespace-nowrap font-semibold">
          {(
            [
              ["pokemon", "Party & Boxes", Sparkles],
              ["bag", "Bag & QoL", Backpack],
              ["trainer", "Trainer & Badges", User],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-active={ctrl.subTab === id}
              onClick={() => ctrl.setSubTab(id)}
              className="se-tab-underline inline-flex cursor-pointer items-center gap-1.5 py-1.5"
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <LabSafetyBanners ctrl={ctrl} />

      {ctrl.subTab === "pokemon" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          {/* Visual PC Box Board */}
          <div className="se-sheet p-3.5 space-y-3 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    ["party", `Party (${partyCount})`],
                    ["boxes", `Boxes (${boxCount})`],
                    ["grave", `Grave (${graveCount})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => ctrl.setRosterFilter(id)}
                    className={`cursor-pointer rounded-md px-2 py-1 text-xs font-semibold ${
                      ctrl.rosterFilter === id ? "se-btn-primary" : "se-btn-secondary"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {ctrl.rosterFilter === "boxes" && (
                <select
                  value={ctrl.selectedBoxIndex}
                  onChange={(e) =>
                    ctrl.setSelectedBoxIndex(e.target.value === "all" ? "all" : Number(e.target.value))
                  }
                  className="se-input px-2 py-1 text-[11px]"
                >
                  <option value="all">All Boxes</option>
                  {DEMO_BOX_NAMES.slice(0, 3).map((name, i) => (
                    <option key={name} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
              {visibleRoster.map((mon) => {
                const active = mon.slotKey === ctrl.selectedMon.slotKey;
                const entry = ctrl.bundle.pokemon[mon.speciesSlug];
                const initMon = ctrl.initial.pokemon.find((m) => m.slotKey === mon.slotKey);
                const dirty = initMon ? isMonDirty(initMon, mon) : false;
                return (
                  <button
                    key={mon.slotKey}
                    type="button"
                    onClick={() => ctrl.setSelectedSlotKey(mon.slotKey)}
                    className={`relative flex cursor-pointer flex-col items-center rounded-xl border p-2.5 text-center transition ${
                      active ? "se-row-active" : ""
                    }`}
                    style={
                      !active
                        ? { borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface-2)" }
                        : undefined
                    }
                  >
                    <span
                      className="se-well absolute top-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                      style={{ color: "var(--ce-text)" }}
                    >
                      {mon.level}
                    </span>
                    {dirty && (
                      <span
                        className="absolute top-2 left-2 h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--ce-accent)" }}
                        title="Modified"
                      />
                    )}
                    <div className="flex h-12 w-12 items-center justify-center">
                      {entry && <PokemonSprite meta={ctrl.bundle.meta} pokemon={entry} size={46} />}
                    </div>
                    <div className="mt-1 w-full truncate text-xs font-bold" style={{ color: "var(--ce-text)" }}>
                      {mon.nickname || entry?.display_name}
                      {mon.shiny ? " ★" : ""}
                    </div>
                    <div className="w-full truncate text-[10px]" style={{ color: "var(--ce-text-muted)" }}>
                      {getDemoNatureSummary(mon.natureIndex).name}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tabbed Specimen Editor with Visual Stat Bars */}
          <div className="lg:col-span-7">
            <LabPokemonEditor ctrl={ctrl} layout="tabbed" />
          </div>
        </div>
      )}

      {ctrl.subTab === "bag" && <LabBagSubView ctrl={ctrl} layout="dense-table" />}
      {ctrl.subTab === "trainer" && <LabTrainerSubView ctrl={ctrl} />}

      {/* Persistent Sticky Bottom Safety & Export Bar */}
      <div className="sticky bottom-14 z-20">
        <div className="se-sticky-bar flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className={ctrl.diffs.length > 0 ? "se-badge-warn px-2 py-0.5 font-bold tabular-nums" : "se-badge-ok px-2 py-0.5 font-semibold"}>
              {ctrl.diffs.length > 0 ? `${ctrl.diffs.length} pending edits` : "No pending edits"}
            </span>
            <span className="hidden text-[11px] md:inline" style={{ color: "var(--ce-text-muted)" }}>
              Not PKHeX legality-checked · Auto-backup {ctrl.autoBackup ? "ON" : "OFF"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={ctrl.triggerBackup}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Backup .bak</span>
            </button>
            <button
              type="button"
              disabled={ctrl.diffs.length === 0}
              onClick={ctrl.revertAll}
              className="se-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Revert</span>
            </button>
            <button
              type="button"
              disabled={!ctrl.writable}
              onClick={() => ctrl.setExportOpen(true)}
              className="se-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-1.5 font-semibold disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Export .sav</span>
            </button>
          </div>
        </div>
      </div>

      <LabExportModal ctrl={ctrl} variantStyle="C" />
    </div>
  );
}

/* ============================================================================
   VARIANT ORIG · ORIGINAL PRODUCTION BASELINE (exact current SaveEditorWorkspace)
   ============================================================================ */
function VariantOrigBaseline({ ctrl }: { ctrl: EditorController }): ReactElement {
  const visibleRoster = getVisibleRoster(ctrl);
  const partyCount = ctrl.state.pokemon.filter((m) => m.container === "party").length;
  const boxCount = ctrl.state.pokemon.filter((m) => m.container === "box").length;
  const graveCount = ctrl.state.pokemon.filter((m) => m.container === "grave").length;
  const mon = ctrl.selectedMon;
  const entry = ctrl.selectedEntry;
  const nat = getDemoNatureSummary(mon.natureIndex);
  const totalEvs = sumDemoEvs(mon.evs);
  const moveChoices = useMemo(() => getMoveChoices(ctrl.bundle, mon), [ctrl.bundle, mon]);

  return (
    <div className="space-y-4">
      <ScenarioStrip ctrl={ctrl} isLab={false} />

      {/* Original Context & Safety Strip */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-800">
              <span className={`h-2 w-2 rounded-full ${ctrl.writable ? "bg-emerald-500" : "bg-amber-500"}`} />
              <span className="max-w-[180px] truncate font-mono font-semibold">{ctrl.state.fileName}</span>
              <span className="text-slate-500">512 KB · {ctrl.state.gameHintLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>{ctrl.writable ? "Checksums OK" : "Read-Only"}</span>
            </span>
            {ctrl.diffs.length > 0 && (
              <span className="inline-flex items-center rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 tabular-nums">
                {ctrl.diffs.length} pending edits
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-600 select-none">
              <input
                type="checkbox"
                checked={ctrl.autoBackup}
                onChange={(e) => ctrl.setAutoBackup(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
              />
              <span>Auto-backup .bak</span>
            </label>
            <button
              type="button"
              onClick={ctrl.triggerBackup}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden sm:inline">Backup .bak</span>
            </button>
            <button
              type="button"
              disabled={ctrl.diffs.length === 0}
              onClick={ctrl.revertAll}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Revert</span>
            </button>
            <button
              type="button"
              disabled={!ctrl.writable}
              onClick={() => ctrl.setExportOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 font-semibold text-white shadow-xs hover:bg-[var(--ce-accent-hover)] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Export .sav</span>
            </button>
          </div>
        </div>
        {ctrl.writable && (
          <p className="border-t border-slate-200 px-3.5 py-2 text-[11px] font-bold text-slate-700 sm:px-4">
            LockeLab keeps edits readable by the game but does not check legality. An edited save may not pass PKHeX&apos;s legality check.
          </p>
        )}
      </div>

      {/* Original Sub-Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 pb-2 whitespace-nowrap">
        {(
          [
            ["pokemon", "Party & Boxes", Sparkles],
            ["bag", "Bag & Nuzlocke QoL", Backpack],
            ["trainer", "Trainer & Badges", User],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => ctrl.setSubTab(id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              ctrl.subTab === id
                ? "bg-[var(--ce-accent)] text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {ctrl.subTab === "pokemon" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          <aside className="space-y-3 lg:col-span-4">
            <Card compact={ctrl.isCompact} className="space-y-3">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ["party", `Party (${partyCount})`],
                    ["boxes", `Boxes (${boxCount})`],
                    ["grave", `Grave (${graveCount})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => ctrl.setRosterFilter(id)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                      ctrl.rosterFilter === id ? "bg-[var(--ce-accent)] text-white" : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="max-h-[520px] space-y-1.5 overflow-y-auto">
                {visibleRoster.map((m) => {
                  const active = m.slotKey === mon.slotKey;
                  const e = ctrl.bundle.pokemon[m.speciesSlug];
                  return (
                    <button
                      key={m.slotKey}
                      type="button"
                      onClick={() => ctrl.setSelectedSlotKey(m.slotKey)}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                        active ? "border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600/20" : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100/80">
                        {e && <PokemonSprite meta={ctrl.bundle.meta} pokemon={e} size={40} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-slate-900">{m.nickname || e?.display_name}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {getDemoNatureSummary(m.natureIndex).name} · {m.heldItemSlug ? titleCaseSlug(m.heldItemSlug) : "No item"}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                        Lv {m.level}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Card>
          </aside>

          <div className="lg:col-span-8">
            <Card compact={ctrl.isCompact} className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50">
                    {entry && <PokemonSprite meta={ctrl.bundle.meta} pokemon={entry} size={56} />}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold text-slate-900">{mon.nickname || entry?.display_name}</h2>
                      {entry?.types.map((t) => <TypeBadge key={t} type={t} />)}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {mon.container === "party" ? "Party" : mon.boxName} · OTID {mon.otid}
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Nickname</span>
                  <input
                    type="text"
                    disabled={!ctrl.writable}
                    value={mon.nickname}
                    onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, nickname: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Level</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    disabled={!ctrl.writable}
                    value={mon.level}
                    onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, level: Number(e.target.value) || 1 }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Nature</span>
                  <select
                    disabled={!ctrl.writable}
                    value={mon.natureIndex}
                    onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, natureIndex: Number(e.target.value) }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    {NATURE_INDEX_TO_SLUG.map((_, idx) => (
                      <option key={idx} value={idx}>{getDemoNatureSummary(idx).label}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Held Item</span>
                  <select
                    disabled={!ctrl.writable}
                    value={mon.heldItemSlug}
                    onChange={(e) => ctrl.updateMon(mon.slotKey, (m) => ({ ...m, heldItemSlug: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    {DEMO_HELD_ITEMS.map((it) => (
                      <option key={it.slug || "none"} value={it.slug}>{it.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                {[0, 1, 2, 3].map((idx) => (
                  <select
                    key={idx}
                    disabled={!ctrl.writable}
                    value={mon.moves[idx]}
                    onChange={(e) =>
                      ctrl.updateMon(mon.slotKey, (m) => {
                        const next: [string, string, string, string] = [...m.moves] as [string, string, string, string];
                        next[idx] = e.target.value;
                        return { ...m, moves: next };
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">— Empty —</option>
                    {moveChoices.map((s) => (
                      <option key={s} value={s}>{ctrl.bundle.moves[s]?.name ?? titleCaseSlug(s)}</option>
                    ))}
                  </select>
                ))}
              </div>
              <div className="text-xs text-slate-600">
                EV Total: <strong>{totalEvs}</strong> / 510 · Nature: {nat.label}
              </div>
            </Card>
          </div>
        </div>
      )}

      {ctrl.subTab === "bag" && (
        <Card compact={ctrl.isCompact} className="space-y-3">
          <div className="text-sm font-bold text-slate-900">Bag &amp; Nuzlocke QoL (Original Baseline)</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ctrl.activePocket.items.map((it) => (
              <div key={it.slug} className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <ItemSprite itemSlug={it.slug} itemName={it.name} size={22} />
                  <span className="font-medium text-slate-800">{it.name}</span>
                </div>
                <span className="font-semibold tabular-nums">×{it.qty}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {ctrl.subTab === "trainer" && (
        <Card compact={ctrl.isCompact} className="space-y-2 text-xs">
          <div className="text-sm font-bold text-slate-900">Trainer: {ctrl.state.trainer.name} (TID {ctrl.state.trainer.trainerId})</div>
          <div className="text-slate-600">
            Money: ₽{ctrl.state.trainer.money.toLocaleString()} · Badges: {ctrl.state.trainer.badges.filter(Boolean).length} / 8
          </div>
        </Card>
      )}

      <LabExportModal ctrl={ctrl} variantStyle="orig" />
    </div>
  );
}

/* ============================================================================
   PUBLIC ENTRYPOINT — Mounted inside SaveEditorWorkspace when in DEV prototype
   ============================================================================ */
export function SaveEditorVariants(props: SaveEditorVariantsProps): ReactElement {
  const { variant } = usePrototype();
  const ctrl = useDemoSaveController(props);

  if (variant === "orig") return <VariantOrigBaseline ctrl={ctrl} />;
  if (variant === "B") return <VariantBSurgicalWorkbench ctrl={ctrl} />;
  if (variant === "C") return <VariantCCompactBoxBoard ctrl={ctrl} />;
  return <VariantALabLedger ctrl={ctrl} />;
}
