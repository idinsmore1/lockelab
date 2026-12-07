import { titleCaseSlug } from "./format";
import {
  calculate,
  Field,
  Generations,
  Move,
  Pokemon,
  Side,
  toID,
  type GenerationNum,
  type State,
  type StatsTable,
} from "@smogon/calc";
import type {
  GameBundle,
  MoveCategory,
  MoveEntry,
  PokemonEntry,
  StatSpread,
  TrainerPokemon,
} from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { clampInt, ZERO_SPREAD } from "./stats";

export type CalcStatus = "" | "brn" | "par" | "psn" | "tox" | "slp";
export type CalcWeather = "" | "Sun" | "Rain" | "Sand" | "Hail" | "Snow";
export type CalcTerrain = "None" | "Electric" | "Grassy" | "Misty" | "Psychic";

export interface CalcBoosts {
  attack: number;
  defense: number;
  sp_atk: number;
  sp_def: number;
  speed: number;
}

export const ZERO_BOOSTS: CalcBoosts = {
  attack: 0,
  defense: 0,
  sp_atk: 0,
  sp_def: 0,
  speed: 0,
};

export interface CalcPokemonState {
  pokemonSlug: string;
  label: string;
  level: number;
  ability: string | null;
  nature: string | null;
  heldItem: string | null;
  moves: string[];
  ivs: StatSpread;
  evs: StatSpread;
  boosts: CalcBoosts;
  status: CalcStatus;
  curHpPercent: number;
}

export interface CalcSideField {
  isReflect: boolean;
  isLightScreen: boolean;
  isAuroraVeil: boolean;
  isHelpingHand: boolean;
  isTailwind: boolean;
  isSR: boolean;
  spikes: 0 | 1 | 2 | 3;
  isProtected: boolean;
  isSeeded: boolean;
  isForesight: boolean;
}

export const DEFAULT_SIDE_FIELD: CalcSideField = {
  isReflect: false,
  isLightScreen: false,
  isAuroraVeil: false,
  isHelpingHand: false,
  isTailwind: false,
  isSR: false,
  spikes: 0,
  isProtected: false,
  isSeeded: false,
  isForesight: false,
};

export type MoveCritTuple = [boolean, boolean, boolean, boolean];

export const NO_CRITS: MoveCritTuple = [false, false, false, false];

export interface CalcFieldState {
  gameType: "Singles" | "Doubles";
  weather: CalcWeather;
  terrain: CalcTerrain;
  isGravity: boolean;
  isCrit: boolean;
  playerCrits: MoveCritTuple;
  opponentCrits: MoveCritTuple;
  playerSide: CalcSideField;
  opponentSide: CalcSideField;
}

export const DEFAULT_FIELD_STATE: CalcFieldState = {
  gameType: "Singles",
  weather: "",
  terrain: "None",
  isGravity: false,
  isCrit: false,
  playerCrits: [...NO_CRITS],
  opponentCrits: [...NO_CRITS],
  playerSide: { ...DEFAULT_SIDE_FIELD },
  opponentSide: { ...DEFAULT_SIDE_FIELD },
};

export interface MoveCalcResult {
  slotIndex: number;
  moveSlug: string;
  moveName: string;
  moveType: string;
  category: MoveCategory;
  isCrit: boolean;
  minDamage: number;
  maxDamage: number;
  minPercent: number;
  maxPercent: number;
  defenderMaxHp: number;
  rolls: number[];
  koText: string;
  fullDesc: string;
  recoilText?: string;
  recoveryText?: string;
  hits?: number;
}

export interface MatchupCalcResult {
  playerMoves: MoveCalcResult[];
  opponentMoves: MoveCalcResult[];
  playerSpeed: number;
  opponentSpeed: number;
  fasterSide: "player" | "opponent" | "tie";
  playerMaxHp: number;
  opponentMaxHp: number;
}

type SmogonGeneration = ReturnType<typeof Generations.get>;
type SmogonTypeName = NonNullable<State.Pokemon["teraType"]>;
type SmogonMoveOverrides = NonNullable<State.Move["overrides"]>;
type SmogonMoveCategory = NonNullable<SmogonMoveOverrides["category"]>;
type SmogonSpecieOverrides = NonNullable<State.Pokemon["overrides"]>;

