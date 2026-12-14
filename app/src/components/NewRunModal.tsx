import { LegalLinks } from "./Footer";
import { useOverlayHistory } from "../hooks/useOverlayHistory";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { Check, Download, Upload } from "lucide-react";
import {
  filterSyncEligibleCatalog,
  formatGameDisplayName,
  groupCatalogByGeneration,
  isSyncEligible,
  suggestNextRunName,
} from "../data/catalog";
import { titleCaseSlug } from "../data/format";
import { getGameLogoUrl } from "../data/sprites";
import { AccountDrawer } from "../sync/AccountDrawer";
import { useCloud } from "../sync/context";
import { NewRunCloudAccess } from "../sync/CloudPanel";
import type { GameCatalogEntry } from "../types/bundle";
import { getRunAttemptNumber, KNOWN_RULES, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { FOCUS_RING, INPUT_CLASS } from "./ui";

export interface NewRunPreset {
  gameId: string;
  rules: string[];
  attemptNumber: number;
  archivedNotice?: {
    runName: string;
    attemptNumber: number;
    outcomeLabel: string;
    cleanupSummary: string;
    onExportArchived: () => void;
    onViewArchivedSummary: () => void;
  };
}

export interface NewRunModalProps {
  isOpen: boolean;
  catalog: GameCatalogEntry[];
  existingRuns: RunState[];
  canClose: boolean;
  storageNotice?: ReactNode;
  isSubmitting?: boolean;
  initialPreset?: NewRunPreset | null;
  onCreateRun: (gameId: string, name: string, rules: string[], attemptNumber?: number) => void;
  onImportRunFile: (file: File) => void;
  onClose: () => void;
}

const LEVEL_CAP_RULE_IDS = new Set(["level-caps", "rival-level-caps", "final-e4-level-cap"]);
const DEFAULT_RUN_RULES = ["first-encounter", "dupes-clause", "level-caps", "nicknames", "set-mode", "no-items-in-battle"];

function suggestRunName(game: GameCatalogEntry | undefined, existingRuns: RunState[]): string {
  if (!game) return "New run";
  return suggestNextRunName(game.name, game.id, existingRuns);
}

function suggestAttemptNumber(gameId: string | undefined, existingRuns: RunState[]): number {
  if (!gameId) return 1;
  let maxAttempt = 0;
  let count = 0;
  for (const r of existingRuns) {
    if (r.gameId !== gameId) continue;
    count += 1;
    maxAttempt = Math.max(maxAttempt, getRunAttemptNumber(r));
  }
  return Math.max(maxAttempt, count) + 1;
}

export function NewRunModal({
  isOpen,
  catalog,
  existingRuns,
  canClose,
  storageNotice,
  isSubmitting = false,
  initialPreset = null,
  onCreateRun,
  onImportRunFile,
  onClose,
}: NewRunModalProps): ReactElement | null {
  const cloud = useCloud();
  const [manage, setManage] = useState(false);
  useEffect(() => setManage(false), [cloud?.accountId]);
  useOverlayHistory(manage && isOpen, () => setManage(false));
  const eligibleCatalog = useMemo(() => filterSyncEligibleCatalog(catalog), [catalog]);
  const generationGroups = useMemo(() => groupCatalogByGeneration(eligibleCatalog), [eligibleCatalog]);
  const defaultInitialGame = generationGroups[0]?.games[0] ?? eligibleCatalog[0];

  const [activeGeneration, setActiveGeneration] = useState<number | null>(() => defaultInitialGame?.generation ?? null);
  const [selectedGameId, setSelectedGameId] = useState<string>(() => defaultInitialGame?.id ?? "");
  const [runName, setRunName] = useState<string>(() => suggestRunName(defaultInitialGame, existingRuns));
  const [attemptNumber, setAttemptNumber] = useState<number>(() => suggestAttemptNumber(defaultInitialGame?.id, existingRuns));
  const [hasEditedName, setHasEditedName] = useState<boolean>(false);
  const [selectedRules, setSelectedRules] = useState<string[]>(() => DEFAULT_RUN_RULES);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const genTabRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const catalogById = useMemo(() => new Map(catalog.map((e) => [e.id, e])), [catalog]);
  const eligibleCatalogById = useMemo(() => new Map(eligibleCatalog.map((e) => [e.id, e])), [eligibleCatalog]);

  useEffect(() => {
    if (!isOpen) return;
    const presetGame = initialPreset ? eligibleCatalog.find((e) => e.id === initialPreset.gameId) : undefined;
    const defaultGame =
      presetGame ??
      eligibleCatalog.find((e) => e.id === selectedGameId) ??
      generationGroups[0]?.games[0] ??
      eligibleCatalog[0];
    setActiveGeneration(defaultGame?.generation ?? null);
    setSelectedGameId(defaultGame?.id ?? "");
    setRunName(defaultGame ? suggestRunName(defaultGame, existingRuns) : "New run");
    setAttemptNumber(initialPreset?.attemptNumber ?? suggestAttemptNumber(defaultGame?.id, existingRuns));
    setHasEditedName(false);
    setSelectedRules(initialPreset ? [...initialPreset.rules] : DEFAULT_RUN_RULES);
  }, [isOpen, eligibleCatalog, generationGroups, initialPreset]);

  const activeGroup = generationGroups.find((g) => g.generation === activeGeneration) ?? generationGroups[0] ?? null;
  const selectedGame = eligibleCatalogById.get(selectedGameId) ?? defaultInitialGame;
  const fallbackSuggestion = suggestRunName(selectedGame, existingRuns);

  const handleSelectGame = (entry: GameCatalogEntry): void => {
    setSelectedGameId(entry.id);
    setActiveGeneration(entry.generation);
    setAttemptNumber(suggestAttemptNumber(entry.id, existingRuns));
    if (!hasEditedName || runName.trim() === "") setRunName(suggestRunName(entry, existingRuns));
  };

  const handleSelectGeneration = (generation: number): void => {
    setActiveGeneration(generation);
    const group = generationGroups.find((item) => item.generation === generation);
    if (!group || group.games.length === 0) return;
    if (!group.games.some((entry) => entry.id === selectedGameId)) {
      const nextGame = group.games[0];
      setSelectedGameId(nextGame.id);
      setAttemptNumber(suggestAttemptNumber(nextGame.id, existingRuns));
      if (!hasEditedName || runName.trim() === "") setRunName(suggestRunName(nextGame, existingRuns));
    }
  };

  const handleToggleRule = (ruleId: string): void => {
    if (selectedRules.includes(ruleId)) {
      setSelectedRules(selectedRules.filter((id) => id !== ruleId));
      return;
    }
    const knownOrder = Object.keys(KNOWN_RULES);
    setSelectedRules(
      [...selectedRules, ruleId].sort((a, b) => {
        const ia = knownOrder.indexOf(a);
        const ib = knownOrder.indexOf(b);
        return ia === -1 && ib === -1 ? a.localeCompare(b) : ia === -1 ? 1 : ib === -1 ? -1 : ia - ib;
      }),
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!selectedGame || !isSyncEligible(selectedGame.id, catalog) || isSubmitting) return;
    const cleanAttempt = Number.isInteger(attemptNumber) && attemptNumber >= 1 ? attemptNumber : 1;
    onCreateRun(selectedGame.id, runName.trim() || fallbackSuggestion, selectedRules, cleanAttempt);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) onImportRunFile(file);
    event.target.value = "";
  };

  const renderRuleSection = (title: string, hint: string, colsClass: string, filterFn: (id: string) => boolean) => (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-700">{title}</span>
        <span className="text-[11px] text-slate-400">{hint}</span>
      </div>
      <div className={`mt-2 grid grid-cols-1 gap-2.5 ${colsClass}`}>
        {Object.entries(KNOWN_RULES).filter(([id]) => filterFn(id)).map(([ruleId, meta]) => {
          const checked = selectedRules.includes(ruleId);
          return (
            <label
              key={ruleId}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                checked ? "border-indigo-200 bg-indigo-50/50" : "border-slate-200 bg-slate-50/50 hover:bg-slate-50"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => handleToggleRule(ruleId)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-900">{meta.label}</span>
                <span className="block text-[11px] leading-snug text-slate-500">{meta.description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );

  if (manage && isOpen && cloud?.accountId) return <AccountDrawer onClose={() => setManage(false)} />;
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      canClose={canClose}
      maxWidthClass="max-w-3xl"
      titleId="new-run-modal-title"
      title="Start a Nuzlocke run"
      subtitle="Choose a game to start a local run."
      bodyClassName="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      footerClassName="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4"
      footer={
        <>
          <div>
            <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-slate-500" />
              Import JSON
            </button>
            <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileChange} className="hidden" aria-label="Import existing run JSON file" />
          </div>
          <div className="flex items-center gap-2">
            {canClose && (
              <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer">
                Cancel
              </button>
            )}
            <button
              type="submit"
              form="new-run-form"
              disabled={!selectedGame || isSubmitting}
              className={`min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              {isSubmitting ? "Loading…" : "Start run"}
            </button>
          </div>
        </>
      }
    >
      {storageNotice}
      {!canClose && <div className="mt-3 flex justify-center gap-2 text-xs"><LegalLinks /></div>}
      {initialPreset?.archivedNotice && (
        <div className="mx-4 mt-4 flex flex-col gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs sm:mx-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            <div className="font-bold text-emerald-900">
              Attempt #{initialPreset.archivedNotice.attemptNumber} archived ({initialPreset.archivedNotice.outcomeLabel})
            </div>
            <p className="text-[11px] text-emerald-800">{initialPreset.archivedNotice.cleanupSummary}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={initialPreset.archivedNotice.onExportArchived}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900 transition hover:bg-emerald-50 ${FOCUS_RING}`}
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Export Attempt #{initialPreset.archivedNotice.attemptNumber}</span>
            </button>
            <button
              type="button"
              onClick={initialPreset.archivedNotice.onViewArchivedSummary}
              className={`cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-semibold text-emerald-800 hover:underline ${FOCUS_RING}`}
            >
              View Summary
            </button>
          </div>
        </div>
      )}
      {/* Keep OAuth and run creation as sibling forms in a single scroll area. */}
      {import.meta.env.VITE_CLOUD_ENABLED === "true" && (
        <>
          <NewRunCloudAccess />
          {cloud?.accountId && !existingRuns.length && (
            <p className="px-5 py-2 text-xs leading-relaxed text-slate-600">
              Welcome to LockeLab Cloud. New runs start local. You can sync each run across devices and recover deleted synced runs for seven days.
              {import.meta.env.VITE_BACKUPS_ENABLED === "true" && " Optional emulator backups share 2 MiB per account."}
            </p>
          )}
          {cloud?.accountId && <button type="button" className="mx-4 min-h-10 cursor-pointer text-xs font-semibold text-indigo-700 hover:underline" onClick={() => setManage(true)}>Manage account</button>}
        </>
      )}
      <form id="new-run-form" onSubmit={handleSubmit} className="space-y-5 px-4 py-4 sm:px-6 sm:py-5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="block text-xs font-medium text-slate-700">Game</span>
            {activeGroup && <span className="text-[11px] text-slate-400">{activeGroup.games.length} {activeGroup.games.length === 1 ? "game" : "games"}</span>}
          </div>
          {generationGroups.length === 0 ? (
            <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-500">No games found in the catalog.</p>
          ) : (
            <>
              <div role="tablist" aria-label="Game generations" className="mt-2 flex flex-wrap gap-1.5">
                {generationGroups.map((group, idx) => {
                  const isActive = group.generation === activeGroup?.generation;
                  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
                    const len = generationGroups.length;
                    const targetIdx =
                      event.key === "ArrowRight" || event.key === "ArrowDown" ? (idx + 1) % len
                        : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (idx - 1 + len) % len
                          : event.key === "Home" ? 0
                            : event.key === "End" ? len - 1
                              : null;
                    if (targetIdx === null) return;
                    event.preventDefault();
                    const next = generationGroups[targetIdx];
                    if (!next) return;
                    handleSelectGeneration(next.generation);
                    genTabRefs.current[next.generation]?.focus();
                  };
                  return (
                    <button
                      key={group.generation}
                      ref={(el) => { genTabRefs.current[group.generation] = el; }}
                      id={`new-run-gen-tab-${group.generation}`}
                      type="button"
                      role="tab"
                      tabIndex={isActive ? 0 : -1}
                      aria-selected={isActive}
                      aria-controls={`new-run-gen-panel-${group.generation}`}
                      onClick={() => handleSelectGeneration(group.generation)}
                      onKeyDown={onKeyDown}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${FOCUS_RING} ${
                        isActive ? "bg-indigo-600 text-white shadow-xs" : "border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      {group.label}
                    </button>
                  );
                })}
              </div>

              {activeGroup && (
                <div id={`new-run-gen-panel-${activeGroup.generation}`} role="tabpanel" aria-labelledby={`new-run-gen-tab-${activeGroup.generation}`} className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {activeGroup.games.map((entry) => {
                    const selected = entry.id === selectedGame?.id;
                    const displayName = formatGameDisplayName(entry.name);
                    const baseGame = entry.extends
                      ? formatGameDisplayName(catalogById.get(entry.extends)?.name ?? entry.extends)
                      : null;
                    const mechanicsLabel =
                      entry.mechanics_generation && entry.mechanics_generation !== entry.generation
                        ? `Gen ${entry.mechanics_generation} mechanics`
                        : `Generation ${entry.generation}`;
                    const logoUrl = getGameLogoUrl(entry.id, entry.extends);
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => handleSelectGame(entry)}
                        className={`relative flex items-center gap-3 rounded-xl border p-3 text-left transition cursor-pointer ${FOCUS_RING} ${
                          selected ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/15" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        {logoUrl && (
                          <div className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-50/80 p-1">
                            <img src={logoUrl} alt="" aria-hidden="true" loading="lazy" referrerPolicy="no-referrer" onError={(e) => e.currentTarget.parentElement?.classList.add("hidden")} className="max-h-full max-w-full object-contain" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex w-full items-start justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900">{displayName}</span>
                            {selected && (
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                                <Check className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </div>
                          <span className="mt-0.5 block text-xs text-slate-500">{mechanicsLabel} · {titleCaseSlug(entry.region)}</span>
                          {baseGame && (
                            <span className="mt-1.5 inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                              ROM Hack (extends {baseGame})
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <div>
            <label htmlFor="new-run-name" className="block text-xs font-medium text-slate-700">Run name</label>
            <input
              id="new-run-name"
              type="text"
              value={runName}
              onChange={(e) => { setRunName(e.target.value); setHasEditedName(true); }}
              placeholder={fallbackSuggestion}
              className={`${INPUT_CLASS} mt-1.5 border-slate-200`}
            />
          </div>
          <div>
            <label htmlFor="new-run-attempt" className="block text-xs font-medium text-slate-700">Attempt #</label>
            <input
              id="new-run-attempt"
              type="number"
              min={1}
              max={999}
              value={attemptNumber}
              onChange={(e) => setAttemptNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
              className={`${INPUT_CLASS} mt-1.5 border-slate-200 tabular-nums`}
            />
          </div>
        </div>

        {renderRuleSection("Level caps", "Tracked in the top bar.", "sm:grid-cols-3", (id) => LEVEL_CAP_RULE_IDS.has(id))}
        {renderRuleSection("Run rules", "Locked once the run starts.", "sm:grid-cols-2 lg:grid-cols-3", (id) => !LEVEL_CAP_RULE_IDS.has(id))}
      </form>
    </ModalShell>
  );
}
