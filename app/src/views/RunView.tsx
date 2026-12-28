import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { Dna, Pencil, Plus, RefreshCw, Skull, SlidersHorizontal, X } from "lucide-react";
import { PokemonBoxIcon } from "../components/PokemonSprite";
import { RunCompletionBanner } from "../components/RunCompletionBanner";
import { Card, FOCUS_RING, INPUT_CLASS, SearchFilterBar, SegmentedControl, StatusPill } from "../components/ui";
import { type DerivedDexIndex } from "../data/dex";
import { getNextEvolutions } from "../data/evolutions";
import { normalizeSlug } from "../data/format";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useRunActions } from "../state/runStore";
import { useIsCompact, useIsLab } from "../state/settingsStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID, isStarterLocationId, STARTER_LOCATION_ID,
  type CustomLocation, type EncounterRecord, type PokemonStatus, type RunState, type TabKind,
} from "../types/run";

const EvolutionModal = lazy(() => import("../components/RosterInspectorCard").then((m) => ({ default: m.EvolutionModal })));

export interface RunViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenInRoster?: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onAddCustomLocation: (location: CustomLocation) => void;
  onRemoveCustomLocation: (locationId: string) => void;
  onOpenHallOfFame?: () => void;
  onOpenHallOfFameModal?: () => void;
  onOpenSaveImport?: () => void;
  onQuickResyncSave?: () => void;
  linkedSaveFileName?: string | null;
}

interface EncounterRowItem {
  locationId: string; locationName: string; isStarter: boolean;
  hasBundleLocation: boolean; isCustomAdded: boolean; record: EncounterRecord | undefined;
}
interface EncounterRowView {
  row: EncounterRowItem; record: EncounterRecord | undefined; pokemon: PokemonEntry | undefined;
  canEvolve: boolean; speciesDisplay: string; trimmedNickname: string;
}
interface EncounterRowCallbacks {
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onOpenInRoster?: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void;
  onRemoveCustomLocation: (locationId: string) => void;
  onSetPokemonStatus: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onOpenEvolveModal: (locationId: string) => void;
  onOpenSetModal: (locationId: string) => void;
}
const NO_CUSTOM_LOCATIONS: CustomLocation[] = [];
const ENCOUNTER_FILTER_OPTIONS = [
  { value: "story", label: "Story order", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "open", label: "Open only", activeClass: "bg-indigo-600 text-white shadow-xs" },
] as const;

const LAB_ENCOUNTER_FILTER_OPTIONS = [
  { value: "story", label: "Story order" },
  { value: "open", label: "Open only" },
] as const;

interface LabStatusMeta {
  label: string;
  chipClass: string;
  barColor: string;
  srPrefix?: string;
}

function getLabStatusMeta(record: EncounterRecord | undefined): LabStatusMeta {
  if (!record) {
    return {
      label: "Open",
      chipClass: "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)]",
      barColor: "var(--ce-border)",
    };
  }
  if (record.outcome === "missed") {
    return {
      label: "Missed",
      chipClass: "border-amber-300/80 bg-amber-500/12 text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300",
      barColor: "#d97706",
    };
  }
  if (record.outcome === "skipped") {
    return {
      label: "Skipped",
      chipClass: "border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)]",
      barColor: "var(--ce-border)",
    };
  }
  if (record.status === "party") {
    return {
      label: "party",
      srPrefix: "In ",
      chipClass: "border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]",
      barColor: "var(--ce-accent)",
    };
  }
  if (record.status === "dead") {
    return {
      label: "Dead",
      chipClass: "border-rose-300/80 bg-rose-500/12 text-rose-700 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-300",
      barColor: "#e11d48",
    };
  }
  if (record.status === "released") {
    return {
      label: "Released",
      chipClass: "border-amber-300/80 bg-amber-500/12 text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300",
      barColor: "#d97706",
    };
  }
  return {
    label: "box",
    srPrefix: "In ",
    chipClass: "border-emerald-300/80 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    barColor: "#10b981",
  };
}

function LabStatusChip({ record, level }: { record: EncounterRecord | undefined; level?: number | null }): ReactElement {
  const meta = getLabStatusMeta(record);
  return (
    <span className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${meta.chipClass}`}>
      <span className={meta.srPrefix ? "capitalize" : ""}>
        {meta.srPrefix && <span className="sr-only">{meta.srPrefix}</span>}
        {meta.label}
      </span>
      {level != null && <span className="ml-1 opacity-85">· Lv.{level}</span>}
    </span>
  );
}

interface EncounterColWidths {
  location: number;
  encounter: number;
}
const COL_WIDTHS_STORAGE_KEY = "lockelab:encounters-col-widths:v1";
const DEFAULT_COL_WIDTHS: EncounterColWidths = { location: 24, encounter: 30 };
const MIN_LOCATION_PCT = 14;
const MIN_ENCOUNTER_PCT = 16;
const MIN_STATUS_PCT = 28;

function clampColWidths(raw: Partial<EncounterColWidths> | null | undefined): EncounterColWidths {
  const loc = typeof raw?.location === "number" && Number.isFinite(raw.location) ? raw.location : DEFAULT_COL_WIDTHS.location;
  const enc = typeof raw?.encounter === "number" && Number.isFinite(raw.encounter) ? raw.encounter : DEFAULT_COL_WIDTHS.encounter;
  const location = Math.max(MIN_LOCATION_PCT, Math.min(100 - MIN_ENCOUNTER_PCT - MIN_STATUS_PCT, loc));
  const encounter = Math.max(MIN_ENCOUNTER_PCT, Math.min(100 - location - MIN_STATUS_PCT, enc));
  return { location: Math.round(location * 10) / 10, encounter: Math.round(encounter * 10) / 10 };
}

function persistColWidths(widths: EncounterColWidths): void {
  try {
    window.localStorage.setItem(COL_WIDTHS_STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // ignore storage write errors
  }
}

const MOBILE_CARD_CV_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 72px",
};

function loadColWidths(): EncounterColWidths {
  try {
    const stored = window.localStorage.getItem(COL_WIDTHS_STORAGE_KEY);
    if (!stored) return DEFAULT_COL_WIDTHS;
    return clampColWidths(JSON.parse(stored) as Partial<EncounterColWidths>);
  } catch {
    return DEFAULT_COL_WIDTHS;
  }
}

function makeCustomLocationId(name: string, existingIds: ReadonlySet<string>): string {
  const base = normalizeSlug(name) || "location";
  let candidate = `custom:${base}`;
  for (let i = 2; existingIds.has(candidate); i += 1) candidate = `custom:${base}-${i}`;
  return candidate;
}

function LocationTitle({ row, onOpenTab, isMobile, isLab = false }: { row: EncounterRowItem; onOpenTab: (kind: TabKind, slug: string, label: string) => void; isMobile: boolean; isLab?: boolean }): ReactElement {
  const badge = row.isCustomAdded && (
    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${isLab ? "border border-[var(--ce-border)] bg-[var(--ce-well)] text-[var(--ce-text-muted)]" : "bg-slate-100 text-slate-500"}`}>
      {row.isStarter || !row.hasBundleLocation ? "Custom" : "Added"}
    </span>
  );
  if (row.isStarter || !row.hasBundleLocation) {
    return (
      <span className={`flex max-w-full min-w-0 items-center gap-1.5 ${isLab ? "text-[var(--ce-text)]" : "text-slate-900"} ${isMobile ? "text-sm font-semibold" : "font-medium"}`}>
        <span className="truncate" title={row.locationName}>{row.locationName}</span>{badge}
      </span>
    );
  }
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => onOpenTab("location", row.locationId, row.locationName)}
        title={row.locationName}
        className={isLab
          ? `cursor-pointer truncate text-left font-semibold text-[var(--ce-accent-text)] transition hover:underline ${isMobile ? "text-sm" : ""} ${FOCUS_RING}`
          : isMobile
            ? "cursor-pointer truncate text-left text-sm font-semibold text-indigo-700"
            : `cursor-pointer truncate text-left font-medium text-indigo-700 transition hover:text-indigo-900 ${FOCUS_RING}`}
      >
        {row.locationName}
      </button>
      {badge}
    </span>
  );
}