const VALID_SMOGON_TYPES = new Set<string>([
  "Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison",
  "Ground", "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark",
  "Steel", "Fairy", "Stellar",
]);

const MOVE_CATEGORY_MAP: Record<MoveCategory, SmogonMoveCategory> = {
  physical: "Physical",
  special: "Special",
  status: "Status",
};

const ROLL_COUNT = 16;

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

const formatSlugFallback = (slug: string): string => titleCaseSlug(slug, "-");

function toSmogonType(raw: string): SmogonTypeName {
  const formatted = titleCaseSlug(raw.trim().toLowerCase(), "-");
  return (VALID_SMOGON_TYPES.has(formatted) ? formatted : "Normal") as SmogonTypeName;
}

function toSmogonTypes(
  types: string[],
): [SmogonTypeName] | [SmogonTypeName, SmogonTypeName] {
  if (types.length >= 2) {
    return [toSmogonType(types[0]), toSmogonType(types[1])];
  }
  if (types.length === 1) {
    return [toSmogonType(types[0])];
  }
  return ["Normal"];
}

function getLevelUpMovesAtOrBelow(
  pokemon: PokemonEntry | undefined,
  level: number,
  mode: "first" | "latest",
): string[] {
  if (!pokemon) {
    return [];
  }
  const eligible = [...pokemon.learnset.level_up]
    .filter((entry) => entry.level <= level)
    .sort((a, b) => a.level - b.level);

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const entry of eligible) {
    if (!seen.has(entry.move)) {
      seen.add(entry.move);
      deduped.push(entry.move);
    }
  }

  return mode === "first" ? deduped.slice(0, 4) : deduped.slice(-4);
}

function buildBaseCalcState(
  bundle: GameBundle,
  opts: {
    pokemonSlug: string;
    level?: number | null;
    label?: string | null;
    ability?: string | null;
    nature?: string | null;
    heldItem?: string | null;
    moves?: string[] | null;
    ivs?: StatSpread | null;
    evs?: StatSpread | null;
    moveMode: "first" | "latest";
  },
): CalcPokemonState {
  const pokemon = opts.pokemonSlug ? bundle.pokemon[opts.pokemonSlug] : undefined;
  const clampedLevel = clampInt(opts.level ?? 50, 1, 100);
  const configuredMoves = (opts.moves ?? [])
    .filter((slug) => slug.trim().length > 0)
    .slice(0, 4);
  const moves =
    configuredMoves.length > 0
      ? configuredMoves
      : getLevelUpMovesAtOrBelow(pokemon, clampedLevel, opts.moveMode);

  return {
    pokemonSlug: opts.pokemonSlug,
    label:
      opts.label?.trim() ||
      pokemon?.display_name ||
      (opts.pokemonSlug ? formatSlugFallback(opts.pokemonSlug) : "") ||
      "Unknown",
    level: clampedLevel,
    ability: opts.ability ?? pokemon?.abilities[0] ?? null,
    nature: opts.nature ?? "hardy",
    heldItem: opts.heldItem ?? null,
    moves,
    ivs: opts.ivs ? { ...opts.ivs } : { ...ZERO_SPREAD },
    evs: opts.evs ? { ...opts.evs } : { ...ZERO_SPREAD },
    boosts: { ...ZERO_BOOSTS },
    status: "",
    curHpPercent: 100,
  };
}

/**
 * Builds a default `CalcPokemonState` for a species at `level`, auto-filling
 * the first 4 level-up moves at or below `level`, first ability, Hardy nature,
 * and zeroed IVs/EVs.
 */
export function buildCalcStateFromPokemon(
  bundle: GameBundle,
  pokemonSlug: string,
  level = 50,
): CalcPokemonState {
  return buildBaseCalcState(bundle, {
    pokemonSlug,
    level,
    moveMode: "first",
  });
}

/**
 * Hydrates a `CalcPokemonState` from a caught `EncounterRecord`, preserving
 * custom moves, ability, nature, held item, IVs, and EVs when present.
 */
