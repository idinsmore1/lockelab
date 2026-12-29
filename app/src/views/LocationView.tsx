import { Fragment, memo, useEffect, useMemo, useState, type ReactElement } from "react";
import { Calculator, CheckCheck, ChevronDown, ChevronUp, Pencil, RotateCcw, Sparkles, Swords } from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { PokeBallIcon } from "../components/tabIcons";
import { TrainerOverworldIcon } from "../components/TrainerSprite";
import { FOCUS_RING, NotFoundCard } from "../components/ui";
import {
  filterTrainersForStarter, formatTrainerDisplayName, formatTrainerSectionTitle,
  getLocationEncounterAreas, getRunStarterRootSlug, getTrainerStarterVariant, type DerivedDexIndex,
} from "../data/dex";
import {
  buildAggregatedWildRows, buildPivotedEncounterSections, formatLvRange,
  type PivotedMethodSection, type PivotedSpeciesRow,
} from "../data/encounters";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle, NearbyLocation, PokemonEntry, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState, TabKind } from "../types/run";

export interface LocationViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  locationId: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onOpenCalcForRoute?: (locationName: string, trainerIds: string[], startTrainerId?: string) => void;
}

type TimeRate = PivotedSpeciesRow["morning"];
type OpenTabFn = LocationViewProps["onOpenTab"];

const TIME_SLOTS = [
  { key: "morning", shortLabel: "Morn", fullLabel: "Morning" },
  { key: "day", shortLabel: "Day", fullLabel: "Day" },
  { key: "night", shortLabel: "Night", fullLabel: "Night" },
] as const;

const LINK_CLS = `cursor-pointer font-medium text-indigo-700 transition hover:text-indigo-900 lab:text-[var(--ce-accent-text)] lab:hover:underline ${FOCUS_RING}`;
const fmtRate = (rate: number): string => `${Math.round(rate * 10) / 10}%`;
const nearbySep = (i: number, n: number): string => (i >= n - 1 ? "" : n === 2 ? " and " : i === n - 2 ? ", and " : ", ");

interface TrainerRowItem {
  id: string;
  trainer: TrainerEntry;
  label: string;
  isBeaten: boolean;
}

interface TrainerSectionGroup {
  id: string;
  name: string;
  title: string;
  visibleTrainerIds: string[];
  trainers: TrainerRowItem[];
}

