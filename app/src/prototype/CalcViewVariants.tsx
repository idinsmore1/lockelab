/**
 * THROWAWAY PROTOTYPE — Wayfinder #52 Damage Calculator Lab Views (Iteration 2)
 *
 * Three balanced variations blending Original's proven 50/50 symmetry & multi-trainer
 * queue flow with Lab's surface hierarchy, inline damage bars, and tonal roll ledger:
 *
 *   - A · Lab Classic:        Original's exact 3-band flow (50/50 Pickers -> 2-col Matchup +
 *                             Tonal Roll Strip -> 3-col Config with 256px Center Field Panel on xl),
 *                             restyled in Lab surfaces with inline proportional damage bars and
 *                             recessed tonal Roll Ledger (no dark bar on light themes).
 *   - B · Unified Arena:      Same 50/50 balanced Pickers on top -> ONE Unified Matchup Ledger
 *                             sheet (shared header + centered Speed Check + attached tonal Roll
 *                             Ledger) -> Horizontal Lab Field Ribbon (all breakpoints) -> Wider
 *                             50/50 bottom Config Desks (no narrow center column squeezing inputs).
 *   - C · Arena-First Deck:   Unified Matchup Ledger pinned at the top (so damage numbers never
 *                             jump when switching mons or stepping a route/E4 queue) -> Compact
 *                             50/50 balanced Team & Trainer Strip -> 3-col Config Deck below.
 *
 * All 3 variants include symmetrical 3-col Pokémon slot cards (with type color bars),
 * full multi-trainer queue support (Route trainers & E4/Champion gauntlet rail + >5 popover),
 * and fixed Indigo (Player) / Rose (Opponent) semantics across all 12 themes & 6 accents.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudRain,
  Eye,
  ExternalLink,
  Flame,
  Layers,
  Leaf,
  NotebookPen,
  Orbit,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Swords,
  Wind,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { BeatenToggleButton } from "../components/BeatenToggleButton";
import type { DamageCalcWorkspaceProps } from "../components/DamageCalcWorkspace";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, POKEMONDB_TYPE_COLORS, TypeBadge } from "../components/TypeBadge";
import { HoverTooltip, StatSpreadEditor, formatMoveTooltip } from "../components/ui";
import { calculateMatchup, computeCalcStats } from "../data/calc";
import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  buildCalcStateFromTrainerPokemon,
  DEFAULT_FIELD_STATE,
  DEFAULT_SIDE_FIELD,
  getDefaultPokemonSlug,
  NO_CRITS,
  ZERO_BOOSTS,
  type CalcBoosts,
  type CalcFieldState,
  type CalcPokemonState,
  type CalcSideField,
  type CalcStatus,
  type CalcTerrain,
  type CalcWeather,
  type MatchupCalcResult,
  type MoveCalcResult,
} from "../data/calcState";
import { formatTrainerDisplayName, getNextBoss, getTrainerRouteQueue } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import {
  calculateActualStats,
  clampInt,
  formatNatureLabel,
  getLearnsetMoveSlugs,
  getNatureMultiplier,
  getTotalEvs,
  STAT_KEYS,
  STAT_SHORT_LABELS,
  ZERO_SPREAD,
} from "../data/stats";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import {
  getAliveCaughtEncounters,
  loadCalcDrafts,
  pruneStalePersistedDrafts,
  resolveInitialCalcPlayer,
} from "../state/calcDrafts";
import { useIsCompact } from "../state/settingsStore";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { ShellVariantId } from "./prototypeContext";

type Side = "player" | "opponent";
type SideKey = "playerSide" | "opponentSide";
type SideBoolKey = Exclude<keyof CalcSideField, "spikes">;
type FieldTab = "screens" | "hazards" | "more";
type TeamTab = "roster" | "custom";

interface IconSelectOption<T extends string> {
  value: T;
  label: string;
  shortLabel?: string;
  Icon: LucideIcon;
  color: string;
}

const WEATHER_OPTIONS: ReadonlyArray<IconSelectOption<CalcWeather>> = [
  { value: "", label: "Weather: None", shortLabel: "Weather", Icon: Cloud, color: "var(--ce-text-muted)" },
  { value: "Sun", label: "Sun", shortLabel: "Sun", Icon: Sun, color: "#f59e0b" },
  { value: "Rain", label: "Rain", shortLabel: "Rain", Icon: CloudRain, color: "#38bdf8" },
  { value: "Sand", label: "Sand", shortLabel: "Sand", Icon: CloudFog, color: "#d97706" },
  { value: "Hail", label: "Hail", shortLabel: "Hail", Icon: CloudHail, color: "#22d3ee" },
  { value: "Snow", label: "Snow", shortLabel: "Snow", Icon: Snowflake, color: "#93c5fd" },
  { value: "Harsh Sunshine", label: "Harsh Sun", shortLabel: "Harsh Sun", Icon: Flame, color: "#f97316" },
  { value: "Heavy Rain", label: "Heavy Rain", shortLabel: "Heavy Rain", Icon: CloudLightning, color: "#3b82f6" },
  { value: "Strong Winds", label: "Strong Winds", shortLabel: "Winds", Icon: Wind, color: "#10b981" },
];

const WEATHER_META_MAP = Object.fromEntries(WEATHER_OPTIONS.map((w) => [w.value, w])) as Record<
  CalcWeather,
  IconSelectOption<CalcWeather>
>;

const TERRAIN_OPTIONS: ReadonlyArray<IconSelectOption<CalcTerrain>> = [
  { value: "None", label: "Terrain: None", shortLabel: "Terrain", Icon: Layers, color: "var(--ce-text-muted)" },
  { value: "Electric", label: "Electric", shortLabel: "Electric", Icon: Zap, color: "#eab308" },
  { value: "Grassy", label: "Grassy", shortLabel: "Grassy", Icon: Leaf, color: "#22c55e" },
  { value: "Misty", label: "Misty", shortLabel: "Misty", Icon: Sparkles, color: "#f472b6" },
  { value: "Psychic", label: "Psychic", shortLabel: "Psychic", Icon: Eye, color: "#c084fc" },
];

const TERRAIN_META_MAP = Object.fromEntries(TERRAIN_OPTIONS.map((t) => [t.value, t])) as Record<
  CalcTerrain,
  IconSelectOption<CalcTerrain>
>;

const GRAVITY_COLOR = "#a855f7";

/** Shared custom Lab icon dropdown used for Weather and Terrain */
function LabIconSelect<T extends string>({
  ariaLabel,
  value,
  emptyValue,
  options,
  onChange,
  compact = false,
  className = "w-full",
}: {
  ariaLabel: string;
  value: T;
  emptyValue: T;
  options: ReadonlyArray<IconSelectOption<T>>;
  onChange: (v: T) => void;
  compact?: boolean;
  className?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  usePopoverDismiss(open, wrapRef, close);

  const active = options.find((o) => o.value === value) ?? options[0];
  const ActiveIcon = active.Icon;
  const isSet = value !== emptyValue;

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="lab-select flex w-full cursor-pointer items-center justify-between gap-1.5 px-2 py-1 text-xs font-medium transition"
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
          <ActiveIcon className="h-3.5 w-3.5 shrink-0" style={{ color: active.color }} />
          <span className="truncate">{compact ? (active.shortLabel ?? active.label) : active.label}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 lab-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className="lab-floating absolute top-full left-0 z-50 mt-1 min-w-full w-44 overflow-hidden p-1"
        >
          {options.map((opt) => {
            const Icon = opt.Icon;
            const selected = opt.value === value;
            return (
              <button
                key={opt.value || "none"}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-black/5 dark:hover:bg-white/5"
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
                  <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: opt.color }} />
                  <span className="truncate">{opt.label}</span>
                </span>
                {selected && <Check className="h-3 w-3 shrink-0" style={{ color: opt.color }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const STATUS_OPTIONS: ReadonlyArray<[CalcStatus, string]> = [
  ["", "Healthy"],
  ["brn", "Burned"],
  ["par", "Paralyzed"],
  ["psn", "Poisoned"],
  ["tox", "Toxic"],
  ["slp", "Asleep"],
  ["fbt", "Frostbite"],
];

const BOOST_FIELDS: ReadonlyArray<[keyof CalcBoosts, string]> = [
  ["attack", "Atk"],
  ["defense", "Def"],
  ["sp_atk", "SpA"],
  ["sp_def", "SpD"],
  ["speed", "Spe"],
];
const BOOST_VALUES = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6];

const SCREENS_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isReflect", label: "Reflect" },
  { key: "isLightScreen", label: "Light Screen" },
  { key: "isAuroraVeil", label: "Aurora Veil" },
  { key: "isTailwind", label: "Tailwind" },
  { key: "isHelpingHand", label: "Helping Hand" },
];

const MORE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  { key: "isProtected", label: "Protect" },
  { key: "isSeeded", label: "Leech Seed" },
  { key: "isForesight", label: "Foresight" },
];

const ALL_SIDE_TOGGLES: ReadonlyArray<{ key: SideBoolKey; label: string }> = [
  ...SCREENS_TOGGLES,
  { key: "isSR", label: "Stealth Rock" },
  ...MORE_TOGGLES,
];

const fmt = (s: string) => titleCaseSlug(s, /[-_\s]+/);

function formatQueueChipLabel(t: TrainerEntry, queueTitle: string): string {
  const full = formatTrainerDisplayName(t);
  if (/elite four|league/i.test(queueTitle)) {
    const trimmed = full.replace(/^(Elite Four|Champion)\s+/i, "").trim();
    if (trimmed) return trimmed;
  }
  return full;
}

function getKoStyle(ko: string, side: Side): CSSProperties {
  if (!ko || ko === "—") {
    return {
      backgroundColor: "var(--lab-ko-neutral-bg)",
      color: "var(--lab-ko-neutral-fg)",
      borderColor: "var(--lab-ko-neutral-border)",
    };
  }
  const lower = ko.toLowerCase();
  if (lower.includes("ohko")) {
    return side === "player"
      ? {
          backgroundColor: "var(--lab-ko-ohko-player-bg)",
          color: "var(--lab-ko-ohko-player-fg)",
          borderColor: "var(--lab-ko-ohko-player-border)",
        }
      : {
          backgroundColor: "var(--lab-ko-ohko-opp-bg)",
          color: "var(--lab-ko-ohko-opp-fg)",
          borderColor: "var(--lab-ko-ohko-opp-border)",
        };
  }
  if (lower.includes("2hko")) {
    return {
      backgroundColor: "var(--lab-ko-2hko-bg)",
      color: "var(--lab-ko-2hko-fg)",
      borderColor: "var(--lab-ko-2hko-border)",
    };
  }
  return {
    backgroundColor: "var(--lab-ko-neutral-bg)",
    color: "var(--lab-ko-neutral-fg)",
    borderColor: "var(--lab-ko-neutral-border)",
  };
}

function getActiveFieldChips(
  field: CalcFieldState,
  patchField: (p: Partial<CalcFieldState>) => void,
  toggleSide: (side: SideKey, k: SideBoolKey) => void,
  setSpikes: (side: SideKey, n: 0 | 1 | 2 | 3) => void,
): Array<{ id: string; scope: "global" | Side; prefix: string; label: string; onDismiss: () => void }> {
  const chips: Array<{ id: string; scope: "global" | Side; prefix: string; label: string; onDismiss: () => void }> = [];
  if (field.gameType === "Doubles") {
    chips.push({ id: "doubles", scope: "global", prefix: "Mode", label: "Doubles", onDismiss: () => patchField({ gameType: "Singles" }) });
  }
  if (field.weather) {
    chips.push({ id: "weather", scope: "global", prefix: "Weather", label: field.weather, onDismiss: () => patchField({ weather: "" }) });
  }
  if (field.terrain !== "None") {
    chips.push({ id: "terrain", scope: "global", prefix: "Terrain", label: field.terrain, onDismiss: () => patchField({ terrain: "None" }) });
  }
  if (field.isGravity) {
    chips.push({ id: "gravity", scope: "global", prefix: "Field", label: "Gravity", onDismiss: () => patchField({ isGravity: false }) });
  }
  if (field.isCrit) {
    chips.push({ id: "crit", scope: "global", prefix: "Crits", label: "All Crit", onDismiss: () => patchField({ isCrit: false }) });
  }
  for (const [sideKey, scope, prefix] of [
    ["playerSide", "player", "You"],
    ["opponentSide", "opponent", "Opp"],
  ] as const) {
    const sf = field[sideKey];
    for (const { key, label } of ALL_SIDE_TOGGLES) {
      if (sf[key]) {
        chips.push({ id: `${sideKey}-${key}`, scope, prefix, label, onDismiss: () => toggleSide(sideKey, key) });
      }
    }
    if (sf.spikes > 0) {
      chips.push({ id: `${sideKey}-spikes`, scope, prefix, label: `${sf.spikes}× Spikes`, onDismiss: () => setSpikes(sideKey, 0) });
    }
  }
  return chips;
}

function countTabMods({ playerSide: p, opponentSide: o }: CalcFieldState, tab: FieldTab): number {
  if (tab === "screens") {
    return SCREENS_TOGGLES.reduce((n, { key }) => n + Number(p[key]) + Number(o[key]), 0);
  }
  if (tab === "hazards") {
    return Number(p.isSR) + Number(o.isSR) + Number(p.spikes > 0) + Number(o.spikes > 0);
  }
  return MORE_TOGGLES.reduce((n, { key }) => n + Number(p[key]) + Number(o[key]), 0);
}

interface QueueDemoPreset {
  id: string;
  label: string;
  count: number;
  trainerId: string;
}

/** Shared interactive calc controller used by all 3 Original+A variations. */
function useProtoCalcController(props: DamageCalcWorkspaceProps) {
  const { bundle, dexIndex, run, levelCap, initialTrainerId, initialPartyIndex } = props;

  const aliveCaught = useMemo(() => getAliveCaughtEncounters(bundle, run), [bundle, run]);
  const partyCaught = useMemo(() => aliveCaught.filter((e) => e.status === "party"), [aliveCaught]);
  const boxCaught = useMemo(() => aliveCaught.filter((e) => e.status !== "party"), [aliveCaught]);

  const initialPlayer = useMemo(() => {
    const persisted = pruneStalePersistedDrafts(loadCalcDrafts(run.id), run);
    return resolveInitialCalcPlayer(bundle, run, persisted, levelCap ?? 50);
  }, [bundle, run, levelCap]);

  // Discover real multi-trainer queue presets from the active bundle so the user
  // can immediately preview Single Boss, Route Trainers (6+), and E4 / Champion queues.
  const queuePresets = useMemo<QueueDemoPreset[]>(() => {
    const presets: QueueDemoPreset[] = [];
    const entries = Object.entries(bundle.trainers);

    // 1. Gym / Single boss
    const singleBoss = entries.find(([id, t]) => {
      if (!t.is_boss) return false;
      const q = getTrainerRouteQueue(bundle, dexIndex, run, id);
      return !q || q.trainerIds.length <= 1;
    });
    if (singleBoss) {
      presets.push({
        id: "gym",
        label: `Single: ${formatTrainerDisplayName(singleBoss[1]).replace(/^Leader\s+/i, "")}`,
        count: 1,
        trainerId: singleBoss[0],
      });
    }

    // 2. Multi-trainer Route (prefer 6+ trainers to also demonstrate the overflow popover)
    let bestRoute: { trainerId: string; title: string; count: number } | null = null;
    for (const [id, t] of entries) {
      if (t.is_boss) continue;
      const q = getTrainerRouteQueue(bundle, dexIndex, run, id);
      if (!q || q.trainerIds.length < 3) continue;
      if (/elite four|league|champion/i.test(q.title)) continue;
      if (!bestRoute || (bestRoute.count < 6 && q.trainerIds.length > bestRoute.count)) {
        bestRoute = { trainerId: q.trainerIds[0], title: q.title, count: q.trainerIds.length };
        if (bestRoute.count >= 6 && bestRoute.count <= 10) break;
      }
    }
    if (bestRoute) {
      presets.push({
        id: "route",
        label: `Route: ${bestRoute.title}`,
        count: bestRoute.count,
        trainerId: bestRoute.trainerId,
      });
    }

    // 3. Elite Four & Champion gauntlet
    let e4Preset: { trainerId: string; title: string; count: number } | null = null;
    for (const [id, t] of entries) {
      if (!t.is_boss) continue;
      const q = getTrainerRouteQueue(bundle, dexIndex, run, id);
      if (q && q.trainerIds.length >= 4 && /elite four|league|champion/i.test(q.title)) {
        e4Preset = { trainerId: q.trainerIds[0], title: q.title, count: q.trainerIds.length };
        break;
      }
    }
    if (e4Preset) {
      presets.push({
        id: "e4",
        label: "E4 & Champion",
        count: e4Preset.count,
        trainerId: e4Preset.trainerId,
      });
    }

    return presets;
  }, [bundle, dexIndex, run]);

  const initialTrainer = useMemo(() => {
    // Default to E4 & Champion or Route queue if no explicit trainer was requested,
    // so multi-trainer view is immediately visible on load!
    const nextBoss = getNextBoss(dexIndex, run.beatenTrainers ?? {});
    const id =
      (initialTrainerId && bundle.trainers[initialTrainerId] ? initialTrainerId : null) ??
      queuePresets.find((p) => p.id === "e4")?.trainerId ??
      queuePresets.find((p) => p.id === "route")?.trainerId ??
      nextBoss?.id ??
      Object.keys(bundle.trainers)[0] ??
      null;
    const trainer = id ? bundle.trainers[id] : undefined;
    const pIdx = trainer && initialPartyIndex !== undefined && trainer.party[initialPartyIndex] ? initialPartyIndex : 0;
    const state = trainer?.party[pIdx]
      ? buildCalcStateFromTrainerPokemon(bundle, trainer.party[pIdx])
      : buildCalcStateFromPokemon(bundle, getDefaultPokemonSlug(bundle), levelCap ?? 50);
    return { trainerId: id, partyIndex: pIdx, state };
  }, [bundle, dexIndex, run, initialTrainerId, initialPartyIndex, levelCap, queuePresets]);

  const [teamTab, setTeamTab] = useState<TeamTab>(aliveCaught.length > 0 ? "roster" : "custom");
  const [selectedLocId, setSelectedLocId] = useState<string | null>(initialPlayer.locationId);
  const [playerState, setPlayerState] = useState<CalcPokemonState>(initialPlayer.state);
  const [selectedTrainerId, setSelectedTrainerId] = useState<string | null>(initialTrainer.trainerId);
  const [selectedPartyIdx, setSelectedPartyIdx] = useState<number>(initialTrainer.partyIndex);
  const [opponentState, setOpponentState] = useState<CalcPokemonState>(initialTrainer.state);
  const [rosterSearch, setRosterSearch] = useState("");
  const [trainerSearch, setTrainerSearch] = useState("");
  const [trainerDropdownOpen, setTrainerDropdownOpen] = useState(false);
  const [fieldState, setFieldState] = useState<CalcFieldState>(() => ({
    ...DEFAULT_FIELD_STATE,
    playerCrits: [...NO_CRITS],
    opponentCrits: [...NO_CRITS],
    playerSide: { ...DEFAULT_SIDE_FIELD },
    opponentSide: { ...DEFAULT_SIDE_FIELD },
  }));
  const [fieldTab, setFieldTab] = useState<FieldTab>("screens");
  const [selectedMoveKey, setSelectedMoveKey] = useState<{ side: Side; index: number } | null>({ side: "player", index: 0 });
  const [pinnedToast, setPinnedToast] = useState<string | null>(null);

  const activeTrainer: TrainerEntry | undefined = selectedTrainerId ? bundle.trainers[selectedTrainerId] : undefined;

  const allTrainers = useMemo(() => {
    return Object.entries(bundle.trainers)
      .map(([id, trainer]) => ({ id, trainer }))
      .sort((a, b) => Number(b.trainer.is_boss) - Number(a.trainer.is_boss) || formatTrainerDisplayName(a.trainer).localeCompare(formatTrainerDisplayName(b.trainer)));
  }, [bundle.trainers]);

  const filteredTrainers = useMemo(() => {
    const q = trainerSearch.trim().toLowerCase();
    if (!q) return allTrainers.slice(0, 40);
    return allTrainers
      .filter((x) => {
        const loc = x.trainer.location_id ? bundle.locations[x.trainer.location_id]?.name ?? "" : "";
        return formatTrainerDisplayName(x.trainer).toLowerCase().includes(q) || loc.toLowerCase().includes(q);
      })
      .slice(0, 32);
  }, [allTrainers, trainerSearch, bundle.locations]);

  const effectiveQueue = useMemo(() => {
    if (props.trainerQueue && props.trainerQueue.trainerIds.some((id) => Boolean(bundle.trainers[id]))) {
      return props.trainerQueue;
    }
    if (!selectedTrainerId || !activeTrainer) return null;
    const derived = getTrainerRouteQueue(bundle, dexIndex, run, selectedTrainerId);
    if (derived && derived.trainerIds.length > 0) return derived;
    const locName = activeTrainer.location_id ? bundle.locations[activeTrainer.location_id]?.name : undefined;
    return {
      title: locName ?? formatTrainerDisplayName(activeTrainer),
      trainerIds: [selectedTrainerId],
    };
  }, [props.trainerQueue, bundle, dexIndex, run, selectedTrainerId, activeTrainer]);

  const validQueueIds = useMemo(
    () => (effectiveQueue ? effectiveQueue.trainerIds.filter((id) => Boolean(bundle.trainers[id])) : []),
    [effectiveQueue, bundle.trainers],
  );
  const activeQueueIndex = selectedTrainerId ? validQueueIds.indexOf(selectedTrainerId) : -1;

  const matchup: MatchupCalcResult = useMemo(
    () => calculateMatchup(bundle, playerState, opponentState, fieldState),
    [bundle, playerState, opponentState, fieldState],
  );

  const activeMoveSelection = useMemo(() => {
    if (selectedMoveKey) {
      const list = selectedMoveKey.side === "player" ? matchup.playerMoves : matchup.opponentMoves;
      const hit = list[selectedMoveKey.index];
      if (hit) return { side: selectedMoveKey.side, index: selectedMoveKey.index, result: hit };
    }
    if (matchup.playerMoves[0]) return { side: "player" as const, index: 0, result: matchup.playerMoves[0] };
    if (matchup.opponentMoves[0]) return { side: "opponent" as const, index: 0, result: matchup.opponentMoves[0] };
    return null;
  }, [selectedMoveKey, matchup]);

  const selectPlayerEncounter = (locId: string) => {
    const enc = run.encounters[locId];
    if (!enc || !enc.pokemonSlug) return;
    setSelectedLocId(locId);
    setPlayerState(buildCalcStateFromEncounter(bundle, enc));
    setFieldState((p) => ({ ...p, playerCrits: [...NO_CRITS] }));
  };

  const selectCustomSpecies = (slug: string) => {
    if (!slug || !bundle.pokemon[slug]) return;
    setSelectedLocId(null);
    setPlayerState(buildCalcStateFromPokemon(bundle, slug, levelCap ?? playerState.level));
    setFieldState((p) => ({ ...p, playerCrits: [...NO_CRITS] }));
  };

  const selectTrainer = (trainerId: string) => {
    const t = bundle.trainers[trainerId];
    if (!t) return;
    setSelectedTrainerId(trainerId);
    setSelectedPartyIdx(0);
    setTrainerDropdownOpen(false);
    setTrainerSearch("");
    if (t.party[0]) {
      setOpponentState(buildCalcStateFromTrainerPokemon(bundle, t.party[0]));
    }
    setFieldState((p) => ({
      ...p,
      gameType: t.battle_format === "doubles" || t.battle_format === "multi" ? "Doubles" : "Singles",
      opponentCrits: [...NO_CRITS],
    }));
  };

  const selectOpponentSlot = (idx: number) => {
    if (!activeTrainer?.party[idx]) return;
    setSelectedPartyIdx(idx);
    setOpponentState(buildCalcStateFromTrainerPokemon(bundle, activeTrainer.party[idx]));
    setFieldState((p) => ({ ...p, opponentCrits: [...NO_CRITS] }));
  };

  const stepQueue = (delta: -1 | 1) => {
    if (validQueueIds.length < 2) return;
    const nextIdx = activeQueueIndex + delta;
    if (nextIdx >= 0 && nextIdx < validQueueIds.length) {
      selectTrainer(validQueueIds[nextIdx]);
    }
  };

  const patchField = (patch: Partial<CalcFieldState>) => setFieldState((p) => ({ ...p, ...patch }));
  const toggleSideFlag = (side: SideKey, key: SideBoolKey) =>
    setFieldState((p) => ({ ...p, [side]: { ...p[side], [key]: !p[side][key] } }));
  const setSpikes = (side: SideKey, spikes: 0 | 1 | 2 | 3) =>
    setFieldState((p) => ({ ...p, [side]: { ...p[side], spikes } }));
  const toggleMoveCrit = (side: Side, slotIndex: number) => {
    setFieldState((p) => {
      const key = side === "player" ? "playerCrits" : "opponentCrits";
      const next = [...p[key]] as [boolean, boolean, boolean, boolean];
      if (slotIndex >= 0 && slotIndex < 4) next[slotIndex] = !next[slotIndex];
      return { ...p, isCrit: false, [key]: next };
    });
  };
  const resetField = () =>
    setFieldState((p) => ({
      ...DEFAULT_FIELD_STATE,
      gameType: p.gameType,
      playerCrits: [...NO_CRITS],
      opponentCrits: [...NO_CRITS],
      playerSide: { ...DEFAULT_SIDE_FIELD },
      opponentSide: { ...DEFAULT_SIDE_FIELD },
    }));

  const handlePinNote = () => {
    if (!activeMoveSelection || !selectedTrainerId) return;
    const prefix = activeMoveSelection.side === "opponent" ? "OPP " : "";
    props.onPinCalcNote?.(selectedTrainerId, `${prefix}${activeMoveSelection.result.fullDesc}`);
    setPinnedToast("Pinned to Prep Notes");
  };

  useEffect(() => {
    if (!pinnedToast) return;
    const id = window.setTimeout(() => setPinnedToast(null), 1800);
    return () => window.clearTimeout(id);
  }, [pinnedToast]);

  const activeFieldChips = useMemo(
    () => getActiveFieldChips(fieldState, patchField, toggleSideFlag, setSpikes),
    [fieldState],
  );

  const filteredParty = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return partyCaught;
    return partyCaught.filter((e) => {
      const sp = e.pokemonSlug ? bundle.pokemon[e.pokemonSlug] : undefined;
      return (e.nickname || "").toLowerCase().includes(q) || (sp?.display_name ?? e.pokemonSlug ?? "").toLowerCase().includes(q);
    });
  }, [partyCaught, rosterSearch, bundle.pokemon]);

  const filteredBox = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return boxCaught;
    return boxCaught.filter((e) => {
      const sp = e.pokemonSlug ? bundle.pokemon[e.pokemonSlug] : undefined;
      return (e.nickname || "").toLowerCase().includes(q) || (sp?.display_name ?? e.pokemonSlug ?? "").toLowerCase().includes(q);
    });
  }, [boxCaught, rosterSearch, bundle.pokemon]);

  const isBeaten = (id: string) => Boolean(run.beatenTrainers?.[id]?.beaten);

  return {
    aliveCaught,
    partyCaught,
    boxCaught,
    filteredParty,
    filteredBox,
    teamTab,
    setTeamTab,
    rosterSearch,
    setRosterSearch,
    trainerSearch,
    setTrainerSearch,
    trainerDropdownOpen,
    setTrainerDropdownOpen,
    filteredTrainers,
    queuePresets,
    selectedLocId,
    playerState,
    setPlayerState,
    selectedTrainerId,
    activeTrainer,
    selectedPartyIdx,
    opponentState,
    setOpponentState,
    effectiveQueue,
    validQueueIds,
    activeQueueIndex,
    fieldState,
    fieldTab,
    setFieldTab,
    patchField,
    toggleSideFlag,
    setSpikes,
    toggleMoveCrit,
    resetField,
    activeFieldChips,
    matchup,
    activeMoveSelection,
    setSelectedMoveKey,
    selectPlayerEncounter,
    selectCustomSpecies,
    selectTrainer,
    selectOpponentSlot,
    stepQueue,
    isBeaten,
    handlePinNote,
    pinnedToast,
  };
}

