import { memo, useState, type MouseEvent, type ReactElement } from "react";
import { Award, Backpack, Calculator, ChevronDown, MapPin, Pencil, Shield, Sparkles, Star, Swords } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, NotFoundCard, StatusPill } from "../components/ui";
import { formatTrainerDisplayName, getBossLevelBadge, getNextBoss, isBossVictoryPromptEligible, type DerivedDexIndex } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { formatNatureLabel as formatNatureEntry, STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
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

const STAT_ABBR = STAT_KEYS.map((key) => ({ key, label: STAT_SHORT_LABELS[key] }));
const hasNonZero = (s: StatSpread | null): s is StatSpread => Boolean(s && STAT_ABBR.some(({ key }) => s[key] !== 0));
const resolveName = (rec: Record<string, { name: string }>, slug: string | null): string | null =>
  slug ? (rec[slug]?.name ?? titleCaseSlug(slug)) : null;

function formatNatureLabel(natureSlug: string, bundle: GameBundle): string {
  const entry = bundle.natures[natureSlug];
  if (!entry) return titleCaseSlug(natureSlug);
  return formatNatureEntry(entry, STAT_SHORT_LABELS);
}

function StatSpreadRow({ label, spread }: { label: string; spread: StatSpread }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] leading-tight text-slate-600">
      <span className="font-semibold tracking-wide text-slate-500 uppercase">{label}:</span>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono tabular-nums">
        {STAT_ABBR.map((s) => (
          <span key={s.key}><span className="text-slate-400">{s.label}</span> <span className="font-medium text-slate-700">{spread[s.key]}</span></span>
        ))}
      </div>
    </div>
  );
}

