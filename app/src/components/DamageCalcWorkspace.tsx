import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Dna, ExternalLink, NotebookPen, RefreshCw, RotateCcw, Search, Shield, SlidersHorizontal, Swords, X, Zap } from "lucide-react";
import { calculateMatchup, computeCalcStats } from "../data/calc";
import {
  buildCalcStateFromEncounter, buildCalcStateFromPokemon, buildCalcStateFromTrainerPokemon,
  DEFAULT_FIELD_STATE, DEFAULT_SIDE_FIELD, getDefaultPokemonSlug, NO_CRITS, resolveHeldItemTransformation, ZERO_BOOSTS,
  type CalcBoosts, type CalcFieldState, type CalcPokemonState, type CalcSideField, type CalcStatus, type CalcTerrain, type CalcWeather, type MatchupCalcResult, type MoveCalcResult,
} from "../data/calcState";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import {
  filterTrainersForStarter,
  formatTrainerDisplayName,
  formatTrainerSectionTitle,
  getNextBoss,
  getOrderedTrainerLocationGroups,
  getTrainerRouteQueue,
  type DerivedDexIndex,
} from "../data/dex";
import { getNextEvolutions, type NextEvolutionOption } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import { calculateActualStats, clampInt, formatNatureLabel, getLearnsetMoveSlugs, getNatureMultiplier, getTotalEvs, STAT_KEYS, STAT_SHORT_LABELS, ZERO_SPREAD } from "../data/stats";
import {
  clearCalcDrafts,
  evolveCalcPokemonState,
  getAliveCaughtEncounters,
  getDefaultCalcPlayer,
  getMismatchedCalcLocationIds,
  isAliveCaughtEncounter,
  loadCalcDrafts,
  pruneStalePersistedDrafts,
  reconcileCalcStateWithRun,
  resolveInitialCalcPlayer,
  saveCalcDrafts,
} from "../state/calcDrafts";
import { useIsLab } from "../state/settingsStore";
import type { GameBundle, MoveEntry, TrainerEntry } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";
import { BeatenToggleButton } from "./BeatenToggleButton";
import {
  CalcCompactFieldBar,
  LAB_CALC_STYLE,
  LAB_TERRAIN_OPTIONS,
  LAB_WEATHER_OPTIONS,
  LabGravityButton,
  LabIconSelect,
} from "./CalcCompactFieldBar";
import { PokemonBoxIcon, PokemonSprite } from "./PokemonSprite";
import { CategoryBadge, POKEMONDB_TYPE_COLORS, TypeBadge } from "./TypeBadge";
import { BufferedNumberInput, HoverTooltip, SegmentedControl, StatSpreadEditor, formatMoveTooltip } from "./ui";

export interface CalcTrainerQueue { title: string; trainerIds: string[] }

export interface DamageCalcWorkspaceProps {
  bundle: GameBundle; dexIndex: DerivedDexIndex; run: RunState;
  isActive?: boolean;
  levelCap?: number | null;
  initialTrainerId?: string | null; initialPartyIndex?: number;
  playerRequest?: { locationId: string; nonce: number } | null;
  onConsumePlayerRequest?: () => void;
  onOpenTab?: (kind: TabKind, slug: string, label: string) => void;
  trainerQueue?: CalcTrainerQueue | null; onActivateTrainerQueue?: (queue: CalcTrainerQueue) => void;
  onClearTrainerQueue?: () => void; onToggleTrainerBeaten?: (trainerId: string, beaten: boolean) => void;
  onPinCalcNote?: (trainerId: string, line: string) => void;
}

type Side = "player" | "opponent";
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;
type FieldTab = "screens" | "hazards" | "more";
type TeamPickerTab = "roster" | "custom";
interface ComboboxOption { value: string; label: string; meta?: string; group?: string; isBeaten?: boolean; searchText?: string; normLabel?: string; normSearch?: string }

const EMPTY_COMBO_OPTIONS: ReadonlyArray<ComboboxOption> = [];
const EMPTY_ALIVE_CAUGHT: ReturnType<typeof getAliveCaughtEncounters> = [];
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_MATCHUP: MatchupCalcResult = {
  playerMoves: [],
  opponentMoves: [],
  playerSpeed: 0,
  opponentSpeed: 0,
  fasterSide: "tie",
  playerMaxHp: 0,
  opponentMaxHp: 0,
};

const THEME: Record<Side, { border: string; badge: string; text: string; tab: string; chipActive: string; chipIdle: string; group: string; toggleOn: string }> = {
  player: {
    border: "border-[var(--ce-calc-player-border,#c7d2fe)]", badge: "bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] border-[var(--ce-calc-player-border,#c7d2fe)]",
    text: "text-[var(--ce-calc-player-text,#4338ca)]", tab: "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white shadow-xs",
    chipActive: "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] font-semibold text-[var(--ce-calc-player-text,#4338ca)] shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-[var(--ce-calc-player-border,#c7d2fe)] hover:bg-white",
    group: "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)]", toggleOn: "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white",
  },
  opponent: {
    border: "border-[var(--ce-calc-opponent-border,#fecdd3)]", badge: "bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[var(--ce-calc-opponent-text,#be123c)] border-[var(--ce-calc-opponent-border,#fecdd3)]",
    text: "text-[var(--ce-calc-opponent-text,#be123c)]", tab: "bg-[var(--ce-calc-opponent-accent,#e11d48)] text-white shadow-xs",
    chipActive: "border-[var(--ce-calc-opponent-accent,#e11d48)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] font-semibold text-[var(--ce-calc-opponent-text,#be123c)] shadow-2xs",
    chipIdle: "border-slate-200 bg-slate-50 text-slate-700 hover:border-[var(--ce-calc-opponent-border,#fecdd3)] hover:bg-white",
    group: "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)]", toggleOn: "bg-[var(--ce-calc-opponent-accent,#e11d48)] text-white",
  },
};

const SELECT_CLS = "rounded-md border border-slate-300 bg-white px-2 py-1.5 sm:py-1 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none";
const NUM_CLS = "w-16 sm:w-14 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none";
const BOOST_FIELDS: ReadonlyArray<[keyof CalcBoosts, string]> = [["attack", "Atk"], ["defense", "Def"], ["sp_atk", "SpA"], ["sp_def", "SpD"], ["speed", "Spe"]];
const BOOST_VALUES = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6];
const SCREENS_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isReflect", label: "Reflect" }, { key: "isLightScreen", label: "Light Screen" }, { key: "isAuroraVeil", label: "Aurora Veil" }, { key: "isTailwind", label: "Tailwind" }, { key: "isHelpingHand", label: "Helping Hand" },
];
const MORE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [{ key: "isProtected", label: "Protect" }, { key: "isSeeded", label: "Leech Seed" }, { key: "isForesight", label: "Foresight" }];
const FIELD_TABS: ReadonlyArray<{ id: FieldTab; label: string }> = [{ id: "screens", label: "Screens" }, { id: "hazards", label: "Hazards" }, { id: "more", label: "More" }];
const STATUS_OPTIONS: ReadonlyArray<[CalcStatus, string]> = [["", "Healthy"], ["brn", "Burned"], ["par", "Paralyzed"], ["psn", "Poisoned"], ["tox", "Toxic"], ["slp", "Asleep"], ["fbt", "Frostbite"]];
const CONDITIONAL_ABILITIES = new Set([
  "flash-fire", "intimidate", "unburden", "stakeout", "slow-start",
  "electromorphosis", "protosynthesis", "quark-drive", "intrepid-sword", "dauntless-shield",
]);
const WEATHER_OPTIONS = (["", "Sun", "Rain", "Sand", "Hail", "Snow", "Harsh Sunshine", "Heavy Rain", "Strong Winds"] as const).map((v) => ({ value: v as CalcWeather, label: v || "None" }));
const EXTREME_WEATHER_BY_ABILITY: Readonly<Record<string, CalcWeather>> = {
  "desolate-land": "Harsh Sunshine",
  "primordial-sea": "Heavy Rain",
  "delta-stream": "Strong Winds",
};
const getExtremeWeatherForAbility = (ability: string | null): CalcWeather | null =>
  (ability ? EXTREME_WEATHER_BY_ABILITY[ability] : undefined) ?? null;
const TERRAIN_OPTIONS = (["None", "Electric", "Grassy", "Misty", "Psychic"] as const).map((v) => ({ value: v as CalcTerrain, label: v }));
const GAME_TYPE_OPTIONS = (["Singles", "Doubles"] as const).map((m) => ({ value: m, label: m }));

const fmtFallback = (s: string) => titleCaseSlug(s, "-");
const formatQueueChipLabel = (t: TrainerEntry, queueTitle: string): string => {
  const full = formatTrainerDisplayName(t);
  if (/elite four/i.test(queueTitle)) {
    const trimmed = full.replace(/^(Elite Four|Champion)\s+/i, "").trim();
    if (trimmed) return trimmed;
  }
  return full;
};
const gameTypeOf = (t: TrainerEntry): "Doubles" | "Singles" => (t.battle_format === "doubles" || t.battle_format === "multi" ? "Doubles" : "Singles");
const byLabel = <T,>(k: (x: T) => string) => (a: T, b: T) => k(a).localeCompare(k(b));
const normFilter = (r: string) => r.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const getKoBadgeCls = (ko: string, side: Side) => (/OHKO|2HKO/i.test(ko) ? (side === "player" ? "border-emerald-200 bg-emerald-100 text-emerald-800" : THEME.opponent.badge) : "border-slate-200 bg-slate-100 text-slate-600");
const getLabKoBadgeCls = (ko: string, side: Side) => {
  if (!ko || ko === "—") return "border-ce-border bg-ce-well text-ce-text-muted";
  const lower = ko.toLowerCase();
  if (lower.includes("ohko")) {
    return side === "player"
      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-300"
      : "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-400/40 dark:bg-rose-500/20 dark:text-rose-300";
  }
  if (lower.includes("2hko")) {
    return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300";
  }
  return "border-ce-border bg-ce-well text-ce-text-muted";
};

function InlineDamageBar({ move, side }: { move: MoveCalcResult; side: Side }): ReactElement {
  const minW = Math.min(100, Math.max(0, move.minPercent));
  const maxW = Math.min(100, Math.max(minW, move.maxPercent));
  const solidCls = side === "player" ? "bg-[#4f46e5] dark:bg-[#818cf8]" : "bg-[#e11d48] dark:bg-[#fb7185]";
  const rangeCls = side === "player" ? "bg-[#4f46e5]/35 dark:bg-[#818cf8]/35" : "bg-[#e11d48]/35 dark:bg-[#fb7185]/35";
  return (
    <div
      data-testid="damage-bar"
      className="relative h-1.5 w-full overflow-hidden rounded-[3px] bg-ce-well"
      aria-hidden="true"
    >
      <div
        data-testid="damage-bar-max"
        className={`absolute inset-y-0 left-0 rounded-[3px] transition-all duration-150 ${rangeCls}`}
        style={{ width: `${maxW}%` }}
      />
      <div
        data-testid="damage-bar-min"
        className={`absolute inset-y-0 left-0 rounded-[3px] transition-all duration-150 ${solidCls}`}
        style={{ width: `${minW}%` }}
      />
      <div
        data-testid="damage-bar-half-tick"
        className="absolute inset-y-0 left-1/2 w-px bg-ce-text-muted opacity-40"
      />
    </div>
  );
}
function resolveTrainer(b: GameBundle, dex: DerivedDexIndex, r: RunState, initId?: string | null, initIdx?: number) {
  const trainerId = initId && b.trainers[initId] ? initId : (getNextBoss(dex, r.beatenTrainers, { bundle: b, run: r })?.id ?? Object.keys(b.trainers)[0] ?? null);
  const t = trainerId ? b.trainers[trainerId] : undefined;
  if (t?.party.length) { const partyIndex = clampInt(initIdx ?? 0, 0, t.party.length - 1); return { trainerId, partyIndex, state: buildCalcStateFromTrainerPokemon(b, t.party[partyIndex]) }; }
  return { trainerId, partyIndex: 0, state: buildCalcStateFromPokemon(b, getDefaultPokemonSlug(b), 50) };
}
function buildCatalog(b: GameBundle) {
  const named = <T extends { name: string }>(rec: Record<string, T>) => Object.entries(rec).map(([slug, e]) => ({ slug, name: e.name })).sort(byLabel((x) => x.name));
  const sortedPokemon = Object.entries(b.pokemon).map(([slug, entry]) => ({ slug, entry })).sort((a, c) => a.entry.id - c.entry.id || a.entry.display_name.localeCompare(c.entry.display_name));
  const sortedMoves = Object.entries(b.moves).map(([slug, entry]) => {
    const meta = `${titleCaseSlug(entry.type, "-")}${entry.power ? ` · ${entry.power}` : ""}`;
    const searchText = `${entry.name} ${entry.type} ${slug}`;
    return { slug, entry, meta, searchText, normLabel: normFilter(entry.name), normSearch: normFilter(searchText) };
  }).sort(byLabel((x) => x.entry.name));
  const sortedAbilities = named(b.abilities).map((a) => {
    const searchText = `${a.name} ${a.slug}`;
    return { ...a, searchText, normLabel: normFilter(a.name), normSearch: normFilter(searchText) };
  });
  const sortedNatures = Object.entries(b.natures).map(([slug, e]) => ({ slug, label: formatNatureLabel(e, STAT_SHORT_LABELS) })).sort(byLabel((x) => x.label));
  const sortedItems = named(b.items);
  const itemComboOptions: ComboboxOption[] = sortedItems.map((i) => {
    const searchText = `${i.name} ${i.slug}`;
    return { value: i.slug, label: i.name, searchText, normLabel: normFilter(i.name), normSearch: normFilter(searchText) };
  });
  const pokemonComboOptions: ComboboxOption[] = sortedPokemon.map(({ slug, entry }) => {
    const meta = `#${entry.regional_dex ?? entry.id}`;
    const searchText = `${entry.display_name} ${entry.name} ${slug} ${entry.aliases.join(" ")} ${meta}`;
    return { value: slug, label: entry.display_name, meta, searchText, normLabel: normFilter(entry.display_name), normSearch: normFilter(searchText) };
  });
  const natureOptions = sortedNatures.map((n) => <option key={n.slug} value={n.slug}>{n.label}</option>);
  return {
    sortedPokemon,
    sortedMoves,
    sortedAbilities,
    sortedNatures,
    sortedItems,
    itemComboOptions,
    pokemonComboOptions,
    natureOptions,
  };
}

const SIDE_MOD_KEYS = ["isReflect", "isLightScreen", "isAuroraVeil", "isTailwind", "isHelpingHand", "isSR", "isProtected", "isSeeded", "isForesight"] as const;
const countSideMods = (s: CalcSideField) => SIDE_MOD_KEYS.reduce((n, k) => n + Number(s[k]), Number(s.spikes > 0));
const countTabMods = ({ playerSide: p, opponentSide: o }: CalcFieldState, tab: FieldTab) => {
  const sum = (keys: ReadonlyArray<SideBoolKey>) => keys.reduce((n, k) => n + Number(p[k]) + Number(o[k]), 0);
  if (tab === "screens") return sum(["isReflect", "isLightScreen", "isAuroraVeil", "isTailwind", "isHelpingHand"]);
  if (tab === "hazards") return Number(p.isSR) + Number(o.isSR) + Number(p.spikes > 0) + Number(o.spikes > 0);
  return sum(["isProtected", "isSeeded", "isForesight"]);
};

