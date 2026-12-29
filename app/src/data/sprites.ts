import { normalizeAlnum, stripLeadingTrainerClass } from "./format";
import type { GameMeta, PokemonEntry, TrainerEntry } from "../types/bundle";

export interface PokemonSpriteUrls { primary: string; fallback: string; }

const SHOWDOWN_TRAINER_BASE = "https://play.pokemonshowdown.com/sprites/trainers";
const BG_UPLOAD_BASE = "https://archives.bulbagarden.net/media/upload";
const POKEAPI_SPRITE_BASE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites";
const TRAINER_SPRITE_CLASSES = new Set(["Leader", "Leaders", "Gym Leader", "Elite Four", "Champion"]);

const TRAINER_SPRITE_ALIASES: Record<string, string> = {
  wake: "crasherwake", surge: "ltsurge", blaine: "blaine", blue: "blue", red: "red",
  champ: "blue", hauchamp: "hau", vito: "acetrainer",
  lance: "lance", steven: "steven", wallace: "wallace", cynthia: "cynthia", alder: "alder",
  iris: "iris", diantha: "diantha", tateliza: "tateandliza", cilanchilicress: "cilan",
  calemserena: "calem", maybrendan: "may", professorsycamore: "sycamore", professorkukui: "kukui",
  professoroak: "oak", marsjupiter: "mars", aisada: "sada-ai", aituro: "turo-ai",
  paradiseprotectionprotocol: "sada-ai", arven: "arven-s", clavell: "clavell-s", nemona: "nemona-s",
  chelle: "leaf-gen3", aliana: "scientistf-gen6", celosia: "scientistf-gen6",
};

const SHOWDOWN_GEN_ONLY_SLUGS: Record<string, { default: string; byGen?: Partial<Record<number, string>> }> = {
  acetrainer: { default: "acetrainer", byGen: { 1: "acetrainer-gen1", 2: "acetrainer-gen2", 3: "acetrainer-gen3", 4: "acetrainer-gen4", 6: "acetrainer-gen6", 7: "acetrainer-gen7" } },
  agatha: { default: "agatha-gen3", byGen: { 1: "agatha-gen1", 3: "agatha-gen3" } },
  aquagrunt: { default: "aquagrunt", byGen: { 3: "aquagrunt-rse", 6: "aquagrunt" } },
  archie: { default: "archie-gen3", byGen: { 3: "archie-gen3", 6: "archie-gen6", 7: "archie-usum" } },
  brawly: { default: "brawly", byGen: { 3: "brawly-gen3", 6: "brawly-gen6" } },
  bugmaniac: { default: "bugmaniac-gen6", byGen: { 3: "bugmaniac-gen3", 6: "bugmaniac-gen6" } },
  channeler: { default: "channeler-gen3", byGen: { 1: "channeler-gen1", 3: "channeler-gen3" } },
  courtney: { default: "courtney", byGen: { 3: "courtney-gen3", 6: "courtney" } },
  crushgirl: { default: "crushgirl-gen3" },
  crushkin: { default: "crushkin-gen3" },
  cueball: { default: "cueball-gen3", byGen: { 1: "cueball-gen1", 3: "cueball-gen3" } },
  drake: { default: "drake-gen3" },
  engineer: { default: "engineer-gen3", byGen: { 1: "engineer-gen1", 3: "engineer-gen3" } },
  expert: { default: "expert-gen6", byGen: { 3: "expert-gen3", 6: "expert-gen6" } },
  expertf: { default: "expertf-gen6", byGen: { 3: "expertf-gen3", 6: "expertf-gen6" } },
  flannery: { default: "flannery", byGen: { 3: "flannery-gen3", 6: "flannery-gen6" } },
  furisodegirl: { default: "furisodegirl-blue" },
  glacia: { default: "glacia", byGen: { 3: "glacia-gen3", 6: "glacia" } },
  hexmaniac: { default: "hexmaniac-gen6", byGen: { 3: "hexmaniac-gen3", 6: "hexmaniac-gen6" } },
  jrtrainer: { default: "jrtrainer-gen1" },
  jrtrainerf: { default: "jrtrainerf-gen1" },
  kindler: { default: "kindler-gen6", byGen: { 3: "kindler-gen3", 6: "kindler-gen6" } },
  lorelei: { default: "lorelei-gen3", byGen: { 1: "lorelei-gen1", 3: "lorelei-gen3" } },
  magmagrunt: { default: "magmagrunt", byGen: { 3: "magmagrunt-rse", 6: "magmagrunt" } },
  matt: { default: "matt", byGen: { 3: "matt-gen3", 6: "matt" } },
  maxie: { default: "maxie-gen3", byGen: { 3: "maxie-gen3", 6: "maxie-gen6" } },
  norman: { default: "norman", byGen: { 3: "norman-gen3", 6: "norman-gen6" } },
  officer: { default: "officer-gen2" },
  oldcouple: { default: "oldcouple-gen3" },
  painter: { default: "painter-gen3" },
  phoebe: { default: "phoebe-gen3", byGen: { 3: "phoebe-gen3", 6: "phoebe-gen6" } },
  rocker: { default: "rocker-gen3", byGen: { 1: "rocker-gen1", 3: "rocker-gen3" } },
  rocketadmin: { default: "rocketexecutive-gen2" },
  rocketexecutive: { default: "rocketexecutive-gen2" },
  roxanne: { default: "roxanne", byGen: { 3: "roxanne-gen3", 6: "roxanne-gen6" } },
  shelly: { default: "shelly", byGen: { 3: "shelly-gen3", 6: "shelly" } },
  sidney: { default: "sidney", byGen: { 3: "sidney-gen3", 6: "sidney" } },
  socialite: { default: "lady", byGen: { 4: "lady-gen4" } },
  srandjr: { default: "srandjr-gen3" },
  steven: { default: "steven", byGen: { 3: "steven-gen3", 6: "steven-gen6" } },
  swimmerf: { default: "swimmerf", byGen: { 4: "swimmerf-gen4" } },
  tabitha: { default: "tabitha", byGen: { 3: "tabitha-gen3", 6: "tabitha" } },
  tamer: { default: "tamer-gen3", byGen: { 1: "tamer-gen1", 3: "tamer-gen3" } },
  tateandliza: { default: "tateandliza-gen3", byGen: { 3: "tateandliza-gen3", 6: "tateandliza-gen6" } },
  triathlete: { default: "triathleterunnerm-gen3", byGen: { 3: "triathleterunnerm-gen3", 6: "triathleterunner-gen6" } },
  triathletef: { default: "triathleterunnerf-gen3", byGen: { 3: "triathleterunnerf-gen3", 6: "triathleterunner-gen6" } },
  wallace: { default: "wallace", byGen: { 3: "wallace-gen3", 6: "wallace-gen6" } },
  wally: { default: "wally", byGen: { 3: "wally-gen3", 6: "wally" } },
  wattson: { default: "wattson", byGen: { 3: "wattson-gen3", 6: "wattson" } },
  winona: { default: "winona", byGen: { 3: "winona-gen3", 6: "winona-gen6" } },
};

