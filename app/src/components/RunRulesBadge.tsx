import { useEffect, useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, ShieldCheck } from "lucide-react";
import { KNOWN_RULES } from "../types/run";
import { FOCUS_RING } from "./ui";

export interface RunRulesBadgeProps {
  rules: string[];
  isCompact?: boolean;
}

function getRulesSummaryLabel(rules: string[]): string {
  const count = rules.length;
  const countText = `${count} ${count === 1 ? "rule" : "rules"}`;
  const hasHardcoreCore =
    rules.includes("level-caps") && rules.includes("set-mode") && rules.includes("no-items-in-battle");
  if (hasHardcoreCore) return `Hardcore · ${countText}`;
  if (rules.includes("first-encounter")) return `Nuzlocke · ${countText}`;
  return countText;
}

export function RunRulesBadge({ rules, isCompact = false }: RunRulesBadgeProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (rules.length === 0) return null;

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border font-medium transition ${
          open
            ? "border-indigo-300 bg-indigo-50 text-indigo-700"
            : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
        } ${isCompact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"} ${FOCUS_RING}`}
      >
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
        <span>{getRulesSummaryLabel(rules)}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Active run rules"
          className="absolute left-0 top-full z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-80"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
            <span className="text-xs font-semibold text-slate-900">Active Run Rules</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              {rules.length}
            </span>
          </div>
          <ul className="space-y-1.5">
            {rules.map((ruleId) => {
              const info = KNOWN_RULES[ruleId];
              return (
                <li key={ruleId} className="flex items-start gap-2 text-xs">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800">{info?.label ?? ruleId}</div>
                    {info?.description && (
                      <p className="text-[11px] leading-snug text-slate-500">{info.description}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
