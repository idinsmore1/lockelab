import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { Search, Trash2, X } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { PokemonBoxIcon } from "./PokemonSprite";
import {
  findDupeEncounter,
  getLocationDisplayName,
  getLocationEncounterAreas,
  type DerivedDexIndex,
} from "../data/dex";
import { getPokemonSpriteUrls } from "../data/sprites";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  STARTER_LOCATION_ID,
  type EncounterOutcome,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
} from "../types/run";

export interface EncounterModalProps {
  isOpen: boolean;
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  locationId: string;
  existing?: EncounterRecord;
  onSave: (record: EncounterRecord) => void;
  onDelete?: (locationId: string) => void;
  onClose: () => void;
}

interface WildChip {
  slug: string;
  displayName: string;
  minLevel: number;
  maxLevel: number;
  isDupe: boolean;
  dupeLabel: string | null;
}

const OUTCOME_OPTIONS: Array<{ value: EncounterOutcome; label: string }> = [
  { value: "caught", label: "Caught" },
  { value: "missed", label: "Missed" },
  { value: "skipped", label: "Skipped" },
];

const STATUS_OPTIONS: Array<{ value: PokemonStatus; label: string }> = [
  { value: "party", label: "In party" },
  { value: "box", label: "In box" },
  { value: "dead", label: "Dead" },
];

function scorePokemonMatch(pokemon: PokemonEntry, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const display = pokemon.display_name.toLowerCase();
  const slug = pokemon.species_slug.toLowerCase();
  const name = pokemon.name.toLowerCase();

  if (display === q || slug === q || name === q) return 1000;
  if (display.startsWith(q) || slug.startsWith(q)) return 800;

  for (const alias of pokemon.aliases) {
    const a = alias.toLowerCase();
    if (a === q) return 900;
    if (a.startsWith(q)) return 700;
  }

  if (display.includes(q) || slug.includes(q) || name.includes(q)) {
    return 500;
  }

  for (const alias of pokemon.aliases) {
    if (alias.toLowerCase().includes(q)) return 400;
  }

  return 0;
}

/**
 * Modal dialog for logging or editing a Nuzlocke encounter on a location or starter slot.
 */