const POKEMON_BOSS_SPRITE_IDS: Record<string, number> = {
  totemgumshoos: 735, totemraticate: 10092, totemwishiwashi: 10127, totemaraquanid: 752,
  totemsalazzle: 758, totemmarowak: 10115, totemlurantis: 754, totemvikavolt: 738,
  totemtogedemaru: 777, totemmimikyu: 778, totemkommoo: 784, totemribombee: 743,
  ultranecrozma: 10157, stonyclifftitan: 950, openskytitan: 962, lurkingsteeltitan: 968,
  quakingearthtitan: 984, falsedragontitan: 977, duskmanenecrozma: 10155, dawnwingsnecrozma: 10156,
};

const TRAINER_CLASS_SPRITE_ALIASES: Record<string, string> = {
  agrunt: "aquagrunt", breeder: "pokemonbreeder", burgular: "burglar", cooltrainer: "acetrainer",
  mgrunt: "magmagrunt", pi: "policeman", picknicker: "picnicker", plasmashadow: "shadowtriad",
  ranger: "pokemonranger", swimmerm: "swimmer", teamaquagrunt: "aquagrunt",
  teamgalacticgrunt: "galacticgrunt", teammagmagrunt: "magmagrunt", teamrocketgrunt: "rocketgrunt",
  winstrate: "acetrainer", youthathlete: "youngathlete",
};

