import { defineLazy } from "./format";
import type {
  BaseStats, EncounterEntry, GameBundle, GameBundleV2, GameCatalog, Learnset,
  MoveCategory, PokemonEntry, StatSpread, StatTuple6, V2EncTuple,
} from "../types/bundle";

const EMPTY_ARR: never[] = Object.freeze([]) as never[];
const EMPTY_OBJ: Record<string, never> = Object.freeze({});
const EMPTY_LEARNSET: Learnset = Object.freeze({ level_up: EMPTY_ARR, machine: EMPTY_ARR, tutor: EMPTY_ARR, egg: EMPTY_ARR });
const MOVE_CATEGORIES: readonly MoveCategory[] = ["physical", "special", "status"];

const BASE_STATS_PROTO = {} as BaseStats;
Object.defineProperty(BASE_STATS_PROTO, "bst", {
  enumerable: true, configurable: true,
  get(this: StatSpread) { return this.hp + this.attack + this.defense + this.sp_atk + this.sp_def + this.speed; },
});

function toSpread(t: StatTuple6, asBaseStats = false): StatSpread {
  const s = asBaseStats ? Object.create(BASE_STATS_PROTO) : ({} as StatSpread);
  s.hp = t[0]; s.attack = t[1]; s.defense = t[2]; s.sp_atk = t[3]; s.sp_def = t[4]; s.speed = t[5];
  return s;
}

function mapRecord<In, Out>(src: Record<string, In>, fn: (val: In, key: string) => Out): Record<string, Out> {
  // Null prototype: a lookup such as `bundle.moves["constructor"]` must be undefined, never an inherited Object member.
  const out: Record<string, Out> = Object.create(null);
  for (const [k, v] of Object.entries(src)) out[k] = fn(v, k);
  return out;
}

function decodeEncounters(enc: Record<string, V2EncTuple[]>): Record<string, EncounterEntry[]> {
  return mapRecord(enc, (list) =>
    list.map((t) => ({
      pokemon_id: t[0], min_level: t[1], max_level: t[2], rate: t[3],
      conditions: t.length > 4 ? (t.slice(4) as string[]) : EMPTY_ARR,
    })),
  );
}

function decodeLearnset(mIds: string[], lu?: number[], tm?: number[], tu?: number[], eg?: number[]): Learnset {
  if (!lu?.length && !tm?.length && !tu?.length && !eg?.length) return EMPTY_LEARNSET;
  const byIdx = (arr?: number[]) => (arr?.length ? arr.map((i) => mIds[i]) : EMPTY_ARR);
  return {
    level_up: lu?.length
      ? Array.from({ length: lu.length >> 1 }, (_, k) => ({ level: lu[k * 2], move: mIds[lu[k * 2 + 1]] }))
      : EMPTY_ARR,
    machine: byIdx(tm), tutor: byIdx(tu), egg: byIdx(eg),
  };
}

