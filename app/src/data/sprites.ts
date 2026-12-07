import { normalizeAlnum } from "./format";
import type { GameMeta, PokemonEntry, TrainerEntry } from "../types/bundle";

export interface PokemonSpriteUrls {
  primary: string;
  fallback: string;
}

const SHOWDOWN_TRAINER_BASE =
  "https://play.pokemonshowdown.com/sprites/trainers";

const TRAINER_SPRITE_CLASSES = new Set([
  "Leader",
  "Leaders",
  "Gym Leader",
  "Elite Four",
  "Champion",
]);

const TRAINER_SPRITE_ALIASES: Record<string, string> = {
  wake: "crasherwake",
  surge: "ltsurge",
  blaine: "blaine",
  blue: "blue",
  red: "red",
  lance: "lance",
  steven: "steven",
  wallace: "wallace",
  cynthia: "cynthia",
  alder: "alder",
  iris: "iris",
  diantha: "diantha",
  tateliza: "tateandliza",
  cilanchilicress: "cilan",
  calemserena: "calem",
  maybrendan: "may",
  professorsycamore: "sycamore",
  professorkukui: "kukui",
  marsjupiter: "mars",
  aisada: "sada-ai",
  aituro: "turo-ai",
  paradiseprotectionprotocol: "sada-ai",
  arven: "arven-s",
  clavell: "clavell-s",
  nemona: "nemona-s",
};

/**
 * Showdown trainer sprites that only exist under generation-suffixed filenames
 * (no bare `<slug>.png` exists on play.pokemonshowdown.com).
 */
const SHOWDOWN_GEN_ONLY_SLUGS: Record<
  string,
  { default: string; byGen?: Partial<Record<number, string>> }
> = {
  agatha: { default: "agatha-gen3", byGen: { 1: "agatha-gen1", 3: "agatha-gen3" } },
  lorelei: { default: "lorelei-gen3", byGen: { 1: "lorelei-gen1", 3: "lorelei-gen3" } },
  archie: { default: "archie-gen3", byGen: { 3: "archie-gen3", 6: "archie-gen6", 7: "archie-usum" } },
  maxie: { default: "maxie-gen3", byGen: { 3: "maxie-gen3", 6: "maxie-gen6" } },
  drake: { default: "drake-gen3" },
  phoebe: { default: "phoebe-gen3", byGen: { 3: "phoebe-gen3", 6: "phoebe-gen6" } },
  tateandliza: {
    default: "tateandliza-gen3",
    byGen: { 3: "tateandliza-gen3", 6: "tateandliza-gen6" },
  },
  triathlete: {
    default: "triathleterunnerm-gen3",
    byGen: { 3: "triathleterunnerm-gen3", 6: "triathleterunner-gen6" },
  },
  triathletef: {
    default: "triathleterunnerf-gen3",
    byGen: { 3: "triathleterunnerf-gen3", 6: "triathleterunner-gen6" },
  },
};

/**
 * Non-human boss encounters (Alola Totem Pokémon, Ultra Necrozma, Paldea Titans)
 * resolved to PokeAPI Pokémon sprites instead of Showdown human trainer sprites.
 */
const POKEMON_BOSS_SPRITE_IDS: Record<string, number> = {
  totemgumshoos: 735,
  totemraticate: 10092,
  totemwishiwashi: 10127,
  totemaraquanid: 752,
  totemsalazzle: 758,
  totemmarowak: 10115,
  totemlurantis: 754,
  totemvikavolt: 738,
  totemtogedemaru: 777,
  totemmimikyu: 778,
  totemkommoo: 784,
  totemribombee: 743,
  ultranecrozma: 10157,
  stonyclifftitan: 950,
  openskytitan: 962,
  lurkingsteeltitan: 968,
  quakingearthtitan: 984,
  falsedragontitan: 977,
};

const TRAINER_CLASS_SPRITE_ALIASES: Record<string, string> = {
  fisherman: "fisher",
  pi: "policeman",
  teamgalacticgrunt: "galacticgrunt",
};

const NAME_RESOLVED_TRAINER_CLASSES = new Set([
  "aetherpresident",
  "aquaadmin",
  "aqualeader",
  "commander",
  "director",
  "galacticboss",
  "galacticcommander",
  "galacticcommanders",
  "macrocosmosvicepresident",
  "magmaadmin",
  "magmaleader",
  "mysticalman",
  "pokemonprofessor",
  "pokemontrainer",
  "professorai",
  "rival",
  "rocketboss",
  "successor",
  "teamflareboss",
  "teamplasma",
  "teamplasmaboss",
  "teamrocketboss",
  "teamrocketexecutive",
  "teamskullboss",
  "teamskullenforcer",
  "teamstarbigboss",
  "teamstarboss",
  "titan",
  "totempokemon",
  "ultrabeast",
]);

