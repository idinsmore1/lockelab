import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ChevronRight, Dna, ExternalLink, Lock, MapPin, Pencil, Skull, X } from "lucide-react";
import { getLocationDisplayName } from "../data/dex";
import { getNextEvolutions, type EvolutionConditionBadge, type NextEvolutionOption } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import {
  calculateActualStats, getNatureMultiplier, getTotalEvs,
  STAT_KEYS, STAT_SHORT_LABELS, ZERO_SPREAD, type StatKey,
} from "../data/stats";
import { getLockedFieldsList, useOptionalRunStore } from "../state/runStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, LockableEncounterField, PokemonStatus, RunState, TabKind } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { CategoryBadge, TypeBadge } from "./TypeBadge";
import { FieldLockButton, FOCUS_RING, formatMoveTooltip, getStatBarColor, HoverTooltip, LOCKABLE_FIELD_LABELS } from "./ui";

export interface CaughtPokemonItem {
  locationId: string; locationName: string; pokemonSlug: string; pokemon: PokemonEntry; record: EncounterRecord;
}

export function collectCaughtPokemon(bundle: GameBundle, run: RunState): CaughtPokemonItem[] {
  const list: CaughtPokemonItem[] = [];
  for (const [locId, record] of Object.entries(run.encounters)) {
    const pokemon = record.outcome === "caught" && record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
    if (pokemon && record.pokemonSlug) {
      list.push({ locationId: locId, locationName: getLocationDisplayName(bundle, run, locId), pokemonSlug: record.pokemonSlug, pokemon, record });
    }
  }
  return list;
}

export function resolveSelectedCaughtPokemon(caughtMons: CaughtPokemonItem[], selectedLocationId: string | null): CaughtPokemonItem | null {
  if (!caughtMons.length) return null;
  if (selectedLocationId) { const f = caughtMons.find((m) => m.locationId === selectedLocationId); if (f) return f; }
  return caughtMons.find((m) => m.record.status === "party") ?? caughtMons.find((m) => m.record.status === "box") ?? caughtMons.find((m) => m.record.status === "dead") ?? caughtMons[0];
}

const fmtConds = (c: EvolutionConditionBadge[]) => c.map((x) => (x.sublabel ? `${x.label} · ${x.sublabel}` : x.label)).join(" / ");

function EvoPreviewCard({ meta, pokemon, highlight = false }: { meta: GameBundle["meta"]; pokemon: PokemonEntry; highlight?: boolean }): ReactElement {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center text-center">
      <div className={`flex h-16 w-16 items-center justify-center rounded-xl border bg-white ${highlight ? "border-indigo-200 shadow-2xs" : "border-slate-200"}`}><PokemonSprite meta={meta} pokemon={pokemon} size={56} /></div>
      <p className={`mt-2 truncate text-xs font-bold ${highlight ? "text-indigo-700" : "text-slate-800"}`}>{pokemon.display_name}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
    </div>
  );
}

export interface EvolutionModalProps {
  bundle: GameBundle; sourcePokemon: PokemonEntry; sourceName: string; options: NextEvolutionOption[];
  onSelect: (targetSlug: string) => void; onClose: () => void;
}

