import { useMemo, useState, type DragEvent, type ReactElement, type ReactNode } from "react";
import { ArrowDownToLine, ArrowUpToLine, Box as BoxIcon, FileUp, RefreshCw, Search, Skull, X } from "lucide-react";
import { ModalShell } from "../components/ModalShell";
import { PokemonSprite } from "../components/PokemonSprite";
import { RosterInspectorCard, collectCaughtPokemon, resolveSelectedCaughtPokemon } from "../components/RosterInspectorCard";
import { TypeBadge } from "../components/TypeBadge";
import { sortPartyByOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import type { PokemonStatus, RunState, TabKind } from "../types/run";

export interface RosterViewProps {
  bundle: GameBundle;
  run: RunState;
  selectedLocationId: string | null;
  onSelectLocationId: (locationId: string) => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onSwapPartyMember: (incomingLocationId: string, outgoingLocationId: string) => void;
  onReorderParty: (locationId: string, toIndex: number) => void;
  onEvolvePokemon: (locationId: string, newPokemonSlug: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: () => void;
  onOpenSaveImport?: () => void;
  onQuickResyncSave?: () => void;
  linkedSaveFileName?: string | null;
}

type RosterFilter = "all" | "party" | "box" | "dead";
type DropTarget = "party" | "box" | "dead" | `slot:${string}` | `swap:${string}` | null;

function PartyGroupIcon({ className = "h-4 w-4" }: { className?: string }): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="12" cy="7" r="3" />
      <path d="M7.5 20v-1.5A3.5 3.5 0 0 1 11 15h2a3.5 3.5 0 0 1 3.5 3.5V20" />
      <circle cx="5.5" cy="9.5" r="2.25" />
      <path d="M2 19v-1a2.75 2.75 0 0 1 2.75-2.75H6" />
      <circle cx="18.5" cy="9.5" r="2.25" />
      <path d="M22 19v-1a2.75 2.75 0 0 0-2.75-2.75H18" />
    </svg>
  );
}

function QuickStatusButton({
  label,
  disabled = false,
  tone,
  icon,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  tone: "box" | "party";
  icon: ReactNode;
  onClick: () => void;
}): ReactElement {
  const toneClass = disabled
    ? "bg-slate-100 text-slate-300 cursor-not-allowed"
    : tone === "party"
      ? "bg-indigo-50 hover:bg-indigo-100 text-indigo-600 cursor-pointer"
      : "bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer";

  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick();
      }}
      className={`group/btn absolute top-1.5 right-1.5 z-10 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1.5 md:p-1 rounded-md ${toneClass}`}
    >
      {icon}
      <span
        role="tooltip"
        className="ce-force-dark-slate pointer-events-none absolute -top-7 right-0 z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs group-hover/btn:block group-focus-visible/btn:block"
      >
        {label}
      </span>
    </button>
  );
}

