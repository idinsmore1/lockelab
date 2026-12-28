import { memo, useState, type MouseEvent, type ReactElement } from "react";
import { Award, Backpack, Calculator, ChevronDown, MapPin, Shield, Sparkles, Star, Swords } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonSprite } from "../components/PokemonSprite";
import { TrainerSprite } from "../components/TrainerSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { WinningTeamStrip } from "../components/WinningTeamStrip";
import { Card, FOCUS_RING, HoverTooltip, NatureIcon, NotFoundCard, StatusPill, formatMoveTooltip } from "../components/ui";
import { formatTrainerDisplayName, getNextBoss, isBossVictoryPromptEligible, resolveTrainerLocation, type DerivedDexIndex } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { getGymBadgeIconUrl } from "../data/sprites";
import { formatNatureLabel as formatNatureEntry, STAT_KEYS, STAT_SHORT_LABELS } from "../data/stats";
import { useIsCompact } from "../state/settingsStore";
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

const BADGE_NOTE_RE = /^(.*?)\s*[—–-]\s*([A-Za-z]+ Badge)(?:\s+(.*))?$/;

function TrainerHeaderNotes({ notes, meta }: { notes: string; meta: GameBundle["meta"] }): ReactElement {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const match = BADGE_NOTE_RE.exec(notes);
  const badgeName = match?.[2] ?? null;
  const iconUrl = badgeName ? getGymBadgeIconUrl(meta, badgeName) : null;

  if (!match || !badgeName || !iconUrl || failedUrl === iconUrl) {
    return <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600 lab:border-[var(--ce-border)] lab:text-[var(--ce-text-muted)] sm:text-sm">{notes}</p>;
  }

  const prefix = match[1].trim();
  const suffix = match[3]?.trim() ?? "";

  return (
    <p className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600 lab:border-[var(--ce-border)] lab:text-[var(--ce-text-muted)] sm:text-sm">
      {prefix && <span>{prefix}</span>}
      <img
        src={iconUrl}
        alt={badgeName}
        title={badgeName}
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(iconUrl)}
        className="h-5 w-5 shrink-0 object-contain"
      />
      {suffix && <span>{suffix}</span>}
    </p>
  );
}

function formatNatureLabel(natureSlug: string, bundle: GameBundle): string {
  const entry = bundle.natures[natureSlug];
  if (!entry) return titleCaseSlug(natureSlug);
  return formatNatureEntry(entry, STAT_SHORT_LABELS);
}

function StatSpreadRow({ label, spread, dense = false }: { label: string; spread: StatSpread; dense?: boolean }): ReactElement {
  return (
    <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] leading-tight text-slate-600 lab:text-[var(--ce-text-muted)] ${dense ? "xl:flex-nowrap xl:gap-x-1 xl:text-[9.5px]" : ""}`}>
      <span className="shrink-0 font-semibold tracking-wide text-slate-500 uppercase lab:text-[var(--ce-text-muted)]">{label}:</span>
      <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono tabular-nums lab:font-sans ${dense ? "xl:flex-nowrap xl:gap-x-1" : ""}`}>
        {STAT_ABBR.map((s) => (
          <span key={s.key} className="whitespace-nowrap"><span className="text-slate-400 lab:text-[var(--ce-text-muted)]">{s.label}</span><span className={dense ? "xl:ml-0.5 ml-1 font-medium text-slate-700 lab:text-[var(--ce-text)]" : "ml-1 font-medium text-slate-700 lab:text-[var(--ce-text)]"}>{spread[s.key]}</span></span>
        ))}
      </div>
    </div>
  );
}

