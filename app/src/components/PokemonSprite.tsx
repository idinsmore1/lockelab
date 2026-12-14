import { useEffect, useState, type ReactElement, type SyntheticEvent } from "react";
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

export interface TrimmedSpriteResult {
  src: string;
  width: number;
  height: number;
}

const trimmedBoxIconCache = new Map<string, string>();
const trimmedBattleSpriteCache = new Map<string, TrimmedSpriteResult>();

export function trimAndCenterSquareSprite(img: HTMLImageElement, minRatio = 0.62): TrimmedSpriteResult | null {
  try {
    const bounds = findOpaqueBounds(img);
    if (!bounds) return null;
    const minSquare = Math.round(Math.max(bounds.w, bounds.h) * minRatio);
    const targetDim = Math.max(minSquare, bounds.cropW, bounds.cropH);
    const src = drawCenteredCrop(img, bounds, targetDim, targetDim);
    return src ? { src, width: targetDim, height: targetDim } : null;
  } catch {
    return null;
  }
}

function findOpaqueBounds(
  img: HTMLImageElement,
): { minX: number; minY: number; cropW: number; cropH: number; w: number; h: number } | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w <= 0 || h <= 0 || typeof document === "undefined") return null;

  const readCanvas = document.createElement("canvas");
  readCanvas.width = w;
  readCanvas.height = h;
  const readCtx = readCanvas.getContext("2d", { willReadFrequently: true });
  if (!readCtx) return null;

  readCtx.drawImage(img, 0, 0);
  const { data } = readCtx.getImageData(0, 0, w, h);

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, cropW: maxX - minX + 1, cropH: maxY - minY + 1, w, h };
}

function drawCenteredCrop(
  img: HTMLImageElement,
  bounds: { minX: number; minY: number; cropW: number; cropH: number },
  targetW: number,
  targetH: number,
): string | null {
  const outCanvas = document.createElement("canvas");
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  const offsetX = Math.floor((targetW - bounds.cropW) / 2);
  const offsetY = Math.floor((targetH - bounds.cropH) / 2);
  outCtx.imageSmoothingEnabled = false;
  outCtx.drawImage(img, bounds.minX, bounds.minY, bounds.cropW, bounds.cropH, offsetX, offsetY, bounds.cropW, bounds.cropH);
  return outCanvas.toDataURL("image/png");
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
  const rawUrl = stage === "primary" ? urls.primary : urls.fallback;
  const [trimmed, setTrimmed] = useState<TrimmedSpriteResult | null>(() => trimmedBattleSpriteCache.get(rawUrl) ?? null);

  useEffect(() => {
    setTrimmed(trimmedBattleSpriteCache.get(rawUrl) ?? null);
  }, [rawUrl]);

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

  const displaySrc = trimmed?.src ?? rawUrl;

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>): void => {
    if (trimmedBattleSpriteCache.has(rawUrl)) {
      const cached = trimmedBattleSpriteCache.get(rawUrl)!;
      if (trimmed?.src !== cached.src) setTrimmed(cached);
      return;
    }
    const img = e.currentTarget;
    const result = trimAndCenterSquareSprite(img) ?? {
      src: rawUrl,
      width: img.naturalWidth || size,
      height: img.naturalHeight || size,
    };
    trimmedBattleSpriteCache.set(rawUrl, result);
    setTrimmed(result);
  };

  return (
    <img
      src={displaySrc}
      crossOrigin={displaySrc.startsWith("data:") ? undefined : "anonymous"}
      alt={pokemon.display_name}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      draggable={false}
      onLoad={handleLoad}
      onError={onError}
      loading="lazy"
      className={`sprite-pixelated shrink-0 object-contain select-none ${className}`}
    />
  );
}

/**
 * Trims uneven transparent padding from a box icon and re-centers the visible
 * sprite inside a compact canvas (at least ~65%×73% of the source dimensions,
 * i.e. 26×22 for PokéSprite's 40×30 gen7x icons). That keeps every Pokémon
 * centered while preserving relative size differences between small and large
 * species.
 */
function trimAndCenterBoxIcon(img: HTMLImageElement): string | null {
  try {
    const bounds = findOpaqueBounds(img);
    if (!bounds) return null;
    const targetW = Math.max(Math.round(bounds.w * 0.65), bounds.cropW);
    const targetH = Math.max(Math.round(bounds.h * 0.733), bounds.cropH);
    return drawCenteredCrop(img, bounds, targetW, targetH);
  } catch {
    return null;
  }
}

export interface PokemonBoxIconProps {
  pokemon: Pick<PokemonEntry, "id" | "display_name"> & { species_slug?: string };
  className?: string;
  fallback?: ReactElement | null;
  showTitle?: boolean;
}

export function PokemonBoxIcon({ pokemon, className = "", fallback = null, showTitle = true }: PokemonBoxIconProps): ReactElement | null {
  const urls = getPokemonBoxIconUrls(pokemon);
  const [stage, onError] = useSpriteStage(urls, `${pokemon.id}:${pokemon.species_slug ?? ""}`);
  const rawUrl = stage === "primary" ? urls.primary : urls.fallback;
  const [trimmedSrc, setTrimmedSrc] = useState<string | null>(() => trimmedBoxIconCache.get(rawUrl) ?? null);

  useEffect(() => {
    setTrimmedSrc(trimmedBoxIconCache.get(rawUrl) ?? null);
  }, [rawUrl]);

  if (stage === "error") return fallback;

  const hasCustomSize = /\b(?:h|w)-/.test(className);
  const sizeClass = hasCustomSize ? "" : "h-11 w-[52px] -my-1.5";
  const displaySrc = trimmedSrc ?? rawUrl;

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>): void => {
    if (trimmedBoxIconCache.has(rawUrl)) {
      const cached = trimmedBoxIconCache.get(rawUrl)!;
      if (trimmedSrc !== cached) setTrimmedSrc(cached);
      return;
    }
    const cropped = trimAndCenterBoxIcon(e.currentTarget) ?? rawUrl;
    trimmedBoxIconCache.set(rawUrl, cropped);
    setTrimmedSrc(cropped);
  };

  return (
    <img
      src={displaySrc}
      crossOrigin={displaySrc.startsWith("data:") ? undefined : "anonymous"}
      alt={pokemon.display_name}
      title={showTitle ? pokemon.display_name : undefined}
      width={52}
      height={44}
      draggable={false}
      onLoad={handleLoad}
      onError={onError}
      loading="lazy"
      className={`sprite-pixelated shrink-0 object-contain object-center select-none ${sizeClass} ${className}`}
    />
  );
}
