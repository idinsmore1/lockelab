import { formatMethodName } from "./dex";
import { titleCaseSlug } from "./format";
import type { EncounterEntry, GameBundle } from "../types/bundle";

export interface ConditionBadge { key: string; label: string; badgeClass: string; }
export interface LocationMethodInfo {
  method: string; groupKey: string; label: string; annotation: string | null; badgeClass: string; sortOrder: number;
}
export interface AggregatedWildRow {
  key: string; method: string; locationInfo: LocationMethodInfo; pokemonId: string;
  displayName: string; minLevel: number; maxLevel: number; rate: number; conditions: ConditionBadge[];
}
export interface PivotedTimeRate { rate: number; boosted: boolean; }
export interface PivotedSpeciesRow {
  key: string; method: string; locationInfo: LocationMethodInfo; pokemonId: string;
  displayName: string; minLevel: number; maxLevel: number;
  morning: PivotedTimeRate | null; day: PivotedTimeRate | null; night: PivotedTimeRate | null;
  baseRate: number; peakRate: number; notes: string[];
}
export interface PivotedMethodSection {
  method: string; locationInfo: LocationMethodInfo; title: string; hasTimeSplit: boolean; rows: PivotedSpeciesRow[];
}
export interface LocationFilterOption { value: string; label: string; }

const HIDDEN_CONDITIONS = new Set(["radar-off", "swarm-no", "slot2-none"]);
const DEFAULT_BADGE_CLASS = "border-slate-200 bg-slate-100 text-slate-700";
const METHOD_ORDER = [
  "grass", "walk", "dark-grass", "cave", "horde", "surf", "seaweed", "old-rod", "good-rod", "super-rod",
  "rock-smash", "headbutt", "swarm", "poke-radar", "gift", "gift-egg", "trade", "npc-trade", "only-one",
  "roaming-grass", "roaming-water",
];