export function PartyPokemonCard({ mon, bundle, isCompact, isAce = false, dense = false, onOpenTab, onOpenCalc }: {
  mon: TrainerPokemon; bundle: GameBundle; isCompact: boolean; isAce?: boolean; dense?: boolean;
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
      className={`flex cursor-pointer flex-col justify-between lg:cursor-default ${isAce ? "border-amber-200/90 ring-1 ring-inset ring-amber-300/70" : ""} ${isCompact ? "!px-2.5 !py-2" : dense ? "!px-3 !py-2.5 xl:!px-2.5 xl:!py-2" : "!px-3 !py-2.5"}`}
    >
      <div className={`flex flex-col ${isCompact ? "gap-1.5" : dense ? "gap-2 xl:gap-1.5" : "gap-2"}`}>
        <div className={`flex items-center ${dense ? "gap-2.5 xl:gap-2" : "gap-2.5"}`}>
          {pokemon ? (
            <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)} aria-label={`Open ${displayName} details`}
              className={`ce-well shrink-0 cursor-pointer rounded-md p-0.5 transition hover:border-indigo-300 hover:bg-indigo-50/40 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] ${FOCUS_RING}`}>
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={52} className={dense ? "xl:!h-11 xl:!w-11" : ""} />
            </button>
          ) : (
            <div className="ce-well flex h-12 w-12 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-slate-500 lab:text-[var(--ce-text-muted)]">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, displayName)}
                className={`min-w-0 truncate text-left text-sm font-bold text-slate-900 transition hover:text-indigo-600 lab:text-[var(--ce-text)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}>
                {displayName}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {onOpenCalc && (
                  <button type="button" onClick={onOpenCalc} title={`Open Damage Calc vs ${displayName}`}
                    className={`ce-btn-secondary min-h-0 cursor-pointer gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}>
                    <Calculator className="h-3 w-3 text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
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
            <HoverTooltip heading={abilityLabel} text={bundle.abilities[mon.ability]?.short_effect}>
              <button type="button" onClick={() => onOpenTab("ability", mon.ability!, abilityLabel)}
                className={`ce-well inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lab:text-[var(--ce-text)] lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}>
                <Sparkles className="h-2.5 w-2.5 text-slate-400 lab:text-[var(--ce-text-muted)]" /><span className="font-medium">{abilityLabel}</span>
              </button>
            </HoverTooltip>
          )}
          {natureLabel && (
            <span className="ce-well inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-700 lab:text-[var(--ce-text)]">
              <NatureIcon className="h-2.5 w-2.5 shrink-0 text-emerald-600" />
              <span>{natureLabel}</span>
            </span>
          )}
          {mon.held_item && itemLabel && (
            <button type="button" onClick={() => onOpenTab("item", mon.held_item!, itemLabel)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 transition hover:border-amber-300 hover:bg-amber-100/80 ${FOCUS_RING}`}>
              <Backpack className="h-2.5 w-2.5 text-amber-600" />{itemLabel}
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMobileExpanded((prev) => !prev);
            }}
            aria-expanded={mobileExpanded}
            aria-label={mobileExpanded ? `Hide ${displayName} moves` : `Show ${displayName} moves`}
            className={`ce-well ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lab:text-[var(--ce-text-muted)] lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] lg:hidden ${FOCUS_RING}`}
          >
            <Swords className="h-2.5 w-2.5 text-slate-400 lab:text-[var(--ce-text-muted)]" aria-hidden="true" />
            <span>{visibleMoves.length > 0 ? `${visibleMoves.length} ${visibleMoves.length === 1 ? "move" : "moves"}` : "Moves"}</span>
            <ChevronDown className={`h-3 w-3 text-slate-400 transition-transform lab:text-[var(--ce-text-muted)] ${mobileExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>

        <div className={`space-y-1 ${mobileExpanded ? "block" : "hidden lg:block"}`}>
          <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-slate-400 uppercase lab:text-[var(--ce-text-muted)]">
            <span className="flex items-center gap-1"><Swords className="h-2.5 w-2.5" /><span>Moves</span></span>
            {visibleMoves.length > 0 && <span>Pow / Acc</span>}
          </div>
          {visibleMoves.length === 0 ? (
            <p className="ce-well rounded-md border-dashed px-2.5 py-1.5 text-xs text-slate-400 lab:text-[var(--ce-text-muted)]">No moves recorded</p>
          ) : (
            <div className="grid grid-cols-1 gap-1">
              {visibleMoves.map((moveSlug, idx) => {
                const m = bundle.moves[moveSlug];
                const moveName = m?.name ?? titleCaseSlug(moveSlug);
                const powerText = m?.power != null ? String(m.power) : "—";
                const accText = m?.accuracy != null ? `${m.accuracy}%` : "—";
                const moveTooltip = formatMoveTooltip(moveName, m);
                return (
                  <HoverTooltip key={`${moveSlug}-${idx}`} heading={moveTooltip.heading} text={moveTooltip.text} className="w-full">
                    <button type="button" onClick={() => onOpenTab("move", moveSlug, moveName)}
                      className={`ce-well flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] ${dense ? "py-1 xl:gap-1 xl:px-1.5 xl:py-0.5" : "py-1"} ${FOCUS_RING}`}>
                      <span className="min-w-0 flex-1 truncate text-xs leading-tight font-semibold text-slate-800 lab:text-[var(--ce-text)]">{moveName}</span>
                      {m && <TypeBadge type={m.type} size="xs" />}
                      {m && <CategoryBadge category={m.category} />}
                      <span className={`${dense ? "w-[3.75rem] xl:w-auto xl:min-w-[3.1rem]" : "w-[3.75rem]"} shrink-0 whitespace-nowrap text-right text-[10px] leading-tight font-medium text-slate-500 tabular-nums lab:text-[var(--ce-text-muted)]`}>
                        {powerText} / {accText}
                      </span>
                    </button>
                  </HoverTooltip>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {(showIvs || showEvs) && (
        <div className={`ce-well ${dense ? "mt-2 px-2 py-1.5 xl:mt-1.5 xl:px-1.5 xl:py-1" : "mt-2 px-2.5 py-1.5"} space-y-0.5 ${mobileExpanded ? "block" : "hidden lg:block"}`}>
          {showIvs && mon.ivs && <StatSpreadRow label="IVs" spread={mon.ivs} dense={dense} />}
          {showEvs && mon.evs && <StatSpreadRow label="EVs" spread={mon.evs} dense={dense} />}
        </div>
      )}
    </Card>
  );
}

function TrainerViewImpl({ bundle, dexIndex, run, trainerId, onOpenTab, onToggleTrainerBeaten, onOpenCalcForTrainer, onEditBossTeam }: TrainerViewProps): ReactElement {
  const isCompact = useIsCompact();
  const trainer = bundle.trainers[trainerId];
  if (!trainer) return <NotFoundCard entityLabel="Trainer" slug={trainerId} gameName={bundle.meta.name} />;

  const isBeaten = Boolean(run.beatenTrainers[trainerId]?.beaten);
  const isNextBoss = getNextBoss(dexIndex, run.beatenTrainers, { bundle, run })?.id === trainerId && !isBeaten;
  const specialtyLabel = resolveName(bundle.types, trainer.specialty_type);
  const displayName = formatTrainerDisplayName(trainer);
  const resolvedLoc = resolveTrainerLocation(bundle, dexIndex, trainerId, trainer);
  const trainerLocation = resolvedLoc.locationId && resolvedLoc.locationName
    ? { id: resolvedLoc.locationId, name: resolvedLoc.locationName, isNavigable: true }
    : trainer.location_id
      ? { id: trainer.location_id, name: titleCaseSlug(trainer.location_id), isNavigable: false }
      : null;
  const battleFormatLabel = trainer.battle_format === "doubles" ? "Doubles" : trainer.battle_format === "multi" ? "Multi Battle" : null;
  const progress = run.beatenTrainers[trainerId];

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <Card as="header" compact={isCompact}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <TrainerSprite meta={bundle.meta} trainer={trainer} size={null} className="h-20 w-20 sm:h-[116px] sm:w-[116px]" />
            <div className="min-w-0 space-y-1.5 sm:space-y-2">
              <div>
                <h1 className={`font-bold tracking-tight text-slate-900 lab:text-[var(--ce-text)] ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{displayName}</h1>
                {trainerLocation && (
                  <div className="mt-1 flex items-center gap-1.5 text-sm text-slate-500 lab:text-[var(--ce-text-muted)]">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)]" />
                    {trainerLocation.isNavigable ? (
                      <button type="button" onClick={() => onOpenTab("location", trainerLocation.id, trainerLocation.name)}
                        className={`cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 lab:text-[var(--ce-accent-text)] lab:hover:underline ${FOCUS_RING}`}>
                        {trainerLocation.name}
                      </button>
                    ) : <span className="font-medium text-slate-600 lab:text-[var(--ce-text-muted)]">{trainerLocation.name}</span>}
                  </div>
                )}
              </div>

              {trainer.specialty_type && specialtyLabel && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <TypeBadge type={trainer.specialty_type} onClick={() => onOpenTab("type", trainer.specialty_type!, specialtyLabel)} />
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
                className={`ce-btn-secondary h-8 flex-1 shrink-0 cursor-pointer gap-1.5 rounded-md px-3 text-xs font-semibold hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] sm:flex-none sm:min-h-0 ${FOCUS_RING}`}>
                <Calculator className="h-3.5 w-3.5 text-indigo-600 lab:text-[var(--ce-accent-text)]" /><span className="truncate">Calc vs {displayName}</span>
              </button>
            )}
            <BeatenToggleButton resetKey={trainerId} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(trainerId, next)} variant="primary" />
          </div>
        </div>

        {trainer.notes?.trim() && <TrainerHeaderNotes notes={trainer.notes.trim()} meta={bundle.meta} />}

        {isBeaten && isBossVictoryPromptEligible(trainer) && onEditBossTeam && (
          <WinningTeamStrip
            bundle={bundle}
            run={run}
            progress={progress}
            variant="tiles"
            showNotes
            onOpenTab={onOpenTab}
            onEditTeam={() => onEditBossTeam(trainerId)}
            className="mt-3"
          />
        )}
      </Card>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase lab:text-[var(--ce-text-muted)]">Party ({trainer.party.length})</h2>
        {trainer.party.length === 0 ? (
          <Card as="div" className="text-center text-sm text-slate-500 lab:text-[var(--ce-text-muted)]">No party Pokémon listed for this trainer.</Card>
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
