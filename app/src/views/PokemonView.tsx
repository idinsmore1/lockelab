import { memo, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { EvolutionTree } from "../components/EvolutionTree";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { formatGrowthRate, formatMethodName, formatStatName, type DerivedDexIndex } from "../data/dex";
import { buildEvolutionTree } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { STAT_KEYS, STAT_LABELS } from "../data/stats";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, MoveCategory, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, RunState, TabKind } from "../types/run";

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

const STAT_ROWS = STAT_KEYS.map((key) => ({ key, label: STAT_LABELS[key] }));
const STAT_BAR_MAX = 180;
const CATEGORY_LABELS: Record<MoveCategory, string> = { physical: "Physical", special: "Special", status: "Status" };
const MOVE_TAB_DEFS: Array<{ key: MoveTabKey; label: string; methodLabel: string }> = [
  { key: "level_up", label: "Level up", methodLabel: "Level-up" },
  { key: "machine", label: "TM and HM", methodLabel: "TM / HM" },
  { key: "tutor", label: "Tutor", methodLabel: "Move Tutor" },
  { key: "egg", label: "Egg", methodLabel: "Egg Move" },
];

const toTitleCase = (slug: string): string => titleCaseSlug(slug, /[-_\s]+/);
const formatDexNumber = (num: number): string => String(num).padStart(3, "0");

const STATUS_PRIORITY: Record<EncounterRecord["status"], number> = { party: 0, box: 1, dead: 2 };

function findRunEncounterForFamily(
  dexIndex: DerivedDexIndex,
  run: RunState,
  pokemonSlug: string,
): EncounterRecord | null {
  const caught = Object.values(run.encounters).filter(
    (rec): rec is EncounterRecord & { pokemonSlug: string } =>
      rec.outcome === "caught" && Boolean(rec.pokemonSlug),
  );
  const byPriority = (a: EncounterRecord, b: EncounterRecord) =>
    STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];

  const exact = caught.filter((rec) => rec.pokemonSlug === pokemonSlug).sort(byPriority);
  if (exact.length > 0) return exact[0];

  const targetRoot = dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  const family = caught
    .filter((rec) => (dexIndex.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug) === targetRoot)
    .sort(byPriority);
  return family[0] ?? null;
}

function getStatBarColor(value: number): string {
  if (value < 30) return "bg-red-500";
  if (value < 60) return "bg-orange-500";
  if (value < 90) return "bg-amber-400";
  if (value < 120) return "bg-lime-500";
  if (value < 150) return "bg-emerald-500";
  return "bg-cyan-500";
}

function getDefaultMoveTab(pokemon: PokemonEntry): MoveTabKey {
  return MOVE_TAB_DEFS.find((t) => pokemon.learnset[t.key].length > 0)?.key ?? "level_up";
}

function buildMoveRows(pokemon: PokemonEntry, tab: MoveTabKey): DisplayMoveRow[] {
  if (tab === "level_up") {
    return [...pokemon.learnset.level_up]
      .sort((a, b) => a.level - b.level || a.move.localeCompare(b.move))
      .map((entry, idx) => ({ key: `lvl-${entry.level}-${entry.move}-${idx}`, moveSlug: entry.move, level: entry.level }));
  }
  const seen = new Set<string>();
  return pokemon.learnset[tab].reduce<DisplayMoveRow[]>((rows, moveSlug) => {
    if (!seen.has(moveSlug)) {
      seen.add(moveSlug);
      rows.push({ key: `${tab}-${moveSlug}`, moveSlug, level: null });
    }
    return rows;
  }, []);
}

function renderLocationStatus(record: EncounterRecord | undefined, bundle: GameBundle): ReactNode {
  if (!record) return <span className="font-semibold text-slate-900">Encounter still open</span>;
  if (record.outcome === "caught" && record.pokemonSlug) {
    const caughtName = bundle.pokemon[record.pokemonSlug]?.display_name ?? toTitleCase(record.pokemonSlug);
    const nickPart = record.nickname ? ` (${record.nickname})` : "";
    return (
      <span className={record.status === "dead" ? "font-medium text-red-600" : "text-slate-700"}>
        Caught {caughtName}{nickPart}{record.status === "dead" ? ", dead" : ""}
      </span>
    );
  }
  return <span className="text-slate-500">{record.outcome === "missed" ? "Missed encounter" : "Skipped"}</span>;
}

/**
 * Detailed Pokédex + live Nuzlocke run context view for a single Pokémon or form.
 */
