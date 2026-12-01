import { Fragment, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calculator,
  Check,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import {
  filterTrainersForStarter,
  findDupeEncounter,
  formatTrainerDisplayName,
  getLocationEncounterAreas,
  type DerivedDexIndex,
} from "../data/dex";
import {
  buildAggregatedWildRows,
  buildLocationFilterOptions,
  matchesLocationFilter,
  type ConditionBadge,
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

type WildSortKey =
  | "default"
  | "pokemon"
  | "location"
  | "minLevel"
  | "maxLevel"
  | "rate";

type SortDirection = "asc" | "desc";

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

  const [pokemonQuery, setPokemonQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState("all");
  const [newSpeciesOnly, setNewSpeciesOnly] = useState(false);
  const [sortKey, setSortKey] = useState<WildSortKey>("default");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");

  useEffect(() => {
    setPokemonQuery("");
    setLocationFilter("all");
    setConditionFilter("all");
    setNewSpeciesOnly(false);
    setSortKey("default");
    setSortDir("asc");
  }, [locationId]);

  useEffect(() => {
    setLocationFilter("all");
    setConditionFilter("all");
  }, [activeArea?.id]);

  const allWildRows = useMemo(
    () => buildAggregatedWildRows(activeArea, bundle.pokemon),
    [activeArea, bundle.pokemon],
  );

  const locationFilterOptions = useMemo(
    () => buildLocationFilterOptions(allWildRows),
    [allWildRows],
  );

  const conditionFilterOptions = useMemo<ConditionBadge[]>(() => {
    const map = new Map<string, ConditionBadge>();
    for (const row of allWildRows) {
      for (const badge of row.conditions) {
        if (!map.has(badge.key)) {
          map.set(badge.key, badge);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.label.localeCompare(b.label),
    );
  }, [allWildRows]);

  const hasStandardConditionRows = useMemo(
    () => allWildRows.some((row) => row.conditions.length === 0),
    [allWildRows],
  );

  const filteredAndSortedRows = useMemo(() => {
    const query = pokemonQuery.trim().toLowerCase();

    const filtered = allWildRows.filter((row) => {
      if (query && !row.displayName.toLowerCase().includes(query)) {
        return false;
      }
      if (!matchesLocationFilter(row, locationFilter)) {
        return false;
      }
      if (conditionFilter === "standard") {
        if (row.conditions.length > 0) return false;
      } else if (conditionFilter !== "all") {
        if (!row.conditions.some((c) => c.key === conditionFilter)) {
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

    if (sortKey === "default") {
      return filtered;
    }

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "pokemon":
          cmp = a.displayName.localeCompare(b.displayName);
          break;
        case "location":
          cmp =
            a.locationInfo.sortOrder - b.locationInfo.sortOrder ||
            a.locationInfo.label.localeCompare(b.locationInfo.label) ||
            (a.locationInfo.annotation ?? "").localeCompare(
              b.locationInfo.annotation ?? "",
            );
          break;
        case "minLevel":
          cmp = a.minLevel - b.minLevel || a.maxLevel - b.maxLevel;
          break;
        case "maxLevel":
          cmp = a.maxLevel - b.maxLevel || a.minLevel - b.minLevel;
          break;
        case "rate":
          cmp = a.rate - b.rate;
          break;
      }
      return cmp * dir || a.displayName.localeCompare(b.displayName);
    });
  }, [
    allWildRows,
    conditionFilter,
    dexIndex,
    dupesClauseActive,
    locationFilter,
    newSpeciesOnly,
    pokemonQuery,
    run.encounters,
    sortDir,
    sortKey,
  ]);

  const hasActiveFilters =
    pokemonQuery.trim().length > 0 ||
    locationFilter !== "all" ||
    conditionFilter !== "all" ||
    (dupesClauseActive && newSpeciesOnly);

  function handleResetFilters(): void {
    setPokemonQuery("");
    setLocationFilter("all");
    setConditionFilter("all");
    setNewSpeciesOnly(false);
  }

  function handleToggleSort(column: Exclude<WildSortKey, "default">): void {
    if (sortKey === column) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(column);
      setSortDir(column === "rate" ? "desc" : "asc");
    }
  }

  function renderSortIcon(column: Exclude<WildSortKey, "default">): ReactElement {
    if (sortKey !== column) {
      return (
        <ArrowUpDown
          className="h-3 w-3 text-slate-400 opacity-70"
          aria-hidden="true"
        />
      );
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-indigo-600" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3 text-indigo-600" aria-hidden="true" />
    );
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
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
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
        <div className="min-w-[260px] rounded-xl border border-slate-200 bg-white px-4 py-3">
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
        <section className="rounded-xl border border-slate-200 bg-white p-5">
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
                <span>
                  Showing{" "}
                  <span className="font-semibold text-slate-700">
                    {filteredAndSortedRows.length}
                  </span>{" "}
                  of {allWildRows.length}
                </span>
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

          {/* Filter toolbar */}
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5">
            <div className="relative min-w-[180px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={pokemonQuery}
                onChange={(e) => setPokemonQuery(e.target.value)}
                placeholder="Filter Pokémon..."
                aria-label="Filter wild Pokémon by name"
                className="w-full rounded-md border border-slate-200 bg-white py-1.5 pr-7 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
              />
              {pokemonQuery && (
                <button
                  type="button"
                  onClick={() => setPokemonQuery("")}
                  aria-label="Clear Pokémon filter"
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {locationFilterOptions.length > 1 && (
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                aria-label="Filter by encounter location"
                className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
              >
                <option value="all">All locations</option>
                {locationFilterOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            {conditionFilterOptions.length > 0 && (
              <select
                value={conditionFilter}
                onChange={(e) => setConditionFilter(e.target.value)}
                aria-label="Filter by encounter condition"
                className="cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
              >
                <option value="all">All conditions</option>
                {hasStandardConditionRows && (
                  <option value="standard">Standard (Any)</option>
                )}
                {conditionFilterOptions.map((cond) => (
                  <option key={cond.key} value={cond.key}>
                    {cond.label}
                  </option>
                ))}
              </select>
            )}

            {dupesClauseActive && (
              <button
                type="button"
                onClick={() => setNewSpeciesOnly((prev) => !prev)}
                aria-pressed={newSpeciesOnly}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                  newSpeciesOnly
                    ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                New species only
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">
                    <button
                      type="button"
                      onClick={() => handleToggleSort("pokemon")}
                      className="inline-flex cursor-pointer items-center gap-1 transition hover:text-slate-800"
                    >
                      <span>Pokémon</span>
                      {renderSortIcon("pokemon")}
                    </button>
                  </th>
                  <th className="py-2.5 pr-4 font-medium">
                    <button
                      type="button"
                      onClick={() => handleToggleSort("location")}
                      className="inline-flex cursor-pointer items-center gap-1 transition hover:text-slate-800"
                    >
                      <span>Location</span>
                      {renderSortIcon("location")}
                    </button>
                  </th>
                  <th className="py-2.5 pr-4 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleToggleSort("minLevel")}
                      className="inline-flex cursor-pointer items-center gap-1 transition hover:text-slate-800"
                    >
                      <span>Min. Level</span>
                      {renderSortIcon("minLevel")}
                    </button>
                  </th>
                  <th className="py-2.5 pr-4 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleToggleSort("maxLevel")}
                      className="inline-flex cursor-pointer items-center gap-1 transition hover:text-slate-800"
                    >
                      <span>Max Level</span>
                      {renderSortIcon("maxLevel")}
                    </button>
                  </th>
                  <th className="py-2.5 pr-4 font-medium">Conditions</th>
                  <th className="py-2.5 pr-4 font-medium">
                    <button
                      type="button"
                      onClick={() => handleToggleSort("rate")}
                      className="inline-flex cursor-pointer items-center gap-1 transition hover:text-slate-800"
                    >
                      <span>Rate</span>
                      {renderSortIcon("rate")}
                    </button>
                  </th>
                  {dupesClauseActive && (
                    <th className="py-2.5 font-medium">With the dupes clause</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {filteredAndSortedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={dupesClauseActive ? 7 : 6}
                      className="py-8 text-center text-xs text-slate-500"
                    >
                      No wild Pokémon match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredAndSortedRows.map((row, idx) => {
                    const prevRow = idx > 0 ? filteredAndSortedRows[idx - 1] : null;
                    const isSectionBreak =
                      prevRow !== null &&
                      (sortKey === "default" || sortKey === "location") &&
                      prevRow.method !== row.method;
                    const rowBorderClass =
                      idx === 0
                        ? ""
                        : isSectionBreak
                          ? "border-t-2 border-slate-300/90"
                          : "border-t border-slate-100";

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

                    return (
                      <tr
                        key={row.key}
                        className={`${rowBorderClass} align-middle transition hover:bg-slate-50/70`}
                      >
                        <td className="py-3 pr-4 whitespace-nowrap">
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
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${row.locationInfo.badgeClass}`}
                            >
                              {row.locationInfo.label}
                            </span>
                            {row.locationInfo.annotation && (
                              <span className="text-xs text-slate-500">
                                {row.locationInfo.annotation}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap tabular-nums text-slate-700">
                          {row.minLevel}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap tabular-nums text-slate-700">
                          {row.maxLevel}
                        </td>
                        <td className="py-3 pr-4">
                          {row.conditions.length === 0 ? (
                            <span className="text-xs text-slate-400">Any</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {row.conditions.map((cond) => (
                                <span
                                  key={cond.key}
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${cond.badgeClass}`}
                                >
                                  {cond.label}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap tabular-nums text-slate-700">
                          {formatRate(row.rate)}
                        </td>
                        {dupesClauseActive && (
                          <td className="py-3 whitespace-nowrap">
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
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Trainers card */}
      {trainers.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">Trainers</h2>
            {onOpenCalcForRoute && (
              <button
                type="button"
                onClick={() =>
                  onOpenCalcForRoute(location.name, visibleTrainerIds)
                }
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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

          <div className="overflow-x-auto">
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
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenCalcForRoute) {
                              onOpenCalcForRoute(
                                location.name,
                                visibleTrainerIds,
                                trainerId,
                              );
                            } else {
                              onOpenTab("trainer", trainerId, trainerLabel);
                            }
                          }}
                          title={
                            onOpenCalcForRoute
                              ? `Open ${location.name} calc at ${trainerLabel}`
                              : undefined
                          }
                          className="cursor-pointer font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          {trainerLabel}
                        </button>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {teamSummary || "—"}
                      </td>
                      <td className="py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {isBeaten ? (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleTrainerBeaten(trainerId, false)
                              }
                              title="Click to mark as unbeaten"
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Beaten
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleTrainerBeaten(trainerId, true)
                              }
                              className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              Mark as beaten
                            </button>
                          )}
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
