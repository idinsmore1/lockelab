import { useEffect, useMemo, useState, type DragEvent, type ReactElement } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Box as BoxIcon,
  Search,
  Skull,
  X,
} from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import {
  RosterInspectorCard,
  collectCaughtPokemon,
  resolveSelectedCaughtPokemon,
} from "../components/RosterInspectorCard";
import { TypeBadge } from "../components/TypeBadge";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { sortPartyByOrder } from "../state/runStore";
import type { GameBundle } from "../types/bundle";
import type { PokemonStatus, RunState, TabKind } from "../types/run";

export interface RosterViewProps {
  bundle: GameBundle;
  run: RunState;
  selectedLocationId: string | null;
  onSelectLocationId: (locationId: string) => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onSetPokemonStatus: (
    locationId: string,
    status: PokemonStatus,
    deathNote?: string,
  ) => void;
  onSwapPartyMember: (
    incomingLocationId: string,
    outgoingLocationId: string,
  ) => void;
  onReorderParty: (locationId: string, toIndex: number) => void;
  onEvolvePokemon: (locationId: string, newPokemonSlug: string) => void;
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: () => void;
}

type RosterFilter = "all" | "party" | "box" | "dead";
type DropTarget =
  | "party"
  | "box"
  | "dead"
  | `slot:${string}`
  | `swap:${string}`
  | null;

