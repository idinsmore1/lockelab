import type { ReactElement } from "react";
import {
  Backpack,
  Boxes,
  Compass,
  LayoutDashboard,
  MapPin,
  Search,
  Swords,
  Tag,
  Trophy,
  User,
  type LucideIcon,
} from "lucide-react";
import type { TabKind } from "../types/run";

export function PokeBallIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h6" />
      <path d="M15 12h6" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

const TAB_ICONS: Partial<Record<TabKind, LucideIcon>> = {
  run: LayoutDashboard,
  roster: Boxes,
  new: Search,
  location: MapPin,
  trainer: User,
  move: Swords,
  type: Tag,
  item: Backpack,
  ability: Compass,
};

export const TAB_KIND_LABELS: Record<TabKind, string> = {
  run: "Run",
  roster: "Roster",
  hallOfFame: "Hall of Fame",
  new: "New Tab",
  pokemon: "Pokémon",
  location: "Location",
  trainer: "Trainer",
  move: "Move",
  type: "Type",
  item: "Item",
  ability: "Ability",
};

export function renderTabIcon(kind: TabKind, className = "h-3.5 w-3.5 shrink-0"): ReactElement {
  if (kind === "hallOfFame") return <Trophy className={`${className} text-amber-500`} aria-hidden="true" />;
  if (kind === "pokemon") return <PokeBallIcon className={`${className} opacity-75`} />;
  const Icon = TAB_ICONS[kind] ?? Search;
  return <Icon className={`${className} opacity-75`} aria-hidden="true" />;
}

export const isPinnedTab = (kind: TabKind): boolean =>
  kind === "run" || kind === "roster" || kind === "hallOfFame";
