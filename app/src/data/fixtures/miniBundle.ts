import type {
  BaseStats,
  GameBundle,
  LocationEntry,
  MoveEntry,
  PokemonEntry,
  TrainerEntry,
  TrainerPokemon,
  TypeEntry,
} from "../../types/bundle.ts";

function makeStats(
  hp: number,
  attack: number,
  defense: number,
  sp_atk: number,
  sp_def: number,
  speed: number,
): BaseStats {
  return {
    hp,
    attack,
    defense,
    sp_atk,
    sp_def,
    speed,
    bst: hp + attack + defense + sp_atk + sp_def + speed,
  };
}

function makePokemon(
  overrides: Partial<PokemonEntry> &
    Pick<PokemonEntry, "id" | "species_slug" | "name" | "types" | "abilities" | "base_stats">,
): PokemonEntry {
  return {
    species_id: overrides.species_id ?? overrides.id,
    regional_dex: overrides.regional_dex ?? overrides.id,
    display_name: overrides.display_name ?? overrides.name,
    form_name: null,
    aliases: [],
    is_default_form: true,
    is_mega: false,
    is_battle_only: false,
    other_forms: [],
    ev_yield: {},
    capture_rate: 45,
    growth_rate: "medium",
    evolutions: [],
    learnset: { level_up: [], machine: [], tutor: [], egg: [] },
    ...overrides,
  };
}

function makeMove(
  overrides: Partial<MoveEntry> & Pick<MoveEntry, "name" | "type" | "category">,
): MoveEntry {
  return {
    power: null,
    accuracy: 100,
    pp: 15,
    priority: 0,
    short_effect: "",
    ...overrides,
  };
}

function makeType(
  name: string,
  relations: Partial<TypeEntry["damage_relations"]> = {},
): TypeEntry {
  return {
    name,
    damage_relations: {
      double_damage_to: [],
      half_damage_to: [],
      no_damage_to: [],
      ...relations,
    },
  };
}

function makeLocation(
  overrides: Partial<LocationEntry> & Pick<LocationEntry, "name">,
): LocationEntry {
  return {
    story_order: null,
    is_encounter_area: false,
    nearby: [],
    encounters: {},
    trainer_ids: [],
    ...overrides,
  };
}

function makeMon(
  pokemon_id: string,
  level: number,
  overrides: Partial<TrainerPokemon> = {},
): TrainerPokemon {
  return {
    pokemon_id,
    level,
    ability: null,
    held_item: null,
    moves: ["tackle"],
    nature: "hardy",
    ivs: null,
    evs: null,
    ...overrides,
  };
}

function makeTrainer(
  overrides: Partial<TrainerEntry> & Pick<TrainerEntry, "name" | "trainer_class">,
): TrainerEntry {
  return {
    location_id: null,
    battle_format: "singles",
    is_boss: false,
    boss_category: null,
    boss_order: null,
    story_order: null,
    badge_number: null,
    level_cap: null,
    specialty_type: null,
    notes: null,
    party: [makeMon("bulbasaur", 5)],
    ...overrides,
  };
}

/**
 * Compact, self-contained `GameBundle` fixture for unit testing frontend domain logic
 * without requiring built `dist/games/*.json` artifacts on disk.
 */
