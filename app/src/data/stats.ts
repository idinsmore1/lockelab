import { normalizeSlug, resolveBundleSlug } from "./format";
import type {
  BaseStats,
  GameBundle,
  MoveEntry,
  NatureEntry,
  PokemonEntry,
  StatSpread,
} from "../types/bundle";

export const ZERO_SPREAD: StatSpread = {
  hp: 0,
  attack: 0,
  defense: 0,
  sp_atk: 0,
  sp_def: 0,
  speed: 0,
};

export const MAX_IV_SPREAD: StatSpread = {
  hp: 31,
  attack: 31,
  defense: 31,
  sp_atk: 31,
  sp_def: 31,
  speed: 31,
};

export type StatKey = keyof StatSpread;

export const STAT_KEYS: StatKey[] = [
  "hp",
  "attack",
  "defense",
  "sp_atk",
  "sp_def",
  "speed",
];

export const STAT_LABELS: Record<StatKey, string> = {
  hp: "HP",
  attack: "Attack",
  defense: "Defense",
  sp_atk: "Sp. Atk",
  sp_def: "Sp. Def",
  speed: "Speed",
};

export const STAT_SHORT_LABELS: Record<StatKey, string> = {
  hp: "HP",
  attack: "Atk",
  defense: "Def",
  sp_atk: "SpA",
  sp_def: "SpD",
  speed: "Spe",
};

const NON_HP_STAT_KEYS: Exclude<StatKey, "hp">[] = [
  "attack",
  "defense",
  "sp_atk",
  "sp_def",
  "speed",
];

