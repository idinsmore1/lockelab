import { titleCaseSlug } from "./format";
import {
  calculate, Field, Generations, Move, Pokemon, Side, Stats, toID,
  type GenerationNum, type State, type StatsTable,
} from "@smogon/calc";
import type { GameBundle, MoveCategory, MoveEntry, PokemonEntry, StatSpread, TrainerPokemon } from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { clampInt, MAX_IV_SPREAD, ZERO_SPREAD } from "./stats";

export type CalcStatus = "" | "brn" | "par" | "psn" | "tox" | "slp" | "fbt";
export type CalcWeather = "" | "Sun" | "Rain" | "Sand" | "Hail" | "Snow";
export type CalcTerrain = "None" | "Electric" | "Grassy" | "Misty" | "Psychic";
export interface CalcBoosts { attack: number; defense: number; sp_atk: number; sp_def: number; speed: number; }
export const ZERO_BOOSTS: CalcBoosts = { attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };

export interface CalcPokemonState {
  pokemonSlug: string; label: string; level: number; ability: string | null; nature: string | null;
  heldItem: string | null; moves: string[]; ivs: StatSpread; evs: StatSpread; boosts: CalcBoosts;
  status: CalcStatus; curHpPercent: number; abilityOn?: boolean; useZ?: boolean;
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
export interface CalcFieldState {
  gameType: "Singles" | "Doubles"; weather: CalcWeather; terrain: CalcTerrain;
  isGravity: boolean; isCrit: boolean; playerCrits: MoveCritTuple; opponentCrits: MoveCritTuple;
  playerSide: CalcSideField; opponentSide: CalcSideField;
}
export const DEFAULT_FIELD_STATE: CalcFieldState = {
  gameType: "Singles", weather: "", terrain: "None", isGravity: false, isCrit: false,
  playerCrits: [...NO_CRITS], opponentCrits: [...NO_CRITS],
  playerSide: { ...DEFAULT_SIDE_FIELD }, opponentSide: { ...DEFAULT_SIDE_FIELD },
};
export interface MoveCalcResult {
  slotIndex: number; moveSlug: string; moveName: string; moveType: string; category: MoveCategory;
  isCrit: boolean; minDamage: number; maxDamage: number; minPercent: number; maxPercent: number;
  defenderMaxHp: number; rolls: number[]; koText: string; fullDesc: string;
  recoilText?: string; recoveryText?: string; hits?: number;
}
export interface MatchupCalcResult {
  playerMoves: MoveCalcResult[]; opponentMoves: MoveCalcResult[];
  playerSpeed: number; opponentSpeed: number; fasterSide: "player" | "opponent" | "tie";
  playerMaxHp: number; opponentMaxHp: number;
}

type SmogonGeneration = ReturnType<typeof Generations.get>;
type SmogonTypeName = NonNullable<State.Pokemon["teraType"]>;
type SmogonMoveOverrides = NonNullable<State.Move["overrides"]>;
type SmogonMoveCategory = NonNullable<SmogonMoveOverrides["category"]>;
type SmogonStatName = "atk" | "def" | "spa" | "spd" | "spe";

const VALID_SMOGON_TYPES = new Set([
  "Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison",
  "Ground", "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy", "Stellar",
]);
const MOVE_CATEGORY_MAP: Record<MoveCategory, SmogonMoveCategory> = { physical: "Physical", special: "Special", status: "Status" };
const ROLL_COUNT = 16;
const round1 = (v: number): number => Math.round(v * 10) / 10;
const slugTitle = (slug: string): string => titleCaseSlug(slug, "-");
const fillRolls = (v: number): number[] => Array.from({ length: ROLL_COUNT }, () => v);

function toSmogonType(raw: string): SmogonTypeName {
  const f = titleCaseSlug(raw.trim().toLowerCase(), "-");
  return (VALID_SMOGON_TYPES.has(f) ? f : "Normal") as SmogonTypeName;
}
const toSmogonTypes = (types: string[]): [SmogonTypeName] | [SmogonTypeName, SmogonTypeName] =>
  types.length >= 2 ? [toSmogonType(types[0]), toSmogonType(types[1])] : [types.length === 1 ? toSmogonType(types[0]) : "Normal"];

function getLevelUpMovesAtOrBelow(pokemon: PokemonEntry | undefined, level: number, mode: "first" | "latest"): string[] {
  if (!pokemon) return [];
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const e of [...pokemon.learnset.level_up].filter((x) => x.level <= level).sort((a, b) => a.level - b.level)) {
    if (!seen.has(e.move)) { seen.add(e.move); deduped.push(e.move); }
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
    label: opts.label?.trim() || pokemon?.display_name || (opts.pokemonSlug ? slugTitle(opts.pokemonSlug) : "") || "Unknown",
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

const SMOGON_SPECIES_ALIASES: Record<string, string> = {
  "ogerpon-hearthflame-mask": "Ogerpon-Hearthflame",
  "ogerpon-wellspring-mask": "Ogerpon-Wellspring",
  "ogerpon-cornerstone-mask": "Ogerpon-Cornerstone",
  "tauros-paldea-combat-breed": "Tauros-Paldea-Combat",
  "tauros-paldea-blaze-breed": "Tauros-Paldea-Blaze",
  "tauros-paldea-aqua-breed": "Tauros-Paldea-Aqua",
  "necrozma-dusk": "Necrozma-Dusk-Mane",
  "necrozma-dawn": "Necrozma-Dawn-Wings",
  "greninja-battle-bond": "Greninja-Ash",
  "pikachu-belle": "Pikachu",
  "pikachu-flying": "Pikachu",
  "pikachu-libre": "Pikachu",
  "pikachu-phd": "Pikachu",
  "pikachu-pop-star": "Pikachu",
  "pikachu-rock-star": "Pikachu",
  "pikachu-surfing": "Pikachu",
};

const CUSTOM_WEIGHTS_KG: Record<string, number> = {
  "wishiwashi-sevii-school": 78.6,
  "centiskorch-sevii-mega": 120.0,
  "centiskorch-mega": 120.0,
};

function resolveSmogonSpecies(gen: SmogonGeneration, slug: string, pokemon: PokemonEntry | undefined) {
  const candidates: string[] = [];
  if (slug) {
    if (slug in SMOGON_SPECIES_ALIASES) candidates.push(SMOGON_SPECIES_ALIASES[slug]);
    candidates.push(slug);
    const stripped = slug.replace(/-(normal|plant|altered|land)$/i, "");
    if (stripped !== slug) candidates.push(stripped);
  }
  if (pokemon) candidates.push(pokemon.name, pokemon.display_name, pokemon.species_slug, ...pokemon.aliases);
  for (const c of candidates) {
    const found = toID(c) ? gen.species.get(toID(c)) : undefined;
    if (found) return { speciesName: found.name, matchedInGen: true };
  }
  return { speciesName: gen.species.get(toID("bulbasaur"))?.name ?? "Bulbasaur", matchedInGen: false };
}

const SMOGON_NAME_EQUIVALENTS: Record<string, string> = {
  "blubber-defense": "Multiscale",
  "cash-splash": "Water Bubble",
  "necrozium-z": "Ultranecrozium Z",
};
const GEN3_SPECIAL_TYPES = new Set(["fire", "water", "grass", "electric", "ice", "psychic", "dragon", "dark"]);
const MOLD_BREAKER_ABILITIES = new Set(["mold-breaker", "teravolt", "turboblaze"]);
const CRIT_IMMUNE_ABILITIES = new Set(["battle-armor", "shell-armor"]);
const KICKING_MOVES = new Set([
  "axe-kick", "blaze-kick", "double-kick", "high-jump-kick", "jump-kick", "low-kick", "low-sweep",
  "mega-kick", "pyro-ball", "rolling-kick", "stomp", "thunderous-kick", "triple-arrows", "triple-axel", "triple-kick", "trop-kick",
]);
const PUNCHING_MOVES = new Set([
  "bullet-punch", "comet-punch", "dizzy-punch", "double-iron-bash", "drain-punch", "dynamic-punch",
  "fire-punch", "focus-punch", "hammer-arm", "headlong-rush", "ice-hammer", "ice-punch", "jet-punch",
  "mach-punch", "mega-punch", "meteor-mash", "plasma-fists", "power-up-punch", "rage-fist",
  "shadow-punch", "sky-uppercut", "surging-strikes", "thunder-punch", "wicked-blow",
]);
const BONE_MOVES = new Set(["bone-club", "bone-rush", "bonemerang", "shadow-bone"]);
const PARASITIC_WASTE_MOVES = new Set([
  "sludge-bomb", "gunk-shot", "poison-jab", "sludge-wave", "cross-poison", "poison-fang",
  "poison-tail", "poison-sting", "smog", "sludge", "barb-barrage", "dire-claw",
  "malignant-chain", "mortal-spin", "shell-side-arm", "twineedle",
]);
const VARIABLE_BP_MOVES = new Set([
  "return", "frustration", "electro-ball", "gyro-ball", "grass-knot", "low-kick", "heavy-slam", "heat-crash",
  "flail", "reversal", "eruption", "water-spout", "dragon-energy", "crush-grip", "wring-out", "hard-press",
  "punishment", "stored-power", "power-trip", "trump-card", "fling", "natural-gift", "spit-up", "magnitude", "present",
]);
const UNKNOCKABLE_SPECIAL_ITEMS = new Set(["eternamax-orb", "blue-orb", "red-orb", "rusted-sword", "rusted-shield"]);

function isCustomUnknockableItem(bundle: GameBundle, defenderState: CalcPokemonState): boolean {
  const itemSlug = defenderState.heldItem;
  if (!itemSlug) return false;
  if (UNKNOCKABLE_SPECIAL_ITEMS.has(itemSlug)) return true;
  if (defenderState.pokemonSlug === "dialga-primal" && itemSlug === "adamant-orb") return true;
  const cat = bundle.items[itemSlug]?.category;
  return cat === "mega-stones" || cat === "z-crystals";
}

function getModifiedStat(stat: number, mod: number): number {
  const clamped = clampInt(mod, -6, 6);
  return clamped >= 0 ? Math.floor((stat * (2 + clamped)) / 2) : Math.floor((stat * 2) / (2 - clamped));
}

function getBestQPStat(mon: Pokemon): SmogonStatName {
  let best: SmogonStatName = "atk";
  for (const stat of ["def", "spa", "spd", "spe"] as const) {
    if (getModifiedStat(mon.rawStats[stat], mon.boosts[stat]) > getModifiedStat(mon.rawStats[best], mon.boosts[best])) {
      best = stat;
    }
  }
  return best;
}

function computeTypeEffectiveness(bundle: GameBundle, moveType: string, defenderTypes: string[]): number {
  const rel = bundle.types[moveType]?.damage_relations;
  if (!rel) return 1;
  let mult = 1;
  for (const dt of defenderTypes) {
    if (rel.no_damage_to.includes(dt)) return 0;
    if (rel.double_damage_to.includes(dt)) mult *= 2;
    else if (rel.half_damage_to.includes(dt)) mult *= 0.5;
  }
  return mult;
}

function computeScaledKoText(rolls: number[], defenderHp: number): string {
  if (rolls.length === 0 || rolls[rolls.length - 1] <= 0) return "—";
  const hp = Math.max(1, defenderHp);
  const ohko = rolls.filter((r) => r >= hp).length;
  if (ohko === rolls.length) return "guaranteed OHKO";
  if (ohko > 0) return `${round1((ohko / rolls.length) * 100)}% chance to OHKO`;
  const minR = rolls[0];
  const maxR = rolls[rolls.length - 1];
  for (let hits = 2; hits <= 4; hits += 1) {
    if (minR * hits >= hp) return `guaranteed ${hits}HKO`;
    if (maxR * hits >= hp) {
      if (hits === 2) {
        let wins = 0;
        for (const a of rolls) for (const b of rolls) if (a + b >= hp) wins += 1;
        return `${round1((wins / (rolls.length * rolls.length)) * 100)}% chance to 2HKO`;
      }
      return `possible ${hits}HKO`;
    }
  }
  return `possible ${Math.ceil(hp / maxR)}HKO`;
}

function resolveSmogonName(
  lookup: { get(id: ReturnType<typeof toID>): { name: string } | undefined },
  record: Record<string, { name: string }>,
  slug: string | null,
): string | undefined {
  if (!slug) return undefined;
  if (slug in SMOGON_NAME_EQUIVALENTS) {
    const mapped = lookup.get(toID(SMOGON_NAME_EQUIVALENTS[slug]));
    if (mapped) return mapped.name;
  }
  const bySlug = lookup.get(toID(slug));
  if (bySlug) return bySlug.name;
  const entry = record[slug];
  return entry ? (lookup.get(toID(entry.name))?.name ?? entry.name) : slugTitle(slug);
}

function mapSmogonTable(
  src: { attack: number; defense: number; sp_atk: number; sp_def: number; speed: number; hp?: number },
  genNum: number, min: number, max: number, includeHp: boolean,
): StatsTable {
  const spa = clampInt(src.sp_atk, min, max);
  return {
    ...(includeHp ? { hp: clampInt(src.hp ?? 0, min, max) } : {}),
    atk: clampInt(src.attack, min, max), def: clampInt(src.defense, min, max),
    spa, spd: genNum <= 2 ? spa : clampInt(src.sp_def, min, max), spe: clampInt(src.speed, min, max),
  } as StatsTable;
}

function resolveEmbodyAspectName(slug: string): string {
  if (slug.includes("hearthflame")) return "Embody Aspect (Hearthflame)";
  if (slug.includes("wellspring")) return "Embody Aspect (Wellspring)";
  if (slug.includes("cornerstone")) return "Embody Aspect (Cornerstone)";
  return "Embody Aspect (Teal)";
}

function wrapPokemonClone(
  mon: Pokemon,
  patch: {
    types?: [SmogonTypeName] | [SmogonTypeName, SmogonTypeName];
    clearAbility?: boolean;
    status?: "" | "psn" | "brn" | "par" | "tox" | "slp";
    item?: Pokemon["item"];
    halveDef?: boolean;
    abilityStandIns?: string[][];
    abilityOn?: boolean;
  },
): Pokemon {
  const applyStandIns = (c: Pokemon) => {
    const standIns = patch.abilityStandIns;
    if (standIns && standIns.length > 0) {
      const origHasAbility = c.hasAbility.bind(c);
      c.hasAbility = (...names: string[]) =>
        standIns.some((s) => s.length === names.length && s.every((n, i) => n === names[i])) || origHasAbility(...names);
    }
  };
  const next = mon.clone();
  if (patch.types) next.types = patch.types;
  if (patch.clearAbility) next.ability = undefined;
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.item !== undefined) next.item = patch.item;
  if (patch.abilityOn !== undefined) next.abilityOn = patch.abilityOn;
  applyStandIns(next);
  const origClone = next.clone.bind(next);
  next.clone = () => {
    const c = origClone();
    if (patch.types) c.types = patch.types;
    if (patch.clearAbility) c.ability = undefined;
    if (patch.status !== undefined) c.status = patch.status;
    if (patch.item !== undefined) c.item = patch.item;
    if (patch.halveDef) {
      c.rawStats.def = Math.max(1, Math.floor(c.rawStats.def * 0.5));
      c.stats.def = Math.max(1, Math.floor(c.stats.def * 0.5));
    }
    if (patch.abilityOn !== undefined) c.abilityOn = patch.abilityOn;
    applyStandIns(c);
    return c;
  };
  return next;
}

/**
 * Radical Red custom abilities that are exactly a modifier @smogon/calc already applies for some native ability.
 *
 * The custom ability is reported to the engine as that native ability for the single exact `hasAbility(...)`
 * call that gates the modifier (matched on the full argument list), so the modifier lands in the engine's own
 * 4096-based chain in the same slot instead of scaling the final rolls. Broader checks (e.g. the Mold Breaker
 * ignorable-ability list, which passes many names) never match a stand-in, so Primal Armor stays unbreakable.
 *
 * - Primal Armor: 0.5x final modifier on super-effective hits. Native slot: the defender-ability final modifier
 *   (Multiscale / Fluffy / Punk Rock / Ice Scales / Filter, finalMod 2048 for the half-damage ones), so it is
 *   reproduced with Ice Scales (special hits), Aura Guard (contact hits) or Punk Rock (sound hits).
 * - Feline Prowess: doubles Sp. Atk -> the 8192 attack modifier of an active Stakeout (special moves only).
 * - Sage Power: 1.5x Sp. Atk -> the 6144 attack modifier of an active Plus / Minus (special moves only).
 * - Striker: 1.3x base power of kicking moves -> the 5325 base-power modifier of an active Analytic.
 */
interface RRStandInPlan {
  defenderStandIns: string[][];
  attackerStandIns: string[][];
  forceSoundFlag: boolean;
  handled: Set<string>;
}

function planRRAbilityStandIns(
  atkAbility: string, defAbility: string, moveSlug: string, engineMove: Move, attacker: Pokemon, typeEff: number,
): RRStandInPlan {
  const plan: RRStandInPlan = { defenderStandIns: [], attackerStandIns: [], forceSoundFlag: false, handled: new Set() };
  const isSpecial = engineMove.category === "Special";
  if (atkAbility === "feline-prowess" && isSpecial) {
    plan.attackerStandIns.push(["Stakeout"]);
    plan.handled.add(atkAbility);
  } else if (atkAbility === "sage-power" && isSpecial) {
    plan.attackerStandIns.push(["Plus", "Minus"]);
    plan.handled.add(atkAbility);
  } else if (atkAbility === "striker" && KICKING_MOVES.has(moveSlug)) {
    plan.attackerStandIns.push(["Analytic"]);
    plan.handled.add(atkAbility);
  }
  if (defAbility === "primal-armor" && typeEff > 1) {
    if (isSpecial) {
      plan.defenderStandIns.push(["Ice Scales"]);
      plan.handled.add(defAbility);
    } else if (engineMove.category === "Physical") {
      if (engineMove.flags.contact && !attacker.hasAbility("Long Reach")) {
        plan.defenderStandIns.push(["Aura Guard"]);
        plan.handled.add(defAbility);
      } else if (engineMove.flags.sound) {
        plan.defenderStandIns.push(["Punk Rock"]);
        plan.handled.add(defAbility);
      } else if (!attacker.hasAbility("Punk Rock", "Liquid Voice") && !engineMove.isZ && !engineMove.isMax) {
        // The sound flag's only other damage interactions are the attacker's Punk Rock / Liquid Voice
        // (excluded above) and the defender's Soundproof (the defender's real ability is Primal Armor).
        plan.defenderStandIns.push(["Punk Rock"]);
        plan.forceSoundFlag = true;
        plan.handled.add(defAbility);
      }
    }
  }
  return plan;
}

/** Apply a per-hit transform to engine damage, then flatten to the 16 summed rolls like normalizeRolls. */
function mapPerHitRolls(damage: number | number[] | number[][], fn: (roll: number) => number): number[] {
  if (typeof damage === "number") return normalizeRolls(fn(damage));
  if (Array.isArray(damage) && damage.length > 0 && Array.isArray(damage[0])) {
    return normalizeRolls((damage as number[][]).map((hit) => hit.map(fn)));
  }
  return normalizeRolls((damage as number[]).map(fn));
}

function buildSmogonPokemon(
  gen: SmogonGeneration, bundle: GameBundle, state: CalcPokemonState,
  activeWeather: CalcWeather, terrain: CalcTerrain,
): Pokemon {
  const entry = bundle.pokemon[state.pokemonSlug];
  const resolved = resolveSmogonSpecies(gen, state.pokemonSlug, entry);
  const overrideTypes = entry ? toSmogonTypes(entry.types) : undefined;
  const natureEntry = state.nature ? bundle.natures[state.nature] : undefined;
  const nature =
    (state.nature && gen.natures.get(toID(state.nature))?.name) ||
    (natureEntry && gen.natures.get(toID(natureEntry.name))?.name) || "Hardy";
  const isRR = bundle.meta.id.startsWith("radical-red");

  const abilityName = state.ability === "embody-aspect"
    ? resolveEmbodyAspectName(state.pokemonSlug)
    : resolveSmogonName(gen.abilities, bundle.abilities, state.ability);

  const itemName = state.pokemonSlug === "dialga-primal" && state.heldItem === "adamant-orb"
    ? undefined
    : resolveSmogonName(gen.items, bundle.items, state.heldItem);

  const smogonStatus = state.status === "fbt"
    ? (!["poison-heal", "toxic-boost"].includes(state.ability ?? "") ? "psn" : "")
    : state.status;

  const qpEnvActive =
    (state.ability === "protosynthesis" && (activeWeather === "Sun" || state.heldItem === "booster-energy")) ||
    (state.ability === "quark-drive" && (terrain === "Electric" || state.heldItem === "booster-energy"));
  const abilityOn =
    state.ability === "intrepid-sword" || state.ability === "dauntless-shield"
      ? (state.abilityOn ?? isRR)
      : state.ability === "embody-aspect"
        ? (state.abilityOn ?? true)
        : state.abilityOn;

  let mon = new Pokemon(gen, resolved.speciesName, {
    ...(resolved.matchedInGen ? {} : { name: (entry?.display_name ?? state.label) as State.Pokemon["name"] }),
    level: clampInt(state.level, 1, 100),
    ability: abilityName,
    abilityOn,
    ...(qpEnvActive ? { boostedStat: "auto" as const } : {}),
    nature,
    item: itemName,
    ivs: mapSmogonTable(state.ivs, gen.num, 0, 31, true),
    evs: mapSmogonTable(state.evs, gen.num, 0, 252, true),
    boosts: mapSmogonTable(state.boosts, gen.num, -6, 6, false),
    status: smogonStatus,
    ...(entry && overrideTypes
      ? {
          overrides: {
            baseStats: {
              hp: entry.base_stats.hp, atk: entry.base_stats.attack, def: entry.base_stats.defense,
              // Gen 1 has a single Special stat used for both attacking and defending.
              spa: entry.base_stats.sp_atk, spd: gen.num === 1 ? entry.base_stats.sp_atk : entry.base_stats.sp_def,
              spe: entry.base_stats.speed,
            },
            types: overrideTypes,
          },
        }
      : {}),
  });

  if (!state.ability) mon.ability = undefined;
  if (!qpEnvActive && state.abilityOn && (state.ability === "protosynthesis" || state.ability === "quark-drive")) {
    mon.boostedStat = getBestQPStat(mon);
  }

  let targetWeight: number | undefined;
  if (state.pokemonSlug in CUSTOM_WEIGHTS_KG) {
    targetWeight = CUSTOM_WEIGHTS_KG[state.pokemonSlug];
  } else if (!resolved.matchedInGen || toID(state.pokemonSlug) !== toID(resolved.speciesName)) {
    const g9 = Generations.get(9);
    const g9Sp = g9.species.get(toID(state.pokemonSlug)) ?? (entry ? g9.species.get(toID(entry.species_slug)) : undefined);
    if (g9Sp) targetWeight = g9Sp.weightkg;
  }

  const nextSpecies = {
    ...mon.species,
    ...(targetWeight !== undefined ? { weightkg: targetWeight } : {}),
    ...(entry ? { nfe: entry.evolutions.length > 0 } : {}),
  };
  mon.species = nextSpecies;
  if (targetWeight !== undefined) mon.weightkg = targetWeight;

  if (overrideTypes) {
    mon.types = overrideTypes;
    if (mon.types.length !== mon.species.types.length || mon.types.some((t, i) => t !== mon.species.types[i])) {
      mon = wrapPokemonClone(mon, { types: overrideTypes });
    }
  }
  const hpPercent = clampInt(state.curHpPercent, 1, 100);
  if (hpPercent < 100) mon.originalCurHP = Math.max(1, Math.round((mon.maxHP() * hpPercent) / 100));
  return mon;
}

function buildBundleTypeChartGen(gen: SmogonGeneration, bundle: GameBundle): SmogonGeneration {
  const g6 = Generations.get(6);
  const typeNames = [...VALID_SMOGON_TYPES].filter((t) => t !== "Stellar");
  const cache = new Map<string, ReturnType<SmogonGeneration["types"]["get"]>>();
  const wrappedTypes = Object.create(gen.types) as SmogonGeneration["types"];
  wrappedTypes.get = (id) => {
    if (cache.has(id)) return cache.get(id);
    const base = gen.types.get(id) ?? g6.types.get(id);
    const rel = bundle.types[id]?.damage_relations;
    let out = base;
    if (base && rel) {
      const effectiveness: Record<string, number> = { ...base.effectiveness };
      for (const name of typeNames) {
        const slug = toID(name);
        effectiveness[name] = rel.no_damage_to.includes(slug) ? 0
          : rel.double_damage_to.includes(slug) ? 2
          : rel.half_damage_to.includes(slug) ? 0.5 : 1;
      }
      out = { ...base, effectiveness } as typeof base;
    }
    cache.set(id, out);
    return out;
  };
  return Object.create(gen, { types: { value: wrappedTypes } }) as SmogonGeneration;
}

function buildMoveGenWithG9Fallback(gen: SmogonGeneration): SmogonGeneration {
  const g9 = Generations.get(9);
  const wrappedMoves = Object.create(gen.moves) as SmogonGeneration["moves"];
  wrappedMoves.get = (id) => gen.moves.get(id) ?? g9.moves.get(id);
  return Object.create(gen, { moves: { value: wrappedMoves } }) as SmogonGeneration;
}

function resolveSmogonMove(
  gen: SmogonGeneration, bundle: GameBundle, moveSlug: string, moveEntry: MoveEntry | undefined,
  attacker: Pokemon, attackerState: CalcPokemonState, defenderState: CalcPokemonState,
  isCrit: boolean, effectiveCategory: MoveCategory, mechanicsGen: number, isRR: boolean,
  attackerSpeed: number, defenderSpeed: number,
  hiddenPower: { type: string; power: number } | null,
): { move: Move; usedThiefSwap: boolean } {
  const canUseZ = Boolean(
    attackerState.useZ && attackerState.heldItem &&
    (bundle.items[attackerState.heldItem]?.category === "z-crystals" || attackerState.heldItem.endsWith("ium-z")),
  );
  const smogonCategory = MOVE_CATEGORY_MAP[effectiveCategory];

  if (hiddenPower) {
    const bp = mechanicsGen <= 5 ? hiddenPower.power : 60;
    const mv = new Move(gen, `Hidden Power ${hiddenPower.type}`, {
      ability: attacker.ability,
      item: attacker.item,
      isCrit,
      useZ: canUseZ,
      overrides: { basePower: bp, type: hiddenPower.type as SmogonTypeName, category: smogonCategory },
    });
    return { move: mv, usedThiefSwap: false };
  }

  const isKnockOffFixed = moveSlug === "knock-off" && !canUseZ && (mechanicsGen <= 4 || isCustomUnknockableItem(bundle, defenderState));
  const matched = isKnockOffFixed
    ? gen.moves.get(toID("thief"))
    : (gen.moves.get(toID(moveSlug)) ?? (moveEntry ? gen.moves.get(toID(moveEntry.name)) : undefined));
  const g9Move = !matched && !isKnockOffFixed
    ? (Generations.get(9).moves.get(toID(moveSlug)) ?? (moveEntry ? Generations.get(9).moves.get(toID(moveEntry.name)) : undefined))
    : undefined;

  const moveGen = g9Move ? buildMoveGenWithG9Fallback(gen) : gen;
  const smogonMoveName = matched?.name ?? g9Move?.name ?? "Tackle";

  let basePower: number | undefined;
  if (moveSlug === "sonic-slash") {
    const ratio = attackerSpeed / Math.max(1, defenderSpeed);
    basePower = ratio >= 3 ? 140 : ratio >= 2 ? 120 : 80;
  } else if (moveSlug === "bitter-malice" && defenderState.status !== "") {
    basePower = (moveEntry?.power ?? 60) * 2;
  } else if (moveSlug === "barb-barrage") {
    if (isRR && defenderState.status !== "" && !(matched && (defenderState.status === "psn" || defenderState.status === "tox"))) {
      basePower = (moveEntry?.power ?? 60) * 2;
    } else if (!isRR && !matched && (defenderState.status === "psn" || defenderState.status === "tox")) {
      basePower = (moveEntry?.power ?? 60) * 2;
    } else if (moveEntry && moveEntry.power !== null) {
      basePower = moveEntry.power;
    }
  } else if (moveSlug === "facade" && attackerState.status === "fbt" && !attacker.status) {
    basePower = (moveEntry?.power ?? 70) * 2;
  } else if (VARIABLE_BP_MOVES.has(moveSlug) && (moveEntry?.power === 1 || moveEntry?.power === null)) {
    basePower = undefined;
  } else if (moveEntry && moveEntry.power !== null) {
    basePower = moveEntry.power;
  }

  const baseFlags = matched?.flags ?? g9Move?.flags;
  let flagsOverride: Record<string, number> | undefined;
  if (moveSlug === "aqua-fang") {
    flagsOverride = { ...(baseFlags ?? {}), contact: 1, protect: 1, mirror: 1, bite: 1 };
  } else if (isRR && (moveSlug === "shadow-claw" || moveSlug === "cut" || moveSlug === "sonic-slash")) {
    flagsOverride = { ...(baseFlags ?? {}), contact: 1, protect: 1, mirror: 1, slicing: 1 };
  } else if (!matched && !g9Move && effectiveCategory === "special") {
    flagsOverride = { protect: 1, mirror: 1 };
  }

  const atkAbility = attackerState.ability ?? "";
  const moveType = moveEntry?.type ?? "normal";
  const blazingSoulPriority =
    atkAbility === "blazing-soul" && moveType === "fire" && clampInt(attackerState.curHpPercent, 1, 100) === 100
      ? Math.max(1, (moveEntry?.priority ?? 0) + 1)
      : undefined;

  const overrides: Record<string, unknown> = {
    ...(matched || g9Move ? {} : { name: (moveEntry?.name ?? slugTitle(moveSlug)) as State.Move["name"] }),
    ...(basePower !== undefined ? { basePower } : {}),
    type: toSmogonType(moveType),
    category: smogonCategory,
    ...(flagsOverride ? { flags: flagsOverride } : {}),
    ...(blazingSoulPriority !== undefined ? { priority: blazingSoulPriority } : {}),
  };

  const mv = new Move(moveGen, smogonMoveName, {
    ability: attacker.ability,
    item: attacker.item,
    isCrit,
    useZ: canUseZ,
    overrides: overrides as SmogonMoveOverrides,
  });
  return { move: mv, usedThiefSwap: isKnockOffFixed };
}

function normalizeRolls(damage: number | number[] | number[][]): number[] {
  if (typeof damage === "number") return fillRolls(damage);
  if (!Array.isArray(damage) || damage.length === 0) return fillRolls(0);
  if (typeof damage[0] === "number") {
    const flat = damage as number[];
    if (flat.length === ROLL_COUNT) return [...flat];
    if (flat.length === 1) return fillRolls(flat[0]);
    // Gen 1-2 have 39 rolls: sample evenly while keeping both the true min and true max.
    return Array.from({ length: ROLL_COUNT }, (_, i) => flat[Math.round((i * (flat.length - 1)) / (ROLL_COUNT - 1))] ?? 0);
  }
  const hits = damage as number[][];
  return Array.from({ length: ROLL_COUNT }, (_, r) =>
    hits.reduce((sum, h) => sum + (h.length ? (h[Math.min(r, h.length - 1)] ?? 0) : 0), 0),
  );
}

const zeroMoveResult = (
  slotIndex: number, moveSlug: string, moveName: string, moveType: string,
  category: MoveCategory, isCrit: boolean, defenderMaxHp: number, fullDesc: string,
): MoveCalcResult => ({
  slotIndex, moveSlug, moveName, moveType, category, isCrit,
  minDamage: 0, maxDamage: 0, minPercent: 0, maxPercent: 0, defenderMaxHp,
  rolls: fillRolls(0), koText: "—", fullDesc,
});

function buildEvioliteAwareGen(gen: SmogonGeneration, defenderName: string, isNfe: boolean): SmogonGeneration {
  const current = gen.species.get(toID(defenderName));
  if (Boolean(current?.nfe) === isNfe && current !== undefined) return gen;
  const targetId = toID(defenderName);
  const wrappedSpecies = Object.create(gen.species) as SmogonGeneration["species"];
  wrappedSpecies.get = (id) => {
    const sp = gen.species.get(id);
    if (id === targetId) {
      if (sp) return { ...sp, nfe: isNfe };
      if (isNfe) {
        const fallback = gen.species.get(toID("bulbasaur"));
        if (fallback) return { ...fallback, nfe: true };
      }
    }
    return sp;
  };
  return Object.create(gen, { species: { value: wrappedSpecies } }) as SmogonGeneration;
}

function calculateSingleMove(
  gen: SmogonGeneration, bundle: GameBundle, attacker: Pokemon, defender: Pokemon,
  attackerState: CalcPokemonState, defenderState: CalcPokemonState,
  moveSlug: string, slotIndex: number, smogonField: Field, isCrit: boolean,
  attackerSpeed: number, defenderSpeed: number,
): MoveCalcResult {
  const moveEntry = bundle.moves[moveSlug];
  const moveName = moveEntry?.name ?? (slugTitle(moveSlug) || moveSlug);
  const rawMoveType = moveEntry?.type ?? "normal";
  const rawCategory: MoveCategory = moveEntry?.category ?? "status";
  const defenderMaxHp = Math.max(1, defender.maxHP());

  if (!moveEntry || rawCategory === "status") {
    return zeroMoveResult(slotIndex, moveSlug, moveName, rawMoveType, rawCategory, false, defenderMaxHp,
      `${attackerState.label} ${moveName} vs. ${defenderState.label}: Status move`);
  }

  const mechanicsGen = clampInt(bundle.meta.mechanics_generation ?? bundle.meta.generation, 1, 9);
  const isRR = bundle.meta.id.startsWith("radical-red");
  const isHiddenPower = moveSlug === "hidden-power" || toID(moveSlug) === "hiddenpower";
  const hiddenPower = isHiddenPower
    ? Stats.getHiddenPower(Generations.get((mechanicsGen <= 2 ? 2 : mechanicsGen <= 5 ? 4 : 6) as GenerationNum), attacker.ivs)
    : null;
  const preMoveType = hiddenPower ? hiddenPower.type.toLowerCase() : rawMoveType;

  let effectiveCategory: MoveCategory = rawCategory;
  // Gen 1-3: physical/special is decided by the move's type, and Hidden Power's type comes from IVs/DVs.
  if (hiddenPower && mechanicsGen <= 3) {
    effectiveCategory = GEN3_SPECIAL_TYPES.has(preMoveType) ? "special" : "physical";
  }
  if (moveSlug === "draco-barrage") {
    const effAtk = getModifiedStat(attacker.rawStats.atk, attacker.boosts.atk);
    const effSpa = getModifiedStat(attacker.rawStats.spa, attacker.boosts.spa);
    effectiveCategory = effAtk > effSpa ? "physical" : "special";
  }

  try {
    const atkAbility = attackerState.ability ?? "";
    const defAbility = defenderState.ability ?? "";
    const ignoresAbility = MOLD_BREAKER_ABILITIES.has(atkAbility);
    const isBoneZone = atkAbility === "bone-zone" && BONE_MOVES.has(moveSlug);
    const defenderEntry = bundle.pokemon[defenderState.pokemonSlug];
    const defenderTypes = defenderEntry?.types ?? defender.types.map((t) => t.toLowerCase());

    if (moveSlug === "super-fang" || moveSlug === "ruination") {
      if (smogonField.defenderSide.isProtected) {
        return zeroMoveResult(slotIndex, moveSlug, moveName, preMoveType, effectiveCategory, isCrit, defenderMaxHp,
          `${attacker.name} ${moveName} vs. ${defender.name}: 0-0 (0 - 0%) -- protected`);
      }
      const bypassesGhost =
        preMoveType === "normal" &&
        (atkAbility === "scrappy" || atkAbility === "minds-eye" || smogonField.defenderSide.isForesight);
      const checkedTypes = bypassesGhost ? defenderTypes.filter((t) => t !== "ghost") : defenderTypes;
      const eff = computeTypeEffectiveness(bundle, preMoveType, checkedTypes);
      if (eff === 0) {
        return zeroMoveResult(slotIndex, moveSlug, moveName, preMoveType, effectiveCategory, isCrit, defenderMaxHp,
          `${attacker.name} ${moveName} vs. ${defender.name}: 0-0 (0 - 0%) -- no effect`);
      }
      const dmg = Math.max(1, Math.floor(defender.originalCurHP / 2));
      const rolls = fillRolls(dmg);
      const minPercent = round1((dmg / defenderMaxHp) * 100);
      const koText = computeScaledKoText(rolls, defender.originalCurHP);
      return {
        slotIndex, moveSlug, moveName, moveType: preMoveType, category: effectiveCategory, isCrit: false,
        minDamage: dmg, maxDamage: dmg, minPercent, maxPercent: minPercent, defenderMaxHp,
        rolls, koText,
        fullDesc: `${attacker.name} ${moveName} vs. ${defender.name}: ${dmg}-${dmg} (${minPercent} - ${minPercent}%) -- ${koText}`,
      };
    }

    if (defAbility === "mountaineer" && !ignoresAbility && !isBoneZone && preMoveType === "rock") {
      return zeroMoveResult(slotIndex, moveSlug, moveName, preMoveType, effectiveCategory, isCrit, defenderMaxHp,
        `${attacker.name} ${moveName} vs. ${defender.name}: 0-0 (0 - 0%) -- immune (Mountaineer)`);
    }

    const typeEff = computeTypeEffectiveness(bundle, preMoveType, defenderTypes);
    let calcAttacker = attacker;
    let calcDefender = defender;
    let keptBoneTypes: string[] | null = null;
    let dracoNoFairyTypes: string[] | null = null;

    const defenderPatch: Parameters<typeof wrapPokemonClone>[1] = {};
    let needsDefenderWrap = false;

    // Bone Zone: bone moves ignore type immunities, resistances, and Levitate while keeping weaknesses.
    if (isBoneZone && (typeEff < 1 || defAbility === "levitate")) {
      const kept = defenderTypes.filter((dt) => computeTypeEffectiveness(bundle, preMoveType, [dt]) >= 1);
      keptBoneTypes = kept;
      defenderPatch.types = kept.length > 0
        ? toSmogonTypes(kept)
        : ([preMoveType === "ghost" ? "Water" : "Normal"] as [SmogonTypeName]);
      if (defAbility === "levitate") defenderPatch.clearAbility = true;
      needsDefenderWrap = true;
    } else if (moveSlug === "draco-barrage" && defenderTypes.includes("fairy")) {
      dracoNoFairyTypes = defenderTypes.map((t) => (t === "fairy" ? "normal" : t));
      defenderPatch.types = toSmogonTypes(dracoNoFairyTypes);
      needsDefenderWrap = true;
    }

    if (
      defenderState.status === "fbt" &&
      calcDefender.status === "psn" &&
      (moveSlug === "venoshock" || (moveSlug === "barb-barrage" && !isRR) || atkAbility === "merciless")
    ) {
      defenderPatch.status = "";
      needsDefenderWrap = true;
    }

    if (defAbility === "self-sufficient" && !calcDefender.item && moveSlug !== "knock-off" && moveSlug !== "poltergeist") {
      defenderPatch.item = "Leftovers" as Pokemon["item"];
      needsDefenderWrap = true;
    }

    if (needsDefenderWrap) {
      calcDefender = wrapPokemonClone(calcDefender, defenderPatch);
    }

    if (moveSlug === "soul-robbery") {
      const statKeys = ["atk", "def", "spa", "spd", "spe"] as const;
      if (statKeys.some((s) => calcDefender.boosts[s] > 0)) {
        calcAttacker = calcAttacker.clone();
        if (calcDefender === defender) calcDefender = wrapPokemonClone(calcDefender, {});
        for (const s of statKeys) {
          if (calcDefender.boosts[s] > 0) {
            calcAttacker.boosts[s] = Math.min(6, calcAttacker.boosts[s] + calcDefender.boosts[s]);
            calcDefender.boosts[s] = 0;
          }
        }
      }
    }

    let calcField = smogonField;
    if (!ignoresAbility && (defAbility === "mountaineer" || defAbility === "frozen-mist")) {
      const clearSR = calcField.defenderSide.isSR;
      const clearSpikes = defAbility === "frozen-mist" && calcField.defenderSide.spikes > 0;
      if (clearSR || clearSpikes) {
        calcField = calcField.clone();
        if (clearSR) calcField.defenderSide.isSR = false;
        if (clearSpikes) calcField.defenderSide.spikes = 0;
      }
    }

    const { move: smogonMove, usedThiefSwap } = resolveSmogonMove(
      gen, bundle, moveSlug, moveEntry, calcAttacker, attackerState, defenderState,
      isCrit, effectiveCategory, mechanicsGen, isRR, attackerSpeed, defenderSpeed, hiddenPower,
    );
    const calcGen = defenderEntry && calcDefender.hasItem("Eviolite")
      ? buildEvioliteAwareGen(gen, calcDefender.name, defenderEntry.evolutions.length > 0)
      : gen;

    let result = calculate(calcGen, calcAttacker, calcDefender, smogonMove, calcField);
    let effectiveMoveType = result.move.type && result.move.type !== "???" ? result.move.type.toLowerCase() : preMoveType;
    const typeEffAgainstDefender = (moveType: string): number => keptBoneTypes
      ? (keptBoneTypes.length > 0 ? computeTypeEffectiveness(bundle, moveType, keptBoneTypes) : 1)
      : dracoNoFairyTypes
        ? computeTypeEffectiveness(bundle, moveType, dracoNoFairyTypes)
        : computeTypeEffectiveness(bundle, moveType, defenderTypes);
    let effectiveTypeEff = typeEffAgainstDefender(effectiveMoveType);

    // Radical Red custom abilities that map exactly onto a native engine modifier are re-run through the
    // engine so the modifier is chained at its real stage instead of scaling the final rolls.
    const standIns = mechanicsGen >= 7 && isRR
      ? planRRAbilityStandIns(atkAbility, defAbility, moveSlug, result.move, calcAttacker, effectiveTypeEff)
      : null;
    if (standIns && standIns.handled.size > 0) {
      const standInDefender = standIns.defenderStandIns.length > 0
        ? wrapPokemonClone(calcDefender, { abilityStandIns: standIns.defenderStandIns })
        : calcDefender;
      // The attacker stand-ins are all "ability is active" modifiers, so the engine also needs abilityOn.
      const standInAttacker = standIns.attackerStandIns.length > 0
        ? wrapPokemonClone(calcAttacker, { abilityStandIns: standIns.attackerStandIns, abilityOn: true })
        : calcAttacker;
      let standInMove = smogonMove;
      if (standIns.forceSoundFlag) {
        standInMove = smogonMove.clone();
        const flags = { ...standInMove.flags, sound: 1 as const };
        standInMove.flags = flags;
        standInMove.overrides = { ...(standInMove.overrides ?? {}), flags };
      }
      result = calculate(calcGen, standInAttacker, standInDefender, standInMove, calcField);
      effectiveMoveType = result.move.type && result.move.type !== "???" ? result.move.type.toLowerCase() : preMoveType;
      effectiveTypeEff = typeEffAgainstDefender(effectiveMoveType);
    }
    const standInHandled = (ability: string): boolean => Boolean(standIns?.handled.has(ability));

    const rawRolls = normalizeRolls(result.damage);
    const [rawMin, rawMax] = result.range();
    if (Math.max(0, rawMax) === 0) {
      return zeroMoveResult(slotIndex, moveSlug, moveName, effectiveMoveType, effectiveCategory, isCrit, defenderMaxHp,
        `${attacker.name} ${usedThiefSwap ? moveName : smogonMove.name} vs. ${defender.name}: 0-0 (0 - 0%) -- no effect`);
    }

    // Custom ROM hack damage modifiers that vanilla @smogon/calc does not model natively:
    let customMult = 1;
    let applyFrostbite = false;
    const notes: string[] = [];

    // Gen 4 + Fairy (e.g. Renegade Platinum): the Gen 4 engine applies 2x crits (3x Sniper) natively; just label it.
    if (mechanicsGen === 4 && "fairy" in bundle.types && isCrit && (ignoresAbility || !CRIT_IMMUNE_ABILITIES.has(defAbility))) {
      notes.push("Gen 4 2x crit");
    }

    // Run & Bun / PLA Frostbite: halves Special attack damage exactly like Burn halves Physical damage
    // (floor(x / 2) on each hit, after the type-effectiveness step and before any later multiplier).
    if (attackerState.status === "fbt" && effectiveCategory === "special") {
      applyFrostbite = true;
      notes.push("Frostbite");
    }

    // Radical Red custom abilities. Feline Prowess / Sage Power (Sp. Atk modifiers) and Striker (base-power
    // modifier) are normally applied inside the engine via stand-ins; the multiplier is only a fallback.
    if (atkAbility === "feline-prowess" && effectiveCategory === "special") {
      if (!standInHandled(atkAbility)) customMult *= 2;
      notes.push("Feline Prowess");
    } else if (atkAbility === "sage-power" && effectiveCategory === "special") {
      if (!standInHandled(atkAbility)) customMult *= 1.5;
      notes.push("Sage Power");
    }
    if (atkAbility === "bull-rush" || atkAbility === "quill-rush") {
      customMult *= 1.2;
      notes.push(atkAbility === "bull-rush" ? "Bull Rush" : "Quill Rush");
    }
    if (atkAbility === "striker" && KICKING_MOVES.has(moveSlug)) {
      if (!standInHandled(atkAbility)) customMult *= 1.3;
      notes.push("Striker");
    }
    if (atkAbility === "fatal-precision" && effectiveTypeEff > 1) {
      customMult *= 1.2;
      notes.push("Fatal Precision");
    }
    if (atkAbility === "oraoraoraora" && PUNCHING_MOVES.has(moveSlug)) {
      const hasFullHpShield =
        clampInt(defenderState.curHpPercent, 1, 100) === 100 &&
        ["blubber-defense", "multiscale", "shadow-shield"].includes(defAbility) &&
        !ignoresAbility;
      customMult *= hasFullHpShield ? 2 : 1.5;
      notes.push("ORAORAORAORA!");
    }
    if (defAbility === "primal-armor" && effectiveTypeEff > 1 && !standInHandled(defAbility)) {
      customMult *= 0.5;
      notes.push("Primal Armor");
    }

    if (isRR && moveSlug === "triple-kick" && moveEntry.power === 20 && !smogonMove.isZ) {
      customMult *= 2;
      notes.push("RR Triple Kick");
    }
    if (isRR && atkAbility === "iron-fist" && smogonMove.flags.punch) {
      customMult *= 1.3 / 1.2;
      notes.push("RR Iron Fist");
    }
    if (isRR && atkAbility === "transistor" && effectiveMoveType === "electric") {
      customMult *= 1.5 / 1.3;
      notes.push("RR Transistor");
    }
    if (isRR && calcAttacker.item && attackerState.heldItem?.endsWith("-gem") && attackerState.heldItem.slice(0, -4) === effectiveMoveType) {
      customMult *= 1.5 / 1.3;
      notes.push("RR Gem 1.5x");
    }
    if (isRR && attackerState.heldItem === "electirizer" && attackerState.pokemonSlug === "electivire" && effectiveMoveType === "fighting") {
      customMult *= 1.5;
      notes.push("Electirizer");
    }

    let recoilText: string | undefined, recoveryText: string | undefined;
    if (atkAbility !== "bad-company") {
      try { recoilText = result.recoil("%")?.text || undefined; } catch { /* ignore */ }
    }
    try { recoveryText = result.recovery("%")?.text || undefined; } catch { /* ignore */ }
    const hits = atkAbility === "oraoraoraora" && PUNCHING_MOVES.has(moveSlug)
      ? 2
      : result.move.hits > 1 ? result.move.hits
      : Array.isArray(result.damage) && Array.isArray(result.damage[0]) ? result.damage.length : undefined;

    const displayedMoveName = usedThiefSwap ? moveName : smogonMove.name;

    if (customMult !== 1 || applyFrostbite) {
      // Frostbite is applied per hit (like Burn), before the legacy custom multipliers.
      const baseRolls = applyFrostbite
        ? mapPerHitRolls(result.damage, (r) => (r > 0 ? Math.max(1, Math.floor(r / 2)) : r))
        : rawRolls;
      const scaledRolls = customMult !== 1 ? baseRolls.map((r) => Math.max(1, Math.round(r * customMult))) : baseRolls;
      const minDamage = scaledRolls[0];
      const maxDamage = scaledRolls[scaledRolls.length - 1];
      const minPercent = round1((minDamage / defenderMaxHp) * 100);
      const maxPercent = round1((maxDamage / defenderMaxHp) * 100);
      const koText = computeScaledKoText(scaledRolls, defender.originalCurHP);
      const fullDesc = `${attacker.name} ${displayedMoveName} vs. ${defender.name} [${notes.join(", ")}]: ${minDamage}-${maxDamage} (${minPercent} - ${maxPercent}%) -- ${koText}`;
      if (!recoveryText && atkAbility === "parasitic-waste" && PARASITIC_WASTE_MOVES.has(moveSlug) && maxDamage > 0) {
        const atkMaxHp = Math.max(1, attacker.maxHP());
        const minRec = round1((Math.max(1, Math.floor(minDamage * 0.5)) / atkMaxHp) * 100);
        const maxRec = round1((Math.max(1, Math.floor(maxDamage * 0.5)) / atkMaxHp) * 100);
        recoveryText = `${minRec} - ${maxRec}% recovered`;
      }
      return {
        slotIndex, moveSlug, moveName, moveType: effectiveMoveType, category: effectiveCategory, isCrit,
        minDamage, maxDamage, minPercent, maxPercent, defenderMaxHp,
        rolls: scaledRolls, koText, fullDesc,
        ...(recoilText ? { recoilText } : {}), ...(recoveryText ? { recoveryText } : {}), ...(hits && hits > 1 ? { hits } : {}),
      };
    }

    const minDamage = Math.max(0, rawMin);
    const maxDamage = Math.max(0, rawMax);
    if (!recoveryText && atkAbility === "parasitic-waste" && PARASITIC_WASTE_MOVES.has(moveSlug) && maxDamage > 0) {
      const atkMaxHp = Math.max(1, attacker.maxHP());
      const minRec = round1((Math.max(1, Math.floor(minDamage * 0.5)) / atkMaxHp) * 100);
      const maxRec = round1((Math.max(1, Math.floor(maxDamage * 0.5)) / atkMaxHp) * 100);
      recoveryText = `${minRec} - ${maxRec}% recovered`;
    }
    let koText = result.kochance(false).text || "—";
    let fullDesc = result.fullDesc("%", false);
    if (usedThiefSwap) fullDesc = fullDesc.replace("Thief", moveName);
    // Notes that only label engine-native behaviour (no custom multiplier) still belong in the description.
    if (notes.length > 0) fullDesc = fullDesc.replace(/: (?=\d)/, ` [${notes.join(", ")}]: `);
    if (defenderState.status === "fbt") {
      koText = computeScaledKoText(rawRolls, defender.originalCurHP);
      fullDesc = fullDesc.replace(/\s+after poison damage/g, "");
    }
    if (defAbility === "self-sufficient" && fullDesc.includes("Leftovers recovery")) {
      koText = koText.replace("Leftovers recovery", "Self Sufficient recovery");
      fullDesc = fullDesc.replace("Leftovers recovery", "Self Sufficient recovery");
    }
    return {
      slotIndex, moveSlug, moveName, moveType: effectiveMoveType, category: effectiveCategory, isCrit,
      minDamage, maxDamage, minPercent: round1((minDamage / defenderMaxHp) * 100), maxPercent: round1((maxDamage / defenderMaxHp) * 100),
      defenderMaxHp, rolls: rawRolls, koText, fullDesc,
      ...(recoilText ? { recoilText } : {}), ...(recoveryText ? { recoveryText } : {}), ...(hits && hits > 1 ? { hits } : {}),
    };
  } catch {
    return zeroMoveResult(slotIndex, moveSlug, moveName, preMoveType, effectiveCategory, isCrit, defenderMaxHp,
      `${attackerState.label} ${moveName} vs. ${defenderState.label}: unable to calculate`);
  }
}

const HALVING_SPEED_ITEMS = new Set(["iron-ball", "macho-brace", "power-weight", "power-bracer", "power-belt", "power-lens", "power-band", "power-anklet"]);
const HALVING_SPEED_ITEM_NAMES = ["Iron Ball", "Macho Brace", "Power Weight", "Power Bracer", "Power Belt", "Power Lens", "Power Band", "Power Anklet"] as const;
const WEATHER_SPEED_ABILITIES: ReadonlyArray<[CalcWeather, string, string]> = [
  ["Rain", "Swift Swim", "swift-swim"], ["Sun", "Chlorophyll", "chlorophyll"],
  ["Sand", "Sand Rush", "sand-rush"], ["Hail", "Slush Rush", "slush-rush"], ["Snow", "Slush Rush", "slush-rush"],
];
// Gen 1-2 stat stage drops use fixed percentages (66/50/40/33/28/25%), not 2/(2+n).
const GEN12_DROP_NUMERATORS = [100, 66, 50, 40, 33, 28, 25];
const hasWeatherSuppressState = (state: CalcPokemonState): boolean =>
  state.ability === "cloud-nine" || state.ability === "air-lock";

// Game Freak's 4096-based modifier arithmetic (mirrors @smogon/calc's mechanics/util pokeRound/chainMods).
const pokeRound = (num: number): number => (num % 1 > 0.5 ? Math.ceil(num) : Math.floor(num));
function chainMods(mods: number[], lowerBound: number, upperBound: number): number {
  let m = 4096;
  for (const mod of mods) {
    if (mod !== 4096) m = (m * mod + 2048) >> 12;
  }
  return Math.max(Math.min(m, upperBound), lowerBound);
}

/**
 * Gen 5+ speed: the stat-stage result is multiplied once by the chained (4096ths) speed modifiers
 * (Tailwind, then the ability modifier, then the item modifier) and rounded with pokeRound; paralysis is
 * applied afterwards. Mirrors @smogon/calc's getFinalSpeed, plus the ROM-hack modifiers it does not know.
 */
function computeChainedSpeed(
  mon: Pokemon, state: CalcPokemonState, weather: CalcWeather, terrain: CalcTerrain, isTailwind: boolean, genNum: number, isRR: boolean,
): number {
  const speed = getModifiedStat(mon.stats.spe, state.boosts.speed);
  const mods: number[] = [];
  if (isTailwind) mods.push(8192);

  const hasQuickFeet = mon.hasAbility("Quick Feet") || state.ability === "quick-feet";
  const unburdenActive = state.ability === "unburden" && Boolean(state.abilityOn);
  const qpSpeedActive =
    (state.ability === "protosynthesis" && (weather === "Sun" || state.heldItem === "booster-energy" || state.abilityOn)) ||
    (state.ability === "quark-drive" && (terrain === "Electric" || state.heldItem === "booster-energy" || state.abilityOn));
  const qpBoostsSpeed = (() => {
    const { atk, def, spa, spd, spe } = mon.rawStats;
    return spe > atk && spe > def && spe > spa && spe > spd;
  })();
  if (
    unburdenActive ||
    WEATHER_SPEED_ABILITIES.some(([w, n, s]) => weather === w && (mon.hasAbility(n) || state.ability === s)) ||
    (terrain === "Electric" && (mon.hasAbility("Surge Surfer") || state.ability === "surge-surfer"))
  ) {
    mods.push(8192);
  } else if (hasQuickFeet && state.status !== "") {
    mods.push(6144);
  } else if (state.ability === "slow-start" && state.abilityOn) {
    mods.push(2048);
  } else if (qpSpeedActive && qpBoostsSpeed) {
    mods.push(6144);
  } else if (state.ability === "bull-rush" || state.ability === "quill-rush") {
    mods.push(6144);
  }

  // An active Unburden means the item has been consumed, so no item speed modifier applies.
  if (!unburdenActive) {
    if (mon.hasItem("Choice Scarf") || state.heldItem === "choice-scarf") {
      mods.push(6144);
    } else if (mon.hasItem(...HALVING_SPEED_ITEM_NAMES) || (state.heldItem !== null && HALVING_SPEED_ITEMS.has(state.heldItem))) {
      mods.push(2048);
    } else if ((mon.hasItem("Quick Powder") || state.heldItem === "quick-powder") && (mon.named("Ditto") || state.pokemonSlug === "ditto")) {
      mods.push(8192);
    } else if (isRR && state.heldItem === "leek" && (state.pokemonSlug === "farfetchd" || state.pokemonSlug === "farfetchd-galar")) {
      mods.push(6144);
    } else if (isRR && state.heldItem === "up-grade" && state.pokemonSlug === "porygon-z") {
      mods.push(6144);
    }
  }

  let out = pokeRound((speed * chainMods(mods, 410, 131172)) / 4096);
  if (state.status === "par" && !hasQuickFeet) out = Math.floor((out * (genNum >= 7 ? 50 : 25)) / 100);
  return Math.max(0, Math.min(10000, out));
}

function computeEffectiveSpeed(
  mon: Pokemon, state: CalcPokemonState, weather: CalcWeather, terrain: CalcTerrain, isTailwind: boolean, genNum: number, isRR: boolean,
): number {
  if (genNum >= 5) return computeChainedSpeed(mon, state, weather, terrain, isTailwind, genNum, isRR);
  let speed = mon.stats.spe;
  const boost = clampInt(state.boosts.speed, -6, 6);
  if (genNum <= 2 && boost < 0) speed = Math.max(1, Math.floor((speed * GEN12_DROP_NUMERATORS[-boost]) / 100));
  else if (boost > 0) speed = Math.floor((speed * (2 + boost)) / 2);
  else if (boost < 0) speed = Math.floor((speed * 2) / (2 - boost));

  if (WEATHER_SPEED_ABILITIES.some(([w, n, s]) => weather === w && (mon.hasAbility(n) || state.ability === s))) speed *= 2;
  if (terrain === "Electric" && (mon.hasAbility("Surge Surfer") || state.ability === "surge-surfer")) speed *= 2;
  const hasQuickFeet = mon.hasAbility("Quick Feet") || state.ability === "quick-feet";
  if (hasQuickFeet && state.status !== "") speed = Math.floor(speed * 1.5);
  if (state.ability === "bull-rush" || state.ability === "quill-rush") speed = Math.floor(speed * 1.5);
  if (state.ability === "unburden" && state.abilityOn) speed *= 2;
  if (state.ability === "slow-start" && state.abilityOn) speed = Math.floor(speed * 0.5);
  if (
    (state.ability === "protosynthesis" && (weather === "Sun" || state.heldItem === "booster-energy" || state.abilityOn)) ||
    (state.ability === "quark-drive" && (terrain === "Electric" || state.heldItem === "booster-energy" || state.abilityOn))
  ) {
    const { atk, def, spa, spd, spe } = mon.rawStats;
    if (spe > atk && spe > def && spe > spa && spe > spd) speed = Math.floor(speed * 1.5);
  }
  if (isRR && state.heldItem === "leek" && (state.pokemonSlug === "farfetchd" || state.pokemonSlug === "farfetchd-galar")) speed = Math.floor(speed * 1.5);
  if (isRR && state.heldItem === "up-grade" && state.pokemonSlug === "porygon-z") speed = Math.floor(speed * 1.5);
  if (mon.hasItem("Choice Scarf") || state.heldItem === "choice-scarf") speed = Math.floor(speed * 1.5);
  if ((mon.hasItem("Quick Powder") || state.heldItem === "quick-powder") && (mon.named("Ditto") || state.pokemonSlug === "ditto")) speed *= 2;
  if (mon.hasItem(...HALVING_SPEED_ITEM_NAMES) || (state.heldItem !== null && HALVING_SPEED_ITEMS.has(state.heldItem))) speed = Math.floor(speed * 0.5);
  if (isTailwind) speed *= 2;
  if (state.status === "par" && !hasQuickFeet) speed = Math.floor(speed * (genNum <= 6 ? 0.25 : 0.5));
  return Math.max(0, speed);
}

/**
 * Unboosted stats exactly as the damage engine computes them for this state. Gen 1-2 use DVs
 * (floor(IV / 2), HP DV derived from the other DVs), stat experience and no natures, and Gen 1 has a single
 * Special stat (reported for both Sp. Atk and Sp. Def). Returns null when the Pokemon is not in the bundle.
 */
export function computeCalcStats(bundle: GameBundle, state: CalcPokemonState): StatSpread | null {
  if (!bundle.pokemon[state.pokemonSlug]) return null;
  const genNum = clampInt(bundle.meta.mechanics_generation ?? bundle.meta.generation, 1, 9) as GenerationNum;
  const mon = buildSmogonPokemon(Generations.get(genNum), bundle, state, "", "None");
  const s = mon.rawStats;
  return { hp: s.hp, attack: s.atk, defense: s.def, sp_atk: s.spa, sp_def: s.spd, speed: s.spe };
}

export function calculateMatchup(
  bundle: GameBundle, player: CalcPokemonState, opponent: CalcPokemonState, field: CalcFieldState = DEFAULT_FIELD_STATE,
): MatchupCalcResult {
  const genNum = clampInt(bundle.meta.mechanics_generation ?? bundle.meta.generation, 1, 9) as GenerationNum;
  // Pre-Gen 6 games with an added Fairy type (e.g. Renegade Platinum) keep their own generation's damage
  // formula; only the type chart is taken from the bundle so Fairy matchups resolve.
  const gen = genNum < 6 && "fairy" in bundle.types
    ? buildBundleTypeChartGen(Generations.get(genNum), bundle)
    : Generations.get(genNum);
  const isRR = bundle.meta.id.startsWith("radical-red");
  const activeWeather: CalcWeather = hasWeatherSuppressState(player) || hasWeatherSuppressState(opponent) ? "" : field.weather;
  const playerMon = buildSmogonPokemon(gen, bundle, player, activeWeather, field.terrain);
  const opponentMon = buildSmogonPokemon(gen, bundle, opponent, activeWeather, field.terrain);

  const playerSpeed = computeEffectiveSpeed(playerMon, player, activeWeather, field.terrain, field.playerSide.isTailwind, genNum, isRR);
  const opponentSpeed = computeEffectiveSpeed(opponentMon, opponent, activeWeather, field.terrain, field.opponentSide.isTailwind, genNum, isRR);

  const calcSideMoves = (
    atk: Pokemon, def: Pokemon, atkState: CalcPokemonState, defState: CalcPokemonState,
    atkSide: CalcSideField, defSide: CalcSideField, crits: MoveCritTuple,
    atkSpeed: number, defSpeed: number,
  ): MoveCalcResult[] => {
    const smogonField = new Field({
      gameType: field.gameType, weather: field.weather || undefined, terrain: field.terrain === "None" ? undefined : field.terrain,
      isGravity: field.isGravity, attackerSide: new Side(atkSide), defenderSide: new Side(defSide),
    });
    const results: MoveCalcResult[] = [];
    for (let i = 0; i < Math.min(4, atkState.moves.length); i += 1) {
      const slug = atkState.moves[i];
      if (slug?.trim()) {
        results.push(calculateSingleMove(
          gen, bundle, atk, def, atkState, defState, slug, i, smogonField,
          Boolean(field.isCrit || crits?.[i]), atkSpeed, defSpeed,
        ));
      }
    }
    return results;
  };

  return {
    playerMoves: calcSideMoves(playerMon, opponentMon, player, opponent, field.playerSide, field.opponentSide, field.playerCrits, playerSpeed, opponentSpeed),
    opponentMoves: calcSideMoves(opponentMon, playerMon, opponent, player, field.opponentSide, field.playerSide, field.opponentCrits, opponentSpeed, playerSpeed),
    playerSpeed, opponentSpeed,
    fasterSide: playerSpeed > opponentSpeed ? "player" : opponentSpeed > playerSpeed ? "opponent" : "tie",
    playerMaxHp: playerMon.maxHP(), opponentMaxHp: opponentMon.maxHP(),
  };
}
