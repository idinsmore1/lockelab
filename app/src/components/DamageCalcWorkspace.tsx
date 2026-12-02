import {
  useEffect,
  useMemo,
  useState,
  type ReactElement,
} from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Search,
  Shield,
  Sparkles,
  Swords,
  X,
  Zap,
} from "lucide-react";
import { BeatenToggleButton } from "./BeatenToggleButton";
import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  buildCalcStateFromTrainerPokemon,
  calculateMatchup,
  DEFAULT_FIELD_STATE,
  ZERO_BOOSTS,
  type CalcBoosts,
  type CalcFieldState,
  type CalcPokemonState,
  type CalcStatus,
  type CalcWeather,
  type MoveCalcResult,
} from "../data/calc";
import {
  formatTrainerDisplayName,
  getNextBoss,
  getTrainerRouteQueue,
  type DerivedDexIndex,
} from "../data/dex";
import {
  getTotalEvs,
  MAX_IV_SPREAD,
  normalizeNatureStatKey,
  STAT_KEYS,
  ZERO_SPREAD,
  type StatKey,
} from "../data/stats";
import type {
  GameBundle,
  MoveEntry,
  NatureEntry,
  PokemonEntry,
  StatSpread,
  TrainerEntry,
} from "../types/bundle";
import type { EncounterRecord, RunState, TabKind } from "../types/run";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { TypeBadge } from "./TypeBadge";

export interface CalcTrainerQueue {
  title: string;
  trainerIds: string[];
}

export interface DamageCalcWorkspaceProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  /** Optional initial opponent trainer ID (defaults to next unbeaten boss if omitted) */
  initialTrainerId?: string | null;
  /** Optional initial party index on the opponent trainer */
  initialPartyIndex?: number;
  /** If true, hides the trainer switcher and locks opponent to initialTrainerId (great for inline TrainerView!) */
  lockTrainer?: boolean;
  /** Visual density: "full" (default) or "compact" (for bottom split-pane / inline embed) */
  layout?: "full" | "compact";
  /** Optional callback to open an entity tab (e.g. clicking a Pokemon or Move name) */
  onOpenTab?: (kind: TabKind, slug: string, label: string) => void;
  /** Optional ordered trainer queue (e.g. from a Route/Location) for flipping trainers one by one */
  trainerQueue?: CalcTrainerQueue | null;
  /** Callback to activate a trainer queue (e.g. Elite Four & Champion gauntlet) */
  onActivateTrainerQueue?: (queue: CalcTrainerQueue) => void;
  /** Callback to clear the active route trainer queue */
  onClearTrainerQueue?: () => void;
  /** Optional callback to mark/unmark the active trainer as beaten */
  onToggleTrainerBeaten?: (trainerId: string, beaten: boolean) => void;
}

type BoostKey = keyof CalcBoosts;

const BOOST_FIELDS: ReadonlyArray<{ key: BoostKey; label: string }> = [
  { key: "attack", label: "Atk" },
  { key: "defense", label: "Def" },
  { key: "sp_atk", label: "SpA" },
  { key: "sp_def", label: "SpD" },
  { key: "speed", label: "Spe" },
];

const BOOST_VALUES: ReadonlyArray<number> = [
  6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6,
];

const STAT_SHORT_LABELS: Record<StatKey, string> = {
  hp: "HP",
  attack: "Atk",
  defense: "Def",
  sp_atk: "SpA",
  sp_def: "SpD",
  speed: "Spe",
};

const STATUS_OPTIONS: ReadonlyArray<{ value: CalcStatus; label: string }> = [
  { value: "", label: "Healthy" },
  { value: "brn", label: "Burned" },
  { value: "par", label: "Paralyzed" },
  { value: "psn", label: "Poisoned" },
  { value: "tox", label: "Toxic" },
  { value: "slp", label: "Asleep" },
];

