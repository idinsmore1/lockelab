import { Fragment, memo, useEffect, useMemo, useState, type ReactElement } from "react";
import { Calculator, Pencil, RotateCcw, Sparkles } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { TrainerOverworldIcon } from "../components/TrainerSprite";
import {
  filterTrainersForStarter,
  findDupeEncounter,
  formatTrainerDisplayName,
  getLocationEncounterAreas,
  getRunStarterRootSlug,
  getTrainerStarterVariant,
  type DerivedDexIndex,
} from "../data/dex";
import {
  buildAggregatedWildRows,
  buildPivotedEncounterSections,
  formatLvRange,
  type PivotedSpeciesRow,
} from "../data/encounters";
import { useSettingsStore } from "../state/settingsStore";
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
  onOpenCalcForRoute?: (
    locationName: string,
    trainerIds: string[],
    startTrainerId?: string,
  ) => void;
}

type TimeRate = PivotedSpeciesRow["morning"];

const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const TIME_SLOTS = [
  { key: "morning", shortLabel: "Morn", fullLabel: "Morning" },
  { key: "day", shortLabel: "Day", fullLabel: "Day" },
  { key: "night", shortLabel: "Night", fullLabel: "Night" },
] as const;

function formatRate(rate: number): string {
  return `${Math.round(rate * 10) / 10}%`;
}

function nearbySeparator(idx: number, total: number): string {
  if (idx >= total - 1) return "";
  if (total === 2) return " and ";
  return idx === total - 2 ? ", and " : ", ";
}