export function RosterView({
  bundle,
  run,
  selectedLocationId,
  onSelectLocationId,
  onOpenTab,
  onSetPokemonStatus,
  onSwapPartyMember,
  onReorderParty,
  onEvolvePokemon,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
  onOpenSaveImport,
  onQuickResyncSave,
  linkedSaveFileName,
}: RosterViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const [filter, setFilter] = useState<RosterFilter>("all");
  const [search, setSearch] = useState("");
  const [draggedLocationId, setDraggedLocationId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [isMobileInspectorOpen, setIsMobileInspectorOpen] = useState(false);

  const caughtMons = useMemo(() => collectCaughtPokemon(bundle, run), [bundle, run]);
  const partyMons = useMemo(
    () => sortPartyByOrder(caughtMons.filter((m) => m.record.status === "party"), run.partyOrder),
    [caughtMons, run.partyOrder],
  );
  const boxMons = useMemo(() => caughtMons.filter((m) => m.record.status === "box"), [caughtMons]);
  const deadMons = useMemo(() => caughtMons.filter((m) => m.record.status === "dead"), [caughtMons]);
  const activeSelectedMon = useMemo(
    () => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId),
    [caughtMons, selectedLocationId],
  );

  const handleSelectPokemon = (locationId: string): void => {
    const isDesktop = typeof window === "undefined" || window.innerWidth >= 1024;
    if (isDesktop && activeSelectedMon?.locationId === locationId) {
      onEditPokemonSet(locationId);
      return;
    }
    onSelectLocationId(locationId);
    if (!isDesktop) setIsMobileInspectorOpen(true);
  };

  const displayedGridMons = useMemo(() => {
    const byFilter = { all: caughtMons, party: partyMons, box: boxMons, dead: deadMons }[filter];
    const query = search.trim().toLowerCase();
    if (!query) return byFilter;
    return byFilter.filter((m) =>
      [m.record.nickname, m.pokemon.display_name, m.pokemon.types.join(" "), m.locationName, m.record.ability || m.pokemon.abilities.join(" ")]
        .some((field) => field.toLowerCase().includes(query)),
    );
  }, [caughtMons, filter, partyMons, boxMons, deadMons, search]);

  const handleDragStart = (e: DragEvent, locationId: string): void => {
    e.dataTransfer.setData("text/plain", locationId);
    e.dataTransfer.effectAllowed = "move";
    setDraggedLocationId(locationId);
  };

  const handleDragEnd = (): void => {
    setDraggedLocationId(null);
    setDropTarget(null);
  };

  const handleDragOver = (e: DragEvent, target: DropTarget): void => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropTarget !== target) setDropTarget(target);
  };

  const handleDrop = (e: DragEvent, targetStatus: PokemonStatus | `slot:${string}` | `swap:${string}`): void => {
    e.preventDefault();
    if (!draggedLocationId) return;

    const draggedMon = caughtMons.find((m) => m.locationId === draggedLocationId);
    if (targetStatus.startsWith("swap:")) {
      const targetMon = caughtMons.find((m) => m.locationId === targetStatus.slice(5));
      if (targetMon && draggedMon && targetMon.locationId !== draggedMon.locationId) {
        if (draggedMon.record.status === "party" && targetMon.record.status === "box") {
          onSwapPartyMember(targetMon.locationId, draggedMon.locationId);
        } else if (draggedMon.record.status === "box" && targetMon.record.status === "party") {
          onSwapPartyMember(draggedMon.locationId, targetMon.locationId);
        }
      }
    } else if (targetStatus.startsWith("slot:")) {
      const targetIndex = partyMons.findIndex((m) => m.locationId === targetStatus.slice(5));
      const targetMon = targetIndex >= 0 ? partyMons[targetIndex] : undefined;
      if (draggedMon?.record.status === "party") {
        if (targetMon && targetMon.locationId !== draggedMon.locationId) onReorderParty(draggedLocationId, targetIndex);
        else if (!targetMon && partyMons.length > 1) onReorderParty(draggedLocationId, partyMons.length - 1);
      } else if (targetMon && draggedMon && targetMon.locationId !== draggedMon.locationId) {
        onSwapPartyMember(draggedLocationId, targetMon.locationId);
      } else if (!targetMon) {
        onSetPokemonStatus(draggedLocationId, "party");
      }
    } else if (targetStatus === "party") {
      if (partyMons.length >= 6) {
        const lastParty = partyMons[partyMons.length - 1];
        if (lastParty && lastParty.locationId !== draggedLocationId) onSwapPartyMember(draggedLocationId, lastParty.locationId);
      } else {
        onSetPokemonStatus(draggedLocationId, "party");
      }
    } else {
      onSetPokemonStatus(draggedLocationId, targetStatus as PokemonStatus);
    }

    handleDragEnd();
  };

  const makeDropHandlers = (target: Exclude<DropTarget, null>) => ({
    onDragOver: (e: DragEvent) => {
      e.stopPropagation();
      handleDragOver(e, target);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
    },
    onDrop: (e: DragEvent) => {
      e.stopPropagation();
      handleDrop(e, target);
    },
  });

  if (caughtMons.length === 0) {
    return (
      <div className={isCompact ? "space-y-3" : "space-y-6"}>
        <header className={isCompact ? "space-y-0.5" : "space-y-1"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl" : "text-2xl sm:text-3xl"}`}>
            Roster
          </h1>
          <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>
            0 in party, 0 in box, 0 dead
          </p>
        </header>
        <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white py-14 px-4 text-center shadow-xs">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-xs">
            <BoxIcon className="h-8 w-8" />
          </div>
          <h2 className="text-xl font-bold text-slate-900">No Caught Pokémon Yet</h2>
          <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">
            Your PC Box and Roster are empty. Catch wild Pokémon from the Run or Route tabs, and your team will appear here for management, party swapping, and inspector tools.
          </p>
        </div>
      </div>
    );
  }

  const filterTabs: Array<{ key: RosterFilter; label: string; count: number; dropKey?: "box" | "dead"; dropRing?: string }> = [
    { key: "all", label: "All", count: caughtMons.length },
    { key: "party", label: "Party", count: partyMons.length },
    { key: "box", label: "Box", count: boxMons.length, dropKey: "box", dropRing: "ring-2 ring-indigo-500 bg-indigo-50 text-indigo-700" },
    { key: "dead", label: "Graveyard", count: deadMons.length, dropKey: "dead", dropRing: "ring-2 ring-rose-500 bg-rose-50 text-rose-700" },
  ];

  const draggedMon = draggedLocationId ? caughtMons.find((m) => m.locationId === draggedLocationId) : undefined;

  return (
    <div className={isCompact ? "space-y-3" : "space-y-6"}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className={isCompact ? "space-y-0.5" : "space-y-1"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl" : "text-2xl sm:text-3xl"}`}>
            Roster
          </h1>
          <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>
            {partyMons.length} in party, {boxMons.length} in box, {deadMons.length} dead
          </p>
        </div>
        {(onOpenSaveImport || (linkedSaveFileName && onQuickResyncSave)) && (
          <div className="flex flex-wrap items-center gap-2">
            {linkedSaveFileName && onQuickResyncSave && (
              <button
                type="button"
                onClick={onQuickResyncSave}
                title={`Re-read ${linkedSaveFileName} and review changes`}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Re-sync {linkedSaveFileName}</span>
              </button>
            )}
            {onOpenSaveImport && (
              <button
                type="button"
                onClick={onOpenSaveImport}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sync Save</span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* Top Active Party Dock (6 slots) */}
      <div className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3" : "p-3.5 sm:p-4"}`}>
        <div className={`flex flex-wrap items-center justify-between gap-2 ${isCompact ? "mb-2" : "mb-3"}`}>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold text-xs shadow-xs">
              <PartyGroupIcon className="h-4 w-4" />
            </span>
            <h2 className={`font-bold text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>
              Active Party ({partyMons.length}/6)
            </h2>
          </div>
          <span className="hidden lg:inline text-xs text-slate-500 font-medium">
            Drag to reorder · click to inspect · click inspected pokemon to edit set
          </span>
          <span className="text-xs text-slate-500 font-medium lg:hidden">Tap any Pokémon to inspect or swap</span>
        </div>

        <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 ${isCompact ? "gap-2" : "gap-2.5 sm:gap-3"}`}>
          {Array.from({ length: 6 }).map((_, index) => {
            const mon = partyMons[index];
            const slotKey: `slot:${string}` = `slot:${mon?.locationId || `empty-${index}`}`;
            const isHovered = dropTarget === slotKey || dropTarget === "party";

            if (!mon) {
              return (
                <div
                  key={`empty-slot-${index}`}
                  {...makeDropHandlers(slotKey)}
                  className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-3 transition-all ${
                    isCompact ? "h-32" : "h-36"
                  } ${
                    isHovered ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500" : ""
                  }`}
                >
                  <span className="text-xs font-semibold text-slate-400">Slot {index + 1}</span>
                  <span className="mt-1 hidden text-[11px] text-slate-400 text-center lg:inline">Drop Pokémon here</span>
                  <span className="mt-1 text-[11px] text-slate-400 text-center lg:hidden">Empty slot</span>
                </div>
              );
            }

            const isSelected = activeSelectedMon?.locationId === mon.locationId;
            return (
              <div
                key={mon.locationId}
                draggable
                onDragStart={(e) => handleDragStart(e, mon.locationId)}
                onDragEnd={handleDragEnd}
                onDragOver={(e) => handleDragOver(e, slotKey)}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
                }}
                onDrop={(e) => handleDrop(e, slotKey)}
                onClick={() => handleSelectPokemon(mon.locationId)}
                title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                className={`group relative flex flex-col justify-between rounded-xl border transition-all cursor-pointer select-none ${
                  isCompact ? "h-32 p-2" : "h-36 p-2.5"
                } ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-50/50 shadow-xs ring-1 ring-indigo-600"
                    : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs"
                } ${isHovered ? "ring-2 ring-indigo-500 bg-indigo-50/80" : ""}`}
              >
                <QuickStatusButton
                  label="Move to Box"
                  tone="box"
                  icon={<ArrowDownToLine className="h-3 w-3" />}
                  onClick={() => onSetPokemonStatus(mon.locationId, "box")}
                />
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                    Lv. {mon.record.level ?? "?"}
                  </span>
                  <span className="hidden text-[10px] text-slate-400 font-medium transition-opacity md:inline md:group-hover:opacity-0">
                    #{index + 1}
                  </span>
                </div>
                <div className="flex items-center justify-center">
                  <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={isCompact ? 48 : 56} />
                </div>
                <div className="text-center overflow-hidden">
                  <p className="text-xs font-bold text-slate-900 truncate">{mon.record.nickname || mon.pokemon.display_name}</p>
                  <div className="flex items-center justify-center gap-1 mt-0.5">
                    {mon.pokemon.types.map((t) => (
                      <TypeBadge key={t} type={t} size="xs" />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Full-width PC Box Grid (inspector lives in the Sidebar on lg+ and bottom sheet on < lg) */}
      <div
        onDragOver={(e) => {
          if (draggedLocationId) handleDragOver(e, filter === "dead" ? "dead" : "box");
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
        }}
        onDrop={(e) => {
          if (draggedLocationId) handleDrop(e, filter === "dead" ? "dead" : "box");
        }}
        className={`rounded-xl border bg-white shadow-xs transition-all ${
          isCompact ? "p-3 space-y-3" : "p-4 space-y-4"
        } ${
          dropTarget === "dead"
            ? "border-rose-400 ring-2 ring-rose-500/40 bg-rose-50/20"
            : dropTarget === "box"
              ? "border-indigo-400 ring-2 ring-indigo-500/40 bg-indigo-50/20"
              : "border-slate-200"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                {...(tab.dropKey ? makeDropHandlers(tab.dropKey) : {})}
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  filter === tab.key ? "bg-indigo-600 text-white shadow-xs" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                } ${tab.dropKey && dropTarget === tab.dropKey ? tab.dropRing : ""}`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              enterKeyHint="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by nickname, species, type, route…"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-2 sm:py-1.5 pl-9 pr-8 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear roster filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {displayedGridMons.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs">No Pokémon match your filter criteria.</div>
        ) : (
          <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 ${isCompact ? "gap-2" : "gap-2.5"}`}>
            {displayedGridMons.map((mon) => {
              const isSelected = activeSelectedMon?.locationId === mon.locationId;
              const status = mon.record.status;
              const isDead = status === "dead";
              const isParty = status === "party";
              const canSwapWithTile = Boolean(
                draggedMon &&
                  draggedMon.locationId !== mon.locationId &&
                  ((draggedMon.record.status === "party" && status === "box") ||
                    (draggedMon.record.status === "box" && status === "party")),
              );
              const swapKey: `swap:${string}` = `swap:${mon.locationId}`;
              const isSwapHovered = dropTarget === swapKey;

              return (
                <div
                  key={mon.locationId}
                  draggable
                  onDragStart={(e) => handleDragStart(e, mon.locationId)}
                  onDragEnd={handleDragEnd}
                  onDragOver={
                    canSwapWithTile
                      ? (e) => {
                          e.stopPropagation();
                          handleDragOver(e, swapKey);
                        }
                      : draggedLocationId
                        ? (e) => {
                            e.stopPropagation();
                            if (dropTarget !== null) setDropTarget(null);
                          }
                        : undefined
                  }
                  onDragLeave={
                    canSwapWithTile
                      ? (e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTarget === swapKey) setDropTarget(null);
                        }
                      : undefined
                  }
                  onDrop={
                    canSwapWithTile
                      ? (e) => {
                          e.stopPropagation();
                          handleDrop(e, swapKey);
                        }
                      : draggedLocationId
                        ? (e) => {
                            e.stopPropagation();
                            handleDragEnd();
                          }
                        : undefined
                  }
                  onClick={() => handleSelectPokemon(mon.locationId)}
                  title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                  className={`group relative flex flex-col justify-between rounded-xl border transition-all cursor-pointer select-none ${
                    isCompact ? "h-36 p-2" : "h-40 p-2.5"
                  } ${
                    isSwapHovered
                      ? "border-indigo-500 bg-indigo-50/80 shadow-xs ring-2 ring-indigo-500"
                      : isSelected
                        ? "border-indigo-600 bg-indigo-50/50 shadow-xs ring-1 ring-indigo-600"
                        : isDead
                          ? "border-rose-200 bg-rose-50/30 hover:border-rose-300 opacity-80"
                          : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs"
                  }`}
                >
                  {status === "box" && (
                    <QuickStatusButton
                      label={partyMons.length >= 6 ? "Party is full (6/6)" : "Move to Party"}
                      disabled={partyMons.length >= 6}
                      tone="party"
                      icon={<ArrowUpToLine className="h-3 w-3" />}
                      onClick={() => onSetPokemonStatus(mon.locationId, "party")}
                    />
                  )}
                  {isParty && (
                    <QuickStatusButton
                      label="Move to Box"
                      tone="box"
                      icon={<ArrowDownToLine className="h-3 w-3" />}
                      onClick={() => onSetPokemonStatus(mon.locationId, "box")}
                    />
                  )}

                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        isParty ? "bg-indigo-100 text-indigo-700" : isDead ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      Lv. {mon.record.level ?? "?"}
                    </span>
                    {isParty && (
                      <span
                        title="In party"
                        className="hidden h-2 w-2 rounded-full bg-indigo-500 transition-opacity md:inline-block md:group-hover:opacity-0"
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-center">
                    <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={isCompact ? 52 : 60} />
                  </div>

                  <div className="text-center overflow-hidden">
                    <p className="text-xs font-bold text-slate-900 truncate">{mon.record.nickname || mon.pokemon.display_name}</p>
                    <p className="text-[10px] text-slate-500 truncate">{mon.locationName}</p>
                    <div className="flex items-center justify-center gap-1 mt-1">
                      {mon.pokemon.types.map((t) => (
                        <TypeBadge key={t} type={t} size="xs" />
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {draggedLocationId !== null && (
          <div className="mt-4 pt-3 border-t border-slate-200 grid grid-cols-2 gap-3">
            {[
              { target: "box" as const, icon: <BoxIcon className="h-4 w-4" />, label: "Move to Box", base: "border-slate-300 bg-slate-50 text-slate-700", active: "border-indigo-500 bg-indigo-50 text-indigo-700" },
              { target: "dead" as const, icon: <Skull className="h-4 w-4" />, label: "Send to Graveyard", base: "border-rose-300 bg-rose-50 text-rose-700", active: "border-rose-500 bg-rose-100 text-rose-800" },
            ].map((zone) => (
              <div
                key={zone.target}
                {...makeDropHandlers(zone.target)}
                className={`flex items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed text-xs font-semibold transition-all ${zone.base} ${
                  dropTarget === zone.target ? zone.active : ""
                }`}
              >
                {zone.icon}
                {zone.label}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mobile Bottom Sheet Inspector (< lg) */}
      <ModalShell
        isOpen={isMobileInspectorOpen && Boolean(activeSelectedMon)}
        onClose={() => setIsMobileInspectorOpen(false)}
        escapeOptions={{ exclusive: true, preventDefault: true }}
        backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
        panelClassName="ce-sheet-enter flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl"
        headerClassName="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 pt-2.5 pb-2"
        bodyClassName="flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        eyebrow="Pokémon Inspector"
        ariaLabel="Pokémon inspector"
        closeLabel="Close inspector"
      >
        {activeSelectedMon && (
          <RosterInspectorCard
            bundle={bundle}
            run={run}
            selectedLocationId={activeSelectedMon.locationId}
            onOpenTab={onOpenTab}
            onSetPokemonStatus={onSetPokemonStatus}
            onSwapPartyMember={onSwapPartyMember}
            onEvolvePokemon={onEvolvePokemon}
            onEditPokemonSet={onEditPokemonSet}
            onOpenEncounterModal={onOpenEncounterModal}
            onOpenCalc={onOpenCalc}
            onAfterAction={() => setIsMobileInspectorOpen(false)}
            embedded
          />
        )}
      </ModalShell>
    </div>
  );
}