export function buildCalcStateFromEncounter(
  bundle: GameBundle,
  record: EncounterRecord,
): CalcPokemonState {
  return buildBaseCalcState(bundle, {
    pokemonSlug: record.pokemonSlug ?? "",
    level: record.level,
    label: record.nickname,
    ability: record.ability,
    nature: record.nature,
    heldItem: record.heldItem,
    moves: record.moves,
    ivs: record.ivs,
    evs: record.evs,
    moveMode: "latest",
  });
}

/**
 * Hydrates a `CalcPokemonState` from a `TrainerPokemon` entry.
 */
export function buildCalcStateFromTrainerPokemon(
  bundle: GameBundle,
  mon: TrainerPokemon,
): CalcPokemonState {
  return buildBaseCalcState(bundle, {
    pokemonSlug: mon.pokemon_id,
    level: mon.level,
    ability: mon.ability,
    nature: mon.nature,
    heldItem: mon.held_item,
    moves: mon.moves,
    ivs: mon.ivs,
    evs: mon.evs,
    moveMode: "latest",
  });
}

interface ResolvedSpecies {
  speciesName: string;
  matchedInGen: boolean;
}

function resolveSmogonSpecies(
  gen: SmogonGeneration,
  slug: string,
  pokemon: PokemonEntry | undefined,
): ResolvedSpecies {
  const candidates: string[] = [];
  if (slug) {
    candidates.push(slug);
    const stripped = slug.replace(/-(normal|plant|altered|land)$/i, "");
    if (stripped !== slug) {
      candidates.push(stripped);
    }
  }
  if (pokemon) {
    candidates.push(pokemon.name, pokemon.display_name, pokemon.species_slug);
    for (const alias of pokemon.aliases) {
      candidates.push(alias);
    }
  }

  for (const candidate of candidates) {
    const id = toID(candidate);
    if (!id) {
      continue;
    }
    const found = gen.species.get(id);
    if (found) {
      return { speciesName: found.name, matchedInGen: true };
    }
  }

  const fallback = gen.species.get(toID("bulbasaur"))?.name ?? "Bulbasaur";
  return { speciesName: fallback, matchedInGen: false };
}

/** Resolve a bundle ability/item slug to the name @smogon/calc knows it by. */
function resolveSmogonName(
  lookup: { get(id: ReturnType<typeof toID>): { name: string } | undefined },
  record: Record<string, { name: string }>,
  slug: string | null,
): string | undefined {
  if (!slug) {
    return undefined;
  }
  const bySlug = lookup.get(toID(slug));
  if (bySlug) {
    return bySlug.name;
  }
  const entry = record[slug];
  if (entry) {
    return lookup.get(toID(entry.name))?.name ?? entry.name;
  }
  return formatSlugFallback(slug);
}

function resolveSmogonNature(
  gen: SmogonGeneration,
  bundle: GameBundle,
  natureSlug: string | null,
): string {
  if (!natureSlug) {
    return "Hardy";
  }
  const entry = bundle.natures[natureSlug];
  const bySlug = gen.natures.get(toID(natureSlug));
  if (bySlug) {
    return bySlug.name;
  }
  if (entry) {
    const byName = gen.natures.get(toID(entry.name));
    if (byName) {
      return byName.name;
    }
  }
  return "Hardy";
}

function toSmogonStats(
  spread: StatSpread,
  genNum: number,
  maxVal: number,
): StatsTable {
  const spa = clampInt(spread.sp_atk, 0, maxVal);
  return {
    hp: clampInt(spread.hp, 0, maxVal),
    atk: clampInt(spread.attack, 0, maxVal),
    def: clampInt(spread.defense, 0, maxVal),
    spa,
    spd: genNum <= 2 ? spa : clampInt(spread.sp_def, 0, maxVal),
    spe: clampInt(spread.speed, 0, maxVal),
  };
}

function toSmogonBoosts(boosts: CalcBoosts, genNum: number): Partial<StatsTable> {
  const spa = clampInt(boosts.sp_atk, -6, 6);
  return {
    atk: clampInt(boosts.attack, -6, 6),
    def: clampInt(boosts.defense, -6, 6),
    spa,
    spd: genNum <= 2 ? spa : clampInt(boosts.sp_def, -6, 6),
    spe: clampInt(boosts.speed, -6, 6),
  };
}

