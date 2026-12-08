import { normalizeSlug, resolveBundleSlug } from "./format";
import type { BaseStats, GameBundle, MoveEntry, NatureEntry, PokemonEntry, StatSpread } from "../types/bundle";

export const ZERO_SPREAD: StatSpread = { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };
export const MAX_IV_SPREAD: StatSpread = { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 };

export type StatKey = keyof StatSpread;
export const STAT_KEYS: StatKey[] = ["hp", "attack", "defense", "sp_atk", "sp_def", "speed"];
export const STAT_LABELS: Record<StatKey, string> = {
  hp: "HP", attack: "Attack", defense: "Defense", sp_atk: "Sp. Atk", sp_def: "Sp. Def", speed: "Speed",
};
export const STAT_SHORT_LABELS: Record<StatKey, string> = {
  hp: "HP", attack: "Atk", defense: "Def", sp_atk: "SpA", sp_def: "SpD", speed: "Spe",
};

const STAT_KEY_ALIASES: Record<string, StatKey> = {
  hp: "hp", attack: "attack", atk: "attack", defense: "defense", def: "defense",
  "special-attack": "sp_atk", "sp-atk": "sp_atk", sp_atk: "sp_atk", "sp. atk": "sp_atk", "sp atk": "sp_atk", spatk: "sp_atk", spa: "sp_atk",
  "special-defense": "sp_def", "sp-def": "sp_def", sp_def: "sp_def", "sp. def": "sp_def", "sp def": "sp_def", spdef: "sp_def", spd: "sp_def",
  speed: "speed", spe: "speed",
};

export interface ParsedShowdownSet {
  nickname?: string;
  level?: number;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
  ivs?: StatSpread;
  evs?: StatSpread;
}

export interface IvRange {
  min: number;
  max: number;
  mid: number;
}

export function clampInt(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : min;
}

export function normalizeNatureStatKey(raw: string | null | undefined): StatKey | null {
  return raw ? (STAT_KEY_ALIASES[raw.trim().toLowerCase()] ?? null) : null;
}

export function getNatureMultiplier(nature: NatureEntry | undefined, stat: StatKey): number {
  if (stat === "hp" || !nature) return 1;
  const inc = normalizeNatureStatKey(nature.increased_stat);
  const dec = normalizeNatureStatKey(nature.decreased_stat);
  if (inc === dec) return 1;
  return inc === stat ? 1.1 : dec === stat ? 0.9 : 1;
}

function computeSingleStat(
  base: number,
  level: number,
  iv: number,
  ev: number,
  statKey: StatKey,
  mult: number,
): number {
  const evBonus = Math.floor(ev / 4);
  if (statKey === "hp") {
    return base === 1 ? 1 : Math.floor(((2 * base + iv + evBonus) * level) / 100) + level + 10;
  }
  return Math.floor((Math.floor(((2 * base + iv + evBonus) * level) / 100) + 5) * mult);
}

export function calculateActualStats(
  baseStats: BaseStats,
  level: number,
  nature: NatureEntry | undefined,
  ivs: StatSpread = ZERO_SPREAD,
  evs: StatSpread = ZERO_SPREAD,
): StatSpread {
  const lvl = clampInt(level, 1, 100);
  const out = { ...ZERO_SPREAD };
  for (const key of STAT_KEYS) {
    out[key] = computeSingleStat(
      baseStats[key],
      lvl,
      clampInt(ivs[key], 0, 31),
      clampInt(evs[key], 0, 252),
      key,
      getNatureMultiplier(nature, key),
    );
  }
  return out;
}

export function solveIvRangeForStat(
  base: number,
  level: number,
  observedStat: number,
  statKey: StatKey,
  nature: NatureEntry | undefined,
  ev = 0,
): IvRange | null {
  if (!Number.isFinite(observedStat) || observedStat < 1) return null;
  const target = Math.trunc(observedStat);
  const lvl = clampInt(level, 1, 100);
  const clampedEv = clampInt(ev, 0, 252);
  const mult = getNatureMultiplier(nature, statKey);

  let min = -1;
  let max = -1;
  for (let iv = 0; iv <= 31; iv += 1) {
    if (computeSingleStat(base, lvl, iv, clampedEv, statKey, mult) === target) {
      if (min === -1) min = iv;
      max = iv;
    }
  }
  return min === -1 ? null : { min, max, mid: Math.floor((min + max) / 2) };
}

export function solveIvRangesFromStats(
  baseStats: BaseStats,
  level: number,
  observedStats: Partial<StatSpread>,
  nature: NatureEntry | undefined,
  evs: StatSpread = ZERO_SPREAD,
): Partial<Record<StatKey, IvRange | null>> {
  const ranges: Partial<Record<StatKey, IvRange | null>> = {};
  for (const key of STAT_KEYS) {
    const obs = observedStats[key];
    if (obs !== undefined) ranges[key] = solveIvRangeForStat(baseStats[key], level, obs, key, nature, evs[key]);
  }
  return ranges;
}

export function getTotalEvs(evs: StatSpread | undefined): number {
  return evs ? STAT_KEYS.reduce((sum, k) => sum + (Number.isFinite(evs[k]) ? evs[k] : 0), 0) : 0;
}