function EncounterSpeciesDisplay({ locationId, record, pokemon, speciesDisplay, trimmedNickname, onOpenTab, onOpenInRoster, onOpenEncounterModal, isMobile, isLab = false }: {
  locationId: string; record: EncounterRecord; pokemon: PokemonEntry | undefined; speciesDisplay: string; trimmedNickname: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void; onOpenInRoster?: (locationId: string) => void;
  onOpenEncounterModal: (locationId: string) => void; isMobile: boolean; isLab?: boolean;
}): ReactElement {
  const editBtn = (
    <button
      type="button"
      onClick={() => onOpenEncounterModal(locationId)}
      title="Edit encounter"
      className={isLab
        ? `ce-btn-secondary shrink-0 cursor-pointer ${isMobile ? "min-h-[40px] px-2.5" : "h-7 px-2"} ${FOCUS_RING}`
        : isMobile
          ? "inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition active:bg-slate-100"
          : "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"}
    >
      <Pencil className="h-3 w-3" aria-hidden="true" />Edit
    </button>
  );

  if (record.outcome !== "caught" || !record.pokemonSlug) {
    const label = record.outcome === "missed" ? "Missed" : "Skipped";
    const fullText = `${isMobile ? `${label} encounter` : label}${speciesDisplay ? ` (${speciesDisplay})` : ""}`;
    return (
      <span className={isMobile ? "flex min-w-0 items-center justify-between gap-2" : "flex max-w-full min-w-0 items-center gap-2"}>
        <span title={fullText} className={isMobile ? `truncate text-xs ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-400"}` : `min-w-0 truncate ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-400"}`}>{fullText}</span>
        {isMobile && editBtn}
      </span>
    );
  }
  if (!isMobile) {
    return (
      <div className="flex max-w-full min-w-0 items-center gap-2">
        {pokemon && <PokemonBoxIcon pokemon={pokemon} className="shrink-0" />}
        <div className="min-w-0 flex-1 leading-tight">
          <button
            type="button"
            onClick={() => onOpenTab("pokemon", record.pokemonSlug!, speciesDisplay)}
            title={speciesDisplay}
            className={`block max-w-full cursor-pointer truncate text-left font-semibold transition ${isLab ? "text-[var(--ce-accent-text)] hover:underline" : "text-indigo-700 hover:text-indigo-900"} ${FOCUS_RING}`}
          >
            {speciesDisplay}
          </button>
          {trimmedNickname && (
            onOpenInRoster ? (
              <button
                type="button"
                onClick={() => onOpenInRoster(locationId)}
                title={`Inspect ${trimmedNickname} in Roster`}
                className={`block max-w-full cursor-pointer truncate text-left text-xs transition ${isLab ? "text-[var(--ce-text-muted)] hover:text-[var(--ce-accent-text)]" : "text-slate-500 hover:text-indigo-700"} ${FOCUS_RING}`}
              >
                {trimmedNickname}
              </button>
            ) : (
              <span title={trimmedNickname} className={`block max-w-full truncate text-xs ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-500"}`}>{trimmedNickname}</span>
            )
          )}
        </div>
      </div>
    );
  }
  return (
    <span className="flex min-w-0 items-center justify-between gap-2 text-sm">
      <span className="flex min-w-0 items-center gap-1.5">
        {pokemon && <PokemonBoxIcon pokemon={pokemon} className="shrink-0" />}
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1">
          <button type="button" onClick={() => onOpenTab("pokemon", record.pokemonSlug!, speciesDisplay)} title={speciesDisplay} className={`cursor-pointer truncate font-semibold ${isLab ? "text-[var(--ce-accent-text)]" : "text-indigo-700"}`}>{speciesDisplay}</button>
          {trimmedNickname && (
            onOpenInRoster ? (
              <button
                type="button"
                onClick={() => onOpenInRoster(locationId)}
                title={`Inspect ${trimmedNickname} in Roster`}
                className={`min-w-0 cursor-pointer truncate text-left text-xs transition ${isLab ? "text-[var(--ce-text-muted)] hover:text-[var(--ce-accent-text)]" : "text-slate-600 hover:text-indigo-700"} ${FOCUS_RING}`}
              >
                ({trimmedNickname})
              </button>
            ) : (
              <span title={trimmedNickname} className={`min-w-0 truncate text-xs ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-600"}`}>({trimmedNickname})</span>
            )
          )}
        </span>
      </span>
      {editBtn}
    </span>
  );
}

function EncounterRowActions({ locationId, record, canEvolve, callbacks, isMobile, isLab = false }: {
  locationId: string; record: EncounterRecord; canEvolve: boolean; callbacks: EncounterRowCallbacks; isMobile: boolean; isLab?: boolean;
}): ReactElement | null {
  const isCaught = record.outcome === "caught" && Boolean(record.pokemonSlug);
  const isAlive = isCaught && record.status !== "dead" && record.status !== "released";
  if (isMobile && !isCaught) return null;
  if (isLab) {
    const neutral = isMobile
      ? `ce-btn-secondary min-h-[40px] cursor-pointer px-2.5 ${FOCUS_RING}`
      : `ce-btn-ghost h-7 cursor-pointer px-1.5 lg:px-2 ${FOCUS_RING}`;
    return (
      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        {isAlive && canEvolve && (
          <button
            type="button"
            onClick={() => callbacks.onOpenEvolveModal(locationId)}
            title="Evolve Pokémon"
            aria-label="Evolve Pokémon"
            className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-md border border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] text-xs font-semibold text-[var(--ce-accent-text)] transition hover:border-[var(--ce-accent)] ${isMobile ? "min-h-[40px] px-2.5" : "h-7 px-1.5 lg:px-2"} ${FOCUS_RING}`}
          >
            <Dna className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
            <span className={isMobile ? "" : "hidden xl:inline"}>Evolve</span>
          </button>
        )}
        {!isMobile && (
          <button
            type="button"
            onClick={() => callbacks.onOpenEncounterModal(locationId)}
            title="Edit encounter"
            aria-label="Edit encounter"
            className={neutral}
          >
            <Pencil className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
            <span className="hidden lg:inline">Edit</span>
          </button>
        )}
        {isCaught && (
          <button
            type="button"
            onClick={() => callbacks.onOpenSetModal(locationId)}
            title="Edit moves, ability, nature, IVs & EVs"
            aria-label="Edit set"
            className={neutral}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
            <span className={isMobile ? "" : "hidden lg:inline"}>
              <span className={isMobile ? "hidden" : "xl:hidden"}>Set</span>
              <span className={isMobile ? "" : "hidden xl:inline"}>Edit Set</span>
            </span>
          </button>
        )}
        {isAlive && (
          <button
            type="button"
            onClick={() => callbacks.onSetPokemonStatus(locationId, "dead")}
            title="Mark as dead"
            aria-label="Mark as dead"
            className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-md border border-rose-300/80 bg-rose-500/10 text-xs font-semibold text-rose-700 transition hover:border-rose-400 hover:bg-rose-500/20 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25 ${isMobile ? "h-[40px] w-[40px]" : "h-7 px-1.5 lg:px-2"} ${FOCUS_RING}`}
          >
            <Skull className={isMobile ? "h-4 w-4" : "h-3.5 w-3.5 lg:h-3 lg:w-3"} aria-hidden="true" />
            {!isMobile && <span className="hidden xl:inline">Mark Dead</span>}
          </button>
        )}
      </div>
    );
  }
  const base = isMobile
    ? "inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition"
    : "inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded border px-1.5 text-xs font-medium transition lg:px-2";
  const neutral = `${base} border-slate-200 bg-white ${isMobile ? "text-slate-700 active:bg-slate-100" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`;
  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
      {isAlive && canEvolve && (
        <button
          type="button"
          onClick={() => callbacks.onOpenEvolveModal(locationId)}
          title="Evolve Pokémon"
          aria-label="Evolve Pokémon"
          className={`${base} border-indigo-200 bg-indigo-50 text-indigo-700 ${isMobile ? "active:bg-indigo-100" : "hover:bg-indigo-100"}`}
        >
          <Dna className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
          <span className={isMobile ? "" : "hidden xl:inline"}>Evolve</span>
        </button>
      )}
      {!isMobile && (
        <button
          type="button"
          onClick={() => callbacks.onOpenEncounterModal(locationId)}
          title="Edit encounter"
          aria-label="Edit encounter"
          className={neutral}
        >
          <Pencil className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
          <span className="hidden lg:inline">Edit</span>
        </button>
      )}
      {isCaught && (
        <button
          type="button"
          onClick={() => callbacks.onOpenSetModal(locationId)}
          title="Edit moves, ability, nature, IVs & EVs"
          aria-label="Edit set"
          className={neutral}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 lg:h-3 lg:w-3" aria-hidden="true" />
          <span className={isMobile ? "" : "hidden lg:inline"}>
            <span className={isMobile ? "hidden" : "xl:hidden"}>Set</span>
            <span className={isMobile ? "" : "hidden xl:inline"}>Edit Set</span>
          </span>
        </button>
      )}
      {isAlive && (
        <button
          type="button"
          onClick={() => callbacks.onSetPokemonStatus(locationId, "dead")}
          title="Mark as dead"
          aria-label="Mark as dead"
          className={isMobile
            ? "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-rose-200 bg-rose-50/70 text-rose-700 transition active:bg-rose-100"
            : `${base} border-rose-200 bg-rose-50/70 text-rose-700 hover:border-rose-300 hover:bg-rose-100 hover:text-rose-800`}
        >
          <Skull className={isMobile ? "h-3.5 w-3.5" : "h-3.5 w-3.5 lg:h-3 lg:w-3"} aria-hidden="true" />
          {!isMobile && <span className="hidden xl:inline">Mark Dead</span>}
        </button>
      )}
    </div>
  );
}

