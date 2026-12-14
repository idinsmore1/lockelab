import { normalizeAlnum, stripLeadingTrainerClass } from "./format";
import type { GameMeta, PokemonEntry, TrainerEntry } from "../types/bundle";

export interface PokemonSpriteUrls { primary: string; fallback: string; }

const SHOWDOWN_TRAINER_BASE = "https://play.pokemonshowdown.com/sprites/trainers";
const BG_UPLOAD_BASE = "https://archives.bulbagarden.net/media/upload";
const POKEAPI_SPRITE_BASE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites";
const TRAINER_SPRITE_CLASSES = new Set(["Leader", "Leaders", "Gym Leader", "Elite Four", "Champion"]);

const TRAINER_SPRITE_ALIASES: Record<string, string> = {
  wake: "crasherwake", surge: "ltsurge", blaine: "blaine", blue: "blue", red: "red",
  lance: "lance", steven: "steven", wallace: "wallace", cynthia: "cynthia", alder: "alder",
  iris: "iris", diantha: "diantha", tateliza: "tateandliza", cilanchilicress: "cilan",
  calemserena: "calem", maybrendan: "may", professorsycamore: "sycamore", professorkukui: "kukui",
  marsjupiter: "mars", aisada: "sada-ai", aituro: "turo-ai",
  paradiseprotectionprotocol: "sada-ai", arven: "arven-s", clavell: "clavell-s", nemona: "nemona-s",
};

const SHOWDOWN_GEN_ONLY_SLUGS: Record<string, { default: string; byGen?: Partial<Record<number, string>> }> = {
  agatha: { default: "agatha-gen3", byGen: { 1: "agatha-gen1", 3: "agatha-gen3" } },
  lorelei: { default: "lorelei-gen3", byGen: { 1: "lorelei-gen1", 3: "lorelei-gen3" } },
  archie: { default: "archie-gen3", byGen: { 3: "archie-gen3", 6: "archie-gen6", 7: "archie-usum" } },
  maxie: { default: "maxie-gen3", byGen: { 3: "maxie-gen3", 6: "maxie-gen6" } },
  drake: { default: "drake-gen3" },
  phoebe: { default: "phoebe-gen3", byGen: { 3: "phoebe-gen3", 6: "phoebe-gen6" } },
  tateandliza: { default: "tateandliza-gen3", byGen: { 3: "tateandliza-gen3", 6: "tateandliza-gen6" } },
  swimmerf: { default: "swimmerf", byGen: { 4: "swimmerf-gen4" } },
  triathlete: { default: "triathleterunnerm-gen3", byGen: { 3: "triathleterunnerm-gen3", 6: "triathleterunner-gen6" } },
  triathletef: { default: "triathleterunnerf-gen3", byGen: { 3: "triathleterunnerf-gen3", 6: "triathleterunner-gen6" } },
};

const POKEMON_BOSS_SPRITE_IDS: Record<string, number> = {
  totemgumshoos: 735, totemraticate: 10092, totemwishiwashi: 10127, totemaraquanid: 752,
  totemsalazzle: 758, totemmarowak: 10115, totemlurantis: 754, totemvikavolt: 738,
  totemtogedemaru: 777, totemmimikyu: 778, totemkommoo: 784, totemribombee: 743,
  ultranecrozma: 10157, stonyclifftitan: 950, openskytitan: 962, lurkingsteeltitan: 968,
  quakingearthtitan: 984, falsedragontitan: 977,
};

const TRAINER_CLASS_SPRITE_ALIASES: Record<string, string> = {
  fisherman: "fisher", pi: "policeman", swimmerm: "swimmer", teamgalacticgrunt: "galacticgrunt",
};

