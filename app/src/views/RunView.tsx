import { lazy, memo, Suspense, useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Dna, FileUp, Pencil, Plus, RefreshCw, Skull, SlidersHorizontal, Trophy, X } from "lucide-react";
import { BossesSection } from "../components/BossesSection";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { Card, FOCUS_RING, INPUT_CLASS, SearchFilterBar, SegmentedControl, StatusPill } from "../components/ui";
import {
  getDisplayedBossEntries, hasDefeatedChampion, type DerivedDexIndex,
} from "../data/dex";
import { getNextEvolutions } from "../data/evolutions";
import { normalizeSlug } from "../data/format";
import { useRunStore } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID, isStarterLocationId, KNOWN_RULES, STARTER_LOCATION_ID,
  type CustomLocation, type EncounterRecord, type PokemonStatus, type RunState, type TabKind,
} from "../types/run";

const PokemonSetModal = lazy(() => import("../components/PokemonSetModal").then((m) => ({ default: m.PokemonSetModal })));
const EvolutionModal = lazy(() => import("../components/RosterInspectorCard").then((m) => ({ default: m.EvolutionModal })));

export interface RunViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onAddCustomLocation: (location: CustomLocation) => void;
  onRemoveCustomLocation: (locationId: string) => void;
  onOpenHallOfFame?: () => void;
  onOpenHallOfFameModal?: () => void;
  onOpenSaveImport?: () => void;
  onQuickResyncSave?: () => void;
  linkedSaveFileName?: string | null;
}