export function decodeGameBundle(raw: unknown): GameBundle {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 2) return raw as GameBundle;
  const v2 = raw as GameBundleV2;
  const { mIds } = v2;

  const pokemon = mapRecord(v2.pokemon, (p, key) => {
    const entry = {
      id: p.i, species_id: p.sp, species_slug: p.ss ?? key, regional_dex: p.rd ?? null,
      name: p.n, display_name: p.dn ?? p.n, form_name: p.fn ?? null, aliases: p.al ?? EMPTY_ARR,
      is_default_form: p.df !== 0, is_mega: p.mg === 1, is_battle_only: p.bo === 1,
      other_forms: p.of ?? EMPTY_ARR, types: p.t, abilities: p.ab ?? EMPTY_ARR,
      base_stats: toSpread(p.bs, true) as BaseStats, ev_yield: p.ev ?? EMPTY_OBJ,
      capture_rate: p.cr, growth_rate: p.gr,
      evolutions: p.evo
        ? p.evo.map((e) => ({ to_species: e[0], trigger: e[1], min_level: e[2] ?? null, item: e[3] ?? null, condition_text: e[4] ?? null }))
        : EMPTY_ARR,
    } as PokemonEntry;
    defineLazy(entry, "learnset", () => decodeLearnset(mIds, p.lu, p.tm, p.tu, p.eg));
    return entry;
  });

  return {
    schema_version: "2.0.0",
    meta: v2.meta,
    pokemon,
    moves: mapRecord(v2.moves, (m) => ({
      name: m[0], type: m[1], category: MOVE_CATEGORIES[m[2]], pp: m[3],
      power: m[4] ?? null, accuracy: m[5] ?? null, priority: m[6] ?? 0, short_effect: m[7] ?? "",
    })),
    abilities: mapRecord(v2.abilities, (a) =>
      typeof a === "string" ? { name: a, short_effect: "" } : { name: a[0], short_effect: a[1] },
    ),
    types: mapRecord(v2.types, (t) => ({
      name: t[0], damage_relations: { double_damage_to: t[1], half_damage_to: t[2], no_damage_to: t[3] },
    })),
    items: mapRecord(v2.items, (it) => ({ name: it[0], category: it[1], short_effect: it[2] ?? "" })),
    natures: mapRecord(v2.natures, (na) => ({ name: na[0], increased_stat: na[1] ?? null, decreased_stat: na[2] ?? null })),
    locations: mapRecord(v2.locations, (l) => ({
      name: l.n, story_order: l.so ?? null, is_encounter_area: l.ea !== 0,
      nearby: l.nb
        ? l.nb.map((n) => (typeof n === "string" ? { location_id: n, direction: null } : { location_id: n[0], direction: n[1] }))
        : EMPTY_ARR,
      encounters: l.enc ? decodeEncounters(l.enc) : EMPTY_OBJ,
      ...(l.ar ? { areas: l.ar.map(([id, name, enc]) => ({ id, name, encounters: decodeEncounters(enc) })) } : {}),
      ...(l.ts ? { trainer_sections: l.ts.map(([id, name, trainer_ids, so]) => ({ id, name, story_order: so ?? null, trainer_ids })) } : {}),
      trainer_ids: l.tr ?? EMPTY_ARR,
    })),
    trainers: mapRecord(v2.trainers, (t) => ({
      name: t.n, trainer_class: t.tc ?? "", location_id: t.loc ?? null, battle_format: t.bf ?? "singles",
      is_boss: t.b === 1, boss_category: t.bc ?? null, boss_order: t.bo ?? null, story_order: t.so ?? null,
      badge_number: t.bn ?? null, level_cap: t.lc ?? null, specialty_type: t.st ?? null, notes: t.nt ?? null,
      party: t.p
        ? t.p.map((m) => ({
            pokemon_id: m.p, level: m.l, ability: m.ab ?? null, held_item: m.it ?? null,
            moves: m.mv ? m.mv.map((i) => mIds[i]) : EMPTY_ARR, nature: m.na ?? null,
            ivs: m.iv ? toSpread(m.iv) : null, evs: m.ev ? toSpread(m.ev) : null,
          }))
        : EMPTY_ARR,
    })),
  };
}

let catalogCache: Promise<GameCatalog> | null = null;
const bundleCache = new Map<string, Promise<GameBundle>>();
const GAME_BUNDLE_CACHE_NAME = "lockelab-game-bundles";

/**
 * On the very first visit (`navigator.serviceWorker.controller === null`), `/games/index.json`
 * and the active game bundle are fetched before the Service Worker finishes installing.
 * Warm Workbox's runtime bundle cache once `serviceWorker.ready` resolves so offline reloads
 * work immediately after a single session without re-fetching from the network.
 */
export function warmBundleCacheOnFirstVisit(url: string, response: Response): void {
  try {
    const sw = globalThis.navigator?.serviceWorker;
    if (!sw || sw.controller !== null || typeof caches === "undefined" || typeof response.clone !== "function") {
      return;
    }
    const clone = response.clone();
    void sw.ready
      .then(() => caches.open(GAME_BUNDLE_CACHE_NAME))
      .then((cache) => cache.put(url, clone))
      .catch(() => {});
  } catch {
    // Ignore environments without Service Worker or Cache Storage
  }
}

async function fetchJson<T>(url: string, label: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${label}: ${response.status} ${response.statusText}`);
  warmBundleCacheOnFirstVisit(url, response);
  return (await response.json()) as T;
}

export function fetchGameCatalog(): Promise<GameCatalog> {
  return (catalogCache ??= fetchJson<GameCatalog>("/games/index.json", "game catalog").catch((err: unknown) => {
    catalogCache = null;
    throw err;
  }));
}

export function fetchGameBundle(bundleFile: string): Promise<GameBundle> {
  let pending = bundleCache.get(bundleFile);
  if (!pending) {
    pending = fetchJson<unknown>(`/games/${bundleFile}`, `game bundle "${bundleFile}"`)
      .then(decodeGameBundle)
      .catch((err: unknown) => {
        bundleCache.delete(bundleFile);
        throw err;
      });
    bundleCache.set(bundleFile, pending);
  }
  return pending;
}
