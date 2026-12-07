import { memo, type ReactElement } from "react";
import { Award, Backpack, Calculator, MapPin, Pencil, Shield, Sparkles, Star, Swords } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import {
  formatStatName,
  formatTrainerDisplayName,
  getNextBoss,
  isBossVictoryPromptEligible,
  type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, StatSpread, TrainerPokemon } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";

export interface TrainerViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  trainerId: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForTrainer?: (trainerId: string, partyIndex?: number) => void;
  onEditBossTeam?: (trainerId: string) => void;
}

const STAT_ABBREVIATIONS = STAT_KEYS.map((key) => ({ key, label: STAT_SHORT_LABELS[key] }));
const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";

function hasNonZeroSpread(spread: StatSpread | null): spread is StatSpread {
  return Boolean(spread && STAT_ABBREVIATIONS.some(({ key }) => spread[key] !== 0));
}

function resolveName(record: Record<string, { name: string }>, slug: string | null): string | null {
  return slug ? (record[slug]?.name ?? titleCaseSlug(slug)) : null;
}

function formatNatureLabel(natureSlug: string, bundle: GameBundle): string {
  const entry = bundle.natures[natureSlug];
  if (!entry) return titleCaseSlug(natureSlug);
  if (entry.increased_stat && entry.decreased_stat) {
    return `${entry.name} (+${formatStatName(entry.increased_stat)} / -${formatStatName(entry.decreased_stat)})`;
  }
  return `${entry.name} (Neutral)`;
}

