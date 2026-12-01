import type { ReactElement } from "react";
import type { MoveCategory } from "../types/bundle";

const TYPE_STYLES: Record<string, string> = {
  normal: "bg-stone-100 text-stone-700 border-stone-300",
  fire: "bg-orange-100 text-orange-800 border-orange-300",
  water: "bg-blue-100 text-blue-800 border-blue-300",
  grass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  electric: "bg-amber-100 text-amber-800 border-amber-300",
  ice: "bg-cyan-100 text-cyan-800 border-cyan-300",
  fighting: "bg-red-100 text-red-800 border-red-300",
  poison: "bg-purple-100 text-purple-800 border-purple-300",
  ground: "bg-yellow-100 text-yellow-900 border-yellow-300",
  flying: "bg-sky-100 text-sky-800 border-sky-300",
  psychic: "bg-pink-100 text-pink-800 border-pink-300",
  bug: "bg-lime-100 text-lime-800 border-lime-300",
  rock: "bg-amber-50 text-stone-700 border-stone-300",
  ghost: "bg-violet-100 text-violet-800 border-violet-300",
  dragon: "bg-indigo-100 text-indigo-800 border-indigo-300",
  dark: "bg-slate-200 text-slate-800 border-slate-400",
  steel: "bg-zinc-200 text-zinc-800 border-zinc-300",
  fairy: "bg-rose-100 text-rose-800 border-rose-300",
  unknown: "bg-neutral-100 text-neutral-600 border-neutral-300",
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
 * Pastel pill badge for a Pokémon or move elemental type.
 */
export function TypeBadge({
  type,
  onClick,
  size = "sm",
}: TypeBadgeProps): ReactElement {
  const normalized = type.trim().toLowerCase();
  const colorClasses = TYPE_STYLES[normalized] ?? TYPE_STYLES.unknown;
  const sizeClasses =
    size === "xs"
      ? "px-1.5 py-0.5 text-[10px] leading-tight"
      : "px-2 py-0.5 text-xs leading-tight";
  const baseClasses = `inline-flex items-center justify-center rounded-full border font-medium whitespace-nowrap ${sizeClasses} ${colorClasses}`;
  const label = formatTypeLabel(type);

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClasses} cursor-pointer transition hover:ring-2 hover:ring-slate-400/50 hover:ring-offset-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500`}
      >
        {label}
      </button>
    );
  }

  return <span className={baseClasses}>{label}</span>;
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
