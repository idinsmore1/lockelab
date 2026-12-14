import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ChevronRight, Dna, ExternalLink, Lock, Pencil, Skull, X } from "lucide-react";
import { getLocationDisplayName } from "../data/dex";
import { getNextEvolutions, type EvolutionConditionBadge, type NextEvolutionOption } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { formatNatureLabel, STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
import { getLockedFieldsList, useOptionalRunStore } from "../state/runStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, LockableEncounterField, PokemonStatus, RunState, TabKind } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { CategoryBadge, TypeBadge } from "./TypeBadge";
import { FieldLockButton, HoverTooltip, LOCKABLE_FIELD_LABELS } from "./ui";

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
  onOpenCalc: () => void; onAfterAction?: () => void; embedded?: boolean;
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
  const lbl = (slug: string | null | undefined, map: Record<string, { name: string }>, fb: string) => (slug ? map[slug]?.name ?? titleCaseSlug(slug, /[-_\s]+/) : fb);
  const natureEntry = activeRecord.nature ? bundle.natures[activeRecord.nature] : undefined;
  const natureDisplay = natureEntry
    ? formatNatureLabel(natureEntry, STAT_SHORT_LABELS)
    : activeRecord.nature
      ? titleCaseSlug(activeRecord.nature, /[-_\s]+/)
      : "Not set";
  const abilitySlug = activeRecord.ability ?? null;
  const abilityDisplay = lbl(abilitySlug, bundle.abilities, "—");
  const abilityEffect = abilitySlug ? bundle.abilities[abilitySlug]?.short_effect : undefined;
  const metaRows: Array<{ label: string; value: string; field: LockableEncounterField }> = [
    { label: "Nature", value: natureDisplay, field: "nature" },
    { label: "Ability", value: abilityDisplay, field: "ability" },
    { label: "Held Item", value: lbl(activeRecord.heldItem, bundle.items, "None"), field: "heldItem" },
  ];
  const lockedFields = getLockedFieldsList(activeRecord);
  const handleUnlockField = runStore
    ? (field: LockableEncounterField) => runStore.setEncounterFieldLock(activeMon.locationId, field, false)
    : undefined;
  const evolveTitle = nextEvos.length === 1
    ? `Evolve into ${nextEvos[0].pokemon.display_name}${nextEvos[0].conditions[0] ? ` (${fmtConds(nextEvos[0].conditions)})` : ""}`
    : `Choose evolution (${nextEvos.length} options)`;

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
  const statBarColor = (v: number) =>
    v < 30 ? "bg-red-500" : v < 60 ? "bg-orange-500" : v < 90 ? "bg-amber-400" : v < 120 ? "bg-lime-500" : v < 150 ? "bg-emerald-500" : "bg-cyan-500";

  const content = (
    <div className="space-y-4">
      <div className={embedded ? "grid grid-cols-1 items-center gap-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" : "space-y-3"}>
        <div className="flex items-center gap-3">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 shadow-2xs"><PokemonSprite meta={bundle.meta} pokemon={activePokemon} size={60} /></div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-600">Lv. {activeRecord.level ?? "?"}</span>
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE[activeRecord.status]}`}>{activeRecord.status}</span>
            </div>
            <h3 className="truncate text-sm font-bold text-slate-900">{displayName}</h3>
            <p className="truncate text-xs text-slate-500">{activePokemon.display_name}</p>
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              <div className="flex items-center gap-1">{activePokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
              {nextEvos.length > 0 && (
                <button type="button" onClick={() => setIsEvoOpen(true)} title={evolveTitle} className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer"><Dna className="h-3 w-3" />Evolve</button>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between text-[10px]">
            <span className="font-semibold tracking-wide text-slate-500 uppercase">Base stats</span>
            <span className="font-mono font-semibold text-slate-700 tabular-nums">BST {activePokemon.base_stats.bst}</span>
          </div>
          <div className="space-y-1">
            {STAT_KEYS.map((key) => {
              const val = activePokemon.base_stats[key];
              const pct = Math.min(100, Math.max(3, Math.round((val / 180) * 100)));
              return (
                <div key={key} className="flex items-center gap-1.5 text-[11px] leading-none">
                  <span className="w-7 shrink-0 font-medium text-slate-500">{STAT_SHORT_LABELS[key]}</span>
                  <span className="w-6 shrink-0 text-right font-mono font-semibold text-slate-900 tabular-nums">{val}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/70">
                    <div className={`h-full rounded-full ${statBarColor(val)}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <button type="button" onClick={() => runAct(() => onEditPokemonSet(activeMon.locationId))} className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white shadow-2xs transition-all hover:bg-indigo-700 lg:min-h-0 cursor-pointer"><Pencil className="h-3.5 w-3.5" />Edit Set &amp; Moves</button>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
          {STATUS_TABS.map(({ status, label, activeText }) => (
            <button key={status} type="button" onClick={() => handleStatusClick(status)} className={`rounded-lg py-1.5 text-[11px] font-bold transition-all cursor-pointer ${activeRecord.status === status ? `bg-white ${activeText} shadow-2xs` : "text-slate-600 hover:text-slate-900"}`}>{label}</button>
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
                  <button key={p.locationId} type="button" onClick={() => { onSwapPartyMember(activeMon.locationId, p.locationId); setIsPickingSwap(false); }} className="flex w-full items-center justify-between rounded-lg border border-indigo-100 bg-white p-2 text-left shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-50/80 cursor-pointer">
                    <div className="flex items-center gap-2 overflow-hidden">
                      {pMon && <PokemonBoxIcon pokemon={pMon} />}
                      <div className="overflow-hidden"><p className="truncate text-xs font-bold text-slate-900">{p.record.nickname || pMon?.display_name || "Pokémon"}</p><p className="text-[10px] text-slate-500">Lv. {p.record.level ?? "?"}</p></div>
                    </div>
                    <span className="rounded bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-600">Swap</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-slate-500">Caught at</span>
          {bundle.locations[activeMon.locationId] ? (
            <button type="button" onClick={() => runAct(() => onOpenTab("location", activeMon.locationId, activeMon.locationName))} className="flex items-center gap-1 truncate font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer">
              <span className="truncate">{activeMon.locationName}</span><ExternalLink className="h-3 w-3 shrink-0" />
            </button>
          ) : <span className="truncate font-semibold text-slate-900">{activeMon.locationName}</span>}
        </div>
        {metaRows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium text-slate-500">
              <span>{row.label}</span>
              {activeRecord.lockedFields?.[row.field] && (
                <FieldLockButton
                  field={row.field}
                  locked
                  compact
                  onToggle={handleUnlockField ? () => handleUnlockField(row.field) : undefined}
                />
              )}
            </span>
            {row.field === "ability" && abilitySlug ? (
              <HoverTooltip heading={abilityDisplay} text={abilityEffect} className="min-w-0">
                <button
                  type="button"
                  onClick={() => runAct(() => onOpenTab("ability", abilitySlug, abilityDisplay))}
                  className="flex min-w-0 cursor-pointer items-center gap-1 truncate font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <span className="truncate">{abilityDisplay}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </button>
              </HoverTooltip>
            ) : (
              <span className="truncate font-semibold text-slate-900">{row.value}</span>
            )}
          </div>
        ))}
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
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-default"
              >
                <span>{LOCKABLE_FIELD_LABELS[field]}</span>
                {handleUnlockField && <X className="h-2.5 w-2.5" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">Moves</span>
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
            const slug = activeRecord.moves?.[i]; const entry = slug ? bundle.moves[slug] : null;
            return (
              <div key={i} className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2">
                <span className="truncate text-xs font-bold text-slate-900">{entry?.name ?? (slug ? titleCaseSlug(slug) : "—")}</span>
                {entry ? <div className="mt-1 flex items-center justify-between border-t border-slate-100 pt-1"><TypeBadge type={entry.type} size="xs" /><CategoryBadge category={entry.category} /></div>
                  : <span className="mt-1 text-[10px] text-slate-400">Not set</span>}
              </div>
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
          <div className="flex justify-end"><button type="button" onClick={() => { onSetPokemonStatus(activeMon.locationId, "dead", deathNoteDraft); setDeathNoteSaved(true); }} className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs transition-all hover:bg-rose-700 cursor-pointer">Save Note</button></div>
        </div>
      )}

      <div className="space-y-2 border-t border-slate-100 pt-3">
        <div className="grid grid-cols-2 gap-1.5">
          {[{ label: "Open in Calc", onClick: () => runAct(onOpenCalc) }, { label: "Edit Encounter", onClick: () => runAct(() => onOpenEncounterModal(activeMon.locationId)) }].map((btn) => (
            <button key={btn.label} type="button" onClick={btn.onClick} className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold text-slate-700 transition-all hover:bg-slate-100 lg:min-h-0 cursor-pointer">{btn.label}</button>
          ))}
        </div>
        <button type="button" onClick={() => runAct(() => onOpenTab("pokemon", activeMon.pokemonSlug, activePokemon.display_name))} className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-600 transition-all hover:bg-slate-50 lg:min-h-0 cursor-pointer">Pokédex Page<ChevronRight className="h-3.5 w-3.5" /></button>
      </div>

      {isEvoOpen && nextEvos.length > 0 && (
        <EvolutionModal bundle={bundle} sourcePokemon={activePokemon} sourceName={displayName} options={nextEvos} onSelect={(t) => { onEvolvePokemon(activeMon.locationId, t); setIsEvoOpen(false); }} onClose={() => setIsEvoOpen(false)} />
      )}
    </div>
  );

  return embedded ? content : <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">{content}</section>;
}
