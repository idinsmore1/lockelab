import { titleCaseSlug } from "../data/format";
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RotateCcw, Search, Shield, Swords, X, Zap } from "lucide-react";
import { BeatenToggleButton } from "./BeatenToggleButton";
import { buildCalcStateFromEncounter, buildCalcStateFromPokemon, buildCalcStateFromTrainerPokemon, calculateMatchup, DEFAULT_FIELD_STATE, DEFAULT_SIDE_FIELD, NO_CRITS, ZERO_BOOSTS, type CalcBoosts, type CalcFieldState, type CalcPokemonState, type CalcSideField, type CalcStatus, type CalcWeather, type MoveCalcResult } from "../data/calc";
import { formatTrainerDisplayName, getNextBoss, getTrainerRouteQueue, type DerivedDexIndex } from "../data/dex";
import { clampInt, formatNatureLabel, getLearnsetMoveSlugs, getTotalEvs, MAX_IV_SPREAD, STAT_KEYS, STAT_SHORT_LABELS, ZERO_SPREAD } from "../data/stats";
import type { GameBundle, MoveEntry, PokemonEntry, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState, TabKind } from "../types/run";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { CategoryBadge, TypeBadge } from "./TypeBadge";

export interface CalcTrainerQueue {
  title: string;
  trainerIds: string[];
}

export interface DamageCalcWorkspaceProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  /** Optional initial opponent trainer ID (defaults to next unbeaten boss if omitted) */
  initialTrainerId?: string | null;
  /** Optional initial party index on the opponent trainer */
  initialPartyIndex?: number;
  /** Optional callback to open an entity tab (e.g. clicking a Pokemon or Move name) */
  onOpenTab?: (kind: TabKind, slug: string, label: string) => void;
  /** Optional ordered trainer queue (e.g. from a Route/Location) for flipping trainers one by one */
  trainerQueue?: CalcTrainerQueue | null;
  /** Callback to activate a trainer queue (e.g. Elite Four & Champion gauntlet) */
  onActivateTrainerQueue?: (queue: CalcTrainerQueue) => void;
  /** Callback to clear the active route trainer queue */
  onClearTrainerQueue?: () => void;
  /** Optional callback to mark/unmark the active trainer as beaten */
  onToggleTrainerBeaten?: (trainerId: string, beaten: boolean) => void;
  /** Optional callback to persist level or move changes on a caught run Pokémon back to the run state */
  onUpdateEncounter?: (locationId: string, patch: { level?: number; moves?: string[] }) => void;
}

type Side = "player" | "opponent";
type OpenTab = DamageCalcWorkspaceProps["onOpenTab"];
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;
type FieldTab = "screens" | "hazards" | "more";

// Class names are written out in full so Tailwind's scanner can see them.
const THEME: Record<
  Side,
  { border: string; badge: string; text: string; tab: string; chipActive: string; chipIdle: string; group: string; toggleOn: string }
> = {
  player: {
    border: "border-indigo-200/80",
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200",
    text: "text-indigo-700",
    tab: "bg-indigo-600 text-white shadow-xs",
    chipActive: "border-indigo-500 bg-indigo-50 font-semibold text-indigo-800 shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-white",
    group: "border-indigo-200/80 bg-indigo-50/40",
    toggleOn: "bg-indigo-600 text-white",
  },
  opponent: {
    border: "border-rose-200/80",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
    text: "text-rose-700",
    tab: "bg-rose-600 text-white shadow-xs",
    chipActive: "border-rose-500 bg-rose-50 font-semibold text-rose-800 shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-rose-300 hover:bg-white",
    group: "border-rose-200/80 bg-rose-50/40",
    toggleOn: "bg-rose-600 text-white",
  },
};

const SELECT_CLS =
  "rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none";
const SMALL_SELECT_CLS =
  "rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none";
const NUM_CLS =
  "w-16 sm:w-14 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none";
const CAPTION_CLS = "mb-0.5 block font-medium text-slate-600";
const MICRO_BTN_CLS =
  "cursor-pointer rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700";
const LINK_BTN_CLS = "inline-flex cursor-pointer items-center gap-1 font-medium text-indigo-600 hover:text-indigo-800";
const STRIP_CLS =
  "flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0";
const CHIP_BASE =
  "inline-flex shrink-0 min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition";

const BOOST_FIELDS: ReadonlyArray<[keyof CalcBoosts, string]> = [
  ["attack", "Atk"], ["defense", "Def"], ["sp_atk", "SpA"], ["sp_def", "SpD"], ["speed", "Spe"],
];
const BOOST_VALUES = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6];

const SPREAD_FIELDS = [
  { field: "ivs", label: "IV", max: 31, cls: "text-slate-800" },
  { field: "evs", label: "EV", max: 252, cls: "text-slate-600" },
] as const;
const SPREAD_PRESETS = [["31 IVs", "ivs", MAX_IV_SPREAD], ["0 IVs", "ivs", ZERO_SPREAD], ["0 EVs", "evs", ZERO_SPREAD]] as const;

const FIELD_SCREENS_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isReflect", label: "Reflect" },
  { key: "isLightScreen", label: "Light Screen" },
  { key: "isTailwind", label: "Tailwind" },
  { key: "isHelpingHand", label: "Helping Hand" },
];
const FIELD_MORE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isProtected", label: "Protect" },
  { key: "isSeeded", label: "Leech Seed" },
  { key: "isForesight", label: "Foresight" },
];
const FIELD_TABS: ReadonlyArray<{ id: FieldTab; label: string }> = [
  { id: "screens", label: "Screens" },
  { id: "hazards", label: "Hazards" },
  { id: "more", label: "More" },
];
const SPIKES_LEVELS: ReadonlyArray<0 | 1 | 2 | 3> = [0, 1, 2, 3];
const SPIKES_LEVELS_REVERSED: ReadonlyArray<0 | 1 | 2 | 3> = [3, 2, 1, 0];

const STATUS_OPTIONS: ReadonlyArray<[CalcStatus, string]> = [
  ["", "Healthy"], ["brn", "Burned"], ["par", "Paralyzed"], ["psn", "Poisoned"], ["tox", "Toxic"], ["slp", "Asleep"],
];
const WEATHER_OPTIONS = [
  { value: "" as CalcWeather, label: "None" },
  ...(["Sun", "Rain", "Sand", "Hail"] as const).map((w) => ({ value: w as CalcWeather, label: w })),
];
const GAME_TYPE_OPTIONS = (["Singles", "Doubles"] as const).map((m) => ({ value: m, label: m }));

const formatSlugFallback = (slug: string): string => titleCaseSlug(slug, "-");
const parseOr = (raw: string, fallback: number, min: number, max: number): number => {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : clampInt(parsed, min, max);
};
const gameTypeOf = (trainer: TrainerEntry): "Doubles" | "Singles" =>
  trainer.battle_format === "doubles" ? "Doubles" : "Singles";
const byLabel = <T,>(key: (item: T) => string) => (a: T, b: T): number => key(a).localeCompare(key(b));
const moveLabel = (mv: MoveEntry): string =>
  `${mv.name} (${titleCaseSlug(mv.type, "-")}${mv.power ? ` · ${mv.power}` : ""})`;

function getKoBadgeClasses(koText: string, side: Side): string {
  if (/OHKO|2HKO/i.test(koText)) {
    return side === "player"
      ? "border-emerald-200 bg-emerald-100 text-emerald-800"
      : "border-rose-200 bg-rose-100 text-rose-800";
  }
  return "border-slate-200 bg-slate-100 text-slate-600";
}

function getFallbackPokemonSlug(bundle: GameBundle): string {
  const sorted = Object.entries(bundle.pokemon).sort(
    ([, a], [, b]) => a.id - b.id || a.display_name.localeCompare(b.display_name),
  );
  return sorted[0]?.[0] ?? "";
}

