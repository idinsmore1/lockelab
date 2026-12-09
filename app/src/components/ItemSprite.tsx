import { useEffect, useState, type ReactElement } from "react";
import { getItemSpriteUrls } from "../data/sprites";

export interface ItemSpriteProps {
  itemSlug?: string | null;
  itemName: string;
  size?: number;
  /** Keep a fixed-size slot even if the sprite is missing or fails to load (useful in aligned lists). */
  reserveSpace?: boolean;
  className?: string;
}

export function ItemSprite({
  itemSlug,
  itemName,
  size = 22,
  reserveSpace = false,
  className = "",
}: ItemSpriteProps): ReactElement | null {
  const normalizedSlug = itemSlug?.trim() ?? "";
  const urls = normalizedSlug ? getItemSpriteUrls(normalizedSlug) : null;
  const [src, setSrc] = useState(urls?.primary ?? "");
  const [hidden, setHidden] = useState(!urls);

  useEffect(() => {
    if (!urls) {
      setSrc("");
      setHidden(true);
      return;
    }
    setSrc(urls.primary);
    setHidden(false);
  }, [urls?.primary]);

  if (hidden || !urls) {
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

  return (
    <img
      src={src}
      alt={itemName}
      title={itemName}
      width={size}
      height={size}
      loading="lazy"
      onError={() => (src !== urls.fallback ? setSrc(urls.fallback) : setHidden(true))}
      style={{ width: size, height: size, imageRendering: "pixelated" }}
      className={`shrink-0 object-contain ${className}`}
    />
  );
}