const GEN4_VARIANT_SLUGS = new Set(["cynthia", "lance", "clair", "blue", "red"]);
const GEN4DP_CLASS_SLUGS = new Set(["bugcatcher"]);

const BULBAGARDEN_VS_SPRITES: Record<string, string> = {
  roark: "https://archives.bulbagarden.net/media/upload/6/62/VSRoark.png",
  gardenia: "https://archives.bulbagarden.net/media/upload/c/cb/VSGardenia.png",
  fantina: "https://archives.bulbagarden.net/media/upload/2/2c/VSFantina.png",
  maylene: "https://archives.bulbagarden.net/media/upload/c/c2/VSMaylene.png",
  crasherwake:
    "https://archives.bulbagarden.net/media/upload/f/f0/VSCrasher_Wake.png",
  byron: "https://archives.bulbagarden.net/media/upload/5/55/VSByron.png",
  candice: "https://archives.bulbagarden.net/media/upload/a/a6/VSCandice.png",
  volkner: "https://archives.bulbagarden.net/media/upload/9/97/VSVolkner.png",
  aaron: "https://archives.bulbagarden.net/media/upload/2/28/VSAaron.png",
  bertha: "https://archives.bulbagarden.net/media/upload/9/9d/VSBertha.png",
  flint: "https://archives.bulbagarden.net/media/upload/9/94/VSFlint.png",
  lucian: "https://archives.bulbagarden.net/media/upload/4/45/VSLucian.png",
  cynthia: "https://archives.bulbagarden.net/media/upload/b/b1/VSCynthia.png",
};

const BULBAGARDEN_NAMED_OVERWORLD_SPRITES: Record<string, string> = {
  roark: "https://archives.bulbagarden.net/media/upload/b/bc/Roark_IV_OD.png",
  gardenia:
    "https://archives.bulbagarden.net/media/upload/e/e7/Gardenia_IV_OD.png",
  fantina:
    "https://archives.bulbagarden.net/media/upload/0/0c/Fantina_IV_OD.png",
  maylene:
    "https://archives.bulbagarden.net/media/upload/6/61/Maylene_IV_OD.png",
  crasherwake:
    "https://archives.bulbagarden.net/media/upload/3/3b/Crasher_Wake_IV_OD.png",
  byron: "https://archives.bulbagarden.net/media/upload/7/78/Byron_IV_OD.png",
  candice:
    "https://archives.bulbagarden.net/media/upload/c/ce/Candice_IV_OD.png",
  volkner:
    "https://archives.bulbagarden.net/media/upload/9/9a/Volkner_IV_OD.png",
  aaron: "https://archives.bulbagarden.net/media/upload/3/39/Aaron_OD.png",
  bertha: "https://archives.bulbagarden.net/media/upload/d/d0/Bertha_OD.png",
  flint: "https://archives.bulbagarden.net/media/upload/c/c7/Flint_OD.png",
  lucian: "https://archives.bulbagarden.net/media/upload/c/c2/Lucian_OD.png",
  cynthia:
    "https://archives.bulbagarden.net/media/upload/e/e3/Cynthia_IV_OD.png",
  barry: "https://archives.bulbagarden.net/media/upload/9/91/Barry_OD.png",
  cyrus: "https://archives.bulbagarden.net/media/upload/5/53/Cyrus_OD.png",
  mars: "https://archives.bulbagarden.net/media/upload/6/64/Mars_OD.png",
  jupiter: "https://archives.bulbagarden.net/media/upload/9/96/Jupiter_OD.png",
  saturn: "https://archives.bulbagarden.net/media/upload/8/89/Saturn_OD.png",
};