const NAME_RESOLVED_TRAINER_CLASSES = new Set(
  ("aetherpresident,aquaadmin,aqualeader,commander,director,galacticboss,galacticcommander," +
    "galacticcommanders,macrocosmosvicepresident,magmaadmin,magmaleader,mysticalman,pkmntrainer," +
    "pokemonprofessor,pokemontrainer,professorai,rival,rocketboss,successor,teamflareboss,teamplasma," +
    "teamplasmaboss," +
    "teamrocketboss,teamrocketexecutive,teamskullboss,teamskullenforcer,teamstarbigboss,teamstarboss," +
    "titan,totempokemon,ultrabeast").split(","),
);
const GEN4_VARIANT_SLUGS = new Set(["cynthia", "lance", "clair", "blue", "red"]);
const GEN4DP_CLASS_SLUGS = new Set(["bugcatcher"]);

const BULBAGARDEN_NAMED_OVERWORLD_PATHS: Record<string, string> = {
  roark: "b/bc/Roark_IV_OD.png", gardenia: "e/e7/Gardenia_IV_OD.png", fantina: "0/0c/Fantina_IV_OD.png",
  maylene: "6/61/Maylene_IV_OD.png", crasherwake: "3/3b/Crasher_Wake_IV_OD.png", byron: "7/78/Byron_IV_OD.png",
  candice: "c/ce/Candice_IV_OD.png", volkner: "9/9a/Volkner_IV_OD.png", aaron: "3/39/Aaron_OD.png",
  bertha: "d/d0/Bertha_OD.png", flint: "c/c7/Flint_OD.png", lucian: "c/c2/Lucian_OD.png",
  cynthia: "e/e3/Cynthia_IV_OD.png", barry: "9/91/Barry_OD.png", cyrus: "5/53/Cyrus_OD.png",
  mars: "6/64/Mars_OD.png", jupiter: "9/96/Jupiter_OD.png", saturn: "8/89/Saturn_OD.png",
};

const BULBAGARDEN_CLASS_OVERWORLD_PATHS: Record<string, string> = {
  acetrainer: "f/f4/Ace_Trainer_m_IV_OD.png", acetrainerf: "4/47/Ace_Trainer_f_IV_OD.png",
  aromalady: "d/d6/Aroma_Lady_IV_OD.png", artist: "2/2c/Artist_IV_OD.png",
  battlegirl: "6/66/Battle_Girl_IV_OD.png", beauty: "0/0f/Beauty_DPPt_OD.png",
  birdkeeper: "4/47/Ace_Trainer_f_IV_OD.png", blackbelt: "f/fb/Black_Belt_DPPt_OD.png",
  bugcatcher: "f/fd/Bug_Catcher_IV_OD.png", cameraman: "8/80/Cameraman_OD.png",
  camper: "1/18/Camper_OD.png", collector: "d/d9/Collector_OD.png",
  cowgirl: "3/35/Cowgirl_OD.png", cyclist: "2/23/Cyclist_m_IV_OD.png",
  cyclistf: "5/59/Cyclist_f_IV_OD.png", doubleteam: "f/f4/Ace_Trainer_m_IV_OD.png",
  dragontamer: "f/f4/Ace_Trainer_m_IV_OD.png", fisherman: "3/3c/Fisherman_IV_OD.png",
  galacticgrunt: "e/e8/Galactic_Grunt_m_OD.png", galacticgruntf: "9/91/Galactic_Grunt_f_OD.png",
  gentleman: "c/c6/Gentleman_DPPt_OD.png", guitarist: "6/65/Guitarist_IV_OD.png",
  hiker: "a/ae/Hiker_IV_OD.png", jogger: "3/33/Jogger_OD.png", lady: "e/e9/Lady_IV_OD.png",
  lass: "7/75/Lass_IV_OD.png", maid: "4/46/Maid_IV_OD.png", ninjaboy: "c/c4/Ninja_Boy_OD.png",
  parasollady: "3/33/Parasol_Lady_IV_OD.png", pi: "8/82/Looker_IV_OD.png",
  picnicker: "6/64/Picnicker_OD.png", pokefan: "0/01/Pok%C3%A9fan_m_IV_OD.png",
  pokefanf: "7/72/Pok%C3%A9fan_f_IV_OD.png", pokekid: "a/a1/Twin_IV_OD.png",
  pokemonbreeder: "3/38/Pok%C3%A9mon_Breeder_m_IV_OD.png", pokemonbreederf: "e/e3/Pokemon_Breeder_f_OD.png",
  pokemonranger: "9/96/Pokemon_Ranger_m_OD.png", pokemonrangerf: "d/d6/Pokemon_Ranger_f_OD.png",
  policeman: "8/8b/Policeman_IV_OD.png", psychic: "7/7b/Psychic_m_OD.png",
  psychicf: "0/0e/Psychic_f_OD.png", rancher: "d/db/Rancher_OD.png", reporter: "3/36/Reporter_OD.png",
  richboy: "3/31/Rich_Boy_IV_OD.png", roughneck: "7/73/Roughneck_IV_OD.png",
  ruinmaniac: "e/e6/Ruin_Maniac_OD.png", sailor: "9/96/Sailor_OD.png",
  schoolkid: "a/a9/School_Kid_m_IV_OD.png", schoolkidf: "0/0a/School_Kid_f_IV_OD.png",
  scientist: "3/34/Scientist_IV_OD.png", scientistf: "d/df/Scientist_f_IV_OD.png",
  skier: "9/92/Skier_m_OD.png", skierf: "7/72/Skier_f_OD.png", socialite: "5/5e/Socialite_IV_OD.png",
  swimmer: "2/2c/Swimmer_m_IV_OD.png", swimmerf: "9/97/Swimmer_f_IV_OD.png",
  tuber: "2/2e/Tuber_m_OD.png", tuberf: "5/52/Tuber_f_OD.png", twins: "a/a1/Twin_IV_OD.png",
  veteran: "c/c4/Veteran_DPPt_OD.png", waiter: "2/21/Waiter_IV_OD.png",
  waitress: "2/25/Waitress_IV_OD.png", worker: "8/87/Worker_IV_OD.png",
  youngcouple: "7/75/Lass_IV_OD.png", youngster: "2/23/Youngster_DPPt_OD.png", bellepa: "3/35/Cowgirl_OD.png",
};