export function EvolutionModal({ bundle, sourcePokemon, sourceName, options, onSelect, onClose }: EvolutionModalProps): ReactElement | null {
  if (typeof document === "undefined" || !options.length) return null;
  const single = options.length === 1 ? options[0] : null;
  const singleCond = single ? fmtConds(single.conditions) : "";

  return createPortal(
    <ModalShell
      isOpen onClose={onClose} escapeOptions={{ exclusive: true }} maxWidthClass="max-w-md"
      backdropClassName="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      panelClassName="ce-sheet-enter flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
      titleId="evolution-picker-title" closeLabel="Close evolution dialog"
      headerContent={
        <div className="min-w-0">
          <h2 id="evolution-picker-title" className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Dna className="h-4 w-4 text-indigo-600" />{single ? `Evolve ${sourceName}?` : `Evolve ${sourceName}`}
          </h2>
          {!single && <p className="mt-0.5 text-xs text-slate-500">Choose which evolution stage to update to:</p>}
        </div>
      }
      bodyClassName={single ? "space-y-4 p-5" : "grid max-h-[65dvh] grid-cols-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2"}
      footer={single ? (
        <>
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer">Cancel</button>
          <button type="button" onClick={() => onSelect(single.slug)} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-indigo-700 cursor-pointer">
            <Dna className="h-3.5 w-3.5" />Evolve into {single.pokemon.display_name}
          </button>
        </>
      ) : undefined}
    >
      {single ? (
        <div className="flex items-center justify-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <EvoPreviewCard meta={bundle.meta} pokemon={sourcePokemon} />
          <div className="flex shrink-0 flex-col items-center gap-1 px-1 text-indigo-600">
            <ArrowRight className="h-5 w-5" />
            {singleCond && <span className="max-w-[120px] truncate text-center text-sm font-semibold text-slate-600" title={singleCond}>{singleCond}</span>}
          </div>
          <EvoPreviewCard meta={bundle.meta} pokemon={single.pokemon} highlight />
        </div>
      ) : (
        options.map((option) => {
          const cond = fmtConds(option.conditions);
          return (
            <button key={option.slug} type="button" onClick={() => onSelect(option.slug)} className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 hover:shadow-xs cursor-pointer">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 group-hover:border-indigo-200 group-hover:bg-white"><PokemonSprite meta={bundle.meta} pokemon={option.pokemon} size={52} /></div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-bold text-slate-900 group-hover:text-indigo-700">{option.pokemon.display_name}</p>
                <div className="flex flex-wrap items-center gap-1">{option.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                {cond && <p className="truncate text-[11px] text-slate-500" title={cond}>{cond}</p>}
              </div>
            </button>
          );
        })
      )}
    </ModalShell>,
    document.body,
  );
}

export interface RosterInspectorCardProps {
  bundle: GameBundle; run: RunState; selectedLocationId: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onSwapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => void;
  onEvolvePokemon: (locationId: string, newPokemonSlug: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: (locationId: string) => void; onAfterAction?: () => void; embedded?: boolean;
}

const STATUS_BADGE: Record<PokemonStatus, string> = { party: "bg-indigo-100 text-indigo-700", dead: "bg-rose-100 text-rose-700", box: "bg-slate-100 text-slate-600", released: "bg-amber-100 text-amber-800" };
const STATUS_TABS: Array<{ status: PokemonStatus; label: string; activeText: string }> = [
  { status: "party", label: "Party", activeText: "text-indigo-600" },
  { status: "box", label: "Box", activeText: "text-indigo-600" },
  { status: "dead", label: "Graveyard", activeText: "text-rose-600" },
  { status: "released", label: "Released", activeText: "text-amber-700" },
];

export function RosterInspectorCard({
  bundle, run, selectedLocationId, onOpenTab, onSetPokemonStatus, onSwapPartyMember,
  onEvolvePokemon, onEditPokemonSet, onOpenEncounterModal, onOpenCalc, onAfterAction, embedded = false,
}: RosterInspectorCardProps): ReactElement | null {
  const runStore = useOptionalRunStore();
  const [isPickingSwap, setIsPickingSwap] = useState(false);
  const [isEvoOpen, setIsEvoOpen] = useState(false);
  const [deathNoteDraft, setDeathNoteDraft] = useState("");
  const [deathNoteSaved, setDeathNoteSaved] = useState(false);

  const caughtMons = useMemo(() => collectCaughtPokemon(bundle, run), [bundle, run]);
  const partyMons = useMemo(() => caughtMons.filter((m) => m.record.status === "party"), [caughtMons]);
  const activeMon = useMemo(() => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId), [caughtMons, selectedLocationId]);
  const activeLocId = activeMon?.locationId ?? null;
  const activeDeathNote = activeMon?.record.deathNote ?? "";

  useEffect(() => { setIsPickingSwap(false); setIsEvoOpen(false); setDeathNoteSaved(false); }, [activeLocId]);
  useEffect(() => { setDeathNoteDraft(activeDeathNote); }, [activeLocId, activeDeathNote]);
  useEffect(() => {
    if (!deathNoteSaved) return;
    const t = window.setTimeout(() => setDeathNoteSaved(false), 2000);
    return () => window.clearTimeout(t);
  }, [deathNoteSaved]);

  const nextEvos = useMemo(() => (activeMon ? getNextEvolutions(bundle, activeMon.pokemonSlug) : []), [bundle, activeMon]);
  if (!activeMon) return null;

  const { pokemon: activePokemon, record: activeRecord } = activeMon;
  const displayName = activeRecord.nickname.trim() || activePokemon.display_name;
  const showSpeciesSubtitle = Boolean(activeRecord.nickname.trim() && activeRecord.nickname.trim().toLowerCase() !== activePokemon.display_name.toLowerCase());
  const lbl = (slug: string | null | undefined, map: Record<string, { name: string }>, fb: string) => (slug ? map[slug]?.name ?? titleCaseSlug(slug, /[-_\s]+/) : fb);
  const natureEntry = activeRecord.nature ? bundle.natures[activeRecord.nature] : undefined;
  const natureName = natureEntry?.name ?? (activeRecord.nature ? titleCaseSlug(activeRecord.nature, /[-_\s]+/) : null);
  const naturePlusLabel = natureEntry?.increased_stat ? (STAT_SHORT_LABELS[natureEntry.increased_stat as StatKey] ?? null) : null;
  const natureMinusLabel = natureEntry?.decreased_stat ? (STAT_SHORT_LABELS[natureEntry.decreased_stat as StatKey] ?? null) : null;
  const abilitySlug = activeRecord.ability ?? null;
  const abilityDisplay = lbl(abilitySlug, bundle.abilities, "—");
  const abilityEffect = abilitySlug ? bundle.abilities[abilitySlug]?.short_effect : undefined;
  const heldItemDisplay = lbl(activeRecord.heldItem, bundle.items, "None");
  const hasIvs = activeRecord.ivs !== undefined;
  const hasEvs = activeRecord.evs !== undefined;
  const hasTrackedIvEv = hasIvs || hasEvs;
  const totalEvs = hasEvs && activeRecord.evs ? getTotalEvs(activeRecord.evs) : 0;
  const evPct = Math.min(100, Math.round((totalEvs / 510) * 100));
  const actualStats = hasTrackedIvEv && activeRecord.level !== null
    ? calculateActualStats(
        activePokemon.base_stats,
        activeRecord.level,
        natureEntry,
        activeRecord.ivs ?? ZERO_SPREAD,
        activeRecord.evs ?? ZERO_SPREAD,
      )
    : null;
  const lockedFields = getLockedFieldsList(activeRecord);
  const handleUnlockField = runStore
    ? (field: LockableEncounterField) => runStore.setEncounterFieldLock(activeMon.locationId, field, false)
    : undefined;
  const evolveTitle = nextEvos.length === 1
    ? `Evolve into ${nextEvos[0].pokemon.display_name}${nextEvos[0].conditions[0] ? ` (${fmtConds(nextEvos[0].conditions)})` : ""}`
    : `Choose evolution (${nextEvos.length} options)`;
  const statusLabel = activeRecord.status === "dead" ? "Graveyard" : activeRecord.status;

  const handleStatusClick = (target: PokemonStatus) => {
    if (target === "party") {
      if (activeRecord.status === "party") return;
      if (partyMons.length < 6) { onSetPokemonStatus(activeMon.locationId, "party"); setIsPickingSwap(false); }
      else setIsPickingSwap(true);
      return;
    }
    setIsPickingSwap(false);
    if (target === "dead") { setDeathNoteDraft(activeRecord.deathNote || ""); onSetPokemonStatus(activeMon.locationId, "dead", activeRecord.deathNote); }
    else if (target === "released") onSetPokemonStatus(activeMon.locationId, "released");
    else onSetPokemonStatus(activeMon.locationId, "box");
  };

  const runAct = (fn: () => void) => { onAfterAction?.(); fn(); };

  const content = (
    <div className="space-y-3.5">
      {/* Identity Hero */}
      <div className="flex items-center gap-3">
        <div className="flex h-15 w-15 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 shadow-2xs">
          <PokemonSprite meta={bundle.meta} pokemon={activePokemon} size={56} />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <h3 className="truncate text-base leading-tight font-bold text-slate-900">{displayName}</h3>
              {showSpeciesSubtitle && <span className="truncate text-xs text-slate-500">{activePokemon.display_name}</span>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 tabular-nums">Lv. {activeRecord.level ?? "?"}</span>
              <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE[activeRecord.status]}`}>{statusLabel}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1">{activePokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
              <span className="text-slate-300" aria-hidden="true">·</span>
              {bundle.locations[activeMon.locationId] ? (
                <button
                  type="button"
                  onClick={() => runAct(() => onOpenTab("location", activeMon.locationId, activeMon.locationName))}
                  className={`inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 text-xs font-medium text-indigo-600 transition hover:text-indigo-800 ${FOCUS_RING}`}
                >
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">{activeMon.locationName}</span>
                </button>
              ) : (
                <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-slate-500">
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">{activeMon.locationName}</span>
                </span>
              )}
            </div>
            {nextEvos.length > 0 && (
              <button
                type="button"
                onClick={() => setIsEvoOpen(true)}
                title={evolveTitle}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 ${FOCUS_RING}`}
              >
                <Dna className="h-3 w-3" aria-hidden="true" />
                <span>Evolve</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Status Switcher */}
      <div className="space-y-2">
        <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200/80 bg-slate-100 p-1">
          {STATUS_TABS.map(({ status, label, activeText }) => (
            <button
              key={status}
              type="button"
              onClick={() => handleStatusClick(status)}
              className={`rounded-md py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${FOCUS_RING} ${
                activeRecord.status === status ? `bg-white ${activeText} shadow-2xs` : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {isPickingSwap && (
          <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-indigo-900">Party is full (6/6) — pick who to swap to Box:</span>
              <button type="button" onClick={() => setIsPickingSwap(false)} aria-label="Cancel swap" className="text-indigo-500 hover:text-indigo-700 cursor-pointer"><X className="h-3.5 w-3.5" /></button>
            </div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {partyMons.map((p) => {
                const pMon = bundle.pokemon[p.pokemonSlug];
                return (
                  <button key={p.locationId} type="button" onClick={() => { onSwapPartyMember(activeMon.locationId, p.locationId); setIsPickingSwap(false); }} className="flex w-full items-center justify-between rounded-lg border border-indigo-100 bg-white p-2 text-left shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50/80 cursor-pointer">
                    <div className="flex items-center gap-2 overflow-hidden">
                      {pMon && <PokemonBoxIcon pokemon={pMon} />}
                      <div className="overflow-hidden"><p className="truncate text-xs font-bold text-slate-900">{p.record.nickname || pMon?.display_name || "Pokémon"}</p><p className="text-[10px] text-slate-500">Lv. {p.record.level ?? "?"}</p></div>
                    </div>
                    <span className="rounded-md bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-600">Swap</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Build Metadata Tiles */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 sm:gap-2 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/60 px-2.5 py-2 sm:block min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <span>Nature</span>
            {activeRecord.lockedFields?.nature && (
              <FieldLockButton field="nature" locked compact onToggle={handleUnlockField ? () => handleUnlockField("nature") : undefined} />
            )}
          </div>
          <div className="truncate font-semibold text-slate-900 sm:mt-0.5">
            {natureName ? (
              <>
                <span>{natureName}</span>
                {naturePlusLabel && natureMinusLabel && (
                  <span className="ml-1 text-[11px] font-medium">
                    (<span className="text-emerald-700">+{naturePlusLabel}</span>
                    <span className="text-slate-400"> / </span>
                    <span className="text-sky-700">-{natureMinusLabel}</span>)
                  </span>
                )}
              </>
            ) : <span className="font-normal text-slate-400">Not set</span>}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/60 px-2.5 py-2 sm:block min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <span>Ability</span>
            {activeRecord.lockedFields?.ability && (
              <FieldLockButton field="ability" locked compact onToggle={handleUnlockField ? () => handleUnlockField("ability") : undefined} />
            )}
          </div>
          <div className="min-w-0 sm:mt-0.5">
            {abilitySlug ? (
              <HoverTooltip heading={abilityDisplay} text={abilityEffect} className="min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => runAct(() => onOpenTab("ability", abilitySlug, abilityDisplay))}
                  className={`inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 truncate font-semibold text-indigo-600 transition hover:text-indigo-800 ${FOCUS_RING}`}
                >
                  <span className="truncate">{abilityDisplay}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </button>
              </HoverTooltip>
            ) : (
              <span className="font-normal text-slate-400">—</span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/60 px-2.5 py-2 sm:block min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <span>Held Item</span>
            {activeRecord.lockedFields?.heldItem && (
              <FieldLockButton field="heldItem" locked compact onToggle={handleUnlockField ? () => handleUnlockField("heldItem") : undefined} />
            )}
          </div>
          <div className={`truncate sm:mt-0.5 ${activeRecord.heldItem ? "font-semibold text-slate-900" : "font-normal text-slate-400"}`}>
            {heldItemDisplay}
          </div>
        </div>
      </div>

      {/* Unified Stat Matrix (Base + IV + EV + Actual) */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold tracking-wide text-slate-700 uppercase">Stats</span>
            <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
              BST {activePokemon.base_stats.bst}
            </span>
            {activeRecord.lockedFields?.ivs && (
              <FieldLockButton field="ivs" locked compact onToggle={handleUnlockField ? () => handleUnlockField("ivs") : undefined} />
            )}
            {activeRecord.lockedFields?.evs && (
              <FieldLockButton field="evs" locked compact onToggle={handleUnlockField ? () => handleUnlockField("evs") : undefined} />
            )}
          </div>
          {hasEvs ? (
            <div className="flex items-center gap-2">
              <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-slate-200/80 sm:block" aria-hidden="true">
                <div className={`h-full rounded-full ${totalEvs > 510 ? "bg-amber-500" : "bg-indigo-600"}`} style={{ width: `${evPct}%` }} />
              </div>
              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                totalEvs > 510 ? "border-amber-300 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-700"
              }`}>
                {totalEvs} / 510 EVs
              </span>
            </div>
          ) : !hasTrackedIvEv ? (
            <span className="text-[11px] text-slate-400">IVs / EVs not set</span>
          ) : null}
        </div>

        <div className="space-y-1.5 px-3 py-2.5 text-xs">
          <div className="grid grid-cols-[2.5rem_1.75rem_1fr_1.75rem_2.25rem_2.25rem] sm:grid-cols-[2.75rem_2rem_1fr_2.25rem_2.5rem_2.75rem] items-center gap-1.5 sm:gap-2 border-b border-slate-100 pb-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
            <span>Stat</span>
            <span className="text-right">Base</span>
            <span aria-hidden="true" />
            <span className="text-right">IV</span>
            <span className="text-right">EV</span>
            <span className="text-right">Act</span>
          </div>

          {STAT_KEYS.map((key) => {
            const baseVal = activePokemon.base_stats[key];
            const barPct = Math.min(100, Math.max(3, Math.round((baseVal / 180) * 100)));
            const mult = getNatureMultiplier(natureEntry, key);
            const isBoosted = mult > 1;
            const isLowered = mult < 1;
            const ivVal = hasIvs && activeRecord.ivs ? activeRecord.ivs[key] : null;
            const evVal = hasEvs && activeRecord.evs ? activeRecord.evs[key] : null;
            const actVal = actualStats ? actualStats[key] : null;

            const ivClass = ivVal === null
              ? "text-slate-300"
              : ivVal === 31
                ? "font-bold text-emerald-700"
                : ivVal === 0
                  ? "font-bold text-rose-600"
                  : "font-medium text-slate-700";
            const evClass = evVal === null
              ? "text-slate-300"
              : evVal > 0
                ? "font-bold text-indigo-700"
                : "text-slate-400";
            const actClass = actVal === null
              ? "text-slate-300"
              : isBoosted
                ? "font-bold text-emerald-700"
                : isLowered
                  ? "font-bold text-sky-700"
                  : "font-bold text-slate-900";

            return (
              <div
                key={key}
                className="grid grid-cols-[2.5rem_1.75rem_1fr_1.75rem_2.25rem_2.25rem] sm:grid-cols-[2.75rem_2rem_1fr_2.25rem_2.5rem_2.75rem] items-center gap-1.5 sm:gap-2 leading-none tabular-nums"
              >
                <span className={`text-[11px] ${isBoosted ? "font-bold text-emerald-700" : isLowered ? "font-bold text-sky-700" : "font-medium text-slate-500"}`}>
                  {STAT_SHORT_LABELS[key]}{isBoosted ? "+" : isLowered ? "-" : ""}
                </span>
                <span className="text-right font-mono text-[11px] font-medium text-slate-500">{baseVal}</span>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                  <div className={`h-full rounded-full ${getStatBarColor(baseVal)}`} style={{ width: `${barPct}%` }} />
                </div>
                <span className={`text-right font-mono text-[11px] ${ivClass}`}>{ivVal ?? "—"}</span>
                <span className={`text-right font-mono text-[11px] ${evClass}`}>{evVal ?? "—"}</span>
                <span className={`text-right font-mono text-xs ${actClass}`}>{actVal ?? "—"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {lockedFields.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
          <div className="flex items-center gap-1.5 font-semibold">
            <Lock className="h-3 w-3 shrink-0 text-amber-700" aria-hidden="true" />
            <span>Protected from save sync</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {lockedFields.map((field) => (
              <button
                key={field}
                type="button"
                disabled={!handleUnlockField}
                onClick={() => handleUnlockField?.(field)}
                title={handleUnlockField ? `Click to unlock ${LOCKABLE_FIELD_LABELS[field]}` : undefined}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-default"
              >
                <span>{LOCKABLE_FIELD_LABELS[field]}</span>
                {handleUnlockField && <X className="h-2.5 w-2.5" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Moves 2x2 Grid */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-wide text-slate-600 uppercase">Moves</span>
          {activeRecord.lockedFields?.moves && (
            <FieldLockButton
              field="moves"
              locked
              compact
              onToggle={handleUnlockField ? () => handleUnlockField("moves") : undefined}
            />
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {[0, 1, 2, 3].map((i) => {
            const slug = activeRecord.moves?.[i];
            const entry = slug ? bundle.moves[slug] : null;
            if (!slug && !entry) {
              return (
                <div key={i} className="flex min-h-[54px] items-center rounded-lg border border-dashed border-slate-200 bg-slate-50/40 px-2.5 py-2">
                  <span className="text-[11px] text-slate-400">— Empty slot</span>
                </div>
              );
            }
            const moveName = entry?.name ?? titleCaseSlug(slug!);
            const moveTip = entry ? formatMoveTooltip(moveName, entry) : null;
            const card = (
              <div className="flex w-full flex-col justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-bold text-slate-900">{moveName}</span>
                  {entry && <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">{entry.power ?? "—"}</span>}
                </div>
                {entry ? (
                  <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1">
                    <TypeBadge type={entry.type} size="xs" />
                    <CategoryBadge category={entry.category} />
                  </div>
                ) : (
                  <span className="mt-1 text-[10px] text-slate-400">Unknown move</span>
                )}
              </div>
            );
            return moveTip ? (
              <HoverTooltip key={i} heading={moveTip.heading} text={moveTip.text} className="w-full">
                {card}
              </HoverTooltip>
            ) : (
              <div key={i}>{card}</div>
            );
          })}
        </div>
      </div>

      {activeRecord.status === "dead" && (
        <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700"><Skull className="h-3.5 w-3.5" />Loss Note / Memorial</div>
            {deathNoteSaved && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700"><Check className="h-3 w-3" aria-hidden="true" />Saved</span>}
          </div>
          <textarea
            value={deathNoteDraft} onChange={(e) => { setDeathNoteDraft(e.target.value); if (deathNoteSaved) setDeathNoteSaved(false); }}
            onBlur={() => { if (deathNoteDraft !== activeDeathNote) { onSetPokemonStatus(activeMon.locationId, "dead", deathNoteDraft); setDeathNoteSaved(true); } }}
            placeholder="Add memorial note (e.g. Crit by Whitney's Miltank Rollout)..." rows={2}
            className="w-full rounded-lg border border-rose-200 bg-white p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
          <div className="flex justify-end"><button type="button" onClick={() => { onSetPokemonStatus(activeMon.locationId, "dead", deathNoteDraft); setDeathNoteSaved(true); }} className="rounded-md bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-rose-700 cursor-pointer">Save Note</button></div>
        </div>
      )}

      {/* Unified Action Footer */}
      <div className="border-t border-slate-100 pt-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={() => runAct(() => onEditPokemonSet(activeMon.locationId))}
            className={`flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-bold text-white shadow-2xs transition-colors hover:bg-indigo-700 sm:min-h-[34px] ${FOCUS_RING}`}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit Set &amp; Moves</span>
          </button>
          <div className="grid grid-cols-3 gap-1.5 sm:flex sm:shrink-0">
            <button
              type="button"
              onClick={() => runAct(() => onOpenCalc(activeMon.locationId))}
              className={`flex min-h-[38px] cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 sm:min-h-[34px] ${FOCUS_RING}`}
            >
              Calc
            </button>
            <button
              type="button"
              onClick={() => runAct(() => onOpenEncounterModal(activeMon.locationId))}
              className={`flex min-h-[38px] cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 sm:min-h-[34px] ${FOCUS_RING}`}
            >
              Encounter
            </button>
            <button
              type="button"
              onClick={() => runAct(() => onOpenTab("pokemon", activeMon.pokemonSlug, activePokemon.display_name))}
              className={`flex min-h-[38px] cursor-pointer items-center justify-center gap-0.5 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-indigo-600 transition-colors hover:bg-slate-50 sm:min-h-[34px] ${FOCUS_RING}`}
            >
              <span>Pokédex</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {isEvoOpen && nextEvos.length > 0 && (
        <EvolutionModal bundle={bundle} sourcePokemon={activePokemon} sourceName={displayName} options={nextEvos} onSelect={(t) => { onEvolvePokemon(activeMon.locationId, t); setIsEvoOpen(false); }} onClose={() => setIsEvoOpen(false)} />
      )}
    </div>
  );

  return embedded ? content : <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">{content}</section>;
}
