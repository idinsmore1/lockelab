/**
 * THROWAWAY PROTOTYPE — Wayfinder #52 Pokédex / Pokémon Detail Lab Views
 *
 * Three structurally different desktop layouts built on the user-preferred
 * Specimen Reference Sheet flow (Left Specimen Card + Evolution Line w/ single-line
 * "In Your Run" top-right + Locations below Evolution + Searchable Moves;
 * Mobile keeps the 3-way Overview / Moves / Locations tabs):
 *
 *   - A · Full-Width Moves Below:  Balanced 2-col top (Specimen | Evolution + Locations
 *                                  stretched to equal height) + full-width tabular Learnset
 *                                  band below with inline Effects (zero left-side void).
 *   - B · Matched-Height Deck:     2-col equal-height desk (Specimen | unified Right Deck
 *                                  switching between "Evo & Locations" and "Moves").
 *                                  Nothing ever overhangs below the left card.
 *   - C · 3-Column Wide Desk:      On xl (>=1280px), 3 balanced columns side-by-side
 *                                  (Specimen | Evo + Locations | Moves) all visible at once
 *                                  at matched height; on lg (~1024px), drops Moves full-width below.
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { ChevronRight, MapPin, Search, Sparkles } from "lucide-react";
import { ItemSprite } from "../components/ItemSprite";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { HoverTooltip, NotFoundCard } from "../components/ui";
import { formatGrowthRate, formatMethodName, formatStatName } from "../data/dex";
import {
  buildEvolutionTree,
  countEvolutionNodes,
  type EvolutionConditionBadge,
  type EvolutionTreeEdge,
  type EvolutionTreeNode,
} from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle, GameMeta, MoveCategory, MoveEntry, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, PokemonStatus, TabKind } from "../types/run";
import type { PokemonViewProps } from "../views/PokemonView";
import type { ShellVariantId } from "./prototypeContext";

type MoveTabKey = "level_up" | "machine" | "tutor" | "egg";
interface DisplayMoveRow {
  key: string;
  moveSlug: string;
  level: number | null;
  move?: MoveEntry;
  moveName: string;
}

const MOVE_TAB_DEFS: ReadonlyArray<{ key: MoveTabKey; label: string }> = [
  { key: "level_up", label: "Level up" },
  { key: "machine", label: "TM / HM" },
  { key: "tutor", label: "Tutor" },
  { key: "egg", label: "Egg" },
];

const STATUS_PRIORITY: Record<PokemonStatus, number> = { party: 0, box: 1, dead: 2, released: 3 };
const STATUS_CLASS: Record<PokemonStatus, { label: string; cls: string }> = {
  party: { label: "Party", cls: "lab-status-party" },
  box: { label: "Box", cls: "lab-status-box" },
  dead: { label: "Dead", cls: "lab-status-dead" },
  released: { label: "Released", cls: "lab-status-missed" },
};

const PROTOTYPE_SPECIMENS: ReadonlyArray<{ slug: string; note: string }> = [
  { slug: "infernape", note: "3-stage · In Run" },
  { slug: "eevee", note: "7-branch Evo" },
  { slug: "snorlax", note: "2-stage · Huge TM pool" },
];

const toTitle = (slug: string): string => titleCaseSlug(slug, /[-_\s]+/);
const pad3 = (n: number): string => String(n).padStart(3, "0");

function statTierColor(value: number): string {
  if (value >= 120) return "#10b981";
  if (value >= 90) return "#3b82f6";
  if (value >= 65) return "#f59e0b";
  return "#f43f5e";
}

function buildMoveRows(pokemon: PokemonEntry, tab: MoveTabKey, moves: Record<string, MoveEntry>): DisplayMoveRow[] {
  const make = (key: string, moveSlug: string, level: number | null): DisplayMoveRow => ({
    key,
    moveSlug,
    level,
    move: moves[moveSlug],
    moveName: moves[moveSlug]?.name ?? toTitle(moveSlug),
  });
  if (tab === "level_up") {
    return [...pokemon.learnset.level_up]
      .sort((a, b) => a.level - b.level || a.move.localeCompare(b.move))
      .map((e, i) => make(`lvl-${e.level}-${e.move}-${i}`, e.move, e.level));
  }
  const seen = new Set<string>();
  return pokemon.learnset[tab].reduce<DisplayMoveRow[]>(
    (acc, s) => (!seen.has(s) && seen.add(s) ? [...acc, make(`${tab}-${s}`, s, null)] : acc),
    [],
  );
}

function renderRunLocationChip(rec: EncounterRecord | undefined, bundle: GameBundle): ReactElement {
  if (!rec) {
    return <span className="lab-badge lab-status-open px-1.5 py-0.5 text-[10px] font-bold">Open</span>;
  }
  if (rec.outcome === "caught" && rec.pokemonSlug) {
    const name = bundle.pokemon[rec.pokemonSlug]?.display_name ?? toTitle(rec.pokemonSlug);
    const st = STATUS_CLASS[rec.status];
    return (
      <span className={`lab-badge ${st.cls} inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold`}>
        <span>{rec.nickname || name}</span>
        <span className="opacity-75">· {st.label}</span>
      </span>
    );
  }
  return (
    <span className="lab-badge lab-status-missed px-1.5 py-0.5 text-[10px] font-bold">
      {rec.outcome === "missed" ? "Missed" : "Skipped"}
    </span>
  );
}

function useProtoPokemonData(props: PokemonViewProps) {
  const { bundle, dexIndex, run, pokemonSlug } = props;
  const pokemon = bundle.pokemon[pokemonSlug];

  const [activeMoveTab, setActiveMoveTab] = useState<MoveTabKey>("level_up");
  const [moveQuery, setMoveQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<MoveCategory | "all">("all");

  useEffect(() => {
    setMoveQuery("");
    setCategoryFilter("all");
    if (!pokemon) return;
    setActiveMoveTab(MOVE_TAB_DEFS.find((t) => pokemon.learnset[t.key].length > 0)?.key ?? "level_up");
  }, [pokemonSlug, pokemon]);

  const rawMoveRows = useMemo(
    () => (pokemon ? buildMoveRows(pokemon, activeMoveTab, bundle.moves) : []),
    [pokemon, activeMoveTab, bundle.moves],
  );

  const filteredMoveRows = useMemo(() => {
    const q = moveQuery.trim().toLowerCase();
    return rawMoveRows.filter((r) => {
      if (categoryFilter !== "all" && r.move?.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.moveName.toLowerCase().includes(q)
        || (r.move?.type ?? "").toLowerCase().includes(q)
        || (r.move?.short_effect ?? "").toLowerCase().includes(q)
      );
    });
  }, [rawMoveRows, moveQuery, categoryFilter]);

  const totalMoveCount = useMemo(() => {
    if (!pokemon) return 0;
    return MOVE_TAB_DEFS.reduce((acc, t) => acc + pokemon.learnset[t.key].length, 0);
  }, [pokemon]);

  const formSlugs = useMemo(() => {
    if (!pokemon || pokemon.other_forms.length === 0) return [];
    return Array.from(new Set([pokemonSlug, ...pokemon.other_forms]))
      .filter((s) => s in bundle.pokemon)
      .sort((a, b) => {
        const ea = bundle.pokemon[a];
        const eb = bundle.pokemon[b];
        return ea.is_default_form !== eb.is_default_form
          ? ea.is_default_form ? -1 : 1
          : ea.id - eb.id || ea.display_name.localeCompare(eb.display_name);
      });
  }, [bundle.pokemon, pokemon, pokemonSlug]);

  const evolutionTree = useMemo(
    () => (pokemon ? buildEvolutionTree(bundle, dexIndex, pokemonSlug) : null),
    [bundle, dexIndex, pokemon, pokemonSlug],
  );
  const locations = dexIndex.pokemonObtainableLocations[pokemonSlug] ?? [];

  const runEncounters = useMemo(() => {
    const root = dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
    return Object.values(run.encounters)
      .filter((r): r is EncounterRecord & { pokemonSlug: string } => r.outcome === "caught" && Boolean(r.pokemonSlug))
      .filter((r) => r.pokemonSlug === pokemonSlug || (dexIndex.familyRootByPokemon[r.pokemonSlug] ?? r.pokemonSlug) === root)
      .sort((a, b) => {
        const aExact = a.pokemonSlug === pokemonSlug ? 0 : 1;
        const bExact = b.pokemonSlug === pokemonSlug ? 0 : 1;
        return aExact - bExact || STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
      });
  }, [dexIndex, run, pokemonSlug]);

  return {
    pokemon,
    activeMoveTab,
    setActiveMoveTab,
    moveQuery,
    setMoveQuery,
    categoryFilter,
    setCategoryFilter,
    rawMoveRows,
    filteredMoveRows,
    totalMoveCount,
    formSlugs,
    evolutionTree,
    locations,
    runEncounters,
  };
}

type PokemonData = ReturnType<typeof useProtoPokemonData>;

/* ============================================================================
   SHARED LAB POKÉDEX BUILDING BLOCKS
   ============================================================================ */

