import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type MouseEventHandler, type ReactElement, type ReactNode, type RefObject, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import { Lock, Search, Unlock, X } from "lucide-react";
import { clampInt, STAT_KEYS, STAT_LABELS, STAT_SHORT_LABELS, type StatKey } from "../data/stats";
import type { PokemonEntry, StatSpread } from "../types/bundle";
import type { LockableEncounterField } from "../types/run";
import { PokemonBoxIcon } from "./PokemonSprite";

export const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 lab:focus-visible:ring-[var(--ce-accent)]";
export const INPUT_CLASS = "ce-input";
export const SELECT_CLASS = "ce-input px-2.5";

export function ViewLoadingFallback({ label = "Loading…" }: { label?: string }): ReactElement {
  return <div className="py-10 text-center text-sm text-slate-500">{label}</div>;
}

export function Card({
  as: Tag = "section",
  title,
  headerRight,
  compact = false,
  className = "",
  onClick,
  children,
}: {
  as?: "section" | "div" | "article" | "header";
  title?: ReactNode;
  headerRight?: ReactNode;
  compact?: boolean;
  className?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  children: ReactNode;
}): ReactElement {
  return (
    <Tag onClick={onClick} className={`ce-sheet ${compact ? "p-3 sm:p-4" : "p-4 sm:p-5"} ${className}`}>
      {(title || headerRight) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold text-slate-900 lab:text-[var(--ce-text)]">{title}</h2>}
          {headerRight}
        </div>
      )}
      {children}
    </Tag>
  );
}

export function NotFoundCard({ entityLabel, slug, gameName }: { entityLabel: string; slug: string; gameName: string }): ReactElement {
  return (
    <div className="ce-sheet mx-auto max-w-4xl p-8 text-center">
      <h1 className="text-lg font-semibold text-slate-900 lab:text-[var(--ce-text)]">{entityLabel} not found</h1>
      <p className="mt-1 text-sm text-slate-500 lab:text-[var(--ce-text-muted)]">Could not find <code className="font-mono">{slug}</code> in {gameName}.</p>
    </div>
  );
}

const PILL_TONES = {
  indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  rose: "border-rose-200 bg-rose-50 text-rose-700",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
  neutral: "border-slate-200 bg-slate-50 text-slate-600",
} as const;

export type StatusPillTone = keyof typeof PILL_TONES;

