import { useCallback, useId, useMemo, useRef, useState, type ReactElement } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudRain,
  Eye,
  Flame,
  Layers,
  Leaf,
  Orbit,
  RotateCcw,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Wind,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { CalcFieldState, CalcSideField, CalcTerrain, CalcWeather } from "../data/calcState";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useOverlayHistory } from "../hooks/useOverlayHistory";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { useIsLab } from "../state/settingsStore";
import { ModalShell } from "./ModalShell";
import { SegmentedControl } from "./ui";

type Side = "player" | "opponent";
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;

export interface LabIconSelectOption<T extends string> {
  value: T;
  label: string;
  Icon: LucideIcon;
  color: string;
}

export const LAB_GRAVITY_COLOR = "#a855f7";

export const LAB_CALC_STYLE = {
  playerSpine: "border-l-[3px] border-l-[#4f46e5] dark:border-l-[#818cf8]",
  opponentSpine: "border-l-[3px] border-l-[#e11d48] dark:border-l-[#fb7185]",
  playerText: "text-[#4338ca] dark:text-[#a5b4fc]",
  opponentText: "text-[#be123c] dark:text-[#fda4af]",
  playerChip: "border border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[#4338ca] dark:text-[#a5b4fc]",
  opponentChip: "border border-[var(--ce-calc-opponent-border,#fecdd3)] bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[#be123c] dark:text-[#fda4af]",
  playerBtnOn: "border border-[#4f46e5] bg-[#4f46e5] font-semibold text-white",
  opponentBtnOn: "border border-[#e11d48] bg-[#e11d48] font-semibold text-white",
  critOn: "border-amber-500 bg-amber-100 text-amber-900 dark:border-amber-400/50 dark:bg-amber-500/20 dark:text-amber-300",
} as const;

export const LAB_WEATHER_OPTIONS: ReadonlyArray<LabIconSelectOption<CalcWeather>> = [
  { value: "", label: "Weather: None", Icon: Cloud, color: "var(--ce-text-muted)" },
  { value: "Sun", label: "Sun", Icon: Sun, color: "#f59e0b" },
  { value: "Rain", label: "Rain", Icon: CloudRain, color: "#38bdf8" },
  { value: "Sand", label: "Sand", Icon: CloudFog, color: "#d97706" },
  { value: "Hail", label: "Hail", Icon: CloudHail, color: "#22d3ee" },
  { value: "Snow", label: "Snow", Icon: Snowflake, color: "#93c5fd" },
  { value: "Harsh Sunshine", label: "Harsh Sun", Icon: Flame, color: "#f97316" },
  { value: "Heavy Rain", label: "Heavy Rain", Icon: CloudLightning, color: "#3b82f6" },
  { value: "Strong Winds", label: "Strong Winds", Icon: Wind, color: "#10b981" },
];

export const LAB_TERRAIN_OPTIONS: ReadonlyArray<LabIconSelectOption<CalcTerrain>> = [
  { value: "None", label: "Terrain: None", Icon: Layers, color: "var(--ce-text-muted)" },
  { value: "Electric", label: "Electric", Icon: Zap, color: "#eab308" },
  { value: "Grassy", label: "Grassy", Icon: Leaf, color: "#22c55e" },
  { value: "Misty", label: "Misty", Icon: Sparkles, color: "#f472b6" },
  { value: "Psychic", label: "Psychic", Icon: Eye, color: "#c084fc" },
];

const LAB_WEATHER_MAP = Object.fromEntries(
  LAB_WEATHER_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<CalcWeather, LabIconSelectOption<CalcWeather>>;

const LAB_TERRAIN_MAP = Object.fromEntries(
  LAB_TERRAIN_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<CalcTerrain, LabIconSelectOption<CalcTerrain>>;

const WEATHER_OPTIONS: ReadonlyArray<{ value: CalcWeather; label: string }> = [
  { value: "", label: "Weather: None" },
  { value: "Sun", label: "Sun" },
  { value: "Rain", label: "Rain" },
  { value: "Sand", label: "Sand" },
  { value: "Hail", label: "Hail" },
  { value: "Snow", label: "Snow" },
  { value: "Harsh Sunshine", label: "Harsh Sunshine" },
  { value: "Heavy Rain", label: "Heavy Rain" },
  { value: "Strong Winds", label: "Strong Winds" },
];

const TERRAIN_OPTIONS: ReadonlyArray<{ value: CalcTerrain; label: string }> = [
  { value: "None", label: "Terrain: None" },
  { value: "Electric", label: "Electric" },
  { value: "Grassy", label: "Grassy" },
  { value: "Misty", label: "Misty" },
  { value: "Psychic", label: "Psychic" },
];

const GAME_TYPE_OPTIONS = (["Singles", "Doubles"] as const).map((m) => ({ value: m, label: m }));

const PRIMARY_SIDE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isReflect", label: "Reflect" },
  { key: "isLightScreen", label: "Light Screen" },
  { key: "isAuroraVeil", label: "Aurora Veil" },
  { key: "isTailwind", label: "Tailwind" },
  { key: "isSR", label: "Stealth Rock" },
  { key: "isHelpingHand", label: "Helping Hand" },
];

const EXTRA_SIDE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isProtected", label: "Protect" },
  { key: "isSeeded", label: "Leech Seed" },
  { key: "isForesight", label: "Foresight" },
];

