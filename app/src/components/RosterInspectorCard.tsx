import { useEffect, useMemo, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ChevronRight, Dna, ExternalLink, Pencil, Skull, X } from "lucide-react";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { CategoryBadge, TypeBadge } from "./TypeBadge";
import { getLocationDisplayName } from "../data/dex";
import { getNextEvolutions, type EvolutionConditionBadge, type NextEvolutionOption } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import type { EncounterRecord, PokemonStatus, RunState, TabKind } from "../types/run";

export interface CaughtPokemonItem {
  locationId: string;
  locationName: string;
  pokemonSlug: string;
  pokemon: PokemonEntry;
  record: EncounterRecord;
}

export function collectCaughtPokemon(bundle: GameBundle, run: RunState): CaughtPokemonItem[] {
  const list: CaughtPokemonItem[] = [];
  for (const [locId, record] of Object.entries(run.encounters)) {
    if (record.outcome === "caught" && record.pokemonSlug) {
      const pokemon = bundle.pokemon[record.pokemonSlug];
      if (pokemon) {
        list.push({
          locationId: locId,
          locationName: getLocationDisplayName(bundle, run, locId),
          pokemonSlug: record.pokemonSlug,
          pokemon,
          record,
        });
      }
    }
  }
  return list;
}

export function resolveSelectedCaughtPokemon(
  caughtMons: CaughtPokemonItem[],
  selectedLocationId: string | null,
): CaughtPokemonItem | null {
  if (caughtMons.length === 0) return null;
  if (selectedLocationId) {
    const found = caughtMons.find((m) => m.locationId === selectedLocationId);
    if (found) return found;
  }
  return (
    caughtMons.find((m) => m.record.status === "party") ??
    caughtMons.find((m) => m.record.status === "box") ??
    caughtMons.find((m) => m.record.status === "dead") ??
    caughtMons[0]
  );
}

function formatConditionSummary(conditions: EvolutionConditionBadge[]): string {
  return conditions.map((c) => (c.sublabel ? `${c.label} · ${c.sublabel}` : c.label)).join(" / ");
}

function EvoPreviewCard({
  meta,
  pokemon,
  highlight = false,
}: {
  meta: GameBundle["meta"];
  pokemon: PokemonEntry;
  highlight?: boolean;
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center text-center">
      <div
        className={`flex h-16 w-16 items-center justify-center rounded-xl border bg-white ${
          highlight ? "border-indigo-200 shadow-2xs" : "border-slate-200"
        }`}
      >
        <PokemonSprite meta={meta} pokemon={pokemon} size={56} />
      </div>
      <p className={`mt-2 truncate text-xs font-bold ${highlight ? "text-indigo-700" : "text-slate-800"}`}>
        {pokemon.display_name}
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-1">
        {pokemon.types.map((t) => (
          <TypeBadge key={t} type={t} size="xs" />
        ))}
      </div>
    </div>
  );
}

export interface EvolutionModalProps {
  bundle: GameBundle;
  sourcePokemon: PokemonEntry;
  sourceName: string;
  options: NextEvolutionOption[];
  onSelect: (targetSlug: string) => void;
  onClose: () => void;
}