function buildSmogonPokemon(
  gen: SmogonGeneration,
  bundle: GameBundle,
  state: CalcPokemonState,
): Pokemon {
  const pokemonEntry = bundle.pokemon[state.pokemonSlug];
  const resolved = resolveSmogonSpecies(gen, state.pokemonSlug, pokemonEntry);

  let overrides: SmogonSpecieOverrides | undefined;
  let overrideTypes: [SmogonTypeName] | [SmogonTypeName, SmogonTypeName] | undefined;

  if (pokemonEntry) {
    overrideTypes = toSmogonTypes(pokemonEntry.types);
    overrides = {
      baseStats: {
        hp: pokemonEntry.base_stats.hp,
        atk: pokemonEntry.base_stats.attack,
        def: pokemonEntry.base_stats.defense,
        spa: pokemonEntry.base_stats.sp_atk,
        spd: pokemonEntry.base_stats.sp_def,
        spe: pokemonEntry.base_stats.speed,
      },
      types: overrideTypes,
    };
  }

  const mon = new Pokemon(gen, resolved.speciesName, {
    ...(resolved.matchedInGen
      ? {}
      : { name: (pokemonEntry?.display_name ?? state.label) as State.Pokemon["name"] }),
    level: clampInt(state.level, 1, 100),
    ability: resolveSmogonName(gen.abilities, bundle.abilities, state.ability),
    nature: resolveSmogonNature(gen, bundle, state.nature),
    item: resolveSmogonName(gen.items, bundle.items, state.heldItem),
    ivs: toSmogonStats(state.ivs, gen.num, 31),
    evs: toSmogonStats(state.evs, gen.num, 252),
    boosts: toSmogonBoosts(state.boosts, gen.num),
    status: state.status,
    overrides,
  });

  // @smogon/calc falls back to slot-0 ability when ability is undefined; clear it
  // explicitly when the user selected (None).
  if (!state.ability) {
    mon.ability = undefined;
  }

  // Smogon's deep `extend` merges arrays element-by-element, so assign explicitly
  // in case a ROM hack overrides a dual-type species to a single type.
  if (overrideTypes) {
    mon.types = overrideTypes;
  }

  const hpPercent = clampInt(state.curHpPercent, 1, 100);
  if (hpPercent < 100) {
    mon.originalCurHP = Math.max(1, Math.round((mon.maxHP() * hpPercent) / 100));
  }

  return mon;
}

function buildSmogonSide(side: CalcSideField): Side {
  return new Side({
    isReflect: side.isReflect,
    isLightScreen: side.isLightScreen,
    isAuroraVeil: side.isAuroraVeil,
    isHelpingHand: side.isHelpingHand,
    isTailwind: side.isTailwind,
    isSR: side.isSR,
    spikes: side.spikes,
    isProtected: side.isProtected,
    isSeeded: side.isSeeded,
    isForesight: side.isForesight,
  });
}

function buildSmogonField(
  field: CalcFieldState,
  attackerSide: CalcSideField,
  defenderSide: CalcSideField,
): Field {
  return new Field({
    gameType: field.gameType,
    weather: field.weather === "" ? undefined : field.weather,
    terrain: field.terrain === "None" ? undefined : field.terrain,
    isGravity: field.isGravity,
    attackerSide: buildSmogonSide(attackerSide),
    defenderSide: buildSmogonSide(defenderSide),
  });
}

