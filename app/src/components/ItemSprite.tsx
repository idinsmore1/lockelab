import { useState, type ReactElement } from "react";
import { getItemSpriteUrls } from "../data/sprites";

export interface ItemSpriteProps {
  itemSlug?: string | null;
  itemName: string;
  size?: number;
  /** Keep a fixed-size slot even if the sprite is missing or fails to load (useful in aligned lists). */
  reserveSpace?: boolean;
  className?: string;
}

type ItemSpriteStage = "primary" | "fallback" | "hidden";

export function ItemSprite({
  itemSlug,
  itemName,
  size = 22,
  reserveSpace = false,
  className = "",
}: ItemSpriteProps): ReactElement | null {
  const normalizedSlug = itemSlug?.trim() ?? "";
  const urls = normalizedSlug ? getItemSpriteUrls(normalizedSlug) : null;
  const resetKey = urls?.primary ?? "";
  const [state, setState] = useState<{ key: string; stage: ItemSpriteStage }>({
    key: resetKey,
    stage: "primary",
  });
  const stage: ItemSpriteStage = state.key === resetKey ? state.stage : "primary";

  if (!urls || stage === "hidden") {
    if (!reserveSpace) return null;
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded bg-slate-200/60 text-[10px] font-bold text-slate-400 ${className}`}
      >
        •
      </span>
    );
  }

  const src = stage === "primary" ? urls.primary : urls.fallback;

  return (
    <img
      src={src}
      alt={itemName}
      title={itemName}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() =>
        setState((prev) => {
          const current = prev.key === resetKey ? prev.stage : "primary";
          const next: ItemSpriteStage =
            current === "primary" && urls.fallback !== urls.primary ? "fallback" : "hidden";
          return { key: resetKey, stage: next };
        })
      }
      style={{ width: size, height: size, imageRendering: "pixelated" }}
      className={`shrink-0 object-contain ${className}`}
    />
  );
}
