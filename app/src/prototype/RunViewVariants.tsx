/**
 * THROWAWAY PROTOTYPE — Wayfinder #51 RunView (Encounters) Variants (A, B, C)
 *   - A · Archival Ledger Sheet: single elevated sheet, left status rail, clean scannable table
 *   - B · Field Journal: grouped/toggleable rich 2-line journal rows showing nature/ability/item/moves inline
 *   - C · Tactical Cockpit: ultra-dense 1-line ledger + pinned right-hand Party-vs-Cap & Up Next rail (xl)
 */
import { useMemo, useState, type ReactElement } from "react";
import {
  ChevronDown,
  ChevronRight,
  Dna,
  Pencil,
  Plus,
  Search,
  Skull,
  SlidersHorizontal,
  Swords,
  X,
} from "lucide-react";
import { formatBossCardTitle, getBossTypeStyle } from "../components/BossesSection";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { TypeBadge } from "../components/TypeBadge";
import { FOCUS_RING } from "../components/ui";
import { formatTrainerDisplayName, getActiveLevelCapInfo, getNextBoss, type DerivedDexIndex } from "../data/dex";
import { getNextEvolutions } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { sortPartyByOrder } from "../state/runStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
  type TabKind,
} from "../types/run";

export interface LabRunViewProps {
  variant: "A" | "B" | "C";
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  isCompact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenInRoster?: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
}

type EncounterFilter = "all" | "open" | "party" | "box" | "dead";

interface RowItem {
  locationId: string;
  locationName: string;
  isStarter: boolean;
  hasBundleLocation: boolean;
  record: EncounterRecord | undefined;
  pokemon: PokemonEntry | undefined;
  canEvolve: boolean;
  speciesDisplay: string;
  nickname: string;
  wildCount: number;
}

function getStatusMeta(record: EncounterRecord | undefined): {
  label: string;
  badgeClass: string;
  barColor: string;
  group: "party" | "box" | "open" | "grave";
} {
  if (!record) {
    return { label: "Open", badgeClass: "lab-status-open", barColor: "var(--ce-border)", group: "open" };
  }
  if (record.outcome === "missed") {
    return { label: "Missed", badgeClass: "lab-status-missed", barColor: "var(--lab-missed-bar)", group: "grave" };
  }
  if (record.outcome === "skipped") {
    return { label: "Skipped", badgeClass: "lab-status-open", barColor: "var(--ce-border)", group: "grave" };
  }
  if (record.status === "party") {
    return { label: "Party", badgeClass: "lab-status-party", barColor: "var(--ce-accent)", group: "party" };
  }
  if (record.status === "dead") {
    return { label: "Fainted", badgeClass: "lab-status-dead", barColor: "var(--lab-dead-bar)", group: "grave" };
  }
  if (record.status === "released") {
    return { label: "Released", badgeClass: "lab-status-missed", barColor: "var(--lab-missed-bar)", group: "grave" };
  }
  return { label: "Boxed", badgeClass: "lab-status-box", barColor: "var(--lab-caught-bar)", group: "box" };
}

