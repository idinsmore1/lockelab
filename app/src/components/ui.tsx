import { useId, useState, type KeyboardEvent, type MouseEventHandler, type ReactElement, type ReactNode, type RefObject } from "react";
import { Lock, Search, Unlock, X } from "lucide-react";
import { clampInt, STAT_KEYS, STAT_LABELS, STAT_SHORT_LABELS, type StatKey } from "../data/stats";
import type { PokemonEntry, StatSpread } from "../types/bundle";
import type { LockableEncounterField } from "../types/run";
import { PokemonBoxIcon } from "./PokemonSprite";

export const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
export const INPUT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";
export const SELECT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-base sm:text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";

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
    <Tag onClick={onClick} className={`rounded-xl border border-slate-200 bg-white shadow-xs ${compact ? "p-3 sm:p-4" : "p-4 sm:p-5"} ${className}`}>
      {(title || headerRight) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold text-slate-900">{title}</h2>}
          {headerRight}
        </div>
      )}
      {children}
    </Tag>
  );
}

export function NotFoundCard({ entityLabel, slug, gameName }: { entityLabel: string; slug: string; gameName: string }): ReactElement {
  return (
    <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-lg font-semibold text-slate-900">{entityLabel} not found</h1>
      <p className="mt-1 text-sm text-slate-500">Could not find <code className="font-mono">{slug}</code> in {gameName}.</p>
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
  activeClass = "border-indigo-600 bg-indigo-50 text-indigo-900",
  idleClass = "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50",
  badge, onClick, title, className = "",
}: {
  pokemon?: Pick<PokemonEntry, "id" | "display_name"> & { species_slug?: string };
  label: string; sublabel?: ReactNode; active?: boolean; activeClass?: string; idleClass?: string;
  badge?: ReactNode; onClick?: () => void; title?: string; className?: string;
}): ReactElement {
  return (
    <button
      type="button" onClick={onClick} title={title}
      className={`inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-xs font-medium transition ${FOCUS_RING} ${active ? activeClass : idleClass} ${className}`}
    >
      {pokemon && <PokemonBoxIcon pokemon={pokemon} className="h-7 w-8 -my-1 -translate-y-0.5 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {sublabel && <span className="flex items-center gap-1 text-[11px] font-normal text-slate-400">{sublabel}</span>}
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
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
      <input
        ref={inputRef} id={id} type="text" enterKeyHint="search" value={value} onFocus={onFocus}
        onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
        placeholder={placeholder} aria-label={ariaLabel ?? placeholder}
        className={`w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-7 pl-8 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none ${inputClassName}`}
      />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label={clearLabel} className="absolute top-1/2 right-1.5 -translate-y-1/2 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-600">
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
    <div role="group" aria-label={ariaLabel ?? label} className={`${layout} rounded-lg border border-slate-200 bg-slate-100 p-0.5 ${className}`}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value || "empty"} type="button" title={opt.title} aria-pressed={active} onClick={() => onChange(opt.value)}
            className={`${fullWidth && !gridCols ? "flex-1" : ""} cursor-pointer truncate rounded-md font-medium transition ${
              compact ? "px-1.5 py-1 text-[11px]" : "min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs"
            } ${active ? (opt.activeClass ?? "bg-white font-semibold text-indigo-700 shadow-2xs") : "text-slate-600 hover:text-slate-900"}`}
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
  id, label, ariaLabel, value, onChange, headerExtra,
  labelClassName = "text-xs font-semibold tracking-wide text-slate-600 uppercase",
  selectClassName = SELECT_CLASS, className = "", children,
}: {
  id?: string; label: string; ariaLabel?: string; value: string; onChange: (value: string) => void;
  headerExtra?: ReactNode; labelClassName?: string; selectClassName?: string; className?: string; children: ReactNode;
}): ReactElement {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={className}>
      <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
        <label htmlFor={fieldId} className={labelClassName}>{label}</label>
        {headerExtra}
      </div>
      <select id={fieldId} aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} className={selectClassName}>
        {children}
      </select>
    </div>
  );
}

export function StatBar({ label, value, max = 180, colorClass, labelClassName = "text-slate-600" }: {
  label: string; value: number; max?: number; colorClass?: string; labelClassName?: string;
}): ReactElement {
  const color = colorClass ?? (value < 30 ? "bg-red-500" : value < 60 ? "bg-orange-500" : value < 90 ? "bg-amber-400" : value < 120 ? "bg-lime-500" : value < 150 ? "bg-emerald-500" : "bg-cyan-500");
  const pct = Math.min(100, Math.max(2, Math.round((value / max) * 100)));
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className={`w-20 shrink-0 font-medium ${labelClassName}`}>{label}</span>
      <span className="w-8 shrink-0 text-right font-mono font-semibold text-slate-900 tabular-nums">{value}</span>
      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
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
  const presetBtnCls = "cursor-pointer rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700";

  return (
    <div className="space-y-1.5">
      <div className="space-y-1 rounded-md border border-slate-200/80 bg-white/70 px-2 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center rounded border border-emerald-300/80 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-emerald-700 uppercase">EVs</span>
            <span className="text-[10px] text-slate-500">0–252</span>
            <div className="h-1 w-14 overflow-hidden rounded-xs bg-slate-200" aria-hidden="true">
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
                <span className="block text-[9.5px] font-semibold leading-none text-slate-500">{lbl}</span>
                <BufferedNumberInput
                  value={evs[stat]} min={0} max={252} fallback={0} onCommit={(val) => onChangeEv(stat, val)}
                  ariaLabel={`${ariaPrefix ? `${ariaPrefix} ` : ""}${lbl} EV`} placeholder="0"
                  className="w-full rounded border border-emerald-300/70 bg-white px-1 py-0.5 text-center font-mono text-base sm:text-[11px] font-medium text-slate-800 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-1 rounded-md border border-slate-200/80 bg-white/70 px-2 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center rounded border border-indigo-300/80 bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-bold leading-none tracking-wide text-indigo-700 uppercase">IVs</span>
            <span className="text-[10px] text-slate-500">0–31</span>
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
                <span className="block text-[9.5px] font-semibold leading-none text-slate-500">{lbl}</span>
                <BufferedNumberInput
                  value={ivs[stat]} min={0} max={31} fallback={0} onCommit={(val) => onChangeIv(stat, val)}
                  ariaLabel={`${ariaPrefix ? `${ariaPrefix} ` : ""}${lbl} IV`} placeholder="0"
                  className="w-full rounded border border-indigo-300/70 bg-white px-1 py-0.5 text-center font-mono text-base sm:text-[11px] font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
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
  const cls = `inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 font-semibold text-amber-800 ${compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"}`;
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
