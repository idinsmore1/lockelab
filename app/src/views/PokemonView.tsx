import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { EvolutionTree } from "../components/EvolutionTree";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, HoverTooltip, NotFoundCard, StatBar, StatusPill, type StatusPillTone } from "../components/ui";
import { formatGrowthRate, formatMethodName, formatStatName, type DerivedDexIndex } from "../data/dex";
import { buildEvolutionTree } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { STAT_KEYS, STAT_LABELS } from "../data/stats";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { getLocationDisplayName } from "../state/runQueries";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle, MoveCategory, MoveEntry, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, PokemonStatus, RunState, TabKind } from "../types/run";
import { PokemonViewVariants } from "../prototype/PokemonViewVariants";
import { usePrototype } from "../prototype/prototypeContext";

export interface PokemonViewProps {
  bundle: GameBundle; dexIndex: DerivedDexIndex; run: RunState; pokemonSlug: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenInRoster?: (locationId: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
}

type MoveTabKey = "level_up" | "machine" | "tutor" | "egg";
interface DisplayMoveRow { key: string; moveSlug: string; level: number | null; move?: MoveEntry; moveName: string; }

const CATEGORY_LABELS: Record<MoveCategory, string> = { physical: "Physical", special: "Special", status: "Status" };
const MOVE_TAB_DEFS: Array<{ key: MoveTabKey; label: string; methodLabel: string }> = [
  { key: "level_up", label: "Level up", methodLabel: "Level-up" },
  { key: "machine", label: "TM and HM", methodLabel: "TM / HM" },
  { key: "tutor", label: "Tutor", methodLabel: "Move Tutor" },
  { key: "egg", label: "Egg", methodLabel: "Egg Move" },
];
const STATUS_PRIORITY: Record<PokemonStatus, number> = { party: 0, box: 1, dead: 2, released: 3 };
const STATUS_META: Record<PokemonStatus, { label: string; tone: StatusPillTone }> = {
  party: { label: "Party", tone: "indigo" },
  box: { label: "Box", tone: "emerald" },
  dead: { label: "Dead", tone: "rose" },
  released: { label: "Released", tone: "amber" },
};
const MOBILE_MOVE_ROW_CV_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 60px",
};
const toTitle = (slug: string): string => titleCaseSlug(slug, /[-_\s]+/);
const pad3 = (n: number): string => String(n).padStart(3, "0");

type CaughtEncounter = EncounterRecord & { pokemonSlug: string };

function findRunEncountersForFamily(dexIndex: DerivedDexIndex, run: RunState, slug: string): CaughtEncounter[] {
  const root = dexIndex.familyRootByPokemon[slug] ?? slug;
  return Object.values(run.encounters)
    .filter((r): r is CaughtEncounter => r.outcome === "caught" && Boolean(r.pokemonSlug))
    .filter((r) => r.pokemonSlug === slug || (dexIndex.familyRootByPokemon[r.pokemonSlug] ?? r.pokemonSlug) === root)
    .sort((a, b) => {
      const aExact = a.pokemonSlug === slug ? 0 : 1;
      const bExact = b.pokemonSlug === slug ? 0 : 1;
      return aExact - bExact || STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    });
}

function buildMoveRows(pokemon: PokemonEntry, tab: MoveTabKey, moves: Record<string, MoveEntry>): DisplayMoveRow[] {
  const make = (key: string, moveSlug: string, level: number | null): DisplayMoveRow => ({ key, moveSlug, level, move: moves[moveSlug], moveName: moves[moveSlug]?.name ?? toTitle(moveSlug) });
  if (tab === "level_up") return [...pokemon.learnset.level_up].sort((a, b) => a.level - b.level || a.move.localeCompare(b.move)).map((e, i) => make(`lvl-${e.level}-${e.move}-${i}`, e.move, e.level));
  const seen = new Set<string>();
  return pokemon.learnset[tab].reduce<DisplayMoveRow[]>((acc, s) => (!seen.has(s) && seen.add(s) ? [...acc, make(`${tab}-${s}`, s, null)] : acc), []);
}