function EncounterStatusCard({
  locationId,
  isEncounterArea,
  encounterRecord,
  caughtPokemon,
  onOpenEncounterModal,
}: {
  locationId: string;
  isEncounterArea: boolean;
  encounterRecord: EncounterRecord | undefined;
  caughtPokemon: PokemonEntry | undefined;
  onOpenEncounterModal: (locationId: string) => void;
}): ReactElement {
  const isCaught = Boolean(encounterRecord?.outcome === "caught" && encounterRecord.pokemonSlug);
  const isDead = encounterRecord?.status === "dead";
  const speciesName = encounterRecord?.pokemonSlug
    ? (caughtPokemon?.display_name ?? encounterRecord.pokemonSlug)
    : "";
  const caughtTitle = encounterRecord?.nickname.trim()
    ? `${encounterRecord.nickname.trim()} the ${speciesName}`
    : speciesName;
  const lvSuffix = encounterRecord?.level !== null && encounterRecord ? `, Lv. ${encounterRecord.level}` : "";
  const caughtSub = isDead
    ? `${encounterRecord?.level !== null ? `Caught/lost at Lv. ${encounterRecord?.level}` : "Lost"}${
        encounterRecord?.deathNote.trim() ? ` — ${encounterRecord.deathNote.trim()}` : ""
      }`
    : `${encounterRecord?.status === "party" ? "In party" : "In box"}${lvSuffix}`;

  return (
    <div className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs sm:w-auto sm:min-w-[260px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-slate-500">Your encounter here</div>
          {!encounterRecord ? (
            <div className="mt-1 text-sm font-semibold text-slate-900">
              {isEncounterArea ? "Encounter open" : "Not logged"}
            </div>
          ) : isCaught ? (
            <>
              <div className={`mt-1 text-base font-bold ${isDead ? "text-red-700" : "text-slate-900"}`}>
                {caughtTitle}
                {isDead ? ", dead" : ""}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">{caughtSub}</div>
            </>
          ) : (
            <div className="mt-1 text-sm font-semibold text-slate-600">
              {encounterRecord.outcome === "missed" ? "Encounter missed" : "Encounter skipped"}
              {speciesName ? ` (${speciesName})` : ""}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenEncounterModal(locationId)}
          className={
            !encounterRecord
              ? `shrink-0 cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`
              : "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          }
        >
          {encounterRecord && <Pencil className="h-3 w-3" aria-hidden="true" />}
          {encounterRecord ? "Edit" : "Log encounter"}
        </button>
      </div>
    </div>
  );
}

function NoteBadges({ notes }: { notes: string[] }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {notes.map((note, idx) => (
        <span
          key={idx}
          className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
        >
          {note}
        </span>
      ))}
    </div>
  );
}

function PokemonLinkButton({
  pokemon,
  pokemonId,
  displayName,
  onOpenTab,
  className,
}: {
  pokemon: PokemonEntry | undefined;
  pokemonId: string;
  displayName: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  className: string;
}): ReactElement {
  return (
    <div className="inline-flex min-w-0 items-center gap-1.5">
      {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
      <button type="button" onClick={() => onOpenTab("pokemon", pokemonId, displayName)} className={className}>
        {displayName}
      </button>
    </div>
  );
}

function DesktopTimeCell({ timeRate }: { timeRate: TimeRate }): ReactElement {
  if (!timeRate) return <span className="text-slate-300">—</span>;
  const text = formatRate(timeRate.rate);
  return timeRate.boosted ? (
    <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 tabular-nums">
      {text}
    </span>
  ) : (
    <span className="text-slate-700 tabular-nums">{text}</span>
  );
}

function TrainerLink({
  bundle,
  trainerId,
  trainer,
  label,
  onOpenTab,
  className,
}: {
  bundle: GameBundle;
  trainerId: string;
  trainer: TrainerEntry;
  label: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  className: string;
}): ReactElement {
  return (
    <div className="inline-flex min-w-0 items-center gap-2">
      <TrainerOverworldIcon meta={bundle.meta} trainer={trainer} />
      <button type="button" onClick={() => onOpenTab("trainer", trainerId, label)} className={className}>
        {label}
      </button>
    </div>
  );
}

function TrainerTeamLinks({
  party,
  bundle,
  onOpenTab,
}: {
  party: TrainerEntry["party"];
  bundle: GameBundle;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  if (party.length === 0) {
    return <span className="text-slate-400">—</span>;
  }
  return (
    <span>
      {party.map((mon, idx) => {
        const pokemon = bundle.pokemon[mon.pokemon_id];
        const speciesName = pokemon?.display_name ?? mon.pokemon_id;
        return (
          <Fragment key={`${mon.pokemon_id}-${idx}`}>
            {idx > 0 && ", "}
            {pokemon ? (
              <button
                type="button"
                onClick={() => onOpenTab("pokemon", mon.pokemon_id, speciesName)}
                className={`cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING}`}
              >
                {speciesName}
              </button>
            ) : (
              <span>{speciesName}</span>
            )}{" "}
            <span className="tabular-nums text-slate-500">Lv. {mon.level}</span>
          </Fragment>
        );
      })}
    </span>
  );
}

function TrainerActions({
  trainerId,
  isBeaten,
  locationName,
  visibleTrainerIds,
  onToggleTrainerBeaten,
  onOpenCalcForRoute,
  calcClassName,
}: {
  trainerId: string;
  isBeaten: boolean;
  locationName: string;
  visibleTrainerIds: string[];
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForRoute?: (locationName: string, trainerIds: string[], startTrainerId?: string) => void;
  calcClassName: string;
}): ReactElement {
  return (
    <div className="flex items-center gap-2">
      <BeatenToggleButton
        resetKey={trainerId}
        isBeaten={isBeaten}
        onToggle={(next) => onToggleTrainerBeaten(trainerId, next)}
        variant="table"
      />
      {onOpenCalcForRoute && (
        <button
          type="button"
          onClick={() => onOpenCalcForRoute(locationName, visibleTrainerIds, trainerId)}
          title="Calc starting from this trainer"
          className={calcClassName}
        >
          <Calculator className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
          <span>Calc</span>
        </button>
      )}
    </div>
  );
}

/**
 * Location detail tab: connected routes, user encounter status card,
 * wild Pokémon encounter table with dupes-clause annotations, and trainers.
 */
function LocationViewImpl({
  bundle,
  dexIndex,
  run,
  locationId,
  onOpenTab,
  onOpenEncounterModal,
  onToggleTrainerBeaten,
  onOpenCalcForRoute,
}: LocationViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const location = bundle.locations[locationId];
  const dupesClauseActive = run.rules.includes("dupes-clause");

  const areas = useMemo(() => (location ? getLocationEncounterAreas(location) : []), [location]);
  const [selectedAreaId, setSelectedAreaId] = useState<string>(areas[0]?.id ?? "");

  useEffect(() => {
    if (areas.length === 0) setSelectedAreaId("");
    else if (!areas.some((area) => area.id === selectedAreaId)) setSelectedAreaId(areas[0].id);
  }, [locationId, areas, selectedAreaId]);

  const activeArea = areas.find((area) => area.id === selectedAreaId) ?? areas[0] ?? null;
  const [selectedMethod, setSelectedMethod] = useState("all");
  const [hideSpecialEncounters, setHideSpecialEncounters] = useState(false);
  const [newSpeciesOnly, setNewSpeciesOnly] = useState(false);

  useEffect(() => {
    setSelectedMethod("all");
    setHideSpecialEncounters(false);
    setNewSpeciesOnly(false);
  }, [locationId]);

  useEffect(() => {
    setSelectedMethod("all");
  }, [activeArea?.id]);

  const allWildRows = useMemo(
    () => buildAggregatedWildRows(activeArea, bundle.pokemon),
    [activeArea, bundle.pokemon],
  );

  // Identify species whose encounters in a method are exclusively GBA Slot (slot2-*)
  const gbaOnlySpeciesKeys = useMemo(() => {
    const hasNonGba = new Set<string>();
    const hasGba = new Set<string>();
    for (const row of allWildRows) {
      const key = `${row.method}|${row.pokemonId}`;
      const isGba = row.conditions.length > 0 && row.conditions.every((c) => c.key.startsWith("slot2-"));
      (isGba ? hasGba : hasNonGba).add(key);
    }
    return new Set([...hasGba].filter((key) => !hasNonGba.has(key)));
  }, [allWildRows]);

  const hasSpecialEncounters = useMemo(
    () =>
      gbaOnlySpeciesKeys.size > 0 ||
      allWildRows.some((row) => row.method === "swarm" || row.method === "poke-radar"),
    [allWildRows, gbaOnlySpeciesKeys],
  );

  const baseFilteredRows = useMemo(
    () =>
      allWildRows.filter((row) => {
        if (
          hideSpecialEncounters &&
          (row.method === "swarm" ||
            row.method === "poke-radar" ||
            gbaOnlySpeciesKeys.has(`${row.method}|${row.pokemonId}`))
        ) {
          return false;
        }
        if (dupesClauseActive && newSpeciesOnly) {
          if (findDupeEncounter(dexIndex, run.encounters, row.pokemonId)) return false;
        }
        return true;
      }),
    [allWildRows, dexIndex, dupesClauseActive, gbaOnlySpeciesKeys, hideSpecialEncounters, newSpeciesOnly, run.encounters],
  );

  const availableMethodSections = useMemo(
    () => buildPivotedEncounterSections(baseFilteredRows),
    [baseFilteredRows],
  );

  useEffect(() => {
    if (selectedMethod !== "all" && !availableMethodSections.some((sec) => sec.method === selectedMethod)) {
      setSelectedMethod("all");
    }
  }, [availableMethodSections, selectedMethod]);

  const pivotedSections = useMemo(
    () =>
      selectedMethod === "all"
        ? availableMethodSections
        : availableMethodSections.filter((sec) => sec.method === selectedMethod),
    [availableMethodSections, selectedMethod],
  );

  const hasActiveFilters =
    selectedMethod !== "all" || hideSpecialEncounters || (dupesClauseActive && newSpeciesOnly);

  function handleResetFilters(): void {
    setSelectedMethod("all");
    setHideSpecialEncounters(false);
    setNewSpeciesOnly(false);
  }

  function describeDupe(pokemonId: string) {
    const dupe = dupesClauseActive ? findDupeEncounter(dexIndex, run.encounters, pokemonId) : null;
    const dupeSpecies =
      dupe?.pokemonSlug != null ? (bundle.pokemon[dupe.pokemonSlug]?.display_name ?? dupe.pokemonSlug) : undefined;
    return { dupe, dupeLabel: dupe?.nickname.trim() || dupeSpecies };
  }

  if (!location) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-xs">
        Location <span className="font-semibold">{locationId}</span> was not found in {bundle.meta.name}.
      </div>
    );
  }

  const nearbyLocations = location.nearby
    .map((item): (NearbyLocation & { name: string }) | null => {
      const target = bundle.locations[item.location_id];
      return target ? { ...item, name: target.name } : null;
    })
    .filter((item): item is NearbyLocation & { name: string } => item !== null);

  const encounterRecord = run.encounters[locationId];
  const caughtPokemon =
    encounterRecord?.pokemonSlug != null ? bundle.pokemon[encounterRecord.pokemonSlug] : undefined;

  const starterRoot = getRunStarterRootSlug(dexIndex, run);
  const visibleTrainerIds = filterTrainersForStarter(bundle, dexIndex, run, location.trainer_ids);
  let rivalVariantCount = 0;
  if (starterRoot === null) {
    for (const id of visibleTrainerIds) {
      const trainer = bundle.trainers[id];
      if (trainer && getTrainerStarterVariant(id, trainer, bundle) !== null) {
        rivalVariantCount += 1;
      }
    }
  }
  const hasMultipleRivalVariants = starterRoot === null && rivalVariantCount > 1;

  const trainers = visibleTrainerIds
    .map((id) => {
      const trainer = bundle.trainers[id];
      if (!trainer) return null;
      return {
        id,
        trainer,
        label: formatTrainerDisplayName(trainer),
        isBeaten: Boolean(run.beatenTrainers[id]?.beaten),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div className={isCompact ? "space-y-3" : "space-y-6"}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className={isCompact ? "space-y-1" : "space-y-1.5"}>
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>
            {location.name}
          </h1>

          {nearbyLocations.length > 0 && (
            <p className="text-sm text-slate-500">
              {nearbyLocations.length === 1 ? "Near " : "Between "}
              {nearbyLocations.map((nearby, idx) => (
                <Fragment key={nearby.location_id}>
                  <button
                    type="button"
                    onClick={() => onOpenTab("location", nearby.location_id, nearby.name)}
                    className={`font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING}`}
                  >
                    {nearby.name}
                  </button>
                  {nearbySeparator(idx, nearbyLocations.length)}
                </Fragment>
              ))}
            </p>
          )}
        </div>

        <EncounterStatusCard
          locationId={locationId}
          isEncounterArea={location.is_encounter_area}
          encounterRecord={encounterRecord}
          caughtPokemon={caughtPokemon}
          onOpenEncounterModal={onOpenEncounterModal}
        />
      </header>

      {areas.length > 0 && (
        <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3" : "p-4 sm:p-5"}`}>
          <div className={`flex flex-wrap items-start justify-between gap-3 ${isCompact ? "mb-3" : "mb-4"}`}>
            <div>
              <h2 className="text-base font-bold text-slate-900">Wild Pokémon</h2>
              {encounterRecord && (
                <p className="mt-1 text-xs text-slate-500">
                  Your encounter on this route is used, so this list is for reference only.
                </p>
              )}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset
              </button>
            )}
          </div>

          {areas.length > 1 && activeArea && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500">Area</span>
              {areas.length <= 4 ? (
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sub-areas">
                  {areas.map((area) => {
                    const isActive = area.id === activeArea.id;
                    return (
                      <button
                        key={area.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setSelectedAreaId(area.id)}
                        className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          isActive
                            ? "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {area.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <select
                  aria-label="Sub-area"
                  value={activeArea.id}
                  onChange={(e) => setSelectedAreaId(e.target.value)}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition hover:border-slate-300 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
                >
                  {areas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Method pill filter bar */}
          <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
            <div
              className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0"
              role="group"
              aria-label="Filter by encounter method"
            >
              {[
                { method: "all", title: "All methods" },
                ...availableMethodSections.map((sec) => ({ method: sec.method, title: sec.title })),
              ].map(({ method, title }) => {
                const active = selectedMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setSelectedMethod(method)}
                    aria-pressed={active}
                    className={`min-h-[34px] shrink-0 cursor-pointer rounded-lg px-2.5 py-1 font-medium transition sm:min-h-0 ${
                      active
                        ? "bg-indigo-600 text-white shadow-2xs"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {title}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              {hasSpecialEncounters && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                  <input
                    type="checkbox"
                    checked={hideSpecialEncounters}
                    onChange={(e) => setHideSpecialEncounters(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Hide Swarm / Radar / GBA-only</span>
                </label>
              )}

              {dupesClauseActive && (
                <button
                  type="button"
                  onClick={() => setNewSpeciesOnly((prev) => !prev)}
                  aria-pressed={newSpeciesOnly}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    newSpeciesOnly
                      ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  New species only
                </button>
              )}
            </div>
          </div>

          <div className={isCompact ? "space-y-3" : "space-y-4"}>
            {pivotedSections.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                No wild Pokémon match the current filters.
              </div>
            ) : (
              pivotedSections.map((section) => {
                const enrichedRows = section.rows.map((row) => ({
                  row,
                  pokemon: bundle.pokemon[row.pokemonId],
                  ...describeDupe(row.pokemonId),
                }));

                return (
                  <div
                    key={section.method}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${section.locationInfo.badgeClass}`}
                      >
                        {section.title}
                      </span>
                      <span className="text-xs font-medium text-slate-500">
                        {section.rows.length} species
                      </span>
                    </div>

                    {/* Mobile Wild Encounter Cards (< md) */}
                    <div className="divide-y divide-slate-100 md:hidden">
                      {enrichedRows.map(({ row, pokemon, dupe, dupeLabel }) => (
                        <div key={`mobile-${row.key}`} className="space-y-2 px-3.5 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <PokemonLinkButton
                                pokemon={pokemon}
                                pokemonId={row.pokemonId}
                                displayName={row.displayName}
                                onOpenTab={onOpenTab}
                                className="truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
                              />
                              <span className="shrink-0 text-xs font-medium text-slate-500 tabular-nums">
                                {formatLvRange(row.minLevel, row.maxLevel)}
                              </span>
                            </div>

                            {dupesClauseActive ? (
                              dupe ? (
                                <span className="max-w-[44%] shrink-0 truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                                  Dupe ({dupeLabel || "caught"})
                                </span>
                              ) : (
                                <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                  New
                                </span>
                              )
                            ) : !section.hasTimeSplit ? (
                              <span className="shrink-0 text-xs font-semibold text-slate-700 tabular-nums">
                                {formatRate(row.baseRate)}
                              </span>
                            ) : null}
                          </div>

                          {section.hasTimeSplit ? (
                            <div className="grid grid-cols-3 gap-1.5">
                              {TIME_SLOTS.map(({ key, shortLabel }) => {
                                const timeRate = row[key];
                                return (
                                  <div
                                    key={key}
                                    className="flex flex-col items-center rounded-md border border-slate-100 bg-slate-50/70 px-2 py-1"
                                  >
                                    <span className="text-[10px] font-medium text-slate-400">{shortLabel}</span>
                                    {timeRate ? (
                                      <span
                                        className={`text-xs font-semibold tabular-nums ${
                                          timeRate.boosted ? "text-indigo-700" : "text-slate-700"
                                        }`}
                                      >
                                        {formatRate(timeRate.rate)}
                                      </span>
                                    ) : (
                                      <span className="text-xs text-slate-300">—</span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : dupesClauseActive ? (
                            <div className="text-xs text-slate-600 tabular-nums">
                              Encounter rate:{" "}
                              <span className="font-semibold text-slate-800">{formatRate(row.baseRate)}</span>
                            </div>
                          ) : null}

                          {row.notes.length > 0 && <NoteBadges notes={row.notes} />}
                        </div>
                      ))}
                    </div>

                    {/* Desktop Wild Encounter Table (md+) */}
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                            <th className="py-2.5 pr-4 pl-4 font-medium">Pokémon</th>
                            <th className="py-2.5 pr-4 font-medium whitespace-nowrap">Lv.</th>
                            {section.hasTimeSplit ? (
                              TIME_SLOTS.map(({ key, fullLabel }) => (
                                <th key={key} className="py-2.5 pr-4 text-center font-medium">
                                  {fullLabel}
                                </th>
                              ))
                            ) : (
                              <th className="py-2.5 pr-4 text-center font-medium">Rate</th>
                            )}
                            <th className="py-2.5 pr-4 font-medium">Notes</th>
                            {dupesClauseActive && <th className="py-2.5 pr-4 font-medium">Dupes clause</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {enrichedRows.map(({ row, pokemon, dupe, dupeLabel }) => (
                            <tr key={row.key} className="align-middle transition hover:bg-slate-50/70">
                              <td className={`${isCompact ? "py-2" : "py-3"} pr-4 pl-4 whitespace-nowrap`}>
                                <PokemonLinkButton
                                  pokemon={pokemon}
                                  pokemonId={row.pokemonId}
                                  displayName={row.displayName}
                                  onOpenTab={onOpenTab}
                                  className={`cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING}`}
                                />
                              </td>
                              <td className={`${isCompact ? "py-2" : "py-3"} pr-4 whitespace-nowrap text-slate-700 tabular-nums`}>
                                {formatLvRange(row.minLevel, row.maxLevel)}
                              </td>
                              {section.hasTimeSplit ? (
                                TIME_SLOTS.map(({ key }) => (
                                  <td key={key} className={`${isCompact ? "py-2" : "py-3"} pr-4 text-center whitespace-nowrap`}>
                                    <DesktopTimeCell timeRate={row[key]} />
                                  </td>
                                ))
                              ) : (
                                <td className={`${isCompact ? "py-2" : "py-3"} pr-4 text-center whitespace-nowrap text-slate-700 tabular-nums`}>
                                  {formatRate(row.baseRate)}
                                </td>
                              )}
                              <td className={`${isCompact ? "py-2" : "py-3"} pr-4`}>
                                {row.notes.length === 0 ? (
                                  <span className="text-slate-300">—</span>
                                ) : (
                                  <NoteBadges notes={row.notes} />
                                )}
                              </td>
                              {dupesClauseActive && (
                                <td className={`${isCompact ? "py-2" : "py-3"} pr-4 whitespace-nowrap`}>
                                  {dupe ? (
                                    <span className="text-slate-500">
                                      {dupe.locationId === locationId
                                        ? `Dupe, caught here as ${dupeLabel || "already caught"}`
                                        : `Dupe, you have ${dupeLabel || "already caught"}`}
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-slate-900">New species</span>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {trainers.length > 0 && (
        <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3" : "p-4 sm:p-5"}`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Trainers</h2>
              {hasMultipleRivalVariants && (
                <p className="mt-0.5 text-xs text-slate-500">
                  Multiple rival variants shown — log your starter on the Run tab to filter to your rival&apos;s team.
                </p>
              )}
            </div>
            {onOpenCalcForRoute && (
              <button
                type="button"
                onClick={() => onOpenCalcForRoute(location.name, visibleTrainerIds)}
                className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:min-h-0 ${FOCUS_RING}`}
              >
                <Calculator className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>Calc route trainers ({visibleTrainerIds.length})</span>
              </button>
            )}
          </div>

          {/* Mobile Trainer Cards (< md) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {trainers.map(({ id, trainer, label, isBeaten }) => (
              <div key={`mobile-trainer-${id}`} className={`space-y-2 first:pt-1 last:pb-1 ${isCompact ? "py-2" : "py-3"}`}>
                <TrainerLink
                  bundle={bundle}
                  trainerId={id}
                  trainer={trainer}
                  label={label}
                  onOpenTab={onOpenTab}
                  className="truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
                />
                <p className="text-xs leading-relaxed text-slate-600">
                  <TrainerTeamLinks party={trainer.party} bundle={bundle} onOpenTab={onOpenTab} />
                </p>
                <div className="pt-0.5">
                  <TrainerActions
                    trainerId={id}
                    isBeaten={isBeaten}
                    locationName={location.name}
                    visibleTrainerIds={visibleTrainerIds}
                    onToggleTrainerBeaten={onToggleTrainerBeaten}
                    onOpenCalcForRoute={onOpenCalcForRoute}
                    calcClassName="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Trainer Table (md+) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Trainer</th>
                  <th className="py-2.5 pr-4 font-medium">Team</th>
                  <th className="py-2.5 font-medium">Your run</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trainers.map(({ id, trainer, label, isBeaten }) => (
                  <tr key={id} className="align-middle transition hover:bg-slate-50/70">
                    <td className={`${isCompact ? "py-2" : "py-3"} pr-4 whitespace-nowrap`}>
                      <TrainerLink
                        bundle={bundle}
                        trainerId={id}
                        trainer={trainer}
                        label={label}
                        onOpenTab={onOpenTab}
                        className={`cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 ${FOCUS_RING}`}
                      />
                    </td>
                    <td className={`${isCompact ? "py-2" : "py-3"} pr-4 text-slate-700`}>
                      <TrainerTeamLinks party={trainer.party} bundle={bundle} onOpenTab={onOpenTab} />
                    </td>
                    <td className={`${isCompact ? "py-2" : "py-3"} whitespace-nowrap`}>
                      <TrainerActions
                        trainerId={id}
                        isBeaten={isBeaten}
                        locationName={location.name}
                        visibleTrainerIds={visibleTrainerIds}
                        onToggleTrainerBeaten={onToggleTrainerBeaten}
                        onOpenCalcForRoute={onOpenCalcForRoute}
                        calcClassName={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const LocationView = memo(LocationViewImpl);
