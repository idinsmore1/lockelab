import type {
  BaseStats,
  GameBundle,
  LocationEntry,
  MoveCategory,
  MoveEntry,
  PokemonEntry,
  TrainerEntry,
  TrainerPokemon,
  TypeEntry,
} from "../../types/bundle.ts";

const makeStats = (hp: number, attack: number, defense: number, sp_atk: number, sp_def: number, speed: number): BaseStats => ({
  hp, attack, defense, sp_atk, sp_def, speed, bst: hp + attack + defense + sp_atk + sp_def + speed,
});

const makePokemon = (
  id: number,
  species_slug: string,
  name: string,
  types: string[],
  abilities: string[],
  base_stats: BaseStats,
  extra: Partial<PokemonEntry> = {},
): PokemonEntry => ({
  id,
  species_id: extra.species_id ?? id,
  species_slug,
  regional_dex: extra.regional_dex ?? id,
  name,
  display_name: extra.display_name ?? name,
  form_name: null,
  aliases: [],
  is_default_form: true,
  is_mega: false,
  is_battle_only: false,
  other_forms: [],
  types,
  abilities,
  base_stats,
  ev_yield: {},
  capture_rate: 45,
  growth_rate: "medium",
  evolutions: [],
  learnset: { level_up: [], machine: [], tutor: [], egg: [] },
  ...extra,
});

const makeMove = (name: string, type: string, category: MoveCategory, power: number | null = null): MoveEntry => ({
  name, type, category, power, accuracy: 100, pp: 15, priority: 0, short_effect: "",
});

const makeType = (
  name: string,
  double_damage_to: string[] = [],
  half_damage_to: string[] = [],
  no_damage_to: string[] = [],
): TypeEntry => ({ name, damage_relations: { double_damage_to, half_damage_to, no_damage_to } });

const makeLocation = (name: string, extra: Partial<LocationEntry> = {}): LocationEntry => ({
  name, story_order: null, is_encounter_area: false, nearby: [], encounters: {}, trainer_ids: [], ...extra,
});

const makeMon = (pokemon_id: string, level: number): TrainerPokemon => ({
  pokemon_id, level, ability: null, held_item: null, moves: ["tackle"], nature: "hardy", ivs: null, evs: null,
});