export function StatusPill({
  tone = "slate", size = "sm", title, className = "", children,
}: {
  tone?: StatusPillTone; size?: "xs" | "sm"; title?: string; className?: string; children: ReactNode;
}): ReactElement {
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-md border font-semibold ${PILL_TONES[tone]} ${size === "xs" ? "px-1.5 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"} ${className}`}>
      {children}
    </span>
  );
}

export function PokemonChip({
  pokemon, label, sublabel, active = false,
  activeClass = "ce-chip-active",
  idleClass = "ce-chip-idle",
  badge, onClick, title, className = "",
}: {
  pokemon?: Pick<PokemonEntry, "id" | "display_name"> & { species_slug?: string };
  label: string; sublabel?: ReactNode; active?: boolean; activeClass?: string; idleClass?: string;
  badge?: ReactNode; onClick?: () => void; title?: string; className?: string;
}): ReactElement {
  return (
    <button
      type="button" onClick={onClick} title={title}
      className={`ce-btn-secondary min-w-0 cursor-pointer justify-start px-2 py-1.5 text-left ${FOCUS_RING} ${active ? activeClass : idleClass} ${className}`}
    >
      {pokemon && <PokemonBoxIcon pokemon={pokemon} className="h-7 w-8 -my-1 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {sublabel && <span className="flex items-center gap-1 text-[11px] font-normal text-slate-400 lab:text-[var(--ce-text-muted)]">{sublabel}</span>}
      </span>
      {badge}
    </button>
  );
}

export function SearchFilterBar({
  value, onChange, placeholder = "Filter...", ariaLabel, id, inputRef, onFocus, onKeyDown,
  clearLabel = "Clear filter", className = "", inputClassName = "",
}: {
  value: string; onChange: (value: string) => void; placeholder?: string; ariaLabel?: string; id?: string;
  inputRef?: RefObject<HTMLInputElement | null>; onFocus?: () => void; onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  clearLabel?: string; className?: string; inputClassName?: string;
}): ReactElement {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 lab:text-[var(--ce-text-muted)]" aria-hidden="true" />
      <input
        ref={inputRef} id={id} type="text" enterKeyHint="search" value={value} onFocus={onFocus}
        onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
        placeholder={placeholder} aria-label={ariaLabel ?? placeholder}
        className={`ce-input py-1.5 pr-10 pl-8 text-base sm:pr-7 sm:text-xs ${inputClassName}`}
      />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label={clearLabel} className="ce-btn-ghost absolute top-1/2 right-0 min-h-[40px] min-w-[40px] -translate-y-1/2 p-1.5 sm:right-1.5 sm:min-h-0 sm:min-w-0 sm:p-0.5">
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  activeClass?: string;
  title?: string;
}

export function SegmentedControl<T extends string>({
  label, ariaLabel, value, options, onChange, gridCols, fullWidth = false, compact = false, className = "",
}: {
  label?: string; ariaLabel?: string; value: T; options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void; gridCols?: number; fullWidth?: boolean; compact?: boolean; className?: string;
}): ReactElement {
  const cols = gridCols ?? (fullWidth ? undefined : options.length);
  const layout = gridCols || !fullWidth
    ? cols ? `grid gap-0.5 ${cols === 2 ? "grid-cols-2" : cols === 3 ? "grid-cols-3" : "grid-cols-4"}` : "inline-flex items-center"
    : "flex w-full items-center";

  const control = (
    <div role="group" aria-label={ariaLabel ?? label} className={`ce-well ce-segmented-track ${layout} p-0.5 ${className}`}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value || "empty"} type="button" title={opt.title} aria-pressed={active} onClick={() => onChange(opt.value)}
            className={`${fullWidth && !gridCols ? "flex-1" : ""} cursor-pointer truncate rounded-md font-medium transition lab:duration-[var(--ce-dur-micro)] lab:ease-[var(--ce-ease-micro)] ${
              compact ? "px-1.5 py-1 text-[11px]" : "min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs"
            } ${active ? (opt.activeClass ?? "ce-segmented-active") : "border border-transparent text-slate-600 hover:text-slate-900 lab:text-[var(--ce-text-muted)] lab:hover:text-[var(--ce-text)]"}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );

  return label ? (
    <div>
      <span className="mb-1.5 block text-xs font-medium text-slate-700">{label}</span>
      {control}
    </div>
  ) : control;
}

export function SelectField({
  id, label, ariaLabel, value, onChange, headerExtra, tooltip,
  labelClassName = "text-xs font-semibold tracking-wide text-slate-600 uppercase",
  selectClassName = SELECT_CLASS, className = "", children,
}: {
  id?: string; label: string; ariaLabel?: string; value: string; onChange: (value: string) => void;
  headerExtra?: ReactNode; tooltip?: { heading?: string; text?: string | null };
  labelClassName?: string; selectClassName?: string; className?: string; children: ReactNode;
}): ReactElement {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const selectEl = (
    <select id={fieldId} aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} className={selectClassName}>
      {children}
    </select>
  );
  return (
    <div className={className}>
      <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
        <label htmlFor={fieldId} className={labelClassName}>{label}</label>
        {headerExtra}
      </div>
      {tooltip ? (
        <HoverTooltip heading={tooltip.heading} text={tooltip.text} className="w-full">
          {selectEl}
        </HoverTooltip>
      ) : selectEl}
    </div>
  );
}