function renderLocationStatus(rec: EncounterRecord | undefined, bundle: GameBundle): ReactNode {
  if (!rec) return <span className="font-semibold text-slate-900">Encounter still open</span>;
  if (rec.outcome === "caught" && rec.pokemonSlug) {
    const name = bundle.pokemon[rec.pokemonSlug]?.display_name ?? toTitle(rec.pokemonSlug);
    return <span className={rec.status === "dead" ? "font-medium text-red-600" : rec.status === "released" ? "font-medium text-amber-700" : "text-slate-700"}>Caught {name}{rec.nickname ? ` (${rec.nickname})` : ""}{rec.status === "dead" ? ", dead" : rec.status === "released" ? ", released" : ""}</span>;
  }
  return <span className="text-slate-500">{rec.outcome === "missed" ? "Missed encounter" : "Skipped"}</span>;
}

function MetaGrid({ items, colsClass, valueClass }: { items: Array<{ label: string; value: string | number; tabular?: boolean }>; colsClass: string; valueClass: string }): ReactElement {
  return <div className={`grid ${colsClass}`}>{items.map((d) => <div key={d.label}><div className="text-xs text-slate-500">{d.label}</div><div className={`mt-0.5 font-semibold text-slate-900 ${valueClass} ${d.tabular ? "tabular-nums" : ""}`}>{d.value}</div></div>)}</div>;
}