type CalcController = ReturnType<typeof useProtoCalcController>;

/* ============================================================================
   SHARED LAB PRIMITIVES (Balanced Original + Lab Surface Grammar)
   ============================================================================ */

/** Inline proportional damage bar inside each matchup row */
function InlineDamageBar({ move, side }: { move: MoveCalcResult; side: Side }): ReactElement {
  const minW = Math.min(100, Math.max(0, move.minPercent));
  const maxW = Math.min(100, Math.max(minW, move.maxPercent));
  const barColor = side === "player" ? "var(--lab-calc-player-bar)" : "var(--lab-calc-opp-bar)";
  const rangeColor = side === "player" ? "var(--lab-calc-player-bar-range)" : "var(--lab-calc-opp-bar-range)";

  return (
    <div
      className="relative h-1.5 w-full overflow-hidden rounded-[3px]"
      style={{ backgroundColor: "var(--lab-bar-track)" }}
      aria-hidden="true"
    >
      <div
        className="absolute inset-y-0 left-0 rounded-[3px] transition-all duration-150"
        style={{ width: `${maxW}%`, backgroundColor: rangeColor }}
      />
      <div
        className="absolute inset-y-0 left-0 rounded-[3px] transition-all duration-150"
        style={{ width: `${minW}%`, backgroundColor: barColor }}
      />
      <div
        className="absolute inset-y-0 left-1/2 w-px opacity-35"
        style={{ backgroundColor: "var(--ce-text-muted)" }}
      />
    </div>
  );
}