const FEMALE_DUAL_CLASS_TRAINER_NAMES = new Set(
  ("abigail,alicia,allison,alyssa,amber,andrea,ashlee,aubree,brandi,brenda,brenna,brittney," +
    "caitlyn,cassandra,catherine,chelsea,chelsey,christine,claire,clarice,crystal,daisy,dana,deanna," +
    "desiree,destiny,erica,felicia,gabriella,haley,holly,jasmin,jennifer,jessica,joanna,kaitlyn," +
    "kassandra,katelyn,kayla,kaylee,kendra,krista,laura,lexie,lindsey,lydia,mackenzie,madison," +
    "mallory,maria,mariah,mariel,mary,maya,meagan,megan,meredith,mikayla,miranda,moira,monique," +
    "natasha,nicole,olivia,paige,rachael,rachel,rebekah,sandra,savannah,shannon,sophia,sydney," +
    "tiera,valencia,vanessa").split(","),
);

const EMPTY_CLASS_OVERWORLD_PREFIXES: ReadonlyArray<{ prefix: string; key: string; isNamed?: boolean }> = [
  { prefix: "bellepa", key: "bellepa" }, { prefix: "doubleteam", key: "doubleteam" },
  { prefix: "cameraman", key: "cameraman" }, { prefix: "reporter", key: "reporter" },
  { prefix: "cyclist", key: "cyclist" }, { prefix: "pokekid", key: "pokekid" },
  { prefix: "pokefan", key: "pokefan" }, { prefix: "grunt", key: "galacticgrunt" },
  { prefix: "cyrus", key: "cyrus", isNamed: true }, { prefix: "commandersmars", key: "mars", isNamed: true },
  { prefix: "mars", key: "mars", isNamed: true }, { prefix: "jupiter", key: "jupiter", isNamed: true },
  { prefix: "saturn", key: "saturn", isNamed: true }, { prefix: "volkner", key: "volkner", isNamed: true },
];

