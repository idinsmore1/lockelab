import { Fragment, memo, useEffect, useMemo, useState, type ReactElement } from "react";
import { Calculator, CheckCheck, Pencil, RotateCcw, Sparkles } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { TrainerOverworldIcon } from "../components/TrainerSprite";
import { Card, FOCUS_RING, NotFoundCard } from "../components/ui";
import {
  filterTrainersForStarter, formatTrainerDisplayName,
  getLocationEncounterAreas, getRunStarterRootSlug, getTrainerStarterVariant, type DerivedDexIndex,
} from "../data/dex";
import {
  buildAggregatedWildRows, buildPivotedEncounterSections, formatLvRange,
  type PivotedMethodSection, type PivotedSpeciesRow,
} from "../data/encounters";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle, NearbyLocation, PokemonEntry, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState, TabKind } from "../types/run";

export interface LocationViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  locationId: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForRoute?: (locationName: string, trainerIds: string[], startTrainerId?: string) => void;
}

type TimeRate = PivotedSpeciesRow["morning"];
type OpenTabFn = LocationViewProps["onOpenTab"];

const TIME_SLOTS = [
  { key: "morning", shortLabel: "Morn", fullLabel: "Morning" },
  { key: "day", shortLabel: "Day", fullLabel: "Day" },
  { key: "night", shortLabel: "Night", fullLabel: "Night" },
] as const;

const LINK_CLS = `cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 ${FOCUS_RING}`;
const fmtRate = (rate: number): string => `${Math.round(rate * 10) / 10}%`;
const nearbySep = (i: number, n: number): string => (i >= n - 1 ? "" : n === 2 ? " and " : i === n - 2 ? ", and " : ", ");