export function EncounterModal({
  isOpen,
  bundle,
  dexIndex,
  run,
  locationId,
  existing,
  onSave,
  onDelete,
  onClose,
}: EncounterModalProps): ReactElement | null {
  const isStarterSlot =
    locationId === "starter" || locationId === STARTER_LOCATION_ID;
  const location =
    locationId === STARTER_LOCATION_ID
      ? (bundle.locations["starter"] ?? null)
      : (bundle.locations[locationId] ?? null);
  const locationName = getLocationDisplayName(bundle, run, locationId);

  const otherEncounters = useMemo(() => {
    const filtered: Record<string, EncounterRecord> = {};
    for (const [id, rec] of Object.entries(run.encounters)) {
      if (id !== locationId) {
        filtered[id] = rec;
      }
    }
    return filtered;
  }, [run.encounters, locationId]);

  const otherPartyCount = useMemo(() => {
    let count = 0;
    for (const rec of Object.values(otherEncounters)) {
      if (rec.outcome === "caught" && rec.status === "party") {
        count += 1;
      }
    }
    return count;
  }, [otherEncounters]);

  const [outcome, setOutcome] = useState<EncounterOutcome>("caught");
  const [pokemonSlug, setPokemonSlug] = useState<string | null>(null);
  const [nickname, setNickname] = useState<string>("");
  const [levelInput, setLevelInput] = useState<string>("");
  const [status, setStatus] = useState<PokemonStatus>("party");
  const [deathNote, setDeathNote] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [spriteFallback, setSpriteFallback] = useState<boolean>(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    setOutcome(existing?.outcome ?? "caught");
    setPokemonSlug(existing?.pokemonSlug ?? null);
    setNickname(existing?.nickname ?? "");
    setLevelInput(
      existing?.level !== null && existing?.level !== undefined
        ? String(existing.level)
        : "",
    );
    setStatus(
      existing?.status ?? (otherPartyCount >= 6 ? "box" : "party"),
    );
    setDeathNote(existing?.deathNote ?? "");
    setSearchQuery("");
    setDropdownOpen(false);
    setValidationError(null);
    setSpriteFallback(false);
  }, [isOpen, locationId, existing, otherPartyCount]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (dropdownOpen) {
          setDropdownOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, dropdownOpen, onClose]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (event: MouseEvent): void => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [dropdownOpen]);

  const wildChips = useMemo<WildChip[]>(() => {
    if (!location) return [];
    const bySlug = new Map<
      string,
      { minLevel: number; maxLevel: number }
    >();

    for (const area of getLocationEncounterAreas(location)) {
      for (const entries of Object.values(area.encounters)) {
        for (const entry of entries) {
          const current = bySlug.get(entry.pokemon_id);
          if (current) {
            current.minLevel = Math.min(current.minLevel, entry.min_level);
            current.maxLevel = Math.max(current.maxLevel, entry.max_level);
          } else {
            bySlug.set(entry.pokemon_id, {
              minLevel: entry.min_level,
              maxLevel: entry.max_level,
            });
          }
        }
      }
    }

    const chips: WildChip[] = [];
    for (const [slug, range] of bySlug.entries()) {
      const entry = bundle.pokemon[slug];
      const dupe = findDupeEncounter(dexIndex, otherEncounters, slug);
      const dupeLabel = dupe
        ? dupe.nickname.trim() ||
          bundle.pokemon[dupe.pokemonSlug ?? ""]?.display_name ||
          dupe.pokemonSlug
        : null;
      chips.push({
        slug,
        displayName: entry?.display_name ?? slug,
        minLevel: range.minLevel,
        maxLevel: range.maxLevel,
        isDupe: dupe !== null,
        dupeLabel,
      });
    }

    return chips;
  }, [location, bundle.pokemon, dexIndex, otherEncounters]);

  const allPokemonSorted = useMemo(() => {
    return Object.entries(bundle.pokemon).sort(([, a], [, b]) => {
      const aDex = a.regional_dex ?? 10000 + a.species_id;
      const bDex = b.regional_dex ?? 10000 + b.species_id;
      if (aDex !== bDex) return aDex - bDex;
      return a.display_name.localeCompare(b.display_name);
    });
  }, [bundle.pokemon]);

  const filteredPokemon = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return allPokemonSorted.slice(0, 40).map(([slug, entry]) => ({
        slug,
        entry,
      }));
    }

    const scored: Array<{ slug: string; entry: PokemonEntry; score: number }> =
      [];
    for (const [slug, entry] of allPokemonSorted) {
      const score = scorePokemonMatch(entry, q);
      if (score > 0) {
        scored.push({ slug, entry, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aDex = a.entry.regional_dex ?? 10000 + a.entry.species_id;
      const bDex = b.entry.regional_dex ?? 10000 + b.entry.species_id;
      if (aDex !== bDex) return aDex - bDex;
      return a.entry.display_name.localeCompare(b.entry.display_name);
    });

    return scored.slice(0, 40).map(({ slug, entry }) => ({ slug, entry }));
  }, [allPokemonSorted, searchQuery]);

  if (!isOpen) {
    return null;
  }

  const selectedPokemon = pokemonSlug ? bundle.pokemon[pokemonSlug] : undefined;
  const selectedDupe = pokemonSlug
    ? findDupeEncounter(dexIndex, otherEncounters, pokemonSlug)
    : null;
  const selectedSpriteUrls = selectedPokemon
    ? getPokemonSpriteUrls(bundle.meta, selectedPokemon)
    : null;

  const handleSelectWildChip = (chip: WildChip): void => {
    setPokemonSlug(chip.slug);
    setLevelInput(String(chip.minLevel));
    setSearchQuery("");
    setDropdownOpen(false);
    setValidationError(null);
    setSpriteFallback(false);
  };

  const handleSelectPokemonFromSearch = (slug: string): void => {
    setPokemonSlug(slug);
    const matchingChip = wildChips.find((chip) => chip.slug === slug);
    if (matchingChip && !levelInput.trim()) {
      setLevelInput(String(matchingChip.minLevel));
    }
    setSearchQuery("");
    setDropdownOpen(false);
    setValidationError(null);
    setSpriteFallback(false);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (outcome === "caught" && !pokemonSlug) {
      setValidationError("Select a Pokémon before saving this catch.");
      return;
    }

    const parsedLevel =
      outcome === "caught" && levelInput.trim() !== ""
        ? Number.parseInt(levelInput.trim(), 10)
        : null;
    const validLevel =
      parsedLevel !== null && Number.isFinite(parsedLevel) && parsedLevel > 0
        ? parsedLevel
        : null;

    const record: EncounterRecord = {
      ...(outcome === "caught" && existing
        ? {
            ability: existing.ability,
            nature: existing.nature,
            heldItem: existing.heldItem,
            moves: existing.moves,
            ivs: existing.ivs,
            evs: existing.evs,
          }
        : {}),
      locationId,
      outcome,
      pokemonSlug: outcome === "caught" ? pokemonSlug : null,
      nickname: outcome === "caught" ? nickname.trim() : "",
      level: outcome === "caught" ? validLevel : null,
      status: outcome === "caught" ? status : "box",
      deathNote:
        outcome === "caught" && status === "dead" ? deathNote.trim() : "",
      caughtAt: existing?.caughtAt ?? new Date().toISOString(),
    };

    onSave(record);
    onClose();
  };

  const handleDelete = (): void => {
    if (onDelete) {
      onDelete(locationId);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="encounter-modal-title"
    >
      <div className="ce-sheet-enter flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:max-h-[90dvh] sm:rounded-2xl">
        <div className="flex justify-center pt-2 pb-0.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
        </div>
        <div className="flex shrink-0 items-start justify-between border-b border-slate-100 px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              {existing ? "Edit encounter" : "Log encounter"}
            </p>
            <h2
              id="encounter-modal-title"
              className="mt-0.5 truncate text-lg font-semibold text-slate-900"
            >
              {locationName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {/* Outcome segmented control (hidden when restricted to game starters) */}
          {!(isStarterSlot && wildChips.length > 0) && (
            <div>
              <span className="block text-xs font-medium text-slate-700">
                Outcome
              </span>
              <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-slate-200 bg-slate-50 p-1">
                {OUTCOME_OPTIONS.map((opt) => {
                  const active = outcome === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setOutcome(opt.value);
                        setValidationError(null);
                      }}
                      className={`min-h-[38px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-slate-900 text-white shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {outcome === "caught" ? (
            <>
              {/* Quick-pick wild Pokémon / Starter chips */}
              {wildChips.length > 0 && (
                <div>
                  <span className="block text-xs font-medium text-slate-700">
                    {isStarterSlot ? "Choose your starter" : "Wild Pokémon here"}
                  </span>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {wildChips.map((chip) => {
                      const selected = pokemonSlug === chip.slug;
                      const chipPokemon = bundle.pokemon[chip.slug];
                      return (
                        <button
                          key={chip.slug}
                          type="button"
                          onClick={() => handleSelectWildChip(chip)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                            selected
                              ? "border-indigo-600 bg-indigo-50 text-indigo-900"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          {isStarterSlot && chipPokemon && (
                            <PokemonBoxIcon pokemon={chipPokemon} />
                          )}
                          <span>{chip.displayName}</span>
                          <span className="text-[11px] font-normal text-slate-400">
                            Lv.{chip.minLevel}
                            {chip.maxLevel !== chip.minLevel
                              ? `-${chip.maxLevel}`
                              : ""}
                          </span>
                          {!isStarterSlot && chip.isDupe && (
                            <span
                              title={
                                chip.dupeLabel
                                  ? `Dupe of ${chip.dupeLabel}`
                                  : "Already caught in this family"
                              }
                              className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                            >
                              Dupe
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Searchable Pokémon picker (hidden for game-defined starter slot) */}
              {!(isStarterSlot && wildChips.length > 0) && (
              <div ref={searchContainerRef} className="relative">
                <label
                  htmlFor="encounter-pokemon-search"
                  className="block text-xs font-medium text-slate-700"
                >
                  Pokémon
                </label>

                {selectedPokemon && (
                  <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {selectedSpriteUrls && (
                        <img
                          src={
                            spriteFallback
                              ? selectedSpriteUrls.fallback
                              : selectedSpriteUrls.primary
                          }
                          alt={selectedPokemon.display_name}
                          onError={() => {
                            if (!spriteFallback) setSpriteFallback(true);
                          }}
                          className="sprite-pixelated h-8 w-8 shrink-0 object-contain"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {selectedPokemon.display_name}
                          </span>
                          {selectedDupe && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Dupe
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {selectedPokemon.types
                            .map(
                              (t) => t.charAt(0).toUpperCase() + t.slice(1),
                            )
                            .join(" / ")}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPokemonSlug(null);
                        setDropdownOpen(true);
                      }}
                      className="text-xs font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
                    >
                      Change
                    </button>
                  </div>
                )}

                <div className="relative mt-1.5">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="encounter-pokemon-search"
                    type="text"
                    enterKeyHint="search"
                    value={searchQuery}
                    onFocus={() => setDropdownOpen(true)}
                    onChange={(event) => {
                      setSearchQuery(event.target.value);
                      setDropdownOpen(true);
                    }}
                    placeholder={
                      selectedPokemon
                        ? "Search to switch Pokémon..."
                        : "Search any Pokémon (e.g. Chimchar, Eevee, Rotom)..."
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-8 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>

                {dropdownOpen && (
                  <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                    {filteredPokemon.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-slate-500">
                        No Pokémon matching "{searchQuery}".
                      </p>
                    ) : (
                      filteredPokemon.map(({ slug, entry }) => {
                        const isDupe =
                          findDupeEncounter(dexIndex, otherEncounters, slug) !==
                          null;
                        const isSelected = slug === pokemonSlug;
                        return (
                          <button
                            key={slug}
                            type="button"
                            onClick={() => handleSelectPokemonFromSearch(slug)}
                            className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm transition ${
                              isSelected
                                ? "bg-indigo-50 font-medium text-indigo-900"
                                : "text-slate-800 hover:bg-slate-50"
                            }`}
                          >
                            <div className="min-w-0 truncate">
                              <span>{entry.display_name}</span>
                              {entry.regional_dex !== null && (
                                <span className="ml-2 text-xs text-slate-400">
                                  #{String(entry.regional_dex).padStart(3, "0")}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {isDupe && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Dupe
                                </span>
                              )}
                              <span className="text-xs text-slate-400">
                                {entry.types
                                  .map(
                                    (t) =>
                                      t.charAt(0).toUpperCase() + t.slice(1),
                                  )
                                  .join("/")}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {validationError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {validationError}
                  </p>
                )}
              </div>
              )}

              {isStarterSlot && wildChips.length > 0 && validationError && (
                <p className="text-xs font-medium text-rose-600">
                  {validationError}
                </p>
              )}

              {/* Nickname and Level */}
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label
                    htmlFor="encounter-nickname"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Nickname
                  </label>
                  <input
                    id="encounter-nickname"
                    type="text"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder="Optional nickname"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="encounter-level"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Level
                  </label>
                  <input
                    id="encounter-level"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    value={levelInput}
                    onChange={(event) => setLevelInput(event.target.value)}
                    placeholder="Lv."
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              </div>

              {/* Status segmented control */}
              <div>
                <span className="block text-xs font-medium text-slate-700">
                  Status
                </span>
                <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-slate-200 bg-slate-50 p-1">
                  {STATUS_OPTIONS.map((opt) => {
                    const active = status === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setStatus(opt.value)}
                        className={`min-h-[38px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                          active
                            ? opt.value === "dead"
                              ? "bg-rose-600 text-white shadow-xs"
                              : "bg-slate-900 text-white shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                {status === "party" && otherPartyCount >= 6 && (
                  <p className="mt-1.5 text-xs text-amber-700">
                    Your party already has 6 Pokémon, so saving will move this
                    catch to the Box.
                  </p>
                )}
              </div>

              {/* Death note when Dead */}
              {status === "dead" && (
                <div>
                  <label
                    htmlFor="encounter-death-note"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Death note
                  </label>
                  <textarea
                    id="encounter-death-note"
                    rows={2}
                    value={deathNote}
                    onChange={(event) => setDeathNote(event.target.value)}
                    placeholder="e.g. Lost to the rival's Piplup on Route 203."
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                  />
                </div>
              )}
            </>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              {outcome === "missed"
                ? "This encounter will be marked as missed (fled or fainted before capture)."
                : "This encounter will be marked as skipped."}
            </p>
          )}
          </div>

          {/* Sticky action footer */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
            <div>
              {existing && onDelete && (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] sm:min-h-0 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 cursor-pointer"
              >
                Save encounter
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