const DUAL_TRAINER_SPRITE_PAIRS: Record<string, readonly [string, string]> = {
  maybrendan: ["may", "brendan"], calemserena: ["calem", "serena"],
};

const BULBAGARDEN_GAME_LOGO_PATHS: Record<string, string> = {
  red: "8/80/Red_EN_boxart.png", blue: "5/5a/Blue_EN_boxart.png", yellow: "b/bc/Pokemon_Yellow_Logo_EN.png",
  gold: "c/c7/Gold_EN_boxart.png", silver: "f/f5/Silver_EN_boxart.png", crystal: "6/60/Crystal_EN_boxart.png",
  ruby: "2/21/Pokemon_Ruby_Logo_EN.png", sapphire: "8/8b/Pokemon_Sapphire_Logo_EN.png",
  emerald: "8/83/Pokemon_Emerald_Logo_EN.png", firered: "3/39/Pokemon_FireRed_Logo_EN.png",
  leafgreen: "e/e0/Pokemon_LeafGreen_Logo_EN.png", diamond: "6/67/Diamond_logo.png",
  pearl: "3/35/Pearl_logo.png", platinum: "9/9f/Platinum-logo.png",
  heartgold: "e/ea/HeartGoldEnglish.png", soulsilver: "5/52/SoulSilverEnglish.png",
  black: "a/ae/Pok%C3%A9mon_Black_EN_logo.png", white: "3/3e/Pok%C3%A9mon_White_EN_logo.png",
  "black-2": "5/50/Pok%C3%A9mon_Black_2_logo_EN.png", "white-2": "5/57/Pok%C3%A9mon_White_2_logo_EN.png",
  x: "9/9c/Pok%C3%A9mon_X_logo.png", y: "8/8f/Pok%C3%A9mon_Y_logo.png",
  "omega-ruby": "9/98/Pok%C3%A9mon_Omega_Ruby_EN_logo.png", "alpha-sapphire": "0/07/Pok%C3%A9mon_Alpha_Sapphire_EN_logo.png",
  sun: "5/58/Pok%C3%A9mon_Sun_logo.png", moon: "c/cc/Pok%C3%A9mon_Moon_logo.png",
  "ultra-sun": "6/62/Pok%C3%A9mon_Ultra_Sun_logo.png", "ultra-moon": "c/c1/Pok%C3%A9mon_Ultra_Moon_logo.png",
  sword: "b/bb/Pok%C3%A9mon_Sword_logo.png", shield: "2/2d/Pok%C3%A9mon_Shield_logo.png",
  "brilliant-diamond": "b/b5/Pok%C3%A9mon_Brilliant_Diamond_logo.png",
  "shining-pearl": "b/b8/Pok%C3%A9mon_Shining_Pearl_logo.png",
  scarlet: "6/6d/Pok%C3%A9mon_Scarlet_logo.png", violet: "7/7f/Pok%C3%A9mon_Violet_logo.png",
};

type TrainerMetaCtx = Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>;
type TrainerSpriteInput = Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">;

const toAlnumSlug = (raw: string): string => normalizeAlnum(raw.replace(/\s*\([^)]*\)\s*/g, " "));
const toClassSlug = (trimmedClass: string): string => toAlnumSlug(trimmedClass.replace(/♂/g, "m").replace(/♀/g, "f"));
const normalizeTrainerSpriteSlug = (rawName: string): string => TRAINER_SPRITE_ALIASES[toAlnumSlug(rawName)] ?? toAlnumSlug(rawName);
const isFeaturedTrainer = (t: Pick<TrainerEntry, "trainer_class" | "is_boss" | "badge_number">): boolean =>
  t.is_boss || t.badge_number !== null || TRAINER_SPRITE_CLASSES.has(t.trainer_class);
const isGen4JohtoGame = (meta: TrainerMetaCtx): boolean =>
  meta.generation === 4 && (meta.region === "johto" || meta.id === "heartgold" || meta.id === "soulsilver");