const SIDE_MOD_LABELS: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  ...PRIMARY_SIDE_TOGGLES,
  ...EXTRA_SIDE_TOGGLES,
];

interface ActiveModChip {
  id: string;
  scope: "global" | "player" | "opponent";
  prefix: string;
  label: string;
  inlineOnMobile?: boolean;
  onDismiss: () => void;
}

export interface CalcCompactFieldBarProps {
  fieldState: CalcFieldState;
  isOpen: boolean;
  onSetOpen: (open: boolean) => void;
  playerLabel: string;
  opponentLabel: string;
  playerSpeed: number;
  opponentSpeed: number;
  fasterSide: "player" | "opponent" | "tie";
  speedBadge: { classes: string; text: string };
  activeModifierCount: number;
  hasActiveModifiers: boolean;
  onPatchField: (patch: Partial<CalcFieldState>) => void;
  onToggleSideFlag: (side: SideKey, key: SideBoolKey) => void;
  onSetSpikes: (side: SideKey, layers: 0 | 1 | 2 | 3) => void;
  onResetField: () => void;
}

const SIDE_STYLE: Record<Side, {
  heading: string;
  toggleOn: string;
  chipBorder: string;
  chipPrefix: string;
}> = {
  player: {
    heading: "text-[var(--ce-calc-player-text,#4338ca)]",
    toggleOn: "border-transparent bg-[var(--ce-calc-player-accent,#4f46e5)] text-white shadow-2xs font-semibold",
    chipBorder: "border-[var(--ce-calc-player-border,#c7d2fe)]",
    chipPrefix: "bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] border-[var(--ce-calc-player-border,#c7d2fe)]",
  },
  opponent: {
    heading: "text-[var(--ce-calc-opponent-text,#be123c)]",
    toggleOn: "border-transparent bg-[var(--ce-calc-opponent-accent,#e11d48)] text-white shadow-2xs font-semibold",
    chipBorder: "border-[var(--ce-calc-opponent-border,#fecdd3)]",
    chipPrefix: "bg-[var(--ce-calc-opponent-soft,#fff1f2)] text-[var(--ce-calc-opponent-text,#be123c)] border-[var(--ce-calc-opponent-border,#fecdd3)]",
  },
};

function ActiveModTag({ chip }: { chip: ActiveModChip }): ReactElement {
  const isGlobal = chip.scope === "global";
  const borderCls = isGlobal ? "border-amber-300/90" : SIDE_STYLE[chip.scope as Side].chipBorder;
  const prefixCls = isGlobal
    ? "bg-amber-50 text-amber-800 border-amber-200/90"
    : SIDE_STYLE[chip.scope as Side].chipPrefix;

  return (
    <span className={`inline-flex items-stretch overflow-hidden rounded-md border bg-white text-[11px] shadow-2xs ${borderCls}`}>
      <span className={`inline-flex items-center border-r px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase ${prefixCls}`}>
        {chip.prefix}
      </span>
      <span className="inline-flex items-center px-1.5 py-0.5 font-semibold text-slate-700">
        {chip.label}
      </span>
      <button
        type="button"
        onClick={chip.onDismiss}
        aria-label={`Remove ${chip.prefix} ${chip.label}`}
        title={`Remove ${chip.label}`}
        className="inline-flex cursor-pointer items-center px-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
      >
        <X className="h-2.5 w-2.5" aria-hidden="true" />
      </button>
    </span>
  );
}

