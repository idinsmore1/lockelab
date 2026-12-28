import { POKEMONDB_TYPE_COLORS } from "./TypeBadge";
import {
  formatTrainerDisplayName, isGenericRivalName, isMajorStoryBattle,
} from "../data/dex";
import { stripLeadingTrainerClass } from "../data/format";
import type { GameBundle, TrainerEntry } from "../types/bundle";

export interface BossTypeStyle { cardTint: string; badgeBg: string; ring: string; }

const DEFAULT_BOSS_STYLE: BossTypeStyle = {
  cardTint: "border-indigo-200 bg-gradient-to-br from-indigo-50/85 via-slate-50/50 to-indigo-100/60",
  badgeBg: "#4f46e5",
  ring: "ring-indigo-500",
};

// [cardTint, ring] per type. Ring repeats PokémonDB hex because Tailwind requires literal class names.
const BOSS_TYPE_STYLES: Record<string, [string, string]> = {
  normal: ["border-stone-300/90 bg-gradient-to-br from-stone-50 via-stone-50/70 to-stone-200/50", "ring-[#aaaa99]"],
  fire: ["border-orange-200 bg-gradient-to-br from-orange-50/85 via-orange-50/40 to-amber-100/60", "ring-[#ff4422]"],
  water: ["border-blue-200 bg-gradient-to-br from-sky-50/85 via-blue-50/40 to-blue-100/60", "ring-[#3399ff]"],
  grass: ["border-emerald-200 bg-gradient-to-br from-emerald-50/85 via-emerald-50/40 to-green-100/60", "ring-[#77cc55]"],
  electric: ["border-amber-200 bg-gradient-to-br from-amber-50/85 via-yellow-50/40 to-amber-100/60", "ring-[#ffcc33]"],
  ice: ["border-cyan-200 bg-gradient-to-br from-cyan-50/85 via-sky-50/40 to-cyan-100/60", "ring-[#66ccff]"],
  fighting: ["border-red-200 bg-gradient-to-br from-red-50/85 via-rose-50/40 to-red-100/60", "ring-[#bb5544]"],
  poison: ["border-purple-200 bg-gradient-to-br from-purple-50/85 via-purple-50/40 to-fuchsia-100/60", "ring-[#aa5599]"],
  ground: ["border-amber-300 bg-gradient-to-br from-yellow-50/85 via-amber-50/40 to-orange-100/55", "ring-[#ddbb55]"],
  flying: ["border-sky-200 bg-gradient-to-br from-sky-50/85 via-indigo-50/35 to-sky-100/60", "ring-[#8899ff]"],
  psychic: ["border-pink-200 bg-gradient-to-br from-pink-50/85 via-pink-50/40 to-rose-100/60", "ring-[#ff5599]"],
  bug: ["border-lime-200 bg-gradient-to-br from-lime-50/85 via-lime-50/40 to-emerald-100/55", "ring-[#aabb22]"],
  rock: ["border-stone-300/90 bg-gradient-to-br from-stone-50 via-amber-50/40 to-amber-100/55", "ring-[#bbaa66]"],
  ghost: ["border-violet-200 bg-gradient-to-br from-violet-50/85 via-violet-50/40 to-purple-100/60", "ring-[#6666bb]"],
  dragon: ["border-indigo-300 bg-gradient-to-br from-indigo-50/85 via-indigo-50/40 to-violet-100/60", "ring-[#7766ee]"],
  dark: ["border-slate-300 bg-gradient-to-br from-slate-100/90 via-slate-100/60 to-slate-200/70", "ring-[#775544]"],
  steel: ["border-slate-300 bg-gradient-to-br from-slate-50 via-slate-100/60 to-slate-200/55", "ring-[#aaaabb]"],
  fairy: ["border-rose-200 bg-gradient-to-br from-rose-50/85 via-pink-50/40 to-fuchsia-100/55", "ring-[#ee99ee]"],
};

const STORY_CATEGORY_STYLES: Record<string, { style: BossTypeStyle; label: string }> = {
  rival: { label: "Rival", style: { cardTint: "border-sky-200/90 bg-gradient-to-br from-sky-50/85 via-blue-50/35 to-amber-50/55", badgeBg: "#0284c7", ring: "ring-sky-500" } },
  evil_team: { label: "Evil Team", style: { cardTint: "border-rose-200/90 bg-gradient-to-br from-rose-50/80 via-fuchsia-50/35 to-purple-100/55", badgeBg: "#be123c", ring: "ring-rose-500" } },
  story: { label: "Story", style: { cardTint: "border-violet-200 bg-gradient-to-br from-violet-50/85 via-slate-50/50 to-indigo-100/55", badgeBg: "#6d28d9", ring: "ring-violet-500" } },
};

export function getBossTypeStyle(trainer: Pick<TrainerEntry, "specialty_type" | "boss_category">): BossTypeStyle {
  const type = trainer.specialty_type?.trim().toLowerCase();
  if (type && BOSS_TYPE_STYLES[type]) return { cardTint: BOSS_TYPE_STYLES[type][0], ring: BOSS_TYPE_STYLES[type][1], badgeBg: POKEMONDB_TYPE_COLORS[type] };
  if (trainer.boss_category && trainer.boss_category in STORY_CATEGORY_STYLES) return STORY_CATEGORY_STYLES[trainer.boss_category].style;
  return DEFAULT_BOSS_STYLE;
}

