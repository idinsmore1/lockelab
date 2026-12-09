import type { ReactElement } from "react";
import {
  Backpack,
  Boxes,
  Compass,
  LayoutDashboard,
  ListChecks,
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

export function BossIcon({ className }: { className?: string }): ReactElement {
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
      <path d="M8.5 6.8C9.6 7.2 10.8 7.4 12 7.4s2.4-.2 3.5-.6c-.4-1.3-.3-2.4.6-2.9.8-.4 1.8.2 2.7 1.3 1.2 1.4 1.7 3.1 1.3 4.8-.3 1.2-1 2.2-2.1 2.9v1.5c0 3.7-2.2 6.6-6 6.6s-6-2.9-6-6.6v-1.5c-1.1-.7-1.8-1.7-2.1-2.9-.4-1.7.1-3.4 1.3-4.8.9-1.1 1.9-1.7 2.7-1.3.9.5 1 1.6.6 2.9Z" />
      <path d="M8.2 12.6 11 13.5a1.55 1.55 0 0 1-2.8-.9Z" fill="currentColor" stroke="none" />
      <path d="M15.8 12.6 13 13.5a1.55 1.55 0 0 0 2.8-.9Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

const TAB_ICONS: Partial<Record<TabKind, LucideIcon>> = {
  run: ListChecks,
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
  run: "Encounters",
  bosses: "Bosses",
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

export function renderTabIcon(kind: TabKind, className = "h-3.5 w-3.5 shrink-0", label?: string): ReactElement {
  if (kind === "hallOfFame") return <Trophy className={`${className} text-amber-500`} aria-hidden="true" />;
  if (kind === "bosses") return <BossIcon className={`${className} opacity-80`} />;
  if (kind === "pokemon") return <PokeBallIcon className={`${className} opacity-75`} />;
  if (kind === "run" && label === "Run") return <LayoutDashboard className={`${className} opacity-75`} aria-hidden="true" />;
  const Icon = TAB_ICONS[kind] ?? Search;
  return <Icon className={`${className} opacity-75`} aria-hidden="true" />;
}

export const isPinnedTab = (kind: TabKind): boolean =>
  kind === "run" || kind === "bosses" || kind === "roster" || kind === "hallOfFame";
