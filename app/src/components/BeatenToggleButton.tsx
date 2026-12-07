import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import { Check } from "lucide-react";

type StarParticleStyle = CSSProperties & {
  "--star-tx": string;
  "--star-ty": string;
  "--star-rot": string;
};

interface CelebrationStar {
  tx: string;
  ty: string;
  rot: string;
  delay: string;
  sizeClass: string;
  colorClass: string;
}

const CELEBRATION_STARS: CelebrationStar[] = [
  {
    tx: "-62px",
    ty: "-44px",
    rot: "-45deg",
    delay: "0ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-400",
  },
  {
    tx: "-28px",
    ty: "-58px",
    rot: "35deg",
    delay: "20ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-emerald-400",
  },
  {
    tx: "18px",
    ty: "-60px",
    rot: "-30deg",
    delay: "10ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-yellow-400",
  },
  {
    tx: "58px",
    ty: "-46px",
    rot: "50deg",
    delay: "30ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-indigo-400",
  },
  {
    tx: "74px",
    ty: "-8px",
    rot: "40deg",
    delay: "15ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-500",
  },
  {
    tx: "64px",
    ty: "38px",
    rot: "-55deg",
    delay: "35ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-emerald-500",
  },
  {
    tx: "24px",
    ty: "52px",
    rot: "45deg",
    delay: "25ms",
    sizeClass: "h-3 w-3",
    colorClass: "text-yellow-400",
  },
  {
    tx: "-22px",
    ty: "54px",
    rot: "-40deg",
    delay: "10ms",
    sizeClass: "h-3.5 w-3.5",
    colorClass: "text-indigo-400",
  },
  {
    tx: "-64px",
    ty: "34px",
    rot: "60deg",
    delay: "40ms",
    sizeClass: "h-3 w-3",
    colorClass: "text-emerald-400",
  },
  {
    tx: "-74px",
    ty: "-10px",
    rot: "-50deg",
    delay: "20ms",
    sizeClass: "h-4 w-4",
    colorClass: "text-amber-400",
  },
];

export interface BeatenToggleButtonProps {
  /** Stable identifier (e.g. trainerId) so switching trainers resets any active burst. */
  resetKey: string;
  isBeaten: boolean;
  onToggle: (nextBeaten: boolean) => void;
  variant?: "primary" | "table" | "calc";
  unbeatenLabel?: string;
}

/**
 * Reusable "Mark as beaten" / "Beaten" toggle button with celebratory star-burst
 * animation whenever any trainer (boss or route trainer) is marked beaten.
 */
export function BeatenToggleButton({
  resetKey,
  isBeaten,
  onToggle,
  variant = "primary",
  unbeatenLabel = "Mark as defeated",
}: BeatenToggleButtonProps): ReactElement {
  const [burstId, setBurstId] = useState<number | null>(null);
  const nextBurstIdRef = useRef(1);

  useEffect(() => {
    setBurstId(null);
  }, [resetKey]);

  useEffect(() => {
    if (burstId === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setBurstId(null);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [burstId]);

  const handleClick = (): void => {
    if (!isBeaten) {
      const id = nextBurstIdRef.current;
      nextBurstIdRef.current += 1;
      setBurstId(id);
    } else {
      setBurstId(null);
    }
    onToggle(!isBeaten);
  };

  let buttonClasses: string;
  let checkClass: string;

  if (variant === "primary") {
    checkClass = "h-4 w-4";
    buttonClasses = isBeaten
      ? "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      : "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-indigo-600 bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
  } else if (variant === "calc") {
    checkClass = "h-3 w-3";
    buttonClasses = isBeaten
      ? "inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-100"
      : "inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700";
  } else {
    checkClass = "h-3.5 w-3.5";
    buttonClasses = isBeaten
      ? "inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      : "inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
  }

  return (
    <div className="relative inline-flex">
      {burstId !== null && (
        <div
          key={burstId}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 overflow-visible"
        >
          {CELEBRATION_STARS.map((star, idx) => (
            <span
              key={idx}
              style={
                {
                  "--star-tx": star.tx,
                  "--star-ty": star.ty,
                  "--star-rot": star.rot,
                  animationDelay: star.delay,
                } as StarParticleStyle
              }
              className={`beaten-star-particle absolute top-1/2 left-1/2 ${star.sizeClass} ${star.colorClass}`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="h-full w-full drop-shadow-xs"
              >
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
        className={`${buttonClasses} ${burstId !== null ? "beaten-btn-pop" : ""}`}
      >
        {isBeaten ? (
          <>
            <Check className={checkClass} aria-hidden="true" />
            <span>Defeated</span>
          </>
        ) : (
          <span>{unbeatenLabel}</span>
        )}
      </button>
    </div>
  );
}