const STAT_KEY_ALIASES: Record<string, StatKey> = {
  hp: "hp",
  attack: "attack",
  atk: "attack",
  defense: "defense",
  def: "defense",
  "special-attack": "sp_atk",
  "sp-atk": "sp_atk",
  sp_atk: "sp_atk",
  "sp. atk": "sp_atk",
  "sp atk": "sp_atk",
  spatk: "sp_atk",
  spa: "sp_atk",
  "special-defense": "sp_def",
  "sp-def": "sp_def",
  sp_def: "sp_def",
  "sp. def": "sp_def",
  "sp def": "sp_def",
  spdef: "sp_def",
  spd: "sp_def",
  speed: "speed",
  spe: "speed",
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

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * Normalizes a stat identifier from PokeAPI/bundle data or Showdown shorthand
 * into a canonical `StatKey`, returning `null` if unrecognized.
 */
export function normalizeNatureStatKey(raw: string | null | undefined): StatKey | null {
  if (!raw) {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  return STAT_KEY_ALIASES[normalized] ?? null;
}

/**
 * Returns the Gen 3+ nature stat multiplier (`1.1`, `0.9`, or `1`) for `stat`.
 */
export function getNatureMultiplier(
  nature: NatureEntry | undefined,
  stat: StatKey,
): number {
  if (stat === "hp" || !nature) {
    return 1;
  }
  const increased = normalizeNatureStatKey(nature.increased_stat);
  const decreased = normalizeNatureStatKey(nature.decreased_stat);
  if (increased === decreased) {
    return 1;
  }
  if (increased === stat) {
    return 1.1;
  }
  if (decreased === stat) {
    return 0.9;
  }
  return 1;
}

/**
 * Computes actual Pokémon stats using the standard Gen 3+ formula.
 */
export function calculateActualStats(
  baseStats: BaseStats,
  level: number,
  nature: NatureEntry | undefined,
  ivs: StatSpread = ZERO_SPREAD,
  evs: StatSpread = ZERO_SPREAD,
): StatSpread {
  const clampedLevel = clampInt(level, 1, 100);

  let hp: number;
  if (baseStats.hp === 1) {
    hp = 1;
  } else {
    const hpIv = clampInt(ivs.hp, 0, 31);
    const hpEv = clampInt(evs.hp, 0, 252);
    hp =
      Math.floor(((2 * baseStats.hp + hpIv + Math.floor(hpEv / 4)) * clampedLevel) / 100) +
      clampedLevel +
      10;
  }

  const result: StatSpread = {
    hp,
    attack: 0,
    defense: 0,
    sp_atk: 0,
    sp_def: 0,
    speed: 0,
  };

  for (const stat of NON_HP_STAT_KEYS) {
    const iv = clampInt(ivs[stat], 0, 31);
    const ev = clampInt(evs[stat], 0, 252);
    const base = baseStats[stat];
    const preNature =
      Math.floor(((2 * base + iv + Math.floor(ev / 4)) * clampedLevel) / 100) + 5;
    result[stat] = Math.floor(preNature * getNatureMultiplier(nature, stat));
  }

  return result;
}

export interface IvRange {
  min: number;
  max: number;
  mid: number;
}

/**
 * Given a Pokémon's base stat, level, nature, EV (default 0 for a fresh catch), and observed
 * in-game stat value, solves the exact valid IV range `[min, max]` in `0..31` (or `null` if
 * no IV can produce `observedStat`).
 */
export function solveIvRangeForStat(
  base: number,
  level: number,
  observedStat: number,
  statKey: StatKey,
  nature: NatureEntry | undefined,
  ev = 0,
): IvRange | null {
  if (!Number.isFinite(observedStat) || observedStat < 1) {
    return null;
  }
  const target = Math.trunc(observedStat);
  const clampedLevel = clampInt(level, 1, 100);
  const clampedEv = clampInt(ev, 0, 252);
  const evBonus = Math.floor(clampedEv / 4);
  const mult = getNatureMultiplier(nature, statKey);

  let min = -1;
  let max = -1;
  for (let iv = 0; iv <= 31; iv += 1) {
    let computed: number;
    if (statKey === "hp") {
      computed =
        base === 1
          ? 1
          : Math.floor(((2 * base + iv + evBonus) * clampedLevel) / 100) +
            clampedLevel +
            10;
    } else {
      const preNature =
        Math.floor(((2 * base + iv + evBonus) * clampedLevel) / 100) + 5;
      computed = Math.floor(preNature * mult);
    }
    if (computed === target) {
      if (min === -1) min = iv;
      max = iv;
    }
  }

  if (min === -1) {
    return null;
  }
  return { min, max, mid: Math.floor((min + max) / 2) };
}

/**
 * Solve valid IV ranges for a partial set of observed in-game stats (assuming `evs`, default 0).
 */
export function solveIvRangesFromStats(
  baseStats: BaseStats,
  level: number,
  observedStats: Partial<StatSpread>,
  nature: NatureEntry | undefined,
  evs: StatSpread = ZERO_SPREAD,
): Partial<Record<StatKey, IvRange | null>> {
  const ranges: Partial<Record<StatKey, IvRange | null>> = {};
  for (const key of STAT_KEYS) {
    const observed = observedStats[key];
    if (observed !== undefined) {
      ranges[key] = solveIvRangeForStat(
        baseStats[key],
        level,
        observed,
        key,
        nature,
        evs[key],
      );
    }
  }
  return ranges;
}

/**
 * Returns the sum of EVs across all six stats.
 */
export function getTotalEvs(evs: StatSpread | undefined): number {
  if (!evs) {
    return 0;
  }
  let total = 0;
  for (const key of STAT_KEYS) {
    const value = evs[key];
    if (Number.isFinite(value)) {
      total += value;
    }
  }
  return total;
}

function resolveMoveSlug(raw: string, bundle: GameBundle): string | null {
  const direct = resolveBundleSlug(raw, bundle.moves);
  if (direct) {
    return direct;
  }
  if (/^hidden[\s-]+power(?:\s*\[?[a-z]+\]?)?$/i.test(raw.trim())) {
    return resolveBundleSlug("hidden-power", bundle.moves);
  }
  return null;
}

function parseStatSpreadLine(
  body: string,
  defaults: StatSpread,
  min: number,
  max: number,
): StatSpread {
  const spread: StatSpread = { ...defaults };
  const parts = body.split("/");
  for (const part of parts) {
    const match = part.trim().match(/^(-?\d+)\s+(.+)$/);
    if (!match) {
      continue;
    }
    const stat = normalizeNatureStatKey(match[2]);
    if (!stat) {
      continue;
    }
    const numeric = Number.parseInt(match[1], 10);
    spread[stat] = clampInt(numeric, min, max);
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

  const matchesEntry = (entry: PokemonEntry, slug: string, target: string): boolean =>
    normalizeSlug(slug) === target ||
    normalizeSlug(entry.name) === target ||
    normalizeSlug(entry.display_name) === target ||
    normalizeSlug(entry.species_slug) === target ||
    entry.aliases.some((alias) => normalizeSlug(alias) === target);

  const hasDirectFormMatch = Object.entries(pokemonRecord).some(
    ([slug, entry]) =>
      matchesEntry(entry, slug, fullSlug) ||
      (entry.form_name !== null &&
        normalizeSlug(entry.species_slug) === baseSlug &&
        normalizeSlug(entry.form_name) === parenSlug),
  );
  if (hasDirectFormMatch) {
    return true;
  }

  const baseIsSpecies = Object.entries(pokemonRecord).some(([slug, entry]) =>
    matchesEntry(entry, slug, baseSlug),
  );
  const parenIsSpecies = Object.entries(pokemonRecord).some(([slug, entry]) =>
    matchesEntry(entry, slug, parenSlug),
  );
  return baseIsSpecies && !parenIsSpecies;
}

/**
 * Parses a Pokémon Showdown or PKHeX export block into bundle-resolved fields.
 */
export function parseShowdownSet(raw: string, bundle: GameBundle): ParsedShowdownSet {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return {};
  }

  const parsed: ParsedShowdownSet = {};
  const headerLine = lines[0];
  const atIndex = headerLine.lastIndexOf("@");

  let leftSide = headerLine;
  if (atIndex !== -1) {
    leftSide = headerLine.slice(0, atIndex).trim();
    const itemRaw = headerLine.slice(atIndex + 1).trim();
    if (itemRaw.length > 0) {
      if (/^\(?(?:none|no item)\)?$/i.test(itemRaw)) {
        parsed.heldItem = null;
      } else {
        const resolvedItem = resolveBundleSlug(itemRaw, bundle.items);
        if (resolvedItem) {
          parsed.heldItem = resolvedItem;
        }
      }
    }
  }

  const withoutGender = leftSide.replace(/\s+\((?:M|F)\)\s*$/i, "").trim();
  const nickMatch = withoutGender.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (nickMatch) {
    const nickname = nickMatch[1].trim();
    const parenPart = nickMatch[2].trim();
    if (
      nickname.length > 0 &&
      !isPokemonFormHeader(withoutGender, nickname, parenPart, bundle.pokemon)
    ) {
      parsed.nickname = nickname;
    }
  }

  const moves: string[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];

    const abilityMatch = line.match(/^Ability:\s*(.+)$/i);
    if (abilityMatch) {
      const resolvedAbility = resolveBundleSlug(abilityMatch[1], bundle.abilities);
      if (resolvedAbility) {
        parsed.ability = resolvedAbility;
      }
      continue;
    }

    const levelMatch = line.match(/^Level:\s*(\d+)$/i);
    if (levelMatch) {
      const level = Number.parseInt(levelMatch[1], 10);
      if (Number.isFinite(level)) {
        parsed.level = clampInt(level, 1, 100);
      }
      continue;
    }

    const natureMatch =
      line.match(/^([a-zA-Z]+)\s+Nature$/i) ?? line.match(/^Nature:\s*([a-zA-Z]+)$/i);
    if (natureMatch) {
      const resolvedNature = resolveBundleSlug(natureMatch[1], bundle.natures);
      if (resolvedNature) {
        parsed.nature = resolvedNature;
      }
      continue;
    }

    const ivMatch = line.match(/^IVs:\s*(.+)$/i);
    if (ivMatch) {
      parsed.ivs = parseStatSpreadLine(ivMatch[1], MAX_IV_SPREAD, 0, 31);
      continue;
    }

    const evMatch = line.match(/^EVs:\s*(.+)$/i);
    if (evMatch) {
      parsed.evs = parseStatSpreadLine(evMatch[1], ZERO_SPREAD, 0, 252);
      continue;
    }

    const moveMatch = line.match(/^[-•]\s*(.+)$/);
    if (moveMatch && moves.length < 4) {
      const moveSlug = resolveMoveSlug(moveMatch[1], bundle);
      if (moveSlug) {
        moves.push(moveSlug);
      }
    }
  }

  if (moves.length > 0) {
    parsed.moves = moves;
  }

  return parsed;
}

/** Formats a nature for a dropdown, e.g. "Adamant (+Atk / -SpA)". */
export function formatNatureLabel(
  nature: NatureEntry,
  labels: Record<StatKey, string>,
): string {
  const inc = normalizeNatureStatKey(nature.increased_stat);
  const dec = normalizeNatureStatKey(nature.decreased_stat);
  if (inc && dec && inc !== dec) {
    return `${nature.name} (+${labels[inc]} / -${labels[dec]})`;
  }
  return `${nature.name} (Neutral)`;
}

/**
 * Every move a Pokemon can learn (level-up, machine, tutor, egg) that exists
 * in `movesRecord`, de-duplicated and sorted by move name.
 */
export function getLearnsetMoveSlugs(
  pokemon: PokemonEntry | undefined,
  movesRecord: Record<string, MoveEntry>,
): string[] {
  if (!pokemon) {
    return [];
  }
  const { level_up, machine, tutor, egg } = pokemon.learnset;
  const slugs = new Set(
    [...level_up.map((entry) => entry.move), ...machine, ...tutor, ...egg].filter(
      (slug) => Object.prototype.hasOwnProperty.call(movesRecord, slug),
    ),
  );
  return Array.from(slugs).sort((a, b) =>
    movesRecord[a].name.localeCompare(movesRecord[b].name),
  );
}
