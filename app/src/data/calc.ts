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
import { ZERO_SPREAD } from "./stats";

export type CalcStatus = "" | "brn" | "par" | "psn" | "tox" | "slp";
export type CalcWeather = "" | "Sun" | "Rain" | "Sand" | "Hail";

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
  isHelpingHand: boolean;
}

export interface CalcFieldState {
  gameType: "Singles" | "Doubles";
  weather: CalcWeather;
  isCrit: boolean;
  playerSide: CalcSideField;
  opponentSide: CalcSideField;
}

export const DEFAULT_FIELD_STATE: CalcFieldState = {
  gameType: "Singles",
  weather: "",
  isCrit: false,
  playerSide: {
    isReflect: false,
    isLightScreen: false,
    isHelpingHand: false,
  },
  opponentSide: {
    isReflect: false,
    isLightScreen: false,
    isHelpingHand: false,
  },
};

export interface MoveCalcResult {
  moveSlug: string;
  moveName: string;
  moveType: string;
  category: MoveCategory;
  minDamage: number;
  maxDamage: number;
  minPercent: number;
  maxPercent: number;
  defenderMaxHp: number;
  rolls: number[];
  koText: string;
  fullDesc: string;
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

const TYPE_NAME_MAP: Record<string, SmogonTypeName> = {
  normal: "Normal",
  fire: "Fire",
  water: "Water",
  electric: "Electric",
  grass: "Grass",
  ice: "Ice",
  fighting: "Fighting",
  poison: "Poison",
  ground: "Ground",
  flying: "Flying",
  psychic: "Psychic",
  bug: "Bug",
  rock: "Rock",
  ghost: "Ghost",
  dragon: "Dragon",
  dark: "Dark",
  steel: "Steel",
  fairy: "Fairy",
  stellar: "Stellar",
};

const MOVE_CATEGORY_MAP: Record<MoveCategory, SmogonMoveCategory> = {
  physical: "Physical",
  special: "Special",
  status: "Status",
};

const ROLL_COUNT = 16;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatSlugFallback(slug: string): string {
  return slug
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function toSmogonType(raw: string): SmogonTypeName {
  return TYPE_NAME_MAP[raw.trim().toLowerCase()] ?? "Normal";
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
  const clampedLevel = clampInt(level, 1, 100);
  const pokemon = bundle.pokemon[pokemonSlug];

  return {
    pokemonSlug,
    label: pokemon?.display_name ?? (formatSlugFallback(pokemonSlug) || "Unknown"),
    level: clampedLevel,
    ability: pokemon?.abilities[0] ?? null,
    nature: "hardy",
    heldItem: null,
    moves: getLevelUpMovesAtOrBelow(pokemon, clampedLevel, "first"),
    ivs: { ...ZERO_SPREAD },
    evs: { ...ZERO_SPREAD },
    boosts: { ...ZERO_BOOSTS },
    status: "",
    curHpPercent: 100,
  };
}

/**
 * Hydrates a `CalcPokemonState` from a caught `EncounterRecord`, preserving
 * custom moves, ability, nature, held item, IVs, and EVs when present.
 */
export function buildCalcStateFromEncounter(
  bundle: GameBundle,
  record: EncounterRecord,
): CalcPokemonState {
  const pokemonSlug = record.pokemonSlug ?? "";
  const pokemon = pokemonSlug ? bundle.pokemon[pokemonSlug] : undefined;
  const clampedLevel = clampInt(record.level ?? 50, 1, 100);
  const trimmedNick = record.nickname.trim();
  const label =
    trimmedNick ||
    pokemon?.display_name ||
    (pokemonSlug ? formatSlugFallback(pokemonSlug) : "Unknown");

  const configuredMoves = (record.moves ?? [])
    .filter((slug) => slug.trim().length > 0)
    .slice(0, 4);
  const moves =
    configuredMoves.length > 0
      ? configuredMoves
      : getLevelUpMovesAtOrBelow(pokemon, clampedLevel, "latest");

  return {
    pokemonSlug,
    label,
    level: clampedLevel,
    ability: record.ability ?? pokemon?.abilities[0] ?? null,
    nature: record.nature ?? "hardy",
    heldItem: record.heldItem ?? null,
    moves,
    ivs: record.ivs ? { ...record.ivs } : { ...ZERO_SPREAD },
    evs: record.evs ? { ...record.evs } : { ...ZERO_SPREAD },
    boosts: { ...ZERO_BOOSTS },
    status: "",
    curHpPercent: 100,
  };
}

/**
 * Hydrates a `CalcPokemonState` from a `TrainerPokemon` entry.
 */
export function buildCalcStateFromTrainerPokemon(
  bundle: GameBundle,
  mon: TrainerPokemon,
): CalcPokemonState {
  const pokemon = bundle.pokemon[mon.pokemon_id];
  const clampedLevel = clampInt(mon.level, 1, 100);
  const configuredMoves = mon.moves
    .filter((slug) => slug.trim().length > 0)
    .slice(0, 4);
  const moves =
    configuredMoves.length > 0
      ? configuredMoves
      : getLevelUpMovesAtOrBelow(pokemon, clampedLevel, "latest");

  return {
    pokemonSlug: mon.pokemon_id,
    label: pokemon?.display_name ?? formatSlugFallback(mon.pokemon_id),
    level: clampedLevel,
    ability: mon.ability ?? pokemon?.abilities[0] ?? null,
    nature: mon.nature ?? "hardy",
    heldItem: mon.held_item ?? null,
    moves,
    ivs: mon.ivs ? { ...mon.ivs } : { ...ZERO_SPREAD },
    evs: mon.evs ? { ...mon.evs } : { ...ZERO_SPREAD },
    boosts: { ...ZERO_BOOSTS },
    status: "",
    curHpPercent: 100,
  };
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

function resolveSmogonAbility(
  gen: SmogonGeneration,
  bundle: GameBundle,
  abilitySlug: string | null,
): string | undefined {
  if (!abilitySlug) {
    return undefined;
  }
  const entry = bundle.abilities[abilitySlug];
  const bySlug = gen.abilities.get(toID(abilitySlug));
  if (bySlug) {
    return bySlug.name;
  }
  if (entry) {
    const byName = gen.abilities.get(toID(entry.name));
    if (byName) {
      return byName.name;
    }
    return entry.name;
  }
  return formatSlugFallback(abilitySlug);
}

function resolveSmogonItem(
  gen: SmogonGeneration,
  bundle: GameBundle,
  itemSlug: string | null,
): string | undefined {
  if (!itemSlug) {
    return undefined;
  }
  const entry = bundle.items[itemSlug];
  const bySlug = gen.items.get(toID(itemSlug));
  if (bySlug) {
    return bySlug.name;
  }
  if (entry) {
    const byName = gen.items.get(toID(entry.name));
    if (byName) {
      return byName.name;
    }
    return entry.name;
  }
  return formatSlugFallback(itemSlug);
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
    ability: resolveSmogonAbility(gen, bundle, state.ability),
    nature: resolveSmogonNature(gen, bundle, state.nature),
    item: resolveSmogonItem(gen, bundle, state.heldItem),
    ivs: toSmogonStats(state.ivs, gen.num, 31),
    evs: toSmogonStats(state.evs, gen.num, 252),
    boosts: toSmogonBoosts(state.boosts, gen.num),
    status: state.status,
    overrides,
  });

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
    isHelpingHand: side.isHelpingHand,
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
      moveSlug,
      moveName,
      moveType,
      category,
      minDamage: 0,
      maxDamage: 0,
      minPercent: 0,
      maxPercent: 0,
      defenderMaxHp,
      rolls: createFilledRolls(0),
      koText: "Status move",
      fullDesc: `${attackerState.label} ${moveName} vs. ${defenderState.label}: Status move`,
    };
  }

  try {
    const smogonMove = resolveSmogonMove(gen, moveSlug, moveEntry, attacker, isCrit);
    const result = calculate(gen, attacker, defender, smogonMove, smogonField);
    const [rawMin, rawMax] = result.range();
    const rolls = normalizeRolls(result.damage);
    const minDamage = Math.max(0, rawMin);
    const maxDamage = Math.max(0, rawMax);
    const minPercent = roundToOneDecimal((minDamage / defenderMaxHp) * 100);
    const maxPercent = roundToOneDecimal((maxDamage / defenderMaxHp) * 100);

    if (maxDamage === 0) {
      return {
        moveSlug,
        moveName,
        moveType,
        category,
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

    return {
      moveSlug,
      moveName,
      moveType,
      category,
      minDamage,
      maxDamage,
      minPercent,
      maxPercent,
      defenderMaxHp,
      rolls,
      koText,
      fullDesc,
    };
  } catch {
    return {
      moveSlug,
      moveName,
      moveType,
      category,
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

function computeEffectiveSpeed(
  mon: Pokemon,
  state: CalcPokemonState,
  weather: CalcWeather,
  genNum: number,
): number {
  let speed = mon.stats.spe;

  const boost = clampInt(state.boosts.speed, -6, 6);
  if (boost > 0) {
    speed = Math.floor((speed * (2 + boost)) / 2);
  } else if (boost < 0) {
    speed = Math.floor((speed * 2) / (2 - boost));
  }

  if (state.status === "par") {
    const paralysisMultiplier = genNum <= 6 ? 0.25 : 0.5;
    speed = Math.floor(speed * paralysisMultiplier);
  }

  if (mon.hasItem("Choice Scarf") || state.heldItem === "choice-scarf") {
    speed = Math.floor(speed * 1.5);
  }

  if (
    (weather === "Rain" && (mon.hasAbility("Swift Swim") || state.ability === "swift-swim")) ||
    (weather === "Sun" && (mon.hasAbility("Chlorophyll") || state.ability === "chlorophyll"))
  ) {
    speed *= 2;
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

  const playerMoves = player.moves
    .slice(0, 4)
    .filter((slug) => slug.trim().length > 0)
    .map((moveSlug) =>
      calculateSingleMove(
        gen,
        bundle,
        playerMon,
        opponentMon,
        player,
        opponent,
        moveSlug,
        playerAttackField,
        field.isCrit,
      ),
    );

  const opponentMoves = opponent.moves
    .slice(0, 4)
    .filter((slug) => slug.trim().length > 0)
    .map((moveSlug) =>
      calculateSingleMove(
        gen,
        bundle,
        opponentMon,
        playerMon,
        opponent,
        player,
        moveSlug,
        opponentAttackField,
        field.isCrit,
      ),
    );

  const playerSpeed = computeEffectiveSpeed(
    playerMon,
    player,
    field.weather,
    genNum,
  );
  const opponentSpeed = computeEffectiveSpeed(
    opponentMon,
    opponent,
    field.weather,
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