const CalcFieldPanel = memo(function CalcFieldPanel({
  fieldState, fieldTab, onChangeTab, playerLabel, opponentLabel, playerSpeed, opponentSpeed,
  fasterSide, hasActiveModifiers, onPatchField, onToggleSideFlag, onSetSpikes, onResetField, isLab = false,
}: {
  fieldState: CalcFieldState; fieldTab: FieldTab; onChangeTab: (t: FieldTab) => void;
  playerLabel: string; opponentLabel: string; playerSpeed: number; opponentSpeed: number;
  fasterSide: "player" | "opponent" | "tie"; hasActiveModifiers: boolean;
  onPatchField: (p: Partial<CalcFieldState>) => void; onToggleSideFlag: (s: SideKey, k: SideBoolKey) => void;
  onSetSpikes: (s: SideKey, l: 0 | 1 | 2 | 3) => void; onResetField: () => void; isLab?: boolean;
}): ReactElement {
  if (isLab) {
    const labSideToggle = (sk: SideKey, t: Side, k: SideBoolKey, lbl: string) => {
      const on = fieldState[sk][k];
      return (
        <button
          key={`${sk}-${k}`}
          type="button"
          aria-pressed={on}
          onClick={() => onToggleSideFlag(sk, k)}
          className={`cursor-pointer truncate rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
            on
              ? (t === "player" ? LAB_CALC_STYLE.playerBtnOn : LAB_CALC_STYLE.opponentBtnOn)
              : "border-ce-border bg-ce-well text-ce-text hover:bg-ce-surface"
          }`}
        >
          {lbl}
        </button>
      );
    };
    const labTogglePairs = (rows: ReadonlyArray<{ key: SideBoolKey; label: string }>) => (
      <div className="grid grid-cols-2 gap-1.5">
        {rows.map(({ key, label }) => (
          <div key={key} className="contents">
            {labSideToggle("playerSide", "player", key, label)}
            {labSideToggle("opponentSide", "opponent", key, label)}
          </div>
        ))}
      </div>
    );
    return (
      <aside aria-label="Field conditions" className="ce-sheet h-full p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-ce-border pb-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-ce-text-muted uppercase">
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Field Modifiers
          </span>
          {hasActiveModifiers && (
            <button
              type="button"
              onClick={onResetField}
              title="Reset field modifiers and crits"
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-ce-accent-text hover:underline"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          )}
        </div>

        <div className="space-y-2">
          <div className="ce-well grid grid-cols-2 rounded-md p-0.5">
            {(["Singles", "Doubles"] as const).map((mode) => {
              const active = fieldState.gameType === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onPatchField({ gameType: mode })}
                  className={`cursor-pointer rounded py-1 text-[11px] font-semibold transition ${
                    active
                      ? "border border-ce-border bg-ce-surface text-ce-text"
                      : "border border-transparent text-ce-text-muted hover:text-ce-text"
                  }`}
                >
                  {mode}
                </button>
              );
            })}
          </div>
          <LabIconSelect
            ariaLabel="Weather"
            value={fieldState.weather}
            emptyValue=""
            options={LAB_WEATHER_OPTIONS}
            onChange={(weather) => onPatchField({ weather })}
          />
          <LabIconSelect
            ariaLabel="Terrain"
            value={fieldState.terrain}
            emptyValue="None"
            options={LAB_TERRAIN_OPTIONS}
            onChange={(terrain) => onPatchField({ terrain })}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <LabGravityButton
              active={fieldState.isGravity}
              onToggle={() => onPatchField({ isGravity: !fieldState.isGravity })}
            />
            <button
              type="button"
              aria-pressed={fieldState.isCrit}
              onClick={() => onPatchField({ isCrit: !fieldState.isCrit })}
              className={`cursor-pointer rounded-md border px-2 py-1.5 text-center text-[11px] font-semibold transition ${
                fieldState.isCrit
                  ? LAB_CALC_STYLE.critOn
                  : "border-ce-border bg-ce-well text-ce-text hover:bg-ce-surface"
              }`}
            >
              All Crit
            </button>
          </div>
        </div>

        <div className="border-t border-ce-border pt-2.5 space-y-2">
          <div role="tablist" aria-label="Field modifier category" className="ce-well grid grid-cols-3 rounded-md p-0.5">
            {FIELD_TABS.map(({ id, label }) => {
              const count = countTabMods(fieldState, id);
              const selected = fieldTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onChangeTab(id)}
                  className={`cursor-pointer rounded py-1 text-[11px] font-semibold transition ${
                    selected
                      ? "border border-ce-border bg-ce-surface text-ce-text"
                      : "border border-transparent text-ce-text-muted hover:text-ce-text"
                  }`}
                >
                  {label}
                  {count > 0 && <span className="ml-0.5 text-[10px] tabular-nums">({count})</span>}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-center text-[10px] font-bold tracking-wider uppercase">
            <span className={LAB_CALC_STYLE.playerText}>Your Side</span>
            <span className={LAB_CALC_STYLE.opponentText}>Opp Side</span>
          </div>
          {fieldTab === "screens" && labTogglePairs(SCREENS_TOGGLES)}
          {fieldTab === "hazards" && (
            <div className="space-y-2">
              {labTogglePairs([{ key: "isSR", label: "Stealth Rock" }])}
              <div className="space-y-1">
                <div className="text-center text-[10px] font-semibold tracking-wider text-ce-text-muted uppercase">Spikes</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { sk: "playerSide", t: "player", pfx: "Your", lvls: [0, 1, 2, 3] },
                    { sk: "opponentSide", t: "opponent", pfx: "Opponent", lvls: [3, 2, 1, 0] },
                  ] as const).map(({ sk, t, pfx, lvls }) => (
                    <div key={sk} className="ce-well flex overflow-hidden rounded-md divide-x divide-ce-border">
                      {lvls.map((n) => (
                        <button
                          key={n}
                          type="button"
                          aria-label={`${pfx} side ${n} Spikes`}
                          aria-pressed={fieldState[sk].spikes === n}
                          onClick={() => onSetSpikes(sk, n)}
                          className={`flex-1 cursor-pointer py-1 text-[11px] font-semibold transition ${
                            fieldState[sk].spikes === n
                              ? `${t === "player" ? LAB_CALC_STYLE.playerBtnOn : LAB_CALC_STYLE.opponentBtnOn} border-none`
                              : "text-ce-text-muted hover:bg-ce-surface hover:text-ce-text"
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          {fieldTab === "more" && labTogglePairs(MORE_TOGGLES)}
        </div>
      </aside>
    );
  }

  const speedTone = fasterSide === "player" ? THEME.player.group : fasterSide === "opponent" ? THEME.opponent.group : "border-slate-200 bg-slate-50/80";
  const sideToggle = (sk: SideKey, t: Side, k: SideBoolKey, lbl: string) => (
    <button key={`${sk}-${k}`} type="button" aria-pressed={fieldState[sk][k]} onClick={() => onToggleSideFlag(sk, k)} className={`cursor-pointer truncate rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${fieldState[sk][k] ? `${THEME[t].toggleOn} border-transparent shadow-2xs font-semibold` : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"}`}>{lbl}</button>
  );
  const togglePairs = (rows: ReadonlyArray<{ key: SideBoolKey; label: string }>) => (
    <div className="grid grid-cols-2 gap-1.5">{rows.map(({ key, label }) => <div key={key} className="contents">{sideToggle("playerSide", "player", key, label)}{sideToggle("opponentSide", "opponent", key, label)}</div>)}</div>
  );
  return (
    <aside aria-label="Field conditions" className="h-full rounded-xl border border-slate-200 bg-white p-3 shadow-xs space-y-3">
      <div className={`rounded-lg border px-2.5 py-2 space-y-1 ${speedTone}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-wide text-slate-600 uppercase"><Zap className="h-3 w-3 shrink-0" />Speed Check</span>
          {hasActiveModifiers && <button type="button" onClick={onResetField} title="Reset field modifiers and crits" className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-indigo-600 transition hover:text-indigo-800"><RotateCcw className="h-3 w-3" />Reset</button>}
        </div>
        <div className="flex items-center justify-center gap-1.5 text-xs font-semibold tabular-nums">
          <span title={playerLabel} className={`max-w-[92px] truncate ${fasterSide === "player" ? THEME.player.text : "text-slate-500"}`}>{playerLabel}</span>
          <span className={fasterSide === "player" ? THEME.player.text : "text-slate-600"}>{playerSpeed}</span>
          <span className="text-[10px] text-slate-400" aria-hidden="true">{fasterSide === "player" ? "▶" : fasterSide === "opponent" ? "◀" : "="}</span>
          <span className={fasterSide === "opponent" ? THEME.opponent.text : "text-slate-600"}>{opponentSpeed}</span>
          <span title={opponentLabel} className={`max-w-[92px] truncate ${fasterSide === "opponent" ? THEME.opponent.text : "text-slate-500"}`}>{opponentLabel}</span>
        </div>
      </div>
      <div className="space-y-2">
        <SegmentedControl fullWidth compact options={GAME_TYPE_OPTIONS} value={fieldState.gameType} onChange={(gameType) => onPatchField({ gameType })} />
        <div>
          <span className="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Weather</span>
          <select
            aria-label="Weather"
            value={fieldState.weather}
            onChange={(e) => onPatchField({ weather: e.target.value as CalcWeather })}
            className={`w-full cursor-pointer rounded-md border px-2 py-1 text-base sm:text-xs font-medium focus:border-indigo-500 focus:outline-none ${
              fieldState.weather !== ""
                ? "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] font-semibold text-[var(--ce-calc-player-text,#4338ca)]"
                : "border-slate-300 bg-white text-slate-700"
            }`}
          >
            {WEATHER_OPTIONS.map((w) => <option key={w.value || "none"} value={w.value}>{w.label}</option>)}
          </select>
        </div>
        <div><span className="mb-0.5 block text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Terrain</span><SegmentedControl gridCols={3} compact options={TERRAIN_OPTIONS} value={fieldState.terrain} onChange={(terrain) => onPatchField({ terrain })} /></div>
        <div className="grid grid-cols-2 gap-1.5">
          {([
            ["Gravity", fieldState.isGravity, () => onPatchField({ isGravity: !fieldState.isGravity }), "border-indigo-500 bg-indigo-600 font-semibold text-white shadow-2xs"],
            ["Force Crit (All)", fieldState.isCrit, () => onPatchField({ isCrit: !fieldState.isCrit }), "border-amber-400 bg-amber-100 font-semibold text-amber-900 shadow-2xs"],
          ] as const).map(([label, on, onClick, cls]) => <button key={label} type="button" aria-pressed={on} onClick={onClick} className={`cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${on ? cls : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"}`}>{label}</button>)}
        </div>
      </div>
      <div className="border-t border-slate-200/80 pt-2.5 space-y-2">
        <div role="tablist" aria-label="Field modifier category" className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
          {FIELD_TABS.map(({ id, label }) => {
            const count = countTabMods(fieldState, id);
            return <button key={id} type="button" role="tab" aria-selected={fieldTab === id} onClick={() => onChangeTab(id)} className={`flex-1 cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${fieldTab === id ? "bg-white font-semibold text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900"}`}>{label}{count > 0 && <span className="ml-0.5 text-[10px] font-semibold text-indigo-600">({count})</span>}</button>;
          })}
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-center text-[10px] font-semibold tracking-wide uppercase"><span className={THEME.player.text}>Your Side</span><span className={THEME.opponent.text}>Opp Side</span></div>
        {fieldTab === "screens" && togglePairs(SCREENS_TOGGLES)}
        {fieldTab === "hazards" && (
          <div className="space-y-2">
            {togglePairs([{ key: "isSR", label: "Stealth Rock" }])}
            <div className="space-y-1">
              <div className="text-center text-[10px] font-medium text-slate-500">Spikes</div>
              <div className="grid grid-cols-2 gap-1.5">
                {([{ sk: "playerSide", t: "player", pfx: "Your", lvls: [0, 1, 2, 3] }, { sk: "opponentSide", t: "opponent", pfx: "Opponent", lvls: [3, 2, 1, 0] }] as const).map(({ sk, t, pfx, lvls }) => (
                  <div key={sk} className="flex overflow-hidden rounded-md border border-slate-200 bg-slate-50 divide-x divide-slate-200">
                    {lvls.map((n) => <button key={n} type="button" aria-label={`${pfx} side ${n} Spikes`} aria-pressed={fieldState[sk].spikes === n} onClick={() => onSetSpikes(sk, n)} className={`flex-1 cursor-pointer py-1 text-[11px] font-medium transition ${fieldState[sk].spikes === n ? `${THEME[t].toggleOn} font-semibold` : "text-slate-600 hover:bg-white hover:text-slate-900"}`}>{n}</button>)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {fieldTab === "more" && togglePairs(MORE_TOGGLES)}
      </div>
    </aside>
  );
});

function FilterableCombobox({ ariaLabel, value, options, onChange, placeholder = "Select...", emptyLabel = "(None)", allowClear = false, leadingSearchIcon = false, tooltip, className = "", isLab = false }: {
  ariaLabel: string; value: string; options: ReadonlyArray<ComboboxOption>; onChange: (v: string) => void;
  placeholder?: string; emptyLabel?: string; allowClear?: boolean; leadingSearchIcon?: boolean;
  tooltip?: { heading?: string; text?: string | null }; className?: string; isLab?: boolean;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);
  const normQuery = isOpen ? normFilter(query) : "";
  const filtered = useMemo<ReadonlyArray<ComboboxOption>>(() => {
    if (!isOpen) return EMPTY_COMBO_OPTIONS;
    const clearItem: ComboboxOption[] = allowClear && (!normQuery || normFilter(emptyLabel).includes(normQuery)) ? [{ value: "", label: emptyLabel }] : [];
    if (!normQuery) return clearItem.length > 0 ? [...clearItem, ...options] : options;
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    const pfx: ComboboxOption[] = []; const rest: ComboboxOption[] = [];
    const seenValues = new Set<string>();
    for (const o of options) {
      if (seenValues.has(o.value)) continue;
      const nSearch = o.normSearch ?? normFilter(o.searchText ?? `${o.label} ${o.meta ?? ""}`);
      if (tokens.every((t) => nSearch.includes(t))) {
        seenValues.add(o.value);
        const nLabel = o.normLabel ?? normFilter(o.label);
        (nLabel.startsWith(normQuery) ? pfx : rest).push(o);
      }
    }
    return [...clearItem, ...pfx, ...rest];
  }, [allowClear, emptyLabel, isOpen, normQuery, options]);

  const close = useCallback(() => { setIsOpen(false); setQuery(""); }, []);
  const open = () => {
    setIsOpen(true);
    setQuery("");
    if (allowClear && value === "") {
      setActiveIndex(0);
    } else {
      const idx = options.findIndex((o) => o.value === value);
      setActiveIndex(idx >= 0 ? idx + (allowClear ? 1 : 0) : 0);
    }
  };
  const commit = (v: string) => { onChange(v); close(); inputRef.current?.blur(); };
  usePopoverDismiss(isOpen, containerRef, close);
  useEffect(() => { if (isOpen) listRef.current?.querySelector<HTMLElement>(`[data-combo-idx="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" }); }, [activeIndex, isOpen]);
  let lastGroup: string | undefined;

  const inputRow = (
      <div className="relative flex w-full items-center">
        {leadingSearchIcon && <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />}
        <input
          ref={inputRef} type="text" role="combobox" aria-label={ariaLabel} aria-expanded={isOpen} aria-controls={listboxId} aria-autocomplete="list"
          aria-activedescendant={isOpen && filtered[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined}
          value={isOpen ? query : (selected?.label ?? "")} placeholder={isOpen ? (selected?.label || "Type to filter...") : placeholder}
          onFocus={() => !isOpen && open()} onClick={() => !isOpen && open()}
          onChange={(e) => { if (!isOpen) setIsOpen(true); setQuery(e.target.value); setActiveIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); if (!isOpen) open(); else setActiveIndex((p) => Math.min(p + 1, Math.max(0, filtered.length - 1))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); if (!isOpen) open(); else setActiveIndex((p) => Math.max(p - 1, 0)); }
            else if (e.key === "Enter" && isOpen && filtered[activeIndex]) { e.preventDefault(); commit(filtered[activeIndex].value); }
            else if (e.key === "Escape" && isOpen) { e.preventDefault(); e.stopPropagation(); close(); inputRef.current?.blur(); }
            else if (e.key === "Tab") close();
          }}
          className={
            isLab
              ? `w-full rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface py-1.5 sm:py-1 pr-7 ${leadingSearchIcon ? "pl-7" : "pl-2"} text-base sm:text-xs text-ce-text placeholder:text-ce-text-muted/75 focus:border-ce-accent focus:outline-none`
              : `w-full rounded-md border border-slate-300 bg-white py-1.5 sm:py-1 pr-7 ${leadingSearchIcon ? "pl-7" : "pl-2"} text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none`
          }
        />
        {allowClear && value !== "" && !isOpen ? (
          <button type="button" tabIndex={-1} aria-label={`Clear ${ariaLabel}`} onMouseDown={(e) => e.preventDefault()} onClick={() => onChange("")} className={isLab ? "absolute right-1.5 cursor-pointer rounded p-0.5 text-ce-text-muted hover:bg-ce-well hover:text-ce-text" : "absolute right-1.5 cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"}><X className="h-3 w-3" aria-hidden="true" /></button>
        ) : (
          <button type="button" tabIndex={-1} aria-label={`Toggle ${ariaLabel} options`} onMouseDown={(e) => e.preventDefault()} onClick={() => { if (isOpen) close(); else { inputRef.current?.focus(); open(); } }} className={isLab ? "absolute right-1.5 cursor-pointer rounded p-0.5 text-ce-text-muted hover:text-ce-text" : "absolute right-1.5 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-600"}>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        )}
      </div>
  );

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {tooltip ? (
        <HoverTooltip heading={tooltip.heading} text={tooltip.text} disabled={isOpen} className="w-full">
          {inputRow}
        </HoverTooltip>
      ) : inputRow}
      {isOpen && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className={
            isLab
              ? "ce-floating absolute left-0 top-full z-40 mt-1 max-h-60 min-w-full w-max max-w-[min(320px,85vw)] overflow-y-auto rounded-xl py-1"
              : "absolute left-0 top-full z-40 mt-1 max-h-60 min-w-full w-max max-w-[min(320px,85vw)] overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
          }
        >
          {filtered.length === 0 ? <div className={`px-2.5 py-2 text-xs ${isLab ? "text-ce-text-muted" : "text-slate-500"}`}>No matches found</div> : filtered.map((opt, idx) => {
            const showGroup = !normQuery && opt.group && opt.group !== lastGroup;
            if (!normQuery && opt.group) lastGroup = opt.group;
            const isSel = opt.value === value;
            return (
              <div key={`${opt.group ?? "base"}:${opt.value || "empty"}:${idx}`}>
                {showGroup && <div role="presentation" className={`${idx > 0 ? "border-t" : ""} px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wide uppercase ${isLab ? "border-ce-border text-ce-text-muted" : "border-slate-100 text-slate-400"}`}>{opt.group}</div>}
                <button
                  id={`${listboxId}-opt-${idx}`} type="button" role="option" aria-selected={isSel} data-combo-idx={idx}
                  onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActiveIndex(idx)} onClick={() => commit(opt.value)}
                  className={
                    isLab
                      ? `flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition ${idx === activeIndex ? "bg-ce-accent-soft text-ce-accent-text" : isSel ? "bg-ce-well font-semibold text-ce-text" : "text-ce-text hover:bg-ce-well"}`
                      : `flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition ${idx === activeIndex ? "bg-indigo-50 text-indigo-900" : isSel ? "bg-slate-50 font-semibold text-slate-900" : "text-slate-700 hover:bg-slate-50"}`
                  }
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {isSel ? (
                      <Check className={`h-3 w-3 shrink-0 ${isLab ? "text-ce-accent-text" : "text-indigo-600"}`} aria-hidden="true" />
                    ) : opt.isBeaten ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-[2px] bg-emerald-500" title="Defeated" aria-hidden="true" />
                    ) : null}
                    <span className={`truncate ${isSel ? "font-semibold" : ""} ${opt.isBeaten && !isSel ? "opacity-75" : ""}`}>{opt.label}</span>
                  </span>
                  {opt.meta && <span className={`shrink-0 text-[10px] ${isLab ? "text-ce-text-muted" : "text-slate-400"}`}>{opt.meta}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CalcEvolveButton({
  options, onEvolve, isLab = false,
}: {
  options: ReadonlyArray<NextEvolutionOption>;
  onEvolve: (targetSlug: string) => void;
  isLab?: boolean;
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setOpen(false), []);

  usePopoverDismiss(open, containerRef, closeMenu);

  if (options.length === 0) return null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Evolve in calc (keeps IVs, EVs, nature, moves & item)"
        className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 sm:py-0.5 text-xs font-semibold transition hover:brightness-95 ${
          isLab
            ? LAB_CALC_STYLE.playerChip
            : "border border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)]"
        }`}
      >
        <Dna className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Evolve</span>
        <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Choose evolution"
          className={
            isLab
              ? "ce-floating absolute left-0 top-full z-40 mt-1 min-w-[160px] rounded-xl py-1"
              : "absolute left-0 top-full z-40 mt-1 min-w-[160px] rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
          }
        >
          {options.map((opt) => (
            <button
              key={opt.slug}
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onEvolve(opt.slug); }}
              className={
                isLab
                  ? "flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-xs font-medium text-ce-text transition hover:bg-ce-well"
                  : "flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-xs font-medium text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-800"
              }
            >
              <PokemonBoxIcon pokemon={opt.pokemon} className="h-5 w-6 shrink-0" />
              <span className="truncate">{opt.pokemon.display_name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const CalcSidePanel = memo(function CalcSidePanel({
  side, bundle, state, catalog, onChange, onOpenTab, isTheorycraft = false, differsFromSave = false, hasLoadedSave = false, onResyncWithSave, isLab = false,
}: {
  side: Side; bundle: GameBundle; state: CalcPokemonState; catalog: ReturnType<typeof buildCatalog>;
  onChange: (n: CalcPokemonState) => void; onOpenTab?: DamageCalcWorkspaceProps["onOpenTab"];
  isTheorycraft?: boolean; differsFromSave?: boolean; hasLoadedSave?: boolean; onResyncWithSave?: () => void; isLab?: boolean;
}): ReactElement {
  const pokemon = bundle.pokemon[state.pokemonSlug];
  const set = (patch: Partial<CalcPokemonState>) => onChange({ ...state, ...patch });
  const aria = (what: string) => `${side} ${what}`;

  const { moveComboOptions, abilityComboOptions } = useMemo(() => {
    const learnset = getLearnsetMoveSlugs(pokemon, bundle.moves);
    const learnSet = new Set(learnset);
    const species = [...new Set(pokemon?.abilities ?? [])].map((slug) => ({ slug, name: bundle.abilities[slug]?.name ?? fmtFallback(slug) }));
    const speciesSet = new Set(species.map((a) => a.slug));
    const toMove = (slug: string, entry: MoveEntry, group: string, meta?: string, searchText?: string, normLabel?: string, normSearch?: string): ComboboxOption => {
      const m = meta ?? `${titleCaseSlug(entry.type, "-")}${entry.power ? ` · ${entry.power}` : ""}`;
      const st = searchText ?? `${entry.name} ${entry.type} ${slug}`;
      return {
        value: slug,
        label: entry.name,
        meta: m,
        group,
        searchText: st,
        normLabel: normLabel ?? normFilter(entry.name),
        normSearch: normSearch ?? normFilter(st),
      };
    };
    return {
      moveComboOptions: [
        ...learnset.map((s) => toMove(s, bundle.moves[s], "Learnset")),
        ...catalog.sortedMoves.filter(({ slug }) => !learnSet.has(slug)).map(({ slug, entry, meta, searchText, normLabel, normSearch }) => toMove(slug, entry, "All Moves", meta, searchText, normLabel, normSearch)),
      ],
      abilityComboOptions: [
        ...species.map((a) => {
          const searchText = `${a.name} ${a.slug}`;
          return { value: a.slug, label: a.name, group: "Species Abilities", searchText, normLabel: normFilter(a.name), normSearch: normFilter(searchText) };
        }),
        ...catalog.sortedAbilities.filter((a) => !speciesSet.has(a.slug)).map((a) => ({ value: a.slug, label: a.name, group: "All Abilities", searchText: a.searchText, normLabel: a.normLabel, normSearch: a.normSearch })),
      ],
    };
  }, [pokemon, bundle.moves, bundle.abilities, catalog.sortedMoves, catalog.sortedAbilities]);
  const { itemComboOptions, natureOptions } = catalog;

  const natureEntry = state.nature ? bundle.natures[state.nature] : undefined;
  // Gen 1-2 have DVs, stat experience and no natures: use the damage engine's own stat computation there.
  const isGen12Stats = (bundle.meta.mechanics_generation ?? bundle.meta.generation) <= 2;
  const actualStats = useMemo(() => {
    if (!pokemon) return null;
    if (isGen12Stats) return computeCalcStats(bundle, state);
    return calculateActualStats(pokemon.base_stats, state.level, natureEntry, state.ivs, state.evs);
  }, [pokemon, isGen12Stats, bundle, state, natureEntry]);
  const totalEvs = getTotalEvs(state.evs);
  const evOverflow = totalEvs > 510;
  const nextEvolutions = useMemo(() => (side === "player" ? getNextEvolutions(bundle, state.pokemonSlug) : []), [side, bundle, state.pokemonSlug]);
  const transformTarget = resolveHeldItemTransformation(bundle, state.pokemonSlug, state.heldItem);
  const canRevertBase = Boolean(
    !transformTarget &&
    pokemon &&
    (pokemon.is_mega || pokemon.is_battle_only) &&
    pokemon.species_slug in bundle.pokemon &&
    pokemon.species_slug !== state.pokemonSlug
  );
  const selectedAbility = state.ability ? bundle.abilities[state.ability] : undefined;
  const selectedItem = state.heldItem ? bundle.items[state.heldItem] : undefined;
  const showAbilityOn = Boolean(state.ability && CONDITIONAL_ABILITIES.has(state.ability));
  const isAbilityActive =
    state.abilityOn ??
    (bundle.meta.id.startsWith("radical-red") && (state.ability === "intrepid-sword" || state.ability === "dauntless-shield"));
  const showUseZ = Boolean(
    state.heldItem &&
    (bundle.items[state.heldItem]?.category === "z-crystals" || state.heldItem.endsWith("ium-z"))
  );

  const labSelectCls = "rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface px-2 py-1.5 sm:py-1 text-base sm:text-xs text-ce-text focus:border-ce-accent focus:outline-none";
  const labNumCls = "w-16 sm:w-14 rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface px-1.5 py-1 sm:py-0.5 font-mono text-base sm:text-xs font-medium text-ce-text tabular-nums focus:border-ce-accent focus:outline-none";
  const primaryTitle = state.label?.trim() || pokemon?.display_name || fmtFallback(state.pokemonSlug) || "Unknown";

  const maxHp = actualStats?.hp ?? null;
  const hpToPercent = (hp: number, max: number): number =>
    hp >= max ? 100 : Math.max(1, Math.min(99, Math.round((hp / max) * 100)));
  const percentToHp = (pct: number, max: number): number =>
    pct >= 100 ? max : Math.max(1, Math.min(max, Math.round((pct / 100) * max)));
  const playerCurHp = maxHp !== null
    ? (state.curHp !== undefined ? Math.max(1, Math.min(maxHp, state.curHp)) : percentToHp(state.curHpPercent, maxHp))
    : null;
  const playerCurPct = maxHp !== null && playerCurHp !== null
    ? (state.curHp !== undefined ? hpToPercent(playerCurHp, maxHp) : state.curHpPercent)
    : state.curHpPercent;
  const commitPlayerCurHp = (nextHp: number) => {
    if (maxHp === null) return;
    if (nextHp >= maxHp) set({ curHp: undefined, curHpPercent: 100 });
    else set({ curHp: nextHp, curHpPercent: hpToPercent(nextHp, maxHp) });
  };
  const commitPlayerHpPercent = (curHpPercent: number) => {
    set({ curHp: undefined, curHpPercent });
  };
  const isPlayerFullHp = maxHp !== null && playerCurHp !== null && playerCurHp >= maxHp && playerCurPct >= 100;

  if (isLab) {
    const spineCls = side === "player" ? LAB_CALC_STYLE.playerSpine : LAB_CALC_STYLE.opponentSpine;
    const chipCls = side === "player" ? LAB_CALC_STYLE.playerChip : LAB_CALC_STYLE.opponentChip;
    return (
      <section className={`ce-sheet h-full ${spineCls} p-3.5 space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${chipCls}`}>
              {side === "player" ? <Shield className="h-3 w-3" aria-hidden="true" /> : <Swords className="h-3 w-3" aria-hidden="true" />}
              {side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
            </span>
            {side === "player" && isTheorycraft && (
              <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300">
                Theorycraft
              </span>
            )}
            {side === "player" && differsFromSave && (
              <>
                {onResyncWithSave && (
                  <button
                    type="button"
                    onClick={onResyncWithSave}
                    title={hasLoadedSave ? "Re-sync all calc Pokémon with your loaded save" : "Re-sync all calc Pokémon with your run"}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 transition hover:bg-amber-100 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                  >
                    <RefreshCw className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span>{hasLoadedSave ? "Re-sync save" : "Re-sync run"}</span>
                  </button>
                )}
                <span
                  role="status"
                  aria-label={hasLoadedSave ? "This Pokémon differs from loaded save" : "This Pokémon differs from your run"}
                  title={hasLoadedSave ? "This Pokémon's calc set differs from your loaded save" : "This Pokémon's calc set differs from your run"}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  {hasLoadedSave ? "Differs from save" : "Differs from run"}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="ce-well flex flex-wrap items-center gap-3 px-2.5 py-2">
          {pokemon ? (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-ce-border bg-ce-bg">
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={58} />
            </div>
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-ce-border bg-ce-bg text-xs font-semibold text-ce-text-muted">?</div>
          )}
          <div className="min-w-[140px] flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {pokemon && onOpenTab ? (
                <button
                  type="button"
                  title={`Open ${pokemon.display_name} Pokédex entry`}
                  onClick={() => onOpenTab("pokemon", state.pokemonSlug, pokemon.display_name)}
                  className="inline-flex cursor-pointer items-center gap-1 text-sm font-bold text-ce-text transition hover:text-ce-accent-text hover:underline"
                >
                  <span>{primaryTitle}</span>
                  <ExternalLink className="h-3 w-3 text-ce-text-muted" aria-hidden="true" />
                </button>
              ) : (
                <span className="text-sm font-bold text-ce-text">{primaryTitle}</span>
              )}
              <div className="flex items-center gap-1">
                {(pokemon?.types ?? []).map((t) => (
                  <TypeBadge key={t} type={t} size="xs" onClick={onOpenTab ? () => onOpenTab("type", t, bundle.types[t]?.name ?? fmtFallback(t)) : undefined} />
                ))}
              </div>
              {transformTarget && (
                <button
                  type="button"
                  onClick={() => set({ pokemonSlug: transformTarget, ability: bundle.pokemon[transformTarget]?.abilities[0] ?? state.ability })}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ce-accent/40 bg-ce-accent-soft px-2 py-0.5 text-[10px] font-semibold text-ce-accent-text transition hover:brightness-95"
                >
                  Mega / Form
                </button>
              )}
              {canRevertBase && pokemon && (
                <button
                  type="button"
                  onClick={() => set({ pokemonSlug: pokemon.species_slug, ability: bundle.pokemon[pokemon.species_slug]?.abilities[0] ?? state.ability })}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ce-border bg-ce-surface px-2 py-0.5 text-[10px] font-semibold text-ce-text-muted transition hover:bg-ce-well hover:text-ce-text"
                >
                  Base Form
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1 text-ce-text-muted">
                <span className="font-medium">Lv.</span>
                <BufferedNumberInput value={state.level} min={1} max={100} fallback={1} onCommit={(level) => set({ level })} ariaLabel={aria("level")} className={labNumCls} />
              </label>
              <label className="inline-flex items-center gap-1 text-ce-text-muted">
                <span className="font-medium">Status</span>
                <select aria-label={aria("status")} value={state.status} onChange={(e) => set({ status: e.target.value as CalcStatus })} className={labSelectCls}>
                  {STATUS_OPTIONS.map(([v, l]) => <option key={v || "healthy"} value={v}>{l}</option>)}
                </select>
              </label>
              {side === "opponent" || maxHp === null || playerCurHp === null ? (
                <label className="inline-flex items-center gap-1 text-ce-text-muted">
                  <span className="font-medium">HP%</span>
                  <BufferedNumberInput value={state.curHpPercent} min={1} max={100} fallback={100} onCommit={(curHpPercent) => set({ curHpPercent })} ariaLabel={aria("HP percent")} className={labNumCls} />
                </label>
              ) : null}
              {side === "player" && nextEvolutions.length > 0 && (
                <CalcEvolveButton isLab options={nextEvolutions} onEvolve={(targetSlug) => onChange(evolveCalcPokemonState(bundle, state, targetSlug))} />
              )}
            </div>
            {side === "player" && maxHp !== null && playerCurHp !== null && (
              <div className="flex flex-wrap items-center gap-2 border-t border-ce-border/70 pt-1.5 text-xs">
                <label className="inline-flex items-center gap-1 text-ce-text-muted">
                  <span className="font-medium">HP</span>
                  <span className="inline-flex items-center gap-0.5 rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface px-1.5 py-1 sm:py-0.5 focus-within:border-ce-accent">
                    <BufferedNumberInput
                      value={playerCurHp}
                      min={1}
                      max={maxHp}
                      fallback={maxHp}
                      onCommit={commitPlayerCurHp}
                      ariaLabel={aria("current HP")}
                      className="w-11 sm:w-10 bg-transparent text-right font-mono text-base sm:text-xs font-medium text-ce-text tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <span className="font-mono text-xs sm:text-[11px] text-ce-text-muted tabular-nums">/{maxHp}</span>
                  </span>
                </label>
                <label className="inline-flex items-center gap-1 text-ce-text-muted">
                  <span className="inline-flex items-center gap-0.5 rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface px-1.5 py-1 sm:py-0.5 focus-within:border-ce-accent">
                    <BufferedNumberInput
                      value={playerCurPct}
                      min={1}
                      max={100}
                      fallback={100}
                      onCommit={commitPlayerHpPercent}
                      ariaLabel={aria("HP percent")}
                      className="w-10 sm:w-9 bg-transparent text-right font-mono text-base sm:text-xs font-medium text-ce-text tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <span className="font-mono text-xs sm:text-[11px] text-ce-text-muted">%</span>
                  </span>
                </label>
                <button
                  type="button"
                  disabled={isPlayerFullHp}
                  onClick={() => set({ curHp: undefined, curHpPercent: 100 })}
                  title="Restore to full HP"
                  className="rounded-md border border-ce-border bg-ce-surface px-1.5 py-1 sm:py-0.5 text-[11px] font-semibold text-ce-text-muted transition hover:border-ce-accent hover:text-ce-accent-text disabled:cursor-default disabled:opacity-45 cursor-pointer"
                >
                  Full
                </button>
              </div>
            )}
          </div>
        </div>

        {actualStats && (
          <div aria-label={aria("calculated stats")} className="ce-well grid grid-cols-6 gap-1 px-2 py-1.5 text-center">
            {STAT_KEYS.map((stat) => {
              const mult = isGen12Stats ? 1 : getNatureMultiplier(natureEntry, stat);
              return (
                <div key={stat} className="min-w-0">
                  <span className="block text-[10px] font-medium text-ce-text-muted">{STAT_SHORT_LABELS[stat]}</span>
                  <span className={`block font-mono text-xs tabular-nums ${mult > 1 ? "font-bold text-emerald-600 dark:text-emerald-400" : mult < 1 ? "font-bold text-rose-600 dark:text-rose-400" : "font-semibold text-ce-text"}`}>
                    {actualStats[stat]}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="block text-xs">
            <span className="mb-0.5 block text-[11px] font-medium text-ce-text-muted">Ability</span>
            <FilterableCombobox isLab ariaLabel={aria("ability")} value={state.ability ?? ""} options={abilityComboOptions} onChange={(v) => set({ ability: v || null, abilityOn: undefined })} placeholder="(None)" emptyLabel="(None)" allowClear tooltip={selectedAbility ? { heading: selectedAbility.name, text: selectedAbility.short_effect } : undefined} />
          </div>
          <label className="block text-xs">
            <span className="mb-0.5 block text-[11px] font-medium text-ce-text-muted">Nature</span>
            <select aria-label={aria("nature")} value={state.nature ?? "hardy"} onChange={(e) => set({ nature: e.target.value || null })} className={`w-full ${labSelectCls}`}>{natureOptions}</select>
          </label>
          <div className="block text-xs">
            <span className="mb-0.5 block text-[11px] font-medium text-ce-text-muted">Held Item</span>
            <FilterableCombobox isLab ariaLabel={aria("held item")} value={state.heldItem ?? ""} options={itemComboOptions} onChange={(v) => set({ heldItem: v || null, useZ: undefined })} placeholder="(None)" emptyLabel="(None)" allowClear tooltip={selectedItem ? { heading: selectedItem.name, text: selectedItem.short_effect } : undefined} />
          </div>
        </div>

        {(showAbilityOn || showUseZ) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {showAbilityOn && (
              <button
                type="button"
                aria-pressed={isAbilityActive}
                onClick={() => set({ abilityOn: !isAbilityActive })}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] transition ${isAbilityActive ? chipCls + " font-semibold" : "border-ce-border bg-ce-well text-ce-text-muted hover:bg-ce-surface hover:text-ce-text"}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${isAbilityActive ? "bg-current" : "bg-ce-text-muted"}`} aria-hidden="true" />
                Ability Active
              </button>
            )}
            {showUseZ && (
              <button
                type="button"
                aria-pressed={Boolean(state.useZ)}
                onClick={() => set({ useZ: !state.useZ })}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] transition ${state.useZ ? chipCls + " font-semibold" : "border-ce-border bg-ce-well text-ce-text-muted hover:bg-ce-surface hover:text-ce-text"}`}
              >
                <Zap className="h-3 w-3" aria-hidden="true" />
                Z-Move
              </button>
            )}
          </div>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[11px] font-medium text-ce-text-muted">Stat Stages</span>
            {BOOST_FIELDS.some(([k]) => state.boosts[k] !== 0) && (
              <button type="button" onClick={() => set({ boosts: { ...ZERO_BOOSTS } })} className="cursor-pointer text-[11px] font-semibold text-ce-accent-text hover:underline">
                Reset stages
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
            {BOOST_FIELDS.map(([key, label]) => {
              const val = state.boosts[key];
              const tone = val > 0
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-semibold dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                : val < 0
                  ? "border-rose-300 bg-rose-50 text-rose-700 font-semibold dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-300"
                  : "border-ce-border bg-ce-surface text-ce-text";
              return (
                <label key={key} className="block text-center">
                  <span className="mb-0.5 block text-[10px] font-medium text-ce-text-muted">{label}</span>
                  <select aria-label={aria(`${label} boost`)} value={val} onChange={(e) => set({ boosts: { ...state.boosts, [key]: clampInt(Number.parseInt(e.target.value, 10), -6, 6) } })} className={`w-full rounded-[var(--ce-radius-control,8px)] border px-1 py-1.5 sm:py-1 text-center font-mono text-base sm:text-xs tabular-nums focus:border-ce-accent focus:outline-none ${tone}`}>
                    {BOOST_VALUES.map((n) => <option key={n} value={n}>{n > 0 ? `+${n}` : `${n}`}</option>)}
                  </select>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ce-text-muted">Moves</span>
            {state.moves.some(Boolean) && (
              <button type="button" onClick={() => set({ moves: ["", "", "", ""] })} className="cursor-pointer text-[11px] font-medium text-ce-text-muted hover:text-rose-500">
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
                  <FilterableCombobox isLab ariaLabel={aria(`move ${idx + 1}`)} value={slug} options={moveComboOptions} onChange={(ns) => set({ moves: [0, 1, 2, 3].map((i) => (i === idx ? ns : (state.moves[i] ?? ""))) })} placeholder={`— Move ${idx + 1} —`} emptyLabel={`— Move ${idx + 1} —`} allowClear className="min-w-0 flex-1" />
                  {onOpenTab && entry && (
                    <button type="button" title={`Open ${entry.name} tab`} onClick={() => onOpenTab("move", slug, entry.name)} className="shrink-0 cursor-pointer rounded-md border border-ce-border bg-ce-surface p-1 text-ce-text-muted transition hover:border-ce-accent/40 hover:bg-ce-accent-soft hover:text-ce-accent-text">
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <details className="ce-well group">
          <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-semibold text-ce-text select-none">
            <span className="inline-flex items-center gap-1.5">
              <ChevronDown className="h-3.5 w-3.5 text-ce-text-muted transition group-open:rotate-180" aria-hidden="true" />
              EVs &amp; IVs
            </span>
            <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${evOverflow ? "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-300" : "border-transparent text-ce-text-muted"}`}>
              {evOverflow && <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />}
              {totalEvs} / 510 EVs
            </span>
          </summary>
          <div className="space-y-1.5 border-t border-ce-border px-2 py-2">
            {evOverflow && (
              <div className="flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <span>Total EVs ({totalEvs}) exceed the 510 EV limit.</span>
              </div>
            )}
            <StatSpreadEditor
              ivs={state.ivs}
              evs={state.evs}
              ariaPrefix={side}
              onChangeIv={(st, v) => set({ ivs: { ...state.ivs, [st]: v } })}
              onChangeEv={(st, v) => set({ evs: { ...state.evs, [st]: v } })}
              onPresetIvs={(ivs) => set({ ivs })}
              onResetEvs={() => set({ evs: { ...ZERO_SPREAD } })}
            />
          </div>
        </details>
      </section>
    );
  }

  return (
    <section className={`h-full rounded-xl border bg-white shadow-xs ${THEME[side].border} p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${THEME[side].badge}`}>
            {side === "player" ? <Shield className="h-3 w-3" /> : <Swords className="h-3 w-3" />}{side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
          </span>
          {side === "player" && isTheorycraft && <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Theorycraft</span>}
          {side === "player" && differsFromSave && (
            <>
              {onResyncWithSave && (
                <button
                  type="button"
                  onClick={onResyncWithSave}
                  title={hasLoadedSave ? "Re-sync all calc Pokémon with your loaded save" : "Re-sync all calc Pokémon with your run"}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 transition hover:bg-amber-100"
                >
                  <RefreshCw className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>{hasLoadedSave ? "Re-sync save" : "Re-sync run"}</span>
                </button>
              )}
              <span
                role="status"
                aria-label={hasLoadedSave ? "This Pokémon differs from loaded save" : "This Pokémon differs from your run"}
                title={hasLoadedSave ? "This Pokémon's calc set differs from your loaded save" : "This Pokémon's calc set differs from your run"}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                {hasLoadedSave ? "Differs from save" : "Differs from run"}
              </span>
            </>
          )}
        </div>
        {state.label && <span className="truncate text-xs font-medium text-slate-500">{state.label}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2">
        {pokemon ? <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={72} /> : <div className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">?</div>}
        <div className="min-w-[140px] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {pokemon && onOpenTab ? (
              <button type="button" onClick={() => onOpenTab("pokemon", state.pokemonSlug, pokemon.display_name)} className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-slate-900 transition hover:text-indigo-600"><span>{pokemon.display_name}</span><ExternalLink className="h-3 w-3 text-slate-400" /></button>
            ) : <span className="text-sm font-semibold text-slate-900">{pokemon?.display_name ?? (fmtFallback(state.pokemonSlug) || "Unknown")}</span>}
            <div className="flex items-center gap-1">{(pokemon?.types ?? []).map((t) => <TypeBadge key={t} type={t} size="xs" onClick={onOpenTab ? () => onOpenTab("type", t, bundle.types[t]?.name ?? fmtFallback(t)) : undefined} />)}</div>
            {transformTarget && (
              <button
                type="button"
                onClick={() => set({ pokemonSlug: transformTarget, ability: bundle.pokemon[transformTarget]?.abilities[0] ?? state.ability })}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
              >
                Mega / Form
              </button>
            )}
            {canRevertBase && pokemon && (
              <button
                type="button"
                onClick={() => set({ pokemonSlug: pokemon.species_slug, ability: bundle.pokemon[pokemon.species_slug]?.abilities[0] ?? state.ability })}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50"
              >
                Base Form
              </button>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1 text-xs text-slate-600"><span className="font-medium">Lv.</span><BufferedNumberInput value={state.level} min={1} max={100} fallback={1} onCommit={(level) => set({ level })} ariaLabel={aria("level")} className={NUM_CLS} /></label>
            <label className="inline-flex items-center gap-1 text-xs text-slate-600">
              <span className="font-medium">Status</span>
              <select aria-label={aria("status")} value={state.status} onChange={(e) => set({ status: e.target.value as CalcStatus })} className="rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-base sm:text-xs text-slate-800 focus:border-indigo-500 focus:outline-none">
                {STATUS_OPTIONS.map(([v, l]) => <option key={v || "healthy"} value={v}>{l}</option>)}
              </select>
            </label>
            {side === "opponent" || maxHp === null || playerCurHp === null ? (
              <label className="inline-flex items-center gap-1 text-xs text-slate-600"><span className="font-medium">HP%</span><BufferedNumberInput value={state.curHpPercent} min={1} max={100} fallback={100} onCommit={(curHpPercent) => set({ curHpPercent })} ariaLabel={aria("HP percent")} className={NUM_CLS} /></label>
            ) : null}
            {side === "player" && nextEvolutions.length > 0 && (
              <CalcEvolveButton options={nextEvolutions} onEvolve={(targetSlug) => onChange(evolveCalcPokemonState(bundle, state, targetSlug))} />
            )}
          </div>
          {side === "player" && maxHp !== null && playerCurHp !== null && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-1.5 text-xs">
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span className="font-medium">HP</span>
                <span className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 focus-within:border-indigo-500">
                  <BufferedNumberInput
                    value={playerCurHp}
                    min={1}
                    max={maxHp}
                    fallback={maxHp}
                    onCommit={commitPlayerCurHp}
                    ariaLabel={aria("current HP")}
                    className="w-11 sm:w-10 bg-transparent text-right font-mono text-base sm:text-xs font-medium text-slate-900 tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="font-mono text-xs sm:text-[11px] text-slate-500 tabular-nums">/{maxHp}</span>
                </span>
              </label>
              <label className="inline-flex items-center gap-1 text-slate-600">
                <span className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 focus-within:border-indigo-500">
                  <BufferedNumberInput
                    value={playerCurPct}
                    min={1}
                    max={100}
                    fallback={100}
                    onCommit={commitPlayerHpPercent}
                    ariaLabel={aria("HP percent")}
                    className="w-10 sm:w-9 bg-transparent text-right font-mono text-base sm:text-xs font-medium text-slate-900 tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="font-mono text-xs sm:text-[11px] text-slate-500">%</span>
                </span>
              </label>
              <button
                type="button"
                disabled={isPlayerFullHp}
                onClick={() => set({ curHp: undefined, curHpPercent: 100 })}
                title="Restore to full HP"
                className="rounded-md border border-slate-300 bg-white px-1.5 py-1 sm:py-0.5 text-[11px] font-semibold text-slate-600 transition hover:border-indigo-400 hover:text-indigo-700 disabled:cursor-default disabled:opacity-45 cursor-pointer"
              >
                Full
              </button>
            </div>
          )}
        </div>
      </div>

      {actualStats && (
        <div aria-label={aria("calculated stats")} className="grid grid-cols-6 gap-1 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2 py-1.5 text-center">
          {STAT_KEYS.map((stat) => {
            const mult = isGen12Stats ? 1 : getNatureMultiplier(natureEntry, stat);
            return <div key={stat} className="min-w-0"><span className="block text-[10px] font-medium text-slate-500">{STAT_SHORT_LABELS[stat]}</span><span className={`block font-mono text-xs tabular-nums ${mult > 1 ? "text-emerald-700 font-bold" : mult < 1 ? "text-sky-700 font-bold" : "text-slate-800 font-semibold"}`}>{actualStats[stat]}</span></div>;
          })}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="block text-xs"><span className="mb-0.5 block font-medium text-slate-600">Ability</span><FilterableCombobox ariaLabel={aria("ability")} value={state.ability ?? ""} options={abilityComboOptions} onChange={(v) => set({ ability: v || null, abilityOn: undefined })} placeholder="(None)" emptyLabel="(None)" allowClear tooltip={selectedAbility ? { heading: selectedAbility.name, text: selectedAbility.short_effect } : undefined} /></div>
        <label className="block text-xs"><span className="mb-0.5 block font-medium text-slate-600">Nature</span><select aria-label={aria("nature")} value={state.nature ?? "hardy"} onChange={(e) => set({ nature: e.target.value || null })} className={`w-full ${SELECT_CLS}`}>{natureOptions}</select></label>
        <div className="block text-xs"><span className="mb-0.5 block font-medium text-slate-600">Held Item</span><FilterableCombobox ariaLabel={aria("held item")} value={state.heldItem ?? ""} options={itemComboOptions} onChange={(v) => set({ heldItem: v || null, useZ: undefined })} placeholder="(None)" emptyLabel="(None)" allowClear tooltip={selectedItem ? { heading: selectedItem.name, text: selectedItem.short_effect } : undefined} /></div>
      </div>
      {(showAbilityOn || showUseZ) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {showAbilityOn && (
            <button
              type="button"
              aria-pressed={isAbilityActive}
              onClick={() => set({ abilityOn: !isAbilityActive })}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] transition ${isAbilityActive ? THEME[side].chipActive : THEME[side].chipIdle}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${isAbilityActive ? "bg-current" : "bg-slate-400"}`} aria-hidden="true" />
              Ability Active
            </button>
          )}
          {showUseZ && (
            <button
              type="button"
              aria-pressed={Boolean(state.useZ)}
              onClick={() => set({ useZ: !state.useZ })}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] transition ${state.useZ ? THEME[side].chipActive : THEME[side].chipIdle}`}
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              Z-Move
            </button>
          )}
        </div>
      )}

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">Stat Stages</span>
          {BOOST_FIELDS.some(([k]) => state.boosts[k] !== 0) && <button type="button" onClick={() => set({ boosts: { ...ZERO_BOOSTS } })} className="cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-800">Reset stages</button>}
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {BOOST_FIELDS.map(([key, label]) => {
            const val = state.boosts[key];
            const tone = val > 0 ? "border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold" : val < 0 ? "border-rose-300 bg-rose-50 text-rose-800 font-semibold" : "border-slate-300 bg-white text-slate-700";
            return (
              <label key={key} className="block text-center">
                <span className="mb-0.5 block text-[10px] font-medium text-slate-500">{label}</span>
                <select aria-label={aria(`${label} boost`)} value={val} onChange={(e) => set({ boosts: { ...state.boosts, [key]: clampInt(Number.parseInt(e.target.value, 10), -6, 6) } })} className={`w-full rounded-md border px-1 py-1.5 sm:py-1 text-center text-base sm:text-xs focus:border-indigo-500 focus:outline-none ${tone}`}>
                  {BOOST_VALUES.map((n) => <option key={n} value={n}>{n > 0 ? `+${n}` : `${n}`}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Moves</span>
          {state.moves.some(Boolean) && <button type="button" onClick={() => set({ moves: ["", "", "", ""] })} className="cursor-pointer text-[11px] font-medium text-slate-500 hover:text-rose-600">Clear moves</button>}
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => {
            const slug = state.moves[idx] ?? "";
            const entry = slug ? bundle.moves[slug] : undefined;
            return (
              <div key={idx} className="flex items-center gap-1">
                <FilterableCombobox ariaLabel={aria(`move ${idx + 1}`)} value={slug} options={moveComboOptions} onChange={(ns) => set({ moves: [0, 1, 2, 3].map((i) => (i === idx ? ns : (state.moves[i] ?? ""))) })} placeholder={`— Move ${idx + 1} —`} emptyLabel={`— Move ${idx + 1} —`} allowClear className="min-w-0 flex-1" />
                {onOpenTab && entry && <button type="button" title={`Open ${entry.name} tab`} onClick={() => onOpenTab("move", slug, entry.name)} className="shrink-0 cursor-pointer rounded-md border border-slate-200 p-1 text-slate-400 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600"><ExternalLink className="h-3 w-3" /></button>}
              </div>
            );
          })}
        </div>
      </div>

      <details className="group rounded-lg border border-slate-200 bg-slate-50/70">
        <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-medium text-slate-700 select-none hover:text-slate-900">
          <span className="inline-flex items-center gap-1.5"><ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" />EVs &amp; IVs</span>
          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${evOverflow ? "border-amber-300 bg-amber-100 text-amber-800" : "border-transparent text-slate-500"}`}>{evOverflow && <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />}{totalEvs} / 510 EVs</span>
        </summary>
        <div className="space-y-1.5 border-t border-slate-200 px-2 py-1.5">
          {evOverflow && <div className="flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900"><AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" /><span>Total EVs ({totalEvs}) exceed the 510 EV limit.</span></div>}
          <StatSpreadEditor
            ivs={state.ivs}
            evs={state.evs}
            ariaPrefix={side}
            onChangeIv={(st, v) => set({ ivs: { ...state.ivs, [st]: v } })}
            onChangeEv={(st, v) => set({ evs: { ...state.evs, [st]: v } })}
            onPresetIvs={(ivs) => set({ ivs })}
            onResetEvs={() => set({ evs: { ...ZERO_SPREAD } })}
          />
        </div>
      </details>
    </section>
  );
});

export const DamageCalcWorkspace = memo(function DamageCalcWorkspace({
  bundle, dexIndex, run, isActive = true, levelCap = null, initialTrainerId, initialPartyIndex,
  playerRequest = null, onConsumePlayerRequest, onOpenTab,
  trainerQueue = null, onActivateTrainerQueue, onClearTrainerQueue, onToggleTrainerBeaten, onPinCalcNote,
}: DamageCalcWorkspaceProps): ReactElement {
  const isLab = useIsLab();
  const catalog = useMemo(() => buildCatalog(bundle), [bundle]);
  const aliveCaught = useMemo(
    () => (isActive ? getAliveCaughtEncounters(bundle, run) : EMPTY_ALIVE_CAUGHT),
    [isActive, bundle, run],
  );
  const partyCaught = useMemo(() => aliveCaught.filter((e) => e.status === "party"), [aliveCaught]);
  const boxCaught = useMemo(() => aliveCaught.filter((e) => e.status !== "party"), [aliveCaught]);
  /* eslint-disable react-hooks/exhaustive-deps */
  const initialPersisted = useMemo(() => pruneStalePersistedDrafts(loadCalcDrafts(run.id), run), []);
  const initialPlayer = useMemo(() => resolveInitialCalcPlayer(bundle, run, initialPersisted, levelCap ?? 50), []);
  const initialOpp = useMemo(() => resolveTrainer(bundle, dexIndex, run, initialTrainerId, initialPartyIndex), []);
  /* eslint-enable react-hooks/exhaustive-deps */

  const resolveTeamTab = (locId: string | null): TeamPickerTab => {
    if (!locId) return "custom";
    if (run.encounters[locId]) return "roster";
    return aliveCaught.length > 0 ? "roster" : "custom";
  };

  const [calcDrafts, setCalcDrafts] = useState<Record<string, CalcPokemonState>>(initialPersisted.drafts);
  const [customPlayerState, setCustomPlayerState] = useState<CalcPokemonState | null>(initialPersisted.customPlayerState ?? null);
  const [playerState, setPlayerState] = useState(initialPlayer.state);
  const [selectedLocId, setSelectedLocId] = useState<string | null>(initialPlayer.locationId);
  const [teamTab, setTeamTab] = useState<TeamPickerTab>(() => resolveTeamTab(initialPlayer.locationId));
  const [rosterSearch, setRosterSearch] = useState("");
  const [recentCustomSlugs, setRecentCustomSlugs] = useState<string[]>(() =>
    initialPlayer.locationId === null && initialPlayer.state.pokemonSlug ? [initialPlayer.state.pokemonSlug] : [],
  );
  const [selectedTrainerId, setSelectedTrainerId] = useState<string | null>(initialOpp.trainerId);
  const [selectedPartyIdx, setSelectedPartyIdx] = useState(initialOpp.partyIndex);
  const [opponentState, setOpponentState] = useState(initialOpp.state);
  const splitRailRef = useRef<HTMLDivElement>(null);
  const queuePopoverRef = useRef<HTMLDivElement>(null);
  const [queuePopoverOpen, setQueuePopoverOpen] = useState(false);
  const closeQueuePopover = useCallback(() => setQueuePopoverOpen(false), []);
  const pendingDraftSaveRef = useRef<{ runId: string; payload: Parameters<typeof saveCalcDrafts>[1] } | null>(null);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPendingDraftSave = useCallback(() => {
    if (draftSaveTimerRef.current !== null) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    const pending = pendingDraftSaveRef.current;
    if (!pending) return;
    pendingDraftSaveRef.current = null;
    saveCalcDrafts(pending.runId, pending.payload);
  }, []);

  const cancelPendingDraftSave = useCallback(() => {
    if (draftSaveTimerRef.current !== null) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    pendingDraftSaveRef.current = null;
  }, []);

  const scheduleDraftSave = useCallback((runId: string, payload: Parameters<typeof saveCalcDrafts>[1]) => {
    pendingDraftSaveRef.current = { runId, payload };
    if (draftSaveTimerRef.current !== null) clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = setTimeout(flushPendingDraftSave, 150);
  }, [flushPendingDraftSave]);

  useEffect(() => {
    if (typeof window === "undefined") return flushPendingDraftSave;
    window.addEventListener("pagehide", flushPendingDraftSave);
    return () => {
      window.removeEventListener("pagehide", flushPendingDraftSave);
      flushPendingDraftSave();
    };
  }, [flushPendingDraftSave]);
  const autoWeatherRef = useRef<CalcWeather | null>(
    getExtremeWeatherForAbility(initialOpp.state.ability) ?? getExtremeWeatherForAbility(initialPlayer.state.ability),
  );
  const prevExtremeRef = useRef<{ player: CalcWeather | null; opponent: CalcWeather | null }>({
    player: getExtremeWeatherForAbility(initialPlayer.state.ability),
    opponent: getExtremeWeatherForAbility(initialOpp.state.ability),
  });
  const [fieldState, setFieldState] = useState<CalcFieldState>(() => {
    const t = initialOpp.trainerId ? bundle.trainers[initialOpp.trainerId] : undefined;
    const weather = getExtremeWeatherForAbility(initialOpp.state.ability) ?? getExtremeWeatherForAbility(initialPlayer.state.ability) ?? "";
    return { ...DEFAULT_FIELD_STATE, gameType: t ? gameTypeOf(t) : "Singles", weather, playerCrits: [...NO_CRITS], opponentCrits: [...NO_CRITS], playerSide: { ...DEFAULT_SIDE_FIELD }, opponentSide: { ...DEFAULT_SIDE_FIELD } };
  });
  const [fieldTab, setFieldTab] = useState<FieldTab>("screens");
  const [selectedMoveKey, setSelectedMoveKey] = useState<{ side: Side; index: number } | null>(null);
  const [mobileSide, setMobileSide] = useState<Side>("player");
  const [mobileFieldOpen, setMobileFieldOpen] = useState(false);

  const patchField = (p: Partial<CalcFieldState>) => {
    if ("weather" in p) autoWeatherRef.current = null;
    setFieldState((prev) => ({ ...prev, ...p }));
  };
  const toggleSideFlag = (side: SideKey, key: SideBoolKey) => setFieldState((p) => ({ ...p, [side]: { ...p[side], [key]: !p[side][key] } }));
  const setSideSpikes = (side: SideKey, spikes: 0 | 1 | 2 | 3) => setFieldState((p) => ({ ...p, [side]: { ...p[side], spikes } }));
  const toggleMoveCrit = (side: Side, idx: number) => setFieldState((p) => {
    const key = side === "player" ? "playerCrits" : "opponentCrits";
    const next = [...p[key]] as [boolean, boolean, boolean, boolean];
    if (idx >= 0 && idx < 4) next[idx] = !next[idx];
    return { ...p, isCrit: false, [key]: next };
  });
  const resetField = () => {
    autoWeatherRef.current = null;
    setFieldState((p) => ({ ...DEFAULT_FIELD_STATE, gameType: p.gameType, playerCrits: [...NO_CRITS], opponentCrits: [...NO_CRITS], playerSide: { ...DEFAULT_SIDE_FIELD }, opponentSide: { ...DEFAULT_SIDE_FIELD } }));
  };

  useEffect(() => {
    const playerExtreme = getExtremeWeatherForAbility(playerState.ability);
    const opponentExtreme = getExtremeWeatherForAbility(opponentState.ability);
    const prev = prevExtremeRef.current;
    prevExtremeRef.current = { player: playerExtreme, opponent: opponentExtreme };

    const playerActivated = playerExtreme !== null && playerExtreme !== prev.player;
    const opponentActivated = opponentExtreme !== null && opponentExtreme !== prev.opponent;
    const activatedWeather = opponentActivated ? opponentExtreme : playerActivated ? playerExtreme : null;

    if (activatedWeather !== null) {
      autoWeatherRef.current = activatedWeather;
      setFieldState((cur) => (cur.weather === activatedWeather ? cur : { ...cur, weather: activatedWeather }));
      return;
    }

    const activeExtreme = opponentExtreme ?? playerExtreme;
    if (autoWeatherRef.current !== null && activeExtreme !== autoWeatherRef.current) {
      const prevAuto = autoWeatherRef.current;
      const nextWeather: CalcWeather = activeExtreme ?? "";
      autoWeatherRef.current = activeExtreme;
      setFieldState((cur) => (cur.weather === prevAuto ? { ...cur, weather: nextWeather } : cur));
    }
  }, [playerState.ability, opponentState.ability]);

  const loadedRunKeyRef = useRef(`${bundle.meta.id}:${run.id}`);
  const prevRunRef = useRef(run);
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    const nextKey = `${bundle.meta.id}:${run.id}`;
    if (loadedRunKeyRef.current === nextKey) return;
    flushPendingDraftSave();
    loadedRunKeyRef.current = nextKey;
    prevRunRef.current = run;
    const persisted = pruneStalePersistedDrafts(loadCalcDrafts(run.id), run);
    const resolved = resolveInitialCalcPlayer(bundle, run, persisted, levelCap ?? 50);
    setCalcDrafts(persisted.drafts);
    setCustomPlayerState(persisted.customPlayerState ?? null);
    setSelectedLocId(resolved.locationId);
    setPlayerState(resolved.state);
    setTeamTab(resolveTeamTab(resolved.locationId));
    setRosterSearch("");
  }, [bundle.meta.id, run.id]);

  // Keep active calc state and drafts in sync when the run updates (e.g. save auto-sync or tracker edits).
  useEffect(() => {
    const currentKey = `${bundle.meta.id}:${run.id}`;
    if (loadedRunKeyRef.current !== currentKey || prevRunRef.current === run) return;
    const prevRun = prevRunRef.current;
    prevRunRef.current = run;
    const reconciled = reconcileCalcStateWithRun({
      bundle,
      prevRun,
      nextRun: run,
      calcDrafts,
      selectedLocId,
      playerState,
      customPlayerState,
      defaultLevel: levelCap ?? 50,
    });
    if (!reconciled.changed) return;
    if (reconciled.draftsChanged) setCalcDrafts(reconciled.drafts);
    if (reconciled.selectedLocId !== selectedLocId) setSelectedLocId(reconciled.selectedLocId);
    if (reconciled.playerState !== playerState) setPlayerState(reconciled.playerState);
    if (reconciled.resetPlayerCrits) patchField({ playerCrits: [...NO_CRITS] });
    if (reconciled.draftsChanged || reconciled.selectedLocId !== selectedLocId) {
      scheduleDraftSave(run.id, {
        drafts: reconciled.drafts,
        selectedLocId: reconciled.selectedLocId,
        customPlayerState,
        saveHash: run.lastSave?.hash ?? null,
      });
    }
  }, [bundle, run, levelCap]);

  useEffect(() => {
    const next = resolveTrainer(bundle, dexIndex, run, initialTrainerId, initialPartyIndex);
    setSelectedTrainerId(next.trainerId); setSelectedPartyIdx(next.partyIndex); setOpponentState(next.state); setSelectedMoveKey(null);
    const t = next.trainerId ? bundle.trainers[next.trainerId] : undefined;
    if (t) patchField({ gameType: gameTypeOf(t) });
  }, [bundle.meta.id, run.id, initialTrainerId, initialPartyIndex]);

  const lastHandledPlayerNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!playerRequest || lastHandledPlayerNonceRef.current === playerRequest.nonce) return;
    lastHandledPlayerNonceRef.current = playerRequest.nonce;
    const { locationId } = playerRequest;
    const rec = run.encounters[locationId];
    const isAlive: boolean = isAliveCaughtEncounter(bundle, rec);
    if (rec && isAlive) {
      const draft = calcDrafts[locationId];
      const nextState = draft && bundle.pokemon[draft.pokemonSlug] ? draft : buildCalcStateFromEncounter(bundle, rec);
      setSelectedLocId(locationId);
      setPlayerState(nextState);
      setTeamTab("roster");
      setRosterSearch("");
      setSelectedMoveKey(null);
      setMobileSide("player");
      patchField({ playerCrits: [...NO_CRITS] });
      scheduleDraftSave(run.id, { drafts: calcDrafts, selectedLocId: locationId, customPlayerState, saveHash: run.lastSave?.hash ?? null });
    } else if (rec && rec.outcome === "caught" && rec.pokemonSlug && bundle.pokemon[rec.pokemonSlug]) {
      const nextState = buildCalcStateFromEncounter(bundle, rec);
      setSelectedLocId(null);
      setPlayerState(nextState);
      setCustomPlayerState(nextState);
      setTeamTab("custom");
      setSelectedMoveKey(null);
      setMobileSide("player");
      patchField({ playerCrits: [...NO_CRITS] });
      scheduleDraftSave(run.id, { drafts: calcDrafts, selectedLocId: null, customPlayerState: nextState, saveHash: run.lastSave?.hash ?? null });
    }
    onConsumePlayerRequest?.();
  }, [playerRequest]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const handlePlayerStateChange = (next: CalcPokemonState) => {
    setPlayerState(next);
    const saveHash = run.lastSave?.hash ?? null;
    if (selectedLocId) {
      const nextDrafts = { ...calcDrafts, [selectedLocId]: next };
      setCalcDrafts(nextDrafts);
      scheduleDraftSave(run.id, { drafts: nextDrafts, selectedLocId, customPlayerState, saveHash });
    } else {
      setCustomPlayerState(next);
      scheduleDraftSave(run.id, { drafts: calcDrafts, selectedLocId: null, customPlayerState: next, saveHash });
    }
  };

  const handleSelectCaughtPokemon = (locationId: string) => {
    const rec = run.encounters[locationId];
    if (!isAliveCaughtEncounter(bundle, rec)) return;
    const draft = calcDrafts[locationId];
    const nextState = draft && bundle.pokemon[draft.pokemonSlug] ? draft : buildCalcStateFromEncounter(bundle, rec);
    setSelectedLocId(locationId);
    setPlayerState(nextState);
    patchField({ playerCrits: [...NO_CRITS] });
    scheduleDraftSave(run.id, { drafts: calcDrafts, selectedLocId: locationId, customPlayerState, saveHash: run.lastSave?.hash ?? null });
  };

  const handleSelectCustomSpecies = (slug: string) => {
    if (!slug) return;
    const nextState = buildCalcStateFromPokemon(bundle, slug, levelCap ?? playerState.level);
    setSelectedLocId(null);
    setPlayerState(nextState);
    setCustomPlayerState(nextState);
    setRecentCustomSlugs((prev) => [slug, ...prev.filter((s) => s !== slug)].slice(0, 6));
    patchField({ playerCrits: [...NO_CRITS] });
    scheduleDraftSave(run.id, { drafts: calcDrafts, selectedLocId: null, customPlayerState: nextState, saveHash: run.lastSave?.hash ?? null });
  };

  const handleResyncWithSave = () => {
    cancelPendingDraftSave();
    clearCalcDrafts(run.id);
    setCalcDrafts({});
    setCustomPlayerState(null);
    const rec = selectedLocId ? run.encounters[selectedLocId] : undefined;
    if (selectedLocId && isAliveCaughtEncounter(bundle, rec)) {
      setPlayerState(buildCalcStateFromEncounter(bundle, rec));
    } else {
      const next = getDefaultCalcPlayer(bundle, run, levelCap ?? 50);
      setSelectedLocId(next.locationId);
      setPlayerState(next.state);
    }
    patchField({ playerCrits: [...NO_CRITS] });
  };

  const activeTrainer = selectedTrainerId ? bundle.trainers[selectedTrainerId] : undefined;
  const locationName = (t: TrainerEntry) => (t.location_id ? bundle.locations[t.location_id]?.name : undefined);
  const effectiveQueue = useMemo<CalcTrainerQueue | null>(() => {
    if (trainerQueue && trainerQueue.trainerIds.some((id) => Boolean(bundle.trainers[id]))) {
      return trainerQueue;
    }
    if (!selectedTrainerId || !activeTrainer) return null;
    const derived = getTrainerRouteQueue(bundle, dexIndex, run, selectedTrainerId);
    if (derived && derived.trainerIds.length > 0) return derived;
    return {
      title: locationName(activeTrainer) ?? formatTrainerDisplayName(activeTrainer),
      trainerIds: [selectedTrainerId],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trainerQueue, bundle, dexIndex, run, selectedTrainerId, activeTrainer]);
  const validQueueIds = useMemo(() => (effectiveQueue?.trainerIds ?? []).filter((id) => Boolean(bundle.trainers[id])), [effectiveQueue, bundle.trainers]);
  const activeQueueIndex = selectedTrainerId ? validQueueIds.indexOf(selectedTrainerId) : -1;
  const isBeaten = (id: string) => Boolean(run.beatenTrainers[id]?.beaten);
  const matchup = useMemo(
    () => (isActive ? calculateMatchup(bundle, playerState, opponentState, fieldState) : EMPTY_MATCHUP),
    [isActive, bundle, playerState, opponentState, fieldState],
  );

  useEffect(() => {
    if (!isActive || !selectedTrainerId || validQueueIds.length <= 1) return;
    const rail = splitRailRef.current;
    const activeEl = rail?.querySelector<HTMLElement>("[aria-current='true']");
    if (!rail || !activeEl) return;
    const railRect = rail.getBoundingClientRect();
    const elRect = activeEl.getBoundingClientRect();
    if (railRect.width === 0) return;
    const pad = 4;
    if (elRect.left >= railRect.left + pad && elRect.right <= railRect.right - pad) return;
    rail.scrollLeft = Math.max(
      0,
      rail.scrollLeft + (elRect.left - railRect.left) - (railRect.width - elRect.width) / 2,
    );
  }, [isActive, selectedTrainerId, validQueueIds.length]);

  usePopoverDismiss(queuePopoverOpen, queuePopoverRef, closeQueuePopover);

  const activeMoveSelection = useMemo<{ side: Side; index: number; result: MoveCalcResult } | null>(() => {
    const picked = selectedMoveKey && matchup[selectedMoveKey.side === "player" ? "playerMoves" : "opponentMoves"][selectedMoveKey.index];
    if (selectedMoveKey && picked) return { ...selectedMoveKey, result: picked };
    if (matchup.playerMoves.length > 0) {
      let best = 0;
      matchup.playerMoves.forEach((m, i) => { if (m.maxPercent > matchup.playerMoves[best].maxPercent) best = i; });
      return { side: "player", index: best, result: matchup.playerMoves[best] };
    }
    return matchup.opponentMoves.length > 0 ? { side: "opponent", index: 0, result: matchup.opponentMoves[0] } : null;
  }, [selectedMoveKey, matchup]);

  const { pokemonComboOptions } = catalog;
  const trainerComboOptions = useMemo<ReadonlyArray<ComboboxOption>>(() => {
    if (!isActive) return EMPTY_COMBO_OPTIONS;
    const visibleBossIdSet = new Set(
      filterTrainersForStarter(
        bundle,
        dexIndex,
        run,
        dexIndex.bosses.map((b) => b.id),
      ),
    );
    const bosses = dexIndex.bosses.filter(
      ({ id }) => id === selectedTrainerId || visibleBossIdSet.has(id),
    );

    const resolveBossLocationTitle = (id: string, trainer: TrainerEntry): string | undefined => {
      const locId = trainer.location_id ?? dexIndex.locationByTrainerId[id];
      const loc = locId ? bundle.locations[locId] : undefined;
      if (!loc) return undefined;
      const section = loc.trainer_sections?.find((s) => s.trainer_ids.includes(id));
      return section ? formatTrainerSectionTitle(loc.name, section.name) : loc.name;
    };

    const opts: ComboboxOption[] = bosses.map(({ id, trainer }) => {
      const display = formatTrainerDisplayName(trainer);
      const loc = resolveBossLocationTitle(id, trainer);
      const capLabel = trainer.level_cap !== null ? ` (Cap ${trainer.level_cap})` : "";
      const label = `${display}${capLabel}`;
      const searchText = `${display} ${trainer.name} ${trainer.trainer_class} ${loc ?? ""} ${trainer.level_cap !== null ? `cap ${trainer.level_cap}` : ""} ${id}`;
      return {
        value: id,
        label,
        meta: loc,
        group: "Bosses (Gyms & E4)",
        isBeaten: Boolean(run.beatenTrainers[id]?.beaten),
        searchText,
        normLabel: normFilter(label),
        normSearch: normFilter(searchText),
      };
    });

    const locationGroups = getOrderedTrainerLocationGroups(bundle, dexIndex, run, { selectedTrainerId });
    for (const group of locationGroups) {
      for (const id of group.trainerIds) {
        const trainer = bundle.trainers[id];
        if (!trainer) continue;
        const display = formatTrainerDisplayName(trainer);
        const capLabel = trainer.level_cap !== null ? ` (Cap ${trainer.level_cap})` : "";
        const label = `${display}${capLabel}`;
        const maxLevel = trainer.party.length > 0 ? Math.max(...trainer.party.map((m) => m.level)) : null;
        const meta = trainer.level_cap !== null ? `Cap ${trainer.level_cap}` : maxLevel ? `Lv. ${maxLevel}` : undefined;
        const searchText = `${display} ${trainer.name} ${trainer.trainer_class} ${group.title} ${group.locationName} ${trainer.level_cap !== null ? `cap ${trainer.level_cap}` : ""} ${id}`;
        opts.push({
          value: id,
          label,
          meta,
          group: group.title,
          isBeaten: Boolean(run.beatenTrainers[id]?.beaten),
          searchText,
          normLabel: normFilter(label),
          normSearch: normFilter(searchText),
        });
      }
    }
    return opts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, bundle, dexIndex, run.encounters, run.beatenTrainers, run.playerGender, selectedTrainerId]);

  const mismatchedLocIds = useMemo(
    () => (isActive ? getMismatchedCalcLocationIds(bundle, run, calcDrafts, { locationId: selectedLocId, state: playerState }) : EMPTY_STRING_SET),
    [isActive, bundle, run, calcDrafts, selectedLocId, playerState],
  );
  const hasCalcMismatch = mismatchedLocIds.size > 0;
  const hasLoadedSave = Boolean(run.lastSave);

  const handleSelectTrainer = (trainerId: string, opts?: { syncQueue?: boolean }) => {
    const t = bundle.trainers[trainerId];
    setSelectedTrainerId(trainerId); setSelectedPartyIdx(0); setSelectedMoveKey(null);
    setOpponentState(t?.party.length ? buildCalcStateFromTrainerPokemon(bundle, t.party[0]) : buildCalcStateFromPokemon(bundle, getDefaultPokemonSlug(bundle), 50));
    patchField({ ...(t ? { gameType: gameTypeOf(t) } : {}), opponentCrits: [...NO_CRITS] });
    if (opts?.syncQueue) {
      const q = getTrainerRouteQueue(bundle, dexIndex, run, trainerId);
      if (q && onActivateTrainerQueue) onActivateTrainerQueue(q);
      else if (!q && onClearTrainerQueue) onClearTrainerQueue();
    }
  };
  const handleStepQueue = (delta: -1 | 1) => {
    if (validQueueIds.length <= 1) return;
    const nextIdx = (activeQueueIndex >= 0 ? activeQueueIndex : delta > 0 ? -1 : 0) + delta;
    if (nextIdx >= 0 && nextIdx < validQueueIds.length) handleSelectTrainer(validQueueIds[nextIdx]);
  };

  const speedBadge = matchup.fasterSide === "player"
    ? { classes: THEME.player.badge, text: `${playerState.label} (Spe ${matchup.playerSpeed}) outspeeds ${opponentState.label} (Spe ${matchup.opponentSpeed})` }
    : matchup.fasterSide === "opponent"
      ? { classes: THEME.opponent.badge, text: `${opponentState.label} (Spe ${matchup.opponentSpeed}) outspeeds ${playerState.label} (Spe ${matchup.playerSpeed})` }
      : { classes: "border-slate-200 bg-slate-100 text-slate-700", text: `Speed tie: ${playerState.label} & ${opponentState.label} (Spe ${matchup.playerSpeed})` };
  const activeCritCount = fieldState.playerCrits.filter(Boolean).length + fieldState.opponentCrits.filter(Boolean).length;
  const activeFieldModifierCount = Number(fieldState.weather !== "") + Number(fieldState.terrain !== "None") + Number(fieldState.isGravity) + countSideMods(fieldState.playerSide) + countSideMods(fieldState.opponentSide);
  const sides = [{ side: "player" as const, state: playerState }, { side: "opponent" as const, state: opponentState }];
  const fieldPanel = (
    <CalcFieldPanel
      fieldState={fieldState} fieldTab={fieldTab} onChangeTab={setFieldTab} playerLabel={playerState.label} opponentLabel={opponentState.label}
      playerSpeed={matchup.playerSpeed} opponentSpeed={matchup.opponentSpeed} fasterSide={matchup.fasterSide}
      hasActiveModifiers={activeFieldModifierCount > 0 || activeCritCount > 0 || fieldState.isCrit}
      onPatchField={patchField} onToggleSideFlag={toggleSideFlag} onSetSpikes={setSideSpikes} onResetField={resetField}
      isLab={isLab}
    />
  );

  const hasRosterFilter = normFilter(rosterSearch).length > 0;
  const filterRoster = useCallback(
    (list: typeof aliveCaught) => {
      const q = normFilter(rosterSearch);
      if (!q) return list;
      const tokens = q.split(/\s+/).filter(Boolean);
      return list.filter((rec) => {
        const draft = calcDrafts[rec.locationId];
        const slug = draft?.pokemonSlug && bundle.pokemon[draft.pokemonSlug] ? draft.pokemonSlug : rec.pokemonSlug;
        const sp = slug ? bundle.pokemon[slug] : undefined;
        if (!sp) return false;
        const hay = normFilter(`${rec.nickname} ${sp.display_name} ${sp.name} ${slug} ${sp.types.join(" ")}`);
        return tokens.every((t) => hay.includes(t));
      });
    },
    [rosterSearch, calcDrafts, bundle.pokemon],
  );
  const filteredPartyCaught = useMemo(
    () => (isActive ? filterRoster(partyCaught) : EMPTY_ALIVE_CAUGHT),
    [isActive, filterRoster, partyCaught],
  );
  const filteredBoxCaught = useMemo(
    () => (isActive ? filterRoster(boxCaught) : EMPTY_ALIVE_CAUGHT),
    [isActive, filterRoster, boxCaught],
  );

  const selectedOriginTab: TeamPickerTab = selectedLocId === null ? "custom" : "roster";

  const renderTeamSlotCard = (rec: (typeof aliveCaught)[number]) => {
    const draft = calcDrafts[rec.locationId];
    const slug = draft?.pokemonSlug && bundle.pokemon[draft.pokemonSlug] ? draft.pokemonSlug : rec.pokemonSlug;
    const sp = slug ? bundle.pokemon[slug] : undefined;
    if (!sp) return null;
    const isSelected = selectedLocId === rec.locationId;
    const isModified = mismatchedLocIds.has(rec.locationId);
    const nick = rec.nickname.trim();
    const displayName = nick || sp.display_name;
    const subtitle = nick ? sp.display_name : sp.types.map((t) => titleCaseSlug(t, "-")).join(" / ");
    const lv = draft?.level ?? rec.level ?? 50;
    return (
      <button
        key={rec.locationId}
        type="button"
        onClick={() => handleSelectCaughtPokemon(rec.locationId)}
        title={`${displayName}${nick ? ` (${sp.display_name})` : ""} · Lv.${lv}${isModified ? " · Modified in calc" : ""}`}
        className={`relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-md border px-2 py-1.5 text-left transition ${
          isLab
            ? (isSelected
              ? "border-[#4f46e5] bg-[var(--ce-calc-player-soft,#eef2ff)] ring-1 ring-[var(--ce-calc-player-border,#c7d2fe)] dark:border-[#818cf8]"
              : "border-ce-border bg-ce-surface hover:bg-ce-well")
            : (isSelected
              ? `${THEME.player.chipActive} ring-1 ring-[var(--ce-calc-player-border,#c7d2fe)]`
              : THEME.player.chipIdle)
        }`}
      >
        {isModified && (
          <span
            className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-amber-500"
            title="Modified in calc"
            aria-label="Modified in calc"
          />
        )}
        <div className="flex min-w-0 items-center gap-1.5">
          <PokemonBoxIcon pokemon={sp} className="h-5 w-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <span className={`block truncate pr-2 text-[11px] font-semibold leading-tight ${isLab ? "text-ce-text" : "text-slate-900"}`}>
              {displayName}
            </span>
            <div className={`mt-0.5 flex items-center justify-between gap-1 text-[10px] leading-tight ${isLab ? "text-ce-text-muted" : "text-slate-500"}`}>
              <span className="truncate">{subtitle}</span>
              <span className="shrink-0 font-mono tabular-nums">Lv.{lv}</span>
            </div>
          </div>
        </div>
        <div className="flex h-[3px] w-full overflow-hidden rounded-xs" aria-hidden="true">
          {sp.types.map((t) => (
            <span
              key={t}
              className="flex-1"
              style={{ backgroundColor: POKEMONDB_TYPE_COLORS[t.toLowerCase()] ?? POKEMONDB_TYPE_COLORS.unknown }}
            />
          ))}
        </div>
      </button>
    );
  };

  if (!isActive) return <></>;

  if (isLab) {
    const labSpeedChipCls =
      matchup.fasterSide === "player"
        ? LAB_CALC_STYLE.playerChip
        : matchup.fasterSide === "opponent"
          ? LAB_CALC_STYLE.opponentChip
          : "ce-well text-ce-text";
    const labSpeedFullText =
      matchup.fasterSide === "player"
        ? `${playerState.label} (${matchup.playerSpeed}) outspeeds ${opponentState.label} (${matchup.opponentSpeed})`
        : matchup.fasterSide === "opponent"
          ? `${opponentState.label} (${matchup.opponentSpeed}) outspeeds ${playerState.label} (${matchup.playerSpeed})`
          : `Speed tie: ${playerState.label} & ${opponentState.label} (Spe ${matchup.playerSpeed})`;

    return (
      <div className="space-y-3.5">
        <div role="tablist" aria-label="Calculator side" className="ce-sheet grid grid-cols-2 gap-1 p-1 lg:hidden">
          {sides.map(({ side, state }) => {
            const entry = bundle.pokemon[state.pokemonSlug];
            const active = mobileSide === side;
            return (
              <button
                key={side}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileSide(side)}
                className={`flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition ${
                  active
                    ? (side === "player" ? LAB_CALC_STYLE.playerBtnOn : LAB_CALC_STYLE.opponentBtnOn)
                    : "text-ce-text-muted hover:bg-ce-well"
                }`}
              >
                {entry && <PokemonBoxIcon pokemon={entry} className="h-5 w-6" />}
                <span className="truncate">{state.label}</span>
                <span className="shrink-0 font-mono text-[10px] opacity-80">Lv.{state.level}</span>
              </button>
            );
          })}
        </div>

        {/* Band 1: Symmetrical 50/50 Indigo/Rose Pickers & Multi-Trainer Queue Rail */}
        <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
          <section
            aria-label="Your team selector"
            className={`ce-sheet ${LAB_CALC_STYLE.playerSpine} flex-col gap-2.5 p-3 min-h-[296px] ${mobileSide === "player" ? "flex" : "hidden lg:flex"}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`text-[11px] font-bold tracking-wider uppercase ${LAB_CALC_STYLE.playerText}`}>Your Team</span>
                <button
                  type="button"
                  onClick={handleResyncWithSave}
                  title={
                    hasCalcMismatch
                      ? (hasLoadedSave
                        ? `Calc differs from loaded save (${mismatchedLocIds.size} Pokémon). Click to re-sync all Pokémon with your save.`
                        : `Calc differs from your run (${mismatchedLocIds.size} Pokémon). Click to re-sync all Pokémon with your run.`)
                      : (hasLoadedSave ? "Re-sync all calc Pokémon with your loaded save" : "Re-sync all calc Pokémon with your run")
                  }
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    hasCalcMismatch
                      ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                      : "border-ce-border bg-ce-surface text-ce-text-muted hover:bg-ce-well hover:text-ce-text"
                  }`}
                >
                  <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{hasLoadedSave ? "Re-sync save" : "Re-sync run"}</span>
                </button>
                {hasCalcMismatch && (
                  <span
                    role="status"
                    aria-label={hasLoadedSave ? "Calc does not match loaded save" : "Calc does not match your run"}
                    title={`${mismatchedLocIds.size} Pokémon in calc ${mismatchedLocIds.size === 1 ? "differs" : "differ"} from ${hasLoadedSave ? "loaded save" : "your run"}`}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                    {hasLoadedSave ? "Differs from save" : "Differs from run"}
                  </span>
                )}
              </div>

              <div role="tablist" aria-label="Team source" className="ce-well inline-flex rounded-md p-0.5">
                {([
                  { id: "roster" as const, label: `Team & Box (${aliveCaught.length})` },
                  { id: "custom" as const, label: "Custom" },
                ]).map(({ id, label }) => {
                  const active = teamTab === id;
                  const hasSelectedHere = selectedOriginTab === id && !active;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTeamTab(id)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold transition ${
                        active
                          ? "border border-ce-border bg-ce-surface text-ce-text"
                          : "border border-transparent text-ce-text-muted hover:text-ce-text"
                      }`}
                    >
                      <span>{label}</span>
                      {hasSelectedHere && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#4f46e5] dark:bg-[#818cf8]"
                          title="Active Pokémon is in this tab"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {teamTab === "roster" && (
              aliveCaught.length > 0 ? (
                <div className="space-y-2">
                  {(boxCaught.length > 0 || aliveCaught.length > 6) && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ce-text-muted" aria-hidden="true" />
                      <input
                        type="text"
                        value={rosterSearch}
                        onChange={(e) => setRosterSearch(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Escape" && rosterSearch) setRosterSearch(""); }}
                        placeholder="Filter team & box by nickname, species, or type..."
                        aria-label="Filter team and box Pokémon"
                        className="w-full rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface py-1.5 pr-6 pl-8 text-base sm:text-xs text-ce-text placeholder:text-ce-text-muted/75 focus:border-ce-accent focus:outline-none"
                      />
                      {rosterSearch && (
                        <button
                          type="button"
                          onClick={() => setRosterSearch("")}
                          aria-label="Clear team and box filter"
                          className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-ce-text-muted hover:text-ce-text"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                  {filteredPartyCaught.length > 0 || filteredBoxCaught.length > 0 ? (
                    <div
                      data-testid="calc-roster-scroll"
                      className="max-h-[214px] sm:max-h-[240px] overflow-y-auto py-0.5 pr-1 sm-visible-scrollbar space-y-2.5"
                    >
                      {filteredPartyCaught.length > 0 && (
                        <div role="group" aria-label="Party" className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold tracking-wider text-ce-text-muted uppercase">Party</span>
                            <span className="rounded bg-ce-well px-1.5 py-0.5 font-mono text-[10px] font-medium text-ce-text-muted tabular-nums">
                              {filteredPartyCaught.length}{hasRosterFilter ? ` / ${partyCaught.length}` : ""}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                            {filteredPartyCaught.map(renderTeamSlotCard)}
                          </div>
                        </div>
                      )}
                      {filteredBoxCaught.length > 0 && (
                        <div
                          role="group"
                          aria-label="Box"
                          className={`space-y-1.5 ${filteredPartyCaught.length > 0 ? "border-t border-ce-border pt-2" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold tracking-wider text-ce-text-muted uppercase">Box</span>
                            <span className="rounded bg-ce-well px-1.5 py-0.5 font-mono text-[10px] font-medium text-ce-text-muted tabular-nums">
                              {filteredBoxCaught.length}{hasRosterFilter ? ` / ${boxCaught.length}` : ""}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                            {filteredBoxCaught.map(renderTeamSlotCard)}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="ce-well px-3 py-2 text-xs text-ce-text-muted">
                      No Pokémon in your team or box match &ldquo;{rosterSearch}&rdquo;.
                    </p>
                  )}
                </div>
              ) : (
                <p className="ce-well px-3 py-2 text-xs text-ce-text-muted">
                  No caught Pokémon in this run yet — switch to Custom above.
                </p>
              )
            )}

            {teamTab === "custom" && (
              <div className="space-y-2 py-0.5">
                <FilterableCombobox
                  isLab
                  ariaLabel="Custom player Pokémon"
                  value={selectedLocId === null ? playerState.pokemonSlug : ""}
                  options={pokemonComboOptions}
                  placeholder="Choose any species to theorycraft..."
                  onChange={handleSelectCustomSpecies}
                />
                {recentCustomSlugs.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-medium text-ce-text-muted">Recent:</span>
                    {recentCustomSlugs.map((slug) => {
                      const sp = bundle.pokemon[slug];
                      if (!sp) return null;
                      const isActiveCustom = selectedLocId === null && playerState.pokemonSlug === slug;
                      return (
                        <button
                          key={slug}
                          type="button"
                          onClick={() => handleSelectCustomSpecies(slug)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition ${
                            isActiveCustom
                              ? `${LAB_CALC_STYLE.playerChip} font-semibold`
                              : "border-ce-border bg-ce-surface text-ce-text hover:bg-ce-well"
                          }`}
                        >
                          <PokemonBoxIcon pokemon={sp} className="h-4 w-5" />
                          <span>{sp.display_name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          <section
            aria-label="Opponent trainer selector"
            className={`ce-sheet ${LAB_CALC_STYLE.opponentSpine} flex-col gap-2.5 p-3 min-h-[296px] ${mobileSide === "opponent" ? "flex" : "hidden lg:flex"}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className={`text-[11px] font-bold tracking-wider uppercase ${LAB_CALC_STYLE.opponentText}`}>Opponent Trainer</span>
                {effectiveQueue && (
                  validQueueIds.length > 5 ? (
                    <div ref={queuePopoverRef} className="relative">
                      <button
                        type="button"
                        aria-haspopup="listbox"
                        aria-expanded={queuePopoverOpen}
                        onClick={() => setQueuePopoverOpen((o) => !o)}
                        title={`Jump to any trainer in ${effectiveQueue.title}`}
                        className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-95 ${LAB_CALC_STYLE.opponentChip}`}
                      >
                        <span className="inline-flex min-w-0 items-baseline gap-1.5">
                          <span className="max-w-[160px] truncate">{effectiveQueue.title}</span>
                          <span className="shrink-0 font-medium opacity-75 tabular-nums">
                            {Math.max(activeQueueIndex, 0) + 1}/{validQueueIds.length}
                          </span>
                        </span>
                        <ChevronDown className={`h-3 w-3 shrink-0 opacity-75 transition-transform ${queuePopoverOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                      </button>
                      {queuePopoverOpen && (
                        <div
                          role="listbox"
                          aria-label={`${effectiveQueue.title} trainer list`}
                          className="ce-floating absolute top-full left-0 z-40 mt-1 max-h-64 w-64 overflow-y-auto rounded-xl p-1 sm-visible-scrollbar"
                        >
                          {validQueueIds.map((id, idx) => {
                            const t = bundle.trainers[id];
                            const lbl = formatTrainerDisplayName(t);
                            const beaten = isBeaten(id);
                            const active = id === selectedTrainerId;
                            return (
                              <button
                                key={id}
                                type="button"
                                role="option"
                                aria-selected={active}
                                onClick={() => { handleSelectTrainer(id); setQueuePopoverOpen(false); }}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                                  active
                                    ? `${LAB_CALC_STYLE.opponentChip} font-semibold`
                                    : "text-ce-text hover:bg-ce-well"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="w-4 shrink-0 text-center font-mono text-[10px] text-ce-text-muted">
                                    {beaten ? <Check className="mx-auto h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" /> : `${idx + 1}.`}
                                  </span>
                                  <span className="truncate">{lbl}</span>
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-ce-text-muted tabular-nums">
                                  {t.level_cap !== null ? `Cap ${t.level_cap}` : `${t.party.length} mon`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className={`inline-flex max-w-full items-baseline gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${LAB_CALC_STYLE.opponentChip}`}>
                      <span className="max-w-[160px] truncate">{effectiveQueue.title}</span>
                      {validQueueIds.length > 1 && (
                        <span className="shrink-0 font-medium opacity-75 tabular-nums">
                          {Math.max(activeQueueIndex, 0) + 1}/{validQueueIds.length}
                        </span>
                      )}
                    </span>
                  )
                )}
              </div>
              {onOpenTab && selectedTrainerId && activeTrainer && (
                <button type="button" onClick={() => onOpenTab("trainer", selectedTrainerId, activeTrainer.name)} className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-semibold text-ce-accent-text hover:underline">
                  <span>Trainer card</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
              <FilterableCombobox
                isLab
                ariaLabel="Opponent trainer"
                value={selectedTrainerId ?? ""}
                options={trainerComboOptions}
                onChange={(id) => { if (id) handleSelectTrainer(id, { syncQueue: true }); }}
                placeholder="Search trainers or gyms..."
                leadingSearchIcon
                className="min-w-0 flex-1"
              />
              <div className="flex shrink-0 items-center gap-1.5">
                {validQueueIds.length > 1 && (
                  <div className="inline-flex items-center overflow-hidden rounded-md border border-ce-border bg-ce-surface">
                    {([
                      { delta: -1, ok: activeQueueIndex > 0, label: "Previous trainer", Icon: ChevronLeft, cls: "" },
                      { delta: 1, ok: activeQueueIndex >= 0 ? activeQueueIndex < validQueueIds.length - 1 : validQueueIds.length > 0, label: "Next trainer", Icon: ChevronRight, cls: "border-l border-ce-border" },
                    ] as const).map(({ delta, ok, label, Icon, cls }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => handleStepQueue(delta)}
                        disabled={!ok}
                        aria-label={label}
                        title={label}
                        className={`inline-flex cursor-pointer items-center justify-center px-1.5 py-1.5 text-ce-text transition hover:bg-ce-well disabled:cursor-not-allowed disabled:opacity-35 ${cls}`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
                {onToggleTrainerBeaten && selectedTrainerId && (
                  <BeatenToggleButton resetKey={selectedTrainerId} isBeaten={isBeaten(selectedTrainerId)} onToggle={(n) => onToggleTrainerBeaten(selectedTrainerId, n)} variant="calc" unbeatenLabel="Mark defeated" />
                )}
              </div>
            </div>

            {effectiveQueue && validQueueIds.length > 1 && (
              <div
                ref={splitRailRef}
                aria-label={`${effectiveQueue.title} trainers`}
                className="ce-well relative flex items-center gap-1 overflow-x-auto p-1 sm-visible-scrollbar"
              >
                {validQueueIds.map((id) => {
                  const t = bundle.trainers[id];
                  const fullLbl = formatTrainerDisplayName(t);
                  const chipLbl = formatQueueChipLabel(t, effectiveQueue.title);
                  const beaten = isBeaten(id);
                  const active = id === selectedTrainerId;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => handleSelectTrainer(id)}
                      title={`${fullLbl} (${t.party.length} Pokémon)`}
                      className={`inline-flex flex-auto shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] transition ${
                        active
                          ? "border-[#e11d48] bg-ce-surface font-semibold text-ce-text dark:border-[#fb7185]"
                          : "border-transparent text-ce-text-muted hover:bg-ce-surface/60 hover:text-ce-text"
                      }`}
                    >
                      {beaten && <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
                      <span className="max-w-[200px] truncate">{chipLbl}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeTrainer && activeTrainer.party.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {activeTrainer.party.map((mon, idx) => {
                  const sp = bundle.pokemon[mon.pokemon_id];
                  const displayName = sp?.display_name ?? fmtFallback(mon.pokemon_id);
                  const types = sp?.types ?? [];
                  const typeLabel = types.map((t) => titleCaseSlug(t, "-")).join(" / ");
                  const isSelected = selectedPartyIdx === idx;
                  return (
                    <button
                      key={`${mon.pokemon_id}-${idx}`}
                      type="button"
                      onClick={() => { setSelectedPartyIdx(idx); setSelectedMoveKey(null); setOpponentState(buildCalcStateFromTrainerPokemon(bundle, mon)); patchField({ opponentCrits: [...NO_CRITS] }); }}
                      title={`${displayName}${typeLabel ? ` (${typeLabel})` : ""} · Lv.${mon.level}`}
                      className={`relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-md border px-2 py-1.5 text-left transition ${
                        isSelected
                          ? "border-[#e11d48] bg-[var(--ce-calc-opponent-soft,#fff1f2)] ring-1 ring-[var(--ce-calc-opponent-border,#fecdd3)] dark:border-[#fb7185]"
                          : "border-ce-border bg-ce-surface hover:bg-ce-well"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {sp && <PokemonBoxIcon pokemon={sp} className="h-5 w-7 shrink-0" />}
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-[11px] font-semibold leading-tight text-ce-text">
                            {displayName}
                          </span>
                          <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] leading-tight text-ce-text-muted">
                            <span className="truncate">{typeLabel || "—"}</span>
                            <span className="shrink-0 font-mono tabular-nums">Lv.{mon.level}</span>
                          </div>
                        </div>
                      </div>
                      {types.length > 0 && (
                        <div className="flex h-[3px] w-full overflow-hidden rounded-xs" aria-hidden="true">
                          {types.map((t) => (
                            <span
                              key={t}
                              className="flex-1"
                              style={{ backgroundColor: POKEMONDB_TYPE_COLORS[t.toLowerCase()] ?? POKEMONDB_TYPE_COLORS.unknown }}
                            />
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Band 2: Unified Matchup Ledger (.ce-sheet with shared Speed Check header + inline bars + tonal Roll Ledger footer) */}
        <section aria-label="Matchup ledger" className="ce-sheet overflow-hidden">
          <div className="flex items-center justify-center border-b border-ce-border px-3.5 py-2">
            <div className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${labSpeedChipCls}`}>
              <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="sr-only">Speed Check: </span>
              <span className="hidden truncate sm:inline">{labSpeedFullText}</span>
              <span className="inline sm:hidden">
                Spe {matchup.playerSpeed}{" "}
                <span className="opacity-65" aria-hidden="true">
                  {matchup.fasterSide === "player" ? "▶" : matchup.fasterSide === "opponent" ? "◀" : "="}
                </span>{" "}
                {matchup.opponentSpeed}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-ce-border lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            {sides.map(({ side, state }) => {
              const moves = side === "player" ? matchup.playerMoves : matchup.opponentMoves;
              return (
                <div key={side} className="space-y-1.5 p-2.5">
                  <div className={`truncate px-0.5 text-center text-xs font-bold ${side === "player" ? LAB_CALC_STYLE.playerText : LAB_CALC_STYLE.opponentText}`}>
                    {state.label}
                  </div>
                  {moves.length === 0 ? (
                    <p className="ce-well px-2.5 py-2 text-xs text-ce-text-muted">No moves selected</p>
                  ) : (
                    <div className="space-y-1">
                      {moves.map((move, idx) => {
                        const sel = activeMoveSelection?.side === side && activeMoveSelection.index === idx;
                        const isStatus = move.category === "status";
                        const ko = isStatus ? "—" : move.koText;
                        const moveEntry = bundle.moves[move.moveSlug];
                        const moveTooltip = formatMoveTooltip(move.moveName, moveEntry);
                        const rowSelCls = sel
                          ? (side === "player"
                            ? "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] ring-1 ring-[var(--ce-calc-player-border,#c7d2fe)]"
                            : "border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] ring-1 ring-[var(--ce-calc-opponent-border,#fecdd3)]")
                          : "border-ce-border bg-ce-surface hover:bg-ce-well/60";
                        return (
                          <div
                            key={`${side}-${move.moveSlug}-${move.slotIndex}`}
                            onClick={() => setSelectedMoveKey({ side, index: idx })}
                            className={`cursor-pointer rounded-[9px] border px-2 py-1.5 sm:px-2.5 sm:py-2 transition ${rowSelCls}`}
                          >
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
                              <HoverTooltip heading={moveTooltip.heading} text={moveTooltip.text} className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  aria-pressed={sel}
                                  onClick={(e) => { e.stopPropagation(); setSelectedMoveKey({ side, index: idx }); }}
                                  className="grid min-w-0 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1.5 text-left focus:outline-none"
                                >
                                  <span className="truncate text-xs font-semibold text-ce-text">{move.moveName}</span>
                                  <TypeBadge type={move.moveType} size="xs" />
                                  <CategoryBadge category={move.category} />
                                </button>
                              </HoverTooltip>

                              <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
                                <div className="w-10 shrink-0 text-center">
                                  {isStatus ? (
                                    <span className="select-none text-[11px] text-ce-text-muted/50" aria-hidden="true">—</span>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-pressed={move.isCrit}
                                      title={`Toggle critical hit for ${move.moveName}`}
                                      onClick={(e) => { e.stopPropagation(); toggleMoveCrit(side, move.slotIndex); setSelectedMoveKey({ side, index: idx }); }}
                                      className={`w-full cursor-pointer rounded border px-1.5 py-0.5 text-center text-[10px] font-semibold transition ${
                                        move.isCrit
                                          ? LAB_CALC_STYLE.critOn
                                          : "border-ce-border bg-ce-surface text-ce-text-muted hover:border-amber-400 hover:text-ce-text"
                                      }`}
                                    >
                                      Crit
                                    </button>
                                  )}
                                </div>

                                <div className="ml-auto flex items-center gap-2 sm:ml-0">
                                  <span className="min-w-[82px] sm:min-w-[96px] shrink-0 text-right font-sans text-[11px] font-semibold whitespace-nowrap text-ce-text tabular-nums">
                                    {isStatus ? "Status" : `${move.minPercent}% – ${move.maxPercent}%`}
                                  </span>
                                  <span
                                    title={ko !== "—" ? ko : undefined}
                                    className={`flex h-6 w-[104px] sm:w-[116px] shrink-0 items-center justify-center overflow-hidden rounded-md border px-1.5 text-center font-semibold ${getLabKoBadgeCls(ko, side)}`}
                                  >
                                    <span
                                      className={`line-clamp-2 break-words ${
                                        ko.length <= 18
                                          ? "text-[10px] leading-tight"
                                          : ko.length <= 30
                                            ? "text-[9px] leading-[1.05]"
                                            : "text-[8px] leading-none"
                                      }`}
                                    >
                                      {ko}
                                    </span>
                                  </span>
                                </div>
                              </div>
                            </div>

                            {!isStatus && (
                              <div className="mt-1.5">
                                <InlineDamageBar move={move} side={side} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Attached recessed tonal Roll Ledger footer (no dark navy bar on light themes) */}
          <div data-testid="roll-ledger" className="border-t border-ce-border bg-ce-well px-3 py-2.5 text-ce-text">
            {activeMoveSelection ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${
                        activeMoveSelection.side === "player"
                          ? LAB_CALC_STYLE.playerChip
                          : LAB_CALC_STYLE.opponentChip
                      }`}
                    >
                      {activeMoveSelection.side === "player" ? "Your Roll" : "Opp Roll"}
                    </span>
                    <span className="break-words font-semibold text-ce-text">{activeMoveSelection.result.fullDesc}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] font-medium text-ce-text-muted tabular-nums">
                      {activeMoveSelection.result.minDamage}–{activeMoveSelection.result.maxDamage} / {activeMoveSelection.result.defenderMaxHp} HP
                    </span>
                    {onPinCalcNote && selectedTrainerId && (
                      <button
                        type="button"
                        onClick={() => {
                          const prefix = activeMoveSelection.side === "opponent" ? "OPP " : "";
                          onPinCalcNote(selectedTrainerId, `${prefix}${activeMoveSelection.result.fullDesc}`);
                        }}
                        title="Save this damage roll to the active trainer's Prep Notes"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ce-border bg-ce-surface px-2 py-0.5 text-[11px] font-semibold text-ce-text transition hover:bg-ce-bg"
                      >
                        <NotebookPen className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Pin to Prep</span>
                      </button>
                    )}
                  </div>
                </div>
                {(activeMoveSelection.result.recoilText || activeMoveSelection.result.recoveryText || (activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1)) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1 && (
                      <span className="rounded border border-ce-border bg-ce-surface px-1.5 py-0.5 font-medium text-ce-text">
                        {activeMoveSelection.result.hits}-hit move
                      </span>
                    )}
                    {activeMoveSelection.result.recoilText && (
                      <span className="font-medium text-amber-700 dark:text-amber-300">Recoil: {activeMoveSelection.result.recoilText}</span>
                    )}
                    {activeMoveSelection.result.recoveryText && (
                      <span className="font-medium text-emerald-700 dark:text-emerald-300">Recovery: {activeMoveSelection.result.recoveryText}</span>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                  <span className="text-[10px] font-semibold tracking-wider text-ce-text-muted uppercase">16 Rolls</span>
                  <span className="break-words font-mono text-ce-text-muted tabular-nums">
                    ({activeMoveSelection.result.rolls.join(", ")})
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-ce-text-muted">Select a move above or configure movesets below to inspect damage rolls.</div>
            )}
          </div>
        </section>

        {/* Inline Field Modifiers (<xl only; never a modal or floating overlay) */}
        <CalcCompactFieldBar
          fieldState={fieldState}
          isOpen={mobileFieldOpen}
          onSetOpen={setMobileFieldOpen}
          playerLabel={playerState.label}
          opponentLabel={opponentState.label}
          playerSpeed={matchup.playerSpeed}
          opponentSpeed={matchup.opponentSpeed}
          fasterSide={matchup.fasterSide}
          speedBadge={speedBadge}
          activeModifierCount={activeFieldModifierCount}
          hasActiveModifiers={activeFieldModifierCount > 0 || activeCritCount > 0 || fieldState.isCrit}
          onPatchField={patchField}
          onToggleSideFlag={toggleSideFlag}
          onSetSpikes={setSideSpikes}
          onResetField={resetField}
        />

        {/* Band 3: 3-Column Config Desks (256px center Field Modifiers on xl+) */}
        <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
          <div className={mobileSide === "player" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
            <CalcSidePanel
              isLab
              side="player" bundle={bundle} state={playerState} catalog={catalog} onChange={handlePlayerStateChange} onOpenTab={onOpenTab}
              isTheorycraft={selectedLocId === null}
              differsFromSave={Boolean(selectedLocId && mismatchedLocIds.has(selectedLocId))}
              hasLoadedSave={hasLoadedSave}
              onResyncWithSave={handleResyncWithSave}
            />
          </div>
          <div className="hidden min-w-0 xl:block">{fieldPanel}</div>
          <div className={mobileSide === "opponent" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
            <CalcSidePanel isLab side="opponent" bundle={bundle} state={opponentState} catalog={catalog} onChange={setOpponentState} onOpenTab={onOpenTab} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Calculator side" className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-xs lg:hidden">
        {sides.map(({ side, state }) => {
          const entry = bundle.pokemon[state.pokemonSlug];
          return (
            <button key={side} type="button" role="tab" aria-selected={mobileSide === side} onClick={() => setMobileSide(side)} className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer ${mobileSide === side ? THEME[side].tab : "text-slate-600 hover:bg-slate-50"}`}>
              {entry && <PokemonBoxIcon pokemon={entry} className="h-5 w-6" />}<span className="truncate">{state.label}</span><span className="shrink-0 text-[10px] opacity-80">Lv.{state.level}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
        <section aria-label="Your team selector" className={`rounded-xl border bg-white p-3 shadow-xs ${THEME.player.border} flex-col gap-2.5 min-h-[300px] ${mobileSide === "player" ? "flex" : "hidden lg:flex"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`text-[11px] font-semibold tracking-wide uppercase ${THEME.player.text}`}>Your Team</span>
              <button
                type="button"
                onClick={handleResyncWithSave}
                title={
                  hasCalcMismatch
                    ? (hasLoadedSave
                      ? `Calc differs from loaded save (${mismatchedLocIds.size} Pokémon). Click to re-sync all Pokémon with your save.`
                      : `Calc differs from your run (${mismatchedLocIds.size} Pokémon). Click to re-sync all Pokémon with your run.`)
                    : (hasLoadedSave ? "Re-sync all calc Pokémon with your loaded save" : "Re-sync all calc Pokémon with your run")
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                  hasCalcMismatch
                    ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{hasLoadedSave ? "Re-sync save" : "Re-sync run"}</span>
              </button>
              {hasCalcMismatch && (
                <span
                  role="status"
                  aria-label={hasLoadedSave ? "Calc does not match loaded save" : "Calc does not match your run"}
                  title={`${mismatchedLocIds.size} Pokémon in calc ${mismatchedLocIds.size === 1 ? "differs" : "differ"} from ${hasLoadedSave ? "loaded save" : "your run"}`}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  {hasLoadedSave ? "Differs from save" : "Differs from run"}
                </span>
              )}
            </div>

            <div role="tablist" aria-label="Team source" className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
              {([
                { id: "roster" as const, label: `Team & Box (${aliveCaught.length})` },
                { id: "custom" as const, label: "Custom" },
              ]).map(({ id, label }) => {
                const active = teamTab === id;
                const hasSelectedHere = selectedOriginTab === id && !active;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTeamTab(id)}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold transition ${
                      active
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span>{label}</span>
                    {hasSelectedHere && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[var(--ce-calc-player-accent,#4f46e5)]"
                        title="Active Pokémon is in this tab"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {teamTab === "roster" && (
            aliveCaught.length > 0 ? (
              <div className="space-y-2">
                {(boxCaught.length > 0 || aliveCaught.length > 6) && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                    <input
                      type="text"
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Escape" && rosterSearch) setRosterSearch(""); }}
                      placeholder="Filter team & box by nickname, species, or type..."
                      aria-label="Filter team and box Pokémon"
                      className="w-full rounded-md border border-slate-300 bg-white py-1 pr-6 pl-7 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                    {rosterSearch && (
                      <button
                        type="button"
                        onClick={() => setRosterSearch("")}
                        aria-label="Clear team and box filter"
                        className="absolute top-1/2 right-1.5 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
                {filteredPartyCaught.length > 0 || filteredBoxCaught.length > 0 ? (
                  <div
                    data-testid="calc-roster-scroll"
                    className="max-h-[220px] sm:max-h-[240px] overflow-y-auto py-0.5 pr-1 sm-visible-scrollbar space-y-2.5"
                  >
                    {filteredPartyCaught.length > 0 && (
                      <div role="group" aria-label="Party" className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Party</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 tabular-nums">
                            {filteredPartyCaught.length}{hasRosterFilter ? ` / ${partyCaught.length}` : ""}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                          {filteredPartyCaught.map(renderTeamSlotCard)}
                        </div>
                      </div>
                    )}
                    {filteredBoxCaught.length > 0 && (
                      <div
                        role="group"
                        aria-label="Box"
                        className={`space-y-1.5 ${filteredPartyCaught.length > 0 ? "border-t border-slate-200/80 pt-2" : ""}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Box</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 tabular-nums">
                            {filteredBoxCaught.length}{hasRosterFilter ? ` / ${boxCaught.length}` : ""}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                          {filteredBoxCaught.map(renderTeamSlotCard)}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                    No Pokémon in your team or box match &ldquo;{rosterSearch}&rdquo;.
                  </p>
                )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                No caught Pokémon in this run yet — switch to Custom above.
              </p>
            )
          )}

          {teamTab === "custom" && (
            <div className="space-y-2 py-0.5">
              <FilterableCombobox
                ariaLabel="Custom player Pokémon"
                value={selectedLocId === null ? playerState.pokemonSlug : ""}
                options={pokemonComboOptions}
                placeholder="Choose any species to theorycraft..."
                onChange={handleSelectCustomSpecies}
              />
              {recentCustomSlugs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-medium text-slate-500">Recent:</span>
                  {recentCustomSlugs.map((slug) => {
                    const sp = bundle.pokemon[slug];
                    if (!sp) return null;
                    const isActive = selectedLocId === null && playerState.pokemonSlug === slug;
                    return (
                      <button
                        key={slug}
                        type="button"
                        onClick={() => handleSelectCustomSpecies(slug)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition ${
                          isActive ? THEME.player.chipActive : THEME.player.chipIdle
                        }`}
                      >
                        <PokemonBoxIcon pokemon={sp} className="h-4 w-5" />
                        <span>{sp.display_name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        <section aria-label="Opponent trainer selector" className={`rounded-xl border bg-white p-3 shadow-xs ${THEME.opponent.border} flex-col gap-2.5 min-h-[300px] ${mobileSide === "opponent" ? "flex" : "hidden lg:flex"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className={`text-[11px] font-semibold tracking-wide uppercase ${THEME.opponent.text}`}>Opponent Trainer</span>
              {effectiveQueue && (
                validQueueIds.length > 5 ? (
                  <div ref={queuePopoverRef} className="relative">
                    <button
                      type="button"
                      aria-haspopup="listbox"
                      aria-expanded={queuePopoverOpen}
                      onClick={() => setQueuePopoverOpen((o) => !o)}
                      title={`Jump to any trainer in ${effectiveQueue.title}`}
                      className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-95 ${THEME.opponent.badge}`}
                    >
                      <span className="inline-flex min-w-0 items-baseline gap-1.5">
                        <span className="truncate">{effectiveQueue.title}</span>
                        <span className="shrink-0 font-medium opacity-75 tabular-nums">
                          {Math.max(activeQueueIndex, 0) + 1}/{validQueueIds.length}
                        </span>
                      </span>
                      <ChevronDown className={`h-3 w-3 shrink-0 opacity-75 transition-transform ${queuePopoverOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>
                    {queuePopoverOpen && (
                      <div
                        role="listbox"
                        aria-label={`${effectiveQueue.title} trainer list`}
                        className="absolute top-full left-0 z-40 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg sm-visible-scrollbar"
                      >
                        {validQueueIds.map((id, idx) => {
                          const t = bundle.trainers[id];
                          const lbl = formatTrainerDisplayName(t);
                          const beaten = isBeaten(id);
                          const active = id === selectedTrainerId;
                          return (
                            <button
                              key={id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => { handleSelectTrainer(id); setQueuePopoverOpen(false); }}
                              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                                active
                                  ? `${THEME.opponent.chipActive}`
                                  : "text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="w-4 shrink-0 text-center font-mono text-[10px] text-slate-400">
                                  {beaten ? <Check className="mx-auto h-3 w-3 text-emerald-600" aria-hidden="true" /> : `${idx + 1}.`}
                                </span>
                                <span className="truncate">{lbl}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                                {t.level_cap !== null ? `Cap ${t.level_cap}` : `${t.party.length} mon`}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <span className={`inline-flex max-w-full items-baseline gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${THEME.opponent.badge}`}>
                    <span className="truncate">{effectiveQueue.title}</span>
                    {validQueueIds.length > 1 && (
                      <span className="shrink-0 font-medium opacity-75 tabular-nums">
                        {Math.max(activeQueueIndex, 0) + 1}/{validQueueIds.length}
                      </span>
                    )}
                  </span>
                )
              )}
            </div>
            {onOpenTab && selectedTrainerId && activeTrainer && (
              <button type="button" onClick={() => onOpenTab("trainer", selectedTrainerId, activeTrainer.name)} className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800">
                <span>Trainer card</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
            <FilterableCombobox
              ariaLabel="Opponent trainer"
              value={selectedTrainerId ?? ""}
              options={trainerComboOptions}
              onChange={(id) => { if (id) handleSelectTrainer(id, { syncQueue: true }); }}
              placeholder="Search trainers or gyms..."
              leadingSearchIcon
              className="min-w-0 flex-1"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              {validQueueIds.length > 1 && (
                <div className="inline-flex items-center rounded-md border border-slate-300 bg-white">
                  {([
                    { delta: -1, ok: activeQueueIndex > 0, label: "Previous trainer", Icon: ChevronLeft, cls: "rounded-l-md" },
                    { delta: 1, ok: activeQueueIndex >= 0 ? activeQueueIndex < validQueueIds.length - 1 : validQueueIds.length > 0, label: "Next trainer", Icon: ChevronRight, cls: "rounded-r-md border-l border-slate-200" },
                  ] as const).map(({ delta, ok, label, Icon, cls }) => (
                    <button key={label} type="button" onClick={() => handleStepQueue(delta)} disabled={!ok} aria-label={label} title={label} className={`inline-flex cursor-pointer items-center justify-center px-1.5 py-1 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 ${cls}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              )}
              {onToggleTrainerBeaten && selectedTrainerId && (
                <BeatenToggleButton resetKey={selectedTrainerId} isBeaten={isBeaten(selectedTrainerId)} onToggle={(n) => onToggleTrainerBeaten(selectedTrainerId, n)} variant="calc" unbeatenLabel="Mark defeated" />
              )}
            </div>
          </div>

          {effectiveQueue && validQueueIds.length > 1 && (
            <div
              ref={splitRailRef}
              aria-label={`${effectiveQueue.title} trainers`}
              className="relative flex items-center gap-1 overflow-x-auto rounded-md border border-slate-200 bg-slate-100 p-1 sm-visible-scrollbar"
            >
              {validQueueIds.map((id) => {
                const t = bundle.trainers[id];
                const fullLbl = formatTrainerDisplayName(t);
                const chipLbl = formatQueueChipLabel(t, effectiveQueue.title);
                const beaten = isBeaten(id);
                const active = id === selectedTrainerId;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => handleSelectTrainer(id)}
                    title={`${fullLbl} (${t.party.length} Pokémon)`}
                    className={`inline-flex flex-auto shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded border px-2.5 py-1 text-[11px] transition ${
                      active
                        ? "border-[var(--ce-calc-opponent-accent,#e11d48)] bg-white font-semibold text-slate-900 shadow-2xs"
                        : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
                    }`}
                  >
                    {beaten && <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />}
                    <span className="max-w-[220px] truncate">{chipLbl}</span>
                  </button>
                );
              })}
            </div>
          )}
          {activeTrainer && activeTrainer.party.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {activeTrainer.party.map((mon, idx) => {
                const sp = bundle.pokemon[mon.pokemon_id];
                const displayName = sp?.display_name ?? fmtFallback(mon.pokemon_id);
                const types = sp?.types ?? [];
                const typeLabel = types.map((t) => titleCaseSlug(t, "-")).join(" / ");
                const isSelected = selectedPartyIdx === idx;
                return (
                  <button
                    key={`${mon.pokemon_id}-${idx}`}
                    type="button"
                    onClick={() => { setSelectedPartyIdx(idx); setSelectedMoveKey(null); setOpponentState(buildCalcStateFromTrainerPokemon(bundle, mon)); patchField({ opponentCrits: [...NO_CRITS] }); }}
                    title={`${displayName}${typeLabel ? ` (${typeLabel})` : ""} · Lv.${mon.level}`}
                    className={`relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-md border px-2 py-1.5 text-left transition ${
                      isSelected
                        ? `${THEME.opponent.chipActive} ring-1 ring-[var(--ce-calc-opponent-border,#fecdd3)]`
                        : THEME.opponent.chipIdle
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {sp && <PokemonBoxIcon pokemon={sp} className="h-5 w-7 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-semibold leading-tight text-slate-900">
                          {displayName}
                        </span>
                        <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] leading-tight text-slate-500">
                          <span className="truncate">{typeLabel || "—"}</span>
                          <span className="shrink-0 font-mono tabular-nums">Lv.{mon.level}</span>
                        </div>
                      </div>
                    </div>
                    {types.length > 0 && (
                      <div className="flex h-[3px] w-full overflow-hidden rounded-xs" aria-hidden="true">
                        {types.map((t) => (
                          <span
                            key={t}
                            className="flex-1"
                            style={{ backgroundColor: POKEMONDB_TYPE_COLORS[t.toLowerCase()] ?? POKEMONDB_TYPE_COLORS.unknown }}
                          />
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {sides.map(({ side, state }) => {
            const moves = side === "player" ? matchup.playerMoves : matchup.opponentMoves;
            return (
              <div key={side} className="rounded-xl border border-slate-200 bg-white shadow-xs px-2.5 py-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h3 className={`truncate text-xs font-semibold ${THEME[side].text}`}>{state.label} → {side === "player" ? opponentState.label : playerState.label}</h3>
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-400">Target HP: {side === "player" ? matchup.opponentMaxHp : matchup.playerMaxHp}</span>
                </div>
                {moves.length === 0 ? <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400">No moves selected</p> : (
                  <div className="space-y-1">
                    {moves.map((move, idx) => {
                      const sel = activeMoveSelection?.side === side && activeMoveSelection.index === idx;
                      const isStatus = move.category === "status";
                      const ko = isStatus ? "—" : move.koText;
                      const moveEntry = bundle.moves[move.moveSlug];
                      const moveTooltip = formatMoveTooltip(move.moveName, moveEntry);
                      return (
                        <div
                          key={`${side}-${move.moveSlug}-${move.slotIndex}`}
                          onClick={() => setSelectedMoveKey({ side, index: idx })}
                          className={`flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2 py-1 text-xs transition sm:flex-nowrap ${sel ? `${THEME[side].group} ring-1` : "border-slate-200/80 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50"}`}
                        >
                          <HoverTooltip heading={moveTooltip.heading} text={moveTooltip.text} className="min-w-0 flex-1">
                            <button
                              type="button"
                              aria-pressed={sel}
                              onClick={(e) => { e.stopPropagation(); setSelectedMoveKey({ side, index: idx }); }}
                              className="grid min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-x-2 text-left focus:outline-none"
                            >
                              <span className="truncate font-semibold text-slate-800">{move.moveName}</span>
                              <span className="flex items-center justify-start"><TypeBadge type={move.moveType} size="xs" /></span>
                              <span className="flex items-center justify-center"><CategoryBadge category={move.category} /></span>
                            </button>
                          </HoverTooltip>
                          <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
                            <div className="flex w-10 shrink-0 items-center justify-center">
                              {isStatus ? <span className="select-none text-[11px] text-slate-400/50" aria-hidden="true">—</span> : (
                                <button type="button" aria-pressed={move.isCrit} title={`Toggle critical hit for ${move.moveName}`} onClick={(e) => { e.stopPropagation(); toggleMoveCrit(side, move.slotIndex); setSelectedMoveKey({ side, index: idx }); }} className={`w-full cursor-pointer rounded border px-1.5 py-0.5 text-center text-[10px] font-semibold transition ${move.isCrit ? "border-amber-400 bg-amber-100 text-amber-900 shadow-2xs" : "border-slate-200 bg-white text-slate-500 hover:border-amber-300 hover:text-slate-800"}`}>Crit</button>
                              )}
                            </div>
                            <div className="ml-auto flex items-center gap-2 text-right sm:ml-0">
                              <span className="w-[98px] shrink-0 text-right font-mono text-[11px] font-medium whitespace-nowrap tabular-nums text-slate-700">{move.minPercent}% – {move.maxPercent}%</span>
                              <span
                                title={ko !== "—" ? ko : undefined}
                                className={`flex h-6 w-[124px] shrink-0 items-center justify-center overflow-hidden rounded-md border px-2 text-center font-semibold ${getKoBadgeCls(ko, side)}`}
                              >
                                <span
                                  className={`line-clamp-2 break-words ${
                                    ko.length <= 18
                                      ? "text-[10px] leading-tight"
                                      : ko.length <= 32
                                        ? "text-[9px] leading-[1.05]"
                                        : "text-[8px] leading-none"
                                  }`}
                                >
                                  {ko}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3 py-2 text-[var(--ce-header-text)] shadow-xs">
          {activeMoveSelection ? (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--ce-header-text)]">{activeMoveSelection.result.fullDesc}</span>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ce-header-muted)]">{activeMoveSelection.result.minDamage}–{activeMoveSelection.result.maxDamage} / {activeMoveSelection.result.defenderMaxHp} HP</span>
                  {onPinCalcNote && selectedTrainerId && (
                    <button
                      type="button"
                      onClick={() => {
                        const prefix = activeMoveSelection.side === "opponent" ? "OPP " : "";
                        onPinCalcNote(selectedTrainerId, `${prefix}${activeMoveSelection.result.fullDesc}`);
                      }}
                      title="Save this damage roll to the active trainer's Prep Notes"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
                    >
                      <NotebookPen className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Pin to Prep</span>
                    </button>
                  )}
                </div>
              </div>
              {(activeMoveSelection.result.recoilText || activeMoveSelection.result.recoveryText || (activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1)) && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {activeMoveSelection.result.hits && activeMoveSelection.result.hits > 1 && <span className="rounded bg-white/10 px-1.5 py-0.5 font-medium text-[var(--ce-header-text)]">{activeMoveSelection.result.hits}-hit move</span>}
                  {activeMoveSelection.result.recoilText && <span className="text-amber-200">Recoil: {activeMoveSelection.result.recoilText}</span>}
                  {activeMoveSelection.result.recoveryText && <span className="text-emerald-200">Recovery: {activeMoveSelection.result.recoveryText}</span>}
                </div>
              )}
              <div className="break-words font-mono text-[11px] leading-relaxed text-[var(--ce-header-muted)]">Rolls: ({activeMoveSelection.result.rolls.join(", ")})</div>
            </div>
          ) : <div className="text-xs text-[var(--ce-header-muted)]">Select a move above or configure movesets below to inspect damage rolls.</div>}
        </div>
      </div>

      <CalcCompactFieldBar
        fieldState={fieldState}
        isOpen={mobileFieldOpen}
        onSetOpen={setMobileFieldOpen}
        playerLabel={playerState.label}
        opponentLabel={opponentState.label}
        playerSpeed={matchup.playerSpeed}
        opponentSpeed={matchup.opponentSpeed}
        fasterSide={matchup.fasterSide}
        speedBadge={speedBadge}
        activeModifierCount={activeFieldModifierCount}
        hasActiveModifiers={activeFieldModifierCount > 0 || activeCritCount > 0 || fieldState.isCrit}
        onPatchField={patchField}
        onToggleSideFlag={toggleSideFlag}
        onSetSpikes={setSideSpikes}
        onResetField={resetField}
      />

      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
        <div className={mobileSide === "player" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
          <CalcSidePanel
            side="player" bundle={bundle} state={playerState} catalog={catalog} onChange={handlePlayerStateChange} onOpenTab={onOpenTab}
            isTheorycraft={selectedLocId === null}
            differsFromSave={Boolean(selectedLocId && mismatchedLocIds.has(selectedLocId))}
            hasLoadedSave={hasLoadedSave}
            onResyncWithSave={handleResyncWithSave}
          />
        </div>
        <div className="hidden min-w-0 xl:block">{fieldPanel}</div>
        <div className={mobileSide === "opponent" ? "block min-w-0" : "hidden min-w-0 lg:block"}>
          <CalcSidePanel side="opponent" bundle={bundle} state={opponentState} catalog={catalog} onChange={setOpponentState} onOpenTab={onOpenTab} />
        </div>
      </div>
    </div>
  );
});
