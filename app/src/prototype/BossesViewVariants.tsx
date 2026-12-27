/**
 * THROWAWAY PROTOTYPE — Wayfinder #51 BossesView Variants (A, B, C)
 *   - A · Split Gauntlet Sheet: toolbar folded into left rail, single-sheet right Prep Desk with recessed opponent well
 *   - B · Horizontal Timeline + Full-Width War Room: top horizontal boss checkpoint scroller, 100% width War Room below
 *   - C · Dense Checkpoint List + Party-vs-Cap Matchup Sheet: ultra-dense text-first rail + pinned Active Party vs Cap strip
 */
import { useMemo, useState, type ReactElement } from "react";
import {
  ArrowLeft,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Shield,
  Skull,
  Swords,
} from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import {
  formatBossCardTitle,
  getBossLocationSubtitle,
  getBossTypeStyle,
} from "../components/BossesSection";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { TypeBadge } from "../components/TypeBadge";
import { FOCUS_RING } from "../components/ui";
import {
  formatTrainerDisplayName,
  getActiveLevelCapInfo,
  getBossLevelBadge,
  getDisplayedBossEntries,
  getNextBoss,
  resolveTrainerLocation,
  type BossDisplayEntry,
  type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { sortPartyByOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, TrainerEntry, TrainerPokemon } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

export interface LabBossesViewProps {
  variant: "A" | "B" | "C";
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForTrainer?: (trainerId: string, partyIndex?: number) => void;
  onWipedHere?: (trainerId: string) => void;
}

/**
 * Only type-specialist bosses (Gym Leaders / Elite Four with a specialty_type) receive a
 * vibrant Pokémon-type color spine; story roles (Rival, Evil Team, Story, Champion) use a
 * quiet neutral spine so rail color unambiguously denotes a Pokémon Type.
 */
function getBossSpineColor(trainer: Pick<TrainerEntry, "specialty_type" | "boss_category">): string {
  if (trainer.specialty_type?.trim()) {
    return getBossTypeStyle(trainer).badgeBg;
  }
  return "var(--ce-border)";
}

/**
 * Returns a concise boss role label ("Leader", "Rival", "Evil Team", "E4", "Champion",
 * "Story", or the trainer class fallback for other games' boss types like Kahuna/Totem).
 */
function getBossRoleMeta(
  trainer: Pick<TrainerEntry, "boss_category" | "trainer_class" | "badge_number">,
): { label: string; toneClass: string } {
  switch (trainer.boss_category) {
    case "gym":
      return { label: "Leader", toneClass: "lab-role-leader" };
    case "elite_four":
      return { label: "E4", toneClass: "lab-role-e4" };
    case "champion":
      return { label: "Champion", toneClass: "lab-role-champion" };
    case "rival":
      return { label: "Rival", toneClass: "lab-role-rival" };
    case "evil_team":
      return { label: "Evil Team", toneClass: "lab-role-evil" };
    case "story":
      return { label: "Story", toneClass: "lab-role-story" };
    default: {
      const cls = trainer.trainer_class?.trim() ?? "";
      if (/^gym leader$/i.test(cls) || trainer.badge_number != null) {
        return { label: "Leader", toneClass: "lab-role-leader" };
      }
      if (/^elite four$/i.test(cls)) {
        return { label: "E4", toneClass: "lab-role-e4" };
      }
      if (/^champion$/i.test(cls)) {
        return { label: "Champion", toneClass: "lab-role-champion" };
      }
      return { label: cls || "Boss", toneClass: "lab-role-story" };
    }
  }
}

/**
 * Color-coded soft tonal role marker shown consistently for every boss (Leader, Rival,
 * Evil Team, E4, Champion, etc.) — distinct in styling and placement from solid TypeBadges.
 */
function BossRoleMarker({
  trainer,
  size = "sm",
}: {
  trainer: Pick<TrainerEntry, "boss_category" | "trainer_class" | "badge_number">;
  size?: "xs" | "sm";
}): ReactElement {
  const { label, toneClass } = getBossRoleMeta(trainer);
  return (
    <span
      className={`lab-badge inline-flex shrink-0 items-center font-semibold whitespace-nowrap ${toneClass} ${
        size === "xs" ? "px-1.5 py-0 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
    >
      {label}
    </span>
  );
}

function LabOpponentCard({
  mon,
  bundle,
  isAce,
  isCompact,
  onOpenTab,
  onOpenCalc,
}: {
  mon: TrainerPokemon;
  bundle: GameBundle;
  isAce: boolean;
  isCompact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenCalc?: () => void;
}): ReactElement {
  const pokemon = bundle.pokemon[mon.pokemon_id];
  const displayName = pokemon?.display_name ?? titleCaseSlug(mon.pokemon_id);
  const abilityName = mon.ability ? (bundle.abilities[mon.ability]?.name ?? titleCaseSlug(mon.ability)) : null;
  const itemName = mon.held_item ? (bundle.items[mon.held_item]?.name ?? titleCaseSlug(mon.held_item)) : null;

  return (
    <div className={`lab-tile flex flex-col justify-between ${isCompact ? "p-2" : "p-2.5"}`}>
      <div className="flex items-start gap-2">
        <div className="lab-well flex h-12 w-12 shrink-0 items-center justify-center rounded-lg">
          {pokemon ? <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={44} /> : <span className="text-xs lab-muted">?</span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
              className="cursor-pointer truncate text-[13px] font-bold lab-text hover:lab-accent-text"
            >
              {displayName}
            </button>
            <div className="flex shrink-0 items-center gap-1">
              {isAce && <span className="lab-badge lab-status-missed px-1.5 py-0.2 text-[9px] font-bold uppercase">Ace</span>}
              <span className="lab-badge lab-status-party px-1.5 py-0.2 text-[10px] font-bold">Lv.{mon.level}</span>
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1">
            {pokemon?.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}
          </div>

          {(abilityName || itemName) && (
            <div className="mt-1 truncate text-[11px] lab-muted">
              {abilityName && <span>{abilityName}</span>}
              {abilityName && itemName && <span> · </span>}
              {itemName && <span>@ {itemName}</span>}
            </div>
          )}
        </div>
      </div>

      {/* 2x2 Move Grid */}
      {mon.moves.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-1">
          {mon.moves.slice(0, 4).map((moveSlug) => {
            const move = bundle.moves[moveSlug];
            const moveName = move?.name ?? titleCaseSlug(moveSlug);
            return (
              <button
                key={moveSlug}
                type="button"
                onClick={() => onOpenTab("move", moveSlug, moveName)}
                className="flex cursor-pointer items-center justify-between gap-1 rounded-md border lab-border bg-[var(--ce-surface-2)] px-1.5 py-1 text-left text-[11px] font-medium lab-text transition hover:border-[var(--ce-accent-border)]"
              >
                <span className="truncate">{moveName}</span>
                {move?.type && <TypeBadge type={move.type} size="xs" />}
              </button>
            );
          })}
        </div>
      )}

      {onOpenCalc && (
        <div className="mt-2 flex justify-end border-t lab-border pt-1.5">
          <button
            type="button"
            onClick={onOpenCalc}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold lab-accent-text hover:underline"
          >
            <Calculator className="h-3 w-3" />
            <span>Calc vs {displayName}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function LabBossesView({
  variant,
  bundle,
  dexIndex,
  run,
  onOpenTab,
  onToggleTrainerBeaten,
  onOpenCalcForTrainer,
  onWipedHere,
}: LabBossesViewProps): ReactElement {
  const { isCompact, settings, setShowLeagueBosses, setShowStoryBattles } = useSettingsStore();
  const [listFilter, setListFilter] = useState<"all" | "remaining">("all");
  const [selectedBossId, setSelectedBossId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const displayedBosses = useMemo(
    () => getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: settings.showLeagueBosses, showStoryBattles: settings.showStoryBattles }),
    [bundle, dexIndex, run, settings.showLeagueBosses, settings.showStoryBattles],
  );
  const levelCapInfo = useMemo(() => getActiveLevelCapInfo(bundle, dexIndex, run), [bundle, dexIndex, run]);
  const nextBoss = useMemo(() => getNextBoss(dexIndex, run.beatenTrainers, { bundle, run }), [bundle, dexIndex, run]);
  const upcomingBosses = useMemo(() => displayedBosses.filter((e) => !run.beatenTrainers[e.id]?.beaten), [displayedBosses, run.beatenTrainers]);
  const defeatedCount = displayedBosses.length - upcomingBosses.length;
  const defeatedPct = displayedBosses.length > 0 ? Math.round((defeatedCount / displayedBosses.length) * 100) : 0;

  const highlightedBossId = useMemo(() => {
    const isE4 = (t: TrainerEntry) => t.boss_category === "elite_four" || t.trainer_class === "Elite Four";
    const capEntry = levelCapInfo ? upcomingBosses.find((e) => e.id === levelCapInfo.trainerId) : undefined;
    const firstE4 = upcomingBosses.find((e) => isE4(e.trainer));
    if (capEntry && !(isE4(capEntry.trainer) && firstE4 && firstE4.id !== capEntry.id)) return capEntry.id;
    if (nextBoss && upcomingBosses.some((e) => e.id === nextBoss.id)) return nextBoss.id;
    return upcomingBosses[0]?.id ?? null;
  }, [levelCapInfo, nextBoss, upcomingBosses]);

  const visibleBosses = useMemo<BossDisplayEntry[]>(
    () => (listFilter === "remaining" ? upcomingBosses : displayedBosses),
    [displayedBosses, listFilter, upcomingBosses],
  );

  const activeBoss = useMemo<BossDisplayEntry | null>(() => {
    if (selectedBossId) {
      const hit = visibleBosses.find((b) => b.id === selectedBossId);
      if (hit) return hit;
    }
    if (highlightedBossId) {
      const hit = visibleBosses.find((b) => b.id === highlightedBossId);
      if (hit) return hit;
    }
    return visibleBosses[0] ?? displayedBosses[0] ?? null;
  }, [displayedBosses, highlightedBossId, selectedBossId, visibleBosses]);

  const activeIdx = activeBoss ? visibleBosses.findIndex((b) => b.id === activeBoss.id) : -1;
  const prevBoss = activeIdx > 0 ? visibleBosses[activeIdx - 1] : null;
  const nextRailBoss = activeIdx >= 0 && activeIdx < visibleBosses.length - 1 ? visibleBosses[activeIdx + 1] : null;

  const partyMons = useMemo(() => {
    const list = Object.entries(run.encounters)
      .filter(([, rec]) => rec.outcome === "caught" && rec.status === "party" && rec.pokemonSlug && bundle.pokemon[rec.pokemonSlug])
      .map(([locationId, record]) => ({ locationId, record, pokemon: bundle.pokemon[record.pokemonSlug!] }));
    return sortPartyByOrder(list, run.partyOrder);
  }, [bundle.pokemon, run.encounters, run.partyOrder]);

  if (!activeBoss) {
    return (
      <div className="lab-sheet p-8 text-center text-sm lab-muted">
        No boss battles configured for this game.
      </div>
    );
  }

  const trainer = activeBoss.trainer;
  const isBeaten = Boolean(run.beatenTrainers[activeBoss.id]?.beaten);
  const isNext = !isBeaten && highlightedBossId === activeBoss.id;
  const displayName = formatTrainerDisplayName(trainer);
  const locationSub = getBossLocationSubtitle(bundle, trainer);
  const resolvedLoc = resolveTrainerLocation(bundle, dexIndex, activeBoss.id, trainer);
  const spineColor = getBossSpineColor(trainer);
  const activeBossLevelInfo = getBossLevelBadge(trainer, run.rules, dexIndex);

  const aceIndex = useMemo(() => {
    if (trainer.party.length === 0) return -1;
    let best = 0;
    for (let i = 1; i < trainer.party.length; i += 1) {
      if (trainer.party[i].level >= trainer.party[best].level) best = i;
    }
    return best;
  }, [trainer.party]);

  const filterChips = (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="lab-seg-track inline-flex items-center gap-0.5">
        {(["all", "remaining"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setListFilter(f)}
            className={`cursor-pointer px-2 py-0.5 text-[11px] font-semibold ${listFilter === f ? "lab-seg-active" : "lab-seg-idle"}`}
          >
            {f === "all" ? "All" : "Rem"}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setShowLeagueBosses(!settings.showLeagueBosses)}
        className={`lab-badge cursor-pointer px-2 py-0.5 text-[11px] font-semibold border transition ${
          settings.showLeagueBosses ? "lab-status-party" : "lab-status-open"
        }`}
      >
        E4
      </button>
      <button
        type="button"
        onClick={() => setShowStoryBattles(!settings.showStoryBattles)}
        className={`lab-badge cursor-pointer px-2 py-0.5 text-[11px] font-semibold border transition ${
          settings.showStoryBattles ? "lab-status-party" : "lab-status-open"
        }`}
      >
        Story
      </button>
    </div>
  );

  /* --------------------------------------------------------------------------
     VARIANT B · Horizontal Gauntlet Timeline + Full-Width War Room
     -------------------------------------------------------------------------- */
  if (variant === "B") {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        {/* Top Horizontal Gauntlet Timeline Strip */}
        <div className="lab-well shrink-0 rounded-none border-x-0 p-2 md:rounded-xl md:border-x">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <span className="lab-eyebrow">Gauntlet Timeline</span>
              <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold">
                {defeatedCount}/{displayedBosses.length} · {defeatedPct}%
              </span>
            </div>
            {filterChips}
          </div>

          <div className="lab-scroll flex gap-2 overflow-x-auto pb-1">
            {visibleBosses.map((boss, idx) => {
              const selected = activeBoss.id === boss.id;
              const beaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
              const bossNext = !beaten && highlightedBossId === boss.id;
              const bossSpine = getBossSpineColor(boss.trainer);
              const lvl = getBossLevelBadge(boss.trainer, run.rules, dexIndex);

              return (
                <button
                  key={boss.id}
                  type="button"
                  onClick={() => setSelectedBossId(boss.id)}
                  className={`lab-tile relative flex w-[132px] shrink-0 cursor-pointer flex-col overflow-hidden text-left transition ${
                    selected ? "lab-tile-selected" : ""
                  }`}
                >
                  <span aria-hidden="true" className="h-1 w-full" style={{ backgroundColor: bossSpine }} />
                  <div className="flex items-center gap-2 p-2">
                    <TrainerSprite meta={bundle.meta} trainer={boss.trainer} size={34} className="!rounded-md shrink-0" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-semibold lab-muted tabular-nums">
                          {boss.trainer.badge_number != null ? `#${boss.trainer.badge_number}` : `${idx + 1}.`}
                        </span>
                        {beaten ? (
                          <Check className="h-3 w-3 text-emerald-500" />
                        ) : bossNext ? (
                          <span className="lab-badge bg-[var(--ce-accent)] px-1 py-0 text-[9px] font-bold text-white uppercase">
                            Next
                          </span>
                        ) : null}
                      </div>
                      <div className={`truncate text-xs font-bold ${beaten ? "lab-muted line-through" : "lab-text"}`}>
                        {formatBossCardTitle(bundle, boss.trainer)}
                      </div>
                      {lvl && (
                        <div className="text-[10px] font-semibold lab-muted tabular-nums">
                          {lvl.kind === "cap" ? "Cap" : "Ace"} {lvl.level}
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Full-Width Boss War Room Sheet */}
        <div className="lab-sheet lab-sheet-bleed-mobile flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b lab-border bg-[var(--ce-surface-2)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="h-12 w-1 shrink-0 rounded-sm" style={{ backgroundColor: spineColor }} />
              <TrainerSprite meta={bundle.meta} trainer={trainer} size={52} className="!rounded-lg shrink-0" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-base font-bold lab-text md:text-lg">{displayName}</h2>
                  <BossRoleMarker trainer={trainer} />
                  {trainer.specialty_type && <TypeBadge type={trainer.specialty_type.trim().toLowerCase()} size="sm" />}
                  {isNext && <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold uppercase">Up Next</span>}
                  {activeBossLevelInfo && (
                    <span className="lab-badge lab-status-open px-1.5 py-0.5 text-[11px] font-bold">
                      {activeBossLevelInfo.kind === "cap" ? "Cap" : "Ace"} Lv.{activeBossLevelInfo.level}
                    </span>
                  )}
                </div>
                {locationSub && (
                  <div className="mt-0.5 flex items-center gap-1 text-xs lab-muted">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{locationSub}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenCalcForTrainer && (
                <button
                  type="button"
                  onClick={() => onOpenCalcForTrainer(activeBoss.id, 0)}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 lab-btn px-2.5 text-xs font-semibold ${FOCUS_RING}`}
                >
                  <Calculator className="h-3.5 w-3.5 lab-accent-text" />
                  <span>Calc vs Boss</span>
                </button>
              )}
              <BeatenToggleButton resetKey={activeBoss.id} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(activeBoss.id, next)} variant="primary" />
              {!isBeaten && !run.endedRun && onWipedHere && (
                <button
                  type="button"
                  onClick={() => onWipedHere(activeBoss.id)}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1 lab-btn-danger px-2.5 text-xs font-semibold ${FOCUS_RING}`}
                >
                  <Skull className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Wiped</span>
                </button>
              )}
            </div>
          </div>

          <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-4">
            <div className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 ${isCompact ? "gap-2" : "gap-2.5"}`}>
              {trainer.party.map((mon, idx) => (
                <LabOpponentCard
                  key={`${activeBoss.id}-${mon.pokemon_id}-${idx}`}
                  mon={mon}
                  bundle={bundle}
                  isAce={idx === aceIndex}
                  isCompact={isCompact}
                  onOpenTab={onOpenTab}
                  onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(activeBoss.id, idx) : undefined}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT C · Dense Checkpoint List + Party-vs-Cap Matchup Sheet
     -------------------------------------------------------------------------- */
  if (variant === "C") {
    const bossCap = activeBossLevelInfo?.level ?? null;

    return (
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-3 md:grid-cols-[248px_minmax(0,1fr)]">
        {/* Left: Ultra-Dense Text-First Checkpoint Rail */}
        <div className={`${mobileDetailOpen ? "hidden md:flex" : "flex"} lab-sheet lab-sheet-bleed-mobile min-h-0 flex-col overflow-hidden`}>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b lab-border bg-[var(--ce-surface-2)] px-2.5 py-2">
            {filterChips}
          </div>
          <ul className="lab-scroll min-h-0 flex-1 divide-y divide-[var(--lab-divider)] overflow-y-auto overscroll-contain">
            {visibleBosses.map((boss, idx) => {
              const selected = activeBoss.id === boss.id;
              const beaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
              const bossNext = !beaten && highlightedBossId === boss.id;
              const bossSpine = getBossSpineColor(boss.trainer);
              const lvl = getBossLevelBadge(boss.trainer, run.rules, dexIndex);

              return (
                <li
                  key={boss.id}
                  onClick={() => {
                    setSelectedBossId(boss.id);
                    setMobileDetailOpen(true);
                  }}
                  className={`lab-ledger-row flex cursor-pointer items-center gap-2 pr-2.5 pl-0 py-1.5 ${
                    selected ? "bg-[var(--ce-accent-soft)]" : ""
                  }`}
                >
                  <span aria-hidden="true" className="w-1 self-stretch shrink-0" style={{ backgroundColor: bossSpine }} />
                  <span className="w-5 shrink-0 text-right text-[10px] font-bold lab-muted tabular-nums">
                    {boss.trainer.badge_number ?? idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className={`truncate text-xs font-bold ${beaten ? "lab-muted line-through" : "lab-text"}`}>
                        {formatBossCardTitle(bundle, boss.trainer)}
                      </span>
                      {bossNext && (
                        <span className="lab-badge bg-[var(--ce-accent)] px-1 text-[9px] font-bold text-white uppercase">
                          Next
                        </span>
                      )}
                    </div>
                  </div>
                  {lvl && <span className="text-[11px] font-bold lab-muted tabular-nums">Lv.{lvl.level}</span>}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTrainerBeaten(boss.id, !beaten);
                    }}
                    className={`inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border ${
                      beaten ? "lab-status-box" : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-transparent hover:border-[var(--ce-accent)]"
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right: Matchup Prep Sheet + Pinned Party-vs-Cap Bar */}
        <div className={`${mobileDetailOpen ? "flex" : "hidden md:flex"} lab-sheet lab-sheet-bleed-mobile min-h-0 flex-col overflow-hidden`}>
          {/* Mobile back bar */}
          <div className="flex shrink-0 items-center justify-between border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2 md:hidden">
            <button
              type="button"
              onClick={() => setMobileDetailOpen(false)}
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold lab-accent-text"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>All Bosses</span>
            </button>
            <div className="flex items-center gap-1">
              <button type="button" disabled={!prevBoss} onClick={() => prevBoss && setSelectedBossId(prevBoss.id)} className="lab-btn p-1 disabled:opacity-40">
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button type="button" disabled={!nextRailBoss} onClick={() => nextRailBoss && setSelectedBossId(nextRailBoss.id)} className="lab-btn p-1 disabled:opacity-40">
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Compact Boss Header */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b lab-border px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <TrainerSprite meta={bundle.meta} trainer={trainer} size={42} className="!rounded-lg shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-sm font-bold lab-text md:text-base">{displayName}</h2>
                  <BossRoleMarker trainer={trainer} size="xs" />
                  {trainer.specialty_type && <TypeBadge type={trainer.specialty_type.trim().toLowerCase()} size="xs" />}
                  {bossCap != null && (
                    <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold">Cap {bossCap}</span>
                  )}
                </div>
                {locationSub && <div className="truncate text-[11px] lab-muted">{locationSub}</div>}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenCalcForTrainer && (
                <button
                  type="button"
                  onClick={() => onOpenCalcForTrainer(activeBoss.id, 0)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 lab-btn-accent px-2.5 text-xs font-semibold"
                >
                  <Calculator className="h-3.5 w-3.5" />
                  <span>Calc</span>
                </button>
              )}
              <BeatenToggleButton resetKey={activeBoss.id} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(activeBoss.id, next)} variant="primary" />
            </div>
          </div>

          {/* Opponent Party */}
          <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            <div className="grid grid-cols-1 gap-2 lg:grid-cols-2 xl:grid-cols-3">
              {trainer.party.map((mon, idx) => (
                <LabOpponentCard
                  key={`${activeBoss.id}-${mon.pokemon_id}-${idx}`}
                  mon={mon}
                  bundle={bundle}
                  isAce={idx === aceIndex}
                  isCompact
                  onOpenTab={onOpenTab}
                  onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(activeBoss.id, idx) : undefined}
                />
              ))}
            </div>
          </div>

          {/* Pinned Active Party vs Cap Matchup Strip */}
          <div className="shrink-0 border-t lab-border bg-[var(--ce-well)] px-3 py-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="lab-eyebrow">Your Party vs {formatBossCardTitle(bundle, trainer)}</span>
              {bossCap != null && (
                <span className="text-[11px] font-semibold lab-muted tabular-nums">Target Cap Lv.{bossCap}</span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {partyMons.map((m) => {
                const over = bossCap != null && m.record.level != null && m.record.level > bossCap;
                return (
                  <div key={m.locationId} className="lab-tile flex items-center gap-1.5 px-1.5 py-1">
                    <PokemonBoxIcon pokemon={m.pokemon} className="-my-1 shrink-0" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-[10px] font-bold lab-text">{m.record.nickname || m.pokemon.display_name}</div>
                      <div className={`text-[10px] font-bold tabular-nums ${over ? "text-rose-600" : "lab-muted"}`}>
                        Lv.{m.record.level ?? "?"}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* --------------------------------------------------------------------------
     VARIANT A · Split Gauntlet Sheet (Toolbar Folded into Rail + Recessed Prep Well)
     -------------------------------------------------------------------------- */
  return (
    <div className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(270px,0.78fr)_minmax(0,1.55fr)] ${isCompact ? "gap-0 md:gap-3" : "gap-0 md:gap-4"}`}>
      {/* Left Rail Sheet with Folded Progress & Filters */}
      <div className={`${mobileDetailOpen ? "hidden md:flex" : "flex"} lab-sheet lab-sheet-bleed-mobile min-h-0 flex-col overflow-hidden`}>
        <div className="shrink-0 space-y-2 border-b lab-border bg-[var(--ce-surface-2)] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold lab-text tabular-nums">
              <Swords className="h-3.5 w-3.5 lab-accent-text" />
              <span>{defeatedCount} / {displayedBosses.length} defeated</span>
            </div>
            <span className="lab-badge lab-status-party px-1.5 py-0.5 text-[10px] font-bold">{defeatedPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[var(--ce-border)]">
            <div className="h-full rounded-sm transition-[width] duration-300" style={{ width: `${defeatedPct}%`, backgroundColor: "var(--ce-accent)" }} />
          </div>
          <div className="flex items-center justify-between pt-0.5">{filterChips}</div>
        </div>

        <ul className="lab-scroll min-h-0 flex-1 divide-y divide-[var(--lab-divider)] overflow-y-auto overscroll-contain pb-6 md:pb-1">
          {visibleBosses.map((boss, idx) => {
            const selected = activeBoss.id === boss.id;
            const beaten = Boolean(run.beatenTrainers[boss.id]?.beaten);
            const bossNext = !beaten && highlightedBossId === boss.id;
            const bossSpine = getBossSpineColor(boss.trainer);
            const lvl = getBossLevelBadge(boss.trainer, run.rules, dexIndex);
            const loc = getBossLocationSubtitle(bundle, boss.trainer);

            return (
              <li
                key={boss.id}
                onClick={() => {
                  setSelectedBossId(boss.id);
                  setMobileDetailOpen(true);
                }}
                className={`lab-ledger-row flex cursor-pointer items-center gap-2.5 pr-3 pl-0 ${isCompact ? "py-2" : "py-2.5"} ${
                  selected ? "bg-[var(--ce-accent-soft)]" : ""
                }`}
              >
                <span aria-hidden="true" className="w-1 self-stretch shrink-0" style={{ backgroundColor: bossSpine }} />
                <TrainerSprite meta={bundle.meta} trainer={boss.trainer} size={isCompact ? 36 : 42} className="!rounded-lg shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold lab-muted tabular-nums">
                      {boss.trainer.badge_number != null ? `#${boss.trainer.badge_number}` : `${idx + 1}.`}
                    </span>
                    <span className={`truncate text-xs font-bold ${beaten ? "lab-muted line-through" : "lab-text"}`}>
                      {formatBossCardTitle(bundle, boss.trainer)}
                    </span>
                    <BossRoleMarker trainer={boss.trainer} size="xs" />
                    {bossNext && (
                      <span className="lab-badge bg-[var(--ce-accent)] px-1.5 py-0 text-[9px] font-bold text-white uppercase">
                        Next
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] lab-muted">
                    {boss.trainer.specialty_type && (
                      <TypeBadge type={boss.trainer.specialty_type.trim().toLowerCase()} size="xs" />
                    )}
                    {loc && <span className="truncate">{loc}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {lvl && (
                    <div className="text-right leading-tight tabular-nums">
                      <div className="text-[9px] font-semibold uppercase lab-muted">{lvl.kind}</div>
                      <div className="text-xs font-bold lab-text">Lv.{lvl.level}</div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTrainerBeaten(boss.id, !beaten);
                    }}
                    className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition ${
                      beaten ? "lab-status-box" : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-transparent hover:border-[var(--ce-accent)]"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Right Single-Sheet Prep Desk (No Nested Shadowed Cards) */}
      <div className={`${mobileDetailOpen ? "flex" : "hidden md:flex"} lab-sheet lab-sheet-bleed-mobile min-h-0 flex-col overflow-hidden`}>
        {/* Mobile Back Bar */}
        <div className="flex shrink-0 items-center justify-between border-b lab-border bg-[var(--ce-surface-2)] px-3 py-2 md:hidden">
          <button
            type="button"
            onClick={() => setMobileDetailOpen(false)}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold lab-accent-text"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Bosses ({defeatedCount}/{displayedBosses.length})</span>
          </button>
          <div className="flex items-center gap-1">
            <button type="button" disabled={!prevBoss} onClick={() => prevBoss && setSelectedBossId(prevBoss.id)} className="lab-btn p-1 disabled:opacity-40">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button type="button" disabled={!nextRailBoss} onClick={() => nextRailBoss && setSelectedBossId(nextRailBoss.id)} className="lab-btn p-1 disabled:opacity-40">
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tonal Boss Banner */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b lab-border bg-[var(--ce-surface-2)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={54} className="!rounded-xl shrink-0" />
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold lab-text md:text-lg">{displayName}</h2>
              {(resolvedLoc.locationName || locationSub) && (
                <div className="mt-0.5 flex items-center gap-1 text-xs lab-muted">
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span className="truncate">{locationSub ?? resolvedLoc.locationName}</span>
                </div>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <BossRoleMarker trainer={trainer} />
                {trainer.specialty_type && <TypeBadge type={trainer.specialty_type.trim().toLowerCase()} size="sm" />}
                {isNext && (
                  <span className="lab-badge lab-status-party inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold">
                    <Shield className="h-3 w-3" />Up Next
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenCalcForTrainer && (
              <button
                type="button"
                onClick={() => onOpenCalcForTrainer(activeBoss.id, 0)}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 lab-btn px-2.5 text-xs font-semibold ${FOCUS_RING}`}
              >
                <Calculator className="h-3.5 w-3.5 lab-accent-text" />
                <span>Calc vs Boss</span>
              </button>
            )}
            <BeatenToggleButton resetKey={activeBoss.id} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(activeBoss.id, next)} variant="primary" />
            {!isBeaten && !run.endedRun && onWipedHere && (
              <button
                type="button"
                onClick={() => onWipedHere(activeBoss.id)}
                className={`inline-flex h-8 cursor-pointer items-center gap-1 lab-btn-danger px-2.5 text-xs font-semibold ${FOCUS_RING}`}
              >
                <Skull className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Wiped</span>
              </button>
            )}
          </div>
        </div>

        {/* Embedded Recessed Opponent Party Well */}
        <div className="lab-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-4">
          <div className="lab-well p-2.5">
            <div className={`grid grid-cols-1 lg:grid-cols-2 ${trainer.party.length >= 5 ? "xl:grid-cols-3" : ""} ${isCompact ? "gap-2" : "gap-2.5"}`}>
              {trainer.party.map((mon, idx) => (
                <LabOpponentCard
                  key={`${activeBoss.id}-${mon.pokemon_id}-${idx}`}
                  mon={mon}
                  bundle={bundle}
                  isAce={idx === aceIndex}
                  isCompact={isCompact}
                  onOpenTab={onOpenTab}
                  onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(activeBoss.id, idx) : undefined}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
