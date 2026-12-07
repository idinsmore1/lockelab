import type { ReactElement } from "react";
import type { MoveCategory } from "../types/bundle";

// Official PokémonDB type color palette
export const POKEMONDB_TYPE_COLORS: Record<string, string> = {
  normal: "#aaaa99",
  fire: "#ff4422",
  water: "#3399ff",
  electric: "#ffcc33",
  grass: "#77cc55",
  ice: "#66ccff",
  fighting: "#bb5544",
  poison: "#aa5599",
  ground: "#ddbb55",
  flying: "#8899ff",
  psychic: "#ff5599",
  bug: "#aabb22",
  rock: "#bbaa66",
  ghost: "#6666bb",
  dragon: "#7766ee",
  dark: "#775544",
  steel: "#aaaabb",
  fairy: "#ee99ee",
  unknown: "#68a090",
};

const CATEGORY_LABELS: Record<MoveCategory, string> = {
  physical: "Physical",
  special: "Special",
  status: "Status",
};

function formatTypeLabel(type: string): string {
  const normalized = type.trim().toLowerCase();
  if (!normalized || normalized === "unknown") {
    return "???";
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export interface TypeBadgeProps {
  type: string;
  onClick?: () => void;
  size?: "xs" | "sm";
}

/**
 * Solid PokémonDB-colored badge for a Pokémon or move elemental type.
 */
export function TypeBadge({
  type,
  onClick,
  size = "sm",
}: TypeBadgeProps): ReactElement {
  const normalized = type.trim().toLowerCase();
  const bgColor =
    POKEMONDB_TYPE_COLORS[normalized] ?? POKEMONDB_TYPE_COLORS.unknown;
  const sizeClasses =
    size === "xs"
      ? "px-1.5 py-0.5 text-[10px] leading-tight"
      : "px-2 py-0.5 text-[11px] leading-tight";
  const isElectric = normalized === "electric";
  const baseClasses = `inline-flex items-center justify-center rounded-md border border-black/15 font-bold tracking-wide uppercase whitespace-nowrap shadow-2xs ${
    isElectric ? "text-[#0f172a]" : "text-white"
  } ${sizeClasses}`;
  const badgeStyle = {
    backgroundColor: bgColor,
    ...(isElectric ? {} : { textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)" }),
  };
  const label = formatTypeLabel(type);

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={badgeStyle}
        className={`${baseClasses} cursor-pointer transition hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1`}
      >
        {label}
      </button>
    );
  }

  return (
    <span style={badgeStyle} className={baseClasses}>
      {label}
    </span>
  );
}

export interface CategoryBadgeProps {
  category: MoveCategory;
}

/**
 * PokémonDB-style Gen 4+ icon badge indicating Physical, Special, or Status move category.
 */
export function CategoryBadge({ category }: CategoryBadgeProps): ReactElement {
  const label = CATEGORY_LABELS[category];

  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex shrink-0 items-center justify-center"
    >
      {category === "physical" && (
        <svg
          width="28"
          height="20"
          viewBox="0 0 28 20"
          className="h-5 w-7"
          aria-hidden="true"
        >
          <rect
            x="0.5"
            y="0.5"
            width="27"
            height="19"
            rx="3.5"
            fill="#c92112"
            stroke="rgba(0, 0, 0, 0.25)"
          />
          <polygon
            points="14,2.5 16.1,6.5 20.8,4 18.2,8 23.5,9.6 18.6,11.6 21.4,15.6 16.4,13.5 14.3,17.5 11.8,13.5 6.8,15.8 9.4,11.7 4.5,9.8 9.6,8.1 7.2,4.1 11.9,6.5"
            fill="#f6d02d"
          />
        </svg>
      )}
      {category === "special" && (
        <svg
          width="28"
          height="20"
          viewBox="0 0 28 20"
          className="h-5 w-7"
          aria-hidden="true"
        >
          <rect
            x="0.5"
            y="0.5"
            width="27"
            height="19"
            rx="3.5"
            fill="#2b5ea8"
            stroke="rgba(0, 0, 0, 0.25)"
          />
          <ellipse
            cx="14"
            cy="10"
            rx="9.2"
            ry="6.4"
            fill="none"
            stroke="#d8e8ff"
            strokeWidth="1.3"
          />
          <ellipse
            cx="14"
            cy="10"
            rx="5.8"
            ry="4"
            fill="none"
            stroke="#ebf3ff"
            strokeWidth="1.3"
          />
          <ellipse
            cx="14"
            cy="10"
            rx="2.4"
            ry="1.6"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.3"
          />
        </svg>
      )}
      {category === "status" && (
        <svg
          width="28"
          height="20"
          viewBox="0 0 28 20"
          className="h-5 w-7"
          aria-hidden="true"
        >
          <rect
            x="0.5"
            y="0.5"
            width="27"
            height="19"
            rx="3.5"
            fill="#8c888c"
            stroke="rgba(0, 0, 0, 0.25)"
          />
          <circle cx="14" cy="10" r="6.2" fill="#706c70" />
          <path
            d="M 14 3.8 A 6.2 6.2 0 0 0 14 16.2 A 3.1 3.1 0 0 0 14 10 A 3.1 3.1 0 0 1 14 3.8 Z"
            fill="#ffffff"
          />
          <circle
            cx="14"
            cy="10"
            r="6.2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.2"
          />
        </svg>
      )}
    </span>
  );
}
