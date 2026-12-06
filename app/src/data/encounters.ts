import { formatMethodName } from "./dex";
import { titleCaseSlug } from "./format";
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

export interface PivotedTimeRate {
  rate: number;
  boosted: boolean;
}

export interface PivotedSpeciesRow {
  key: string;
  method: string;
  locationInfo: LocationMethodInfo;
  pokemonId: string;
  displayName: string;
  minLevel: number;
  maxLevel: number;
  morning: PivotedTimeRate | null;
  day: PivotedTimeRate | null;
  night: PivotedTimeRate | null;
  baseRate: number;
  peakRate: number;
  notes: string[];
}

export interface PivotedMethodSection {
  method: string;
  locationInfo: LocationMethodInfo;
  title: string;
  hasTimeSplit: boolean;
  rows: PivotedSpeciesRow[];
}

export interface LocationFilterOption {
  value: string;
  label: string;
}

const HIDDEN_CONDITIONS = new Set(["radar-off", "swarm-no", "slot2-none"]);
const DEFAULT_BADGE_CLASS = "border-slate-200 bg-slate-100 text-slate-700";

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

type MethodStyle = Omit<LocationMethodInfo, "method" | "sortOrder">;

const FISHING_BASE = {
  groupKey: "fishing",
  label: "Fishing",
  badgeClass: "border-blue-200 bg-blue-50 text-blue-800",
};

