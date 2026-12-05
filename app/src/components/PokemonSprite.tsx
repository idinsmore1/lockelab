import { useEffect, useState, type ReactElement } from "react";
import { getPokemonBoxIconUrls, getPokemonSpriteUrls } from "../data/sprites";
import type { GameMeta, PokemonEntry } from "../types/bundle";

type SpriteStage = "primary" | "fallback" | "error";

export interface PokemonSpriteProps {
  meta: GameMeta;
  pokemon: Pick<PokemonEntry, "id" | "species_slug" | "display_name">;
  size?: number;
  className?: string;
}

function getMonogram(displayName: string): string {
  const parts = displayName.trim().split(/[\s-]+/).filter(Boolean);
  if (parts.length === 0) {
    return "?";
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Renders a generation-matched Pokémon sprite with automatic fallback and monogram placeholder.
 */
export function PokemonSprite({
  meta,
  pokemon,
  size = 48,
  className = "",
}: PokemonSpriteProps): ReactElement {
  const [srcStage, setSrcStage] = useState<SpriteStage>("primary");

  useEffect(() => {
    setSrcStage("primary");
  }, [pokemon.id, meta.id]);

  const urls = getPokemonSpriteUrls(meta, pokemon);

  const handleError = (): void => {
    if (srcStage === "primary" && urls.fallback && urls.fallback !== urls.primary) {
      setSrcStage("fallback");
      return;
    }
    setSrcStage("error");
  };

  if (srcStage === "error") {
    const fontSize = Math.max(10, Math.round(size * 0.3));
    return (
      <div
        role="img"
        aria-label={pokemon.display_name}
        style={{ width: size, height: size, fontSize }}
        className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 font-semibold text-slate-500 select-none ${className}`}
      >
        {getMonogram(pokemon.display_name)}
      </div>
    );
  }

  const src = srcStage === "primary" ? urls.primary : urls.fallback;

  return (
    <img
      src={src}
      alt={pokemon.display_name}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      draggable={false}
      onError={handleError}
      loading="lazy"
      className={`sprite-pixelated shrink-0 object-contain select-none ${className}`}
    />
  );
}

export interface PokemonBoxIconProps {
  pokemon: Pick<PokemonEntry, "id" | "display_name"> & {
    species_slug?: string;
  };
  className?: string;
  /** Optional fallback content rendered if neither PC box icon URL loads. */
  fallback?: ReactElement | null;
}

/**
 * Renders the small PC box / party menu sprite icon, falling back cleanly if unavailable.
 */
export function PokemonBoxIcon({
  pokemon,
  className = "",
  fallback = null,
}: PokemonBoxIconProps): ReactElement | null {
  const [srcStage, setSrcStage] = useState<SpriteStage>("primary");

  useEffect(() => {
    setSrcStage("primary");
  }, [pokemon.id, pokemon.species_slug]);

  const urls = getPokemonBoxIconUrls(pokemon);

  const handleError = (): void => {
    if (srcStage === "primary" && urls.fallback && urls.fallback !== urls.primary) {
      setSrcStage("fallback");
      return;
    }
    setSrcStage("error");
  };

  if (srcStage === "error") {
    return fallback;
  }

  const src = srcStage === "primary" ? urls.primary : urls.fallback;

  return (
    <img
      src={src}
      alt={pokemon.display_name}
      title={pokemon.display_name}
      width={48}
      height={40}
      draggable={false}
      onError={handleError}
      loading="lazy"
      className={`sprite-pixelated h-10 w-12 shrink-0 -my-2 -translate-y-1.5 object-contain object-bottom select-none ${className}`}
    />
  );
}