function resolveSmogonMove(
  gen: SmogonGeneration,
  moveSlug: string,
  moveEntry: MoveEntry | undefined,
  attacker: Pokemon,
  isCrit: boolean,
): Move {
  const bySlug = gen.moves.get(toID(moveSlug));
  const byName = moveEntry ? gen.moves.get(toID(moveEntry.name)) : undefined;
  const matched = bySlug ?? byName;
  const smogonMoveName = matched?.name ?? "Tackle";

  const category: MoveCategory = moveEntry?.category ?? "status";
  const smogonCategory = MOVE_CATEGORY_MAP[category];
  const isHiddenPower = toID(smogonMoveName) === "hiddenpower";

  const overrides: SmogonMoveOverrides = isHiddenPower
    ? { category: smogonCategory }
    : {
        ...(matched ? {} : { name: (moveEntry?.name ?? formatSlugFallback(moveSlug)) as State.Move["name"] }),
        ...(moveEntry && moveEntry.power !== null ? { basePower: moveEntry.power } : {}),
        type: toSmogonType(moveEntry?.type ?? "normal"),
        category: smogonCategory,
      };

  return new Move(gen, smogonMoveName, {
    ability: attacker.ability,
    item: attacker.item,
    isCrit,
    overrides,
  });
}

function createFilledRolls(value: number): number[] {
  return Array.from({ length: ROLL_COUNT }, () => value);
}

function normalizeRolls(
  damage: number | number[] | number[][],
): number[] {
  if (typeof damage === "number") {
    return createFilledRolls(damage);
  }
  if (!Array.isArray(damage) || damage.length === 0) {
    return createFilledRolls(0);
  }

  const first = damage[0];
  if (typeof first === "number") {
    const flat = damage as number[];
    if (flat.length === ROLL_COUNT) {
      return [...flat];
    }
    if (flat.length === 1) {
      return createFilledRolls(flat[0]);
    }
    return Array.from({ length: ROLL_COUNT }, (_, idx) => {
      const mapped = Math.floor((idx * flat.length) / ROLL_COUNT);
      return flat[Math.min(mapped, flat.length - 1)] ?? 0;
    });
  }

  const hits = damage as number[][];
  return Array.from({ length: ROLL_COUNT }, (_, rollIdx) => {
    let sum = 0;
    for (const hitRolls of hits) {
      if (hitRolls.length === 0) {
        continue;
      }
      const clampedIdx = Math.min(rollIdx, hitRolls.length - 1);
      sum += hitRolls[clampedIdx] ?? 0;
    }
    return sum;
  });
}

function calculateSingleMove(
  gen: SmogonGeneration,
  bundle: GameBundle,
  attacker: Pokemon,
  defender: Pokemon,
  attackerState: CalcPokemonState,
  defenderState: CalcPokemonState,
  moveSlug: string,
  slotIndex: number,
  smogonField: Field,
  isCrit: boolean,
): MoveCalcResult {
  const moveEntry = bundle.moves[moveSlug];
  const moveName = moveEntry?.name ?? (formatSlugFallback(moveSlug) || moveSlug);
  const moveType = moveEntry?.type ?? "normal";
  const category: MoveCategory = moveEntry?.category ?? "status";
  const defenderMaxHp = Math.max(1, defender.maxHP());

  if (!moveEntry || category === "status") {
    return {
      slotIndex,
      moveSlug,
      moveName,
      moveType,
      category,
      isCrit: false,
      minDamage: 0,
      maxDamage: 0,
      minPercent: 0,
      maxPercent: 0,
      defenderMaxHp,
      rolls: createFilledRolls(0),
      koText: "—",
      fullDesc: `${attackerState.label} ${moveName} vs. ${defenderState.label}: Status move`,
    };
  }

  try {
    const smogonMove = resolveSmogonMove(gen, moveSlug, moveEntry, attacker, isCrit);
    const result = calculate(gen, attacker, defender, smogonMove, smogonField);
    const effectiveMoveType =
      result.move.type && result.move.type !== "???"
        ? result.move.type.toLowerCase()
        : moveType;
    const [rawMin, rawMax] = result.range();
    const rolls = normalizeRolls(result.damage);
    const minDamage = Math.max(0, rawMin);
    const maxDamage = Math.max(0, rawMax);
    const minPercent = roundToOneDecimal((minDamage / defenderMaxHp) * 100);
    const maxPercent = roundToOneDecimal((maxDamage / defenderMaxHp) * 100);

    if (maxDamage === 0) {
      return {
        slotIndex,
        moveSlug,
        moveName,
        moveType: effectiveMoveType,
        category,
        isCrit,
        minDamage: 0,
        maxDamage: 0,
        minPercent: 0,
        maxPercent: 0,
        defenderMaxHp,
        rolls: createFilledRolls(0),
        koText: "—",
        fullDesc: `${attacker.name} ${smogonMove.name} vs. ${defender.name}: 0-0 (0 - 0%) -- no effect`,
      };
    }

    const ko = result.kochance(false);
    const koText = ko.text || "—";
    const fullDesc = result.fullDesc("%", false);
    let recoilText: string | undefined;
    let recoveryText: string | undefined;
    try {
      const recoil = result.recoil("%");
      if (recoil?.text) recoilText = recoil.text;
    } catch {
      // Ignore recoil text errors on edge-case moves
    }
    try {
      const recovery = result.recovery("%");
      if (recovery?.text) recoveryText = recovery.text;
    } catch {
      // Ignore recovery text errors on edge-case moves
    }
    const hits =
      result.move.hits > 1
        ? result.move.hits
        : Array.isArray(result.damage) && Array.isArray(result.damage[0])
          ? result.damage.length
          : undefined;

    return {
      slotIndex,
      moveSlug,
      moveName,
      moveType: effectiveMoveType,
      category,
      isCrit,
      minDamage,
      maxDamage,
      minPercent,
      maxPercent,
      defenderMaxHp,
      rolls,
      koText,
      fullDesc,
      ...(recoilText ? { recoilText } : {}),
      ...(recoveryText ? { recoveryText } : {}),
      ...(hits && hits > 1 ? { hits } : {}),
    };
  } catch {
    return {
      slotIndex,
      moveSlug,
      moveName,
      moveType,
      category,
      isCrit,
      minDamage: 0,
      maxDamage: 0,
      minPercent: 0,
      maxPercent: 0,
      defenderMaxHp,
      rolls: createFilledRolls(0),
      koText: "—",
      fullDesc: `${attackerState.label} ${moveName} vs. ${defenderState.label}: unable to calculate`,
    };
  }
}

