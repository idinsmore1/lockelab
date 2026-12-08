import { titleCaseSlug } from "../data/format";
import { useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Info, RotateCcw, Save, Search, Shield, Swords, X, Zap } from "lucide-react";
import { BeatenToggleButton } from "./BeatenToggleButton";
import { buildCalcStateFromEncounter, buildCalcStateFromPokemon, buildCalcStateFromTrainerPokemon, calculateMatchup, DEFAULT_FIELD_STATE, DEFAULT_SIDE_FIELD, NO_CRITS, ZERO_BOOSTS, type CalcBoosts, type CalcFieldState, type CalcPokemonState, type CalcSideField, type CalcStatus, type CalcTerrain, type CalcWeather, type MoveCalcResult } from "../data/calc";
import { formatTrainerDisplayName, getNextBoss, getTrainerRouteQueue, type DerivedDexIndex } from "../data/dex";
import { fuzzyScore } from "../data/search";
import { calculateActualStats, clampInt, formatNatureLabel, getLearnsetMoveSlugs, getNatureMultiplier, getTotalEvs, MAX_IV_SPREAD, STAT_KEYS, STAT_SHORT_LABELS, ZERO_SPREAD } from "../data/stats";
import type { GameBundle, MoveEntry, PokemonEntry, StatSpread, TrainerEntry } from "../types/bundle";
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
  /** Optional callback to persist build changes on a caught run Pokémon back to the run state */
  onUpdateEncounter?: (
    locationId: string,
    patch: Partial<
      Pick<EncounterRecord, "level" | "moves" | "ability" | "nature" | "heldItem" | "ivs" | "evs">
    >,
  ) => void;
}

type Side = "player" | "opponent";
type OpenTab = DamageCalcWorkspaceProps["onOpenTab"];
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;
type FieldTab = "screens" | "hazards" | "more";

// Class names are written out in full so Tailwind's scanner can see them.
// Player & Opponent use --ce-calc-player-* / --ce-calc-opponent-* CSS vars with
// fallbacks so crimson themes never collapse both sides into red.
const THEME: Record<
  Side,
  { border: string; badge: string; text: string; tab: string; chipActive: string; chipIdle: string; group: string; toggleOn: string }
> = {
  player: {
    border: "border-[var(--ce-calc-player-border,#c7d2fe)]",
    badge: "bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] border-[var(--ce-calc-player-border,#c7d2fe)]",
    text: "text-[var(--ce-calc-player-text,#4338ca)]",
    tab: "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white shadow-xs",
    chipActive: "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] font-semibold text-[var(--ce-calc-player-text,#4338ca)] shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-[var(--ce-calc-player-border,#c7d2fe)] hover:bg-white",
    group: "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)]",
    toggleOn: "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white",
  },
  opponent: {
    border: "border-[var(--ce-calc-opponent-border,#fecdd3)]",
    badge: "bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[var(--ce-calc-opponent-text,#be123c)] border-[var(--ce-calc-opponent-border,#fecdd3)]",
    text: "text-[var(--ce-calc-opponent-text,#be123c)]",
    tab: "bg-[var(--ce-calc-opponent-accent,#e11d48)] text-white shadow-xs",
    chipActive: "border-[var(--ce-calc-opponent-accent,#e11d48)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] font-semibold text-[var(--ce-calc-opponent-text,#be123c)] shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-[var(--ce-calc-opponent-border,#fecdd3)] hover:bg-white",
    group: "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)]",
    toggleOn: "bg-[var(--ce-calc-opponent-accent,#e11d48)] text-white",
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
  { key: "isAuroraVeil", label: "Aurora Veil" },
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
const WEATHER_OPTIONS: ReadonlyArray<{ value: CalcWeather; label: string }> = [
  { value: "", label: "None" },
  { value: "Sun", label: "Sun" },
  { value: "Rain", label: "Rain" },
  { value: "Sand", label: "Sand" },
  { value: "Hail", label: "Hail" },
  { value: "Snow", label: "Snow" },
];
const TERRAIN_OPTIONS: ReadonlyArray<{ value: CalcTerrain; label: string }> = [
  { value: "None", label: "None" },
  { value: "Electric", label: "Electric" },
  { value: "Grassy", label: "Grassy" },
  { value: "Misty", label: "Misty" },
  { value: "Psychic", label: "Psychic" },
];
const GAME_TYPE_OPTIONS = (["Singles", "Doubles"] as const).map((m) => ({ value: m, label: m }));

const formatSlugFallback = (slug: string): string => titleCaseSlug(slug, "-");
const gameTypeOf = (trainer: TrainerEntry): "Doubles" | "Singles" =>
  trainer.battle_format === "doubles" || trainer.battle_format === "multi"
    ? "Doubles"
    : "Singles";
const byLabel = <T,>(key: (item: T) => string) => (a: T, b: T): number => key(a).localeCompare(key(b));

function getKoBadgeClasses(koText: string, side: Side): string {
  if (/OHKO|2HKO/i.test(koText)) {
    return side === "player"
      ? "border-emerald-200 bg-emerald-100 text-emerald-800"
      : "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[var(--ce-calc-opponent-text,#be123c)]";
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
      : (getNextBoss(dexIndex, run.beatenTrainers, { bundle, run })?.id ??
        Object.keys(bundle.trainers)[0] ??
        null);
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
      classes:
        "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)]",
      text: `${p.label} (Spe ${m.playerSpeed}) outspeeds ${o.label} (Spe ${m.opponentSpeed})`,
    };
  }
  if (m.fasterSide === "opponent") {
    return {
      classes:
        "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[var(--ce-calc-opponent-text,#be123c)]",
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

/** Scrollable chip dock with visible desktop scrollbar and dynamic top/bottom scroll fades. */
function ScrollableChipStrip({
  itemCount,
  maxHeightClass = "sm:max-h-32",
  children,
}: {
  itemCount: number;
  maxHeightClass?: string;
  children: ReactNode;
}): ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ canScrollUp: false, canScrollDown: false });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const update = () => {
      const hasVerticalOverflow = el.scrollHeight - el.clientHeight > 2;
      const canScrollUp = hasVerticalOverflow && el.scrollTop > 2;
      const canScrollDown = hasVerticalOverflow && el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      setScrollState((prev) =>
        prev.canScrollUp === canScrollUp && prev.canScrollDown === canScrollDown
          ? prev
          : { canScrollUp, canScrollDown },
      );
    };

    update();
    el.addEventListener("scroll", update, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [itemCount]);

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        className={`flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-x-hidden sm:overflow-y-auto sm:pr-1.5 sm:pb-1 sm-visible-scrollbar ${maxHeightClass}`}
      >
        {children}
      </div>
      {scrollState.canScrollUp && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-2 left-0 hidden h-4 bg-gradient-to-b from-[var(--ce-surface)] to-transparent sm:block"
        />
      )}
      {scrollState.canScrollDown && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-0 left-0 hidden h-7 items-end justify-center bg-gradient-to-t from-[var(--ce-surface)] via-[var(--ce-surface)]/85 to-transparent pb-0.5 sm:flex"
        >
          <span className="inline-flex items-center gap-0.5 rounded-full border border-slate-200 bg-[var(--ce-surface)]/95 px-2 py-0.5 text-[10px] font-medium text-slate-500 shadow-2xs">
            <ChevronDown className="h-3 w-3" />
            Scroll
          </span>
        </div>
      )}
    </div>
  );
}