const NAME_RESOLVED_TRAINER_CLASSES = new Set(
  ("aetherbranchchief,aetherpresident,aquaadmin,aqualeader,bosstrainer,captain,castlevalet,commander,director,galacticboss,galacticcommander," +
    "galacticcommanders,macrocosmosvicepresident,magmaadmin,magmaleader,mysteryman,mysticalman,pkmntrainer," +
    "pokemonprofessor,pokemontrainer,professor,professorai,rival,rocketboss,successor,teamaquaboss,teamflareboss,teamflarescientist," +
    "teamgalacticboss,teammagmaboss,teamplasma,teamplasmaboss,teamrainbowrocketboss," +
    "teamrocketboss,teamrocketexecutive,teamskulladmin,teamskullboss,teamskullenforcer,teamstarbigboss,teamstarboss," +
    "titan,totempokemon,ultrabeast").split(","),
);
const GEN4_VARIANT_SLUGS = new Set(["cynthia"]);
const GEN4DP_CLASS_SLUGS = new Set(["beauty", "birdkeeper", "bugcatcher", "youngcouple"]);
const GEN4_CLASS_SLUGS = new Set([
  "acetrainer", "acetrainerf", "artist", "battlegirl", "beauty", "biker",
  "birdkeeper", "blackbelt", "bugcatcher", "cyclist", "cyclistf", "fisherman",
  "gentleman", "guitarist", "hiker", "lady", "lass", "madame", "maid",
  "parasollady", "pokefan", "pokefanf", "pokemonbreeder", "pokemonbreederf",
  "pokemonranger", "pokemonrangerf", "policeman", "psychic", "psychicf",
  "richboy", "roughneck", "schoolkid", "schoolkidf", "scientist", "swimmer",
  "swimmerf", "twins", "veteran", "waiter", "waitress", "worker",
  "youngcouple", "youngster",
]);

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
  { prefix: "pokefan", key: "pokefan" }, { prefix: "pokemaniac", key: "pokemaniac" },
  { prefix: "blackbelt", key: "blackbelt" }, { prefix: "burglar", key: "burglar" },
  { prefix: "burgular", key: "burglar" }, { prefix: "channeler", key: "channeler" },
  { prefix: "firebreather", key: "firebreather" }, { prefix: "gambler", key: "gambler" },
  { prefix: "picnicker", key: "picnicker" }, { prefix: "picknicker", key: "picnicker" },
  { prefix: "rocker", key: "rocker" }, { prefix: "rocket", key: "rocketgrunt" },
  { prefix: "employee", key: "aetheremployee" }, { prefix: "plasma", key: "plasmagrunt" },
  { prefix: "grunt", key: "galacticgrunt" },
  { prefix: "cyrus", key: "cyrus", isNamed: true }, { prefix: "commandersmars", key: "mars", isNamed: true },
  { prefix: "mars", key: "mars", isNamed: true }, { prefix: "jupiter", key: "jupiter", isNamed: true },
  { prefix: "saturn", key: "saturn", isNamed: true }, { prefix: "volkner", key: "volkner", isNamed: true },
  { prefix: "bianca", key: "bianca", isNamed: true }, { prefix: "calem", key: "calem", isNamed: true },
  { prefix: "serena", key: "serena", isNamed: true }, { prefix: "shauna", key: "shauna", isNamed: true },
  { prefix: "tabitha", key: "tabitha", isNamed: true }, { prefix: "shelly", key: "shelly", isNamed: true },
  { prefix: "wally", key: "wally", isNamed: true },
];

