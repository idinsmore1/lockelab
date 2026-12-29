import { useEffect, useMemo, useState, type ReactElement } from "react";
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
import { FieldLockButton, FOCUS_RING, formatMoveTooltip, getBstBadgeClass, getStatBarColor, HoverTooltip, LOCKABLE_FIELD_LABELS } from "./ui";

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
      <div
        className={`flex h-16 w-16 items-center justify-center rounded-xl lab:rounded-[var(--ce-radius-sheet)] ${
          highlight
            ? "ce-sheet border-indigo-200 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)]"
            : "ce-well"
        }`}
      >
        <PokemonSprite meta={meta} pokemon={pokemon} size={56} />
      </div>
      <p className={`mt-2 truncate text-xs font-bold ${highlight ? "text-indigo-700 lab:text-[var(--ce-accent-text)]" : "text-slate-800 lab:text-[var(--ce-text)]"}`}>{pokemon.display_name}</p>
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

  return (
    <ModalShell
      isOpen onClose={onClose} escapeOptions={{ exclusive: true }} maxWidthClass="max-w-md"
      backdropClassName="ce-scrim fixed inset-0 z-[60] flex items-end justify-center p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      panelClassName="max-h-[90dvh]"
      titleId="evolution-picker-title" closeLabel="Close evolution dialog"
      headerContent={
        <div className="min-w-0">
          <h2 id="evolution-picker-title" className="flex items-center gap-1.5 text-sm font-bold text-slate-900 lab:text-[var(--ce-text)]">
            <Dna className="h-4 w-4 text-indigo-600 lab:text-[var(--ce-accent-text)]" />{single ? `Evolve ${sourceName}?` : `Evolve ${sourceName}`}
          </h2>
          {!single && <p className="mt-0.5 text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">Choose which evolution stage to update to:</p>}
        </div>
      }
      bodyClassName={single ? "space-y-4 p-5" : "grid max-h-[65dvh] grid-cols-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2"}
      footer={single ? (
        <>
          <button type="button" onClick={onClose} className={`ce-btn-secondary cursor-pointer px-4 py-2 font-semibold ${FOCUS_RING}`}>Cancel</button>
          <button type="button" onClick={() => onSelect(single.slug)} className={`ce-btn-primary cursor-pointer px-4 py-2 font-bold ${FOCUS_RING}`}>
            <Dna className="h-3.5 w-3.5" />Evolve into {single.pokemon.display_name}
          </button>
        </>
      ) : undefined}
    >
      {single ? (
        <div className="ce-well flex items-center justify-center gap-3 rounded-xl p-4 lab:rounded-[var(--ce-radius-sheet)]">
          <EvoPreviewCard meta={bundle.meta} pokemon={sourcePokemon} />
          <div className="flex shrink-0 flex-col items-center gap-1 px-1 text-indigo-600 lab:text-[var(--ce-accent-text)]">
            <ArrowRight className="h-5 w-5" />
            {singleCond && <span className="max-w-[120px] truncate text-center text-sm font-semibold text-slate-600 lab:text-[var(--ce-text-muted)]" title={singleCond}>{singleCond}</span>}
          </div>
          <EvoPreviewCard meta={bundle.meta} pokemon={single.pokemon} highlight />
        </div>
      ) : (
        options.map((option) => {
          const cond = fmtConds(option.conditions);
          return (
            <button key={option.slug} type="button" onClick={() => onSelect(option.slug)} className={`ce-sheet group flex cursor-pointer items-center gap-3 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 lab:rounded-[var(--ce-radius-control)] lab:hover:border-[var(--ce-accent)] lab:hover:bg-[var(--ce-accent-soft)] ${FOCUS_RING}`}>
              <div className="ce-well flex h-14 w-14 shrink-0 items-center justify-center rounded-xl lab:rounded-[var(--ce-radius-control)]"><PokemonSprite meta={bundle.meta} pokemon={option.pokemon} size={52} /></div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-bold text-slate-900 group-hover:text-indigo-700 lab:text-[var(--ce-text)] lab:group-hover:text-[var(--ce-accent-text)]">{option.pokemon.display_name}</p>
                <div className="flex flex-wrap items-center gap-1">{option.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                {cond && <p className="truncate text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]" title={cond}>{cond}</p>}
              </div>
            </button>
          );
        })
      )}
    </ModalShell>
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

const STATUS_BADGE: Record<PokemonStatus, string> = {
  party: "bg-indigo-100 text-indigo-700 lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]",
  dead: "bg-rose-100 text-rose-700 lab:border lab:border-rose-300/80 lab:bg-rose-50 lab:text-rose-700 lab:dark:border-rose-500/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-300",
  box: "bg-slate-100 text-slate-600 lab:border lab:border-emerald-300/80 lab:bg-emerald-50 lab:text-emerald-700 lab:dark:border-emerald-500/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-300",
  released: "bg-amber-100 text-amber-800 lab:border lab:border-amber-300/80 lab:bg-amber-50 lab:text-amber-800 lab:dark:border-amber-500/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-300",
};
const STATUS_TABS: Array<{ status: PokemonStatus; label: string; activeText: string; labActiveText: string }> = [
  { status: "party", label: "Party", activeText: "text-indigo-600", labActiveText: "lab:text-[var(--ce-accent-text)]" },
  { status: "box", label: "Box", activeText: "text-indigo-600", labActiveText: "lab:text-[var(--ce-accent-text)]" },
  { status: "dead", label: "Graveyard", activeText: "text-rose-600", labActiveText: "lab:text-rose-600 lab:dark:text-rose-400" },
  { status: "released", label: "Released", activeText: "text-amber-700", labActiveText: "lab:text-amber-700 lab:dark:text-amber-300" },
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
  const heldItemSlug = activeRecord.heldItem ?? null;
  const heldItemDisplay = lbl(heldItemSlug, bundle.items, "None");
  const heldItemEffect = heldItemSlug ? bundle.items[heldItemSlug]?.short_effect : undefined;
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
        <div className="ce-well flex h-15 w-15 shrink-0 items-center justify-center rounded-xl lab:rounded-[var(--ce-radius-sheet)] sm:h-16 sm:w-16">
          <PokemonSprite meta={bundle.meta} pokemon={activePokemon} size={56} />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <button
                type="button"
                onClick={() => runAct(() => onOpenTab("pokemon", activeMon.pokemonSlug, activePokemon.display_name))}
                title={`Open ${activePokemon.display_name} Pokédex entry`}
                className={`min-w-0 cursor-pointer truncate text-left ${FOCUS_RING} rounded-sm`}
              >
                <h3 className="truncate text-base leading-tight font-bold text-slate-900 hover:text-indigo-600 lab:text-[var(--ce-text)] lab:hover:text-[var(--ce-accent-text)]">{displayName}</h3>
              </button>
              {showSpeciesSubtitle && <span className="truncate text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">{activePokemon.display_name}</span>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 tabular-nums lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]">Lv. {activeRecord.level ?? "?"}</span>
              <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tabular-nums ${STATUS_BADGE[activeRecord.status]}`}>{statusLabel}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1">{activePokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
              <span className="text-slate-300 lab:text-[var(--ce-border)]" aria-hidden="true">·</span>
              {bundle.locations[activeMon.locationId] ? (
                <button
                  type="button"
                  onClick={() => runAct(() => onOpenTab("location", activeMon.locationId, activeMon.locationName))}
                  className={`inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 text-xs font-medium text-indigo-600 transition hover:text-indigo-800 lab:text-[var(--ce-accent-text)] lab:hover:underline ${FOCUS_RING}`}
                >
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)]" aria-hidden="true" />
                  <span className="truncate">{activeMon.locationName}</span>
                </button>
              ) : (
                <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-slate-500 lab:text-[var(--ce-text-muted)]">
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)]" aria-hidden="true" />
                  <span className="truncate">{activeMon.locationName}</span>
                </span>
              )}
            </div>
            {nextEvos.length > 0 && (
              <button
                type="button"
                onClick={() => setIsEvoOpen(true)}
                title={evolveTitle}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
              >
                <Dna className="h-3 w-3" aria-hidden="true" />
                <span>Evolve</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Status Switcher (strictly mobile-only in Lab via lab:md:hidden) */}
      <div className="space-y-2 lab:md:hidden">
        <div role="group" aria-label="Pokémon status" className="ce-well ce-segmented-track grid grid-cols-4 gap-1 p-1 lab:rounded-[var(--ce-radius-control)]">
          {STATUS_TABS.map(({ status, label, activeText, labActiveText }) => (
            <button
              key={status}
              type="button"
              aria-pressed={activeRecord.status === status}
              onClick={() => handleStatusClick(status)}
              className={`rounded-md py-1.5 text-[11px] font-bold transition-colors cursor-pointer lab:min-h-[40px] ${FOCUS_RING} ${
                activeRecord.status === status
                  ? `ce-segmented-active ${activeText} ${labActiveText}`
                  : "border border-transparent text-slate-600 hover:text-slate-900 lab:text-[var(--ce-text-muted)] lab:hover:text-[var(--ce-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {isPickingSwap && (
          <div className="ce-well space-y-2 rounded-xl border-indigo-200 p-3 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-indigo-900 lab:text-[var(--ce-text)]">Party is full (6/6) — pick who to swap to Box:</span>
              <button type="button" onClick={() => setIsPickingSwap(false)} aria-label="Cancel swap" className="text-indigo-500 hover:text-indigo-700 lab:text-[var(--ce-text-muted)] lab:hover:text-[var(--ce-text)] cursor-pointer"><X className="h-3.5 w-3.5" /></button>
            </div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {partyMons.map((p) => {
                const pMon = bundle.pokemon[p.pokemonSlug];
                return (
                  <button key={p.locationId} type="button" onClick={() => { onSwapPartyMember(activeMon.locationId, p.locationId); setIsPickingSwap(false); }} className="ce-sheet flex w-full cursor-pointer items-center justify-between rounded-lg p-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/80 lab:rounded-[var(--ce-radius-control)] lab:hover:border-[var(--ce-accent)]">
                    <div className="flex items-center gap-2 overflow-hidden">
                      {pMon && <PokemonBoxIcon pokemon={pMon} />}
                      <div className="overflow-hidden"><p className="truncate text-xs font-bold text-slate-900 lab:text-[var(--ce-text)]">{p.record.nickname || pMon?.display_name || "Pokémon"}</p><p className="text-[10px] text-slate-500 lab:text-[var(--ce-text-muted)] tabular-nums">Lv. {p.record.level ?? "?"}</p></div>
                    </div>
                    <span className="rounded-md bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-600 lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]">Swap</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Build Metadata Tiles */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 sm:gap-2 text-xs">
        <div className="ce-well flex min-w-0 items-center justify-between gap-2 px-2.5 py-2 sm:block lab:rounded-[var(--ce-radius-control)]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 lab:text-[var(--ce-text-muted)]">
            <span>Nature</span>
            {activeRecord.lockedFields?.nature && (
              <FieldLockButton field="nature" locked compact onToggle={handleUnlockField ? () => handleUnlockField("nature") : undefined} />
            )}
          </div>
          <div className="truncate font-semibold text-slate-900 lab:text-[var(--ce-text)] sm:mt-0.5">
            {natureName ? (
              <>
                <span>{natureName}</span>
                {naturePlusLabel && natureMinusLabel && (
                  <span className="ml-1 text-[11px] font-medium">
                    (<span className="text-emerald-700 lab:text-emerald-600 lab:dark:text-emerald-400">+{naturePlusLabel}</span>
                    <span className="text-slate-400 lab:text-[var(--ce-text-muted)]"> / </span>
                    <span className="text-sky-700 lab:text-rose-600 lab:dark:text-rose-400">−{natureMinusLabel}</span>)
                  </span>
                )}
              </>
            ) : <span className="font-normal text-slate-400 lab:text-[var(--ce-text-muted)]">Not set</span>}
          </div>
        </div>

        <div className="ce-well flex min-w-0 items-center justify-between gap-2 px-2.5 py-2 sm:block lab:rounded-[var(--ce-radius-control)]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 lab:text-[var(--ce-text-muted)]">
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
                  className={`inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 truncate font-semibold text-indigo-600 transition hover:text-indigo-800 lab:text-[var(--ce-accent-text)] lab:hover:underline ${FOCUS_RING}`}
                >
                  <span className="truncate">{abilityDisplay}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </button>
              </HoverTooltip>
            ) : (
              <span className="font-normal text-slate-400 lab:text-[var(--ce-text-muted)]">—</span>
            )}
          </div>
        </div>

        <div className="ce-well flex min-w-0 items-center justify-between gap-2 px-2.5 py-2 sm:block lab:rounded-[var(--ce-radius-control)]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 lab:text-[var(--ce-text-muted)]">
            <span>Held Item</span>
            {activeRecord.lockedFields?.heldItem && (
              <FieldLockButton field="heldItem" locked compact onToggle={handleUnlockField ? () => handleUnlockField("heldItem") : undefined} />
            )}
          </div>
          <div className={`min-w-0 truncate sm:mt-0.5 ${heldItemSlug ? "font-semibold text-slate-900 lab:text-[var(--ce-text)]" : "font-normal text-slate-400 lab:text-[var(--ce-text-muted)]"}`}>
            {heldItemSlug && heldItemEffect ? (
              <HoverTooltip heading={heldItemDisplay} text={heldItemEffect} className="min-w-0 max-w-full">
                <span className="inline-block max-w-full truncate">{heldItemDisplay}</span>
              </HoverTooltip>
            ) : (
              heldItemDisplay
            )}
          </div>
        </div>
      </div>

      {/* Unified Stat Matrix (Base Stats + IV + EV + Actual) */}
      <div className="ce-sheet overflow-hidden lab:overflow-visible lab:rounded-none lab:border-x-0 lab:border-b-0 lab:border-t lab:border-[var(--ce-border)] lab:bg-transparent lab:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs lab:border-b-0 lab:bg-transparent lab:px-0 lab:pt-3 lab:pb-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold tracking-wide text-slate-700 uppercase lab:font-semibold lab:tracking-[0.05em] lab:text-[var(--ce-text-muted)]">Base Stats</span>
            <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums lab:rounded-[var(--ce-radius-badge)] lab:font-sans ${getBstBadgeClass(activePokemon.base_stats.bst)}`}>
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
              <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-slate-200/80 lab:rounded-sm lab:bg-[var(--ce-well)] sm:block" aria-hidden="true">
                <div className={`h-full rounded-full lab:rounded-sm ${totalEvs > 510 ? "bg-amber-500" : "bg-indigo-600 lab:bg-[var(--ce-accent)]"}`} style={{ width: `${evPct}%` }} />
              </div>
              <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums lab:rounded-[var(--ce-radius-badge)] lab:font-sans ${
                totalEvs > 510
                  ? "border-amber-300 bg-amber-50 text-amber-800 lab:border-amber-500/40 lab:bg-amber-500/15 lab:text-amber-700 lab:dark:text-amber-300"
                  : "border-slate-200 bg-[var(--ce-surface)] text-slate-700 lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)] lab:text-[var(--ce-text)]"
              }`}>
                EVs {totalEvs}/510
              </span>
            </div>
          ) : !hasTrackedIvEv ? (
            <span className="text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">IVs / EVs not set</span>
          ) : null}
        </div>

        <div className="space-y-1.5 px-3 py-2.5 text-xs lab:px-0 lab:pt-1 lab:pb-0">
          <div className="grid grid-cols-[2.5rem_1.75rem_1fr_1.75rem_2.25rem_2.25rem] sm:grid-cols-[2.75rem_2rem_1fr_2.25rem_2.5rem_2.75rem] items-center gap-1.5 sm:gap-2 border-b border-slate-100 pb-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase lab:border-[var(--ce-border)]/70 lab:text-[var(--ce-text-muted)]">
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
              ? "text-slate-300 lab:text-[var(--ce-text-muted)] lab:opacity-50"
              : ivVal === 31
                ? "font-bold text-emerald-700 lab:text-emerald-600 lab:dark:text-emerald-400"
                : ivVal === 0
                  ? "font-bold text-rose-600 lab:dark:text-rose-400"
                  : "font-medium text-slate-700 lab:text-[var(--ce-text)]";
            const evClass = evVal === null
              ? "text-slate-300 lab:text-[var(--ce-text-muted)] lab:opacity-50"
              : evVal > 0
                ? "font-bold text-indigo-700 lab:text-[var(--ce-accent-text)]"
                : "text-slate-400 lab:text-[var(--ce-text-muted)] lab:opacity-60";
            const actClass = actVal === null
              ? "text-slate-300 lab:text-[var(--ce-text-muted)] lab:opacity-50"
              : isBoosted
                ? "font-bold text-emerald-700 lab:text-emerald-600 lab:dark:text-emerald-400"
                : isLowered
                  ? "font-bold text-sky-700 lab:text-rose-600 lab:dark:text-rose-400"
                  : "font-bold text-slate-900 lab:text-[var(--ce-text)]";

            return (
              <div
                key={key}
                className="grid grid-cols-[2.5rem_1.75rem_1fr_1.75rem_2.25rem_2.25rem] sm:grid-cols-[2.75rem_2rem_1fr_2.25rem_2.5rem_2.75rem] items-center gap-1.5 sm:gap-2 leading-none tabular-nums"
              >
                <span className={`text-[11px] ${isBoosted ? "font-bold text-emerald-700 lab:text-emerald-600 lab:dark:text-emerald-400" : isLowered ? "font-bold text-sky-700 lab:text-rose-600 lab:dark:text-rose-400" : "font-medium text-slate-500 lab:text-[var(--ce-text-muted)]"}`}>
                  {STAT_SHORT_LABELS[key]}{isBoosted ? "+" : isLowered ? "−" : ""}
                </span>
                <span className="text-right font-mono text-[11px] font-medium text-slate-500 lab:font-sans lab:font-bold lab:text-[var(--ce-text)]">{baseVal}</span>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70 lab:rounded-sm lab:bg-[var(--ce-well)]">
                  <div className={`h-full rounded-full lab:rounded-sm ${getStatBarColor(baseVal)}`} style={{ width: `${barPct}%` }} />
                </div>
                <span className={`text-right font-mono text-[11px] lab:font-sans ${ivClass}`}>{ivVal ?? "—"}</span>
                <span className={`text-right font-mono text-[11px] lab:font-sans ${evClass}`}>{evVal ?? "—"}</span>
                <span className={`text-right font-mono text-xs lab:font-sans ${actClass}`}>{actVal ?? "—"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {lockedFields.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 lab:rounded-[var(--ce-radius-control)] lab:border-amber-500/35 lab:bg-amber-500/10 lab:text-amber-800 lab:dark:text-amber-300">
          <div className="flex items-center gap-1.5 font-semibold">
            <Lock className="h-3 w-3 shrink-0 text-amber-700 lab:dark:text-amber-400" aria-hidden="true" />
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
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-[var(--ce-surface)] px-2 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-default lab:border-amber-500/40 lab:bg-[var(--ce-surface)] lab:text-amber-800 lab:dark:text-amber-300"
              >
                <span>{LOCKABLE_FIELD_LABELS[field]}</span>
                {handleUnlockField && <X className="h-2.5 w-2.5" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Moves 2x2 Grid */}
      <div className="space-y-1.5 lab:border-t lab:border-[var(--ce-border)] lab:pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold tracking-wide text-slate-600 uppercase lab:font-semibold lab:tracking-[0.05em] lab:text-[var(--ce-text-muted)]">Moves</span>
            {activeRecord.lockedFields?.moves && (
              <FieldLockButton
                field="moves"
                locked
                compact
                onToggle={handleUnlockField ? () => handleUnlockField("moves") : undefined}
              />
            )}
          </div>
          <button
            type="button"
            onClick={() => runAct(() => onEditPokemonSet(activeMon.locationId))}
            className={`ce-btn-ghost hidden cursor-pointer px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ce-accent-text)] lab:inline-flex ${FOCUS_RING}`}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            <span>Edit Set</span>
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {[0, 1, 2, 3].map((i) => {
            const slug = activeRecord.moves?.[i];
            const entry = slug ? bundle.moves[slug] : null;
            if (!slug && !entry) {
              return (
                <div key={i} className="flex min-h-[54px] items-center rounded-lg border border-dashed border-slate-200 bg-slate-50/40 px-2.5 py-2 lab:rounded-[var(--ce-radius-control)] lab:border-[var(--ce-border)] lab:bg-transparent">
                  <span className="text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">— Empty slot</span>
                </div>
              );
            }
            const moveName = entry?.name ?? titleCaseSlug(slug!);
            const moveTip = entry ? formatMoveTooltip(moveName, entry) : null;
            const card = (
              <div className="ce-well flex w-full flex-col justify-between rounded-lg px-2.5 py-2 lab:rounded-[var(--ce-radius-control)]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-bold text-slate-900 lab:text-[var(--ce-text)]">{moveName}</span>
                  {entry && <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums lab:font-sans lab:text-[var(--ce-text-muted)]">{entry.power ?? "—"}</span>}
                </div>
                {entry ? (
                  <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1 lab:border-[var(--ce-border)]/70">
                    <TypeBadge type={entry.type} size="xs" />
                    <CategoryBadge category={entry.category} />
                  </div>
                ) : (
                  <span className="mt-1 text-[10px] text-slate-400 lab:text-[var(--ce-text-muted)]">Unknown move</span>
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
        <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/50 p-3 lab:rounded-[var(--ce-radius-control)] lab:border-rose-500/35 lab:bg-rose-500/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700 lab:dark:text-rose-300"><Skull className="h-3.5 w-3.5" />Loss Note / Memorial</div>
            {deathNoteSaved && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 lab:text-emerald-600 lab:dark:text-emerald-400"><Check className="h-3 w-3" aria-hidden="true" />Saved</span>}
          </div>
          <textarea
            value={deathNoteDraft} onChange={(e) => { setDeathNoteDraft(e.target.value); if (deathNoteSaved) setDeathNoteSaved(false); }}
            onBlur={() => { if (deathNoteDraft !== activeDeathNote) { onSetPokemonStatus(activeMon.locationId, "dead", deathNoteDraft); setDeathNoteSaved(true); } }}
            placeholder="Add memorial note (e.g. Crit by Whitney's Miltank Rollout)..." rows={2}
            className="ce-input border-rose-200 p-2 text-base placeholder:text-slate-400 focus:ring-2 focus:ring-rose-500 lab:border-rose-500/35 sm:text-xs"
          />
          <div className="flex justify-end"><button type="button" onClick={() => { onSetPokemonStatus(activeMon.locationId, "dead", deathNoteDraft); setDeathNoteSaved(true); }} className="cursor-pointer rounded-md bg-rose-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-rose-700">Save Note</button></div>
        </div>
      )}

      {/* Unified Action Footer */}
      <div className="@container border-t border-slate-100 pt-3 lab:border-[var(--ce-border)]">
        <div className="grid grid-cols-2 gap-1.5 @[25rem]:flex @[25rem]:items-center">
          <button
            type="button"
            onClick={() => runAct(() => onOpenTab("pokemon", activeMon.pokemonSlug, activePokemon.display_name))}
            className={`ce-btn-secondary flex min-h-[38px] cursor-pointer items-center justify-center gap-0.5 rounded-md px-2.5 py-2 font-semibold whitespace-nowrap text-indigo-600 lab:text-[var(--ce-accent-text)] @[25rem]:min-h-[34px] @[25rem]:flex-auto ${FOCUS_RING}`}
          >
            <span>Pokédex</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => runAct(() => onEditPokemonSet(activeMon.locationId))}
            className={`ce-btn-primary flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 font-bold whitespace-nowrap @[25rem]:min-h-[34px] @[25rem]:flex-auto ${FOCUS_RING}`}
          >
            <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Edit Set &amp; Moves</span>
          </button>
          <button
            type="button"
            onClick={() => runAct(() => onOpenEncounterModal(activeMon.locationId))}
            className={`ce-btn-secondary flex min-h-[38px] cursor-pointer items-center justify-center rounded-md px-2.5 py-2 font-semibold whitespace-nowrap @[25rem]:min-h-[34px] @[25rem]:flex-auto ${FOCUS_RING}`}
          >
            Encounter
          </button>
          <button
            type="button"
            onClick={() => runAct(() => onOpenCalc(activeMon.locationId))}
            className={`ce-btn-secondary flex min-h-[38px] cursor-pointer items-center justify-center rounded-md px-2.5 py-2 font-semibold whitespace-nowrap @[25rem]:min-h-[34px] @[25rem]:flex-auto ${FOCUS_RING}`}
          >
            Calc
          </button>
        </div>
      </div>

      {isEvoOpen && nextEvos.length > 0 && (
        <EvolutionModal bundle={bundle} sourcePokemon={activePokemon} sourceName={displayName} options={nextEvos} onSelect={(t) => { onEvolvePokemon(activeMon.locationId, t); setIsEvoOpen(false); }} onClose={() => setIsEvoOpen(false)} />
      )}
    </div>
  );

  return embedded ? content : <section className="ce-sheet p-4">{content}</section>;
}