const HALVING_SPEED_ITEMS = new Set([
  "iron-ball",
  "macho-brace",
  "power-weight",
  "power-bracer",
  "power-belt",
  "power-lens",
  "power-band",
  "power-anklet",
]);

const HALVING_SPEED_ITEM_NAMES = [
  "Iron Ball",
  "Macho Brace",
  "Power Weight",
  "Power Bracer",
  "Power Belt",
  "Power Lens",
  "Power Band",
  "Power Anklet",
] as const;

function hasWeatherSuppressingAbility(mon: Pokemon, state: CalcPokemonState): boolean {
  return (
    mon.hasAbility("Cloud Nine", "Air Lock") ||
    state.ability === "cloud-nine" ||
    state.ability === "air-lock"
  );
}

function computeEffectiveSpeed(
  mon: Pokemon,
  state: CalcPokemonState,
  weather: CalcWeather,
  terrain: CalcTerrain,
  isTailwind: boolean,
  genNum: number,
): number {
  let speed = mon.stats.spe;

  const boost = clampInt(state.boosts.speed, -6, 6);
  if (boost > 0) {
    speed = Math.floor((speed * (2 + boost)) / 2);
  } else if (boost < 0) {
    speed = Math.floor((speed * 2) / (2 - boost));
  }

  if (
    (weather === "Rain" && (mon.hasAbility("Swift Swim") || state.ability === "swift-swim")) ||
    (weather === "Sun" && (mon.hasAbility("Chlorophyll") || state.ability === "chlorophyll")) ||
    (weather === "Sand" && (mon.hasAbility("Sand Rush") || state.ability === "sand-rush")) ||
    ((weather === "Hail" || weather === "Snow") &&
      (mon.hasAbility("Slush Rush") || state.ability === "slush-rush"))
  ) {
    speed *= 2;
  }

  if (
    terrain === "Electric" &&
    (mon.hasAbility("Surge Surfer") || state.ability === "surge-surfer")
  ) {
    speed *= 2;
  }

  const hasQuickFeet = mon.hasAbility("Quick Feet") || state.ability === "quick-feet";
  if (hasQuickFeet && state.status !== "") {
    speed = Math.floor(speed * 1.5);
  }

  if (mon.hasItem("Choice Scarf") || state.heldItem === "choice-scarf") {
    speed = Math.floor(speed * 1.5);
  }

  if (
    (mon.hasItem("Quick Powder") || state.heldItem === "quick-powder") &&
    (mon.named("Ditto") || state.pokemonSlug === "ditto")
  ) {
    speed *= 2;
  }

  if (
    mon.hasItem(...HALVING_SPEED_ITEM_NAMES) ||
    (state.heldItem !== null && HALVING_SPEED_ITEMS.has(state.heldItem))
  ) {
    speed = Math.floor(speed * 0.5);
  }

  if (isTailwind) {
    speed *= 2;
  }

  if (state.status === "par" && !hasQuickFeet) {
    const paralysisMultiplier = genNum <= 6 ? 0.25 : 0.5;
    speed = Math.floor(speed * paralysisMultiplier);
  }

  return Math.max(0, speed);
}