function LabStatBars({ pokemon }: { pokemon: PokemonEntry }): ReactElement {
  return (
    <div className="space-y-1.5">
      {STAT_KEYS.map((key) => {
        const val = pokemon.base_stats[key];
        const pct = Math.min(100, Math.round((val / 180) * 100));
        return (
          <div key={key} className="flex items-center gap-2.5 text-xs">
            <span className="w-10 shrink-0 font-semibold lab-muted">{STAT_SHORT_LABELS[key]}</span>
            <span className="w-7 shrink-0 text-right font-bold tabular-nums lab-text">{val}</span>
            <div className="lab-stat-track h-2 flex-1 overflow-hidden">
              <div
                className="h-full rounded-[4px]"
                style={{ width: `${pct}%`, backgroundColor: statTierColor(val) }}
              />
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-2.5 border-t lab-border pt-1.5 text-xs">
        <span className="w-10 shrink-0 font-bold lab-muted">BST</span>
        <span className="w-7 shrink-0 text-right font-extrabold tabular-nums lab-text">{pokemon.base_stats.bst}</span>
      </div>
    </div>
  );
}

/** Single-line "In Your Run" bookmark badge(s) for the Evolution Line header */
function LabRunCornerStrip({
  pokemon,
  runEncounters,
  onOpenInRoster,
}: {
  pokemon: PokemonEntry;
  runEncounters: Array<EncounterRecord & { pokemonSlug: string }>;
  onOpenInRoster?: (locationId: string) => void;
}): ReactElement | null {
  if (runEncounters.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {runEncounters.map((enc) => (
        <div
          key={enc.locationId}
          className="lab-run-bookmark inline-flex items-center gap-2 px-2.5 py-1 text-[11px] leading-none"
        >
          <span className="font-bold uppercase tracking-wider text-[10px] shrink-0" style={{ color: "var(--ce-accent-text)" }}>
            In Your Run
          </span>
          <span className="font-bold lab-text truncate max-w-[150px]">
            {enc.nickname || pokemon.display_name} · Lv.{enc.level ?? "?"}
          </span>
          {onOpenInRoster && (
            <button
              type="button"
              onClick={() => onOpenInRoster(enc.locationId)}
              className="cursor-pointer font-semibold lab-accent-text hover:underline shrink-0"
            >
              Roster →
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Lab-native Evolution Tree:
 * - No double-nested slate box (uses Lab surfaces cleanly in light & dark themes).
 * - For wide branching fans (>=4 leaf evolutions like Eevee), renders the base
 *   Pokémon anchored on the left and a compact multi-column grid of evolution
 *   tiles so 7+ evolutions take ~165px tall instead of ~340px.
 */
function LabEvoCondition({
  condition,
  onOpenTab,
}: {
  condition: EvolutionConditionBadge;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const inner = (
    <span className="inline-flex items-center gap-1 leading-tight">
      {condition.itemSlug && condition.itemName && (
        <ItemSprite itemSlug={condition.itemSlug} itemName={condition.itemName} />
      )}
      <span className="text-[10px] font-semibold lab-muted whitespace-nowrap">
        {condition.label}
        {condition.sublabel ? ` (${condition.sublabel})` : ""}
      </span>
    </span>
  );
  if (condition.itemSlug && condition.itemName && condition.itemInBundle) {
    const { itemSlug, itemName } = condition;
    return (
      <button
        type="button"
        onClick={() => onOpenTab("item", itemSlug, itemName)}
        title={`View ${itemName}`}
        className="cursor-pointer rounded px-1 py-0.5 hover:bg-[var(--ce-accent-soft)] transition"
      >
        {inner}
      </button>
    );
  }
  return <span>{inner}</span>;
}

function LabEvoNode({
  meta,
  node,
  compact,
  onOpenTab,
}: {
  meta: GameMeta;
  node: EvolutionTreeNode;
  compact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const content = (
    <>
      <PokemonSprite meta={meta} pokemon={node.pokemon} size={compact ? 42 : 52} />
      <span
        className="mt-0.5 max-w-[92px] truncate text-center text-[11px] font-bold leading-tight"
        style={{ color: node.isCurrent ? "var(--ce-accent-text)" : "var(--ce-text)" }}
      >
        {node.pokemon.display_name}
      </span>
    </>
  );

  if (node.isCurrent) {
    return (
      <div
        aria-current="page"
        className="flex min-w-[68px] shrink-0 flex-col items-center rounded-lg border px-2 py-1.5"
        style={{
          borderColor: "var(--ce-accent)",
          backgroundColor: "var(--ce-accent-soft)",
        }}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenTab("pokemon", node.slug, node.pokemon.display_name)}
      title={`Open ${node.pokemon.display_name}`}
      className="lab-tile flex min-w-[68px] shrink-0 cursor-pointer flex-col items-center px-2 py-1.5 transition hover:border-[var(--ce-accent)]"
    >
      {content}
    </button>
  );
}

function LabEvoBranch({
  meta,
  node,
  compact,
  narrowFan = false,
  onOpenTab,
}: {
  meta: GameMeta;
  node: EvolutionTreeNode;
  compact: boolean;
  narrowFan?: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const isLeafFan = node.edges.length >= 4 && node.edges.every((e) => e.target.edges.length === 0);

  if (isLeafFan) {
    return (
      <div className={`flex flex-col gap-2 w-full ${narrowFan ? "" : "sm:flex-row sm:items-center gap-2.5"}`}>
        <div className="flex items-center gap-1.5 shrink-0">
          <LabEvoNode meta={meta} node={node} compact onOpenTab={onOpenTab} />
          {!narrowFan && <ChevronRight className="h-4 w-4 lab-muted hidden sm:block shrink-0" />}
        </div>
        <div
          className={`grid flex-1 gap-1.5 ${
            narrowFan
              ? "grid-cols-2"
              : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
          }`}
        >
          {node.edges.map((edge: EvolutionTreeEdge) => {
            const target = edge.target;
            const cond = edge.conditions[0];
            const tileInner = (
              <div className="flex items-center gap-2 min-w-0">
                <div className="shrink-0">
                  <PokemonSprite meta={meta} pokemon={target.pokemon} size={36} />
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <div
                    className="truncate text-xs font-bold leading-tight"
                    style={{ color: target.isCurrent ? "var(--ce-accent-text)" : "var(--ce-text)" }}
                  >
                    {target.pokemon.display_name}
                  </div>
                  {cond && (
                    <div className="mt-0.5 flex items-center gap-1 truncate">
                      {cond.itemSlug && cond.itemName && (
                        <ItemSprite itemSlug={cond.itemSlug} itemName={cond.itemName} />
                      )}
                      <span className="truncate text-[10px] font-medium lab-muted">
                        {cond.label}
                        {cond.sublabel ? ` · ${cond.sublabel}` : ""}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );

            if (target.isCurrent) {
              return (
                <div
                  key={target.slug}
                  aria-current="page"
                  className="rounded-lg border px-2 py-1"
                  style={{
                    borderColor: "var(--ce-accent)",
                    backgroundColor: "var(--ce-accent-soft)",
                  }}
                >
                  {tileInner}
                </div>
              );
            }

            return (
              <button
                key={target.slug}
                type="button"
                onClick={() => onOpenTab("pokemon", target.slug, target.pokemon.display_name)}
                title={`Open ${target.pokemon.display_name}`}
                className="lab-tile cursor-pointer px-2 py-1 transition hover:border-[var(--ce-accent)]"
              >
                {tileInner}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <LabEvoNode meta={meta} node={node} compact={compact} onOpenTab={onOpenTab} />
      {node.edges.length === 1 && (
        <div className="flex items-center gap-1.5">
          <div className="flex flex-col items-center gap-0.5 px-1">
            {node.edges[0].conditions.map((c, idx) => (
              <LabEvoCondition key={`${c.label}-${idx}`} condition={c} onOpenTab={onOpenTab} />
            ))}
            <div className="flex w-full min-w-[44px] items-center">
              <div className="h-[1.5px] flex-1 bg-[var(--ce-border-strong)]" />
              <ChevronRight className="-ml-1 h-3 w-3 lab-muted shrink-0" />
            </div>
          </div>
          <LabEvoBranch meta={meta} node={node.edges[0].target} compact={compact} narrowFan={narrowFan} onOpenTab={onOpenTab} />
        </div>
      )}
      {node.edges.length > 1 && (
        <div className="ml-1 flex flex-col gap-2 border-l-2 lab-border pl-2.5">
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <div key={edge.target.slug} className="flex items-center gap-1.5">
              <div className="flex flex-col items-center gap-0.5 px-1">
                {edge.conditions.map((c, idx) => (
                  <LabEvoCondition key={`${c.label}-${idx}`} condition={c} onOpenTab={onOpenTab} />
                ))}
                <div className="flex w-full min-w-[44px] items-center">
                  <div className="h-[1.5px] flex-1 bg-[var(--ce-border-strong)]" />
                  <ChevronRight className="-ml-1 h-3 w-3 lab-muted shrink-0" />
                </div>
              </div>
              <LabEvoBranch meta={meta} node={edge.target} compact={compact} narrowFan={narrowFan} onOpenTab={onOpenTab} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LabEvolutionTree({
  meta,
  root,
  narrowFan = false,
  onOpenTab,
}: {
  meta: GameMeta;
  root: EvolutionTreeNode | null;
  narrowFan?: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement | null {
  if (!root) return null;
  const totalNodes = countEvolutionNodes(root);
  if (totalNodes <= 1) {
    return (
      <div className="lab-well px-3 py-2 text-xs lab-muted">
        Does not evolve
      </div>
    );
  }
  return (
    <div className="lab-well px-3 py-2.5 overflow-x-auto lab-scroll">
      <LabEvoBranch meta={meta} node={root} compact={totalNodes >= 4} narrowFan={narrowFan} onOpenTab={onOpenTab} />
    </div>
  );
}

/** Shared Left Specimen Profile Card */
function LabSpecimenSidebar({
  props,
  data,
  visibleOnMobile,
  compactWidth = false,
}: {
  props: PokemonViewProps;
  data: PokemonData;
  visibleOnMobile: boolean;
  compactWidth?: boolean;
}): ReactElement {
  const { bundle, pokemonSlug, onOpenTab } = props;
  const pokemon = data.pokemon!;
  const isCompact = useIsCompact();
  const evEntries = Object.entries(pokemon.ev_yield).filter(([, v]) => v > 0);

  return (
    <aside
      className={`lab-sheet ${isCompact || compactWidth ? "p-3.5" : "p-4"} space-y-3.5 ${
        visibleOnMobile ? "block" : "hidden lg:block"
      }`}
    >
      <div className="flex flex-col items-center text-center space-y-2">
        <div className={`lab-pedestal flex items-center justify-center ${compactWidth ? "h-24 w-24" : "h-26 w-26"}`}>
          <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={compactWidth ? 76 : 84} />
        </div>
        <div>
          <div className="lab-eyebrow">
            {pokemon.regional_dex !== null
              ? `${toTitle(bundle.meta.region)} #${pad3(pokemon.regional_dex)} · National #${pad3(pokemon.species_id)}`
              : `National #${pad3(pokemon.species_id)}`}
          </div>
          <h1 className="text-2xl font-extrabold lab-text leading-tight">{pokemon.display_name}</h1>
        </div>
        <div className="flex flex-wrap justify-center gap-1.5">
          {pokemon.types.map((t) => (
            <TypeBadge key={t} type={t} onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? toTitle(t))} />
          ))}
        </div>
        {data.formSlugs.length > 1 && (
          <div className="flex flex-wrap justify-center gap-1 pt-0.5">
            {data.formSlugs.map((fs) => (
              <button
                key={fs}
                type="button"
                onClick={() => onOpenTab("pokemon", fs, bundle.pokemon[fs].display_name)}
                className={`lab-badge cursor-pointer px-2 py-0.5 text-[11px] font-semibold ${
                  fs === pokemonSlug ? "lab-btn-accent" : "lab-btn"
                }`}
              >
                {bundle.pokemon[fs].form_name ?? bundle.pokemon[fs].display_name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="border-t lab-border pt-3 space-y-1.5">
        <div className="lab-eyebrow">Abilities</div>
        <div className="flex flex-wrap gap-1.5">
          {pokemon.abilities.map((abSlug) => {
            const ab = bundle.abilities[abSlug];
            const name = ab?.name ?? toTitle(abSlug);
            return (
              <HoverTooltip key={abSlug} heading={name} text={ab?.short_effect}>
                <button
                  type="button"
                  onClick={() => onOpenTab("ability", abSlug, name)}
                  className="lab-btn lab-badge cursor-pointer px-2 py-1 text-xs font-semibold"
                >
                  {name}
                </button>
              </HoverTooltip>
            );
          })}
        </div>
      </div>

      <div className="border-t lab-border pt-3">
        <div className="lab-eyebrow mb-2">Base Stats</div>
        <LabStatBars pokemon={pokemon} />
      </div>

      <div className="grid grid-cols-2 gap-2 border-t lab-border pt-3 text-xs">
        <div>
          <div className="lab-eyebrow">Catch Rate</div>
          <div className="font-bold tabular-nums lab-text">{pokemon.capture_rate}</div>
        </div>
        <div>
          <div className="lab-eyebrow">Growth</div>
          <div className="font-bold lab-text">{formatGrowthRate(pokemon.growth_rate)}</div>
        </div>
        <div className="col-span-2">
          <div className="lab-eyebrow">EV Yield</div>
          <div className="font-semibold lab-text">
            {evEntries.length ? evEntries.map(([s, v]) => `${v} ${formatStatName(s)}`).join(", ") : "None"}
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Shared Locations Card (below Evolution, above Moves) */
function LabLocationsCard({
  props,
  data,
  className = "",
  singleCol = false,
}: {
  props: PokemonViewProps;
  data: PokemonData;
  className?: string;
  singleCol?: boolean;
}): ReactElement {
  const { bundle, run, onOpenTab } = props;
  return (
    <section className={`lab-sheet p-3.5 space-y-2.5 ${className}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold lab-text inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 lab-muted" /> Locations
        </h2>
        <span className="text-xs font-semibold tabular-nums lab-muted">
          {data.locations.length} {data.locations.length === 1 ? "location" : "locations"}
        </span>
      </div>
      {data.locations.length === 0 ? (
        <div className="lab-well px-3 py-4 text-center text-xs lab-muted">
          Not found in the wild (starter, gift, or special encounter).
        </div>
      ) : (
        <div className={`grid gap-2 ${singleCol ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"} max-h-56 overflow-y-auto lab-scroll`}>
          {data.locations.map((loc) => (
            <div key={loc.locationId} className="lab-tile flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenTab("location", loc.locationId, loc.locationName)}
                  className="cursor-pointer truncate text-xs font-bold lab-accent-text hover:underline block"
                >
                  {loc.locationName}
                </button>
                <div className="truncate text-[11px] lab-muted">
                  {loc.methods.map(formatMethodName).join(", ")}
                  {!loc.isDirect && loc.viaPokemonSlugs.length > 0
                    ? ` · via ${loc.viaPokemonSlugs.map((s) => bundle.pokemon[s]?.display_name ?? toTitle(s)).join(" / ")}`
                    : ""}
                </div>
              </div>
              {renderRunLocationChip(run.encounters[loc.locationId], bundle)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Shared Move Filter Toolbar */
function LabMoveToolbar({
  data,
  compact = false,
}: {
  data: PokemonData;
  compact?: boolean;
}): ReactElement {
  const pokemon = data.pokemon!;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="lab-seg-track flex gap-0.5 overflow-x-auto">
        {MOVE_TAB_DEFS.map((tab) => {
          const count = pokemon.learnset[tab.key].length;
          return (
            <button
              key={tab.key}
              type="button"
              disabled={count === 0}
              onClick={() => data.setActiveMoveTab(tab.key)}
              className={`cursor-pointer px-2 py-1 text-xs font-semibold disabled:opacity-40 whitespace-nowrap ${
                data.activeMoveTab === tab.key ? "lab-seg-active" : "lab-seg-idle"
              }`}
            >
              {tab.label} <span className="opacity-75 tabular-nums">({count})</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
        {!compact && (
          <select
            value={data.categoryFilter}
            onChange={(e) => data.setCategoryFilter(e.target.value as MoveCategory | "all")}
            className="lab-select px-2 py-1 text-xs font-semibold"
          >
            <option value="all">All Categories</option>
            <option value="physical">Physical</option>
            <option value="special">Special</option>
            <option value="status">Status</option>
          </select>
        )}
        <div className={`relative ${compact ? "flex-1 sm:w-44" : "flex-1 sm:w-52"}`}>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
          <input
            type="text"
            value={data.moveQuery}
            onChange={(e) => data.setMoveQuery(e.target.value)}
            placeholder="Filter moves or effects..."
            className="lab-input w-full py-1 pr-2 pl-7 text-xs"
          />
        </div>
      </div>
    </div>
  );
}

/** Shared Full-Width Tabular Learnset (1 crisp row per move, inline Effect column) */
function LabFullWidthMoveTable({
  data,
  onOpenTab,
}: {
  data: PokemonData;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  return (
    <div className="overflow-x-auto rounded-lg border lab-border">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="border-b lab-border bg-[var(--ce-surface-2)] lab-eyebrow">
          <tr>
            {data.activeMoveTab === "level_up" && <th className="w-12 px-3 py-2 font-semibold">Lv.</th>}
            <th className="px-3 py-2 font-semibold">Move</th>
            <th className="px-2.5 py-2 font-semibold">Type</th>
            <th className="px-2.5 py-2 font-semibold">Cat.</th>
            <th className="px-2.5 py-2 font-semibold text-right">Pow</th>
            <th className="px-2.5 py-2 font-semibold text-right">Acc</th>
            <th className="px-2.5 py-2 font-semibold text-right">PP</th>
            <th className="hidden md:table-cell px-3 py-2 font-semibold">Effect</th>
          </tr>
        </thead>
        <tbody>
          {data.filteredMoveRows.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-3 py-6 text-center text-xs lab-muted">
                No moves match the current filter.
              </td>
            </tr>
          ) : (
            data.filteredMoveRows.map((row) => (
              <tr key={row.key} className="lab-ledger-row">
                {data.activeMoveTab === "level_up" && (
                  <td className="px-3 py-2 font-semibold tabular-nums lab-muted">{row.level}</td>
                )}
                <td className="px-3 py-2 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => row.move && onOpenTab("move", row.moveSlug, row.move.name)}
                    className="cursor-pointer font-bold lab-text hover:underline"
                  >
                    {row.moveName}
                  </button>
                </td>
                <td className="px-2.5 py-2">{row.move && <TypeBadge type={row.move.type} size="xs" />}</td>
                <td className="px-2.5 py-2">{row.move && <CategoryBadge category={row.move.category} />}</td>
                <td className="px-2.5 py-2 text-right tabular-nums lab-text">{row.move?.power ?? "—"}</td>
                <td className="px-2.5 py-2 text-right tabular-nums lab-text">{row.move?.accuracy ?? "—"}</td>
                <td className="px-2.5 py-2 text-right tabular-nums lab-text">{row.move?.pp ?? "—"}</td>
                <td className="hidden md:table-cell px-3 py-2 lab-muted leading-snug">
                  {row.move?.short_effect || "—"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Shared Compact Scrollable Move List (for Matched-Height Deck & 3-Col Desk) */
function LabCompactMoveList({
  data,
  onOpenTab,
  maxHeightClass = "max-h-[430px]",
}: {
  data: PokemonData;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  maxHeightClass?: string;
}): ReactElement {
  return (
    <div className={`${maxHeightClass} overflow-y-auto lab-scroll divide-y lab-border rounded-lg border lab-border`}>
      {data.filteredMoveRows.length === 0 ? (
        <div className="px-3 py-6 text-center text-xs lab-muted">No moves match the current filter.</div>
      ) : (
        data.filteredMoveRows.map((row) => (
          <div key={row.key} className="lab-ledger-row px-3 py-2 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {data.activeMoveTab === "level_up" && row.level !== null && (
                  <span className="lab-badge border lab-border bg-[var(--ce-well)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums lab-muted">
                    Lv.{row.level}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => row.move && onOpenTab("move", row.moveSlug, row.move.name)}
                  className="cursor-pointer truncate text-xs font-bold lab-text hover:underline"
                >
                  {row.moveName}
                </button>
                {row.move && <TypeBadge type={row.move.type} size="xs" />}
                {row.move && <CategoryBadge category={row.move.category} />}
              </div>
              <div className="text-[11px] font-semibold tabular-nums lab-muted shrink-0">
                Pow {row.move?.power ?? "—"} · Acc {row.move?.accuracy ?? "—"} · PP {row.move?.pp ?? "—"}
              </div>
            </div>
            {row.move?.short_effect && (
              <p className="text-[11px] leading-snug lab-muted">{row.move.short_effect}</p>
            )}
          </div>
        ))
      )}
    </div>
  );
}

/** Shared Mobile 3-way Tab Bar */
function LabMobileTabBar({
  mobileTab,
  setMobileTab,
  data,
}: {
  mobileTab: "overview" | "moves" | "locations";
  setMobileTab: (tab: "overview" | "moves" | "locations") => void;
  data: PokemonData;
}): ReactElement {
  return (
    <div className="lab-seg-track grid grid-cols-3 gap-1 lg:hidden">
      {(
        [
          { id: "overview" as const, label: "Overview" },
          { id: "moves" as const, label: `Moves (${data.rawMoveRows.length})` },
          { id: "locations" as const, label: `Locations (${data.locations.length})` },
        ] as const
      ).map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => setMobileTab(t.id)}
          className={`cursor-pointer py-1.5 text-xs font-bold ${mobileTab === t.id ? "lab-seg-active" : "lab-seg-idle"}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ============================================================================
   VARIANT A · C1 — NARROW DESKTOP: TIGHT 3-COLUMN DESK
   Full Desktop (xl) & Mobile (<lg): exact C layout.
   Narrow Desktop (lg ~1024px): keeps all 3 columns side-by-side simultaneously
   with tighter column widths (244px | 1fr | 1.08fr) and compact padding.
   ============================================================================ */
function PokemonVariantA(props: PokemonViewProps & { data: PokemonData }): ReactElement {
  const { bundle, onOpenTab, onOpenInRoster, data } = props;
  const pokemon = data.pokemon!;
  const [mobileTab, setMobileTab] = useState<"overview" | "moves" | "locations">("overview");

  return (
    <div className="space-y-4">
      <LabMobileTabBar mobileTab={mobileTab} setMobileTab={setMobileTab} data={data} />

      <div className="grid grid-cols-1 gap-3 xl:gap-4 lg:grid-cols-[244px_minmax(0,1fr)_minmax(0,1.08fr)] xl:grid-cols-[288px_minmax(0,1fr)_minmax(0,1.08fr)] items-stretch">
        {/* Col 1: Specimen */}
        <LabSpecimenSidebar
          props={props}
          data={data}
          visibleOnMobile={mobileTab === "overview"}
          compactWidth
        />

        {/* Col 2: Evolution Line (with In Your Run) + Locations */}
        <div className="min-w-0 flex flex-col gap-3 xl:gap-4">
          {(data.evolutionTree || data.runEncounters.length > 0) && (
            <section className={`lab-sheet p-3 xl:p-3.5 ${mobileTab === "overview" ? "block" : "hidden lg:block"}`}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                {data.evolutionTree ? (
                  <div className="lab-eyebrow inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Evolution Line
                  </div>
                ) : (
                  <div />
                )}
                <LabRunCornerStrip
                  pokemon={pokemon}
                  runEncounters={data.runEncounters}
                  onOpenInRoster={onOpenInRoster}
                />
              </div>
              <LabEvolutionTree
                meta={bundle.meta}
                root={data.evolutionTree}
                narrowFan
                onOpenTab={onOpenTab}
              />
            </section>
          )}

          <LabLocationsCard
            props={props}
            data={data}
            singleCol
            className={`flex-1 ${mobileTab === "locations" ? "block" : "hidden lg:block"}`}
          />
        </div>

        {/* Col 3: Moves — side-by-side on both lg and xl */}
        <section
          className={`lab-sheet p-3 xl:p-3.5 flex flex-col gap-2.5 xl:gap-3 ${
            mobileTab === "moves" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold lab-text">Moves</h2>
            <span className="text-xs font-semibold tabular-nums lab-muted">{data.filteredMoveRows.length} shown</span>
          </div>
          <LabMoveToolbar data={data} compact />
          <LabCompactMoveList data={data} onOpenTab={onOpenTab} maxHeightClass="max-h-[455px]" />
        </section>
      </div>
    </div>
  );
}

/* ============================================================================
   VARIANT B · C2 — NARROW DESKTOP: MATCHED-HEIGHT TABBED DECK
   Full Desktop (xl) & Mobile (<lg): exact C layout.
   Narrow Desktop (lg ~1024px): 2 balanced equal-height columns — Specimen on
   left, unified Right Deck switching cleanly between "Evolution & Locations"
   and "Moves (N)" so nothing is cramped or overhangs below the left card.
   ============================================================================ */
function PokemonVariantB(props: PokemonViewProps & { data: PokemonData }): ReactElement {
  const { bundle, onOpenTab, onOpenInRoster, data } = props;
  const pokemon = data.pokemon!;
  const [mobileTab, setMobileTab] = useState<"overview" | "moves" | "locations">("overview");
  const [narrowTab, setNarrowTab] = useState<"overview" | "moves">("overview");

  return (
    <div className="space-y-4">
      <LabMobileTabBar mobileTab={mobileTab} setMobileTab={setMobileTab} data={data} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[296px_minmax(0,1fr)] xl:grid-cols-[288px_minmax(0,1fr)_minmax(0,1.08fr)] items-stretch">
        {/* Col 1: Specimen */}
        <LabSpecimenSidebar
          props={props}
          data={data}
          visibleOnMobile={mobileTab === "overview"}
          compactWidth
        />

        {/* Narrow-Desktop-only Tab Switcher + Right Deck Wrapper (lg..xl-1); transparent on xl */}
        <div className="min-w-0 flex flex-col gap-4 xl:contents">
          {/* lg-only Segmented Deck Header */}
          <div className="hidden lg:flex xl:hidden lab-sheet px-3.5 py-2.5 flex-wrap items-center justify-between gap-2">
            <div className="lab-seg-track inline-flex gap-0.5">
              <button
                type="button"
                onClick={() => setNarrowTab("overview")}
                className={`cursor-pointer px-3 py-1 text-xs font-bold ${
                  narrowTab === "overview" ? "lab-seg-active" : "lab-seg-idle"
                }`}
              >
                Evolution &amp; Locations
              </button>
              <button
                type="button"
                onClick={() => setNarrowTab("moves")}
                className={`cursor-pointer px-3 py-1 text-xs font-bold ${
                  narrowTab === "moves" ? "lab-seg-active" : "lab-seg-idle"
                }`}
              >
                Moves <span className="opacity-75 tabular-nums">({data.totalMoveCount})</span>
              </button>
            </div>
            <LabRunCornerStrip
              pokemon={pokemon}
              runEncounters={data.runEncounters}
              onOpenInRoster={onOpenInRoster}
            />
          </div>

          {/* Col 2 (xl) / Overview Tab (lg) */}
          <div
            className={`min-w-0 flex-1 flex-col gap-4 ${
              narrowTab === "overview" ? "flex" : "flex lg:hidden xl:flex"
            }`}
          >
            {(data.evolutionTree || data.runEncounters.length > 0) && (
              <section className={`lab-sheet p-3.5 ${mobileTab === "overview" ? "block" : "hidden lg:block"}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  {data.evolutionTree ? (
                    <div className="lab-eyebrow inline-flex items-center gap-1">
                      <Sparkles className="h-3 w-3" /> Evolution Line
                    </div>
                  ) : (
                    <div />
                  )}
                  <div className="lg:hidden xl:block">
                    <LabRunCornerStrip
                      pokemon={pokemon}
                      runEncounters={data.runEncounters}
                      onOpenInRoster={onOpenInRoster}
                    />
                  </div>
                </div>
                <LabEvolutionTree
                  meta={bundle.meta}
                  root={data.evolutionTree}
                  narrowFan
                  onOpenTab={onOpenTab}
                />
              </section>
            )}

            <LabLocationsCard
              props={props}
              data={data}
              singleCol
              className={`flex-1 ${mobileTab === "locations" ? "block" : "hidden lg:block"}`}
            />
          </div>

          {/* Col 3 (xl) / Moves Tab (lg) */}
          <section
            className={`lab-sheet p-3.5 flex-1 flex-col gap-3 ${
              mobileTab === "moves"
                ? narrowTab === "moves"
                  ? "flex"
                  : "flex lg:hidden xl:flex"
                : narrowTab === "moves"
                  ? "hidden lg:flex"
                  : "hidden xl:flex"
            }`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold lab-text">Moves</h2>
              <span className="text-xs font-semibold tabular-nums lab-muted">{data.filteredMoveRows.length} shown</span>
            </div>
            <LabMoveToolbar data={data} compact />
            <LabCompactMoveList data={data} onOpenTab={onOpenTab} maxHeightClass="max-h-[455px]" />
          </section>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   VARIANT C · C3 — NARROW DESKTOP: 2-COL TOP + FULL-WIDTH MOVE TABLE BELOW
   Full Desktop (xl) & Mobile (<lg): exact C layout.
   Narrow Desktop (lg ~1024px): Specimen | Evo + Locations balanced on top,
   and Moves rendered as a clean full-width single-row-per-move table below
   (instead of a stretched narrow card list).
   ============================================================================ */
function PokemonVariantC(props: PokemonViewProps & { data: PokemonData }): ReactElement {
  const { bundle, onOpenTab, onOpenInRoster, data } = props;
  const pokemon = data.pokemon!;
  const [mobileTab, setMobileTab] = useState<"overview" | "moves" | "locations">("overview");

  return (
    <div className="space-y-4">
      <LabMobileTabBar mobileTab={mobileTab} setMobileTab={setMobileTab} data={data} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[288px_minmax(0,1fr)_minmax(0,1.08fr)] items-stretch">
        {/* Col 1: Specimen */}
        <LabSpecimenSidebar
          props={props}
          data={data}
          visibleOnMobile={mobileTab === "overview"}
          compactWidth
        />

        {/* Col 2: Evolution Line (with In Your Run) + Locations */}
        <div className="min-w-0 flex flex-col gap-4">
          {(data.evolutionTree || data.runEncounters.length > 0) && (
            <section className={`lab-sheet p-3.5 ${mobileTab === "overview" ? "block" : "hidden lg:block"}`}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                {data.evolutionTree ? (
                  <div className="lab-eyebrow inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Evolution Line
                  </div>
                ) : (
                  <div />
                )}
                <LabRunCornerStrip
                  pokemon={pokemon}
                  runEncounters={data.runEncounters}
                  onOpenInRoster={onOpenInRoster}
                />
              </div>
              <LabEvolutionTree
                meta={bundle.meta}
                root={data.evolutionTree}
                narrowFan
                onOpenTab={onOpenTab}
              />
            </section>
          )}

          <LabLocationsCard
            props={props}
            data={data}
            singleCol
            className={`flex-1 ${mobileTab === "locations" ? "block" : "hidden lg:block"}`}
          />
        </div>

        {/* Col 3 on xl & Mobile Moves tab: compact scrollable move list */}
        <section
          className={`lab-sheet p-3.5 flex-col gap-3 ${
            mobileTab === "moves" ? "flex lg:hidden xl:flex" : "hidden xl:flex"
          }`}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold lab-text">Moves</h2>
            <span className="text-xs font-semibold tabular-nums lab-muted">{data.filteredMoveRows.length} shown</span>
          </div>
          <LabMoveToolbar data={data} compact />
          <LabCompactMoveList data={data} onOpenTab={onOpenTab} maxHeightClass="max-h-[455px]" />
        </section>

        {/* lg-only (~1024px): full-width crisp single-row-per-move table below */}
        <section className="hidden lg:block xl:hidden lg:col-span-2 lab-sheet p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold lab-text">Learnset</h2>
            <LabMoveToolbar data={data} />
          </div>
          <LabFullWidthMoveTable data={data} onOpenTab={onOpenTab} />
        </section>
      </div>
    </div>
  );
}

/* ============================================================================
   PROTOTYPE-ONLY SPECIMEN QUICK-SWITCHER BAR
   Lets you jump to Eevee (7-branch evo) or Snorlax (huge TM pool) in 1 click.
   ============================================================================ */
function PrototypeSpecimenBar({
  variant,
  bundle,
  currentSlug,
  onOpenTab,
}: {
  variant: Exclude<ShellVariantId, "orig">;
  bundle: GameBundle;
  currentSlug: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const variantDesc =
    variant === "A"
      ? "A · Narrow Desktop: Tight 3-Col Desk (same 3 cols at 1024px)"
      : variant === "B"
        ? "B · Narrow Desktop: Matched-Height Tabbed Deck (Evo & Locations | Moves)"
        : "C · Narrow Desktop: 2-Col Top + Full-Width Move Table Below";

  const available = PROTOTYPE_SPECIMENS.filter((s) => s.slug in bundle.pokemon);

  return (
    <div className="lab-well flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
      <span className="font-bold lab-muted">{variantDesc}</span>
      {available.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="lab-muted mr-0.5">Preview:</span>
          {available.map((s) => {
            const mon = bundle.pokemon[s.slug];
            const active = currentSlug === s.slug;
            return (
              <button
                key={s.slug}
                type="button"
                onClick={() => onOpenTab("pokemon", s.slug, mon.display_name)}
                className={`lab-badge cursor-pointer px-2 py-0.5 text-[11px] font-semibold transition ${
                  active ? "lab-btn-accent" : "lab-btn"
                }`}
              >
                {mon.display_name} <span className="opacity-70 font-normal">({s.note})</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PokemonViewVariants(
  props: PokemonViewProps & { variant: Exclude<ShellVariantId, "orig"> },
): ReactElement {
  const data = useProtoPokemonData(props);
  if (!data.pokemon) {
    return <NotFoundCard entityLabel="Pokémon" slug={props.pokemonSlug} gameName={props.bundle.meta.name} />;
  }

  return (
    <div className="space-y-3">
      <PrototypeSpecimenBar
        variant={props.variant}
        bundle={props.bundle}
        currentSlug={props.pokemonSlug}
        onOpenTab={props.onOpenTab}
      />
      {props.variant === "A" && <PokemonVariantA {...props} data={data} />}
      {props.variant === "B" && <PokemonVariantB {...props} data={data} />}
      {props.variant === "C" && <PokemonVariantC {...props} data={data} />}
    </div>
  );
}
