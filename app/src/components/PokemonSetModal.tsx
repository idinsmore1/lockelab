import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Check, ClipboardPaste, Dna, Sparkles, SquarePen, X } from "lucide-react";
import { getNextEvolutions } from "../data/evolutions";
import {
  calculateActualStats,
  clampInt,
  formatNatureLabel,
  getLearnsetMoveSlugs,
  getNatureMultiplier,
  getTotalEvs,
  parseShowdownSet,
  solveIvRangeForStat,
  STAT_KEYS,
  STAT_LABELS,
  ZERO_SPREAD,
  type IvRange,
  type StatKey,
} from "../data/stats";
import type { GameBundle, PokemonEntry, StatSpread } from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonSprite } from "./PokemonSprite";
import { EvolutionModal } from "./RosterInspectorCard";
import { CategoryBadge, TypeBadge } from "./TypeBadge";

export interface PokemonSetModalProps {
  bundle: GameBundle;
  record: EncounterRecord;
  onEvolve?: (locationId: string, newPokemonSlug: string) => void;
  onSave: (updated: EncounterRecord) => void;
  onClose: () => void;
}

const STAT_META: ReadonlyArray<{ key: StatKey; label: string }> = STAT_KEYS.map(
  (key) => ({ key, label: STAT_LABELS[key] }),
);

const SELECT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-base sm:text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";

const FOCUS_INPUT_CLASS =
  "focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";

function createSpread(value: number): StatSpread {
  return { hp: value, attack: value, defense: value, sp_atk: value, sp_def: value, speed: value };
}

function toMoveSlots(moves: string[] | undefined): [string, string, string, string] {
  return [moves?.[0] ?? "", moves?.[1] ?? "", moves?.[2] ?? "", moves?.[3] ?? ""];
}

function omitKey<T>(obj: Partial<Record<StatKey, T>>, key: StatKey): Partial<Record<StatKey, T>> {
  const next = { ...obj };
  delete next[key];
  return next;
}

function parseClampedInt(raw: string, min: number, max: number, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? clampInt(parsed, min, max) : fallback;
}

function getStatToneClass(isBoosted: boolean, isLowered: boolean, fallback: string): string {
  return isBoosted ? "font-semibold text-emerald-700" : isLowered ? "font-semibold text-sky-700" : fallback;
}

function getActualInputToneClass(
  hasInvalidObserved: boolean,
  isBoosted: boolean,
  isLowered: boolean,
): string {
  if (hasInvalidObserved) {
    return "border-amber-400 bg-amber-50 text-amber-800 focus:border-amber-500 focus:ring-amber-500/20";
  }
  const textTone = isBoosted ? "text-emerald-700" : isLowered ? "text-sky-700" : "text-slate-900";
  return `border-slate-200 bg-white ${textTone} focus:border-indigo-500 focus:ring-indigo-500/20`;
}

function SelectField({
  id,
  label,
  value,
  onChange,
  headerExtra,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  headerExtra?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <div>
      <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
          {label}
        </label>
        {headerExtra}
      </div>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={SELECT_CLASS}
      >
        {children}
      </select>
    </div>
  );
}

interface StatRowModel {
  key: StatKey;
  label: string;
  isBoosted: boolean;
  isLowered: boolean;
  baseValue: number | string;
  actualValue: number | string;
  solvedRange: IvRange | null | undefined;
  hasInvalidObserved: boolean;
  observedText: string;
}

function StatLabel({ stat, fallbackClass }: { stat: StatRowModel; fallbackClass: string }): ReactElement {
  return (
    <span className={getStatToneClass(stat.isBoosted, stat.isLowered, fallbackClass)}>
      {stat.label}
      {stat.isBoosted && <span className="ml-1 text-emerald-600">+</span>}
      {stat.isLowered && <span className="ml-1 text-sky-600">-</span>}
    </span>
  );
}

