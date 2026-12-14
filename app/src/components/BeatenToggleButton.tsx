import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { Check } from "lucide-react";

type StarParticleStyle = CSSProperties & { "--star-tx": string; "--star-ty": string; "--star-rot": string };

const CELEBRATION_STARS: Array<[string, string, string, string, string, string]> = [
  ["-62px", "-44px", "-45deg", "0ms", "h-4 w-4", "text-amber-400"],
  ["-28px", "-58px", "35deg", "20ms", "h-3.5 w-3.5", "text-emerald-400"],
  ["18px", "-60px", "-30deg", "10ms", "h-4 w-4", "text-yellow-400"],
  ["58px", "-46px", "50deg", "30ms", "h-3.5 w-3.5", "text-indigo-400"],
  ["74px", "-8px", "40deg", "15ms", "h-4 w-4", "text-amber-500"],
  ["64px", "38px", "-55deg", "35ms", "h-3.5 w-3.5", "text-emerald-500"],
  ["24px", "52px", "45deg", "25ms", "h-3 w-3", "text-yellow-400"],
  ["-22px", "54px", "-40deg", "10ms", "h-3.5 w-3.5", "text-indigo-400"],
  ["-64px", "34px", "60deg", "40ms", "h-3 w-3", "text-emerald-400"],
  ["-74px", "-10px", "-50deg", "20ms", "h-4 w-4", "text-amber-400"],
];

const VARIANT_CLASSES = {
  primary: {
    check: "h-3.5 w-3.5",
    beaten: "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 shadow-xs transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
    unbeaten: "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-indigo-600 bg-indigo-600 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
  },
  calc: {
    check: "h-3 w-3",
    beaten: "inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-100",
    unbeaten: "inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700",
  },
  table: {
    check: "h-3.5 w-3.5",
    beaten: "inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
    unbeaten: "inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
  },
} as const;

export interface BeatenToggleButtonProps {
  resetKey: string;
  isBeaten: boolean;
  onToggle: (nextBeaten: boolean) => void;
  variant?: "primary" | "table" | "calc";
  unbeatenLabel?: string;
}

export function BeatenToggleButton({
  resetKey,
  isBeaten,
  onToggle,
  variant = "primary",
  unbeatenLabel = "Mark as defeated",
}: BeatenToggleButtonProps): ReactElement {
  const [burstId, setBurstId] = useState<number | null>(null);
  const nextBurstIdRef = useRef(1);

  useEffect(() => { setBurstId(null); }, [resetKey]);
  useEffect(() => {
    if (burstId === null) return;
    const timer = window.setTimeout(() => setBurstId(null), 800);
    return () => window.clearTimeout(timer);
  }, [burstId]);

  const styles = VARIANT_CLASSES[variant];
  const handleClick = (): void => {
    if (!isBeaten) {
      setBurstId(nextBurstIdRef.current++);
    } else {
      setBurstId(null);
    }
    onToggle(!isBeaten);
  };

  return (
    <div className="relative inline-flex">
      {burstId !== null && (
        <div key={burstId} aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-visible">
          {CELEBRATION_STARS.map(([tx, ty, rot, delay, sizeClass, colorClass], idx) => (
            <span
              key={idx}
              style={{ "--star-tx": tx, "--star-ty": ty, "--star-rot": rot, animationDelay: delay } as StarParticleStyle}
              className={`beaten-star-particle absolute top-1/2 left-1/2 ${sizeClass} ${colorClass}`}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-full w-full drop-shadow-xs">
                <path d="M12 2.25l2.82 5.72 6.31.92-4.56 4.45 1.08 6.28L12 16.65l-5.65 2.97 1.08-6.28-4.56-4.45 6.31-.92L12 2.25z" />
              </svg>
            </span>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={handleClick}
        aria-pressed={isBeaten}
        title={isBeaten ? "Click to mark as undefeated" : undefined}
        className={`${isBeaten ? styles.beaten : styles.unbeaten} ${burstId !== null ? "beaten-btn-pop" : ""}`}
      >
        {isBeaten ? (
          <>
            <Check className={styles.check} aria-hidden="true" />
            <span>Defeated</span>
          </>
        ) : (
          <span>{unbeatenLabel}</span>
        )}
      </button>
    </div>
  );
}