const BULBAGARDEN_CLASS_OVERWORLD_SPRITES: Record<string, string> = {
  acetrainer:
    "https://archives.bulbagarden.net/media/upload/f/f4/Ace_Trainer_m_IV_OD.png",
  acetrainerf:
    "https://archives.bulbagarden.net/media/upload/4/47/Ace_Trainer_f_IV_OD.png",
  aromalady:
    "https://archives.bulbagarden.net/media/upload/d/d6/Aroma_Lady_IV_OD.png",
  artist: "https://archives.bulbagarden.net/media/upload/2/2c/Artist_IV_OD.png",
  battlegirl:
    "https://archives.bulbagarden.net/media/upload/6/66/Battle_Girl_IV_OD.png",
  beauty:
    "https://archives.bulbagarden.net/media/upload/0/0f/Beauty_DPPt_OD.png",
  birdkeeper:
    "https://archives.bulbagarden.net/media/upload/4/47/Ace_Trainer_f_IV_OD.png",
  blackbelt:
    "https://archives.bulbagarden.net/media/upload/f/fb/Black_Belt_DPPt_OD.png",
  bugcatcher:
    "https://archives.bulbagarden.net/media/upload/f/fd/Bug_Catcher_IV_OD.png",
  cameraman:
    "https://archives.bulbagarden.net/media/upload/8/80/Cameraman_OD.png",
  camper: "https://archives.bulbagarden.net/media/upload/1/18/Camper_OD.png",
  collector:
    "https://archives.bulbagarden.net/media/upload/d/d9/Collector_OD.png",
  cowgirl: "https://archives.bulbagarden.net/media/upload/3/35/Cowgirl_OD.png",
  cyclist:
    "https://archives.bulbagarden.net/media/upload/2/23/Cyclist_m_IV_OD.png",
  cyclistf:
    "https://archives.bulbagarden.net/media/upload/5/59/Cyclist_f_IV_OD.png",
  doubleteam:
    "https://archives.bulbagarden.net/media/upload/f/f4/Ace_Trainer_m_IV_OD.png",
  dragontamer:
    "https://archives.bulbagarden.net/media/upload/f/f4/Ace_Trainer_m_IV_OD.png",
  fisherman:
    "https://archives.bulbagarden.net/media/upload/3/3c/Fisherman_IV_OD.png",
  galacticgrunt:
    "https://archives.bulbagarden.net/media/upload/e/e8/Galactic_Grunt_m_OD.png",
  galacticgruntf:
    "https://archives.bulbagarden.net/media/upload/9/91/Galactic_Grunt_f_OD.png",
  gentleman:
    "https://archives.bulbagarden.net/media/upload/c/c6/Gentleman_DPPt_OD.png",
  guitarist:
    "https://archives.bulbagarden.net/media/upload/6/65/Guitarist_IV_OD.png",
  hiker: "https://archives.bulbagarden.net/media/upload/a/ae/Hiker_IV_OD.png",
  jogger: "https://archives.bulbagarden.net/media/upload/3/33/Jogger_OD.png",
  lady: "https://archives.bulbagarden.net/media/upload/e/e9/Lady_IV_OD.png",
  lass: "https://archives.bulbagarden.net/media/upload/7/75/Lass_IV_OD.png",
  maid: "https://archives.bulbagarden.net/media/upload/4/46/Maid_IV_OD.png",
  ninjaboy:
    "https://archives.bulbagarden.net/media/upload/c/c4/Ninja_Boy_OD.png",
  parasollady:
    "https://archives.bulbagarden.net/media/upload/3/33/Parasol_Lady_IV_OD.png",
  pi: "https://archives.bulbagarden.net/media/upload/8/82/Looker_IV_OD.png",
  picnicker:
    "https://archives.bulbagarden.net/media/upload/6/64/Picnicker_OD.png",
  pokefan:
    "https://archives.bulbagarden.net/media/upload/0/01/Pok%C3%A9fan_m_IV_OD.png",
  pokefanf:
    "https://archives.bulbagarden.net/media/upload/7/72/Pok%C3%A9fan_f_IV_OD.png",
  pokekid:
    "https://archives.bulbagarden.net/media/upload/a/a1/Twin_IV_OD.png",
  pokemonbreeder:
    "https://archives.bulbagarden.net/media/upload/3/38/Pok%C3%A9mon_Breeder_m_IV_OD.png",
  pokemonbreederf:
    "https://archives.bulbagarden.net/media/upload/e/e3/Pokemon_Breeder_f_OD.png",
  pokemonranger:
    "https://archives.bulbagarden.net/media/upload/9/96/Pokemon_Ranger_m_OD.png",
  pokemonrangerf:
    "https://archives.bulbagarden.net/media/upload/d/d6/Pokemon_Ranger_f_OD.png",
  policeman:
    "https://archives.bulbagarden.net/media/upload/8/8b/Policeman_IV_OD.png",
  psychic:
    "https://archives.bulbagarden.net/media/upload/7/7b/Psychic_m_OD.png",
  psychicf:
    "https://archives.bulbagarden.net/media/upload/0/0e/Psychic_f_OD.png",
  rancher: "https://archives.bulbagarden.net/media/upload/d/db/Rancher_OD.png",
  reporter:
    "https://archives.bulbagarden.net/media/upload/3/36/Reporter_OD.png",
  richboy:
    "https://archives.bulbagarden.net/media/upload/3/31/Rich_Boy_IV_OD.png",
  roughneck:
    "https://archives.bulbagarden.net/media/upload/7/73/Roughneck_IV_OD.png",
  ruinmaniac:
    "https://archives.bulbagarden.net/media/upload/e/e6/Ruin_Maniac_OD.png",
  sailor: "https://archives.bulbagarden.net/media/upload/9/96/Sailor_OD.png",
  schoolkid:
    "https://archives.bulbagarden.net/media/upload/a/a9/School_Kid_m_IV_OD.png",
  schoolkidf:
    "https://archives.bulbagarden.net/media/upload/0/0a/School_Kid_f_IV_OD.png",
  scientist:
    "https://archives.bulbagarden.net/media/upload/3/34/Scientist_IV_OD.png",
  scientistf:
    "https://archives.bulbagarden.net/media/upload/d/df/Scientist_f_IV_OD.png",
  skier: "https://archives.bulbagarden.net/media/upload/9/92/Skier_m_OD.png",
  skierf: "https://archives.bulbagarden.net/media/upload/7/72/Skier_f_OD.png",
  socialite:
    "https://archives.bulbagarden.net/media/upload/5/5e/Socialite_IV_OD.png",
  swimmer:
    "https://archives.bulbagarden.net/media/upload/2/2c/Swimmer_m_IV_OD.png",
  swimmerf:
    "https://archives.bulbagarden.net/media/upload/9/97/Swimmer_f_IV_OD.png",
  tuber: "https://archives.bulbagarden.net/media/upload/2/2e/Tuber_m_OD.png",
  tuberf: "https://archives.bulbagarden.net/media/upload/5/52/Tuber_f_OD.png",
  twins: "https://archives.bulbagarden.net/media/upload/a/a1/Twin_IV_OD.png",
  veteran:
    "https://archives.bulbagarden.net/media/upload/c/c4/Veteran_DPPt_OD.png",
  waiter: "https://archives.bulbagarden.net/media/upload/2/21/Waiter_IV_OD.png",
  waitress:
    "https://archives.bulbagarden.net/media/upload/2/25/Waitress_IV_OD.png",
  worker: "https://archives.bulbagarden.net/media/upload/8/87/Worker_IV_OD.png",
  youngcouple:
    "https://archives.bulbagarden.net/media/upload/7/75/Lass_IV_OD.png",
  youngster:
    "https://archives.bulbagarden.net/media/upload/2/23/Youngster_DPPt_OD.png",
  bellepa: "https://archives.bulbagarden.net/media/upload/3/35/Cowgirl_OD.png",
};