const GRASS_STYLE: MethodStyle = {
  groupKey: "grass",
  label: "Grass",
  annotation: null,
  badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

const METHOD_STYLES: Record<string, MethodStyle> = {
  grass: GRASS_STYLE,
  walk: GRASS_STYLE,
  "dark-grass": {
    groupKey: "grass",
    label: "Grass",
    annotation: "Dark Grass",
    badgeClass: "border-emerald-300 bg-emerald-100 text-emerald-900",
  },
  cave: {
    groupKey: "cave",
    label: "Cave",
    annotation: null,
    badgeClass: "border-stone-300 bg-stone-100 text-stone-700",
  },
  surf: {
    groupKey: "surf",
    label: "Surf",
    annotation: null,
    badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
  },
  "old-rod": { ...FISHING_BASE, annotation: "Old Rod" },
  "good-rod": { ...FISHING_BASE, annotation: "Good Rod" },
  "super-rod": { ...FISHING_BASE, annotation: "Super Rod" },
  "rock-smash": {
    groupKey: "rock-smash",
    label: "Rock Smash",
    annotation: null,
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  headbutt: {
    groupKey: "headbutt",
    label: "Headbutt",
    annotation: null,
    badgeClass: "border-lime-200 bg-lime-50 text-lime-800",
  },
  swarm: {
    groupKey: "swarm",
    label: "Swarm",
    annotation: null,
    badgeClass: "border-purple-200 bg-purple-50 text-purple-800",
  },
  "poke-radar": {
    groupKey: "poke-radar",
    label: "Poké Radar",
    annotation: null,
    badgeClass: "border-teal-200 bg-teal-50 text-teal-800",
  },
  gift: {
    groupKey: "gift",
    label: "Gift",
    annotation: null,
    badgeClass: "border-violet-200 bg-violet-50 text-violet-800",
  },
  "gift-egg": {
    groupKey: "gift",
    label: "Gift",
    annotation: "Egg",
    badgeClass: "border-violet-200 bg-violet-50 text-violet-800",
  },
  "only-one": {
    groupKey: "static",
    label: "Static",
    annotation: null,
    badgeClass: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
  },
  "roaming-grass": {
    groupKey: "roaming",
    label: "Roaming",
    annotation: "Grass",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
  },
  "roaming-water": {
    groupKey: "roaming",
    label: "Roaming",
    annotation: "Water",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
  },
};

const EXACT_CONDITION_BADGES: Record<string, Omit<ConditionBadge, "key">> = {
  "time-morning": { label: "Morning", badgeClass: "border-amber-200 bg-amber-50 text-amber-800" },
  "time-day": { label: "Day", badgeClass: "border-sky-200 bg-sky-50 text-sky-800" },
  "time-night": { label: "Night", badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-800" },
  "radar-on": { label: "Poké Radar", badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  "swarm-yes": { label: "Swarm", badgeClass: "border-purple-200 bg-purple-50 text-purple-800" },
};

const GBA_SLOT_GAMES: Record<string, { name: string; badgeClass: string }> = {
  ruby: { name: "Ruby", badgeClass: "border-red-200 bg-red-50 text-red-700" },
  sapphire: { name: "Sapphire", badgeClass: "border-blue-200 bg-blue-50 text-blue-700" },
  emerald: { name: "Emerald", badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  firered: { name: "FireRed", badgeClass: "border-orange-200 bg-orange-50 text-orange-700" },
  leafgreen: { name: "LeafGreen", badgeClass: "border-green-200 bg-green-50 text-green-700" },
};

const PREFIX_CONDITION_BADGES: Array<[string, string]> = [
  ["weekday-", "border-teal-200 bg-teal-50 text-teal-800"],
  ["story-progress-", DEFAULT_BADGE_CLASS],
  ["item-", "border-amber-200 bg-amber-50/70 text-amber-900"],
  ["other-", DEFAULT_BADGE_CLASS],
];

const TIME_BUCKETS = [
  { key: "time-morning", name: "Morning", prop: "morning" },
  { key: "time-day", name: "Day", prop: "day" },
  { key: "time-night", name: "Night", prop: "night" },
] as const;

const TIME_KEYS = new Set<string>(TIME_BUCKETS.map((b) => b.key));

function groupBy<T, K>(items: T[], keyFn: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(item);
  }
  return map;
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
  const style = METHOD_STYLES[method] ?? {
    groupKey: method,
    label: formatMethodName(method),
    annotation: null,
    badgeClass: DEFAULT_BADGE_CLASS,
  };
  return { method, ...style, sortOrder };
}

/**
 * Formats a raw PokeAPI condition string into a color-coded badge,
 * or returns null for default/negative conditions that should be hidden.
 */
export function formatConditionBadge(raw: string): ConditionBadge | null {
  if (HIDDEN_CONDITIONS.has(raw)) {
    return null;
  }

  const exact = EXACT_CONDITION_BADGES[raw];
  if (exact) {
    return { key: raw, ...exact };
  }

  if (raw.startsWith("slot2-")) {
    const gameKey = raw.slice("slot2-".length);
    const known = GBA_SLOT_GAMES[gameKey];
    return {
      key: raw,
      label: `GBA Slot: ${known ? known.name : titleCaseSlug(gameKey)}`,
      badgeClass: known?.badgeClass ?? "border-rose-200 bg-rose-50 text-rose-700",
    };
  }

  for (const [prefix, badgeClass] of PREFIX_CONDITION_BADGES) {
    if (raw.startsWith(prefix)) {
      return { key: raw, label: titleCaseSlug(raw.slice(prefix.length)), badgeClass };
    }
  }

  return { key: raw, label: titleCaseSlug(raw), badgeClass: DEFAULT_BADGE_CLASS };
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
    const entrySig = (e: EncounterEntry) =>
      `${e.pokemon_id}|${e.min_level}|${e.max_level}|${e.rate}`;

    // Track `slot2-none` signatures so redundant `slot2-<game>` fallback rows are omitted.
    const slot2NoneSignatures = new Set(
      rawEntries
        .filter((e) => e.conditions.length === 1 && e.conditions[0] === "slot2-none")
        .map(entrySig),
    );

    for (const entry of rawEntries) {
      if (
        entry.conditions.length === 1 &&
        entry.conditions[0].startsWith("slot2-") &&
        entry.conditions[0] !== "slot2-none" &&
        slot2NoneSignatures.has(entrySig(entry))
      ) {
        continue;
      }

      const isSwarm = entry.conditions.includes("swarm-yes");
      const isPokeRadar = !isSwarm && entry.conditions.includes("radar-on");
      const specialMethod = isSwarm ? "swarm" : isPokeRadar ? "poke-radar" : null;
      const sectionMethod = specialMethod ?? method;
      const locationInfo: LocationMethodInfo = specialMethod
        ? {
            ...getLocationMethodInfo(specialMethod),
            annotation:
              method !== "grass" && method !== "walk" ? formatMethodName(method) : null,
          }
        : baseLocationInfo;

      const excludedCond = isSwarm ? "swarm-yes" : isPokeRadar ? "radar-on" : null;
      const badges = (excludedCond
        ? entry.conditions.filter((c) => c !== excludedCond)
        : entry.conditions
      )
        .map(formatConditionBadge)
        .filter((badge): badge is ConditionBadge => badge !== null)
        .sort((a, b) => a.key.localeCompare(b.key));

      const groupKey = `${sectionMethod}|${entry.pokemon_id}|${badges.map((b) => b.key).join(",")}`;
      let grouped = sectionsByMethod.get(sectionMethod);
      if (!grouped) {
        grouped = new Map<string, AggregatedWildRow>();
        sectionsByMethod.set(sectionMethod, grouped);
      }

      const existing = grouped.get(groupKey);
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
          displayName: pokemonMap[entry.pokemon_id]?.display_name ?? entry.pokemon_id,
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

  const conditionSortOrder = (conditions: ConditionBadge[]): number => {
    const firstKey = conditions[0]?.key;
    if (!firstKey) return 0;
    if (firstKey === "time-morning") return 1;
    if (firstKey === "time-day") return 2;
    if (firstKey === "time-night") return 3;
    return 10;
  };

  const allRows: AggregatedWildRow[] = [];
  for (const sectionKey of orderedSectionKeys) {
    const values = Array.from(sectionsByMethod.get(sectionKey)?.values() ?? []);
    const maxRateByPokemon = new Map<string, number>();
    for (const row of values) {
      maxRateByPokemon.set(
        row.pokemonId,
        Math.max(maxRateByPokemon.get(row.pokemonId) ?? -1, row.rate),
      );
    }

    values.sort((a, b) => {
      const maxRateDiff =
        (maxRateByPokemon.get(b.pokemonId) ?? b.rate) -
        (maxRateByPokemon.get(a.pokemonId) ?? a.rate);
      if (maxRateDiff !== 0) return maxRateDiff;

      const nameDiff = a.displayName.localeCompare(b.displayName);
      if (nameDiff !== 0) return nameDiff;

      const condOrderDiff = conditionSortOrder(a.conditions) - conditionSortOrder(b.conditions);
      if (condOrderDiff !== 0) return condOrderDiff;

      const condLabelDiff = a.conditions
        .map((c) => c.label)
        .join(",")
        .localeCompare(b.conditions.map((c) => c.label).join(","));
      if (condLabelDiff !== 0) return condLabelDiff;

      return b.rate - a.rate || a.minLevel - b.minLevel;
    });
    allRows.push(...values);
  }

  return allRows;
}

export function formatLvRange(min: number, max: number): string {
  return min === max ? `Lv. ${min}` : `Lv. ${min}–${max}`;
}

interface TimeBucketDetail {
  name: string;
  min: number;
  max: number;
  extra: number;
  lvStr: string;
}

function appendGroupedTimeNotes(entries: TimeBucketDetail[], notes: string[]): void {
  const byDetails = groupBy(entries, (te) => `${te.lvStr}|${te.extra}`);
  for (const [key, group] of byDetails.entries()) {
    const [lvStr, extraStr] = key.split("|");
    const extraNum = Number(extraStr);
    const labelPrefix = group.map((g) => g.name).join(" & ");
    const extraPart = extraNum > 0 ? ` (+${extraNum}%)` : "";
    notes.push(`${labelPrefix}: ${lvStr}${extraPart}`);
  }
}

export function buildPivotedEncounterSections(
  rows: AggregatedWildRow[],
): PivotedMethodSection[] {
  const byMethod = groupBy(rows, (row) => row.method);
  const sortedMethods = Array.from(byMethod.entries()).sort(
    ([a], [b]) => getMethodSortOrder(a) - getMethodSortOrder(b) || a.localeCompare(b),
  );

  return sortedMethods.map(([method, methodRows]) => {
    const locationInfo = methodRows[0].locationInfo;
    const hasTimeSplit = methodRows.some((r) =>
      r.conditions.some((c) => TIME_KEYS.has(c.key)),
    );
    const byPokemon = groupBy(methodRows, (r) => r.pokemonId);
    const speciesRows: PivotedSpeciesRow[] = [];

    for (const [pokemonId, groupRows] of byPokemon.entries()) {
      const displayName = groupRows[0].displayName;
      const minLevel = Math.min(...groupRows.map((r) => r.minLevel));
      const maxLevel = Math.max(...groupRows.map((r) => r.maxLevel));

      const anyRows = groupRows.filter((r) => r.conditions.length === 0);
      const anyRate = anyRows.reduce((acc, r) => acc + r.rate, 0);
      const specialRows = groupRows.filter(
        (r) =>
          r.conditions.length > 0 &&
          !(r.conditions.length === 1 && TIME_KEYS.has(r.conditions[0].key)),
      );

      const timeRates: Record<(typeof TIME_BUCKETS)[number]["prop"], PivotedTimeRate | null> = {
        morning: null,
        day: null,
        night: null,
      };
      const timeEntries: TimeBucketDetail[] = [];

      for (const bucket of TIME_BUCKETS) {
        const bRows = groupRows.filter(
          (r) => r.conditions.length === 1 && r.conditions[0].key === bucket.key,
        );
        const extra = bRows.reduce((acc, r) => acc + r.rate, 0);
        if (hasTimeSplit) {
          const total = anyRate + extra;
          timeRates[bucket.prop] = total > 0 ? { rate: total, boosted: extra > 0 } : null;
        }
        if (bRows.length > 0) {
          const min = Math.min(...bRows.map((r) => r.minLevel));
          const max = Math.max(...bRows.map((r) => r.maxLevel));
          timeEntries.push({ name: bucket.name, min, max, extra, lvStr: formatLvRange(min, max) });
        }
      }

      const baseRate = anyRate > 0 ? anyRate : Math.max(0, ...groupRows.map((r) => r.rate));
      const peakRate = Math.max(
        anyRate,
        timeRates.morning?.rate ?? 0,
        timeRates.day?.rate ?? 0,
        timeRates.night?.rate ?? 0,
        ...specialRows.map((r) => r.rate),
      );

      const notes: string[] = [];
      if (hasTimeSplit) {
        const anyMin = anyRows.length > 0 ? Math.min(...anyRows.map((r) => r.minLevel)) : null;
        const anyMax = anyRows.length > 0 ? Math.max(...anyRows.map((r) => r.maxLevel)) : null;
        const needsNote = timeEntries.filter(
          (e) => anyRows.length === 0 || e.min !== anyMin || e.max !== anyMax || e.extra > 0,
        );

        if (anyRows.length === 0 && specialRows.length === 0 && timeEntries.length === 1) {
          notes.push(`${timeEntries[0].name} only (${timeEntries[0].lvStr})`);
        } else if (anyRows.length === 0 && specialRows.length === 0 && timeEntries.length > 1) {
          appendGroupedTimeNotes(timeEntries, notes);
        } else if (needsNote.length > 0) {
          appendGroupedTimeNotes(needsNote, notes);
        }
      }

      const isSingleSlot2 = (r: AggregatedWildRow) =>
        r.conditions.length === 1 && r.conditions[0].key.startsWith("slot2-");
      const gbaRows = specialRows.filter(isSingleSlot2);
      const otherSpecialRows = specialRows.filter((r) => !isSingleSlot2(r));

      if (gbaRows.length > 0) {
        const byRateLv = groupBy(gbaRows, (gr) => `${gr.rate}|${gr.minLevel}|${gr.maxLevel}`);
        for (const [condKeyStr, group] of byRateLv.entries()) {
          const [rateNum, lvMin, lvMax] = condKeyStr.split("|").map(Number);
          const rateLabel = anyRate > 0 ? `+${rateNum}%` : `${rateNum}%`;
          const gamesJoined = group
            .map((gr) => gr.conditions[0].label.replace(/^GBA Slot: /, ""))
            .join(" / ");
          notes.push(`GBA ${gamesJoined}: ${rateLabel} (${formatLvRange(lvMin, lvMax)})`);
        }
      }

      for (const sr of otherSpecialRows) {
        const condLabels = sr.conditions.map((c) => c.label).join(", ");
        notes.push(`${condLabels}: ${sr.rate}% (${formatLvRange(sr.minLevel, sr.maxLevel)})`);
      }

      speciesRows.push({
        key: `${method}|${pokemonId}`,
        method,
        locationInfo,
        pokemonId,
        displayName,
        minLevel,
        maxLevel,
        ...timeRates,
        baseRate,
        peakRate,
        notes,
      });
    }

    speciesRows.sort((a, b) => b.peakRate - a.peakRate || a.displayName.localeCompare(b.displayName));

    return {
      method,
      locationInfo,
      title: locationInfo.annotation ?? locationInfo.label,
      hasTimeSplit,
      rows: speciesRows,
    };
  });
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
