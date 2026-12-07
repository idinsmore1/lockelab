import React, { useEffect, useState, useCallback, useRef } from "react";
import { X, Sparkles, Play, Check, ArrowRight } from "lucide-react";
import { ModalShell } from "./ModalShell";
import { readWithLegacyMigration } from "../state/storage";

export const SHORTCUTS_TOUR_STORAGE_KEY = "lockelab:shortcuts-tour-seen:v1";
export const LEGACY_SHORTCUTS_TOUR_STORAGE_KEY = "catchem:shortcuts-tour-seen:v1";

export function hasSeenShortcutsTour(): boolean {
  try {
    return (
      readWithLegacyMigration(
        SHORTCUTS_TOUR_STORAGE_KEY,
        LEGACY_SHORTCUTS_TOUR_STORAGE_KEY,
      ) === "true"
    );
  } catch {
    return false;
  }
}

export function markShortcutsTourSeen(): void {
  try {
    if (typeof globalThis !== "undefined" && globalThis.localStorage) {
      globalThis.localStorage.setItem(SHORTCUTS_TOUR_STORAGE_KEY, "true");
      globalThis.localStorage.removeItem(LEGACY_SHORTCUTS_TOUR_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (private mode / quotas)
  }
}

export interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReplayWalkthrough: () => void;
}

interface ShortcutItem {
  keys: string[];
  altKeys?: string[];
  label: string;
}

const SHORTCUT_GROUPS: Array<{ title: string; items: ShortcutItem[] }> = [
  {
    title: "Workspace",
    items: [
      { keys: ["T"], label: "Switch to Tracker" },
      { keys: ["C"], label: "Switch to Damage Calc" },
      { keys: ["⌘", "⇧", "C"], altKeys: ["Ctrl", "Shift", "C"], label: "Toggle between Tracker & Calc" },
      { keys: [","], label: "Open Appearance & Settings" },
    ],
  },
  {
    title: "Navigation & Tabs",
    items: [
      { keys: ["R"], label: "Jump to Run Tab" },
      { keys: ["B"], label: "Jump to Roster Tab" },
      { keys: ["N"], label: "Open a new tab" },
      { keys: ["X"], label: "Close active tab" },
      { keys: ["["], altKeys: ["]"], label: "Switch to previous / next tab" },
      { keys: ["1–9"], label: "Jump directly to tab 1–8 (9 = last tab)" },
      { keys: ["`"], label: "Flip between your last two active tabs" },
    ],
  },
  {
    title: "Search & Help",
    items: [
      { keys: ["/"], altKeys: ["⌘", "K"], label: "Open Omnisearch (Pokémon, trainers, routes, moves, items)" },
      { keys: ["Esc"], label: "Show this Keyboard Shortcuts popup (or close modal)" },
    ],
  },
];

const KBD_CLASS =
  "min-w-[24px] px-1.5 py-1 text-center font-mono text-xs font-semibold text-slate-200 bg-slate-900 border border-slate-700 rounded shadow-sm";

function KeySequence({ keys }: { keys: string[] }): React.ReactElement {
  return (
    <div className="flex items-center gap-1">
      {keys.map((k, i) => (
        <kbd key={i} className={KBD_CLASS}>
          {k}
        </kbd>
      ))}
    </div>
  );
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
  onReplayWalkthrough,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      tone="dark"
      escapeOptions={{ preventDefault: true }}
      maxWidthClass="max-w-lg"
      closeLabel="Close (Esc)"
      bodyClassName="flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5 sm:max-h-[65dvh] sm:px-6"
      headerContent={
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">Keyboard Shortcuts</h2>
            <p className="text-xs text-slate-400">Navigate and command Catch'Em instantly</p>
          </div>
        </div>
      }
      footer={
        <>
          <p className="text-xs text-slate-400 text-center sm:text-left">
            Single-key shortcuts are paused while typing in inputs.
          </p>
          <button
            type="button"
            onClick={() => {
              onClose();
              onReplayWalkthrough();
            }}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-600/20 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            Replay interactive walkthrough
          </button>
        </>
      }
    >
      {SHORTCUT_GROUPS.map((group) => (
        <div key={group.title}>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-indigo-400">
            {group.title}
          </h3>
          <div className="space-y-2">
            {group.items.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between rounded-xl bg-slate-800/50 px-3.5 py-2.5 border border-slate-700/40"
              >
                <span className="text-sm text-slate-200">{item.label}</span>
                <div className="flex items-center gap-1.5">
                  <KeySequence keys={item.keys} />
                  {item.altKeys && item.altKeys.length > 0 && (
                    <>
                      <span className="text-xs text-slate-500">/</span>
                      <KeySequence keys={item.altKeys} />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </ModalShell>
  );
};

export type WalkthroughShortcutAction =
  | "calc"
  | "tracker"
  | "roster"
  | "run"
  | "new-tab"
  | "cycle-tab"
  | "flip-tab"
  | "jump-tab"
  | "close-tab"
  | "search"
  | "shortcuts";

export interface ShortcutsWalkthroughProps {
  isOpen: boolean;
  triggeredAction?: { action: WalkthroughShortcutAction; seq: number } | null;
  onStepActionChange?: (action: WalkthroughShortcutAction | null) => void;
  onManualNext?: (fromAction: WalkthroughShortcutAction) => void;
  onComplete: () => void;
  onDismiss: () => void;
}

interface TourStep {
  action: WalkthroughShortcutAction;
  display: string;
  altDisplay?: string;
  title: string;
  desc: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    action: "calc",
    display: "C",
    title: "Switch to Damage Calc",
    desc: "Press C anytime to jump into the Damage Calculator.",
  },
  {
    action: "tracker",
    display: "T",
    title: "Back to Run Tracker",
    desc: "Press T to return to your Tracker workspace.",
  },
  {
    action: "roster",
    display: "B",
    title: "Open your Roster",
    desc: "Press B to manage your Party, Box, and Graveyard.",
  },
  {
    action: "run",
    display: "R",
    title: "Jump to Run Overview",
    desc: "Press R to jump straight back to your Run tab.",
  },
  {
    action: "new-tab",
    display: "N",
    title: "Open a New Tab",
    desc: "Press N to open a new empty tab with a centered search bar.",
  },
  {
    action: "cycle-tab",
    display: "[",
    altDisplay: "]",
    title: "Cycle Previous / Next Tab",
    desc: "Press [ or ] to step smoothly through your open tabs.",
  },
  {
    action: "flip-tab",
    display: "`",
    title: "Flip Last Two Tabs",
    desc: "Press ` (backtick) to bounce between your two most recent tabs.",
  },
  {
    action: "jump-tab",
    display: "1–9",
    title: "Jump Directly to Any Tab",
    desc: "Press 1–8 to jump straight to a tab position, or 9 for the last tab.",
  },
  {
    action: "close-tab",
    display: "X",
    title: "Close Active Tab",
    desc: "Press X to close the active tab (Run and Roster always stay pinned).",
  },
  {
    action: "search",
    display: "/",
    altDisplay: "⌘K",
    title: "Instant Omnisearch",
    desc: "Press / (or ⌘K) to search any Pokémon, route, trainer, or move.",
  },
  {
    action: "shortcuts",
    display: "Esc",
    title: "Shortcuts Cheatsheet",
    desc: "Press Esc anytime (with no modal open) to view all shortcuts.",
  },
];

export const ShortcutsWalkthrough: React.FC<ShortcutsWalkthroughProps> = ({
  isOpen,
  triggeredAction = null,
  onStepActionChange,
  onManualNext,
  onComplete,
  onDismiss,
}) => {
  const [currentStepIdx, setCurrentStepIdx] = useState(0);
  const [completedFlash, setCompletedFlash] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const advanceTimerRef = useRef<number | null>(null);

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  // Reset internal step state when isOpen transitions to true and clear timers on close/unmount
  useEffect(() => {
    clearAdvanceTimer();
    if (isOpen) {
      setCurrentStepIdx(0);
      setCompletedFlash(false);
      setIsFinishing(false);
    }
    return clearAdvanceTimer;
  }, [isOpen, clearAdvanceTimer]);

  // Report current expected action back to parent so unified key handlers stay in sync
  useEffect(() => {
    if (!onStepActionChange) return;
    onStepActionChange(!isOpen || isFinishing ? null : (TOUR_STEPS[currentStepIdx]?.action ?? null));
  }, [isOpen, isFinishing, currentStepIdx, onStepActionChange]);

  const advanceStep = useCallback(() => {
    if (isFinishing || completedFlash) return;
    setCompletedFlash(true);
    clearAdvanceTimer();

    if (currentStepIdx >= TOUR_STEPS.length - 1) {
      setIsFinishing(true);
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null;
        markShortcutsTourSeen();
        onComplete();
      }, 900);
    } else {
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null;
        setCompletedFlash(false);
        setCurrentStepIdx((prev) => prev + 1);
      }, 550);
    }
  }, [clearAdvanceTimer, completedFlash, currentStepIdx, isFinishing, onComplete]);

  // Unified trigger from App.tsx's single keyboard handler
  useEffect(() => {
    if (!isOpen || isFinishing || completedFlash || !triggeredAction) return;
    if (TOUR_STEPS[currentStepIdx]?.action === triggeredAction.action) {
      advanceStep();
    }
  }, [isOpen, isFinishing, completedFlash, triggeredAction, currentStepIdx, advanceStep]);

  if (!isOpen) return null;

  const step = TOUR_STEPS[currentStepIdx] || TOUR_STEPS[0];
  const progressPercent = Math.round(((currentStepIdx + (isFinishing ? 1 : 0)) / TOUR_STEPS.length) * 100);

  const handleDismiss = (): void => {
    clearAdvanceTimer();
    markShortcutsTourSeen();
    onDismiss();
  };

  return (
    <div className="shortcut-tour-enter fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-[60] w-[min(92vw,460px)] -translate-x-1/2 md:bottom-5">
      <div className="ce-force-dark-slate relative rounded-2xl border border-slate-700/90 bg-[#161e2e]/95 text-white shadow-2xl backdrop-blur-md overflow-hidden">
        <div className="h-1 w-full bg-slate-800">
          <div
            className="h-full bg-indigo-500 transition-all duration-300 ease-out"
            style={{ width: `${Math.max(progressPercent, 10)}%` }}
          />
        </div>

        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 items-center rounded-md bg-indigo-500/10 px-2 font-mono text-xs font-medium text-indigo-400 border border-indigo-500/20">
              Step {currentStepIdx + 1} of {TOUR_STEPS.length}
            </span>
            <span className="text-xs text-slate-400">Interactive Tour</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDismiss}
              className="text-xs text-slate-400 hover:text-slate-200 transition-colors underline underline-offset-2 cursor-pointer"
            >
              Skip tour
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              title="Dismiss tour"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-4 flex items-start gap-4">
          <div className="flex-shrink-0 pt-1">
            {isFinishing || completedFlash ? (
              <div className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 shortcut-success-pop">
                <Check className={isFinishing ? "h-7 w-7 stroke-[3]" : "h-6 w-6 stroke-[3]"} />
                {!isFinishing && <span className="text-[10px] font-bold uppercase tracking-wider">Nice!</span>}
              </div>
            ) : (
              <div className="shortcut-key-pulse flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900 border-2 border-indigo-500/80 text-indigo-300 shadow-lg shadow-indigo-500/20">
                <span className="font-mono text-lg font-bold tracking-tight">{step.display}</span>
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            {isFinishing ? (
              <div>
                <h4 className="text-base font-semibold text-emerald-400">You're all set!</h4>
                <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                  You've mastered Catch'Em keyboard navigation. Enjoy your run!
                </p>
              </div>
            ) : (
              <div>
                <h4 className="text-base font-semibold text-white truncate">{step.title}</h4>
                <p className="mt-1 text-xs text-slate-300 leading-relaxed">{step.desc}</p>
                {step.altDisplay && (
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span>Alternative:</span>
                    <kbd className="px-1.5 py-0.5 font-mono bg-slate-900 border border-slate-700 rounded text-slate-300">
                      {step.altDisplay}
                    </kbd>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {!isFinishing && (
          <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-900/40 px-5 py-3">
            <span className="text-[11px] text-slate-400 italic">Try pressing the key now!</span>
            <button
              type="button"
              onClick={() => {
                onManualNext?.(step.action);
                advanceStep();
              }}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <span>Next</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