export function PartyPokemonCard({ mon, bundle, isCompact, isAce = false, onOpenTab, onOpenCalc }: {
  mon: TrainerPokemon; bundle: GameBundle; isCompact: boolean; isAce?: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void; onOpenCalc?: () => void;
}): ReactElement {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const pokemon = bundle.pokemon[mon.pokemon_id];
  const displayName = pokemon?.display_name ?? titleCaseSlug(mon.pokemon_id);
  const abilityLabel = resolveName(bundle.abilities, mon.ability);
  const itemLabel = resolveName(bundle.items, mon.held_item);
  const natureLabel = mon.nature ? formatNatureLabel(mon.nature, bundle) : null;
  const visibleMoves = mon.moves.slice(0, 4);
  const showIvs = hasNonZero(mon.ivs);
  const showEvs = hasNonZero(mon.evs);
  const hasMetaChips = Boolean(abilityLabel || itemLabel || natureLabel);

  const handleCardClick = (e: MouseEvent<HTMLElement>): void => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    setMobileExpanded((prev) => !prev);
  };

  return (
    <Card
      as="article"
      compact
      onClick={handleCardClick}
      className={`flex cursor-pointer flex-col justify-between lg:cursor-default ${isAce ? "border-amber-200/90 ring-1 ring-amber-300/70" : ""} ${isCompact ? "!px-2.5 !py-2" : "!px-3 !py-2.5"}`}
    >
      <div className={`flex flex-col ${isCompact ? "gap-1.5" : "gap-2"}`}>
        <div className="flex items-center gap-2.5">
          {pokemon ? (
            <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)} aria-label={`Open ${displayName} details`}
              className={`shrink-0 rounded-md border border-slate-200/80 bg-slate-50 p-0.5 transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}>
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={44} />
            </button>
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
                className={`min-w-0 truncate text-left text-sm font-bold text-slate-900 transition hover:text-indigo-600 ${FOCUS_RING}`}>
                {displayName}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {onOpenCalc && (
                  <button type="button" onClick={onOpenCalc} title={`Open Damage Calc vs ${displayName}`}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}>
                    <Calculator className="h-3 w-3 text-indigo-600" aria-hidden="true" />
                    Calc
                  </button>
                )}
                <StatusPill tone="slate" size="xs" className="tabular-nums">Lv. {mon.level}</StatusPill>
              </div>
            </div>
            {((pokemon && pokemon.types.length > 0) || isAce) && (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {pokemon?.types.map((t) => (
                  <TypeBadge key={t} type={t} size="xs" onClick={() => onOpenTab("type", t, resolveName(bundle.types, t) ?? t)} />
                ))}
                {isAce && (
                  <span title="Boss Ace" className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-amber-800 uppercase">
                    <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500" aria-hidden="true" />
                    Ace
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className={`flex flex-wrap items-center gap-1 ${hasMetaChips ? "" : "lg:hidden"}`}>
          {mon.ability && abilityLabel && (
            <button type="button" onClick={() => onOpenTab("ability", mon.ability!, abilityLabel)}
              className={`inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}>
              <Sparkles className="h-2.5 w-2.5 text-slate-400" /><span className="font-medium">{abilityLabel}</span>
            </button>
          )}
          {mon.held_item && itemLabel && (
            <button type="button" onClick={() => onOpenTab("item", mon.held_item!, itemLabel)}
              className={`inline-flex items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 transition hover:border-amber-300 hover:bg-amber-100/80 ${FOCUS_RING}`}>
              <Backpack className="h-2.5 w-2.5 text-amber-600" />{itemLabel}
            </button>
          )}
          {natureLabel && <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700">{natureLabel}</span>}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMobileExpanded((prev) => !prev);
            }}
            aria-expanded={mobileExpanded}
            aria-label={mobileExpanded ? `Hide ${displayName} moves` : `Show ${displayName} moves`}
            className={`ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lg:hidden ${FOCUS_RING}`}
          >
            <Swords className="h-2.5 w-2.5 text-slate-400" aria-hidden="true" />
            <span>{visibleMoves.length > 0 ? `${visibleMoves.length} ${visibleMoves.length === 1 ? "move" : "moves"}` : "Moves"}</span>
            <ChevronDown className={`h-3 w-3 text-slate-400 transition-transform ${mobileExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>

        <div className={`space-y-1 ${mobileExpanded ? "block" : "hidden lg:block"}`}>
          <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            <span className="flex items-center gap-1"><Swords className="h-2.5 w-2.5" /><span>Moves</span></span>
            {visibleMoves.length > 0 && <span>Pow / Acc</span>}
          </div>
          {visibleMoves.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-200 px-2.5 py-1.5 text-xs text-slate-400">No moves recorded</p>
          ) : (
            <div className="grid grid-cols-1 gap-1">
              {visibleMoves.map((moveSlug, idx) => {
                const m = bundle.moves[moveSlug];
                const moveName = m?.name ?? titleCaseSlug(moveSlug);
                const powerText = m?.power != null ? String(m.power) : "—";
                const accText = m?.accuracy != null ? `${m.accuracy}%` : "—";
                return (
                  <button key={`${moveSlug}-${idx}`} type="button" onClick={() => onOpenTab("move", moveSlug, moveName)}
                    title={`${moveName} — Power ${powerText}, Accuracy ${accText}`}
                    className={`flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200/90 bg-slate-50/60 px-2 py-1 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 ${FOCUS_RING}`}>
                    <span className="min-w-0 flex-1 truncate text-xs leading-tight font-semibold text-slate-800">{moveName}</span>
                    {m && <TypeBadge type={m.type} size="xs" />}
                    {m && <CategoryBadge category={m.category} />}
                    <span className="w-[3.75rem] shrink-0 text-right text-[10px] leading-tight font-medium text-slate-500 tabular-nums">
                      {powerText} / {accText}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {(showIvs || showEvs) && (
        <div className={`mt-2 space-y-0.5 border-t border-slate-100 pt-1.5 ${mobileExpanded ? "block" : "hidden lg:block"}`}>
          {showIvs && mon.ivs && <StatSpreadRow label="IVs" spread={mon.ivs} />}
          {showEvs && mon.evs && <StatSpreadRow label="EVs" spread={mon.evs} />}
        </div>
      )}
    </Card>
  );
}

function TrainerViewImpl({ bundle, dexIndex, run, trainerId, onOpenTab, onToggleTrainerBeaten, onOpenCalcForTrainer, onEditBossTeam }: TrainerViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return <NotFoundCard entityLabel="Trainer" slug={trainerId} gameName={bundle.meta.name} />;

  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const isNextBoss = getNextBoss(dexIndex, run.beatenTrainers)?.id === trainerId && !isBeaten;
  const specialtyLabel = resolveName(bundle.types, trainer.specialty_type);
  const levelBadge = (trainer.is_boss || trainer.boss_category !== null) ? getBossLevelBadge(trainer, run.rules, dexIndex) : null;
  const displayName = formatTrainerDisplayName(trainer);
  const trainerLocation = trainer.location_id
    ? { id: trainer.location_id, name: bundle.locations[trainer.location_id]?.name ?? titleCaseSlug(trainer.location_id), isNavigable: Boolean(bundle.locations[trainer.location_id]) }
    : (() => {
        const found = Object.entries(bundle.locations).find(([, loc]) => loc.trainer_ids.includes(trainerId));
        return found ? { id: found[0], name: found[1].name, isNavigable: true } : null;
      })();
  const battleFormatLabel = trainer.battle_format === "doubles" ? "Doubles" : trainer.battle_format === "multi" ? "Multi Battle" : null;
  const progress = run.beatenTrainers[trainerId];
  const loggedMembers = (progress?.teamLocationIds ?? [])
    .map((locId) => ({ locId, rec: run.encounters[locId] }))
    .filter((item): item is { locId: string; rec: NonNullable<typeof item.rec> } => Boolean(item.rec?.pokemonSlug));

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <Card as="header" compact={isCompact}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={null} className="h-20 w-20 sm:h-[116px] sm:w-[116px]" />
            <div className="min-w-0 space-y-1.5 sm:space-y-2">
              <div>
                <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{displayName}</h1>
                {trainerLocation && (
                  <div className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {trainerLocation.isNavigable ? (
                      <button type="button" onClick={() => onOpenTab("location", trainerLocation.id, trainerLocation.name)}
                        className={`cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 hover:underline ${FOCUS_RING}`}>
                        {trainerLocation.name}
                      </button>
                    ) : <span className="font-medium text-slate-600">{trainerLocation.name}</span>}
                  </div>
                )}
              </div>

              {((trainer.specialty_type && specialtyLabel) || levelBadge !== null) && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {trainer.specialty_type && specialtyLabel && (
                    <TypeBadge type={trainer.specialty_type} onClick={() => onOpenTab("type", trainer.specialty_type!, specialtyLabel)} />
                  )}
                  {levelBadge !== null && (
                    <span className={`inline-flex items-baseline gap-1 text-sm tabular-nums ${levelBadge.kind === "cap" ? "font-extrabold text-slate-800" : "font-bold text-slate-700"}`}>
                      <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{levelBadge.kind === "cap" ? "Cap" : "Ace"}</span>Lv. {levelBadge.level}
                    </span>
                  )}
                </div>
              )}

              {(isNextBoss || trainer.badge_number !== null || battleFormatLabel) && (
                <div className="flex flex-wrap items-center gap-2">
                  {isNextBoss && <StatusPill tone="indigo"><Shield className="h-3 w-3" />Next Boss</StatusPill>}
                  {trainer.badge_number !== null && <StatusPill tone="amber"><Award className="h-3 w-3" />Badge #{trainer.badge_number}</StatusPill>}
                  {battleFormatLabel && <span className="inline-flex items-center rounded-md border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800">{battleFormatLabel}</span>}
                </div>
              )}
            </div>
          </div>

          <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
            {onOpenCalcForTrainer && (
              <button type="button" onClick={() => onOpenCalcForTrainer(trainerId, 0)}
                className={`inline-flex h-8 flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 sm:flex-none ${FOCUS_RING}`}>
                <Calculator className="h-3.5 w-3.5 text-indigo-600" /><span className="truncate">Calc vs {displayName}</span>
              </button>
            )}
            <BeatenToggleButton resetKey={trainerId} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(trainerId, next)} variant="primary" />
          </div>
        </div>

        {trainer.notes?.trim() && <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600 sm:text-sm">{trainer.notes.trim()}</p>}

        {isBeaten && isBossVictoryPromptEligible(trainer) && onEditBossTeam && (
          <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Winning Team:</span>
              {loggedMembers.length > 0 ? loggedMembers.map(({ locId, rec }) => {
                const mon = bundle.pokemon[rec.pokemonSlug!];
                const isMvp = progress?.mvpLocationId === locId;
                const label = rec.nickname.trim() || mon?.display_name || titleCaseSlug(rec.pokemonSlug!);
                return (
                  <button key={locId} type="button" onClick={() => onOpenTab("pokemon", rec.pokemonSlug!, mon?.display_name ?? titleCaseSlug(rec.pokemonSlug!))}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition hover:border-indigo-300 ${isMvp ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-700"} ${FOCUS_RING}`}>
                    {mon && <PokemonBoxIcon pokemon={mon} />}<span>{label}</span>{isMvp && <Star className="h-3 w-3 fill-amber-400 text-amber-500" />}
                  </button>
                );
              }) : <span className="text-xs text-slate-400">Not logged yet</span>}
              {progress?.notes?.trim() && <span className="text-xs text-slate-500 italic">— {progress.notes.trim()}</span>}
            </div>
            <button type="button" onClick={() => onEditBossTeam(trainerId)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 self-start rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 sm:self-auto ${FOCUS_RING}`}>
              <Pencil className="h-3 w-3" aria-hidden="true" /><span>{loggedMembers.length > 0 ? "Edit Team" : "Log Team"}</span>
            </button>
          </div>
        )}
      </Card>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">Party ({trainer.party.length})</h2>
        {trainer.party.length === 0 ? (
          <Card as="div" className="text-center text-sm text-slate-500">No party Pokémon listed for this trainer.</Card>
        ) : (
          <div className={`grid grid-cols-1 items-start md:grid-cols-2 lg:items-stretch ${isCompact ? "gap-2" : "gap-2.5"}`}>
            {trainer.party.map((mon, idx) => (
              <PartyPokemonCard key={`${trainerId}-${mon.pokemon_id}-${idx}`} mon={mon} bundle={bundle} isCompact={isCompact}
                onOpenTab={onOpenTab} onOpenCalc={onOpenCalcForTrainer ? () => onOpenCalcForTrainer(trainerId, idx) : undefined} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export const TrainerView = memo(TrainerViewImpl);
