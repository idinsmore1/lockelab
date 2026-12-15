import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, RotateCcw, SlidersHorizontal, X, Zap } from "lucide-react";
import type { CalcFieldState, CalcSideField, CalcTerrain, CalcWeather } from "../data/calcState";
import { SegmentedControl } from "./ui";

type Side = "player" | "opponent";
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;

const WEATHER_OPTIONS: ReadonlyArray<{ value: CalcWeather; label: string }> = [
  { value: "", label: "Weather: None" },
  { value: "Sun", label: "Sun" },
  { value: "Rain", label: "Rain" },
  { value: "Sand", label: "Sand" },
  { value: "Hail", label: "Hail" },
  { value: "Snow", label: "Snow" },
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
          className={`w-full min-w-0 cursor-pointer rounded-md border px-2 py-1 text-xs font-medium focus:border-indigo-500 focus:outline-none ${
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
          className={`w-full min-w-0 cursor-pointer rounded-md border px-2 py-1 text-xs font-medium focus:border-indigo-500 focus:outline-none ${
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
  const desktopWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const isMobileModal = !desktopWrapRef.current || desktopWrapRef.current.offsetParent === null;
    const prevOverflow = isMobileModal ? document.body.style.overflow : null;
    if (isMobileModal) document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSetOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (desktopWrapRef.current && desktopWrapRef.current.offsetParent !== null && !desktopWrapRef.current.contains(e.target as Node)) {
        onSetOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      if (prevOverflow !== null) document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [isOpen, onSetOpen]);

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
              className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-semibold focus:border-indigo-500 focus:outline-none ${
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

        {isOpen && typeof document !== "undefined" && createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Field and side modifiers"
            onClick={(e) => { if (e.target === e.currentTarget) onSetOpen(false); }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[1px] lg:hidden"
          >
            <div className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-[var(--ce-calc-player-border,#c7d2fe)] bg-white shadow-2xl">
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
                    onClick={() => onSetOpen(false)}
                    aria-label="Close field modifiers"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <span>Done</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 overflow-y-auto p-3.5">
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
              </div>
            </div>
          </div>,
          document.body,
        )}
      </div>
    </div>
  );
}