const EncounterRow = memo(function EncounterRow({ view, variant, isCompact, isLab = false, callbacks, deferPaint = false }: { view: EncounterRowView; variant: "mobile" | "desktop"; isCompact: boolean; isLab?: boolean; callbacks: EncounterRowCallbacks; deferPaint?: boolean }): ReactElement {
  const { row, record, pokemon, canEvolve, speciesDisplay, trimmedNickname } = view;
  const isMobile = variant === "mobile";
  const actions = record && <EncounterRowActions locationId={row.locationId} record={record} canEvolve={canEvolve} callbacks={callbacks} isMobile={isMobile} isLab={isLab} />;

  if (isLab && isMobile) {
    const labMeta = getLabStatusMeta(record);
    if (!record) {
      return (
        <div style={deferPaint ? MOBILE_CARD_CV_STYLE : undefined} className="flex min-h-[52px] items-center gap-2.5 pr-3 pl-0">
          <span aria-hidden="true" className="w-1 shrink-0 self-stretch" style={{ backgroundColor: labMeta.barColor }} />
          <div className="min-w-0 flex-1 py-2.5">
            <LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile isLab />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 py-1.5">
            <LabStatusChip record={undefined} />
            <button
              type="button"
              onClick={() => callbacks.onOpenEncounterModal(row.locationId)}
              className={`ce-btn-primary min-h-[40px] cursor-pointer px-3.5 text-xs ${FOCUS_RING}`}
            >
              Log
            </button>
            {row.isCustomAdded && (
              <button
                type="button"
                onClick={() => callbacks.onRemoveCustomLocation(row.locationId)}
                aria-label={`Remove ${row.locationName}`}
                className={`ce-btn-secondary h-[40px] w-[40px] cursor-pointer p-0 text-[var(--ce-text-muted)] hover:border-rose-300 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300 ${FOCUS_RING}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      );
    }
    return (
      <div style={deferPaint ? MOBILE_CARD_CV_STYLE : undefined} className="flex items-stretch gap-2.5 pr-3 pl-0">
        <span aria-hidden="true" className="w-1 shrink-0 self-stretch" style={{ backgroundColor: labMeta.barColor }} />
        <div className="min-w-0 flex-1 space-y-2 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {pokemon && record.outcome === "caught" && <PokemonBoxIcon pokemon={pokemon} className="shrink-0" />}
              <div className="min-w-0 leading-tight">
                <div className="flex min-w-0 items-baseline gap-1.5 text-sm">
                  {record.outcome === "caught" && record.pokemonSlug ? (
                    <button type="button" onClick={() => callbacks.onOpenTab("pokemon", record.pokemonSlug!, speciesDisplay)} title={speciesDisplay} className={`cursor-pointer truncate font-semibold text-[var(--ce-accent-text)] ${FOCUS_RING}`}>
                      {speciesDisplay}
                    </button>
                  ) : (
                    <span className="truncate text-xs text-[var(--ce-text-muted)]">{record.outcome === "missed" ? "Missed" : "Skipped"}</span>
                  )}
                  {trimmedNickname && (
                    callbacks.onOpenInRoster ? (
                      <button type="button" onClick={() => callbacks.onOpenInRoster?.(row.locationId)} className={`min-w-0 cursor-pointer truncate text-xs text-[var(--ce-text-muted)] transition hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}>
                        {trimmedNickname}
                      </button>
                    ) : (
                      <span className="min-w-0 truncate text-xs text-[var(--ce-text-muted)]">{trimmedNickname}</span>
                    )
                  )}
                </div>
                <div className="mt-0.5 truncate text-xs text-[var(--ce-text-muted)]">
                  <LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile={false} isLab />
                </div>
              </div>
            </div>
            <LabStatusChip record={record} level={record.outcome === "caught" ? record.level : null} />
          </div>
          {record.outcome === "caught" && record.status === "dead" && record.deathNote.trim() && (
            <p className="text-xs text-rose-700 dark:text-rose-300">{record.deathNote.trim()}</p>
          )}
          {record.outcome === "caught" && record.status === "released" && record.deathNote.trim() && (
            <p className="text-xs text-amber-800 dark:text-amber-300">{record.deathNote.trim()}</p>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => callbacks.onOpenEncounterModal(row.locationId)}
              title="Edit encounter"
              className={`ce-btn-secondary min-h-[40px] shrink-0 cursor-pointer px-2.5 text-xs ${FOCUS_RING}`}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit
            </button>
            {actions}
          </div>
        </div>
      </div>
    );
  }

  if (isMobile) {
    if (!record) {
      return (
        <div style={deferPaint ? MOBILE_CARD_CV_STYLE : undefined} className="flex items-center justify-between gap-2.5 py-2.5">
          <div className="min-w-0 flex-1"><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile /></div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => callbacks.onOpenEncounterModal(row.locationId)} className="inline-flex min-h-[34px] cursor-pointer items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 active:scale-95">Log</button>
            {row.isCustomAdded && <button type="button" onClick={() => callbacks.onRemoveCustomLocation(row.locationId)} aria-label={`Remove ${row.locationName}`} className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
          </div>
        </div>
      );
    }
    const lv = record.level !== null ? ` · Lv.${record.level}` : "";
    const [tone, cls, text] = record.outcome !== "caught"
      ? (["neutral", "font-medium", record.outcome === "missed" ? "Missed" : "Skipped"] as const)
      : record.status === "dead" ? (["rose", "", `Dead${lv}`] as const)
        : record.status === "released" ? (["amber", "", `Released${lv}`] as const)
          : record.status === "party" ? (["indigo", "", `Party${lv}`] as const)
            : (["slate", "font-medium", `Box${lv}`] as const);
    return (
      <div style={deferPaint ? MOBILE_CARD_CV_STYLE : undefined} className="space-y-1.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {pokemon && record.outcome === "caught" && <PokemonBoxIcon pokemon={pokemon} className="shrink-0" />}
            <div className="min-w-0 leading-tight">
              <div className="flex min-w-0 items-baseline gap-1.5 text-sm">
                {record.outcome === "caught" && record.pokemonSlug ? (
                  <button type="button" onClick={() => callbacks.onOpenTab("pokemon", record.pokemonSlug!, speciesDisplay)} title={speciesDisplay} className="cursor-pointer truncate font-semibold text-indigo-700">{speciesDisplay}</button>
                ) : (
                  <span className="truncate text-xs text-slate-400">{record.outcome === "missed" ? "Missed" : "Skipped"}</span>
                )}
                {trimmedNickname && (
                  callbacks.onOpenInRoster ? (
                    <button type="button" onClick={() => callbacks.onOpenInRoster?.(row.locationId)} className={`min-w-0 cursor-pointer truncate text-xs text-slate-500 transition hover:text-indigo-700 ${FOCUS_RING}`}>{trimmedNickname}</button>
                  ) : (
                    <span className="min-w-0 truncate text-xs text-slate-500">{trimmedNickname}</span>
                  )
                )}
              </div>
              <div className="truncate text-xs text-slate-500"><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile={false} /></div>
            </div>
          </div>
          <StatusPill tone={tone} size="xs" className={`shrink-0 ${cls}`}>{text}</StatusPill>
        </div>
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => callbacks.onOpenEncounterModal(row.locationId)}
            title="Edit encounter"
            className="inline-flex min-h-[28px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 transition active:bg-slate-100"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />Edit
          </button>
          {actions}
        </div>
        {record.outcome === "caught" && record.status === "dead" && record.deathNote.trim() && <p className="text-xs text-rose-700/90">{record.deathNote.trim()}</p>}
      </div>
    );
  }

  const py = isCompact ? "py-2" : "py-3";
  const pxStart = isCompact ? "pl-3 sm:pl-4" : "pl-4 sm:pl-5";
  const pxEnd = isCompact ? "pr-3 sm:pr-4" : "pr-4 sm:pr-5";

  if (isLab) {
    const labMeta = getLabStatusMeta(record);
    return (
      <tr className="align-middle transition-colors duration-[var(--ce-dur-micro)] hover:bg-[var(--ce-well)]/50">
        <td
          style={{ borderLeft: `3px solid ${labMeta.barColor}` }}
          className={`${py} ${pxStart} overflow-hidden pr-4`}
        >
          <LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile={false} isLab />
        </td>
        <td className={`${py} overflow-hidden pr-4`}>
          {!record ? (
            <span className="text-xs text-[var(--ce-text-muted)]">Not logged yet</span>
          ) : (
            <EncounterSpeciesDisplay
              locationId={row.locationId}
              record={record}
              pokemon={pokemon}
              speciesDisplay={speciesDisplay}
              trimmedNickname={trimmedNickname}
              onOpenTab={callbacks.onOpenTab}
              onOpenInRoster={callbacks.onOpenInRoster}
              onOpenEncounterModal={callbacks.onOpenEncounterModal}
              isMobile={false}
              isLab
            />
          )}
        </td>
        <td className={`${py} ${pxEnd} overflow-hidden`}>
          {!record ? (
            <div className="flex items-center justify-between gap-2">
              <LabStatusChip record={undefined} />
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => callbacks.onOpenEncounterModal(row.locationId)}
                  className={`ce-btn-primary h-7 min-h-0 cursor-pointer px-3 text-xs ${FOCUS_RING}`}
                >
                  Log encounter
                </button>
                {row.isCustomAdded && (
                  <button
                    type="button"
                    onClick={() => callbacks.onRemoveCustomLocation(row.locationId)}
                    title={`Remove ${row.locationName} from encounters table`}
                    aria-label={`Remove ${row.locationName}`}
                    className={`ce-btn-ghost h-7 cursor-pointer px-2 text-xs hover:border-rose-300 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300 ${FOCUS_RING}`}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />Remove
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 leading-tight">
                <LabStatusChip record={record} level={record.outcome === "caught" ? record.level : null} />
                {record.outcome === "caught" && record.status === "dead" && record.deathNote.trim() && (
                  <div title={record.deathNote.trim()} className="mt-0.5 truncate text-xs text-rose-700 dark:text-rose-300">{record.deathNote.trim()}</div>
                )}
                {record.outcome === "caught" && record.status === "released" && record.deathNote.trim() && (
                  <div title={record.deathNote.trim()} className="mt-0.5 truncate text-xs text-amber-800 dark:text-amber-300">{record.deathNote.trim()}</div>
                )}
              </div>
              {actions}
            </div>
          )}
        </td>
      </tr>
    );
  }

  return (
    <tr className="align-middle">
      <td className={`${py} ${pxStart} overflow-hidden pr-4`}><LocationTitle row={row} onOpenTab={callbacks.onOpenTab} isMobile={false} /></td>
      <td className={`${py} overflow-hidden pr-4`}>{!record ? <span className="font-semibold text-slate-900">Open</span> : <EncounterSpeciesDisplay locationId={row.locationId} record={record} pokemon={pokemon} speciesDisplay={speciesDisplay} trimmedNickname={trimmedNickname} onOpenTab={callbacks.onOpenTab} onOpenInRoster={callbacks.onOpenInRoster} onOpenEncounterModal={callbacks.onOpenEncounterModal} isMobile={false} />}</td>
      <td className={`${py} ${pxEnd} overflow-hidden`}>
        {!record ? (
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => callbacks.onOpenEncounterModal(row.locationId)} className={`inline-flex cursor-pointer items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`}>Log encounter</button>
            {row.isCustomAdded && <button type="button" onClick={() => callbacks.onRemoveCustomLocation(row.locationId)} title={`Remove ${row.locationName} from encounters table`} aria-label={`Remove ${row.locationName}`} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"><X className="h-3 w-3" aria-hidden="true" />Remove</button>}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            {record.outcome !== "caught" ? (
              <span className="min-w-0 truncate text-slate-400">{record.outcome === "missed" ? "Missed encounter" : "Skipped encounter"}</span>
            ) : record.status === "dead" ? (
              <div className="min-w-0 leading-tight">
                <div className="truncate font-medium text-red-700">Dead{record.level !== null ? ` · Lv. ${record.level}` : ""}</div>
                {record.deathNote.trim() && <div title={record.deathNote.trim()} className="truncate text-xs text-red-700/80">{record.deathNote.trim()}</div>}
              </div>
            ) : record.status === "released" ? (
              <div className="min-w-0 leading-tight">
                <div className="truncate font-medium text-amber-800">Released{record.level !== null ? ` · Lv. ${record.level}` : ""}</div>
                {record.deathNote.trim() && <div title={record.deathNote.trim()} className="truncate text-xs text-amber-800/80">{record.deathNote.trim()}</div>}
              </div>
            ) : (
              <span className="min-w-0 truncate text-slate-700">
                {record.status === "party" ? "In party" : "In box"}
                {record.level !== null ? ` · Lv. ${record.level}` : ""}
              </span>
            )}
            {actions}
          </div>
        )}
      </td>
    </tr>
  );
});

