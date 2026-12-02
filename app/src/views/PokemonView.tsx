import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { EvolutionTree } from "../components/EvolutionTree";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import {
  findDupeEncounter,
  formatGrowthRate,
  formatMethodName,
  formatStatName,
  type DerivedDexIndex,
} from "../data/dex";
import { buildEvolutionTree } from "../data/evolutions";
import type {
  BaseStats,
  GameBundle,
  MoveCategory,
  PokemonEntry,
} from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

export interface PokemonViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  pokemonSlug: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
}

type MoveTabKey = "level_up" | "machine" | "tutor" | "egg";

interface DisplayMoveRow {
  key: string;
  moveSlug: string;
  level: number | null;
}

const STAT_ROWS: Array<{ key: keyof Omit<BaseStats, "bst">; label: string }> = [
  { key: "hp", label: "HP" },
  { key: "attack", label: "Attack" },
  { key: "defense", label: "Defense" },
  { key: "sp_atk", label: "Sp. Atk" },
  { key: "sp_def", label: "Sp. Def" },
  { key: "speed", label: "Speed" },
];

const STAT_BAR_MAX = 180;

const CATEGORY_LABELS: Record<MoveCategory, string> = {
  physical: "Physical",
  special: "Special",
  status: "Status",
};

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatDexNumber(num: number): string {
  return String(num).padStart(3, "0");
}

function buildMoveRows(
  pokemon: PokemonEntry,
  tab: MoveTabKey,
): DisplayMoveRow[] {
  if (tab === "level_up") {
    return [...pokemon.learnset.level_up]
      .sort(
        (a, b) => a.level - b.level || a.move.localeCompare(b.move),
      )
      .map((entry, idx) => ({
        key: `lvl-${entry.level}-${entry.move}-${idx}`,
        moveSlug: entry.move,
        level: entry.level,
      }));
  }

  const rawList =
    tab === "machine"
      ? pokemon.learnset.machine
      : tab === "tutor"
        ? pokemon.learnset.tutor
        : pokemon.learnset.egg;

  const seen = new Set<string>();
  const rows: DisplayMoveRow[] = [];
  for (const moveSlug of rawList) {
    if (seen.has(moveSlug)) continue;
    seen.add(moveSlug);
    rows.push({
      key: `${tab}-${moveSlug}`,
      moveSlug,
      level: null,
    });
  }
  return rows;
}

/**
 * Detailed Pokédex + live Nuzlocke run context view for a single Pokémon or form.
 */
