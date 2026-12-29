import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type SyntheticEvent } from "react";
import {
  getBossVsSpriteUrls,
  getDualTrainerSpriteUrls,
  getTrainerOverworldSpriteUrls,
  getTrainerSpriteUrls,
  type PokemonSpriteUrls,
} from "../data/sprites";
import type { GameMeta, TrainerEntry } from "../types/bundle";
import { enqueueSpriteTrim, trimAndCenterSquareSprite, type TrimmedSpriteResult } from "./PokemonSprite";

type SpriteGameMeta = Pick<GameMeta, "generation"> & Partial<Pick<GameMeta, "region" | "id">>;

const SPECIALTY_FRAME_CLASSES: Record<string, string> = {
  normal: "border-stone-200 bg-gradient-to-b from-stone-50 to-stone-100/80",
  fire: "border-orange-200 bg-gradient-to-b from-orange-50 to-amber-100/70",
  water: "border-sky-200 bg-gradient-to-b from-sky-50 to-blue-100/70",
  electric: "border-amber-200 bg-gradient-to-b from-amber-50 to-yellow-100/70",
  grass: "border-emerald-200 bg-gradient-to-b from-emerald-50 to-green-100/70",
  ice: "border-cyan-200 bg-gradient-to-b from-cyan-50 to-sky-100/70",
  fighting: "border-red-200 bg-gradient-to-b from-red-50 to-rose-100/70",
  poison: "border-purple-200 bg-gradient-to-b from-purple-50 to-fuchsia-100/70",
  ground: "border-amber-300 bg-gradient-to-b from-amber-50 to-orange-100/70",
  flying: "border-indigo-200 bg-gradient-to-b from-indigo-50 to-sky-100/70",
  psychic: "border-pink-200 bg-gradient-to-b from-pink-50 to-rose-100/70",
  bug: "border-lime-200 bg-gradient-to-b from-lime-50 to-emerald-100/70",
  rock: "border-stone-300 bg-gradient-to-b from-stone-100 to-amber-100/60",
  ghost: "border-violet-200 bg-gradient-to-b from-violet-50 to-purple-100/70",
  dragon: "border-indigo-300 bg-gradient-to-b from-indigo-50 to-violet-100/70",
  dark: "border-slate-300 bg-gradient-to-b from-slate-100 to-slate-200/80",
  steel: "border-slate-300 bg-gradient-to-b from-slate-50 to-slate-200/70",
  fairy: "border-pink-200 bg-gradient-to-b from-pink-50 to-fuchsia-100/70",
};

const trimmedTrainerSpriteCache = new Map<string, TrimmedSpriteResult>();
const noCorsHosts = new Set<string>();

function getHost(url: string): string | null {
  try { return new URL(url).host; } catch { return null; }
}

interface TrainerImgState {
  key: string;
  rawUrl: string;
  useCors: boolean;
  failed: boolean;
}

function initialTrainerImgState(key: string, primary: string, cropToCenter: boolean): TrainerImgState {
  const host = getHost(primary);
  return {
    key,
    rawUrl: primary,
    useCors: cropToCenter && (!host || !noCorsHosts.has(host)),
    failed: false,
  };
}

function SpriteImg({
  urls,
  alt = "",
  ariaHidden,
  width,
  height,
  cropToCenter = false,
  className,
  style,
}: {
  urls: PokemonSpriteUrls;
  alt?: string;
  ariaHidden?: boolean;
  width?: number;
  height?: number;
  cropToCenter?: boolean;
  className: string;
  style?: CSSProperties;
}): ReactElement | null {
  const resetKey = `${urls.primary}|${cropToCenter ? "1" : "0"}`;
  const [imgState, setImgState] = useState<TrainerImgState>(() =>
    initialTrainerImgState(resetKey, urls.primary, cropToCenter),
  );
  const [trimmedState, setTrimmedState] = useState<{ url: string; value: TrimmedSpriteResult } | null>(null);
  const cancelTrimRef = useRef<(() => void) | null>(null);

  useEffect(() => () => { cancelTrimRef.current?.(); }, []);

  const current =
    imgState.key === resetKey ? imgState : initialTrainerImgState(resetKey, urls.primary, cropToCenter);

  if (current.failed) return null;

  const { rawUrl, useCors } = current;
  const cached = cropToCenter ? trimmedTrainerSpriteCache.get(rawUrl) ?? null : null;
  const trimmed = cropToCenter
    ? (cached ?? (trimmedState?.url === rawUrl ? trimmedState.value : null))
    : null;
  const displaySrc = trimmed?.src ?? rawUrl;

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>): void => {
    if (!cropToCenter || !useCors || displaySrc.startsWith("data:")) return;
    const hit = trimmedTrainerSpriteCache.get(rawUrl);
    if (hit) {
      if (trimmed?.src !== hit.src) setTrimmedState({ url: rawUrl, value: hit });
      return;
    }
    const img = e.currentTarget;
    cancelTrimRef.current?.();
    cancelTrimRef.current = enqueueSpriteTrim(
      `trainer:${rawUrl}`,
      img,
      (el) => {
        const existing = trimmedTrainerSpriteCache.get(rawUrl);
        if (existing) return existing;
        const result = trimAndCenterSquareSprite(el, 0.7) ?? {
          src: rawUrl,
          width: el.naturalWidth || 80,
          height: el.naturalHeight || 80,
        };
        trimmedTrainerSpriteCache.set(rawUrl, result);
        return result;
      },
      (result) => {
        setTrimmedState({ url: rawUrl, value: result });
      },
    );
  };

  const handleError = (): void => {
    if (useCors) {
      const host = getHost(rawUrl);
      if (host) noCorsHosts.add(host);
      setImgState({ key: resetKey, rawUrl, useCors: false, failed: false });
      return;
    }
    if (rawUrl !== urls.fallback) {
      const host = getHost(urls.fallback);
      setImgState({
        key: resetKey,
        rawUrl: urls.fallback,
        useCors: cropToCenter && (!host || !noCorsHosts.has(host)),
        failed: false,
      });
      return;
    }
    setImgState({ key: resetKey, rawUrl, useCors: false, failed: true });
  };

  return (
    <img
      src={displaySrc}
      crossOrigin={useCors && !displaySrc.startsWith("data:") ? "anonymous" : undefined}
      alt={alt}
      aria-hidden={ariaHidden}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={handleLoad}
      onError={handleError}
      className={className}
      style={{ imageRendering: "pixelated", ...style }}
    />
  );
}