type MethodStyle = Omit<LocationMethodInfo, "method" | "sortOrder">;
const FISHING_CLASS = "border-blue-200 bg-blue-50 text-blue-800";
const GRASS_STYLE: MethodStyle = { groupKey: "grass", label: "Grass", annotation: null, badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800" };
const GIFT_STYLE: MethodStyle = { groupKey: "gift", label: "Gift", annotation: null, badgeClass: "border-violet-200 bg-violet-50 text-violet-800" };
const TRADE_STYLE: MethodStyle = { groupKey: "trade", label: "In-Game Trade", annotation: null, badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-800" };
const ROAMING_CLASS = "border-rose-200 bg-rose-50 text-rose-800";

const METHOD_STYLES: Record<string, MethodStyle> = {
  grass: GRASS_STYLE, walk: GRASS_STYLE,
  "dark-grass": { groupKey: "grass", label: "Grass", annotation: "Dark Grass", badgeClass: "border-emerald-300 bg-emerald-100 text-emerald-900" },
  cave: { groupKey: "cave", label: "Cave", annotation: null, badgeClass: "border-stone-300 bg-stone-100 text-stone-700" },
  horde: { groupKey: "horde", label: "Horde", annotation: null, badgeClass: "border-orange-200 bg-orange-50 text-orange-800" },
  surf: { groupKey: "surf", label: "Surf", annotation: null, badgeClass: "border-sky-200 bg-sky-50 text-sky-800" },
  seaweed: { groupKey: "underwater", label: "Underwater", annotation: null, badgeClass: "border-cyan-200 bg-cyan-50 text-cyan-800" },
  "old-rod": { groupKey: "fishing", label: "Fishing", annotation: "Old Rod", badgeClass: FISHING_CLASS },
  "good-rod": { groupKey: "fishing", label: "Fishing", annotation: "Good Rod", badgeClass: FISHING_CLASS },
  "super-rod": { groupKey: "fishing", label: "Fishing", annotation: "Super Rod", badgeClass: FISHING_CLASS },
  "rock-smash": { groupKey: "rock-smash", label: "Rock Smash", annotation: null, badgeClass: "border-amber-200 bg-amber-50 text-amber-800" },
  headbutt: { groupKey: "headbutt", label: "Headbutt", annotation: null, badgeClass: "border-lime-200 bg-lime-50 text-lime-800" },
  swarm: { groupKey: "swarm", label: "Swarm", annotation: null, badgeClass: "border-purple-200 bg-purple-50 text-purple-800" },
  "poke-radar": { groupKey: "poke-radar", label: "Poké Radar", annotation: null, badgeClass: "border-teal-200 bg-teal-50 text-teal-800" },
  gift: GIFT_STYLE, "gift-egg": { ...GIFT_STYLE, annotation: "Egg" },
  trade: TRADE_STYLE, "npc-trade": TRADE_STYLE,
  "only-one": { groupKey: "static", label: "Static", annotation: null, badgeClass: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800" },
  "roaming-grass": { groupKey: "roaming", label: "Roaming", annotation: "Grass", badgeClass: ROAMING_CLASS },
  "roaming-water": { groupKey: "roaming", label: "Roaming", annotation: "Water", badgeClass: ROAMING_CLASS },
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
  ["weekday-", "border-teal-200 bg-teal-50 text-teal-800"], ["story-progress-", DEFAULT_BADGE_CLASS],
  ["item-", "border-amber-200 bg-amber-50/70 text-amber-900"], ["other-", DEFAULT_BADGE_CLASS],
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
    if (!list) map.set(key, (list = []));
    list.push(item);
  }
  return map;
}

export function getMethodSortOrder(method: string): number {
  const idx = METHOD_ORDER.indexOf(method);
  return idx === -1 ? METHOD_ORDER.length : idx;
}
const compareMethod = (a: string, b: string): number => getMethodSortOrder(a) - getMethodSortOrder(b) || a.localeCompare(b);

export function getLocationMethodInfo(method: string): LocationMethodInfo {
  const style = METHOD_STYLES[method] ?? { groupKey: method, label: formatMethodName(method), annotation: null, badgeClass: DEFAULT_BADGE_CLASS };
  return { method, ...style, sortOrder: getMethodSortOrder(method) };
}

export function formatConditionBadge(raw: string): ConditionBadge | null {
  if (HIDDEN_CONDITIONS.has(raw)) return null;
  if (EXACT_CONDITION_BADGES[raw]) return { key: raw, ...EXACT_CONDITION_BADGES[raw] };
  if (raw.startsWith("slot2-")) {
    const known = GBA_SLOT_GAMES[raw.slice(6)];
    return { key: raw, label: `GBA Slot: ${known ? known.name : titleCaseSlug(raw.slice(6))}`, badgeClass: known?.badgeClass ?? "border-rose-200 bg-rose-50 text-rose-700" };
  }
  if (raw.startsWith("trade-for-")) {
    return { key: raw, label: `For ${titleCaseSlug(raw.slice(10))}`, badgeClass: "border-indigo-200 bg-indigo-50/70 text-indigo-800" };
  }
  for (const [prefix, badgeClass] of PREFIX_CONDITION_BADGES) {
    if (raw.startsWith(prefix)) return { key: raw, label: titleCaseSlug(raw.slice(prefix.length)), badgeClass };
  }
  return { key: raw, label: titleCaseSlug(raw), badgeClass: DEFAULT_BADGE_CLASS };
}

export function buildAggregatedWildRows(
  source: { encounters: Record<string, EncounterEntry[]> } | null | undefined,
  pokemonMap: GameBundle["pokemon"],
): AggregatedWildRow[] {
  if (!source) return [];
  const sectionsByMethod = new Map<string, Map<string, AggregatedWildRow>>();

  for (const method of Object.keys(source.encounters).sort(compareMethod)) {
    const rawEntries = source.encounters[method] ?? [];
    const baseInfo = getLocationMethodInfo(method);
    const sig = (e: EncounterEntry) => `${e.pokemon_id}|${e.min_level}|${e.max_level}|${e.rate}`;
    const slot2NoneSigs = new Set(rawEntries.filter((e) => e.conditions.length === 1 && e.conditions[0] === "slot2-none").map(sig));

    for (const entry of rawEntries) {
      const c0 = entry.conditions[0];
      if (entry.conditions.length === 1 && c0.startsWith("slot2-") && c0 !== "slot2-none" && slot2NoneSigs.has(sig(entry))) continue;

      const isSwarm = entry.conditions.includes("swarm-yes");
      const isRadar = !isSwarm && entry.conditions.includes("radar-on");
      const special = isSwarm ? "swarm" : isRadar ? "poke-radar" : null;
      const sectionMethod = special ?? method;
      const locationInfo: LocationMethodInfo = special
        ? { ...getLocationMethodInfo(special), annotation: method !== "grass" && method !== "walk" ? formatMethodName(method) : null }
        : baseInfo;

      const excluded = isSwarm ? "swarm-yes" : isRadar ? "radar-on" : null;
      const conditions = (excluded ? entry.conditions.filter((c) => c !== excluded) : entry.conditions)
        .map(formatConditionBadge).filter((b): b is ConditionBadge => b !== null).sort((a, b) => a.key.localeCompare(b.key));

      const groupKey = `${sectionMethod}|${entry.pokemon_id}|${conditions.map((b) => b.key).join(",")}`;
      let grouped = sectionsByMethod.get(sectionMethod);
      if (!grouped) sectionsByMethod.set(sectionMethod, (grouped = new Map()));

      const cur = grouped.get(groupKey);
      if (cur) {
        cur.minLevel = Math.min(cur.minLevel, entry.min_level);
        cur.maxLevel = Math.max(cur.maxLevel, entry.max_level);
        cur.rate += entry.rate;
      } else {
        grouped.set(groupKey, {
          key: groupKey, method: sectionMethod, locationInfo, pokemonId: entry.pokemon_id,
          displayName: pokemonMap[entry.pokemon_id]?.display_name ?? entry.pokemon_id,
          minLevel: entry.min_level, maxLevel: entry.max_level, rate: entry.rate, conditions,
        });
      }
    }
  }

  const condOrder = (c: ConditionBadge[]) => {
    const k = c[0]?.key;
    return !k ? 0 : k === "time-morning" ? 1 : k === "time-day" ? 2 : k === "time-night" ? 3 : 10;
  };
  const allRows: AggregatedWildRow[] = [];
  for (const sectionKey of Array.from(sectionsByMethod.keys()).sort(compareMethod)) {
    const values = Array.from(sectionsByMethod.get(sectionKey)!.values());
    const maxRateByMon = new Map<string, number>();
    for (const r of values) maxRateByMon.set(r.pokemonId, Math.max(maxRateByMon.get(r.pokemonId) ?? -1, r.rate));
    values.sort((a, b) =>
      (maxRateByMon.get(b.pokemonId) ?? b.rate) - (maxRateByMon.get(a.pokemonId) ?? a.rate) ||
      a.displayName.localeCompare(b.displayName) || condOrder(a.conditions) - condOrder(b.conditions) ||
      a.conditions.map((c) => c.label).join(",").localeCompare(b.conditions.map((c) => c.label).join(",")) ||
      b.rate - a.rate || a.minLevel - b.minLevel,
    );
    allRows.push(...values);
  }
  return allRows;
}

export const formatLvRange = (min: number, max: number): string =>
  min <= 0 && max <= 0 ? "Matches trade" : min === max ? `Lv. ${min}` : `Lv. ${min}–${max}`;

export function buildPivotedEncounterSections(rows: AggregatedWildRow[]): PivotedMethodSection[] {
  return Array.from(groupBy(rows, (r) => r.method).entries())
    .sort(([a], [b]) => compareMethod(a, b))
    .map(([method, methodRows]) => {
      const locationInfo = methodRows[0].locationInfo;
      const hasTimeSplit = methodRows.some((r) => r.conditions.some((c) => TIME_KEYS.has(c.key)));
      const hasAnyTimeRows = methodRows.some((r) => r.conditions.length === 0);
      const activeBucketProps = new Set<(typeof TIME_BUCKETS)[number]["prop"]>(
        hasTimeSplit
          ? TIME_BUCKETS.filter((b) =>
              hasAnyTimeRows || methodRows.some((r) => r.conditions.length === 1 && r.conditions[0].key === b.key),
            ).map((b) => b.prop)
          : [],
      );
      const speciesRows: PivotedSpeciesRow[] = [];

      for (const [pokemonId, groupRows] of groupBy(methodRows, (r) => r.pokemonId).entries()) {
        const anyRows = groupRows.filter((r) => r.conditions.length === 0);
        const anyRate = anyRows.reduce((acc, r) => acc + r.rate, 0);
        const specialRows = groupRows.filter((r) => r.conditions.length > 0 && !(r.conditions.length === 1 && TIME_KEYS.has(r.conditions[0].key)));
        const timeRates: Record<(typeof TIME_BUCKETS)[number]["prop"], PivotedTimeRate | null> = { morning: null, day: null, night: null };
        const bucketTotals = TIME_BUCKETS.map((bucket) => {
          const bRows = groupRows.filter((r) => r.conditions.length === 1 && r.conditions[0].key === bucket.key);
          const extra = bRows.reduce((acc, r) => acc + r.rate, 0);
          const total = anyRate + extra;
          const min = bRows.length > 0 ? Math.min(...bRows.map((r) => r.minLevel)) : null;
          const max = bRows.length > 0 ? Math.max(...bRows.map((r) => r.maxLevel)) : null;
          return {
            bucket,
            bRows,
            extra,
            total,
            min,
            max,
            lvStr: min !== null && max !== null ? formatLvRange(min, max) : null,
          };
        });

        const activeTotals = bucketTotals
          .filter((bt) => activeBucketProps.has(bt.bucket.prop))
          .map((bt) => bt.total);
        const baselineRate = activeTotals.length > 0 ? Math.min(...activeTotals) : 0;

        if (hasTimeSplit) {
          for (const bt of bucketTotals) {
            if (!activeBucketProps.has(bt.bucket.prop)) continue;
            timeRates[bt.bucket.prop] = bt.total > 0 ? { rate: bt.total, boosted: bt.total > baselineRate } : null;
          }
        }

        const notes: string[] = [];
        if (hasTimeSplit) {
          const presentActive = bucketTotals.filter((bt) => activeBucketProps.has(bt.bucket.prop) && bt.total > 0 && bt.lvStr !== null);
          if (baselineRate === 0 && anyRows.length === 0 && presentActive.length > 0) {
            const firstLv = presentActive[0].lvStr!;
            const firstRate = presentActive[0].total;
            const uniform = presentActive.every((bt) => bt.lvStr === firstLv && bt.total === firstRate);
            if (specialRows.length === 0 && uniform) {
              notes.push(`${presentActive.map((bt) => bt.bucket.name).join(" & ")} only (${firstLv})`);
            } else {
              for (const [key, grp] of groupBy(presentActive, (bt) => `${bt.lvStr}|${bt.total}`).entries()) {
                const [lvStr, rateStr] = key.split("|");
                notes.push(`${grp.map((g) => g.bucket.name).join(" & ")}: ${lvStr} (${Number(rateStr)}%)`);
              }
            }
          } else {
            const anyMin = anyRows.length > 0 ? Math.min(...anyRows.map((r) => r.minLevel)) : null;
            const anyMax = anyRows.length > 0 ? Math.max(...anyRows.map((r) => r.maxLevel)) : null;
            const allSameLevel = presentActive.length <= 1 || presentActive.every((bt) => bt.lvStr === presentActive[0].lvStr);
            const needsNote = bucketTotals.filter((bt) => {
              if (bt.bRows.length === 0 || bt.lvStr === null) return false;
              const delta = bt.total - baselineRate;
              if (anyRows.length > 0) {
                return delta > 0 || bt.min !== anyMin || bt.max !== anyMax;
              }
              return delta > 0 || !allSameLevel;
            });
            for (const [key, grp] of groupBy(needsNote, (bt) => `${bt.lvStr}|${bt.total - baselineRate}`).entries()) {
              const [lvStr, deltaStr] = key.split("|");
              const delta = Number(deltaStr);
              notes.push(`${grp.map((g) => g.bucket.name).join(" & ")}: ${lvStr}${delta > 0 ? ` (+${delta}%)` : ""}`);
            }
          }
        }

        const isSlot2 = (r: AggregatedWildRow) => r.conditions.length === 1 && r.conditions[0].key.startsWith("slot2-");
        const gbaRows = specialRows.filter(isSlot2);
        if (gbaRows.length > 0) {
          for (const [key, grp] of groupBy(gbaRows, (gr) => `${gr.rate}|${gr.minLevel}|${gr.maxLevel}`).entries()) {
            const [rateNum, lvMin, lvMax] = key.split("|").map(Number);
            const games = grp.map((gr) => gr.conditions[0].label.replace(/^GBA Slot: /, "")).join(" / ");
            notes.push(`GBA ${games}: ${anyRate > 0 ? `+${rateNum}%` : `${rateNum}%`} (${formatLvRange(lvMin, lvMax)})`);
          }
        }
        for (const sr of specialRows.filter((r) => !isSlot2(r))) {
          notes.push(`${sr.conditions.map((c) => c.label).join(", ")}: ${sr.rate}% (${formatLvRange(sr.minLevel, sr.maxLevel)})`);
        }

        speciesRows.push({
          key: `${method}|${pokemonId}`, method, locationInfo, pokemonId, displayName: groupRows[0].displayName,
          minLevel: Math.min(...groupRows.map((r) => r.minLevel)), maxLevel: Math.max(...groupRows.map((r) => r.maxLevel)),
          ...timeRates, baseRate: anyRate > 0 ? anyRate : Math.max(0, ...groupRows.map((r) => r.rate)),
          peakRate: Math.max(anyRate, timeRates.morning?.rate ?? 0, timeRates.day?.rate ?? 0, timeRates.night?.rate ?? 0, ...specialRows.map((r) => r.rate)),
          notes,
        });
      }

      speciesRows.sort((a, b) => b.peakRate - a.peakRate || a.displayName.localeCompare(b.displayName));
      return { method, locationInfo, title: locationInfo.annotation ?? locationInfo.label, hasTimeSplit, rows: speciesRows };
    });
}

export function buildLocationFilterOptions(rows: AggregatedWildRow[]): LocationFilterOption[] {
  const options: LocationFilterOption[] = [];
  const seenGroup = new Set<string>();
  const fishing = new Map<string, LocationMethodInfo>();
  for (const r of rows) if (r.locationInfo.groupKey === "fishing") fishing.set(r.method, r.locationInfo);
  for (const r of rows) {
    const { groupKey, label } = r.locationInfo;
    if (seenGroup.has(groupKey)) continue;
    seenGroup.add(groupKey);
    if (groupKey === "fishing") {
      options.push({ value: "group:fishing", label: "Fishing (All)" });
      for (const rod of Array.from(fishing.values()).sort((a, b) => a.sortOrder - b.sortOrder)) {
        options.push({ value: `method:${rod.method}`, label: `Fishing — ${rod.annotation ?? rod.label}` });
      }
    } else {
      options.push({ value: `group:${groupKey}`, label });
    }
  }
  return options;
}

export function matchesLocationFilter(row: AggregatedWildRow, filterValue: string): boolean {
  if (filterValue.startsWith("group:")) return row.locationInfo.groupKey === filterValue.slice(6);
  if (filterValue.startsWith("method:")) return row.method === filterValue.slice(7);
  return true;
}