function PokemonViewImpl({ bundle, dexIndex, run, pokemonSlug, onOpenTab, onEditPokemonSet }: PokemonViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const pokemon = bundle.pokemon[pokemonSlug];
  const [activeMoveTab, setActiveMoveTab] = useState<MoveTabKey>("level_up");
  const [selectedMoveKey, setSelectedMoveKey] = useState<string | null>(null);
  const [expandedMobileMoveKey, setExpandedMobileMoveKey] = useState<string | null>(null);

  useEffect(() => {
    setExpandedMobileMoveKey(null);
    if (!pokemon) return;
    setActiveMoveTab(getDefaultMoveTab(pokemon));
    setSelectedMoveKey(null);
  }, [pokemonSlug, pokemon]);

  const activeMoveRows = useMemo(() => (pokemon ? buildMoveRows(pokemon, activeMoveTab) : []), [pokemon, activeMoveTab]);

  useEffect(() => {
    setSelectedMoveKey((prev) =>
      activeMoveRows.length === 0 ? null : prev && activeMoveRows.some((r) => r.key === prev) ? prev : activeMoveRows[0].key,
    );
  }, [activeMoveRows]);

  const formSlugs = useMemo(() => {
    if (!pokemon || pokemon.other_forms.length === 0) return [];
    return Array.from(new Set([pokemonSlug, ...pokemon.other_forms]))
      .filter((slug) => slug in bundle.pokemon)
      .sort((a, b) => {
        const ea = bundle.pokemon[a];
        const eb = bundle.pokemon[b];
        if (ea.is_default_form !== eb.is_default_form) return ea.is_default_form ? -1 : 1;
        return ea.id - eb.id || ea.display_name.localeCompare(eb.display_name);
      });
  }, [bundle.pokemon, pokemon, pokemonSlug]);

  const evolutionTree = useMemo(
    () => (pokemon ? buildEvolutionTree(bundle, dexIndex, pokemonSlug) : null),
    [bundle, dexIndex, pokemon, pokemonSlug],
  );
  const locations = dexIndex.pokemonLocations[pokemonSlug] ?? [];
  const runEncounter = useMemo(
    () => findRunEncounterForFamily(dexIndex, run, pokemonSlug),
    [dexIndex, run, pokemonSlug],
  );

  if (!pokemon) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-xs">
        Pokémon <span className="font-semibold text-slate-900">{pokemonSlug}</span> was not found in {bundle.meta.name}.
      </div>
    );
  }

  const dexNumberLine =
    pokemon.regional_dex !== null
      ? `${toTitleCase(bundle.meta.region)} #${formatDexNumber(pokemon.regional_dex)}, National #${formatDexNumber(pokemon.species_id)}`
      : `National #${formatDexNumber(pokemon.species_id)}`;

  const evEntries = Object.entries(pokemon.ev_yield).filter(([, value]) => value > 0);
  const evYieldText = evEntries.length > 0 ? evEntries.map(([s, v]) => `${v} ${formatStatName(s)}`).join(", ") : "None";
  const selectedRow = activeMoveRows.find((row) => row.key === selectedMoveKey) ?? activeMoveRows[0] ?? null;
  const selectedMove = selectedRow ? bundle.moves[selectedRow.moveSlug] : undefined;

  const learnMethodText = (row: DisplayMoveRow): string =>
    activeMoveTab === "level_up" && row.level !== null
      ? `Lv. ${row.level}`
      : MOVE_TAB_DEFS.find((t) => t.key === activeMoveTab)?.methodLabel ?? "Egg Move";

  const baseMetaItems = [
    { label: "EV yield", value: evYieldText, tabular: false },
    { label: "Catch rate", value: pokemon.capture_rate, tabular: true },
    { label: "Growth", value: formatGrowthRate(pokemon.growth_rate), tabular: false },
  ];

  const selectedMoveDetails = selectedRow && selectedMove
    ? [
        { label: "Category", value: CATEGORY_LABELS[selectedMove.category], tabular: false },
        { label: "Power", value: selectedMove.power ?? "—", tabular: true },
        { label: "Accuracy", value: selectedMove.accuracy ?? "—", tabular: true },
        { label: "PP", value: selectedMove.pp, tabular: true },
        { label: "Priority", value: selectedMove.priority > 0 ? `+${selectedMove.priority}` : selectedMove.priority, tabular: true },
        { label: `${pokemon.display_name} learns it`, value: learnMethodText(selectedRow), tabular: false },
      ]
    : [];

  return (
    <div className={`flex flex-col ${isCompact ? "gap-3" : "gap-4"}`}>
      {/* 1. Top Hero Header */}
      <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-row items-start gap-3 sm:gap-4">
            <div className="flex h-20 w-20 sm:h-24 sm:w-24 shrink-0 items-center justify-center rounded-xl border border-indigo-200/70 bg-indigo-50/70">
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={72} />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>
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
                      onClick={() => onOpenTab("type", typeSlug, bundle.types[typeSlug]?.name ?? toTitleCase(typeSlug))}
                    />
                  ))}
                </div>

                {pokemon.abilities.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-1.5 text-sm text-slate-600 sm:ml-1">
                    <span className="text-slate-500">{pokemon.abilities.length > 1 ? "Abilities:" : "Ability:"}</span>
                    {pokemon.abilities.map((abilitySlug, idx) => {
                      const abilityName = bundle.abilities[abilitySlug]?.name ?? toTitleCase(abilitySlug);
                      return (
                        <span key={abilitySlug} className="inline-flex items-center">
                          {idx > 0 && <span className="mr-1.5 text-slate-400">/</span>}
                          <button
                            type="button"
                            onClick={() => onOpenTab("ability", abilitySlug, abilityName)}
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
                  <span className="text-xs font-medium text-slate-500 mr-1">Forms:</span>
                  {formSlugs.map((formSlug) => {
                    const formEntry = bundle.pokemon[formSlug];
                    const isCurrent = formSlug === pokemonSlug;
                    return (
                      <button
                        key={formSlug}
                        type="button"
                        onClick={() => onOpenTab("pokemon", formSlug, formEntry.display_name)}
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition cursor-pointer ${
                          isCurrent
                            ? "border-indigo-600 bg-indigo-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
                        }`}
                      >
                        {formEntry.form_name ?? formEntry.display_name}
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
              <EvolutionTree meta={bundle.meta} root={evolutionTree} onOpenTab={onOpenTab} />
            </div>
          )}
        </div>

        {/* Mobile/Tablet Inline Run Status Strip (< lg; desktop shows full card in right Sidebar) */}
        {runEncounter && runEncounter.pokemonSlug && (
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-200/70 bg-indigo-50/50 px-3 py-2 lg:hidden">
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-slate-900">
                In your run: {runEncounter.nickname.trim() || bundle.pokemon[runEncounter.pokemonSlug]?.display_name || runEncounter.pokemonSlug}
              </span>
              <span className="text-slate-600">
                {runEncounter.level !== null ? ` · Lv. ${runEncounter.level}` : ""}
                {" · "}
                {runEncounter.status === "party" ? "Party" : runEncounter.status === "box" ? "Box" : "Dead"}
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
      <div className={`grid grid-cols-1 lg:grid-cols-2 ${isCompact ? "gap-3" : "gap-4"}`}>
        {/* Base stats card */}
        <section className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Base stats</h2>
            <div className={isCompact ? "mt-2.5 space-y-2" : "mt-3.5 space-y-2.5"}>
              {STAT_ROWS.map(({ key, label }) => {
                const value = pokemon.base_stats[key];
                const pct = Math.min(100, Math.max(2, (value / STAT_BAR_MAX) * 100));
                return (
                  <div key={key} className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-sm text-slate-600">{label}</span>
                    <span className="w-9 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">{value}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full transition-all ${getStatBarColor(value)}`} style={{ width: `${pct}%` }} />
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
            {baseMetaItems.map((item) => (
              <div key={item.label}>
                <div className="text-xs text-slate-500">{item.label}</div>
                <div className={`mt-0.5 text-xs sm:text-sm font-semibold text-slate-900 ${item.tabular ? "tabular-nums" : ""}`}>
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Where to find it card */}
        <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
          <h2 className="text-base font-semibold text-slate-900">Where to find it</h2>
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
                  {locations.map((loc) => (
                    <tr key={loc.locationId}>
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          onClick={() => onOpenTab("location", loc.locationId, loc.locationName)}
                          className="text-left font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                        >
                          {loc.locationName}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{loc.methods.map(formatMethodName).join(", ")}</td>
                      <td className="py-2.5">{renderLocationStatus(run.encounters[loc.locationId], bundle)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* 3. Moves card (full width) */}
      <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
        <div className={`flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 ${isCompact ? "mb-3" : "mb-4"}`}>
          <h2 className="text-base font-semibold text-slate-900">Moves</h2>

          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {MOVE_TAB_DEFS.map((tab) => {
              const count = pokemon.learnset[tab.key].length;
              const isActive = activeMoveTab === tab.key;
              const isEmpty = count === 0;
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
                      ? "border-transparent bg-indigo-600 text-white shadow-xs"
                      : isEmpty
                        ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  }`}
                >
                  {tab.label} <span className={isActive ? "text-indigo-100" : "text-slate-400"}>({count})</span>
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
                      onClick={() => setExpandedMobileMoveKey((prev) => (prev === row.key ? null : row.key))}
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
                          <span className="truncate text-sm font-semibold text-slate-900">{moveName}</span>
                          {move && <TypeBadge type={move.type} size="xs" />}
                          {move && <CategoryBadge category={move.category} />}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          Pow {move?.power ?? "—"} · Acc {move?.accuracy != null ? `${move.accuracy}%` : "—"} · PP {move?.pp ?? "—"}
                        </div>
                      </div>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isExpanded ? "rotate-180 text-indigo-600" : ""}`} />
                    </button>

                    {isExpanded && (
                      <div className="space-y-2.5 border-t border-slate-200/70 bg-white/80 px-3 py-3 text-xs">
                        {move ? (
                          <>
                            <p className="leading-relaxed text-slate-600">{move.short_effect || "No description available."}</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <span className="text-[11px] text-slate-500">
                                Priority: <strong className="text-slate-700">{move.priority > 0 ? `+${move.priority}` : move.priority}</strong> · {learnMethodText(row)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onOpenTab("move", row.moveSlug, move.name)}
                                className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                              >
                                View all learners →
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="text-slate-500">
                            Move details are unavailable in {bundle.meta.name}. ({learnMethodText(row)})
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Tablet & Desktop Table + Detail Grid (sm+) */}
            <div className="hidden grid-cols-1 items-start gap-5 sm:grid lg:grid-cols-3">
              <div className="lg:col-span-2 max-h-[460px] overflow-x-auto overflow-y-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-white border-b border-slate-200 text-xs font-medium text-slate-500">
                    <tr>
                      {activeMoveTab === "level_up" && <th className="px-3 py-2.5 font-medium w-12">Lv.</th>}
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
                          className={`cursor-pointer transition-colors ${isSelected ? "bg-indigo-50/90" : "hover:bg-slate-50"}`}
                        >
                          {activeMoveTab === "level_up" && <td className="px-3 py-2.5 tabular-nums text-slate-600">{row.level}</td>}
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
                          <td className={`${isCompact ? "px-3 py-2" : "px-3 py-2.5"}`}>
                            {move ? <TypeBadge type={move.type} size="xs" /> : <span className="text-xs text-slate-400">—</span>}
                          </td>
                          <td className={`${isCompact ? "px-3 py-2" : "px-3 py-2.5"}`}>
                            {move ? <CategoryBadge category={move.category} /> : <span className="text-xs text-slate-400">—</span>}
                          </td>
                          <td className={`${isCompact ? "px-3 py-2" : "px-3 py-2.5"} text-left tabular-nums text-slate-800`}>{move?.power ?? "—"}</td>
                          <td className={`${isCompact ? "px-3 py-2" : "px-3 py-2.5"} text-left tabular-nums text-slate-800`}>{move?.accuracy ?? "—"}</td>
                          <td className={`${isCompact ? "px-3 py-2" : "px-3 py-2.5"} text-right tabular-nums text-slate-800`}>{move?.pp ?? "—"}</td>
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
                      <h3 className="text-lg font-bold text-slate-900">{selectedMove.name}</h3>
                      <TypeBadge
                        type={selectedMove.type}
                        onClick={() => onOpenTab("type", selectedMove.type, bundle.types[selectedMove.type]?.name ?? toTitleCase(selectedMove.type))}
                      />
                      <CategoryBadge category={selectedMove.category} />
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">
                      {selectedMove.short_effect || "No description available."}
                    </p>
                    <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-200/80 pt-3.5">
                      {selectedMoveDetails.map((detail) => (
                        <div key={detail.label}>
                          <div className="text-xs text-slate-500">{detail.label}</div>
                          <div className={`mt-0.5 text-sm font-semibold text-slate-900 ${detail.tabular ? "tabular-nums" : ""}`}>
                            {detail.value}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 border-t border-slate-200/80 pt-3">
                      <p className="text-xs text-slate-500">Values shown are for {bundle.meta.name}.</p>
                      <button
                        type="button"
                        onClick={() => onOpenTab("move", selectedRow.moveSlug, selectedMove.name)}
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

/** Memoised: re-renders only when its props change, not on every shell update. */
export const PokemonView = memo(PokemonViewImpl);