interface EncounterRowItem {
  locationId: string; locationName: string; isStarter: boolean;
  hasBundleLocation: boolean; isCustomAdded: boolean; record: EncounterRecord | undefined;
}
interface EncounterRowView {
  row: EncounterRowItem; record: EncounterRecord | undefined; pokemon: PokemonEntry | undefined;
  canEvolve: boolean; speciesDisplay: string; trimmedNickname: string;
}
interface EncounterRowCallbacks {
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onRemoveCustomLocation: (locationId: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onOpenEvolveModal: (locationId: string) => void;
  onOpenSetModal: (locationId: string) => void;
}
const NO_CUSTOM_LOCATIONS: CustomLocation[] = [];
const ENCOUNTER_FILTER_OPTIONS = [
  { value: "story", label: "Story order", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "open", label: "Open only", activeClass: "bg-indigo-600 text-white shadow-xs" },
] as const;

function makeCustomLocationId(name: string, existingIds: ReadonlySet<string>): string {
  const base = normalizeSlug(name) || "location";
  let candidate = `custom:${base}`;
  for (let i = 2; existingIds.has(candidate); i += 1) candidate = `custom:${base}-${i}`;
  return candidate;
}

function LocationTitle({ row, onOpenTab, isMobile }: { row: EncounterRowItem; onOpenTab: (kind: TabKind, slug: string, label: string) => void; isMobile: boolean }): ReactElement {
  const badge = row.isCustomAdded && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">{row.isStarter || !row.hasBundleLocation ? "Custom" : "Added"}</span>;
  if (row.isStarter || !row.hasBundleLocation) {
    return <span className={`inline-flex min-w-0 items-center gap-1.5 text-slate-900 ${isMobile ? "text-sm font-semibold" : "font-medium"}`}><span className={isMobile ? "truncate" : undefined}>{row.locationName}</span>{badge}</span>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <button type="button" onClick={() => onOpenTab("location", row.locationId, row.locationName)} className={isMobile ? "truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2" : `font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING}`}>{row.locationName}</button>
      {badge}
    </span>
  );
}

function EncounterSpeciesDisplay({ record, pokemon, speciesDisplay, trimmedNickname, onOpenTab, isMobile }: {
  record: EncounterRecord; pokemon: PokemonEntry | undefined; speciesDisplay: string; trimmedNickname: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void; isMobile: boolean;
}): ReactElement {
  if (record.outcome !== "caught" || !record.pokemonSlug) {
    const label = record.outcome === "missed" ? "Missed" : "Skipped";
    return <span className={isMobile ? "text-xs text-slate-400" : "text-slate-400"}>{isMobile ? `${label} encounter` : label}{speciesDisplay ? ` (${speciesDisplay})` : ""}</span>;
  }
  return (
    <span className={isMobile ? "flex min-w-0 items-center gap-1.5 text-sm" : "inline-flex flex-wrap items-center gap-1.5"}>
      {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
      <span className={isMobile ? "flex min-w-0 flex-wrap items-baseline gap-x-1.5" : "contents"}>
        {trimmedNickname && <span className={`${isMobile ? "truncate " : ""}font-semibold text-slate-900`}>{trimmedNickname}</span>}
        <button type="button" onClick={() => onOpenTab("pokemon", record.pokemonSlug!, speciesDisplay)} className={isMobile ? `truncate text-indigo-700 underline decoration-indigo-300 underline-offset-2 ${trimmedNickname ? "text-xs font-normal" : "font-semibold"}` : `text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING} ${trimmedNickname ? "font-normal" : "font-semibold"}`}>{speciesDisplay}</button>
      </span>
    </span>
  );
}

function EncounterRowActions({ locationId, record, canEvolve, callbacks, isMobile }: {
  locationId: string; record: EncounterRecord; canEvolve: boolean; callbacks: EncounterRowCallbacks; isMobile: boolean;
}): ReactElement {
  const isCaught = record.outcome === "caught" && Boolean(record.pokemonSlug);
  const isAlive = isCaught && record.status !== "dead";
  const base = isMobile ? "inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition" : "inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium transition";
  const neutral = `${base} border-slate-200 bg-white ${isMobile ? "text-slate-700 active:bg-slate-100" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {isAlive && <button type="button" onClick={() => callbacks.onSetPokemonStatus(locationId, record.status === "party" ? "box" : "party")} className={neutral}>{record.status === "party" ? "Box" : "Party"}</button>}
      {isAlive && canEvolve && <button type="button" onClick={() => callbacks.onOpenEvolveModal(locationId)} title="Evolve Pokémon" className={`${base} border-indigo-200 bg-indigo-50 text-indigo-700 ${isMobile ? "active:bg-indigo-100" : "hover:bg-indigo-100"}`}><Dna className="h-3 w-3" aria-hidden="true" />Evolve</button>}
      {isCaught && <button type="button" onClick={() => callbacks.onOpenSetModal(locationId)} title="Edit moves, ability, nature, IVs & EVs" className={neutral}><SlidersHorizontal className="h-3 w-3" aria-hidden="true" />Edit Set</button>}
      {isAlive && (
        <button
          type="button"
          onClick={() => callbacks.onSetPokemonStatus(locationId, "dead")}
          title="Mark as dead"
          aria-label="Mark as dead"
          className={isMobile
            ? "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-rose-200 bg-rose-50/70 text-rose-700 transition active:bg-rose-100"
            : `${base} border-slate-200 bg-white text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700`}
        >
          <Skull className={isMobile ? "h-3.5 w-3.5" : "h-3 w-3"} aria-hidden="true" />
          {!isMobile && "Mark Dead"}
        </button>
      )}
      <button type="button" onClick={() => callbacks.onOpenEncounterModal(locationId)} className={neutral}><Pencil className="h-3 w-3" aria-hidden="true" />Edit</button>
    </div>
  );
}

function EncounterRow({ view, variant, isCompact, callbacks }: { view: EncounterRowView; variant: "mobile" | "desktop"; isCompact: boolean; callbacks: EncounterRowCallbacks }): ReactElement {
  const { row, record, pokemon, canEvolve, speciesDisplay, trimmedNickname } = view;
  const isMobile = variant === "mobile";
  const actions = record && <EncounterRowActions locationId={row.locationId} record={record} canEvolve={canEvolve} callbacks={callbacks} isMobile={isMobile} />;

  if (isMobile) {
    if (!record) {
      return (
        <div className="flex items-center justify-between gap-2.5 py-2.5">
          <div className="min-w-0 flex-1"><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile /></div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => callbacks.onOpenEncounterModal(row.locationId)} className="inline-flex min-h-[34px] cursor-pointer items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 active:scale-95">Log</button>
            {row.isCustomAdded && <button type="button" onClick={() => callbacks.onRemoveCustomLocation(row.locationId)} aria-label={`Remove ${row.locationName}`} className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
          </div>
        </div>
      );
    }
    const lv = record.level !== null ? ` · Lv.${record.level}` : "";
    const [tone, cls, text] = record.outcome !== "caught"
      ? (["neutral", "font-medium", record.outcome === "missed" ? "Missed" : "Skipped"] as const)
      : record.status === "dead" ? (["rose", "", `Dead${lv}`] as const)
        : record.status === "party" ? (["indigo", "", `Party${lv}`] as const)
          : (["slate", "font-medium", `Box${lv}`] as const);
    return (
      <div className="space-y-2 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1"><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile /></div>
          <StatusPill tone={tone} size="xs" className={`shrink-0 ${cls}`}>{text}</StatusPill>
        </div>
        <div className="flex flex-col gap-2">
          <EncounterSpeciesDisplay record={record} pokemon={pokemon} speciesDisplay={speciesDisplay} trimmedNickname={trimmedNickname} onOpenTab={callbacks.onOpenTab} isMobile />
          {actions}
        </div>
        {record.outcome === "caught" && record.status === "dead" && record.deathNote.trim() && <p className="text-xs text-rose-700/90">{record.deathNote.trim()}</p>}
      </div>
    );
  }

  const py = isCompact ? "py-2" : "py-3";
  return (
    <tr className="align-middle">
      <td className={`${py} pr-4 whitespace-nowrap`}><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile={false} /></td>
      <td className={`${py} pr-4`}>{!record ? <span className="font-semibold text-slate-900">Open</span> : <EncounterSpeciesDisplay record={record} pokemon={pokemon} speciesDisplay={speciesDisplay} trimmedNickname={trimmedNickname} onOpenTab={callbacks.onOpenTab} isMobile={false} />}</td>
      <td className={py}>
        {!record ? (
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => callbacks.onOpenEncounterModal(row.locationId)} className={`inline-flex cursor-pointer items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`}>Log encounter</button>
            {row.isCustomAdded && <button type="button" onClick={() => callbacks.onRemoveCustomLocation(row.locationId)} title={`Remove ${row.locationName} from encounters table`} aria-label={`Remove ${row.locationName}`} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"><X className="h-3 w-3" aria-hidden="true" />Remove</button>}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {record.outcome !== "caught" ? <span className="text-slate-400">{record.outcome === "missed" ? "Missed encounter" : "Skipped encounter"}</span>
              : record.status === "dead" ? <span className="font-medium text-red-700">Dead{record.level !== null ? ` at Lv. ${record.level}` : ""}{record.deathNote.trim() ? `, ${record.deathNote.trim()}` : ""}</span>
                : <span className="text-slate-700">{record.status === "party" ? "In party" : "In box"}{record.level !== null ? `, Lv. ${record.level}` : ""}</span>}
            {actions}
          </div>
        )}
      </td>
    </tr>
  );
}

function AddLocationPanel({
  bundle, encounterRows, customLocations, onAddCustomLocation, onOpenEncounterModal, onClose,
}: {
  bundle: GameBundle; encounterRows: EncounterRowItem[]; customLocations: CustomLocation[];
  onAddCustomLocation: (location: CustomLocation) => void; onOpenEncounterModal: (locationId: string) => void; onClose: () => void;
}): ReactElement {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<CustomLocation | null>(null);

  const availableNamedLocations = useMemo(() => {
    const shownIds = new Set(encounterRows.map((row) => row.locationId));
    return Object.entries(bundle.locations)
      .filter(([id, loc]) => !loc.is_encounter_area && !shownIds.has(id))
      .map(([id, loc]) => ({ id, name: loc.name, storyOrder: loc.story_order }))
      .sort((a, b) => (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) || a.name.localeCompare(b.name));
  }, [bundle.locations, encounterRows]);

  const finishAdd = (added: CustomLocation, openAfter: boolean): void => {
    onAddCustomLocation(added);
    setInput("");
    setError(null);
    if (openAfter) { onClose(); onOpenEncounterModal(added.id); }
    else setLastAdded(added);
  };

  const submit = (openAfter: boolean): void => {
    const trimmed = input.trim();
    if (!trimmed) { setError("Enter a location name."); return; }
    const norm = trimmed.toLowerCase();
    const match = availableNamedLocations.find((loc) => loc.name.toLowerCase() === norm);
    if (match) { finishAdd({ id: match.id, name: match.name }, openAfter); return; }
    const dup = encounterRows.find((row) => row.locationName.toLowerCase() === norm);
    if (dup) { setError(`"${dup.locationName}" is already in the table. Use a distinct name like "${dup.locationName} (Egg)" for a separate encounter.`); return; }
    const existingIds = new Set([...Object.keys(bundle.locations), ...encounterRows.map((r) => r.locationId), ...customLocations.map((l) => l.id)]);
    finishAdd({ id: makeCustomLocationId(trimmed, existingIds), name: trimmed }, openAfter);
  };

  const visibleLastAdded = lastAdded && encounterRows.some((r) => r.locationId === lastAdded.id) ? lastAdded : null;

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-slate-900">Add encounter location</h3>
          <p className="mt-0.5 text-xs text-slate-500">Add a town or custom named area for unique encounters such as egg hatches or gifts.</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600" aria-label="Close add location panel"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
      </div>
      {availableNamedLocations.length > 0 && (
        <div className="mt-3">
          <span className="block text-[11px] font-medium text-slate-600">Named towns &amp; cities in {bundle.meta.name}</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {availableNamedLocations.map((loc) => (
              <button key={loc.id} type="button" onClick={() => { const added = { id: loc.id, name: loc.name }; onAddCustomLocation(added); setError(null); setLastAdded(added); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800">
                <Plus className="h-3 w-3 text-indigo-600" aria-hidden="true" />{loc.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); submit(false); }} className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <label htmlFor="custom-location-name" className="sr-only">Custom location name</label>
        <input id="custom-location-name" type="text" value={input} onChange={(e) => { setInput(e.target.value); if (error) setError(null); }} placeholder="Or enter any location (e.g. Jubilife City, Solaceon Town, Hearthome City (Egg))..." className={`${INPUT_CLASS} sm:min-w-[220px] sm:flex-1 sm:py-1.5 sm:text-xs`} />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button type="submit" className="min-h-[38px] cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:min-h-0">Add</button>
          <button type="button" onClick={() => submit(true)} className="min-h-[38px] cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 sm:min-h-0">Add &amp; log</button>
        </div>
      </form>
      {error && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}
      {visibleLastAdded && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-900">
          <span>Added <span className="font-semibold">{visibleLastAdded.name}</span> to your encounters table.</span>
          <button type="button" onClick={() => { onClose(); onOpenEncounterModal(visibleLastAdded.id); }} className="font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900">Log encounter now</button>
        </div>
      )}
    </div>
  );
}

/** Primary run overview tab: summary header, rules badges, boss progression grid, and encounter log. */
function RunViewImpl({
  bundle, dexIndex, run, onOpenTab, onOpenEncounterModal, onSetPokemonStatus, onToggleTrainerBeaten,
  onAddCustomLocation, onRemoveCustomLocation, onOpenHallOfFame, onOpenHallOfFameModal,
  onOpenSaveImport, onQuickResyncSave, linkedSaveFileName,
}: RunViewProps): ReactElement {
  const { evolveEncounter, upsertEncounter } = useRunStore();
  const { isCompact, settings, setShowLeagueBosses, setShowStoryBattles } = useSettingsStore();
  const showAllBosses = settings.showLeagueBosses;
  const showStoryBattles = settings.showStoryBattles;
  const showBossesInline = settings.unifiedRunTab;
  const isParallel = showBossesInline && settings.runLayout === "parallel";

  const [encounterFilter, setEncounterFilter] = useState<"story" | "open">("story");
  const [locationSearch, setLocationSearch] = useState("");
  const [isAddingLocation, setIsAddingLocation] = useState(false);
  const [evolveLocationId, setEvolveLocationId] = useState<string | null>(null);
  const [setModalLocationId, setSetModalLocationId] = useState<string | null>(null);

  useEffect(() => {
    setIsAddingLocation(false);
    setEvolveLocationId(null);
    setSetModalLocationId(null);
  }, [run.id]);

  const customLocations = run.customLocations ?? NO_CUSTOM_LOCATIONS;
  const encounterRows = useMemo<EncounterRowItem[]>(() => {
    const customIdSet = new Set(customLocations.map((loc) => loc.id));
    const includedIds = new Set<string>();
    const hasBundleStarter = dexIndex.storyLocations.some(({ id, location }) => id === BUNDLE_STARTER_LOCATION_ID && location.is_encounter_area);
    const rows: EncounterRowItem[] = [];
    const push = (locationId: string, locationName: string, isStarter: boolean, hasBundleLocation: boolean, isCustomAdded: boolean, record: EncounterRecord | undefined) => {
      rows.push({ locationId, locationName, isStarter, hasBundleLocation, isCustomAdded, record });
    };

    if (!hasBundleStarter) {
      const id = !(STARTER_LOCATION_ID in run.encounters) && BUNDLE_STARTER_LOCATION_ID in run.encounters ? BUNDLE_STARTER_LOCATION_ID : STARTER_LOCATION_ID;
      includedIds.add(STARTER_LOCATION_ID);
      if (id === BUNDLE_STARTER_LOCATION_ID) includedIds.add(BUNDLE_STARTER_LOCATION_ID);
      push(id, "Starter", true, false, false, run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID]);
    }
    for (const { id, location } of dexIndex.storyLocations) {
      const isBundleStarter = id === BUNDLE_STARTER_LOCATION_ID;
      const effectiveId = isBundleStarter && !(BUNDLE_STARTER_LOCATION_ID in run.encounters) && STARTER_LOCATION_ID in run.encounters ? STARTER_LOCATION_ID : id;
      const isAdded = customIdSet.has(id);
      if ((!location.is_encounter_area && !isAdded && !(effectiveId in run.encounters)) || includedIds.has(effectiveId)) continue;
      includedIds.add(id);
      if (isBundleStarter) includedIds.add(STARTER_LOCATION_ID);
      push(effectiveId, location.name, isBundleStarter, true, !location.is_encounter_area && isAdded, run.encounters[effectiveId]);
    }
    for (const customLoc of customLocations) {
      if (includedIds.has(customLoc.id)) continue;
      const bundleLoc = bundle.locations[customLoc.id];
      includedIds.add(customLoc.id);
      push(customLoc.id, bundleLoc?.name ?? customLoc.name, false, Boolean(bundleLoc), true, run.encounters[customLoc.id]);
    }
    for (const [id, record] of Object.entries(run.encounters)) {
      if (includedIds.has(id)) continue;
      const bundleLoc = bundle.locations[id];
      includedIds.add(id);
      push(id, bundleLoc?.name ?? id, isStarterLocationId(id), Boolean(bundleLoc), false, record);
    }
    return rows;
  }, [bundle.locations, customLocations, dexIndex.storyLocations, run.encounters]);

  const { aliveCount, deadCount, openCount } = useMemo(() => {
    let alive = 0; let dead = 0;
    for (const r of Object.values(run.encounters)) { if (r.outcome === "caught") { if (r.status === "dead") dead += 1; else alive += 1; } }
    return { aliveCount: alive, deadCount: dead, openCount: encounterRows.reduce((n, row) => n + (row.record ? 0 : 1), 0) };
  }, [encounterRows, run.encounters]);

  const displayedRowViews = useMemo<EncounterRowView[]>(() => {
    const query = locationSearch.trim().toLowerCase();
    return encounterRows
      .filter((row) => {
        if (encounterFilter === "open" && row.record) return false;
        if (!query || row.locationName.toLowerCase().includes(query)) return true;
        const r = row.record;
        if (!r) return false;
        if (r.nickname.trim().toLowerCase().includes(query)) return true;
        return r.pokemonSlug ? (bundle.pokemon[r.pokemonSlug]?.display_name ?? r.pokemonSlug).toLowerCase().includes(query) : false;
      })
      .map((row) => {
        const record = row.record;
        const pokemon = record?.pokemonSlug != null ? bundle.pokemon[record.pokemonSlug] : undefined;
        const canEvolve = record?.outcome === "caught" && record.status !== "dead" && record.pokemonSlug != null && getNextEvolutions(bundle, record.pokemonSlug).length > 0;
        return { row, record, pokemon, canEvolve, speciesDisplay: pokemon?.display_name ?? record?.pokemonSlug ?? "", trimmedNickname: record?.nickname.trim() ?? "" };
      });
  }, [bundle.pokemon, encounterFilter, encounterRows, locationSearch]);

  const displayedBosses = useMemo(() => getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: showAllBosses, showStoryBattles }), [bundle, dexIndex, run, showAllBosses, showStoryBattles]);
  const evolveTarget = useMemo(() => {
    if (!evolveLocationId) return null;
    const record = run.encounters[evolveLocationId];
    const sourcePokemon = record?.outcome === "caught" && record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
    const options = record?.pokemonSlug ? getNextEvolutions(bundle, record.pokemonSlug) : [];
    return record && sourcePokemon && options.length > 0
      ? { locationId: evolveLocationId, sourcePokemon, sourceName: record.nickname.trim() || sourcePokemon.display_name, options }
      : null;
  }, [bundle, evolveLocationId, run.encounters]);

  const rowCallbacks: EncounterRowCallbacks = {
    onOpenTab, onOpenEncounterModal, onRemoveCustomLocation, onSetPokemonStatus,
    onOpenEvolveModal: setEvolveLocationId, onOpenSetModal: setSetModalLocationId,
  };
  const emptyMessage = locationSearch.trim() ? `No encounters matching "${locationSearch.trim()}".` : "All story encounters have been logged.";
  const hofAction = run.hallOfFame && onOpenHallOfFame
    ? { label: "Open Hall of Fame", onClick: onOpenHallOfFame }
    : onOpenHallOfFameModal ? { label: "Record Hall of Fame", onClick: onOpenHallOfFameModal } : null;

  return (
    <div className={isCompact ? "space-y-3" : "space-y-6"}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className={isCompact ? "space-y-0.5" : "space-y-1"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl" : "text-2xl sm:text-3xl"}`}>{run.name}</h1>
          <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>{aliveCount} alive, {deadCount} dead, {openCount} encounters open</p>
        </div>
        <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end">
          {linkedSaveFileName && onQuickResyncSave && (
            <button type="button" onClick={onQuickResyncSave} title={`Re-read ${linkedSaveFileName} and review changes`} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ce-accent)] bg-[var(--ce-accent)] font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] ${isCompact ? "px-2.5 py-0.5 text-[11px]" : "px-3 py-1 text-xs"} ${FOCUS_RING}`}>
              <RefreshCw className="h-3 w-3" aria-hidden="true" /><span>Re-sync</span>
            </button>
          )}
          {onOpenSaveImport && (
            <button type="button" onClick={onOpenSaveImport} title="Import or sync a Gen 1–9 save file (.sav, .dsv, .srm, main, SaveData.bin)" className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50/80 font-semibold text-indigo-700 transition hover:bg-indigo-100 ${isCompact ? "px-2.5 py-0.5 text-[11px]" : "px-3 py-1 text-xs"} ${FOCUS_RING}`}>
              <FileUp className="h-3 w-3" aria-hidden="true" /><span>Sync Save</span>
            </button>
          )}
          {run.rules.map((ruleId) => (
            <StatusPill key={ruleId} tone="slate" size={isCompact ? "xs" : "sm"} title={KNOWN_RULES[ruleId]?.description} className={`bg-white font-medium ${isCompact ? "px-2 text-[11px]" : "py-1"}`}>
              {KNOWN_RULES[ruleId]?.label ?? ruleId}
            </StatusPill>
          ))}
        </div>
      </header>

      {hasDefeatedChampion(bundle, dexIndex, run) && (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-200/90 bg-gradient-to-r from-amber-50 via-indigo-50/35 to-emerald-50/35 px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-300/80 bg-amber-100 text-amber-600"><Trophy className="h-4 w-4" aria-hidden="true" /></div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-slate-900">{run.hallOfFame ? "Champion Run Cleared — Hall of Fame Ready" : "Champion Defeated!"}</div>
              <p className="truncate text-[11px] text-slate-600">
                {run.hallOfFame ? `${run.hallOfFame.team.length} Hall of Fame Pokémon recorded · Export your winning run for stats anytime.` : "Record your Final Gauntlet team and export your winning run."}
              </p>
            </div>
          </div>
          {hofAction && (
            <button type="button" onClick={hofAction.onClick} className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}>
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" /><span>{hofAction.label}</span>
            </button>
          )}
        </section>
      )}

      <div className={isParallel && displayedBosses.length > 0 ? `grid grid-cols-1 md:grid-cols-[minmax(0,1.45fr)_minmax(240px,0.85fr)] lg:grid-cols-[minmax(0,1.4fr)_minmax(255px,0.85fr)] xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,0.9fr)] md:items-start ${isCompact ? "gap-3" : "gap-4 xl:gap-5"}` : isCompact ? "space-y-3" : "space-y-6"}>
        {showBossesInline && (
          <BossesSection
            bundle={bundle} dexIndex={dexIndex} run={run} displayedBosses={displayedBosses}
            showAllBosses={showAllBosses} showStoryBattles={showStoryBattles} isCompact={isCompact} isParallel={isParallel}
            onToggleLeague={setShowLeagueBosses} onToggleStory={setShowStoryBattles} onOpenTab={onOpenTab} onToggleTrainerBeaten={onToggleTrainerBeaten}
          />
        )}

        <Card compact={isCompact} className={isParallel ? "min-w-0 md:order-1 md:p-4" : ""}>
          <div className={`flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 ${isCompact ? "mb-2.5" : "mb-4"}`}>
            <h2 className={`font-bold text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>Encounters</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <SearchFilterBar
                value={locationSearch} onChange={setLocationSearch} placeholder="Search locations..."
                ariaLabel="Search locations" clearLabel="Clear location search" className="w-full sm:w-auto"
                inputClassName={`transition ${isParallel ? "sm:w-36 xl:w-44 xl:focus:w-52" : "sm:w-44 sm:focus:w-56"}`}
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button" onClick={() => setIsAddingLocation((p) => !p)}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition sm:min-h-0 ${FOCUS_RING} ${
                    isAddingLocation ? "border-indigo-200 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />Add location
                </button>
                <SegmentedControl ariaLabel="Encounter filter" value={encounterFilter} onChange={setEncounterFilter} options={ENCOUNTER_FILTER_OPTIONS} />
              </div>
            </div>
          </div>

          {isAddingLocation && (
            <AddLocationPanel
              key={run.id} bundle={bundle} encounterRows={encounterRows} customLocations={customLocations}
              onAddCustomLocation={onAddCustomLocation} onOpenEncounterModal={onOpenEncounterModal} onClose={() => setIsAddingLocation(false)}
            />
          )}

          <div className="divide-y divide-slate-100 sm:hidden">
            {displayedRowViews.length === 0 ? <div className="py-8 text-center text-sm text-slate-500">{emptyMessage}</div>
              : displayedRowViews.map((v) => <EncounterRow key={`mobile-${v.row.locationId}`} view={v} variant="mobile" isCompact={isCompact} callbacks={rowCallbacks} />)}
          </div>

          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Location</th>
                  <th className="py-2.5 pr-4 font-medium">Encounter</th>
                  <th className="py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedRowViews.length === 0 ? (
                  <tr><td colSpan={3} className="py-8 text-center text-sm text-slate-500">{emptyMessage}</td></tr>
                ) : displayedRowViews.map((v) => (
                  <EncounterRow key={v.row.locationId} view={v} variant="desktop" isCompact={isCompact} callbacks={rowCallbacks} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {(evolveTarget || (setModalLocationId && run.encounters[setModalLocationId])) && (
        <Suspense fallback={null}>
          {evolveTarget && (
            <EvolutionModal
              bundle={bundle} sourcePokemon={evolveTarget.sourcePokemon} sourceName={evolveTarget.sourceName} options={evolveTarget.options}
              onSelect={(targetSlug) => { evolveEncounter(evolveTarget.locationId, targetSlug, bundle.pokemon[targetSlug]?.abilities); setEvolveLocationId(null); }}
              onClose={() => setEvolveLocationId(null)}
            />
          )}
          {setModalLocationId && run.encounters[setModalLocationId] && (
            <PokemonSetModal
              key={setModalLocationId} bundle={bundle} record={run.encounters[setModalLocationId]}
              onEvolve={(locId, targetSlug) => evolveEncounter(locId, targetSlug, bundle.pokemon[targetSlug]?.abilities)}
              onSave={(updated) => { upsertEncounter(updated); setSetModalLocationId(null); }}
              onClose={() => setSetModalLocationId(null)}
            />
          )}
        </Suspense>
      )}
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const RunView = memo(RunViewImpl);
