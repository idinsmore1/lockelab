/**
 * THROWAWAY PROTOTYPE — Wayfinder #51 RosterView & RosterInspectorCard Variants (A, B, C)
 *   - A · Docked 2-Column Split Desk: Party well + Box grid on left, always-visible docked Inspector sheet on right
 *   - B · Full-Kit Party Bench + Box Tray + Slide-Over Drawer: full-width 6-slot Party Bench showing moves/items/abilities + floating Inspector drawer
 *   - C · 3-Column PC Box Board: vertical 6-slot Party stack left, dense PC-Box sprite grid center, pinned Inspector right
 */
import { useMemo, useState, type ReactElement } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Box as BoxIcon,
  Calculator,
  ExternalLink,
  MapPin,
  Pencil,
  Search,
  Skull,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import { collectCaughtPokemon, resolveSelectedCaughtPokemon, type CaughtPokemonItem } from "../components/RosterInspectorCard";
import { TypeBadge } from "../components/TypeBadge";
import { FOCUS_RING, getStatBarColor } from "../components/ui";
import { titleCaseSlug } from "../data/format";
import { getTotalEvs, STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
import { sortPartyByOrder } from "../state/runStore";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import type { PokemonStatus, RunState, TabKind } from "../types/run";

export interface LabRosterViewProps {
  variant: "A" | "B" | "C";
  bundle: GameBundle;
  run: RunState;
  selectedLocationId: string | null;
  onSelectLocationId: (locationId: string) => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: (locationId: string) => void;
}

type RosterFilter = "box" | "dead" | "released";

const STATUS_OPTIONS: ReadonlyArray<{ status: PokemonStatus; label: string }> = [
  { status: "party", label: "Party" },
  { status: "box", label: "Box" },
  { status: "dead", label: "Graveyard" },
  { status: "released", label: "Released" },
];

function LabRosterInspector({
  bundle,
  mon,
  partyCount,
  onOpenTab,
  onSetPokemonStatus,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
  onClose,
}: {
  bundle: GameBundle;
  mon: CaughtPokemonItem;
  partyCount: number;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: (locationId: string) => void;
  onClose?: () => void;
}): ReactElement {
  const { pokemon, record } = mon;
  const displayName = record.nickname.trim() || pokemon.display_name;
  const showSpecies = Boolean(record.nickname.trim() && record.nickname.trim().toLowerCase() !== pokemon.display_name.toLowerCase());
  const abilityName = record.ability ? (bundle.abilities[record.ability]?.name ?? titleCaseSlug(record.ability)) : "—";
  const natureEntry = record.nature ? bundle.natures[record.nature] : undefined;
  const natureName = natureEntry?.name ?? (record.nature ? titleCaseSlug(record.nature) : "—");
  const itemName = record.heldItem ? (bundle.items[record.heldItem]?.name ?? titleCaseSlug(record.heldItem)) : "None";
  const totalEvs = record.evs ? getTotalEvs(record.evs) : null;
  const statusClass =
    record.status === "party"
      ? "lab-status-party"
      : record.status === "dead"
        ? "lab-status-dead"
        : record.status === "released"
          ? "lab-status-missed"
          : "lab-status-box";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b lab-border bg-[var(--ce-surface-2)] px-3.5 py-2.5">
        <span className="lab-eyebrow">Pokémon Inspector</span>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close inspector" className="lab-btn p-1 cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Body */}
      <div className="lab-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-3.5">
        {/* Hero */}
        <div className="flex items-center gap-3">
          <div className="lab-well flex h-16 w-16 shrink-0 items-center justify-center rounded-xl">
            <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={56} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-base font-bold leading-tight lab-text">{displayName}</h3>
                {showSpecies && <div className="truncate text-xs lab-muted">{pokemon.display_name}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[11px] font-bold">
                  Lv.{record.level ?? "?"}
                </span>
                <span className={`lab-badge px-1.5 py-0.5 text-[10px] font-bold uppercase ${statusClass}`}>
                  {record.status === "dead" ? "Fallen" : record.status}
                </span>
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}
              <span className="lab-muted">·</span>
              <span className="inline-flex items-center gap-1 truncate text-[11px] lab-muted">
                <MapPin className="h-3 w-3 shrink-0" />
                <span className="truncate">{mon.locationName}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Status Switcher Track — Mobile only (desktop uses drag-and-drop & quick tray actions) */}
        <div className="lab-seg-track grid grid-cols-4 gap-0.5 md:hidden">
          {STATUS_OPTIONS.map((opt) => {
            const active = record.status === opt.status;
            const disabled = opt.status === "party" && !active && partyCount >= 6;
            return (
              <button
                key={opt.status}
                type="button"
                disabled={disabled}
                onClick={() => onSetPokemonStatus(mon.locationId, opt.status)}
                className={`cursor-pointer py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  active ? "lab-seg-active" : "lab-seg-idle"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Quick Metadata Grid */}
        <div className="lab-well grid grid-cols-3 gap-2 p-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Ability</div>
            <div className="mt-0.5 truncate text-xs font-bold lab-text">{abilityName}</div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Nature</div>
            <div className="mt-0.5 truncate text-xs font-bold lab-text">{natureName}</div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Held Item</div>
            <div className="mt-0.5 truncate text-xs font-bold lab-text">{itemName}</div>
          </div>
        </div>

        {/* Moves */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="lab-eyebrow">Moveset</span>
            <button
              type="button"
              onClick={() => onEditPokemonSet(mon.locationId)}
              className="cursor-pointer text-[11px] font-semibold lab-accent-text hover:underline"
            >
              Edit Set
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 4 }).map((_, i) => {
              const slug = record.moves?.[i];
              if (!slug) {
                return (
                  <div key={`empty-mv-${i}`} className="rounded-md border border-dashed lab-border px-2 py-1.5 text-[11px] lab-muted">
                    —
                  </div>
                );
              }
              const mv = bundle.moves[slug];
              const name = mv?.name ?? titleCaseSlug(slug);
              return (
                <button
                  key={slug}
                  type="button"
                  onClick={() => onOpenTab("move", slug, name)}
                  className="lab-tile flex cursor-pointer items-center justify-between gap-1 px-2 py-1.5 text-left text-xs font-semibold lab-text"
                >
                  <span className="truncate">{name}</span>
                  {mv?.type && <TypeBadge type={mv.type} size="xs" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Base Stats + IV / EV Columns */}
        <div>
          <div className="mb-1.5 grid grid-cols-[36px_26px_minmax(0,1fr)_26px_30px] items-center gap-2">
            <div className="col-span-3 flex items-baseline gap-2">
              <span className="lab-eyebrow">Base Stats</span>
              <span className="text-[10px] font-semibold lab-muted tabular-nums">
                BST {STAT_KEYS.reduce((acc, k) => acc + pokemon.base_stats[k], 0)}
                {totalEvs !== null && totalEvs > 0 ? ` · ${totalEvs}/510 EV` : ""}
              </span>
            </div>
            <span className="lab-eyebrow text-right">IV</span>
            <span className="lab-eyebrow text-right">EV</span>
          </div>
          <div className="space-y-1">
            {STAT_KEYS.map((key) => {
              const val = pokemon.base_stats[key];
              const pct = Math.min(100, Math.round((val / 160) * 100));
              const iv = record.ivs?.[key];
              const ev = record.evs?.[key];
              const isBoosted = natureEntry?.increased_stat === key && natureEntry.decreased_stat !== key;
              const isLowered = natureEntry?.decreased_stat === key && natureEntry.increased_stat !== key;
              return (
                <div key={key} className="grid grid-cols-[36px_26px_minmax(0,1fr)_26px_30px] items-center gap-2 text-[11px] tabular-nums">
                  <span
                    className={`font-semibold ${
                      isBoosted ? "text-emerald-500" : isLowered ? "text-rose-500" : "lab-muted"
                    }`}
                  >
                    {STAT_SHORT_LABELS[key]}
                    {isBoosted ? "+" : isLowered ? "−" : ""}
                  </span>
                  <span className="text-right font-bold lab-text">{val}</span>
                  <div className="h-1.5 overflow-hidden rounded-sm bg-[var(--ce-well)]">
                    <div className={`h-full rounded-sm ${getStatBarColor(val)}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span
                    className={`text-right font-semibold ${
                      iv === 31 ? "lab-accent-text font-bold" : iv !== undefined ? "lab-text" : "lab-muted opacity-50"
                    }`}
                  >
                    {iv !== undefined ? iv : "—"}
                  </span>
                  <span
                    className={`text-right font-semibold ${
                      ev !== undefined && ev > 0 ? "lab-text" : "lab-muted opacity-50"
                    }`}
                  >
                    {ev !== undefined ? ev : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t lab-border bg-[var(--ce-surface-2)] px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => onOpenCalc(mon.locationId)}
          className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 lab-btn-accent px-2.5 py-1.5 text-xs font-semibold ${FOCUS_RING}`}
        >
          <Calculator className="h-3.5 w-3.5" />
          <span>Damage Calc</span>
        </button>
        <button
          type="button"
          onClick={() => onEditPokemonSet(mon.locationId)}
          className={`inline-flex cursor-pointer items-center gap-1 lab-btn px-2.5 py-1.5 text-xs font-semibold ${FOCUS_RING}`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 lab-muted" />
          <span>Set</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenEncounterModal(mon.locationId)}
          className={`inline-flex cursor-pointer items-center gap-1 lab-btn px-2 py-1.5 text-xs font-semibold ${FOCUS_RING}`}
          title="Edit encounter"
        >
          <Pencil className="h-3.5 w-3.5 lab-muted" />
        </button>
        <button
          type="button"
          onClick={() => onOpenTab("pokemon", mon.pokemonSlug, pokemon.display_name)}
          className={`inline-flex cursor-pointer items-center gap-1 lab-btn px-2 py-1.5 text-xs font-semibold ${FOCUS_RING}`}
          title="Open Pokédex entry"
        >
          <ExternalLink className="h-3.5 w-3.5 lab-muted" />
        </button>
      </div>
    </div>
  );
}

export function LabRosterView({
  variant,
  bundle,
  run,
  selectedLocationId,
  onSelectLocationId,
  onOpenTab,
  onSetPokemonStatus,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
}: LabRosterViewProps): ReactElement {
  const isCompact = useIsCompact();
  const [filter, setFilter] = useState<RosterFilter>("box");
  const [search, setSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);

  const caughtMons = useMemo(() => collectCaughtPokemon(bundle, run), [bundle, run]);
  const partyMons = useMemo(
    () => sortPartyByOrder(caughtMons.filter((m) => m.record.status === "party"), run.partyOrder),
    [caughtMons, run.partyOrder],
  );
  const boxMons = useMemo(() => caughtMons.filter((m) => m.record.status === "box"), [caughtMons]);
  const deadMons = useMemo(() => caughtMons.filter((m) => m.record.status === "dead"), [caughtMons]);
  const releasedMons = useMemo(() => caughtMons.filter((m) => m.record.status === "released"), [caughtMons]);
  const selectedMon = useMemo(
    () => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId),
    [caughtMons, selectedLocationId],
  );

  const displayedMons = useMemo(() => {
    const base = { box: boxMons, dead: deadMons, released: releasedMons }[filter];
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) =>
      [m.record.nickname, m.pokemon.display_name, m.locationName, m.pokemon.types.join(" ")].some((s) =>
        s.toLowerCase().includes(q),
      ),
    );
  }, [boxMons, deadMons, releasedMons, filter, search]);

  const selectMon = (locId: string, openDrawer = false) => {
    onSelectLocationId(locId);
    if (openDrawer) setDrawerOpen(true);
  };

  const filterButtons: Array<{ key: RosterFilter; label: string; count: number }> = [
    { key: "box", label: "Box", count: boxMons.length },
    { key: "dead", label: "Graveyard", count: deadMons.length },
    { key: "released", label: "Released", count: releasedMons.length },
  ];

  const inspectorDrawerOverlay = drawerOpen && selectedMon && (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-slate-950/45 backdrop-blur-[1px] md:items-stretch"
      onClick={() => setDrawerOpen(false)}
    >
      <div
        className="lab-floating flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-b-none md:h-full md:max-h-none md:w-[390px] md:rounded-r-none"
        onClick={(e) => e.stopPropagation()}
      >
        <LabRosterInspector
          bundle={bundle}
          mon={selectedMon}
          partyCount={partyMons.length}
          onOpenTab={onOpenTab}
          onSetPokemonStatus={onSetPokemonStatus}
          onEditPokemonSet={onEditPokemonSet}
          onOpenEncounterModal={onOpenEncounterModal}
          onOpenCalc={onOpenCalc}
          onClose={() => setDrawerOpen(false)}
        />
      </div>
    </div>
  );

  /* --------------------------------------------------------------------------
     VARIANT B · Full-Kit Party Bench + Box Tray + Slide-Over Drawer
     -------------------------------------------------------------------------- */
  if (variant === "B") {
    return (
      <>
        <div className="lab-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pb-6 md:pb-1">
          {/* Full-Kit Party Bench */}
          <section className="lab-sheet lab-sheet-bleed-mobile shrink-0 p-3 md:p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 lab-accent-text" />
                <h2 className="text-sm font-bold lab-text">Active Party Bench ({partyMons.length}/6)</h2>
              </div>
              <span className="hidden text-xs lab-muted sm:inline">Click any card to open Inspector drawer</span>
            </div>

            <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 ${isCompact ? "gap-2" : "gap-2.5"}`}>
              {Array.from({ length: 6 }).map((_, idx) => {
                const mon = partyMons[idx];
                if (!mon) {
                  return (
                    <div key={`b-empty-${idx}`} className="lab-well flex h-[108px] items-center justify-center text-xs lab-muted">
                      Empty Party Slot #{idx + 1}
                    </div>
                  );
                }
                const isSelected = selectedMon?.locationId === mon.locationId;
                const abilityName = mon.record.ability ? (bundle.abilities[mon.record.ability]?.name ?? titleCaseSlug(mon.record.ability)) : null;
                const itemName = mon.record.heldItem ? (bundle.items[mon.record.heldItem]?.name ?? titleCaseSlug(mon.record.heldItem)) : null;

                return (
                  <div
                    key={mon.locationId}
                    onClick={() => selectMon(mon.locationId, true)}
                    className={`lab-tile group relative flex cursor-pointer flex-col justify-between p-2.5 ${
                      isSelected ? "lab-tile-selected" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="lab-well flex h-12 w-12 shrink-0 items-center justify-center rounded-lg">
                        <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={44} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[13px] font-bold lab-text">
                            {mon.record.nickname || mon.pokemon.display_name}
                          </span>
                          <span className="lab-badge lab-status-party px-1.5 py-0.2 text-[10px] font-bold">
                            Lv.{mon.record.level ?? "?"}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          {mon.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}
                          {abilityName && <span className="truncate text-[10px] lab-muted">· {abilityName}</span>}
                          {itemName && <span className="hidden truncate text-[10px] lab-muted sm:inline">· @{itemName}</span>}
                        </div>
                      </div>
                    </div>

                    {/* Inline 4-Move Chips */}
                    <div className="mt-2 grid grid-cols-2 gap-1">
                      {(mon.record.moves ?? []).slice(0, 4).map((slug) => {
                        const mv = bundle.moves[slug];
                        return (
                          <span
                            key={slug}
                            className="truncate rounded border lab-border bg-[var(--ce-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold lab-text"
                          >
                            {mv?.name ?? titleCaseSlug(slug)}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Box / Graveyard Recessed Tray */}
          <section className="lab-well flex min-h-0 flex-1 flex-col rounded-none border-x-0 p-3 md:rounded-xl md:border-x md:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="lab-seg-track inline-flex items-center gap-0.5">
                {filterButtons.map((fb) => (
                  <button
                    key={fb.key}
                    type="button"
                    onClick={() => setFilter(fb.key)}
                    className={`cursor-pointer px-2.5 py-1 text-xs font-semibold tabular-nums ${
                      filter === fb.key ? "lab-seg-active" : "lab-seg-idle"
                    }`}
                  >
                    {fb.label} {fb.count}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-60">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter roster…"
                  className="lab-input w-full py-1.5 pr-7 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {displayedMons.map((mon) => (
                <button
                  key={mon.locationId}
                  type="button"
                  onClick={() => selectMon(mon.locationId, true)}
                  className={`lab-tile flex cursor-pointer flex-col items-center p-2 text-center ${
                    selectedMon?.locationId === mon.locationId ? "lab-tile-selected" : ""
                  }`}
                >
                  <div className="flex w-full items-center justify-between text-[10px] font-bold">
                    <span className="lab-badge lab-status-open px-1.5 py-0.2">Lv.{mon.record.level ?? "?"}</span>
                    {mon.record.status === "dead" && <Skull className="h-3 w-3 text-rose-500" />}
                  </div>
                  <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={48} />
                  <span className="mt-0.5 w-full truncate text-xs font-bold lab-text">{mon.record.nickname || mon.pokemon.display_name}</span>
                  <div className="mt-1 flex gap-1">{mon.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                </button>
              ))}
            </div>
          </section>
        </div>
        {inspectorDrawerOverlay}
      </>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT C · 3-Column PC Box Command Board
     -------------------------------------------------------------------------- */
  if (variant === "C") {
    return (
      <>
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-3 md:grid-cols-[236px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] xl:grid-cols-[248px_minmax(0,1fr)_332px]">
          {/* Left: Vertical 6-Slot Party Stack (Desktop; compact 6-across on mobile) */}
          <aside className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2">
              <span className="lab-eyebrow">Active Party ({partyMons.length}/6)</span>
            </div>

            {/* Mobile 6-across */}
            <div className="grid grid-cols-6 gap-1 p-2 md:hidden">
              {Array.from({ length: 6 }).map((_, idx) => {
                const mon = partyMons[idx];
                if (!mon) {
                  return <div key={`mc-e-${idx}`} className="lab-well flex h-12 items-center justify-center text-[10px] lab-muted">#{idx + 1}</div>;
                }
                return (
                  <button
                    key={mon.locationId}
                    type="button"
                    onClick={() => selectMon(mon.locationId, true)}
                    className={`lab-tile flex cursor-pointer flex-col items-center py-1 ${selectedMon?.locationId === mon.locationId ? "lab-tile-selected" : ""}`}
                  >
                    <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={32} />
                    <span className="text-[9px] font-bold lab-muted tabular-nums">{mon.record.level ?? "?"}</span>
                  </button>
                );
              })}
            </div>

            {/* Desktop vertical stack */}
            <div className="lab-scroll hidden min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2 md:flex">
              {Array.from({ length: 6 }).map((_, idx) => {
                const mon = partyMons[idx];
                if (!mon) {
                  return (
                    <div key={`vc-e-${idx}`} className="lab-well flex h-14 items-center justify-center text-xs lab-muted">
                      Slot {idx + 1}
                    </div>
                  );
                }
                const isSelected = selectedMon?.locationId === mon.locationId;
                return (
                  <div
                    key={mon.locationId}
                    onClick={() => selectMon(mon.locationId, window.innerWidth < 1280)}
                    className={`lab-tile group flex cursor-pointer items-center gap-2 p-1.5 ${isSelected ? "lab-tile-selected" : ""}`}
                  >
                    <span className="w-3.5 shrink-0 text-center text-[10px] font-bold lab-muted tabular-nums">{idx + 1}</span>
                    <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={38} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-xs font-bold lab-text">{mon.record.nickname || mon.pokemon.display_name}</div>
                      <div className="mt-0.5 flex items-center gap-1">
                        <span className="text-[10px] font-semibold lab-muted tabular-nums">Lv.{mon.record.level ?? "?"}</span>
                        {mon.pokemon.types.slice(0, 1).map((t) => <TypeBadge key={t} type={t} size="xs" />)}
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Move to Box"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetPokemonStatus(mon.locationId, "box");
                      }}
                      className="lab-btn p-1 opacity-0 transition group-hover:opacity-100 cursor-pointer"
                    >
                      <ArrowDownToLine className="h-3 w-3 lab-muted" />
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Center: High-Density PC Box Sprite Grid */}
          <section className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-col overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2">
              <div className="lab-seg-track inline-flex items-center gap-0.5">
                {filterButtons.map((fb) => (
                  <button
                    key={fb.key}
                    type="button"
                    onClick={() => setFilter(fb.key)}
                    className={`cursor-pointer px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      filter === fb.key ? "lab-seg-active" : "lab-seg-idle"
                    }`}
                  >
                    {fb.label} {fb.count}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-48">
                <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 lab-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search box…"
                  className="lab-input w-full py-1 pr-6 pl-7 text-xs"
                />
              </div>
            </div>

            <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5 pb-6 md:pb-2.5">
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-5">
                {displayedMons.map((mon) => {
                  const isSelected = selectedMon?.locationId === mon.locationId;
                  return (
                    <button
                      key={mon.locationId}
                      type="button"
                      onClick={() => selectMon(mon.locationId, window.innerWidth < 1280)}
                      className={`lab-tile group relative flex cursor-pointer flex-col items-center p-1.5 text-center ${
                        isSelected ? "lab-tile-selected" : ""
                      }`}
                    >
                      <span className="self-start text-[9px] font-bold lab-muted tabular-nums">Lv.{mon.record.level ?? "?"}</span>
                      <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={44} />
                      <span className="w-full truncate text-[11px] font-bold lab-text">{mon.record.nickname || mon.pokemon.display_name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Right: Pinned Inspector Sheet (xl) */}
          {selectedMon && (
            <aside className="lab-sheet hidden min-h-0 flex-col overflow-hidden xl:flex">
              <LabRosterInspector
                bundle={bundle}
                mon={selectedMon}
                partyCount={partyMons.length}
                onOpenTab={onOpenTab}
                onSetPokemonStatus={onSetPokemonStatus}
                onEditPokemonSet={onEditPokemonSet}
                onOpenEncounterModal={onOpenEncounterModal}
                onOpenCalc={onOpenCalc}
              />
            </aside>
          )}
        </div>
        {inspectorDrawerOverlay}
      </>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT A · Docked 2-Column Split Desk (Party Well + Box Grid | Always-Docked Inspector)
     -------------------------------------------------------------------------- */
  return (
    <>
      <div className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(0,1.42fr)_minmax(310px,0.92fr)] ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
        {/* Left Column: Party Tray + Box Grid */}
        <div className="flex min-h-0 flex-col gap-0 md:gap-3">
          {/* Active Party Well */}
          <div className="lab-well shrink-0 rounded-none border-x-0 p-2.5 md:rounded-xl md:border-x md:p-3">
            <div className="mb-2 flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 lab-accent-text" />
                <span className="lab-eyebrow">Active Party ({partyMons.length}/6)</span>
              </div>
              <span className="hidden text-[11px] lab-muted sm:inline">Click to inspect on right</span>
            </div>

            <div className="grid grid-cols-6 gap-1.5 md:grid-cols-3 lg:grid-cols-6">
              {Array.from({ length: 6 }).map((_, idx) => {
                const mon = partyMons[idx];
                if (!mon) {
                  return (
                    <div key={`a-e-${idx}`} className="flex h-16 flex-col items-center justify-center rounded-lg border border-dashed lab-border text-[10px] lab-muted md:h-24">
                      #{idx + 1}
                    </div>
                  );
                }
                const isSelected = selectedMon?.locationId === mon.locationId;
                return (
                  <div
                    key={mon.locationId}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectMon(mon.locationId, window.innerWidth < 768)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectMon(mon.locationId, window.innerWidth < 768);
                      }
                    }}
                    className={`lab-tile group relative flex cursor-pointer flex-col items-center justify-between p-1.5 text-center md:h-24 ${
                      isSelected ? "lab-tile-selected" : ""
                    }`}
                  >
                    <button
                      type="button"
                      title="Move to Box"
                      aria-label={`Move ${mon.record.nickname || mon.pokemon.display_name} to Box`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetPokemonStatus(mon.locationId, "box");
                      }}
                      className="lab-btn absolute top-1 right-1 z-10 hidden p-0.5 opacity-0 transition group-hover:opacity-100 md:inline-flex cursor-pointer"
                    >
                      <ArrowDownToLine className="h-3 w-3 lab-muted" />
                    </button>
                    <span className="hidden self-start text-[10px] font-bold lab-accent-text tabular-nums md:inline">
                      Lv.{mon.record.level ?? "?"}
                    </span>
                    <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={40} />
                    <span className="w-full truncate text-[10px] font-bold lab-text md:text-[11px]">
                      {mon.record.nickname || mon.pokemon.display_name}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Box / Graveyard Sheet */}
          <div className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2">
              <div className="lab-seg-track inline-flex items-center gap-0.5">
                {filterButtons.map((fb) => (
                  <button
                    key={fb.key}
                    type="button"
                    onClick={() => setFilter(fb.key)}
                    className={`cursor-pointer px-2 py-1 text-xs font-semibold tabular-nums ${
                      filter === fb.key ? "lab-seg-active" : "lab-seg-idle"
                    }`}
                  >
                    {fb.label} {fb.count}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-52">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter Pokémon…"
                  className="lab-input w-full py-1 pr-7 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-6 md:pb-3">
              {displayedMons.length === 0 ? (
                <div className="py-10 text-center text-xs lab-muted">No Pokémon match your filter.</div>
              ) : (
                <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 ${isCompact ? "gap-2" : "gap-2.5"}`}>
                  {displayedMons.map((mon) => {
                    const isSelected = selectedMon?.locationId === mon.locationId;
                    const isDead = mon.record.status === "dead";
                    return (
                      <div
                        key={mon.locationId}
                        onClick={() => selectMon(mon.locationId, window.innerWidth < 768)}
                        className={`lab-tile group relative flex cursor-pointer flex-col items-center justify-between p-2 text-center ${
                          isSelected ? "lab-tile-selected" : ""
                        } ${isDead ? "opacity-80" : ""}`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className={`lab-badge px-1.5 py-0.2 text-[10px] font-bold ${isDead ? "lab-status-dead" : "lab-status-open"}`}>
                            Lv.{mon.record.level ?? "?"}
                          </span>
                          {mon.record.status === "box" && partyMons.length < 6 && (
                            <button
                              type="button"
                              title="Move to Party"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSetPokemonStatus(mon.locationId, "party");
                              }}
                              className="lab-btn p-1 opacity-0 transition group-hover:opacity-100 cursor-pointer"
                            >
                              <ArrowUpToLine className="h-3 w-3 lab-accent-text" />
                            </button>
                          )}
                        </div>
                        <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={50} />
                        <div className="w-full overflow-hidden">
                          <div className="truncate text-xs font-bold lab-text">{mon.record.nickname || mon.pokemon.display_name}</div>
                          <div className="truncate text-[10px] lab-muted">{mon.locationName}</div>
                          <div className="mt-1 flex justify-center gap-1">
                            {mon.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Always-Docked Inspector Sheet (Desktop md+) */}
        {selectedMon ? (
          <aside className="lab-sheet hidden min-h-0 flex-col overflow-hidden md:flex">
            <LabRosterInspector
              bundle={bundle}
              mon={selectedMon}
              partyCount={partyMons.length}
              onOpenTab={onOpenTab}
              onSetPokemonStatus={onSetPokemonStatus}
              onEditPokemonSet={onEditPokemonSet}
              onOpenEncounterModal={onOpenEncounterModal}
              onOpenCalc={onOpenCalc}
            />
          </aside>
        ) : (
          <aside className="lab-sheet hidden items-center justify-center p-6 text-center text-xs lab-muted md:flex">
            <div>
              <BoxIcon className="mx-auto mb-2 h-6 w-6 opacity-50" />
              Select a Pokémon to inspect
            </div>
          </aside>
        )}
      </div>

      {/* Mobile Inspector Bottom Sheet */}
      {inspectorDrawerOverlay}
    </>
  );
}
