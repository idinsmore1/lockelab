import { useMemo, useState, type DragEvent, type ReactElement } from "react";
import {
  ArrowDownToLine,
  Box as BoxIcon,
  ChevronRight,
  ExternalLink,
  Pencil,
  Search,
  Skull,
  UserCheck,
  X,
} from "lucide-react";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TypeBadge } from "../components/TypeBadge";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  STARTER_LOCATION_ID,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
  type TabKind,
} from "../types/run";

export interface RosterViewProps {
  bundle: GameBundle;
  run: RunState;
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
  onEditPokemonSet: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onOpenCalc: () => void;
}

interface CaughtPokemonItem {
  locationId: string;
  locationName: string;
  pokemonSlug: string;
  pokemon: PokemonEntry;
  record: EncounterRecord;
}

type RosterFilter = "all" | "party" | "box" | "dead";
type DropTarget = "party" | "box" | "dead" | `slot:${string}` | null;

export function RosterView({
  bundle,
  run,
  onOpenTab,
  onSetPokemonStatus,
  onSwapPartyMember,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
}: RosterViewProps): ReactElement {
  const [filter, setFilter] = useState<RosterFilter>("all");
  const [search, setSearch] = useState<string>("");
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [draggedLocationId, setDraggedLocationId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [isPickingSwap, setIsPickingSwap] = useState<boolean>(false);
  const [deathNoteDraft, setDeathNoteDraft] = useState<string>("");

  // Collect all caught encounters
  const caughtMons = useMemo(() => {
    const list: CaughtPokemonItem[] = [];
    for (const [locId, record] of Object.entries(run.encounters)) {
      if (record.outcome === "caught" && record.pokemonSlug) {
        const pokemon = bundle.pokemon[record.pokemonSlug];
        if (pokemon) {
          let locationName = "Unknown Route";
          if (locId === STARTER_LOCATION_ID) {
            locationName = "Starter";
          } else if (bundle.locations[locId]?.name) {
            locationName = bundle.locations[locId].name;
          } else {
            const custom = run.customLocations?.find((c) => c.id === locId);
            if (custom) {
              locationName = custom.name;
            }
          }
          list.push({
            locationId: locId,
            locationName,
            pokemonSlug: record.pokemonSlug,
            pokemon,
            record,
          });
        }
      }
    }
    return list;
  }, [run.encounters, run.customLocations, bundle.pokemon, bundle.locations]);

  // Split into party, box, dead
  const partyMons = useMemo(
    () => caughtMons.filter((m) => m.record.status === "party"),
    [caughtMons],
  );
  const boxMons = useMemo(
    () => caughtMons.filter((m) => m.record.status === "box"),
    [caughtMons],
  );
  const deadMons = useMemo(
    () => caughtMons.filter((m) => m.record.status === "dead"),
    [caughtMons],
  );

  // Ensure valid selectedLocationId
  const activeSelectedMon = useMemo(() => {
    if (!caughtMons.length) return null;
    if (selectedLocationId) {
      const found = caughtMons.find((m) => m.locationId === selectedLocationId);
      if (found) return found;
    }
    return partyMons[0] || boxMons[0] || deadMons[0] || caughtMons[0];
  }, [caughtMons, selectedLocationId, partyMons, boxMons, deadMons]);

  const activeRecord = activeSelectedMon?.record;
  const activePokemon = activeSelectedMon?.pokemon;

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

  const handleDrop = (e: DragEvent, targetStatus: PokemonStatus | `slot:${string}`): void => {
    e.preventDefault();
    if (!draggedLocationId) return;

    if (targetStatus.startsWith("slot:")) {
      const targetSlotLocId = targetStatus.replace("slot:", "");
      const targetMon = partyMons.find((m) => m.locationId === targetSlotLocId);
      const draggedMon = caughtMons.find((m) => m.locationId === draggedLocationId);

      if (targetMon && draggedMon && targetMon.locationId !== draggedMon.locationId) {
        if (draggedMon.record.status === "party") {
          onSwapPartyMember(draggedLocationId, targetMon.locationId);
        } else {
          onSwapPartyMember(draggedLocationId, targetMon.locationId);
        }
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
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold text-xs shadow-sm">
              <UserCheck className="h-4 w-4" />
            </span>
            <h2 className="text-base font-bold text-slate-900">
              Active Party ({partyMons.length}/6)
            </h2>
          </div>
          <span className="text-xs text-slate-500 font-medium">
            Drag Pokémon here or click slots to manage team
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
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
                    if (draggedLocationId) {
                      onSetPokemonStatus(draggedLocationId, "party");
                    }
                    setDropTarget(null);
                  }}
                  className={`flex flex-col items-center justify-center h-28 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-3 transition-all ${
                    isHovered ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500" : ""
                  }`}
                >
                  <span className="text-xs font-semibold text-slate-400">Slot {index + 1}</span>
                  <span className="mt-1 text-[11px] text-slate-400 text-center">
                    Drop Pokémon here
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
                onClick={() => {
                  setSelectedLocationId(mon.locationId);
                  setIsPickingSwap(false);
                }}
                className={`group relative flex flex-col justify-between h-28 rounded-xl border p-2.5 transition-all cursor-pointer select-none ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-50/50 shadow-sm ring-1 ring-indigo-600"
                    : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm"
                } ${isHovered ? "ring-2 ring-indigo-500 bg-indigo-50/80" : ""}`}
              >
                {/* Quick move to box button */}
                <button
                  type="button"
                  title="Move to Box"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetPokemonStatus(mon.locationId, "box");
                  }}
                  className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600"
                >
                  <ArrowDownToLine className="h-3 w-3" />
                </button>

                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                    Lv. {mon.record.level ?? "?"}
                  </span>
                  <span className="text-[10px] text-slate-400 font-medium">#{index + 1}</span>
                </div>

                <div className="flex items-center justify-center my-1">
                  <PokemonBoxIcon pokemon={mon.pokemon} />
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

      {/* Main Area: PC Box Grid & Inspector Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: PC Box Grid (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
            {/* Filter pills & search */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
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
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    filter === "party"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Party ({partyMons.length})
                </button>
                <button
                  type="button"
                  onDragOver={(e) => handleDragOver(e, "box")}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => handleDrop(e, "box")}
                  onClick={() => setFilter("box")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    filter === "box"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  } ${dropTarget === "box" ? "ring-2 ring-indigo-500 bg-indigo-50 text-indigo-700" : ""}`}
                >
                  Box ({boxMons.length})
                </button>
                <button
                  type="button"
                  onDragOver={(e) => handleDragOver(e, "dead")}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => handleDrop(e, "dead")}
                  onClick={() => setFilter("dead")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    filter === "dead"
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  } ${dropTarget === "dead" ? "ring-2 ring-rose-500 bg-rose-50 text-rose-700" : ""}`}
                >
                  Graveyard ({deadMons.length})
                </button>
              </div>

              {/* Search input */}
              <div className="relative min-w-[220px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by nickname, species, type, route…"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {displayedGridMons.map((mon) => {
                  const isSelected = activeSelectedMon?.locationId === mon.locationId;
                  const status = mon.record.status;
                  const isDead = status === "dead";
                  const isParty = status === "party";

                  return (
                    <div
                      key={mon.locationId}
                      draggable
                      onDragStart={(e) => handleDragStart(e, mon.locationId)}
                      onDragEnd={handleDragEnd}
                      onClick={() => {
                        setSelectedLocationId(mon.locationId);
                        setIsPickingSwap(false);
                      }}
                      className={`group relative flex flex-col justify-between h-32 rounded-xl border p-2.5 transition-all cursor-pointer select-none ${
                        isSelected
                          ? "border-indigo-600 bg-indigo-50/50 shadow-sm ring-1 ring-indigo-600"
                          : isDead
                          ? "border-rose-200 bg-rose-50/30 hover:border-rose-300 opacity-80"
                          : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm"
                      }`}
                    >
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
                        <span
                          title={status}
                          className={`h-2 w-2 rounded-full ${
                            isParty
                              ? "bg-indigo-500"
                              : isDead
                              ? "bg-rose-500"
                              : "bg-slate-400"
                          }`}
                        />
                      </div>

                      <div className="flex items-center justify-center my-1">
                        <PokemonBoxIcon pokemon={mon.pokemon} />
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
                  onDragOver={(e) => handleDragOver(e, "box")}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => handleDrop(e, "box")}
                  className={`flex items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 transition-all ${
                    dropTarget === "box" ? "border-indigo-500 bg-indigo-50 text-indigo-700" : ""
                  }`}
                >
                  <BoxIcon className="h-4 w-4" />
                  Move to Box
                </div>
                <div
                  onDragOver={(e) => handleDragOver(e, "dead")}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => handleDrop(e, "dead")}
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
        </div>

        {/* Right: Sticky Inspector Drawer (4 cols) */}
        <div className="lg:col-span-4 sticky top-6 space-y-4">
          {activeSelectedMon && activePokemon && activeRecord ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
              {/* Header: Sprite + Name + Status Badge */}
              <div className="flex items-center gap-4">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 shadow-sm">
                  <PokemonSprite meta={bundle.meta} pokemon={activePokemon} size={72} />
                </div>
                <div className="overflow-hidden space-y-1 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                      Lv. {activeRecord.level ?? "?"}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                        activeRecord.status === "party"
                          ? "bg-indigo-100 text-indigo-700"
                          : activeRecord.status === "dead"
                          ? "bg-rose-100 text-rose-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {activeRecord.status}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    {activeRecord.nickname || activePokemon.display_name}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">{activePokemon.display_name}</p>
                  <div className="flex items-center gap-1 pt-0.5">
                    {activePokemon.types.map((t) => (
                      <TypeBadge key={t} type={t} size="xs" />
                    ))}
                  </div>
                </div>
              </div>

              {/* 3-way Status Switcher */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeRecord.status === "party") return;
                      if (partyMons.length < 6) {
                        onSetPokemonStatus(activeSelectedMon.locationId, "party");
                        setIsPickingSwap(false);
                      } else {
                        setIsPickingSwap(true);
                      }
                    }}
                    className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                      activeRecord.status === "party"
                        ? "bg-white text-indigo-600 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Party
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPickingSwap(false);
                      onSetPokemonStatus(activeSelectedMon.locationId, "box");
                    }}
                    className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                      activeRecord.status === "box"
                        ? "bg-white text-indigo-600 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Box
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPickingSwap(false);
                      setDeathNoteDraft(activeRecord.deathNote || "");
                      onSetPokemonStatus(activeSelectedMon.locationId, "dead", activeRecord.deathNote);
                    }}
                    className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                      activeRecord.status === "dead"
                        ? "bg-white text-rose-600 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Graveyard
                  </button>
                </div>

                {/* Swap Picker if party is full and clicking Party on a non-party mon */}
                {isPickingSwap && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-900">
                        Party is full (6/6) — pick who to swap to Box:
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsPickingSwap(false)}
                        className="text-indigo-500 hover:text-indigo-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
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
                            className="w-full flex items-center justify-between p-2 rounded-lg bg-white border border-indigo-100 hover:border-indigo-300 hover:bg-indigo-50/80 transition-all text-left shadow-2xs"
                          >
                            <div className="flex items-center gap-2 overflow-hidden">
                              {pMon && <PokemonBoxIcon pokemon={pMon} />}
                              <div className="overflow-hidden">
                                <p className="text-xs font-bold text-slate-900 truncate">
                                  {p.record.nickname || pMon?.display_name || "Pokémon"}
                                </p>
                                <p className="text-[10px] text-slate-500">Lv. {p.record.level ?? "?"}</p>
                              </div>
                            </div>
                            <span className="text-[11px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded">
                              Swap
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Metadata Card */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Caught at</span>
                  {bundle.locations[activeSelectedMon.locationId] ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab(
                          "location",
                          activeSelectedMon.locationId,
                          activeSelectedMon.locationName,
                        )
                      }
                      className="font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                    >
                      {activeSelectedMon.locationName}
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : (
                    <span className="font-semibold text-slate-900">
                      {activeSelectedMon.locationName}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Nature</span>
                  <span className="font-semibold text-slate-900">
                    {activeRecord.nature || "Not set"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Ability</span>
                  <span className="font-semibold text-slate-900">
                    {activeRecord.ability || activePokemon.abilities[0] || "Not set"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">Held Item</span>
                  <span className="font-semibold text-slate-900">
                    {activeRecord.heldItem || "None"}
                  </span>
                </div>
              </div>

              {/* Moves 2x2 Grid */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-700">Moves</span>
                <div className="grid grid-cols-2 gap-2">
                  {Array.from({ length: 4 }).map((_, i) => {
                    const moveName = activeRecord.moves?.[i];
                    const moveEntry = moveName ? bundle.moves[moveName] : null;
                    return (
                      <div
                        key={`move-${i}`}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-col justify-between"
                      >
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {moveName || "—"}
                        </span>
                        {moveEntry ? (
                          <div className="flex items-center justify-between mt-1 pt-1 border-t border-slate-100">
                            <TypeBadge type={moveEntry.type} size="xs" />
                            <span className="text-[10px] font-medium text-slate-500 uppercase">
                              {moveEntry.category}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400 mt-1">Not set</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Death Note Input if status === "dead" */}
              {activeRecord.status === "dead" && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-rose-700 font-bold text-xs">
                    <Skull className="h-3.5 w-3.5" />
                    Loss Note / Memorial
                  </div>
                  <textarea
                    value={deathNoteDraft}
                    onChange={(e) => setDeathNoteDraft(e.target.value)}
                    placeholder="Add memorial note (e.g. Crit by Whitney's Miltank Rollout)..."
                    rows={2}
                    className="w-full rounded-lg border border-rose-200 bg-white p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        onSetPokemonStatus(
                          activeSelectedMon.locationId,
                          "dead",
                          deathNoteDraft,
                        )
                      }
                      className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-all"
                    >
                      Save Note
                    </button>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => onEditPokemonSet(activeSelectedMon.locationId)}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-all"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Set & Moves
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onOpenCalc}
                    className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all"
                  >
                    Open in Calc
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenEncounterModal(activeSelectedMon.locationId)}
                    className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all"
                  >
                    Edit Encounter
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenTab("pokemon", activePokemon.species_slug, activePokemon.display_name)
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-indigo-600 text-xs font-semibold transition-all"
                >
                  Pokédex Page
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-slate-500 text-xs">
              Select a Pokémon to inspect details and manage status.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
