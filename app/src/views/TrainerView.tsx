import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import {
  Award,
  Backpack,
  Calculator,
  Check,
  Shield,
  Sparkles,
  Swords,
} from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { formatStatName, formatTrainerDisplayName, getNextBoss } from "../data/dex";
import type { DerivedDexIndex } from "../data/dex";
import type {
  BattleFormat,
  GameBundle,
  StatSpread,
  TrainerPokemon,
} from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

export interface TrainerViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  trainerId: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForTrainer?: (trainerId: string, partyIndex?: number) => void;
}

const STAT_ABBREVIATIONS: Array<{ key: keyof StatSpread; label: string }> = [
  { key: "hp", label: "HP" },
  { key: "attack", label: "Atk" },
  { key: "defense", label: "Def" },
  { key: "sp_atk", label: "SpA" },
  { key: "sp_def", label: "SpD" },
  { key: "speed", label: "Spe" },
];

type StarParticleStyle = CSSProperties & {
  "--star-tx": string;
  "--star-ty": string;
  "--star-rot": string;
};

interface CelebrationStar {
  tx: string;
  ty: string;
  rot: string;
  delay: string;
  sizeClass: string;
  colorClass: string;
}

const CELEBRATION_STARS: CelebrationStar[] = [
  {
    tx: "-62px",
    ty: "-44px",
    rot: "-45deg",
    delay: "0ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-400",
  },
  {
    tx: "-28px",
    ty: "-58px",
    rot: "35deg",
    delay: "20ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-emerald-400",
  },
  {
    tx: "18px",
    ty: "-60px",
    rot: "-30deg",
    delay: "10ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-yellow-400",
  },
  {
    tx: "58px",
    ty: "-46px",
    rot: "50deg",
    delay: "30ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-indigo-400",
  },
  {
    tx: "74px",
    ty: "-8px",
    rot: "40deg",
    delay: "15ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-500",
  },
  {
    tx: "64px",
    ty: "38px",
    rot: "-55deg",
    delay: "35ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-emerald-500",
  },
  {
    tx: "24px",
    ty: "52px",
    rot: "45deg",
    delay: "25ms",
    sizeClass: "h-3 w-3",
    colorClass: "text-yellow-400",
  },
  {
    tx: "-22px",
    ty: "54px",
    rot: "-40deg",
    delay: "10ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-indigo-400",
  },
  {
    tx: "-64px",
    ty: "34px",
    rot: "60deg",
    delay: "40ms",
    sizeClass: "h-3 w-3",
    colorClass: "text-emerald-400",
  },
  {
    tx: "-74px",
    ty: "-10px",
    rot: "-50deg",
    delay: "20ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-400",
  },
];