function PokemonViewImpl({ bundle, dexIndex, run, pokemonSlug, onOpenTab, onOpenInRoster, onEditPokemonSet }: PokemonViewProps): ReactElement {
  const isCompact = useIsCompact();
  const isDesktop = useMediaQuery("(min-width: 640px)");
  const pokemon = bundle.pokemon[pokemonSlug];
  const [activeMoveTab, setActiveMoveTab] = useState<MoveTabKey>("level_up");
  const [selectedMoveKey, setSelectedMoveKey] = useState<string | null>(null);
  const [expandedMobileMoveKey, setExpandedMobileMoveKey] = useState<string | null>(null);

  useEffect(() => { setExpandedMobileMoveKey(null); if (!pokemon) return; setActiveMoveTab(MOVE_TAB_DEFS.find((t) => pokemon.learnset[t.key].length > 0)?.key ?? "level_up"); setSelectedMoveKey(null); }, [pokemonSlug, pokemon]);

  const activeMoveRows = useMemo(() => (pokemon ? buildMoveRows(pokemon, activeMoveTab, bundle.moves) : []), [pokemon, activeMoveTab, bundle.moves]);
  useEffect(() => { setSelectedMoveKey((prev) => (activeMoveRows.length === 0 ? null : prev && activeMoveRows.some((r) => r.key === prev) ? prev : activeMoveRows[0].key)); }, [activeMoveRows]);

  const formSlugs = useMemo(() => !pokemon || pokemon.other_forms.length === 0 ? [] : Array.from(new Set([pokemonSlug, ...pokemon.other_forms])).filter((s) => s in bundle.pokemon).sort((a, b) => {
    const ea = bundle.pokemon[a], eb = bundle.pokemon[b];
    return ea.is_default_form !== eb.is_default_form ? (ea.is_default_form ? -1 : 1) : ea.id - eb.id || ea.display_name.localeCompare(eb.display_name);
  }), [bundle.pokemon, pokemon, pokemonSlug]);

  const evolutionTree = useMemo(() => (pokemon ? buildEvolutionTree(bundle, dexIndex, pokemonSlug) : null), [bundle, dexIndex, pokemon, pokemonSlug]);
  const locations = dexIndex.pokemonObtainableLocations[pokemonSlug] ?? [];
  const runEncounters = useMemo(() => findRunEncountersForFamily(dexIndex, run, pokemonSlug), [dexIndex, run, pokemonSlug]);

  if (!pokemon) return <NotFoundCard entityLabel="Pokémon" slug={pokemonSlug} gameName={bundle.meta.name} />;

  const dexLine = pokemon.regional_dex !== null
    ? `${toTitle(bundle.meta.region)} #${pad3(pokemon.regional_dex)}, National #${pad3(pokemon.species_id)}`
    : `National #${pad3(pokemon.species_id)}`;
  const evEntries = Object.entries(pokemon.ev_yield).filter(([, v]) => v > 0);
  const selectedRow = activeMoveRows.find((r) => r.key === selectedMoveKey) ?? activeMoveRows[0] ?? null;
  const selectedMove = selectedRow?.move;
  const learnMethodText = (row: DisplayMoveRow): string =>
    activeMoveTab === "level_up" && row.level !== null ? `Lv. ${row.level}` : MOVE_TAB_DEFS.find((t) => t.key === activeMoveTab)?.methodLabel ?? "Egg Move";
  const baseMeta = [
    { label: "EV yield", value: evEntries.length > 0 ? evEntries.map(([s, v]) => `${v} ${formatStatName(s)}`).join(", ") : "None" },
    { label: "Catch rate", value: pokemon.capture_rate, tabular: true },
    { label: "Growth", value: formatGrowthRate(pokemon.growth_rate) },
  ];
  const moveMeta = selectedRow && selectedMove ? [
    { label: "Category", value: CATEGORY_LABELS[selectedMove.category] }, { label: "Power", value: selectedMove.power ?? "—", tabular: true },
    { label: "Accuracy", value: selectedMove.accuracy ?? "—", tabular: true }, { label: "PP", value: selectedMove.pp, tabular: true },
    { label: "Priority", value: selectedMove.priority > 0 ? `+${selectedMove.priority}` : selectedMove.priority, tabular: true },
    { label: `${pokemon.display_name} learns it`, value: learnMethodText(selectedRow) },
  ] : [];
  const cell = isCompact ? "px-3 py-2" : "px-3 py-2.5";

  return (
    <div className={`flex flex-col ${isCompact ? "gap-3" : "gap-4"}`}>
      <Card compact={isCompact}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-[1_1_15rem] flex-row items-start gap-3 sm:gap-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-indigo-200/70 bg-indigo-50/70 sm:h-24 sm:w-24"><PokemonSprite meta={bundle.meta} pokemon={pokemon} size={72} /></div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{pokemon.display_name}</h1>
                <span className="text-xs text-slate-500 sm:text-sm">{dexLine}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">{pokemon.types.map((t) => <TypeBadge key={t} type={t} onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? toTitle(t))} />)}</div>
                {pokemon.abilities.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-1.5 text-sm text-slate-600 sm:ml-1">
                    <span className="text-slate-500">{pokemon.abilities.length > 1 ? "Abilities:" : "Ability:"}</span>
                    {pokemon.abilities.map((abSlug, idx) => {
                      const abEntry = bundle.abilities[abSlug];
                      const abName = abEntry?.name ?? toTitle(abSlug);
                      return (
                        <span key={abSlug} className="inline-flex items-center">
                          {idx > 0 && <span className="mr-1.5 text-slate-400">/</span>}
                          <HoverTooltip heading={abName} text={abEntry?.short_effect}>
                            <button type="button" onClick={() => onOpenTab("ability", abSlug, abName)} className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-900">{abName}</button>
                          </HoverTooltip>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
              {formSlugs.length > 1 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-medium text-slate-500">Forms:</span>
                  {formSlugs.map((formSlug) => (
                    <button key={formSlug} type="button" onClick={() => onOpenTab("pokemon", formSlug, bundle.pokemon[formSlug].display_name)}
                      className={`cursor-pointer rounded-md border px-2.5 py-0.5 text-xs font-medium transition ${formSlug === pokemonSlug ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"}`}>
                      {bundle.pokemon[formSlug].form_name ?? bundle.pokemon[formSlug].display_name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {evolutionTree && <div className="w-full max-w-full sm:w-fit"><EvolutionTree meta={bundle.meta} root={evolutionTree} onOpenTab={onOpenTab} /></div>}
        </div>
        {runEncounters.length > 0 && (
          <div className="mt-3.5 rounded-lg border border-indigo-200/70 bg-indigo-50/50 px-3 py-2.5">
            <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-indigo-700 uppercase">
              In your run{runEncounters.length > 1 ? ` (${runEncounters.length})` : ""}
            </div>
            <div className="divide-y divide-indigo-200/60">
              {runEncounters.map((enc) => {
                const encPokemon = bundle.pokemon[enc.pokemonSlug];
                const speciesName = encPokemon?.display_name ?? toTitle(enc.pokemonSlug);
                const trimmedNickname = enc.nickname.trim();
                const primaryLabel = trimmedNickname || speciesName;
                const statusMeta = STATUS_META[enc.status];
                const locationName = getLocationDisplayName(bundle, run, enc.locationId);
                return (
                  <div
                    key={enc.locationId}
                    className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {encPokemon && <PokemonBoxIcon pokemon={encPokemon} className="h-8 w-9 shrink-0" />}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                          <span className="truncate font-semibold text-slate-900">{primaryLabel}</span>
                          {trimmedNickname && <span className="truncate text-slate-500">({speciesName})</span>}
                          <StatusPill tone={statusMeta.tone} size="xs">{statusMeta.label}</StatusPill>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
                          {enc.level !== null && <span className="tabular-nums">Lv. {enc.level}</span>}
                          {enc.level !== null && <span aria-hidden="true">·</span>}
                          <span className="truncate">{locationName}</span>
                        </div>
                      </div>
                    </div>
                    {(onEditPokemonSet || onOpenInRoster) && (
                      <div className="flex shrink-0 items-center gap-1.5 sm:pl-2">
                        {onEditPokemonSet && (
                          <button
                            type="button"
                            onClick={() => onEditPokemonSet(enc.locationId)}
                            className={`cursor-pointer rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-50 sm:py-1 ${FOCUS_RING}`}
                          >
                            Edit set
                          </button>
                        )}
                        {onOpenInRoster && (
                          <button
                            type="button"
                            onClick={() => onOpenInRoster(enc.locationId)}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-600 bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-700 sm:py-1 ${FOCUS_RING}`}
                          >
                            View in Roster
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <div className={`grid grid-cols-1 lg:grid-cols-2 ${isCompact ? "gap-3" : "gap-4"}`}>
        <Card compact={isCompact} className="flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Base stats</h2>
            <div className={isCompact ? "mt-2.5 space-y-2" : "mt-3.5 space-y-2.5"}>
              {STAT_KEYS.map((key) => <StatBar key={key} label={STAT_LABELS[key]} value={pokemon.base_stats[key]} />)}
              <div className="flex items-center gap-2 pt-1 text-xs"><span className="w-20 shrink-0 font-medium text-slate-500">Total</span><span className="w-8 shrink-0 text-right font-mono font-semibold text-slate-900 tabular-nums">{pokemon.base_stats.bst}</span></div>
            </div>
          </div>
          <div className="mt-4 border-t border-slate-100 pt-3.5"><MetaGrid items={baseMeta} colsClass="grid-cols-3 gap-2 sm:gap-4" valueClass="text-xs sm:text-sm" /></div>
        </Card>

        <Card compact={isCompact}>
          <h2 className="text-base font-semibold text-slate-900">Where to find it</h2>
          {locations.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">Not found in the wild (starter, gift, or special encounter).</p>
          ) : (
            <div className="mt-3 max-h-72 overflow-x-auto overflow-y-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead><tr className="border-b border-slate-200 text-xs font-medium text-slate-500"><th className="pr-3 pb-2 font-medium">Location</th><th className="pr-3 pb-2 font-medium">Method</th><th className="pb-2 font-medium">Your run</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {locations.map((loc) => (
                    <tr key={loc.locationId}>
                      <td className="py-2.5 pr-3"><button type="button" onClick={() => onOpenTab("location", loc.locationId, loc.locationName)} className="cursor-pointer text-left font-medium text-indigo-700 hover:text-indigo-900">{loc.locationName}</button></td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          <span>{loc.methods.map(formatMethodName).join(", ")}</span>
                          {!loc.isDirect && loc.viaPokemonSlugs.length > 0 && (
                            <span className="inline-flex flex-wrap items-center gap-1 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                              <span>via</span>
                              {loc.viaPokemonSlugs.map((preSlug, idx) => {
                                const preName = bundle.pokemon[preSlug]?.display_name ?? toTitle(preSlug);
                                return (
                                  <span key={preSlug} className="inline-flex items-center">
                                    {idx > 0 && <span className="mr-1 text-slate-400">/</span>}
                                    <button
                                      type="button"
                                      onClick={() => onOpenTab("pokemon", preSlug, preName)}
                                      className="cursor-pointer font-semibold text-indigo-700 hover:text-indigo-900"
                                    >
                                      {preName}
                                    </button>
                                  </span>
                                );
                              })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5">{renderLocationStatus(run.encounters[loc.locationId], bundle)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card compact={isCompact}>
        <div className={`flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 ${isCompact ? "mb-3" : "mb-4"}`}>
          <h2 className="text-base font-semibold text-slate-900">Moves</h2>
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {MOVE_TAB_DEFS.map((tab) => {
              const count = pokemon.learnset[tab.key].length, isActive = activeMoveTab === tab.key, isEmpty = count === 0;
              return (
                <button key={tab.key} type="button" disabled={isEmpty} onClick={() => { setActiveMoveTab(tab.key); setExpandedMobileMoveKey(null); }}
                  className={`min-h-[34px] shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition sm:min-h-0 ${isActive ? "border-transparent bg-indigo-600 text-white shadow-xs" : isEmpty ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400" : "cursor-pointer border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  {tab.label} <span className={isActive ? "text-indigo-100" : "text-slate-400"}>({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {activeMoveRows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No moves in this learnset category for {bundle.meta.name}.</p>
        ) : !isDesktop ? (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {activeMoveRows.map((row) => {
              const { move, moveName } = row, isExpanded = expandedMobileMoveKey === row.key;
              return (
                <div
                  key={`mobile-${row.key}`}
                  style={activeMoveRows.length > 24 && !isExpanded ? MOBILE_MOVE_ROW_CV_STYLE : undefined}
                  className={isExpanded ? "bg-indigo-50/40" : ""}
                >
                  <button type="button" aria-expanded={isExpanded} onClick={() => setExpandedMobileMoveKey((p) => (p === row.key ? null : row.key))} className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition active:bg-slate-50">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeMoveTab === "level_up" && row.level !== null && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">Lv.{row.level}</span>}
                        <span className="truncate text-sm font-semibold text-slate-900">{moveName}</span>
                        {move && <TypeBadge type={move.type} size="xs" />}
                        {move && <CategoryBadge category={move.category} />}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">Pow {move?.power ?? "—"} · Acc {move?.accuracy != null ? `${move.accuracy}%` : "—"} · PP {move?.pp ?? "—"}</div>
                    </div>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isExpanded ? "rotate-180 text-indigo-600" : ""}`} />
                  </button>
                  {isExpanded && (
                    <div className="space-y-2.5 border-t border-slate-200/70 bg-white/80 px-3 py-3 text-xs">
                      {move ? (
                        <>
                          <p className="leading-relaxed text-slate-600">{move.short_effect || "No description available."}</p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-slate-500">Priority: <strong className="text-slate-700">{move.priority > 0 ? `+${move.priority}` : move.priority}</strong> · {learnMethodText(row)}</span>
                            <button type="button" onClick={() => onOpenTab("move", row.moveSlug, move.name)} className="cursor-pointer font-semibold text-indigo-700 hover:text-indigo-900">View all learners →</button>
                          </div>
                        </>
                      ) : <p className="text-slate-500">Move details are unavailable in {bundle.meta.name}. ({learnMethodText(row)})</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
            <div className="max-h-[460px] overflow-x-auto overflow-y-auto rounded-lg border border-slate-200 lg:col-span-2">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-white text-xs font-medium text-slate-500">
                  <tr>{activeMoveTab === "level_up" && <th className="w-12 px-3 py-2.5 font-medium">Lv.</th>}<th className="px-3 py-2.5 font-medium">Move</th><th className="px-3 py-2.5 font-medium">Type</th><th className="px-3 py-2.5 font-medium">Category</th><th className="px-3 py-2.5 text-left font-medium">Power</th><th className="px-3 py-2.5 text-left font-medium">Acc.</th><th className="px-3 py-2.5 text-right font-medium">PP</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeMoveRows.map((row) => (
                    <tr key={row.key} onClick={() => setSelectedMoveKey(row.key)} className={`cursor-pointer transition-colors ${selectedRow?.key === row.key ? "bg-indigo-50/90" : "hover:bg-slate-50"}`}>
                      {activeMoveTab === "level_up" && <td className="px-3 py-2.5 text-slate-600 tabular-nums">{row.level}</td>}
                      <td className="px-3 py-2.5"><button type="button" onClick={(e) => { e.stopPropagation(); setSelectedMoveKey(row.key); onOpenTab("move", row.moveSlug, row.moveName); }} className="cursor-pointer text-left font-semibold text-slate-900 hover:text-indigo-700">{row.moveName}</button></td>
                      <td className={cell}>{row.move ? <TypeBadge type={row.move.type} size="xs" /> : <span className="text-xs text-slate-400">—</span>}</td>
                      <td className={cell}>{row.move ? <CategoryBadge category={row.move.category} /> : <span className="text-xs text-slate-400">—</span>}</td>
                      <td className={`${cell} text-left text-slate-800 tabular-nums`}>{row.move?.power ?? "—"}</td>
                      <td className={`${cell} text-left text-slate-800 tabular-nums`}>{row.move?.accuracy ?? "—"}</td>
                      <td className={`${cell} text-right text-slate-800 tabular-nums`}>{row.move?.pp ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="order-first lg:sticky lg:top-[6.75rem] lg:order-last lg:col-span-1">
              {selectedRow && selectedMove ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold text-slate-900">{selectedMove.name}</h3><TypeBadge type={selectedMove.type} onClick={() => onOpenTab("type", selectedMove.type, bundle.types[selectedMove.type]?.name ?? toTitle(selectedMove.type))} /><CategoryBadge category={selectedMove.category} /></div>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{selectedMove.short_effect || "No description available."}</p>
                  <div className="mt-4 border-t border-slate-200/80 pt-3.5"><MetaGrid items={moveMeta} colsClass="grid-cols-2 gap-x-4 gap-y-3" valueClass="text-sm" /></div>
                  <div className="mt-4 border-t border-slate-200/80 pt-3"><p className="text-xs text-slate-500">Values shown are for {bundle.meta.name}.</p><button type="button" onClick={() => onOpenTab("move", selectedRow.moveSlug, selectedMove.name)} className="mt-2 inline-flex cursor-pointer items-center text-sm font-medium text-indigo-700 hover:text-indigo-900">View all learners →</button></div>
                </div>
              ) : <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-sm text-slate-500">Select a move from the table to inspect its details.</div>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export const PokemonView = memo(function PokemonViewRouter(props: PokemonViewProps): ReactElement {
  const { variant } = usePrototype();
  if (import.meta.env.DEV && variant !== "orig") {
    return <PokemonViewVariants {...props} variant={variant} />;
  }
  return <PokemonViewImpl {...props} />;
});