export function getStatBarColor(value: number): string {
  return value < 30 ? "bg-red-500" : value < 60 ? "bg-orange-500" : value < 90 ? "bg-amber-400" : value < 120 ? "bg-lime-500" : value < 150 ? "bg-emerald-500" : "bg-cyan-500";
}

/**
 * Returns solid background, border, and high-contrast text classes for a Base Stat Total badge.
 * Uses `< 300 / 300–349 / 350–449 / 450–499 / 500–599 / 600+` so final evolutions and pseudo-legendaries
 * align with the 6-tier PokémonDB palette instead of a flat `6×` single-stat scale.
 */
export function getBstBadgeClass(bst: number): string {
  if (bst < 300) return "border-black/15 bg-red-600 text-white";
  if (bst < 350) return "border-black/15 bg-orange-500 text-[#0f172a]";
  if (bst < 450) return "border-black/15 bg-amber-400 text-[#0f172a]";
  if (bst < 500) return "border-black/15 bg-lime-500 text-[#0f172a]";
  if (bst < 600) return "border-black/15 bg-emerald-500 text-[#0f172a]";
  return "border-black/15 bg-cyan-500 text-[#0f172a]";
}

export function StatBar({ label, value, max = 180, colorClass, labelClassName = "text-slate-600", compact = false }: {
  label: string; value: number; max?: number; colorClass?: string; labelClassName?: string; compact?: boolean;
}): ReactElement {
  const color = colorClass ?? getStatBarColor(value);
  const pct = Math.min(100, Math.max(compact ? 3 : 2, Math.round((value / max) * 100)));
  return (
    <div className={compact ? "flex items-center gap-1.5 text-[11px] leading-none" : "flex items-center gap-2 text-xs"}>
      <span className={`${compact ? "w-7" : "w-20"} shrink-0 font-medium ${labelClassName}`}>{label}</span>
      <span className={`${compact ? "w-6" : "w-8"} shrink-0 text-right font-mono font-semibold text-slate-900 tabular-nums`}>{value}</span>
      <div className={compact ? "h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/70" : "h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100"}>
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function BufferedNumberInput({ value, min, max, fallback, onCommit, ariaLabel, placeholder, className }: {
  value: number; min: number; max: number; fallback: number; onCommit: (value: number) => void;
  ariaLabel: string; placeholder?: string; className: string;
}): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (raw: string): void => {
    const t = raw.trim();
    if (!t) { if (fallback !== value) onCommit(fallback); return; }
    const p = Number.parseInt(t, 10);
    const next = Number.isNaN(p) ? fallback : clampInt(p, min, max);
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number" inputMode="numeric" min={min} max={max} aria-label={ariaLabel} placeholder={placeholder}
      value={draft ?? String(value)} onFocus={() => setDraft(String(value))}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (/^-?\d+$/.test(raw.trim())) {
          const p = Number.parseInt(raw.trim(), 10);
          if (p >= min && p <= max && p !== value) onCommit(p);
        }
      }}
      onBlur={() => { if (draft !== null) { commit(draft); setDraft(null); } }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={className}
    />
  );
}

