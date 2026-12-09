import { useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowRight, Calculator, CheckCircle2, X } from "lucide-react";
import { POKEMONDB_TYPE_COLORS } from "./TypeBadge";
import { TrainerSprite } from "./TrainerSprite";
import { formatTrainerDisplayName, getBossLevelBadge, isMajorStoryBattle, type DerivedDexIndex } from "../data/dex";
import { useToastSwipeDismiss } from "../hooks/useToastSwipeDismiss";
import type { GameBundle, TrainerEntry } from "../types/bundle";

export interface UpNextBossNotice {
  id: number;
  defeatedLabel: string;
  nextBossId: string;
  nextTrainer: TrainerEntry;
  treatRivalAsCap: boolean;
}

export interface UpNextBossToastProps {
  bundle: GameBundle;
  dexIndex?: DerivedDexIndex;
  rules?: readonly string[];
  notice: UpNextBossNotice | null;
  onViewTrainer: (trainerId: string, label: string) => void;
  onOpenCalc: (trainerId: string) => void;
  onDismiss: () => void;
}

const CATEGORY_BADGES: Record<string, { label: string; color: string }> = {
  rival: { label: "Rival", color: "#0284c7" },
  evil_team: { label: "Evil Team", color: "#be123c" },
  story: { label: "Story", color: "#6d28d9" },
};

const TOAST_DURATION_MS = 5_000;

function getNextTitle(bundle: GameBundle, trainer: TrainerEntry): string {
  if (!isMajorStoryBattle(trainer)) return trainer.name;
  if (trainer.boss_category === "rival" && bundle.meta.generation === 4) {
    if (bundle.meta.region === "sinnoh") return "Barry";
    if (bundle.meta.region === "johto") return "Silver";
  }
  const stripped = trainer.name.replace(/^Commanders\s+/i, "").trim();
  return stripped !== trainer.name
    ? stripped
    : formatTrainerDisplayName(trainer).replace(/^(?:Commander|Galactic Boss)\s+/i, "");
}

function getNextLocation(bundle: GameBundle, trainer: TrainerEntry): string | null {
  if (isMajorStoryBattle(trainer) && trainer.notes) {
    const prefix = trainer.notes.split(" — ")[0]?.trim();
    if (prefix) return prefix;
  }
  return trainer.location_id ? (bundle.locations[trainer.location_id]?.name ?? null) : null;
}

function getBadgeMeta(trainer: TrainerEntry): { label: string; color: string } {
  const spec = trainer.specialty_type?.trim().toLowerCase();
  if (spec && POKEMONDB_TYPE_COLORS[spec]) {
    return { label: spec.charAt(0).toUpperCase() + spec.slice(1), color: POKEMONDB_TYPE_COLORS[spec] };
  }
  if (trainer.boss_category && trainer.boss_category in CATEGORY_BADGES) {
    return CATEGORY_BADGES[trainer.boss_category];
  }
  return { label: trainer.trainer_class || "Boss", color: "#4f46e5" };
}

export function UpNextBossToast({ bundle, dexIndex, rules, notice, onViewTrainer, onOpenCalc, onDismiss }: UpNextBossToastProps): ReactElement | null {
  const [isPaused, setIsPaused] = useState(false);
  const toastRef = useRef<HTMLElement | null>(null);

  useToastSwipeDismiss({ toastRef, axis: "down-or-x", enabled: Boolean(notice), onDismiss });

  useEffect(() => { setIsPaused(false); }, [notice?.id]);
  useEffect(() => {
    if (!notice || isPaused || typeof window === "undefined" || !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(onDismiss, TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice, isPaused, onDismiss]);

  if (!notice) return null;

  const { nextBossId, nextTrainer, defeatedLabel, treatRivalAsCap } = notice;
  const title = getNextTitle(bundle, nextTrainer);
  const location = getNextLocation(bundle, nextTrainer);
  const tabLabel = isMajorStoryBattle(nextTrainer) && location ? `${title} (${location})` : title;
  const badge = getBadgeMeta(nextTrainer);
  const effectiveRules = rules ?? ["level-caps", ...(treatRivalAsCap ? ["rival-level-caps"] : [])];
  const levelBadge = getBossLevelBadge(nextTrainer, effectiveRules, dexIndex);
  const levelText = levelBadge
    ? `${levelBadge.kind === "cap" ? "Cap" : "Ace"} Lv. ${levelBadge.level}`
    : null;

  return (
    <aside
      ref={toastRef}
      role="status"
      aria-live="polite"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="ce-force-dark-slate fixed right-3 bottom-[calc(var(--ce-mobile-bottom-offset,4.75rem)+env(safe-area-inset-bottom))] z-40 w-[calc(100vw-1.5rem)] max-w-sm overflow-hidden rounded-xl border border-slate-700/90 bg-slate-900/95 text-white shadow-2xl backdrop-blur-md md:right-5 md:bottom-5"
    >
      <div className="h-1 w-full bg-slate-800">
        <div
          key={notice.id}
          onAnimationEnd={onDismiss}
          style={{ animationDuration: `${TOAST_DURATION_MS}ms`, animationPlayState: isPaused ? "paused" : "running" }}
          className="ce-toast-countdown h-full w-full bg-gradient-to-r from-emerald-400 via-indigo-400 to-sky-400"
        />
      </div>
      <div className="p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{defeatedLabel} defeated</span>
            <span className="text-slate-500">·</span>
            <span className="shrink-0 tracking-wider text-indigo-300 uppercase">Up Next</span>
          </div>
          <button type="button" onClick={onDismiss} aria-label="Dismiss Up Next notification" className="cursor-pointer rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2.5 flex items-center gap-3">
          <TrainerSprite meta={bundle.meta} trainer={nextTrainer} size={56} className="border-slate-700 bg-slate-800/90" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-white">{title}</div>
            {location && <div className="truncate text-xs text-slate-300">{location}</div>}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span style={{ backgroundColor: badge.color, textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)" }} className="inline-flex items-center rounded border border-black/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                {badge.label}
              </span>
              {levelText && <span className="text-xs font-semibold text-slate-200 tabular-nums">{levelText}</span>}
            </div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => { onViewTrainer(nextBossId, tabLabel); onDismiss(); }}
            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <span>View {title}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => { onOpenCalc(nextBossId); onDismiss(); }}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:border-slate-600 hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Calc</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
