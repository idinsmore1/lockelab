import { useMemo, useState, type ReactElement } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { BossVsSprite } from "./TrainerSprite";
import { POKEMONDB_TYPE_COLORS } from "./TypeBadge";
import { Card, FOCUS_RING } from "./ui";
import {
  formatTrainerDisplayName, getActiveLevelCapInfo, getBossLevelBadge, getNextBoss,
  isGenericRivalName, isMajorStoryBattle, type BossDisplayEntry, type BossLevelBadge, type DerivedDexIndex,
} from "../data/dex";
import { stripLeadingTrainerClass } from "../data/format";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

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

function BossCard({
  bundle, bossId, trainer, isBeaten, isNext, isCompact, isParallel, levelInfo, onOpenTab, onToggleTrainerBeaten,
}: {
  bundle: GameBundle; bossId: string; trainer: TrainerEntry; isBeaten: boolean; isNext: boolean;
  isCompact: boolean; isParallel: boolean; levelInfo: BossLevelBadge | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
}): ReactElement {
  const cardTitle = formatBossCardTitle(bundle, trainer);
  const locationSubtitle = getBossLocationSubtitle(bundle, trainer);
  const tabLabel = isMajorStoryBattle(trainer) && locationSubtitle ? `${cardTitle} (${locationSubtitle})` : cardTitle;
  const typeStyle = getBossTypeStyle(trainer);
  const cardClasses = isNext
    ? `border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)] hover:bg-[var(--ce-header-chip-hover)] ring-2 ring-offset-1 shadow-xs ${typeStyle.ring}`
    : isBeaten
      ? "border-emerald-200/90 bg-gradient-to-br from-emerald-50/60 to-white text-slate-800 hover:border-emerald-300 hover:from-emerald-50"
      : `${typeStyle.cardTint} text-slate-900 hover:brightness-[0.98]`;
  const [nextBeaten, btnTitle, btnLabel, btnCls] = isNext
    ? [true, "Mark as defeated", "Defeat", "bg-white/15 text-white backdrop-blur-[2px] group-hover:border group-hover:border-emerald-400/50 group-hover:bg-emerald-600 group-hover:text-white hover:!border-emerald-300 hover:!bg-emerald-500 hover:!text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"]
    : isBeaten
      ? [false, "Mark as undefeated", "Defeated", "bg-emerald-100/95 text-emerald-800 hover:bg-emerald-200 hover:text-emerald-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"]
      : [true, "Mark as defeated", "Defeat", `border border-slate-900/15 bg-white/85 text-slate-700 opacity-100 md:opacity-0 md:group-hover:opacity-100 backdrop-blur-[2px] hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:opacity-100 ${FOCUS_RING}`];
  const levelBadge = levelInfo
    ? levelInfo.kind === "cap"
      ? { label: "Cap", value: levelInfo.level, cls: isNext ? "font-extrabold text-white" : "font-extrabold text-slate-800" }
      : { label: "Ace", value: levelInfo.level, cls: isNext ? "font-bold text-white" : "font-bold text-slate-700" }
    : null;

  return (
    <div className={`group relative flex flex-col justify-between overflow-hidden rounded-xl border text-left transition ${isCompact ? "min-h-[68px] px-2.5 py-2" : isParallel ? "min-h-[82px] px-3 py-2 lg:min-h-[76px]" : "min-h-[92px] px-3.5 py-2.5"} ${cardClasses}`}>
      <button type="button" onClick={() => onOpenTab("trainer", bossId, tabLabel)} aria-label={`Open ${tabLabel}`} className={`absolute inset-0 z-0 cursor-pointer rounded-xl ${FOCUS_RING}`} />
      <BossVsSprite meta={bundle.meta} trainer={trainer} className={`pointer-events-none absolute top-0 right-0 h-full transition-opacity ${isParallel ? "w-20 md:w-20 xl:w-24" : "w-20 sm:w-28"} ${isNext ? "opacity-95 group-hover:opacity-100" : isBeaten ? "opacity-75 group-hover:opacity-90" : "opacity-85 group-hover:opacity-100"}`} />
      <div className={`pointer-events-none relative z-10 ${isParallel ? "pr-12 md:pr-14 xl:pr-16" : "pr-11 sm:pr-16"}`}>
        <div className="truncate text-sm font-bold">{cardTitle}</div>
        {locationSubtitle && <div className={`truncate text-[11px] font-medium ${isNext ? "text-[var(--ce-header-muted)]" : "text-slate-500"}`}>{locationSubtitle}</div>}
        <div className={`${locationSubtitle ? "mt-1" : "mt-1.5"} flex items-center gap-1.5`}>
          <span style={{ backgroundColor: typeStyle.badgeBg, textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)" }} className="inline-flex items-center rounded-md border border-black/15 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase shadow-2xs">
            {formatBossSpecialty(trainer)}
          </span>
        </div>
      </div>
      <div className="pointer-events-none relative z-10 mt-2.5 flex items-center justify-between gap-2">
        {levelBadge ? (
          <span className={`inline-flex items-baseline gap-1 text-xs tabular-nums ${levelBadge.cls}`}>
            <span className={`text-[10px] font-semibold tracking-wider uppercase ${isNext ? "text-[var(--ce-header-muted)]" : "text-slate-500"}`}>{levelBadge.label}</span>
            Lv. {levelBadge.value}
          </span>
        ) : <span />}
        <button type="button" onClick={(e) => { onToggleTrainerBeaten(bossId, nextBeaten); e.currentTarget.blur(); }} title={btnTitle} className={`pointer-events-auto relative z-20 inline-flex cursor-pointer items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold transition ${btnCls}`}>
          {isNext ? (
            <>
              <span className="tracking-wider uppercase group-hover:hidden group-focus-within:hidden">Next</span>
              <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex"><Check className="h-3 w-3" aria-hidden="true" />Defeat</span>
            </>
          ) : (<><Check className="h-3 w-3" aria-hidden="true" />{btnLabel}</>)}
        </button>
      </div>
    </div>
  );
}

export interface BossesSectionProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  displayedBosses: BossDisplayEntry[];
  showAllBosses: boolean;
  showStoryBattles: boolean;
  isCompact: boolean;
  isParallel: boolean;
  standalone?: boolean;
  onGoToEncounters?: () => void;
  onToggleLeague: (next: boolean) => void;
  onToggleStory: (next: boolean) => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
}

