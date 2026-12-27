import { memo, useEffect, useMemo, useState, type CSSProperties, type DragEvent, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, ArrowUpToLine, Box as BoxIcon, Lock, LogOut, Skull, Users } from "lucide-react";
import { ModalShell } from "../components/ModalShell";
import { PokemonSprite } from "../components/PokemonSprite";
import { RosterInspectorCard, collectCaughtPokemon, resolveSelectedCaughtPokemon } from "../components/RosterInspectorCard";
import { TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, SearchFilterBar } from "../components/ui";
import { getLockedFieldsList, sortPartyByOrder } from "../state/runStore";
import { useIsCompact } from "../state/settingsStore";
import { usePrototype } from "../prototype/prototypeContext";
import { LabRosterView } from "../prototype/RosterViewVariants";
import type { GameBundle } from "../types/bundle";
import type { PokemonStatus, RunState, TabKind } from "../types/run";

export interface RosterViewProps {
  bundle: GameBundle;
  run: RunState;
  selectedLocationId: string | null;
  onSelectLocationId: (locationId: string) => void;
  inspectorOpenRequest?: { locationId: string; nonce: number } | null;
  onConsumeInspectorRequest?: () => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onSwapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => void;
  onReorderParty: (locationId: string, toIndex: number) => void;
  onEvolvePokemon: (locationId: string, newPokemonSlug: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: (locationId: string) => void;
  onOpenSaveImport?: () => void;
  onQuickResyncSave?: () => void;
  linkedSaveFileName?: string | null;
}

type RosterFilter = "all" | "party" | "box" | "dead" | "released";
type DropTarget = "party" | "box" | "dead" | `slot:${string}` | `swap:${string}` | null;

const ROSTER_CARD_CV_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 152px",
};

function QuickStatusButton({ label, disabled = false, tone, icon, onClick }: {
  label: string; disabled?: boolean; tone: "box" | "party"; icon: ReactNode; onClick: () => void;
}): ReactElement {
  const cls = disabled ? "cursor-not-allowed bg-slate-100 text-slate-300" : tone === "party" ? "cursor-pointer bg-indigo-50 text-indigo-600 hover:bg-indigo-100" : "cursor-pointer bg-slate-100 text-slate-600 hover:bg-slate-200";
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); if (!disabled) onClick(); }}
      className={`group/btn absolute top-1.5 right-1.5 z-10 rounded-md p-1.5 opacity-100 transition-opacity focus-visible:opacity-100 md:p-1 md:opacity-0 md:group-hover:opacity-100 ${cls}`}>
      {icon}
      <span role="tooltip" className="ce-force-dark-slate pointer-events-none absolute -top-7 right-0 z-20 hidden rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-white shadow-xs group-hover/btn:block group-focus-visible/btn:block">
        {label}
      </span>
    </button>
  );
}