const FEMALE_DUAL_CLASS_TRAINER_NAMES = new Set([
  "abigail",
  "alicia",
  "allison",
  "alyssa",
  "amber",
  "andrea",
  "ashlee",
  "aubree",
  "brandi",
  "brenda",
  "brenna",
  "brittney",
  "caitlyn",
  "cassandra",
  "catherine",
  "chelsea",
  "chelsey",
  "christine",
  "claire",
  "clarice",
  "crystal",
  "daisy",
  "dana",
  "deanna",
  "desiree",
  "destiny",
  "erica",
  "felicia",
  "gabriella",
  "haley",
  "holly",
  "jasmin",
  "jennifer",
  "jessica",
  "joanna",
  "kaitlyn",
  "kassandra",
  "katelyn",
  "kayla",
  "kaylee",
  "kendra",
  "krista",
  "laura",
  "lexie",
  "lindsey",
  "lydia",
  "mackenzie",
  "madison",
  "mallory",
  "maria",
  "mariah",
  "mariel",
  "mary",
  "maya",
  "meagan",
  "megan",
  "meredith",
  "mikayla",
  "miranda",
  "moira",
  "monique",
  "natasha",
  "nicole",
  "olivia",
  "paige",
  "rachael",
  "rachel",
  "rebekah",
  "sandra",
  "savannah",
  "shannon",
  "sophia",
  "sydney",
  "tiera",
  "valencia",
  "vanessa",
]);

/**
 * Per-boss horizontal object-position overrides for Gen 4 VS banners whose faces
 * sit toward the left/center of the wide sprite rather than the right edge.
 */
const BOSS_VS_OBJECT_POSITIONS: Record<string, string> = {
  byron: "28% top",
  candice: "25% top",
  aaron: "32% top",
  flint: "18% top",
};

export function getBossVsSpriteObjectPosition(trainerName: string): string {
  const slug = normalizeTrainerSpriteSlug(trainerName);
  return BOSS_VS_OBJECT_POSITIONS[slug] ?? "right top";
}

function toAlnumSlug(raw: string): string {
  return normalizeAlnum(raw.replace(/\s*\([^)]*\)\s*/g, " "));
}

function normalizeTrainerSpriteSlug(rawName: string): string {
  const cleaned = toAlnumSlug(rawName);
  return TRAINER_SPRITE_ALIASES[cleaned] ?? cleaned;
}

function isFeaturedTrainer(
  trainer: Pick<TrainerEntry, "trainer_class" | "is_boss" | "badge_number">,
): boolean {
  return (
    trainer.is_boss ||
    trainer.badge_number !== null ||
    TRAINER_SPRITE_CLASSES.has(trainer.trainer_class)
  );
}

