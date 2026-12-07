import { useEffect, useState, type ReactElement } from "react";
import {
  getBossVsSpriteObjectPosition,
  getBossVsSpriteUrls,
  getDualTrainerSpriteUrls,
  getTrainerOverworldSpriteUrls,
  getTrainerSpriteUrls,
  type PokemonSpriteUrls,
} from "../data/sprites";
import type { GameMeta, TrainerEntry } from "../types/bundle";

type SpriteGameMeta = Pick<GameMeta, "generation"> &
  Partial<Pick<GameMeta, "region" | "id">>;

function FallbackSpriteImg({
  urls,
  alt = "",
  ariaHidden,
  width,
  height,
  className,
  style,
}: {
  urls: PokemonSpriteUrls;
  alt?: string;
  ariaHidden?: boolean;
  width?: number;
  height?: number;
  className: string;
  style?: React.CSSProperties;
}): ReactElement | null {
  const [src, setSrc] = useState<string>(urls.primary);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(urls.primary);
    setFailed(false);
  }, [urls.primary]);

  if (failed) {
    return null;
  }

  return (
    <img
      src={src}
      alt={alt}
      aria-hidden={ariaHidden}
      width={width}
      height={height}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (src !== urls.fallback) {
          setSrc(urls.fallback);
        } else {
          setFailed(true);
        }
      }}
      className={className}
      style={style}
    />
  );
}

export interface TrainerSpriteProps {
  meta: SpriteGameMeta;
  trainer: Pick<
    TrainerEntry,
    "name" | "trainer_class" | "is_boss" | "badge_number" | "specialty_type"
  >;
  size?: number | null;
  className?: string;
}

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

/**
 * Framed pixel-art portrait for Gym Leaders, Elite Four, and Champions.
 * Falls back cleanly and hides itself if the sprite asset is unavailable.
 */
export function TrainerSprite({
  meta,
  trainer,
  size = 88,
  className = "",
}: TrainerSpriteProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getTrainerSpriteUrls(meta, trainer);
  const [src, setSrc] = useState<string | null>(urls?.primary ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(urls?.primary ?? null);
    setFailed(false);
  }, [urls?.primary]);

  const frameClass =
    (trainer.specialty_type
      ? SPECIALTY_FRAME_CLASSES[trainer.specialty_type]
      : undefined) ??
    "border-indigo-200/80 bg-gradient-to-b from-slate-50 to-indigo-50/60";

  if (dualUrls) {
    return (
      <div
        style={size ? { width: size, height: size } : undefined}
        className={`relative flex shrink-0 items-end justify-center overflow-hidden rounded-xl border shadow-xs ${frameClass} ${className}`.trim()}
      >
        <FallbackSpriteImg
          urls={dualUrls[0]}
          alt={`${trainer.trainer_class ? `${trainer.trainer_class} ` : ""}${trainer.name} portrait`}
          className="h-[88%] w-[64%] -mr-4 object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
        <FallbackSpriteImg
          urls={dualUrls[1]}
          ariaHidden
          className="h-[88%] w-[64%] -ml-4 object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
      </div>
    );
  }

  if (!urls || !src || failed) {
    return null;
  }

  return (
    <div
      style={size ? { width: size, height: size } : undefined}
      className={`relative shrink-0 overflow-hidden rounded-xl border shadow-xs ${frameClass} ${className}`.trim()}
    >
      <img
        src={src}
        alt={`${trainer.trainer_class ? `${trainer.trainer_class} ` : ""}${trainer.name} portrait`}
        width={size ?? 116}
        height={size ?? 116}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          if (src !== urls.fallback) {
            setSrc(urls.fallback);
          } else {
            setFailed(true);
          }
        }}
        className="h-full w-full object-contain object-bottom p-1"
        style={{ imageRendering: "pixelated" }}
      />
    </div>
  );
}