const WEATHER_OPTIONS: ReadonlyArray<{ value: CalcWeather; label: string }> = [
  { value: "", label: "None" },
  { value: "Sun", label: "Sun" },
  { value: "Rain", label: "Rain" },
  { value: "Sand", label: "Sand" },
  { value: "Hail", label: "Hail" },
];

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function formatSlugFallback(slug: string): string {
  return slug
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatNatureLabel(nature: NatureEntry): string {
  const inc = normalizeNatureStatKey(nature.increased_stat);
  const dec = normalizeNatureStatKey(nature.decreased_stat);
  if (inc && dec && inc !== dec) {
    return `${nature.name} (+${STAT_SHORT_LABELS[inc]} / -${STAT_SHORT_LABELS[dec]})`;
  }
  return `${nature.name} (Neutral)`;
}

function getLearnsetMoveSlugs(
  pokemon: PokemonEntry | undefined,
  movesRecord: Record<string, MoveEntry>,
): string[] {
  if (!pokemon) {
    return [];
  }
  const seen = new Set<string>();
  const ordered: string[] = [];

  const collect = (slug: string): void => {
    if (!seen.has(slug) && Object.prototype.hasOwnProperty.call(movesRecord, slug)) {
      seen.add(slug);
      ordered.push(slug);
    }
  };

  for (const entry of pokemon.learnset.level_up) {
    collect(entry.move);
  }
  for (const slug of pokemon.learnset.machine) {
    collect(slug);
  }
  for (const slug of pokemon.learnset.tutor) {
    collect(slug);
  }
  for (const slug of pokemon.learnset.egg) {
    collect(slug);
  }

  return ordered.sort((a, b) =>
    movesRecord[a].name.localeCompare(movesRecord[b].name),
  );
}

function getKoBadgeClasses(koText: string, side: "player" | "opponent"): string {
  const isFastKo = /OHKO|2HKO/i.test(koText);
  if (isFastKo) {
    return side === "player"
      ? "border-emerald-200 bg-emerald-100 text-emerald-800"
      : "border-rose-200 bg-rose-100 text-rose-800";
  }
  return "border-slate-200 bg-slate-100 text-slate-600";
}

function getFallbackPokemonSlug(bundle: GameBundle): string {
  const sorted = Object.entries(bundle.pokemon).sort(
    ([, a], [, b]) => a.id - b.id || a.display_name.localeCompare(b.display_name),
  );
  return sorted[0]?.[0] ?? "";
}

function getAliveCaughtEncounters(
  bundle: GameBundle,
  run: RunState,
): EncounterRecord[] {
  return Object.values(run.encounters)
    .filter(
      (record) =>
        record.outcome === "caught" &&
        record.status !== "dead" &&
        Boolean(record.pokemonSlug) &&
        Boolean(record.pokemonSlug && bundle.pokemon[record.pokemonSlug]),
    )
    .sort((a, b) => {
      const aRank = a.status === "party" ? 0 : 1;
      const bRank = b.status === "party" ? 0 : 1;
      if (aRank !== bRank) {
        return aRank - bRank;
      }
      return a.caughtAt.localeCompare(b.caughtAt);
    });
}

function getInitialPlayerSelection(
  bundle: GameBundle,
  run: RunState,
): { state: CalcPokemonState; locationId: string | null } {
  const aliveCaught = getAliveCaughtEncounters(bundle, run);
  if (aliveCaught.length > 0) {
    const first = aliveCaught[0];
    return {
      state: buildCalcStateFromEncounter(bundle, first),
      locationId: first.locationId,
    };
  }
  const fallbackSlug = getFallbackPokemonSlug(bundle);
  return {
    state: buildCalcStateFromPokemon(bundle, fallbackSlug, 50),
    locationId: null,
  };
}

function resolveTrainerSelection(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  initialTrainerId: string | null | undefined,
  initialPartyIndex: number | undefined,
): {
  trainerId: string | null;
  partyIndex: number;
  state: CalcPokemonState;
} {
  const nextBoss = getNextBoss(dexIndex, run.beatenTrainers);
  const firstTrainerId = Object.keys(bundle.trainers)[0] ?? null;
  const trainerId =
    initialTrainerId && bundle.trainers[initialTrainerId]
      ? initialTrainerId
      : (nextBoss?.id ?? firstTrainerId);

  const trainer = trainerId ? bundle.trainers[trainerId] : undefined;
  if (trainer && trainer.party.length > 0) {
    const clampedIdx = clampInt(
      initialPartyIndex ?? 0,
      0,
      trainer.party.length - 1,
    );
    return {
      trainerId,
      partyIndex: clampedIdx,
      state: buildCalcStateFromTrainerPokemon(bundle, trainer.party[clampedIdx]),
    };
  }

  return {
    trainerId,
    partyIndex: 0,
    state: buildCalcStateFromPokemon(bundle, getFallbackPokemonSlug(bundle), 50),
  };
}

interface SharedOptionsCatalog {
  sortedPokemon: Array<{ slug: string; entry: PokemonEntry }>;
  sortedMoves: Array<{ slug: string; entry: MoveEntry }>;
  sortedAbilities: Array<{ slug: string; name: string }>;
  sortedNatures: Array<{ slug: string; label: string }>;
  sortedItems: Array<{ slug: string; name: string }>;
  sortedAllTrainers: Array<{ id: string; trainer: TrainerEntry }>;
}

interface PokemonEditorCardProps {
  side: "player" | "opponent";
  bundle: GameBundle;
  state: CalcPokemonState;
  catalog: SharedOptionsCatalog;
  compact: boolean;
  onChange: (next: CalcPokemonState) => void;
  onOpenTab?: (kind: TabKind, slug: string, label: string) => void;
  topSlot?: ReactElement;
}

function PokemonEditorCard({
  side,
  bundle,
  state,
  catalog,
  compact,
  onChange,
  onOpenTab,
  topSlot,
}: PokemonEditorCardProps): ReactElement {
  const pokemon = bundle.pokemon[state.pokemonSlug];
  const learnsetSlugs = useMemo(
    () => getLearnsetMoveSlugs(pokemon, bundle.moves),
    [pokemon, bundle.moves],
  );
  const learnsetSet = useMemo(() => new Set(learnsetSlugs), [learnsetSlugs]);
  const nonLearnsetMoves = useMemo(
    () => catalog.sortedMoves.filter(({ slug }) => !learnsetSet.has(slug)),
    [catalog.sortedMoves, learnsetSet],
  );

  const speciesAbilities = useMemo(
    () =>
      (pokemon?.abilities ?? []).map((slug) => ({
        slug,
        name: bundle.abilities[slug]?.name ?? formatSlugFallback(slug),
      })),
    [pokemon, bundle.abilities],
  );
  const speciesAbilitySet = useMemo(
    () => new Set(speciesAbilities.map((item) => item.slug)),
    [speciesAbilities],
  );
  const otherAbilities = useMemo(
    () => catalog.sortedAbilities.filter((item) => !speciesAbilitySet.has(item.slug)),
    [catalog.sortedAbilities, speciesAbilitySet],
  );

  const totalEvs = getTotalEvs(state.evs);
  const paddingClass = compact ? "p-3 space-y-2.5" : "p-4 space-y-3";
  const accentBorder =
    side === "player" ? "border-indigo-200/80" : "border-rose-200/80";
  const badgeClasses =
    side === "player"
      ? "bg-indigo-50 text-indigo-700 border-indigo-200"
      : "bg-rose-50 text-rose-700 border-rose-200";

  const moveSlots: [string, string, string, string] = [
    state.moves[0] ?? "",
    state.moves[1] ?? "",
    state.moves[2] ?? "",
    state.moves[3] ?? "",
  ];

  const handleMoveSlotChange = (slotIdx: number, moveSlug: string): void => {
    const nextMoves = [...moveSlots];
    nextMoves[slotIdx] = moveSlug;
    onChange({ ...state, moves: nextMoves });
  };

  const handleBoostChange = (key: BoostKey, value: number): void => {
    onChange({
      ...state,
      boosts: {
        ...state.boosts,
        [key]: clampInt(value, -6, 6),
      },
    });
  };

  const handleSpreadChange = (
    field: "ivs" | "evs",
    stat: StatKey,
    raw: string,
  ): void => {
    const parsed = Number.parseInt(raw, 10);
    const max = field === "ivs" ? 31 : 252;
    const clamped = Number.isNaN(parsed) ? 0 : clampInt(parsed, 0, max);
    onChange({
      ...state,
      [field]: {
        ...state[field],
        [stat]: clamped,
      },
    });
  };

  const setPresetSpread = (field: "ivs" | "evs", spread: StatSpread): void => {
    onChange({
      ...state,
      [field]: { ...spread },
    });
  };

  return (
    <section
      className={`rounded-xl border bg-white shadow-xs ${accentBorder} ${paddingClass}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${badgeClasses}`}
        >
          {side === "player" ? (
            <Shield className="h-3 w-3" />
          ) : (
            <Swords className="h-3 w-3" />
          )}
          {side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
        </span>
        {state.label && (
          <span className="truncate text-xs font-medium text-slate-500">
            {state.label}
          </span>
        )}
      </div>

      {topSlot}

      {/* Header: Sprite, Species, Types, Level, Status, HP % */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5">
        {pokemon ? (
          <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={48} />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">
            ?
          </div>
        )}

        <div className="min-w-[140px] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {pokemon && onOpenTab ? (
              <button
                type="button"
                onClick={() =>
                  onOpenTab("pokemon", state.pokemonSlug, pokemon.display_name)
                }
                className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-slate-900 transition hover:text-indigo-600"
              >
                <span>{pokemon.display_name}</span>
                <ExternalLink className="h-3 w-3 text-slate-400" />
              </button>
            ) : (
              <span className="text-sm font-semibold text-slate-900">
                {pokemon?.display_name ??
                  (formatSlugFallback(state.pokemonSlug) || "Unknown")}
              </span>
            )}

            <div className="flex items-center gap-1">
              {(pokemon?.types ?? []).map((typeSlug) => (
                <TypeBadge
                  key={typeSlug}
                  type={typeSlug}
                  size="xs"
                  onClick={
                    onOpenTab
                      ? () =>
                          onOpenTab(
                            "type",
                            typeSlug,
                            bundle.types[typeSlug]?.name ??
                              formatSlugFallback(typeSlug),
                          )
                      : undefined
                  }
                />
              ))}
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="font-medium">Lv.</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                aria-label={`${side} level`}
                value={state.level}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  onChange({
                    ...state,
                    level: Number.isNaN(parsed) ? 1 : clampInt(parsed, 1, 100),
                  });
                }}
                className="w-16 sm:w-14 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </label>

            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="font-medium">Status</span>
              <select
                aria-label={`${side} status`}
                value={state.status}
                onChange={(e) =>
                  onChange({ ...state, status: e.target.value as CalcStatus })
                }
                className="rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value || "healthy"} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="font-medium">HP%</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                aria-label={`${side} HP percent`}
                value={state.curHpPercent}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  onChange({
                    ...state,
                    curHpPercent: Number.isNaN(parsed)
                      ? 100
                      : clampInt(parsed, 1, 100),
                  });
                }}
                className="w-16 sm:w-14 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Ability, Nature, Held Item */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block text-xs">
          <span className="mb-0.5 block font-medium text-slate-600">Ability</span>
          <select
            aria-label={`${side} ability`}
            value={state.ability ?? ""}
            onChange={(e) =>
              onChange({ ...state, ability: e.target.value || null })
            }
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">(None)</option>
            {speciesAbilities.length > 0 && (
              <optgroup label="Species Abilities">
                {speciesAbilities.map((ab) => (
                  <option key={`sp:${ab.slug}`} value={ab.slug}>
                    {ab.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="All Abilities">
              {otherAbilities.map((ab) => (
                <option key={`all:${ab.slug}`} value={ab.slug}>
                  {ab.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <label className="block text-xs">
          <span className="mb-0.5 block font-medium text-slate-600">Nature</span>
          <select
            aria-label={`${side} nature`}
            value={state.nature ?? "hardy"}
            onChange={(e) =>
              onChange({ ...state, nature: e.target.value || null })
            }
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            {catalog.sortedNatures.map((nat) => (
              <option key={nat.slug} value={nat.slug}>
                {nat.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          <span className="mb-0.5 block font-medium text-slate-600">Held Item</span>
          <select
            aria-label={`${side} held item`}
            value={state.heldItem ?? ""}
            onChange={(e) =>
              onChange({ ...state, heldItem: e.target.value || null })
            }
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">(None)</option>
            {catalog.sortedItems.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Stat Boosts Row */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">Stat Stages</span>
          {(state.boosts.attack !== 0 ||
            state.boosts.defense !== 0 ||
            state.boosts.sp_atk !== 0 ||
            state.boosts.sp_def !== 0 ||
            state.boosts.speed !== 0) && (
            <button
              type="button"
              onClick={() => onChange({ ...state, boosts: { ...ZERO_BOOSTS } })}
              className="cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
            >
              Reset stages
            </button>
          )}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {BOOST_FIELDS.map(({ key, label }) => {
            const val = state.boosts[key];
            const highlightClass =
              val > 0
                ? "border-indigo-300 bg-indigo-50 text-indigo-800 font-semibold"
                : val < 0
                  ? "border-rose-300 bg-rose-50 text-rose-800 font-semibold"
                  : "border-slate-300 bg-white text-slate-700";

            return (
              <label key={key} className="block text-center">
                <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                  {label}
                </span>
                <select
                  aria-label={`${side} ${label} boost`}
                  value={val}
                  onChange={(e) =>
                    handleBoostChange(key, Number.parseInt(e.target.value, 10))
                  }
                  className={`w-full rounded-md border px-1 py-1.5 sm:py-1 text-center text-base sm:text-xs focus:border-indigo-500 focus:outline-none ${highlightClass}`}
                >
                  {BOOST_VALUES.map((n) => (
                    <option key={n} value={n}>
                      {n > 0 ? `+${n}` : `${n}`}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      </div>

      {/* 4 Move Slots (2x2) */}
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-600">Moves</span>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {moveSlots.map((slotSlug, slotIdx) => {
            const moveEntry = slotSlug ? bundle.moves[slotSlug] : undefined;
            return (
              <div key={slotIdx} className="flex items-center gap-1">
                <select
                  aria-label={`${side} move ${slotIdx + 1}`}
                  value={slotSlug}
                  onChange={(e) => handleMoveSlotChange(slotIdx, e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">— Move {slotIdx + 1} —</option>
                  {learnsetSlugs.length > 0 && (
                    <optgroup label="Learnset">
                      {learnsetSlugs.map((slug) => {
                        const mv = bundle.moves[slug];
                        return (
                          <option key={`ls:${slug}`} value={slug}>
                            {mv.name} ({mv.type}
                            {mv.power ? ` · ${mv.power}` : ""})
                          </option>
                        );
                      })}
                    </optgroup>
                  )}
                  <optgroup label="All Moves">
                    {nonLearnsetMoves.map(({ slug, entry }) => (
                      <option key={`all:${slug}`} value={slug}>
                        {entry.name} ({entry.type}
                        {entry.power ? ` · ${entry.power}` : ""})
                      </option>
                    ))}
                  </optgroup>
                </select>
                {onOpenTab && moveEntry && (
                  <button
                    type="button"
                    title={`Open ${moveEntry.name} tab`}
                    onClick={() => onOpenTab("move", slotSlug, moveEntry.name)}
                    className="shrink-0 cursor-pointer rounded-md border border-slate-200 p-1 text-slate-400 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Collapsible IVs & EVs Disclosure */}
      <details className="group rounded-lg border border-slate-200 bg-slate-50/70">
        <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-medium text-slate-700 select-none hover:text-slate-900">
          <span className="inline-flex items-center gap-1.5">
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" />
            IVs &amp; EVs
          </span>
          <span className="text-[11px] text-slate-500">
            EVs: {totalEvs}/510
          </span>
        </summary>
        <div className="space-y-2 border-t border-slate-200 px-2.5 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] text-slate-500">
              IVs (0–31) / EVs (0–252)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPresetSpread("ivs", MAX_IV_SPREAD)}
                className="cursor-pointer rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
              >
                31 IVs
              </button>
              <button
                type="button"
                onClick={() => setPresetSpread("ivs", ZERO_SPREAD)}
                className="cursor-pointer rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
              >
                0 IVs
              </button>
              <button
                type="button"
                onClick={() => setPresetSpread("evs", ZERO_SPREAD)}
                className="cursor-pointer rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
              >
                0 EVs
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-1.5">
            {STAT_KEYS.map((stat) => (
              <div key={stat} className="space-y-1 text-center">
                <span className="block text-[10px] font-semibold text-slate-500">
                  {STAT_SHORT_LABELS[stat]}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={31}
                  aria-label={`${side} ${STAT_SHORT_LABELS[stat]} IV`}
                  placeholder="IV"
                  value={state.ivs[stat]}
                  onChange={(e) => handleSpreadChange("ivs", stat, e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-1 py-1 sm:py-0.5 text-center text-base sm:text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={252}
                  aria-label={`${side} ${STAT_SHORT_LABELS[stat]} EV`}
                  placeholder="EV"
                  value={state.evs[stat]}
                  onChange={(e) => handleSpreadChange("evs", stat, e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-1 py-1 sm:py-0.5 text-center text-base sm:text-[11px] text-slate-600 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>
      </details>
    </section>
  );
}

/**
 * Interactive bidirectional Kingler-style Damage Calculator workspace backed by `@smogon/calc`.
 */
export function DamageCalcWorkspace({
  bundle,
  dexIndex,
  run,
  initialTrainerId,
  initialPartyIndex,
  lockTrainer = false,
  layout = "full",
  onOpenTab,
  trainerQueue = null,
  onActivateTrainerQueue,
  onClearTrainerQueue,
  onToggleTrainerBeaten,
}: DamageCalcWorkspaceProps): ReactElement {
  const compact = layout === "compact";

  const catalog = useMemo<SharedOptionsCatalog>(() => {
    const sortedPokemon = Object.entries(bundle.pokemon)
      .map(([slug, entry]) => ({ slug, entry }))
      .sort(
        (a, b) =>
          a.entry.id - b.entry.id ||
          a.entry.display_name.localeCompare(b.entry.display_name),
      );

    const sortedMoves = Object.entries(bundle.moves)
      .map(([slug, entry]) => ({ slug, entry }))
      .sort((a, b) => a.entry.name.localeCompare(b.entry.name));

    const sortedAbilities = Object.entries(bundle.abilities)
      .map(([slug, entry]) => ({ slug, name: entry.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const sortedNatures = Object.entries(bundle.natures)
      .map(([slug, entry]) => ({ slug, label: formatNatureLabel(entry) }))
      .sort((a, b) => a.label.localeCompare(b.label));

    const sortedItems = Object.entries(bundle.items)
      .map(([slug, entry]) => ({ slug, name: entry.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const sortedAllTrainers = Object.entries(bundle.trainers)
      .map(([id, trainer]) => ({ id, trainer }))
      .sort((a, b) => a.trainer.name.localeCompare(b.trainer.name));

    return {
      sortedPokemon,
      sortedMoves,
      sortedAbilities,
      sortedNatures,
      sortedItems,
      sortedAllTrainers,
    };
  }, [bundle]);

  const aliveCaught = useMemo(
    () => getAliveCaughtEncounters(bundle, run),
    [bundle, run],
  );

  const initialPlayer = useMemo(
    () => getInitialPlayerSelection(bundle, run),
    // Initialize lazily from bundle/run; reset explicitly on run/game change below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [playerState, setPlayerState] = useState<CalcPokemonState>(
    initialPlayer.state,
  );
  const [selectedEncounterLocId, setSelectedEncounterLocId] = useState<
    string | null
  >(initialPlayer.locationId);

  const initialOpp = useMemo(
    () =>
      resolveTrainerSelection(
        bundle,
        dexIndex,
        run,
        initialTrainerId,
        initialPartyIndex,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [selectedTrainerId, setSelectedTrainerId] = useState<string | null>(
    initialOpp.trainerId,
  );
  const [selectedPartyIndex, setSelectedPartyIndex] = useState<number>(
    initialOpp.partyIndex,
  );
  const [opponentState, setOpponentState] = useState<CalcPokemonState>(
    initialOpp.state,
  );
  const [trainerSearch, setTrainerSearch] = useState<string>("");

  const [fieldState, setFieldState] = useState<CalcFieldState>(() => {
    const initialTrainer = initialOpp.trainerId
      ? bundle.trainers[initialOpp.trainerId]
      : undefined;
    return {
      ...DEFAULT_FIELD_STATE,
      gameType:
        initialTrainer?.battle_format === "doubles" ? "Doubles" : "Singles",
      playerSide: { ...DEFAULT_FIELD_STATE.playerSide },
      opponentSide: { ...DEFAULT_FIELD_STATE.opponentSide },
    };
  });

  const [selectedMoveKey, setSelectedMoveKey] = useState<{
    side: "player" | "opponent";
    index: number;
  } | null>(null);
  const [mobileActiveSide, setMobileActiveSide] = useState<"player" | "opponent">("player");
  const [mobileFieldOpen, setMobileFieldOpen] = useState<boolean>(false);

  // Sync player state when switching runs or games.
  useEffect(() => {
    const nextPlayer = getInitialPlayerSelection(bundle, run);
    setPlayerState(nextPlayer.state);
    setSelectedEncounterLocId(nextPlayer.locationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.meta.id, run.id]);

  // Sync opponent trainer & party slot when initialTrainerId / initialPartyIndex / game / run changes.
  useEffect(() => {
    const nextOpp = resolveTrainerSelection(
      bundle,
      dexIndex,
      run,
      initialTrainerId,
      initialPartyIndex,
    );
    setSelectedTrainerId(nextOpp.trainerId);
    setSelectedPartyIndex(nextOpp.partyIndex);
    setOpponentState(nextOpp.state);
    setSelectedMoveKey(null);

    const trainer = nextOpp.trainerId
      ? bundle.trainers[nextOpp.trainerId]
      : undefined;
    if (trainer) {
      setFieldState((prev) => ({
        ...prev,
        gameType: trainer.battle_format === "doubles" ? "Doubles" : "Singles",
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.meta.id, run.id, initialTrainerId, initialPartyIndex]);

  const effectiveTrainerId =
    lockTrainer && initialTrainerId && bundle.trainers[initialTrainerId]
      ? initialTrainerId
      : selectedTrainerId;

  const activeTrainer = effectiveTrainerId
    ? bundle.trainers[effectiveTrainerId]
    : undefined;

  const validQueueIds = useMemo(
    () =>
      (trainerQueue?.trainerIds ?? []).filter((id) =>
        Boolean(bundle.trainers[id]),
      ),
    [trainerQueue, bundle.trainers],
  );
  const isQueueActive =
    !lockTrainer && Boolean(trainerQueue) && validQueueIds.length > 0;
  const activeQueueIndex =
    isQueueActive && effectiveTrainerId
      ? validQueueIds.indexOf(effectiveTrainerId)
      : -1;
  const displayQueueIndex = activeQueueIndex >= 0 ? activeQueueIndex : 0;
  const hasPrevTrainer = activeQueueIndex > 0;
  const hasNextTrainer =
    activeQueueIndex >= 0
      ? activeQueueIndex < validQueueIds.length - 1
      : validQueueIds.length > 0;
  const activeTrainerBeaten = effectiveTrainerId
    ? Boolean(run.beatenTrainers[effectiveTrainerId]?.beaten)
    : false;

  const matchup = useMemo(
    () => calculateMatchup(bundle, playerState, opponentState, fieldState),
    [bundle, playerState, opponentState, fieldState],
  );

  // Resolve the currently highlighted move for the Formula & 16 Rolls Bar.
  const activeMoveSelection = useMemo<{
    side: "player" | "opponent";
    index: number;
    result: MoveCalcResult;
  } | null>(() => {
    if (selectedMoveKey) {
      const list =
        selectedMoveKey.side === "player"
          ? matchup.playerMoves
          : matchup.opponentMoves;
      const found = list[selectedMoveKey.index];
      if (found) {
        return {
          side: selectedMoveKey.side,
          index: selectedMoveKey.index,
          result: found,
        };
      }
    }

    if (matchup.playerMoves.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < matchup.playerMoves.length; i += 1) {
        if (
          matchup.playerMoves[i].maxPercent >
          matchup.playerMoves[bestIdx].maxPercent
        ) {
          bestIdx = i;
        }
      }
      return {
        side: "player",
        index: bestIdx,
        result: matchup.playerMoves[bestIdx],
      };
    }

    if (matchup.opponentMoves.length > 0) {
      return {
        side: "opponent",
        index: 0,
        result: matchup.opponentMoves[0],
      };
    }

    return null;
  }, [selectedMoveKey, matchup]);

  const filteredBosses = useMemo(() => {
    const q = trainerSearch.trim().toLowerCase();
    if (!q) {
      return dexIndex.bosses;
    }
    return dexIndex.bosses.filter(({ id, trainer }) => {
      const locName = trainer.location_id
        ? (bundle.locations[trainer.location_id]?.name ?? "")
        : "";
      const displayName = formatTrainerDisplayName(trainer).toLowerCase();
      return (
        displayName.includes(q) ||
        trainer.name.toLowerCase().includes(q) ||
        trainer.trainer_class.toLowerCase().includes(q) ||
        locName.toLowerCase().includes(q) ||
        id.toLowerCase().includes(q)
      );
    });
  }, [dexIndex.bosses, trainerSearch, bundle.locations]);

  const filteredAllTrainers = useMemo(() => {
    const q = trainerSearch.trim().toLowerCase();
    if (!q) {
      return catalog.sortedAllTrainers;
    }
    return catalog.sortedAllTrainers.filter(({ id, trainer }) => {
      const locName = trainer.location_id
        ? (bundle.locations[trainer.location_id]?.name ?? "")
        : "";
      const displayName = formatTrainerDisplayName(trainer).toLowerCase();
      return (
        displayName.includes(q) ||
        trainer.name.toLowerCase().includes(q) ||
        trainer.trainer_class.toLowerCase().includes(q) ||
        locName.toLowerCase().includes(q) ||
        id.toLowerCase().includes(q)
      );
    });
  }, [catalog.sortedAllTrainers, trainerSearch, bundle.locations]);

  const trainerSearchResults = useMemo(() => {
    if (!trainerSearch.trim()) {
      return [];
    }
    const seen = new Set<string>();
    const combined: Array<{ id: string; trainer: TrainerEntry }> = [];
    for (const item of filteredBosses) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    for (const item of filteredAllTrainers) {
      if (combined.length >= 12) {
        break;
      }
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    return combined.slice(0, 12);
  }, [filteredAllTrainers, filteredBosses, trainerSearch]);

  const isActiveTrainerInFiltered = useMemo(() => {
    if (!effectiveTrainerId || !trainerSearch.trim()) {
      return true;
    }
    return (
      filteredBosses.some(({ id }) => id === effectiveTrainerId) ||
      filteredAllTrainers.some(({ id }) => id === effectiveTrainerId)
    );
  }, [effectiveTrainerId, trainerSearch, filteredBosses, filteredAllTrainers]);

  const handleSelectCaughtEncounter = (record: EncounterRecord): void => {
    setSelectedEncounterLocId(record.locationId);
    setPlayerState(buildCalcStateFromEncounter(bundle, record));
  };

  const handleSelectCustomPlayerPokemon = (pokemonSlug: string): void => {
    if (!pokemonSlug) {
      return;
    }
    setSelectedEncounterLocId(null);
    setPlayerState(
      buildCalcStateFromPokemon(bundle, pokemonSlug, playerState.level),
    );
  };

  const handleSelectTrainer = (
    trainerId: string,
    options?: { syncQueue?: boolean },
  ): void => {
    const trainer = bundle.trainers[trainerId];
    setSelectedTrainerId(trainerId);
    setSelectedPartyIndex(0);
    setSelectedMoveKey(null);
    if (trainer && trainer.party.length > 0) {
      setOpponentState(buildCalcStateFromTrainerPokemon(bundle, trainer.party[0]));
      setFieldState((prev) => ({
        ...prev,
        gameType: trainer.battle_format === "doubles" ? "Doubles" : "Singles",
      }));
    }
    if (options?.syncQueue) {
      setTrainerSearch("");
      const queue = getTrainerRouteQueue(bundle, dexIndex, run, trainerId);
      if (queue && onActivateTrainerQueue) {
        onActivateTrainerQueue(queue);
      } else if (!queue && onClearTrainerQueue) {
        onClearTrainerQueue();
      }
    }
  };

  const handleSelectEnemyPartyMon = (index: number): void => {
    if (!activeTrainer || !activeTrainer.party[index]) {
      return;
    }
    setSelectedPartyIndex(index);
    setSelectedMoveKey(null);
    setOpponentState(
      buildCalcStateFromTrainerPokemon(bundle, activeTrainer.party[index]),
    );
  };

  const handleStepQueue = (delta: -1 | 1): void => {
    if (!isQueueActive) {
      return;
    }
    const baseIdx =
      activeQueueIndex >= 0 ? activeQueueIndex : delta > 0 ? -1 : 0;
    const nextIdx = baseIdx + delta;
    if (nextIdx >= 0 && nextIdx < validQueueIds.length) {
      handleSelectTrainer(validQueueIds[nextIdx]);
    }
  };

  const speedBadge = useMemo(() => {
    if (matchup.fasterSide === "player") {
      return {
        classes: "border-indigo-200 bg-indigo-50 text-indigo-800",
        text: `${playerState.label} (Spe ${matchup.playerSpeed}) outspeeds ${opponentState.label} (Spe ${matchup.opponentSpeed})`,
      };
    }
    if (matchup.fasterSide === "opponent") {
      return {
        classes: "border-rose-200 bg-rose-50 text-rose-800",
        text: `${opponentState.label} (Spe ${matchup.opponentSpeed}) outspeeds ${playerState.label} (Spe ${matchup.playerSpeed})`,
      };
    }
    return {
      classes: "border-slate-200 bg-slate-100 text-slate-700",
      text: `Speed tie: ${playerState.label} & ${opponentState.label} (Spe ${matchup.playerSpeed})`,
    };
  }, [matchup, playerState.label, opponentState.label]);

  const containerClass = compact ? "space-y-3" : "space-y-4";
  const bannerPadding = compact ? "p-2.5" : "p-3";

  const activeFieldModifierCount =
    (fieldState.gameType === "Doubles" ? 1 : 0) +
    (fieldState.weather !== "" ? 1 : 0) +
    (fieldState.playerSide.isReflect ? 1 : 0) +
    (fieldState.playerSide.isLightScreen ? 1 : 0) +
    (fieldState.playerSide.isHelpingHand ? 1 : 0) +
    (fieldState.opponentSide.isReflect ? 1 : 0) +
    (fieldState.opponentSide.isLightScreen ? 1 : 0);

  const playerPokemonEntry = bundle.pokemon[playerState.pokemonSlug];
  const opponentPokemonEntry = bundle.pokemon[opponentState.pokemonSlug];

  const renderMoveList = (
    moves: MoveCalcResult[],
    side: "player" | "opponent",
    title: string,
  ): ReactElement => {
    const headerAccent =
      side === "player" ? "text-indigo-700" : "text-rose-700";

    return (
      <div
        className={`rounded-xl border border-slate-200 bg-white shadow-xs ${bannerPadding}`}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className={`truncate text-xs font-semibold ${headerAccent}`}>
            {title}
          </h3>
          <span className="shrink-0 text-[11px] text-slate-400">
            {side === "player"
              ? `Target HP: ${matchup.opponentMaxHp}`
              : `Target HP: ${matchup.playerMaxHp}`}
          </span>
        </div>

        {moves.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-400">
            No moves selected
          </p>
        ) : (
          <div className="space-y-1.5">
            {moves.map((move, idx) => {
              const isSelected =
                activeMoveSelection?.side === side &&
                activeMoveSelection.index === idx;
              const rowAccent = isSelected
                ? side === "player"
                  ? "border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-300"
                  : "border-rose-400 bg-rose-50/70 ring-1 ring-rose-300"
                : "border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50";

              return (
                <div
                  key={`${side}-${move.moveSlug}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedMoveKey({ side, index: idx })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedMoveKey({ side, index: idx });
                    }
                  }}
                  className={`flex cursor-pointer flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${rowAccent}`}
                >
                  <div className="flex min-w-0 max-w-full items-center gap-1.5">
                    <span className="truncate font-semibold text-slate-800">
                      {move.moveName}
                    </span>
                    <span className="shrink-0">
                      <TypeBadge type={move.moveType} size="xs" />
                    </span>
                    {onOpenTab && (
                      <button
                        type="button"
                        title={`View ${move.moveName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenTab("move", move.moveSlug, move.moveName);
                        }}
                        className="shrink-0 cursor-pointer rounded p-0.5 text-slate-400 hover:bg-white hover:text-indigo-600"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1">
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium text-slate-700">
                      {move.minPercent}% – {move.maxPercent}%
                    </span>
                    <span
                      className={`min-w-0 max-w-full rounded-full border px-2 py-0.5 text-center text-[10px] leading-tight font-semibold whitespace-normal break-words ${getKoBadgeClasses(move.koText, side)}`}
                    >
                      {move.koText}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={containerClass}>
      {/* 1. Top Bidirectional Move Results Banner */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {renderMoveList(
            matchup.playerMoves,
            "player",
            `${playerState.label} → ${opponentState.label}`,
          )}
          {renderMoveList(
            matchup.opponentMoves,
            "opponent",
            `${opponentState.label} → ${playerState.label}`,
          )}
        </div>

        {/* Selected Move Formula & 16 Rolls Bar */}
        <div className="rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3 py-2 text-[var(--ce-header-text)] shadow-xs">
          {activeMoveSelection ? (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--ce-header-text)]">
                  {activeMoveSelection.result.fullDesc}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ce-header-muted)]">
                  <span>
                    {activeMoveSelection.result.minDamage}–
                    {activeMoveSelection.result.maxDamage} /{" "}
                    {activeMoveSelection.result.defenderMaxHp} HP
                  </span>
                </span>
              </div>
              <div className="break-words font-mono text-[11px] leading-relaxed text-indigo-300">
                Rolls: ({activeMoveSelection.result.rolls.join(", ")})
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--ce-header-muted)]">
              Select a move above or configure movesets below to inspect damage
              rolls.
            </div>
          )}
        </div>
      </div>

      {/* 2. Speed & Field Modifiers Strip */}
      <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-xs">
        <div className="flex w-full flex-wrap items-center justify-between gap-2 md:w-auto md:justify-center">
          <div
            className={`inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${speedBadge.classes}`}
          >
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{speedBadge.text}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 md:hidden">
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({ ...prev, isCrit: !prev.isCrit }))
              }
              className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                fieldState.isCrit
                  ? "border-amber-300 bg-amber-100 text-amber-900"
                  : "border-slate-200 bg-white text-slate-600"
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Crit
            </button>
            <button
              type="button"
              onClick={() => setMobileFieldOpen((open) => !open)}
              aria-expanded={mobileFieldOpen}
              className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                mobileFieldOpen || activeFieldModifierCount > 0
                  ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                  : "border-slate-200 bg-white text-slate-700"
              }`}
            >
              <span>
                Field{activeFieldModifierCount > 0 ? ` (${activeFieldModifierCount})` : ""}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${
                  mobileFieldOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>
        </div>

        <div
          className={`${
            mobileFieldOpen ? "flex" : "hidden md:flex"
          } w-full flex-wrap items-center justify-center gap-2 border-t border-slate-100 pt-2 text-xs md:w-auto md:border-t-0 md:pt-0`}
        >
          {/* Singles / Doubles */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            {(["Singles", "Doubles"] as const).map((mode) => {
              const active = fieldState.gameType === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    setFieldState((prev) => ({ ...prev, gameType: mode }))
                  }
                  className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {mode}
                </button>
              );
            })}
          </div>

          {/* Weather Pills */}
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            {WEATHER_OPTIONS.map((w) => {
              const active = fieldState.weather === w.value;
              return (
                <button
                  key={w.value || "none"}
                  type="button"
                  onClick={() =>
                    setFieldState((prev) => ({ ...prev, weather: w.value }))
                  }
                  className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
          </div>

          {/* Crit Toggle (Desktop; mobile shows in top speed bar) */}
          <button
            type="button"
            onClick={() =>
              setFieldState((prev) => ({ ...prev, isCrit: !prev.isCrit }))
            }
            className={`hidden md:inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
              fieldState.isCrit
                ? "border-amber-300 bg-amber-100 text-amber-900"
                : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
            }`}
          >
            <Sparkles className="h-3 w-3" />
            Crit
          </button>

          {/* Player Side Modifiers */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-indigo-50/40 px-1.5 py-0.5">
            <span className="text-[10px] font-semibold text-indigo-700 uppercase">
              You
            </span>
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({
                  ...prev,
                  playerSide: {
                    ...prev.playerSide,
                    isReflect: !prev.playerSide.isReflect,
                  },
                }))
              }
              className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                fieldState.playerSide.isReflect
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              Reflect
            </button>
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({
                  ...prev,
                  playerSide: {
                    ...prev.playerSide,
                    isLightScreen: !prev.playerSide.isLightScreen,
                  },
                }))
              }
              className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                fieldState.playerSide.isLightScreen
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              Light Screen
            </button>
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({
                  ...prev,
                  playerSide: {
                    ...prev.playerSide,
                    isHelpingHand: !prev.playerSide.isHelpingHand,
                  },
                }))
              }
              className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                fieldState.playerSide.isHelpingHand
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              Helping Hand
            </button>
          </div>

          {/* Opponent Side Modifiers */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200/80 bg-rose-50/40 px-1.5 py-0.5">
            <span className="text-[10px] font-semibold text-rose-700 uppercase">
              Opp
            </span>
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({
                  ...prev,
                  opponentSide: {
                    ...prev.opponentSide,
                    isReflect: !prev.opponentSide.isReflect,
                  },
                }))
              }
              className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                fieldState.opponentSide.isReflect
                  ? "bg-rose-600 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              Reflect
            </button>
            <button
              type="button"
              onClick={() =>
                setFieldState((prev) => ({
                  ...prev,
                  opponentSide: {
                    ...prev.opponentSide,
                    isLightScreen: !prev.opponentSide.isLightScreen,
                  },
                }))
              }
              className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                fieldState.opponentSide.isLightScreen
                  ? "bg-rose-600 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              Light Screen
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Side Switcher (< lg) so live results stay right above the active editor */}
      <div
        role="tablist"
        aria-label="Calculator side"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-xs lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileActiveSide === "player"}
          onClick={() => setMobileActiveSide("player")}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer ${
            mobileActiveSide === "player"
              ? "bg-indigo-600 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          {playerPokemonEntry && (
            <PokemonBoxIcon pokemon={playerPokemonEntry} className="h-5 w-6" />
          )}
          <span className="truncate">{playerState.label}</span>
          <span className="shrink-0 text-[10px] opacity-80">Lv.{playerState.level}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileActiveSide === "opponent"}
          onClick={() => setMobileActiveSide("opponent")}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer ${
            mobileActiveSide === "opponent"
              ? "bg-rose-600 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          {opponentPokemonEntry && (
            <PokemonBoxIcon pokemon={opponentPokemonEntry} className="h-5 w-6" />
          )}
          <span className="truncate">{opponentState.label}</span>
          <span className="shrink-0 text-[10px] opacity-80">Lv.{opponentState.level}</span>
        </button>
      </div>

      {/* 3. Two-Side Matchup Editor */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left Panel — Your Pokémon */}
        <div className={mobileActiveSide === "player" ? "block" : "hidden lg:block"}>
        <PokemonEditorCard
          side="player"
          bundle={bundle}
          state={playerState}
          catalog={catalog}
          compact={compact}
          onChange={(next) => setPlayerState(next)}
          onOpenTab={onOpenTab}
          topSlot={
            <div className="space-y-2">
              {/* Party & Box Quick-Pick Strip */}
              {aliveCaught.length > 0 && (
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-slate-500">
                    Party &amp; Box
                  </span>
                  <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                    {aliveCaught.map((record) => {
                      const species = record.pokemonSlug
                        ? bundle.pokemon[record.pokemonSlug]
                        : undefined;
                      if (!species) {
                        return null;
                      }
                      const isActive =
                        selectedEncounterLocId === record.locationId;
                      const displayLabel =
                        record.nickname.trim() || species.display_name;

                      return (
                        <button
                          key={record.locationId}
                          type="button"
                          onClick={() => handleSelectCaughtEncounter(record)}
                          className={`inline-flex shrink-0 min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                            isActive
                              ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-800 shadow-2xs"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-white"
                          }`}
                        >
                          <PokemonBoxIcon pokemon={species} className="h-5 w-7" />
                          <span className="max-w-[96px] truncate">
                            {displayLabel}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Lv.{record.level ?? 50}
                          </span>
                          {record.status === "party" && (
                            <span className="rounded bg-indigo-100 px-1 text-[9px] font-semibold text-indigo-700 uppercase">
                              P
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Custom Pokémon Selector */}
              <label className="flex items-center gap-2 text-xs">
                <span className="shrink-0 font-medium text-slate-600">
                  Custom Pokémon
                </span>
                <select
                  aria-label="Custom player Pokémon"
                  value={playerState.pokemonSlug}
                  onChange={(e) => handleSelectCustomPlayerPokemon(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                >
                  {catalog.sortedPokemon.map(({ slug, entry }) => (
                    <option key={slug} value={slug}>
                      #{entry.regional_dex ?? entry.id} {entry.display_name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          }
        />
        </div>

        {/* Right Panel — Opponent Pokémon */}
        <div className={mobileActiveSide === "opponent" ? "block" : "hidden lg:block"}>
        <PokemonEditorCard
          side="opponent"
          bundle={bundle}
          state={opponentState}
          catalog={catalog}
          compact={compact}
          onChange={(next) => setOpponentState(next)}
          onOpenTab={onOpenTab}
          topSlot={
            <div className="space-y-2">
              {!lockTrainer && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={trainerSearch}
                        onChange={(e) => setTrainerSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" && trainerSearch) {
                            setTrainerSearch("");
                          } else if (
                            e.key === "Enter" &&
                            trainerSearchResults.length > 0
                          ) {
                            e.preventDefault();
                            handleSelectTrainer(trainerSearchResults[0].id, {
                              syncQueue: true,
                            });
                          }
                        }}
                        placeholder="Search trainers or gyms..."
                        aria-label="Filter opponent trainers"
                        enterKeyHint="search"
                        className="w-full rounded-md border border-slate-300 bg-white py-1.5 sm:py-1 pr-6 pl-7 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                      />
                      {trainerSearch && (
                        <button
                          type="button"
                          onClick={() => setTrainerSearch("")}
                          aria-label="Clear trainer search"
                          className="absolute top-1/2 right-1.5 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      {trainerSearch.trim().length > 0 && (
                        <div
                          role="listbox"
                          aria-label="Matching trainers"
                          className="absolute top-full right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                        >
                          {trainerSearchResults.length === 0 ? (
                            <div className="px-2.5 py-2 text-xs text-slate-500">
                              No matching trainers
                            </div>
                          ) : (
                            trainerSearchResults.map(({ id, trainer }) => {
                              const locName = trainer.location_id
                                ? bundle.locations[trainer.location_id]?.name
                                : undefined;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  role="option"
                                  aria-selected={id === effectiveTrainerId}
                                  onClick={() =>
                                    handleSelectTrainer(id, { syncQueue: true })
                                  }
                                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-800"
                                >
                                  <span className="truncate font-medium">
                                    {formatTrainerDisplayName(trainer)}
                                  </span>
                                  {locName && (
                                    <span className="shrink-0 text-[10px] text-slate-500">
                                      {locName}
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    <select
                      aria-label="Opponent trainer"
                      value={effectiveTrainerId ?? ""}
                      onChange={(e) =>
                        handleSelectTrainer(e.target.value, { syncQueue: true })
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                    >
                      {!isActiveTrainerInFiltered &&
                        activeTrainer &&
                        effectiveTrainerId && (
                          <option value={effectiveTrainerId}>
                            {formatTrainerDisplayName(activeTrainer)} (Current)
                          </option>
                        )}
                      {filteredBosses.length > 0 && (
                        <optgroup label="Bosses (Gyms & E4)">
                          {filteredBosses.map(({ id, trainer }) => (
                            <option key={`boss:${id}`} value={id}>
                              {formatTrainerDisplayName(trainer)}
                              {trainer.level_cap !== null
                                ? ` (Cap ${trainer.level_cap})`
                                : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {filteredAllTrainers.length > 0 && (
                        <optgroup label="All Trainers">
                          {filteredAllTrainers.map(({ id, trainer }) => {
                            const locName = trainer.location_id
                              ? bundle.locations[trainer.location_id]?.name
                              : null;
                            return (
                              <option key={`all:${id}`} value={id}>
                                {formatTrainerDisplayName(trainer)}
                                {locName ? ` — ${locName}` : ""}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  {!isQueueActive && activeTrainer && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {activeTrainer.trainer_class} {activeTrainer.name}
                        {activeTrainer.location_id &&
                        bundle.locations[activeTrainer.location_id]
                          ? ` · ${bundle.locations[activeTrainer.location_id].name}`
                          : ""}
                      </span>
                      {onOpenTab && effectiveTrainerId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenTab(
                              "trainer",
                              effectiveTrainerId,
                              activeTrainer.name,
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1 font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          <span>Trainer card</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!lockTrainer && isQueueActive && trainerQueue && (
                <div className="space-y-2 rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                        {trainerQueue.title}
                      </span>
                      <span className="text-[11px] font-medium text-slate-600 tabular-nums">
                        Trainer {displayQueueIndex + 1} of {validQueueIds.length}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                        <button
                          type="button"
                          onClick={() => handleStepQueue(-1)}
                          disabled={!hasPrevTrainer}
                          aria-label="Previous trainer"
                          title="Previous trainer"
                          className="inline-flex cursor-pointer items-center justify-center rounded-l-md px-1.5 py-1 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStepQueue(1)}
                          disabled={!hasNextTrainer}
                          aria-label="Next trainer"
                          title="Next trainer"
                          className="inline-flex cursor-pointer items-center justify-center rounded-r-md border-l border-slate-200 px-1.5 py-1 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {onToggleTrainerBeaten && effectiveTrainerId && (
                        <BeatenToggleButton
                          resetKey={effectiveTrainerId}
                          isBeaten={activeTrainerBeaten}
                          onToggle={(next) =>
                            onToggleTrainerBeaten(effectiveTrainerId, next)
                          }
                          variant="calc"
                          unbeatenLabel="Mark defeated"
                        />
                      )}

                      {onClearTrainerQueue && (
                        <button
                          type="button"
                          onClick={onClearTrainerQueue}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:max-h-24 sm:flex-wrap sm:overflow-y-auto sm:pb-0">
                    {validQueueIds.map((id) => {
                      const trainer = bundle.trainers[id];
                      const trainerLabel = formatTrainerDisplayName(trainer);
                      const isCurrent = id === effectiveTrainerId;
                      const isBeaten = Boolean(run.beatenTrainers[id]?.beaten);

                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectTrainer(id)}
                          title={`${trainerLabel} (${trainer.party.length} Pokémon)`}
                          className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 sm:py-0.5 text-[11px] transition ${
                            isCurrent
                              ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-800 shadow-2xs ring-1 ring-indigo-200"
                              : isBeaten
                                ? "border-emerald-200/90 bg-emerald-50/50 text-slate-600 hover:border-indigo-300 hover:bg-white"
                                : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-slate-900"
                          }`}
                        >
                          {isBeaten && (
                            <Check
                              className="h-3 w-3 shrink-0 text-emerald-600"
                              aria-hidden="true"
                            />
                          )}
                          <span className="max-w-[160px] truncate">
                            {trainerLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {activeTrainer && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-indigo-200/60 pt-1.5 text-[11px] text-slate-500">
                      <span className="truncate">
                        {formatTrainerDisplayName(activeTrainer)}
                      </span>
                      {onOpenTab && effectiveTrainerId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenTab(
                              "trainer",
                              effectiveTrainerId,
                              activeTrainer.name,
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1 font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          <span>Trainer card</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Enemy Party Strip */}
              {activeTrainer && activeTrainer.party.length > 0 && (
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-slate-500">
                    Enemy Party
                  </span>
                  <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                    {activeTrainer.party.map((mon, idx) => {
                      const species = bundle.pokemon[mon.pokemon_id];
                      const isActive = selectedPartyIndex === idx;

                      return (
                        <button
                          key={`${mon.pokemon_id}-${idx}`}
                          type="button"
                          onClick={() => handleSelectEnemyPartyMon(idx)}
                          className={`inline-flex shrink-0 min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                            isActive
                              ? "border-rose-500 bg-rose-50 font-semibold text-rose-800 shadow-2xs"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:border-rose-300 hover:bg-white"
                          }`}
                        >
                          {species && (
                            <PokemonBoxIcon
                              pokemon={species}
                              className="h-5 w-7"
                            />
                          )}
                          <span className="max-w-[96px] truncate">
                            {species?.display_name ??
                              formatSlugFallback(mon.pokemon_id)}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Lv.{mon.level}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          }
        />
        </div>
      </div>
    </div>
  );
}