function resolveClassSpriteUrls(
  meta: Pick<GameMeta, "generation">,
  classSlug: string,
): PokemonSpriteUrls {
  const genOnly = SHOWDOWN_GEN_ONLY_SLUGS[classSlug];
  if (genOnly) {
    const primarySlug = genOnly.byGen?.[meta.generation] ?? genOnly.default;
    return {
      primary: `${SHOWDOWN_TRAINER_BASE}/${primarySlug}.png`,
      fallback: `${SHOWDOWN_TRAINER_BASE}/${genOnly.default}.png`,
    };
  }

  const fallback = `${SHOWDOWN_TRAINER_BASE}/${classSlug}.png`;
  let primary = fallback;
  if (meta.generation === 4) {
    if (GEN4DP_CLASS_SLUGS.has(classSlug)) {
      primary = `${SHOWDOWN_TRAINER_BASE}/${classSlug}-gen4dp.png`;
    } else {
      primary = `${SHOWDOWN_TRAINER_BASE}/${classSlug}-gen4.png`;
    }
  }
  return { primary, fallback };
}

/**
 * Resolve VS battle-intro mugshot URLs (Bulbagarden Archives) for Gym Leaders,
 * Elite Four, and Champions, falling back to Showdown trainer sprites.
 */
export function getBossVsSpriteUrls(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
  trainer: Pick<
    TrainerEntry,
    "name" | "trainer_class" | "is_boss" | "badge_number" | "boss_category"
  >,
): PokemonSpriteUrls | null {
  if (!isFeaturedTrainer(trainer) && !trainer.boss_category) {
    return null;
  }
  const showdown = getTrainerSpriteUrls(meta, trainer);
  if (!showdown) {
    return null;
  }
  const slug = normalizeTrainerSpriteSlug(trainer.name);
  const vsUrl = BULBAGARDEN_VS_SPRITES[slug];
  if (vsUrl) {
    return { primary: vsUrl, fallback: showdown.primary };
  }
  return showdown;
}

const DUAL_TRAINER_SPRITE_PAIRS: Record<string, readonly [string, string]> = {
  maybrendan: ["may", "brendan"],
  calemserena: ["calem", "serena"],
};

