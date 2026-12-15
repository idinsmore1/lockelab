import { useEffect, useRef, useState, type ReactElement, type SyntheticEvent } from "react";
import { getPokemonBoxIconUrls, getPokemonSpriteUrls, type PokemonSpriteUrls } from "../data/sprites";
import type { GameMeta, PokemonEntry } from "../types/bundle";

type SpriteStage = "primary" | "fallback" | "error";

function useSpriteStage(urls: PokemonSpriteUrls, resetKey: string): [SpriteStage, () => void] {
  const [state, setState] = useState<{ key: string; stage: SpriteStage }>({
    key: resetKey,
    stage: "primary",
  });
  const stage: SpriteStage = state.key === resetKey ? state.stage : "primary";

  const onError = (): void => {
    setState((prev) => {
      const current = prev.key === resetKey ? prev.stage : "primary";
      const next: SpriteStage =
        current === "primary" && urls.fallback && urls.fallback !== urls.primary ? "fallback" : "error";
      return { key: resetKey, stage: next };
    });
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

let sharedReadCanvas: HTMLCanvasElement | null = null;
let sharedReadCtx: CanvasRenderingContext2D | null = null;
let sharedOutCanvas: HTMLCanvasElement | null = null;
let sharedOutCtx: CanvasRenderingContext2D | null = null;

function getSharedReadCanvas(w: number, h: number): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!sharedReadCanvas) {
    sharedReadCanvas = document.createElement("canvas");
    sharedReadCtx = sharedReadCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!sharedReadCtx) return null;
  if (sharedReadCanvas.width !== w) sharedReadCanvas.width = w;
  if (sharedReadCanvas.height !== h) sharedReadCanvas.height = h;
  sharedReadCtx.clearRect(0, 0, w, h);
  return sharedReadCtx;
}

function getSharedOutCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined") return null;
  if (!sharedOutCanvas) {
    sharedOutCanvas = document.createElement("canvas");
    sharedOutCtx = sharedOutCanvas.getContext("2d");
  }
  if (!sharedOutCtx) return null;
  if (sharedOutCanvas.width !== w) sharedOutCanvas.width = w;
  if (sharedOutCanvas.height !== h) sharedOutCanvas.height = h;
  sharedOutCtx.clearRect(0, 0, w, h);
  return { canvas: sharedOutCanvas, ctx: sharedOutCtx };
}

interface TrimJob {
  img: HTMLImageElement;
  compute: (img: HTMLImageElement) => unknown;
  callbacks: Set<(result: unknown) => void>;
}

const MAX_TRIMS_PER_FRAME = 4;
const inFlightTrims = new Map<string, TrimJob>();
const trimQueue: string[] = [];
let trimRafScheduled = false;

function scheduleTrimDrain(): void {
  if (trimRafScheduled || trimQueue.length === 0) return;
  trimRafScheduled = true;
  const run = (): void => {
    trimRafScheduled = false;
    let processed = 0;
    while (processed < MAX_TRIMS_PER_FRAME && trimQueue.length > 0) {
      const key = trimQueue.shift()!;
      const job = inFlightTrims.get(key);
      if (!job) continue;
      inFlightTrims.delete(key);
      if (job.callbacks.size === 0) continue;
      const result = job.compute(job.img);
      processed += 1;
      for (const cb of Array.from(job.callbacks)) {
        cb(result);
      }
    }
    if (trimQueue.length > 0) {
      scheduleTrimDrain();
    }
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(run);
  } else {
    setTimeout(run, 0);
  }
}

/**
 * Deduplicates in-flight sprite trim requests by `cacheKey` and budgets canvas
 * readback (`getImageData` + `toDataURL`) to at most 4 sprites per animation frame.
 */