const DUAL_TRAINER_SPRITE_PAIRS: Record<string, readonly [string, string]> = {
  maybrendan: ["may", "brendan"], calemserena: ["calem", "serena"],
  maxietabitha: ["maxie", "tabitha"], tiernotrevor: ["tierno", "trevor"],
  celosiabryony: ["scientistf-gen6", "bryony"], fabaaetheremployee: ["faba", "aetheremployee"],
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
const toNamedAlnumSlug = (raw: string): string =>
  normalizeAlnum(raw.replace(/\s*\([^)]*\)\s*/g, " ").trim().replace(/\s+#?\d+$/, ""));
const toClassSlug = (trimmedClass: string): string => toAlnumSlug(trimmedClass.replace(/♂/g, "m").replace(/♀/g, "f"));
const normalizeTrainerSpriteSlug = (rawName: string): string => {
  const s = toNamedAlnumSlug(rawName);
  return TRAINER_SPRITE_ALIASES[s] ?? s;
};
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
    primary: meta.generation === 4 && GEN4_CLASS_SLUGS.has(classSlug)
      ? `${SHOWDOWN_TRAINER_BASE}/${classSlug}-${GEN4DP_CLASS_SLUGS.has(classSlug) ? "gen4dp" : "gen4"}.png`
      : fallback,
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

const trainerSpriteCache = new WeakMap<TrainerMetaCtx, WeakMap<TrainerSpriteInput, PokemonSpriteUrls | null>>();
const trainerOverworldCache = new WeakMap<TrainerMetaCtx, WeakMap<TrainerSpriteInput, PokemonSpriteUrls | null>>();

function computeTrainerSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
  if (isFeaturedTrainer(trainer)) {
    const aliasedClass = TRAINER_CLASS_SPRITE_ALIASES[toClassSlug(trainer.trainer_class.trim())];
    if (aliasedClass?.endsWith("grunt")) return resolveClassSpriteUrls(meta, aliasedClass);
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

export function getTrainerSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
  let byTrainer = trainerSpriteCache.get(meta);
  if (byTrainer && byTrainer.has(trainer)) return byTrainer.get(trainer) ?? null;
  const result = computeTrainerSpriteUrls(meta, trainer);
  if (!byTrainer) {
    byTrainer = new WeakMap<TrainerSpriteInput, PokemonSpriteUrls | null>();
    trainerSpriteCache.set(meta, byTrainer);
  }
  byTrainer.set(trainer, result);
  return result;
}

function computeTrainerOverworldSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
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

export function getTrainerOverworldSpriteUrls(meta: TrainerMetaCtx, trainer: TrainerSpriteInput): PokemonSpriteUrls | null {
  let byTrainer = trainerOverworldCache.get(meta);
  if (byTrainer && byTrainer.has(trainer)) return byTrainer.get(trainer) ?? null;
  const result = computeTrainerOverworldSpriteUrls(meta, trainer);
  if (!byTrainer) {
    byTrainer = new WeakMap<TrainerSpriteInput, PokemonSpriteUrls | null>();
    trainerOverworldCache.set(meta, byTrainer);
  }
  byTrainer.set(trainer, result);
  return result;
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

const POKEAPI_BADGE_IDS: Record<string, number> = {
  // Kanto (1-8)
  boulder: 1, cascade: 2, thunder: 3, rainbow: 4, soul: 5, marsh: 6, volcano: 7, earth: 8,
  // Johto (9-16)
  zephyr: 9, hive: 10, plain: 11, fog: 12, storm: 13, mineral: 14, glacier: 15, rising: 16,
  // Hoenn (17-24)
  stone: 17, knuckle: 18, dynamo: 19, heat: 20, balance: 21, feather: 22, mind: 23, rain: 24,
  // Sinnoh (25-32)
  coal: 25, forest: 26, cobble: 27, fen: 28, relic: 29, mine: 30, icicle: 31, beacon: 32,
  // Unova (33-42)
  trio: 33, basic: 34, toxic: 35, insect: 36, bolt: 37, quake: 38, jet: 39, freeze: 40, legend: 41, wave: 42,
  // Kalos (43-50)
  bug: 43, cliff: 44, rumble: 45, plant: 46, voltage: 47, fairy: 48, psychic: 49, iceberg: 50,
  // Galar (51-60)
  grass: 51, water: 52, fire: 53, fighting: 54, ghost: 55, rock: 57, ice: 58, dark: 59, dragon: 60,
};

const POKEAPI_REGION_BADGE_OVERRIDES: Record<string, number> = {
  "galar:fairy": 56,
  // Paldea Victory Road (70-77)
  "paldea:bug": 70, "paldea:grass": 71, "paldea:electric": 72, "paldea:water": 73,
  "paldea:normal": 74, "paldea:ghost": 75, "paldea:psychic": 76, "paldea:ice": 77,
};

const BADGE_NAME_IN_NOTE_RE = /[—–-]\s*([A-Za-z]+ Badge)/;

export function extractBadgeName(notes?: string | null): string | null {
  return notes ? (BADGE_NAME_IN_NOTE_RE.exec(notes)?.[1] ?? null) : null;
}

export function getGymBadgeIconUrl(meta: Partial<Pick<GameMeta, "region">>, badgeName: string): string | null {
  const slug = badgeName.trim().toLowerCase().replace(/\s+badge$/i, "").replace(/[^a-z0-9]/g, "");
  if (!slug) return null;
  const region = meta.region?.trim().toLowerCase();
  const id = (region ? POKEAPI_REGION_BADGE_OVERRIDES[`${region}:${slug}`] : undefined) ?? POKEAPI_BADGE_IDS[slug];
  return id !== undefined ? `${POKEAPI_SPRITE_BASE}/badges/${id}.png` : null;
}

export function getGameLogoUrl(gameId: string, extendsId?: string | null): string | null {
  const path =
    BULBAGARDEN_GAME_LOGO_PATHS[gameId] ??
    (extendsId ? BULBAGARDEN_GAME_LOGO_PATHS[extendsId] : undefined) ??
    (gameId.startsWith("radical-red") ? BULBAGARDEN_GAME_LOGO_PATHS.firered : undefined);
  return bgUrl(path);
}