function PartyGroupIcon({ className = "h-4 w-4" }: { className?: string }): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {/* Center person */}
      <circle cx="12" cy="7" r="3" />
      <path d="M7.5 20v-1.5A3.5 3.5 0 0 1 11 15h2a3.5 3.5 0 0 1 3.5 3.5V20" />
      {/* Left person */}
      <circle cx="5.5" cy="9.5" r="2.25" />
      <path d="M2 19v-1a2.75 2.75 0 0 1 2.75-2.75H6" />
      {/* Right person */}
      <circle cx="18.5" cy="9.5" r="2.25" />
      <path d="M22 19v-1a2.75 2.75 0 0 0-2.75-2.75H18" />
    </svg>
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
}: RosterViewProps): ReactElement {
  const [filter, setFilter] = useState<RosterFilter>("all");
  const [search, setSearch] = useState<string>("");
  const [draggedLocationId, setDraggedLocationId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [isMobileInspectorOpen, setIsMobileInspectorOpen] = useState<boolean>(false);

  useBodyScrollLock(isMobileInspectorOpen);

  useEffect(() => {
    if (!isMobileInspectorOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsMobileInspectorOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobileInspectorOpen]);

  const handleSelectPokemon = (locationId: string): void => {
    const isDesktop = typeof window === "undefined" || window.innerWidth >= 1024;
    if (isDesktop && activeSelectedMon?.locationId === locationId) {
      onEditPokemonSet(locationId);
      return;
    }
    onSelectLocationId(locationId);
    if (!isDesktop) {
      setIsMobileInspectorOpen(true);
    }
  };

  const caughtMons = useMemo(
    () => collectCaughtPokemon(bundle, run),
    [bundle, run],
  );

  const partyMons = useMemo(
    () =>
      sortPartyByOrder(
        caughtMons.filter((m) => m.record.status === "party"),
        run.partyOrder,
      ),
    [caughtMons, run.partyOrder],
  );
  const boxMons = useMemo(
    () => caughtMons.filter((m) => m.record.status === "box"),
    [caughtMons],
  );
  const deadMons = useMemo(
    () => caughtMons.filter((m) => m.record.status === "dead"),
    [caughtMons],
  );

  const activeSelectedMon = useMemo(
    () => resolveSelectedCaughtPokemon(caughtMons, selectedLocationId),
    [caughtMons, selectedLocationId],
  );

  // Filtered list for PC Box Grid
  const displayedGridMons = useMemo(() => {
    let base = caughtMons;
    if (filter === "party") base = partyMons;
    else if (filter === "box") base = boxMons;
    else if (filter === "dead") base = deadMons;

    const query = search.trim().toLowerCase();
    if (!query) return base;

    return base.filter((m) => {
      const nick = m.record.nickname.toLowerCase();
      const spec = m.pokemon.display_name.toLowerCase();
      const types = m.pokemon.types.join(" ").toLowerCase();
      const loc = m.locationName.toLowerCase();
      const ability = (m.record.ability || m.pokemon.abilities.join(" ")).toLowerCase();
      return (
        nick.includes(query) ||
        spec.includes(query) ||
        types.includes(query) ||
        loc.includes(query) ||
        ability.includes(query)
      );
    });
  }, [caughtMons, filter, partyMons, boxMons, deadMons, search]);

  // Drag & drop handlers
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
    if (dropTarget !== target) {
      setDropTarget(target);
    }
  };

  const handleDrop = (
    e: DragEvent,
    targetStatus: PokemonStatus | `slot:${string}` | `swap:${string}`,
  ): void => {
    e.preventDefault();
    if (!draggedLocationId) return;

    if (targetStatus.startsWith("swap:")) {
      const targetLocId = targetStatus.replace("swap:", "");
      const targetMon = caughtMons.find((m) => m.locationId === targetLocId);
      const draggedMon = caughtMons.find((m) => m.locationId === draggedLocationId);

      if (targetMon && draggedMon && targetMon.locationId !== draggedMon.locationId) {
        if (draggedMon.record.status === "party" && targetMon.record.status === "box") {
          onSwapPartyMember(targetMon.locationId, draggedMon.locationId);
        } else if (draggedMon.record.status === "box" && targetMon.record.status === "party") {
          onSwapPartyMember(draggedMon.locationId, targetMon.locationId);
        }
      }
    } else if (targetStatus.startsWith("slot:")) {
      const targetSlotLocId = targetStatus.replace("slot:", "");
      const targetIndex = partyMons.findIndex((m) => m.locationId === targetSlotLocId);
      const targetMon = targetIndex >= 0 ? partyMons[targetIndex] : undefined;
      const draggedMon = caughtMons.find((m) => m.locationId === draggedLocationId);

      if (draggedMon?.record.status === "party") {
        if (targetMon && targetMon.locationId !== draggedMon.locationId) {
          onReorderParty(draggedLocationId, targetIndex);
        } else if (!targetMon && partyMons.length > 1) {
          onReorderParty(draggedLocationId, partyMons.length - 1);
        }
      } else if (targetMon && draggedMon && targetMon.locationId !== draggedMon.locationId) {
        onSwapPartyMember(draggedLocationId, targetMon.locationId);
      } else if (!targetMon) {
        onSetPokemonStatus(draggedLocationId, "party");
      }
    } else if (targetStatus === "party") {
      if (partyMons.length >= 6) {
        const lastParty = partyMons[partyMons.length - 1];
        if (lastParty && lastParty.locationId !== draggedLocationId) {
          onSwapPartyMember(draggedLocationId, lastParty.locationId);
        }
      } else {
        onSetPokemonStatus(draggedLocationId, "party");
      }
    } else if (targetStatus === "box") {
      onSetPokemonStatus(draggedLocationId, "box");
    } else if (targetStatus === "dead") {
      onSetPokemonStatus(draggedLocationId, "dead");
    }

    setDraggedLocationId(null);
    setDropTarget(null);
  };

  if (caughtMons.length === 0) {
    return (
      <div className="mx-auto max-w-4xl py-16 px-4 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-sm">
          <BoxIcon className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">No Caught Pokémon Yet</h2>
        <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">
          Your PC Box and Roster are empty. Catch wild Pokémon from the Run or Route tabs, and your team will appear here for management, party swapping, and inspector tools.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Active Party Dock (6 slots) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold text-xs shadow-sm">
              <PartyGroupIcon className="h-4 w-4" />
            </span>
            <h2 className="text-base font-bold text-slate-900">
              Active Party ({partyMons.length}/6)
            </h2>
          </div>
          <span className="hidden lg:inline text-xs text-slate-500 font-medium">
            Drag to reorder · click to inspect · click inspected pokemon to edit set
          </span>
          <span className="text-xs text-slate-500 font-medium lg:hidden">
            Tap any Pokémon to inspect or swap
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
          {Array.from({ length: 6 }).map((_, index) => {
            const mon = partyMons[index];
            const slotKey: `slot:${string}` = `slot:${mon?.locationId || `empty-${index}`}`;
            const isHovered = dropTarget === slotKey || dropTarget === "party";

            if (!mon) {
              return (
                <div
                  key={`empty-slot-${index}`}
                  onDragOver={(e) => handleDragOver(e, slotKey)}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleDrop(e, slotKey);
                  }}
                  className={`flex flex-col items-center justify-center h-36 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-3 transition-all ${
                    isHovered ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500" : ""
                  }`}
                >
                  <span className="text-xs font-semibold text-slate-400">Slot {index + 1}</span>
                  <span className="mt-1 hidden text-[11px] text-slate-400 text-center lg:inline">
                    Drop Pokémon here
                  </span>
                  <span className="mt-1 text-[11px] text-slate-400 text-center lg:hidden">
                    Empty slot
                  </span>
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
                onDragLeave={() => setDropTarget(null)}
                onDrop={(e) => handleDrop(e, slotKey)}
                onClick={() => handleSelectPokemon(mon.locationId)}
                title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                className={`group relative flex flex-col justify-between h-36 rounded-xl border p-2.5 transition-all cursor-pointer select-none ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-50/50 shadow-sm ring-1 ring-indigo-600"
                    : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm"
                } ${isHovered ? "ring-2 ring-indigo-500 bg-indigo-50/80" : ""}`}
              >
                {/* Quick move to box button */}
                <button
                  type="button"
                  aria-label="Move to Box"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetPokemonStatus(mon.locationId, "box");
                  }}
                  className="group/btn absolute top-1.5 right-1.5 z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                >
                  <ArrowDownToLine className="h-3 w-3" />
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute -top-7 right-0 z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white shadow-sm group-hover/btn:block group-focus-visible/btn:block"
                  >
                    Move to Box
                  </span>
                </button>

                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                    Lv. {mon.record.level ?? "?"}
                  </span>
                  <span className="text-[10px] text-slate-400 font-medium transition-opacity group-hover:opacity-0">
                    #{index + 1}
                  </span>
                </div>

                <div className="flex items-center justify-center">
                  <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={56} />
                </div>

                <div className="text-center overflow-hidden">
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {mon.record.nickname || mon.pokemon.display_name}
                  </p>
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
          if (!draggedLocationId) return;
          const target: DropTarget = filter === "dead" ? "dead" : "box";
          handleDragOver(e, target);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropTarget(null);
          }
        }}
        onDrop={(e) => {
          if (!draggedLocationId) return;
          handleDrop(e, filter === "dead" ? "dead" : "box");
        }}
        className={`rounded-xl border bg-white p-4 shadow-sm space-y-4 transition-all ${
          dropTarget === "dead"
            ? "border-rose-400 ring-2 ring-rose-500/40 bg-rose-50/20"
            : dropTarget === "box"
              ? "border-indigo-400 ring-2 ring-indigo-500/40 bg-indigo-50/20"
              : "border-slate-200"
        }`}
      >
        {/* Filter pills & search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                filter === "all"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              All ({caughtMons.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter("party")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                filter === "party"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Party ({partyMons.length})
            </button>
            <button
              type="button"
              onDragOver={(e) => {
                e.stopPropagation();
                handleDragOver(e, "box");
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => {
                e.stopPropagation();
                handleDrop(e, "box");
              }}
              onClick={() => setFilter("box")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                filter === "box"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              } ${dropTarget === "box" ? "ring-2 ring-indigo-500 bg-indigo-50 text-indigo-700" : ""}`}
            >
              Box ({boxMons.length})
            </button>
            <button
              type="button"
              onDragOver={(e) => {
                e.stopPropagation();
                handleDragOver(e, "dead");
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => {
                e.stopPropagation();
                handleDrop(e, "dead");
              }}
              onClick={() => setFilter("dead")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                filter === "dead"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              } ${dropTarget === "dead" ? "ring-2 ring-rose-500 bg-rose-50 text-rose-700" : ""}`}
            >
              Graveyard ({deadMons.length})
            </button>
          </div>

          {/* Search input */}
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

        {/* Grid of Pokemon tiles */}
        {displayedGridMons.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            No Pokémon match your filter criteria.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {displayedGridMons.map((mon) => {
              const isSelected = activeSelectedMon?.locationId === mon.locationId;
              const status = mon.record.status;
              const isDead = status === "dead";
              const isParty = status === "party";
              const draggedMon = draggedLocationId
                ? caughtMons.find((m) => m.locationId === draggedLocationId)
                : undefined;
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
                      : undefined
                  }
                  onDragLeave={
                    canSwapWithTile
                      ? (e) => {
                          if (
                            !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                            dropTarget === swapKey
                          ) {
                            setDropTarget(null);
                          }
                        }
                      : undefined
                  }
                  onDrop={
                    canSwapWithTile
                      ? (e) => {
                          e.stopPropagation();
                          handleDrop(e, swapKey);
                        }
                      : undefined
                  }
                  onClick={() => handleSelectPokemon(mon.locationId)}
                  title={isSelected ? "Click inspected Pokémon to edit set & moves" : undefined}
                  className={`group relative flex flex-col justify-between h-40 rounded-xl border p-2.5 transition-all cursor-pointer select-none ${
                    isSwapHovered
                      ? "border-indigo-500 bg-indigo-50/80 shadow-sm ring-2 ring-indigo-500"
                      : isSelected
                        ? "border-indigo-600 bg-indigo-50/50 shadow-sm ring-1 ring-indigo-600"
                        : isDead
                          ? "border-rose-200 bg-rose-50/30 hover:border-rose-300 opacity-80"
                          : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm"
                  }`}
                >
                  {/* Quick move to party / box button */}
                  {status === "box" && (
                    <button
                      type="button"
                      aria-label={partyMons.length >= 6 ? "Party is full (6/6)" : "Move to Party"}
                      disabled={partyMons.length >= 6}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (partyMons.length < 6) {
                          onSetPokemonStatus(mon.locationId, "party");
                        }
                      }}
                      className={`group/btn absolute top-1.5 right-1.5 z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1 rounded-md ${
                        partyMons.length >= 6
                          ? "bg-slate-100 text-slate-300 cursor-not-allowed"
                          : "bg-indigo-50 hover:bg-indigo-100 text-indigo-600 cursor-pointer"
                      }`}
                    >
                      <ArrowUpToLine className="h-3 w-3" />
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute -top-7 right-0 z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white shadow-sm group-hover/btn:block group-focus-visible/btn:block"
                      >
                        {partyMons.length >= 6 ? "Party full (6/6)" : "Move to Party"}
                      </span>
                    </button>
                  )}
                  {isParty && (
                    <button
                      type="button"
                      aria-label="Move to Box"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetPokemonStatus(mon.locationId, "box");
                      }}
                      className="group/btn absolute top-1.5 right-1.5 z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity p-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                    >
                      <ArrowDownToLine className="h-3 w-3" />
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute -top-7 right-0 z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white shadow-sm group-hover/btn:block group-focus-visible/btn:block"
                      >
                        Move to Box
                      </span>
                    </button>
                  )}

                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        isParty
                          ? "bg-indigo-100 text-indigo-700"
                          : isDead
                            ? "bg-rose-100 text-rose-700"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      Lv. {mon.record.level ?? "?"}
                    </span>
                    {isParty && (
                      <span
                        title="In party"
                        className="h-2 w-2 rounded-full bg-indigo-500 transition-opacity group-hover:opacity-0"
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-center">
                    <PokemonSprite meta={bundle.meta} pokemon={mon.pokemon} size={60} />
                  </div>

                  <div className="text-center overflow-hidden">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {mon.record.nickname || mon.pokemon.display_name}
                    </p>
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

        {/* Drag drop strip prompt when dragging */}
        {draggedLocationId !== null && (
          <div className="mt-4 pt-3 border-t border-slate-200 grid grid-cols-2 gap-3">
            <div
              onDragOver={(e) => {
                e.stopPropagation();
                handleDragOver(e, "box");
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => {
                e.stopPropagation();
                handleDrop(e, "box");
              }}
              className={`flex items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 transition-all ${
                dropTarget === "box" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : ""
              }`}
            >
              <BoxIcon className="h-4 w-4" />
              Move to Box
            </div>
            <div
              onDragOver={(e) => {
                e.stopPropagation();
                handleDragOver(e, "dead");
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => {
                e.stopPropagation();
                handleDrop(e, "dead");
              }}
              className={`flex items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed border-rose-300 bg-rose-50 text-xs font-semibold text-rose-700 transition-all ${
                dropTarget === "dead" ? "border-rose-500 bg-rose-100 text-rose-800" : ""
              }`}
            >
              <Skull className="h-4 w-4" />
              Send to Graveyard
            </div>
          </div>
        )}
      </div>

      {/* Mobile Bottom Sheet Inspector (< lg) */}
      {isMobileInspectorOpen && activeSelectedMon && (
        <div
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIsMobileInspectorOpen(false);
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Pokémon inspector"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
        >
          <div className="ce-sheet-enter flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 pt-2.5 pb-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Pokémon Inspector
              </span>
              <button
                type="button"
                onClick={() => setIsMobileInspectorOpen(false)}
                aria-label="Close inspector"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
