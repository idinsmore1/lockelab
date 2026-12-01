import type { GameMeta, PokemonEntry, TrainerEntry } from "../types/bundle";

export interface PokemonSpriteUrls {
  primary: string;
  fallback: string;
}

const SHOWDOWN_TRAINER_BASE =
  "https://play.pokemonshowdown.com/sprites/trainers";

const TRAINER_SPRITE_CLASSES = new Set([
  "Leader",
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
};

const GEN4_VARIANT_SLUGS = new Set(["cynthia", "lance", "clair", "blue", "red"]);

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

function normalizeTrainerSpriteSlug(rawName: string): string {
  const cleaned = rawName
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  return TRAINER_SPRITE_ALIASES[cleaned] ?? cleaned;
}

/**
 * Resolve VS battle-intro mugshot URLs (Bulbagarden Archives) for Gym Leaders,
 * Elite Four, and Champions, falling back to Showdown trainer sprites.
 */
export function getBossVsSpriteUrls(
  meta: Pick<GameMeta, "generation">,
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">,
): PokemonSpriteUrls | null {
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

/**
 * Resolve Pokémon Showdown trainer portrait URLs for Gym Leaders, Elite Four,
 * Champions, and major bosses. Returns null for generic route trainers.
 */
export function getTrainerSpriteUrls(
  meta: Pick<GameMeta, "generation">,
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">,
): PokemonSpriteUrls | null {
  const isFeatured =
    trainer.is_boss ||
    trainer.badge_number !== null ||
    TRAINER_SPRITE_CLASSES.has(trainer.trainer_class);

  if (!isFeatured) {
    return null;
  }

  const slug = normalizeTrainerSpriteSlug(trainer.name);
  if (!slug) {
    return null;
  }

  const fallback = `${SHOWDOWN_TRAINER_BASE}/${slug}.png`;
  const primary =
    meta.generation === 4 && GEN4_VARIANT_SLUGS.has(slug)
      ? `${SHOWDOWN_TRAINER_BASE}/${slug}-gen4.png`
      : fallback;

  return { primary, fallback };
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
 * Resolve small PC box / party menu icon URLs (Gen 7 primary, Gen 8 fallback).
 */
export function getPokemonBoxIconUrls(
  pokemon: Pick<PokemonEntry, "id">,
): PokemonSpriteUrls {
  return {
    primary: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-vii/icons/${pokemon.id}.png`,
    fallback: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-viii/icons/${pokemon.id}.png`,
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