/**
 * Calculates bidirectional matchup damage ranges, KO chances, and effective
 * speeds between `player` and `opponent` using `@smogon/calc` with full
 * game-bundle and ROM hack stat/type/move overrides.
 */
export function calculateMatchup(
  bundle: GameBundle,
  player: CalcPokemonState,
  opponent: CalcPokemonState,
  field: CalcFieldState = DEFAULT_FIELD_STATE,
): MatchupCalcResult {
  const genNum = clampInt(bundle.meta.generation, 1, 9) as GenerationNum;
  const gen = Generations.get(genNum);

  const playerMon = buildSmogonPokemon(gen, bundle, player);
  const opponentMon = buildSmogonPokemon(gen, bundle, opponent);

  const playerAttackField = buildSmogonField(
    field,
    field.playerSide,
    field.opponentSide,
  );
  const opponentAttackField = buildSmogonField(
    field,
    field.opponentSide,
    field.playerSide,
  );

  const playerMoves: MoveCalcResult[] = [];
  for (let slotIndex = 0; slotIndex < Math.min(4, player.moves.length); slotIndex += 1) {
    const moveSlug = player.moves[slotIndex];
    if (!moveSlug || moveSlug.trim().length === 0) continue;
    playerMoves.push(
      calculateSingleMove(
        gen,
        bundle,
        playerMon,
        opponentMon,
        player,
        opponent,
        moveSlug,
        slotIndex,
        playerAttackField,
        Boolean(field.isCrit || field.playerCrits?.[slotIndex]),
      ),
    );
  }

  const opponentMoves: MoveCalcResult[] = [];
  for (let slotIndex = 0; slotIndex < Math.min(4, opponent.moves.length); slotIndex += 1) {
    const moveSlug = opponent.moves[slotIndex];
    if (!moveSlug || moveSlug.trim().length === 0) continue;
    opponentMoves.push(
      calculateSingleMove(
        gen,
        bundle,
        opponentMon,
        playerMon,
        opponent,
        player,
        moveSlug,
        slotIndex,
        opponentAttackField,
        Boolean(field.isCrit || field.opponentCrits?.[slotIndex]),
      ),
    );
  }

  const activeWeather: CalcWeather =
    hasWeatherSuppressingAbility(playerMon, player) ||
    hasWeatherSuppressingAbility(opponentMon, opponent)
      ? ""
      : field.weather;

  const playerSpeed = computeEffectiveSpeed(
    playerMon,
    player,
    activeWeather,
    field.terrain,
    field.playerSide.isTailwind,
    genNum,
  );
  const opponentSpeed = computeEffectiveSpeed(
    opponentMon,
    opponent,
    activeWeather,
    field.terrain,
    field.opponentSide.isTailwind,
    genNum,
  );

  const fasterSide: "player" | "opponent" | "tie" =
    playerSpeed > opponentSpeed
      ? "player"
      : opponentSpeed > playerSpeed
        ? "opponent"
        : "tie";

  return {
    playerMoves,
    opponentMoves,
    playerSpeed,
    opponentSpeed,
    fasterSide,
    playerMaxHp: playerMon.maxHP(),
    opponentMaxHp: opponentMon.maxHP(),
  };
}
