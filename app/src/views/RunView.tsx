import { memo, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Check, Pencil, Plus, Search, X } from "lucide-react";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { BossVsSprite } from "../components/TrainerSprite";
import { getNextBoss, type DerivedDexIndex } from "../data/dex";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import {
  KNOWN_RULES,
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
  type CustomLocation,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
  type TabKind,
} from "../types/run";

export interface RunViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onSetPokemonStatus: (
    locationId: string,
    status: PokemonStatus,
    deathNote?: string,
  ) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onAddCustomLocation: (location: CustomLocation) => void;
  onRemoveCustomLocation: (locationId: string) => void;
}

interface EncounterRowItem {
  locationId: string;
  locationName: string;
  isStarter: boolean;
  hasBundleLocation: boolean;
  isCustomAdded: boolean;
  record: EncounterRecord | undefined;
}

// Stable reference so memos keyed on the list survive re-renders.
const NO_CUSTOM_LOCATIONS: CustomLocation[] = [];

function makeCustomLocationId(name: string, existingIds: ReadonlySet<string>): string {
  const baseSlug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "location";
  let candidate = `custom:${baseSlug}`;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `custom:${baseSlug}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

interface BossTypeStyle {
  cardTint: string;
  badgeBg: string;
  ring: string;
}

const DEFAULT_BOSS_TYPE_STYLE: BossTypeStyle = {
  cardTint:
    "border-indigo-200 bg-gradient-to-br from-indigo-50/85 via-slate-50/50 to-indigo-100/60",
  badgeBg: "#4f46e5",
  ring: "ring-indigo-500",
};

// Official PokémonDB type palette
const BOSS_TYPE_STYLES: Record<string, BossTypeStyle> = {
  normal: {
    cardTint:
      "border-stone-300/90 bg-gradient-to-br from-stone-50 via-stone-50/70 to-stone-200/50",
    badgeBg: "#aaaa99",
    ring: "ring-[#aaaa99]",
  },
  fire: {
    cardTint:
      "border-orange-200 bg-gradient-to-br from-orange-50/85 via-orange-50/40 to-amber-100/60",
    badgeBg: "#ff4422",
    ring: "ring-[#ff4422]",
  },
  water: {
    cardTint:
      "border-blue-200 bg-gradient-to-br from-sky-50/85 via-blue-50/40 to-blue-100/60",
    badgeBg: "#3399ff",
    ring: "ring-[#3399ff]",
  },
  grass: {
    cardTint:
      "border-emerald-200 bg-gradient-to-br from-emerald-50/85 via-emerald-50/40 to-green-100/60",
    badgeBg: "#77cc55",
    ring: "ring-[#77cc55]",
  },
  electric: {
    cardTint:
      "border-amber-200 bg-gradient-to-br from-amber-50/85 via-yellow-50/40 to-amber-100/60",
    badgeBg: "#ffcc33",
    ring: "ring-[#ffcc33]",
  },
  ice: {
    cardTint:
      "border-cyan-200 bg-gradient-to-br from-cyan-50/85 via-sky-50/40 to-cyan-100/60",
    badgeBg: "#66ccff",
    ring: "ring-[#66ccff]",
  },
  fighting: {
    cardTint:
      "border-red-200 bg-gradient-to-br from-red-50/85 via-rose-50/40 to-red-100/60",
    badgeBg: "#bb5544",
    ring: "ring-[#bb5544]",
  },
  poison: {
    cardTint:
      "border-purple-200 bg-gradient-to-br from-purple-50/85 via-purple-50/40 to-fuchsia-100/60",
    badgeBg: "#aa5599",
    ring: "ring-[#aa5599]",
  },
  ground: {
    cardTint:
      "border-amber-300 bg-gradient-to-br from-yellow-50/85 via-amber-50/40 to-orange-100/55",
    badgeBg: "#ddbb55",
    ring: "ring-[#ddbb55]",
  },
  flying: {
    cardTint:
      "border-sky-200 bg-gradient-to-br from-sky-50/85 via-indigo-50/35 to-sky-100/60",
    badgeBg: "#8899ff",
    ring: "ring-[#8899ff]",
  },
  psychic: {
    cardTint:
      "border-pink-200 bg-gradient-to-br from-pink-50/85 via-pink-50/40 to-rose-100/60",
    badgeBg: "#ff5599",
    ring: "ring-[#ff5599]",
  },
  bug: {
    cardTint:
      "border-lime-200 bg-gradient-to-br from-lime-50/85 via-lime-50/40 to-emerald-100/55",
    badgeBg: "#aabb22",
    ring: "ring-[#aabb22]",
  },
  rock: {
    cardTint:
      "border-stone-300/90 bg-gradient-to-br from-stone-50 via-amber-50/40 to-amber-100/55",
    badgeBg: "#bbaa66",
    ring: "ring-[#bbaa66]",
  },
  ghost: {
    cardTint:
      "border-violet-200 bg-gradient-to-br from-violet-50/85 via-violet-50/40 to-purple-100/60",
    badgeBg: "#6666bb",
    ring: "ring-[#6666bb]",
  },
  dragon: {
    cardTint:
      "border-indigo-300 bg-gradient-to-br from-indigo-50/85 via-indigo-50/40 to-violet-100/60",
    badgeBg: "#7766ee",
    ring: "ring-[#7766ee]",
  },
  dark: {
    cardTint:
      "border-slate-300 bg-gradient-to-br from-slate-100/90 via-slate-100/60 to-slate-200/70",
    badgeBg: "#775544",
    ring: "ring-[#775544]",
  },
  steel: {
    cardTint:
      "border-slate-300 bg-gradient-to-br from-slate-50 via-zinc-100/60 to-slate-200/55",
    badgeBg: "#aaaabb",
    ring: "ring-[#aaaabb]",
  },
  fairy: {
    cardTint:
      "border-rose-200 bg-gradient-to-br from-rose-50/85 via-pink-50/40 to-fuchsia-100/55",
    badgeBg: "#ee99ee",
    ring: "ring-[#ee99ee]",
  },
};

function getBossTypeStyle(specialtyType: string | null): BossTypeStyle {
  if (!specialtyType) {
    return DEFAULT_BOSS_TYPE_STYLE;
  }
  return (
    BOSS_TYPE_STYLES[specialtyType.trim().toLowerCase()] ??
    DEFAULT_BOSS_TYPE_STYLE
  );
}

function formatSpecialty(specialtyType: string | null, trainerClass: string): string {
  if (specialtyType && specialtyType.trim().length > 0) {
    const trimmed = specialtyType.trim();
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  return trainerClass;
}

function formatRuleLabel(ruleId: string): string {
  return KNOWN_RULES[ruleId]?.label ?? ruleId;
}

/**
 * Primary run overview tab: summary header, rules editor, boss progression grid,
 * and story-order Nuzlocke encounter log.
 */
function RunViewImpl({
  bundle,
  dexIndex,
  run,
  onOpenTab,
  onOpenEncounterModal,
  onSetPokemonStatus,
  onToggleTrainerBeaten,
  onAddCustomLocation,
  onRemoveCustomLocation,
}: RunViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const [showAllBosses, setShowAllBosses] = useState(false);
  const [encounterFilter, setEncounterFilter] = useState<"story" | "open">("story");
  const [locationSearch, setLocationSearch] = useState("");
  const [isAddingLocation, setIsAddingLocation] = useState(false);
  const [customLocationInput, setCustomLocationInput] = useState("");
  const [addLocationError, setAddLocationError] = useState<string | null>(null);
  const [lastAddedLocation, setLastAddedLocation] = useState<CustomLocation | null>(
    null,
  );

  const customLocations = run.customLocations ?? NO_CUSTOM_LOCATIONS;

  const encounterRows = useMemo<EncounterRowItem[]>(() => {
    const customIdSet = new Set(customLocations.map((loc) => loc.id));
    const includedIds = new Set<string>();

    const hasBundleStarter = dexIndex.storyLocations.some(
      ({ id, location }) => id === BUNDLE_STARTER_LOCATION_ID && location.is_encounter_area,
    );
    const rows: EncounterRowItem[] = hasBundleStarter
      ? []
      : [
          {
            locationId: STARTER_LOCATION_ID,
            locationName: "Starter",
            isStarter: true,
            hasBundleLocation: false,
            isCustomAdded: false,
            record: run.encounters[STARTER_LOCATION_ID],
          },
        ];
    if (!hasBundleStarter) {
      includedIds.add(STARTER_LOCATION_ID);
    }

    for (const { id, location } of dexIndex.storyLocations) {
      const isAdded = customIdSet.has(id);
      const hasLoggedEncounter = id in run.encounters;
      if (!location.is_encounter_area && !isAdded && !hasLoggedEncounter) {
        continue;
      }
      includedIds.add(id);
      rows.push({
        locationId: id,
        locationName: location.name,
        isStarter: id === BUNDLE_STARTER_LOCATION_ID,
        hasBundleLocation: true,
        isCustomAdded: !location.is_encounter_area && isAdded,
        record: run.encounters[id],
      });
    }

    // Append any non-story bundle locations or user-defined custom locations
    for (const customLoc of customLocations) {
      if (includedIds.has(customLoc.id)) {
        continue;
      }
      const bundleLoc = bundle.locations[customLoc.id];
      includedIds.add(customLoc.id);
      rows.push({
        locationId: customLoc.id,
        locationName: bundleLoc?.name ?? customLoc.name,
        isStarter: false,
        hasBundleLocation: Boolean(bundleLoc),
        isCustomAdded: true,
        record: run.encounters[customLoc.id],
      });
    }

    // Also include any logged encounters on locations not otherwise listed
    for (const [id, record] of Object.entries(run.encounters)) {
      if (includedIds.has(id)) {
        continue;
      }
      const bundleLoc = bundle.locations[id];
      includedIds.add(id);
      rows.push({
        locationId: id,
        locationName: bundleLoc?.name ?? id,
        isStarter: isStarterLocationId(id),
        hasBundleLocation: Boolean(bundleLoc),
        isCustomAdded: false,
        record,
      });
    }

    return rows;
  }, [bundle.locations, customLocations, dexIndex.storyLocations, run.encounters]);

  const availableNamedLocations = useMemo(() => {
    const shownIds = new Set(encounterRows.map((row) => row.locationId));
    return Object.entries(bundle.locations)
      .filter(([id, loc]) => !loc.is_encounter_area && !shownIds.has(id))
      .map(([id, loc]) => ({
        id,
        name: loc.name,
        storyOrder: loc.story_order,
      }))
      .sort(
        (a, b) =>
          (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) ||
          a.name.localeCompare(b.name),
      );
  }, [bundle.locations, encounterRows]);

  const handleQuickAddNamedLocation = (location: CustomLocation): void => {
    onAddCustomLocation(location);
    setAddLocationError(null);
    setLastAddedLocation(location);
  };

  const submitCustomLocation = (openModalAfter: boolean): void => {
    const trimmed = customLocationInput.trim();
    if (!trimmed) {
      setAddLocationError("Enter a location name.");
      return;
    }

    const normalized = trimmed.toLowerCase();

    // If the name matches an available non-encounter bundle location (e.g. "Jubilife City"), link to it
    const matchingAvailable = availableNamedLocations.find(
      (loc) => loc.name.toLowerCase() === normalized,
    );
    if (matchingAvailable) {
      const added: CustomLocation = {
        id: matchingAvailable.id,
        name: matchingAvailable.name,
      };
      onAddCustomLocation(added);
      setCustomLocationInput("");
      setAddLocationError(null);
      if (openModalAfter) {
        setLastAddedLocation(null);
        setIsAddingLocation(false);
        onOpenEncounterModal(added.id);
      } else {
        setLastAddedLocation(added);
      }
      return;
    }

    // Prevent exact duplicate names already in the encounters table
    const duplicateRow = encounterRows.find(
      (row) => row.locationName.toLowerCase() === normalized,
    );
    if (duplicateRow) {
      setAddLocationError(
        `"${duplicateRow.locationName}" is already in the table. Use a distinct name like "${duplicateRow.locationName} (Egg)" for a separate encounter.`,
      );
      return;
    }

    const existingIds = new Set<string>([
      ...Object.keys(bundle.locations),
      ...encounterRows.map((row) => row.locationId),
      ...customLocations.map((loc) => loc.id),
    ]);
    const added: CustomLocation = {
      id: makeCustomLocationId(trimmed, existingIds),
      name: trimmed,
    };
    onAddCustomLocation(added);
    setCustomLocationInput("");
    setAddLocationError(null);
    if (openModalAfter) {
      setLastAddedLocation(null);
      setIsAddingLocation(false);
      onOpenEncounterModal(added.id);
    } else {
      setLastAddedLocation(added);
    }
  };

  const handleCustomLocationFormSubmit = (
    event: FormEvent<HTMLFormElement>,
  ): void => {
    event.preventDefault();
    submitCustomLocation(false);
  };

  const { aliveCount, deadCount, openCount } = useMemo(() => {
    let alive = 0;
    let dead = 0;
    for (const record of Object.values(run.encounters)) {
      if (record.outcome !== "caught") {
        continue;
      }
      if (record.status === "dead") {
        dead += 1;
      } else {
        alive += 1;
      }
    }

    let open = 0;
    for (const row of encounterRows) {
      if (!row.record) {
        open += 1;
      }
    }

    return { aliveCount: alive, deadCount: dead, openCount: open };
  }, [encounterRows, run.encounters]);

  const displayedRows = useMemo(() => {
    const query = locationSearch.trim().toLowerCase();
    return encounterRows.filter((row) => {
      if (encounterFilter === "open" && row.record) {
        return false;
      }
      if (!query) {
        return true;
      }
      if (row.locationName.toLowerCase().includes(query)) {
        return true;
      }
      const record = row.record;
      if (!record) {
        return false;
      }
      if (record.nickname.trim().toLowerCase().includes(query)) {
        return true;
      }
      if (record.pokemonSlug) {
        const displayName =
          bundle.pokemon[record.pokemonSlug]?.display_name ?? record.pokemonSlug;
        if (displayName.toLowerCase().includes(query)) {
          return true;
        }
      }
      return false;
    });
  }, [bundle.pokemon, encounterFilter, encounterRows, locationSearch]);

  const hasNonGymBosses = dexIndex.bosses.length > dexIndex.gymLeaders.length;
  const displayedBosses = useMemo(() => {
    if (showAllBosses || dexIndex.gymLeaders.length === 0) {
      return dexIndex.bosses;
    }
    return dexIndex.gymLeaders;
  }, [dexIndex.bosses, dexIndex.gymLeaders, showAllBosses]);

  const nextBoss = useMemo(
    () => getNextBoss(dexIndex, run.beatenTrainers),
    [dexIndex, run.beatenTrainers],
  );

  return (
    <div className={isCompact ? "space-y-3" : "space-y-6"}>
      {/* Header row */}
      <header className={isCompact ? "space-y-1.5" : "space-y-3"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className={isCompact ? "space-y-0.5" : "space-y-1"}>
            <h1
              className={`font-bold tracking-tight text-slate-900 ${
                isCompact ? "text-xl" : "text-2xl sm:text-3xl"
              }`}
            >
              {run.name}
            </h1>
            <p className={isCompact ? "text-xs text-slate-500" : "text-sm text-slate-500"}>
              {aliveCount} alive, {deadCount} dead, {openCount} encounters open
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end">
            {run.rules.map((ruleId) => (
              <span
                key={ruleId}
                className={`inline-flex items-center rounded-full border border-slate-200 bg-white font-medium text-slate-700 ${
                  isCompact ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-xs"
                }`}
                title={KNOWN_RULES[ruleId]?.description}
              >
                {formatRuleLabel(ruleId)}
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* Gym leaders / Bosses card */}
      {displayedBosses.length > 0 && (
        <section
          className={`rounded-xl border border-slate-200 bg-white ${
            isCompact ? "p-3" : "p-4 sm:p-5"
          }`}
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-3 ${
              isCompact ? "mb-2.5" : "mb-4"
            }`}
          >
            <h2
              className={`font-bold text-slate-900 ${
                isCompact ? "text-sm" : "text-base"
              }`}
            >
              Gym leaders
            </h2>
            {hasNonGymBosses && dexIndex.gymLeaders.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
                <input
                  type="checkbox"
                  checked={showAllBosses}
                  onChange={(event) => setShowAllBosses(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
                />
                Show Elite Four &amp; Champion
              </label>
            )}
          </div>

          <div
            className={`grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 ${
              isCompact ? "gap-1.5" : "gap-2.5"
            }`}
          >
            {displayedBosses.map((boss) => {
              const isBeaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
              const isNext = !isBeaten && nextBoss?.id === boss.id;
              const specialtyLabel = formatSpecialty(
                boss.trainer.specialty_type,
                boss.trainer.trainer_class,
              );
              const typeStyle = getBossTypeStyle(boss.trainer.specialty_type);

              const cardClasses = isNext
                ? `border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)] hover:bg-[var(--ce-header-chip-hover)] ring-2 ring-offset-1 shadow-xs ${typeStyle.ring}`
                : isBeaten
                  ? "border-emerald-200/90 bg-gradient-to-br from-emerald-50/60 to-white text-slate-800 hover:border-emerald-300 hover:from-emerald-50"
                  : `${typeStyle.cardTint} text-slate-900 hover:brightness-[0.98]`;

              return (
                <div
                  key={boss.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenTab("trainer", boss.id, boss.trainer.name)}
                  onKeyDown={(event) => {
                    if (
                      event.target === event.currentTarget &&
                      (event.key === "Enter" || event.key === " ")
                    ) {
                      event.preventDefault();
                      onOpenTab("trainer", boss.id, boss.trainer.name);
                    }
                  }}
                  className={`group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-xl border text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isCompact
                      ? "min-h-[68px] px-2.5 py-2"
                      : "min-h-[92px] px-3.5 py-2.5"
                  } ${cardClasses}`}
                >
                  <BossVsSprite
                    meta={bundle.meta}
                    trainer={boss.trainer}
                    className={`absolute top-0 right-0 h-full w-20 sm:w-28 transition-opacity ${
                      isNext
                        ? "opacity-95 group-hover:opacity-100"
                        : isBeaten
                          ? "opacity-75 group-hover:opacity-90"
                          : "opacity-85 group-hover:opacity-100"
                    }`}
                  />

                  <div className="relative z-10 pr-11 sm:pr-16">
                    <div className="truncate text-sm font-bold">
                      {boss.trainer.name}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span
                        style={{
                          backgroundColor: typeStyle.badgeBg,
                          textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)",
                        }}
                        className="inline-flex items-center rounded-md border border-black/15 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase shadow-2xs"
                      >
                        {specialtyLabel}
                      </span>
                    </div>
                  </div>

                  <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                    {boss.trainer.level_cap !== null ? (
                      <span
                        className={`inline-flex items-baseline gap-1 text-xs font-extrabold tabular-nums ${
                          isNext ? "text-white" : "text-slate-800"
                        }`}
                      >
                        <span
                          className={`text-[10px] font-semibold tracking-wider uppercase ${
                            isNext ? "text-[var(--ce-header-muted)]" : "text-slate-500"
                          }`}
                        >
                          Cap
                        </span>
                        Lv. {boss.trainer.level_cap}
                      </span>
                    ) : (
                      <span />
                    )}

                    {isNext ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleTrainerBeaten(boss.id, true);
                          event.currentTarget.blur();
                        }}
                        title="Mark as defeated"
                        className="cursor-pointer rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase backdrop-blur-[2px] transition hover:bg-emerald-500/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        Next
                      </button>
                    ) : isBeaten ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleTrainerBeaten(boss.id, false);
                          event.currentTarget.blur();
                        }}
                        title="Mark as undefeated"
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-emerald-100/95 px-2 py-0.5 text-[10px] font-bold text-emerald-800 transition hover:bg-emerald-200 hover:text-emerald-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Defeated
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleTrainerBeaten(boss.id, true);
                          event.currentTarget.blur();
                        }}
                        title="Mark as defeated"
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-full border border-slate-900/15 bg-white/85 px-2 py-0.5 text-[10px] font-bold text-slate-700 opacity-0 backdrop-blur-[2px] transition group-hover:opacity-100 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Defeat
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Encounters card */}
      <section
        className={`rounded-xl border border-slate-200 bg-white ${
          isCompact ? "p-3" : "p-4 sm:p-5"
        }`}
      >
        <div
          className={`flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 ${
            isCompact ? "mb-2.5" : "mb-4"
          }`}
        >
          <h2
            className={`font-bold text-slate-900 ${
              isCompact ? "text-sm" : "text-base"
            }`}
          >
            Encounters
          </h2>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative w-full sm:w-auto">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                enterKeyHint="search"
                value={locationSearch}
                onChange={(event) => setLocationSearch(event.target.value)}
                placeholder="Search locations..."
                aria-label="Search locations"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 sm:py-1.5 pr-7 pl-8 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 transition sm:w-44 sm:focus:w-56 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
              {locationSearch && (
                <button
                  type="button"
                  onClick={() => setLocationSearch("")}
                  aria-label="Clear location search"
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 sm:p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsAddingLocation((prev) => !prev);
                  setAddLocationError(null);
                }}
                className={`inline-flex min-h-[36px] sm:min-h-0 items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isAddingLocation
                    ? "border-indigo-200 bg-indigo-50 text-indigo-800"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add location
              </button>

              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
                role="group"
                aria-label="Encounter filter"
              >
                <button
                  type="button"
                  onClick={() => setEncounterFilter("story")}
                  className={`min-h-[32px] sm:min-h-0 rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    encounterFilter === "story"
                      ? "bg-[var(--ce-accent)] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Story order
                </button>
                <button
                  type="button"
                  onClick={() => setEncounterFilter("open")}
                  className={`min-h-[32px] sm:min-h-0 rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    encounterFilter === "open"
                      ? "bg-[var(--ce-accent)] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Open only
                </button>
              </div>
            </div>
          </div>
        </div>

        {isAddingLocation && (
          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Add encounter location
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Add a town or custom named area for unique encounters such as egg hatches or gifts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddingLocation(false);
                  setAddLocationError(null);
                  setLastAddedLocation(null);
                }}
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600"
                aria-label="Close add location panel"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {availableNamedLocations.length > 0 && (
              <div className="mt-3">
                <span className="block text-[11px] font-medium text-slate-600">
                  Named towns &amp; cities in {bundle.meta.name}
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {availableNamedLocations.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() =>
                        handleQuickAddNamedLocation({
                          id: loc.id,
                          name: loc.name,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                    >
                      <Plus className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                      {loc.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form
              onSubmit={handleCustomLocationFormSubmit}
              className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
            >
              <label htmlFor="custom-location-name" className="sr-only">
                Custom location name
              </label>
              <input
                id="custom-location-name"
                type="text"
                value={customLocationInput}
                onChange={(event) => {
                  setCustomLocationInput(event.target.value);
                  if (addLocationError) setAddLocationError(null);
                }}
                placeholder="Or enter any location (e.g. Jubilife City, Solaceon Town, Hearthome City (Egg))..."
                className="w-full sm:min-w-[220px] sm:flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                <button
                  type="submit"
                  className="min-h-[38px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 cursor-pointer"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => submitCustomLocation(true)}
                  className="min-h-[38px] sm:min-h-0 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-800 cursor-pointer"
                >
                  Add &amp; log
                </button>
              </div>
            </form>

            {addLocationError && (
              <p className="mt-2 text-xs font-medium text-rose-600">
                {addLocationError}
              </p>
            )}

            {lastAddedLocation && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-900">
                <span>
                  Added <span className="font-semibold">{lastAddedLocation.name}</span> to your encounters table.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = lastAddedLocation.id;
                    setLastAddedLocation(null);
                    setIsAddingLocation(false);
                    onOpenEncounterModal(targetId);
                  }}
                  className="font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900"
                >
                  Log encounter now
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mobile Encounter Rows (< sm) — zero horizontal scrolling */}
        <div className="divide-y divide-slate-100 sm:hidden">
          {displayedRows.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              {locationSearch.trim()
                ? `No encounters matching "${locationSearch.trim()}".`
                : "All story encounters have been logged."}
            </div>
          ) : (
            displayedRows.map((row) => {
              const record = row.record;
              const pokemon =
                record?.pokemonSlug !== null && record?.pokemonSlug !== undefined
                  ? bundle.pokemon[record.pokemonSlug]
                  : undefined;
              const speciesDisplay =
                pokemon?.display_name ?? record?.pokemonSlug ?? "";
              const trimmedNickname = record?.nickname.trim() ?? "";

              const locationTitle =
                row.isStarter || !row.hasBundleLocation ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <span className="truncate">{row.locationName}</span>
                    {row.isCustomAdded && (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        Custom
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab("location", row.locationId, row.locationName)
                      }
                      className="truncate text-left text-sm font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
                    >
                      {row.locationName}
                    </button>
                    {row.isCustomAdded && (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        Added
                      </span>
                    )}
                  </span>
                );

              if (!record) {
                return (
                  <div
                    key={`mobile-${row.locationId}`}
                    className="flex items-center justify-between gap-2.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">{locationTitle}</div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenEncounterModal(row.locationId)}
                        className="inline-flex min-h-[34px] items-center rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition active:scale-95"
                      >
                        Log
                      </button>
                      {row.isCustomAdded && (
                        <button
                          type="button"
                          onClick={() => onRemoveCustomLocation(row.locationId)}
                          aria-label={`Remove ${row.locationName}`}
                          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const statusBadge =
                record.outcome === "caught" ? (
                  record.status === "dead" ? (
                    <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                      Dead{record.level !== null ? ` · Lv.${record.level}` : ""}
                    </span>
                  ) : record.status === "party" ? (
                    <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
                      Party{record.level !== null ? ` · Lv.${record.level}` : ""}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      Box{record.level !== null ? ` · Lv.${record.level}` : ""}
                    </span>
                  )
                ) : (
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                    {record.outcome === "missed" ? "Missed" : "Skipped"}
                  </span>
                );

              return (
                <div
                  key={`mobile-${row.locationId}`}
                  className="space-y-2 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">{locationTitle}</div>
                    {statusBadge}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {record.outcome === "caught" && record.pokemonSlug ? (
                      <div className="flex min-w-0 items-center gap-1.5 text-sm">
                        {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                          {trimmedNickname && (
                            <span className="truncate font-semibold text-slate-900">
                              {trimmedNickname}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onOpenTab(
                                "pokemon",
                                record.pokemonSlug!,
                                speciesDisplay,
                              )
                            }
                            className={`truncate text-indigo-700 underline decoration-indigo-300 underline-offset-2 ${
                              trimmedNickname ? "text-xs font-normal" : "font-semibold"
                            }`}
                          >
                            {speciesDisplay}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">
                        {record.outcome === "missed"
                          ? "Missed encounter"
                          : "Skipped encounter"}
                        {speciesDisplay ? ` (${speciesDisplay})` : ""}
                      </span>
                    )}

                    <div className="flex shrink-0 items-center gap-1.5">
                      {record.outcome === "caught" && record.status !== "dead" && (
                        <button
                          type="button"
                          onClick={() =>
                            onSetPokemonStatus(
                              row.locationId,
                              record.status === "party" ? "box" : "party",
                            )
                          }
                          className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition active:bg-slate-100"
                        >
                          {record.status === "party" ? "Box" : "Party"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenEncounterModal(row.locationId)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition active:bg-slate-100"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        Edit
                      </button>
                    </div>
                  </div>

                  {record.outcome === "caught" &&
                    record.status === "dead" &&
                    record.deathNote.trim() && (
                      <p className="text-xs text-rose-700/90">
                        {record.deathNote.trim()}
                      </p>
                    )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop / Tablet Table (sm+) */}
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
              {displayedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={3}
                    className="py-8 text-center text-sm text-slate-500"
                  >
                    {locationSearch.trim()
                      ? `No encounters matching "${locationSearch.trim()}".`
                      : "All story encounters have been logged."}
                  </td>
                </tr>
              ) : (
                displayedRows.map((row) => {
                  const record = row.record;
                  const pokemon =
                    record?.pokemonSlug !== null && record?.pokemonSlug !== undefined
                      ? bundle.pokemon[record.pokemonSlug]
                      : undefined;
                  const speciesDisplay =
                    pokemon?.display_name ?? record?.pokemonSlug ?? "";
                  const trimmedNickname = record?.nickname.trim() ?? "";

                  return (
                    <tr key={row.locationId} className="align-middle">
                      <td className="py-3 pr-4 whitespace-nowrap">
                        {row.isStarter || !row.hasBundleLocation ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                            <span>{row.locationName}</span>
                            {row.isCustomAdded && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                Custom
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenTab("location", row.locationId, row.locationName)
                              }
                              className="font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              {row.locationName}
                            </button>
                            {row.isCustomAdded && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                Added
                              </span>
                            )}
                          </span>
                        )}
                      </td>

                      <td className="py-3 pr-4">
                        {!record ? (
                          <span className="font-semibold text-slate-900">Open</span>
                        ) : record.outcome === "caught" && record.pokemonSlug ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
                            {trimmedNickname && (
                              <span className="font-semibold text-slate-900">
                                {trimmedNickname}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onOpenTab(
                                  "pokemon",
                                  record.pokemonSlug!,
                                  speciesDisplay,
                                )
                              }
                              className={`text-indigo-700 underline decoration-indigo-300 underline-offset-2 transition hover:text-indigo-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                                trimmedNickname ? "font-normal" : "font-semibold"
                              }`}
                            >
                              {speciesDisplay}
                            </button>
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            {record.outcome === "missed" ? "Missed" : "Skipped"}
                            {speciesDisplay ? ` (${speciesDisplay})` : ""}
                          </span>
                        )}
                      </td>

                      <td className="py-3">
                        {!record ? (
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenEncounterModal(row.locationId)}
                              className="inline-flex items-center rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              Log encounter
                            </button>
                            {row.isCustomAdded && (
                              <button
                                type="button"
                                onClick={() => onRemoveCustomLocation(row.locationId)}
                                title={`Remove ${row.locationName} from encounters table`}
                                aria-label={`Remove ${row.locationName}`}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                                Remove
                              </button>
                            )}
                          </div>
                        ) : record.outcome === "caught" ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {record.status === "dead" ? (
                              <span className="font-medium text-red-700">
                                Dead
                                {record.level !== null
                                  ? ` at Lv. ${record.level}`
                                  : ""}
                                {record.deathNote.trim()
                                  ? `, ${record.deathNote.trim()}`
                                  : ""}
                              </span>
                            ) : (
                              <span className="text-slate-700">
                                {record.status === "party"
                                  ? "In party"
                                  : "In box"}
                                {record.level !== null
                                  ? `, Lv. ${record.level}`
                                  : ""}
                              </span>
                            )}

                            <div className="flex items-center gap-1.5">
                              {record.status !== "dead" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSetPokemonStatus(
                                      row.locationId,
                                      record.status === "party" ? "box" : "party",
                                    )
                                  }
                                  className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                >
                                  {record.status === "party" ? "Box" : "Party"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenEncounterModal(row.locationId)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                Edit
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-slate-400">
                              {record.outcome === "missed"
                                ? "Missed encounter"
                                : "Skipped encounter"}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenEncounterModal(row.locationId)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              Edit
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const RunView = memo(RunViewImpl);