const bgUrl = (path: string | undefined): string | null => (path ? `${BG_UPLOAD_BASE}/${path}` : null);

function resolveGenOnlySprite(meta: Pick<GameMeta, "generation">, slug: string): PokemonSpriteUrls | null {
  const g = SHOWDOWN_GEN_ONLY_SLUGS[slug];
  return g
    ? { primary: `${SHOWDOWN_TRAINER_BASE}/${g.byGen?.[meta.generation] ?? g.default}.png`, fallback: `${SHOWDOWN_TRAINER_BASE}/${g.default}.png` }
    : null;
}

function resolveClassSpriteUrls(meta: Pick<GameMeta, "generation">, classSlug: string): PokemonSpriteUrls {
  const genOnly = resolveGenOnlySprite(meta, classSlug);
  if (genOnly) return genOnly;
  const fallback = `${SHOWDOWN_TRAINER_BASE}/${classSlug}.png`;
  return {
    primary: meta.generation === 4 ? `${SHOWDOWN_TRAINER_BASE}/${classSlug}-${GEN4DP_CLASS_SLUGS.has(classSlug) ? "gen4dp" : "gen4"}.png` : fallback,
    fallback,
  };
}

function resolveNamedTrainerSpriteUrls(meta: TrainerMetaCtx, slug: string): PokemonSpriteUrls {
  const pokeId = POKEMON_BOSS_SPRITE_IDS[slug];
  if (pokeId !== undefined) {
    const url = `${POKEAPI_SPRITE_BASE}/pokemon/${pokeId}.png`;
    return { primary: url, fallback: url };
  }
  const genOnly = resolveGenOnlySprite(meta, slug);
  if (genOnly) return genOnly;
  const fallback = `${SHOWDOWN_TRAINER_BASE}/${slug}.png`;
  if (meta.generation === 3 && (slug === "may" || slug === "brendan")) {
    return { primary: `${SHOWDOWN_TRAINER_BASE}/${slug}-${meta.id === "emerald" ? "e" : "gen3rs"}.png`, fallback };
  }
  return { primary: meta.generation === 4 && GEN4_VARIANT_SLUGS.has(slug) ? `${SHOWDOWN_TRAINER_BASE}/${slug}-gen4.png` : fallback, fallback };
}

export function getBossVsSpriteUrls(
  meta: TrainerMetaCtx, trainer: TrainerSpriteInput & Pick<TrainerEntry, "boss_category">,
): PokemonSpriteUrls | null {
  return isFeaturedTrainer(trainer) || trainer.boss_category ? getTrainerSpriteUrls(meta, trainer) : null;
}

export function getDualTrainerSpriteUrls(
  meta: TrainerMetaCtx, trainer: Pick<TrainerEntry, "name">,
): readonly [PokemonSpriteUrls, PokemonSpriteUrls] | null {
  const pair = DUAL_TRAINER_SPRITE_PAIRS[toAlnumSlug(trainer.name.replace(/\([^)]*\)/g, "").trim())];
  return pair ? [resolveNamedTrainerSpriteUrls(meta, pair[0]), resolveNamedTrainerSpriteUrls(meta, pair[1])] : null;
}