const makeTrainer = (name: string, trainer_class: string, extra: Partial<TrainerEntry> = {}): TrainerEntry => ({
  name,
  trainer_class,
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
  ...extra,
});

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
    bulbasaur: makePokemon(1, "bulbasaur", "Bulbasaur", ["grass", "poison"], ["overgrow"], makeStats(45, 49, 49, 65, 65, 45), {
      evolutions: [{ to_species: "ivysaur", trigger: "level-up", min_level: 16, item: null, condition_text: null }],
      learnset: { level_up: [{ level: 1, move: "tackle" }, { level: 3, move: "growl" }], machine: [], tutor: [], egg: [] },
    }),
    ivysaur: makePokemon(2, "ivysaur", "Ivysaur", ["grass", "poison"], ["overgrow"], makeStats(60, 62, 63, 80, 80, 60)),
    charmander: makePokemon(4, "charmander", "Charmander", ["fire"], ["blaze"], makeStats(39, 52, 43, 60, 50, 65), {
      learnset: { level_up: [{ level: 1, move: "tackle" }], machine: ["flamethrower"], tutor: [], egg: [] },
    }),
    squirtle: makePokemon(7, "squirtle", "Squirtle", ["water"], ["torrent"], makeStats(44, 48, 65, 50, 64, 43), {
      learnset: { level_up: [{ level: 1, move: "tackle" }], machine: ["surf"], tutor: [], egg: [] },
    }),
    gengar: makePokemon(94, "gengar", "Gengar", ["ghost", "poison"], ["levitate"], makeStats(60, 65, 60, 130, 75, 110), {
      learnset: { level_up: [{ level: 1, move: "shadow-ball" }], machine: ["hidden-power"], tutor: [], egg: [] },
    }),
    jolteon: makePokemon(135, "jolteon", "Jolteon", ["electric"], ["quick-feet", "volt-absorb"], makeStats(65, 65, 60, 110, 95, 130)),
    golduck: makePokemon(55, "golduck", "Golduck", ["water"], ["cloud-nine"], makeStats(80, 82, 78, 95, 80, 85)),
    dragonite: makePokemon(149, "dragonite", "Dragonite", ["dragon", "flying"], ["inner-focus"], makeStats(91, 134, 95, 100, 100, 80)),
    "giratina-altered": makePokemon(487, "giratina", "Giratina", ["ghost", "dragon"], ["pressure"], makeStats(150, 100, 120, 100, 120, 90), {
      species_id: 487, display_name: "Giratina (Altered)", form_name: "altered", is_default_form: true, other_forms: ["giratina-origin"],
    }),
    "giratina-origin": makePokemon(10007, "giratina", "Giratina", ["ghost", "dragon"], ["levitate"], makeStats(150, 120, 100, 120, 100, 90), {
      species_id: 487, display_name: "Giratina (Origin)", form_name: "origin", aliases: ["giratina origin"], is_default_form: false, other_forms: ["giratina-altered"],
    }),
    excadrill: makePokemon(530, "excadrill", "Excadrill", ["ground", "steel"], ["sand-rush"], makeStats(110, 135, 60, 50, 65, 88), {
      learnset: { level_up: [{ level: 1, move: "earthquake" }], machine: [], tutor: [], egg: [] },
    }),
    flabebe: makePokemon(669, "flabebe", "Flabebe", ["fairy"], ["flower-veil"], makeStats(44, 38, 39, 61, 79, 42), {
      display_name: "Flabébé",
    }),
  },
  moves: {
    tackle: makeMove("Tackle", "normal", "physical", 50),
    growl: makeMove("Growl", "normal", "status"),
    earthquake: makeMove("Earthquake", "ground", "physical", 100),
    "shadow-ball": makeMove("Shadow Ball", "ghost", "special", 80),
    "hidden-power": makeMove("Hidden Power", "normal", "special", 60),
    "weather-ball": makeMove("Weather Ball", "normal", "special", 50),
    flamethrower: makeMove("Flamethrower", "fire", "special", 90),
    surf: makeMove("Surf", "water", "special", 90),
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
    normal: makeType("Normal", [], ["rock", "steel"], ["ghost"]),
    fire: makeType("Fire", ["grass", "ice", "bug", "steel"], ["fire", "water", "rock", "dragon"]),
    water: makeType("Water", ["fire", "ground", "rock"], ["water", "grass", "dragon"]),
    grass: makeType("Grass", ["water", "ground", "rock"], ["fire", "grass", "poison", "flying", "bug", "dragon", "steel"]),
    electric: makeType("Electric", ["water", "flying"], ["grass", "electric", "dragon"], ["ground"]),
    ice: makeType("Ice", ["grass", "ground", "flying", "dragon"], ["fire", "water", "ice", "steel"]),
    poison: makeType("Poison", ["grass", "fairy"], ["poison", "ground", "rock", "ghost"], ["steel"]),
    ground: makeType("Ground", ["fire", "electric", "poison", "rock", "steel"], ["grass", "bug"], ["flying"]),
    flying: makeType("Flying", ["grass", "fighting", "bug"], ["electric", "rock", "steel"]),
    rock: makeType("Rock", ["fire", "ice", "flying", "bug"], ["fighting", "ground", "steel"]),
    ghost: makeType("Ghost", ["psychic", "ghost"], ["dark"], ["normal"]),
    dragon: makeType("Dragon", ["dragon"], ["steel"], ["fairy"]),
    steel: makeType("Steel", ["ice", "rock", "fairy"], ["fire", "water", "electric", "steel"]),
    fairy: makeType("Fairy", ["fighting", "dragon", "dark"], ["fire", "poison", "steel"]),
  },
  items: {
    "poke-ball": { name: "Poké Ball", category: "standard-balls", short_effect: "Tries to catch a wild Pokémon." },
    "iron-ball": { name: "Iron Ball", category: "held-items", short_effect: "Halves Speed and grounds holder." },
    "choice-scarf": { name: "Choice Scarf", category: "choice", short_effect: "Boosts Speed by 50%, locks into one move." },
    "griseous-orb": { name: "Griseous Orb", category: "species-specific", short_effect: "Boosts Giratina's Ghost and Dragon moves." },
  },
  natures: {
    hardy: { name: "Hardy", increased_stat: null, decreased_stat: null },
    adamant: { name: "Adamant", increased_stat: "attack", decreased_stat: "sp_atk" },
    jolly: { name: "Jolly", increased_stat: "speed", decreased_stat: "sp_atk" },
    timid: { name: "Timid", increased_stat: "speed", decreased_stat: "attack" },
    modest: { name: "Modest", increased_stat: "sp_atk", decreased_stat: "attack" },
  },
  locations: {
    starter: makeLocation("Pallet Town", {
      story_order: 1,
      encounters: {
        gift: [
          { pokemon_id: "bulbasaur", min_level: 5, max_level: 5, rate: 100, conditions: [] },
          { pokemon_id: "charmander", min_level: 5, max_level: 5, rate: 100, conditions: [] },
          { pokemon_id: "squirtle", min_level: 5, max_level: 5, rate: 100, conditions: [] },
        ],
      },
    }),
    "route-1": makeLocation("Route 1", {
      story_order: 2,
      is_encounter_area: true,
      encounters: { walk: [{ pokemon_id: "flabebe", min_level: 3, max_level: 5, rate: 50, conditions: [] }] },
      trainer_ids: ["youngster-joey", "rival-1-bulbasaur", "rival-1-charmander", "rival-1-squirtle"],
    }),
    "pewter-gym": makeLocation("Pewter Gym", { story_order: 3, trainer_ids: ["leader-brock"] }),
    "cerulean-gym": makeLocation("Cerulean Gym", { story_order: 4, trainer_ids: ["leader-misty"] }),
    "pokemon-league": makeLocation("Indigo Plateau", {
      story_order: 10,
      trainer_ids: [
        "elite-four-lorelei", "elite-four-lance",
        "champion-blue-bulbasaur", "champion-blue-charmander", "champion-blue-squirtle",
      ],
    }),
  },
  trainers: {
    "youngster-joey": makeTrainer("Joey", "Youngster", { location_id: "route-1", party: [makeMon("flabebe", 4)] }),
    "rival-1-bulbasaur": makeTrainer("Rival 1 (Bulbasaur)", "Rival", { location_id: "route-1", boss_category: "rival", story_order: 15, level_cap: 9, party: [makeMon("charmander", 9)] }),
    "rival-1-charmander": makeTrainer("Rival 1 (Charmander)", "Rival", { location_id: "route-1", boss_category: "rival", story_order: 15, level_cap: 9, party: [makeMon("squirtle", 9)] }),
    "rival-1-squirtle": makeTrainer("Rival 1 (Squirtle)", "Rival", { location_id: "route-1", boss_category: "rival", story_order: 15, level_cap: 9, party: [makeMon("bulbasaur", 9)] }),
    "leader-brock": makeTrainer("Brock", "Leader", { location_id: "pewter-gym", is_boss: true, boss_category: "gym", boss_order: 1, story_order: 20, badge_number: 1, level_cap: 14, specialty_type: "rock", party: [makeMon("excadrill", 14)] }),
    "leader-misty": makeTrainer("Misty", "Leader", { location_id: "cerulean-gym", is_boss: true, boss_category: "gym", boss_order: 2, story_order: 30, badge_number: 2, level_cap: 21, specialty_type: "water", party: [makeMon("golduck", 21)] }),
    "story-boss-giovanni": makeTrainer("Giovanni", "Rocket Boss", { location_id: "route-1", is_boss: true, boss_category: "story", boss_order: 3, story_order: 40, level_cap: 50, party: [makeMon("excadrill", 50)] }),
    "elite-four-lorelei": makeTrainer("Lorelei", "Elite Four", { location_id: "pokemon-league", is_boss: true, boss_category: "elite_four", boss_order: 4, story_order: 100, level_cap: 54, specialty_type: "ice", party: [makeMon("golduck", 54)] }),
    "elite-four-lance": makeTrainer("Lance", "Elite Four", { location_id: "pokemon-league", is_boss: true, boss_category: "elite_four", boss_order: 5, story_order: 110, level_cap: 60, specialty_type: "dragon", party: [makeMon("dragonite", 60)] }),
    "champion-blue-bulbasaur": makeTrainer("Blue (Bulbasaur)", "Champion", { location_id: "pokemon-league", is_boss: true, boss_category: "champion", boss_order: 6, story_order: 120, level_cap: 63, party: [makeMon("charmander", 63)] }),
    "champion-blue-charmander": makeTrainer("Blue (Charmander)", "Champion", { location_id: "pokemon-league", is_boss: true, boss_category: "champion", boss_order: 7, story_order: 120, level_cap: 63, party: [makeMon("squirtle", 63)] }),
    "champion-blue-squirtle": makeTrainer("Blue (Squirtle)", "Champion", { location_id: "pokemon-league", is_boss: true, boss_category: "champion", boss_order: 8, story_order: 120, level_cap: 63, party: [makeMon("bulbasaur", 63)] }),
  },
};
