import { titleCaseSlug } from "./format";
import {
  calculate, Field, Generations, Move, Pokemon, Side, toID,
  type GenerationNum, type State, type StatsTable,
} from "@smogon/calc";
import type { GameBundle, MoveCategory, MoveEntry, PokemonEntry, StatSpread, TrainerPokemon } from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { clampInt, ZERO_SPREAD } from "./stats";

export type CalcStatus = "" | "brn" | "par" | "psn" | "tox" | "slp" | "fbt";
export type CalcWeather = "" | "Sun" | "Rain" | "Sand" | "Hail" | "Snow";
export type CalcTerrain = "None" | "Electric" | "Grassy" | "Misty" | "Psychic";
export interface CalcBoosts { attack: number; defense: number; sp_atk: number; sp_def: number; speed: number; }
export const ZERO_BOOSTS: CalcBoosts = { attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };

export interface CalcPokemonState {
  pokemonSlug: string; label: string; level: number; ability: string | null; nature: string | null;
  heldItem: string | null; moves: string[]; ivs: StatSpread; evs: StatSpread; boosts: CalcBoosts;
  status: CalcStatus; curHpPercent: number;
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

export const buildCalcStateFromPokemon = (bundle: GameBundle, pokemonSlug: string, level = 50): CalcPokemonState =>
  buildBaseCalcState(bundle, { pokemonSlug, level, moveMode: "first" });

export const buildCalcStateFromEncounter = (bundle: GameBundle, record: EncounterRecord): CalcPokemonState =>
  buildBaseCalcState(bundle, {
    pokemonSlug: record.pokemonSlug ?? "", level: record.level, label: record.nickname,
    ability: record.ability, nature: record.nature, heldItem: record.heldItem,
    moves: record.moves, ivs: record.ivs, evs: record.evs, moveMode: "latest",
  });

export const buildCalcStateFromTrainerPokemon = (bundle: GameBundle, mon: TrainerPokemon): CalcPokemonState =>
  buildBaseCalcState(bundle, {
    pokemonSlug: mon.pokemon_id, level: mon.level, ability: mon.ability, nature: mon.nature,
    heldItem: mon.held_item, moves: mon.moves, ivs: mon.ivs, evs: mon.evs, moveMode: "latest",
  });

function resolveSmogonSpecies(gen: SmogonGeneration, slug: string, pokemon: PokemonEntry | undefined) {
  const candidates: string[] = [];
  if (slug) {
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

const ABILITY_SMOGON_EQUIVALENTS: Record<string, string> = {
  "blubber-defense": "Multiscale",
  "cash-splash": "Water Bubble",
};
const MOLD_BREAKER_ABILITIES = new Set(["mold-breaker", "teravolt", "turboblaze"]);
const CRIT_IMMUNE_ABILITIES = new Set(["battle-armor", "shell-armor"]);
const KICKING_MOVES = new Set([
  "axe-kick", "blaze-kick", "double-kick", "high-jump-kick", "jump-kick", "low-kick", "low-sweep",
  "mega-kick", "pyro-ball", "rolling-kick", "stomp", "thunderous-kick", "triple-axel", "triple-kick", "trop-kick",
]);
const PUNCHING_MOVES = new Set([
  "bullet-punch", "comet-punch", "dizzy-punch", "double-iron-bash", "drain-punch", "dynamic-punch",
  "fire-punch", "focus-punch", "hammer-arm", "headlong-rush", "ice-hammer", "ice-punch", "jet-punch",
  "mach-punch", "mega-punch", "meteor-mash", "plasma-fists", "power-up-punch", "rage-fist",
  "shadow-punch", "sky-uppercut", "surging-strikes", "thunder-punch", "wicked-blow",
]);
const BONE_MOVES = new Set(["bone-club", "bone-rush", "bonemerang", "shadow-bone"]);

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
  if (slug in ABILITY_SMOGON_EQUIVALENTS) {
    const mapped = lookup.get(toID(ABILITY_SMOGON_EQUIVALENTS[slug]));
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

function buildSmogonPokemon(gen: SmogonGeneration, bundle: GameBundle, state: CalcPokemonState): Pokemon {
  const entry = bundle.pokemon[state.pokemonSlug];
  const resolved = resolveSmogonSpecies(gen, state.pokemonSlug, entry);
  const overrideTypes = entry ? toSmogonTypes(entry.types) : undefined;
  const natureEntry = state.nature ? bundle.natures[state.nature] : undefined;
  const nature =
    (state.nature && gen.natures.get(toID(state.nature))?.name) ||
    (natureEntry && gen.natures.get(toID(natureEntry.name))?.name) || "Hardy";

  const mon = new Pokemon(gen, resolved.speciesName, {
    ...(resolved.matchedInGen ? {} : { name: (entry?.display_name ?? state.label) as State.Pokemon["name"] }),
    level: clampInt(state.level, 1, 100),
    ability: resolveSmogonName(gen.abilities, bundle.abilities, state.ability),
    nature,
    item: resolveSmogonName(gen.items, bundle.items, state.heldItem),
    ivs: mapSmogonTable(state.ivs, gen.num, 0, 31, true),
    evs: mapSmogonTable(state.evs, gen.num, 0, 252, true),
    boosts: mapSmogonTable(state.boosts, gen.num, -6, 6, false),
    status: state.status === "fbt" ? "" : state.status,
    ...(entry && overrideTypes
      ? {
          overrides: {
            baseStats: {
              hp: entry.base_stats.hp, atk: entry.base_stats.attack, def: entry.base_stats.defense,
              spa: entry.base_stats.sp_atk, spd: entry.base_stats.sp_def, spe: entry.base_stats.speed,
            },
            types: overrideTypes,
          },
        }
      : {}),
  });

  if (!state.ability) mon.ability = undefined;
  if (overrideTypes) mon.types = overrideTypes;
  const hpPercent = clampInt(state.curHpPercent, 1, 100);
  if (hpPercent < 100) mon.originalCurHP = Math.max(1, Math.round((mon.maxHP() * hpPercent) / 100));
  return mon;
}

function resolveSmogonMove(
  gen: SmogonGeneration, moveSlug: string, moveEntry: MoveEntry | undefined, attacker: Pokemon, isCrit: boolean,
): Move {
  const matched = gen.moves.get(toID(moveSlug)) ?? (moveEntry ? gen.moves.get(toID(moveEntry.name)) : undefined);
  const smogonMoveName = matched?.name ?? "Tackle";
  const smogonCategory = MOVE_CATEGORY_MAP[moveEntry?.category ?? "status"];
  const overrides: SmogonMoveOverrides =
    toID(smogonMoveName) === "hiddenpower"
      ? { category: smogonCategory }
      : {
          ...(matched ? {} : { name: (moveEntry?.name ?? slugTitle(moveSlug)) as State.Move["name"] }),
          ...(moveEntry && moveEntry.power !== null ? { basePower: moveEntry.power } : {}),
          type: toSmogonType(moveEntry?.type ?? "normal"), category: smogonCategory,
        };
  return new Move(gen, smogonMoveName, { ability: attacker.ability, item: attacker.item, isCrit, overrides });
}

function normalizeRolls(damage: number | number[] | number[][]): number[] {
  if (typeof damage === "number") return fillRolls(damage);
  if (!Array.isArray(damage) || damage.length === 0) return fillRolls(0);
  if (typeof damage[0] === "number") {
    const flat = damage as number[];
    if (flat.length === ROLL_COUNT) return [...flat];
    if (flat.length === 1) return fillRolls(flat[0]);
    return Array.from({ length: ROLL_COUNT }, (_, i) => flat[Math.min(Math.floor((i * flat.length) / ROLL_COUNT), flat.length - 1)] ?? 0);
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

function calculateSingleMove(
  gen: SmogonGeneration, bundle: GameBundle, attacker: Pokemon, defender: Pokemon,
  attackerState: CalcPokemonState, defenderState: CalcPokemonState,
  moveSlug: string, slotIndex: number, smogonField: Field, isCrit: boolean,
): MoveCalcResult {
  const moveEntry = bundle.moves[moveSlug];
  const moveName = moveEntry?.name ?? (slugTitle(moveSlug) || moveSlug);
  const moveType = moveEntry?.type ?? "normal";
  const category: MoveCategory = moveEntry?.category ?? "status";
  const defenderMaxHp = Math.max(1, defender.maxHP());

  if (!moveEntry || category === "status") {
    return zeroMoveResult(slotIndex, moveSlug, moveName, moveType, category, false, defenderMaxHp,
      `${attackerState.label} ${moveName} vs. ${defenderState.label}: Status move`);
  }

  try {
    const atkAbility = attackerState.ability ?? "";
    const defAbility = defenderState.ability ?? "";
    const ignoresAbility = MOLD_BREAKER_ABILITIES.has(atkAbility);
    const isBoneZone = atkAbility === "bone-zone" && BONE_MOVES.has(moveSlug);

    if (defAbility === "mountaineer" && !ignoresAbility && !isBoneZone && moveType === "rock") {
      return zeroMoveResult(slotIndex, moveSlug, moveName, moveType, category, isCrit, defenderMaxHp,
        `${attacker.name} ${moveName} vs. ${defender.name}: 0-0 (0 - 0%) -- immune (Mountaineer)`);
    }

    const defenderEntry = bundle.pokemon[defenderState.pokemonSlug];
    const defenderTypes = defenderEntry?.types ?? defender.types.map((t) => t.toLowerCase());
    const typeEff = computeTypeEffectiveness(bundle, moveType, defenderTypes);

    // Bone Zone: bone moves ignore type immunities, resistances, and Levitate.
    let calcDefender = defender;
    if (isBoneZone && (typeEff < 1 || defAbility === "levitate")) {
      const neutralSpecies = moveType === "ghost" ? "Vaporeon" : "Snorlax";
      calcDefender = new Pokemon(gen, neutralSpecies, {
        level: defender.level,
        ability: defAbility === "levitate" ? undefined : defender.ability,
        nature: defender.nature,
        item: defender.item,
        ivs: defender.ivs,
        evs: defender.evs,
        boosts: defender.boosts,
        status: defender.status,
        curHP: defender.originalCurHP,
        overrides: {
          baseStats: defender.species.baseStats,
        },
      });
    }

    const smogonMove = resolveSmogonMove(gen, moveSlug, moveEntry, attacker, isCrit);
    const result = calculate(gen, attacker, calcDefender, smogonMove, smogonField);
    const effectiveMoveType = result.move.type && result.move.type !== "???" ? result.move.type.toLowerCase() : moveType;
    const rawRolls = normalizeRolls(result.damage);
    const [rawMin, rawMax] = result.range();
    if (Math.max(0, rawMax) === 0) {
      return zeroMoveResult(slotIndex, moveSlug, moveName, effectiveMoveType, category, isCrit, defenderMaxHp,
        `${attacker.name} ${smogonMove.name} vs. ${defender.name}: 0-0 (0 - 0%) -- no effect`);
    }

    // Custom ROM hack damage modifiers that vanilla @smogon/calc does not model natively:
    let customMult = 1;
    const notes: string[] = [];
    const effectiveTypeEff = isBoneZone && typeEff < 1
      ? 1
      : computeTypeEffectiveness(bundle, effectiveMoveType, defenderTypes);

    // Gen 4 + Fairy (e.g. Renegade Platinum): Gen 6 engine runs 1.5x crits, Gen 4 crits are 2.0x (and Sniper 3.0x).
    const mechanicsGen = bundle.meta.mechanics_generation ?? bundle.meta.generation;
    const isGen4FairyCrit =
      mechanicsGen === 4 && "fairy" in bundle.types && isCrit &&
      (ignoresAbility || !CRIT_IMMUNE_ABILITIES.has(defAbility));
    if (isGen4FairyCrit) {
      customMult *= 4 / 3;
      notes.push("Gen 4 2x crit");
    }

    // Run & Bun / PLA Frostbite: halves Special attack damage (like Burn for Physical).
    if (attackerState.status === "fbt" && category === "special") {
      customMult *= 0.5;
      notes.push("Frostbite");
    }

    // Radical Red custom abilities
    if (atkAbility === "feline-prowess" && category === "special") {
      customMult *= 2;
      notes.push("Feline Prowess");
    } else if (atkAbility === "sage-power" && category === "special") {
      customMult *= 1.5;
      notes.push("Sage Power");
    }
    if (atkAbility === "bull-rush" || atkAbility === "quill-rush") {
      customMult *= 1.2;
      notes.push(atkAbility === "bull-rush" ? "Bull Rush" : "Quill Rush");
    }
    if (atkAbility === "striker" && KICKING_MOVES.has(moveSlug)) {
      customMult *= 1.3;
      notes.push("Striker");
    }
    if (atkAbility === "fatal-precision" && effectiveTypeEff > 1) {
      customMult *= 1.2;
      notes.push("Fatal Precision");
    }
    if (atkAbility === "oraoraoraora" && PUNCHING_MOVES.has(moveSlug)) {
      customMult *= 1.5;
      notes.push("ORAORAORAORA!");
    }
    if (defAbility === "primal-armor" && !ignoresAbility && effectiveTypeEff > 1) {
      customMult *= 0.5;
      notes.push("Primal Armor");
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

    if (customMult !== 1) {
      const scaledRolls = rawRolls.map((r) => Math.max(1, Math.round(r * customMult)));
      const minDamage = scaledRolls[0];
      const maxDamage = scaledRolls[scaledRolls.length - 1];
      const minPercent = round1((minDamage / defenderMaxHp) * 100);
      const maxPercent = round1((maxDamage / defenderMaxHp) * 100);
      const koText = computeScaledKoText(scaledRolls, defender.originalCurHP);
      const fullDesc = `${attacker.name} ${smogonMove.name} vs. ${defender.name} [${notes.join(", ")}]: ${minDamage}-${maxDamage} (${minPercent} - ${maxPercent}%) -- ${koText}`;
      return {
        slotIndex, moveSlug, moveName, moveType: effectiveMoveType, category, isCrit,
        minDamage, maxDamage, minPercent, maxPercent, defenderMaxHp,
        rolls: scaledRolls, koText, fullDesc,
        ...(recoilText ? { recoilText } : {}), ...(recoveryText ? { recoveryText } : {}), ...(hits && hits > 1 ? { hits } : {}),
      };
    }

    const minDamage = Math.max(0, rawMin);
    const maxDamage = Math.max(0, rawMax);
    return {
      slotIndex, moveSlug, moveName, moveType: effectiveMoveType, category, isCrit,
      minDamage, maxDamage, minPercent: round1((minDamage / defenderMaxHp) * 100), maxPercent: round1((maxDamage / defenderMaxHp) * 100),
      defenderMaxHp, rolls: rawRolls, koText: result.kochance(false).text || "—",
      fullDesc: result.fullDesc("%", false),
      ...(recoilText ? { recoilText } : {}), ...(recoveryText ? { recoveryText } : {}), ...(hits && hits > 1 ? { hits } : {}),
    };
  } catch {
    return zeroMoveResult(slotIndex, moveSlug, moveName, moveType, category, isCrit, defenderMaxHp,
      `${attackerState.label} ${moveName} vs. ${defenderState.label}: unable to calculate`);
  }
}

const HALVING_SPEED_ITEMS = new Set(["iron-ball", "macho-brace", "power-weight", "power-bracer", "power-belt", "power-lens", "power-band", "power-anklet"]);
const HALVING_SPEED_ITEM_NAMES = ["Iron Ball", "Macho Brace", "Power Weight", "Power Bracer", "Power Belt", "Power Lens", "Power Band", "Power Anklet"] as const;
const WEATHER_SPEED_ABILITIES: ReadonlyArray<[CalcWeather, string, string]> = [
  ["Rain", "Swift Swim", "swift-swim"], ["Sun", "Chlorophyll", "chlorophyll"],
  ["Sand", "Sand Rush", "sand-rush"], ["Hail", "Slush Rush", "slush-rush"], ["Snow", "Slush Rush", "slush-rush"],
];
const hasWeatherSuppress = (mon: Pokemon, state: CalcPokemonState): boolean =>
  mon.hasAbility("Cloud Nine", "Air Lock") || state.ability === "cloud-nine" || state.ability === "air-lock";

function computeEffectiveSpeed(
  mon: Pokemon, state: CalcPokemonState, weather: CalcWeather, terrain: CalcTerrain, isTailwind: boolean, genNum: number,
): number {
  let speed = mon.stats.spe;
  const boost = clampInt(state.boosts.speed, -6, 6);
  if (boost > 0) speed = Math.floor((speed * (2 + boost)) / 2);
  else if (boost < 0) speed = Math.floor((speed * 2) / (2 - boost));

  if (WEATHER_SPEED_ABILITIES.some(([w, n, s]) => weather === w && (mon.hasAbility(n) || state.ability === s))) speed *= 2;
  if (terrain === "Electric" && (mon.hasAbility("Surge Surfer") || state.ability === "surge-surfer")) speed *= 2;
  const hasQuickFeet = mon.hasAbility("Quick Feet") || state.ability === "quick-feet";
  if (hasQuickFeet && state.status !== "") speed = Math.floor(speed * 1.5);
  if (state.ability === "bull-rush" || state.ability === "quill-rush") speed = Math.floor(speed * 1.5);
  if (mon.hasItem("Choice Scarf") || state.heldItem === "choice-scarf") speed = Math.floor(speed * 1.5);
  if ((mon.hasItem("Quick Powder") || state.heldItem === "quick-powder") && (mon.named("Ditto") || state.pokemonSlug === "ditto")) speed *= 2;
  if (mon.hasItem(...HALVING_SPEED_ITEM_NAMES) || (state.heldItem !== null && HALVING_SPEED_ITEMS.has(state.heldItem))) speed = Math.floor(speed * 0.5);
  if (isTailwind) speed *= 2;
  if (state.status === "par" && !hasQuickFeet) speed = Math.floor(speed * (genNum <= 6 ? 0.25 : 0.5));
  return Math.max(0, speed);
}

export function calculateMatchup(
  bundle: GameBundle, player: CalcPokemonState, opponent: CalcPokemonState, field: CalcFieldState = DEFAULT_FIELD_STATE,
): MatchupCalcResult {
  const rawGen = clampInt(bundle.meta.mechanics_generation ?? bundle.meta.generation, 1, 9);
  const genNum = (rawGen < 6 && "fairy" in bundle.types ? 6 : rawGen) as GenerationNum;
  const gen = Generations.get(genNum);
  const playerMon = buildSmogonPokemon(gen, bundle, player);
  const opponentMon = buildSmogonPokemon(gen, bundle, opponent);

  const calcSideMoves = (
    atk: Pokemon, def: Pokemon, atkState: CalcPokemonState, defState: CalcPokemonState,
    atkSide: CalcSideField, defSide: CalcSideField, crits: MoveCritTuple,
  ): MoveCalcResult[] => {
    const smogonField = new Field({
      gameType: field.gameType, weather: field.weather || undefined, terrain: field.terrain === "None" ? undefined : field.terrain,
      isGravity: field.isGravity, attackerSide: new Side(atkSide), defenderSide: new Side(defSide),
    });
    const results: MoveCalcResult[] = [];
    for (let i = 0; i < Math.min(4, atkState.moves.length); i += 1) {
      const slug = atkState.moves[i];
      if (slug?.trim()) {
        results.push(calculateSingleMove(gen, bundle, atk, def, atkState, defState, slug, i, smogonField, Boolean(field.isCrit || crits?.[i])));
      }
    }
    return results;
  };

  const activeWeather: CalcWeather = hasWeatherSuppress(playerMon, player) || hasWeatherSuppress(opponentMon, opponent) ? "" : field.weather;
  const playerSpeed = computeEffectiveSpeed(playerMon, player, activeWeather, field.terrain, field.playerSide.isTailwind, genNum);
  const opponentSpeed = computeEffectiveSpeed(opponentMon, opponent, activeWeather, field.terrain, field.opponentSide.isTailwind, genNum);

  return {
    playerMoves: calcSideMoves(playerMon, opponentMon, player, opponent, field.playerSide, field.opponentSide, field.playerCrits),
    opponentMoves: calcSideMoves(opponentMon, playerMon, opponent, player, field.opponentSide, field.playerSide, field.opponentCrits),
    playerSpeed, opponentSpeed,
    fasterSide: playerSpeed > opponentSpeed ? "player" : opponentSpeed > playerSpeed ? "opponent" : "tie",
    playerMaxHp: playerMon.maxHP(), opponentMaxHp: opponentMon.maxHP(),
  };
}