/** Matchup Move Row with inline proportional damage bar */
function LabMoveRow({
  move,
  side,
  selected,
  bundle,
  compact,
  onSelect,
  onToggleCrit,
}: {
  move: MoveCalcResult;
  side: Side;
  selected: boolean;
  bundle: GameBundle;
  compact: boolean;
  onSelect: () => void;
  onToggleCrit: () => void;
}): ReactElement {
  const isStatus = move.category === "status";
  const ko = isStatus ? "—" : move.koText;
  const moveEntry = bundle.moves[move.moveSlug];
  const tooltip = formatMoveTooltip(move.moveName, moveEntry);
  const selCls = selected ? (side === "player" ? "lab-move-row-sel-player" : "lab-move-row-sel-opp") : "";

  return (
    <div
      onClick={onSelect}
      className={`lab-move-row cursor-pointer ${compact ? "px-2 py-1.5" : "px-2.5 py-2"} ${selCls}`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
        <HoverTooltip heading={tooltip.heading} text={tooltip.text} className="min-w-0 flex-1">
          <button
            type="button"
            aria-pressed={selected}
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            className="grid min-w-0 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1.5 text-left focus:outline-none"
          >
            <span className="truncate text-xs font-semibold">{move.moveName}</span>
            <TypeBadge type={move.moveType} size="xs" />
            <CategoryBadge category={move.category} />
          </button>
        </HoverTooltip>

        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
          <div className="w-10 shrink-0 text-center">
            {isStatus ? (
              <span className="text-[11px] lab-muted opacity-50">—</span>
            ) : (
              <button
                type="button"
                aria-pressed={move.isCrit}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCrit();
                  onSelect();
                }}
                className="w-full cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold border transition"
                style={
                  move.isCrit
                    ? {
                        backgroundColor: "var(--lab-crit-bg)",
                        color: "var(--lab-crit-fg)",
                        borderColor: "var(--lab-crit-border)",
                      }
                    : {
                        backgroundColor: "var(--ce-surface)",
                        color: "var(--ce-text-muted)",
                        borderColor: "var(--ce-border)",
                      }
                }
              >
                Crit
              </button>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2 sm:ml-0">
            <span className="w-[88px] shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums">
              {isStatus ? "Status" : `${move.minPercent}%–${move.maxPercent}%`}
            </span>
            <span
              title={ko !== "—" ? ko : undefined}
              className="flex h-6 w-[112px] shrink-0 items-center justify-center overflow-hidden rounded-md border px-1.5 text-center font-semibold"
              style={getKoStyle(ko, side)}
            >
              <span
                className={`line-clamp-2 break-words ${
                  ko.length <= 18 ? "text-[10px] leading-tight" : ko.length <= 30 ? "text-[9px] leading-[1.05]" : "text-[8px] leading-none"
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
}

/** Recessed Tonal Roll Ledger Strip (replaces dark navy bar on light themes) */
function LabRollLedgerStrip({
  ctrl,
  attached = false,
}: {
  ctrl: CalcController;
  attached?: boolean;
}): ReactElement {
  const sel = ctrl.activeMoveSelection;
  const spineColor = sel
    ? sel.side === "player"
      ? "var(--lab-calc-player-bar)"
      : "var(--lab-calc-opp-bar)"
    : "var(--ce-border)";

  return (
    <div
      className={attached ? "border-t px-3 py-2.5" : "lab-well px-3 py-2.5"}
      style={{
        backgroundColor: "var(--ce-well)",
        borderColor: "var(--lab-divider)",
        borderLeft: attached ? undefined : `3px solid ${spineColor}`,
      }}
    >
      {sel ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                style={
                  sel.side === "player"
                    ? { backgroundColor: "var(--lab-calc-player-soft)", color: "var(--lab-calc-player)" }
                    : { backgroundColor: "var(--lab-calc-opp-soft)", color: "var(--lab-calc-opp)" }
                }
              >
                {sel.side === "player" ? "Your Roll" : "Opp Roll"}
              </span>
              <span className="font-semibold break-words">{sel.result.fullDesc}</span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-[11px] font-medium lab-muted tabular-nums">
                {sel.result.minDamage}–{sel.result.maxDamage} / {sel.result.defenderMaxHp} HP
              </span>
              {ctrl.selectedTrainerId && (
                <button
                  type="button"
                  onClick={ctrl.handlePinNote}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition"
                  style={{
                    backgroundColor: "var(--ce-surface)",
                    borderColor: "var(--ce-border)",
                    color: "var(--ce-text)",
                  }}
                >
                  <NotebookPen className="h-3 w-3" />
                  <span>{ctrl.pinnedToast ?? "Pin to Prep"}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
            <span className="font-semibold uppercase tracking-wider text-[10px] lab-muted">16 Rolls</span>
            <span className="font-mono lab-muted break-words tabular-nums">
              ({sel.result.rolls.join(", ")})
            </span>
          </div>
        </div>
      ) : (
        <div className="text-xs lab-muted">Select any move above to inspect its 16 damage rolls.</div>
      )}
    </div>
  );
}

/** Symmetrical 50/50 Team & Opponent Trainer Pickers (Original balance + Lab surfaces + Multi-Trainer Queue) */
function BalancedTeamAndTrainerPickers({
  props,
  ctrl,
  mobileSide,
  compactHeight = false,
}: {
  props: DamageCalcWorkspaceProps;
  ctrl: CalcController;
  mobileSide: Side;
  compactHeight?: boolean;
}): ReactElement {
  const { bundle, onOpenTab, onToggleTrainerBeaten } = props;
  const [queuePopoverOpen, setQueuePopoverOpen] = useState(false);
  const queuePopoverRef = useRef<HTMLDivElement>(null);
  const trainerComboRef = useRef<HTMLDivElement>(null);
  const closeQueuePopover = useCallback(() => setQueuePopoverOpen(false), []);
  const closeTrainerCombo = useCallback(() => ctrl.setTrainerDropdownOpen(false), [ctrl]);

  usePopoverDismiss(queuePopoverOpen, queuePopoverRef, closeQueuePopover);
  usePopoverDismiss(ctrl.trainerDropdownOpen, trainerComboRef, closeTrainerCombo);

  const renderSlotCard = ({
    key,
    pokemonSlug,
    displayName,
    subtitle,
    level,
    selected,
    side,
    onClick,
  }: {
    key: string;
    pokemonSlug: string;
    displayName: string;
    subtitle: string;
    level: number;
    selected: boolean;
    side: Side;
    onClick: () => void;
  }) => {
    const sp = bundle.pokemon[pokemonSlug];
    if (!sp) return null;
    const types = sp.types ?? [];
    const activeStyle: CSSProperties =
      side === "player"
        ? {
            backgroundColor: "var(--lab-calc-player-soft)",
            borderColor: "var(--lab-calc-player-bar)",
            boxShadow: "inset 0 0 0 1px var(--lab-calc-player-border)",
          }
        : {
            backgroundColor: "var(--lab-calc-opp-soft)",
            borderColor: "var(--lab-calc-opp-bar)",
            boxShadow: "inset 0 0 0 1px var(--lab-calc-opp-border)",
          };

    return (
      <button
        key={key}
        type="button"
        onClick={onClick}
        className="relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-md border px-2 py-1.5 text-left transition"
        style={
          selected
            ? activeStyle
            : {
                backgroundColor: "var(--ce-surface)",
                borderColor: "var(--lab-divider)",
              }
        }
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <PokemonBoxIcon pokemon={sp} className="h-5 w-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[11px] font-semibold leading-tight">{displayName}</span>
            <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] leading-tight lab-muted">
              <span className="truncate">{subtitle}</span>
              <span className="shrink-0 font-mono tabular-nums">Lv.{level}</span>
            </div>
          </div>
        </div>
        {types.length > 0 && (
          <div className="flex h-[3px] w-full overflow-hidden rounded-[2px]" aria-hidden="true">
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
  };

  const minHeightCls = compactHeight ? "min-h-[240px]" : "min-h-[296px]";
  const scrollHeightCls = compactHeight ? "max-h-[168px]" : "max-h-[214px]";

  return (
    <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
      {/* LEFT: YOUR TEAM (Balanced 50%) */}
      <section
        aria-label="Your team selector"
        className={`lab-sheet lab-calc-spine-player p-3 flex-col gap-2.5 ${minHeightCls} ${
          mobileSide === "player" ? "flex" : "hidden lg:flex"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="text-[11px] font-bold tracking-wider uppercase"
              style={{ color: "var(--lab-calc-player)" }}
            >
              Your Team
            </span>
            <button
              type="button"
              onClick={() => {
                if (ctrl.selectedLocId) ctrl.selectPlayerEncounter(ctrl.selectedLocId);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium lab-muted transition hover:opacity-100"
              style={{ borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)" }}
            >
              <RefreshCw className="h-3 w-3" />
              <span>Re-sync</span>
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Team source"
            className="inline-flex rounded-md border p-0.5"
            style={{ backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)" }}
          >
            {([
              { id: "roster" as const, label: `Team & Box (${ctrl.aliveCaught.length})` },
              { id: "custom" as const, label: "Custom" },
            ]).map(({ id, label }) => {
              const active = ctrl.teamTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => ctrl.setTeamTab(id)}
                  className="cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold transition"
                  style={
                    active
                      ? { backgroundColor: "var(--ce-surface)", color: "var(--ce-text)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                      : { color: "var(--ce-text-muted)" }
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {ctrl.teamTab === "roster" ? (
          ctrl.aliveCaught.length > 0 ? (
            <div className="flex flex-1 flex-col gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
                <input
                  type="text"
                  value={ctrl.rosterSearch}
                  onChange={(e) => ctrl.setRosterSearch(e.target.value)}
                  placeholder="Filter team & box by nickname, species, or type..."
                  className="lab-select w-full py-1.5 pr-6 pl-8 text-xs"
                />
                {ctrl.rosterSearch && (
                  <button
                    type="button"
                    onClick={() => ctrl.setRosterSearch("")}
                    aria-label="Clear filter"
                    className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer lab-muted"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className={`${scrollHeightCls} overflow-y-auto pr-0.5 space-y-2.5 sm-visible-scrollbar`}>
                {ctrl.filteredParty.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Party</span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium lab-muted tabular-nums"
                        style={{ backgroundColor: "var(--ce-well)" }}
                      >
                        {ctrl.filteredParty.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {ctrl.filteredParty.map((enc) => {
                        if (!enc.pokemonSlug) return null;
                        const sp = bundle.pokemon[enc.pokemonSlug];
                        if (!sp) return null;
                        const nick = enc.nickname.trim();
                        return renderSlotCard({
                          key: enc.locationId,
                          pokemonSlug: enc.pokemonSlug,
                          displayName: nick || sp.display_name,
                          subtitle: nick ? sp.display_name : sp.types.map((t) => titleCaseSlug(t, "-")).join(" / "),
                          level: enc.level ?? 50,
                          selected: ctrl.selectedLocId === enc.locationId,
                          side: "player",
                          onClick: () => ctrl.selectPlayerEncounter(enc.locationId),
                        });
                      })}
                    </div>
                  </div>
                )}

                {ctrl.filteredBox.length > 0 && (
                  <div
                    className={`space-y-1.5 ${ctrl.filteredParty.length > 0 ? "border-t pt-2" : ""}`}
                    style={{ borderColor: "var(--lab-divider)" }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold tracking-wider uppercase lab-muted">Box</span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium lab-muted tabular-nums"
                        style={{ backgroundColor: "var(--ce-well)" }}
                      >
                        {ctrl.filteredBox.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {ctrl.filteredBox.map((enc) => {
                        if (!enc.pokemonSlug) return null;
                        const sp = bundle.pokemon[enc.pokemonSlug];
                        if (!sp) return null;
                        const nick = enc.nickname.trim();
                        return renderSlotCard({
                          key: enc.locationId,
                          pokemonSlug: enc.pokemonSlug,
                          displayName: nick || sp.display_name,
                          subtitle: nick ? sp.display_name : sp.types.map((t) => titleCaseSlug(t, "-")).join(" / "),
                          level: enc.level ?? 50,
                          selected: ctrl.selectedLocId === enc.locationId,
                          side: "player",
                          onClick: () => ctrl.selectPlayerEncounter(enc.locationId),
                        });
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="lab-well p-3 text-xs lab-muted">
              No caught Pokémon in this run yet — switch to Custom above to theorycraft.
            </div>
          )
        ) : (
          <div className="space-y-2">
            <select
              aria-label="Custom player Pokémon"
              value={ctrl.playerState.pokemonSlug}
              onChange={(e) => ctrl.selectCustomSpecies(e.target.value)}
              className="lab-select w-full px-2.5 py-1.5 text-xs"
            >
              {Object.entries(bundle.pokemon)
                .sort((a, b) => a[1].id - b[1].id)
                .map(([slug, p]) => (
                  <option key={slug} value={slug}>
                    #{p.regional_dex ?? p.id} {p.display_name}
                  </option>
                ))}
            </select>
            <p className="text-[11px] lab-muted">
              Theorycraft any species from this game without modifying your run roster.
            </p>
          </div>
        )}
      </section>

      {/* RIGHT: OPPONENT TRAINER (Balanced 50% + Multi-Trainer Queue Rail & Overflow Popover) */}
      <section
        aria-label="Opponent trainer selector"
        className={`lab-sheet lab-calc-spine-opp p-3 flex-col gap-2.5 ${minHeightCls} ${
          mobileSide === "opponent" ? "flex" : "hidden lg:flex"
        }`}
      >
        {/* Row 1: Title + Queue Badge (with >5 dropdown) + Trainer Card link */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className="text-[11px] font-bold tracking-wider uppercase"
              style={{ color: "var(--lab-calc-opp)" }}
            >
              Opponent Trainer
            </span>

            {ctrl.effectiveQueue && (
              ctrl.validQueueIds.length > 5 ? (
                <div ref={queuePopoverRef} className="relative">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={queuePopoverOpen}
                    onClick={() => setQueuePopoverOpen((o) => !o)}
                    className="lab-calc-chip-opp inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold transition"
                  >
                    <span className="truncate max-w-[160px]">{ctrl.effectiveQueue.title}</span>
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      {Math.max(ctrl.activeQueueIndex, 0) + 1}/{ctrl.validQueueIds.length}
                    </span>
                    <ChevronDown className={`h-3 w-3 transition-transform ${queuePopoverOpen ? "rotate-180" : ""}`} />
                  </button>

                  {queuePopoverOpen && (
                    <div
                      role="listbox"
                      aria-label={`${ctrl.effectiveQueue.title} trainer list`}
                      className="lab-floating absolute top-full left-0 z-40 mt-1 max-h-64 w-64 overflow-y-auto p-1 sm-visible-scrollbar"
                    >
                      {ctrl.validQueueIds.map((id, idx) => {
                        const t = bundle.trainers[id];
                        const beaten = ctrl.isBeaten(id);
                        const active = id === ctrl.selectedTrainerId;
                        return (
                          <button
                            key={id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              ctrl.selectTrainer(id);
                              setQueuePopoverOpen(false);
                            }}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition"
                            style={
                              active
                                ? {
                                    backgroundColor: "var(--lab-calc-opp-soft)",
                                    color: "var(--lab-calc-opp)",
                                    fontWeight: 600,
                                  }
                                : undefined
                            }
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="w-4 shrink-0 text-center font-mono text-[10px] lab-muted">
                                {beaten ? <Check className="mx-auto h-3 w-3 text-emerald-600" /> : `${idx + 1}.`}
                              </span>
                              <span className="truncate">{formatTrainerDisplayName(t)}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10px] lab-muted tabular-nums">
                              {t.level_cap !== null ? `Cap ${t.level_cap}` : `${t.party.length} mon`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <span className="lab-calc-chip-opp inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold">
                  <span className="truncate max-w-[160px]">{ctrl.effectiveQueue.title}</span>
                  {ctrl.validQueueIds.length > 1 && (
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      {Math.max(ctrl.activeQueueIndex, 0) + 1}/{ctrl.validQueueIds.length}
                    </span>
                  )}
                </span>
              )
            )}
          </div>

          {onOpenTab && ctrl.selectedTrainerId && ctrl.activeTrainer && (
            <button
              type="button"
              onClick={() => onOpenTab("trainer", ctrl.selectedTrainerId!, ctrl.activeTrainer!.name)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-semibold transition"
              style={{ color: "var(--ce-accent)" }}
            >
              <span>Trainer card</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Row 2: Searchable Trainer Combobox + Prev/Next Stepper + Mark Defeated */}
        <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
          <div ref={trainerComboRef} className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />
            <input
              type="text"
              aria-label="Opponent trainer"
              value={
                ctrl.trainerDropdownOpen
                  ? ctrl.trainerSearch
                  : ctrl.activeTrainer
                    ? `${formatTrainerDisplayName(ctrl.activeTrainer)}${
                        ctrl.activeTrainer.level_cap !== null ? ` (Cap ${ctrl.activeTrainer.level_cap})` : ""
                      }`
                    : ""
              }
              onFocus={() => {
                ctrl.setTrainerDropdownOpen(true);
                ctrl.setTrainerSearch("");
              }}
              onChange={(e) => {
                ctrl.setTrainerDropdownOpen(true);
                ctrl.setTrainerSearch(e.target.value);
              }}
              placeholder="Search trainers, routes, or gyms..."
              className="lab-select w-full py-1.5 pr-7 pl-8 text-xs font-medium"
            />
            <ChevronDown className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 lab-muted" />

            {ctrl.trainerDropdownOpen && (
              <div className="lab-floating absolute top-full left-0 z-40 mt-1 max-h-60 w-full overflow-y-auto p-1 sm-visible-scrollbar">
                {ctrl.filteredTrainers.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs lab-muted">No trainers match</div>
                ) : (
                  ctrl.filteredTrainers.map(({ id, trainer }) => {
                    const active = id === ctrl.selectedTrainerId;
                    const loc = trainer.location_id ? bundle.locations[trainer.location_id]?.name : undefined;
                    return (
                      <button
                        key={id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => ctrl.selectTrainer(id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition"
                        style={
                          active
                            ? { backgroundColor: "var(--lab-calc-opp-soft)", color: "var(--lab-calc-opp)", fontWeight: 600 }
                            : undefined
                        }
                      >
                        <span className="truncate">{formatTrainerDisplayName(trainer)}</span>
                        <span className="shrink-0 text-[10px] lab-muted">{loc ?? (trainer.is_boss ? "Boss" : "")}</span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {ctrl.validQueueIds.length > 1 && (
              <div
                className="inline-flex items-center rounded-md border overflow-hidden"
                style={{ borderColor: "var(--ce-border)", backgroundColor: "var(--ce-surface)" }}
              >
                <button
                  type="button"
                  onClick={() => ctrl.stepQueue(-1)}
                  disabled={ctrl.activeQueueIndex <= 0}
                  aria-label="Previous trainer"
                  className="cursor-pointer px-1.5 py-1.5 transition disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => ctrl.stepQueue(1)}
                  disabled={ctrl.activeQueueIndex >= ctrl.validQueueIds.length - 1}
                  aria-label="Next trainer"
                  className="cursor-pointer border-l px-1.5 py-1.5 transition disabled:opacity-35 disabled:cursor-not-allowed"
                  style={{ borderColor: "var(--lab-divider)" }}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {onToggleTrainerBeaten && ctrl.selectedTrainerId && (
              <BeatenToggleButton
                resetKey={ctrl.selectedTrainerId}
                isBeaten={ctrl.isBeaten(ctrl.selectedTrainerId)}
                onToggle={(n) => onToggleTrainerBeaten(ctrl.selectedTrainerId!, n)}
                variant="calc"
                unbeatenLabel="Mark defeated"
              />
            )}
          </div>
        </div>

        {/* Row 3: Multi-Trainer Queue Rail (Route Trainers or E4 / Champion Gauntlet) */}
        {ctrl.effectiveQueue && ctrl.validQueueIds.length > 1 && (
          <div
            aria-label={`${ctrl.effectiveQueue.title} trainers`}
            className="lab-well flex items-center gap-1 overflow-x-auto p-1 sm-visible-scrollbar"
          >
            {ctrl.validQueueIds.map((id) => {
              const t = bundle.trainers[id];
              const chipLbl = formatQueueChipLabel(t, ctrl.effectiveQueue!.title);
              const beaten = ctrl.isBeaten(id);
              const active = id === ctrl.selectedTrainerId;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => ctrl.selectTrainer(id)}
                  title={`${formatTrainerDisplayName(t)} (${t.party.length} Pokémon)`}
                  className="inline-flex flex-auto shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] transition"
                  style={
                    active
                      ? {
                          backgroundColor: "var(--ce-surface)",
                          borderColor: "var(--lab-calc-opp-bar)",
                          color: "var(--ce-text)",
                          fontWeight: 600,
                          boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                        }
                      : {
                          backgroundColor: "transparent",
                          borderColor: "transparent",
                          color: "var(--ce-text-muted)",
                        }
                  }
                >
                  {beaten && <Check className="h-3 w-3 shrink-0 text-emerald-600" />}
                  <span className="max-w-[180px] truncate">{chipLbl}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Row 4: Opponent Party 3-Column Rich Slot Cards (Mirrors Your Team!) */}
        {ctrl.activeTrainer && ctrl.activeTrainer.party.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {ctrl.activeTrainer.party.map((mon, idx) => {
              const sp = bundle.pokemon[mon.pokemon_id];
              const displayName = sp?.display_name ?? fmt(mon.pokemon_id);
              const typeLabel = (sp?.types ?? []).map((t) => titleCaseSlug(t, "-")).join(" / ");
              return renderSlotCard({
                key: `${mon.pokemon_id}-${idx}`,
                pokemonSlug: mon.pokemon_id,
                displayName,
                subtitle: typeLabel || "—",
                level: mon.level,
                selected: ctrl.selectedPartyIdx === idx,
                side: "opponent",
                onClick: () => ctrl.selectOpponentSlot(idx),
              });
            })}
          </div>
        )}

        {/* Prototype-only quick-preview bar so user can test Route vs E4 vs Single Boss in 1 click */}
        {ctrl.queuePresets.length > 0 && (
          <div
            className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-2 text-[10px]"
            style={{ borderColor: "var(--lab-divider)" }}
          >
            <span className="font-semibold uppercase tracking-wider lab-muted">Preview Queue:</span>
            {ctrl.queuePresets.map((preset) => {
              const inPreset =
                (preset.id === "gym" && ctrl.validQueueIds.length <= 1 && ctrl.selectedTrainerId === preset.trainerId) ||
                (preset.id !== "gym" && ctrl.validQueueIds.includes(preset.trainerId));
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => ctrl.selectTrainer(preset.trainerId)}
                  className="cursor-pointer rounded border px-1.5 py-0.5 font-semibold transition"
                  style={
                    inPreset
                      ? {
                          backgroundColor: "var(--lab-calc-opp-soft)",
                          borderColor: "var(--lab-calc-opp-border)",
                          color: "var(--lab-calc-opp)",
                        }
                      : {
                          backgroundColor: "var(--ce-well)",
                          borderColor: "var(--lab-divider)",
                          color: "var(--ce-text-muted)",
                        }
                  }
                >
                  {preset.label}
                  {preset.count > 1 ? ` (${preset.count})` : ""}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/** Center 256px Field Modifiers Panel (Original xl geometry, cleanly modifiers-only since Speed Check lives in Matchup Ledger) */
function LabCenterFieldPanel({ ctrl }: { ctrl: CalcController }): ReactElement {
  const { fieldState, fieldTab, setFieldTab } = ctrl;

  const sideToggle = (sk: SideKey, side: Side, key: SideBoolKey, label: string) => {
    const active = fieldState[sk][key];
    return (
      <button
        key={`${sk}-${key}`}
        type="button"
        aria-pressed={active}
        onClick={() => ctrl.toggleSideFlag(sk, key)}
        className={`cursor-pointer truncate rounded-md border px-2 py-1 text-center text-[11px] font-medium transition ${
          active ? (side === "player" ? "lab-calc-btn-player-on font-semibold" : "lab-calc-btn-opp-on font-semibold") : ""
        }`}
        style={
          active
            ? undefined
            : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
        }
      >
        {label}
      </button>
    );
  };

  const togglePairs = (rows: ReadonlyArray<{ key: SideBoolKey; label: string }>) => (
    <div className="grid grid-cols-2 gap-1.5">
      {rows.map(({ key, label }) => (
        <div key={key} className="contents">
          {sideToggle("playerSide", "player", key, label)}
          {sideToggle("opponentSide", "opponent", key, label)}
        </div>
      ))}
    </div>
  );

  return (
    <aside aria-label="Field conditions" className="lab-sheet h-full p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b pb-2" style={{ borderColor: "var(--lab-divider)" }}>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase lab-muted">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Field Modifiers
        </span>
        {ctrl.activeFieldChips.length > 0 && (
          <button
            type="button"
            onClick={ctrl.resetField}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold"
            style={{ color: "var(--ce-accent)" }}
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>

      <div className="space-y-2">
        <div
          className="grid grid-cols-2 rounded-md border p-0.5"
          style={{ backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)" }}
        >
          {(["Singles", "Doubles"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => ctrl.patchField({ gameType: m })}
              className="cursor-pointer rounded py-1 text-[11px] font-semibold transition"
              style={
                fieldState.gameType === m
                  ? { backgroundColor: "var(--ce-surface)", color: "var(--ce-text)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                  : { color: "var(--ce-text-muted)" }
              }
            >
              {m}
            </button>
          ))}
        </div>

        <LabIconSelect
          ariaLabel="Weather"
          value={fieldState.weather}
          emptyValue=""
          options={WEATHER_OPTIONS}
          onChange={(weather) => ctrl.patchField({ weather })}
        />

        <LabIconSelect
          ariaLabel="Terrain"
          value={fieldState.terrain}
          emptyValue="None"
          options={TERRAIN_OPTIONS}
          onChange={(terrain) => ctrl.patchField({ terrain })}
        />

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            aria-pressed={fieldState.isGravity}
            onClick={() => ctrl.patchField({ isGravity: !fieldState.isGravity })}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold transition"
            style={
              fieldState.isGravity
                ? {
                    borderColor: GRAVITY_COLOR,
                    backgroundColor: `color-mix(in srgb, ${GRAVITY_COLOR} 18%, var(--ce-surface))`,
                    color: GRAVITY_COLOR,
                  }
                : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
            }
          >
            <Orbit className="h-3.5 w-3.5 shrink-0" style={{ color: fieldState.isGravity ? GRAVITY_COLOR : "var(--ce-text-muted)" }} />
            <span>Gravity</span>
          </button>
          <button
            type="button"
            aria-pressed={fieldState.isCrit}
            onClick={() => ctrl.patchField({ isCrit: !fieldState.isCrit })}
            className="cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition"
            style={
              fieldState.isCrit
                ? { backgroundColor: "var(--lab-crit-bg)", color: "var(--lab-crit-fg)", borderColor: "var(--lab-crit-border)" }
                : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
            }
          >
            All Crit
          </button>
        </div>
      </div>

      <div className="border-t pt-2.5 space-y-2" style={{ borderColor: "var(--lab-divider)" }}>
        <div
          role="tablist"
          className="grid grid-cols-3 rounded-md border p-0.5"
          style={{ backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)" }}
        >
          {([
            { id: "screens" as const, label: "Screens" },
            { id: "hazards" as const, label: "Hazards" },
            { id: "more" as const, label: "More" },
          ]).map(({ id, label }) => {
            const count = countTabMods(fieldState, id);
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={fieldTab === id}
                onClick={() => setFieldTab(id)}
                className="cursor-pointer rounded py-1 text-[11px] font-semibold transition"
                style={
                  fieldTab === id
                    ? { backgroundColor: "var(--ce-surface)", color: "var(--ce-text)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                    : { color: "var(--ce-text-muted)" }
                }
              >
                {label}
                {count > 0 && <span className="ml-0.5 text-[10px]">({count})</span>}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-center text-[10px] font-bold tracking-wider uppercase">
          <span style={{ color: "var(--lab-calc-player)" }}>Your Side</span>
          <span style={{ color: "var(--lab-calc-opp)" }}>Opp Side</span>
        </div>

        {fieldTab === "screens" && togglePairs(SCREENS_TOGGLES)}
        {fieldTab === "hazards" && (
          <div className="space-y-2">
            {togglePairs([{ key: "isSR", label: "Stealth Rock" }])}
            <div className="space-y-1">
              <div className="text-center text-[10px] font-semibold uppercase tracking-wider lab-muted">Spikes</div>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { sk: "playerSide" as const, side: "player" as const, lvls: [0, 1, 2, 3] as const },
                  { sk: "opponentSide" as const, side: "opponent" as const, lvls: [3, 2, 1, 0] as const },
                ]).map(({ sk, side, lvls }) => (
                  <div
                    key={sk}
                    className="flex overflow-hidden rounded-md border"
                    style={{ borderColor: "var(--lab-divider)", backgroundColor: "var(--ce-well)" }}
                  >
                    {lvls.map((n) => {
                      const on = fieldState[sk].spikes === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => ctrl.setSpikes(sk, n)}
                          className={`flex-1 cursor-pointer py-1 text-[11px] font-semibold ${
                            on ? (side === "player" ? "lab-calc-btn-player-on border-none" : "lab-calc-btn-opp-on border-none") : "lab-muted"
                          }`}
                        >
                          {n}
                        </button>
                      );
                    })}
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
}

/** Lab Field Bar — live inline-expanding panel across all <xl widths (never dims or blocks Matchup Ledger!)
 *  - Narrow desktop (lg, or all desktop in B): left-anchored Field Modifiers button + active chips; expands 3-col inline tray
 *  - Tablet & Mobile (<lg): Field Modifiers button + Quick Strip; expands tabbed/compact inline tray directly under Matchup Ledger
 */
function LabFieldRibbon({
  ctrl,
  alwaysVisible = false,
}: {
  ctrl: CalcController;
  alwaysVisible?: boolean;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [mobileSideTab, setMobileSideTab] = useState<"global" | "player" | "opponent">("global");
  const { fieldState } = ctrl;
  const badgeCount = ctrl.activeFieldChips.length;

  const globalControlsBlock = (
    <div className="space-y-2">
      <div className="text-[10px] font-bold tracking-wider uppercase lab-muted">Global Field</div>
      <div
        className="grid grid-cols-2 rounded-md border p-0.5"
        style={{ backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)" }}
      >
        {(["Singles", "Doubles"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={fieldState.gameType === mode}
            onClick={() => ctrl.patchField({ gameType: mode })}
            className="cursor-pointer rounded py-1 text-[11px] font-semibold transition"
            style={
              fieldState.gameType === mode
                ? { backgroundColor: "var(--ce-surface)", color: "var(--ce-text)", boxShadow: "0 1px 2px rgba(0,0,0,0.08)" }
                : { color: "var(--ce-text-muted)" }
            }
          >
            {mode}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <LabIconSelect
          ariaLabel="Weather"
          value={fieldState.weather}
          emptyValue=""
          options={WEATHER_OPTIONS}
          onChange={(weather) => ctrl.patchField({ weather })}
        />
        <LabIconSelect
          ariaLabel="Terrain"
          value={fieldState.terrain}
          emptyValue="None"
          options={TERRAIN_OPTIONS}
          onChange={(terrain) => ctrl.patchField({ terrain })}
        />
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-pressed={fieldState.isGravity}
          onClick={() => ctrl.patchField({ isGravity: !fieldState.isGravity })}
          className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-center text-[11px] font-semibold transition"
          style={
            fieldState.isGravity
              ? {
                  borderColor: GRAVITY_COLOR,
                  backgroundColor: `color-mix(in srgb, ${GRAVITY_COLOR} 18%, var(--ce-surface))`,
                  color: GRAVITY_COLOR,
                }
              : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
          }
        >
          <Orbit className="h-3.5 w-3.5 shrink-0" style={{ color: fieldState.isGravity ? GRAVITY_COLOR : "var(--ce-text-muted)" }} />
          <span>Gravity</span>
        </button>
        <button
          type="button"
          aria-pressed={fieldState.isCrit}
          onClick={() => ctrl.patchField({ isCrit: !fieldState.isCrit })}
          className="cursor-pointer rounded-md border px-2 py-1.5 text-center text-[11px] font-semibold transition"
          style={
            fieldState.isCrit
              ? { backgroundColor: "var(--lab-crit-bg)", color: "var(--lab-crit-fg)", borderColor: "var(--lab-crit-border)" }
              : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
          }
        >
          Force Crit (All)
        </button>
      </div>
    </div>
  );

  const sideBlock = (sideKey: SideKey, side: Side, title: string, borderedLeft = false) => {
    const primaryToggles = ALL_SIDE_TOGGLES.slice(0, 6);
    const extraToggles = ALL_SIDE_TOGGLES.slice(6);
    const renderToggle = ({ key, label }: { key: SideBoolKey; label: string }) => {
      const active = fieldState[sideKey][key];
      return (
        <button
          key={key}
          type="button"
          aria-pressed={active}
          onClick={() => ctrl.toggleSideFlag(sideKey, key)}
          className={`cursor-pointer truncate rounded-md border px-2 py-1.5 text-center text-[11px] font-medium transition ${
            active ? (side === "player" ? "lab-calc-btn-player-on font-semibold" : "lab-calc-btn-opp-on font-semibold") : ""
          }`}
          style={
            active
              ? undefined
              : { backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)", color: "var(--ce-text)" }
          }
        >
          {label}
        </button>
      );
    };

    return (
      <div
        className={`space-y-1.5 ${borderedLeft ? "border-l pl-3.5" : ""}`}
        style={borderedLeft ? { borderColor: "var(--lab-divider)" } : undefined}
      >
        <div
          className="text-[10px] font-bold tracking-wider uppercase"
          style={{ color: side === "player" ? "var(--lab-calc-player)" : "var(--lab-calc-opp)" }}
        >
          {title}
        </div>
        <div className="grid grid-cols-2 gap-1.5">{primaryToggles.map(renderToggle)}</div>
        <div className="grid grid-cols-3 gap-1.5">{extraToggles.map(renderToggle)}</div>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] font-medium lab-muted">Spikes</span>
          <div
            className="flex flex-1 overflow-hidden rounded-md border"
            style={{ borderColor: "var(--lab-divider)", backgroundColor: "var(--ce-well)" }}
          >
            {([0, 1, 2, 3] as const).map((n) => {
              const on = fieldState[sideKey].spikes === n;
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  onClick={() => ctrl.setSpikes(sideKey, n)}
                  className={`flex-1 cursor-pointer py-1 text-[11px] font-semibold transition ${
                    on ? (side === "player" ? "lab-calc-btn-player-on border-none" : "lab-calc-btn-opp-on border-none") : "lab-muted"
                  }`}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const activeChipsRow = ctrl.activeFieldChips.length > 0 && (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {ctrl.activeFieldChips.map((chip) => {
        const weatherMeta = chip.id === "weather" ? WEATHER_META_MAP[fieldState.weather] : null;
        const terrainMeta = chip.id === "terrain" ? TERRAIN_META_MAP[fieldState.terrain] : null;
        const isGravityChip = chip.id === "gravity";
        const ChipIcon = weatherMeta?.Icon ?? terrainMeta?.Icon ?? (isGravityChip ? Orbit : null);
        const chipIconColor = weatherMeta?.color ?? terrainMeta?.color ?? (isGravityChip ? GRAVITY_COLOR : undefined);
        return (
          <span
            key={chip.id}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
              chip.scope === "player"
                ? "lab-calc-chip-player"
                : chip.scope === "opponent"
                  ? "lab-calc-chip-opp"
                  : "lab-well"
            }`}
          >
            {ChipIcon ? (
              <ChipIcon className="h-3 w-3 shrink-0" style={{ color: chipIconColor }} />
            ) : (
              <span className="text-[9px] font-bold uppercase opacity-75">{chip.prefix}</span>
            )}
            <span>{chip.label}</span>
            <button type="button" onClick={chip.onDismiss} className="cursor-pointer opacity-70 hover:opacity-100">
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        );
      })}
      <button
        type="button"
        onClick={ctrl.resetField}
        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium lab-muted hover:text-rose-500"
      >
        <RotateCcw className="h-3 w-3" />
        <span>Clear</span>
      </button>
    </div>
  );

  const playerModCount = ALL_SIDE_TOGGLES.reduce((n, { key }) => n + Number(fieldState.playerSide[key]), Number(fieldState.playerSide.spikes > 0));
  const oppModCount = ALL_SIDE_TOGGLES.reduce((n, { key }) => n + Number(fieldState.opponentSide[key]), Number(fieldState.opponentSide.spikes > 0));
  const globalModCount = Number(fieldState.gameType === "Doubles") + Number(fieldState.weather !== "") + Number(fieldState.terrain !== "None") + Number(fieldState.isGravity) + Number(fieldState.isCrit);

  return (
    <div className={alwaysVisible ? "" : "xl:hidden"}>
      <section aria-label="Field modifiers" className="lab-sheet overflow-visible">
        {/* Top Bar: Unified across all <xl widths — Field Modifiers trigger + Active Chips */}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setIsOpen((v) => !v)}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              isOpen ? "lab-calc-btn-player-on" : "lab-calc-chip-player"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>Field Modifiers</span>
            {badgeCount > 0 && (
              <span
                className="rounded px-1.5 text-[10px] font-bold tabular-nums"
                style={
                  isOpen
                    ? { backgroundColor: "rgba(255,255,255,0.2)", color: "#fff" }
                    : { backgroundColor: "var(--lab-calc-player-fill)", color: "#fff" }
                }
              >
                {badgeCount}
              </span>
            )}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} />
          </button>

          <span className="h-4 w-px shrink-0" style={{ backgroundColor: "var(--lab-divider)" }} aria-hidden="true" />

          <div className="flex min-w-0 flex-1 items-center">
            {activeChipsRow || <span className="text-[11px] lab-muted">No active modifiers</span>}
          </div>
        </div>

        {/* INLINE EXPANDING DRAWER — never dims or covers the Matchup Ledger above! */}
        {isOpen && (
          <div className="border-t p-3" style={{ borderColor: "var(--lab-divider)" }}>
            {/* Desktop / Narrow Desktop (lg+): 3-column inline grid */}
            <div className="hidden lg:grid grid-cols-[1.05fr_1fr_1fr] gap-3.5">
              {globalControlsBlock}
              {sideBlock("playerSide", "player", "Your Side", true)}
              {sideBlock("opponentSide", "opponent", "Opp Side", true)}
            </div>

            {/* Tablet (sm..md): compact 3-column or 2-row inline grid, Phone (<sm): segmented Global / Your Side / Opp Side */}
            <div className="lg:hidden space-y-2.5">
              <div
                role="tablist"
                aria-label="Field modifier section"
                className="grid grid-cols-3 rounded-md border p-0.5 sm:hidden"
                style={{ backgroundColor: "var(--ce-well)", borderColor: "var(--lab-divider)" }}
              >
                {([
                  { id: "global" as const, label: "Global", count: globalModCount },
                  { id: "player" as const, label: "Your Side", count: playerModCount },
                  { id: "opponent" as const, label: "Opp Side", count: oppModCount },
                ]).map(({ id, label, count }) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={mobileSideTab === id}
                    onClick={() => setMobileSideTab(id)}
                    className="cursor-pointer rounded py-1 text-[11px] font-semibold transition"
                    style={
                      mobileSideTab === id
                        ? { backgroundColor: "var(--ce-surface)", color: "var(--ce-text)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                        : { color: "var(--ce-text-muted)" }
                    }
                  >
                    {label}
                    {count > 0 && <span className="ml-1 text-[10px]">({count})</span>}
                  </button>
                ))}
              </div>

              {/* Phone (<sm): active section only so Matchup Ledger stays visible above */}
              <div className="sm:hidden">
                {mobileSideTab === "global" && globalControlsBlock}
                {mobileSideTab === "player" && sideBlock("playerSide", "player", "Your Side")}
                {mobileSideTab === "opponent" && sideBlock("opponentSide", "opponent", "Opp Side")}
              </div>

              {/* Tablet (sm..md): Global on top + 2-col Your Side | Opp Side right below */}
              <div className="hidden sm:block space-y-3">
                {globalControlsBlock}
                <div className="grid grid-cols-2 gap-3 border-t pt-3" style={{ borderColor: "var(--lab-divider)" }}>
                  {sideBlock("playerSide", "player", "Your Side")}
                  {sideBlock("opponentSide", "opponent", "Opp Side", true)}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/** Lab Pokémon Config Desk (matches Original's full editing power in Lab's 4-plane surface hierarchy) */
function LabPokemonConfigDesk({
  side,
  bundle,
  state,
  onChange,
  onOpenTab,
}: {
  side: Side;
  bundle: GameBundle;
  state: CalcPokemonState;
  onChange: (next: CalcPokemonState) => void;
  onOpenTab?: DamageCalcWorkspaceProps["onOpenTab"];
}): ReactElement {
  const pokemon = bundle.pokemon[state.pokemonSlug];
  const set = (patch: Partial<CalcPokemonState>) => onChange({ ...state, ...patch });
  const natureEntry = state.nature ? bundle.natures[state.nature] : undefined;
  const isGen12 = (bundle.meta.mechanics_generation ?? bundle.meta.generation) <= 2;

  const actualStats = useMemo(() => {
    if (!pokemon) return null;
    if (isGen12) return computeCalcStats(bundle, state);
    return calculateActualStats(pokemon.base_stats, state.level, natureEntry, state.ivs, state.evs);
  }, [pokemon, isGen12, bundle, state, natureEntry]);

  const learnsetMoves = useMemo(() => {
    if (!pokemon) return [];
    const slugs = getLearnsetMoveSlugs(pokemon, bundle.moves);
    return slugs.map((s) => ({ slug: s, name: bundle.moves[s]?.name ?? fmt(s) }));
  }, [pokemon, bundle.moves]);

  const totalEvs = getTotalEvs(state.evs);
  const spineCls = side === "player" ? "lab-calc-spine-player" : "lab-calc-spine-opp";
  const badgeCls = side === "player" ? "lab-calc-chip-player" : "lab-calc-chip-opp";

  const primaryName = state.label?.trim() || pokemon?.display_name || fmt(state.pokemonSlug);

  return (
    <section className={`lab-sheet ${spineCls} p-3.5 space-y-3 h-full`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${badgeCls}`}>
          {side === "player" ? <Shield className="h-3 w-3" /> : <Swords className="h-3 w-3" />}
          {side === "player" ? "Your Pokémon" : "Opponent Pokémon"}
        </span>
      </div>

      {/* Recessed Sprite & Identity Well */}
      <div className="lab-well flex flex-wrap items-center gap-3 px-2.5 py-2">
        {pokemon ? (
          <div className="lab-pedestal flex h-16 w-16 shrink-0 items-center justify-center">
            <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={58} />
          </div>
        ) : (
          <div className="lab-pedestal flex h-16 w-16 shrink-0 items-center justify-center text-xs lab-muted">?</div>
        )}
        <div className="min-w-[140px] flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {pokemon && onOpenTab ? (
              <button
                type="button"
                title={`Open ${pokemon.display_name} Pokédex entry`}
                onClick={() => onOpenTab("pokemon", state.pokemonSlug, pokemon.display_name)}
                className="inline-flex cursor-pointer items-center gap-1 text-sm font-bold hover:underline"
              >
                <span>{primaryName}</span>
                <ExternalLink className="h-3 w-3 lab-muted" />
              </button>
            ) : (
              <span className="text-sm font-bold">{primaryName}</span>
            )}
            <div className="flex items-center gap-1">
              {(pokemon?.types ?? []).map((t) => (
                <TypeBadge key={t} type={t} size="xs" />
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1">
              <span className="lab-muted font-medium">Lv.</span>
              <input
                type="number"
                min={1}
                max={100}
                value={state.level}
                onChange={(e) => set({ level: clampInt(Number(e.target.value) || 1, 1, 100) })}
                className="lab-select w-14 px-1.5 py-0.5 font-mono text-xs tabular-nums"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span className="lab-muted font-medium">Status</span>
              <select
                value={state.status}
                onChange={(e) => set({ status: e.target.value as CalcStatus })}
                className="lab-select px-1.5 py-0.5 text-xs"
              >
                {STATUS_OPTIONS.map(([v, l]) => (
                  <option key={v || "healthy"} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1">
              <span className="lab-muted font-medium">HP%</span>
              <input
                type="number"
                min={1}
                max={100}
                value={state.curHpPercent}
                onChange={(e) => set({ curHpPercent: clampInt(Number(e.target.value) || 100, 1, 100) })}
                className="lab-select w-14 px-1.5 py-0.5 font-mono text-xs tabular-nums"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Recessed 6-Stat Strip */}
      {actualStats && (
        <div className="lab-well grid grid-cols-6 gap-1 px-2 py-1.5 text-center">
          {STAT_KEYS.map((stat) => {
            const mult = isGen12 ? 1 : getNatureMultiplier(natureEntry, stat);
            return (
              <div key={stat} className="min-w-0">
                <span className="block text-[10px] font-medium lab-muted">{STAT_SHORT_LABELS[stat]}</span>
                <span
                  className={`block font-mono text-xs tabular-nums ${
                    mult > 1 ? "font-bold text-emerald-600 dark:text-emerald-400" : mult < 1 ? "font-bold text-rose-600 dark:text-rose-400" : "font-semibold"
                  }`}
                >
                  {actualStats[stat]}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Ability / Nature / Item */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block text-xs">
          <span className="mb-0.5 block text-[11px] font-medium lab-muted">Ability</span>
          <select
            value={state.ability ?? ""}
            onChange={(e) => set({ ability: e.target.value || null })}
            className="lab-select w-full px-2 py-1 text-xs"
          >
            <option value="">(None)</option>
            {[...new Set([...(pokemon?.abilities ?? []), ...(state.ability ? [state.ability] : [])])].map((slug) => (
              <option key={slug} value={slug}>
                {bundle.abilities[slug]?.name ?? fmt(slug)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          <span className="mb-0.5 block text-[11px] font-medium lab-muted">Nature</span>
          <select
            value={state.nature ?? "hardy"}
            onChange={(e) => set({ nature: e.target.value || null })}
            className="lab-select w-full px-2 py-1 text-xs"
          >
            {Object.entries(bundle.natures).map(([slug, n]) => (
              <option key={slug} value={slug}>
                {formatNatureLabel(n, STAT_SHORT_LABELS)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          <span className="mb-0.5 block text-[11px] font-medium lab-muted">Held Item</span>
          <select
            value={state.heldItem ?? ""}
            onChange={(e) => set({ heldItem: e.target.value || null })}
            className="lab-select w-full px-2 py-1 text-xs"
          >
            <option value="">(None)</option>
            {Object.entries(bundle.items)
              .slice(0, 120)
              .map(([slug, item]) => (
                <option key={slug} value={slug}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
      </div>

      {/* Stat Stages */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-medium lab-muted">Stat Stages</span>
          {BOOST_FIELDS.some(([k]) => state.boosts[k] !== 0) && (
            <button
              type="button"
              onClick={() => set({ boosts: { ...ZERO_BOOSTS } })}
              className="cursor-pointer text-[11px] font-semibold"
              style={{ color: "var(--ce-accent)" }}
            >
              Reset stages
            </button>
          )}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {BOOST_FIELDS.map(([key, label]) => {
            const val = state.boosts[key];
            return (
              <label key={key} className="block text-center">
                <span className="mb-0.5 block text-[10px] font-medium lab-muted">{label}</span>
                <select
                  value={val}
                  onChange={(e) => set({ boosts: { ...state.boosts, [key]: clampInt(Number(e.target.value), -6, 6) } })}
                  className="lab-select w-full py-1 text-center font-mono text-xs tabular-nums"
                  style={
                    val > 0
                      ? { backgroundColor: "var(--lab-ko-ohko-player-bg)", color: "var(--lab-ko-ohko-player-fg)", borderColor: "var(--lab-ko-ohko-player-border)" }
                      : val < 0
                        ? { backgroundColor: "var(--lab-ko-ohko-opp-bg)", color: "var(--lab-ko-ohko-opp-fg)", borderColor: "var(--lab-ko-ohko-opp-border)" }
                        : undefined
                  }
                >
                  {BOOST_VALUES.map((n) => (
                    <option key={n} value={n}>
                      {n > 0 ? `+${n}` : `${n}`}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      </div>

      {/* Moves */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-medium lab-muted">Moves</span>
          {state.moves.some(Boolean) && (
            <button
              type="button"
              onClick={() => set({ moves: ["", "", "", ""] })}
              className="cursor-pointer text-[11px] font-medium lab-muted hover:text-rose-500"
            >
              Clear moves
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => {
            const slug = state.moves[idx] ?? "";
            const inLearnset = learnsetMoves.some((m) => m.slug === slug);
            return (
              <select
                key={idx}
                aria-label={`${side} move ${idx + 1}`}
                value={slug}
                onChange={(e) => set({ moves: [0, 1, 2, 3].map((i) => (i === idx ? e.target.value : state.moves[i] ?? "")) })}
                className="lab-select w-full px-2 py-1 text-xs"
              >
                <option value="">— Move {idx + 1} —</option>
                {slug && !inLearnset && <option value={slug}>{bundle.moves[slug]?.name ?? fmt(slug)}</option>}
                {learnsetMoves.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.name}
                  </option>
                ))}
              </select>
            );
          })}
        </div>
      </div>

      {/* EVs & IVs Disclosure */}
      <details className="lab-well group">
        <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-1.5 text-xs font-semibold select-none">
          <span className="inline-flex items-center gap-1.5">
            <ChevronDown className="h-3.5 w-3.5 lab-muted transition group-open:rotate-180" />
            EVs &amp; IVs
          </span>
          <span className="font-mono text-[11px] lab-muted tabular-nums">{totalEvs} / 510 EVs</span>
        </summary>
        <div className="border-t px-2 py-2" style={{ borderColor: "var(--lab-divider)" }}>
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

/** Mobile Side Switcher (used across all 3 variants on <lg) */
function MobileSideTabs({
  bundle,
  ctrl,
  mobileSide,
  setMobileSide,
}: {
  bundle: GameBundle;
  ctrl: CalcController;
  mobileSide: Side;
  setMobileSide: (s: Side) => void;
}): ReactElement {
  return (
    <div role="tablist" aria-label="Calculator side" className="lab-sheet grid grid-cols-2 gap-1 p-1 lg:hidden">
      {([
        { side: "player" as const, state: ctrl.playerState },
        { side: "opponent" as const, state: ctrl.opponentState },
      ]).map(({ side, state }) => {
        const sp = bundle.pokemon[state.pokemonSlug];
        const active = mobileSide === side;
        return (
          <button
            key={side}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setMobileSide(side)}
            className={`flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition ${
              active ? (side === "player" ? "lab-calc-btn-player-on" : "lab-calc-btn-opp-on") : "lab-muted"
            }`}
          >
            {sp && <PokemonBoxIcon pokemon={sp} className="h-5 w-6" />}
            <span className="truncate">{state.label}</span>
            <span className="shrink-0 font-mono text-[10px] opacity-80">Lv.{state.level}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Unified Matchup Ledger Sheet (used in Variant B and Variant C) */
function UnifiedMatchupLedger({
  bundle,
  ctrl,
  compact,
}: {
  bundle: GameBundle;
  ctrl: CalcController;
  compact: boolean;
}): ReactElement {
  const { matchup } = ctrl;
  const speedChipCls =
    matchup.fasterSide === "player"
      ? "lab-calc-chip-player"
      : matchup.fasterSide === "opponent"
        ? "lab-calc-chip-opp"
        : "lab-well";

  const speedSummaryText =
    matchup.fasterSide === "player"
      ? `${ctrl.playerState.label} (Spe ${matchup.playerSpeed}) outspeeds ${ctrl.opponentState.label} (${matchup.opponentSpeed})`
      : matchup.fasterSide === "opponent"
        ? `${ctrl.opponentState.label} (Spe ${matchup.opponentSpeed}) outspeeds ${ctrl.playerState.label} (${matchup.playerSpeed})`
        : `Speed tie: ${ctrl.playerState.label} & ${ctrl.opponentState.label} (Spe ${matchup.playerSpeed})`;

  return (
    <section aria-label="Matchup ledger" className="lab-sheet overflow-hidden">
      {/* Shared Matchup Header with descriptive Speed Check badge */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ borderColor: "var(--lab-divider)" }}
      >
        <div className="flex items-center gap-2 text-xs font-bold" style={{ color: "var(--lab-calc-player)" }}>
          <span>{ctrl.playerState.label}</span>
          <span className="font-mono text-[11px] font-medium lab-muted tabular-nums">
            HP {matchup.playerMaxHp}
          </span>
        </div>

        <div className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${speedChipCls}`}>
          <Zap className="h-3 w-3 shrink-0" />
          <span className="hidden sm:inline truncate">{speedSummaryText}</span>
          <span className="inline sm:hidden">
            Spe {matchup.playerSpeed}{" "}
            <span className="opacity-65">
              {matchup.fasterSide === "player" ? "▶" : matchup.fasterSide === "opponent" ? "◀" : "="}
            </span>{" "}
            {matchup.opponentSpeed}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs font-bold" style={{ color: "var(--lab-calc-opp)" }}>
          <span className="font-mono text-[11px] font-medium lab-muted tabular-nums">
            HP {matchup.opponentMaxHp}
          </span>
          <span>{ctrl.opponentState.label}</span>
        </div>
      </div>

      {/* 2-Column Split Move Ledger */}
      <div className="grid grid-cols-1 divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0" style={{ borderColor: "var(--lab-divider)" }}>
        {([
          { side: "player" as const, moves: matchup.playerMoves, title: `${ctrl.playerState.label} → ${ctrl.opponentState.label}` },
          { side: "opponent" as const, moves: matchup.opponentMoves, title: `${ctrl.opponentState.label} → ${ctrl.playerState.label}` },
        ]).map(({ side, moves, title }) => (
          <div key={side} className="p-2.5 space-y-1.5" style={{ borderColor: "var(--lab-divider)" }}>
            <div className="flex items-center justify-between px-0.5">
              <span
                className="text-[11px] font-bold tracking-wide"
                style={{ color: side === "player" ? "var(--lab-calc-player)" : "var(--lab-calc-opp)" }}
              >
                {title}
              </span>
              <span className="font-mono text-[10px] lab-muted tabular-nums">
                Target HP: {side === "player" ? matchup.opponentMaxHp : matchup.playerMaxHp}
              </span>
            </div>
            {moves.length === 0 ? (
              <div className="lab-well px-2.5 py-2 text-xs lab-muted">No moves configured</div>
            ) : (
              <div className="space-y-1">
                {moves.map((m, idx) => (
                  <LabMoveRow
                    key={`${side}-${m.moveSlug}-${m.slotIndex}`}
                    move={m}
                    side={side}
                    selected={ctrl.activeMoveSelection?.side === side && ctrl.activeMoveSelection.index === idx}
                    bundle={bundle}
                    compact={compact}
                    onSelect={() => ctrl.setSelectedMoveKey({ side, index: idx })}
                    onToggleCrit={() => ctrl.toggleMoveCrit(side, m.slotIndex)}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Attached Recessed Tonal Roll Ledger */}
      <LabRollLedgerStrip ctrl={ctrl} attached />
    </section>
  );
}

/* ============================================================================
   VARIANT A · LAB CLASSIC (Original 3-Band Geometry + Lab Surfaces & Roll Bars)
   ============================================================================ */

function CalcVariantA({ props, ctrl }: { props: DamageCalcWorkspaceProps; ctrl: CalcController }): ReactElement {
  const { bundle, onOpenTab } = props;
  const compact = useIsCompact();
  const [mobileSide, setMobileSide] = useState<Side>("player");

  return (
    <div className="space-y-3.5">
      <MobileSideTabs bundle={bundle} ctrl={ctrl} mobileSide={mobileSide} setMobileSide={setMobileSide} />

      {/* Band 1: Balanced 50/50 Pickers */}
      <BalancedTeamAndTrainerPickers props={props} ctrl={ctrl} mobileSide={mobileSide} />

      {/* Band 2: Unified Matchup Ledger (Moves + Speed Check + Attached Recessed Tonal Roll Strip) */}
      <UnifiedMatchupLedger bundle={bundle} ctrl={ctrl} compact={compact} />

      {/* Clean Field Modifiers Bar on < xl */}
      <LabFieldRibbon ctrl={ctrl} />

      {/* Band 3: Original 3-Col Config Deck (Player | 256px Center Field Panel on xl | Opponent) */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
        <div className={mobileSide === "player" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="player" bundle={bundle} state={ctrl.playerState} onChange={ctrl.setPlayerState} onOpenTab={onOpenTab} />
        </div>
        <div className="hidden xl:block">
          <LabCenterFieldPanel ctrl={ctrl} />
        </div>
        <div className={mobileSide === "opponent" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="opponent" bundle={bundle} state={ctrl.opponentState} onChange={ctrl.setOpponentState} onOpenTab={onOpenTab} />
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   VARIANT B · UNIFIED ARENA & FIELD RIBBON (Balanced Pickers + Unified Sheet + Wide 50/50 Desks)
   ============================================================================ */

function CalcVariantB({ props, ctrl }: { props: DamageCalcWorkspaceProps; ctrl: CalcController }): ReactElement {
  const { bundle, onOpenTab } = props;
  const compact = useIsCompact();
  const [mobileSide, setMobileSide] = useState<Side>("player");

  return (
    <div className="space-y-3.5">
      <MobileSideTabs bundle={bundle} ctrl={ctrl} mobileSide={mobileSide} setMobileSide={setMobileSide} />

      {/* Band 1: Balanced 50/50 Pickers */}
      <BalancedTeamAndTrainerPickers props={props} ctrl={ctrl} mobileSide={mobileSide} />

      {/* Band 2: One Unified Matchup Ledger Sheet (Moves + Speed + Attached Roll Ledger) */}
      <UnifiedMatchupLedger bundle={bundle} ctrl={ctrl} compact={compact} />

      {/* Band 3: Horizontal Lab Field Ribbon (all breakpoints — frees up full 50/50 desk width below!) */}
      <LabFieldRibbon ctrl={ctrl} alwaysVisible />

      {/* Band 4: Full-Width 50/50 Config Desks (no narrow 256px center column) */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
        <div className={mobileSide === "player" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="player" bundle={bundle} state={ctrl.playerState} onChange={ctrl.setPlayerState} onOpenTab={onOpenTab} />
        </div>
        <div className={mobileSide === "opponent" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="opponent" bundle={bundle} state={ctrl.opponentState} onChange={ctrl.setOpponentState} onOpenTab={onOpenTab} />
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   VARIANT C · ARENA-FIRST BALANCED DECK (Matchup on Top + Compact 50/50 Pickers + 3-Col Config)
   ============================================================================ */

function CalcVariantC({ props, ctrl }: { props: DamageCalcWorkspaceProps; ctrl: CalcController }): ReactElement {
  const { bundle, onOpenTab } = props;
  const compact = useIsCompact();
  const [mobileSide, setMobileSide] = useState<Side>("player");

  return (
    <div className="space-y-3.5">
      {/* Band 1: Unified Matchup Ledger at the top — stays anchored while switching mons/trainers */}
      <UnifiedMatchupLedger bundle={bundle} ctrl={ctrl} compact={compact} />

      <MobileSideTabs bundle={bundle} ctrl={ctrl} mobileSide={mobileSide} setMobileSide={setMobileSide} />

      {/* Band 2: Compact 50/50 Balanced Team & Trainer Pickers */}
      <BalancedTeamAndTrainerPickers props={props} ctrl={ctrl} mobileSide={mobileSide} compactHeight />

      {/* Compact Field Ribbon on < xl */}
      <LabFieldRibbon ctrl={ctrl} />

      {/* Band 3: 3-Col Config Deck */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
        <div className={mobileSide === "player" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="player" bundle={bundle} state={ctrl.playerState} onChange={ctrl.setPlayerState} onOpenTab={onOpenTab} />
        </div>
        <div className="hidden xl:block">
          <LabCenterFieldPanel ctrl={ctrl} />
        </div>
        <div className={mobileSide === "opponent" ? "block" : "hidden lg:block"}>
          <LabPokemonConfigDesk side="opponent" bundle={bundle} state={ctrl.opponentState} onChange={ctrl.setOpponentState} onOpenTab={onOpenTab} />
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
   ENTRYPOINT
   ============================================================================ */

export function CalcViewVariants(
  allProps: DamageCalcWorkspaceProps & { variant: ShellVariantId },
): ReactElement {
  const { variant, ...props } = allProps;
  const ctrl = useProtoCalcController(props);

  if (variant === "B") return <CalcVariantB props={props} ctrl={ctrl} />;
  if (variant === "C") return <CalcVariantC props={props} ctrl={ctrl} />;
  return <CalcVariantA props={props} ctrl={ctrl} />;
}