function IvInput({
  stat,
  value,
  onChange,
  onBlur,
  className,
}: {
  stat: StatRowModel;
  value: string;
  onChange: (raw: string) => void;
  onBlur: () => void;
  className: string;
}): ReactElement {
  return (
    <>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={31}
        aria-label={`${stat.label} IV`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={className}
      />
      {stat.solvedRange && (
        <span className="mt-0.5 block text-center text-[10px] font-medium text-indigo-600 tabular-nums">
          {stat.solvedRange.min === stat.solvedRange.max
            ? `exact ${stat.solvedRange.min}`
            : `${stat.solvedRange.min}–${stat.solvedRange.max}`}
        </span>
      )}
    </>
  );
}

function EvInput({
  label,
  value,
  onChange,
  onBlur,
  className,
}: {
  label: string;
  value: string;
  onChange: (raw: string) => void;
  onBlur: () => void;
  className: string;
}): ReactElement {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={252}
      aria-label={`${label} EV`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
      className={className}
    />
  );
}

/**
 * Modal editor for a caught Pokémon's moves, ability, nature, held item, IVs, EVs, and computed stats.
 */
export function PokemonSetModal({
  bundle,
  record,
  onEvolve,
  onSave,
  onClose,
}: PokemonSetModalProps): ReactElement {
  const [nickname, setNickname] = useState<string>(record.nickname);
  const [level, setLevel] = useState<number>(() => clampInt(record.level ?? 5, 1, 100));
  const [levelInput, setLevelInput] = useState<string>(() => String(clampInt(record.level ?? 5, 1, 100)));
  const [ability, setAbility] = useState<string>(record.ability ?? "");
  const [nature, setNature] = useState<string>(record.nature ?? "");
  const [heldItem, setHeldItem] = useState<string>(record.heldItem ?? "");
  const [itemFilter, setItemFilter] = useState<string>("");
  const [moves, setMoves] = useState<[string, string, string, string]>(() => toMoveSlots(record.moves));
  const [ivs, setIvs] = useState<StatSpread>(() => ({ ...(record.ivs ?? ZERO_SPREAD) }));
  const [evs, setEvs] = useState<StatSpread>(() => ({ ...(record.evs ?? ZERO_SPREAD) }));
  const [ivDrafts, setIvDrafts] = useState<Partial<Record<StatKey, string>>>({});
  const [evDrafts, setEvDrafts] = useState<Partial<Record<StatKey, string>>>({});
  const [observedInputs, setObservedInputs] = useState<Partial<Record<StatKey, string>>>({});
  const [solvedRanges, setSolvedRanges] = useState<Partial<Record<StatKey, IvRange | null>>>({});

  const clearObservedSolver = useCallback((): void => {
    setObservedInputs({});
    setSolvedRanges({});
  }, []);

  useEffect(() => {
    clearObservedSolver();
  }, [level, nature, evs, record.pokemonSlug, clearObservedSolver]);

  const [pasteOpen, setPasteOpen] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>("");
  const [pasteStatus, setPasteStatus] = useState<{ tone: "success" | "warn"; message: string } | null>(null);
  const [isEvolutionModalOpen, setIsEvolutionModalOpen] = useState<boolean>(false);
  const [isEditingName, setIsEditingName] = useState<boolean>(false);

  const pokemon: PokemonEntry | undefined = record.pokemonSlug
    ? bundle.pokemon[record.pokemonSlug]
    : undefined;

  const nextEvolutions = useMemo(
    () => (record.pokemonSlug ? getNextEvolutions(bundle, record.pokemonSlug) : []),
    [bundle, record.pokemonSlug],
  );

  const speciesAbilitySlugs = useMemo<string[]>(() => {
    if (!pokemon) return [];
    return Array.from(new Set(pokemon.abilities));
  }, [pokemon]);

  const otherAbilityEntries = useMemo(() => {
    const speciesSet = new Set(speciesAbilitySlugs);
    return Object.entries(bundle.abilities)
      .filter(([slug]) => !speciesSet.has(slug))
      .sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [bundle.abilities, speciesAbilitySlugs]);

  const sortedNatures = useMemo(
    () => Object.entries(bundle.natures).sort((a, b) => a[1].name.localeCompare(b[1].name)),
    [bundle.natures],
  );

  const sortedItems = useMemo(
    () => Object.entries(bundle.items).sort((a, b) => a[1].name.localeCompare(b[1].name)),
    [bundle.items],
  );

  const filteredItems = useMemo(() => {
    const query = itemFilter.trim().toLowerCase();
    if (!query) return sortedItems;
    return sortedItems.filter(
      ([slug, entry]) =>
        slug === heldItem || entry.name.toLowerCase().includes(query) || slug.toLowerCase().includes(query),
    );
  }, [sortedItems, itemFilter, heldItem]);

  const learnsetMoveSlugs = useMemo(
    () => getLearnsetMoveSlugs(pokemon, bundle.moves),
    [pokemon, bundle.moves],
  );

  const allMovesSorted = useMemo(
    () => Object.entries(bundle.moves).sort((a, b) => a[1].name.localeCompare(b[1].name)),
    [bundle.moves],
  );

  // Memoised so typing in other fields does not rebuild hundreds of <option>s;
  // the four move selects share one list.
  const moveOptions = useMemo(
    () => (
      <>
        {learnsetMoveSlugs.length > 0 && (
          <optgroup label="Learnset moves">
            {learnsetMoveSlugs.map((slug) => (
              <option key={`learnset-${slug}`} value={slug}>
                {bundle.moves[slug].name}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="All moves">
          {allMovesSorted.map(([slug, entry]) => (
            <option key={`all-${slug}`} value={slug}>
              {entry.name}
            </option>
          ))}
        </optgroup>
      </>
    ),
    [learnsetMoveSlugs, allMovesSorted, bundle.moves],
  );

  const itemOptions = useMemo(
    () =>
      filteredItems.map(([slug, entry]) => (
        <option key={slug} value={slug}>
          {entry.name}
        </option>
      )),
    [filteredItems],
  );

  const natureEntry = nature ? bundle.natures[nature] : undefined;

  const actualStats = useMemo<StatSpread | null>(() => {
    if (!pokemon) return null;
    return calculateActualStats(pokemon.base_stats, level, natureEntry, ivs, evs);
  }, [pokemon, level, natureEntry, ivs, evs]);

  const totalEvs = useMemo(() => getTotalEvs(evs), [evs]);

  const handleApplyPaste = (): void => {
    const parsed = parseShowdownSet(pasteText, bundle);
    const appliedFields: string[] = [];

    if (parsed.nickname?.trim()) {
      setNickname(parsed.nickname.trim());
      appliedFields.push("nickname");
    }
    if (parsed.level !== undefined) {
      const nextLevel = clampInt(parsed.level, 1, 100);
      setLevel(nextLevel);
      setLevelInput(String(nextLevel));
      appliedFields.push("level");
    }
    if (parsed.ability !== undefined) {
      setAbility(parsed.ability ?? "");
      if (parsed.ability) appliedFields.push("ability");
    }
    if (parsed.nature !== undefined) {
      setNature(parsed.nature ?? "");
      if (parsed.nature) appliedFields.push("nature");
    }
    if (parsed.heldItem !== undefined) {
      setHeldItem(parsed.heldItem ?? "");
      if (parsed.heldItem) appliedFields.push("item");
    }
    if (parsed.moves !== undefined) {
      setMoves(toMoveSlots(parsed.moves));
      appliedFields.push(`${parsed.moves.length} move${parsed.moves.length === 1 ? "" : "s"}`);
    }
    if (parsed.ivs !== undefined) {
      setIvs({ ...parsed.ivs });
      setIvDrafts({});
      appliedFields.push("IVs");
    }
    if (parsed.evs !== undefined) {
      setEvs({ ...parsed.evs });
      setEvDrafts({});
      appliedFields.push("EVs");
    }
    if (appliedFields.length > 0) {
      clearObservedSolver();
    }

    setPasteStatus(
      appliedFields.length === 0
        ? { tone: "warn", message: "No matching Showdown or PKHeX fields found for this game." }
        : { tone: "success", message: `Applied ${appliedFields.join(", ")}.` },
    );
  };

  const handleMoveChange = (slotIndex: number, slug: string): void => {
    setMoves((prev) => {
      const next = [...prev] as [string, string, string, string];
      next[slotIndex] = slug;
      return next;
    });
  };

  const handleStatValueChange = (kind: "iv" | "ev", stat: StatKey, raw: string): void => {
    const max = kind === "iv" ? 31 : 252;
    const numeric = parseClampedInt(raw, 0, max, 0);
    if (kind === "iv") {
      setIvDrafts((prev) => ({ ...prev, [stat]: raw }));
      setIvs((prev) => ({ ...prev, [stat]: numeric }));
      setObservedInputs((prev) => omitKey(prev, stat));
      setSolvedRanges((prev) => omitKey(prev, stat));
    } else {
      setEvDrafts((prev) => ({ ...prev, [stat]: raw }));
      setEvs((prev) => ({ ...prev, [stat]: numeric }));
    }
  };

  const handleStatValueBlur = (kind: "iv" | "ev", stat: StatKey): void => {
    const max = kind === "iv" ? 31 : 252;
    if (kind === "iv") {
      const draft = ivDrafts[stat];
      if (draft === undefined) return;
      const committed = parseClampedInt(draft, 0, max, 0);
      setIvs((prev) => ({ ...prev, [stat]: committed }));
      setIvDrafts((prev) => omitKey(prev, stat));
    } else {
      const draft = evDrafts[stat];
      if (draft === undefined) return;
      const committed = parseClampedInt(draft, 0, max, 0);
      setEvs((prev) => ({ ...prev, [stat]: committed }));
      setEvDrafts((prev) => omitKey(prev, stat));
    }
  };

  const handleObservedStatChange = (stat: StatKey, raw: string): void => {
    setObservedInputs((prev) => ({ ...prev, [stat]: raw }));
    if (!pokemon || raw.trim() === "") {
      setSolvedRanges((prev) => omitKey(prev, stat));
      return;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setSolvedRanges((prev) => ({ ...prev, [stat]: null }));
      return;
    }
    const range = solveIvRangeForStat(
      pokemon.base_stats[stat],
      level,
      parsed,
      stat,
      natureEntry,
      evs[stat],
    );
    setSolvedRanges((prev) => ({ ...prev, [stat]: range }));
    if (range) {
      setIvs((prev) => ({ ...prev, [stat]: range.mid }));
      setIvDrafts((prev) => omitKey(prev, stat));
    }
  };

  const handleSave = (): void => {
    const resolvedLevel = parseClampedInt(levelInput, 1, 100, 1);
    const resolvedIvs: StatSpread = { ...ivs };
    const resolvedEvs: StatSpread = { ...evs };
    for (const key of STAT_KEYS) {
      if (ivDrafts[key] !== undefined) {
        resolvedIvs[key] = parseClampedInt(ivDrafts[key], 0, 31, 0);
      }
      if (evDrafts[key] !== undefined) {
        resolvedEvs[key] = parseClampedInt(evDrafts[key], 0, 252, 0);
      }
    }
    onSave({
      ...record,
      nickname,
      level: resolvedLevel,
      ability: ability || null,
      nature: nature || null,
      heldItem: heldItem || null,
      moves: moves.filter(Boolean),
      ivs: resolvedIvs,
      evs: resolvedEvs,
    });
    onClose();
  };

  const displaySpeciesName = pokemon?.display_name ?? record.pokemonSlug ?? "Pokémon";
  const displayNickname = nickname.trim();

  const statRows: StatRowModel[] = STAT_META.map(({ key, label }) => {
    const mult = getNatureMultiplier(natureEntry, key);
    const solvedRange = solvedRanges[key];
    return {
      key,
      label,
      isBoosted: mult > 1,
      isLowered: mult < 1,
      baseValue: pokemon ? pokemon.base_stats[key] : "—",
      actualValue: actualStats ? actualStats[key] : "—",
      solvedRange,
      hasInvalidObserved: solvedRange === null,
      observedText:
        observedInputs[key] !== undefined
          ? (observedInputs[key] ?? "")
          : actualStats
            ? String(actualStats[key])
            : "",
    };
  });

  const renderActualControl = (stat: StatRowModel, isDesktop: boolean): ReactElement => {
    if (!pokemon) {
      return isDesktop ? (
        <span className="font-mono text-sm font-semibold text-slate-900">{stat.actualValue}</span>
      ) : (
        <div className="flex h-[38px] items-center justify-center font-mono text-sm font-semibold text-slate-900">
          {stat.actualValue}
        </div>
      );
    }

    const tone = getActualInputToneClass(stat.hasInvalidObserved, stat.isBoosted, stat.isLowered);
    const sizeClass = isDesktop
      ? "w-16 rounded-md border px-2 py-1 text-right font-mono text-sm font-semibold focus:ring-2 focus:outline-none"
      : "w-full rounded-md border px-2 py-1.5 text-center font-mono text-base font-semibold focus:ring-2 focus:outline-none";

    return (
      <input
        type="number"
        inputMode={isDesktop ? undefined : "numeric"}
        min={1}
        max={999}
        aria-label={`${stat.label} actual stat`}
        title={
          isDesktop
            ? stat.hasInvalidObserved
              ? "No valid IV (0–31) produces this stat for the current level, nature, and EV"
              : "Type your Pokémon's in-game stat to auto-compute its IV range"
            : undefined
        }
        value={stat.observedText}
        onChange={(event) => handleObservedStatChange(stat.key, event.target.value)}
        className={`${sizeClass} ${tone}`}
      />
    );
  };

  return (
    <ModalShell
      onClose={onClose}
      closeOnEscape={!isEvolutionModalOpen && !isEditingName}
      titleId="pokemon-set-modal-title"
      maxWidthClass="max-w-3xl"
      panelClassName="ce-sheet-enter flex h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:h-auto sm:max-h-[90dvh] sm:rounded-2xl"
      bodyClassName="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
      footerClassName="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-3"
      header={
        <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {pokemon ? (
                <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={48} />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">
                  ?
                </div>
              )}
              <div className="min-w-0">
                {isEditingName ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={nickname}
                      onChange={(event) => setNickname(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          setIsEditingName(false);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          setIsEditingName(false);
                        }
                      }}
                      onBlur={() => setIsEditingName(false)}
                      autoFocus
                      maxLength={32}
                      placeholder={displaySpeciesName}
                      aria-label="Pokémon nickname"
                      className="w-40 sm:w-48 rounded-md border border-indigo-400 bg-white px-2 py-0.5 text-base sm:text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setIsEditingName(false)}
                      aria-label="Done editing nickname"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white transition hover:bg-indigo-700 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h2 id="pokemon-set-modal-title" className="truncate text-base font-semibold text-slate-900">
                      {displayNickname ? (
                        <>
                          {displayNickname}{" "}
                          <span className="font-normal text-slate-500">({displaySpeciesName})</span>
                        </>
                      ) : (
                        displaySpeciesName
                      )}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setIsEditingName(true)}
                      title="Edit nickname"
                      aria-label="Edit nickname"
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                    >
                      <SquarePen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span>Lv.</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={100}
                      value={levelInput}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setLevelInput(raw);
                        if (raw.trim() !== "") {
                          const val = Number.parseInt(raw, 10);
                          if (Number.isFinite(val)) {
                            setLevel(clampInt(val, 1, 100));
                          }
                        }
                      }}
                      onBlur={() => {
                        const committed = parseClampedInt(levelInput, 1, 100, 1);
                        setLevel(committed);
                        setLevelInput(String(committed));
                      }}
                      className={`w-16 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-base sm:text-xs font-semibold text-slate-900 ${FOCUS_INPUT_CLASS}`}
                    />
                  </label>
                  {pokemon && pokemon.types.length > 0 && (
                    <div className="flex items-center gap-1">
                      {pokemon.types.map((typeSlug) => (
                        <TypeBadge key={typeSlug} type={typeSlug} size="xs" />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {onEvolve && pokemon && nextEvolutions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsEvolutionModalOpen(true)}
                  className="inline-flex min-h-[36px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer"
                >
                  <Dna className="h-3.5 w-3.5" />
                  Evolve
                </button>
              )}
              <button
                type="button"
                onClick={() => setPasteOpen((prev) => !prev)}
                aria-expanded={pasteOpen}
                className={`inline-flex min-h-[36px] sm:min-h-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  pasteOpen
                    ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span className="sm:hidden">Paste set</span>
                <span className="hidden sm:inline">Paste from PKHeX / Showdown</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {pasteOpen && (
            <div className="mt-3 rounded-xl border border-indigo-200 bg-white p-3">
              <textarea
                rows={4}
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                placeholder={`Garchomp @ Choice Scarf\nAbility: Rough Skin\nLevel: 50\nEVs: 252 Atk / 4 SpD / 252 Spe\nJolly Nature\n- Earthquake\n- Outrage`}
                className={`w-full rounded-lg border border-slate-300 bg-slate-50/50 px-2.5 py-2 font-mono text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white ${FOCUS_INPUT_CLASS}`}
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  {pasteStatus ? (
                    <span
                      className={
                        pasteStatus.tone === "success"
                          ? "font-medium text-emerald-700"
                          : "font-medium text-amber-700"
                      }
                    >
                      {pasteStatus.message}
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Populates nickname, level, ability, nature, item, moves, IVs, and EVs.
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleApplyPaste}
                  disabled={pasteText.trim().length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Apply paste
                </button>
              </div>
            </div>
          )}
        </div>
      }
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 cursor-pointer"
          >
            Save moves &amp; stats
          </button>
        </>
      }
      afterPanel={
        isEvolutionModalOpen && onEvolve && pokemon && nextEvolutions.length > 0 ? (
          <EvolutionModal
            bundle={bundle}
            sourcePokemon={pokemon}
            sourceName={displayNickname || displaySpeciesName}
            options={nextEvolutions}
            onSelect={(targetSlug) => {
              onEvolve(record.locationId, targetSlug);
              setIsEvolutionModalOpen(false);
            }}
            onClose={() => setIsEvolutionModalOpen(false)}
          />
        ) : undefined
      }
    >
      {/* Build Details */}
      <section aria-label="Build details">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end">
          <SelectField id="set-ability-select" label="Ability" value={ability} onChange={setAbility}>
            <option value="">—</option>
            {speciesAbilitySlugs.length > 0 && (
              <optgroup label="Species abilities">
                {speciesAbilitySlugs.map((slug) => (
                  <option key={`species-${slug}`} value={slug}>
                    {bundle.abilities[slug]?.name ?? slug}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Other abilities">
              {otherAbilityEntries.map(([slug, entry]) => (
                <option key={`other-${slug}`} value={slug}>
                  {entry.name}
                </option>
              ))}
            </optgroup>
          </SelectField>

          <SelectField id="set-nature-select" label="Nature" value={nature} onChange={setNature}>
            <option value="">—</option>
            {sortedNatures.map(([slug, entry]) => (
              <option key={slug} value={slug}>
                {formatNatureLabel(entry, STAT_LABELS)}
              </option>
            ))}
          </SelectField>

          <SelectField
            id="set-item-select"
            label="Held Item"
            value={heldItem}
            onChange={setHeldItem}
            headerExtra={
              <input
                type="search"
                value={itemFilter}
                onChange={(event) => setItemFilter(event.target.value)}
                placeholder="Filter..."
                aria-label="Filter held items"
                className="w-28 sm:w-24 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-base sm:text-[11px] text-slate-700 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
            }
          >
            <option value="">None</option>
            {itemOptions}
          </SelectField>
        </div>
      </section>

      {/* Current Moves */}
      <section aria-label="Current moves">
        <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-600 uppercase">Current Moves</h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {moves.map((moveSlug, index) => {
            const selectedMove = moveSlug ? bundle.moves[moveSlug] : undefined;
            return (
              <div key={index} className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
                <select
                  aria-label={`Move slot ${index + 1}`}
                  value={moveSlug}
                  onChange={(event) => handleMoveChange(index, event.target.value)}
                  className={`w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base sm:text-sm text-slate-900 ${FOCUS_INPUT_CLASS}`}
                >
                  <option value="">— Empty slot —</option>
                  {moveOptions}
                </select>

                <div className="mt-2 flex min-h-5 flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  {selectedMove ? (
                    <>
                      <TypeBadge type={selectedMove.type} size="xs" />
                      <CategoryBadge category={selectedMove.category} />
                      <span className="ml-auto font-medium text-slate-600">
                        Pow {selectedMove.power ?? "—"} · Acc{" "}
                        {selectedMove.accuracy !== null ? `${selectedMove.accuracy}%` : "—"}
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-400">No move selected</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Stats, IVs & EVs */}
      <section aria-label="Stats, IVs, and EVs">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Stats, IVs &amp; EVs</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 text-xs text-slate-500">
              <span>All IVs:</span>
              {[0, 15, 31].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setIvs(createSpread(preset));
                    setIvDrafts({});
                    clearObservedSolver();
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  {preset}
                </button>
              ))}
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                totalEvs > 510
                  ? "border-amber-300 bg-amber-100 text-amber-800"
                  : "border-slate-200 bg-slate-100 text-slate-700"
              }`}
            >
              {totalEvs} / 510 EVs
            </span>
          </div>
        </div>

        {/* Mobile Stat Cards (< sm) */}
        <div className="space-y-2 sm:hidden">
          {statRows.map((stat) => (
            <div key={`mobile-${stat.key}`} className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <StatLabel stat={stat} fallbackClass="font-semibold text-slate-800" />
                <span className="font-mono text-[11px] text-slate-500">Base {stat.baseValue}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-slate-500">IV (0–31)</span>
                  <IvInput
                    stat={stat}
                    value={ivDrafts[stat.key] ?? String(ivs[stat.key])}
                    onChange={(raw) => handleStatValueChange("iv", stat.key, raw)}
                    onBlur={() => handleStatValueBlur("iv", stat.key)}
                    className={`w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-base text-slate-900 ${FOCUS_INPUT_CLASS}`}
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-slate-500">EV (0–252)</span>
                  <EvInput
                    label={stat.label}
                    value={evDrafts[stat.key] ?? String(evs[stat.key])}
                    onChange={(raw) => handleStatValueChange("ev", stat.key, raw)}
                    onBlur={() => handleStatValueBlur("ev", stat.key)}
                    className={`w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-base text-slate-900 ${FOCUS_INPUT_CLASS}`}
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Actual</span>
                  {renderActualControl(stat, false)}
                </label>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Stat Table (sm+) */}
        <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="px-3 py-2">Stat</th>
                <th className="px-3 py-2 text-right">Base</th>
                <th className="px-3 py-2 text-center">IV (0–31)</th>
                <th className="px-3 py-2 text-center">EV (0–252)</th>
                <th className="px-3 py-2 text-right">
                  Actual <span className="font-normal text-slate-400">(type to solve IV)</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statRows.map((stat) => (
                <tr key={stat.key} className="hover:bg-slate-50/70">
                  <td className="px-3 py-1.5 font-medium">
                    <StatLabel stat={stat} fallbackClass="text-slate-700" />
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs text-slate-500">{stat.baseValue}</td>
                  <td className="px-3 py-1.5 text-center">
                    <div className="inline-flex flex-col items-center gap-0.5">
                      <IvInput
                        stat={stat}
                        value={ivDrafts[stat.key] ?? String(ivs[stat.key])}
                        onChange={(raw) => handleStatValueChange("iv", stat.key, raw)}
                        onBlur={() => handleStatValueBlur("iv", stat.key)}
                        className={`w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 ${FOCUS_INPUT_CLASS}`}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-center">
                    <EvInput
                      label={stat.label}
                      value={evDrafts[stat.key] ?? String(evs[stat.key])}
                      onChange={(raw) => handleStatValueChange("ev", stat.key, raw)}
                      onBlur={() => handleStatValueBlur("ev", stat.key)}
                      className={`w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 ${FOCUS_INPUT_CLASS}`}
                    />
                  </td>
                  <td className="px-3 py-1.5 text-right">{renderActualControl(stat, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </ModalShell>
  );
}