export const MINI_BUNDLE: GameBundle = {
  schema_version: "1.0.0",
  meta: {
    id: "mini-synthetic",
    name: "Mini Synthetic",
    extends: null,
    generation: 6,
    version: "x",
    version_group: "x-y",
    region: "kanto",
    pokedex: "kanto",
    sprite_url_template: "https://example.com/sprites/{id}.png",
    sprite_fallback_url_template: "https://example.com/fallback/{id}.png",
    default_rules: ["first-encounter", "dupes-clause", "level-caps"],
  },
  pokemon: {
    bulbasaur: makePokemon({
      id: 1,
      species_slug: "bulbasaur",
      name: "Bulbasaur",
      types: ["grass", "poison"],
      abilities: ["overgrow"],
      base_stats: makeStats(45, 49, 49, 65, 65, 45),
      evolutions: [
        { to_species: "ivysaur", trigger: "level-up", min_level: 16, item: null, condition_text: null },
      ],
      learnset: {
        level_up: [
          { level: 1, move: "tackle" },
          { level: 3, move: "growl" },
        ],
        machine: [],
        tutor: [],
        egg: [],
      },
    }),
    ivysaur: makePokemon({
      id: 2,
      species_slug: "ivysaur",
      name: "Ivysaur",
      types: ["grass", "poison"],
      abilities: ["overgrow"],
      base_stats: makeStats(60, 62, 63, 80, 80, 60),
    }),
    charmander: makePokemon({
      id: 4,
      species_slug: "charmander",
      name: "Charmander",
      types: ["fire"],
      abilities: ["blaze"],
      base_stats: makeStats(39, 52, 43, 60, 50, 65),
      learnset: {
        level_up: [{ level: 1, move: "tackle" }],
        machine: ["flamethrower"],
        tutor: [],
        egg: [],
      },
    }),
    squirtle: makePokemon({
      id: 7,
      species_slug: "squirtle",
      name: "Squirtle",
      types: ["water"],
      abilities: ["torrent"],
      base_stats: makeStats(44, 48, 65, 50, 64, 43),
      learnset: {
        level_up: [{ level: 1, move: "tackle" }],
        machine: ["surf"],
        tutor: [],
        egg: [],
      },
    }),
    gengar: makePokemon({
      id: 94,
      species_slug: "gengar",
      name: "Gengar",
      types: ["ghost", "poison"],
      abilities: ["levitate"],
      base_stats: makeStats(60, 65, 60, 130, 75, 110),
      learnset: {
        level_up: [{ level: 1, move: "shadow-ball" }],
        machine: ["hidden-power"],
        tutor: [],
        egg: [],
      },
    }),
    jolteon: makePokemon({
      id: 135,
      species_slug: "jolteon",
      name: "Jolteon",
      types: ["electric"],
      abilities: ["quick-feet", "volt-absorb"],
      base_stats: makeStats(65, 65, 60, 110, 95, 130),
    }),
    golduck: makePokemon({
      id: 55,
      species_slug: "golduck",
      name: "Golduck",
      types: ["water"],
      abilities: ["cloud-nine"],
      base_stats: makeStats(80, 82, 78, 95, 80, 85),
    }),
    dragonite: makePokemon({
      id: 149,
      species_slug: "dragonite",
      name: "Dragonite",
      types: ["dragon", "flying"],
      abilities: ["inner-focus"],
      base_stats: makeStats(91, 134, 95, 100, 100, 80),
    }),
    "giratina-altered": makePokemon({
      id: 487,
      species_id: 487,
      species_slug: "giratina",
      name: "Giratina",
      display_name: "Giratina (Altered)",
      form_name: "altered",
      is_default_form: true,
      other_forms: ["giratina-origin"],
      types: ["ghost", "dragon"],
      abilities: ["pressure"],
      base_stats: makeStats(150, 100, 120, 100, 120, 90),
    }),
    "giratina-origin": makePokemon({
      id: 10007,
      species_id: 487,
      species_slug: "giratina",
      name: "Giratina",
      display_name: "Giratina (Origin)",
      form_name: "origin",
      aliases: ["giratina origin"],
      is_default_form: false,
      other_forms: ["giratina-altered"],
      types: ["ghost", "dragon"],
      abilities: ["levitate"],
      base_stats: makeStats(150, 120, 100, 120, 100, 90),
    }),
    excadrill: makePokemon({
      id: 530,
      species_slug: "excadrill",
      name: "Excadrill",
      types: ["ground", "steel"],
      abilities: ["sand-rush"],
      base_stats: makeStats(110, 135, 60, 50, 65, 88),
      learnset: {
        level_up: [{ level: 1, move: "earthquake" }],
        machine: [],
        tutor: [],
        egg: [],
      },
    }),
    flabebe: makePokemon({
      id: 669,
      species_slug: "flabebe",
      name: "Flabebe",
      display_name: "Flabébé",
      types: ["fairy"],
      abilities: ["flower-veil"],
      base_stats: makeStats(44, 38, 39, 61, 79, 42),
    }),
  },
  moves: {
    tackle: makeMove({ name: "Tackle", type: "normal", category: "physical", power: 50 }),
    growl: makeMove({ name: "Growl", type: "normal", category: "status" }),
    earthquake: makeMove({
      name: "Earthquake",
      type: "ground",
      category: "physical",
      power: 100,
    }),
    "shadow-ball": makeMove({
      name: "Shadow Ball",
      type: "ghost",
      category: "special",
      power: 80,
    }),
    "hidden-power": makeMove({
      name: "Hidden Power",
      type: "normal",
      category: "special",
      power: 60,
    }),
    "weather-ball": makeMove({
      name: "Weather Ball",
      type: "normal",
      category: "special",
      power: 50,
    }),
    flamethrower: makeMove({
      name: "Flamethrower",
      type: "fire",
      category: "special",
      power: 90,
    }),
    surf: makeMove({ name: "Surf", type: "water", category: "special", power: 90 }),
  },
  abilities: {
    overgrow: { name: "Overgrow", short_effect: "Powers up Grass moves in a pinch." },
    blaze: { name: "Blaze", short_effect: "Powers up Fire moves in a pinch." },
    torrent: { name: "Torrent", short_effect: "Powers up Water moves in a pinch." },
    levitate: { name: "Levitate", short_effect: "Grants immunity to Ground moves." },
    "quick-feet": { name: "Quick Feet", short_effect: "Boosts Speed by 50% when statused." },
    "sand-rush": { name: "Sand Rush", short_effect: "Doubles Speed in sandstorm." },
    "cloud-nine": { name: "Cloud Nine", short_effect: "Negates weather effects." },
    "air-lock": { name: "Air Lock", short_effect: "Negates weather effects." },
    "volt-absorb": { name: "Volt Absorb", short_effect: "Heals on Electric hit." },
    "inner-focus": { name: "Inner Focus", short_effect: "Prevents flinching." },
    pressure: { name: "Pressure", short_effect: "Raises foe PP usage." },
    "flower-veil": { name: "Flower Veil", short_effect: "Protects Grass allies." },
  },
  types: {
    normal: makeType("Normal", { half_damage_to: ["rock", "steel"], no_damage_to: ["ghost"] }),
    fire: makeType("Fire", {
      double_damage_to: ["grass", "ice", "bug", "steel"],
      half_damage_to: ["fire", "water", "rock", "dragon"],
    }),
    water: makeType("Water", {
      double_damage_to: ["fire", "ground", "rock"],
      half_damage_to: ["water", "grass", "dragon"],
    }),
    grass: makeType("Grass", {
      double_damage_to: ["water", "ground", "rock"],
      half_damage_to: ["fire", "grass", "poison", "flying", "bug", "dragon", "steel"],
    }),
    electric: makeType("Electric", {
      double_damage_to: ["water", "flying"],
      half_damage_to: ["grass", "electric", "dragon"],
      no_damage_to: ["ground"],
    }),
    ice: makeType("Ice", {
      double_damage_to: ["grass", "ground", "flying", "dragon"],
      half_damage_to: ["fire", "water", "ice", "steel"],
    }),
    poison: makeType("Poison", {
      double_damage_to: ["grass", "fairy"],
      half_damage_to: ["poison", "ground", "rock", "ghost"],
      no_damage_to: ["steel"],
    }),
    ground: makeType("Ground", {
      double_damage_to: ["fire", "electric", "poison", "rock", "steel"],
      half_damage_to: ["grass", "bug"],
      no_damage_to: ["flying"],
    }),
    flying: makeType("Flying", {
      double_damage_to: ["grass", "fighting", "bug"],
      half_damage_to: ["electric", "rock", "steel"],
    }),
    rock: makeType("Rock", {
      double_damage_to: ["fire", "ice", "flying", "bug"],
      half_damage_to: ["fighting", "ground", "steel"],
    }),
    ghost: makeType("Ghost", {
      double_damage_to: ["psychic", "ghost"],
      half_damage_to: ["dark"],
      no_damage_to: ["normal"],
    }),
    dragon: makeType("Dragon", {
      double_damage_to: ["dragon"],
      half_damage_to: ["steel"],
      no_damage_to: ["fairy"],
    }),
    steel: makeType("Steel", {
      double_damage_to: ["ice", "rock", "fairy"],
      half_damage_to: ["fire", "water", "electric", "steel"],
    }),
    fairy: makeType("Fairy", {
      double_damage_to: ["fighting", "dragon", "dark"],
      half_damage_to: ["fire", "poison", "steel"],
    }),
  },
  items: {
    "poke-ball": {
      name: "Poké Ball",
      category: "standard-balls",
      short_effect: "Tries to catch a wild Pokémon.",
    },
    "iron-ball": {
      name: "Iron Ball",
      category: "held-items",
      short_effect: "Halves Speed and grounds holder.",
    },
    "choice-scarf": {
      name: "Choice Scarf",
      category: "choice",
      short_effect: "Boosts Speed by 50%, locks into one move.",
    },
    "griseous-orb": {
      name: "Griseous Orb",
      category: "species-specific",
      short_effect: "Boosts Giratina's Ghost and Dragon moves.",
    },
  },
  natures: {
    hardy: { name: "Hardy", increased_stat: null, decreased_stat: null },
    adamant: { name: "Adamant", increased_stat: "attack", decreased_stat: "sp_atk" },
    jolly: { name: "Jolly", increased_stat: "speed", decreased_stat: "sp_atk" },
    timid: { name: "Timid", increased_stat: "speed", decreased_stat: "attack" },
    modest: { name: "Modest", increased_stat: "sp_atk", decreased_stat: "attack" },
  },
  locations: {
    starter: makeLocation({
      name: "Pallet Town",
      story_order: 1,
      encounters: {
        gift: [
          { pokemon_id: "bulbasaur", min_level: 5, max_level: 5, rate: 100, conditions: [] },
          { pokemon_id: "charmander", min_level: 5, max_level: 5, rate: 100, conditions: [] },
          { pokemon_id: "squirtle", min_level: 5, max_level: 5, rate: 100, conditions: [] },
        ],
      },
    }),
    "route-1": makeLocation({
      name: "Route 1",
      story_order: 2,
      is_encounter_area: true,
      encounters: {
        walk: [
          { pokemon_id: "flabebe", min_level: 3, max_level: 5, rate: 50, conditions: [] },
        ],
      },
      trainer_ids: [
        "youngster-joey",
        "rival-1-bulbasaur",
        "rival-1-charmander",
        "rival-1-squirtle",
      ],
    }),
    "pewter-gym": makeLocation({
      name: "Pewter Gym",
      story_order: 3,
      trainer_ids: ["leader-brock"],
    }),
    "cerulean-gym": makeLocation({
      name: "Cerulean Gym",
      story_order: 4,
      trainer_ids: ["leader-misty"],
    }),
    "pokemon-league": makeLocation({
      name: "Indigo Plateau",
      story_order: 10,
      trainer_ids: [
        "elite-four-lorelei",
        "elite-four-lance",
        "champion-blue-bulbasaur",
        "champion-blue-charmander",
        "champion-blue-squirtle",
      ],
    }),
  },
  trainers: {
    "youngster-joey": makeTrainer({
      name: "Joey",
      trainer_class: "Youngster",
      location_id: "route-1",
      party: [makeMon("flabebe", 4)],
    }),
    "rival-1-bulbasaur": makeTrainer({
      name: "Rival 1 (Bulbasaur)",
      trainer_class: "Rival",
      location_id: "route-1",
      boss_category: "rival",
      story_order: 15,
      level_cap: 9,
      party: [makeMon("charmander", 9)],
    }),
    "rival-1-charmander": makeTrainer({
      name: "Rival 1 (Charmander)",
      trainer_class: "Rival",
      location_id: "route-1",
      boss_category: "rival",
      story_order: 15,
      level_cap: 9,
      party: [makeMon("squirtle", 9)],
    }),
    "rival-1-squirtle": makeTrainer({
      name: "Rival 1 (Squirtle)",
      trainer_class: "Rival",
      location_id: "route-1",
      boss_category: "rival",
      story_order: 15,
      level_cap: 9,
      party: [makeMon("bulbasaur", 9)],
    }),
    "leader-brock": makeTrainer({
      name: "Brock",
      trainer_class: "Leader",
      location_id: "pewter-gym",
      is_boss: true,
      boss_category: "gym",
      boss_order: 1,
      story_order: 20,
      badge_number: 1,
      level_cap: 14,
      specialty_type: "rock",
      party: [makeMon("excadrill", 14)],
    }),
    "leader-misty": makeTrainer({
      name: "Misty",
      trainer_class: "Leader",
      location_id: "cerulean-gym",
      is_boss: true,
      boss_category: "gym",
      boss_order: 2,
      story_order: 30,
      badge_number: 2,
      level_cap: 21,
      specialty_type: "water",
      party: [makeMon("golduck", 21)],
    }),
    "story-boss-giovanni": makeTrainer({
      name: "Giovanni",
      trainer_class: "Rocket Boss",
      location_id: "route-1",
      is_boss: true,
      boss_category: "story",
      boss_order: 3,
      story_order: 40,
      level_cap: 50,
      party: [makeMon("excadrill", 50)],
    }),
    "elite-four-lorelei": makeTrainer({
      name: "Lorelei",
      trainer_class: "Elite Four",
      location_id: "pokemon-league",
      is_boss: true,
      boss_category: "elite_four",
      boss_order: 4,
      story_order: 100,
      level_cap: 54,
      specialty_type: "ice",
      party: [makeMon("golduck", 54)],
    }),
    "elite-four-lance": makeTrainer({
      name: "Lance",
      trainer_class: "Elite Four",
      location_id: "pokemon-league",
      is_boss: true,
      boss_category: "elite_four",
      boss_order: 5,
      story_order: 110,
      level_cap: 60,
      specialty_type: "dragon",
      party: [makeMon("dragonite", 60)],
    }),
    "champion-blue-bulbasaur": makeTrainer({
      name: "Blue (Bulbasaur)",
      trainer_class: "Champion",
      location_id: "pokemon-league",
      is_boss: true,
      boss_category: "champion",
      boss_order: 6,
      story_order: 120,
      level_cap: 63,
      party: [makeMon("charmander", 63)],
    }),
    "champion-blue-charmander": makeTrainer({
      name: "Blue (Charmander)",
      trainer_class: "Champion",
      location_id: "pokemon-league",
      is_boss: true,
      boss_category: "champion",
      boss_order: 7,
      story_order: 120,
      level_cap: 63,
      party: [makeMon("squirtle", 63)],
    }),
    "champion-blue-squirtle": makeTrainer({
      name: "Blue (Squirtle)",
      trainer_class: "Champion",
      location_id: "pokemon-league",
      is_boss: true,
      boss_category: "champion",
      boss_order: 8,
      story_order: 120,
      level_cap: 63,
      party: [makeMon("bulbasaur", 63)],
    }),
  },
};