function formatSlugLabel(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatBattleFormat(format: BattleFormat): string {
  return format === "doubles" ? "Doubles" : "Multi Battle";
}

function hasNonZeroSpread(spread: StatSpread | null): spread is StatSpread {
  if (!spread) {
    return false;
  }
  return STAT_ABBREVIATIONS.some(({ key }) => spread[key] !== 0);
}

function formatNatureLabel(natureSlug: string, bundle: GameBundle): string {
  const entry = bundle.natures[natureSlug];
  if (!entry) {
    return formatSlugLabel(natureSlug);
  }
  if (entry.increased_stat && entry.decreased_stat) {
    return `${entry.name} (+${formatStatName(entry.increased_stat)} / -${formatStatName(entry.decreased_stat)})`;
  }
  return `${entry.name} (Neutral)`;
}

function StatSpreadRow({
  label,
  spread,
}: {
  label: string;
  spread: StatSpread;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
      <span className="font-semibold tracking-wide text-slate-500 uppercase">
        {label}:
      </span>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
        {STAT_ABBREVIATIONS.map((stat) => (
          <span key={stat.key}>
            <span className="text-slate-400">{stat.label}</span>{" "}
            <span className="font-medium text-slate-700">
              {spread[stat.key]}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

function PartyPokemonCard({
  mon,
  bundle,
  onOpenTab,
}: {
  mon: TrainerPokemon;
  bundle: GameBundle;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const pokemon = bundle.pokemon[mon.pokemon_id];
  const displayName = pokemon?.display_name ?? formatSlugLabel(mon.pokemon_id);
  const abilityEntry = mon.ability ? bundle.abilities[mon.ability] : undefined;
  const abilityLabel = mon.ability
    ? (abilityEntry?.name ?? formatSlugLabel(mon.ability))
    : null;
  const itemEntry = mon.held_item ? bundle.items[mon.held_item] : undefined;
  const itemLabel = mon.held_item
    ? (itemEntry?.name ?? formatSlugLabel(mon.held_item))
    : null;
  const natureLabel = mon.nature
    ? formatNatureLabel(mon.nature, bundle)
    : null;

  const visibleMoves = mon.moves.slice(0, 4);
  const showIvs = hasNonZeroSpread(mon.ivs);
  const showEvs = hasNonZeroSpread(mon.evs);

  return (
    <article className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="space-y-3">
        {/* Card Header: Sprite, Name, Level, Types */}
        <div className="flex items-start gap-3">
          {pokemon ? (
            <button
              type="button"
              onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
              aria-label={`Open ${displayName} details`}
              className="shrink-0 rounded-lg border border-slate-200/80 bg-slate-50 p-1 transition hover:border-indigo-300 hover:bg-indigo-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={56} />
            </button>
          ) : (
            <div className="flex h-[66px] w-[66px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  onOpenTab("pokemon", mon.pokemon_id, displayName)
                }
                className="truncate text-left text-base font-bold text-slate-900 transition hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                {displayName}
              </button>
              <span className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                Lv. {mon.level}
              </span>
            </div>

            {pokemon && pokemon.types.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {pokemon.types.map((typeSlug) => {
                  const typeLabel =
                    bundle.types[typeSlug]?.name ?? formatSlugLabel(typeSlug);
                  return (
                    <TypeBadge
                      key={typeSlug}
                      type={typeSlug}
                      onClick={() => onOpenTab("type", typeSlug, typeLabel)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Metadata Pills: Ability, Held Item, Nature */}
        {(abilityLabel || itemLabel || natureLabel) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {mon.ability && abilityLabel && (
              <button
                type="button"
                onClick={() =>
                  onOpenTab("ability", mon.ability!, abilityLabel)
                }
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Sparkles className="h-3 w-3 text-slate-400" />
                <span className="text-slate-500">Ability:</span>
                <span className="font-medium">{abilityLabel}</span>
              </button>
            )}

            {mon.held_item && itemLabel && (
              <button
                type="button"
                onClick={() => onOpenTab("item", mon.held_item!, itemLabel)}
                className="inline-flex items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-2 py-1 text-xs text-amber-900 transition hover:border-amber-300 hover:bg-amber-100/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Backpack className="h-3 w-3 text-amber-600" />
                <span className="font-medium">{itemLabel}</span>
              </button>
            )}

            {natureLabel && (
              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700">
                {natureLabel}
              </span>
            )}
          </div>
        )}

        {/* Moves List */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            <Swords className="h-3 w-3" />
            <span>Moves</span>
          </div>

          {visibleMoves.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2 text-xs text-slate-400">
              No moves recorded
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5">
              {visibleMoves.map((moveSlug, idx) => {
                const moveEntry = bundle.moves[moveSlug];
                const moveName = moveEntry?.name ?? formatSlugLabel(moveSlug);
                const powerText =
                  moveEntry?.power !== null && moveEntry?.power !== undefined
                    ? `Pow ${moveEntry.power}`
                    : "Pow —";
                const accuracyText =
                  moveEntry?.accuracy !== null &&
                  moveEntry?.accuracy !== undefined
                    ? `Acc ${moveEntry.accuracy}%`
                    : "Acc —";

                return (
                  <button
                    key={`${moveSlug}-${idx}`}
                    type="button"
                    onClick={() => onOpenTab("move", moveSlug, moveName)}
                    className="grid grid-cols-[minmax(0,1fr)_4.5rem_1.75rem_3.75rem] items-center gap-2 rounded-lg border border-slate-200/90 bg-slate-50/60 px-2.5 py-1.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <span className="min-w-0 text-left text-xs leading-snug font-semibold text-slate-800">
                      {moveName}
                    </span>
                    <span className="flex justify-start">
                      {moveEntry && (
                        <TypeBadge type={moveEntry.type} size="xs" />
                      )}
                    </span>
                    <span className="flex justify-start">
                      {moveEntry && (
                        <CategoryBadge category={moveEntry.category} />
                      )}
                    </span>
                    <span className="flex flex-col items-start text-[10px] leading-tight font-medium text-slate-500 tabular-nums">
                      <span>{powerText}</span>
                      <span>{accuracyText}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Compact IVs / EVs Footer */}
      {(showIvs || showEvs) && (
        <div className="mt-3 space-y-1 border-t border-slate-100 pt-2.5">
          {showIvs && mon.ivs && <StatSpreadRow label="IVs" spread={mon.ivs} />}
          {showEvs && mon.evs && <StatSpreadRow label="EVs" spread={mon.evs} />}
        </div>
      )}
    </article>
  );
}

/**
 * Detailed trainer card view displaying boss metadata, beaten toggle, notes, and party breakdown.
 */
export function TrainerView({
  bundle,
  dexIndex,
  run,
  trainerId,
  onOpenTab,
  onToggleTrainerBeaten,
  onOpenCalcForTrainer,
}: TrainerViewProps): ReactElement {
  const [burstId, setBurstId] = useState<number | null>(null);
  const nextBurstIdRef = useRef(1);

  useEffect(() => {
    setBurstId(null);
  }, [trainerId]);

  useEffect(() => {
    if (burstId === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setBurstId(null);
    }, 800);
    return () => {
      window.clearTimeout(timer);
    };
  }, [burstId]);

  const trainer = bundle.trainers[trainerId];

  if (!trainer) {
    return (
      <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900">
          Trainer not found
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Could not find trainer <code className="font-mono">{trainerId}</code>{" "}
          in {bundle.meta.name}.
        </p>
      </div>
    );
  }

  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const nextBoss = getNextBoss(dexIndex, run.beatenTrainers);
  const isNextBoss = nextBoss?.id === trainerId && !isBeaten;
  const specialtyLabel = trainer.specialty_type
    ? (bundle.types[trainer.specialty_type]?.name ??
      formatSlugLabel(trainer.specialty_type))
    : null;

  const displayName = formatTrainerDisplayName(trainer);
  const showTypeAndCap = Boolean(
    (trainer.specialty_type && specialtyLabel) ||
      (trainer.is_boss && trainer.level_cap !== null),
  );
  const hasBattleFormatPill =
    trainer.battle_format === "doubles" || trainer.battle_format === "multi";
  const showTagPills =
    isNextBoss || trainer.badge_number !== null || hasBattleFormatPill;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header Card */}
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={116} />

            <div className="min-w-0 space-y-2">
              <h1 className="text-3xl font-bold tracking-tight text-slate-900">
                {displayName}
              </h1>

              {showTypeAndCap && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {trainer.specialty_type && specialtyLabel && (
                    <TypeBadge
                      type={trainer.specialty_type}
                      onClick={() =>
                        onOpenTab("type", trainer.specialty_type!, specialtyLabel)
                      }
                    />
                  )}

                  {trainer.is_boss && trainer.level_cap !== null && (
                    <span className="inline-flex items-baseline gap-1 text-sm font-extrabold text-slate-800 tabular-nums">
                      <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Cap
                      </span>
                      Lv. {trainer.level_cap}
                    </span>
                  )}
                </div>
              )}

              {showTagPills && (
                <div className="flex flex-wrap items-center gap-2">
                  {isNextBoss && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                      <Shield className="h-3 w-3" />
                      Next Boss
                    </span>
                  )}
                  {trainer.badge_number !== null && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      <Award className="h-3 w-3" />
                      Badge #{trainer.badge_number}
                    </span>
                  )}
                  {hasBattleFormatPill && (
                    <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">
                      {formatBattleFormat(trainer.battle_format)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {onOpenCalcForTrainer && (
              <button
                type="button"
                onClick={() => onOpenCalcForTrainer(trainerId, 0)}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Calculator className="h-4 w-4 text-indigo-600" />
                <span>Calc vs {displayName}</span>
              </button>
            )}

            <div className="relative inline-flex">
              {burstId !== null && (
                <div
                  key={burstId}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-visible"
                >
                  {CELEBRATION_STARS.map((star, idx) => (
                    <span
                      key={idx}
                      style={
                        {
                          "--star-tx": star.tx,
                          "--star-ty": star.ty,
                          "--star-rot": star.rot,
                          animationDelay: star.delay,
                        } as StarParticleStyle
                      }
                      className={`beaten-star-particle absolute top-1/2 left-1/2 ${star.sizeClass} ${star.colorClass}`}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        className="h-full w-full drop-shadow-xs"
                      >
                        <path d="M12 2.25l2.82 5.72 6.31.92-4.56 4.45 1.08 6.28L12 16.65l-5.65 2.97 1.08-6.28-4.56-4.45 6.31-.92L12 2.25z" />
                      </svg>
                    </span>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  if (!isBeaten) {
                    const id = nextBurstIdRef.current;
                    nextBurstIdRef.current += 1;
                    setBurstId(id);
                  } else {
                    setBurstId(null);
                  }
                  onToggleTrainerBeaten(trainerId, !isBeaten);
                }}
                aria-pressed={isBeaten}
                className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  burstId !== null ? "beaten-btn-pop" : ""
                } ${
                  isBeaten
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : "border-indigo-600 bg-indigo-600 text-white shadow-xs hover:bg-indigo-700"
                }`}
              >
                {isBeaten ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Beaten</span>
                  </>
                ) : (
                  <span>Mark as beaten</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Party Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">
            Party ({trainer.party.length})
          </h2>
        </div>

        {trainer.party.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            No party Pokémon listed for this trainer.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {trainer.party.map((mon, idx) => (
              <PartyPokemonCard
                key={`${mon.pokemon_id}-${idx}`}
                mon={mon}
                bundle={bundle}
                onOpenTab={onOpenTab}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