export function getTrainerSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
  if (isFeaturedTrainer(trainer)) {
    const slug = normalizeTrainerSpriteSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class));
    return slug ? resolveNamedTrainerSpriteUrls(meta, slug) : null;
  }
  const trimmedClass = trainer.trainer_class.trim();
  if (!trimmedClass) {
    const nameSlug = normalizeTrainerSpriteSlug(trainer.name);
    const hit = EMPTY_CLASS_OVERWORLD_PREFIXES.find((e) => nameSlug.startsWith(e.prefix));
    return hit ? (hit.isNamed ? resolveNamedTrainerSpriteUrls(meta, hit.key) : resolveClassSpriteUrls(meta, hit.key)) : null;
  }
  if (trimmedClass === "Rival" && isGen4JohtoGame(meta)) {
    const url = `${SHOWDOWN_TRAINER_BASE}/silver.png`;
    return { primary: url, fallback: url };
  }
  if (trimmedClass === "Rival" && meta.generation === 4 && meta.region === "sinnoh" && /^rival\b/i.test(trainer.name.trim())) {
    const url = `${SHOWDOWN_TRAINER_BASE}/barry.png`;
    return { primary: url, fallback: url };
  }
  const rawClassSlug = toClassSlug(trimmedClass);
  if (!rawClassSlug) return null;
  if (NAME_RESOLVED_TRAINER_CLASSES.has(rawClassSlug)) {
    const nameSlug = normalizeTrainerSpriteSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class));
    return nameSlug ? resolveNamedTrainerSpriteUrls(meta, nameSlug) : null;
  }
  const baseClassSlug = TRAINER_CLASS_SPRITE_ALIASES[rawClassSlug] ?? rawClassSlug;
  const firstWord = toAlnumSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class).split(/\s+/)[0] ?? "");
  const femaleSlug = `${baseClassSlug}f`;
  return resolveClassSpriteUrls(
    meta,
    !trimmedClass.includes("♂") && FEMALE_DUAL_CLASS_TRAINER_NAMES.has(firstWord) && SHOWDOWN_GEN_ONLY_SLUGS[femaleSlug]
      ? femaleSlug
      : baseClassSlug,
  );
}

export function getTrainerOverworldSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
  const fallback = getTrainerSpriteUrls(meta, trainer)?.primary ?? null;
  const wrap = (primary: string | null): PokemonSpriteUrls | null =>
    primary ? { primary, fallback: fallback ?? primary } : fallback ? { primary: fallback, fallback } : null;

  if (isFeaturedTrainer(trainer)) {
    const slug = normalizeTrainerSpriteSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class));
    return wrap(bgUrl(BULBAGARDEN_NAMED_OVERWORLD_PATHS[slug]));
  }
  const trimmedClass = trainer.trainer_class.trim();
  if (trimmedClass === "Rival" && meta.generation === 4) {
    if (isGen4JohtoGame(meta)) return wrap(null);
    if (meta.region === "sinnoh") return wrap(bgUrl(BULBAGARDEN_NAMED_OVERWORLD_PATHS.barry));
  }
  const pickGenderedClass = (key: string, token: string) =>
    bgUrl((FEMALE_DUAL_CLASS_TRAINER_NAMES.has(token) && BULBAGARDEN_CLASS_OVERWORLD_PATHS[`${key}f`]) || BULBAGARDEN_CLASS_OVERWORLD_PATHS[key]);

  if (!trimmedClass) {
    const nameSlug = toAlnumSlug(trainer.name);
    for (const entry of EMPTY_CLASS_OVERWORLD_PREFIXES) {
      if (!nameSlug.startsWith(entry.prefix)) continue;
      const url = entry.isNamed ? bgUrl(BULBAGARDEN_NAMED_OVERWORLD_PATHS[entry.key]) : pickGenderedClass(entry.key, nameSlug.slice(entry.prefix.length));
      if (url) return wrap(url);
    }
    return wrap(null);
  }
  const rawClassSlug = toClassSlug(trimmedClass);
  if (NAME_RESOLVED_TRAINER_CLASSES.has(rawClassSlug)) {
    const slug = normalizeTrainerSpriteSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class));
    const url = bgUrl(BULBAGARDEN_NAMED_OVERWORLD_PATHS[slug]);
    if (url) return wrap(url);
  }
  const overworldKey = BULBAGARDEN_CLASS_OVERWORLD_PATHS[rawClassSlug]
    ? rawClassSlug
    : (TRAINER_CLASS_SPRITE_ALIASES[rawClassSlug] ?? rawClassSlug);
  const firstToken = trimmedClass.includes("♂")
    ? ""
    : toAlnumSlug(stripLeadingTrainerClass(trainer.name, trainer.trainer_class).split(/\s+/)[0] ?? "");
  return wrap(pickGenderedClass(overworldKey, firstToken));
}