function parseStatSpreadLine(body: string, defaults: StatSpread, min: number, max: number): StatSpread {
  const spread = { ...defaults };
  for (const part of body.split("/")) {
    const m = part.trim().match(/^(-?\d+)\s+(.+)$/);
    const stat = m ? normalizeNatureStatKey(m[2]) : null;
    if (m && stat) spread[stat] = clampInt(Number.parseInt(m[1], 10), min, max);
  }
  return spread;
}

function isPokemonFormHeader(
  fullHeader: string,
  basePart: string,
  parenPart: string,
  pokemonRecord: Record<string, PokemonEntry>,
): boolean {
  const fullSlug = normalizeSlug(fullHeader);
  const baseSlug = normalizeSlug(basePart);
  const parenSlug = normalizeSlug(parenPart);
  const matches = (entry: PokemonEntry, slug: string, target: string) =>
    normalizeSlug(slug) === target ||
    normalizeSlug(entry.name) === target ||
    normalizeSlug(entry.display_name) === target ||
    normalizeSlug(entry.species_slug) === target ||
    entry.aliases.some((a) => normalizeSlug(a) === target);

  const entries = Object.entries(pokemonRecord);
  if (
    entries.some(
      ([s, e]) =>
        matches(e, s, fullSlug) ||
        (e.form_name !== null && normalizeSlug(e.species_slug) === baseSlug && normalizeSlug(e.form_name) === parenSlug),
    )
  ) {
    return true;
  }
  return entries.some(([s, e]) => matches(e, s, baseSlug)) && !entries.some(([s, e]) => matches(e, s, parenSlug));
}

export function parseShowdownSet(raw: string, bundle: GameBundle): ParsedShowdownSet {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return {};

  const parsed: ParsedShowdownSet = {};
  const header = lines[0];
  const atIdx = header.lastIndexOf("@");
  let left = header;
  if (atIdx !== -1) {
    left = header.slice(0, atIdx).trim();
    const itemRaw = header.slice(atIdx + 1).trim();
    if (itemRaw) {
      if (/^\(?(?:none|no item)\)?$/i.test(itemRaw)) parsed.heldItem = null;
      else {
        const item = resolveBundleSlug(itemRaw, bundle.items);
        if (item) parsed.heldItem = item;
      }
    }
  }

  const noGender = left.replace(/\s+\((?:M|F)\)\s*$/i, "").trim();
  const nickMatch = noGender.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (nickMatch && nickMatch[1].trim() && !isPokemonFormHeader(noGender, nickMatch[1].trim(), nickMatch[2].trim(), bundle.pokemon)) {
    parsed.nickname = nickMatch[1].trim();
  }

  const moves: string[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^Ability:\s*(.+)$/i))) {
      const ab = resolveBundleSlug(m[1], bundle.abilities);
      if (ab) parsed.ability = ab;
    } else if ((m = line.match(/^Level:\s*(\d+)$/i))) {
      const lvl = Number.parseInt(m[1], 10);
      if (Number.isFinite(lvl)) parsed.level = clampInt(lvl, 1, 100);
    } else if ((m = line.match(/^([a-zA-Z]+)\s+Nature$/i) ?? line.match(/^Nature:\s*([a-zA-Z]+)$/i))) {
      const nat = resolveBundleSlug(m[1], bundle.natures);
      if (nat) parsed.nature = nat;
    } else if ((m = line.match(/^IVs:\s*(.+)$/i))) {
      parsed.ivs = parseStatSpreadLine(m[1], MAX_IV_SPREAD, 0, 31);
    } else if ((m = line.match(/^EVs:\s*(.+)$/i))) {
      parsed.evs = parseStatSpreadLine(m[1], ZERO_SPREAD, 0, 252);
    } else if ((m = line.match(/^[-•]\s*(.+)$/)) && moves.length < 4) {
      const mv =
        resolveBundleSlug(m[1], bundle.moves) ??
        (/^hidden[\s-]+power(?:\s*\[?[a-z]+\]?)?$/i.test(m[1].trim()) ? resolveBundleSlug("hidden-power", bundle.moves) : null);
      if (mv) moves.push(mv);
    }
  }
  if (moves.length > 0) parsed.moves = moves;
  return parsed;
}

export function formatNatureLabel(nature: NatureEntry, labels: Record<StatKey, string>): string {
  const inc = normalizeNatureStatKey(nature.increased_stat);
  const dec = normalizeNatureStatKey(nature.decreased_stat);
  return inc && dec && inc !== dec ? `${nature.name} (+${labels[inc]} / -${labels[dec]})` : `${nature.name} (Neutral)`;
}

export function getLearnsetMoveSlugs(pokemon: PokemonEntry | undefined, movesRecord: Record<string, MoveEntry>): string[] {
  if (!pokemon) return [];
  const { level_up, machine, tutor, egg } = pokemon.learnset;
  const slugs = new Set(
    [...level_up.map((e) => e.move), ...machine, ...tutor, ...egg].filter((s) =>
      Object.prototype.hasOwnProperty.call(movesRecord, s),
    ),
  );
  return Array.from(slugs).sort((a, b) => movesRecord[a].name.localeCompare(movesRecord[b].name));
}