export function BossesSection({
  bundle, dexIndex, run, displayedBosses, showAllBosses, showStoryBattles, isCompact, isParallel,
  standalone = false, onGoToEncounters,
  onToggleLeague, onToggleStory, onOpenTab, onToggleTrainerBeaten,
}: BossesSectionProps): ReactElement | null {
  const [showUpcoming, setShowUpcoming] = useState(true);
  const [showDefeated, setShowDefeated] = useState(true);

  const { upcomingBosses, defeatedBosses } = useMemo(() => {
    const upcoming: BossDisplayEntry[] = []; const defeated: BossDisplayEntry[] = [];
    for (const entry of displayedBosses) (run.beatenTrainers[entry.id]?.beaten ? defeated : upcoming).push(entry);
    return { upcomingBosses: upcoming, defeatedBosses: defeated };
  }, [displayedBosses, run.beatenTrainers]);

  const levelCapInfo = useMemo(() => getActiveLevelCapInfo(bundle, dexIndex, run), [bundle, dexIndex, run]);
  const nextBoss = useMemo(() => getNextBoss(dexIndex, run.beatenTrainers), [dexIndex, run.beatenTrainers]);
  const highlightedBossId = useMemo(() => {
    const isE4 = (t: TrainerEntry) => t.boss_category === "elite_four" || t.trainer_class === "Elite Four";
    const capEntry = levelCapInfo ? upcomingBosses.find((e) => e.id === levelCapInfo.trainerId) : undefined;
    const firstE4 = upcomingBosses.find((e) => isE4(e.trainer));
    if (capEntry && !(isE4(capEntry.trainer) && firstE4 && firstE4.id !== capEntry.id)) return capEntry.id;
    if (nextBoss && upcomingBosses.some((e) => e.id === nextBoss.id)) return nextBoss.id;
    return upcomingBosses[0]?.id ?? null;
  }, [levelCapInfo, nextBoss, upcomingBosses]);

  if (displayedBosses.length === 0) return null;

  const hasStarterPlaceholderRivals = showStoryBattles && displayedBosses.some((e) => e.isStarterPlaceholder);
  const filterToggles = [
    dexIndex.bosses.length > dexIndex.gymLeaders.length && dexIndex.gymLeaders.length > 0 && { label: "Show Elite Four & Champion", checked: showAllBosses, onChange: onToggleLeague },
    dexIndex.storyBattles.length > 0 && { label: "Show Major Story Battles", checked: showStoryBattles, onChange: onToggleStory },
  ].filter((x): x is { label: string; checked: boolean; onChange: (next: boolean) => void } => Boolean(x));

  const gridClass = `grid ${isParallel ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-1" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"} ${isCompact ? "gap-1.5" : isParallel ? "gap-2" : "gap-2.5"}`;
  const bossGroups = [
    { key: "upcoming", label: `Remaining (${upcomingBosses.length})`, list: upcomingBosses, beaten: false, open: showUpcoming, toggle: () => setShowUpcoming((p) => !p), emptyText: "All shown boss fights defeated!" },
    ...(defeatedBosses.length > 0 ? [{ key: "defeated", label: `Defeated (${defeatedBosses.length})`, list: defeatedBosses, beaten: true, open: showDefeated, toggle: () => setShowDefeated((p) => !p), emptyText: null }] : []),
  ];

  return (
    <Card compact={isCompact} className={isParallel ? "min-w-0 md:order-2 md:p-3.5 xl:p-4" : ""}>
      <div className={`flex flex-wrap items-center justify-between gap-2.5 ${isCompact ? "mb-2.5" : "mb-4"}`}>
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h2 className={`font-bold text-slate-900 ${isCompact ? "text-sm" : "text-base"}`}>Boss Fights</h2>
          {hasStarterPlaceholderRivals && (
            <span className="text-[11px] text-slate-500">
              {standalone ? (
                <>
                  Log your starter on the{" "}
                  {onGoToEncounters ? (
                    <button type="button" onClick={onGoToEncounters} className={`cursor-pointer font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900 ${FOCUS_RING}`}>
                      Encounters tab
                    </button>
                  ) : "Encounters tab"}{" "}
                  to match your rival&apos;s exact team
                </>
              ) : (
                <>Log your starter {isParallel ? "on the left" : "below"} to match your rival&apos;s exact team</>
              )}
            </span>
          )}
        </div>
        {filterToggles.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {filterToggles.map((t) => (
              <label key={t.label} className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
                <input type="checkbox" checked={t.checked} onChange={(e) => t.onChange(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500" />
                {t.label}
              </label>
            ))}
          </div>
        )}
      </div>

      {bossGroups.map((grp) => (
        <div key={grp.key} className={grp.beaten ? (isCompact ? "mt-3 border-t border-slate-200 pt-2.5" : "mt-4 border-t border-slate-200 pt-3.5") : ""}>
          {grp.list.length > 0 ? (
            <>
              <button type="button" onClick={grp.toggle} aria-expanded={grp.open} className={`${grp.open ? "mb-2" : ""} inline-flex cursor-pointer items-center gap-1.5 rounded text-xs font-semibold tracking-wider text-slate-500 uppercase transition hover:text-slate-800 ${FOCUS_RING}`}>
                {grp.open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{grp.label}</span>
              </button>
              {grp.open && (
                <div className={gridClass}>
                  {grp.list.map((boss) => (
                    <BossCard key={boss.id} bundle={bundle} bossId={boss.id} trainer={boss.trainer} isBeaten={grp.beaten} isNext={!grp.beaten && highlightedBossId === boss.id} isCompact={isCompact} isParallel={isParallel} levelInfo={getBossLevelBadge(boss.trainer, run.rules, dexIndex)} onOpenTab={onOpenTab} onToggleTrainerBeaten={onToggleTrainerBeaten} />
                  ))}
                </div>
              )}
            </>
          ) : grp.emptyText && (
            <p className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 text-center text-xs font-medium text-emerald-800">{grp.emptyText}</p>
          )}
        </div>
      ))}
    </Card>
  );
}