function getAliveCaughtEncounters(bundle: GameBundle, run: RunState): EncounterRecord[] {
  return Object.values(run.encounters)
    .filter(
      (r) =>
        r.outcome === "caught" && r.status !== "dead" && r.pokemonSlug && bundle.pokemon[r.pokemonSlug],
    )
    .sort(
      (a, b) =>
        Number(a.status !== "party") - Number(b.status !== "party") ||
        a.caughtAt.localeCompare(b.caughtAt),
    );
}

function getInitialPlayerSelection(
  bundle: GameBundle,
  run: RunState,
): { state: CalcPokemonState; locationId: string | null } {
  const first = getAliveCaughtEncounters(bundle, run)[0];
  if (first) {
    return { state: buildCalcStateFromEncounter(bundle, first), locationId: first.locationId };
  }
  return {
    state: buildCalcStateFromPokemon(bundle, getFallbackPokemonSlug(bundle), 50),
    locationId: null,
  };
}

function resolveTrainerSelection(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  run: RunState,
  initialTrainerId: string | null | undefined,
  initialPartyIndex: number | undefined,
): { trainerId: string | null; partyIndex: number; state: CalcPokemonState } {
  const trainerId =
    initialTrainerId && bundle.trainers[initialTrainerId]
      ? initialTrainerId
      : (getNextBoss(dexIndex, run.beatenTrainers)?.id ?? Object.keys(bundle.trainers)[0] ?? null);
  const trainer = trainerId ? bundle.trainers[trainerId] : undefined;
  if (trainer && trainer.party.length > 0) {
    const partyIndex = clampInt(initialPartyIndex ?? 0, 0, trainer.party.length - 1);
    return {
      trainerId,
      partyIndex,
      state: buildCalcStateFromTrainerPokemon(bundle, trainer.party[partyIndex]),
    };
  }
  return {
    trainerId,
    partyIndex: 0,
    state: buildCalcStateFromPokemon(bundle, getFallbackPokemonSlug(bundle), 50),
  };
}

interface SharedOptionsCatalog {
  sortedPokemon: Array<{ slug: string; entry: PokemonEntry }>;
  sortedMoves: Array<{ slug: string; entry: MoveEntry }>;
  sortedAbilities: Array<{ slug: string; name: string }>;
  sortedNatures: Array<{ slug: string; label: string }>;
  sortedItems: Array<{ slug: string; name: string }>;
  sortedAllTrainers: Array<{ id: string; trainer: TrainerEntry }>;
}

function buildCatalog(bundle: GameBundle): SharedOptionsCatalog {
  const named = <T extends { name: string }>(rec: Record<string, T>) =>
    Object.entries(rec)
      .map(([slug, e]) => ({ slug, name: e.name }))
      .sort(byLabel((x) => x.name));
  return {
    sortedPokemon: Object.entries(bundle.pokemon)
      .map(([slug, entry]) => ({ slug, entry }))
      .sort((a, b) => a.entry.id - b.entry.id || a.entry.display_name.localeCompare(b.entry.display_name)),
    sortedMoves: Object.entries(bundle.moves)
      .map(([slug, entry]) => ({ slug, entry }))
      .sort(byLabel((x) => x.entry.name)),
    sortedAbilities: named(bundle.abilities),
    sortedNatures: Object.entries(bundle.natures)
      .map(([slug, e]) => ({ slug, label: formatNatureLabel(e, STAT_SHORT_LABELS) }))
      .sort(byLabel((x) => x.label)),
    sortedItems: named(bundle.items),
    sortedAllTrainers: Object.entries(bundle.trainers)
      .map(([id, trainer]) => ({ id, trainer }))
      .sort(byLabel((x) => x.trainer.name)),
  };
}

function speedBadgeFor(
  m: { fasterSide: string | null; playerSpeed: number; opponentSpeed: number },
  p: CalcPokemonState,
  o: CalcPokemonState,
): { classes: string; text: string } {
  if (m.fasterSide === "player") {
    return {
      classes: "border-indigo-200 bg-indigo-50 text-indigo-800",
      text: `${p.label} (Spe ${m.playerSpeed}) outspeeds ${o.label} (Spe ${m.opponentSpeed})`,
    };
  }
  if (m.fasterSide === "opponent") {
    return {
      classes: "border-rose-200 bg-rose-50 text-rose-800",
      text: `${o.label} (Spe ${m.opponentSpeed}) outspeeds ${p.label} (Spe ${m.playerSpeed})`,
    };
  }
  return {
    classes: "border-slate-200 bg-slate-100 text-slate-700",
    text: `Speed tie: ${p.label} & ${o.label} (Spe ${m.playerSpeed})`,
  };
}

function ExternalButton({ title, onClick, className }: { title: string; onClick: (e: React.MouseEvent) => void; className: string }): ReactElement {
  return <button type="button" title={title} onClick={onClick} className={`shrink-0 cursor-pointer ${className}`}><ExternalLink className="h-3 w-3" /></button>;
}

/** A selectable pill used by the party/box and enemy-party strips. */
function PickChip({ side, active, onClick, children }: { side: Side; active: boolean; onClick: () => void; children: ReactNode }): ReactElement {
  return <button type="button" onClick={onClick} className={`${CHIP_BASE} ${active ? THEME[side].chipActive : THEME[side].chipIdle}`}>{children}</button>;
}