export interface BossVsSpriteProps {
  meta: SpriteGameMeta;
  trainer: Pick<
    TrainerEntry,
    "name" | "trainer_class" | "is_boss" | "badge_number" | "boss_category"
  >;
  className?: string;
}

/**
 * Right-anchored Gen 4 VS battle-intro sprite for boss cards on the Run overview.
 * Fades smoothly on the left edge so card text remains crisp and readable.
 */
export function BossVsSprite({
  meta,
  trainer,
  className = "",
}: BossVsSpriteProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getBossVsSpriteUrls(meta, trainer);
  const [src, setSrc] = useState<string | null>(urls?.primary ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(urls?.primary ?? null);
    setFailed(false);
  }, [urls?.primary]);

  if (dualUrls) {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none flex items-end justify-end overflow-hidden select-none ${className}`.trim()}
        style={{
          maskImage: "linear-gradient(to right, transparent 0%, black 18%)",
          WebkitMaskImage: "linear-gradient(to right, transparent 0%, black 18%)",
        }}
      >
        <FallbackSpriteImg
          urls={dualUrls[0]}
          ariaHidden
          className="h-full w-[62%] -mr-5 object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
        <FallbackSpriteImg
          urls={dualUrls[1]}
          ariaHidden
          className="h-full w-[62%] object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
      </div>
    );
  }

  if (!urls || !src || failed) {
    return null;
  }

  const isVsBanner = src.includes("archives.bulbagarden.net");
  const objectPosition = isVsBanner ? getBossVsSpriteObjectPosition(trainer.name) : "right bottom";

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (src !== urls.fallback) {
          setSrc(urls.fallback);
        } else {
          setFailed(true);
        }
      }}
      className={`pointer-events-none select-none ${isVsBanner ? "object-cover" : "object-contain"} ${className}`.trim()}
      style={{
        imageRendering: "pixelated",
        objectPosition,
        maskImage: isVsBanner
          ? "linear-gradient(to right, transparent 0%, black 22%)"
          : "linear-gradient(to right, transparent 0%, black 16%)",
        WebkitMaskImage: isVsBanner
          ? "linear-gradient(to right, transparent 0%, black 22%)"
          : "linear-gradient(to right, transparent 0%, black 16%)",
      }}
    />
  );
}

export interface TrainerOverworldIconProps {
  meta: SpriteGameMeta;
  trainer: Pick<TrainerEntry, "name" | "trainer_class" | "is_boss" | "badge_number">;
  className?: string;
}

/**
 * Compact inline Gen 4 overworld sprite displayed next to trainer names in
 * route/location tables so trainers are recognizable at a glance.
 */
export function TrainerOverworldIcon({
  meta,
  trainer,
  className = "",
}: TrainerOverworldIconProps): ReactElement | null {
  const dualUrls = getDualTrainerSpriteUrls(meta, trainer);
  const urls = getTrainerOverworldSpriteUrls(meta, trainer);
  const [src, setSrc] = useState<string | null>(urls?.primary ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSrc(urls?.primary ?? null);
    setFailed(false);
  }, [urls?.primary]);

  if (dualUrls) {
    return (
      <span className={`inline-flex shrink-0 items-center ${className}`.trim()} aria-hidden="true">
        <FallbackSpriteImg
          urls={dualUrls[0]}
          ariaHidden
          width={24}
          height={24}
          className="inline-block h-6 w-6 shrink-0 object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
        <FallbackSpriteImg
          urls={dualUrls[1]}
          ariaHidden
          width={24}
          height={24}
          className="-ml-2 inline-block h-6 w-6 shrink-0 object-contain object-bottom"
          style={{ imageRendering: "pixelated" }}
        />
      </span>
    );
  }

  if (!urls || !src || failed) {
    return null;
  }

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={24}
      height={24}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (src !== urls.fallback) {
          setSrc(urls.fallback);
        } else {
          setFailed(true);
        }
      }}
      className={`inline-block h-6 w-6 shrink-0 object-contain object-bottom ${className}`.trim()}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