function StatSpreadRow({ label, spread }: { label: string; spread: StatSpread }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
      <span className="font-semibold tracking-wide text-slate-500 uppercase">{label}:</span>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
        {STAT_ABBREVIATIONS.map((stat) => (
          <span key={stat.key}>
            <span className="text-slate-400">{stat.label}</span>{" "}
            <span className="font-medium text-slate-700">{spread[stat.key]}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function PartyPokemonCard({
  mon,
  bundle,
  isCompact,
  onOpenTab,
  onOpenCalc,
}: {
  mon: TrainerPokemon;
  bundle: GameBundle;
  isCompact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenCalc?: () => void;
}): ReactElement {
  const pokemon = bundle.pokemon[mon.pokemon_id];
  const displayName = pokemon?.display_name ?? titleCaseSlug(mon.pokemon_id);
  const abilityLabel = resolveName(bundle.abilities, mon.ability);
  const itemLabel = resolveName(bundle.items, mon.held_item);
  const natureLabel = mon.nature ? formatNatureLabel(mon.nature, bundle) : null;
  const visibleMoves = mon.moves.slice(0, 4);
  const showIvs = hasNonZeroSpread(mon.ivs);
  const showEvs = hasNonZeroSpread(mon.evs);

  return (
    <article className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3" : "p-4"}`}>
      <div className={isCompact ? "space-y-2.5" : "space-y-3"}>
        <div className="flex items-start gap-3">
          {pokemon ? (
            <button
              type="button"
              onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
              aria-label={`Open ${displayName} details`}
              className={`shrink-0 rounded-lg border border-slate-200/80 bg-slate-50 p-1 transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}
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
                onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
                className={`truncate text-left text-base font-bold text-slate-900 transition hover:text-indigo-600 ${FOCUS_RING}`}
              >
                {displayName}
              </button>
              <div className="flex shrink-0 items-center gap-1.5">
                {onOpenCalc && (
                  <button
                    type="button"
                    onClick={onOpenCalc}
                    title={`Open Damage Calc vs ${displayName}`}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
                  >
                    <Calculator className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                    Calc
                  </button>
                )}
                <span className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                  Lv. {mon.level}
                </span>
              </div>
            </div>

            {pokemon && pokemon.types.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {pokemon.types.map((typeSlug) => (
                  <TypeBadge
                    key={typeSlug}
                    type={typeSlug}
                    onClick={() =>
                      onOpenTab("type", typeSlug, resolveName(bundle.types, typeSlug) ?? typeSlug)
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {(abilityLabel || itemLabel || natureLabel) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {mon.ability && abilityLabel && (
              <button
                type="button"
                onClick={() => onOpenTab("ability", mon.ability!, abilityLabel)}
                className={`inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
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
                className={`inline-flex items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-2 py-1 text-xs text-amber-900 transition hover:border-amber-300 hover:bg-amber-100/80 ${FOCUS_RING}`}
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
                const moveName = moveEntry?.name ?? titleCaseSlug(moveSlug);
                return (
                  <button
                    key={`${moveSlug}-${idx}`}
                    type="button"
                    onClick={() => onOpenTab("move", moveSlug, moveName)}
                    className={`flex cursor-pointer flex-col gap-1 rounded-lg border border-slate-200/90 bg-slate-50/60 px-2.5 py-2 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 sm:grid sm:grid-cols-[minmax(0,1fr)_4.75rem_1.75rem_3.75rem] sm:items-center sm:gap-2 sm:py-1.5 ${FOCUS_RING}`}
                  >
                    <div className="flex w-full items-center justify-between gap-2 sm:contents">
                      <span className="min-w-0 truncate text-left text-xs leading-snug font-semibold text-slate-800">
                        {moveName}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5 sm:contents">
                        <span className="flex justify-start">
                          {moveEntry && <TypeBadge type={moveEntry.type} size="xs" />}
                        </span>
                        <span className="flex justify-start">
                          {moveEntry && <CategoryBadge category={moveEntry.category} />}
                        </span>
                      </div>
                    </div>
                    <span className="flex items-center gap-2 text-[10px] leading-tight font-medium text-slate-500 tabular-nums sm:flex-col sm:items-start sm:gap-0">
                      <span>{moveEntry?.power != null ? `Pow ${moveEntry.power}` : "Pow —"}</span>
                      <span className="sm:hidden">·</span>
                      <span>
                        {moveEntry?.accuracy != null ? `Acc ${moveEntry.accuracy}%` : "Acc —"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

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
function TrainerViewImpl({
  bundle,
  dexIndex,
  run,
  trainerId,
  onOpenTab,
  onToggleTrainerBeaten,
  onOpenCalcForTrainer,
  onEditBossTeam,
}: TrainerViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const trainer = bundle.trainers[trainerId];
  if (!trainer) {
    return (
      <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900">Trainer not found</h1>
        <p className="mt-1 text-sm text-slate-500">
          Could not find trainer <code className="font-mono">{trainerId}</code> in{" "}
          {bundle.meta.name}.
        </p>
      </div>
    );
  }

  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const isNextBoss = getNextBoss(dexIndex, run.beatenTrainers)?.id === trainerId && !isBeaten;
  const specialtyLabel = resolveName(bundle.types, trainer.specialty_type);
  const displayName = formatTrainerDisplayName(trainer);

  const trainerLocation = trainer.location_id
    ? {
        id: trainer.location_id,
        name: bundle.locations[trainer.location_id]?.name ?? titleCaseSlug(trainer.location_id),
        isNavigable: Boolean(bundle.locations[trainer.location_id]),
      }
    : (() => {
        const found = Object.entries(bundle.locations).find(([, loc]) =>
          loc.trainer_ids.includes(trainerId),
        );
        return found ? { id: found[0], name: found[1].name, isNavigable: true } : null;
      })();

  const battleFormatLabel =
    trainer.battle_format === "doubles"
      ? "Doubles"
      : trainer.battle_format === "multi"
        ? "Multi Battle"
        : null;

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <header className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <TrainerSprite
              meta={bundle.meta}
              trainer={trainer}
              size={null}
              className="h-20 w-20 sm:h-[116px] sm:w-[116px]"
            />

            <div className="min-w-0 space-y-1.5 sm:space-y-2">
              <div>
                <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>
                  {displayName}
                </h1>
                {trainerLocation && (
                  <div className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {trainerLocation.isNavigable ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTab("location", trainerLocation.id, trainerLocation.name)
                        }
                        className={`cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 hover:underline ${FOCUS_RING}`}
                      >
                        {trainerLocation.name}
                      </button>
                    ) : (
                      <span className="font-medium text-slate-600">{trainerLocation.name}</span>
                    )}
                  </div>
                )}
              </div>

              {((trainer.specialty_type && specialtyLabel) ||
                (trainer.is_boss && trainer.level_cap !== null)) && (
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

              {(isNextBoss || trainer.badge_number !== null || battleFormatLabel) && (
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
                  {battleFormatLabel && (
                    <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">
                      {battleFormatLabel}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
            {onOpenCalcForTrainer && (
              <button
                type="button"
                onClick={() => onOpenCalcForTrainer(trainerId, 0)}
                className={`inline-flex min-h-[40px] flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:min-h-0 sm:flex-none ${FOCUS_RING}`}
              >
                <Calculator className="h-4 w-4 text-indigo-600" />
                <span className="truncate">Calc vs {displayName}</span>
              </button>
            )}
            <BeatenToggleButton
              resetKey={trainerId}
              isBeaten={isBeaten}
              onToggle={(next) => onToggleTrainerBeaten(trainerId, next)}
              variant="primary"
            />
          </div>
        </div>

        {trainer.notes?.trim() && (
          <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600 sm:text-sm">
            {trainer.notes.trim()}
          </p>
        )}

        {isBeaten && isBossVictoryPromptEligible(trainer) && onEditBossTeam && (() => {
          const progress = run.beatenTrainers[trainerId];
          const loggedMembers = (progress?.teamLocationIds ?? [])
            .map((locId) => ({ locId, rec: run.encounters[locId] }))
            .filter(
              (item): item is { locId: string; rec: NonNullable<typeof item.rec> } =>
                Boolean(item.rec?.pokemonSlug),
            );
          return (
            <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  Winning Team:
                </span>
                {loggedMembers.length > 0 ? (
                  loggedMembers.map(({ locId, rec }) => {
                    const mon = bundle.pokemon[rec.pokemonSlug!];
                    const isMvp = progress?.mvpLocationId === locId;
                    const label =
                      rec.nickname.trim() ||
                      mon?.display_name ||
                      titleCaseSlug(rec.pokemonSlug!);
                    return (
                      <button
                        key={locId}
                        type="button"
                        onClick={() =>
                          onOpenTab(
                            "pokemon",
                            rec.pokemonSlug!,
                            mon?.display_name ?? titleCaseSlug(rec.pokemonSlug!),
                          )
                        }
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition hover:border-indigo-300 ${
                          isMvp
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-slate-200 bg-slate-50 text-slate-700"
                        } ${FOCUS_RING}`}
                      >
                        {mon && <PokemonBoxIcon pokemon={mon} />}
                        <span>{label}</span>
                        {isMvp && (
                          <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                        )}
                      </button>
                    );
                  })
                ) : (
                  <span className="text-xs text-slate-400">Not logged yet</span>
                )}
                {progress?.notes?.trim() && (
                  <span className="text-xs text-slate-500 italic">
                    — {progress.notes.trim()}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onEditBossTeam(trainerId)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 sm:self-auto ${FOCUS_RING}`}
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>{loggedMembers.length > 0 ? "Edit Team" : "Log Team"}</span>
              </button>
            </div>
          );
        })()}
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">
          Party ({trainer.party.length})
        </h2>

        {trainer.party.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 shadow-xs">
            No party Pokémon listed for this trainer.
          </div>
        ) : (
          <div className={`grid grid-cols-1 md:grid-cols-2 ${isCompact ? "gap-3" : "gap-4"}`}>
            {trainer.party.map((mon, idx) => (
              <PartyPokemonCard
                key={`${mon.pokemon_id}-${idx}`}
                mon={mon}
                bundle={bundle}
                isCompact={isCompact}
                onOpenTab={onOpenTab}
                onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(trainerId, idx) : undefined}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const TrainerView = memo(TrainerViewImpl);
