import { memo, useEffect, useMemo, useState, type CSSProperties, type DragEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, ArrowUpToLine, Box as BoxIcon, Lock, Skull, Users } from "lucide-react";
import { ModalShell } from "../components/ModalShell";
import { PokemonSprite } from "../components/PokemonSprite";
import { RosterInspectorCard, collectCaughtPokemon, resolveSelectedCaughtPokemon } from "../components/RosterInspectorCard";
import { TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, SearchFilterBar } from "../components/ui";
import { getLockedFieldsList, sortPartyByOrder } from "../state/runStore";
import { useIsCompact } from "../state/settingsStore";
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
type LabRosterFilter = "box" | "dead" | "released";
type DropTarget = "party" | "box" | "dead" | `slot:${string}` | `swap:${string}` | null;

const isMobileViewport = (): boolean => typeof window !== "undefined" && window.innerWidth < 768;

const ROSTER_CARD_CV_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 152px",
};

export const RosterView = memo(function RosterView({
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

  const labFilter: LabRosterFilter = filter === "dead" || filter === "released" ? filter : "box";

  useEffect(() => {
    if (!inspectorOpenRequest) return;
    onSelectLocationId(inspectorOpenRequest.locationId);
    if (isMobileViewport()) setIsMobileInspectorOpen(true);
    onConsumeInspectorRequest?.();
  }, [inspectorOpenRequest, onSelectLocationId, onConsumeInspectorRequest]);

  useEffect(() => {
    if (!isMobileInspectorOpen || typeof window === "undefined") return;
    const onResize = (): void => {
      if (!isMobileViewport()) setIsMobileInspectorOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isMobileInspectorOpen]);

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

  const effectiveFilter: RosterFilter = labFilter;
  const displayedGridMons = useMemo(() => {
    const byFilter = { all: caughtMons, party: partyMons, box: boxMons, dead: deadMons, released: releasedMons }[effectiveFilter];
    const q = search.trim().toLowerCase();
    return !q ? byFilter : byFilter.filter((m) =>
      [m.record.nickname, m.pokemon.display_name, m.pokemon.types.join(" "), m.locationName, m.record.ability || m.pokemon.abilities.join(" ")].some((f) => f.toLowerCase().includes(q)));
  }, [caughtMons, effectiveFilter, partyMons, boxMons, deadMons, releasedMons, search]);

  const handleSelectPokemon = (locationId: string): void => {
    onSelectLocationId(locationId);
    if (isMobileViewport()) setIsMobileInspectorOpen(true);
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

  const labFilterTabs: Array<{ key: LabRosterFilter; label: string; count: number; dropKey?: "box" | "dead" }> = [
    { key: "box", label: "Box", count: boxMons.length, dropKey: "box" },
    { key: "dead", label: "Graveyard", count: deadMons.length, dropKey: "dead" },
    { key: "released", label: "Released", count: releasedMons.length },
  ];
  const draggedMon = draggedLocationId ? caughtMons.find((m) => m.locationId === draggedLocationId) : undefined;

  const inspectorCardProps = activeSelectedMon ? {
    bundle,
    run,
    selectedLocationId: activeSelectedMon.locationId,
    onOpenTab,
    onSetPokemonStatus,
    onSwapPartyMember,
    onEvolvePokemon,
    onEditPokemonSet,
    onOpenEncounterModal,
    onOpenCalc,
    embedded: true,
  } : null;

  const dragPortal = draggedLocationId !== null && typeof document !== "undefined" && createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
      <div className={`pointer-events-auto grid w-full max-w-lg grid-cols-2 gap-3 p-3 ce-floating`}>
        {[
          {
            target: "box" as const,
            icon: <BoxIcon className="h-4 w-4" />,
            label: "Move to Box",
            base: "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text)]",
            active: "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]",
          },
          {
            target: "dead" as const,
            icon: <Skull className="h-4 w-4" />,
            label: "Send to Graveyard",
            base: "border-rose-400/50 bg-rose-500/10 text-rose-700 dark:text-rose-300",
            active: "border-rose-500 bg-rose-500/20 text-rose-800 dark:text-rose-200",
          },
        ].map((z) => (
          <div key={z.target} {...makeDropHandlers(z.target)} className={`flex items-center justify-center gap-2 rounded-xl border-2 border-dashed p-3 text-xs font-semibold transition-colors ${z.base} ${dropTarget === z.target ? z.active : ""}`}>{z.icon}{z.label}</div>
        ))}
      </div>
    </div>,
    document.body,
  );

  const emptyFilterMsg = search.trim()
    ? "No Pokémon match your filter criteria."
    : labFilter === "dead"
      ? "Your graveyard is empty."
      : labFilter === "released"
        ? "No released Pokémon."
        : "No Pokémon in the Box.";

  return (
    <>
      <div className={`flex min-h-0 flex-1 flex-col ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
        {caughtMons.length === 0 ? (
          <Card as="div" className="mx-auto max-w-4xl px-4 py-14 text-center">
            <div className="ce-well mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-[var(--ce-accent-text)]">
              <BoxIcon className="h-8 w-8" />
            </div>
            <h2 className="text-xl font-bold text-[var(--ce-text)]">No Caught Pokémon Yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[var(--ce-text-muted)]">
              Your PC Box and Roster are empty. Catch wild Pokémon from the Encounters or Route tabs, and your team will appear here for management, party swapping, and inspector tools.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenTab("run", "", "Encounters")}
                className={`ce-btn-primary cursor-pointer px-4 py-2 font-semibold ${FOCUS_RING}`}
              >
                Log Encounters
              </button>
              {onOpenSaveImport && (
                <button
                  type="button"
                  onClick={onOpenSaveImport}
                  className={`ce-btn-secondary cursor-pointer px-4 py-2 font-semibold ${FOCUS_RING}`}
                >
                  Link Save (.sav)
                </button>
              )}
            </div>
          </Card>
        ) : (
          <div className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(0,1.42fr)_minmax(320px,0.92fr)] lg:grid-cols-[minmax(0,1.42fr)_minmax(340px,0.92fr)] ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
            {/* Left Column: Pinned Active Party Well + Single-Sheet Box Browser */}
            <div className="flex min-h-0 flex-col gap-0 md:gap-3">
              <section
                aria-label="Active party"
                className={`ce-well shrink-0 rounded-none border-x-0 md:rounded-[var(--ce-radius-sheet)] md:border-x ${isCompact ? "p-2 md:p-2.5" : "p-2.5 md:p-3"}`}
              >
                <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-[var(--ce-accent-text)]" aria-hidden="true" />
                    <h2 className="text-xs font-bold tracking-tight text-[var(--ce-text)] tabular-nums">
                      Active Party ({partyMons.length}/6)
                    </h2>
                  </div>
                  <span className="hidden text-[11px] text-[var(--ce-text-muted)] sm:inline">Drag to reorder · click to inspect</span>
                </div>

                <div className="grid grid-cols-6 gap-1 md:grid-cols-3 md:gap-1.5 lg:grid-cols-6">
                  {Array.from({ length: 6 }).map((_, index) => {
                    const mon = partyMons[index];
                    const slotKey: `slot:${string}` = `slot:${mon?.locationId || `empty-${index}`}`;
                    const isHovered = dropTarget === slotKey || dropTarget === "party";
                    if (!mon) {
                      return (
                        <div
                          key={`lab-empty-${index}`}
                          {...makeDropHandlers(slotKey)}
                          className={`flex h-16 flex-col items-center justify-center rounded-[var(--ce-radius-control)] border border-dashed border-[var(--ce-border)] text-[10px] font-medium text-[var(--ce-text-muted)] transition-colors md:h-24 ${
                            isHovered ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-2 ring-[var(--ce-accent)]" : ""
                          }`}
                        >
                          <span>#{index + 1}</span>
                          <span className="mt-0.5 hidden text-[10px] opacity-75 md:inline">Empty</span>
                        </div>
                      );
                    }
                    const monName = mon.record.nickname || mon.pokemon.display_name;
                    const isSelected = activeSelectedMon?.locationId === mon.locationId;
                    return (
                      <div
                        key={mon.locationId}
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect ${monName}, Lv. ${mon.record.level ?? "?"}`}
                        aria-pressed={isSelected}
                        draggable
                        onDragStart={(e) => handleDragStart(e, mon.locationId)}
                        onDragEnd={handleDragEnd}
                        onDragOver={(e) => handleDragOver(e, slotKey)}
                        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}
                        onDrop={(e) => handleDrop(e, slotKey)}
                        onClick={() => handleSelectPokemon(mon.locationId)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleSelectPokemon(mon.locationId);
                          }
                        }}
                        className={`ce-sheet group relative flex h-16 min-w-0 cursor-pointer flex-col items-center justify-between rounded-[var(--ce-radius-control)] p-1 text-center transition-colors select-none md:h-24 md:p-1.5 ${FOCUS_RING} ${
                          isSelected ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]" : "hover:border-[var(--ce-accent)]"
                        } ${isHovered ? "bg-[var(--ce-accent-soft)] ring-2 ring-[var(--ce-accent)]" : ""}`}
                      >
                        <button
                          type="button"
                          title="Move to Box"
                          aria-label={`Move ${monName} to Box`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetPokemonStatus(mon.locationId, "box");
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className={`absolute top-1 right-1 z-10 hidden cursor-pointer items-center justify-center rounded-[var(--ce-radius-badge)] border border-[var(--ce-border)] bg-[var(--ce-surface)] p-1 text-[var(--ce-text-muted)] opacity-0 transition-opacity hover:border-[var(--ce-accent)] hover:text-[var(--ce-text)] group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 md:inline-flex ${FOCUS_RING}`}
                        >
                          <ArrowDownToLine className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="hidden self-start rounded-[var(--ce-radius-tag)] bg-[var(--ce-accent-soft)] px-1 py-0.5 text-[10px] leading-none font-bold text-[var(--ce-accent-text)] tabular-nums md:inline">
                          Lv.{mon.record.level ?? "?"}
                        </span>
                        <div className="flex flex-1 items-center justify-center md:hidden">
                          <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={32} />
                        </div>
                        <div className="hidden flex-1 items-center justify-center md:flex">
                          <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={42} />
                        </div>
                        <span className="w-full truncate text-[9.5px] leading-tight font-bold text-[var(--ce-text)] tabular-nums md:text-[11px]">
                          <span className="md:hidden">Lv.{mon.record.level ?? "?"}</span>
                          <span className="hidden md:inline">{monName}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Single-sheet Box / Graveyard / Released Browser */}
              <section
                aria-label="Roster box browser"
                onDragOver={(e) => { if (draggedLocationId) handleDragOver(e, labFilter === "dead" ? "dead" : "box"); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}
                onDrop={(e) => { if (draggedLocationId) handleDrop(e, labFilter === "dead" ? "dead" : "box"); }}
                className={`ce-sheet flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-x-0 border-b-0 transition-colors md:rounded-[var(--ce-radius-sheet)] md:border ${
                  dropTarget === "dead"
                    ? "border-rose-500 ring-2 ring-rose-500/40"
                    : dropTarget === "box"
                      ? "border-[var(--ce-accent)] ring-2 ring-[var(--ce-accent)]/40"
                      : ""
                }`}
              >
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ce-border)] bg-[var(--ce-well)]/60 px-3 py-2">
                  <div
                    role="group"
                    aria-label="Roster filter"
                    className="ce-well inline-flex items-center gap-0.5 rounded-[var(--ce-radius-control)] p-0.5"
                  >
                    {labFilterTabs.map((tab) => {
                      const active = labFilter === tab.key;
                      const isDrop = Boolean(tab.dropKey && dropTarget === tab.dropKey);
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          aria-pressed={active}
                          {...(tab.dropKey ? makeDropHandlers(tab.dropKey) : {})}
                          onClick={() => setFilter(tab.key)}
                          className={`cursor-pointer rounded-[var(--ce-radius-badge)] px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${FOCUS_RING} ${
                            active
                              ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]"
                              : "text-[var(--ce-text-muted)] hover:bg-[var(--ce-surface)]/70 hover:text-[var(--ce-text)]"
                          } ${isDrop ? (tab.dropKey === "dead" ? "ring-2 ring-rose-500" : "ring-2 ring-[var(--ce-accent)]") : ""}`}
                        >
                          {tab.label} {tab.count}
                        </button>
                      );
                    })}
                  </div>
                  <SearchFilterBar
                    value={search}
                    onChange={setSearch}
                    placeholder="Filter Pokémon…"
                    clearLabel="Clear roster filter"
                    className="w-full sm:w-52"
                    inputClassName="py-1 pr-8 pl-8 text-base sm:text-xs"
                  />
                </div>

                <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 md:pb-3 ${isCompact ? "p-2.5" : "p-3"}`}>
                  {displayedGridMons.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--ce-text-muted)]">{emptyFilterMsg}</div>
                  ) : (
                    <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 ${isCompact ? "gap-2" : "gap-2.5"}`}>
                      {displayedGridMons.map((mon) => {
                        const isSelected = activeSelectedMon?.locationId === mon.locationId;
                        const status = mon.record.status;
                        const isDead = status === "dead";
                        const isReleased = status === "released";
                        const lockedCount = getLockedFieldsList(mon.record).length;
                        const monName = mon.record.nickname || mon.pokemon.display_name;
                        const canSwap = Boolean(
                          draggedMon &&
                          draggedMon.locationId !== mon.locationId &&
                          ((draggedMon.record.status === "party" && status === "box") || (draggedMon.record.status === "box" && status === "party")),
                        );
                        const swapKey: `swap:${string}` = `swap:${mon.locationId}`;
                        const swapDropProps = canSwap ? makeDropHandlers(swapKey) : draggedLocationId ? {
                          onDragOver: (e: DragEvent) => { e.stopPropagation(); if (dropTarget !== null) setDropTarget(null); },
                          onDrop: (e: DragEvent) => { e.stopPropagation(); handleDragEnd(); },
                        } : {};

                        return (
                          <div
                            key={mon.locationId}
                            role="button"
                            tabIndex={0}
                            aria-pressed={isSelected}
                            draggable
                            onDragStart={(e) => handleDragStart(e, mon.locationId)}
                            onDragEnd={handleDragEnd}
                            {...swapDropProps}
                            onClick={() => handleSelectPokemon(mon.locationId)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleSelectPokemon(mon.locationId);
                              }
                            }}
                            style={displayedGridMons.length > 24 ? ROSTER_CARD_CV_STYLE : undefined}
                            className={`group relative flex cursor-pointer flex-col items-center justify-between rounded-[var(--ce-radius-control)] border bg-[var(--ce-surface)] p-2 text-center transition-colors select-none ${FOCUS_RING} ${
                              dropTarget === swapKey
                                ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-2 ring-[var(--ce-accent)]"
                                : isSelected
                                  ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
                                  : isDead
                                    ? "border-rose-300/70 opacity-85 hover:border-rose-400 dark:border-rose-500/35"
                                    : isReleased
                                      ? "border-amber-300/70 opacity-85 hover:border-amber-400 dark:border-amber-500/35"
                                      : "border-[var(--ce-border)] hover:border-[var(--ce-accent)]"
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-1">
                              <span className={`rounded-[var(--ce-radius-badge)] border px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums ${
                                isDead
                                  ? "border-rose-300/80 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300"
                                  : isReleased
                                    ? "border-amber-300/80 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300"
                                    : "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)]"
                              }`}>
                                {isReleased ? "Released" : `Lv.${mon.record.level ?? "?"}`}
                              </span>
                              <div className="flex items-center gap-1">
                                {lockedCount > 0 && (
                                  <span title={`${lockedCount} locked field${lockedCount === 1 ? "" : "s"}`} className="inline-flex items-center text-amber-600 dark:text-amber-400">
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                  </span>
                                )}
                                {status === "box" && (
                                  <button
                                    type="button"
                                    title={partyMons.length >= 6 ? "Party is full (6/6)" : "Move to Party"}
                                    aria-label={partyMons.length >= 6 ? "Party is full (6/6)" : `Move ${monName} to Party`}
                                    disabled={partyMons.length >= 6}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (partyMons.length < 6) onSetPokemonStatus(mon.locationId, "party");
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    className={`inline-flex rounded-[var(--ce-radius-badge)] border p-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100 ${FOCUS_RING} ${
                                      partyMons.length >= 6
                                        ? "cursor-not-allowed border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)] opacity-50"
                                        : "cursor-pointer border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)] hover:border-[var(--ce-accent)]"
                                    }`}
                                  >
                                    <ArrowUpToLine className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={isCompact ? 46 : 52} />
                            <div className="w-full overflow-hidden">
                              <p className="truncate text-xs font-bold text-[var(--ce-text)]">{monName}</p>
                              <p className="truncate text-[10px] text-[var(--ce-text-muted)]">{mon.locationName}</p>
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
              </section>
            </div>

            {/* Right Column: Always-Visible Docked Inspector Sheet (Desktop md+) */}
            <aside aria-label="Pokémon inspector" className="ce-sheet hidden min-h-0 flex-col overflow-hidden md:flex">
              <div className="flex shrink-0 items-center justify-between border-b border-[var(--ce-border)] bg-[var(--ce-well)]/60 px-3.5 py-2.5">
                <span className="text-[11px] font-semibold tracking-[0.05em] text-[var(--ce-text-muted)] uppercase">Pokémon Inspector</span>
              </div>
              {inspectorCardProps ? (
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5">
                  <RosterInspectorCard {...inspectorCardProps} />
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-[var(--ce-text-muted)]">
                  <BoxIcon className="mb-2 h-6 w-6 opacity-50" aria-hidden="true" />
                  <span>Select a Pokémon to inspect</span>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Mobile Bottom-Sheet Inspector (<md) */}
        <ModalShell
          isOpen={isMobileInspectorOpen && Boolean(inspectorCardProps)}
          onClose={() => setIsMobileInspectorOpen(false)}
          escapeOptions={{ exclusive: true, preventDefault: true }}
          maxWidthClass="max-w-xl"
          panelClassName="max-h-[88dvh]"
          bodyClassName="flex-1 overflow-y-auto overscroll-contain p-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          eyebrow="Pokémon Inspector"
          ariaLabel="Pokémon inspector"
          closeLabel="Close inspector"
        >
          {inspectorCardProps && (
            <RosterInspectorCard
              {...inspectorCardProps}
              onAfterAction={() => setIsMobileInspectorOpen(false)}
            />
          )}
        </ModalShell>
      </div>
      {dragPortal}
    </>
  );
});
