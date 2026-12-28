import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { ArrowRight, ChevronDown, MapPin, Sparkles } from "lucide-react";
import { EvolutionTree } from "../components/EvolutionTree";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import {
  Card,
  FOCUS_RING,
  HoverTooltip,
  NotFoundCard,
  SearchFilterBar,
  SegmentedControl,
  StatBar,
  StatusPill,
  formatMoveTooltip,
  type StatusPillTone,
} from "../components/ui";
import { formatGrowthRate, formatMethodName, formatStatName, type DerivedDexIndex, type PokemonObtainableLocationAppearance } from "../data/dex";
import { buildEvolutionTree, type EvolutionTreeNode } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { STAT_KEYS, STAT_LABELS, STAT_SHORT_LABELS } from "../data/stats";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { getLocationDisplayName } from "../state/runQueries";
import { useIsCompact, useIsLab } from "../state/settingsStore";
import type { GameBundle, MoveCategory, MoveEntry, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, PokemonStatus, RunState, TabKind } from "../types/run";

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

const LAB_STATUS_CHIP_CLS: Record<PokemonStatus, string> = {
  party: "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-300",
  box: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  dead: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-300",
  released: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300",
};

type LabMobileTab = "overview" | "moves" | "locations";

function getLabStatBarColor(value: number): string {
  if (value >= 120) return "#10b981";
  if (value >= 90) return "#3b82f6";
  if (value >= 65) return "#f59e0b";
  return "#f43f5e";
}

function formatLevelRange(minLevel: number, maxLevel: number): string | null {
  if (minLevel <= 0 && maxLevel <= 0) return null;
  if (minLevel === maxLevel || maxLevel <= 0) return `Lv. ${minLevel}`;
  if (minLevel <= 0) return `Lv. ${maxLevel}`;
  return `Lv. ${minLevel}–${maxLevel}`;
}

function renderLabLocationStatusChip(rec: EncounterRecord | undefined, bundle: GameBundle): ReactElement {
  if (!rec) {
    return (
      <span className="shrink-0 rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ce-text-muted)]">
        Open
      </span>
    );
  }
  if (rec.outcome === "caught" && rec.pokemonSlug) {
    const speciesName = bundle.pokemon[rec.pokemonSlug]?.display_name ?? toTitle(rec.pokemonSlug);
    const status = STATUS_META[rec.status];
    return (
      <span className={`inline-flex max-w-[140px] shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${LAB_STATUS_CHIP_CLS[rec.status]}`}>
        <span className="truncate">{rec.nickname.trim() || speciesName}</span>
        <span className="shrink-0 opacity-75">· {status.label}</span>
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ce-text-muted)]">
      {rec.outcome === "missed" ? "Missed" : "Skipped"}
    </span>
  );
}