export function EvolutionModal({
  bundle,
  sourcePokemon,
  sourceName,
  options,
  onSelect,
  onClose,
}: EvolutionModalProps): ReactElement | null {
  if (typeof document === "undefined" || options.length === 0) return null;

  const isSingle = options.length === 1;
  const singleTarget = isSingle ? options[0] : null;
  const singleCondText = singleTarget ? formatConditionSummary(singleTarget.conditions) : "";

  return createPortal(
    <ModalShell
      isOpen
      onClose={onClose}
      escapeOptions={{ exclusive: true }}
      maxWidthClass="max-w-md"
      backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      panelClassName="ce-sheet-enter flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      titleId="evolution-picker-title"
      closeLabel="Close evolution dialog"
      headerContent={
        <div className="min-w-0">
          <h2 id="evolution-picker-title" className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Dna className="h-4 w-4 text-indigo-600" />
            {isSingle ? `Evolve ${sourceName}?` : `Evolve ${sourceName}`}
          </h2>
          {!isSingle && <p className="mt-0.5 text-xs text-slate-500">Choose which evolution stage to update to:</p>}
        </div>
      }
      bodyClassName={
        isSingle
          ? "space-y-4 p-5"
          : "grid max-h-[65dvh] grid-cols-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2"
      }
      footer={
        isSingle && singleTarget ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSelect(singleTarget.slug)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-indigo-700 cursor-pointer"
            >
              <Dna className="h-3.5 w-3.5" />
              Evolve into {singleTarget.pokemon.display_name}
            </button>
          </>
        ) : undefined
      }
    >
      {isSingle && singleTarget ? (
        <div className="flex items-center justify-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <EvoPreviewCard meta={bundle.meta} pokemon={sourcePokemon} />
          <div className="flex shrink-0 flex-col items-center gap-1 px-1 text-indigo-600">
            <ArrowRight className="h-5 w-5" />
            {singleCondText && (
              <span className="max-w-[120px] truncate text-center text-sm font-semibold text-slate-600" title={singleCondText}>
                {singleCondText}
              </span>
            )}
          </div>
          <EvoPreviewCard meta={bundle.meta} pokemon={singleTarget.pokemon} highlight />
        </div>
      ) : (
        options.map((option) => {
          const condText = formatConditionSummary(option.conditions);
          return (
            <button
              key={option.slug}
              type="button"
              onClick={() => onSelect(option.slug)}
              className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 hover:shadow-xs cursor-pointer"
            >
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 group-hover:border-indigo-200 group-hover:bg-white">
                <PokemonSprite meta={bundle.meta} pokemon={option.pokemon} size={52} />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-bold text-slate-900 group-hover:text-indigo-700">
                  {option.pokemon.display_name}
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  {option.pokemon.types.map((t) => (
                    <TypeBadge key={t} type={t} size="xs" />
                  ))}
                </div>
                {condText && (
                  <p className="truncate text-[11px] text-slate-500" title={condText}>
                    {condText}
                  </p>
                )}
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
  bundle: GameBundle;
  run: RunState;
  selectedLocationId: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onSwapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => void;
  onEvolvePokemon: (locationId: string, newPokemonSlug: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: () => void;
  onAfterAction?: () => void;
  embedded?: boolean;
}

const STATUS_BADGE_CLASS: Record<PokemonStatus, string> = {
  party: "bg-indigo-100 text-indigo-700",
  dead: "bg-rose-100 text-rose-700",
  box: "bg-slate-100 text-slate-600",
};

const STATUS_TABS: Array<{ status: PokemonStatus; label: string; activeText: string }> = [
  { status: "party", label: "Party", activeText: "text-indigo-600" },
  { status: "box", label: "Box", activeText: "text-indigo-600" },
  { status: "dead", label: "Graveyard", activeText: "text-rose-600" },
];

export function RosterInspectorCard({
  bundle,
  run,
  selectedLocationId,
  onOpenTab,
  onSetPokemonStatus,
  onSwapPartyMember,
  onEvolvePokemon,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
  onAfterAction,
  embedded = false,
}: RosterInspectorCardProps): ReactElement | null {
  const [isPickingSwap, setIsPickingSwap] = useState(false);
  const [isEvolutionPickerOpen, setIsEvolutionPickerOpen] = useState(false);
  const [deathNoteDraft, setDeathNoteDraft] = useState("");
  const [deathNoteSaved, setDeathNoteSaved] = useState(false);

  const caughtMons = useMemo(() => collectCaughtPokemon(bundle, run), [bundle, run]);
  const partyMons = useMemo(() => caughtMons.filter((m) => m.record.status === "party"), [caughtMons]);
  const activeSelectedMon = useMemo(
    () => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId),
    [caughtMons, selectedLocationId],
  );

  const activeLocationId = activeSelectedMon?.locationId ?? null;
  const activeDeathNote = activeSelectedMon?.record.deathNote ?? "";

  useEffect(() => {
    setIsPickingSwap(false);
    setIsEvolutionPickerOpen(false);
    setDeathNoteSaved(false);
  }, [activeLocationId]);

  useEffect(() => {
    setDeathNoteDraft(activeDeathNote);
  }, [activeLocationId, activeDeathNote]);

  useEffect(() => {
    if (!deathNoteSaved) return;
    const timer = window.setTimeout(() => setDeathNoteSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [deathNoteSaved]);

  const nextEvolutions = useMemo(
    () => (activeSelectedMon ? getNextEvolutions(bundle, activeSelectedMon.pokemonSlug) : []),
    [bundle, activeSelectedMon],
  );

  if (!activeSelectedMon) return null;

  const { pokemon: activePokemon, record: activeRecord } = activeSelectedMon;
  const displayName = activeRecord.nickname.trim() || activePokemon.display_name;
  const resolveLabel = (slug: string | null | undefined, map: Record<string, { name: string }>, fallback: string) =>
    slug ? map[slug]?.name ?? titleCaseSlug(slug, /[-_\s]+/) : fallback;

  const metaRows = [
    { label: "Nature", value: resolveLabel(activeRecord.nature, bundle.natures, "Not set") },
    { label: "Ability", value: resolveLabel(activeRecord.ability, bundle.abilities, "—") },
    { label: "Held Item", value: resolveLabel(activeRecord.heldItem, bundle.items, "None") },
  ];

  const evolveTitle =
    nextEvolutions.length === 1
      ? `Evolve into ${nextEvolutions[0].pokemon.display_name}${
          nextEvolutions[0].conditions[0] ? ` (${formatConditionSummary(nextEvolutions[0].conditions)})` : ""
        }`
      : `Choose evolution (${nextEvolutions.length} options)`;

  const handleStatusTabClick = (target: PokemonStatus): void => {
    if (target === "party") {
      if (activeRecord.status === "party") return;
      if (partyMons.length < 6) {
        onSetPokemonStatus(activeSelectedMon.locationId, "party");
        setIsPickingSwap(false);
      } else {
        setIsPickingSwap(true);
      }
      return;
    }
    setIsPickingSwap(false);
    if (target === "dead") {
      setDeathNoteDraft(activeRecord.deathNote || "");
      onSetPokemonStatus(activeSelectedMon.locationId, "dead", activeRecord.deathNote);
    } else {
      onSetPokemonStatus(activeSelectedMon.locationId, "box");
    }
  };

  const runAction = (fn: () => void) => {
    onAfterAction?.();
    fn();
  };

  const content = (
    <div className="space-y-4">
      {/* Header: Sprite + Name + Status Badge + Evolve */}
      <div className="flex items-center gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 shadow-2xs">
          <PokemonSprite meta={bundle.meta} pokemon={activePokemon} size={60} />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-600">
              Lv. {activeRecord.level ?? "?"}
            </span>
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE_CLASS[activeRecord.status]}`}>
              {activeRecord.status}
            </span>
          </div>
          <h3 className="truncate text-sm font-bold text-slate-900">{displayName}</h3>
          <p className="truncate text-xs text-slate-500">{activePokemon.display_name}</p>
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
            <div className="flex items-center gap-1">
              {activePokemon.types.map((t) => (
                <TypeBadge key={t} type={t} size="xs" />
              ))}
            </div>
            {nextEvolutions.length > 0 && (
              <button
                type="button"
                onClick={() => setIsEvolutionPickerOpen(true)}
                title={evolveTitle}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer"
              >
                <Dna className="h-3 w-3" />
                Evolve
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Primary Action + 3-way Status Switcher */}
      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <button
          type="button"
          onClick={() => runAction(() => onEditPokemonSet(activeSelectedMon.locationId))}
          className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white shadow-2xs transition-all hover:bg-indigo-700 lg:min-h-0 cursor-pointer"
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit Set &amp; Moves
        </button>

        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
          {STATUS_TABS.map(({ status, label, activeText }) => (
            <button
              key={status}
              type="button"
              onClick={() => handleStatusTabClick(status)}
              className={`rounded-lg py-1.5 text-xs font-bold transition-all cursor-pointer ${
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
              <button type="button" onClick={() => setIsPickingSwap(false)} aria-label="Cancel swap" className="text-indigo-500 hover:text-indigo-700 cursor-pointer">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {partyMons.map((p) => {
                const pMon = bundle.pokemon[p.pokemonSlug];
                return (
                  <button
                    key={p.locationId}
                    type="button"
                    onClick={() => {
                      onSwapPartyMember(activeSelectedMon.locationId, p.locationId);
                      setIsPickingSwap(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-indigo-100 bg-white p-2 text-left shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-50/80 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 overflow-hidden">
                      {pMon && <PokemonBoxIcon pokemon={pMon} />}
                      <div className="overflow-hidden">
                        <p className="truncate text-xs font-bold text-slate-900">{p.record.nickname || pMon?.display_name || "Pokémon"}</p>
                        <p className="text-[10px] text-slate-500">Lv. {p.record.level ?? "?"}</p>
                      </div>
                    </div>
                    <span className="rounded bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-600">Swap</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Metadata Card */}
      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-slate-500">Caught at</span>
          {bundle.locations[activeSelectedMon.locationId] ? (
            <button
              type="button"
              onClick={() => runAction(() => onOpenTab("location", activeSelectedMon.locationId, activeSelectedMon.locationName))}
              className="flex items-center gap-1 truncate font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
            >
              <span className="truncate">{activeSelectedMon.locationName}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </button>
          ) : (
            <span className="truncate font-semibold text-slate-900">{activeSelectedMon.locationName}</span>
          )}
        </div>
        {metaRows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-500">{row.label}</span>
            <span className="truncate font-semibold text-slate-900">{row.value}</span>
          </div>
        ))}
      </div>

      {/* Moves 2x2 Grid */}
      <div className="space-y-2">
        <span className="text-xs font-bold text-slate-700">Moves</span>
        <div className="grid grid-cols-2 gap-1.5">
          {Array.from({ length: 4 }).map((_, i) => {
            const moveSlug = activeRecord.moves?.[i];
            const moveEntry = moveSlug ? bundle.moves[moveSlug] : null;
            const moveDisplay = moveEntry?.name ?? (moveSlug ? titleCaseSlug(moveSlug) : "—");
            return (
              <div key={`move-${i}`} className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-2">
                <span className="truncate text-xs font-bold text-slate-900">{moveDisplay}</span>
                {moveEntry ? (
                  <div className="mt-1 flex items-center justify-between border-t border-slate-100 pt-1">
                    <TypeBadge type={moveEntry.type} size="xs" />
                    <CategoryBadge category={moveEntry.category} />
                  </div>
                ) : (
                  <span className="mt-1 text-[10px] text-slate-400">Not set</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Death Note Input if status === "dead" */}
      {activeRecord.status === "dead" && (
        <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
              <Skull className="h-3.5 w-3.5" />
              Loss Note / Memorial
            </div>
            {deathNoteSaved && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <Check className="h-3 w-3" aria-hidden="true" />
                Saved
              </span>
            )}
          </div>
          <textarea
            value={deathNoteDraft}
            onChange={(e) => {
              setDeathNoteDraft(e.target.value);
              if (deathNoteSaved) setDeathNoteSaved(false);
            }}
            onBlur={() => {
              if (deathNoteDraft !== activeDeathNote) {
                onSetPokemonStatus(activeSelectedMon.locationId, "dead", deathNoteDraft);
                setDeathNoteSaved(true);
              }
            }}
            placeholder="Add memorial note (e.g. Crit by Whitney's Miltank Rollout)..."
            rows={2}
            className="w-full rounded-lg border border-rose-200 bg-white p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                onSetPokemonStatus(activeSelectedMon.locationId, "dead", deathNoteDraft);
                setDeathNoteSaved(true);
              }}
              className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs transition-all hover:bg-rose-700 cursor-pointer"
            >
              Save Note
            </button>
          </div>
        </div>
      )}

      {/* Action Buttons */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { label: "Open in Calc", onClick: () => runAction(onOpenCalc) },
            { label: "Edit Encounter", onClick: () => runAction(() => onOpenEncounterModal(activeSelectedMon.locationId)) },
          ].map((btn) => (
            <button
              key={btn.label}
              type="button"
              onClick={btn.onClick}
              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold text-slate-700 transition-all hover:bg-slate-100 lg:min-h-0 cursor-pointer"
            >
              {btn.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => runAction(() => onOpenTab("pokemon", activeSelectedMon.pokemonSlug, activePokemon.display_name))}
          className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-600 transition-all hover:bg-slate-50 lg:min-h-0 cursor-pointer"
        >
          Pokédex Page
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {isEvolutionPickerOpen && nextEvolutions.length > 0 && (
        <EvolutionModal
          bundle={bundle}
          sourcePokemon={activePokemon}
          sourceName={displayName}
          options={nextEvolutions}
          onSelect={(targetSlug) => {
            onEvolvePokemon(activeSelectedMon.locationId, targetSlug);
            setIsEvolutionPickerOpen(false);
          }}
          onClose={() => setIsEvolutionPickerOpen(false)}
        />
      )}
    </div>
  );

  return embedded ? content : <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">{content}</section>;
}