export function PokemonView({
  bundle,
  dexIndex,
  run,
  pokemonSlug,
  onOpenTab,
  onEditPokemonSet,
}: PokemonViewProps): ReactElement {
  const pokemon = bundle.pokemon[pokemonSlug];

  const [activeMoveTab, setActiveMoveTab] = useState<MoveTabKey>("level_up");
  const [selectedMoveKey, setSelectedMoveKey] = useState<string | null>(null);
  const [expandedMobileMoveKey, setExpandedMobileMoveKey] = useState<string | null>(
    null,
  );

  const moveCounts = useMemo(() => {
    if (!pokemon) {
      return { level_up: 0, machine: 0, tutor: 0, egg: 0 };
    }
    return {
      level_up: pokemon.learnset.level_up.length,
      machine: pokemon.learnset.machine.length,
      tutor: pokemon.learnset.tutor.length,
      egg: pokemon.learnset.egg.length,
    };
  }, [pokemon]);

  useEffect(() => {
    if (!pokemon) return;
    if (pokemon.learnset.level_up.length > 0) {
      setActiveMoveTab("level_up");
    } else if (pokemon.learnset.machine.length > 0) {
      setActiveMoveTab("machine");
    } else if (pokemon.learnset.tutor.length > 0) {
      setActiveMoveTab("tutor");
    } else if (pokemon.learnset.egg.length > 0) {
      setActiveMoveTab("egg");
    } else {
      setActiveMoveTab("level_up");
    }
    setSelectedMoveKey(null);
  }, [pokemonSlug, pokemon]);

  const activeMoveRows = useMemo(() => {
    if (!pokemon) return [];
    return buildMoveRows(pokemon, activeMoveTab);
  }, [pokemon, activeMoveTab]);

  useEffect(() => {
    if (activeMoveRows.length === 0) {
      setSelectedMoveKey(null);
      return;
    }
    setSelectedMoveKey((prev) => {
      if (prev && activeMoveRows.some((row) => row.key === prev)) {
        return prev;
      }
      return activeMoveRows[0].key;
    });
  }, [activeMoveRows]);

  const formSlugs = useMemo(() => {
    if (!pokemon || pokemon.other_forms.length === 0) return [];
    const allSlugs = Array.from(new Set([pokemonSlug, ...pokemon.other_forms])).filter(
      (slug) => slug in bundle.pokemon,
    );
    return allSlugs.sort((a, b) => {
      const entryA = bundle.pokemon[a];
      const entryB = bundle.pokemon[b];
      if (entryA.is_default_form !== entryB.is_default_form) {
        return entryA.is_default_form ? -1 : 1;
      }
      return entryA.id - entryB.id || entryA.display_name.localeCompare(entryB.display_name);
    });
  }, [bundle.pokemon, pokemon, pokemonSlug]);

  const evolutionTree = useMemo(
    () => (pokemon ? buildEvolutionTree(bundle, dexIndex, pokemonSlug) : null),
    [bundle, dexIndex, pokemon, pokemonSlug],
  );

  const locations = dexIndex.pokemonLocations[pokemonSlug] ?? [];
  const runEncounter = useMemo(
    () => findDupeEncounter(dexIndex, run.encounters, pokemonSlug),
    [dexIndex, run.encounters, pokemonSlug],
  );

  if (!pokemon) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-xs">
        Pokémon <span className="font-semibold text-slate-900">{pokemonSlug}</span>{" "}
        was not found in {bundle.meta.name}.
      </div>
    );
  }

  const dexNumberLine =
    pokemon.regional_dex !== null
      ? `${toTitleCase(bundle.meta.region)} #${formatDexNumber(pokemon.regional_dex)}, National #${formatDexNumber(pokemon.species_id)}`
      : `National #${formatDexNumber(pokemon.species_id)}`;

  const evEntries = Object.entries(pokemon.ev_yield).filter(([, value]) => value > 0);
  const evYieldText =
    evEntries.length > 0
      ? evEntries
          .map(([stat, value]) => `${value} ${formatStatName(stat)}`)
          .join(", ")
      : "None";

  const selectedRow =
    activeMoveRows.find((row) => row.key === selectedMoveKey) ??
    activeMoveRows[0] ??
    null;
  const selectedMove = selectedRow
    ? bundle.moves[selectedRow.moveSlug]
    : undefined;

  const moveTabConfig: Array<{
    key: MoveTabKey;
    label: string;
    count: number;
  }> = [
    { key: "level_up", label: "Level up", count: moveCounts.level_up },
    { key: "machine", label: "TM and HM", count: moveCounts.machine },
    { key: "tutor", label: "Tutor", count: moveCounts.tutor },
    { key: "egg", label: "Egg", count: moveCounts.egg },
  ];

  const learnMethodText = (row: DisplayMoveRow): string => {
    if (activeMoveTab === "level_up" && row.level !== null) {
      return `Lv. ${row.level}`;
    }
    if (activeMoveTab === "machine") return "TM / HM";
    if (activeMoveTab === "tutor") return "Move Tutor";
    return "Egg Move";
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Top Hero Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-row items-start gap-3 sm:gap-4">
            <div className="flex h-20 w-20 sm:h-24 sm:w-24 shrink-0 items-center justify-center rounded-xl border border-indigo-200/70 bg-indigo-50/70">
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={72} />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  {pokemon.display_name}
                </h1>
                <span className="text-xs sm:text-sm text-slate-500">{dexNumberLine}</span>
              </div>

              {/* Types & Abilities */}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  {pokemon.types.map((typeSlug) => (
                    <TypeBadge
                      key={typeSlug}
                      type={typeSlug}
                      onClick={() =>
                        onOpenTab("type", typeSlug, toTitleCase(typeSlug))
                      }
                    />
                  ))}
                </div>

                {pokemon.abilities.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-1.5 text-sm text-slate-600 sm:ml-1">
                    <span className="text-slate-500">
                      {pokemon.abilities.length > 1 ? "Abilities:" : "Ability:"}
                    </span>
                    {pokemon.abilities.map((abilitySlug, idx) => {
                      const abilityName =
                        bundle.abilities[abilitySlug]?.name ??
                        toTitleCase(abilitySlug);
                      return (
                        <span key={abilitySlug} className="inline-flex items-center">
                          {idx > 0 && <span className="mr-1.5 text-slate-400">/</span>}
                          <button
                            type="button"
                            onClick={() =>
                              onOpenTab("ability", abilitySlug, abilityName)
                            }
                            className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                          >
                            {abilityName}
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Alternate Forms */}
              {formSlugs.length > 1 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-500 mr-1">
                    Forms:
                  </span>
                  {formSlugs.map((formSlug) => {
                    const formEntry = bundle.pokemon[formSlug];
                    const isCurrent = formSlug === pokemonSlug;
                    const pillLabel = formEntry.form_name ?? formEntry.display_name;
                    return (
                      <button
                        key={formSlug}
                        type="button"
                        onClick={() =>
                          onOpenTab("pokemon", formSlug, formEntry.display_name)
                        }
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition cursor-pointer ${
                          isCurrent
                            ? "border-indigo-600 bg-indigo-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
                        }`}
                      >
                        {pillLabel}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Visual Evolution Tree (to the right of Pokémon info when space permits, otherwise full-width without clipping) */}
          {evolutionTree && (
            <div className="w-full sm:w-fit max-w-full">
              <EvolutionTree
                meta={bundle.meta}
                root={evolutionTree}
                onOpenTab={onOpenTab}
              />
            </div>
          )}
        </div>

        {/* Mobile/Tablet Inline Run Status Strip (< lg; desktop shows full card in right Sidebar) */}
        {runEncounter && runEncounter.pokemonSlug && (
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-200/70 bg-indigo-50/50 px-3 py-2 lg:hidden">
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-slate-900">
                In your run:{" "}
                {runEncounter.nickname.trim() ||
                  bundle.pokemon[runEncounter.pokemonSlug]?.display_name ||
                  runEncounter.pokemonSlug}
              </span>
              <span className="text-slate-600">
                {runEncounter.level !== null ? ` · Lv. ${runEncounter.level}` : ""}
                {" · "}
                {runEncounter.status === "party"
                  ? "Party"
                  : runEncounter.status === "box"
                    ? "Box"
                    : "Dead"}
              </span>
            </div>
            {onEditPokemonSet && (
              <button
                type="button"
                onClick={() => onEditPokemonSet(runEncounter.locationId)}
                className="shrink-0 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50 cursor-pointer"
              >
                Edit set
              </button>
            )}
          </div>
        )}
      </section>

      {/* 2. Middle Two-Column Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Base stats card */}
        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Base stats</h2>
            <div className="mt-3.5 space-y-2.5">
              {STAT_ROWS.map(({ key, label }) => {
                const value = pokemon.base_stats[key];
                const pct = Math.min(100, Math.max(2, (value / STAT_BAR_MAX) * 100));
                const barColor =
                  value < 30
                    ? "bg-red-500"
                    : value < 60
                      ? "bg-orange-500"
                      : value < 90
                        ? "bg-amber-400"
                        : value < 120
                          ? "bg-lime-500"
                          : value < 150
                            ? "bg-emerald-500"
                            : "bg-cyan-500";
                return (
                  <div key={key} className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-sm text-slate-600">
                      {label}
                    </span>
                    <span className="w-9 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">
                      {value}
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center gap-3 pt-1">
                <span className="w-16 shrink-0 text-sm text-slate-500">Total</span>
                <span className="w-9 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">
                  {pokemon.base_stats.bst}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-4 border-t border-slate-100 pt-3.5">
            <div>
              <div className="text-xs text-slate-500">EV yield</div>
              <div className="mt-0.5 text-xs sm:text-sm font-semibold text-slate-900">
                {evYieldText}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Catch rate</div>
              <div className="mt-0.5 text-xs sm:text-sm font-semibold tabular-nums text-slate-900">
                {pokemon.capture_rate}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Growth</div>
              <div className="mt-0.5 text-xs sm:text-sm font-semibold text-slate-900">
                {formatGrowthRate(pokemon.growth_rate)}
              </div>
            </div>
          </div>
        </section>

        {/* Where to find it card */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">
            Where to find it
          </h2>

          {locations.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              Not found in the wild (evolution, starter, gift, or special encounter).
            </p>
          ) : (
            <div className="mt-3 max-h-72 overflow-y-auto overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Location</th>
                    <th className="pb-2 pr-3 font-medium">Method</th>
                    <th className="pb-2 font-medium">Your run</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {locations.map((loc) => {
                    const record = run.encounters[loc.locationId];
                    let statusNode: ReactNode;

                    if (!record) {
                      statusNode = (
                        <span className="font-semibold text-slate-900">
                          Encounter still open
                        </span>
                      );
                    } else if (record.outcome === "caught" && record.pokemonSlug) {
                      const caughtName =
                        bundle.pokemon[record.pokemonSlug]?.display_name ??
                        toTitleCase(record.pokemonSlug);
                      const nickPart = record.nickname
                        ? ` (${record.nickname})`
                        : "";
                      if (record.status === "dead") {
                        statusNode = (
                          <span className="font-medium text-red-600">
                            Caught {caughtName}
                            {nickPart}, dead
                          </span>
                        );
                      } else {
                        statusNode = (
                          <span className="text-slate-700">
                            Caught {caughtName}
                            {nickPart}
                          </span>
                        );
                      }
                    } else if (record.outcome === "missed") {
                      statusNode = (
                        <span className="text-slate-500">Missed encounter</span>
                      );
                    } else {
                      statusNode = (
                        <span className="text-slate-500">Skipped</span>
                      );
                    }

                    return (
                      <tr key={loc.locationId}>
                        <td className="py-2.5 pr-3">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenTab("location", loc.locationId, loc.locationName)
                            }
                            className="text-left font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                          >
                            {loc.locationName}
                          </button>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {loc.methods.map(formatMethodName).join(", ")}
                        </td>
                        <td className="py-2.5">{statusNode}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* 3. Moves card (full width) */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <h2 className="text-base font-semibold text-slate-900">Moves</h2>

          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {moveTabConfig.map((tab) => {
              const isActive = activeMoveTab === tab.key;
              const isEmpty = tab.count === 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  disabled={isEmpty}
                  onClick={() => {
                    setActiveMoveTab(tab.key);
                    setExpandedMobileMoveKey(null);
                  }}
                  className={`shrink-0 min-h-[34px] sm:min-h-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    isActive
                      ? "border-slate-900 bg-slate-900 text-white"
                      : isEmpty
                        ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  }`}
                >
                  {tab.label}{" "}
                  <span
                    className={
                      isActive ? "text-slate-300" : "text-slate-400"
                    }
                  >
                    ({tab.count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {activeMoveRows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            No moves in this learnset category for {bundle.meta.name}.
          </p>
        ) : (
          <>
            {/* Mobile Expandable Move Accordion (< sm) — zero 7-column overflow */}
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 sm:hidden">
              {activeMoveRows.map((row) => {
                const move = bundle.moves[row.moveSlug];
                const moveName = move?.name ?? toTitleCase(row.moveSlug);
                const isExpanded = expandedMobileMoveKey === row.key;

                return (
                  <div key={`mobile-${row.key}`} className={isExpanded ? "bg-indigo-50/40" : ""}>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedMobileMoveKey((prev) =>
                          prev === row.key ? null : row.key,
                        )
                      }
                      aria-expanded={isExpanded}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition active:bg-slate-50 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeMoveTab === "level_up" && row.level !== null && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
                              Lv.{row.level}
                            </span>
                          )}
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {moveName}
                          </span>
                          {move && <TypeBadge type={move.type} size="xs" />}
                          {move && <CategoryBadge category={move.category} />}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          Pow {move?.power ?? "—"} · Acc{" "}
                          {move?.accuracy !== null && move?.accuracy !== undefined
                            ? `${move.accuracy}%`
                            : "—"}{" "}
                          · PP {move?.pp ?? "—"}
                        </div>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                          isExpanded ? "rotate-180 text-indigo-600" : ""
                        }`}
                      />
                    </button>

                    {isExpanded && move && (
                      <div className="space-y-2.5 border-t border-slate-200/70 bg-white/80 px-3 py-3 text-xs">
                        <p className="leading-relaxed text-slate-600">
                          {move.short_effect || "No description available."}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-slate-500">
                            Priority:{" "}
                            <strong className="text-slate-700">
                              {move.priority > 0 ? `+${move.priority}` : move.priority}
                            </strong>{" "}
                            · {learnMethodText(row)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onOpenTab("move", row.moveSlug, move.name)}
                            className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                          >
                            View all learners →
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Tablet & Desktop Table + Detail Grid (sm+) */}
            <div className="hidden grid-cols-1 items-start gap-5 sm:grid lg:grid-cols-3">
              {/* Left (2 cols): Scrollable moves table */}
              <div className="lg:col-span-2 max-h-[460px] overflow-x-auto overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 bg-white border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    {activeMoveTab === "level_up" && (
                      <th className="px-3 py-2.5 font-medium w-12">Lv.</th>
                    )}
                    <th className="px-3 py-2.5 font-medium">Move</th>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 font-medium">Category</th>
                    <th className="px-3 py-2.5 text-left font-medium">Power</th>
                    <th className="px-3 py-2.5 text-left font-medium">Acc.</th>
                    <th className="px-3 py-2.5 text-right font-medium">PP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeMoveRows.map((row) => {
                    const move = bundle.moves[row.moveSlug];
                    const moveName = move?.name ?? toTitleCase(row.moveSlug);
                    const isSelected = selectedRow?.key === row.key;

                    return (
                      <tr
                        key={row.key}
                        onClick={() => setSelectedMoveKey(row.key)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-indigo-50/90"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        {activeMoveTab === "level_up" && (
                          <td className="px-3 py-2.5 tabular-nums text-slate-600">
                            {row.level}
                          </td>
                        )}
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMoveKey(row.key);
                              onOpenTab("move", row.moveSlug, moveName);
                            }}
                            className="text-left font-semibold text-slate-900 hover:text-indigo-700 hover:underline cursor-pointer"
                          >
                            {moveName}
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          {move ? (
                            <TypeBadge type={move.type} size="xs" />
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {move ? CATEGORY_LABELS[move.category] : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-left tabular-nums text-slate-800">
                          {move?.power ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 text-left tabular-nums text-slate-800">
                          {move?.accuracy ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">
                          {move?.pp ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Right (1 col): Sticky Move Detail card (shown above table on sm–lg tablet) */}
            <div className="order-first lg:order-last lg:col-span-1 lg:sticky lg:top-4">
              {selectedRow && selectedMove ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-bold text-slate-900">
                      {selectedMove.name}
                    </h3>
                    <TypeBadge
                      type={selectedMove.type}
                      onClick={() =>
                        onOpenTab(
                          "type",
                          selectedMove.type,
                          toTitleCase(selectedMove.type),
                        )
                      }
                    />
                  </div>

                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {selectedMove.short_effect || "No description available."}
                  </p>

                  <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-200/80 pt-3.5">
                    <div>
                      <div className="text-xs text-slate-500">Category</div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900">
                        {CATEGORY_LABELS[selectedMove.category]}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Power</div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                        {selectedMove.power ?? "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Accuracy</div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                        {selectedMove.accuracy ?? "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">PP</div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                        {selectedMove.pp}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Priority</div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                        {selectedMove.priority > 0
                          ? `+${selectedMove.priority}`
                          : selectedMove.priority}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">
                        {pokemon.display_name} learns it
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900">
                        {learnMethodText(selectedRow)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-slate-200/80 pt-3">
                    <p className="text-xs text-slate-500">
                      Values shown are for {bundle.meta.name}.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab(
                          "move",
                          selectedRow.moveSlug,
                          selectedMove.name,
                        )
                      }
                      className="mt-2 inline-flex items-center text-sm font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                    >
                      View all learners →
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-sm text-slate-500">
                  Select a move from the table to inspect its details.
                </div>
              )}
            </div>
          </div>
          </>
        )}
      </section>
    </div>
  );
}
