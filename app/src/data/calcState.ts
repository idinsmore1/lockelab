import type { GameBundle, MoveCategory, PokemonEntry, StatSpread, TrainerPokemon } from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { titleCaseSlug } from "./format";
import { clampInt, MAX_IV_SPREAD, ZERO_SPREAD } from "./stats";

export type CalcStatus = "" | "brn" | "par" | "psn" | "tox" | "slp" | "fbt";
export type CalcWeather = "" | "Sun" | "Rain" | "Sand" | "Hail" | "Snow" | "Harsh Sunshine" | "Heavy Rain" | "Strong Winds";
export type CalcTerrain = "None" | "Electric" | "Grassy" | "Misty" | "Psychic";
export interface CalcBoosts { attack: number; defense: number; sp_atk: number; sp_def: number; speed: number; }
export const ZERO_BOOSTS: CalcBoosts = { attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };

export interface CalcPokemonState {
  pokemonSlug: string; label: string; level: number; ability: string | null; nature: string | null;
  heldItem: string | null; moves: string[]; ivs: StatSpread; evs: StatSpread; boosts: CalcBoosts;
  status: CalcStatus; curHpPercent: number; curHp?: number; abilityOn?: boolean; useZ?: boolean;
}
export interface CalcSideField {
  isReflect: boolean; isLightScreen: boolean; isAuroraVeil: boolean; isHelpingHand: boolean;
  isTailwind: boolean; isSR: boolean; spikes: 0 | 1 | 2 | 3;
  isProtected: boolean; isSeeded: boolean; isForesight: boolean;
}
export const DEFAULT_SIDE_FIELD: CalcSideField = {
  isReflect: false, isLightScreen: false, isAuroraVeil: false, isHelpingHand: false, isTailwind: false,
  isSR: false, spikes: 0, isProtected: false, isSeeded: false, isForesight: false,
};
export type MoveCritTuple = [boolean, boolean, boolean, boolean];
export const NO_CRITS: MoveCritTuple = [false, false, false, false];
export type MoveHitsTuple = [number | null, number | null, number | null, number | null];
export const DEFAULT_MOVE_HITS: MoveHitsTuple = [null, null, null, null];
export interface CalcFieldState {
  gameType: "Singles" | "Doubles"; weather: CalcWeather; terrain: CalcTerrain;
  isGravity: boolean; isCrit: boolean; playerCrits: MoveCritTuple; opponentCrits: MoveCritTuple;
  playerHits?: MoveHitsTuple; opponentHits?: MoveHitsTuple;
  playerSide: CalcSideField; opponentSide: CalcSideField;
}
export const DEFAULT_FIELD_STATE: CalcFieldState = {
  gameType: "Singles", weather: "", terrain: "None", isGravity: false, isCrit: false,
  playerCrits: [...NO_CRITS], opponentCrits: [...NO_CRITS],
  playerHits: [...DEFAULT_MOVE_HITS], opponentHits: [...DEFAULT_MOVE_HITS],
  playerSide: { ...DEFAULT_SIDE_FIELD }, opponentSide: { ...DEFAULT_SIDE_FIELD },
};
export interface MoveCalcResult {
  slotIndex: number; moveSlug: string; moveName: string; moveType: string; category: MoveCategory;
  isCrit: boolean; minDamage: number; maxDamage: number; minPercent: number; maxPercent: number;
  defenderMaxHp: number; rolls: number[]; koText: string; fullDesc: string;
  recoilText?: string; recoveryText?: string; hits?: number; minHits?: number; maxHits?: number;
}
export interface MatchupCalcResult {
  playerMoves: MoveCalcResult[]; opponentMoves: MoveCalcResult[];
  playerSpeed: number; opponentSpeed: number; fasterSide: "player" | "opponent" | "tie";
  playerMaxHp: number; opponentMaxHp: number;
}

const defaultPokemonSlugCache = new WeakMap<GameBundle, string>();

export function getDefaultPokemonSlug(bundle: GameBundle): string {
  const cached = defaultPokemonSlugCache.get(bundle);
  if (cached !== undefined) return cached;
  let bestSlug = "";
  let bestMon: PokemonEntry | null = null;
  for (const slug in bundle.pokemon) {
    const mon = bundle.pokemon[slug];
    if (
      !bestMon ||
      mon.id < bestMon.id ||
      (mon.id === bestMon.id && mon.display_name.localeCompare(bestMon.display_name) < 0)
    ) {
      bestSlug = slug;
      bestMon = mon;
    }
  }
  defaultPokemonSlugCache.set(bundle, bestSlug);
  return bestSlug;
}

export function getLevelUpMovesAtOrBelow(pokemon: PokemonEntry | undefined, level: number, mode: "first" | "latest"): string[] {
  if (!pokemon) return [];
  const list = pokemon.learnset.level_up;
  if (list.length === 0) return [];
  let isMonotonic = true;
  for (let i = 1; i < list.length; i += 1) {
    if (list[i].level < list[i - 1].level) {
      isMonotonic = false;
      break;
    }
  }
  const ordered = isMonotonic ? list : [...list].sort((a, b) => a.level - b.level);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const e = ordered[i];
    if (e.level > level) {
      if (isMonotonic) break;
      continue;
    }
    if (!seen.has(e.move)) {
      seen.add(e.move);
      deduped.push(e.move);
    }
  }
  return mode === "first" ? deduped.slice(0, 4) : deduped.slice(-4);
}