function EncounterStatusCard({ locationId, isEncounterArea, encounterRecord, caughtPokemon, onOpenEncounterModal }: {
  locationId: string; isEncounterArea: boolean; encounterRecord: EncounterRecord | undefined;
  caughtPokemon: PokemonEntry | undefined; onOpenEncounterModal: (locationId: string) => void;
}): ReactElement {
  const isCaught = Boolean(encounterRecord?.outcome === "caught" && encounterRecord.pokemonSlug);
  const isDead = encounterRecord?.status === "dead";
  const isReleased = encounterRecord?.status === "released";
  const species = encounterRecord?.pokemonSlug ? (caughtPokemon?.display_name ?? encounterRecord.pokemonSlug) : "";
  const title = encounterRecord?.nickname.trim() ? `${encounterRecord.nickname.trim()} the ${species}` : species;
  const lv = encounterRecord?.level !== null && encounterRecord ? `, Lv. ${encounterRecord.level}` : "";
  const sub = isDead
    ? `${encounterRecord?.level !== null ? `Caught/lost at Lv. ${encounterRecord?.level}` : "Lost"}${encounterRecord?.deathNote.trim() ? ` — ${encounterRecord.deathNote.trim()}` : ""}`
    : isReleased
      ? `Released${lv}${encounterRecord?.deathNote.trim() ? ` — ${encounterRecord.deathNote.trim()}` : ""}`
      : `${encounterRecord?.status === "party" ? "In party" : "In box"}${lv}`;

  return (
    <div className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs sm:w-auto sm:min-w-[260px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-slate-500">Your encounter here</div>
          {!encounterRecord ? (
            <div className="mt-1 text-sm font-semibold text-slate-900">{isEncounterArea ? "Encounter open" : "Not logged"}</div>
          ) : isCaught ? (
            <>
              <div className={`mt-1 text-base font-bold ${isDead ? "text-red-700" : "text-slate-900"}`}>{title}{isDead ? ", dead" : ""}</div>
              <div className="mt-0.5 text-xs text-slate-500">{sub}</div>
            </>
          ) : (
            <div className="mt-1 text-sm font-semibold text-slate-600">
              {encounterRecord.outcome === "missed" ? "Encounter missed" : "Encounter skipped"}{species ? ` (${species})` : ""}
            </div>
          )}
        </div>
        <button
          type="button" onClick={() => onOpenEncounterModal(locationId)}
          className={!encounterRecord
            ? `shrink-0 cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`
            : "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"}
        >
          {encounterRecord && <Pencil className="h-3 w-3" aria-hidden="true" />}
          {encounterRecord ? "Edit" : "Log encounter"}
        </button>
      </div>
    </div>
  );
}

const NoteBadges = ({ notes }: { notes: string[] }): ReactElement => (
  <div className="flex flex-wrap items-center gap-1">
    {notes.map((n, i) => <span key={i} className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">{n}</span>)}
  </div>
);

const DesktopTimeCell = ({ timeRate }: { timeRate: TimeRate }): ReactElement =>
  !timeRate ? <span className="text-slate-300">—</span>
    : timeRate.boosted
      ? <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 tabular-nums">{fmtRate(timeRate.rate)}</span>
      : <span className="text-slate-700 tabular-nums">{fmtRate(timeRate.rate)}</span>;

function TrainerTeamLinks({ party, bundle, onOpenTab }: { party: TrainerEntry["party"]; bundle: GameBundle; onOpenTab: OpenTabFn }): ReactElement {
  if (party.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <span>
      {party.map((mon, idx) => {
        const p = bundle.pokemon[mon.pokemon_id];
        const name = p?.display_name ?? mon.pokemon_id;
        return (
          <Fragment key={`${mon.pokemon_id}-${idx}`}>
            {idx > 0 && ", "}
            {p ? <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, name)} className={LINK_CLS}>{name}</button> : <span>{name}</span>}{" "}
            <span className="tabular-nums text-slate-500">Lv. {mon.level}</span>
          </Fragment>
        );
      })}
    </span>
  );
}

function WildSectionCard({ section, bundle, locationId, dupesClauseActive, isCompact, isDesktop, describeDupe, onOpenTab }: {
  section: PivotedMethodSection; bundle: GameBundle; locationId: string; dupesClauseActive: boolean; isCompact: boolean; isDesktop: boolean;
  describeDupe: (id: string) => { dupe: EncounterRecord | null; dupeLabel: string | undefined };
  onOpenTab: OpenTabFn;
}): ReactElement {
  const rows = section.rows.map((row) => ({ row, pokemon: bundle.pokemon[row.pokemonId], ...describeDupe(row.pokemonId) }));
  const pad = isCompact ? "py-2" : "py-3";
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${section.locationInfo.badgeClass}`}>{section.title}</span>
        <span className="text-xs font-medium text-slate-500">{section.rows.length} species</span>
      </div>
      {!isDesktop ? (
        <div className="divide-y divide-slate-100">
          {rows.map(({ row, pokemon, dupe, dupeLabel }) => (
            <div key={`m-${row.key}`} className="space-y-2 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
                  <button type="button" onClick={() => onOpenTab("pokemon", row.pokemonId, row.displayName)} className="cursor-pointer truncate text-left text-sm font-semibold text-indigo-700">{row.displayName}</button>
                  <span className="shrink-0 text-xs font-medium text-slate-500 tabular-nums">{formatLvRange(row.minLevel, row.maxLevel)}</span>
                </div>
                {dupesClauseActive ? (
                  dupe ? <span className="max-w-[44%] shrink-0 truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">Dupe ({dupeLabel || "caught"})</span>
                    : <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">New</span>
                ) : !section.hasTimeSplit ? <span className="shrink-0 text-xs font-semibold text-slate-700 tabular-nums">{fmtRate(row.baseRate)}</span> : null}
              </div>
              {section.hasTimeSplit ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {TIME_SLOTS.map(({ key, shortLabel }) => {
                    const tr = row[key];
                    return (
                      <div key={key} className="flex flex-col items-center rounded-md border border-slate-100 bg-slate-50/70 px-2 py-1">
                        <span className="text-[10px] font-medium text-slate-400">{shortLabel}</span>
                        {tr ? <span className={`text-xs font-semibold tabular-nums ${tr.boosted ? "text-indigo-700" : "text-slate-700"}`}>{fmtRate(tr.rate)}</span>
                          : <span className="text-xs text-slate-300">—</span>}
                      </div>
                    );
                  })}
                </div>
              ) : dupesClauseActive ? (
                <div className="text-xs text-slate-600 tabular-nums">Encounter rate: <span className="font-semibold text-slate-800">{fmtRate(row.baseRate)}</span></div>
              ) : null}
              {row.notes.length > 0 && <NoteBadges notes={row.notes} />}
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4 pl-4 font-medium">Pokémon</th>
                <th className="py-2.5 pr-4 font-medium whitespace-nowrap">Lv.</th>
                {section.hasTimeSplit ? TIME_SLOTS.map(({ key, fullLabel }) => <th key={key} className="py-2.5 pr-4 text-center font-medium">{fullLabel}</th>)
                  : <th className="py-2.5 pr-4 text-center font-medium">Rate</th>}
                <th className="py-2.5 pr-4 font-medium">Notes</th>
                {dupesClauseActive && <th className="py-2.5 pr-4 font-medium">Dupes clause</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ row, pokemon, dupe, dupeLabel }) => (
                <tr key={row.key} className="align-middle transition hover:bg-slate-50/70">
                  <td className={`${pad} pr-4 pl-4 whitespace-nowrap`}>
                    <div className="inline-flex min-w-0 items-center gap-1.5">
                      {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
                      <button type="button" onClick={() => onOpenTab("pokemon", row.pokemonId, row.displayName)} className={LINK_CLS}>{row.displayName}</button>
                    </div>
                  </td>
                  <td className={`${pad} pr-4 whitespace-nowrap text-slate-700 tabular-nums`}>{formatLvRange(row.minLevel, row.maxLevel)}</td>
                  {section.hasTimeSplit
                    ? TIME_SLOTS.map(({ key }) => <td key={key} className={`${pad} pr-4 text-center whitespace-nowrap`}><DesktopTimeCell timeRate={row[key]} /></td>)
                    : <td className={`${pad} pr-4 text-center whitespace-nowrap text-slate-700 tabular-nums`}>{fmtRate(row.baseRate)}</td>}
                  <td className={`${pad} pr-4`}>{row.notes.length === 0 ? <span className="text-slate-300">—</span> : <NoteBadges notes={row.notes} />}</td>
                  {dupesClauseActive && (
                    <td className={`${pad} pr-4 whitespace-nowrap`}>
                      {dupe ? <span className="text-slate-500">{dupe.locationId === locationId ? `Dupe, caught here as ${dupeLabel || "already caught"}` : `Dupe, you have ${dupeLabel || "already caught"}`}</span>
                        : <span className="font-semibold text-slate-900">New species</span>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Location detail tab: connected routes, encounter status, wild Pokémon table, and trainers. */
function LocationViewImpl({ bundle, dexIndex, run, locationId, onOpenTab, onOpenEncounterModal, onToggleTrainerBeaten, onOpenCalcForRoute }: LocationViewProps): ReactElement {
  const isCompact = useIsCompact();
  const isMdDesktop = useMediaQuery("(min-width: 768px)");
  const location = bundle.locations[locationId];
  const dupesClauseActive = run.rules.includes("dupes-clause");
  const caughtByFamilyRoot = useMemo(() => {
    const map = new Map<string, EncounterRecord>();
    for (const rec of Object.values(run.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        const root = dexIndex.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
        if (!map.has(root)) map.set(root, rec);
      }
    }
    return map;
  }, [dexIndex.familyRootByPokemon, run.encounters]);
  const areas = useMemo(() => (location ? getLocationEncounterAreas(location) : []), [location]);
  const [selectedAreaId, setSelectedAreaId] = useState<string>(areas[0]?.id ?? "");
  const [selectedMethod, setSelectedMethod] = useState("all");
  const [hideSpecial, setHideSpecial] = useState(false);
  const [newSpeciesOnly, setNewSpeciesOnly] = useState(false);

  useEffect(() => {
    setSelectedAreaId(areas.length === 0 ? "" : areas.some((a) => a.id === selectedAreaId) ? selectedAreaId : areas[0].id);
  }, [locationId, areas, selectedAreaId]);

  const activeArea = areas.find((a) => a.id === selectedAreaId) ?? areas[0] ?? null;

  useEffect(() => { setSelectedMethod("all"); setHideSpecial(false); setNewSpeciesOnly(false); }, [locationId]);
  useEffect(() => { setSelectedMethod("all"); }, [activeArea?.id]);

  const allWildRows = useMemo(() => buildAggregatedWildRows(activeArea, bundle.pokemon), [activeArea, bundle.pokemon]);
  const gbaOnlyKeys = useMemo(() => {
    const nonGba = new Set<string>(), gba = new Set<string>();
    for (const r of allWildRows) (r.conditions.length > 0 && r.conditions.every((c) => c.key.startsWith("slot2-")) ? gba : nonGba).add(`${r.method}|${r.pokemonId}`);
    return new Set([...gba].filter((k) => !nonGba.has(k)));
  }, [allWildRows]);
  const hasSpecial = useMemo(() => gbaOnlyKeys.size > 0 || allWildRows.some((r) => r.method === "swarm" || r.method === "poke-radar"), [allWildRows, gbaOnlyKeys]);
  const filteredRows = useMemo(
    () => allWildRows.filter((r) => !(hideSpecial && (r.method === "swarm" || r.method === "poke-radar" || gbaOnlyKeys.has(`${r.method}|${r.pokemonId}`))) && !(dupesClauseActive && newSpeciesOnly && caughtByFamilyRoot.has(dexIndex.familyRootByPokemon[r.pokemonId] ?? r.pokemonId))),
    [allWildRows, caughtByFamilyRoot, dexIndex.familyRootByPokemon, dupesClauseActive, gbaOnlyKeys, hideSpecial, newSpeciesOnly],
  );
  const availableSections = useMemo(() => buildPivotedEncounterSections(filteredRows), [filteredRows]);

  useEffect(() => {
    if (selectedMethod !== "all" && !availableSections.some((s) => s.method === selectedMethod)) setSelectedMethod("all");
  }, [availableSections, selectedMethod]);

  const pivotedSections = useMemo(
    () => (selectedMethod === "all" ? availableSections : availableSections.filter((s) => s.method === selectedMethod)),
    [availableSections, selectedMethod],
  );

  if (!location) return <NotFoundCard entityLabel="Location" slug={locationId} gameName={bundle.meta.name} />;

  const hasFilters = selectedMethod !== "all" || hideSpecial || (dupesClauseActive && newSpeciesOnly);
  const describeDupe = (pokemonId: string) => {
    const dupe = dupesClauseActive ? (caughtByFamilyRoot.get(dexIndex.familyRootByPokemon[pokemonId] ?? pokemonId) ?? null) : null;
    const sp = dupe?.pokemonSlug != null ? (bundle.pokemon[dupe.pokemonSlug]?.display_name ?? dupe.pokemonSlug) : undefined;
    return { dupe, dupeLabel: dupe?.nickname.trim() || sp };
  };
  const nearbyLocations = location.nearby
    .map((n): (NearbyLocation & { name: string }) | null => (bundle.locations[n.location_id] ? { ...n, name: bundle.locations[n.location_id].name } : null))
    .filter((n): n is NearbyLocation & { name: string } => n !== null);
  const encounterRecord = run.encounters[locationId];
  const caughtPokemon = encounterRecord?.pokemonSlug != null ? bundle.pokemon[encounterRecord.pokemonSlug] : undefined;
  const starterRoot = getRunStarterRootSlug(dexIndex, run);
  const visibleTrainerIds = filterTrainersForStarter(bundle, dexIndex, run, location.trainer_ids);
  const rivalCount = starterRoot === null
    ? visibleTrainerIds.filter((id) => bundle.trainers[id] && getTrainerStarterVariant(id, bundle.trainers[id], bundle) !== null).length
    : 0;
  const trainers = visibleTrainerIds
    .map((id) => (bundle.trainers[id] ? { id, trainer: bundle.trainers[id], label: formatTrainerDisplayName(bundle.trainers[id]), isBeaten: Boolean(run.beatenTrainers[id]?.beaten) } : null))
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const undefeatedTrainers = trainers.filter((t) => !t.isBeaten);
  const handleMarkAllDefeated = () => {
    for (const t of undefeatedTrainers) onToggleTrainerBeaten(t.id, true);
  };

  return (
    <div className={isCompact ? "space-y-3" : "space-y-6"}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className={isCompact ? "space-y-1" : "space-y-1.5"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{location.name}</h1>
          {nearbyLocations.length > 0 && (
            <p className="text-sm text-slate-500">
              {nearbyLocations.length === 1 ? "Near " : "Between "}
              {nearbyLocations.map((n, i) => (
                <Fragment key={n.location_id}>
                  <button type="button" onClick={() => onOpenTab("location", n.location_id, n.name)} className={LINK_CLS}>{n.name}</button>
                  {nearbySep(i, nearbyLocations.length)}
                </Fragment>
              ))}
            </p>
          )}
        </div>
        <EncounterStatusCard locationId={locationId} isEncounterArea={location.is_encounter_area} encounterRecord={encounterRecord} caughtPokemon={caughtPokemon} onOpenEncounterModal={onOpenEncounterModal} />
      </header>

      {areas.length > 0 && (
        <Card compact={isCompact}>
          <div className={`flex flex-wrap items-start justify-between gap-3 ${isCompact ? "mb-3" : "mb-4"}`}>
            <div>
              <h2 className="text-base font-bold text-slate-900">Wild Pokémon</h2>
              {encounterRecord && <p className="mt-1 text-xs text-slate-500">Your encounter on this route is used, so this list is for reference only.</p>}
            </div>
            {hasFilters && (
              <button type="button" onClick={() => { setSelectedMethod("all"); setHideSpecial(false); setNewSpeciesOnly(false); }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                <RotateCcw className="h-3 w-3" aria-hidden="true" />Reset
              </button>
            )}
          </div>

          {areas.length > 1 && activeArea && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500">Area</span>
              {areas.length <= 4 ? (
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sub-areas">
                  {areas.map((a) => {
                    const active = a.id === activeArea.id;
                    return (
                      <button key={a.id} type="button" role="tab" aria-selected={active} onClick={() => setSelectedAreaId(a.id)}
                        className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition ${active ? "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <select aria-label="Sub-area" value={activeArea.id} onChange={(e) => setSelectedAreaId(e.target.value)}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition hover:border-slate-300 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none">
                  {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              )}
            </div>
          )}

          <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0" role="group" aria-label="Filter by encounter method">
              {[{ method: "all", title: "All methods" }, ...availableSections.map((s) => ({ method: s.method, title: s.title }))].map(({ method, title }) => {
                const active = selectedMethod === method;
                return (
                  <button key={method} type="button" onClick={() => setSelectedMethod(method)} aria-pressed={active}
                    className={`min-h-[34px] shrink-0 cursor-pointer rounded-lg px-2.5 py-1 font-medium transition sm:min-h-0 ${active ? "bg-indigo-600 text-white shadow-2xs" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"}`}>
                    {title}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              {hasSpecial && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                  <input type="checkbox" checked={hideSpecial} onChange={(e) => setHideSpecial(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                  <span>Hide Swarm / Radar / GBA-only</span>
                </label>
              )}
              {dupesClauseActive && (
                <button type="button" onClick={() => setNewSpeciesOnly((p) => !p)} aria-pressed={newSpeciesOnly}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${newSpeciesOnly ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"}`}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />New species only
                </button>
              )}
            </div>
          </div>

          <div className={isCompact ? "space-y-3" : "space-y-4"}>
            {pivotedSections.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">No wild Pokémon match the current filters.</div>
            ) : pivotedSections.map((section) => (
              <WildSectionCard key={section.method} section={section} bundle={bundle} locationId={locationId} dupesClauseActive={dupesClauseActive} isCompact={isCompact} isDesktop={isMdDesktop} describeDupe={describeDupe} onOpenTab={onOpenTab} />
            ))}
          </div>
        </Card>
      )}

      {trainers.length > 0 && (
        <Card compact={isCompact}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Trainers</h2>
              {starterRoot === null && rivalCount > 1 && (
                <p className="mt-0.5 text-xs text-slate-500">Multiple rival variants shown — log your starter on the Run tab to filter to your rival&apos;s team.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={undefeatedTrainers.length === 0}
                onClick={handleMarkAllDefeated}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-xs transition sm:min-h-0 ${FOCUS_RING} ${
                  undefeatedTrainers.length === 0
                    ? "cursor-default border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "cursor-pointer border-slate-300 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                }`}
              >
                <CheckCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>{undefeatedTrainers.length === 0 ? "All defeated" : "Mark all as defeated"}</span>
              </button>
              {onOpenCalcForRoute && (
                <button type="button" onClick={() => onOpenCalcForRoute(location.name, visibleTrainerIds)}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:min-h-0 ${FOCUS_RING}`}>
                  <Calculator className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                  <span>Calc route trainers ({visibleTrainerIds.length})</span>
                </button>
              )}
            </div>
          </div>
          <div className="md:overflow-x-auto">
            <table className="block w-full border-collapse text-left text-sm md:table">
              <thead className="hidden md:table-header-group">
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Trainer</th>
                  <th className="py-2.5 pr-4 font-medium">Team</th>
                  <th className="py-2.5 font-medium">Your run</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-slate-100 md:table-row-group">
                {trainers.map(({ id, trainer, label, isBeaten }) => (
                  <tr key={id} className={`block space-y-2 first:pt-1 last:pb-1 md:table-row md:space-y-0 md:align-middle md:transition md:hover:bg-slate-50/70 ${isCompact ? "py-2 md:py-0" : "py-3 md:py-0"}`}>
                    <td className={`block md:table-cell ${isCompact ? "md:py-2" : "md:py-3"} md:pr-4 md:whitespace-nowrap`}>
                      <div className="inline-flex min-w-0 items-center gap-2">
                        <TrainerOverworldIcon meta={bundle.meta} trainer={trainer} />
                        <button type="button" onClick={() => onOpenTab("trainer", id, label)} className={`${LINK_CLS} truncate text-left text-sm font-semibold md:font-medium`}>{label}</button>
                      </div>
                    </td>
                    <td className={`block text-xs leading-relaxed text-slate-600 md:table-cell md:text-sm md:text-slate-700 ${isCompact ? "md:py-2" : "md:py-3"} md:pr-4`}>
                      <TrainerTeamLinks party={trainer.party} bundle={bundle} onOpenTab={onOpenTab} />
                    </td>
                    <td className={`block pt-0.5 md:table-cell md:pt-0 ${isCompact ? "md:py-2" : "md:py-3"} md:whitespace-nowrap`}>
                      <div className="flex items-center gap-2">
                        <BeatenToggleButton resetKey={id} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(id, next)} variant="table" />
                        {onOpenCalcForRoute && (
                          <button type="button" onClick={() => onOpenCalcForRoute(location.name, visibleTrainerIds, id)} title="Calc starting from this trainer"
                            className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 md:min-h-0 md:px-2 ${FOCUS_RING}`}>
                            <Calculator className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" /><span>Calc</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const LocationView = memo(LocationViewImpl);
