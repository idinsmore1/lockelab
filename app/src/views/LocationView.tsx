import { Fragment, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Calculator,
  Pencil,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { TrainerOverworldIcon } from "../components/TrainerSprite";
import {
  filterTrainersForStarter,
  findDupeEncounter,
  formatTrainerDisplayName,
  getLocationEncounterAreas,
  type DerivedDexIndex,
} from "../data/dex";
import {
  buildAggregatedWildRows,
  buildPivotedEncounterSections,
} from "../data/encounters";
import type { GameBundle, NearbyLocation } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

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

function formatRate(rate: number): string {
  const rounded = Math.round(rate * 10) / 10;
  return `${rounded}%`;
}

/**
 * Location detail tab: connected routes, user encounter status card,
 * wild Pokémon encounter table with dupes-clause annotations, and trainers.
 */
export function LocationView({
  bundle,
  dexIndex,
  run,
  locationId,
  onOpenTab,
  onOpenEncounterModal,
  onToggleTrainerBeaten,
  onOpenCalcForRoute,
}: LocationViewProps): ReactElement {
  const location = bundle.locations[locationId];
  const dupesClauseActive = run.rules.includes("dupes-clause");

  const areas = useMemo(
    () => (location ? getLocationEncounterAreas(location) : []),
    [location],
  );

  const [selectedAreaId, setSelectedAreaId] = useState<string>(
    areas[0]?.id ?? "",
  );

  useEffect(() => {
    if (areas.length === 0) {
      setSelectedAreaId("");
      return;
    }
    if (!areas.some((area) => area.id === selectedAreaId)) {
      setSelectedAreaId(areas[0].id);
    }
  }, [locationId, areas, selectedAreaId]);

  const activeArea =
    areas.find((area) => area.id === selectedAreaId) ?? areas[0] ?? null;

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
      const isGbaRow =
        row.conditions.length > 0 &&
        row.conditions.every((c) => c.key.startsWith("slot2-"));
      if (isGbaRow) {
        hasGba.add(key);
      } else {
        hasNonGba.add(key);
      }
    }
    const onlyGba = new Set<string>();
    for (const key of hasGba) {
      if (!hasNonGba.has(key)) {
        onlyGba.add(key);
      }
    }
    return onlyGba;
  }, [allWildRows]);

  const hasSpecialEncounters = useMemo(
    () =>
      gbaOnlySpeciesKeys.size > 0 ||
      allWildRows.some(
        (row) => row.method === "swarm" || row.method === "poke-radar",
      ),
    [allWildRows, gbaOnlySpeciesKeys],
  );

  const baseFilteredRows = useMemo(() => {
    return allWildRows.filter((row) => {
      if (hideSpecialEncounters) {
        if (row.method === "swarm" || row.method === "poke-radar") {
          return false;
        }
        if (gbaOnlySpeciesKeys.has(`${row.method}|${row.pokemonId}`)) {
          return false;
        }
      }
      if (dupesClauseActive && newSpeciesOnly) {
        if (findDupeEncounter(dexIndex, run.encounters, row.pokemonId)) {
          return false;
        }
      }
      return true;
    });
  }, [
    allWildRows,
    dexIndex,
    dupesClauseActive,
    gbaOnlySpeciesKeys,
    hideSpecialEncounters,
    newSpeciesOnly,
    run.encounters,
  ]);

  const availableMethodSections = useMemo(
    () => buildPivotedEncounterSections(baseFilteredRows),
    [baseFilteredRows],
  );

  useEffect(() => {
    if (
      selectedMethod !== "all" &&
      !availableMethodSections.some((sec) => sec.method === selectedMethod)
    ) {
      setSelectedMethod("all");
    }
  }, [availableMethodSections, selectedMethod]);

  const pivotedSections = useMemo(() => {
    if (selectedMethod === "all") {
      return availableMethodSections;
    }
    return availableMethodSections.filter(
      (sec) => sec.method === selectedMethod,
    );
  }, [availableMethodSections, selectedMethod]);

  const hasActiveFilters =
    selectedMethod !== "all" ||
    hideSpecialEncounters ||
    (dupesClauseActive && newSpeciesOnly);

  function handleResetFilters(): void {
    setSelectedMethod("all");
    setHideSpecialEncounters(false);
    setNewSpeciesOnly(false);
  }

  if (!location) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Location <span className="font-semibold">{locationId}</span> was not found in{" "}
        {bundle.meta.name}.
      </div>
    );
  }

  const nearbyLocations: Array<NearbyLocation & { name: string }> = location.nearby
    .map((item) => {
      const target = bundle.locations[item.location_id];
      return target ? { ...item, name: target.name } : null;
    })
    .filter((item): item is NearbyLocation & { name: string } => item !== null);

  const encounterRecord = run.encounters[locationId];
  const caughtPokemon =
    encounterRecord?.pokemonSlug !== null &&
    encounterRecord?.pokemonSlug !== undefined
      ? bundle.pokemon[encounterRecord.pokemonSlug]
      : undefined;

  const visibleTrainerIds = filterTrainersForStarter(
    bundle,
    dexIndex,
    run,
    location.trainer_ids,
  );

  const trainers = visibleTrainerIds
    .map((trainerId) => {
      const trainer = bundle.trainers[trainerId];
      return trainer ? { id: trainerId, trainer } : null;
    })
    .filter(
      (item): item is { id: string; trainer: NonNullable<typeof item>["trainer"] } =>
        item !== null,
    );

  return (
    <div className="space-y-6">
      {/* Header row */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {location.name}
          </h1>

          {nearbyLocations.length > 0 && (
            <p className="text-sm text-slate-500">
              {nearbyLocations.length === 1 ? "Near " : "Between "}
              {nearbyLocations.map((nearby, idx) => {
                const isLast = idx === nearbyLocations.length - 1;
                const isSecondToLast = idx === nearbyLocations.length - 2;
                let separator = "";
                if (!isLast) {
                  if (nearbyLocations.length === 2) {
                    separator = " and ";
                  } else if (isSecondToLast) {
                    separator = ", and ";
                  } else {
                    separator = ", ";
                  }
                }
                return (
                  <Fragment key={nearby.location_id}>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab("location", nearby.location_id, nearby.name)
                      }
                      className="font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      {nearby.name}
                    </button>
                    {separator}
                  </Fragment>
                );
              })}
            </p>
          )}
        </div>

        {/* Your encounter here card */}
        <div className="w-full sm:w-auto sm:min-w-[260px] rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-slate-500">
                Your encounter here
              </div>
              {!encounterRecord ? (
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {location.is_encounter_area ? "Encounter open" : "Not logged"}
                </div>
              ) : encounterRecord.outcome === "caught" &&
                encounterRecord.pokemonSlug ? (
                <>
                  <div
                    className={`mt-1 text-base font-bold ${
                      encounterRecord.status === "dead"
                        ? "text-red-700"
                        : "text-slate-900"
                    }`}
                  >
                    {encounterRecord.nickname.trim()
                      ? `${encounterRecord.nickname.trim()} the ${caughtPokemon?.display_name ?? encounterRecord.pokemonSlug}`
                      : (caughtPokemon?.display_name ?? encounterRecord.pokemonSlug)}
                    {encounterRecord.status === "dead" ? ", dead" : ""}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {encounterRecord.status === "dead" ? (
                      <>
                        {encounterRecord.level !== null
                          ? `Caught/lost at Lv. ${encounterRecord.level}`
                          : "Lost"}
                        {encounterRecord.deathNote.trim()
                          ? ` — ${encounterRecord.deathNote.trim()}`
                          : ""}
                      </>
                    ) : (
                      <>
                        {encounterRecord.status === "party"
                          ? "In party"
                          : "In box"}
                        {encounterRecord.level !== null
                          ? `, Lv. ${encounterRecord.level}`
                          : ""}
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-sm font-semibold text-slate-600">
                  {encounterRecord.outcome === "missed"
                    ? "Encounter missed"
                    : "Encounter skipped"}
                </div>
              )}
            </div>

            {!encounterRecord ? (
              <button
                type="button"
                onClick={() => onOpenEncounterModal(locationId)}
                className="shrink-0 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Log encounter
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenEncounterModal(locationId)}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                Edit
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Wild Pokémon card */}
      {areas.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Wild Pokémon</h2>
              {encounterRecord && (
                <p className="mt-1 text-xs text-slate-500">
                  Your encounter on this route is used, so this list is for
                  reference only.
                </p>
              )}
            </div>

            {hasActiveFilters && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Reset
                </button>
              </div>
            )}
          </div>

          {areas.length > 1 && activeArea && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500">Area</span>
              {areas.length <= 4 ? (
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="tablist"
                  aria-label="Sub-areas"
                >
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
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition hover:border-slate-300 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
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
          <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2.5 text-xs">
            <div
              className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0"
              role="group"
              aria-label="Filter by encounter method"
            >
              <button
                type="button"
                onClick={() => setSelectedMethod("all")}
                aria-pressed={selectedMethod === "all"}
                className={`shrink-0 min-h-[34px] sm:min-h-0 cursor-pointer rounded-lg px-2.5 py-1 font-medium transition ${
                  selectedMethod === "all"
                    ? "bg-indigo-600 text-white shadow-2xs"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                All methods
              </button>
              {availableMethodSections.map((sec) => {
                const active = selectedMethod === sec.method;
                return (
                  <button
                    key={sec.method}
                    type="button"
                    onClick={() => setSelectedMethod(sec.method)}
                    aria-pressed={active}
                    className={`shrink-0 min-h-[34px] sm:min-h-0 cursor-pointer rounded-lg px-2.5 py-1 font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white shadow-2xs"
                        : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {sec.title}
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

          <div className="space-y-4">
            {pivotedSections.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                No wild Pokémon match the current filters.
              </div>
            ) : (
              pivotedSections.map((section) => {
                const totalSpeciesCount = section.rows.length;
                return (
                  <div
                    key={section.method}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                      <div className="inline-flex items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${section.locationInfo.badgeClass}`}
                        >
                          {section.title}
                        </span>
                      </div>
                      <span className="text-xs font-medium text-slate-500">
                        {totalSpeciesCount} {totalSpeciesCount === 1 ? "species" : "species"}
                      </span>
                    </div>

                    {/* Mobile Wild Encounter Cards (< md) */}
                    <div className="divide-y divide-slate-100 md:hidden">
                      {section.rows.map((row) => {
                        const dupe = dupesClauseActive
                          ? findDupeEncounter(dexIndex, run.encounters, row.pokemonId)
                          : null;
                        const dupeSpecies =
                          dupe?.pokemonSlug !== null &&
                          dupe?.pokemonSlug !== undefined
                            ? bundle.pokemon[dupe.pokemonSlug]?.display_name ??
                              dupe.pokemonSlug
                            : undefined;
                        const dupeLabel =
                          dupe?.nickname.trim() || dupeSpecies || "caught";
                        const levelText =
                          row.minLevel === row.maxLevel
                            ? `Lv. ${row.minLevel}`
                            : `Lv. ${row.minLevel}–${row.maxLevel}`;

                        const renderMobileTime = (
                          label: string,
                          timeRate: typeof row.morning,
                        ) => (
                          <div className="flex flex-col items-center rounded-md border border-slate-100 bg-slate-50/70 px-2 py-1">
                            <span className="text-[10px] font-medium text-slate-400">
                              {label}
                            </span>
                            {timeRate ? (
                              <span
                                className={`text-xs font-semibold tabular-nums ${
                                  timeRate.boosted
                                    ? "text-indigo-700"
                                    : "text-slate-700"
                                }`}
                              >
                                {Math.round(timeRate.rate * 10) / 10}%
                              </span>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </div>
                        );

                        return (
                          <div key={`mobile-${row.key}`} className="space-y-2 px-3.5 py-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                {bundle.pokemon[row.pokemonId] && (
                                  <PokemonBoxIcon
                                    pokemon={bundle.pokemon[row.pokemonId]}
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenTab(
                                      "pokemon",
                                      row.pokemonId,
                                      row.displayName,
                                    )
                                  }
                                  className="truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
                                >
                                  {row.displayName}
                                </button>
                                <span className="shrink-0 text-xs font-medium text-slate-500 tabular-nums">
                                  {levelText}
                                </span>
                              </div>

                              {dupesClauseActive ? (
                                dupe ? (
                                  <span className="shrink-0 max-w-[44%] truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                                    Dupe ({dupeLabel})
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
                                {renderMobileTime("Morn", row.morning)}
                                {renderMobileTime("Day", row.day)}
                                {renderMobileTime("Night", row.night)}
                              </div>
                            ) : dupesClauseActive ? (
                              <div className="text-xs text-slate-600 tabular-nums">
                                Encounter rate:{" "}
                                <span className="font-semibold text-slate-800">
                                  {formatRate(row.baseRate)}
                                </span>
                              </div>
                            ) : null}

                            {row.notes.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                {row.notes.map((note, nIdx) => (
                                  <span
                                    key={nIdx}
                                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                                  >
                                    {note}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Wild Encounter Table (md+) */}
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                            <th className="py-2.5 pr-4 pl-4 font-medium">Pokémon</th>
                            <th className="py-2.5 pr-4 font-medium whitespace-nowrap">Lv.</th>
                            {section.hasTimeSplit ? (
                              <>
                                <th className="py-2.5 pr-4 font-medium text-center">Morning</th>
                                <th className="py-2.5 pr-4 font-medium text-center">Day</th>
                                <th className="py-2.5 pr-4 font-medium text-center">Night</th>
                              </>
                            ) : (
                              <th className="py-2.5 pr-4 font-medium text-center">Rate</th>
                            )}
                            <th className="py-2.5 pr-4 font-medium">Notes</th>
                            {dupesClauseActive && (
                              <th className="py-2.5 pr-4 font-medium">Dupes clause</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {section.rows.map((row) => {
                            const dupe = dupesClauseActive
                              ? findDupeEncounter(dexIndex, run.encounters, row.pokemonId)
                              : null;
                            const dupeSpecies =
                              dupe?.pokemonSlug !== null &&
                              dupe?.pokemonSlug !== undefined
                                ? bundle.pokemon[dupe.pokemonSlug]?.display_name ??
                                  dupe.pokemonSlug
                                : undefined;
                            const dupeLabel =
                              dupe?.nickname.trim() || dupeSpecies || "already caught";

                            const renderTimeRate = (timeRate: typeof row.morning) => {
                              if (!timeRate) {
                                return <span className="text-slate-300">—</span>;
                              }
                              const text = `${Math.round(timeRate.rate * 10) / 10}%`;
                              if (timeRate.boosted) {
                                return (
                                  <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 tabular-nums">
                                    {text}
                                  </span>
                                );
                              }
                              return <span className="tabular-nums text-slate-700">{text}</span>;
                            };

                            return (
                              <tr key={row.key} className="align-middle transition hover:bg-slate-50/70">
                                <td className="py-3 pr-4 pl-4 whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    {bundle.pokemon[row.pokemonId] && (
                                      <PokemonBoxIcon
                                        pokemon={bundle.pokemon[row.pokemonId]}
                                      />
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenTab(
                                          "pokemon",
                                          row.pokemonId,
                                          row.displayName,
                                        )
                                      }
                                      className="cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                    >
                                      {row.displayName}
                                    </button>
                                  </div>
                                </td>
                                <td className="py-3 pr-4 whitespace-nowrap tabular-nums text-slate-700">
                                  {row.minLevel === row.maxLevel
                                    ? row.minLevel
                                    : `${row.minLevel}–${row.maxLevel}`}
                                </td>
                                {section.hasTimeSplit ? (
                                  <>
                                    <td className="py-3 pr-4 whitespace-nowrap text-center">
                                      {renderTimeRate(row.morning)}
                                    </td>
                                    <td className="py-3 pr-4 whitespace-nowrap text-center">
                                      {renderTimeRate(row.day)}
                                    </td>
                                    <td className="py-3 pr-4 whitespace-nowrap text-center">
                                      {renderTimeRate(row.night)}
                                    </td>
                                  </>
                                ) : (
                                  <td className="py-3 pr-4 whitespace-nowrap text-center tabular-nums text-slate-700">
                                    {formatRate(row.baseRate)}
                                  </td>
                                )}
                                <td className="py-3 pr-4">
                                  {row.notes.length === 0 ? (
                                    <span className="text-slate-300">—</span>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {row.notes.map((note, nIdx) => (
                                        <span
                                          key={nIdx}
                                          className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                                        >
                                          {note}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                {dupesClauseActive && (
                                  <td className="py-3 pr-4 whitespace-nowrap">
                                    {dupe ? (
                                      <span className="text-slate-500">
                                        {dupe.locationId === locationId
                                          ? `Dupe, caught here as ${dupeLabel}`
                                          : `Dupe, you have ${dupeLabel}`}
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-slate-900">
                                        New species
                                      </span>
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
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

      {/* Trainers card */}
      {trainers.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">Trainers</h2>
            {onOpenCalcForRoute && (
              <button
                type="button"
                onClick={() =>
                  onOpenCalcForRoute(location.name, visibleTrainerIds)
                }
                className="inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Calculator
                  className="h-3.5 w-3.5 text-indigo-600"
                  aria-hidden="true"
                />
                <span>
                  Calc route trainers ({visibleTrainerIds.length})
                </span>
              </button>
            )}
          </div>

          {/* Mobile Trainer Cards (< md) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {trainers.map(({ id: trainerId, trainer }) => {
              const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
              const teamSummary = trainer.party
                .map((mon) => {
                  const species =
                    bundle.pokemon[mon.pokemon_id]?.display_name ??
                    mon.pokemon_id;
                  return `${species} Lv. ${mon.level}`;
                })
                .join(", ");
              const trainerLabel = formatTrainerDisplayName(trainer);

              return (
                <div key={`mobile-trainer-${trainerId}`} className="space-y-2 py-3 first:pt-1 last:pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <TrainerOverworldIcon meta={bundle.meta} trainer={trainer} />
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTab("trainer", trainerId, trainerLabel)
                        }
                        className="truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
                      >
                        {trainerLabel}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    {teamSummary || "—"}
                  </p>
                  <div className="flex items-center gap-2 pt-0.5">
                    <BeatenToggleButton
                      resetKey={trainerId}
                      isBeaten={isBeaten}
                      onToggle={(next) => onToggleTrainerBeaten(trainerId, next)}
                      variant="table"
                    />
                    {onOpenCalcForRoute && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCalcForRoute(
                            location.name,
                            visibleTrainerIds,
                            trainerId,
                          )
                        }
                        title="Calc starting from this trainer"
                        className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <Calculator
                          className="h-3.5 w-3.5 text-indigo-600"
                          aria-hidden="true"
                        />
                        <span>Calc</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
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
                {trainers.map(({ id: trainerId, trainer }) => {
                  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
                  const teamSummary = trainer.party
                    .map((mon) => {
                      const species =
                        bundle.pokemon[mon.pokemon_id]?.display_name ??
                        mon.pokemon_id;
                      return `${species} Lv. ${mon.level}`;
                    })
                    .join(", ");

                  const trainerLabel = formatTrainerDisplayName(trainer);

                  return (
                    <tr key={trainerId} className="align-middle">
                      <td className="py-3 pr-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <TrainerOverworldIcon
                            meta={bundle.meta}
                            trainer={trainer}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onOpenTab("trainer", trainerId, trainerLabel)
                            }
                            className="cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                          >
                            {trainerLabel}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {teamSummary || "—"}
                      </td>
                      <td className="py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <BeatenToggleButton
                            resetKey={trainerId}
                            isBeaten={isBeaten}
                            onToggle={(next) =>
                              onToggleTrainerBeaten(trainerId, next)
                            }
                            variant="table"
                          />
                          {onOpenCalcForRoute && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenCalcForRoute(
                                  location.name,
                                  visibleTrainerIds,
                                  trainerId,
                                )
                              }
                              title="Calc starting from this trainer"
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              <Calculator
                                className="h-3.5 w-3.5 text-indigo-600"
                                aria-hidden="true"
                              />
                              <span>Calc</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