const maskStyle = (pct: string): CSSProperties => ({
  maskImage: `linear-gradient(to right, transparent 0%, black ${pct})`,
  WebkitMaskImage: `linear-gradient(to right, transparent 0%, black ${pct})`,
});

export interface TrainerSpriteProps {
  meta: SpriteGameMeta;
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number" | "specialty_type">;
  size?: number | null;
  className?: string;
  /** Zoom into the trainer's head and upper body for compact avatar slots. */
  zoom?: boolean;
}

export function TrainerSprite({ meta, trainer, size = 88, className = "", zoom = false }: TrainerSpriteProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getTrainerSpriteUrls(meta, trainer);
  const frameClass =
    (trainer.specialty_type ? SPECIALTY_FRAME_CLASSES[trainer.specialty_type] : undefined) ??
    "border-indigo-200/80 bg-gradient-to-b from-slate-50 to-indigo-50/60";
  const alt = `${trainer.trainer_class ? `${trainer.trainer_class} ` : ""}${trainer.name} portrait`;

  if (dualUrls) {
    const dualImgClass = zoom
      ? "h-full w-[72%] scale-[1.45] origin-[50%_15%] object-contain object-bottom"
      : "h-[88%] w-[64%] object-contain object-bottom";
    return (
      <div
        style={size ? { width: size, height: size } : undefined}
        className={`relative flex shrink-0 items-end justify-center overflow-hidden rounded-xl border shadow-xs ${frameClass} ${className}`.trim()}
      >
        <SpriteImg urls={dualUrls[0]} alt={alt} className={`-mr-4 ${dualImgClass}`} />
        <SpriteImg urls={dualUrls[1]} ariaHidden className={`-ml-4 ${dualImgClass}`} />
      </div>
    );
  }
  if (!urls) return null;
  return (
    <div
      style={size ? { width: size, height: size } : undefined}
      className={`relative shrink-0 overflow-hidden rounded-xl border shadow-xs ${frameClass} ${className}`.trim()}
    >
      <SpriteImg
        urls={urls}
        alt={alt}
        width={size ?? 116}
        height={size ?? 116}
        cropToCenter
        className={
          zoom
            ? "h-full w-full scale-[1.85] origin-[50%_20%] object-contain object-center"
            : "h-full w-full object-contain object-center p-1"
        }
      />
    </div>
  );
}

export interface BossVsSpriteProps {
  meta: SpriteGameMeta;
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number" | "boss_category">;
  className?: string;
}

export function BossVsSprite({ meta, trainer, className = "" }: BossVsSpriteProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getBossVsSpriteUrls(meta, trainer);

  if (dualUrls) {
    return (
      <div aria-hidden="true" className={`pointer-events-none flex items-end justify-end overflow-hidden select-none ${className}`.trim()} style={maskStyle("18%")}>
        <SpriteImg urls={dualUrls[0]} ariaHidden className="h-full w-[62%] -mr-5 object-contain object-bottom" />
        <SpriteImg urls={dualUrls[1]} ariaHidden className="h-full w-[62%] object-contain object-bottom" />
      </div>
    );
  }
  if (!urls) return null;
  return (
    <SpriteImg
      urls={urls}
      ariaHidden
      className={`pointer-events-none select-none object-contain ${className}`.trim()}
      style={{ objectPosition: "right bottom", ...maskStyle("16%") }}
    />
  );
}

export interface TrainerOverworldIconProps {
  meta: SpriteGameMeta;
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">;
  className?: string;
}

export function TrainerOverworldIcon({ meta, trainer, className = "" }: TrainerOverworldIconProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getTrainerOverworldSpriteUrls(meta, trainer);

  if (dualUrls) {
    return (
      <span className={`inline-flex shrink-0 items-center ${className}`.trim()} aria-hidden="true">
        <SpriteImg urls={dualUrls[0]} ariaHidden width={24} height={24} className="inline-block h-6 w-6 shrink-0 object-contain object-bottom" />
        <SpriteImg urls={dualUrls[1]} ariaHidden width={24} height={24} className="-ml-2 inline-block h-6 w-6 shrink-0 object-contain object-bottom" />
      </span>
    );
  }
  if (!urls) return null;
  return <SpriteImg urls={urls} ariaHidden width={24} height={24} className={`inline-block h-6 w-6 shrink-0 object-contain object-bottom ${className}`.trim()} />;
}