function LabRunBookmarkStrip({
  bundle,
  run,
  runEncounters,
  onOpenInRoster,
  onEditPokemonSet,
}: {
  bundle: GameBundle;
  run: RunState;
  runEncounters: CaughtEncounter[];
  onOpenInRoster?: (locationId: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
}): ReactElement | null {
  if (runEncounters.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5" data-testid="lab-in-your-run">
      {runEncounters.map((enc) => {
        const encPokemon = bundle.pokemon[enc.pokemonSlug];
        const speciesName = encPokemon?.display_name ?? toTitle(enc.pokemonSlug);
        const primaryLabel = enc.nickname.trim() || speciesName;
        const statusLabel = STATUS_META[enc.status].label;
        const locationName = getLocationDisplayName(bundle, run, enc.locationId);
        const summary = enc.level !== null ? `${primaryLabel} · Lv.${enc.level}` : primaryLabel;
        const tooltip = `${primaryLabel} (${speciesName}) · ${statusLabel}${enc.level !== null ? ` · Lv.${enc.level}` : ""} · ${locationName}`;

        return (
          <div
            key={enc.locationId}
            title={tooltip}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--ce-accent-border)] border-l-[3px] border-l-[var(--ce-accent)] bg-[var(--ce-accent-soft)] px-2 py-1 text-[11px] leading-none"
          >
            <span className="shrink-0 text-[10px] font-bold tracking-wider text-[var(--ce-accent-text)] uppercase">
              In Your Run
            </span>
            <span className="min-w-0 truncate font-bold text-[var(--ce-text)] tabular-nums">
              {summary}
            </span>
            {onEditPokemonSet && (
              <button
                type="button"
                onClick={() => onEditPokemonSet(enc.locationId)}
                title={`Edit set for ${primaryLabel}`}
                className={`shrink-0 cursor-pointer rounded px-0.5 text-[10px] font-semibold text-[var(--ce-text-muted)] transition hover:text-[var(--ce-text)] hover:underline ${FOCUS_RING}`}
              >
                Edit
              </button>
            )}
            {onOpenInRoster && (
              <button
                type="button"
                onClick={() => onOpenInRoster(enc.locationId)}
                className={`shrink-0 cursor-pointer rounded px-0.5 font-semibold text-[var(--ce-accent-text)] hover:underline ${FOCUS_RING}`}
              >
                Roster →
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface LabPokemonDeskProps {
  bundle: GameBundle;
  run: RunState;
  pokemon: PokemonEntry;
  pokemonSlug: string;
  isCompact: boolean;
  formSlugs: string[];
  evolutionTree: EvolutionTreeNode | null;
  locations: PokemonObtainableLocationAppearance[];
  runEncounters: CaughtEncounter[];
  activeMoveTab: MoveTabKey;
  setActiveMoveTab: (tab: MoveTabKey) => void;
  activeMoveRows: DisplayMoveRow[];
  filteredMoveRows: DisplayMoveRow[];
  moveQuery: string;
  setMoveQuery: (q: string) => void;
  categoryFilter: MoveCategory | "all";
  setCategoryFilter: (cat: MoveCategory | "all") => void;
  mobileTab: LabMobileTab;
  setMobileTab: (tab: LabMobileTab) => void;
  onOpenTab: PokemonViewProps["onOpenTab"];
  onOpenInRoster?: PokemonViewProps["onOpenInRoster"];
  onEditPokemonSet?: PokemonViewProps["onEditPokemonSet"];
}

function LabPokemonDesk({
  bundle,
  run,
  pokemon,
  pokemonSlug,
  isCompact,
  formSlugs,
  evolutionTree,
  locations,
  runEncounters,
  activeMoveTab,
  setActiveMoveTab,
  activeMoveRows,
  filteredMoveRows,
  moveQuery,
  setMoveQuery,
  categoryFilter,
  setCategoryFilter,
  mobileTab,
  setMobileTab,
  onOpenTab,
  onOpenInRoster,
  onEditPokemonSet,
}: LabPokemonDeskProps): ReactElement {
  const evEntries = Object.entries(pokemon.ev_yield).filter(([, v]) => v > 0);
  const dexLabel = pokemon.regional_dex !== null
    ? `${toTitle(bundle.meta.region)} #${pad3(pokemon.regional_dex)} · National #${pad3(pokemon.species_id)}`
    : `National #${pad3(pokemon.species_id)}`;
  const pad = isCompact ? "p-3" : "p-3 xl:p-3.5";
  const hasFilters = Boolean(moveQuery.trim()) || categoryFilter !== "all";

  return (
    <div className={isCompact ? "space-y-2.5 xl:space-y-3" : "space-y-3 xl:space-y-4"}>
      <div className="lg:hidden">
        <SegmentedControl<LabMobileTab>
          ariaLabel="Pokémon detail sections"
          value={mobileTab}
          onChange={setMobileTab}
          gridCols={3}
          fullWidth
          options={[
            { value: "overview", label: "Overview" },
            { value: "moves", label: `Moves (${activeMoveRows.length})` },
            { value: "locations", label: `Locations (${locations.length})` },
          ]}
        />
      </div>

      <div
        data-testid="pokemon-specimen-desk"
        className={`grid grid-cols-1 items-stretch ${
          isCompact ? "gap-2.5 xl:gap-3" : "gap-3 xl:gap-4"
        } lg:grid-cols-[244px_minmax(0,1fr)_minmax(0,1.08fr)] xl:grid-cols-[288px_minmax(0,1fr)_minmax(0,1.08fr)]`}
      >
        {/* Col 1: Specimen Profile */}
        <aside
          className={`ce-sheet min-w-0 flex-col space-y-3.5 ${pad} ${
            mobileTab === "overview" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="flex flex-col items-center space-y-2 text-center">
            <div className="ce-well flex h-24 w-24 items-center justify-center rounded-xl xl:h-28 xl:w-28">
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={80} />
            </div>
            <div>
              <div className="text-[11px] font-semibold tracking-wide text-[var(--ce-text-muted)] tabular-nums">
                {dexLabel}
              </div>
              <h1 className="text-2xl leading-tight font-bold tracking-tight text-[var(--ce-text)]">
                {pokemon.display_name}
              </h1>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5">
              {pokemon.types.map((t) => (
                <TypeBadge key={t} type={t} onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? toTitle(t))} />
              ))}
            </div>
            {formSlugs.length > 1 && (
              <div className="flex flex-wrap justify-center gap-1 pt-0.5">
                {formSlugs.map((formSlug) => {
                  const active = formSlug === pokemonSlug;
                  return (
                    <button
                      key={formSlug}
                      type="button"
                      onClick={() => onOpenTab("pokemon", formSlug, bundle.pokemon[formSlug].display_name)}
                      className={`min-h-[32px] cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition sm:min-h-0 ${FOCUS_RING} ${
                        active
                          ? "border-[var(--ce-accent)] bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]"
                          : "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text)] hover:border-[var(--ce-accent)]"
                      }`}
                    >
                      {bundle.pokemon[formSlug].form_name ?? bundle.pokemon[formSlug].display_name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {pokemon.abilities.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--ce-border)] pt-3">
              <div className="text-[11px] font-semibold tracking-wide text-[var(--ce-text-muted)]">
                {pokemon.abilities.length > 1 ? "Abilities" : "Ability"}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pokemon.abilities.map((abSlug) => {
                  const ab = bundle.abilities[abSlug];
                  const abName = ab?.name ?? toTitle(abSlug);
                  return (
                    <HoverTooltip key={abSlug} heading={abName} text={ab?.short_effect}>
                      <button
                        type="button"
                        onClick={() => onOpenTab("ability", abSlug, abName)}
                        className={`ce-btn-secondary min-h-[36px] cursor-pointer px-2 py-1 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}`}
                      >
                        {abName}
                      </button>
                    </HoverTooltip>
                  );
                })}
              </div>
            </div>
          )}

          <div className="border-t border-[var(--ce-border)] pt-3">
            <h2 className="mb-2 text-[11px] font-semibold tracking-wide text-[var(--ce-text-muted)]">
              Base stats
            </h2>
            <div className="space-y-1.5">
              {STAT_KEYS.map((key) => {
                const val = pokemon.base_stats[key];
                const pct = Math.min(100, Math.max(3, Math.round((val / 180) * 100)));
                return (
                  <div key={key} className="flex items-center gap-2 text-xs">
                    <span className="w-8 shrink-0 font-semibold text-[var(--ce-text-muted)]">
                      {STAT_SHORT_LABELS[key]}
                    </span>
                    <span className="w-7 shrink-0 text-right font-bold text-[var(--ce-text)] tabular-nums">
                      {val}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded bg-[var(--ce-well)]">
                      <div
                        className="h-full rounded"
                        style={{ width: `${pct}%`, backgroundColor: getLabStatBarColor(val) }}
                      />
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center gap-2 border-t border-[var(--ce-border)] pt-1.5 text-xs">
                <span className="w-8 shrink-0 font-bold text-[var(--ce-text-muted)]">BST</span>
                <span className="w-7 shrink-0 text-right font-extrabold text-[var(--ce-text)] tabular-nums">
                  {pokemon.base_stats.bst}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-auto grid grid-cols-2 gap-2 border-t border-[var(--ce-border)] pt-3 text-xs">
            <div>
              <div className="text-[11px] font-semibold text-[var(--ce-text-muted)]">Catch Rate</div>
              <div className="font-bold text-[var(--ce-text)] tabular-nums">{pokemon.capture_rate}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold text-[var(--ce-text-muted)]">Growth</div>
              <div className="font-bold text-[var(--ce-text)]">{formatGrowthRate(pokemon.growth_rate)}</div>
            </div>
            <div className="col-span-2">
              <div className="text-[11px] font-semibold text-[var(--ce-text-muted)]">EV Yield</div>
              <div className="font-semibold text-[var(--ce-text)]">
                {evEntries.length > 0 ? evEntries.map(([s, v]) => `${v} ${formatStatName(s)}`).join(", ") : "None"}
              </div>
            </div>
          </div>
        </aside>

        {/* Col 2: Evolution Line (with In Your Run top-right) + Locations directly below */}
        <div
          className={`min-w-0 flex-col ${isCompact ? "gap-2.5 xl:gap-3" : "gap-3 xl:gap-4"} ${
            mobileTab === "moves" ? "hidden lg:flex" : "flex"
          }`}
        >
          {(evolutionTree || runEncounters.length > 0) && (
            <section
              data-testid="lab-evolution-card"
              className={`ce-sheet ${pad} ${mobileTab === "overview" ? "block" : "hidden lg:block"}`}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                {evolutionTree ? (
                  <h2 className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Evolution Line
                  </h2>
                ) : (
                  <div />
                )}
                <LabRunBookmarkStrip
                  bundle={bundle}
                  run={run}
                  runEncounters={runEncounters}
                  onOpenInRoster={onOpenInRoster}
                  onEditPokemonSet={onEditPokemonSet}
                />
              </div>
              {evolutionTree && (
                <EvolutionTree meta={bundle.meta} root={evolutionTree} onOpenTab={onOpenTab} />
              )}
            </section>
          )}

          <section
            data-testid="lab-locations-card"
            className={`ce-sheet flex-1 space-y-2.5 ${pad} ${mobileTab === "locations" ? "block" : "hidden lg:block"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--ce-text)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--ce-text-muted)]" aria-hidden="true" />
                Locations
              </h2>
              <span className="rounded-md bg-[var(--ce-well)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                {locations.length} {locations.length === 1 ? "location" : "locations"}
              </span>
            </div>
            {locations.length === 0 ? (
              <div className="ce-well px-3 py-4 text-center text-xs text-[var(--ce-text-muted)]">
                Not found in the wild (starter, gift, or special encounter).
              </div>
            ) : (
              <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto pr-0.5 lg:max-h-[340px]">
                {locations.map((loc) => {
                  const levelRange = formatLevelRange(loc.minLevel, loc.maxLevel);
                  return (
                    <div
                      key={loc.locationId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ce-border)] bg-[var(--ce-well)]/55 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenTab("location", loc.locationId, loc.locationName)}
                          className={`block max-w-full cursor-pointer truncate text-left text-xs font-bold text-[var(--ce-accent-text)] hover:underline ${FOCUS_RING}`}
                        >
                          {loc.locationName}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ce-text-muted)]">
                          <span>{loc.methods.map(formatMethodName).join(", ")}</span>
                          {levelRange && (
                            <span className="tabular-nums">· {levelRange}</span>
                          )}
                          {!loc.isDirect && loc.viaPokemonSlugs.length > 0 && (
                            <span className="inline-flex flex-wrap items-center gap-1 rounded border border-[var(--ce-border)] bg-[var(--ce-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ce-text-muted)]">
                              <span>via</span>
                              {loc.viaPokemonSlugs.map((preSlug, idx) => {
                                const preName = bundle.pokemon[preSlug]?.display_name ?? toTitle(preSlug);
                                return (
                                  <span key={preSlug} className="inline-flex items-center">
                                    {idx > 0 && <span className="mr-1 opacity-60">/</span>}
                                    <button
                                      type="button"
                                      onClick={() => onOpenTab("pokemon", preSlug, preName)}
                                      className={`cursor-pointer font-semibold text-[var(--ce-accent-text)] hover:underline ${FOCUS_RING}`}
                                    >
                                      {preName}
                                    </button>
                                  </span>
                                );
                              })}
                            </span>
                          )}
                        </div>
                      </div>
                      {renderLabLocationStatusChip(run.encounters[loc.locationId], bundle)}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Col 3: Searchable Moves */}
        <section
          data-testid="lab-moves-card"
          className={`ce-sheet min-w-0 flex-col ${isCompact ? "gap-2" : "gap-2.5 xl:gap-3"} ${pad} ${
            mobileTab === "moves" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--ce-text)]">Moves</h2>
            <span className="rounded-md bg-[var(--ce-well)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
              {filteredMoveRows.length} shown
            </span>
          </div>

          <div className="space-y-2">
            <div className="ce-well no-scrollbar flex items-center gap-0.5 overflow-x-auto p-0.5">
              {MOVE_TAB_DEFS.map((tab) => {
                const count = pokemon.learnset[tab.key].length;
                const active = activeMoveTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    disabled={count === 0}
                    onClick={() => setActiveMoveTab(tab.key)}
                    className={`min-h-[40px] shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 ${FOCUS_RING} ${
                      active
                        ? "ce-segmented-active"
                        : "border border-transparent font-medium text-[var(--ce-text-muted)] hover:text-[var(--ce-text)]"
                    }`}
                  >
                    {tab.label} <span className="opacity-75 tabular-nums">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
              <SearchFilterBar
                value={moveQuery}
                onChange={setMoveQuery}
                placeholder="Filter moves or effects..."
                ariaLabel="Filter moves"
                clearLabel="Clear move filter"
                className="min-w-0 flex-1"
              />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as MoveCategory | "all")}
                aria-label="Filter moves by category"
                className="ce-input w-full shrink-0 px-2.5 text-base font-medium sm:w-32 sm:text-xs"
              >
                <option value="all">All Categories</option>
                <option value="physical">Physical</option>
                <option value="special">Special</option>
                <option value="status">Status</option>
              </select>
            </div>
          </div>

          <div className="min-h-0 max-h-[455px] flex-1 divide-y divide-[var(--ce-border)] overflow-y-auto rounded-lg border border-[var(--ce-border)] lg:max-h-[500px]">
            {filteredMoveRows.length === 0 ? (
              <div className="space-y-2 px-3 py-6 text-center text-xs text-[var(--ce-text-muted)]">
                <p>
                  {hasFilters
                    ? "No moves match the current filter."
                    : `No moves in this learnset category for ${bundle.meta.name}.`}
                </p>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoveQuery("");
                      setCategoryFilter("all");
                    }}
                    className={`ce-btn-secondary cursor-pointer ${FOCUS_RING}`}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              filteredMoveRows.map((row) => {
                const { move, moveName } = row;
                const tooltip = move ? formatMoveTooltip(move.name, move) : null;
                return (
                  <div
                    key={row.key}
                    style={filteredMoveRows.length > 24 ? MOBILE_MOVE_ROW_CV_STYLE : undefined}
                    className={`space-y-1 px-3 transition-colors hover:bg-[var(--ce-well)]/60 ${
                      isCompact ? "py-1.5" : "py-2"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {activeMoveTab === "level_up" && row.level !== null && (
                          <span className="shrink-0 rounded border border-[var(--ce-border)] bg-[var(--ce-well)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ce-text-muted)] tabular-nums">
                            Lv.{row.level}
                          </span>
                        )}
                        {move ? (
                          <HoverTooltip heading={tooltip?.heading} text={tooltip?.text}>
                            <button
                              type="button"
                              onClick={() => onOpenTab("move", row.moveSlug, move.name)}
                              className={`cursor-pointer truncate text-left text-xs font-bold text-[var(--ce-text)] hover:text-[var(--ce-accent-text)] hover:underline ${FOCUS_RING}`}
                            >
                              {moveName}
                            </button>
                          </HoverTooltip>
                        ) : (
                          <span className="truncate text-xs font-bold text-[var(--ce-text)]">{moveName}</span>
                        )}
                        {move && (
                          <TypeBadge
                            type={move.type}
                            size="xs"
                            onClick={() => onOpenTab("type", move.type, bundle.types[move.type]?.name ?? toTitle(move.type))}
                          />
                        )}
                        {move && <CategoryBadge category={move.category} />}
                      </div>
                      <div className="shrink-0 text-[11px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                        Pow {move?.power ?? "—"} · Acc {move?.accuracy != null ? `${move.accuracy}%` : "—"} · PP {move?.pp ?? "—"}
                      </div>
                    </div>
                    {move?.short_effect && (
                      <p className="text-[11px] leading-snug text-[var(--ce-text-muted)]">
                        {move.short_effect}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function PokemonViewImpl({ bundle, dexIndex, run, pokemonSlug, onOpenTab, onOpenInRoster, onEditPokemonSet }: PokemonViewProps): ReactElement {
  const isCompact = useIsCompact();
  const isLab = useIsLab();
  const isDesktop = useMediaQuery("(min-width: 640px)");
  const pokemon = bundle.pokemon[pokemonSlug];
  const [activeMoveTab, setActiveMoveTab] = useState<MoveTabKey>("level_up");
  const [selectedMoveKey, setSelectedMoveKey] = useState<string | null>(null);
  const [expandedMobileMoveKey, setExpandedMobileMoveKey] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<LabMobileTab>("overview");
  const [moveQuery, setMoveQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<MoveCategory | "all">("all");

  useEffect(() => {
    setExpandedMobileMoveKey(null);
    setMobileTab("overview");
    setMoveQuery("");
    setCategoryFilter("all");
    if (!pokemon) return;
    setActiveMoveTab(MOVE_TAB_DEFS.find((t) => pokemon.learnset[t.key].length > 0)?.key ?? "level_up");
    setSelectedMoveKey(null);
  }, [pokemonSlug, pokemon]);

  const activeMoveRows = useMemo(() => (pokemon ? buildMoveRows(pokemon, activeMoveTab, bundle.moves) : []), [pokemon, activeMoveTab, bundle.moves]);
  const filteredMoveRows = useMemo(() => {
    const q = moveQuery.trim().toLowerCase();
    return activeMoveRows.filter((row) => {
      if (categoryFilter !== "all" && row.move?.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        row.moveName.toLowerCase().includes(q)
        || (row.move?.type ?? "").toLowerCase().includes(q)
        || (row.move?.short_effect ?? "").toLowerCase().includes(q)
      );
    });
  }, [activeMoveRows, moveQuery, categoryFilter]);
  useEffect(() => { setSelectedMoveKey((prev) => (activeMoveRows.length === 0 ? null : prev && activeMoveRows.some((r) => r.key === prev) ? prev : activeMoveRows[0].key)); }, [activeMoveRows]);

  const formSlugs = useMemo(() => !pokemon || pokemon.other_forms.length === 0 ? [] : Array.from(new Set([pokemonSlug, ...pokemon.other_forms])).filter((s) => s in bundle.pokemon).sort((a, b) => {
    const ea = bundle.pokemon[a], eb = bundle.pokemon[b];
    return ea.is_default_form !== eb.is_default_form ? (ea.is_default_form ? -1 : 1) : ea.id - eb.id || ea.display_name.localeCompare(eb.display_name);
  }), [bundle.pokemon, pokemon, pokemonSlug]);

  const evolutionTree = useMemo(() => (pokemon ? buildEvolutionTree(bundle, dexIndex, pokemonSlug) : null), [bundle, dexIndex, pokemon, pokemonSlug]);
  const locations = dexIndex.pokemonObtainableLocations[pokemonSlug] ?? [];
  const runEncounters = useMemo(() => findRunEncountersForFamily(dexIndex, run, pokemonSlug), [dexIndex, run, pokemonSlug]);

  if (!pokemon) return <NotFoundCard entityLabel="Pokémon" slug={pokemonSlug} gameName={bundle.meta.name} />;

  if (isLab) {
    return (
      <LabPokemonDesk
        bundle={bundle}
        run={run}
        pokemon={pokemon}
        pokemonSlug={pokemonSlug}
        isCompact={isCompact}
        formSlugs={formSlugs}
        evolutionTree={evolutionTree}
        locations={locations}
        runEncounters={runEncounters}
        activeMoveTab={activeMoveTab}
        setActiveMoveTab={setActiveMoveTab}
        activeMoveRows={activeMoveRows}
        filteredMoveRows={filteredMoveRows}
        moveQuery={moveQuery}
        setMoveQuery={setMoveQuery}
        categoryFilter={categoryFilter}
        setCategoryFilter={setCategoryFilter}
        mobileTab={mobileTab}
        setMobileTab={setMobileTab}
        onOpenTab={onOpenTab}
        onOpenInRoster={onOpenInRoster}
        onEditPokemonSet={onEditPokemonSet}
      />
    );
  }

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

export const PokemonView = memo(PokemonViewImpl);
