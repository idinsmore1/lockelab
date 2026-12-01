import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from "react";
import { Check, Upload, X } from "lucide-react";
import type { GameCatalogEntry } from "../types/bundle";
import { KNOWN_RULES, type RunState } from "../types/run";

export interface NewRunModalProps {
  isOpen: boolean;
  catalog: GameCatalogEntry[];
  existingRuns: RunState[];
  canClose: boolean;
  onCreateRun: (gameId: string, name: string, rules: string[]) => void;
  onImportRunFile: (file: File) => void;
  onClose: () => void;
}

const DEFAULT_RUN_RULES = [
  "first-encounter",
  "dupes-clause",
  "level-caps",
  "nicknames",
  "set-mode",
  "no-items-in-battle",
];

function getShortGameName(name: string): string {
  const stripped = name.replace(/^Pok[eé]mon\s+/i, "").trim();
  return stripped || name;
}

function suggestRunName(
  game: GameCatalogEntry | undefined,
  existingRuns: RunState[],
): string {
  if (!game) return "New run";
  const shortName = getShortGameName(game.name);
  const existingNames = new Set(
    existingRuns.map((run) => run.name.trim().toLowerCase()),
  );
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
  onCreateRun,
  onImportRunFile,
  onClose,
}: NewRunModalProps): ReactElement | null {
  const [selectedGameId, setSelectedGameId] = useState<string>(
    () => catalog[0]?.id ?? "",
  );
  const [runName, setRunName] = useState<string>(() =>
    suggestRunName(catalog[0], existingRuns),
  );
  const [hasEditedName, setHasEditedName] = useState<boolean>(false);
  const [selectedRules, setSelectedRules] = useState<string[]>(
    () => DEFAULT_RUN_RULES,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const catalogById = useMemo(() => {
    const map = new Map<string, GameCatalogEntry>();
    for (const entry of catalog) {
      map.set(entry.id, entry);
    }
    return map;
  }, [catalog]);

  useEffect(() => {
    if (!isOpen) return;
    const defaultGame =
      catalog.find((entry) => entry.id === selectedGameId) ?? catalog[0];
    if (defaultGame) {
      setSelectedGameId(defaultGame.id);
      setRunName(suggestRunName(defaultGame, existingRuns));
    } else {
      setSelectedGameId("");
      setRunName("New run");
    }
    setHasEditedName(false);
    setSelectedRules(DEFAULT_RUN_RULES);
  }, [isOpen, catalog]);

  useEffect(() => {
    if (!isOpen || !canClose) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, canClose, onClose]);

  if (!isOpen) {
    return null;
  }

  const selectedGame = catalogById.get(selectedGameId) ?? catalog[0];
  const fallbackSuggestion = suggestRunName(selectedGame, existingRuns);

  const handleSelectGame = (entry: GameCatalogEntry): void => {
    setSelectedGameId(entry.id);
    if (!hasEditedName || runName.trim() === "") {
      setRunName(suggestRunName(entry, existingRuns));
    }
  };

  const handleToggleRule = (ruleId: string): void => {
    const isSelected = selectedRules.includes(ruleId);
    if (isSelected) {
      setSelectedRules(selectedRules.filter((id) => id !== ruleId));
      return;
    }
    const knownOrder = Object.keys(KNOWN_RULES);
    const updated = [...selectedRules, ruleId].sort((a, b) => {
      const ia = knownOrder.indexOf(a);
      const ib = knownOrder.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    setSelectedRules(updated);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!selectedGame) return;
    const finalName = runName.trim() || fallbackSuggestion;
    onCreateRun(selectedGame.id, finalName, selectedRules);
  };

  const handleImportClick = (): void => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) {
      onImportRunFile(file);
    }
    event.target.value = "";
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (canClose && event.target === event.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-run-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2
              id="new-run-modal-title"
              className="text-lg font-semibold text-slate-900"
            >
              Start a Nuzlocke run
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Choose a game to load its Pokédex, routes, and trainers into your
              workspace.
            </p>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 px-6 py-5">
          {/* Game selection cards */}
          <div>
            <span className="block text-xs font-medium text-slate-700">
              Game
            </span>
            {catalog.length === 0 ? (
              <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-500">
                No games found in the catalog.
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {catalog.map((entry) => {
                  const selected = entry.id === selectedGame?.id;
                  const baseGame = entry.extends
                    ? (catalogById.get(entry.extends)?.name ?? entry.extends)
                    : null;

                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => handleSelectGame(entry)}
                      className={`relative flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                        selected
                          ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/15"
                          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {entry.name}
                        </span>
                        {selected && (
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                            <Check className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="mt-1 text-xs text-slate-500">
                        Generation {entry.generation} · {entry.region}
                      </span>
                      {baseGame && (
                        <span className="mt-2 inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                          ROM Hack (extends {baseGame})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Run name */}
          <div>
            <label
              htmlFor="new-run-name"
              className="block text-xs font-medium text-slate-700"
            >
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
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />
          </div>

          {/* Run rules */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">Run rules</span>
              <span className="text-[11px] text-slate-400">Locked once the run starts.</span>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {Object.entries(KNOWN_RULES).map(([ruleId, meta]) => {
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
                      <span className="block text-xs font-semibold text-slate-900">
                        {meta.label}
                      </span>
                      <span className="block text-[11px] leading-snug text-slate-500">
                        {meta.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Footer: import existing run or create */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div>
              <button
                type="button"
                onClick={handleImportClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5 text-slate-500" />
                Import run JSON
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
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={!selectedGame}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Start run
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
