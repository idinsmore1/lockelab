import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { Check, Upload } from "lucide-react";
import { groupCatalogByGeneration } from "../data/catalog";
import { titleCaseSlug } from "../data/format";
import { getGameLogoUrl } from "../data/sprites";
import type { GameCatalogEntry } from "../types/bundle";
import { KNOWN_RULES, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";

export interface NewRunModalProps {
  isOpen: boolean;
  catalog: GameCatalogEntry[];
  existingRuns: RunState[];
  canClose: boolean;
  isSubmitting?: boolean;
  onCreateRun: (gameId: string, name: string, rules: string[]) => void;
  onImportRunFile: (file: File) => void;
  onClose: () => void;
}

const LEVEL_CAP_RULE_IDS = new Set([
  "level-caps",
  "rival-level-caps",
  "final-e4-level-cap",
]);

const DEFAULT_RUN_RULES = [
  "first-encounter",
  "dupes-clause",
  "level-caps",
  "nicknames",
  "set-mode",
  "no-items-in-battle",
];

function suggestRunName(game: GameCatalogEntry | undefined, existingRuns: RunState[]): string {
  if (!game) return "New run";
  const shortName = game.name.replace(/^Pok[eé]mon\s+/i, "").trim() || game.name;
  const existingNames = new Set(existingRuns.map((run) => run.name.trim().toLowerCase()));
  let num = existingRuns.filter((run) => run.gameId === game.id).length + 1;
  while (existingNames.has(`${shortName}, run ${num}`.toLowerCase())) {
    num += 1;
  }
  return `${shortName}, run ${num}`;
}

/**
 * Modal dialog for starting a new Nuzlocke run from the game catalog or importing a run JSON file.
 */
export function NewRunModal({
  isOpen,
  catalog,
  existingRuns,
  canClose,
  isSubmitting = false,
  onCreateRun,
  onImportRunFile,
  onClose,
}: NewRunModalProps): ReactElement | null {
  const generationGroups = useMemo(
    () => groupCatalogByGeneration(catalog),
    [catalog],
  );

  const defaultInitialGame = generationGroups[0]?.games[0] ?? catalog[0];

  const [activeGeneration, setActiveGeneration] = useState<number | null>(
    () => defaultInitialGame?.generation ?? null,
  );
  const [selectedGameId, setSelectedGameId] = useState<string>(
    () => defaultInitialGame?.id ?? "",
  );
  const [runName, setRunName] = useState<string>(() =>
    suggestRunName(defaultInitialGame, existingRuns),
  );
  const [hasEditedName, setHasEditedName] = useState<boolean>(false);
  const [selectedRules, setSelectedRules] = useState<string[]>(() => DEFAULT_RUN_RULES);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const genTabRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const catalogById = useMemo(
    () => new Map(catalog.map((entry) => [entry.id, entry])),
    [catalog],
  );

  useEffect(() => {
    if (!isOpen) return;
    const defaultGame =
      catalog.find((entry) => entry.id === selectedGameId) ??
      generationGroups[0]?.games[0] ??
      catalog[0];
    setActiveGeneration(defaultGame?.generation ?? null);
    setSelectedGameId(defaultGame?.id ?? "");
    setRunName(defaultGame ? suggestRunName(defaultGame, existingRuns) : "New run");
    setHasEditedName(false);
    setSelectedRules(DEFAULT_RUN_RULES);
  }, [isOpen, catalog, generationGroups]);

  const activeGroup =
    generationGroups.find((group) => group.generation === activeGeneration) ??
    generationGroups[0] ??
    null;

  const selectedGame = catalogById.get(selectedGameId) ?? defaultInitialGame;
  const fallbackSuggestion = suggestRunName(selectedGame, existingRuns);

  const handleSelectGame = (entry: GameCatalogEntry): void => {
    setSelectedGameId(entry.id);
    setActiveGeneration(entry.generation);
    if (!hasEditedName || runName.trim() === "") {
      setRunName(suggestRunName(entry, existingRuns));
    }
  };

  const handleSelectGeneration = (generation: number): void => {
    setActiveGeneration(generation);
    const group = generationGroups.find((item) => item.generation === generation);
    if (!group || group.games.length === 0) return;
    const alreadyInGroup = group.games.some((entry) => entry.id === selectedGameId);
    if (!alreadyInGroup) {
      const nextGame = group.games[0];
      setSelectedGameId(nextGame.id);
      if (!hasEditedName || runName.trim() === "") {
        setRunName(suggestRunName(nextGame, existingRuns));
      }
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
        if (ia === -1 && ib === -1) return a.localeCompare(b);
        return ia === -1 ? 1 : ib === -1 ? -1 : ia - ib;
      }),
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!selectedGame || isSubmitting) return;
    onCreateRun(selectedGame.id, runName.trim() || fallbackSuggestion, selectedRules);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) onImportRunFile(file);
    event.target.value = "";
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      canClose={canClose}
      maxWidthClass="max-w-xl"
      titleId="new-run-modal-title"
      title="Start a Nuzlocke run"
      subtitle="Choose a game to load its Pokédex, routes, and trainers into your workspace."
      onSubmit={handleSubmit}
      bodyClassName="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5"
      footerClassName="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4"
      footer={
        <>
          <div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-slate-500" />
              Import JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Import existing run JSON file"
            />
          </div>

          <div className="flex items-center gap-2">
            {canClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={!selectedGame || isSubmitting}
              className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? "Loading…" : "Start run"}
            </button>
          </div>
        </>
      }
    >
      {/* Game selection by generation */}
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="block text-xs font-medium text-slate-700">Game</span>
          {activeGroup && (
            <span className="text-[11px] text-slate-400">
              {activeGroup.games.length}{" "}
              {activeGroup.games.length === 1 ? "game" : "games"}
            </span>
          )}
        </div>
        {generationGroups.length === 0 ? (
          <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-500">
            No games found in the catalog.
          </p>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Game generations"
              className="mt-2 flex flex-wrap gap-1.5"
            >
              {generationGroups.map((group, idx) => {
                const isActive = group.generation === activeGroup?.generation;
                const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
                  let targetIndex: number | null = null;
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                    targetIndex = (idx + 1) % generationGroups.length;
                  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                    targetIndex = (idx - 1 + generationGroups.length) % generationGroups.length;
                  } else if (event.key === "Home") {
                    targetIndex = 0;
                  } else if (event.key === "End") {
                    targetIndex = generationGroups.length - 1;
                  }
                  if (targetIndex === null) return;
                  event.preventDefault();
                  const nextGroup = generationGroups[targetIndex];
                  if (!nextGroup) return;
                  handleSelectGeneration(nextGroup.generation);
                  genTabRefs.current[nextGroup.generation]?.focus();
                };

                return (
                  <button
                    key={group.generation}
                    ref={(el) => {
                      genTabRefs.current[group.generation] = el;
                    }}
                    id={`new-run-gen-tab-${group.generation}`}
                    type="button"
                    role="tab"
                    tabIndex={isActive ? 0 : -1}
                    aria-selected={isActive}
                    aria-controls={`new-run-gen-panel-${group.generation}`}
                    onClick={() => handleSelectGeneration(group.generation)}
                    onKeyDown={handleTabKeyDown}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer ${
                      isActive
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>

            {activeGroup && (
              <div
                id={`new-run-gen-panel-${activeGroup.generation}`}
                role="tabpanel"
                aria-labelledby={`new-run-gen-tab-${activeGroup.generation}`}
                className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              >
                {activeGroup.games.map((entry) => {
                  const selected = entry.id === selectedGame?.id;
                  const baseGame = entry.extends
                    ? (catalogById.get(entry.extends)?.name ?? entry.extends)
                    : null;
                  const logoUrl = getGameLogoUrl(entry.id, entry.extends);

                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectGame(entry)}
                      className={`relative flex items-center gap-3 rounded-xl border p-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer ${
                        selected
                          ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/15"
                          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      {logoUrl && (
                        <div className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-50/80 p-1">
                          <img
                            src={logoUrl}
                            alt=""
                            aria-hidden="true"
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.parentElement?.classList.add("hidden");
                            }}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex w-full items-start justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {entry.name}
                          </span>
                          {selected && (
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          Generation {entry.generation} · {titleCaseSlug(entry.region)}
                        </span>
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

      {/* Run name */}
      <div>
        <label htmlFor="new-run-name" className="block text-xs font-medium text-slate-700">
          Run name
        </label>
        <input
          id="new-run-name"
          type="text"
          value={runName}
          onChange={(event) => {
            setRunName(event.target.value);
            setHasEditedName(true);
          }}
          placeholder={fallbackSuggestion}
          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
        />
      </div>

      {/* Level cap rules */}
      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-700">Level caps</span>
          <span className="text-[11px] text-slate-400">Tracked in the top bar.</span>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {Object.entries(KNOWN_RULES)
            .filter(([ruleId]) => LEVEL_CAP_RULE_IDS.has(ruleId))
            .map(([ruleId, meta]) => {
              const checked = selectedRules.includes(ruleId);
              return (
                <label
                  key={ruleId}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                    checked
                      ? "border-indigo-200 bg-indigo-50/50"
                      : "border-slate-200 bg-slate-50/50 hover:bg-slate-50"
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

      {/* Run rules */}
      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-700">Run rules</span>
          <span className="text-[11px] text-slate-400">Locked once the run starts.</span>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {Object.entries(KNOWN_RULES)
            .filter(([ruleId]) => !LEVEL_CAP_RULE_IDS.has(ruleId))
            .map(([ruleId, meta]) => {
              const checked = selectedRules.includes(ruleId);
              return (
                <label
                  key={ruleId}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                    checked
                      ? "border-indigo-200 bg-indigo-50/50"
                      : "border-slate-200 bg-slate-50/50 hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggleRule(ruleId)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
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
    </ModalShell>
  );
}