function buildBaseCalcState(
  bundle: GameBundle,
  opts: {
    pokemonSlug: string; level?: number | null; label?: string | null; ability?: string | null;
    nature?: string | null; heldItem?: string | null; moves?: string[] | null;
    ivs?: StatSpread | null; evs?: StatSpread | null; moveMode: "first" | "latest";
  },
): CalcPokemonState {
  const pokemon = opts.pokemonSlug ? bundle.pokemon[opts.pokemonSlug] : undefined;
  const level = clampInt(opts.level ?? 50, 1, 100);
  const configured = (opts.moves ?? []).filter((s) => s.trim().length > 0).slice(0, 4);
  return {
    pokemonSlug: opts.pokemonSlug,
    label: opts.label?.trim() || pokemon?.display_name || (opts.pokemonSlug ? titleCaseSlug(opts.pokemonSlug, "-") : "") || "Unknown",
    level, ability: opts.ability ?? pokemon?.abilities[0] ?? null, nature: opts.nature ?? "hardy", heldItem: opts.heldItem ?? null,
    moves: configured.length > 0 ? configured : getLevelUpMovesAtOrBelow(pokemon, level, opts.moveMode),
    ivs: opts.ivs ? { ...opts.ivs } : { ...ZERO_SPREAD }, evs: opts.evs ? { ...opts.evs } : { ...ZERO_SPREAD },
    boosts: { ...ZERO_BOOSTS }, status: "", curHpPercent: 100,
  };
}

const EXPLICIT_ITEM_TRANSFORMATIONS: Record<string, Record<string, string>> = {
  "blue-orb": { kyogre: "kyogre-primal" },
  "red-orb": { groudon: "groudon-primal" },
  "adamant-orb": { dialga: "dialga-primal" },
  "eternamax-orb": { eternatus: "eternatus-eternamax" },
  "necrozium-z": {
    "necrozma-dusk": "necrozma-ultra",
    "necrozma-dawn": "necrozma-ultra",
    "necrozma-dusk-mane": "necrozma-ultra",
    "necrozma-dawn-wings": "necrozma-ultra",
  },
  "rusted-sword": { zacian: "zacian-crowned" },
  "rusted-shield": { zamazenta: "zamazenta-crowned" },
  "charizardite-x": { charizard: "charizard-mega-x" },
  "charizardite-y": { charizard: "charizard-mega-y" },
  "mewtwonite-x": { mewtwo: "mewtwo-mega-x" },
  "mewtwonite-y": { mewtwo: "mewtwo-mega-y" },
  applite: { flapple: "flapple-mega", appletun: "appletun-mega" },
  centiskite: { centiskorch: "centiskorch-mega", "centiskorch-sevii": "centiskorch-sevii-mega" },
  toxtricitite: {
    "toxtricity-amped": "toxtricity-mega",
    "toxtricity-low-key": "toxtricity-mega",
    toxtricity: "toxtricity-mega",
  },
};

export function resolveHeldItemTransformation(
  bundle: GameBundle,
  pokemonSlug: string,
  heldItem: string | null,
): string | null {
  if (!pokemonSlug || !heldItem) return null;
  if (heldItem in EXPLICIT_ITEM_TRANSFORMATIONS) {
    const target = EXPLICIT_ITEM_TRANSFORMATIONS[heldItem][pokemonSlug];
    return target && target in bundle.pokemon && target !== pokemonSlug ? target : null;
  }
  if (bundle.items[heldItem]?.category === "mega-stones") {
    const candidates = [`${pokemonSlug}-mega`, `${bundle.pokemon[pokemonSlug]?.species_slug ?? ""}-mega`];
    for (const candidate of candidates) {
      if (candidate !== "-mega" && candidate in bundle.pokemon && candidate !== pokemonSlug) return candidate;
    }
  }
  return null;
}

export const buildCalcStateFromPokemon = (bundle: GameBundle, pokemonSlug: string, level = 50): CalcPokemonState =>
  buildBaseCalcState(bundle, { pokemonSlug, level, moveMode: "first" });

export const buildCalcStateFromEncounter = (bundle: GameBundle, record: EncounterRecord): CalcPokemonState =>
  buildBaseCalcState(bundle, {
    pokemonSlug: record.pokemonSlug ?? "", level: record.level, label: record.nickname,
    ability: record.ability, nature: record.nature, heldItem: record.heldItem,
    moves: record.moves, ivs: record.ivs, evs: record.evs, moveMode: "latest",
  });

export const buildCalcStateFromTrainerPokemon = (bundle: GameBundle, mon: TrainerPokemon): CalcPokemonState => {
  const transformedSlug = resolveHeldItemTransformation(bundle, mon.pokemon_id, mon.held_item);
  const pokemonSlug = transformedSlug ?? mon.pokemon_id;
  const ability = transformedSlug ? (bundle.pokemon[transformedSlug]?.abilities[0] ?? mon.ability) : mon.ability;
  const ivs = mon.ivs ?? (bundle.meta.id === "run-and-bun" ? MAX_IV_SPREAD : null);
  return buildBaseCalcState(bundle, {
    pokemonSlug, level: mon.level, ability, nature: mon.nature,
    heldItem: mon.held_item, moves: mon.moves, ivs, evs: mon.evs, moveMode: "latest",
  });
};