const spriteNumericId = (pokemon: { id: number; species_id?: number }): number =>
  pokemon.id >= 20000 && pokemon.species_id ? pokemon.species_id : pokemon.id;

const applyTemplate = (template: string, pokemon: Pick<PokemonEntry, "id" | "species_slug"> & { species_id?: number }): string =>
  template.replaceAll("{id}", String(spriteNumericId(pokemon))).replaceAll("{slug}", pokemon.species_slug);

export function getPokemonSpriteUrls(meta: GameMeta, pokemon: Pick<PokemonEntry, "id" | "species_slug"> & { species_id?: number }): PokemonSpriteUrls {
  return { primary: applyTemplate(meta.sprite_url_template, pokemon), fallback: applyTemplate(meta.sprite_fallback_url_template, pokemon) };
}

export function getPokemonBoxIconUrls(pokemon: Pick<PokemonEntry, "id"> & { slug?: string; species_slug?: string; species_id?: number }): PokemonSpriteUrls {
  const numericId = spriteNumericId(pokemon);
  const pokeApi = `${POKEAPI_SPRITE_BASE}/pokemon/${numericId}.png`;
  const slug = pokemon.slug?.trim().toLowerCase() || pokemon.species_slug?.trim().toLowerCase();
  if (slug) {
    const dexNum = pokemon.species_id ?? numericId;
    const isGen8Plus =
      (dexNum > 809 && dexNum < 10000) ||
      /(?:^|-)(?:galar|hisui|paldea|gmax)(?:-|$)/i.test(slug);
    const set = isGen8Plus ? "pokemon-gen8" : "pokemon-gen7x";
    return { primary: `https://raw.githubusercontent.com/msikma/pokesprite/master/${set}/regular/${slug}.png`, fallback: pokeApi };
  }
  return { primary: numericId <= 807 ? `${POKEAPI_SPRITE_BASE}/pokemon/versions/generation-vii/icons/${numericId}.png` : pokeApi, fallback: pokeApi };
}

export function getItemSpriteUrls(itemSlug: string): PokemonSpriteUrls {
  const slug = itemSlug.trim().toLowerCase();
  if (/^hm\d+$/i.test(slug)) {
    return {
      primary: `${POKEAPI_SPRITE_BASE}/items/hm-normal.png`,
      fallback: `${POKEAPI_SPRITE_BASE}/items/tm-normal.png`,
    };
  }
  if (/^(tm|tr)\d+$/i.test(slug)) {
    return {
      primary: `${POKEAPI_SPRITE_BASE}/items/tm-normal.png`,
      fallback: `${POKEAPI_SPRITE_BASE}/items/dream-world/tm-normal.png`,
    };
  }
  return { primary: `${POKEAPI_SPRITE_BASE}/items/${slug}.png`, fallback: `${POKEAPI_SPRITE_BASE}/items/dream-world/${slug}.png` };
}