function OriginalRosterView({
  bundle, run, selectedLocationId, onSelectLocationId, inspectorOpenRequest = null, onConsumeInspectorRequest,
  onOpenTab, onSetPokemonStatus,
  onSwapPartyMember, onReorderParty, onEvolvePokemon, onEditPokemonSet, onOpenEncounterModal,
  onOpenCalc, onOpenSaveImport,
}: RosterViewProps): ReactElement {
  const isCompact = useIsCompact();
  const [filter, setFilter] = useState<RosterFilter>("box");
  const [search, setSearch] = useState("");
  const [draggedLocationId, setDraggedLocationId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [isMobileInspectorOpen, setIsMobileInspectorOpen] = useState(false);
  const [mobilePartyExpanded, setMobilePartyExpanded] = useState(false);

  useEffect(() => {
    if (!inspectorOpenRequest) return;
    onSelectLocationId(inspectorOpenRequest.locationId);
    setIsMobileInspectorOpen(true);
    onConsumeInspectorRequest?.();
  }, [inspectorOpenRequest, onSelectLocationId, onConsumeInspectorRequest]);

  const caughtMons = useMemo(
    () => collectCaughtPokemon(bundle, run),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bundle, run.encounters, run.customLocations],
  );
  const partyMons = useMemo(() => sortPartyByOrder(caughtMons.filter((m) => m.record.status === "party"), run.partyOrder), [caughtMons, run.partyOrder]);
  const boxMons = useMemo(() => caughtMons.filter((m) => m.record.status === "box"), [caughtMons]);
  const deadMons = useMemo(() => caughtMons.filter((m) => m.record.status === "dead"), [caughtMons]);
  const releasedMons = useMemo(() => caughtMons.filter((m) => m.record.status === "released"), [caughtMons]);
  const activeSelectedMon = useMemo(() => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId), [caughtMons, selectedLocationId]);

  const displayedGridMons = useMemo(() => {
    const byFilter = { all: caughtMons, party: partyMons, box: boxMons, dead: deadMons, released: releasedMons }[filter];
    const q = search.trim().toLowerCase();
    return !q ? byFilter : byFilter.filter((m) =>
      [m.record.nickname, m.pokemon.display_name, m.pokemon.types.join(" "), m.locationName, m.record.ability || m.pokemon.abilities.join(" ")].some((f) => f.toLowerCase().includes(q)));
  }, [caughtMons, filter, partyMons, boxMons, deadMons, releasedMons, search]);

  const handleSelectPokemon = (locationId: string): void => {
    onSelectLocationId(locationId);
    setIsMobileInspectorOpen(true);
  };

  const handleDragStart = (e: DragEvent, id: string): void => { e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; setDraggedLocationId(id); };
  const handleDragEnd = (): void => { setDraggedLocationId(null); setDropTarget(null); };
  const handleDragOver = (e: DragEvent, target: DropTarget): void => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropTarget !== target) setDropTarget(target); };

  const handleDrop = (e: DragEvent, target: PokemonStatus | `slot:${string}` | `swap:${string}`): void => {
    e.preventDefault();
    if (!draggedLocationId) return;
    const draggedMon = caughtMons.find((m) => m.locationId === draggedLocationId);
    if (target.startsWith("swap:")) {
      const tMon = caughtMons.find((m) => m.locationId === target.slice(5));
      if (tMon && draggedMon && tMon.locationId !== draggedMon.locationId) {
        if (draggedMon.record.status === "party" && tMon.record.status === "box") onSwapPartyMember(tMon.locationId, draggedMon.locationId);
        else if (draggedMon.record.status === "box" && tMon.record.status === "party") onSwapPartyMember(draggedMon.locationId, tMon.locationId);
      }
    } else if (target.startsWith("slot:")) {
      const tIdx = partyMons.findIndex((m) => m.locationId === target.slice(5)), tMon = tIdx >= 0 ? partyMons[tIdx] : undefined;
      if (draggedMon?.record.status === "party") {
        if (tMon && tMon.locationId !== draggedMon.locationId) onReorderParty(draggedLocationId, tIdx);
        else if (!tMon && partyMons.length > 1) onReorderParty(draggedLocationId, partyMons.length - 1);
      } else if (tMon && draggedMon && tMon.locationId !== draggedMon.locationId) onSwapPartyMember(draggedLocationId, tMon.locationId);
      else if (!tMon) onSetPokemonStatus(draggedLocationId, "party");
    } else if (target === "party") {
      if (partyMons.length >= 6) {
        const last = partyMons[partyMons.length - 1];
        if (last && last.locationId !== draggedLocationId) onSwapPartyMember(draggedLocationId, last.locationId);
      } else onSetPokemonStatus(draggedLocationId, "party");
    } else onSetPokemonStatus(draggedLocationId, target as PokemonStatus);
    handleDragEnd();
  };

  const makeDropHandlers = (target: Exclude<DropTarget, null>) => ({
    onDragOver: (e: DragEvent) => { e.stopPropagation(); handleDragOver(e, target); },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); },
    onDrop: (e: DragEvent) => { e.stopPropagation(); handleDrop(e, target); },
  });

  const filterTabs: Array<{ key: RosterFilter; label: string; count: number; icon?: ReactNode; dropKey?: "box" | "dead"; dropRing?: string }> = [
    { key: "box", label: "Box", count: boxMons.length, icon: <BoxIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />, dropKey: "box", dropRing: "ring-2 ring-indigo-500 bg-indigo-50 text-indigo-700" },
    { key: "party", label: "Party", count: partyMons.length, icon: <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> },
    { key: "dead", label: "Graveyard", count: deadMons.length, icon: <Skull className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />, dropKey: "dead", dropRing: "ring-2 ring-rose-500 bg-rose-50 text-rose-700" },
    { key: "all", label: "All", count: caughtMons.length },
    ...(releasedMons.length > 0 ? [{ key: "released" as const, label: "Released", count: releasedMons.length, icon: <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> }] : []),
  ];
  const draggedMon = draggedLocationId ? caughtMons.find((m) => m.locationId === draggedLocationId) : undefined;

  return (
    <>
    <div className={`flex min-h-0 flex-1 flex-col ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
      {caughtMons.length === 0 ? (
        <Card as="div" className="mx-auto max-w-4xl px-4 py-14 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-xs"><BoxIcon className="h-8 w-8" /></div>
          <h2 className="text-xl font-bold text-slate-900">No Caught Pokémon Yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">Your PC Box and Roster are empty. Catch wild Pokémon from the Encounters or Route tabs, and your team will appear here for management, party swapping, and inspector tools.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenTab("run", "", "Encounters")}
              className={`inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
            >
              Log Encounters
            </button>
            {onOpenSaveImport && (
              <button
                type="button"
                onClick={onOpenSaveImport}
                className={`inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 ${FOCUS_RING}`}
              >
                Link Save (.sav)
              </button>
            )}
          </div>
        </Card>
      ) : (
        <>
          {/* Mobile Full-Bleed Compact 6-Across Party Strip (Zero Overflow / Zero Scrollbar) */}
          <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-2 md:hidden">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-indigo-600 text-white"><Users className="h-3 w-3" aria-hidden="true" /></span>
                <h2 className="text-xs font-bold text-slate-900">Active Party ({partyMons.length}/6)</h2>
              </div>
              <button
                type="button"
                onClick={() => setMobilePartyExpanded((prev) => !prev)}
                className={`cursor-pointer text-xs font-semibold text-indigo-700 ${FOCUS_RING}`}
              >
                {mobilePartyExpanded ? "Compact ▴" : "Details ▾"}
              </button>
            </div>
            {mobilePartyExpanded ? (
              <div className="grid grid-cols-3 gap-1.5">
                {Array.from({ length: 6 }).map((_, index) => {
                  const mon = partyMons[index];
                  if (!mon) {
                    return (
                      <div key={`m-empty-exp-${index}`} className="flex h-[84px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-1">
                        <span className="text-[10px] font-medium text-slate-400">Slot {index + 1}</span>
                      </div>
                    );
                  }
                  const isSelected = activeSelectedMon?.locationId === mon.locationId;
                  return (
                    <button
                      key={`m-exp-${mon.locationId}`}
                      type="button"
                      onClick={() => handleSelectPokemon(mon.locationId)}
                      className={`flex h-[84px] min-w-0 cursor-pointer flex-col items-center justify-center rounded-lg border p-1 transition ${
                        isSelected ? "border-indigo-600 bg-indigo-50/60 ring-1 ring-inset ring-indigo-600" : "border-slate-200 bg-slate-50/50"
                      }`}
                    >
                      <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={36} />
                      <span className="mt-0.5 w-full truncate text-center text-[11px] font-bold leading-tight text-slate-900">{mon.record.nickname || mon.pokemon.display_name}</span>
                      <span className="text-[10px] font-medium text-slate-500 tabular-nums">Lv.{mon.record.level ?? "?"}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-6 gap-1">
                {Array.from({ length: 6 }).map((_, index) => {
                  const mon = partyMons[index];
                  if (!mon) {
                    return (
                      <div key={`m-empty-${index}`} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 py-2">
                        <span className="text-[10px] font-medium text-slate-400">#{index + 1}</span>
                      </div>
                    );
                  }
                  const isSelected = activeSelectedMon?.locationId === mon.locationId;
                  return (
                    <button
                      key={`m-${mon.locationId}`}
                      type="button"
                      onClick={() => handleSelectPokemon(mon.locationId)}
                      aria-label={`Inspect ${mon.record.nickname || mon.pokemon.display_name}, Lv. ${mon.record.level ?? "?"}`}
                      className={`flex min-w-0 cursor-pointer flex-col items-center justify-center rounded-lg border py-1 transition ${
                        isSelected ? "border-indigo-600 bg-indigo-50/60 ring-1 ring-inset ring-indigo-600" : "border-slate-200 bg-slate-50/50 active:bg-slate-100"
                      }`}
                    >
                      <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={36} />
                      <span className="mt-0.5 text-[10px] leading-none font-bold text-slate-600 tabular-nums">Lv.{mon.record.level ?? "?"}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Desktop Active Party Card */}
          <Card as="div" compact={isCompact} className={`hidden shrink-0 md:block ${isCompact ? "!p-3" : "!p-3.5 sm:!p-4"}`}>
            <div className={`flex flex-wrap items-center justify-between gap-2 ${isCompact ? "mb-2" : "mb-3"}`}>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white shadow-xs"><Users className="h-4 w-4" aria-hidden="true" /></span>
                <h2 className={`font-bold text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>Active Party ({partyMons.length}/6)</h2>
              </div>
              <span className="hidden text-xs font-medium text-slate-500 lg:inline">Drag to reorder · click any Pokémon to inspect or edit</span>
              <span className="text-xs font-medium text-slate-500 lg:hidden">Tap any Pokémon to inspect or swap</span>
            </div>
            <div className={`grid grid-cols-3 lg:grid-cols-6 ${isCompact ? "gap-2" : "gap-2.5 sm:gap-3"}`}>
              {Array.from({ length: 6 }).map((_, index) => {
                const mon = partyMons[index], slotKey: `slot:${string}` = `slot:${mon?.locationId || `empty-${index}`}`, isHovered = dropTarget === slotKey || dropTarget === "party";
                if (!mon) {
                  return (
                    <div key={`empty-slot-${index}`} {...makeDropHandlers(slotKey)}
                      className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-3 transition-colors ${isCompact ? "h-32" : "h-36"} ${isHovered ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500" : ""}`}>
                      <span className="text-xs font-semibold text-slate-400">Slot {index + 1}</span>
                      <span className="mt-1 hidden text-center text-[11px] text-slate-400 lg:inline">Drop Pokémon here</span>
                      <span className="mt-1 text-center text-[11px] text-slate-400 lg:hidden">Empty slot</span>
                    </div>
                  );
                }
                const isSelected = activeSelectedMon?.locationId === mon.locationId;
                return (
                  <div key={mon.locationId} draggable onDragStart={(e) => handleDragStart(e, mon.locationId)} onDragEnd={handleDragEnd}
                    onDragOver={(e) => handleDragOver(e, slotKey)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}
                    onDrop={(e) => handleDrop(e, slotKey)} onClick={() => handleSelectPokemon(mon.locationId)} title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                    className={`group relative flex cursor-pointer flex-col justify-between rounded-xl border transition-[border-color,background-color,box-shadow] select-none ${isCompact ? "h-32 p-2" : "h-36 p-2.5"} ${
                      isSelected ? "border-indigo-600 bg-indigo-50/50 shadow-xs ring-1 ring-indigo-600" : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs"
                    } ${isHovered ? "bg-indigo-50/80 ring-2 ring-indigo-500" : ""}`}>
                    <QuickStatusButton label="Move to Box" tone="box" icon={<ArrowDownToLine className="h-3 w-3" />} onClick={() => onSetPokemonStatus(mon.locationId, "box")} />
                    <div className="flex items-center justify-between">
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600">Lv. {mon.record.level ?? "?"}</span>
                      <span className="hidden text-[10px] font-medium text-slate-400 transition-opacity md:inline md:group-hover:opacity-0">#{index + 1}</span>
                    </div>
                    <div className="flex items-center justify-center"><PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={isCompact ? 48 : 56} /></div>
                    <div className="overflow-hidden text-center">
                      <p className="truncate text-xs font-bold text-slate-900">{mon.record.nickname || mon.pokemon.display_name}</p>
                      <div className="mt-0.5 flex items-center justify-center gap-1">{mon.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <div onDragOver={(e) => { if (draggedLocationId) handleDragOver(e, filter === "dead" ? "dead" : "box"); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}
            onDrop={(e) => { if (draggedLocationId) handleDrop(e, filter === "dead" ? "dead" : "box"); }}
            className={`flex min-h-0 flex-1 flex-col overflow-hidden border-t bg-white transition-colors md:rounded-xl md:border md:shadow-xs ${
              dropTarget === "dead" ? "border-rose-400 bg-rose-50/20 ring-2 ring-rose-500/40" : dropTarget === "box" ? "border-indigo-400 bg-indigo-50/20 ring-2 ring-indigo-500/40" : "border-slate-200"
            }`}>
            <div className={`flex shrink-0 flex-col justify-between gap-2 border-b border-slate-200 md:flex-row md:items-center md:gap-3 ${isCompact ? "px-3 py-2 md:p-3" : "px-3 py-2 md:px-4 md:py-3"}`}>
              <div className={`grid ${filterTabs.length > 4 ? "grid-cols-5" : "grid-cols-4"} gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 md:flex md:flex-wrap md:items-center md:gap-1.5 md:border-0 md:bg-transparent md:p-0`}>
                {filterTabs.map((tab) => {
                  const mobileLabel = tab.key === "dead" ? "Dead" : tab.key === "released" ? "Rel" : tab.label;
                  return (
                    <button key={tab.key} type="button" {...(tab.dropKey ? makeDropHandlers(tab.dropKey) : {})} onClick={() => setFilter(tab.key)}
                      className={`inline-flex min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-xs font-semibold transition-colors md:rounded-lg md:px-3 md:py-1.5 ${filter === tab.key ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600 hover:bg-slate-200 md:bg-slate-100"} ${tab.dropKey && dropTarget === tab.dropKey ? tab.dropRing : ""}`}>
                      <span className="hidden md:inline-flex">{tab.icon}</span>
                      <span className="md:hidden tabular-nums">{mobileLabel} {tab.count}</span>
                      <span className="hidden md:inline">{tab.label} ({tab.count})</span>
                    </button>
                  );
                })}
              </div>
              <SearchFilterBar value={search} onChange={setSearch} placeholder="Filter by nickname, species, type, route…" clearLabel="Clear roster filter" className="w-full md:w-72" inputClassName="bg-slate-50/50 py-1.5 pr-8 pl-9 text-xs focus:bg-white md:text-sm" />
            </div>

            <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 [mask-image:linear-gradient(to_bottom,black_92%,transparent_100%)] md:pb-4 md:[mask-image:none] ${isCompact ? "p-3" : "px-3 pt-2.5 md:p-4"}`}>
            {displayedGridMons.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">No Pokémon match your filter criteria.</div>
            ) : (
              <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 ${isCompact ? "gap-2" : "gap-2.5"}`}>
                {displayedGridMons.map((mon) => {
                  const isSelected = activeSelectedMon?.locationId === mon.locationId, status = mon.record.status, isDead = status === "dead", isReleased = status === "released", isParty = status === "party";
                  const lockedCount = getLockedFieldsList(mon.record).length;
                  const canSwap = Boolean(draggedMon && draggedMon.locationId !== mon.locationId && ((draggedMon.record.status === "party" && status === "box") || (draggedMon.record.status === "box" && status === "party")));
                  const swapKey: `swap:${string}` = `swap:${mon.locationId}`;
                  const swapDropProps = canSwap ? makeDropHandlers(swapKey) : draggedLocationId ? {
                    onDragOver: (e: DragEvent) => { e.stopPropagation(); if (dropTarget !== null) setDropTarget(null); },
                    onDrop: (e: DragEvent) => { e.stopPropagation(); handleDragEnd(); },
                  } : {};
                  return (
                    <div key={mon.locationId} draggable onDragStart={(e) => handleDragStart(e, mon.locationId)} onDragEnd={handleDragEnd}
                      {...swapDropProps} onClick={() => handleSelectPokemon(mon.locationId)} title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                      style={displayedGridMons.length > 24 ? ROSTER_CARD_CV_STYLE : undefined}
                      className={`group relative flex cursor-pointer flex-col justify-between rounded-xl border transition-[border-color,background-color,box-shadow] select-none ${isCompact ? "h-36 p-2" : "h-40 p-2.5"} ${
                        dropTarget === swapKey ? "border-indigo-500 bg-indigo-50/80 shadow-xs ring-2 ring-indigo-500"
                          : isSelected ? "border-indigo-600 bg-indigo-50/50 shadow-xs ring-1 ring-indigo-600"
                            : isDead ? "border-rose-200 bg-rose-50/30 opacity-80 hover:border-rose-300"
                              : isReleased ? "border-amber-200 bg-amber-50/30 opacity-80 hover:border-amber-300"
                                : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs"
                      }`}>
                      {status === "box" && <QuickStatusButton label={partyMons.length >= 6 ? "Party is full (6/6)" : "Move to Party"} disabled={partyMons.length >= 6} tone="party" icon={<ArrowUpToLine className="h-3 w-3" />} onClick={() => onSetPokemonStatus(mon.locationId, "party")} />}
                      {isParty && <QuickStatusButton label="Move to Box" tone="box" icon={<ArrowDownToLine className="h-3 w-3" />} onClick={() => onSetPokemonStatus(mon.locationId, "box")} />}
                      <div className="flex items-center justify-between gap-1">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${isParty ? "bg-indigo-100 text-indigo-700" : isDead ? "bg-rose-100 text-rose-700" : isReleased ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{isReleased ? "Released" : `Lv. ${mon.record.level ?? "?"}`}</span>
                        <div className="flex items-center gap-1">
                          {lockedCount > 0 && <span title={`${lockedCount} locked field${lockedCount === 1 ? "" : "s"}`} className="inline-flex items-center text-amber-600"><Lock className="h-3 w-3" aria-hidden="true" /></span>}
                          {isParty && <span title="In party" className="hidden h-2 w-2 rounded-full bg-indigo-500 transition-opacity md:inline-block md:group-hover:opacity-0" />}
                        </div>
                      </div>
                      <div className="flex items-center justify-center"><PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={isCompact ? 52 : 60} /></div>
                      <div className="overflow-hidden text-center">
                        <p className="truncate text-xs font-bold text-slate-900">{mon.record.nickname || mon.pokemon.display_name}</p>
                        <p className="truncate text-[10px] text-slate-500">{mon.locationName}</p>
                        <div className="mt-1 flex items-center justify-center gap-1">{mon.pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            </div>

          </div>
        </>
      )}

      <ModalShell isOpen={isMobileInspectorOpen && Boolean(activeSelectedMon)} onClose={() => setIsMobileInspectorOpen(false)}
        escapeOptions={{ exclusive: true, preventDefault: true }}
        maxWidthClass="max-w-xl"
        panelClassName="ce-sheet-enter flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:max-h-[90dvh] sm:rounded-2xl"
        headerClassName="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5"
        bodyClassName="flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-5"
        eyebrow="Pokémon Inspector" ariaLabel="Pokémon inspector" closeLabel="Close inspector">
        {activeSelectedMon && (
          <RosterInspectorCard bundle={bundle} run={run} selectedLocationId={activeSelectedMon.locationId} onOpenTab={onOpenTab}
            onSetPokemonStatus={onSetPokemonStatus} onSwapPartyMember={onSwapPartyMember} onEvolvePokemon={onEvolvePokemon}
            onEditPokemonSet={onEditPokemonSet} onOpenEncounterModal={onOpenEncounterModal} onOpenCalc={onOpenCalc}
            onAfterAction={() => setIsMobileInspectorOpen(false)} embedded />
        )}
      </ModalShell>
    </div>
    {draggedLocationId !== null && typeof document !== "undefined" && createPortal(
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
        <div className="pointer-events-auto grid w-full max-w-lg grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
          {[
            { target: "box" as const, icon: <BoxIcon className="h-4 w-4" />, label: "Move to Box", base: "border-slate-300 bg-slate-50 text-slate-700", active: "border-indigo-500 bg-indigo-50 text-indigo-700" },
            { target: "dead" as const, icon: <Skull className="h-4 w-4" />, label: "Send to Graveyard", base: "border-rose-300 bg-rose-50 text-rose-700", active: "border-rose-500 bg-rose-100 text-rose-800" },
          ].map((z) => (
            <div key={z.target} {...makeDropHandlers(z.target)} className={`flex items-center justify-center gap-2 rounded-xl border-2 border-dashed p-3 text-xs font-semibold transition-colors ${z.base} ${dropTarget === z.target ? z.active : ""}`}>{z.icon}{z.label}</div>
          ))}
        </div>
      </div>,
      document.body,
    )}
    </>
  );
}

export const RosterView = memo(function RosterView(props: RosterViewProps): ReactElement {
  const { variant, isLab } = usePrototype();
  if (isLab && variant !== "orig") {
    return (
      <LabRosterView
        variant={variant}
        bundle={props.bundle}
        run={props.run}
        selectedLocationId={props.selectedLocationId}
        onSelectLocationId={props.onSelectLocationId}
        onOpenTab={props.onOpenTab}
        onSetPokemonStatus={props.onSetPokemonStatus}
        onEditPokemonSet={props.onEditPokemonSet}
        onOpenEncounterModal={props.onOpenEncounterModal}
        onOpenCalc={props.onOpenCalc}
      />
    );
  }
  return <OriginalRosterView {...props} />;
});