export type BossRoleKey = "leader" | "rival" | "evil_team" | "elite_four" | "champion" | "story";

export interface BossRoleMeta {
  key: BossRoleKey;
  label: string;
  /** Soft tonal outlined marker classes (mode-aware across all 12 light & dark Color Themes). */
  className: string;
}

const BOSS_ROLE_CLASSES: Record<BossRoleKey, string> = {
  leader: "border-emerald-300/80 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-300",
  rival: "border-sky-300/80 bg-sky-500/10 text-sky-700 dark:border-sky-400/35 dark:bg-sky-500/15 dark:text-sky-300",
  evil_team: "border-rose-300/80 bg-rose-500/10 text-rose-700 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-300",
  elite_four: "border-violet-300/80 bg-violet-500/10 text-violet-700 dark:border-violet-400/35 dark:bg-violet-500/15 dark:text-violet-300",
  champion: "border-amber-300/85 bg-amber-500/12 text-amber-800 dark:border-amber-400/38 dark:bg-amber-500/16 dark:text-amber-300",
  story: "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)]",
};

/**
 * Resolves a consistent soft tonal outlined role marker for every boss:
 * `Leader`, `Rival`, `Evil Team`, `E4`, `Champion`, `Story`, or the trainer class
 * fallback for other games' boss archetypes (Kahuna, Totem, Titan, etc.).
 */
export function getBossRoleMeta(
  trainer: Pick<TrainerEntry, "boss_category" | "trainer_class" | "badge_number">,
): BossRoleMeta {
  switch (trainer.boss_category) {
    case "gym":
      return { key: "leader", label: "Leader", className: BOSS_ROLE_CLASSES.leader };
    case "elite_four":
      return { key: "elite_four", label: "E4", className: BOSS_ROLE_CLASSES.elite_four };
    case "champion":
      return { key: "champion", label: "Champion", className: BOSS_ROLE_CLASSES.champion };
    case "rival":
      return { key: "rival", label: "Rival", className: BOSS_ROLE_CLASSES.rival };
    case "evil_team":
      return { key: "evil_team", label: "Evil Team", className: BOSS_ROLE_CLASSES.evil_team };
    case "story":
      return { key: "story", label: "Story", className: BOSS_ROLE_CLASSES.story };
    default: {
      const cls = trainer.trainer_class?.trim() ?? "";
      if (/^gym leader$/i.test(cls) || trainer.badge_number != null) {
        return { key: "leader", label: "Leader", className: BOSS_ROLE_CLASSES.leader };
      }
      if (/^elite four$/i.test(cls)) {
        return { key: "elite_four", label: "E4", className: BOSS_ROLE_CLASSES.elite_four };
      }
      if (/^champion$/i.test(cls)) {
        return { key: "champion", label: "Champion", className: BOSS_ROLE_CLASSES.champion };
      }
      return { key: "story", label: cls || "Boss", className: BOSS_ROLE_CLASSES.story };
    }
  }
}

export function isTypeSpecialistBoss(trainer: Pick<TrainerEntry, "specialty_type">): boolean {
  return Boolean(trainer.specialty_type?.trim());
}

/**
 * Only type-specialist bosses (Gym Leaders and Elite Four with a specialty type)
 * receive a Pokémon-type color spine; non-type bosses use a neutral hairline spine.
 */
export function getBossSpineColor(trainer: Pick<TrainerEntry, "specialty_type" | "boss_category">): string {
  if (isTypeSpecialistBoss(trainer)) return getBossTypeStyle(trainer).badgeBg;
  return "var(--ce-border)";
}

export function formatBossSpecialty(trainer: Pick<TrainerEntry, "specialty_type" | "trainer_class" | "boss_category">): string {
  const trimmed = trainer.specialty_type?.trim();
  if (trimmed) return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  if (trainer.boss_category && trainer.boss_category in STORY_CATEGORY_STYLES) return STORY_CATEGORY_STYLES[trainer.boss_category].label;
  return trainer.trainer_class;
}

export function formatBossCardTitle(bundle: GameBundle, trainer: TrainerEntry): string {
  if (!isMajorStoryBattle(trainer)) {
    const display = formatTrainerDisplayName({ name: trainer.name, trainer_class: "" });
    const stripped = stripLeadingTrainerClass(display, trainer.trainer_class)
      .replace(/^(?:Champion|Leader|Elite Four)\s+/i, "")
      .trim();
    return stripped || display;
  }
  if (trainer.boss_category === "rival" && isGenericRivalName(trainer)) {
    if (bundle.meta.region === "sinnoh") return "Barry";
    if (bundle.meta.region === "johto") return "Silver";
  }
  const stripped = trainer.name.replace(/^Commanders\s+/i, "").trim();
  if (stripped !== trainer.name) return stripped;
  const display = formatTrainerDisplayName(trainer);
  const clean = stripLeadingTrainerClass(display, trainer.trainer_class)
    .replace(/^(?:Commander|Galactic Boss|Pok[eé]mon Trainer|PkMn Trainer|Rival)\s+/i, "")
    .trim();
  return clean || display;
}

export function getBossLocationSubtitle(bundle: GameBundle, trainer: TrainerEntry): string | null {
  const prefix = isMajorStoryBattle(trainer) && trainer.notes ? trainer.notes.split(" — ")[0]?.trim() : null;
  return prefix || (trainer.location_id && bundle.locations[trainer.location_id]?.name) || null;
}