export function StatSpreadEditor({
  ivs,
  evs,
  onChangeIv,
  onChangeEv,
  onPresetIvs,
  onResetEvs,
  ariaPrefix = "",
  shortLabels = true,
}: {
  ivs: StatSpread;
  evs: StatSpread;
  onChangeIv: (stat: StatKey, v: number) => void;
  onChangeEv: (stat: StatKey, v: number) => void;
  onPresetIvs?: (spread: StatSpread) => void;
  onResetEvs?: () => void;
  ariaPrefix?: string;
  shortLabels?: boolean;
}): ReactElement {
  const totalEvs = STAT_KEYS.reduce((sum, k) => sum + evs[k], 0);
  const evPct = Math.min(100, Math.round((totalEvs / 510) * 100));
  const evOver = totalEvs > 510;
  const presetBtnCls = "ce-btn-secondary min-h-[32px] rounded px-2 py-0.5 text-[10px] leading-none sm:min-h-0 sm:px-1.5";

  return (
    <div className="space-y-1.5">
      <div className="ce-well space-y-1 px-2 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center rounded border border-emerald-300/80 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-emerald-700 uppercase">EVs</span>
            <span className="text-[10px] text-slate-500 lab:text-[var(--ce-text-muted)]">0–252</span>
            <div className="h-1 w-14 overflow-hidden rounded-xs bg-slate-200 lab:bg-[var(--ce-border)]" aria-hidden="true">
              <div className={`h-full transition-all ${evOver ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${evPct}%` }} />
            </div>
          </div>
          {onResetEvs && <button type="button" onClick={onResetEvs} className={presetBtnCls}>0 EVs</button>}
        </div>
        <div className="grid grid-cols-3 gap-1 sm:grid-cols-6">
          {STAT_KEYS.map((stat) => {
            const lbl = shortLabels ? STAT_SHORT_LABELS[stat] : STAT_LABELS[stat];
            return (
              <div key={stat} className="space-y-0.5 text-center">
                <span className="block text-[9.5px] font-semibold leading-none text-slate-500 lab:text-[var(--ce-text-muted)]">{lbl}</span>
                <BufferedNumberInput
                  value={evs[stat]} min={0} max={252} fallback={0} onCommit={(val) => onChangeEv(stat, val)}
                  ariaLabel={`${ariaPrefix ? `${ariaPrefix} ` : ""}${lbl} EV`} placeholder="0"
                  className="ce-input rounded border-emerald-300/70 px-1 py-0.5 text-center font-mono text-base font-medium focus:border-emerald-500 sm:min-h-0 sm:text-[11px]"
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="ce-well space-y-1 px-2 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center rounded border border-indigo-300/80 bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-indigo-700 uppercase">IVs</span>
            <span className="text-[10px] text-slate-500 lab:text-[var(--ce-text-muted)]">0–31</span>
          </div>
          {onPresetIvs && (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => onPresetIvs({ hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 })} className={presetBtnCls}>All 31</button>
              <button type="button" onClick={() => onPresetIvs({ hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 })} className={presetBtnCls}>All 0</button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1 sm:grid-cols-6">
          {STAT_KEYS.map((stat) => {
            const lbl = shortLabels ? STAT_SHORT_LABELS[stat] : STAT_LABELS[stat];
            return (
              <div key={stat} className="space-y-0.5 text-center">
                <span className="block text-[9.5px] font-semibold leading-none text-slate-500 lab:text-[var(--ce-text-muted)]">{lbl}</span>
                <BufferedNumberInput
                  value={ivs[stat]} min={0} max={31} fallback={0} onCommit={(val) => onChangeIv(stat, val)}
                  ariaLabel={`${ariaPrefix ? `${ariaPrefix} ` : ""}${lbl} IV`} placeholder="0"
                  className="ce-input rounded border-indigo-300/70 px-1 py-0.5 text-center font-mono text-base font-medium focus:border-indigo-500 sm:min-h-0 sm:text-[11px]"
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ToggleSwitch({ checked, onChange, ariaLabel }: { checked: boolean; onChange: (next: boolean) => void; ariaLabel?: string }): ReactElement {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={ariaLabel} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition ${FOCUS_RING} ${checked ? "bg-[var(--ce-accent)]" : "bg-slate-300"}`}
    >
      <span className={`h-4 w-4 rounded-full bg-[#ffffff] shadow transition-transform ${checked ? "translate-x-4" : "translate-x-0"}`} />
    </button>
  );
}

export const LOCKABLE_FIELD_LABELS: Readonly<Record<LockableEncounterField, string>> = {
  pokemonSlug: "Species",
  nickname: "Nickname",
  level: "Level",
  ability: "Ability",
  nature: "Nature",
  heldItem: "Held item",
  moves: "Moves",
  ivs: "IVs",
  evs: "EVs",
};

export function FieldLockButton({
  field,
  locked,
  onToggle,
  compact = false,
}: {
  field: LockableEncounterField;
  locked: boolean;
  onToggle?: (nextLocked: boolean) => void;
  compact?: boolean;
}): ReactElement | null {
  const label = LOCKABLE_FIELD_LABELS[field];
  if (!locked && !onToggle) return null;
  if (!locked) {
    return (
      <button
        type="button"
        onClick={() => onToggle?.(true)}
        title={`Lock ${label.toLowerCase()} so save imports won't overwrite it`}
        aria-label={`Lock ${label}`}
        className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-transparent text-slate-400 transition hover:border-slate-200 hover:bg-slate-100 hover:text-slate-600 ${compact ? "px-1 py-0.5 text-[10px]" : "px-1.5 py-0.5 text-[11px]"} ${FOCUS_RING}`}
      >
        <Unlock className="h-3 w-3" aria-hidden="true" />
      </button>
    );
  }
  const cls = `inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 font-semibold text-amber-800 ${compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"}`;
  if (!onToggle) {
    return (
      <span className={cls} title={`${label} is locked from save imports`}>
        <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
        <span>Locked</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onToggle(false)}
      title={`${label} is locked from save imports — click to unlock`}
      aria-label={`Unlock ${label}`}
      className={`${cls} cursor-pointer transition hover:border-amber-400 hover:bg-amber-100 ${FOCUS_RING}`}
    >
      <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span>Locked</span>
    </button>
  );
}

export function NatureIcon({ className = "h-3 w-3" }: { className?: string }): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12,22q-1.82-0.23-3.63-0.99q-1.8-0.76-3.21-2.19t-2.29-3.6T2,10V9H3Q4.28,9 5.63,9.32T8.15,10.3q0.3-2.15 1.36-4.41T12,2q1.43,1.63 2.49,3.89t1.36,4.41q1.18-0.65 2.52-0.97Q19.73,9 21,9h1v1q0,3.05-0.88,5.23t-2.29,3.6t-3.2,2.19T12,22Zm-0.05-2.05q-0.28-4.15-2.46-6.28T4.05,11.05q0.28,4.28 2.54,6.38q2.26,2.1 5.36,2.52ZM12,13.6q0.38-0.55 0.91-1.14q0.54-0.59 1.04-1.01q-0.05-1.43-0.56-2.97T12,5.45q-0.88,1.48-1.39,3.03t-0.56,2.97q0.5,0.43 1.05,1.01T12,13.6Zm1.95,5.9q0.92-0.3 1.92-0.88t1.86-1.56t1.48-2.46t0.74-3.55q-2.35,0.35-4.13,1.56T13.1,15.7q0.3,0.8 0.51,1.75t0.34,2.05ZM12,13.6Zm1.95,5.9Zm-2,0.45ZM13.1,15.7ZM12,22Z" />
    </svg>
  );
}

export function HoverTooltip({
  heading,
  text,
  children,
  className = "",
  disabled = false,
}: {
  heading?: string;
  text?: string | null;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}): ReactElement {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const openedByTouchRef = useRef(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const trimmed = text?.trim() ?? "";

  const clearLongPressTimer = (): void => {
    if (longPressTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPressTimer, []);

  useEffect(() => {
    if (!disabled) return;
    clearLongPressTimer();
    openedByTouchRef.current = false;
    setPos(null);
  }, [disabled]);

  useEffect(() => {
    if (!pos || !openedByTouchRef.current) return;
    const dismiss = (): void => {
      openedByTouchRef.current = false;
      setPos(null);
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [pos]);

  if (!trimmed) return <>{children}</>;

  const show = (): void => {
    if (disabled) return;
    const el = anchorRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const halfWidth = 136;
    const left = Math.min(Math.max(rect.left + rect.width / 2, halfWidth), Math.max(halfWidth, window.innerWidth - halfWidth));
    const below = rect.top < 96;
    setPos({ left, top: below ? rect.bottom + 6 : rect.top - 6, below });
  };
  const hide = (): void => {
    openedByTouchRef.current = false;
    setPos(null);
  };

  const handleFocus = (e: FocusEvent<HTMLSpanElement>): void => {
    try {
      if (e.target.matches(":focus-visible")) show();
    } catch {
      show();
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLSpanElement>): void => {
    if (disabled || e.touches.length !== 1 || typeof window === "undefined") return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    suppressClickRef.current = false;
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      suppressClickRef.current = true;
      openedByTouchRef.current = true;
      show();
    }, 380);
  };

  const handleTouchMove = (e: TouchEvent<HTMLSpanElement>): void => {
    if (!touchStartRef.current || longPressTimerRef.current === null || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (Math.hypot(touch.clientX - touchStartRef.current.x, touch.clientY - touchStartRef.current.y) > 10) {
      clearLongPressTimer();
    }
  };

  const handleTouchEnd = (): void => {
    clearLongPressTimer();
    touchStartRef.current = null;
    if (suppressClickRef.current && typeof window !== "undefined") {
      window.setTimeout(() => { suppressClickRef.current = false; }, 400);
    }
  };

  const handleClickCapture = (e: MouseEvent<HTMLSpanElement>): void => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const handleContextMenu = (e: MouseEvent<HTMLSpanElement>): void => {
    if (openedByTouchRef.current || longPressTimerRef.current !== null) {
      e.preventDefault();
    }
  };

  return (
    <span
      ref={anchorRef}
      data-tooltip-trigger
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={handleFocus}
      onBlur={hide}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onClickCapture={handleClickCapture}
      onContextMenu={handleContextMenu}
      className={`inline-flex max-w-full [-webkit-touch-callout:none] ${className}`}
    >
      {children}
      {pos && !disabled && typeof document !== "undefined" && createPortal(
        <div
          role="tooltip"
          style={{ left: pos.left, top: pos.top }}
          className={`ce-floating pointer-events-none fixed z-[70] w-max max-w-[260px] -translate-x-1/2 rounded-lg px-2.5 py-1.5 text-left text-[11px] leading-snug text-slate-700 lab:text-[var(--ce-text-muted)] ${pos.below ? "" : "-translate-y-full"}`}
        >
          {heading && <div className="mb-0.5 font-bold text-slate-900 lab:text-[var(--ce-text)]">{heading}</div>}
          <div>{trimmed}</div>
        </div>,
        document.body,
      )}
    </span>
  );
}

const NO_ADDITIONAL_EFFECT_RE = /^Inflicts regular damage with no additional effect\.?$/i;

export function formatMoveTooltip(
  moveName: string,
  move?: { power?: number | null; accuracy?: number | null; pp?: number | null; priority?: number | null; short_effect?: string | null },
): { heading: string; text: string | null } {
  const stats = move
    ? [
        move.power != null ? `Pow ${move.power}` : null,
        move.accuracy != null ? `Acc ${move.accuracy}%` : "Acc —",
        move.pp != null ? `PP ${move.pp}` : null,
      ].filter(Boolean).join(" · ")
    : "";
  const priorityLabel = move?.priority != null && move.priority !== 0
    ? `${move.priority > 0 ? "+" : ""}${move.priority} Priority`
    : "";
  const rawEffect = move?.short_effect?.trim() || "";
  const secondaryEffect = priorityLabel && NO_ADDITIONAL_EFFECT_RE.test(rawEffect) ? "" : rawEffect;
  const description = priorityLabel
    ? (secondaryEffect ? `${priorityLabel}. ${secondaryEffect}` : priorityLabel)
    : rawEffect;
  return {
    heading: description && stats ? `${moveName} · ${stats}` : moveName,
    text: description || stats || null,
  };
}
