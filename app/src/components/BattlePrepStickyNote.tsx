import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { GripVertical, NotebookPen, RotateCcw, Trash2, X } from "lucide-react";
import { formatTrainerDisplayName } from "../data/dex";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { FOCUS_RING } from "./ui";

export interface BattlePrepStickyNoteProps {
  isOpen: boolean;
  bundle: GameBundle;
  run: RunState;
  trainerId: string | null;
  onSelectTrainer: (trainerId: string) => void;
  onChangePrepNotes: (trainerId: string, prepNotes: string) => void;
  onClose: () => void;
  onOpenCalc?: (trainerId: string) => void;
}

function countNoteLines(text: string | undefined): number {
  const trimmed = text?.trim() ?? "";
  if (!trimmed) return 0;
  return trimmed.split("\n").filter((line) => line.trim().length > 0).length;
}

export const BattlePrepStickyNote = memo(function BattlePrepStickyNote({
  isOpen,
  bundle,
  run,
  trainerId,
  onSelectTrainer,
  onChangePrepNotes,
  onClose,
  onOpenCalc,
}: BattlePrepStickyNoteProps): ReactElement | null {
  const cardRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragOriginRef = useRef<{ offsetX: number; offsetY: number } | null>(null);
  const resizeOriginRef = useRef<{
    startX: number; startY: number; startW: number; startH: number;
    left: number; top: number; dir: "e" | "s" | "se";
  } | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  const trainerOptions = useMemo(() => {
    const entries = Object.entries(bundle.trainers).map(([id, trainer]) => {
      const hasNote = Boolean(run.beatenTrainers[id]?.prepNotes?.trim());
      return {
        id,
        label: formatTrainerDisplayName(trainer),
        isBoss: Boolean(trainer.is_boss),
        bossOrder: trainer.boss_order ?? trainer.story_order ?? 9999,
        hasNote,
      };
    });
    const withNotes = entries.filter((e) => e.hasNote).sort((a, b) => a.bossOrder - b.bossOrder || a.label.localeCompare(b.label));
    const bosses = entries.filter((e) => !e.hasNote && e.isBoss).sort((a, b) => a.bossOrder - b.bossOrder || a.label.localeCompare(b.label));
    const others = entries.filter((e) => !e.hasNote && !e.isBoss).sort((a, b) => a.label.localeCompare(b.label));
    return { withNotes, bosses, others };
  }, [bundle.trainers, run.beatenTrainers]);

  const activeTrainer = trainerId ? bundle.trainers[trainerId] : undefined;
  const activeValue = trainerId ? (run.beatenTrainers[trainerId]?.prepNotes ?? "") : "";
  const activeLineCount = countNoteLines(activeValue);

  const clampPosition = useCallback((x: number, y: number): { x: number; y: number } => {
    if (typeof window === "undefined") return { x, y };
    const cardW = cardRef.current?.offsetWidth ?? 340;
    const cardH = cardRef.current?.offsetHeight ?? 280;
    const maxX = Math.max(8, window.innerWidth - cardW - 8);
    const maxY = Math.max(56, window.innerHeight - cardH - 8);
    return {
      x: Math.round(Math.min(Math.max(8, x), maxX)),
      y: Math.round(Math.min(Math.max(56, y), maxY)),
    };
  }, []);

  useEffect(() => {
    if (!isOpen || (!dragPos && !size) || typeof window === "undefined") return;
    const onResize = (): void => {
      if (window.innerWidth < 768) {
        setDragPos(null);
        setSize(null);
        return;
      }
      setDragPos((prev) => (prev ? clampPosition(prev.x, prev.y) : prev));
      setSize((prev) => {
        if (!prev) return prev;
        return {
          w: Math.min(prev.w, Math.max(280, window.innerWidth - 16)),
          h: Math.min(prev.h, Math.max(220, window.innerHeight - 72)),
        };
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isOpen, dragPos, size, clampPosition]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (typeof window === "undefined" || window.innerWidth < 768) return;
    if ((e.target as HTMLElement).closest("button, select, input, textarea")) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragOriginRef.current = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setDragPos(clampPosition(e.clientX - origin.offsetX, e.clientY - origin.offsetY));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleResizePointerDown = (dir: "e" | "s" | "se") => (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (typeof window === "undefined" || window.innerWidth < 768) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    resizeOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: rect.width,
      startH: rect.height,
      left: rect.left,
      top: rect.top,
      dir,
    };
    setDragPos({ x: Math.round(rect.left), y: Math.round(rect.top) });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const origin = resizeOriginRef.current;
    if (!origin || typeof window === "undefined") return;
    const maxW = Math.max(280, window.innerWidth - origin.left - 8);
    const maxH = Math.max(220, window.innerHeight - origin.top - 8);
    const nextW = origin.dir === "s"
      ? origin.startW
      : Math.round(Math.min(Math.max(280, origin.startW + (e.clientX - origin.startX)), maxW));
    const nextH = origin.dir === "e"
      ? origin.startH
      : Math.round(Math.min(Math.max(220, origin.startH + (e.clientY - origin.startY)), maxH));
    setSize({ w: nextW, h: nextH });
  };

  const handleResizePointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!resizeOriginRef.current) return;
    resizeOriginRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (!isOpen || typeof document === "undefined") return null;

  const isDesktopNow = typeof window === "undefined" || window.innerWidth >= 768;
  const applyDesktopDrag = dragPos !== null && isDesktopNow;
  const applyDesktopSize = size !== null && isDesktopNow;
  const desktopPosStyle = {
    ...(applyDesktopDrag ? { left: dragPos.x, top: dragPos.y } : {}),
    ...(applyDesktopSize ? { width: size.w, height: size.h } : {}),
  };
  const positionClass = applyDesktopDrag
    ? "fixed inset-x-3 bottom-[calc(var(--ce-mobile-bottom-offset,5.75rem)+env(safe-area-inset-bottom))] md:inset-x-auto md:bottom-auto"
    : "fixed inset-x-3 bottom-[calc(var(--ce-mobile-bottom-offset,5.75rem)+env(safe-area-inset-bottom))] md:inset-x-auto md:right-4 md:bottom-14";
  const defaultWidthCls = applyDesktopSize ? "" : "md:w-[340px]";

  return createPortal(
    <aside
      ref={cardRef}
      role="dialog"
      aria-label="Battle Prep Notes"
      aria-modal="false"
      style={Object.keys(desktopPosStyle).length > 0 ? desktopPosStyle : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
      className={`${positionClass} ${defaultWidthCls} z-40 flex flex-col overflow-hidden rounded-xl border border-amber-300/80 bg-white shadow-2xl ring-1 ring-amber-400/30`}
    >
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="flex items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/90 px-3 py-2 select-none md:cursor-move"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <GripVertical className="hidden h-3.5 w-3.5 shrink-0 text-amber-600/70 md:inline-block" aria-hidden="true" />
          <NotebookPen className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span className="truncate text-xs font-bold text-slate-900">Prep Notes</span>
          {activeLineCount > 0 && (
            <span className="shrink-0 rounded border border-amber-300/70 bg-white/80 px-1 py-0.5 font-mono text-[10px] font-bold leading-none text-amber-900 tabular-nums">
              {activeLineCount}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(dragPos || size) && (
            <button
              type="button"
              onClick={() => { setDragPos(null); setSize(null); }}
              title="Reset sticky note position & size"
              aria-label="Reset sticky note position & size"
              className={`hidden md:inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-amber-300/70 bg-white/80 text-slate-600 transition hover:bg-white hover:text-slate-900 ${FOCUS_RING}`}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Battle Prep Notes"
            title="Close Prep Notes (Esc)"
            className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-amber-300/70 bg-white/80 text-slate-600 transition hover:bg-white hover:text-slate-900 ${FOCUS_RING}`}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col space-y-2 p-2.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label="Trainer for prep notes"
            value={trainerId ?? ""}
            onChange={(e) => onSelectTrainer(e.target.value)}
            className={`min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-base sm:text-xs font-medium text-slate-800 ${FOCUS_RING}`}
          >
            {!trainerId && <option value="">Select a trainer…</option>}
            {trainerOptions.withNotes.length > 0 && (
              <optgroup label="With Prep Notes">
                {trainerOptions.withNotes.map((t) => (
                  <option key={t.id} value={t.id}>{t.label} ({countNoteLines(run.beatenTrainers[t.id]?.prepNotes)})</option>
                ))}
              </optgroup>
            )}
            {trainerOptions.bosses.length > 0 && (
              <optgroup label="Bosses">
                {trainerOptions.bosses.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </optgroup>
            )}
            {trainerOptions.others.length > 0 && (
              <optgroup label="Other Trainers">
                {trainerOptions.others.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </optgroup>
            )}
          </select>
          {activeValue.trim().length > 0 && trainerId && (
            <button
              type="button"
              onClick={() => onChangePrepNotes(trainerId, "")}
              title="Clear prep notes for this trainer"
              aria-label="Clear prep notes for this trainer"
              className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 ${FOCUS_RING}`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <textarea
          ref={textareaRef}
          aria-label="Battle prep notes"
          disabled={!trainerId}
          rows={6}
          value={activeValue}
          onChange={(e) => {
            if (trainerId) onChangePrepNotes(trainerId, e.target.value);
          }}
          placeholder={
            activeTrainer
              ? `Game plan for ${formatTrainerDisplayName(activeTrainer)} (leads, pivots, pinned calc lines)…`
              : "Pick a trainer above to write battle prep notes."
          }
          className="min-h-[120px] w-full flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-base sm:text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-amber-400 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        <div className="flex shrink-0 items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>Saved separately from victory notes</span>
          {onOpenCalc && trainerId && activeTrainer && (
            <button
              type="button"
              onClick={() => onOpenCalc(trainerId)}
              className={`cursor-pointer font-semibold text-indigo-600 hover:text-indigo-800 ${FOCUS_RING}`}
            >
              Calc vs {activeTrainer.name} →
            </button>
          )}
        </div>
      </div>

      {/* Desktop resize handles (right edge, bottom edge, bottom-right corner) */}
      <div
        aria-hidden="true"
        onPointerDown={handleResizePointerDown("e")}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        className="hidden md:block absolute top-8 bottom-3 right-0 w-1.5 cursor-ew-resize"
      />
      <div
        aria-hidden="true"
        onPointerDown={handleResizePointerDown("s")}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        className="hidden md:block absolute left-3 right-3 bottom-0 h-1.5 cursor-ns-resize"
      />
      <div
        aria-hidden="true"
        title="Drag to resize"
        onPointerDown={handleResizePointerDown("se")}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        className="hidden md:flex absolute right-0 bottom-0 h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 text-slate-400/70 hover:text-amber-500"
      >
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M9 3L3 9M9 6.5L6.5 9" />
        </svg>
      </div>
    </aside>,
    document.body,
  );
});
