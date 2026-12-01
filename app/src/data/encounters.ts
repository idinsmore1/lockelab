import { formatMethodName } from "./dex";
import type { EncounterEntry, GameBundle } from "../types/bundle";

export interface ConditionBadge {
  key: string;
  label: string;
  badgeClass: string;
}

export interface LocationMethodInfo {
  method: string;
  groupKey: string;
  label: string;
  annotation: string | null;
  badgeClass: string;
  sortOrder: number;
}

export interface AggregatedWildRow {
  key: string;
  method: string;
  locationInfo: LocationMethodInfo;
  pokemonId: string;
  displayName: string;
  minLevel: number;
  maxLevel: number;
  rate: number;
  conditions: ConditionBadge[];
}

export interface LocationFilterOption {
  value: string;
  label: string;
}

const HIDDEN_CONDITIONS = new Set(["radar-off", "swarm-no", "slot2-none"]);

const METHOD_ORDER = [
  "grass",
  "walk",
  "dark-grass",
  "cave",
  "surf",
  "old-rod",
  "good-rod",
  "super-rod",
  "rock-smash",
  "headbutt",
  "swarm",
  "poke-radar",
  "gift",
  "gift-egg",
  "only-one",
  "roaming-grass",
  "roaming-water",
];

const GBA_SLOT_GAMES: Record<string, { name: string; badgeClass: string }> = {
  ruby: {
    name: "Ruby",
    badgeClass: "border-red-200 bg-red-50 text-red-700",
  },
  sapphire: {
    name: "Sapphire",
    badgeClass: "border-blue-200 bg-blue-50 text-blue-700",
  },
  emerald: {
    name: "Emerald",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  firered: {
    name: "FireRed",
    badgeClass: "border-orange-200 bg-orange-50 text-orange-700",
  },
  leafgreen: {
    name: "LeafGreen",
    badgeClass: "border-green-200 bg-green-50 text-green-700",
  },
};

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function getMethodSortOrder(method: string): number {
  const idx = METHOD_ORDER.indexOf(method);
  return idx === -1 ? METHOD_ORDER.length : idx;
}

/**
 * Maps a raw encounter method key (e.g. "old-rod", "grass") into a harmonized
 * Location badge label, optional annotation (e.g. "Old Rod"), and color classes.
 */
export function getLocationMethodInfo(method: string): LocationMethodInfo {
  const sortOrder = getMethodSortOrder(method);

  switch (method) {
    case "grass":
    case "walk":
      return {
        method,
        groupKey: "grass",
        label: "Grass",
        annotation: null,
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
        sortOrder,
      };
    case "dark-grass":
      return {
        method,
        groupKey: "grass",
        label: "Grass",
        annotation: "Dark Grass",
        badgeClass: "border-emerald-300 bg-emerald-100 text-emerald-900",
        sortOrder,
      };
    case "cave":
      return {
        method,
        groupKey: "cave",
        label: "Cave",
        annotation: null,
        badgeClass: "border-stone-300 bg-stone-100 text-stone-700",
        sortOrder,
      };
    case "surf":
      return {
        method,
        groupKey: "surf",
        label: "Surf",
        annotation: null,
        badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
        sortOrder,
      };
    case "old-rod":
      return {
        method,
        groupKey: "fishing",
        label: "Fishing",
        annotation: "Old Rod",
        badgeClass: "border-blue-200 bg-blue-50 text-blue-800",
        sortOrder,
      };
    case "good-rod":
      return {
        method,
        groupKey: "fishing",
        label: "Fishing",
        annotation: "Good Rod",
        badgeClass: "border-blue-200 bg-blue-50 text-blue-800",
        sortOrder,
      };
    case "super-rod":
      return {
        method,
        groupKey: "fishing",
        label: "Fishing",
        annotation: "Super Rod",
        badgeClass: "border-blue-200 bg-blue-50 text-blue-800",
        sortOrder,
      };
    case "rock-smash":
      return {
        method,
        groupKey: "rock-smash",
        label: "Rock Smash",
        annotation: null,
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
        sortOrder,
      };
    case "headbutt":
      return {
        method,
        groupKey: "headbutt",
        label: "Headbutt",
        annotation: null,
        badgeClass: "border-lime-200 bg-lime-50 text-lime-800",
        sortOrder,
      };
    case "swarm":
      return {
        method,
        groupKey: "swarm",
        label: "Swarm",
        annotation: null,
        badgeClass: "border-purple-200 bg-purple-50 text-purple-800",
        sortOrder,
      };
    case "poke-radar":
      return {
        method,
        groupKey: "poke-radar",
        label: "Poké Radar",
        annotation: null,
        badgeClass: "border-teal-200 bg-teal-50 text-teal-800",
        sortOrder,
      };
    case "gift":
      return {
        method,
        groupKey: "gift",
        label: "Gift",
        annotation: null,
        badgeClass: "border-violet-200 bg-violet-50 text-violet-800",
        sortOrder,
      };
    case "gift-egg":
      return {
        method,
        groupKey: "gift",
        label: "Gift",
        annotation: "Egg",
        badgeClass: "border-violet-200 bg-violet-50 text-violet-800",
        sortOrder,
      };
    case "only-one":
      return {
        method,
        groupKey: "static",
        label: "Static",
        annotation: null,
        badgeClass: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
        sortOrder,
      };
    case "roaming-grass":
      return {
        method,
        groupKey: "roaming",
        label: "Roaming",
        annotation: "Grass",
        badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
        sortOrder,
      };
    case "roaming-water":
      return {
        method,
        groupKey: "roaming",
        label: "Roaming",
        annotation: "Water",
        badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
        sortOrder,
      };
    default:
      return {
        method,
        groupKey: method,
        label: formatMethodName(method),
        annotation: null,
        badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
        sortOrder,
      };
  }
}

/**
 * Formats a raw PokeAPI condition string into a color-coded badge,
 * or returns null for default/negative conditions that should be hidden.
 */
export function formatConditionBadge(raw: string): ConditionBadge | null {
  if (HIDDEN_CONDITIONS.has(raw)) {
    return null;
  }

  switch (raw) {
    case "time-morning":
      return {
        key: raw,
        label: "Morning",
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
      };
    case "time-day":
      return {
        key: raw,
        label: "Day",
        badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
      };
    case "time-night":
      return {
        key: raw,
        label: "Night",
        badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
      };
    case "radar-on":
      return {
        key: raw,
        label: "Poké Radar",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
    case "swarm-yes":
      return {
        key: raw,
        label: "Swarm",
        badgeClass: "border-purple-200 bg-purple-50 text-purple-800",
      };
    default:
      break;
  }

  if (raw.startsWith("slot2-")) {
    const gameKey = raw.slice("slot2-".length);
    const known = GBA_SLOT_GAMES[gameKey];
    return {
      key: raw,
      label: `GBA Slot: ${known ? known.name : toTitleCase(gameKey)}`,
      badgeClass:
        known?.badgeClass ?? "border-rose-200 bg-rose-50 text-rose-700",
    };
  }

  if (raw.startsWith("weekday-")) {
    return {
      key: raw,
      label: toTitleCase(raw.slice("weekday-".length)),
      badgeClass: "border-teal-200 bg-teal-50 text-teal-800",
    };
  }

  if (raw.startsWith("story-progress-")) {
    return {
      key: raw,
      label: toTitleCase(raw.slice("story-progress-".length)),
      badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
    };
  }

  if (raw.startsWith("item-")) {
    return {
      key: raw,
      label: toTitleCase(raw.slice("item-".length)),
      badgeClass: "border-amber-200 bg-amber-50/70 text-amber-900",
    };
  }

  if (raw.startsWith("other-")) {
    return {
      key: raw,
      label: toTitleCase(raw.slice("other-".length)),
      badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
    };
  }

  return {
    key: raw,
    label: toTitleCase(raw),
    badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
  };
}

/**
 * Flattens all encounter methods for a location into a harmonized long-format
 * table, collapsing default conditions (`radar-off`, `swarm-no`, `slot2-none`)
 * and deduplicating redundant GBA-slot fallback entries.
 */
export function buildAggregatedWildRows(
  source: { encounters: Record<string, EncounterEntry[]> } | null | undefined,
  pokemonMap: GameBundle["pokemon"],
): AggregatedWildRow[] {
  if (!source) {
    return [];
  }

  const methods = Object.keys(source.encounters).sort(
    (a, b) => getMethodSortOrder(a) - getMethodSortOrder(b) || a.localeCompare(b),
  );

  const sectionsByMethod = new Map<string, Map<string, AggregatedWildRow>>();

  for (const method of methods) {
    const rawEntries = source.encounters[method] ?? [];
    const baseLocationInfo = getLocationMethodInfo(method);

    // Track `slot2-none` signatures so redundant `slot2-<game>` fallback rows
    // (where a non-matching GBA game falls back to the normal encounter) are omitted.
    const slot2NoneSignatures = new Set<string>();
    for (const entry of rawEntries) {
      if (
        entry.conditions.length === 1 &&
        entry.conditions[0] === "slot2-none"
      ) {
        slot2NoneSignatures.add(
          `${entry.pokemon_id}|${entry.min_level}|${entry.max_level}|${entry.rate}`,
        );
      }
    }

    for (const entry of rawEntries) {
      if (
        entry.conditions.length === 1 &&
        entry.conditions[0].startsWith("slot2-") &&
        entry.conditions[0] !== "slot2-none"
      ) {
        const sig = `${entry.pokemon_id}|${entry.min_level}|${entry.max_level}|${entry.rate}`;
        if (slot2NoneSignatures.has(sig)) {
          continue;
        }
      }

      const isSwarm = entry.conditions.includes("swarm-yes");
      const isPokeRadar = !isSwarm && entry.conditions.includes("radar-on");
      const sectionMethod = isSwarm
        ? "swarm"
        : isPokeRadar
          ? "poke-radar"
          : method;
      const locationInfo: LocationMethodInfo = isSwarm
        ? {
            ...getLocationMethodInfo("swarm"),
            annotation:
              method !== "grass" && method !== "walk"
                ? formatMethodName(method)
                : null,
          }
        : isPokeRadar
          ? {
              ...getLocationMethodInfo("poke-radar"),
              annotation:
                method !== "grass" && method !== "walk"
                  ? formatMethodName(method)
                  : null,
            }
          : baseLocationInfo;

      const rawConditions = isSwarm
        ? entry.conditions.filter((c) => c !== "swarm-yes")
        : isPokeRadar
          ? entry.conditions.filter((c) => c !== "radar-on")
          : entry.conditions;

      const badges = rawConditions
        .map(formatConditionBadge)
        .filter((badge): badge is ConditionBadge => badge !== null)
        .sort((a, b) => a.key.localeCompare(b.key));

      const condKey = badges.map((b) => b.key).join(",");
      const groupKey = `${sectionMethod}|${entry.pokemon_id}|${condKey}`;

      let grouped = sectionsByMethod.get(sectionMethod);
      if (!grouped) {
        grouped = new Map<string, AggregatedWildRow>();
        sectionsByMethod.set(sectionMethod, grouped);
      }

      const existing = grouped.get(groupKey);
      const displayName =
        pokemonMap[entry.pokemon_id]?.display_name ?? entry.pokemon_id;

      if (existing) {
        existing.minLevel = Math.min(existing.minLevel, entry.min_level);
        existing.maxLevel = Math.max(existing.maxLevel, entry.max_level);
        existing.rate += entry.rate;
      } else {
        grouped.set(groupKey, {
          key: groupKey,
          method: sectionMethod,
          locationInfo,
          pokemonId: entry.pokemon_id,
          displayName,
          minLevel: entry.min_level,
          maxLevel: entry.max_level,
          rate: entry.rate,
          conditions: badges,
        });
      }
    }
  }

  const orderedSectionKeys = Array.from(sectionsByMethod.keys()).sort(
    (a, b) => getMethodSortOrder(a) - getMethodSortOrder(b) || a.localeCompare(b),
  );

  const getConditionSortOrder = (conditions: ConditionBadge[]): number => {
    if (conditions.length === 0) return 0;
    const firstKey = conditions[0]?.key ?? "";
    if (firstKey === "time-morning") return 1;
    if (firstKey === "time-day") return 2;
    if (firstKey === "time-night") return 3;
    return 10;
  };

  const allRows: AggregatedWildRow[] = [];
  for (const sectionKey of orderedSectionKeys) {
    const grouped = sectionsByMethod.get(sectionKey);
    if (!grouped) continue;
    const values = Array.from(grouped.values());

    // Track each Pokémon's highest rate in this section so all condition variants
    // for the same species stay grouped together, ordered by max rate -> name -> condition.
    const maxRateByPokemon = new Map<string, number>();
    for (const row of values) {
      const prev = maxRateByPokemon.get(row.pokemonId) ?? -1;
      if (row.rate > prev) {
        maxRateByPokemon.set(row.pokemonId, row.rate);
      }
    }

    const sectionRows = values.sort((a, b) => {
      const maxRateDiff =
        (maxRateByPokemon.get(b.pokemonId) ?? b.rate) -
        (maxRateByPokemon.get(a.pokemonId) ?? a.rate);
      if (maxRateDiff !== 0) return maxRateDiff;

      const nameDiff = a.displayName.localeCompare(b.displayName);
      if (nameDiff !== 0) return nameDiff;

      const condOrderDiff =
        getConditionSortOrder(a.conditions) -
        getConditionSortOrder(b.conditions);
      if (condOrderDiff !== 0) return condOrderDiff;

      const condLabelDiff = a.conditions
        .map((c) => c.label)
        .join(",")
        .localeCompare(b.conditions.map((c) => c.label).join(","));
      if (condLabelDiff !== 0) return condLabelDiff;

      return b.rate - a.rate || a.minLevel - b.minLevel;
    });
    allRows.push(...sectionRows);
  }

  return allRows;
}

/**
 * Builds dropdown options for the Location filter, grouping fishing rods under
 * an "All Fishing" option alongside per-rod options when multiple rods exist.
 */
export function buildLocationFilterOptions(
  rows: AggregatedWildRow[],
): LocationFilterOption[] {
  const options: LocationFilterOption[] = [];
  const seenGroup = new Set<string>();
  const fishingMethods = new Map<string, LocationMethodInfo>();

  for (const row of rows) {
    if (row.locationInfo.groupKey === "fishing") {
      fishingMethods.set(row.method, row.locationInfo);
    }
  }

  for (const row of rows) {
    const { groupKey, label } = row.locationInfo;
    if (seenGroup.has(groupKey)) continue;
    seenGroup.add(groupKey);

    if (groupKey === "fishing") {
      options.push({ value: "group:fishing", label: "Fishing (All)" });
      const sortedRods = Array.from(fishingMethods.values()).sort(
        (a, b) => a.sortOrder - b.sortOrder,
      );
      for (const rod of sortedRods) {
        options.push({
          value: `method:${rod.method}`,
          label: `Fishing — ${rod.annotation ?? rod.label}`,
        });
      }
    } else {
      options.push({ value: `group:${groupKey}`, label });
    }
  }

  return options;
}

export function matchesLocationFilter(
  row: AggregatedWildRow,
  filterValue: string,
): boolean {
  if (!filterValue || filterValue === "all") return true;
  if (filterValue.startsWith("group:")) {
    return row.locationInfo.groupKey === filterValue.slice("group:".length);
  }
  if (filterValue.startsWith("method:")) {
    return row.method === filterValue.slice("method:".length);
  }
  return true;
}
