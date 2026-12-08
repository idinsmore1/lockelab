import { useEffect, useState, type ReactElement } from "react";
import { getPokemonBoxIconUrls, getPokemonSpriteUrls, type PokemonSpriteUrls } from "../data/sprites";
import type { GameMeta, PokemonEntry } from "../types/bundle";

type SpriteStage = "primary" | "fallback" | "error";

function useSpriteStage(urls: PokemonSpriteUrls, resetKey: string): [SpriteStage, () => void] {
  const [stage, setStage] = useState<SpriteStage>("primary");
  useEffect(() => { setStage("primary"); }, [resetKey]);
  const onError = (): void => {
    setStage((prev) => (prev === "primary" && urls.fallback && urls.fallback !== urls.primary ? "fallback" : "error"));
  };
  return [stage, onError];
}

function getMonogram(displayName: string): string {
  const parts = displayName.trim().split(/[\s-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export interface PokemonSpriteProps {
  meta: GameMeta;
  pokemon: Pick<PokemonEntry, "id" | "species_slug" | "display_name">;
  size?: number;
  className?: string;
}

export function PokemonSprite({ meta, pokemon, size = 48, className = "" }: PokemonSpriteProps): ReactElement {
  const urls = getPokemonSpriteUrls(meta, pokemon);
  const [stage, onError] = useSpriteStage(urls, `${pokemon.id}:${meta.id}`);

  if (stage === "error") {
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

  return (
    <img
      src={stage === "primary" ? urls.primary : urls.fallback}
      alt={pokemon.display_name}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      draggable={false}
      onError={onError}
      loading="lazy"
      className={`sprite-pixelated shrink-0 object-contain select-none ${className}`}
    />
  );
}

export interface PokemonBoxIconProps {
  pokemon: Pick<PokemonEntry, "id" | "display_name"> & { species_slug?: string };
  className?: string;
  fallback?: ReactElement | null;
}

export function PokemonBoxIcon({ pokemon, className = "", fallback = null }: PokemonBoxIconProps): ReactElement | null {
  const urls = getPokemonBoxIconUrls(pokemon);
  const [stage, onError] = useSpriteStage(urls, `${pokemon.id}:${pokemon.species_slug ?? ""}`);
  if (stage === "error") return fallback;

  return (
    <img
      src={stage === "primary" ? urls.primary : urls.fallback}
      alt={pokemon.display_name}
      title={pokemon.display_name}
      width={48}
      height={40}
      draggable={false}
      onError={onError}
      loading="lazy"
      className={`sprite-pixelated h-10 w-12 shrink-0 -my-2 -translate-y-1.5 object-contain object-bottom select-none ${className}`}
    />
  );
}
