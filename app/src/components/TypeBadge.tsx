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

const CATEGORY_STYLES: Record<MoveCategory, { label: string; classes: string }> = {
  physical: {
    label: "Physical",
    classes: "bg-orange-100 text-orange-800 border-orange-300",
  },
  special: {
    label: "Special",
    classes: "bg-indigo-100 text-indigo-800 border-indigo-300",
  },
  status: {
    label: "Status",
    classes: "bg-slate-100 text-slate-700 border-slate-300",
  },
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
  const baseClasses = `inline-flex items-center justify-center rounded-md border border-black/15 font-bold tracking-wide text-white uppercase whitespace-nowrap shadow-2xs ${sizeClasses}`;
  const badgeStyle = {
    backgroundColor: bgColor,
    textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)",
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
 * Compact pill badge indicating whether a move is Physical, Special, or Status.
 */
export function CategoryBadge({ category }: CategoryBadgeProps): ReactElement {
  const config = CATEGORY_STYLES[category];
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full border px-2 py-0.5 text-xs leading-tight font-medium whitespace-nowrap ${config.classes}`}
    >
      {config.label}
    </span>
  );
}