function AddLocationPanel({
  bundle, encounterRows, customLocations, onAddCustomLocation, onOpenEncounterModal, onClose, isLab = false,
}: {
  bundle: GameBundle; encounterRows: EncounterRowItem[]; customLocations: CustomLocation[];
  onAddCustomLocation: (location: CustomLocation) => void; onOpenEncounterModal: (locationId: string) => void; onClose: () => void; isLab?: boolean;
}): ReactElement {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lastAdded, setLastAdded] = useState<CustomLocation | null>(null);

  const availableNamedLocations = useMemo(() => {
    const shownIds = new Set(encounterRows.map((row) => row.locationId));
    return Object.entries(bundle.locations)
      .filter(([id, loc]) => !loc.is_encounter_area && !shownIds.has(id))
      .map(([id, loc]) => ({ id, name: loc.name, storyOrder: loc.story_order }))
      .sort((a, b) => (a.storyOrder ?? 9999) - (b.storyOrder ?? 9999) || a.name.localeCompare(b.name));
  }, [bundle.locations, encounterRows]);

  const finishAdd = (added: CustomLocation, openAfter: boolean): void => {
    onAddCustomLocation(added);
    setInput("");
    setError(null);
    if (openAfter) { onClose(); onOpenEncounterModal(added.id); }
    else setLastAdded(added);
  };

  const submit = (openAfter: boolean): void => {
    const trimmed = input.trim();
    if (!trimmed) { setError("Enter a location name."); return; }
    const norm = trimmed.toLowerCase();
    const match = availableNamedLocations.find((loc) => loc.name.toLowerCase() === norm);
    if (match) { finishAdd({ id: match.id, name: match.name }, openAfter); return; }
    const dup = encounterRows.find((row) => row.locationName.toLowerCase() === norm);
    if (dup) { setError(`"${dup.locationName}" is already in the table. Use a distinct name like "${dup.locationName} (Egg)" for a separate encounter.`); return; }
    const existingIds = new Set([...Object.keys(bundle.locations), ...encounterRows.map((r) => r.locationId), ...customLocations.map((l) => l.id)]);
    finishAdd({ id: makeCustomLocationId(trimmed, existingIds), name: trimmed }, openAfter);
  };

  const visibleLastAdded = lastAdded && encounterRows.some((r) => r.locationId === lastAdded.id) ? lastAdded : null;

  return (
    <div className={isLab ? "ce-well mb-3 p-3.5 sm:mb-3.5 sm:p-4" : "mb-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4"}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-xs font-semibold ${isLab ? "text-[var(--ce-text)]" : "text-slate-900"}`}>Add encounter location</h3>
          <p className={`mt-0.5 text-xs ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-500"}`}>Add a town or custom named area for unique encounters such as egg hatches or gifts.</p>
        </div>
        <button type="button" onClick={onClose} className={isLab ? `ce-btn-ghost p-1 ${FOCUS_RING}` : "rounded-md p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600"} aria-label="Close add location panel"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
      </div>
      {availableNamedLocations.length > 0 && (
        <div className="mt-3">
          <span className={`block text-[11px] font-medium ${isLab ? "text-[var(--ce-text-muted)]" : "text-slate-600"}`}>Named towns &amp; cities in {bundle.meta.name}</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {availableNamedLocations.map((loc) => (
              <button key={loc.id} type="button" onClick={() => { const added = { id: loc.id, name: loc.name }; onAddCustomLocation(added); setError(null); setLastAdded(added); }} className={isLab ? `ce-btn-secondary cursor-pointer px-2.5 py-1 text-xs ${FOCUS_RING}` : "inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"}>
                <Plus className={`h-3 w-3 ${isLab ? "text-[var(--ce-accent-text)]" : "text-indigo-600"}`} aria-hidden="true" />{loc.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); submit(false); }} className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <label htmlFor="custom-location-name" className="sr-only">Custom location name</label>
        <input id="custom-location-name" type="text" value={input} onChange={(e) => { setInput(e.target.value); if (error) setError(null); }} placeholder="Or enter any location (e.g. Jubilife City, Solaceon Town, Hearthome City (Egg))..." className={`${INPUT_CLASS} sm:min-w-[220px] sm:flex-1 sm:py-1.5 sm:text-xs`} />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button type="submit" className={isLab ? `ce-btn-secondary min-h-[40px] cursor-pointer px-3 py-1.5 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}` : "min-h-[38px] cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 sm:min-h-0"}>Add</button>
          <button type="button" onClick={() => submit(true)} className={isLab ? `ce-btn-primary min-h-[40px] cursor-pointer px-3 py-1.5 text-xs font-semibold sm:min-h-0 ${FOCUS_RING}` : "min-h-[38px] cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 sm:min-h-0"}>Add &amp; log</button>
        </div>
      </form>
      {error && <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-300">{error}</p>}
      {visibleLastAdded && (
        <div className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs ${isLab ? "border-emerald-300/80 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200" : "border-emerald-200 bg-emerald-50/70 text-emerald-900"}`}>
          <span>Added <span className="font-semibold">{visibleLastAdded.name}</span> to your encounters table.</span>
          <button type="button" onClick={() => { onClose(); onOpenEncounterModal(visibleLastAdded.id); }} className={`cursor-pointer font-semibold ${isLab ? "text-[var(--ce-accent-text)] hover:underline" : "text-indigo-700 hover:text-indigo-900"}`}>Log encounter now</button>
        </div>
      )}
    </div>
  );
}

/** Primary encounters tab: summary header, champion banner, and encounter log. */
function RunViewImpl({
  bundle, dexIndex, run, onOpenTab, onOpenInRoster, onOpenEncounterModal, onEditPokemonSet, onSetPokemonStatus,
  onAddCustomLocation, onRemoveCustomLocation, onOpenHallOfFame, onOpenHallOfFameModal,
  onOpenSaveImport, onQuickResyncSave, linkedSaveFileName,
}: RunViewProps): ReactElement {
  const { evolveEncounter } = useRunActions();
  const isCompact = useIsCompact();
  const isLab = useIsLab();
  const isDesktop = useMediaQuery("(min-width: 640px)");

  const [encounterFilter, setEncounterFilter] = useState<"story" | "open">("story");
  const [locationSearch, setLocationSearch] = useState("");
  const [isAddingLocation, setIsAddingLocation] = useState(false);
  const [evolveLocationId, setEvolveLocationId] = useState<string | null>(null);
  const [dismissedSaveHintRunId, setDismissedSaveHintRunId] = useState<string | null>(null);
  const [colWidths, setColWidths] = useState<EncounterColWidths>(loadColWidths);
  const [resizingCol, setResizingCol] = useState<"location" | "encounter" | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const locationColRef = useRef<HTMLTableColElement | null>(null);
  const encounterColRef = useRef<HTMLTableColElement | null>(null);
  const colWidthsRef = useRef<EncounterColWidths>(colWidths);
  colWidthsRef.current = colWidths;
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => { dragCleanupRef.current?.(); }, []);

  const handleStartColResize = useCallback((col: "location" | "encounter", e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const tableWidth = tableRef.current?.getBoundingClientRect().width ?? 0;
    if (tableWidth <= 0) return;

    const startX = e.clientX;
    const startWidths = colWidthsRef.current;
    let latestWidths = startWidths;
    let rafId: number | null = null;
    setResizingCol(col);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const applyDomWidths = () => {
      rafId = null;
      if (locationColRef.current) locationColRef.current.style.width = `${latestWidths.location}%`;
      if (encounterColRef.current) encounterColRef.current.style.width = `${latestWidths.encounter}%`;
    };

    const onMove = (ev: PointerEvent) => {
      const deltaPct = ((ev.clientX - startX) / tableWidth) * 100;
      if (col === "location") {
        const nextLoc = Math.max(MIN_LOCATION_PCT, Math.min(100 - startWidths.encounter - MIN_STATUS_PCT, startWidths.location + deltaPct));
        latestWidths = { location: Math.round(nextLoc * 10) / 10, encounter: startWidths.encounter };
      } else {
        const nextEnc = Math.max(MIN_ENCOUNTER_PCT, Math.min(100 - startWidths.location - MIN_STATUS_PCT, startWidths.encounter + deltaPct));
        latestWidths = { location: startWidths.location, encounter: Math.round(nextEnc * 10) / 10 };
      }
      if (rafId === null) {
        rafId = typeof requestAnimationFrame === "function" ? requestAnimationFrame(applyDomWidths) : (applyDomWidths(), null);
      }
    };

    const cleanup = () => {
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizingCol(null);
      dragCleanupRef.current = null;
      colWidthsRef.current = latestWidths;
      setColWidths(latestWidths);
      persistColWidths(latestWidths);
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }, []);

  const handleColResizeKeyDown = useCallback((col: "location" | "encounter", e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Home") {
      e.preventDefault();
      setColWidths(DEFAULT_COL_WIDTHS);
      persistColWidths(DEFAULT_COL_WIDTHS);
      return;
    }
    const step = e.key === "ArrowLeft" ? -2 : e.key === "ArrowRight" ? 2 : 0;
    if (!step) return;
    e.preventDefault();
    setColWidths((prev) => {
      const next = clampColWidths({ ...prev, [col]: prev[col] + step });
      persistColWidths(next);
      return next;
    });
  }, []);

  const handleResetColWidths = useCallback(() => {
    setColWidths(DEFAULT_COL_WIDTHS);
    persistColWidths(DEFAULT_COL_WIDTHS);
  }, []);

  useEffect(() => {
    setIsAddingLocation(false);
    setEvolveLocationId(null);
  }, [run.id]);

  const customLocations = run.customLocations ?? NO_CUSTOM_LOCATIONS;
  const encounterRows = useMemo<EncounterRowItem[]>(() => {
    const customIdSet = new Set(customLocations.map((loc) => loc.id));
    const includedIds = new Set<string>();
    const hasBundleStarter = dexIndex.storyLocations.some(({ id, location }) => id === BUNDLE_STARTER_LOCATION_ID && location.is_encounter_area);
    const rows: EncounterRowItem[] = [];
    const push = (locationId: string, locationName: string, isStarter: boolean, hasBundleLocation: boolean, isCustomAdded: boolean, record: EncounterRecord | undefined) => {
      rows.push({ locationId, locationName, isStarter, hasBundleLocation, isCustomAdded, record });
    };

    if (!hasBundleStarter) {
      const id = !(STARTER_LOCATION_ID in run.encounters) && BUNDLE_STARTER_LOCATION_ID in run.encounters ? BUNDLE_STARTER_LOCATION_ID : STARTER_LOCATION_ID;
      includedIds.add(STARTER_LOCATION_ID);
      if (id === BUNDLE_STARTER_LOCATION_ID) includedIds.add(BUNDLE_STARTER_LOCATION_ID);
      push(id, "Starter", true, false, false, run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID]);
    }
    for (const { id, location } of dexIndex.storyLocations) {
      const isBundleStarter = id === BUNDLE_STARTER_LOCATION_ID;
      const effectiveId = isBundleStarter && !(BUNDLE_STARTER_LOCATION_ID in run.encounters) && STARTER_LOCATION_ID in run.encounters ? STARTER_LOCATION_ID : id;
      const isAdded = customIdSet.has(id);
      if ((!location.is_encounter_area && !isAdded && !(effectiveId in run.encounters)) || includedIds.has(effectiveId)) continue;
      includedIds.add(id);
      if (isBundleStarter) includedIds.add(STARTER_LOCATION_ID);
      push(effectiveId, location.name, isBundleStarter, true, !location.is_encounter_area && isAdded, run.encounters[effectiveId]);
    }
    for (const customLoc of customLocations) {
      if (includedIds.has(customLoc.id)) continue;
      const bundleLoc = bundle.locations[customLoc.id];
      includedIds.add(customLoc.id);
      push(customLoc.id, bundleLoc?.name ?? customLoc.name, false, Boolean(bundleLoc), true, run.encounters[customLoc.id]);
    }
    for (const [id, record] of Object.entries(run.encounters)) {
      if (includedIds.has(id)) continue;
      const bundleLoc = bundle.locations[id];
      includedIds.add(id);
      push(id, bundleLoc?.name ?? id, isStarterLocationId(id), Boolean(bundleLoc), false, record);
    }
    return rows;
  }, [bundle.locations, customLocations, dexIndex.storyLocations, run.encounters]);

  const encounterRowViews = useMemo<EncounterRowView[]>(() => {
    return encounterRows.map((row) => {
      const record = row.record;
      const pokemon = record?.pokemonSlug != null ? bundle.pokemon[record.pokemonSlug] : undefined;
      const canEvolve = record?.outcome === "caught" && record.status !== "dead" && record.status !== "released" && record.pokemonSlug != null && getNextEvolutions(bundle, record.pokemonSlug).length > 0;
      return { row, record, pokemon, canEvolve, speciesDisplay: pokemon?.display_name ?? record?.pokemonSlug ?? "", trimmedNickname: record?.nickname.trim() ?? "" };
    });
  }, [bundle, encounterRows]);

  const displayedRowViews = useMemo<EncounterRowView[]>(() => {
    const query = locationSearch.trim().toLowerCase();
    if (encounterFilter === "story" && !query) return encounterRowViews;
    return encounterRowViews.filter((view) => {
      const { row, record, speciesDisplay, trimmedNickname } = view;
      if (encounterFilter === "open" && record) return false;
      if (!query || row.locationName.toLowerCase().includes(query)) return true;
      if (!record) return false;
      if (trimmedNickname.toLowerCase().includes(query)) return true;
      return speciesDisplay ? speciesDisplay.toLowerCase().includes(query) : false;
    });
  }, [encounterFilter, encounterRowViews, locationSearch]);

  const evolveTarget = useMemo(() => {
    if (!evolveLocationId) return null;
    const record = run.encounters[evolveLocationId];
    const sourcePokemon = record?.outcome === "caught" && record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
    const options = record?.pokemonSlug ? getNextEvolutions(bundle, record.pokemonSlug) : [];
    return record && sourcePokemon && options.length > 0
      ? { locationId: evolveLocationId, sourcePokemon, sourceName: record.nickname.trim() || sourcePokemon.display_name, options }
      : null;
  }, [bundle, evolveLocationId, run.encounters]);

  const rowCallbacks = useMemo<EncounterRowCallbacks>(() => ({
    onOpenTab, onOpenInRoster, onOpenEncounterModal, onRemoveCustomLocation, onSetPokemonStatus,
    onOpenEvolveModal: setEvolveLocationId, onOpenSetModal: (locId) => onEditPokemonSet?.(locId),
  }), [onOpenTab, onOpenInRoster, onOpenEncounterModal, onRemoveCustomLocation, onSetPokemonStatus, onEditPokemonSet]);
  const emptyMessage = locationSearch.trim() ? `No encounters matching "${locationSearch.trim()}".` : "All story encounters have been logged.";
  const deferMobileCardPaint = displayedRowViews.length > 40;
  const showFirstRunSaveHint =
    Object.keys(run.encounters).length === 0 &&
    !linkedSaveFileName &&
    !run.lastSave &&
    dismissedSaveHintRunId !== run.id;

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${isCompact ? "gap-2 md:gap-3" : "gap-2 md:gap-4"}`}>
      <RunCompletionBanner
        bundle={bundle}
        dexIndex={dexIndex}
        run={run}
        onOpenHallOfFame={onOpenHallOfFame}
        onOpenHallOfFameModal={onOpenHallOfFameModal}
      />

      {showFirstRunSaveHint && (
        isLab ? (
          <div className="ce-sheet mx-3 flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)]/50 px-3.5 py-2.5 text-xs text-[var(--ce-text)] md:mx-0">
            <p className="min-w-0 flex-1 text-pretty">
              Log your starter and routes below as you play{onOpenSaveImport ? ", or link an emulator save to auto-import your party, boxes, and badges." : "."}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              {onOpenSaveImport && (
                <button
                  type="button"
                  onClick={onOpenSaveImport}
                  className={`ce-btn-primary min-h-[40px] cursor-pointer px-3 py-1 text-xs sm:min-h-0 ${FOCUS_RING}`}
                >
                  Link Save (.sav)
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedSaveHintRunId(run.id)}
                aria-label="Dismiss getting started tip"
                className={`ce-btn-ghost inline-flex h-8 w-8 cursor-pointer items-center justify-center p-0 ${FOCUS_RING}`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950">
            <p className="min-w-0 flex-1 text-pretty">
              Log your starter and routes below as you play{onOpenSaveImport ? ", or link an emulator save to auto-import your party, boxes, and badges." : "."}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              {onOpenSaveImport && (
                <button
                  type="button"
                  onClick={onOpenSaveImport}
                  className={`inline-flex min-h-[32px] cursor-pointer items-center rounded-md bg-indigo-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-indigo-700 sm:min-h-0 ${FOCUS_RING}`}
                >
                  Link Save (.sav)
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedSaveHintRunId(run.id)}
                aria-label="Dismiss getting started tip"
                className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-indigo-700/70 transition hover:bg-indigo-100 hover:text-indigo-900 ${FOCUS_RING}`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )
      )}

      {isLab ? (
        <section
          aria-label="Encounters ledger"
          className="ce-sheet flex min-h-0 flex-1 flex-col overflow-hidden max-md:rounded-none max-md:border-x-0 max-md:border-b-0"
        >
          <div
            className={`shrink-0 ${
              isCompact ? "px-2.5 pt-2.5 pb-2 sm:px-3.5 sm:pt-3" : "px-3 pt-3 pb-2 sm:px-4 sm:pt-3.5 sm:pb-2.5"
            }`}
          >
            <div className="ce-well flex w-full items-center justify-between gap-2 px-2.5 py-2 sm:gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-initial sm:gap-2">
                <SearchFilterBar
                  value={locationSearch} onChange={setLocationSearch} placeholder="Search routes..."
                  ariaLabel="Search locations" clearLabel="Clear location search" className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
                  inputClassName="py-1.5 text-base transition sm:w-48 sm:text-xs sm:focus:w-64"
                />
                <button
                  type="button" onClick={() => setIsAddingLocation((p) => !p)}
                  aria-label="Add location"
                  title="Add location"
                  className={`ce-btn-secondary h-[40px] w-[40px] shrink-0 cursor-pointer justify-center gap-1 p-0 whitespace-nowrap text-xs font-semibold sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 ${
                    isAddingLocation ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]" : ""
                  } ${FOCUS_RING}`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /><span className="hidden sm:inline">Add location</span>
                </button>
                {onQuickResyncSave && linkedSaveFileName && (
                  <button
                    type="button"
                    onClick={onQuickResyncSave}
                    aria-label="Quick-resync linked save"
                    title={`Quick-resync ${linkedSaveFileName}`}
                    className={`ce-btn-secondary h-[40px] w-[40px] shrink-0 cursor-pointer justify-center gap-1 p-0 whitespace-nowrap text-xs font-semibold sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 ${FOCUS_RING}`}
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[var(--ce-accent-text)]" aria-hidden="true" />
                    <span className="hidden sm:inline">Resync</span>
                  </button>
                )}
              </div>
              <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--ce-border)] bg-[var(--ce-surface)] p-0.5 sm:hidden" role="group" aria-label="Encounter filter">
                <button
                  type="button"
                  aria-pressed={encounterFilter === "story"}
                  onClick={() => setEncounterFilter("story")}
                  className={`min-h-[34px] cursor-pointer rounded px-2.5 text-xs font-semibold transition ${
                    encounterFilter === "story" ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]" : "text-[var(--ce-text-muted)]"
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  aria-pressed={encounterFilter === "open"}
                  onClick={() => setEncounterFilter("open")}
                  className={`min-h-[34px] cursor-pointer rounded px-2.5 text-xs font-semibold transition ${
                    encounterFilter === "open" ? "bg-[var(--ce-accent)] text-[var(--ce-accent-fg)]" : "text-[var(--ce-text-muted)]"
                  }`}
                >
                  Open
                </button>
              </div>
              <div className="hidden sm:block">
                <SegmentedControl ariaLabel="Encounter filter" value={encounterFilter} onChange={setEncounterFilter} options={LAB_ENCOUNTER_FILTER_OPTIONS} />
              </div>
            </div>
          </div>

          {isAddingLocation && (
            <div className={`shrink-0 ${isCompact ? "px-2.5 sm:px-3.5" : "px-3 sm:px-4"}`}>
              <AddLocationPanel
                key={run.id} bundle={bundle} encounterRows={encounterRows} customLocations={customLocations}
                onAddCustomLocation={onAddCustomLocation} onOpenEncounterModal={onOpenEncounterModal} onClose={() => setIsAddingLocation(false)}
                isLab
              />
            </div>
          )}

          {!isDesktop ? (
            <div className="min-h-0 flex-1 divide-y divide-[var(--ce-border)]/70 overflow-y-auto overscroll-contain border-t border-[var(--ce-border)]/70 pb-6 [mask-image:linear-gradient(to_bottom,black_92%,transparent_100%)]">
              {displayedRowViews.length === 0 ? <div className="py-8 text-center text-sm text-[var(--ce-text-muted)]">{emptyMessage}</div>
                : displayedRowViews.map((v) => <EncounterRow key={`mobile-${v.row.locationId}`} view={v} variant="mobile" isCompact={isCompact} isLab callbacks={rowCallbacks} deferPaint={deferMobileCardPaint} />)}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--ce-border)]/70">
              <table ref={tableRef} className="w-full table-fixed border-separate border-spacing-0 text-left text-sm">
                <colgroup>
                  <col ref={locationColRef} style={{ width: `${colWidths.location}%` }} />
                  <col ref={encounterColRef} style={{ width: `${colWidths.encounter}%` }} />
                  <col />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--ce-surface)] text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                  <tr>
                    <th className={`sticky top-0 z-10 border-b border-[var(--ce-border)] bg-[var(--ce-surface)] py-2 pr-4 font-semibold select-none ${isCompact ? "pl-3 sm:pl-4" : "pl-4 sm:pl-5"}`}>
                      <span className="block truncate">Location</span>
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize Location column"
                        aria-valuenow={Math.round(colWidths.location)}
                        tabIndex={0}
                        title="Drag to resize · Double-click to reset"
                        onPointerDown={(e) => handleStartColResize("location", e)}
                        onDoubleClick={handleResetColWidths}
                        onKeyDown={(e) => handleColResizeKeyDown("location", e)}
                        className="group/resizer absolute top-0 right-1 flex h-full w-3 cursor-col-resize touch-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
                      >
                        <span className={`w-[2px] rounded-full transition-all ${resizingCol === "location" ? "h-5 bg-[var(--ce-accent)]" : "h-3.5 bg-[var(--ce-border)] group-hover/resizer:h-5 group-hover/resizer:bg-[var(--ce-accent)]"}`} />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 border-b border-[var(--ce-border)] bg-[var(--ce-surface)] py-2 pr-4 font-semibold select-none">
                      <span className="block truncate">Encounter</span>
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize Encounter column"
                        aria-valuenow={Math.round(colWidths.encounter)}
                        tabIndex={0}
                        title="Drag to resize · Double-click to reset"
                        onPointerDown={(e) => handleStartColResize("encounter", e)}
                        onDoubleClick={handleResetColWidths}
                        onKeyDown={(e) => handleColResizeKeyDown("encounter", e)}
                        className="group/resizer absolute top-0 right-1 flex h-full w-3 cursor-col-resize touch-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
                      >
                        <span className={`w-[2px] rounded-full transition-all ${resizingCol === "encounter" ? "h-5 bg-[var(--ce-accent)]" : "h-3.5 bg-[var(--ce-border)] group-hover/resizer:h-5 group-hover/resizer:bg-[var(--ce-accent)]"}`} />
                      </div>
                    </th>
                    <th className={`sticky top-0 z-10 border-b border-[var(--ce-border)] bg-[var(--ce-surface)] py-2 font-semibold select-none ${isCompact ? "pr-3 sm:pr-4" : "pr-4 sm:pr-5"}`}>
                      <span className="block truncate">Status</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="[&_td]:border-b [&_td]:border-[var(--ce-border)]/70 [&_tr:last-child_td]:border-b-0">
                  {displayedRowViews.length === 0 ? (
                    <tr><td colSpan={3} className="py-8 text-center text-sm text-[var(--ce-text-muted)]">{emptyMessage}</td></tr>
                  ) : displayedRowViews.map((v) => (
                    <EncounterRow key={v.row.locationId} view={v} variant="desktop" isCompact={isCompact} isLab callbacks={rowCallbacks} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
      <Card compact={isCompact} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-x-0 border-b-0 !p-0 shadow-none md:rounded-xl md:border md:shadow-xs">
        <div
          className={`flex w-full shrink-0 items-center justify-between gap-1.5 border-b border-slate-200 bg-white sm:gap-3 ${
            isCompact ? "px-3 py-2 sm:px-4 sm:py-2.5" : "px-3 py-2 sm:px-5 sm:py-3.5"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-initial sm:gap-2">
            <SearchFilterBar
              value={locationSearch} onChange={setLocationSearch} placeholder="Search routes..."
              ariaLabel="Search locations" clearLabel="Clear location search" className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
              inputClassName="py-1.5 text-xs transition sm:w-48 sm:text-sm sm:focus:w-64"
            />
            <button
              type="button" onClick={() => setIsAddingLocation((p) => !p)}
              aria-label="Add location"
              title="Add location"
              className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border text-xs font-semibold transition sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 ${FOCUS_RING} ${
                isAddingLocation ? "border-indigo-200 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /><span className="hidden sm:inline">Add location</span>
            </button>
          </div>
          <div className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 sm:hidden" role="group" aria-label="Encounter filter">
            <button
              type="button"
              aria-pressed={encounterFilter === "story"}
              onClick={() => setEncounterFilter("story")}
              className={`cursor-pointer rounded-md px-2 py-1 text-xs font-semibold transition ${
                encounterFilter === "story" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All
            </button>
            <button
              type="button"
              aria-pressed={encounterFilter === "open"}
              onClick={() => setEncounterFilter("open")}
              className={`cursor-pointer rounded-md px-2 py-1 text-xs font-semibold transition ${
                encounterFilter === "open" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Open
            </button>
          </div>
          <div className="hidden sm:block">
            <SegmentedControl ariaLabel="Encounter filter" value={encounterFilter} onChange={setEncounterFilter} options={ENCOUNTER_FILTER_OPTIONS} />
          </div>
        </div>

          {isAddingLocation && (
            <div className={`shrink-0 border-b border-slate-200 ${isCompact ? "px-3 pt-3 sm:px-4" : "px-3.5 pt-3.5 sm:px-5 sm:pt-4"}`}>
              <AddLocationPanel
                key={run.id} bundle={bundle} encounterRows={encounterRows} customLocations={customLocations}
                onAddCustomLocation={onAddCustomLocation} onOpenEncounterModal={onOpenEncounterModal} onClose={() => setIsAddingLocation(false)}
              />
            </div>
          )}

          {!isDesktop ? (
            <div className={`min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain pb-6 [mask-image:linear-gradient(to_bottom,black_92%,transparent_100%)] ${isCompact ? "px-3" : "px-3.5"}`}>
              {displayedRowViews.length === 0 ? <div className="py-8 text-center text-sm text-slate-500">{emptyMessage}</div>
                : displayedRowViews.map((v) => <EncounterRow key={`mobile-${v.row.locationId}`} view={v} variant="mobile" isCompact={isCompact} callbacks={rowCallbacks} deferPaint={deferMobileCardPaint} />)}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <table ref={tableRef} className="w-full table-fixed border-separate border-spacing-0 text-left text-sm">
                <colgroup>
                  <col ref={locationColRef} style={{ width: `${colWidths.location}%` }} />
                  <col ref={encounterColRef} style={{ width: `${colWidths.encounter}%` }} />
                  <col />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-white text-xs font-medium text-slate-500">
                  <tr className="text-xs font-medium text-slate-500">
                    <th className={`sticky top-0 z-10 border-b border-slate-200 bg-white py-2.5 pr-4 font-medium select-none ${isCompact ? "pl-3 sm:pl-4" : "pl-4 sm:pl-5"}`}>
                      <span className="block truncate">Location</span>
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize Location column"
                        aria-valuenow={Math.round(colWidths.location)}
                        tabIndex={0}
                        title="Drag to resize · Double-click to reset"
                        onPointerDown={(e) => handleStartColResize("location", e)}
                        onDoubleClick={handleResetColWidths}
                        onKeyDown={(e) => handleColResizeKeyDown("location", e)}
                        className="group/resizer absolute top-0 right-1 flex h-full w-3 cursor-col-resize touch-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <span className={`w-[2px] rounded-full transition-all ${resizingCol === "location" ? "h-5 bg-indigo-600" : "h-3.5 bg-slate-200 group-hover/resizer:h-5 group-hover/resizer:bg-indigo-500"}`} />
                      </div>
                    </th>
                    <th className="sticky top-0 z-10 border-b border-slate-200 bg-white py-2.5 pr-4 font-medium select-none">
                      <span className="block truncate">Encounter</span>
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize Encounter column"
                        aria-valuenow={Math.round(colWidths.encounter)}
                        tabIndex={0}
                        title="Drag to resize · Double-click to reset"
                        onPointerDown={(e) => handleStartColResize("encounter", e)}
                        onDoubleClick={handleResetColWidths}
                        onKeyDown={(e) => handleColResizeKeyDown("encounter", e)}
                        className="group/resizer absolute top-0 right-1 flex h-full w-3 cursor-col-resize touch-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <span className={`w-[2px] rounded-full transition-all ${resizingCol === "encounter" ? "h-5 bg-indigo-600" : "h-3.5 bg-slate-200 group-hover/resizer:h-5 group-hover/resizer:bg-indigo-500"}`} />
                      </div>
                    </th>
                    <th className={`sticky top-0 z-10 border-b border-slate-200 bg-white py-2.5 font-medium select-none ${isCompact ? "pr-3 sm:pr-4" : "pr-4 sm:pr-5"}`}><span className="block truncate">Status</span></th>
                  </tr>
                </thead>
                <tbody className="[&_td]:border-b [&_td]:border-slate-100 [&_tr:last-child_td]:border-b-0">
                  {displayedRowViews.length === 0 ? (
                    <tr><td colSpan={3} className="py-8 text-center text-sm text-slate-500">{emptyMessage}</td></tr>
                  ) : displayedRowViews.map((v) => (
                    <EncounterRow key={v.row.locationId} view={v} variant="desktop" isCompact={isCompact} callbacks={rowCallbacks} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
      )}

      {evolveTarget && (
        <Suspense fallback={null}>
          <EvolutionModal
            bundle={bundle} sourcePokemon={evolveTarget.sourcePokemon} sourceName={evolveTarget.sourceName} options={evolveTarget.options}
            onSelect={(targetSlug) => { evolveEncounter(evolveTarget.locationId, targetSlug, bundle.pokemon[targetSlug]?.abilities); setEvolveLocationId(null); }}
            onClose={() => setEvolveLocationId(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const RunView = memo(RunViewImpl);