function PickStrip({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return <div><span className="mb-1 block text-[11px] font-medium text-slate-500">{label}</span><div className={STRIP_CLS}>{children}</div></div>;
}

/** Segmented pill group (game type, weather). */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  className = "",
  fullWidth = false,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  className?: string;
  fullWidth?: boolean;
}): ReactElement {
  return (
    <div className={`${fullWidth ? "flex w-full" : "inline-flex"} items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value || "none"}
          type="button"
          onClick={() => onChange(o.value)}
          className={`${fullWidth ? "flex-1" : ""} cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
            value === o.value ? "bg-white text-indigo-700 shadow-2xs font-semibold" : "text-slate-600 hover:text-slate-900"
          }`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function countSideModifiers(side: CalcSideField): number {
  return (
    Number(side.isReflect) +
    Number(side.isLightScreen) +
    Number(side.isTailwind) +
    Number(side.isHelpingHand) +
    Number(side.isSR) +
    Number(side.spikes > 0) +
    Number(side.isProtected) +
    Number(side.isSeeded) +
    Number(side.isForesight)
  );
}

function countTabModifiers(field: CalcFieldState, tab: FieldTab): number {
  const { playerSide: p, opponentSide: o } = field;
  if (tab === "screens") {
    return (
      Number(p.isReflect) + Number(o.isReflect) +
      Number(p.isLightScreen) + Number(o.isLightScreen) +
      Number(p.isTailwind) + Number(o.isTailwind) +
      Number(p.isHelpingHand) + Number(o.isHelpingHand)
    );
  }
  if (tab === "hazards") {
    return Number(p.isSR) + Number(o.isSR) + Number(p.spikes > 0) + Number(o.spikes > 0);
  }
  return (
    Number(p.isProtected) + Number(o.isProtected) +
    Number(p.isSeeded) + Number(o.isSeeded) +
    Number(p.isForesight) + Number(o.isForesight)
  );
}

interface CalcFieldPanelProps {
  fieldState: CalcFieldState;
  fieldTab: FieldTab;
  onChangeTab: (tab: FieldTab) => void;
  playerLabel: string;
  opponentLabel: string;
  playerSpeed: number;
  opponentSpeed: number;
  fasterSide: "player" | "opponent" | "tie";
  hasActiveModifiers: boolean;
  onPatchField: (patch: Partial<CalcFieldState>) => void;
  onToggleSideFlag: (side: SideKey, key: SideBoolKey) => void;
  onSetSpikes: (side: SideKey, layers: 0 | 1 | 2 | 3) => void;
  onResetField: () => void;
}

/** Centered Kingler-style Field column combining Option B's Speed Check header with Option C's compact tabbed side modifiers. */
function CalcFieldPanel({
  fieldState,
  fieldTab,
  onChangeTab,
  playerLabel,
  opponentLabel,
  playerSpeed,
  opponentSpeed,
  fasterSide,
  hasActiveModifiers,
  onPatchField,
  onToggleSideFlag,
  onSetSpikes,
  onResetField,
}: CalcFieldPanelProps): ReactElement {
  const speedBoxTone =
    fasterSide === "player"
      ? "border-indigo-200/90 bg-indigo-50/70"
      : fasterSide === "opponent"
        ? "border-rose-200/90 bg-rose-50/70"
        : "border-slate-200 bg-slate-50/80";

  const renderSideToggle = (sideKey: SideKey, theme: Side, key: SideBoolKey, label: string): ReactElement => {
    const active = fieldState[sideKey][key];
    return (
      <button
        key={`${sideKey}-${key}`}
        type="button"
        aria-pressed={active}
        onClick={() => onToggleSideFlag(sideKey, key)}
        className={`cursor-pointer truncate rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
          active
            ? `${THEME[theme].toggleOn} border-transparent shadow-2xs font-semibold`
            : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
        }`}>
        {label}
      </button>
    );
  };

  return (
    <aside
      aria-label="Field conditions"
      className="h-full rounded-xl border border-slate-200 bg-white p-3 shadow-xs space-y-3">
      {/* Option B: Speed Check Header */}
      <div className={`rounded-lg border px-2.5 py-2 space-y-1 ${speedBoxTone}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-wide text-slate-600 uppercase">
            <Zap className="h-3 w-3 shrink-0" />
            Speed Check
          </span>
          {hasActiveModifiers && (
            <button
              type="button"
              onClick={onResetField}
              title="Reset field modifiers and crits"
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-indigo-600 transition hover:text-indigo-800">
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
        <div className="flex items-center justify-center gap-1.5 text-xs font-semibold tabular-nums">
          <span
            title={playerLabel}
            className={`max-w-[92px] truncate ${fasterSide === "player" ? "text-indigo-700" : "text-slate-500"}`}>
            {playerLabel}
          </span>
          <span className={fasterSide === "player" ? "text-indigo-700" : "text-slate-600"}>{playerSpeed}</span>
          <span className="text-[10px] text-slate-400" aria-hidden="true">
            {fasterSide === "player" ? "▶" : fasterSide === "opponent" ? "◀" : "="}
          </span>
          <span className={fasterSide === "opponent" ? "text-rose-700" : "text-slate-600"}>{opponentSpeed}</span>
          <span
            title={opponentLabel}
            className={`max-w-[92px] truncate ${fasterSide === "opponent" ? "text-rose-700" : "text-slate-500"}`}>
            {opponentLabel}
          </span>
        </div>
      </div>

      {/* Global Field Controls */}
      <div className="space-y-1.5">
        <Segmented
          fullWidth
          options={GAME_TYPE_OPTIONS}
          value={fieldState.gameType}
          onChange={(gameType) => onPatchField({ gameType })}
        />
        <Segmented
          fullWidth
          options={WEATHER_OPTIONS}
          value={fieldState.weather}
          onChange={(weather) => onPatchField({ weather })}
        />
        <button
          type="button"
          aria-pressed={fieldState.isGravity}
          onClick={() => onPatchField({ isGravity: !fieldState.isGravity })}
          className={`w-full cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
            fieldState.isGravity
              ? "border-indigo-500 bg-indigo-600 font-semibold text-white shadow-2xs"
              : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
          }`}>
          Gravity
        </button>
      </div>

      {/* Option C: Tabbed Side Modifiers */}
      <div className="border-t border-slate-200/80 pt-2.5 space-y-2">
        <div role="tablist" aria-label="Field modifier category" className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
          {FIELD_TABS.map(({ id, label }) => {
            const count = countTabModifiers(fieldState, id);
            const active = fieldTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeTab(id)}
                className={`flex-1 cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                  active ? "bg-white font-semibold text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"
                }`}>
                {label}
                {count > 0 && <span className="ml-0.5 text-[10px] font-semibold text-indigo-600">({count})</span>}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-center text-[10px] font-semibold tracking-wide uppercase">
          <span className={THEME.player.text}>Your Side</span>
          <span className={THEME.opponent.text}>Opp Side</span>
        </div>

        {fieldTab === "screens" && (
          <div className="grid grid-cols-2 gap-1.5">
            {FIELD_SCREENS_TOGGLES.map(({ key, label }) => (
              <div key={key} className="contents">
                {renderSideToggle("playerSide", "player", key, label)}
                {renderSideToggle("opponentSide", "opponent", key, label)}
              </div>
            ))}
          </div>
        )}

        {fieldTab === "hazards" && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              {renderSideToggle("playerSide", "player", "isSR", "Stealth Rock")}
              {renderSideToggle("opponentSide", "opponent", "isSR", "Stealth Rock")}
            </div>
            <div className="space-y-1">
              <div className="text-center text-[10px] font-medium text-slate-500">Spikes</div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex overflow-hidden rounded-md border border-slate-200 bg-slate-50 divide-x divide-slate-200">
                  {SPIKES_LEVELS.map((n) => (
                    <button
                      key={`p-sp-${n}`}
                      type="button"
                      aria-label={`Your side ${n} Spikes`}
                      aria-pressed={fieldState.playerSide.spikes === n}
                      onClick={() => onSetSpikes("playerSide", n)}
                      className={`flex-1 cursor-pointer py-1 text-[11px] font-medium transition ${
                        fieldState.playerSide.spikes === n
                          ? `${THEME.player.toggleOn} font-semibold`
                          : "text-slate-600 hover:bg-white hover:text-slate-900"
                      }`}>
                      {n}
                    </button>
                  ))}
                </div>
                <div className="flex overflow-hidden rounded-md border border-slate-200 bg-slate-50 divide-x divide-slate-200">
                  {SPIKES_LEVELS_REVERSED.map((n) => (
                    <button
                      key={`o-sp-${n}`}
                      type="button"
                      aria-label={`Opponent side ${n} Spikes`}
                      aria-pressed={fieldState.opponentSide.spikes === n}
                      onClick={() => onSetSpikes("opponentSide", n)}
                      className={`flex-1 cursor-pointer py-1 text-[11px] font-medium transition ${
                        fieldState.opponentSide.spikes === n
                          ? `${THEME.opponent.toggleOn} font-semibold`
                          : "text-slate-600 hover:bg-white hover:text-slate-900"
                      }`}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {fieldTab === "more" && (
          <div className="grid grid-cols-2 gap-1.5">
            {FIELD_MORE_TOGGLES.map(({ key, label }) => (
              <div key={key} className="contents">
                {renderSideToggle("playerSide", "player", key, label)}
                {renderSideToggle("opponentSide", "opponent", key, label)}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function TrainerCardLink({ onClick }: { onClick: () => void }): ReactElement {
  return <button type="button" onClick={onClick} className={LINK_BTN_CLS}><span>Trainer card</span><ArrowRight className="h-3 w-3" /></button>;
}

function LabeledSelect({ label, aria, value, onChange, children }: { label: string; aria: string; value: string; onChange: (v: string) => void; children: ReactNode }): ReactElement {
  return (
    <label className="block text-xs">
      <span className={CAPTION_CLS}>{label}</span>
      <select aria-label={aria} value={value} onChange={(e) => onChange(e.target.value)} className={`w-full ${SELECT_CLS}`}>{children}</select>
    </label>
  );
}

function NumField({ label, aria, value, fallback, onChange }: { label: string; aria: string; value: number; fallback: number; onChange: (v: number) => void }): ReactElement {
  return (
    <label className="inline-flex items-center gap-1 text-xs text-slate-600">
      <span className="font-medium">{label}</span>
      <input type="number" inputMode="numeric" min={1} max={100} aria-label={aria} value={value} onChange={(e) => onChange(parseOr(e.target.value, fallback, 1, 100))} className={NUM_CLS} />
    </label>
  );
}

interface CalcSidePanelProps {
  side: Side;
  bundle: GameBundle;
  state: CalcPokemonState;
  catalog: SharedOptionsCatalog;
  onChange: (next: CalcPokemonState) => void;
  onOpenTab?: OpenTab;
}

/** One editable Pokémon card; used for both the attacker (left) and defender (right). */
function CalcSidePanel({ side, bundle, state, catalog, onChange, onOpenTab }: CalcSidePanelProps): ReactElement {
  const pokemon = bundle.pokemon[state.pokemonSlug];
  const set = (patch: Partial<CalcPokemonState>): void => onChange({ ...state, ...patch });
  const aria = (what: string): string => `${side} ${what}`;

  // These lists hold hundreds of <option>s. Memoising the elements lets React skip
  // them when unrelated card state changes, and the four move selects share one list.
  const { moveOptions, abilityOptions, natureOptions, itemOptions } = useMemo(() => {
    const learnset = getLearnsetMoveSlugs(pokemon, bundle.moves);
    const learnSet = new Set(learnset);
    const species = (pokemon?.abilities ?? []).map((slug) => ({
      slug,
      name: bundle.abilities[slug]?.name ?? formatSlugFallback(slug),
    }));
    const speciesSet = new Set(species.map((a) => a.slug));
    const opts = (items: Array<{ slug: string; name: string }>, prefix: string): ReactElement[] =>
      items.map((i) => (
        <option key={`${prefix}:${i.slug}`} value={i.slug}>
          {i.name}
        </option>
      ));
    return {
      moveOptions: (
        <>
          {learnset.length > 0 && (
            <optgroup label="Learnset">
              {learnset.map((slug) => <option key={`ls:${slug}`} value={slug}>{moveLabel(bundle.moves[slug])}</option>)}
            </optgroup>
          )}
          <optgroup label="All Moves">
            {catalog.sortedMoves.filter(({ slug }) => !learnSet.has(slug)).map(({ slug, entry }) => (
              <option key={`all:${slug}`} value={slug}>{moveLabel(entry)}</option>
            ))}
          </optgroup>
        </>
      ),
      abilityOptions: (
        <>
          <option value="">(None)</option>
          {species.length > 0 && <optgroup label="Species Abilities">{opts(species, "sp")}</optgroup>}
          <optgroup label="All Abilities">
            {opts(catalog.sortedAbilities.filter((a) => !speciesSet.has(a.slug)), "all")}
          </optgroup>
        </>
      ),
      natureOptions: opts(catalog.sortedNatures.map((n) => ({ slug: n.slug, name: n.label })), "n"),
      itemOptions: opts(catalog.sortedItems, "i"),
    };
  }, [pokemon, bundle.moves, bundle.abilities, catalog]);

  const typeLabel = (slug: string): string => bundle.types[slug]?.name ?? formatSlugFallback(slug);
  const spriteFallback = <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">?</div>;
  const setSpread = (field: "ivs" | "evs", stat: (typeof STAT_KEYS)[number], value: number): void =>
    set({ [field]: { ...state[field], [stat]: value } });

  return (
    <section className={`h-full rounded-xl border bg-white shadow-xs ${THEME[side].border} p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${THEME[side].badge}`}>
          {side === "player" ? <Shield className="h-3 w-3" /> : <Swords className="h-3 w-3" />}
          {side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
        </span>
        {state.label && <span className="truncate text-xs font-medium text-slate-500">{state.label}</span>}
      </div>
      {/* Header: Sprite, Species, Types, Level, Status, HP % */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5">
        {pokemon ? <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={48} /> : spriteFallback}
        <div className="min-w-[140px] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {pokemon && onOpenTab ? (
              <button
                type="button"
                onClick={() => onOpenTab("pokemon", state.pokemonSlug, pokemon.display_name)}
                className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-slate-900 transition hover:text-indigo-600">
                <span>{pokemon.display_name}</span>
                <ExternalLink className="h-3 w-3 text-slate-400" />
              </button>
            ) : (
              <span className="text-sm font-semibold text-slate-900">
                {pokemon?.display_name ?? (formatSlugFallback(state.pokemonSlug) || "Unknown")}
              </span>
            )}
            <div className="flex items-center gap-1">
              {(pokemon?.types ?? []).map((t) => <TypeBadge key={t} type={t} size="xs" onClick={onOpenTab ? () => onOpenTab("type", t, typeLabel(t)) : undefined} />)}
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <NumField label="Lv." aria={aria("level")} value={state.level} fallback={1} onChange={(level) => set({ level })} />
            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="font-medium">Status</span>
              <select aria-label={aria("status")} value={state.status} onChange={(e) => set({ status: e.target.value as CalcStatus })} className={SMALL_SELECT_CLS}>
                {STATUS_OPTIONS.map(([val, lbl]) => <option key={val || "healthy"} value={val}>{lbl}</option>)}
              </select>
            </label>
            <NumField label="HP%" aria={aria("HP percent")} value={state.curHpPercent} fallback={100} onChange={(curHpPercent) => set({ curHpPercent })} />
          </div>
        </div>
      </div>
      {/* Ability, Nature, Held Item */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <LabeledSelect label="Ability" aria={aria("ability")} value={state.ability ?? ""} onChange={(v) => set({ ability: v || null })}>
          {abilityOptions}
        </LabeledSelect>
        <LabeledSelect label="Nature" aria={aria("nature")} value={state.nature ?? "hardy"} onChange={(v) => set({ nature: v || null })}>
          {natureOptions}
        </LabeledSelect>
        <LabeledSelect label="Held Item" aria={aria("held item")} value={state.heldItem ?? ""} onChange={(v) => set({ heldItem: v || null })}>
          <option value="">(None)</option>
          {itemOptions}
        </LabeledSelect>
      </div>
      {/* Stat Boosts Row */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">Stat Stages</span>
          {BOOST_FIELDS.some(([key]) => state.boosts[key] !== 0) && (
            <button type="button" onClick={() => set({ boosts: { ...ZERO_BOOSTS } })} className="cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-800">Reset stages</button>
          )}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {BOOST_FIELDS.map(([key, label]) => {
            const val = state.boosts[key];
            const tone =
              val > 0
                ? "border-indigo-300 bg-indigo-50 text-indigo-800 font-semibold"
                : val < 0
                  ? "border-rose-300 bg-rose-50 text-rose-800 font-semibold"
                  : "border-slate-300 bg-white text-slate-700";
            return (
              <label key={key} className="block text-center">
                <span className="mb-0.5 block text-[10px] font-medium text-slate-500">{label}</span>
                <select
                  aria-label={aria(`${label} boost`)}
                  value={val}
                  onChange={(e) => set({ boosts: { ...state.boosts, [key]: clampInt(Number.parseInt(e.target.value, 10), -6, 6) } })}
                  className={`w-full rounded-md border px-1 py-1.5 sm:py-1 text-center text-base sm:text-xs focus:border-indigo-500 focus:outline-none ${tone}`}>
                  {BOOST_VALUES.map((n) => <option key={n} value={n}>{n > 0 ? `+${n}` : `${n}`}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      </div>
      {/* 4 Move Slots (2x2) */}
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-600">Moves</span>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => {
            const slug = state.moves[idx] ?? "";
            const entry = slug ? bundle.moves[slug] : undefined;
            return (
              <div key={idx} className="flex items-center gap-1">
                <select
                  aria-label={aria(`move ${idx + 1}`)}
                  value={slug}
                  onChange={(e) => {
                    const moves = [0, 1, 2, 3].map((i) => state.moves[i] ?? "");
                    moves[idx] = e.target.value;
                    set({ moves });
                  }}
                  className={`min-w-0 flex-1 ${SELECT_CLS}`}>
                  <option value="">— Move {idx + 1} —</option>
                  {moveOptions}
                </select>
                {onOpenTab && entry && (
                  <ExternalButton
                    title={`Open ${entry.name} tab`}
                    onClick={() => onOpenTab("move", slug, entry.name)}
                    className="rounded-md border border-slate-200 p-1 text-slate-400 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600" />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {/* Collapsible IVs & EVs Disclosure */}
      <details className="group rounded-lg border border-slate-200 bg-slate-50/70">
        <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-medium text-slate-700 select-none hover:text-slate-900">
          <span className="inline-flex items-center gap-1.5">
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" />
            IVs &amp; EVs
          </span>
          <span className="text-[11px] text-slate-500">EVs: {getTotalEvs(state.evs)}/510</span>
        </summary>
        <div className="space-y-2 border-t border-slate-200 px-2.5 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] text-slate-500">IVs (0–31) / EVs (0–252)</span>
            <div className="flex items-center gap-1">
              {SPREAD_PRESETS.map(([label, field, spread]) => (
                <button key={label} type="button" onClick={() => set({ [field]: { ...spread } })} className={MICRO_BTN_CLS}>{label}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-1.5">
            {STAT_KEYS.map((stat) => (
              <div key={stat} className="space-y-1 text-center">
                <span className="block text-[10px] font-semibold text-slate-500">{STAT_SHORT_LABELS[stat]}</span>
                {SPREAD_FIELDS.map(({ field, label, max, cls }) => (
                  <input
                    key={field}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={max}
                    aria-label={aria(`${STAT_SHORT_LABELS[stat]} ${label}`)}
                    placeholder={label}
                    value={state[field][stat]}
                    onChange={(e) => setSpread(field, stat, parseOr(e.target.value, 0, 0, max))}
                    className={`w-full rounded border border-slate-300 bg-white px-1 py-1 sm:py-0.5 text-center text-base sm:text-[11px] ${cls} focus:border-indigo-500 focus:outline-none`} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </details>
    </section>
  );
}

/**
 * Interactive bidirectional Kingler-style Damage Calculator workspace backed by `@smogon/calc`.
 */
export function DamageCalcWorkspace({
  bundle,
  dexIndex,
  run,
  initialTrainerId,
  initialPartyIndex,
  onOpenTab,
  trainerQueue = null,
  onActivateTrainerQueue,
  onClearTrainerQueue,
  onToggleTrainerBeaten,
  onUpdateEncounter,
}: DamageCalcWorkspaceProps): ReactElement {
  const catalog = useMemo(() => buildCatalog(bundle), [bundle]);
  const aliveCaught = useMemo(() => getAliveCaughtEncounters(bundle, run), [bundle, run]);

  // Initialize lazily from bundle/run; reset explicitly on run/game change below.
  /* eslint-disable react-hooks/exhaustive-deps */
  const initialPlayer = useMemo(() => getInitialPlayerSelection(bundle, run), []);
  const initialOpp = useMemo(
    () => resolveTrainerSelection(bundle, dexIndex, run, initialTrainerId, initialPartyIndex),
    [],
  );
  /* eslint-enable react-hooks/exhaustive-deps */

  const [playerState, setPlayerState] = useState<CalcPokemonState>(initialPlayer.state);
  const [selectedEncounterLocId, setSelectedEncounterLocId] = useState<string | null>(initialPlayer.locationId);
  const [selectedTrainerId, setSelectedTrainerId] = useState<string | null>(initialOpp.trainerId);
  const [selectedPartyIndex, setSelectedPartyIndex] = useState<number>(initialOpp.partyIndex);
  const [opponentState, setOpponentState] = useState<CalcPokemonState>(initialOpp.state);
  const [trainerSearch, setTrainerSearch] = useState<string>("");
  const [fieldState, setFieldState] = useState<CalcFieldState>(() => {
    const t = initialOpp.trainerId ? bundle.trainers[initialOpp.trainerId] : undefined;
    return {
      ...DEFAULT_FIELD_STATE,
      gameType: t ? gameTypeOf(t) : "Singles",
      playerCrits: [...NO_CRITS],
      opponentCrits: [...NO_CRITS],
      playerSide: { ...DEFAULT_SIDE_FIELD },
      opponentSide: { ...DEFAULT_SIDE_FIELD },
    };
  });
  const [fieldTab, setFieldTab] = useState<FieldTab>("screens");
  const [selectedMoveKey, setSelectedMoveKey] = useState<{ side: Side; index: number } | null>(null);
  const [mobileActiveSide, setMobileActiveSide] = useState<Side>("player");
  const [mobileFieldOpen, setMobileFieldOpen] = useState<boolean>(false);

  const patchField = (patch: Partial<CalcFieldState>): void => setFieldState((prev) => ({ ...prev, ...patch }));
  const toggleSideFlag = (side: SideKey, key: SideBoolKey): void =>
    setFieldState((prev) => ({ ...prev, [side]: { ...prev[side], [key]: !prev[side][key] } }));
  const setSideSpikes = (side: SideKey, spikes: 0 | 1 | 2 | 3): void =>
    setFieldState((prev) => ({ ...prev, [side]: { ...prev[side], spikes } }));
  const toggleMoveCrit = (side: Side, slotIndex: number): void =>
    setFieldState((prev) => {
      const key = side === "player" ? "playerCrits" : "opponentCrits";
      const next = [...prev[key]] as [boolean, boolean, boolean, boolean];
      if (slotIndex >= 0 && slotIndex < 4) {
        next[slotIndex] = !next[slotIndex];
      }
      return { ...prev, isCrit: false, [key]: next };
    });
  const resetField = (): void =>
    setFieldState((prev) => ({
      ...DEFAULT_FIELD_STATE,
      gameType: prev.gameType,
      playerCrits: [...NO_CRITS],
      opponentCrits: [...NO_CRITS],
      playerSide: { ...DEFAULT_SIDE_FIELD },
      opponentSide: { ...DEFAULT_SIDE_FIELD },
    }));

  // Sync player state when switching runs or games.
  useEffect(() => {
    const next = getInitialPlayerSelection(bundle, run);
    setPlayerState(next.state);
    setSelectedEncounterLocId(next.locationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.meta.id, run.id]);

  // Sync opponent trainer & party slot when initialTrainerId / initialPartyIndex / game / run changes.
  useEffect(() => {
    const next = resolveTrainerSelection(bundle, dexIndex, run, initialTrainerId, initialPartyIndex);
    setSelectedTrainerId(next.trainerId);
    setSelectedPartyIndex(next.partyIndex);
    setOpponentState(next.state);
    setSelectedMoveKey(null);
    const trainer = next.trainerId ? bundle.trainers[next.trainerId] : undefined;
    if (trainer) {
      patchField({ gameType: gameTypeOf(trainer) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.meta.id, run.id, initialTrainerId, initialPartyIndex]);

  const activeTrainer = selectedTrainerId ? bundle.trainers[selectedTrainerId] : undefined;
  const validQueueIds = useMemo(
    () => (trainerQueue?.trainerIds ?? []).filter((id) => Boolean(bundle.trainers[id])),
    [trainerQueue, bundle.trainers],
  );
  const isQueueActive = Boolean(trainerQueue) && validQueueIds.length > 0;
  const activeQueueIndex = isQueueActive && selectedTrainerId ? validQueueIds.indexOf(selectedTrainerId) : -1;
  const hasPrevTrainer = activeQueueIndex > 0;
  const hasNextTrainer = activeQueueIndex >= 0 ? activeQueueIndex < validQueueIds.length - 1 : validQueueIds.length > 0;
  const isBeaten = (id: string): boolean => Boolean(run.beatenTrainers[id]?.beaten);

  const matchup = useMemo(
    () => calculateMatchup(bundle, playerState, opponentState, fieldState),
    [bundle, playerState, opponentState, fieldState],
  );
  const movesFor = (side: Side): MoveCalcResult[] => (side === "player" ? matchup.playerMoves : matchup.opponentMoves);

  // Resolve the currently highlighted move for the Formula & 16 Rolls Bar.
  const activeMoveSelection = useMemo<{ side: Side; index: number; result: MoveCalcResult } | null>(() => {
    const picked = selectedMoveKey && matchup[selectedMoveKey.side === "player" ? "playerMoves" : "opponentMoves"][selectedMoveKey.index];
    if (selectedMoveKey && picked) {
      return { ...selectedMoveKey, result: picked };
    }
    if (matchup.playerMoves.length > 0) {
      let best = 0;
      matchup.playerMoves.forEach((m, i) => {
        if (m.maxPercent > matchup.playerMoves[best].maxPercent) best = i;
      });
      return { side: "player", index: best, result: matchup.playerMoves[best] };
    }
    if (matchup.opponentMoves.length > 0) {
      return { side: "opponent", index: 0, result: matchup.opponentMoves[0] };
    }
    return null;
  }, [selectedMoveKey, matchup]);

  const pokemonOptions = useMemo(
    () =>
      catalog.sortedPokemon.map(({ slug, entry }) => <option key={slug} value={slug}>#{entry.regional_dex ?? entry.id} {entry.display_name}</option>),
    [catalog.sortedPokemon],
  );

  const locationName = (trainer: TrainerEntry): string | undefined =>
    trainer.location_id ? bundle.locations[trainer.location_id]?.name : undefined;

  const { filteredBosses, filteredAllTrainers } = useMemo(() => {
    const q = trainerSearch.trim().toLowerCase();
    if (!q) {
      return { filteredBosses: dexIndex.bosses, filteredAllTrainers: catalog.sortedAllTrainers };
    }
    const matches = ({ id, trainer }: { id: string; trainer: TrainerEntry }): boolean =>
      [formatTrainerDisplayName(trainer), trainer.name, trainer.trainer_class, locationName(trainer) ?? "", id].some(
        (s) => s.toLowerCase().includes(q),
      );
    return {
      filteredBosses: dexIndex.bosses.filter(matches),
      filteredAllTrainers: catalog.sortedAllTrainers.filter(matches),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dexIndex.bosses, catalog.sortedAllTrainers, trainerSearch, bundle.locations]);

  const trainerSearchResults = useMemo(() => {
    if (!trainerSearch.trim()) return [];
    const seen = new Set<string>();
    return [...filteredBosses, ...filteredAllTrainers]
      .filter((item) => !seen.has(item.id) && seen.add(item.id))
      .slice(0, 12);
  }, [filteredAllTrainers, filteredBosses, trainerSearch]);

  const isActiveTrainerInFiltered =
    !selectedTrainerId ||
    !trainerSearch.trim() ||
    [...filteredBosses, ...filteredAllTrainers].some(({ id }) => id === selectedTrainerId);

  const handlePlayerStateChange = (next: CalcPokemonState): void => {
    setPlayerState(next);
    if (selectedEncounterLocId && onUpdateEncounter) {
      const patch: { level?: number; moves?: string[] } = {};
      if (next.level !== playerState.level) {
        patch.level = next.level;
      }
      const prevMoves = [0, 1, 2, 3].map((i) => playerState.moves[i] ?? "");
      const nextMoves = [0, 1, 2, 3].map((i) => next.moves[i] ?? "");
      if (nextMoves.some((m, i) => m !== prevMoves[i])) {
        patch.moves = nextMoves.filter(Boolean);
      }
      if (patch.level !== undefined || patch.moves !== undefined) {
        onUpdateEncounter(selectedEncounterLocId, patch);
      }
    }
  };

  const handleSelectCaughtEncounter = (record: EncounterRecord): void => {
    setSelectedEncounterLocId(record.locationId);
    setPlayerState(buildCalcStateFromEncounter(bundle, record));
    patchField({ playerCrits: [...NO_CRITS] });
  };

  const handleSelectCustomPlayerPokemon = (pokemonSlug: string): void => {
    if (!pokemonSlug) return;
    setSelectedEncounterLocId(null);
    setPlayerState(buildCalcStateFromPokemon(bundle, pokemonSlug, playerState.level));
    patchField({ playerCrits: [...NO_CRITS] });
  };

  const handleSelectTrainer = (trainerId: string, options?: { syncQueue?: boolean }): void => {
    const trainer = bundle.trainers[trainerId];
    setSelectedTrainerId(trainerId);
    setSelectedPartyIndex(0);
    setSelectedMoveKey(null);
    if (trainer && trainer.party.length > 0) {
      setOpponentState(buildCalcStateFromTrainerPokemon(bundle, trainer.party[0]));
      patchField({ gameType: gameTypeOf(trainer), opponentCrits: [...NO_CRITS] });
    }
    if (options?.syncQueue) {
      setTrainerSearch("");
      const queue = getTrainerRouteQueue(bundle, dexIndex, run, trainerId);
      if (queue && onActivateTrainerQueue) {
        onActivateTrainerQueue(queue);
      } else if (!queue && onClearTrainerQueue) {
        onClearTrainerQueue();
      }
    }
  };

  const handleSelectEnemyPartyMon = (index: number): void => {
    if (!activeTrainer?.party[index]) return;
    setSelectedPartyIndex(index);
    setSelectedMoveKey(null);
    setOpponentState(buildCalcStateFromTrainerPokemon(bundle, activeTrainer.party[index]));
    patchField({ opponentCrits: [...NO_CRITS] });
  };

  const handleStepQueue = (delta: -1 | 1): void => {
    if (!isQueueActive) return;
    const baseIdx = activeQueueIndex >= 0 ? activeQueueIndex : delta > 0 ? -1 : 0;
    const nextIdx = baseIdx + delta;
    if (nextIdx >= 0 && nextIdx < validQueueIds.length) {
      handleSelectTrainer(validQueueIds[nextIdx]);
    }
  };

  const speedBadge = speedBadgeFor(matchup, playerState, opponentState);
  const activeCritCount =
    fieldState.playerCrits.filter(Boolean).length + fieldState.opponentCrits.filter(Boolean).length;
  const activeFieldModifierCount =
    Number(fieldState.weather !== "") +
    Number(fieldState.isGravity) +
    countSideModifiers(fieldState.playerSide) +
    countSideModifiers(fieldState.opponentSide);
  const hasAnyResettableState = activeFieldModifierCount > 0 || activeCritCount > 0 || fieldState.isCrit;

  const sides = [
    { side: "player" as const, state: playerState, set: setPlayerState },
    { side: "opponent" as const, state: opponentState, set: setOpponentState },
  ];
  const otherLabel = (side: Side): string => (side === "player" ? opponentState.label : playerState.label);

  const trainerCardLink =
    onOpenTab && selectedTrainerId && activeTrainer ? (
      <TrainerCardLink onClick={() => onOpenTab("trainer", selectedTrainerId, activeTrainer.name)} />
    ) : null;

  const renderMoveList = (side: Side, title: string): ReactElement => {
    const moves = movesFor(side);
    const select = (index: number): void => setSelectedMoveKey({ side, index });
    return (
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className={`truncate text-xs font-semibold ${THEME[side].text}`}>{title}</h3>
          <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
            Target HP: {side === "player" ? matchup.opponentMaxHp : matchup.playerMaxHp}
          </span>
        </div>
        {moves.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-400">No moves selected</p>
        ) : (
          <div className="space-y-1.5">
            {moves.map((move, idx) => {
              const selected = activeMoveSelection?.side === side && activeMoveSelection.index === idx;
              const rowAccent = selected
                ? `${side === "player" ? "border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-300" : "border-rose-400 bg-rose-50/70 ring-1 ring-rose-300"}`
                : "border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50";
              const isStatusMove = move.category === "status";
              const displayKo = isStatusMove ? "—" : move.koText;
              return (
                <div
                  key={`${side}-${move.moveSlug}-${move.slotIndex}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => select(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      select(idx);
                    }
                  }}
                  className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-x-2 gap-y-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition sm:grid-cols-[minmax(0,1fr)_64px_28px_40px_98px_112px] ${rowAccent}`}>
                  {/* Col 1: Move Name + External Link */}
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="truncate font-semibold text-slate-800">{move.moveName}</span>
                    {onOpenTab && (
                      <ExternalButton
                        title={`View ${move.moveName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenTab("move", move.moveSlug, move.moveName);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-indigo-600" />
                    )}
                  </div>
                  {/* Col 2: Vertically Left-Aligned Type Badge */}
                  <div className="flex items-center justify-start">
                    <TypeBadge type={move.moveType} size="xs" />
                  </div>
                  {/* Col 3: Physical / Special / Status Icon */}
                  <div className="flex items-center justify-center">
                    <CategoryBadge category={move.category} />
                  </div>
                  {/* Cols 4-6: Per-Move Crit, Damage %, KO Pill (inline on sm+, second row on < sm) */}
                  <div className="col-span-3 flex items-center justify-between gap-2 sm:contents">
                    <div className="flex w-10 shrink-0 items-center justify-center sm:w-auto">
                      {isStatusMove ? (
                        <span className="select-none text-[11px] text-slate-400/50" aria-hidden="true">—</span>
                      ) : (
                        <button
                          type="button"
                          aria-pressed={move.isCrit}
                          title={`Toggle critical hit for ${move.moveName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMoveCrit(side, move.slotIndex);
                            select(idx);
                          }}
                          className={`w-full cursor-pointer rounded border px-1.5 py-0.5 text-center text-[10px] font-semibold transition ${
                            move.isCrit
                              ? "border-amber-400 bg-amber-100 text-amber-900 shadow-2xs"
                              : "border-slate-200 bg-white text-slate-500 hover:border-amber-300 hover:text-slate-800"
                          }`}>
                          Crit
                        </button>
                      )}
                    </div>
                    <div className="ml-auto flex items-center gap-2 sm:contents">
                      <span className="shrink-0 text-right font-mono text-[11px] font-medium whitespace-nowrap tabular-nums text-slate-700">
                        {move.minPercent}% – {move.maxPercent}%
                      </span>
                      <div className="flex justify-end">
                        <span
                          className={`min-w-[44px] max-w-full rounded-full border px-2 py-0.5 text-center text-[10px] leading-tight font-semibold whitespace-normal break-words ${getKoBadgeClasses(displayKo, side)}`}>
                          {displayKo}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const opponentSelectorDock = (
    <section
      aria-label="Opponent trainer selector"
      className={`rounded-xl border bg-white p-3 shadow-xs ${THEME.opponent.border} space-y-2.5 ${
        mobileActiveSide === "opponent" ? "block" : "hidden lg:block"
      }`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-[11px] font-semibold tracking-wide uppercase ${THEME.opponent.text}`}>
          Opponent Trainer
        </span>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          {!isQueueActive && activeTrainer && (
            <span className="hidden max-w-[200px] truncate sm:inline">
              {activeTrainer.trainer_class} {activeTrainer.name}
              {locationName(activeTrainer) ? ` · ${locationName(activeTrainer)}` : ""}
            </span>
          )}
          {trainerCardLink}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={trainerSearch}
            onChange={(e) => setTrainerSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && trainerSearch) {
                setTrainerSearch("");
              } else if (e.key === "Enter" && trainerSearchResults.length > 0) {
                e.preventDefault();
                handleSelectTrainer(trainerSearchResults[0].id, { syncQueue: true });
              }
            }}
            placeholder="Search trainers or gyms..."
            aria-label="Filter opponent trainers"
            enterKeyHint="search"
            className="w-full rounded-md border border-slate-300 bg-white py-1.5 sm:py-1 pr-6 pl-7 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none" />
          {trainerSearch && (
            <button
              type="button"
              onClick={() => setTrainerSearch("")}
              aria-label="Clear trainer search"
              className="absolute top-1/2 right-1.5 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {trainerSearch.trim().length > 0 && (
            <div
              role="listbox"
              aria-label="Matching trainers"
              className="absolute top-full right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
              {trainerSearchResults.length === 0 ? (
                <div className="px-2.5 py-2 text-xs text-slate-500">No matching trainers</div>
              ) : (
                trainerSearchResults.map(({ id, trainer }) => (
                  <button
                    key={id}
                    type="button"
                    role="option"
                    aria-selected={id === selectedTrainerId}
                    onClick={() => handleSelectTrainer(id, { syncQueue: true })}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-800">
                    <span className="truncate font-medium">{formatTrainerDisplayName(trainer)}</span>
                    {locationName(trainer) && <span className="shrink-0 text-[10px] text-slate-500">{locationName(trainer)}</span>}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <select aria-label="Opponent trainer" value={selectedTrainerId ?? ""} onChange={(e) => handleSelectTrainer(e.target.value, { syncQueue: true })} className={`w-full ${SELECT_CLS}`}>
          {!isActiveTrainerInFiltered && activeTrainer && selectedTrainerId && <option value={selectedTrainerId}>{formatTrainerDisplayName(activeTrainer)} (Current)</option>}
          {filteredBosses.length > 0 && (
            <optgroup label="Bosses (Gyms & E4)">
              {filteredBosses.map(({ id, trainer }) => (
                <option key={`boss:${id}`} value={id}>
                  {formatTrainerDisplayName(trainer)}{trainer.level_cap !== null ? ` (Cap ${trainer.level_cap})` : ""}
                </option>
              ))}
            </optgroup>
          )}
          {filteredAllTrainers.length > 0 && (
            <optgroup label="All Trainers">
              {filteredAllTrainers.map(({ id, trainer }) => (
                <option key={`all:${id}`} value={id}>
                  {formatTrainerDisplayName(trainer)}{locationName(trainer) ? ` — ${locationName(trainer)}` : ""}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      {isQueueActive && trainerQueue && (
        <div className={`space-y-1.5 rounded-lg border p-2 ${THEME.player.group}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                {trainerQueue.title}
              </span>
              <span className="text-[11px] font-medium text-slate-600 tabular-nums">
                Trainer {Math.max(activeQueueIndex, 0) + 1} of {validQueueIds.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                {(
                  [
                    { delta: -1, ok: hasPrevTrainer, label: "Previous trainer", Icon: ChevronLeft, cls: "rounded-l-md" },
                    { delta: 1, ok: hasNextTrainer, label: "Next trainer", Icon: ChevronRight, cls: "rounded-r-md border-l border-slate-200" },
                  ] as const
                ).map(({ delta, ok, label, Icon, cls }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => handleStepQueue(delta)}
                    disabled={!ok}
                    aria-label={label}
                    title={label}
                    className={`inline-flex cursor-pointer items-center justify-center px-1.5 py-1 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 ${cls}`}>
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
              {onToggleTrainerBeaten && selectedTrainerId && (
                <BeatenToggleButton
                  resetKey={selectedTrainerId}
                  isBeaten={isBeaten(selectedTrainerId)}
                  onToggle={(next) => onToggleTrainerBeaten(selectedTrainerId, next)}
                  variant="calc"
                  unbeatenLabel="Mark defeated" />
              )}
              {onClearTrainerQueue && (
                <button type="button" onClick={onClearTrainerQueue} className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900">
                  <X className="h-3 w-3" aria-hidden="true" /><span>Clear</span>
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:max-h-20 sm:flex-wrap sm:overflow-y-auto sm:pb-0">
            {validQueueIds.map((id) => {
              const trainer = bundle.trainers[id];
              const label = formatTrainerDisplayName(trainer);
              const beaten = isBeaten(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTrainer(id)}
                  title={`${label} (${trainer.party.length} Pokémon)`}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 sm:py-0.5 text-[11px] transition ${
                    id === selectedTrainerId
                      ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-800 shadow-2xs ring-1 ring-indigo-200"
                      : beaten
                        ? "border-emerald-200/90 bg-emerald-50/50 text-slate-600 hover:border-indigo-300 hover:bg-white"
                        : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-slate-900"
                  }`}>
                  {beaten && <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />}
                  <span className="max-w-[160px] truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {activeTrainer && activeTrainer.party.length > 0 && (
        <PickStrip label="Enemy Party">
          {activeTrainer.party.map((mon, idx) => {
            const species = bundle.pokemon[mon.pokemon_id];
            return (
              <PickChip key={`${mon.pokemon_id}-${idx}`} side="opponent" active={selectedPartyIndex === idx} onClick={() => handleSelectEnemyPartyMon(idx)}>
                {species && <PokemonBoxIcon pokemon={species} className="h-5 w-7" />}
                <span className="max-w-[96px] truncate">{species?.display_name ?? formatSlugFallback(mon.pokemon_id)}</span>
                <span className="text-[10px] text-slate-500">Lv.{mon.level}</span>
              </PickChip>
            );
          })}
        </PickStrip>
      )}
    </section>
  );

  const playerSelectorDock = (
    <section
      aria-label="Your team selector"
      className={`rounded-xl border bg-white p-3 shadow-xs ${THEME.player.border} space-y-2.5 ${
        mobileActiveSide === "player" ? "block" : "hidden lg:block"
      }`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-[11px] font-semibold tracking-wide uppercase ${THEME.player.text}`}>
          Your Team{aliveCaught.length > 0 ? ` · Party & Box (${aliveCaught.length})` : ""}
        </span>
        <label className="flex min-w-[180px] items-center gap-1.5 text-xs">
          <span className="shrink-0 text-[11px] font-medium text-slate-500">Custom</span>
          <select
            aria-label="Custom player Pokémon"
            value={playerState.pokemonSlug}
            onChange={(e) => handleSelectCustomPlayerPokemon(e.target.value)}
            className={`min-w-0 flex-1 ${SELECT_CLS}`}>
            {pokemonOptions}
          </select>
        </label>
      </div>
      {aliveCaught.length > 0 ? (
        <div className={`${STRIP_CLS} sm:max-h-28 sm:overflow-y-auto`}>
          {aliveCaught.map((record) => {
            const species = record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
            if (!species) return null;
            return (
              <PickChip key={record.locationId} side="player" active={selectedEncounterLocId === record.locationId} onClick={() => handleSelectCaughtEncounter(record)}>
                <PokemonBoxIcon pokemon={species} className="h-5 w-7" />
                <span className="max-w-[96px] truncate">{record.nickname.trim() || species.display_name}</span>
                <span className="text-[10px] text-slate-500">Lv.{record.level ?? 50}</span>
                {record.status === "party" && <span className="rounded bg-indigo-100 px-1 text-[9px] font-semibold text-indigo-700 uppercase">P</span>}
              </PickChip>
            );
          })}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
          No caught Pokémon in this run yet — pick any species from Custom above.
        </p>
      )}
    </section>
  );

  const fieldPanel = (
    <CalcFieldPanel
      fieldState={fieldState}
      fieldTab={fieldTab}
      onChangeTab={setFieldTab}
      playerLabel={playerState.label}
      opponentLabel={opponentState.label}
      playerSpeed={matchup.playerSpeed}
      opponentSpeed={matchup.opponentSpeed}
      fasterSide={matchup.fasterSide}
      hasActiveModifiers={hasAnyResettableState}
      onPatchField={patchField}
      onToggleSideFlag={toggleSideFlag}
      onSetSpikes={setSideSpikes}
      onResetField={resetField}
    />
  );

  return (
    <div className="space-y-4">
      {/* 1. Top Bidirectional Move Results Banner */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {sides.map(({ side, state }) => renderMoveList(side, `${state.label} → ${otherLabel(side)}`))}
        </div>
        {/* Selected Move Formula & 16 Rolls Bar */}
        <div className="rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3 py-2 text-[var(--ce-header-text)] shadow-xs">
          {activeMoveSelection ? (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--ce-header-text)]">{activeMoveSelection.result.fullDesc}</span>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ce-header-muted)]">
                  {activeMoveSelection.result.minDamage}–{activeMoveSelection.result.maxDamage} / {activeMoveSelection.result.defenderMaxHp} HP
                </span>
              </div>
              <div className="break-words font-mono text-[11px] leading-relaxed text-indigo-300">Rolls: ({activeMoveSelection.result.rolls.join(", ")})</div>
            </div>
          ) : <div className="text-xs text-[var(--ce-header-muted)]">Select a move above or configure movesets below to inspect damage rolls.</div>}
        </div>
      </div>

      {/* 2. Compact Speed & Field Drawer (< xl; on xl+ this lives centered between the two Pokémon) */}
      <div className="space-y-2 xl:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-xs">
          <div className={`inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${speedBadge.classes}`}>
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{speedBadge.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setMobileFieldOpen((open) => !open)}
            aria-expanded={mobileFieldOpen}
            className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              mobileFieldOpen || activeFieldModifierCount > 0
                ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
            }`}>
            <span>Field{activeFieldModifierCount > 0 ? ` (${activeFieldModifierCount})` : ""}</span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${mobileFieldOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
        {mobileFieldOpen && fieldPanel}
      </div>

      {/* Mobile Side Switcher (< lg) so live results stay right above the active editor */}
      <div role="tablist" aria-label="Calculator side" className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-xs lg:hidden">
        {sides.map(({ side, state }) => {
          const entry = bundle.pokemon[state.pokemonSlug];
          return (
            <button
              key={side}
              type="button"
              role="tab"
              aria-selected={mobileActiveSide === side}
              onClick={() => setMobileActiveSide(side)}
              className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer ${
                mobileActiveSide === side ? THEME[side].tab : "text-slate-600 hover:bg-slate-50"
              }`}>
              {entry && <PokemonBoxIcon pokemon={entry} className="h-5 w-6" />}
              <span className="truncate">{state.label}</span>
              <span className="shrink-0 text-[10px] opacity-80">Lv.{state.level}</span>
            </button>
          );
        })}
      </div>

      {/* 3. Split Selector Dock (Team Picker | Opponent Trainer & Route Queue) */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
        {playerSelectorDock}
        {opponentSelectorDock}
      </div>

      {/* 4. Symmetrical Three-Column Matchup Editor (Your Pokémon | Centered Field on xl+ | Opponent Pokémon) */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
        <div className={mobileActiveSide === "player" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
          <CalcSidePanel
            side="player"
            bundle={bundle}
            state={playerState}
            catalog={catalog}
            onChange={handlePlayerStateChange}
            onOpenTab={onOpenTab}
          />
        </div>
        <div className="hidden min-w-0 xl:block">{fieldPanel}</div>
        <div className={mobileActiveSide === "opponent" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
          <CalcSidePanel
            side="opponent"
            bundle={bundle}
            state={opponentState}
            catalog={catalog}
            onChange={setOpponentState}
            onOpenTab={onOpenTab}
          />
        </div>
      </div>
    </div>
  );
}