function resolveNamedTrainerSpriteUrls(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
  slug: string,
): PokemonSpriteUrls {
  const pokemonBossId = POKEMON_BOSS_SPRITE_IDS[slug];
  if (pokemonBossId !== undefined) {
    const url = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${pokemonBossId}.png`;
    return { primary: url, fallback: url };
  }

  const genOnly = SHOWDOWN_GEN_ONLY_SLUGS[slug];
  if (genOnly) {
    const primarySlug = genOnly.byGen?.[meta.generation] ?? genOnly.default;
    return {
      primary: `${SHOWDOWN_TRAINER_BASE}/${primarySlug}.png`,
      fallback: `${SHOWDOWN_TRAINER_BASE}/${genOnly.default}.png`,
    };
  }

  const fallback = `${SHOWDOWN_TRAINER_BASE}/${slug}.png`;
  if (meta.generation === 3 && (slug === "may" || slug === "brendan")) {
    const variant = meta.id === "emerald" ? `${slug}-e` : `${slug}-gen3rs`;
    return {
      primary: `${SHOWDOWN_TRAINER_BASE}/${variant}.png`,
      fallback,
    };
  }
  const primary =
    meta.generation === 4 && GEN4_VARIANT_SLUGS.has(slug)
      ? `${SHOWDOWN_TRAINER_BASE}/${slug}-gen4.png`
      : fallback;

  return { primary, fallback };
}

/**
 * Resolve a pair of Showdown trainer sprite URLs for gender-dependent rival
 * encounters (e.g. `May / Brendan`, `Calem / Serena`). Returns `null` for
 * single-character trainers.
 */
export function getDualTrainerSpriteUrls(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
  trainer: Pick<TrainerEntry, "name">,
): readonly [PokemonSpriteUrls, PokemonSpriteUrls] | null {
  const rawSlug = toAlnumSlug(trainer.name.replace(/\([^)]*\)/g, "").trim());
  const pair = DUAL_TRAINER_SPRITE_PAIRS[rawSlug];
  if (!pair) {
    return null;
  }
  return [
    resolveNamedTrainerSpriteUrls(meta, pair[0]),
    resolveNamedTrainerSpriteUrls(meta, pair[1]),
  ];
}

function isGen4JohtoGame(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
): boolean {
  return (
    meta.generation === 4 &&
    (meta.region === "johto" ||
      meta.id === "heartgold" ||
      meta.id === "soulsilver")
  );
}

/**
 * Resolve Pokémon Showdown trainer portrait URLs for featured bosses as well
 * as generic/route trainers and companions.
 */
export function getTrainerSpriteUrls(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">,
): PokemonSpriteUrls | null {
  if (isFeaturedTrainer(trainer)) {
    const slug = normalizeTrainerSpriteSlug(trainer.name);
    if (!slug) {
      return null;
    }

    return resolveNamedTrainerSpriteUrls(meta, slug);
  }

  const trimmedClass = trainer.trainer_class.trim();
  if (!trimmedClass) {
    const nameSlug = normalizeTrainerSpriteSlug(trainer.name);
    for (const entry of EMPTY_CLASS_OVERWORLD_PREFIXES) {
      if (nameSlug.startsWith(entry.prefix)) {
        if (entry.isNamed) {
          return resolveNamedTrainerSpriteUrls(meta, entry.key);
        }
        return resolveClassSpriteUrls(meta, entry.key);
      }
    }
    return null;
  }

  if (trimmedClass === "Rival" && isGen4JohtoGame(meta)) {
    const url = `${SHOWDOWN_TRAINER_BASE}/silver.png`;
    return { primary: url, fallback: url };
  }

  if (
    trimmedClass === "Rival" &&
    meta.generation === 4 &&
    meta.region === "sinnoh" &&
    /^rival\b/i.test(trainer.name.trim())
  ) {
    const url = `${SHOWDOWN_TRAINER_BASE}/barry.png`;
    return { primary: url, fallback: url };
  }

  const rawClassSlug = toAlnumSlug(trimmedClass);
  if (!rawClassSlug) {
    return null;
  }

  if (NAME_RESOLVED_TRAINER_CLASSES.has(rawClassSlug)) {
    const nameSlug = normalizeTrainerSpriteSlug(trainer.name);
    if (!nameSlug) {
      return null;
    }
    return resolveNamedTrainerSpriteUrls(meta, nameSlug);
  }

  const baseClassSlug = TRAINER_CLASS_SPRITE_ALIASES[rawClassSlug] ?? rawClassSlug;
  const firstWordSlug = toAlnumSlug(trainer.name.split(/\s+/)[0] ?? "");
  const femaleClassSlug = `${baseClassSlug}f`;
  const classSlug =
    FEMALE_DUAL_CLASS_TRAINER_NAMES.has(firstWordSlug) &&
    SHOWDOWN_GEN_ONLY_SLUGS[femaleClassSlug]
      ? femaleClassSlug
      : baseClassSlug;
  return resolveClassSpriteUrls(meta, classSlug);
}

const EMPTY_CLASS_OVERWORLD_PREFIXES: ReadonlyArray<{
  prefix: string;
  key: string;
  isNamed?: boolean;
}> = [
  { prefix: "bellepa", key: "bellepa" },
  { prefix: "doubleteam", key: "doubleteam" },
  { prefix: "cameraman", key: "cameraman" },
  { prefix: "reporter", key: "reporter" },
  { prefix: "cyclist", key: "cyclist" },
  { prefix: "pokekid", key: "pokekid" },
  { prefix: "pokefan", key: "pokefan" },
  { prefix: "grunt", key: "galacticgrunt" },
  { prefix: "cyrus", key: "cyrus", isNamed: true },
  { prefix: "commandersmars", key: "mars", isNamed: true },
  { prefix: "mars", key: "mars", isNamed: true },
  { prefix: "jupiter", key: "jupiter", isNamed: true },
  { prefix: "saturn", key: "saturn", isNamed: true },
  { prefix: "volkner", key: "volkner", isNamed: true },
];

/**
 * Resolve Gen 4 overworld sprite URLs (Bulbagarden Archives) for inline
 * display next to trainer names on Location tabs, falling back to Showdown
 * trainer sprites if an overworld sprite is unavailable.
 */
export function getTrainerOverworldSpriteUrls(
  meta: Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>,
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">,
): PokemonSpriteUrls | null {
  const fallback = getTrainerSpriteUrls(meta, trainer)?.primary ?? null;
  const wrap = (primary: string): PokemonSpriteUrls => ({
    primary,
    fallback: fallback ?? primary,
  });

  if (isFeaturedTrainer(trainer)) {
    const slug = normalizeTrainerSpriteSlug(trainer.name);
    const namedUrl = BULBAGARDEN_NAMED_OVERWORLD_SPRITES[slug];
    if (namedUrl) {
      return wrap(namedUrl);
    }
    return fallback ? { primary: fallback, fallback } : null;
  }

  const trimmedClass = trainer.trainer_class.trim();
  const firstWordSlug = toAlnumSlug(trainer.name.split(/\s+/)[0] ?? "");

  if (trimmedClass === "Rival" && meta.generation === 4) {
    if (isGen4JohtoGame(meta)) {
      return fallback ? { primary: fallback, fallback } : null;
    }
    if (meta.region === "sinnoh") {
      return wrap(BULBAGARDEN_NAMED_OVERWORLD_SPRITES.barry);
    }
  }

  if (!trimmedClass) {
    const nameSlug = toAlnumSlug(trainer.name);
    for (const entry of EMPTY_CLASS_OVERWORLD_PREFIXES) {
      if (nameSlug.startsWith(entry.prefix)) {
        if (entry.isNamed) {
          const namedUrl = BULBAGARDEN_NAMED_OVERWORLD_SPRITES[entry.key];
          if (namedUrl) {
            return wrap(namedUrl);
          }
        } else {
          const remainderSlug = nameSlug.slice(entry.prefix.length);
          const femaleKey = `${entry.key}f`;
          if (
            FEMALE_DUAL_CLASS_TRAINER_NAMES.has(remainderSlug) &&
            BULBAGARDEN_CLASS_OVERWORLD_SPRITES[femaleKey]
          ) {
            return wrap(BULBAGARDEN_CLASS_OVERWORLD_SPRITES[femaleKey]);
          }
          const classUrl = BULBAGARDEN_CLASS_OVERWORLD_SPRITES[entry.key];
          if (classUrl) {
            return wrap(classUrl);
          }
        }
      }
    }
    return fallback ? { primary: fallback, fallback } : null;
  }

  const rawClassSlug = toAlnumSlug(trimmedClass);
  if (NAME_RESOLVED_TRAINER_CLASSES.has(rawClassSlug)) {
    const nameSlug = normalizeTrainerSpriteSlug(trainer.name);
    const namedUrl = BULBAGARDEN_NAMED_OVERWORLD_SPRITES[nameSlug];
    if (namedUrl) {
      return wrap(namedUrl);
    }
  }

  const femaleKey = `${rawClassSlug}f`;
  if (
    FEMALE_DUAL_CLASS_TRAINER_NAMES.has(firstWordSlug) &&
    BULBAGARDEN_CLASS_OVERWORLD_SPRITES[femaleKey]
  ) {
    return wrap(BULBAGARDEN_CLASS_OVERWORLD_SPRITES[femaleKey]);
  }

  const classUrl = BULBAGARDEN_CLASS_OVERWORLD_SPRITES[rawClassSlug];
  if (classUrl) {
    return wrap(classUrl);
  }

  return fallback ? { primary: fallback, fallback } : null;
}

function applyTemplate(
  template: string,
  pokemon: Pick<PokemonEntry, "id" | "species_slug">,
): string {
  return template
    .replaceAll("{id}", String(pokemon.id))
    .replaceAll("{slug}", pokemon.species_slug);
}

/**
 * Resolve generation-matched primary and fallback sprite URLs for a Pokémon form.
 */
export function getPokemonSpriteUrls(
  meta: GameMeta,
  pokemon: Pick<PokemonEntry, "id" | "species_slug">,
): PokemonSpriteUrls {
  return {
    primary: applyTemplate(meta.sprite_url_template, pokemon),
    fallback: applyTemplate(meta.sprite_fallback_url_template, pokemon),
  };
}

/**
 * Resolve small PC box / party menu icon URLs using PokéSprite (Gen 8 regular),
 * preferring form-specific `slug` over `species_slug`, with PokeAPI sprites as fallback
 * so Gen 8–9 Pokémon and alternate forms resolve cleanly.
 */
export function getPokemonBoxIconUrls(
  pokemon: Pick<PokemonEntry, "id"> & { slug?: string; species_slug?: string },
): PokemonSpriteUrls {
  const pokeApiSprite = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${pokemon.id}.png`;
  const gen7Icon = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-vii/icons/${pokemon.id}.png`;
  const formSlug = pokemon.slug?.trim().toLowerCase();
  const speciesSlug = pokemon.species_slug?.trim().toLowerCase();
  const slug = formSlug || speciesSlug;
  if (slug) {
    return {
      primary: `https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen8/regular/${slug}.png`,
      fallback: pokeApiSprite,
    };
  }
  return {
    primary: pokemon.id <= 807 ? gen7Icon : pokeApiSprite,
    fallback: pokeApiSprite,
  };
}

/**
 * Resolve PokeAPI item sprite URLs (24x24 pixel art) for an item slug such as
 * `"metal-coat"`, `"water-stone"`, `"kings-rock"`, or `"up-grade"`.
 */
export function getItemSpriteUrls(itemSlug: string): PokemonSpriteUrls {
  const normalized = itemSlug.trim().toLowerCase();
  return {
    primary: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/${normalized}.png`,
    fallback: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/dream-world/${normalized}.png`,
  };
}

/**
 * Core series game logos from Bulbagarden Archives (`Category:Core_series_logos`).
 */
const BULBAGARDEN_GAME_LOGOS: Record<string, string> = {
  red: "https://archives.bulbagarden.net/media/upload/8/80/Red_EN_boxart.png",
  blue: "https://archives.bulbagarden.net/media/upload/5/5a/Blue_EN_boxart.png",
  yellow: "https://archives.bulbagarden.net/media/upload/b/bc/Pokemon_Yellow_Logo_EN.png",
  gold: "https://archives.bulbagarden.net/media/upload/c/c7/Gold_EN_boxart.png",
  silver: "https://archives.bulbagarden.net/media/upload/f/f5/Silver_EN_boxart.png",
  crystal: "https://archives.bulbagarden.net/media/upload/6/60/Crystal_EN_boxart.png",
  ruby: "https://archives.bulbagarden.net/media/upload/2/21/Pokemon_Ruby_Logo_EN.png",
  sapphire: "https://archives.bulbagarden.net/media/upload/8/8b/Pokemon_Sapphire_Logo_EN.png",
  emerald: "https://archives.bulbagarden.net/media/upload/8/83/Pokemon_Emerald_Logo_EN.png",
  firered: "https://archives.bulbagarden.net/media/upload/3/39/Pokemon_FireRed_Logo_EN.png",
  leafgreen: "https://archives.bulbagarden.net/media/upload/e/e0/Pokemon_LeafGreen_Logo_EN.png",
  diamond: "https://archives.bulbagarden.net/media/upload/6/67/Diamond_logo.png",
  pearl: "https://archives.bulbagarden.net/media/upload/3/35/Pearl_logo.png",
  platinum: "https://archives.bulbagarden.net/media/upload/2/2c/Platinum_Logo.png",
  heartgold: "https://archives.bulbagarden.net/media/upload/e/ea/HeartGoldEnglish.png",
  soulsilver: "https://archives.bulbagarden.net/media/upload/5/52/SoulSilverEnglish.png",
  black: "https://archives.bulbagarden.net/media/upload/a/ae/Pok%C3%A9mon_Black_EN_logo.png",
  white: "https://archives.bulbagarden.net/media/upload/3/3e/Pok%C3%A9mon_White_EN_logo.png",
  "black-2": "https://archives.bulbagarden.net/media/upload/5/50/Pok%C3%A9mon_Black_2_logo_EN.png",
  "white-2": "https://archives.bulbagarden.net/media/upload/5/57/Pok%C3%A9mon_White_2_logo_EN.png",
  x: "https://archives.bulbagarden.net/media/upload/9/9c/Pok%C3%A9mon_X_logo.png",
  y: "https://archives.bulbagarden.net/media/upload/8/8f/Pok%C3%A9mon_Y_logo.png",
  "omega-ruby": "https://archives.bulbagarden.net/media/upload/9/98/Pok%C3%A9mon_Omega_Ruby_EN_logo.png",
  "alpha-sapphire": "https://archives.bulbagarden.net/media/upload/0/07/Pok%C3%A9mon_Alpha_Sapphire_EN_logo.png",
  sun: "https://archives.bulbagarden.net/media/upload/5/58/Pok%C3%A9mon_Sun_logo.png",
  moon: "https://archives.bulbagarden.net/media/upload/c/cc/Pok%C3%A9mon_Moon_logo.png",
  "ultra-sun": "https://archives.bulbagarden.net/media/upload/6/62/Pok%C3%A9mon_Ultra_Sun_logo.png",
  "ultra-moon": "https://archives.bulbagarden.net/media/upload/c/c1/Pok%C3%A9mon_Ultra_Moon_logo.png",
  sword: "https://archives.bulbagarden.net/media/upload/b/bb/Pok%C3%A9mon_Sword_logo.png",
  shield: "https://archives.bulbagarden.net/media/upload/2/2d/Pok%C3%A9mon_Shield_logo.png",
  "brilliant-diamond": "https://archives.bulbagarden.net/media/upload/b/b5/Pok%C3%A9mon_Brilliant_Diamond_logo.png",
  "shining-pearl": "https://archives.bulbagarden.net/media/upload/b/b8/Pok%C3%A9mon_Shining_Pearl_logo.png",
  scarlet: "https://archives.bulbagarden.net/media/upload/6/6d/Pok%C3%A9mon_Scarlet_logo.png",
  violet: "https://archives.bulbagarden.net/media/upload/7/7f/Pok%C3%A9mon_Violet_logo.png",
};

/**
 * Resolve the official game logo URL (Bulbagarden Archives) for a game ID,
 * falling back to its base game ID if it is a ROM hack/override.
 */
export function getGameLogoUrl(
  gameId: string,
  extendsId?: string | null,
): string | null {
  return (
    BULBAGARDEN_GAME_LOGOS[gameId] ??
    (extendsId ? BULBAGARDEN_GAME_LOGOS[extendsId] ?? null : null)
  );
}