function formatTrainerLevelRange(trainers: TrainerRowItem[]): string | null {
  let min = Infinity;
  let max = -Infinity;
  for (const { trainer } of trainers) {
    for (const mon of trainer.party) {
      if (mon.level > 0) {
        if (mon.level < min) min = mon.level;
        if (mon.level > max) max = mon.level;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return min === max ? `Lv. ${min}` : `Lv. ${min}–${max}`;
}

function EncounterStatusStrip({ locationId, isEncounterArea, encounterRecord, caughtPokemon, onOpenEncounterModal }: {
  locationId: string; isEncounterArea: boolean; encounterRecord: EncounterRecord | undefined;
  caughtPokemon: PokemonEntry | undefined; onOpenEncounterModal: (locationId: string) => void;
}): ReactElement {
  const isCaught = Boolean(encounterRecord?.outcome === "caught" && encounterRecord.pokemonSlug);
  const isDead = encounterRecord?.status === "dead";
  const isReleased = encounterRecord?.status === "released";
  const species = encounterRecord?.pokemonSlug ? (caughtPokemon?.display_name ?? encounterRecord.pokemonSlug) : "";
  const nickname = encounterRecord?.nickname.trim() ?? "";
  const lv = encounterRecord?.level !== null && encounterRecord ? `Lv. ${encounterRecord.level}` : "";
  const sub = isDead
    ? `${encounterRecord?.level !== null ? `Lost at Lv. ${encounterRecord?.level}` : "Lost"}${encounterRecord?.deathNote.trim() ? ` — ${encounterRecord.deathNote.trim()}` : ""}`
    : isReleased
      ? `Released${lv ? `, ${lv}` : ""}${encounterRecord?.deathNote.trim() ? ` — ${encounterRecord.deathNote.trim()}` : ""}`
      : `${encounterRecord?.status === "party" ? "In party" : "In box"}${lv ? `, ${lv}` : ""}`;

  const ballClass = !encounterRecord
    ? isEncounterArea ? "text-amber-500" : "text-slate-400"
    : isCaught
      ? isDead ? "text-red-500" : isReleased ? "text-slate-400" : "text-emerald-500"
      : "text-slate-400";

  return (
    <div className="flex items-center justify-between gap-2.5 pt-0.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <PokeBallIcon filled={isCaught && !isDead && !isReleased} className={`h-4 w-4 shrink-0 ${ballClass}`} />
        {!encounterRecord ? (
          <span className={`font-semibold ${isEncounterArea ? "text-amber-700" : "text-slate-900"}`}>{isEncounterArea ? "Encounter open" : "Not logged"}</span>
        ) : isCaught ? (
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {caughtPokemon && <PokemonBoxIcon pokemon={caughtPokemon} className="-my-1.5 h-6 w-7 shrink-0" />}
            <span className={`font-bold ${isDead ? "text-red-700" : "text-slate-900"}`}>
              {nickname ? `${nickname} the ${species}` : species}
              {isDead ? ", dead" : ""}
            </span>
            <span className="text-slate-500">· {sub}</span>
          </span>
        ) : (
          <span className="font-semibold text-slate-600">
            {encounterRecord.outcome === "missed" ? "Encounter missed" : "Encounter skipped"}
            {species ? ` (${species})` : ""}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => onOpenEncounterModal(locationId)}
        className={!encounterRecord
          ? `ce-btn-primary min-h-[32px] shrink-0 cursor-pointer gap-1 rounded-md px-3 py-1 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}`
          : `ce-btn-secondary min-h-[30px] shrink-0 cursor-pointer gap-1 rounded-md px-2.5 py-1 text-xs font-medium sm:min-h-0 ${FOCUS_RING}`}
      >
        {encounterRecord && <Pencil className="h-3 w-3" aria-hidden="true" />}
        {encounterRecord ? "Edit" : "Log encounter"}
      </button>
    </div>
  );
}

const NoteBadges = ({ notes }: { notes: string[] }): ReactElement => (
  <div className="flex flex-wrap items-center gap-1">
    {notes.map((n, i) => (
      <span key={i} className="ce-well inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 lab:text-[var(--ce-text-muted)]">
        {n}
      </span>
    ))}
  </div>
);

const TimeRateCell = ({ timeRate, compact = false }: { timeRate: TimeRate; compact?: boolean }): ReactElement =>
  !timeRate ? <span className="text-slate-300 lab:text-[var(--ce-text-muted)]/60">—</span>
    : timeRate.boosted
      ? (
        <span className={`inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 font-semibold text-indigo-700 tabular-nums lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)] ${
          compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
        }`}>
          {fmtRate(timeRate.rate)}
        </span>
      )
      : <span className={`text-slate-700 tabular-nums lab:text-[var(--ce-text)] ${compact ? "text-xs" : ""}`}>{fmtRate(timeRate.rate)}</span>;

function TrainerTeamLinks({ party, bundle, onOpenTab }: { party: TrainerEntry["party"]; bundle: GameBundle; onOpenTab: OpenTabFn }): ReactElement {
  if (party.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <span>
      {party.map((mon, idx) => {
        const p = bundle.pokemon[mon.pokemon_id];
        const name = p?.display_name ?? mon.pokemon_id;
        return (
          <Fragment key={`${mon.pokemon_id}-${idx}`}>
            {idx > 0 && ", "}
            {p ? <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, name)} className={LINK_CLS}>{name}</button> : <span>{name}</span>}{" "}
            <span className="tabular-nums text-slate-500">Lv. {mon.level}</span>
          </Fragment>
        );
      })}
    </span>
  );
}

function TrainerGauntletStrip({
  locationName, trainers, visibleTrainerIds, sections, showRivalHint, isOpen, isCompact, bundle,
  onToggleOpen, onToggleTrainerBeaten, onMarkAllDefeated, onOpenTab, onOpenCalcForRoute,
}: {
  locationName: string;
  trainers: TrainerRowItem[];
  visibleTrainerIds: string[];
  sections?: TrainerSectionGroup[];
  showRivalHint: boolean;
  isOpen: boolean;
  isCompact: boolean;
  bundle: GameBundle;
  onToggleOpen: () => void;
  onToggleTrainerBeaten: (trainerId: string, beaten: boolean) => void;
  onMarkAllDefeated: () => void;
  onOpenTab: OpenTabFn;
  onOpenCalcForRoute?: (locationName: string, trainerIds: string[], startTrainerId?: string) => void;
}): ReactElement {
  const isMultiSection = Boolean(sections && sections.length >= 2);
  const total = trainers.length;
  const beatenCount = trainers.filter((t) => t.isBeaten).length;
  const remaining = total - beatenCount;
  const lvRange = formatTrainerLevelRange(trainers);
  const pct = total > 0 ? Math.round((beatenCount / total) * 100) : 0;
  const primarySection = isMultiSection
    ? (sections!.find((s) => s.trainers.some((t) => !t.isBeaten)) ?? sections![0])
    : null;

  const renderTrainerRow = (
    { id, trainer, label, isBeaten }: TrainerRowItem,
    queueTitle: string,
    queueIds: string[],
  ): ReactElement => (
    <div
      key={id}
      className={`flex flex-col gap-2 px-3.5 transition hover:bg-slate-50/70 lab:hover:bg-[var(--ce-well)]/60 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${
        isCompact ? "py-2" : "py-2.5"
      } ${isBeaten ? "opacity-75" : ""}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
        <div className="shrink-0 pt-0.5 sm:pt-0">
          <TrainerOverworldIcon meta={bundle.meta} trainer={trainer} />
        </div>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpenTab("trainer", id, label)}
            className={`${LINK_CLS} block max-w-full truncate text-left text-sm font-semibold ${isBeaten ? "line-through opacity-80" : ""}`}
          >
            {label}
          </button>
          <div className="mt-0.5 text-xs leading-relaxed text-slate-600 lab:text-[var(--ce-text-muted)]">
            <TrainerTeamLinks party={trainer.party} bundle={bundle} onOpenTab={onOpenTab} />
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 pl-8 sm:pl-0">
        <BeatenToggleButton resetKey={id} isBeaten={isBeaten} onToggle={(next) => onToggleTrainerBeaten(id, next)} variant="calc" />
        {onOpenCalcForRoute && (
          <button
            type="button"
            onClick={() => onOpenCalcForRoute(queueTitle, queueIds, id)}
            title="Calc starting from this trainer"
            className={`ce-btn-secondary min-h-[28px] cursor-pointer gap-1 rounded-md px-2.5 py-1 text-xs font-medium hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] sm:min-h-0 ${FOCUS_RING}`}
          >
            <Calculator className="h-3.5 w-3.5 text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
            <span>Calc</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section aria-label="Trainers" className="ce-sheet overflow-hidden">
      <div className={`flex items-center justify-between gap-2.5 ${isCompact ? "px-3 py-2" : "px-3.5 py-2.5"}`}>
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={isOpen}
          className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left transition ${FOCUS_RING}`}
        >
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
            remaining === 0
              ? "border-emerald-200 bg-emerald-50 text-emerald-700 lab:border-emerald-300/70 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200"
              : "border-indigo-200 bg-indigo-50 text-indigo-700 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]"
          }`}>
            <Swords className="h-4 w-4" aria-hidden="true" />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-bold text-slate-900 lab:text-[var(--ce-text)]">
                {total} {total === 1 ? "Trainer" : "Trainers"}
              </span>
              {(isMultiSection || lvRange) && (
                <span className="text-xs font-medium text-slate-500 tabular-nums lab:text-[var(--ce-text-muted)]">
                  {isMultiSection
                    ? `${sections!.length} sections${lvRange ? ` · ${lvRange}` : ""}`
                    : lvRange}
                </span>
              )}
              {total <= 12 ? (
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  {isMultiSection
                    ? sections!.map((sec, secIdx) => (
                      <Fragment key={sec.id}>
                        {secIdx > 0 && (
                          <span className="mx-0.5 h-2.5 w-px bg-slate-300 lab:bg-[var(--ce-border)]" />
                        )}
                        {sec.trainers.map((t) => (
                          <span
                            key={t.id}
                            className={`h-2 w-2 rounded-[2px] border transition ${
                              t.isBeaten
                                ? "border-emerald-500 bg-emerald-500"
                                : "border-slate-300 bg-slate-100 lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)]"
                            }`}
                          />
                        ))}
                      </Fragment>
                    ))
                    : trainers.map((t) => (
                      <span
                        key={t.id}
                        className={`h-2 w-2 rounded-[2px] border transition ${
                          t.isBeaten
                            ? "border-emerald-500 bg-emerald-500"
                            : "border-slate-300 bg-slate-100 lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)]"
                        }`}
                      />
                    ))}
                </span>
              ) : (
                <span className="inline-flex h-1.5 w-16 overflow-hidden rounded-xs bg-slate-100 lab:bg-[var(--ce-well)]" aria-hidden="true">
                  <span className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                </span>
              )}
            </div>
          </div>

          <span className="ml-1 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)]">
            {isOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </span>
        </button>

        {onOpenCalcForRoute && (
          primarySection ? (
            <button
              type="button"
              onClick={() => onOpenCalcForRoute(primarySection.title, primarySection.visibleTrainerIds)}
              className={`ce-btn-primary min-h-[34px] shrink-0 cursor-pointer gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}`}
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Calc {primarySection.name} ({primarySection.visibleTrainerIds.length})</span>
              <span className="sm:hidden">Calc ({primarySection.visibleTrainerIds.length})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenCalcForRoute(locationName, visibleTrainerIds)}
              className={`ce-btn-primary min-h-[34px] shrink-0 cursor-pointer gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}`}
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Calc all ({visibleTrainerIds.length})</span>
              <span className="sm:hidden">Calc ({visibleTrainerIds.length})</span>
            </button>
          )
        )}
      </div>

      {isOpen && (
        <div className="border-t border-slate-200 lab:border-[var(--ce-border)]">
          <div className="ce-well flex flex-wrap items-center justify-between gap-2 rounded-none border-0 border-b px-3.5 py-2 text-xs">
            <span className="text-slate-500 lab:text-[var(--ce-text-muted)]">
              {showRivalHint
                ? "Multiple rival variants shown — log your starter on the Encounters tab to filter."
                : "Select a trainer to inspect their full moveset and stats."}
            </span>
            <button
              type="button"
              disabled={remaining === 0}
              onClick={onMarkAllDefeated}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${FOCUS_RING} ${
                remaining === 0
                  ? "cursor-default border border-emerald-200 bg-emerald-50 text-emerald-700 lab:border-emerald-300/70 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200"
                  : "ce-btn-secondary cursor-pointer hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 sm:min-h-0"
              }`}
            >
              <CheckCheck className="h-3.5 w-3.5 text-emerald-600 lab:dark:text-emerald-300" aria-hidden="true" />
              <span>{remaining === 0 ? "All defeated" : "Mark all as defeated"}</span>
            </button>
          </div>

          {isMultiSection ? (
            <div>
              {sections!.map((sec, secIdx) => {
                const secTotal = sec.trainers.length;
                const secBeaten = sec.trainers.filter((t) => t.isBeaten).length;
                const secRemaining = secTotal - secBeaten;
                const secLvRange = formatTrainerLevelRange(sec.trainers);
                return (
                  <div
                    key={sec.id}
                    className={secIdx > 0 ? "border-t border-slate-200 lab:border-[var(--ce-border)]" : ""}
                  >
                    <div className="ce-well flex flex-wrap items-center justify-between gap-2 rounded-none border-0 border-b px-3.5 py-2 text-xs">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-bold text-slate-900 lab:text-[var(--ce-text)]">{sec.name}</span>
                        {secLvRange && (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums lab:border-[var(--ce-border)] lab:bg-[var(--ce-surface)] lab:text-[var(--ce-text-muted)]">
                            {secLvRange}
                          </span>
                        )}
                        <span className={`text-[11px] tabular-nums ${
                          secRemaining === 0
                            ? "font-semibold text-emerald-700 lab:dark:text-emerald-300"
                            : "text-slate-500 lab:text-[var(--ce-text-muted)]"
                        }`}>
                          {secRemaining === 0 ? "All defeated" : `${secBeaten}/${secTotal} defeated`}
                        </span>
                      </div>

                      {onOpenCalcForRoute && (
                        <button
                          type="button"
                          onClick={() => onOpenCalcForRoute(sec.title, sec.visibleTrainerIds)}
                          className={`ce-btn-primary min-h-[30px] shrink-0 cursor-pointer gap-1 rounded-md px-2.5 py-1 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}`}
                        >
                          <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Calc {sec.name} ({sec.visibleTrainerIds.length})</span>
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-slate-100 lab:divide-[var(--ce-border)]">
                      {sec.trainers.map((item) => renderTrainerRow(item, sec.title, sec.visibleTrainerIds))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 lab:divide-[var(--ce-border)]">
              {trainers.map((item) => renderTrainerRow(item, locationName, visibleTrainerIds))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function formatMobileSpecialRate(notes: string[]): string | null {
  if (notes.length === 0) return null;
  return notes[0].replace(/\s*\(Lv\.\s*[^)]+\)$/, "");
}

function WildMethodGroup({ section, bundle, locationId, dupesClauseActive, isCompact, isDesktop, describeDupe, onOpenTab }: {
  section: PivotedMethodSection; bundle: GameBundle; locationId: string; dupesClauseActive: boolean; isCompact: boolean; isDesktop: boolean;
  describeDupe: (id: string) => { dupe: EncounterRecord | null; dupeLabel: string | undefined };
  onOpenTab: OpenTabFn;
}): ReactElement {
  const rows = section.rows.map((row) => ({ row, pokemon: bundle.pokemon[row.pokemonId], ...describeDupe(row.pokemonId) }));
  const pad = isCompact ? "py-1.5" : "py-2.5";

  return (
    <div>
      <div className="flex items-center pt-3 pb-1.5">
        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${section.locationInfo.badgeClass}`}>
          {section.title}
        </span>
      </div>

      {!isDesktop ? (
        <div className="border-t border-slate-200 lab:border-[var(--ce-border)]">
          <table className="w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500 lab:border-[var(--ce-border)] lab:text-[var(--ce-text-muted)]">
                <th className="py-1.5 pr-2 font-medium">Pokémon</th>
                {section.hasTimeSplit ? (
                  TIME_SLOTS.map(({ key, shortLabel }) => (
                    <th key={key} className="w-[52px] py-1.5 px-1 text-center font-medium">{shortLabel}</th>
                  ))
                ) : (
                  <>
                    <th className="w-[64px] py-1.5 px-1 text-center font-medium">Lv.</th>
                    <th className="w-[60px] py-1.5 pl-1 text-right font-medium">Rate</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 lab:divide-[var(--ce-border)]">
              {rows.map(({ row, pokemon, dupe }) => {
                const isDupe = dupesClauseActive && Boolean(dupe);
                const hasAnyTimeRate = Boolean(row.morning || row.day || row.night);
                const specialRateLabel = section.hasTimeSplit && !hasAnyTimeRate ? formatMobileSpecialRate(row.notes) : null;

                return (
                  <tr key={`m-${row.key}`} className={`align-middle ${isDupe ? "opacity-60" : ""}`}>
                    <td className="py-2 pr-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {pokemon && <PokemonBoxIcon pokemon={pokemon} className="shrink-0" />}
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onOpenTab("pokemon", row.pokemonId, row.displayName)}
                            className={`block max-w-full cursor-pointer truncate text-left text-sm font-semibold text-indigo-700 lab:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
                          >
                            {row.displayName}
                          </button>
                          <div className="flex items-center gap-1.5 text-[11px] leading-tight text-slate-500 tabular-nums lab:text-[var(--ce-text-muted)]">
                            {section.hasTimeSplit && <span>{formatLvRange(row.minLevel, row.maxLevel)}</span>}
                            {dupesClauseActive && (
                              dupe ? (
                                <span className="text-slate-500 lab:text-[var(--ce-text-muted)]">{section.hasTimeSplit ? "· Dupe" : "Dupe"}</span>
                              ) : (
                                <span className="font-semibold text-emerald-700 lab:dark:text-emerald-300">{section.hasTimeSplit ? "· New" : "New"}</span>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {section.hasTimeSplit ? (
                      specialRateLabel ? (
                        <td colSpan={3} className="py-2 px-1 text-right text-[11px] font-medium text-slate-500 tabular-nums lab:text-[var(--ce-text-muted)]">
                          {specialRateLabel}
                        </td>
                      ) : (
                        TIME_SLOTS.map(({ key }) => (
                          <td key={key} className="py-2 px-1 text-center whitespace-nowrap">
                            <TimeRateCell timeRate={row[key]} compact />
                          </td>
                        ))
                      )
                    ) : (
                      <>
                        <td className="py-2 px-1 text-center whitespace-nowrap text-slate-600 tabular-nums lab:text-[var(--ce-text-muted)]">
                          {formatLvRange(row.minLevel, row.maxLevel)}
                        </td>
                        <td className="py-2 pl-1 text-right whitespace-nowrap font-semibold text-slate-800 tabular-nums lab:text-[var(--ce-text)]">
                          {fmtRate(row.baseRate)}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-slate-200 lab:border-[var(--ce-border)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 lab:border-[var(--ce-border)] lab:text-[var(--ce-text-muted)]">
                <th className="py-2 pr-4 font-medium">Pokémon</th>
                <th className="py-2 pr-4 font-medium whitespace-nowrap">Lv.</th>
                {section.hasTimeSplit ? (
                  TIME_SLOTS.map(({ key, fullLabel }) => (
                    <th key={key} className="w-20 py-2 pr-3 text-center font-medium">{fullLabel}</th>
                  ))
                ) : (
                  <th className="w-32 py-2 pr-4 text-right font-medium">Rate</th>
                )}
                <th className="py-2 pr-4 pl-2 font-medium">Notes</th>
                {dupesClauseActive && <th className="py-2 text-right font-medium whitespace-nowrap">Dupes</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 lab:divide-[var(--ce-border)]">
              {rows.map(({ row, pokemon, dupe, dupeLabel }) => {
                const isDupe = dupesClauseActive && Boolean(dupe);
                return (
                  <tr key={row.key} className={`align-middle transition hover:bg-white/60 lab:hover:bg-[var(--ce-well)]/60 ${isDupe ? "opacity-65" : ""}`}>
                    <td className={`${pad} pr-4 whitespace-nowrap`}>
                      <div className="inline-flex min-w-0 items-center gap-1.5">
                        {pokemon && <PokemonBoxIcon pokemon={pokemon} />}
                        <button type="button" onClick={() => onOpenTab("pokemon", row.pokemonId, row.displayName)} className={LINK_CLS}>
                          {row.displayName}
                        </button>
                      </div>
                    </td>
                    <td className={`${pad} pr-4 whitespace-nowrap text-slate-600 tabular-nums lab:text-[var(--ce-text-muted)]`}>
                      {formatLvRange(row.minLevel, row.maxLevel)}
                    </td>
                    {section.hasTimeSplit ? (
                      TIME_SLOTS.map(({ key }) => (
                        <td key={key} className={`${pad} pr-3 text-center whitespace-nowrap`}>
                          <TimeRateCell timeRate={row[key]} />
                        </td>
                      ))
                    ) : (
                      <td className={`${pad} pr-4 text-right whitespace-nowrap tabular-nums`}>
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="h-1.5 w-14 overflow-hidden rounded-xs bg-slate-200/70 lab:bg-[var(--ce-well)]" aria-hidden="true">
                            <div className="h-full bg-indigo-500/75 lab:bg-[var(--ce-accent)]" style={{ width: `${Math.min(100, Math.round(row.baseRate))}%` }} />
                          </div>
                          <span className="font-semibold text-slate-800 lab:text-[var(--ce-text)]">{fmtRate(row.baseRate)}</span>
                        </div>
                      </td>
                    )}
                    <td className={`${pad} pr-4 pl-2`}>
                      {row.notes.length === 0 ? <span className="text-slate-300 lab:text-[var(--ce-text-muted)]/60">—</span> : <NoteBadges notes={row.notes} />}
                    </td>
                    {dupesClauseActive && (
                      <td className={`${pad} text-right whitespace-nowrap text-xs`}>
                        {dupe ? (
                          <span className="text-slate-500 lab:text-[var(--ce-text-muted)]">
                            {dupe.locationId === locationId
                              ? `Caught here (${dupeLabel || "dupe"})`
                              : `Dupe (${dupeLabel || "caught"})`}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 lab:border-emerald-300/70 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200">
                            New
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Location detail tab: masthead, collapsible trainer gauntlet strip, and open wild Pokémon ledger. */
function LocationViewImpl({ bundle, dexIndex, run, locationId, onOpenTab, onOpenEncounterModal, onToggleTrainerBeaten, onOpenCalcForRoute }: LocationViewProps): ReactElement {
  const isCompact = useIsCompact();
  const isMdDesktop = useMediaQuery("(min-width: 768px)");
  const location = bundle.locations[locationId];
  const dupesClauseActive = run.rules.includes("dupes-clause");

  const caughtByFamilyRoot = useMemo(() => {
    const map = new Map<string, EncounterRecord>();
    for (const rec of Object.values(run.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        const root = dexIndex.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
        if (!map.has(root)) map.set(root, rec);
      }
    }
    return map;
  }, [dexIndex.familyRootByPokemon, run.encounters]);

  const areas = useMemo(() => (location ? getLocationEncounterAreas(location) : []), [location]);
  const [selectedAreaId, setSelectedAreaId] = useState<string>(areas[0]?.id ?? "");
  const [selectedMethod, setSelectedMethod] = useState("all");
  const [newSpeciesOnly, setNewSpeciesOnly] = useState(false);
  const [trainersOpen, setTrainersOpen] = useState<boolean>(areas.length === 0);

  useEffect(() => {
    setSelectedAreaId(areas.length === 0 ? "" : areas.some((a) => a.id === selectedAreaId) ? selectedAreaId : areas[0].id);
  }, [locationId, areas, selectedAreaId]);

  const activeArea = areas.find((a) => a.id === selectedAreaId) ?? areas[0] ?? null;

  useEffect(() => {
    setSelectedMethod("all");
    setNewSpeciesOnly(false);
    setTrainersOpen(areas.length === 0);
  }, [locationId, areas.length]);

  useEffect(() => {
    setSelectedMethod("all");
  }, [activeArea?.id]);

  const allWildRows = useMemo(() => buildAggregatedWildRows(activeArea, bundle.pokemon), [activeArea, bundle.pokemon]);
  const baseSections = useMemo(() => buildPivotedEncounterSections(allWildRows), [allWildRows]);

  const newSpeciesCount = useMemo(() => {
    if (!dupesClauseActive) return 0;
    const seen = new Set<string>();
    for (const r of allWildRows) {
      const root = dexIndex.familyRootByPokemon[r.pokemonId] ?? r.pokemonId;
      if (!caughtByFamilyRoot.has(root)) seen.add(r.pokemonId);
    }
    return seen.size;
  }, [allWildRows, caughtByFamilyRoot, dexIndex.familyRootByPokemon, dupesClauseActive]);

  const filteredRows = useMemo(
    () => allWildRows.filter((r) => !(dupesClauseActive && newSpeciesOnly && caughtByFamilyRoot.has(dexIndex.familyRootByPokemon[r.pokemonId] ?? r.pokemonId))),
    [allWildRows, caughtByFamilyRoot, dexIndex.familyRootByPokemon, dupesClauseActive, newSpeciesOnly],
  );

  const availableSections = useMemo(() => buildPivotedEncounterSections(filteredRows), [filteredRows]);

  useEffect(() => {
    if (selectedMethod !== "all" && !baseSections.some((s) => s.method === selectedMethod)) setSelectedMethod("all");
  }, [baseSections, selectedMethod]);

  const pivotedSections = useMemo(
    () => (selectedMethod === "all" ? availableSections : availableSections.filter((s) => s.method === selectedMethod)),
    [availableSections, selectedMethod],
  );

  if (!location) return <NotFoundCard entityLabel="Location" slug={locationId} gameName={bundle.meta.name} />;

  const hasFilters = selectedMethod !== "all" || (dupesClauseActive && newSpeciesOnly);
  const totalBaseSpecies = baseSections.reduce((acc, s) => acc + s.rows.length, 0);

  const describeDupe = (pokemonId: string) => {
    const dupe = dupesClauseActive ? (caughtByFamilyRoot.get(dexIndex.familyRootByPokemon[pokemonId] ?? pokemonId) ?? null) : null;
    const sp = dupe?.pokemonSlug != null ? (bundle.pokemon[dupe.pokemonSlug]?.display_name ?? dupe.pokemonSlug) : undefined;
    return { dupe, dupeLabel: dupe?.nickname.trim() || sp };
  };

  const nearbyLocations = location.nearby
    .map((n): (NearbyLocation & { name: string }) | null => (bundle.locations[n.location_id] ? { ...n, name: bundle.locations[n.location_id].name } : null))
    .filter((n): n is NearbyLocation & { name: string } => n !== null);

  const encounterRecord = run.encounters[locationId];
  const caughtPokemon = encounterRecord?.pokemonSlug != null ? bundle.pokemon[encounterRecord.pokemonSlug] : undefined;

  const starterRoot = getRunStarterRootSlug(dexIndex, run);
  const visibleTrainerIds = filterTrainersForStarter(bundle, dexIndex, run, location.trainer_ids);
  const rivalCount = starterRoot === null
    ? visibleTrainerIds.filter((id) => bundle.trainers[id] && getTrainerStarterVariant(id, bundle.trainers[id], bundle) !== null).length
    : 0;
  const toTrainerRowItem = (id: string): TrainerRowItem | null =>
    bundle.trainers[id]
      ? { id, trainer: bundle.trainers[id], label: formatTrainerDisplayName(bundle.trainers[id]), isBeaten: Boolean(run.beatenTrainers[id]?.beaten) }
      : null;
  const trainers: TrainerRowItem[] = visibleTrainerIds
    .map(toTrainerRowItem)
    .filter((x): x is TrainerRowItem => x !== null);
  const visibleSections: TrainerSectionGroup[] = (location.trainer_sections ?? [])
    .map((sec): TrainerSectionGroup | null => {
      const secVisibleIds = filterTrainersForStarter(bundle, dexIndex, run, sec.trainer_ids);
      const secTrainers = secVisibleIds.map(toTrainerRowItem).filter((x): x is TrainerRowItem => x !== null);
      if (secTrainers.length === 0) return null;
      return {
        id: sec.id,
        name: sec.name,
        title: formatTrainerSectionTitle(location.name, sec.name),
        visibleTrainerIds: secTrainers.map((t) => t.id),
        trainers: secTrainers,
      };
    })
    .filter((x): x is TrainerSectionGroup => x !== null);
  const undefeatedTrainers = trainers.filter((t) => !t.isBeaten);
  const handleMarkAllDefeated = () => {
    for (const t of undefeatedTrainers) onToggleTrainerBeaten(t.id, true);
  };

  return (
    <div className={isCompact ? "space-y-3" : "space-y-5"}>
      {/* Route Masthead */}
      <header className="space-y-2 border-b border-slate-200 pb-3.5 lab:border-[var(--ce-border)]">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className={`font-bold tracking-tight text-slate-900 lab:text-[var(--ce-text)] ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>
            {location.name}
          </h1>
          {nearbyLocations.length > 0 && (
            <p className="text-xs text-slate-500 lab:text-[var(--ce-text-muted)] sm:text-sm">
              {nearbyLocations.length === 1 ? "Near " : "Between "}
              {nearbyLocations.map((n, i) => (
                <Fragment key={n.location_id}>
                  <button type="button" onClick={() => onOpenTab("location", n.location_id, n.name)} className={LINK_CLS}>
                    {n.name}
                  </button>
                  {nearbySep(i, nearbyLocations.length)}
                </Fragment>
              ))}
            </p>
          )}
        </div>
        <EncounterStatusStrip
          locationId={locationId}
          isEncounterArea={location.is_encounter_area}
          encounterRecord={encounterRecord}
          caughtPokemon={caughtPokemon}
          onOpenEncounterModal={onOpenEncounterModal}
        />
      </header>

      {/* Collapsible Trainer Gauntlet Strip (rendered only when route has trainers) */}
      {trainers.length > 0 && (
        <TrainerGauntletStrip
          locationName={location.name}
          trainers={trainers}
          visibleTrainerIds={visibleTrainerIds}
          sections={visibleSections.length >= 2 ? visibleSections : undefined}
          showRivalHint={starterRoot === null && rivalCount > 1}
          isOpen={trainersOpen}
          isCompact={isCompact}
          bundle={bundle}
          onToggleOpen={() => setTrainersOpen((prev) => !prev)}
          onToggleTrainerBeaten={onToggleTrainerBeaten}
          onMarkAllDefeated={handleMarkAllDefeated}
          onOpenTab={onOpenTab}
          onOpenCalcForRoute={onOpenCalcForRoute}
        />
      )}

      {/* Wild Pokémon Ledger (open-canvas in Original, single archival .ce-sheet in Lab) */}
      {areas.length > 0 && (
        <section
          aria-label="Wild Pokémon"
          className={`ce-sheet-lab space-y-2.5 ${isCompact ? "lab:p-3 sm:lab:p-4" : "lab:p-4 sm:lab:p-5"}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase lab:text-[var(--ce-text-muted)]">Wild Pokémon</h2>
            <div className="flex items-center gap-1.5">
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => { setSelectedMethod("all"); setNewSpeciesOnly(false); }}
                  className={`ce-btn-secondary min-h-[28px] cursor-pointer gap-1 rounded-md px-2 py-1 text-xs font-medium sm:min-h-0 ${FOCUS_RING}`}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Reset
                </button>
              )}
              {dupesClauseActive && (
                <button
                  type="button"
                  onClick={() => setNewSpeciesOnly((p) => !p)}
                  aria-pressed={newSpeciesOnly}
                  className={`min-h-[28px] shrink-0 cursor-pointer gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition sm:min-h-0 ${FOCUS_RING} ${
                    newSpeciesOnly
                      ? "inline-flex items-center border border-emerald-300 bg-emerald-50 text-emerald-800 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200"
                      : "ce-btn-secondary"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New</span>
                  <span className="tabular-nums opacity-75">({newSpeciesCount})</span>
                </button>
              )}
            </div>
          </div>

          {/* Recessed Sub-Area & Encounter Method Filter Well */}
          <div className="ce-well space-y-2 px-2.5 py-2">
            {areas.length > 1 && activeArea && (
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ce-border)] pb-2">
                <span className="text-xs font-medium text-slate-500 lab:text-[var(--ce-text-muted)]">Area</span>
                {areas.length <= 4 ? (
                  <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sub-areas">
                    {areas.map((a) => {
                      const active = a.id === activeArea.id;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedAreaId(a.id)}
                          className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${FOCUS_RING} ${
                            active
                              ? "border border-indigo-200 bg-indigo-50 text-indigo-800 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]"
                              : "ce-btn-secondary sm:min-h-0"
                          }`}
                        >
                          {a.name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <select
                    aria-label="Sub-area"
                    value={activeArea.id}
                    onChange={(e) => setSelectedAreaId(e.target.value)}
                    className={`ce-input w-auto cursor-pointer px-2.5 py-1 text-base font-medium sm:min-h-0 sm:text-xs ${FOCUS_RING}`}
                  >
                    {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </div>
            )}

            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Filter by encounter method"
            >
              {[
                { method: "all", title: "All", count: totalBaseSpecies },
                ...baseSections.map((s) => ({ method: s.method, title: s.title, count: s.rows.length })),
              ].map(({ method, title, count }) => {
                const active = selectedMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setSelectedMethod(method)}
                    aria-pressed={active}
                    className={`min-h-[30px] shrink-0 cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition sm:min-h-0 ${FOCUS_RING} ${
                      active
                        ? "ce-btn-primary"
                        : "text-slate-600 hover:bg-[var(--ce-surface)] hover:text-slate-900 lab:text-[var(--ce-text-muted)] lab:hover:bg-[var(--ce-surface)] lab:hover:text-[var(--ce-text)]"
                    }`}
                  >
                    {title} <span className={`tabular-nums ${active ? "opacity-85" : "text-slate-400 lab:text-[var(--ce-text-muted)]"}`}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Method Sections */}
          <div className={isCompact ? "space-y-1.5" : "space-y-2.5"}>
            {pivotedSections.length === 0 ? (
              <div className="ce-sheet p-8 text-center text-xs text-slate-500 lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)] lab:[box-shadow:none]">
                No wild Pokémon match the current filters.
              </div>
            ) : (
              pivotedSections.map((section) => (
                <WildMethodGroup
                  key={section.method}
                  section={section}
                  bundle={bundle}
                  locationId={locationId}
                  dupesClauseActive={dupesClauseActive}
                  isCompact={isCompact}
                  isDesktop={isMdDesktop}
                  describeDupe={describeDupe}
                  onOpenTab={onOpenTab}
                />
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const LocationView = memo(LocationViewImpl);