/** Segmented pill group (game type, weather, terrain). */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  className = "",
  fullWidth = false,
  gridCols,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  className?: string;
  fullWidth?: boolean;
  gridCols?: 2 | 3;
}): ReactElement {
  const layoutClass = gridCols
    ? `grid ${gridCols === 3 ? "grid-cols-3" : "grid-cols-2"} gap-0.5 w-full`
    : `${fullWidth ? "flex w-full" : "inline-flex"} items-center`;
  return (
    <div className={`${layoutClass} rounded-lg border border-slate-200 bg-slate-100 p-0.5 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value || "none"}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`${fullWidth && !gridCols ? "flex-1" : ""} cursor-pointer truncate rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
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
    Number(side.isAuroraVeil) +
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
      Number(p.isAuroraVeil) + Number(o.isAuroraVeil) +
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
      ? "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)]"
      : fasterSide === "opponent"
        ? "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)]"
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
            className={`max-w-[92px] truncate ${fasterSide === "player" ? "text-[var(--ce-calc-player-text,#4338ca)]" : "text-slate-500"}`}>
            {playerLabel}
          </span>
          <span className={fasterSide === "player" ? "text-[var(--ce-calc-player-text,#4338ca)]" : "text-slate-600"}>{playerSpeed}</span>
          <span className="text-[10px] text-slate-400" aria-hidden="true">
            {fasterSide === "player" ? "▶" : fasterSide === "opponent" ? "◀" : "="}
          </span>
          <span className={fasterSide === "opponent" ? "text-[var(--ce-calc-opponent-text,#be123c)]" : "text-slate-600"}>{opponentSpeed}</span>
          <span
            title={opponentLabel}
            className={`max-w-[92px] truncate ${fasterSide === "opponent" ? "text-[var(--ce-calc-opponent-text,#be123c)]" : "text-slate-500"}`}>
            {opponentLabel}
          </span>
        </div>
      </div>

      {/* Global Field Controls */}
      <div className="space-y-2">
        <Segmented
          fullWidth
          options={GAME_TYPE_OPTIONS}
          value={fieldState.gameType}
          onChange={(gameType) => onPatchField({ gameType })}
        />
        <div>
          <span className="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Weather</span>
          <Segmented
            gridCols={3}
            options={WEATHER_OPTIONS}
            value={fieldState.weather}
            onChange={(weather) => onPatchField({ weather })}
          />
        </div>
        <div>
          <span className="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Terrain</span>
          <Segmented
            gridCols={3}
            options={TERRAIN_OPTIONS}
            value={fieldState.terrain}
            onChange={(terrain) => onPatchField({ terrain })}
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            aria-pressed={fieldState.isGravity}
            onClick={() => onPatchField({ isGravity: !fieldState.isGravity })}
            className={`cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
              fieldState.isGravity
                ? "border-indigo-500 bg-indigo-600 font-semibold text-white shadow-2xs"
                : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
            }`}>
            Gravity
          </button>
          <button
            type="button"
            aria-pressed={fieldState.isCrit}
            onClick={() => onPatchField({ isCrit: !fieldState.isCrit })}
            className={`cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
              fieldState.isCrit
                ? "border-amber-400 bg-amber-100 font-semibold text-amber-900 shadow-2xs"
                : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-amber-300 hover:bg-white"
            }`}>
            Force Crit (All)
          </button>
        </div>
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

interface ComboboxOption {
  value: string;
  label: string;
  meta?: string;
  group?: string;
  searchText?: string;
}

function normalizeFilterStr(raw: string): string {
  return raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Lightweight, accessible filterable combobox replacing huge native <select> elements. */
function FilterableCombobox({
  ariaLabel,
  value,
  options,
  onChange,
  placeholder = "Select...",
  emptyLabel = "(None)",
  allowClear = false,
  className = "",
}: {
  ariaLabel: string;
  value: string;
  options: ReadonlyArray<ComboboxOption>;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  allowClear?: boolean;
  className?: string;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const indexedOptions = useMemo(
    () =>
      options.map((opt) => ({
        ...opt,
        normLabel: normalizeFilterStr(opt.label),
        normSearch: normalizeFilterStr(opt.searchText ?? `${opt.label} ${opt.meta ?? ""}`),
      })),
    [options],
  );

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const normQuery = normalizeFilterStr(query);

  const filteredItems = useMemo<ComboboxOption[]>(() => {
    const clearItem: ComboboxOption[] =
      allowClear && (!normQuery || normalizeFilterStr(emptyLabel).includes(normQuery))
        ? [{ value: "", label: emptyLabel }]
        : [];
    if (!normQuery) {
      return [...clearItem, ...indexedOptions];
    }
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    const prefixMatches: ComboboxOption[] = [];
    const otherMatches: ComboboxOption[] = [];
    for (const opt of indexedOptions) {
      if (tokens.every((tok) => opt.normSearch.includes(tok))) {
        if (opt.normLabel.startsWith(normQuery)) {
          prefixMatches.push(opt);
        } else {
          otherMatches.push(opt);
        }
      }
    }
    return [...clearItem, ...prefixMatches, ...otherMatches];
  }, [allowClear, emptyLabel, indexedOptions, normQuery]);

  useEffect(() => {
    if (!isOpen) return;
    const onMouseDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-combo-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen]);

  const openDropdown = (): void => {
    setIsOpen(true);
    setQuery("");
    const currentIdx = filteredItems.findIndex((o) => o.value === value);
    setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
  };

  const commitSelection = (nextValue: string): void => {
    onChange(nextValue);
    setIsOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };

  const displayValue = isOpen ? query : (selectedOption?.label ?? "");

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && filteredItems[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          value={displayValue}
          placeholder={isOpen ? (selectedOption?.label || "Type to filter...") : placeholder}
          onFocus={() => {
            if (!isOpen) openDropdown();
          }}
          onClick={() => {
            if (!isOpen) openDropdown();
          }}
          onChange={(e) => {
            if (!isOpen) setIsOpen(true);
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!isOpen) {
                openDropdown();
              } else {
                setActiveIndex((prev) => Math.min(prev + 1, Math.max(0, filteredItems.length - 1)));
              }
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (!isOpen) {
                openDropdown();
              } else {
                setActiveIndex((prev) => Math.max(prev - 1, 0));
              }
            } else if (e.key === "Enter") {
              if (isOpen && filteredItems[activeIndex]) {
                e.preventDefault();
                commitSelection(filteredItems[activeIndex].value);
              }
            } else if (e.key === "Escape") {
              if (isOpen) {
                e.preventDefault();
                e.stopPropagation();
                setIsOpen(false);
                setQuery("");
                inputRef.current?.blur();
              }
            } else if (e.key === "Tab") {
              setIsOpen(false);
              setQuery("");
            }
          }}
          className="w-full rounded-md border border-slate-300 bg-white py-1.5 sm:py-1 pr-7 pl-2 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
        />
        {allowClear && value !== "" && !isOpen ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Clear ${ariaLabel}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange("")}
            className="absolute right-1.5 cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Toggle ${ariaLabel} options`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setQuery("");
              } else {
                inputRef.current?.focus();
                openDropdown();
              }
            }}
            className="absolute right-1.5 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-600">
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className="absolute left-0 top-full z-40 mt-1 max-h-60 min-w-full w-max max-w-[min(320px,85vw)] overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {filteredItems.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-slate-500">No matches found</div>
          ) : (
            (() => {
              let lastGroup: string | undefined;
              return filteredItems.map((opt, idx) => {
                const showGroupHeader = !normQuery && opt.group && opt.group !== lastGroup;
                if (!normQuery && opt.group) {
                  lastGroup = opt.group;
                }
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <div key={`${opt.group ?? "base"}:${opt.value || "empty"}`}>
                    {showGroupHeader && (
                      <div
                        role="presentation"
                        className="border-t border-slate-100 px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase first:border-t-0">
                        {opt.group}
                      </div>
                    )}
                    <button
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-combo-idx={idx}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => commitSelection(opt.value)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition ${
                        isActive
                          ? "bg-indigo-50 text-indigo-900"
                          : isSelected
                            ? "bg-slate-50 font-semibold text-slate-900"
                            : "text-slate-700 hover:bg-slate-50"
                      }`}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {isSelected && <Check className="h-3 w-3 shrink-0 text-indigo-600" aria-hidden="true" />}
                        <span className={`truncate ${isSelected ? "font-semibold" : ""}`}>{opt.label}</span>
                      </span>
                      {opt.meta && <span className="shrink-0 text-[10px] text-slate-400">{opt.meta}</span>}
                    </button>
                  </div>
                );
              });
            })()
          )}
        </div>
      )}
    </div>
  );
}

function BufferedNumberInput({
  value,
  min,
  max,
  fallback,
  onCommit,
  ariaLabel,
  placeholder,
  className,
}: {
  value: number;
  min: number;
  max: number;
  fallback: number;
  onCommit: (value: number) => void;
  ariaLabel: string;
  placeholder?: string;
  className: string;
}): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);

  const commitRaw = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (fallback !== value) onCommit(fallback);
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    const next = Number.isNaN(parsed) ? fallback : clampInt(parsed, min, max);
    if (next !== value) onCommit(next);
  };

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft ?? String(value)}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const trimmed = raw.trim();
        if (/^-?\d+$/.test(trimmed)) {
          const parsed = Number.parseInt(trimmed, 10);
          if (parsed >= min && parsed <= max && parsed !== value) {
            onCommit(parsed);
          }
        }
      }}
      onBlur={() => {
        if (draft !== null) {
          commitRaw(draft);
          setDraft(null);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}

function NumField({ label, aria, value, fallback, onChange }: { label: string; aria: string; value: number; fallback: number; onChange: (v: number) => void }): ReactElement {
  return (
    <label className="inline-flex items-center gap-1 text-xs text-slate-600">
      <span className="font-medium">{label}</span>
      <BufferedNumberInput
        value={value}
        min={1}
        max={100}
        fallback={fallback}
        onCommit={onChange}
        ariaLabel={aria}
        className={NUM_CLS}
      />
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
  isTheorycraft?: boolean;
  hasUnsavedChanges?: boolean;
  onSaveChanges?: () => void;
  onResetChanges?: () => void;
}

/** One editable Pokémon card; used for both the attacker (left) and defender (right). */
function CalcSidePanel({
  side,
  bundle,
  state,
  catalog,
  onChange,
  onOpenTab,
  isTheorycraft = false,
  hasUnsavedChanges = false,
  onSaveChanges,
  onResetChanges,
}: CalcSidePanelProps): ReactElement {
  const pokemon = bundle.pokemon[state.pokemonSlug];
  const set = (patch: Partial<CalcPokemonState>): void => onChange({ ...state, ...patch });
  const aria = (what: string): string => `${side} ${what}`;

  const { moveComboOptions, abilityComboOptions, itemComboOptions, natureOptions } = useMemo(() => {
    const learnset = getLearnsetMoveSlugs(pokemon, bundle.moves);
    const learnSet = new Set(learnset);
    const species = (pokemon?.abilities ?? []).map((slug) => ({
      slug,
      name: bundle.abilities[slug]?.name ?? formatSlugFallback(slug),
    }));
    const speciesSet = new Set(species.map((a) => a.slug));

    const moveOpts: ComboboxOption[] = [
      ...learnset.map((slug) => {
        const entry = bundle.moves[slug];
        return {
          value: slug,
          label: entry.name,
          meta: `${titleCaseSlug(entry.type, "-")}${entry.power ? ` · ${entry.power}` : ""}`,
          group: "Learnset",
          searchText: `${entry.name} ${entry.type} ${slug}`,
        };
      }),
      ...catalog.sortedMoves
        .filter(({ slug }) => !learnSet.has(slug))
        .map(({ slug, entry }) => ({
          value: slug,
          label: entry.name,
          meta: `${titleCaseSlug(entry.type, "-")}${entry.power ? ` · ${entry.power}` : ""}`,
          group: "All Moves",
          searchText: `${entry.name} ${entry.type} ${slug}`,
        })),
    ];

    const abilityOpts: ComboboxOption[] = [
      ...species.map((a) => ({
        value: a.slug,
        label: a.name,
        group: "Species Abilities",
        searchText: `${a.name} ${a.slug}`,
      })),
      ...catalog.sortedAbilities
        .filter((a) => !speciesSet.has(a.slug))
        .map((a) => ({
          value: a.slug,
          label: a.name,
          group: "All Abilities",
          searchText: `${a.name} ${a.slug}`,
        })),
    ];

    const itemOpts: ComboboxOption[] = catalog.sortedItems.map((item) => ({
      value: item.slug,
      label: item.name,
      searchText: `${item.name} ${item.slug}`,
    }));

    return {
      moveComboOptions: moveOpts,
      abilityComboOptions: abilityOpts,
      itemComboOptions: itemOpts,
      natureOptions: catalog.sortedNatures.map((n) => (
        <option key={`n:${n.slug}`} value={n.slug}>
          {n.label}
        </option>
      )),
    };
  }, [pokemon, bundle.moves, bundle.abilities, catalog]);

  const natureEntry = state.nature ? bundle.natures[state.nature] : undefined;
  const actualStats = useMemo<StatSpread | null>(() => {
    if (!pokemon) return null;
    return calculateActualStats(pokemon.base_stats, state.level, natureEntry, state.ivs, state.evs);
  }, [pokemon, state.level, natureEntry, state.ivs, state.evs]);

  const totalEvs = getTotalEvs(state.evs);
  const evOverflow = totalEvs > 510;
  const typeLabel = (slug: string): string => bundle.types[slug]?.name ?? formatSlugFallback(slug);
  const spriteFallback = <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">?</div>;
  const setSpread = (field: "ivs" | "evs", stat: (typeof STAT_KEYS)[number], value: number): void =>
    set({ [field]: { ...state[field], [stat]: value } });

  return (
    <section className={`h-full rounded-xl border bg-white shadow-xs ${THEME[side].border} p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${THEME[side].badge}`}>
            {side === "player" ? <Shield className="h-3 w-3" /> : <Swords className="h-3 w-3" />}
            {side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
          </span>
          {side === "player" && isTheorycraft && (
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Theorycraft
            </span>
          )}
        </div>
        {state.label && <span className="truncate text-xs font-medium text-slate-500">{state.label}</span>}
      </div>

      {side === "player" && hasUnsavedChanges && (
        <div
          role="region"
          aria-label="Unsaved theorycraft changes"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/90 px-2.5 py-2 text-xs text-amber-950">
          <span className="font-medium">What-if edits differ from saved run set</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {onResetChanges && (
              <button
                type="button"
                onClick={onResetChanges}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-100">
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset to run
              </button>
            )}
            {onSaveChanges && (
              <button
                type="button"
                onClick={onSaveChanges}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-calc-player-accent,#4f46e5)] px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition hover:opacity-90">
                <Save className="h-3 w-3" aria-hidden="true" />
                Save changes to run
              </button>
            )}
          </div>
        </div>
      )}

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

      {/* 6-Stat Mini Bar */}
      {actualStats && (
        <div
          aria-label={aria("calculated stats")}
          className="grid grid-cols-6 gap-1 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2 py-1.5 text-center">
          {STAT_KEYS.map((stat) => {
            const mult = getNatureMultiplier(natureEntry, stat);
            const tone =
              mult > 1
                ? "text-emerald-700 font-bold"
                : mult < 1
                  ? "text-sky-700 font-bold"
                  : "text-slate-800 font-semibold";
            return (
              <div key={stat} className="min-w-0">
                <span className="block text-[10px] font-medium text-slate-500">
                  {STAT_SHORT_LABELS[stat]}
                </span>
                <span className={`block font-mono text-xs tabular-nums ${tone}`}>
                  {actualStats[stat]}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Ability, Nature, Held Item */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="block text-xs">
          <span className={CAPTION_CLS}>Ability</span>
          <FilterableCombobox
            ariaLabel={aria("ability")}
            value={state.ability ?? ""}
            options={abilityComboOptions}
            onChange={(v) => set({ ability: v || null })}
            placeholder="(None)"
            emptyLabel="(None)"
            allowClear
          />
        </div>
        <LabeledSelect label="Nature" aria={aria("nature")} value={state.nature ?? "hardy"} onChange={(v) => set({ nature: v || null })}>
          {natureOptions}
        </LabeledSelect>
        <div className="block text-xs">
          <span className={CAPTION_CLS}>Held Item</span>
          <FilterableCombobox
            ariaLabel={aria("held item")}
            value={state.heldItem ?? ""}
            options={itemComboOptions}
            onChange={(v) => set({ heldItem: v || null })}
            placeholder="(None)"
            emptyLabel="(None)"
            allowClear
          />
        </div>
      </div>
      {/* Stat Boosts Row */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">Stat Stages</span>
          {BOOST_FIELDS.some(([key]) => state.boosts[key] !== 0) && (
            <button type="button" onClick={() => set({ boosts: { ...ZERO_BOOSTS } })} className="cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-800">Reset stages</button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {BOOST_FIELDS.map(([key, label]) => {
            const val = state.boosts[key];
            const tone =
              val > 0
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold"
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
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Moves</span>
          {state.moves.some(Boolean) && (
            <button
              type="button"
              onClick={() => set({ moves: ["", "", "", ""] })}
              className="cursor-pointer text-[11px] font-medium text-slate-500 hover:text-rose-600">
              Clear moves
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => {
            const slug = state.moves[idx] ?? "";
            const entry = slug ? bundle.moves[slug] : undefined;
            return (
              <div key={idx} className="flex items-center gap-1">
                <FilterableCombobox
                  ariaLabel={aria(`move ${idx + 1}`)}
                  value={slug}
                  options={moveComboOptions}
                  onChange={(nextSlug) => {
                    const moves = [0, 1, 2, 3].map((i) => state.moves[i] ?? "");
                    moves[idx] = nextSlug;
                    set({ moves });
                  }}
                  placeholder={`— Move ${idx + 1} —`}
                  emptyLabel={`— Move ${idx + 1} —`}
                  allowClear
                  className="min-w-0 flex-1"
                />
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
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
              evOverflow
                ? "border-amber-300 bg-amber-100 text-amber-800"
                : "border-transparent text-slate-500"
            }`}>
            {evOverflow && <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />}
            {totalEvs} / 510 EVs
          </span>
        </summary>
        <div className="space-y-2 border-t border-slate-200 px-2.5 py-2">
          {evOverflow && (
            <div className="flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span>Total EVs ({totalEvs}) exceed the 510 EV limit.</span>
            </div>
          )}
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
                  <BufferedNumberInput
                    key={field}
                    value={state[field][stat]}
                    min={0}
                    max={max}
                    fallback={0}
                    onCommit={(val) => setSpread(field, stat, val)}
                    ariaLabel={aria(`${STAT_SHORT_LABELS[stat]} ${label}`)}
                    placeholder={label}
                    className={`w-full rounded border border-slate-300 bg-white px-1 py-1 sm:py-0.5 text-center text-base sm:text-[11px] ${cls} focus:border-indigo-500 focus:outline-none`}
                  />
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
  const lastSyncedEncounterRef = useRef<EncounterRecord | undefined>(
    initialPlayer.locationId ? run.encounters[initialPlayer.locationId] : undefined,
  );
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
    lastSyncedEncounterRef.current = next.locationId ? run.encounters[next.locationId] : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.meta.id, run.id]);

  // Re-sync playerState if the currently selected caught encounter is modified/evolved/killed externally
  // (e.g. via MobileSidebarSheet), without clobbering manual theorycraft edits when unchanged.
  const selectedEncounterRecord = selectedEncounterLocId
    ? run.encounters[selectedEncounterLocId]
    : undefined;

  useEffect(() => {
    if (!selectedEncounterLocId) {
      lastSyncedEncounterRef.current = undefined;
      return;
    }

    const prev = lastSyncedEncounterRef.current;
    const current = selectedEncounterRecord;
    if (current === prev) {
      return;
    }

    if (
      !current ||
      current.outcome !== "caught" ||
      current.status === "dead" ||
      !current.pokemonSlug ||
      !bundle.pokemon[current.pokemonSlug]
    ) {
      const next = getInitialPlayerSelection(bundle, run);
      setPlayerState(next.state);
      setSelectedEncounterLocId(next.locationId);
      lastSyncedEncounterRef.current = next.locationId ? run.encounters[next.locationId] : undefined;
      patchField({ playerCrits: [...NO_CRITS] });
      return;
    }

    lastSyncedEncounterRef.current = current;
    const nextFromRecord = buildCalcStateFromEncounter(bundle, current);

    if (!prev || prev.pokemonSlug !== current.pokemonSlug) {
      setPlayerState(nextFromRecord);
      return;
    }

    setPlayerState((prevPlayer) => {
      const patch: Partial<CalcPokemonState> = {};
      if (prev.nickname !== current.nickname) patch.label = nextFromRecord.label;
      if (prev.level !== current.level && current.level !== prevPlayer.level) {
        patch.level = nextFromRecord.level;
      }
      if (prev.ability !== current.ability) patch.ability = nextFromRecord.ability;
      if (prev.nature !== current.nature) patch.nature = nextFromRecord.nature;
      if (prev.heldItem !== current.heldItem) patch.heldItem = nextFromRecord.heldItem;
      if (prev.ivs !== current.ivs) patch.ivs = nextFromRecord.ivs;
      if (prev.evs !== current.evs) patch.evs = nextFromRecord.evs;
      const movesEqual = (a: string[] | undefined, b: string[] | undefined): boolean => {
        const arrA = a ?? [];
        const arrB = b ?? [];
        return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
      };
      if (!movesEqual(prev.moves, current.moves)) {
        const currentPlayerMoves = prevPlayer.moves.filter(Boolean);
        if (!movesEqual(current.moves, currentPlayerMoves)) {
          patch.moves = nextFromRecord.moves;
        }
      }
      return Object.keys(patch).length > 0 ? { ...prevPlayer, ...patch } : prevPlayer;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEncounterLocId, selectedEncounterRecord, bundle]);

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

  const pokemonComboOptions = useMemo<ComboboxOption[]>(
    () =>
      catalog.sortedPokemon.map(({ slug, entry }) => ({
        value: slug,
        label: entry.display_name,
        meta: `#${entry.regional_dex ?? entry.id}`,
        searchText: `${entry.display_name} ${entry.name} ${slug} ${entry.aliases.join(" ")} #${entry.regional_dex ?? entry.id}`,
      })),
    [catalog.sortedPokemon],
  );

  const locationName = (trainer: TrainerEntry): string | undefined =>
    trainer.location_id ? bundle.locations[trainer.location_id]?.name : undefined;

  const { filteredBosses, filteredAllTrainers, trainerSearchResults } = useMemo(() => {
    const q = trainerSearch.trim();
    if (!q) {
      return {
        filteredBosses: dexIndex.bosses,
        filteredAllTrainers: catalog.sortedAllTrainers,
        trainerSearchResults: [] as Array<{ id: string; trainer: TrainerEntry }>,
      };
    }

    const scoreTrainer = ({ id, trainer }: { id: string; trainer: TrainerEntry }): number => {
      const fields = [
        formatTrainerDisplayName(trainer),
        trainer.name,
        trainer.trainer_class,
        locationName(trainer) ?? "",
        id,
      ];
      let best = 0;
      for (const f of fields) {
        if (!f) continue;
        const s = fuzzyScore(q, f);
        if (s > best) best = s;
      }
      return best;
    };

    const rankList = (items: Array<{ id: string; trainer: TrainerEntry }>) =>
      items
        .map((item) => ({ item, score: scoreTrainer(item) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item);

    const bosses = rankList(dexIndex.bosses);
    const allTrainers = rankList(catalog.sortedAllTrainers);
    const seen = new Set<string>();
    const combined = [...bosses, ...allTrainers]
      .filter((item) => !seen.has(item.id) && seen.add(item.id))
      .slice(0, 12);

    return {
      filteredBosses: bosses,
      filteredAllTrainers: allTrainers,
      trainerSearchResults: combined,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dexIndex.bosses, catalog.sortedAllTrainers, trainerSearch, bundle.locations]);

  const isActiveTrainerInFiltered =
    !selectedTrainerId ||
    !trainerSearch.trim() ||
    [...filteredBosses, ...filteredAllTrainers].some(({ id }) => id === selectedTrainerId);

  const isSpreadEqual = (a: StatSpread, b: StatSpread): boolean =>
    STAT_KEYS.every((k) => a[k] === b[k]);

  const isMovesEqual = (a: string[], b: string[]): boolean => {
    const cleanA = a.filter(Boolean);
    const cleanB = b.filter(Boolean);
    return cleanA.length === cleanB.length && cleanA.every((m, i) => m === cleanB[i]);
  };

  const hasUnsavedPlayerChanges = useMemo(() => {
    if (
      !selectedEncounterLocId ||
      !selectedEncounterRecord ||
      selectedEncounterRecord.outcome !== "caught" ||
      selectedEncounterRecord.status === "dead"
    ) {
      return false;
    }
    const baseline = buildCalcStateFromEncounter(bundle, selectedEncounterRecord);
    return (
      playerState.pokemonSlug !== baseline.pokemonSlug ||
      playerState.level !== baseline.level ||
      (playerState.ability ?? null) !== (baseline.ability ?? null) ||
      (playerState.nature ?? "hardy") !== (baseline.nature ?? "hardy") ||
      (playerState.heldItem ?? null) !== (baseline.heldItem ?? null) ||
      !isMovesEqual(playerState.moves, baseline.moves) ||
      !isSpreadEqual(playerState.ivs, baseline.ivs) ||
      !isSpreadEqual(playerState.evs, baseline.evs)
    );
  }, [bundle, playerState, selectedEncounterLocId, selectedEncounterRecord]);

  const handlePlayerStateChange = (next: CalcPokemonState): void => {
    setPlayerState(next);
  };

  const handleSavePlayerToRun = (): void => {
    if (!selectedEncounterLocId || !onUpdateEncounter) return;
    onUpdateEncounter(selectedEncounterLocId, {
      level: playerState.level,
      moves: playerState.moves.filter(Boolean),
      ability: playerState.ability,
      nature: playerState.nature,
      heldItem: playerState.heldItem,
      ivs: { ...playerState.ivs },
      evs: { ...playerState.evs },
    });
  };

  const handleResetPlayerToRun = (): void => {
    if (!selectedEncounterRecord) return;
    lastSyncedEncounterRef.current = selectedEncounterRecord;
    setPlayerState(buildCalcStateFromEncounter(bundle, selectedEncounterRecord));
  };

  const handleSelectCaughtEncounter = (record: EncounterRecord): void => {
    setSelectedEncounterLocId(record.locationId);
    lastSyncedEncounterRef.current = record;
    setPlayerState(buildCalcStateFromEncounter(bundle, record));
    patchField({ playerCrits: [...NO_CRITS] });
  };

  const handleSelectCustomPlayerPokemon = (pokemonSlug: string): void => {
    if (!pokemonSlug) return;
    setSelectedEncounterLocId(null);
    lastSyncedEncounterRef.current = undefined;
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
    } else {
      setOpponentState(buildCalcStateFromPokemon(bundle, getFallbackPokemonSlug(bundle), 50));
    }
    patchField({
      ...(trainer ? { gameType: gameTypeOf(trainer) } : {}),
      opponentCrits: [...NO_CRITS],
    });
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
    Number(fieldState.terrain !== "None") +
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
                ? `${side === "player" ? "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] ring-1 ring-[var(--ce-calc-player-border,#c7d2fe)]" : "border-[var(--ce-calc-opponent-accent,#e11d48)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] ring-1 ring-[var(--ce-calc-opponent-border,#fecdd3)]"}`
                : "border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50";
              const isStatusMove = move.category === "status";
              const displayKo = isStatusMove ? "—" : move.koText;
              return (
                <div
                  key={`${side}-${move.moveSlug}-${move.slotIndex}`}
                  className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition sm:flex-nowrap ${rowAccent}`}>
                  {/* Cols 1-3: Move Name + Type + Category (primary select button, no nested buttons) */}
                  <div className="flex min-w-0 flex-1 items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => select(idx)}
                      className="grid min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-x-2 text-left focus:outline-none">
                      <span className="truncate font-semibold text-slate-800">{move.moveName}</span>
                      <span className="flex items-center justify-start">
                        <TypeBadge type={move.moveType} size="xs" />
                      </span>
                      <span className="flex items-center justify-center">
                        <CategoryBadge category={move.category} />
                      </span>
                    </button>
                    {onOpenTab && (
                      <ExternalButton
                        title={`View ${move.moveName}`}
                        onClick={() => onOpenTab("move", move.moveSlug, move.moveName)}
                        className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-indigo-600" />
                    )}
                  </div>
                  {/* Cols 4-6: Per-Move Crit, Damage %, KO Pill (second row on < sm, inline on sm+) */}
                  <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
                    <div className="flex w-10 shrink-0 items-center justify-center">
                      {isStatusMove ? (
                        <span className="select-none text-[11px] text-slate-400/50" aria-hidden="true">—</span>
                      ) : (
                        <button
                          type="button"
                          aria-pressed={move.isCrit}
                          title={`Toggle critical hit for ${move.moveName}`}
                          onClick={() => {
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
                    <button
                      type="button"
                      onClick={() => select(idx)}
                      className="ml-auto flex cursor-pointer items-center gap-2 text-right focus:outline-none sm:ml-0">
                      <span className="w-[98px] shrink-0 text-right font-mono text-[11px] font-medium whitespace-nowrap tabular-nums text-slate-700">
                        {move.minPercent}% – {move.maxPercent}%
                      </span>
                      <span className="flex w-[112px] shrink-0 justify-end">
                        <span
                          className={`min-w-[44px] max-w-full rounded-full border px-2 py-0.5 text-center text-[10px] leading-tight font-semibold whitespace-normal break-words ${getKoBadgeClasses(displayKo, side)}`}>
                          {displayKo}
                        </span>
                      </span>
                    </button>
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
          <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:max-h-20 sm:flex-wrap sm:overflow-x-hidden sm:overflow-y-auto sm:pr-1.5 sm:pb-0 sm-visible-scrollbar">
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
      {activeTrainer?.notes && activeTrainer.notes.trim().length > 0 && (
        <div
          aria-label="Trainer battle notes"
          className="flex items-start gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-2 text-xs text-amber-950">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
          <p className="leading-relaxed">{activeTrainer.notes}</p>
        </div>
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
        <div className="flex min-w-[200px] items-center gap-1.5 text-xs">
          <span className="shrink-0 text-[11px] font-medium text-slate-500">Custom</span>
          <FilterableCombobox
            ariaLabel="Custom player Pokémon"
            value={playerState.pokemonSlug}
            options={pokemonComboOptions}
            onChange={handleSelectCustomPlayerPokemon}
            placeholder="Choose species..."
            className="min-w-0 flex-1"
          />
        </div>
      </div>
      {aliveCaught.length > 0 ? (
        <ScrollableChipStrip itemCount={aliveCaught.length} maxHeightClass="sm:max-h-32">
          {aliveCaught.map((record) => {
            const species = record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
            if (!species) return null;
            return (
              <PickChip key={record.locationId} side="player" active={selectedEncounterLocId === record.locationId} onClick={() => handleSelectCaughtEncounter(record)}>
                <PokemonBoxIcon pokemon={species} className="h-5 w-7" />
                <span className="max-w-[96px] truncate">{record.nickname.trim() || species.display_name}</span>
                <span className="text-[10px] text-slate-500">Lv.{record.level ?? 50}</span>
                {record.status === "party" && (
                  <span className="rounded border border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] px-1 text-[9px] font-semibold text-[var(--ce-calc-player-text,#4338ca)] uppercase">
                    P
                  </span>
                )}
              </PickChip>
            );
          })}
        </ScrollableChipStrip>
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
              {(activeMoveSelection.result.recoilText ||
                activeMoveSelection.result.recoveryText ||
                (activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1)) && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1 && (
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-medium text-[var(--ce-header-text)]">
                      {activeMoveSelection.result.hits}-hit move
                    </span>
                  )}
                  {activeMoveSelection.result.recoilText && (
                    <span className="text-amber-200">Recoil: {activeMoveSelection.result.recoilText}</span>
                  )}
                  {activeMoveSelection.result.recoveryText && (
                    <span className="text-emerald-200">Recovery: {activeMoveSelection.result.recoveryText}</span>
                  )}
                </div>
              )}
              <div className="break-words font-mono text-[11px] leading-relaxed text-[var(--ce-header-muted)]">Rolls: ({activeMoveSelection.result.rolls.join(", ")})</div>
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
            isTheorycraft={selectedEncounterLocId === null || hasUnsavedPlayerChanges}
            hasUnsavedChanges={hasUnsavedPlayerChanges}
            onSaveChanges={onUpdateEncounter ? handleSavePlayerToRun : undefined}
            onResetChanges={selectedEncounterRecord ? handleResetPlayerToRun : undefined}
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
