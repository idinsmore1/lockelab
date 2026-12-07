import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { Search, Trash2 } from "lucide-react";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import {
  findDupeEncounter,
  getLocationDisplayName,
  getLocationEncounterAreas,
  type DerivedDexIndex,
} from "../data/dex";
import { getPokemonSpriteUrls } from "../data/sprites";
import { countPartyMembers } from "../state/runStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
  type EncounterOutcome,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
} from "../types/run";

export interface EncounterModalProps {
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

const STATUS_OPTIONS: Array<{ value: PokemonStatus; label: string; activeClass?: string }> = [
  { value: "party", label: "In party" },
  { value: "box", label: "In box" },
  { value: "dead", label: "Dead", activeClass: "bg-rose-600 text-white shadow-xs" },
];

const INPUT_CLASS =
  "mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";

function comparePokemonByDex(a: PokemonEntry, b: PokemonEntry): number {
  const aDex = a.regional_dex ?? 10000 + a.species_id;
  const bDex = b.regional_dex ?? 10000 + b.species_id;
  return aDex !== bDex ? aDex - bDex : a.display_name.localeCompare(b.display_name);
}

function formatTypeList(types: string[], separator: string): string {
  return types.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(separator);
}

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
  if (display.includes(q) || slug.includes(q) || name.includes(q)) return 500;
  return pokemon.aliases.some((alias) => alias.toLowerCase().includes(q)) ? 400 : 0;
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; activeClass?: string }>;
  onChange: (value: T) => void;
}): ReactElement {
  return (
    <div>
      <span className="block text-xs font-medium text-slate-700">{label}</span>
      <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-slate-200 bg-slate-50 p-1">
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`min-h-[38px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                active
                  ? (opt.activeClass ?? "bg-indigo-600 text-white shadow-xs")
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Modal dialog for logging or editing a Nuzlocke encounter on a location or starter slot.
 */
export function EncounterModal({
  bundle,
  dexIndex,
  run,
  locationId,
  existing,
  onSave,
  onDelete,
  onClose,
}: EncounterModalProps): ReactElement {
  const isStarterSlot = isStarterLocationId(locationId);
  const location =
    locationId === STARTER_LOCATION_ID
      ? (bundle.locations[BUNDLE_STARTER_LOCATION_ID] ?? null)
      : (bundle.locations[locationId] ?? null);
  const locationName = getLocationDisplayName(bundle, run, locationId);

  const otherEncounters = useMemo(() => {
    const filtered: Record<string, EncounterRecord> = {};
    for (const [id, rec] of Object.entries(run.encounters)) {
      if (id !== locationId) filtered[id] = rec;
    }
    return filtered;
  }, [run.encounters, locationId]);

  const otherPartyCount = useMemo(() => countPartyMembers(otherEncounters), [otherEncounters]);

  const [outcome, setOutcome] = useState<EncounterOutcome>(existing?.outcome ?? "caught");
  const [pokemonSlug, setPokemonSlug] = useState<string | null>(existing?.pokemonSlug ?? null);
  const [nickname, setNickname] = useState<string>(existing?.nickname ?? "");
  const [levelInput, setLevelInput] = useState<string>(
    existing?.level !== null && existing?.level !== undefined ? String(existing.level) : "",
  );
  const [status, setStatus] = useState<PokemonStatus>(
    existing?.outcome === "caught" ? existing.status : (otherPartyCount >= 6 ? "box" : "party"),
  );
  const [deathNote, setDeathNote] = useState<string>(existing?.deathNote ?? "");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [spriteFallback, setSpriteFallback] = useState<boolean>(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  useEscapeKey(dropdownOpen, () => setDropdownOpen(false));

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (event: MouseEvent): void => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [dropdownOpen]);

  const wildChips = useMemo<WildChip[]>(() => {
    if (!location) return [];
    const bySlug = new Map<string, { minLevel: number; maxLevel: number }>();

    for (const area of getLocationEncounterAreas(location)) {
      for (const entries of Object.values(area.encounters)) {
        for (const entry of entries) {
          const current = bySlug.get(entry.pokemon_id);
          if (current) {
            current.minLevel = Math.min(current.minLevel, entry.min_level);
            current.maxLevel = Math.max(current.maxLevel, entry.max_level);
          } else {
            bySlug.set(entry.pokemon_id, { minLevel: entry.min_level, maxLevel: entry.max_level });
          }
        }
      }
    }

    return Array.from(bySlug.entries()).map(([slug, range]) => {
      const dupe = findDupeEncounter(dexIndex, otherEncounters, slug);
      const dupeLabel = dupe
        ? dupe.nickname.trim() || bundle.pokemon[dupe.pokemonSlug ?? ""]?.display_name || dupe.pokemonSlug
        : null;
      return {
        slug,
        displayName: bundle.pokemon[slug]?.display_name ?? slug,
        minLevel: range.minLevel,
        maxLevel: range.maxLevel,
        isDupe: dupe !== null,
        dupeLabel,
      };
    });
  }, [location, bundle.pokemon, dexIndex, otherEncounters]);

  const allPokemonSorted = useMemo(
    () =>
      Object.entries(bundle.pokemon)
        .filter(([, entry]) => !entry.is_mega && !entry.is_battle_only)
        .sort(([, a], [, b]) => comparePokemonByDex(a, b)),
    [bundle.pokemon],
  );

  const filteredPokemon = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return allPokemonSorted.slice(0, 40).map(([slug, entry]) => ({ slug, entry }));
    }

    const scored: Array<{ slug: string; entry: PokemonEntry; score: number }> = [];
    for (const [slug, entry] of allPokemonSorted) {
      const score = scorePokemonMatch(entry, q);
      if (score > 0) scored.push({ slug, entry, score });
    }
    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : comparePokemonByDex(a.entry, b.entry)));
    return scored.slice(0, 40).map(({ slug, entry }) => ({ slug, entry }));
  }, [allPokemonSorted, searchQuery]);

  const selectedPokemon = pokemonSlug ? bundle.pokemon[pokemonSlug] : undefined;
  const selectedDupe = pokemonSlug ? findDupeEncounter(dexIndex, otherEncounters, pokemonSlug) : null;
  const selectedSpriteUrls = selectedPokemon ? getPokemonSpriteUrls(bundle.meta, selectedPokemon) : null;

  const selectSpecies = (slug: string, minLevel?: number): void => {
    setPokemonSlug(slug);
    if (minLevel !== undefined && !levelInput.trim()) {
      setLevelInput(String(minLevel));
    }
    setSearchQuery("");
    setDropdownOpen(false);
    setHighlightedIndex(0);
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
      outcome === "caught" && levelInput.trim() !== "" ? Number.parseInt(levelInput.trim(), 10) : null;
    const validLevel =
      parsedLevel !== null && Number.isFinite(parsedLevel) && parsedLevel > 0 ? parsedLevel : null;

    onSave({
      ...(outcome === "caught" && existing
        ? {
            ...(pokemonSlug === existing.pokemonSlug
              ? {
                  ability: existing.ability,
                  moves: existing.moves,
                }
              : {}),
            nature: existing.nature,
            heldItem: existing.heldItem,
            ivs: existing.ivs,
            evs: existing.evs,
          }
        : {}),
      locationId,
      outcome,
      pokemonSlug: pokemonSlug ?? null,
      nickname: outcome === "caught" ? nickname.trim() : "",
      level: outcome === "caught" ? validLevel : null,
      status: outcome === "caught" ? status : "box",
      deathNote: outcome === "caught" && status === "dead" ? deathNote.trim() : "",
      caughtAt: existing?.caughtAt ?? new Date().toISOString(),
    });
    onClose();
  };

  const handleDelete = (): void => {
    onDelete?.(locationId);
    onClose();
  };

  const isStarterWithChips = isStarterSlot && wildChips.length > 0;

  return (
    <ModalShell
      onClose={onClose}
      closeOnEscape={!dropdownOpen}
      backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      maxWidthClass="max-w-lg"
      titleId="encounter-modal-title"
      eyebrow={existing ? "Edit encounter" : "Log encounter"}
      title={locationName}
      onSubmit={handleSubmit}
      bodyClassName="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5"
      footerClassName="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4"
      footer={
        <>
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
              className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-indigo-700 cursor-pointer"
            >
              Save encounter
            </button>
          </div>
        </>
      }
    >
      {!isStarterWithChips && (
        <SegmentedControl
          label="Outcome"
          value={outcome}
          options={OUTCOME_OPTIONS}
          onChange={(next) => {
            setOutcome(next);
            setValidationError(null);
          }}
        />
      )}

      {wildChips.length > 0 && (
        <div>
          <span className="block text-xs font-medium text-slate-700">
            {isStarterSlot
              ? "Choose your starter"
              : outcome === "caught"
                ? "Wild Pokémon here"
                : "Wild Pokémon encountered (optional)"}
          </span>
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {wildChips.map((chip) => {
              const selected = pokemonSlug === chip.slug;
              const chipPokemon = bundle.pokemon[chip.slug];
              return (
                <button
                  key={chip.slug}
                  type="button"
                  onClick={() => selectSpecies(chip.slug, chip.minLevel)}
                  className={`flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-xs font-medium transition cursor-pointer ${
                    selected
                      ? "border-indigo-600 bg-indigo-50 text-indigo-900"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  {chipPokemon && (
                    <PokemonBoxIcon
                      pokemon={chipPokemon}
                      className="h-8 w-9 -my-1 -translate-y-0.5"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{chip.displayName}</span>
                    <span className="flex items-center gap-1 text-[11px] font-normal text-slate-400">
                      <span>
                        Lv.{chip.minLevel}
                        {chip.maxLevel !== chip.minLevel ? `-${chip.maxLevel}` : ""}
                      </span>
                      {!isStarterSlot && chip.isDupe && (
                        <span
                          title={chip.dupeLabel ? `Dupe of ${chip.dupeLabel}` : "Already caught in this family"}
                          className="rounded bg-amber-100 px-1 py-px text-[10px] font-semibold text-amber-800"
                        >
                          Dupe
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!isStarterWithChips && (
        <div ref={searchContainerRef} className="relative">
          <label htmlFor="encounter-pokemon-search" className="block text-xs font-medium text-slate-700">
            {outcome === "caught" ? "Pokémon" : "Pokémon (optional)"}
          </label>

          {selectedPokemon && (
            <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {selectedSpriteUrls && (
                  <img
                    src={spriteFallback ? selectedSpriteUrls.fallback : selectedSpriteUrls.primary}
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
                  <p className="text-xs text-slate-500">{formatTypeList(selectedPokemon.types, " / ")}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {outcome !== "caught" && (
                  <button
                    type="button"
                    onClick={() => setPokemonSlug(null)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-700 hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPokemonSlug(null);
                    setDropdownOpen(true);
                  }}
                  className="text-xs font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                >
                  Change
                </button>
              </div>
            </div>
          )}

          <div className="relative mt-1.5">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              id="encounter-pokemon-search"
              type="text"
              enterKeyHint="search"
              value={searchQuery}
              onFocus={() => {
                setHighlightedIndex(0);
                setDropdownOpen(true);
              }}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setHighlightedIndex(0);
                setDropdownOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  if (!dropdownOpen) {
                    setDropdownOpen(true);
                    setHighlightedIndex(0);
                  } else if (filteredPokemon.length > 0) {
                    setHighlightedIndex((prev) => (prev + 1) % filteredPokemon.length);
                  }
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  if (!dropdownOpen) {
                    setDropdownOpen(true);
                    setHighlightedIndex(Math.max(0, filteredPokemon.length - 1));
                  } else if (filteredPokemon.length > 0) {
                    setHighlightedIndex((prev) => (prev - 1 + filteredPokemon.length) % filteredPokemon.length);
                  }
                } else if (event.key === "Enter" && dropdownOpen) {
                  event.preventDefault();
                  if (filteredPokemon.length > 0) {
                    const safeIdx = highlightedIndex >= 0 && highlightedIndex < filteredPokemon.length ? highlightedIndex : 0;
                    const match = filteredPokemon[safeIdx];
                    const matchingChip = wildChips.find((chip) => chip.slug === match.slug);
                    selectSpecies(match.slug, matchingChip?.minLevel);
                  }
                }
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
                <p className="px-3 py-2 text-xs text-slate-500">No Pokémon matching "{searchQuery}".</p>
              ) : (
                filteredPokemon.map(({ slug, entry }, idx) => {
                  const isDupe = findDupeEncounter(dexIndex, otherEncounters, slug) !== null;
                  const isSelected = slug === pokemonSlug;
                  const isHighlighted = idx === (highlightedIndex < filteredPokemon.length ? highlightedIndex : 0);
                  const matchingChip = wildChips.find((chip) => chip.slug === slug);
                  return (
                    <button
                      key={slug}
                      type="button"
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() =>
                        selectSpecies(
                          slug,
                          matchingChip?.minLevel,
                        )
                      }
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm transition ${
                        isSelected
                          ? "bg-indigo-50 font-medium text-indigo-900"
                          : isHighlighted
                            ? "bg-slate-100 text-slate-900"
                            : "text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <PokemonBoxIcon
                          pokemon={entry}
                          className="-my-1 h-7 w-8 shrink-0 -translate-y-0.5"
                        />
                        <div className="min-w-0 truncate">
                          <span>{entry.display_name}</span>
                          {entry.regional_dex !== null && (
                            <span className="ml-2 text-xs text-slate-400">
                              #{String(entry.regional_dex).padStart(3, "0")}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {isDupe && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Dupe
                          </span>
                        )}
                        <span className="text-xs text-slate-400">{formatTypeList(entry.types, "/")}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {validationError && <p className="mt-1.5 text-xs font-medium text-rose-600">{validationError}</p>}
        </div>
      )}

      {outcome === "caught" ? (
        <>
          {isStarterWithChips && validationError && (
            <p className="text-xs font-medium text-rose-600">{validationError}</p>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label htmlFor="encounter-nickname" className="block text-xs font-medium text-slate-700">
                Nickname
              </label>
              <input
                id="encounter-nickname"
                type="text"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                placeholder="Optional nickname"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="encounter-level" className="block text-xs font-medium text-slate-700">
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
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div>
            <SegmentedControl label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} />
            {status === "party" && otherPartyCount >= 6 && (
              <p className="mt-1.5 text-xs text-amber-700">
                Your party already has 6 Pokémon, so saving will move this catch to the Box.
              </p>
            )}
          </div>

          {status === "dead" && (
            <div>
              <label htmlFor="encounter-death-note" className="block text-xs font-medium text-slate-700">
                Death note
              </label>
              <textarea
                id="encounter-death-note"
                rows={2}
                value={deathNote}
                onChange={(event) => setDeathNote(event.target.value)}
                placeholder="e.g. Lost to the rival's Piplup on Route 203."
                className={INPUT_CLASS}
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
    </ModalShell>
  );
}