const BULBAGARDEN_BADGE_PATHS: Record<string, string> = {
  boulder: "d/dd/Boulder_Badge.png", cascade: "9/9c/Cascade_Badge.png", thunder: "a/a6/Thunder_Badge.png",
  rainbow: "b/b5/Rainbow_Badge.png", soul: "7/7d/Soul_Badge.png", marsh: "6/6b/Marsh_Badge.png",
  volcano: "1/12/Volcano_Badge.png", earth: "7/78/Earth_Badge.png",
  zephyr: "4/4a/Zephyr_Badge.png", hive: "0/08/Hive_Badge.png", plain: "a/a7/Plain_Badge.png",
  fog: "4/48/Fog_Badge.png", storm: "b/b9/Storm_Badge.png", mineral: "7/7b/Mineral_Badge.png",
  glacier: "e/e6/Glacier_Badge.png", rising: "5/58/Rising_Badge.png",
  stone: "6/63/Stone_Badge.png", knuckle: "9/97/Knuckle_Badge.png", dynamo: "3/34/Dynamo_Badge.png",
  heat: "c/c4/Heat_Badge.png", balance: "6/63/Balance_Badge.png", feather: "6/62/Feather_Badge.png",
  mind: "c/cc/Mind_Badge.png", rain: "9/9b/Rain_Badge.png",
  coal: "0/0b/Coal_Badge.png", forest: "8/8c/Forest_Badge.png", cobble: "2/27/Cobble_Badge.png",
  fen: "1/13/Fen_Badge.png", relic: "2/28/Relic_Badge.png", mine: "f/fe/Mine_Badge.png",
  icicle: "0/09/Icicle_Badge.png", beacon: "0/0c/Beacon_Badge.png",
  trio: "7/74/Trio_Badge.png", basic: "8/85/Basic_Badge.png", toxic: "3/3e/Toxic_Badge.png",
  insect: "8/8a/Insect_Badge.png", bolt: "5/5b/Bolt_Badge.png", quake: "2/29/Quake_Badge.png",
  jet: "9/9c/Jet_Badge.png", freeze: "a/ac/Freeze_Badge.png", legend: "c/c0/Legend_Badge.png",
  wave: "0/00/Wave_Badge.png",
  bug: "a/a5/Bug_Badge.png", cliff: "3/39/Cliff_Badge.png", rumble: "d/d4/Rumble_Badge.png",
  plant: "7/7d/Plant_Badge.png", voltage: "f/fc/Voltage_Badge.png", fairy: "d/d1/Fairy_Badge.png",
  psychic: "1/13/Psychic_Badge.png", iceberg: "8/84/Iceberg_Badge.png",
  grass: "0/00/Grass_Badge.png", water: "7/7a/Water_Badge.png", fire: "c/cc/Fire_Badge.png",
  fighting: "2/20/Fighting_Badge.png", ghost: "3/30/Ghost_Badge.png", rock: "3/3e/Rock_Badge.png",
  ice: "4/43/Ice_Badge.png", dark: "4/4d/Dark_Badge.png", dragon: "2/27/Dragon_Badge.png",
};

const BULBAGARDEN_REGION_BADGE_OVERRIDES: Record<string, string> = {
  "galar:fairy": "d/d7/Fairy_Badge_Galar.png",
  "paldea:bug": "9/95/SVbadge_VictoryRoad_Bug.png",
  "paldea:grass": "a/ac/SVbadge_VictoryRoad_Grass.png",
  "paldea:electric": "f/ff/SVbadge_VictoryRoad_Electric.png",
  "paldea:water": "4/4f/SVbadge_VictoryRoad_Water.png",
  "paldea:normal": "d/d6/SVbadge_VictoryRoad_Normal.png",
  "paldea:ghost": "4/4c/SVbadge_VictoryRoad_Ghost.png",
  "paldea:psychic": "2/2d/SVbadge_VictoryRoad_Psychic.png",
  "paldea:ice": "4/46/SVbadge_VictoryRoad_Ice.png",
};

export function getGymBadgeIconUrl(meta: Partial<Pick<GameMeta, "region">>, badgeName: string): string | null {
  const slug = badgeName.trim().toLowerCase().replace(/\s+badge$/i, "").replace(/[^a-z0-9]/g, "");
  if (!slug) return null;
  const region = meta.region?.trim().toLowerCase();
  const path = (region ? BULBAGARDEN_REGION_BADGE_OVERRIDES[`${region}:${slug}`] : undefined) ?? BULBAGARDEN_BADGE_PATHS[slug];
  return bgUrl(path);
}

export function getGameLogoUrl(gameId: string, extendsId?: string | null): string | null {
  const path =
    BULBAGARDEN_GAME_LOGO_PATHS[gameId] ??
    (extendsId ? BULBAGARDEN_GAME_LOGO_PATHS[extendsId] : undefined) ??
    (gameId.startsWith("radical-red") ? BULBAGARDEN_GAME_LOGO_PATHS.firered : undefined);
  return bgUrl(path);
}