function SideControlsBlock({
  sideKey,
  side,
  title,
  sideField,
  onToggleSideFlag,
  onSetSpikes,
  borderedLeft = false,
}: {
  sideKey: SideKey;
  side: Side;
  title: string;
  sideField: CalcSideField;
  onToggleSideFlag: (side: SideKey, key: SideBoolKey) => void;
  onSetSpikes: (side: SideKey, layers: 0 | 1 | 2 | 3) => void;
  borderedLeft?: boolean;
}): ReactElement {
  const tone = SIDE_STYLE[side];
  const toggleBtn = (key: SideBoolKey, label: string) => {
    const active = sideField[key];
    return (
      <button
        key={key}
        type="button"
        aria-pressed={active}
        onClick={() => onToggleSideFlag(sideKey, key)}
        className={`cursor-pointer truncate rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
          active
            ? tone.toggleOn
            : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className={`space-y-1.5 ${borderedLeft ? "border-l border-slate-200 pl-3" : ""}`}>
      <div className={`text-[10px] font-semibold tracking-wide uppercase ${tone.heading}`}>{title}</div>
      <div className="grid grid-cols-2 gap-1.5">
        {PRIMARY_SIDE_TOGGLES.map(({ key, label }) => toggleBtn(key, label))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {EXTRA_SIDE_TOGGLES.map(({ key, label }) => toggleBtn(key, label))}
      </div>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] font-medium text-slate-500">Spikes</span>
        <div className="flex flex-1 overflow-hidden rounded-md border border-slate-200 bg-slate-50 divide-x divide-slate-200">
          {([0, 1, 2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${title} ${n} Spikes`}
              aria-pressed={sideField.spikes === n}
              onClick={() => onSetSpikes(sideKey, n)}
              className={`flex-1 cursor-pointer py-1 text-[11px] font-medium transition ${
                sideField.spikes === n
                  ? `${tone.toggleOn} border-none`
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function GlobalControlsBlock({
  fieldState,
  onPatchField,
}: {
  fieldState: CalcFieldState;
  onPatchField: (patch: Partial<CalcFieldState>) => void;
}): ReactElement {
  return (
    <div className="space-y-2">
      <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Global Field</div>
      <SegmentedControl
        fullWidth
        compact
        options={GAME_TYPE_OPTIONS}
        value={fieldState.gameType}
        onChange={(gameType) => onPatchField({ gameType })}
      />
      <div className="grid grid-cols-2 gap-1.5">
        <select
          aria-label="Weather"
          value={fieldState.weather}
          onChange={(e) => onPatchField({ weather: e.target.value as CalcWeather })}
          className={`w-full min-w-0 cursor-pointer rounded-md border px-2 py-1 text-base sm:text-xs font-medium focus:border-indigo-500 focus:outline-none ${
            fieldState.weather !== ""
              ? "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] font-semibold"
              : "border-slate-300 bg-white text-slate-700"
          }`}
        >
          {WEATHER_OPTIONS.map((w) => (
            <option key={w.value || "none"} value={w.value}>{w.label}</option>
          ))}
        </select>
        <select
          aria-label="Terrain"
          value={fieldState.terrain}
          onChange={(e) => onPatchField({ terrain: e.target.value as CalcTerrain })}
          className={`w-full min-w-0 cursor-pointer rounded-md border px-2 py-1 text-base sm:text-xs font-medium focus:border-indigo-500 focus:outline-none ${
            fieldState.terrain !== "None"
              ? "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] font-semibold"
              : "border-slate-300 bg-white text-slate-700"
          }`}
        >
          {TERRAIN_OPTIONS.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-pressed={fieldState.isGravity}
          onClick={() => onPatchField({ isGravity: !fieldState.isGravity })}
          className={`cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
            fieldState.isGravity
              ? "border-transparent bg-[var(--ce-calc-player-accent,#4f46e5)] font-semibold text-white shadow-2xs"
              : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
          }`}
        >
          Gravity
        </button>
        <button
          type="button"
          aria-pressed={fieldState.isCrit}
          onClick={() => onPatchField({ isCrit: !fieldState.isCrit })}
          className={`cursor-pointer rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
            fieldState.isCrit
              ? "border-amber-400 bg-amber-100 font-semibold text-amber-900 shadow-2xs"
              : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white"
          }`}
        >
          Force Crit (All)
        </button>
      </div>
    </div>
  );
}

/** Accessible colored icon dropdown used by Lab Weather and Terrain controls. */
export function LabIconSelect<T extends string>({
  ariaLabel,
  value,
  emptyValue,
  options,
  onChange,
  className = "w-full",
}: {
  ariaLabel: string;
  value: T;
  emptyValue: T;
  options: ReadonlyArray<LabIconSelectOption<T>>;
  onChange: (value: T) => void;
  className?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const close = useCallback(() => setOpen(false), []);
  usePopoverDismiss(open, wrapRef, close);

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const active = options[selectedIndex] ?? options[0];
  const ActiveIcon = active.Icon;
  const isSet = value !== emptyValue;

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
    } else {
      setActiveIndex(selectedIndex);
      setOpen(true);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={toggleOpen}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) {
              setActiveIndex(selectedIndex);
              setOpen(true);
            } else {
              setActiveIndex((prev) => (prev + 1) % options.length);
            }
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) {
              setActiveIndex(selectedIndex);
              setOpen(true);
            } else {
              setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
            }
          } else if (e.key === "Enter" || e.key === " ") {
            if (open) {
              e.preventDefault();
              const chosen = options[activeIndex];
              if (chosen) onChange(chosen.value);
              setOpen(false);
            }
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className="flex min-h-[36px] sm:min-h-[32px] w-full cursor-pointer items-center justify-between gap-1.5 rounded-[var(--ce-radius-control,8px)] border border-ce-border bg-ce-surface px-2 py-1 text-xs font-medium text-ce-text transition focus:border-ce-accent focus:outline-none"
        style={
          isSet
            ? {
                borderColor: active.color,
                backgroundColor: `color-mix(in srgb, ${active.color} 12%, var(--ce-surface))`,
              }
            : undefined
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <ActiveIcon className="h-3.5 w-3.5 shrink-0" style={{ color: active.color }} aria-hidden="true" />
          <span className="truncate">{active.label}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ce-text-muted transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className="ce-floating absolute top-full left-0 z-50 mt-1 min-w-full w-44 overflow-hidden rounded-xl p-1"
        >
          {options.map((opt, idx) => {
            const Icon = opt.Icon;
            const selected = opt.value === value;
            const highlighted = idx === activeIndex;
            return (
              <button
                key={opt.value || "none"}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-ce-text transition ${
                  highlighted && !selected ? "bg-ce-well" : "hover:bg-ce-well"
                }`}
                style={
                  selected
                    ? {
                        backgroundColor:
                          opt.value !== emptyValue
                            ? `color-mix(in srgb, ${opt.color} 16%, transparent)`
                            : "var(--ce-well)",
                        fontWeight: 600,
                      }
                    : undefined
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: opt.color }} aria-hidden="true" />
                  <span className="truncate">{opt.label}</span>
                </span>
                {selected && <Check className="h-3 w-3 shrink-0" style={{ color: opt.color }} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Shared violet Orbit Gravity toggle button for Lab Field Modifiers. */
export function LabGravityButton({
  active,
  onToggle,
  className = "",
}: {
  active: boolean;
  onToggle: () => void;
  className?: string;
}): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-center text-[11px] font-semibold transition ${
        active ? "" : "border-ce-border bg-ce-well text-ce-text hover:bg-ce-surface"
      } ${className}`}
      style={
        active
          ? {
              borderColor: LAB_GRAVITY_COLOR,
              backgroundColor: `color-mix(in srgb, ${LAB_GRAVITY_COLOR} 18%, var(--ce-surface))`,
              color: LAB_GRAVITY_COLOR,
            }
          : undefined
      }
    >
      <Orbit
        className="h-3.5 w-3.5 shrink-0"
        style={{ color: active ? LAB_GRAVITY_COLOR : "var(--ce-text-muted)" }}
        aria-hidden="true"
      />
      <span>Gravity</span>
    </button>
  );
}

function LabGlobalControlsBlock({
  fieldState,
  onPatchField,
}: {
  fieldState: CalcFieldState;
  onPatchField: (patch: Partial<CalcFieldState>) => void;
}): ReactElement {
  return (
    <div className="space-y-2">
      <div className="text-[10px] font-bold tracking-wider text-ce-text-muted uppercase">Global Field</div>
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

      <div className="grid grid-cols-2 gap-1.5">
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
      </div>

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
          Force Crit (All)
        </button>
      </div>
    </div>
  );
}

function LabSideControlsBlock({
  sideKey,
  side,
  title,
  sideField,
  onToggleSideFlag,
  onSetSpikes,
  borderedLeft = false,
}: {
  sideKey: SideKey;
  side: Side;
  title: string;
  sideField: CalcSideField;
  onToggleSideFlag: (side: SideKey, key: SideBoolKey) => void;
  onSetSpikes: (side: SideKey, layers: 0 | 1 | 2 | 3) => void;
  borderedLeft?: boolean;
}): ReactElement {
  const onCls = side === "player" ? LAB_CALC_STYLE.playerBtnOn : LAB_CALC_STYLE.opponentBtnOn;
  const headingCls = side === "player" ? LAB_CALC_STYLE.playerText : LAB_CALC_STYLE.opponentText;
  const toggleBtn = (key: SideBoolKey, label: string) => {
    const active = sideField[key];
    return (
      <button
        key={key}
        type="button"
        aria-pressed={active}
        onClick={() => onToggleSideFlag(sideKey, key)}
        className={`cursor-pointer truncate rounded-md border px-2 py-1.5 text-center text-[11px] font-medium transition ${
          active ? onCls : "border-ce-border bg-ce-well text-ce-text hover:bg-ce-surface"
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className={`space-y-1.5 ${borderedLeft ? "border-l border-ce-border pl-3.5" : ""}`}>
      <div className={`text-[10px] font-bold tracking-wider uppercase ${headingCls}`}>{title}</div>
      <div className="grid grid-cols-2 gap-1.5">
        {PRIMARY_SIDE_TOGGLES.map(({ key, label }) => toggleBtn(key, label))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {EXTRA_SIDE_TOGGLES.map(({ key, label }) => toggleBtn(key, label))}
      </div>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] font-medium text-ce-text-muted">Spikes</span>
        <div className="ce-well flex flex-1 overflow-hidden rounded-md divide-x divide-ce-border">
          {([0, 1, 2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${title} ${n} Spikes`}
              aria-pressed={sideField.spikes === n}
              onClick={() => onSetSpikes(sideKey, n)}
              className={`flex-1 cursor-pointer py-1 text-[11px] font-semibold transition ${
                sideField.spikes === n ? `${onCls} border-none` : "text-ce-text-muted hover:bg-ce-surface hover:text-ce-text"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function LabInlineFieldBar({
  fieldState,
  isOpen,
  onSetOpen,
  hasActiveModifiers,
  onPatchField,
  onToggleSideFlag,
  onSetSpikes,
  onResetField,
  activeChips,
}: Pick<
  CalcCompactFieldBarProps,
  | "fieldState"
  | "isOpen"
  | "onSetOpen"
  | "hasActiveModifiers"
  | "onPatchField"
  | "onToggleSideFlag"
  | "onSetSpikes"
  | "onResetField"
> & { activeChips: ActiveModChip[] }): ReactElement {
  const [mobileSection, setMobileSection] = useState<"global" | "player" | "opponent">("global");
  const badgeCount = activeChips.length;
  const globalModCount =
    Number(fieldState.gameType === "Doubles") +
    Number(fieldState.weather !== "") +
    Number(fieldState.terrain !== "None") +
    Number(fieldState.isGravity) +
    Number(fieldState.isCrit);
  const countSide = (sf: CalcSideField) =>
    SIDE_MOD_LABELS.reduce((n, { key }) => n + Number(sf[key]), Number(sf.spikes > 0));
  const playerModCount = countSide(fieldState.playerSide);
  const oppModCount = countSide(fieldState.opponentSide);

  return (
    <div className="xl:hidden">
      <section aria-label="Field modifiers" className="ce-sheet overflow-visible">
        {/* Single consistent collapsed bar across all <xl widths (no modal, no mobile quick-strip) */}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => onSetOpen(!isOpen)}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              isOpen ? LAB_CALC_STYLE.playerBtnOn : LAB_CALC_STYLE.playerChip
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Field Modifiers</span>
            {badgeCount > 0 && (
              <span
                className={`rounded px-1.5 text-[10px] font-bold tabular-nums ${
                  isOpen ? "bg-white/20 text-white" : "bg-[#4f46e5] text-white"
                }`}
              >
                {badgeCount}
              </span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          <span className="h-4 w-px shrink-0 bg-ce-border" aria-hidden="true" />

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {activeChips.length > 0 ? (
              <>
                {activeChips.map((chip) => {
                  const weatherMeta = chip.id === "weather" ? LAB_WEATHER_MAP[fieldState.weather] : null;
                  const terrainMeta = chip.id === "terrain" ? LAB_TERRAIN_MAP[fieldState.terrain] : null;
                  const isGravityChip = chip.id === "gravity";
                  const ChipIcon = weatherMeta?.Icon ?? terrainMeta?.Icon ?? (isGravityChip ? Orbit : null);
                  const chipIconColor = weatherMeta?.color ?? terrainMeta?.color ?? (isGravityChip ? LAB_GRAVITY_COLOR : undefined);
                  const chipCls =
                    chip.scope === "player"
                      ? LAB_CALC_STYLE.playerChip
                      : chip.scope === "opponent"
                        ? LAB_CALC_STYLE.opponentChip
                        : "ce-well text-ce-text";
                  return (
                    <span
                      key={chip.id}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${chipCls}`}
                    >
                      {ChipIcon ? (
                        <ChipIcon className="h-3 w-3 shrink-0" style={{ color: chipIconColor }} aria-hidden="true" />
                      ) : (
                        <span className="text-[9px] font-bold uppercase opacity-75">{chip.prefix}</span>
                      )}
                      <span>{chip.label}</span>
                      <button
                        type="button"
                        onClick={chip.onDismiss}
                        aria-label={`Remove ${chip.prefix} ${chip.label}`}
                        title={`Remove ${chip.label}`}
                        className="cursor-pointer opacity-70 transition hover:opacity-100"
                      >
                        <X className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </span>
                  );
                })}
                {hasActiveModifiers && (
                  <button
                    type="button"
                    onClick={onResetField}
                    title="Reset all field modifiers and crits"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ce-text-muted transition hover:bg-ce-well hover:text-rose-500"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </>
            ) : (
              <span className="text-[11px] text-ce-text-muted">No active modifiers</span>
            )}
          </div>
        </div>

        {/* Inline expanding tray directly beneath the Matchup Ledger — NEVER a modal or backdrop */}
        {isOpen && (
          <div className="border-t border-ce-border p-3">
            {/* Narrow Desktop (lg): 3-column inline grid */}
            <div className="hidden lg:grid grid-cols-[1.05fr_1fr_1fr] gap-3.5">
              <LabGlobalControlsBlock fieldState={fieldState} onPatchField={onPatchField} />
              <LabSideControlsBlock
                sideKey="playerSide"
                side="player"
                title="Your Side"
                sideField={fieldState.playerSide}
                onToggleSideFlag={onToggleSideFlag}
                onSetSpikes={onSetSpikes}
                borderedLeft
              />
              <LabSideControlsBlock
                sideKey="opponentSide"
                side="opponent"
                title="Opp Side"
                sideField={fieldState.opponentSide}
                onToggleSideFlag={onToggleSideFlag}
                onSetSpikes={onSetSpikes}
                borderedLeft
              />
            </div>

            {/* Tablet (sm..md) & Phone (<sm) */}
            <div className="space-y-2.5 lg:hidden">
              {/* Phone (<sm): 3-tab segmented Global | Your Side | Opp Side */}
              <div
                role="tablist"
                aria-label="Field modifier section"
                className="ce-well grid grid-cols-3 rounded-md p-0.5 sm:hidden"
              >
                {([
                  { id: "global" as const, label: "Global", count: globalModCount },
                  { id: "player" as const, label: "Your Side", count: playerModCount },
                  { id: "opponent" as const, label: "Opp Side", count: oppModCount },
                ]).map(({ id, label, count }) => {
                  const selected = mobileSection === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setMobileSection(id)}
                      className={`cursor-pointer rounded py-1 text-[11px] font-semibold transition ${
                        selected
                          ? "border border-ce-border bg-ce-surface text-ce-text"
                          : "border border-transparent text-ce-text-muted"
                      }`}
                    >
                      {label}
                      {count > 0 && <span className="ml-1 text-[10px] tabular-nums">({count})</span>}
                    </button>
                  );
                })}
              </div>

              <div className="sm:hidden">
                {mobileSection === "global" && (
                  <LabGlobalControlsBlock fieldState={fieldState} onPatchField={onPatchField} />
                )}
                {mobileSection === "player" && (
                  <LabSideControlsBlock
                    sideKey="playerSide"
                    side="player"
                    title="Your Side"
                    sideField={fieldState.playerSide}
                    onToggleSideFlag={onToggleSideFlag}
                    onSetSpikes={onSetSpikes}
                  />
                )}
                {mobileSection === "opponent" && (
                  <LabSideControlsBlock
                    sideKey="opponentSide"
                    side="opponent"
                    title="Opp Side"
                    sideField={fieldState.opponentSide}
                    onToggleSideFlag={onToggleSideFlag}
                    onSetSpikes={onSetSpikes}
                  />
                )}
              </div>

              {/* Tablet (sm..md): Global row + 2-column sides */}
              <div className="hidden space-y-3 sm:block">
                <LabGlobalControlsBlock fieldState={fieldState} onPatchField={onPatchField} />
                <div className="grid grid-cols-2 gap-3 border-t border-ce-border pt-3">
                  <LabSideControlsBlock
                    sideKey="playerSide"
                    side="player"
                    title="Your Side"
                    sideField={fieldState.playerSide}
                    onToggleSideFlag={onToggleSideFlag}
                    onSetSpikes={onSetSpikes}
                  />
                  <LabSideControlsBlock
                    sideKey="opponentSide"
                    side="opponent"
                    title="Opp Side"
                    sideField={fieldState.opponentSide}
                    onToggleSideFlag={onToggleSideFlag}
                    onSetSpikes={onSetSpikes}
                    borderedLeft
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function CalcCompactFieldBar({
  fieldState,
  isOpen,
  onSetOpen,
  playerLabel,
  opponentLabel,
  playerSpeed,
  opponentSpeed,
  fasterSide,
  speedBadge,
  activeModifierCount,
  hasActiveModifiers,
  onPatchField,
  onToggleSideFlag,
  onSetSpikes,
  onResetField,
}: CalcCompactFieldBarProps): ReactElement {
  const isLab = useIsLab();
  const desktopWrapRef = useRef<HTMLDivElement>(null);
  const isTabletOrUp = useMediaQuery("(min-width: 1024px)", true);
  const closeField = useCallback(() => onSetOpen(false), [onSetOpen]);

  usePopoverDismiss(!isLab && isOpen && isTabletOrUp, desktopWrapRef, closeField);
  useOverlayHistory(!isLab && isOpen && !isTabletOrUp, closeField);

  const activeChips = useMemo<ActiveModChip[]>(() => {
    const chips: ActiveModChip[] = [];
    if (fieldState.gameType === "Doubles") {
      chips.push({ id: "doubles", scope: "global", prefix: "Mode", label: "Doubles", inlineOnMobile: true, onDismiss: () => onPatchField({ gameType: "Singles" }) });
    }
    if (fieldState.weather !== "") {
      chips.push({ id: "weather", scope: "global", prefix: "Weather", label: fieldState.weather, inlineOnMobile: true, onDismiss: () => onPatchField({ weather: "" }) });
    }
    if (fieldState.terrain !== "None") {
      chips.push({ id: "terrain", scope: "global", prefix: "Terrain", label: fieldState.terrain, onDismiss: () => onPatchField({ terrain: "None" }) });
    }
    if (fieldState.isGravity) {
      chips.push({ id: "gravity", scope: "global", prefix: "Field", label: "Gravity", onDismiss: () => onPatchField({ isGravity: false }) });
    }
    if (fieldState.isCrit) {
      chips.push({ id: "crit", scope: "global", prefix: "Crit", label: "Force All", inlineOnMobile: true, onDismiss: () => onPatchField({ isCrit: false }) });
    }
    const sides: ReadonlyArray<{ sideKey: SideKey; scope: Side; prefix: string }> = [
      { sideKey: "playerSide", scope: "player", prefix: "You" },
      { sideKey: "opponentSide", scope: "opponent", prefix: "Opp" },
    ];
    for (const { sideKey, scope, prefix } of sides) {
      const sf = fieldState[sideKey];
      for (const { key, label } of SIDE_MOD_LABELS) {
        if (sf[key]) {
          chips.push({
            id: `${sideKey}-${key}`,
            scope,
            prefix,
            label,
            inlineOnMobile: sideKey === "opponentSide" && key === "isSR",
            onDismiss: () => onToggleSideFlag(sideKey, key),
          });
        }
      }
      if (sf.spikes > 0) {
        chips.push({
          id: `${sideKey}-spikes`,
          scope,
          prefix,
          label: `${sf.spikes}× Spikes`,
          onDismiss: () => onSetSpikes(sideKey, 0),
        });
      }
    }
    return chips;
  }, [fieldState, onPatchField, onToggleSideFlag, onSetSpikes]);

  const mobileExtraChips = useMemo(() => activeChips.filter((c) => !c.inlineOnMobile), [activeChips]);
  const badgeCount = activeModifierCount + Number(fieldState.isCrit);

  if (isLab) {
    return (
      <LabInlineFieldBar
        fieldState={fieldState}
        isOpen={isOpen}
        onSetOpen={onSetOpen}
        hasActiveModifiers={hasActiveModifiers}
        onPatchField={onPatchField}
        onToggleSideFlag={onToggleSideFlag}
        onSetSpikes={onSetSpikes}
        onResetField={onResetField}
        activeChips={activeChips}
      />
    );
  }

  const compactSpeedText = fasterSide === "player"
    ? `${playerLabel} ${playerSpeed} ▶ ${opponentSpeed} ${opponentLabel}`
    : fasterSide === "opponent"
      ? `${opponentLabel} ${opponentSpeed} ▶ ${playerSpeed} ${playerLabel}`
      : `${playerLabel} = ${opponentLabel} (${playerSpeed})`;

  return (
    <div className="xl:hidden">
      {/* 2-Column Tablet / Medium-Desktop View (Option A: Actionable Bar + Floating 3-Col Popover) */}
      <div ref={desktopWrapRef} className="relative hidden lg:block">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2 shadow-xs transition ${
            isOpen || badgeCount > 0
              ? "border-[var(--ce-calc-player-border,#c7d2fe)]"
              : "border-slate-200"
          }`}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className={`inline-flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${speedBadge.classes}`}>
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{speedBadge.text}</span>
            </div>
            <span className="h-4 w-px shrink-0 bg-slate-200" aria-hidden="true" />
            {activeChips.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeChips.map((chip) => <ActiveModTag key={chip.id} chip={chip} />)}
                {hasActiveModifiers && (
                  <button
                    type="button"
                    onClick={onResetField}
                    title="Reset all field modifiers and crits"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-rose-600"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-slate-400">No active field modifiers</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSetOpen(!isOpen)}
            aria-expanded={isOpen}
            aria-haspopup="dialog"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              isOpen
                ? "border-transparent bg-[var(--ce-calc-player-accent,#4f46e5)] text-white shadow-xs"
                : "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] hover:brightness-95"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Field</span>
            {badgeCount > 0 && (
              <span
                className={`rounded px-1.5 py-0 text-[10px] font-bold tabular-nums ${
                  isOpen
                    ? "bg-white/20 text-white"
                    : "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white"
                }`}
              >
                {badgeCount}
              </span>
            )}
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>

        {isOpen && (
          <div
            role="dialog"
            aria-label="Field conditions"
            className="absolute top-full right-0 left-0 z-30 mt-1.5 rounded-xl border border-[var(--ce-calc-player-border,#c7d2fe)] bg-white p-3 shadow-xl"
          >
            <div className="grid grid-cols-[1.05fr_1fr_1fr] gap-3">
              <GlobalControlsBlock fieldState={fieldState} onPatchField={onPatchField} />
              <SideControlsBlock
                sideKey="playerSide"
                side="player"
                title="Your Side"
                sideField={fieldState.playerSide}
                onToggleSideFlag={onToggleSideFlag}
                onSetSpikes={onSetSpikes}
                borderedLeft
              />
              <SideControlsBlock
                sideKey="opponentSide"
                side="opponent"
                title="Opp Side"
                sideField={fieldState.opponentSide}
                onToggleSideFlag={onToggleSideFlag}
                onSetSpikes={onSetSpikes}
                borderedLeft
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-200 pt-2">
              <span className="text-[11px] text-slate-400">
                {badgeCount > 0 ? `${badgeCount} active field ${badgeCount === 1 ? "modifier" : "modifiers"}` : "Click outside or press Esc to close"}
              </span>
              <div className="flex items-center gap-2">
                {hasActiveModifiers && (
                  <button
                    type="button"
                    onClick={onResetField}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-indigo-600 transition hover:bg-indigo-50 hover:text-indigo-800"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Reset all</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSetOpen(false)}
                  className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile View (Option C: Always-On Quick Strip + Bottom Sheet Drawer) */}
      <div className="lg:hidden">
        <div
          className={`space-y-2 rounded-xl border bg-white p-2.5 shadow-xs ${
            badgeCount > 0 ? "border-[var(--ce-calc-player-border,#c7d2fe)]" : "border-slate-200"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className={`inline-flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${speedBadge.classes}`}>
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate sm:hidden">{compactSpeedText}</span>
              <span className="hidden truncate sm:inline">{speedBadge.text}</span>
            </div>
            <button
              type="button"
              onClick={() => onSetOpen(true)}
              aria-expanded={isOpen}
              aria-haspopup="dialog"
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                isOpen
                  ? "border-transparent bg-[var(--ce-calc-player-accent,#4f46e5)] text-white shadow-xs"
                  : "border-[var(--ce-calc-player-border,#c7d2fe)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)] hover:brightness-95"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>All Field</span>
              {badgeCount > 0 && (
                <span
                  className={`rounded px-1.5 py-0 text-[10px] font-bold tabular-nums ${
                    isOpen ? "bg-white/20 text-white" : "bg-[var(--ce-calc-player-accent,#4f46e5)] text-white"
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
              {(["Singles", "Doubles"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={fieldState.gameType === mode}
                  onClick={() => onPatchField({ gameType: mode })}
                  className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition ${
                    fieldState.gameType === mode
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {mode === "Singles" ? "1v1" : "2v2"}
                </button>
              ))}
            </div>

            <select
              aria-label="Quick weather"
              value={fieldState.weather}
              onChange={(e) => onPatchField({ weather: e.target.value as CalcWeather })}
              className={`cursor-pointer rounded-md border px-2 py-1 text-base sm:text-xs font-semibold focus:border-indigo-500 focus:outline-none ${
                fieldState.weather !== ""
                  ? "border-[var(--ce-calc-player-accent,#4f46e5)] bg-[var(--ce-calc-player-soft,#eef2ff)] text-[var(--ce-calc-player-text,#4338ca)]"
                  : "border-slate-200 bg-slate-50 text-slate-700"
              }`}
            >
              <option value="">Weather</option>
              {WEATHER_OPTIONS.filter((w) => w.value !== "").map((w) => (
                <option key={w.value} value={w.value}>{w.label}</option>
              ))}
            </select>

            <button
              type="button"
              aria-pressed={fieldState.opponentSide.isSR}
              onClick={() => onToggleSideFlag("opponentSide", "isSR")}
              className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-semibold transition ${
                fieldState.opponentSide.isSR
                  ? SIDE_STYLE.opponent.toggleOn
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white"
              }`}
            >
              Opp SR
            </button>

            <button
              type="button"
              aria-pressed={fieldState.isCrit}
              onClick={() => onPatchField({ isCrit: !fieldState.isCrit })}
              className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-semibold transition ${
                fieldState.isCrit
                  ? "border-amber-400 bg-amber-100 text-amber-900 shadow-2xs"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white"
              }`}
            >
              Crit
            </button>

            {hasActiveModifiers && (
              <button
                type="button"
                onClick={onResetField}
                title="Reset all field modifiers"
                className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-rose-600"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {mobileExtraChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
              {mobileExtraChips.map((chip) => <ActiveModTag key={chip.id} chip={chip} />)}
            </div>
          )}
        </div>

        <ModalShell
          isOpen={isOpen && !isTabletOrUp}
          onClose={closeField}
          escapeOptions={{ exclusive: true }}
          ariaLabel="Field and side modifiers"
          maxWidthClass="max-w-md"
          backdropClassName="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/55 p-0 sm:items-center sm:p-3 sm:backdrop-blur-[1px] lg:hidden"
          bodyClassName="flex-1 space-y-3 overflow-y-auto overscroll-contain p-3.5"
          header={(
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[var(--ce-calc-player-text,#4338ca)]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">Field &amp; Side Modifiers</h3>
                {badgeCount > 0 && (
                  <span className="rounded bg-[var(--ce-calc-player-soft,#eef2ff)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ce-calc-player-text,#4338ca)] tabular-nums">
                    {badgeCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {hasActiveModifiers && (
                  <button
                    type="button"
                    onClick={onResetField}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeField}
                  aria-label="Close field modifiers"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}
        >
          <GlobalControlsBlock fieldState={fieldState} onPatchField={onPatchField} />

          <div className="border-t border-slate-200 pt-2.5">
            <SideControlsBlock
              sideKey="playerSide"
              side="player"
              title="Your Side"
              sideField={fieldState.playerSide}
              onToggleSideFlag={onToggleSideFlag}
              onSetSpikes={onSetSpikes}
            />
          </div>

          <div className="border-t border-slate-200 pt-2.5">
            <SideControlsBlock
              sideKey="opponentSide"
              side="opponent"
              title="Opp Side"
              sideField={fieldState.opponentSide}
              onToggleSideFlag={onToggleSideFlag}
              onSetSpikes={onSetSpikes}
            />
          </div>
        </ModalShell>
      </div>
    </div>
  );
}