export function LabRunView({
  variant,
  bundle,
  dexIndex,
  run,
  isCompact,
  onOpenTab,
  onOpenInRoster,
  onOpenEncounterModal,
  onEditPokemonSet,
  onSetPokemonStatus,
}: LabRunViewProps): ReactElement {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<EncounterFilter>("all");
  const [journalMode, setJournalMode] = useState<"grouped" | "story">("grouped");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const rows = useMemo<RowItem[]>(() => {
    const customLocations = run.customLocations ?? [];
    const customIdSet = new Set(customLocations.map((l) => l.id));
    const includedIds = new Set<string>();
    const list: RowItem[] = [];

    const push = (locationId: string, locationName: string, isStarter: boolean, hasBundleLocation: boolean, record: EncounterRecord | undefined) => {
      const pokemon = record?.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
      const canEvolve =
        record?.outcome === "caught" &&
        record.status !== "dead" &&
        record.status !== "released" &&
        Boolean(record.pokemonSlug && getNextEvolutions(bundle, record.pokemonSlug).length > 0);
      const loc = bundle.locations[locationId];
      const wildCount = loc ? new Set(Object.values(loc.encounters).flatMap((arr) => arr.map((e) => e.pokemon_id))).size : 0;
      list.push({
        locationId,
        locationName,
        isStarter,
        hasBundleLocation,
        record,
        pokemon,
        canEvolve,
        speciesDisplay: pokemon?.display_name ?? record?.pokemonSlug ?? "",
        nickname: record?.nickname.trim() ?? "",
        wildCount,
      });
    };

    const hasBundleStarter = dexIndex.storyLocations.some(({ id, location }) => id === BUNDLE_STARTER_LOCATION_ID && location.is_encounter_area);
    if (!hasBundleStarter) {
      const id =
        !(STARTER_LOCATION_ID in run.encounters) && BUNDLE_STARTER_LOCATION_ID in run.encounters
          ? BUNDLE_STARTER_LOCATION_ID
          : STARTER_LOCATION_ID;
      includedIds.add(STARTER_LOCATION_ID);
      if (id === BUNDLE_STARTER_LOCATION_ID) includedIds.add(BUNDLE_STARTER_LOCATION_ID);
      push(id, "Starter", true, false, run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID]);
    }
    for (const { id, location } of dexIndex.storyLocations) {
      const isBundleStarter = id === BUNDLE_STARTER_LOCATION_ID;
      const effectiveId =
        isBundleStarter && !(BUNDLE_STARTER_LOCATION_ID in run.encounters) && STARTER_LOCATION_ID in run.encounters
          ? STARTER_LOCATION_ID
          : id;
      const isAdded = customIdSet.has(id);
      if ((!location.is_encounter_area && !isAdded && !(effectiveId in run.encounters)) || includedIds.has(effectiveId)) continue;
      includedIds.add(id);
      if (isBundleStarter) includedIds.add(STARTER_LOCATION_ID);
      push(effectiveId, location.name, isBundleStarter, true, run.encounters[effectiveId]);
    }
    for (const [id, record] of Object.entries(run.encounters)) {
      if (includedIds.has(id)) continue;
      const loc = bundle.locations[id];
      includedIds.add(id);
      push(id, loc?.name ?? id, isStarterLocationId(id), Boolean(loc), record);
    }
    return list;
  }, [bundle, dexIndex.storyLocations, run.customLocations, run.encounters]);

  const counts = useMemo(() => {
    let open = 0;
    let party = 0;
    let box = 0;
    let dead = 0;
    for (const r of rows) {
      if (!r.record) open += 1;
      else if (r.record.outcome === "caught" && r.record.status === "party") party += 1;
      else if (r.record.outcome === "caught" && r.record.status === "box") box += 1;
      else if (r.record.status === "dead" || r.record.outcome === "missed") dead += 1;
    }
    return { all: rows.length, open, party, box, dead };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "open" && r.record) return false;
      if (filter === "party" && !(r.record?.outcome === "caught" && r.record.status === "party")) return false;
      if (filter === "box" && !(r.record?.outcome === "caught" && r.record.status === "box")) return false;
      if (filter === "dead" && !(r.record?.status === "dead" || r.record?.outcome === "missed")) return false;
      if (!q) return true;
      return (
        r.locationName.toLowerCase().includes(q) ||
        r.speciesDisplay.toLowerCase().includes(q) ||
        r.nickname.toLowerCase().includes(q)
      );
    });
  }, [filter, rows, search]);

  const partyMons = useMemo(() => {
    const caught = rows.filter((r) => r.record?.outcome === "caught" && r.record.status === "party" && r.pokemon);
    return sortPartyByOrder(
      caught.map((r) => ({ locationId: r.locationId, pokemon: r.pokemon!, record: r.record!, locationName: r.locationName })),
      run.partyOrder,
    );
  }, [rows, run.partyOrder]);

  const levelCapInfo = useMemo(() => getActiveLevelCapInfo(bundle, dexIndex, run), [bundle, dexIndex, run]);
  const nextBoss = useMemo(() => getNextBoss(dexIndex, run.beatenTrainers, { bundle, run }), [bundle, dexIndex, run]);
  const activeCap = levelCapInfo?.cap ?? null;
  const firstOpenRow = useMemo(() => rows.find((r) => !r.record) ?? null, [rows]);

  const filterTabs: Array<{ id: EncounterFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "open", label: "Open", count: counts.open },
    { id: "party", label: "Party", count: counts.party },
    { id: "box", label: "Box", count: counts.box },
    { id: "dead", label: "Fallen", count: counts.dead },
  ];

  const renderRowActions = (r: RowItem, compactBtns = false) => {
    const rec = r.record;
    if (!rec) {
      return (
        <button
          type="button"
          onClick={() => onOpenEncounterModal(r.locationId)}
          className={`inline-flex cursor-pointer items-center gap-1 lab-btn-accent font-semibold ${compactBtns ? "px-2 py-1 text-[11px]" : "px-2.5 py-1 text-xs"} ${FOCUS_RING}`}
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>Log</span>
        </button>
      );
    }
    const isCaught = rec.outcome === "caught" && Boolean(rec.pokemonSlug);
    const isAlive = isCaught && rec.status !== "dead" && rec.status !== "released";
    return (
      <div className="flex shrink-0 items-center gap-1">
        {isAlive && onEditPokemonSet && (
          <button
            type="button"
            onClick={() => onEditPokemonSet(r.locationId)}
            title="Edit moves, ability & item"
            className={`inline-flex cursor-pointer items-center gap-1 lab-btn font-medium ${compactBtns ? "px-1.5 py-1 text-[11px]" : "px-2 py-1 text-xs"} ${FOCUS_RING}`}
          >
            <SlidersHorizontal className="h-3 w-3 lab-muted" aria-hidden="true" />
            <span className="hidden sm:inline">Set</span>
          </button>
        )}
        {isAlive && r.canEvolve && (
          <button
            type="button"
            onClick={() => onOpenEncounterModal(r.locationId)}
            title="Can evolve"
            className={`hidden sm:inline-flex cursor-pointer items-center gap-1 lab-btn font-medium ${compactBtns ? "px-1.5 py-1 text-[11px]" : "px-2 py-1 text-xs"} ${FOCUS_RING}`}
          >
            <Dna className="h-3 w-3 lab-accent-text" aria-hidden="true" />
          </button>
        )}
        {isAlive && (
          <button
            type="button"
            onClick={() => onSetPokemonStatus(r.locationId, "dead")}
            title="Mark as fainted"
            className={`hidden md:inline-flex cursor-pointer items-center justify-center lab-btn-danger ${compactBtns ? "h-6 w-6" : "h-7 w-7"} ${FOCUS_RING}`}
          >
            <Skull className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenEncounterModal(r.locationId)}
          title="Edit encounter"
          className={`inline-flex cursor-pointer items-center gap-1 lab-btn font-medium ${compactBtns ? "px-1.5 py-1 text-[11px]" : "px-2 py-1 text-xs"} ${FOCUS_RING}`}
        >
          <Pencil className="h-3 w-3 lab-muted" aria-hidden="true" />
          <span className="hidden lg:inline">Edit</span>
        </button>
      </div>
    );
  };

  /* --------------------------------------------------------------------------
     VARIANT B · Field Journal (Grouped / Rich 2-Line Entries)
     -------------------------------------------------------------------------- */
  if (variant === "B") {
    const groups: Array<{ key: string; title: string; items: RowItem[] }> =
      journalMode === "grouped" && filter === "all" && !search.trim()
        ? [
            { key: "party", title: "Active Party", items: filteredRows.filter((r) => getStatusMeta(r.record).group === "party") },
            { key: "open", title: "Open Routes Ahead", items: filteredRows.filter((r) => getStatusMeta(r.record).group === "open") },
            { key: "box", title: "PC Box Reserve", items: filteredRows.filter((r) => getStatusMeta(r.record).group === "box") },
            { key: "grave", title: "Fallen & Missed", items: filteredRows.filter((r) => getStatusMeta(r.record).group === "grave") },
          ].filter((g) => g.items.length > 0)
        : [{ key: "story", title: "Story Route Log", items: filteredRows }];

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        {/* Toolbar sitting on canvas */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 md:px-0">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <div className="relative min-w-[150px] flex-1 sm:max-w-[240px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search routes or Pokémon…"
                className="lab-input w-full py-1.5 pr-7 pl-8 text-xs md:text-[13px]"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} className="absolute top-1/2 right-2 -translate-y-1/2 lab-muted hover:lab-text">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="lab-seg-track inline-flex items-center gap-0.5 overflow-x-auto no-scrollbar">
              {filterTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id)}
                  className={`cursor-pointer px-2 py-1 text-[11px] font-semibold whitespace-nowrap tabular-nums transition ${
                    filter === t.id ? "lab-seg-active" : "lab-seg-idle"
                  }`}
                >
                  {t.label} <span className="opacity-75">{t.count}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="hidden items-center gap-1.5 sm:flex">
            <div className="lab-seg-track inline-flex items-center gap-0.5">
              {(["grouped", "story"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setJournalMode(m)}
                  className={`cursor-pointer px-2 py-1 text-[11px] font-semibold capitalize transition ${
                    journalMode === m ? "lab-seg-active" : "lab-seg-idle"
                  }`}
                >
                  {m === "grouped" ? "Grouped" : "Story Order"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Grouped Journal Sheets */}
        <div className="lab-scroll min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-0 pb-6 md:px-0">
          {groups.map((grp) => {
            const isCollapsed = Boolean(collapsedGroups[grp.key]);
            return (
              <section key={grp.key} className="lab-sheet lab-sheet-bleed-mobile overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCollapsedGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))}
                  className="flex w-full cursor-pointer items-center justify-between border-b lab-border bg-[var(--ce-surface-2)] px-3.5 py-2 text-left"
                >
                  <div className="flex items-center gap-2">
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5 lab-muted" /> : <ChevronDown className="h-3.5 w-3.5 lab-muted" />}
                    <span className="lab-eyebrow">{grp.title}</span>
                    <span className="lab-badge lab-status-open px-1.5 py-0.5 text-[10px] font-bold">{grp.items.length}</span>
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="divide-y divide-[var(--lab-divider)]">
                    {grp.items.map((r) => {
                      const sm = getStatusMeta(r.record);
                      const rec = r.record;
                      const natureName = rec?.nature ? (bundle.natures[rec.nature]?.name ?? titleCaseSlug(rec.nature)) : null;
                      const abilityName = rec?.ability ? (bundle.abilities[rec.ability]?.name ?? titleCaseSlug(rec.ability)) : null;
                      const itemName = rec?.heldItem ? (bundle.items[rec.heldItem]?.name ?? titleCaseSlug(rec.heldItem)) : null;

                      return (
                        <div
                          key={r.locationId}
                          className={`lab-ledger-row flex items-center gap-3 pr-3 pl-0 ${isCompact ? "py-2" : "py-2.5"}`}
                        >
                          <span aria-hidden="true" className="w-1 self-stretch shrink-0" style={{ backgroundColor: sm.barColor }} />

                          {/* Route + Encounter Two-Line Journal Lockup */}
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            {r.pokemon ? (
                              <PokemonBoxIcon pokemon={r.pokemon} className="shrink-0" />
                            ) : (
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-dashed lab-border text-[11px] font-bold lab-muted">
                                ?
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                {r.hasBundleLocation ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenTab("location", r.locationId, r.locationName)}
                                    className="cursor-pointer truncate text-[13px] font-bold lab-text hover:lab-accent-text"
                                  >
                                    {r.locationName}
                                  </button>
                                ) : (
                                  <span className="truncate text-[13px] font-bold lab-text">{r.locationName}</span>
                                )}
                                {rec?.outcome === "caught" && rec.pokemonSlug && (
                                  <>
                                    <span className="lab-muted">·</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenInRoster
                                          ? onOpenInRoster(r.locationId)
                                          : onOpenTab("pokemon", rec.pokemonSlug!, r.speciesDisplay)
                                      }
                                      className="cursor-pointer truncate text-[13px] font-bold lab-accent-text hover:underline"
                                    >
                                      {r.nickname || r.speciesDisplay}
                                    </button>
                                    {r.nickname && <span className="text-xs lab-muted">({r.speciesDisplay})</span>}
                                    {rec.level != null && (
                                      <span className="lab-badge lab-status-open px-1.5 py-0.2 text-[10px] font-bold">
                                        Lv.{rec.level}
                                      </span>
                                    )}
                                  </>
                                )}
                                <span className={`lab-badge px-1.5 py-0.2 text-[10px] font-bold ${sm.badgeClass}`}>{sm.label}</span>
                              </div>

                              {/* Line 2: Rich metadata */}
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] lab-muted">
                                {rec?.outcome === "caught" ? (
                                  <>
                                    {r.pokemon && (
                                      <span className="inline-flex items-center gap-1">
                                        {r.pokemon.types.map((t) => (
                                          <TypeBadge key={t} type={t} size="xs" />
                                        ))}
                                      </span>
                                    )}
                                    {natureName && <span>{natureName}</span>}
                                    {abilityName && <span>· {abilityName}</span>}
                                    {itemName && <span className="hidden sm:inline">· @ {itemName}</span>}
                                  </>
                                ) : rec ? (
                                  <span>{rec.outcome === "missed" ? `Encounter missed${r.speciesDisplay ? ` (${r.speciesDisplay})` : ""}` : "Route skipped"}</span>
                                ) : (
                                  <span>{r.wildCount > 0 ? `${r.wildCount} wild species available` : "Ready to log encounter"}</span>
                                )}
                              </div>
                            </div>
                          </div>

                          {renderRowActions(r, isCompact)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT C · Tactical Cockpit (Dense Ledger + Pinned Party-vs-Cap Side Rail)
     -------------------------------------------------------------------------- */
  if (variant === "C") {
    const upNext = levelCapInfo?.trainer ?? nextBoss?.trainer ?? null;
    const upNextId = levelCapInfo?.trainerId ?? nextBoss?.id ?? null;
    const upNextStyle = upNext ? getBossTypeStyle(upNext) : null;

    return (
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-3 xl:grid-cols-[minmax(0,1fr)_316px]">
        {/* Left: Ultra-Dense Single-Line Ledger */}
        <div className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="relative min-w-[140px] flex-1 sm:max-w-[220px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter routes…"
                  className="lab-input w-full py-1 pr-6 pl-8 text-xs"
                />
              </div>
              <div className="lab-seg-track inline-flex items-center gap-0.5 overflow-x-auto no-scrollbar">
                {filterTabs.slice(0, 4).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFilter(t.id)}
                    className={`cursor-pointer px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums ${
                      filter === t.id ? "lab-seg-active" : "lab-seg-idle"
                    }`}
                  >
                    {t.label} {t.count}
                  </button>
                ))}
              </div>
            </div>
            {firstOpenRow && (
              <button
                type="button"
                onClick={() => onOpenEncounterModal(firstOpenRow.locationId)}
                className="hidden sm:inline-flex cursor-pointer items-center gap-1 lab-btn-accent px-2.5 py-1 text-[11px] font-semibold"
              >
                <Plus className="h-3 w-3" />
                <span>Log {firstOpenRow.locationName}</span>
              </button>
            )}
          </div>

          {/* Mobile / Narrow (<xl) Compact Party-vs-Cap Strip */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b lab-border bg-[var(--ce-well)] px-3 py-1.5 xl:hidden">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {partyMons.map((m) => {
                const overCap = activeCap != null && m.record.level != null && m.record.level > activeCap;
                return (
                  <button
                    key={m.locationId}
                    type="button"
                    onClick={() => onOpenInRoster?.(m.locationId)}
                    className="lab-tile inline-flex shrink-0 cursor-pointer items-center gap-1 px-1.5 py-0.5 text-[11px]"
                  >
                    <PokemonBoxIcon pokemon={m.pokemon} className="-my-1 shrink-0" />
                    <span className={`font-bold tabular-nums ${overCap ? "text-rose-600" : "lab-text"}`}>
                      {m.record.level ?? "?"}
                    </span>
                  </button>
                );
              })}
            </div>
            {activeCap != null && (
              <span className="lab-badge lab-status-party shrink-0 px-1.5 py-0.5 text-[10px] font-bold">
                Cap {activeCap}
              </span>
            )}
          </div>

          <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="divide-y divide-[var(--lab-divider)]">
              {filteredRows.map((r) => {
                const sm = getStatusMeta(r.record);
                const rec = r.record;
                return (
                  <div
                    key={r.locationId}
                    className={`lab-ledger-row flex items-center gap-2.5 pr-3 pl-0 ${isCompact ? "py-1.5" : "py-2"}`}
                  >
                    <span aria-hidden="true" className="w-1 self-stretch shrink-0" style={{ backgroundColor: sm.barColor }} />
                    <div className="w-[34%] min-w-[115px] max-w-[200px] shrink-0 truncate pl-1">
                      {r.hasBundleLocation ? (
                        <button
                          type="button"
                          onClick={() => onOpenTab("location", r.locationId, r.locationName)}
                          className="cursor-pointer truncate text-left text-xs font-semibold lab-text hover:lab-accent-text"
                        >
                          {r.locationName}
                        </button>
                      ) : (
                        <span className="truncate text-xs font-semibold lab-text">{r.locationName}</span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      {r.pokemon && <PokemonBoxIcon pokemon={r.pokemon} className="-my-1 shrink-0" />}
                      {rec?.outcome === "caught" && rec.pokemonSlug ? (
                        <div className="flex min-w-0 items-baseline gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenTab("pokemon", rec.pokemonSlug!, r.speciesDisplay)}
                            className="cursor-pointer truncate text-xs font-bold lab-accent-text hover:underline"
                          >
                            {r.nickname || r.speciesDisplay}
                          </button>
                          {r.nickname && <span className="hidden truncate text-[11px] lab-muted sm:inline">{r.speciesDisplay}</span>}
                          {rec.level != null && (
                            <span className="text-[11px] font-semibold lab-muted tabular-nums">Lv.{rec.level}</span>
                          )}
                        </div>
                      ) : (
                        <span className="truncate text-xs lab-muted">
                          {rec ? (rec.outcome === "missed" ? "Missed" : "Skipped") : "—"}
                        </span>
                      )}
                    </div>

                    <span className={`lab-badge hidden sm:inline-flex px-1.5 py-0.5 text-[10px] font-bold ${sm.badgeClass}`}>
                      {sm.label}
                    </span>

                    {renderRowActions(r, true)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Pinned Run Cockpit Rail (Desktop xl) */}
        <aside className="hidden min-h-0 flex-col gap-3 overflow-y-auto xl:flex">
          {/* Active Party vs Cap */}
          <div className="lab-sheet p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="lab-eyebrow">Active Party ({partyMons.length}/6)</span>
              {activeCap != null && (
                <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold">Cap Lv.{activeCap}</span>
              )}
            </div>
            <div className="lab-well grid grid-cols-2 gap-1.5 p-1.5">
              {Array.from({ length: 6 }).map((_, idx) => {
                const m = partyMons[idx];
                if (!m) {
                  return (
                    <div key={`empty-${idx}`} className="flex h-[54px] items-center justify-center rounded-lg border border-dashed lab-border text-[10px] lab-muted">
                      Slot {idx + 1}
                    </div>
                  );
                }
                const overCap = activeCap != null && m.record.level != null && m.record.level > activeCap;
                return (
                  <button
                    key={m.locationId}
                    type="button"
                    onClick={() => onOpenInRoster?.(m.locationId)}
                    className="lab-tile flex cursor-pointer items-center gap-1.5 p-1.5 text-left"
                  >
                    <PokemonSprite meta={bundle.meta} pokemon={m.pokemon} size={32} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-[11px] font-bold lab-text">{m.record.nickname || m.pokemon.display_name}</div>
                      <div className={`text-[10px] font-semibold tabular-nums ${overCap ? "text-rose-600" : "lab-muted"}`}>
                        Lv.{m.record.level ?? "?"} {overCap ? "!" : ""}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Up Next Boss Cap Card */}
          {upNext && upNextId && (
            <div className="lab-sheet overflow-hidden">
              <div className="flex items-center gap-2.5 p-3">
                <span
                  aria-hidden="true"
                  className="h-12 w-1 shrink-0 rounded-sm"
                  style={{ backgroundColor: upNextStyle?.badgeBg ?? "var(--ce-accent)" }}
                />
                <TrainerSprite meta={bundle.meta} trainer={upNext} size={46} className="!rounded-lg shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="lab-eyebrow">Next Boss Cap</div>
                  <div className="truncate text-sm font-bold lab-text">{formatBossCardTitle(bundle, upNext)}</div>
                  <div className="mt-0.5 text-[11px] lab-muted">
                    {upNext.party.length} Pokémon · {activeCap ? `Cap Lv.${activeCap}` : "Boss Fight"}
                  </div>
                </div>
              </div>
              <div className="border-t lab-border bg-[var(--ce-surface-2)] px-3 py-2">
                <button
                  type="button"
                  onClick={() => onOpenTab("trainer", upNextId, formatTrainerDisplayName(upNext))}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 lab-btn py-1.5 text-xs font-semibold"
                >
                  <Swords className="h-3.5 w-3.5 lab-accent-text" />
                  <span>Inspect Boss Team</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT A · Archival Ledger Sheet (Classic Refined Split-Column Table)
     -------------------------------------------------------------------------- */
  return (
    <div className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Integrated Ledger Toolbar */}
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b lab-border bg-[var(--ce-surface-2)] ${
          isCompact ? "px-3 py-2 md:px-4" : "px-3 py-2.5 md:px-5"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-[320px]">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search routes, species, nicknames…"
              className="lab-input w-full py-1.5 pr-7 pl-8 text-xs md:text-[13px]"
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} className="absolute top-1/2 right-2 -translate-y-1/2 lab-muted hover:lab-text">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="lab-seg-track inline-flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {filterTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`cursor-pointer px-2.5 py-1 text-xs font-semibold whitespace-nowrap tabular-nums transition ${
                filter === t.id ? "lab-seg-active" : "lab-seg-idle"
              }`}
            >
              {t.label} <span className="opacity-70">{t.count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Column Header (Desktop) */}
      <div className="hidden shrink-0 grid-cols-[minmax(160px,0.9fr)_minmax(200px,1.25fr)_110px_auto] items-center gap-3 border-b lab-border bg-[var(--ce-surface)] px-5 py-2 md:grid">
        <span className="lab-eyebrow">Location</span>
        <span className="lab-eyebrow">Encounter</span>
        <span className="lab-eyebrow">Status</span>
        <span className="lab-eyebrow text-right">Actions</span>
      </div>

      {/* Scrollable Ledger Body */}
      <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 md:pb-1">
        {filteredRows.length === 0 ? (
          <div className="py-12 text-center text-sm lab-muted">No matching encounters.</div>
        ) : (
          <div className="divide-y divide-[var(--lab-divider)]">
            {filteredRows.map((r) => {
              const sm = getStatusMeta(r.record);
              const rec = r.record;
              return (
                <div
                  key={r.locationId}
                  className={`lab-ledger-row flex items-center gap-2.5 pr-3 pl-0 md:grid md:grid-cols-[minmax(160px,0.9fr)_minmax(200px,1.25fr)_110px_auto] md:gap-3 md:pr-5 ${
                    isCompact ? "py-2" : "py-2.5"
                  }`}
                >
                  {/* Location + Left Status Rail */}
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 md:flex-initial">
                    <span aria-hidden="true" className="w-1 self-stretch shrink-0 rounded-r-xs" style={{ backgroundColor: sm.barColor }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {r.hasBundleLocation ? (
                          <button
                            type="button"
                            onClick={() => onOpenTab("location", r.locationId, r.locationName)}
                            className={`cursor-pointer truncate text-left font-semibold lab-text hover:lab-accent-text ${isCompact ? "text-[13px]" : "text-sm"}`}
                          >
                            {r.locationName}
                          </button>
                        ) : (
                          <span className={`truncate font-semibold lab-text ${isCompact ? "text-[13px]" : "text-sm"}`}>
                            {r.locationName}
                          </span>
                        )}
                      </div>
                      {/* Mobile inline encounter subline */}
                      <div className="mt-0.5 flex items-center gap-1.5 md:hidden">
                        {r.pokemon && <PokemonBoxIcon pokemon={r.pokemon} className="-my-1 shrink-0" />}
                        {rec?.outcome === "caught" && rec.pokemonSlug ? (
                          <span className="truncate text-xs font-semibold lab-accent-text">
                            {r.nickname || r.speciesDisplay}
                            {rec.level != null ? ` · Lv.${rec.level}` : ""}
                          </span>
                        ) : (
                          <span className="text-xs lab-muted">{rec ? sm.label : "Open route"}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Desktop Encounter Cell */}
                  <div className="hidden min-w-0 items-center gap-2 md:flex">
                    {r.pokemon && <PokemonBoxIcon pokemon={r.pokemon} className="shrink-0" />}
                    {rec?.outcome === "caught" && rec.pokemonSlug ? (
                      <div className="min-w-0 flex-1 leading-tight">
                        <div className="flex items-baseline gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenTab("pokemon", rec.pokemonSlug!, r.speciesDisplay)}
                            className="cursor-pointer truncate text-[13px] font-bold lab-accent-text hover:underline"
                          >
                            {r.speciesDisplay}
                          </button>
                          {rec.level != null && (
                            <span className="text-[11px] font-semibold lab-muted tabular-nums">Lv.{rec.level}</span>
                          )}
                        </div>
                        {r.nickname && (
                          <button
                            type="button"
                            onClick={() => onOpenInRoster?.(r.locationId)}
                            className="block max-w-full cursor-pointer truncate text-left text-xs lab-muted hover:lab-text"
                          >
                            {r.nickname}
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs lab-muted">
                        {rec ? (rec.outcome === "missed" ? `Missed${r.speciesDisplay ? ` (${r.speciesDisplay})` : ""}` : "Skipped") : "Not logged yet"}
                      </span>
                    )}
                  </div>

                  {/* Status Badge */}
                  <div className="hidden md:block">
                    <span className={`lab-badge inline-flex items-center px-2 py-0.5 text-[11px] font-bold ${sm.badgeClass}`}>
                      {sm.label}
                    </span>
                  </div>

                  {/* Actions */}
                  <div className="flex shrink-0 justify-end">{renderRowActions(r, isCompact)}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