export function enqueueSpriteTrim<T>(
  cacheKey: string,
  img: HTMLImageElement,
  compute: (img: HTMLImageElement) => T,
  onDone: (result: T) => void,
): () => void {
  const typedCb = onDone as (result: unknown) => void;
  const existing = inFlightTrims.get(cacheKey);
  if (existing) {
    existing.callbacks.add(typedCb);
    return () => {
      existing.callbacks.delete(typedCb);
    };
  }
  const job: TrimJob = {
    img,
    compute,
    callbacks: new Set([typedCb]),
  };
  inFlightTrims.set(cacheKey, job);
  trimQueue.push(cacheKey);
  scheduleTrimDrain();
  return () => {
    job.callbacks.delete(typedCb);
  };
}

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
  if (w <= 0 || h <= 0) return null;

  const readCtx = getSharedReadCanvas(w, h);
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
  const out = getSharedOutCanvas(targetW, targetH);
  if (!out) return null;

  const offsetX = Math.floor((targetW - bounds.cropW) / 2);
  const offsetY = Math.floor((targetH - bounds.cropH) / 2);
  out.ctx.imageSmoothingEnabled = false;
  out.ctx.drawImage(
    img,
    bounds.minX,
    bounds.minY,
    bounds.cropW,
    bounds.cropH,
    offsetX,
    offsetY,
    bounds.cropW,
    bounds.cropH,
  );
  return out.canvas.toDataURL("image/png");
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
  const [trimmedState, setTrimmedState] = useState<{ url: string; value: TrimmedSpriteResult } | null>(null);
  const cancelTrimRef = useRef<(() => void) | null>(null);

  useEffect(() => () => { cancelTrimRef.current?.(); }, []);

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

  const cached = trimmedBattleSpriteCache.get(rawUrl) ?? null;
  const trimmed = cached ?? (trimmedState?.url === rawUrl ? trimmedState.value : null);
  const displaySrc = trimmed?.src ?? rawUrl;

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>): void => {
    if (displaySrc.startsWith("data:")) return;
    const hit = trimmedBattleSpriteCache.get(rawUrl);
    if (hit) {
      if (trimmed?.src !== hit.src) setTrimmedState({ url: rawUrl, value: hit });
      return;
    }
    const img = e.currentTarget;
    cancelTrimRef.current?.();
    cancelTrimRef.current = enqueueSpriteTrim(
      `battle:${rawUrl}`,
      img,
      (el) => {
        const existing = trimmedBattleSpriteCache.get(rawUrl);
        if (existing) return existing;
        const result = trimAndCenterSquareSprite(el) ?? {
          src: rawUrl,
          width: el.naturalWidth || size,
          height: el.naturalHeight || size,
        };
        trimmedBattleSpriteCache.set(rawUrl, result);
        return result;
      },
      (result) => {
        setTrimmedState({ url: rawUrl, value: result });
      },
    );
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
      decoding="async"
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
  const [trimmedState, setTrimmedState] = useState<{ url: string; src: string } | null>(null);
  const cancelTrimRef = useRef<(() => void) | null>(null);

  useEffect(() => () => { cancelTrimRef.current?.(); }, []);

  if (stage === "error") return fallback;

  const hasCustomSize = /\b(?:h|w)-/.test(className);
  const sizeClass = hasCustomSize ? "" : "h-11 w-[52px] -my-1.5";
  const cached = trimmedBoxIconCache.get(rawUrl) ?? null;
  const trimmedSrc = cached ?? (trimmedState?.url === rawUrl ? trimmedState.src : null);
  const displaySrc = trimmedSrc ?? rawUrl;

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>): void => {
    if (displaySrc.startsWith("data:")) return;
    const hit = trimmedBoxIconCache.get(rawUrl);
    if (hit) {
      if (trimmedSrc !== hit) setTrimmedState({ url: rawUrl, src: hit });
      return;
    }
    const img = e.currentTarget;
    cancelTrimRef.current?.();
    cancelTrimRef.current = enqueueSpriteTrim(
      `box:${rawUrl}`,
      img,
      (el) => {
        const existing = trimmedBoxIconCache.get(rawUrl);
        if (existing) return existing;
        const cropped = trimAndCenterBoxIcon(el) ?? rawUrl;
        trimmedBoxIconCache.set(rawUrl, cropped);
        return cropped;
      },
      (cropped) => {
        setTrimmedState({ url: rawUrl, src: cropped });
      },
    );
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
      decoding="async"
      className={`sprite-pixelated shrink-0 object-contain object-center select-none ${sizeClass} ${className}`}
    />
  );
}
