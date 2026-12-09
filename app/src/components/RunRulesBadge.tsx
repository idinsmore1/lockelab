import { useEffect, useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, Pencil, ShieldCheck } from "lucide-react";
import { KNOWN_RULES } from "../types/run";
import { FOCUS_RING } from "./ui";

export interface RunRulesBadgeProps {
  rules: string[];
  isCompact?: boolean;
  onUpdateRules?: (rules: string[]) => void;
}

const STANDARD_PRESET = ["first-encounter", "dupes-clause", "nicknames"];
const HARDCORE_PRESET = ["first-encounter", "dupes-clause", "level-caps", "nicknames", "set-mode", "no-items-in-battle"];

function getRulesSummaryLabel(rules: string[]): string {
  const count = rules.length;
  if (count === 0) return "No rules";
  const countText = `${count} ${count === 1 ? "rule" : "rules"}`;
  const hasHardcoreCore =
    rules.includes("level-caps") && rules.includes("set-mode") && rules.includes("no-items-in-battle");
  if (hasHardcoreCore) return `Hardcore · ${countText}`;
  if (rules.includes("first-encounter")) return `Nuzlocke · ${countText}`;
  return countText;
}

export function RunRulesBadge({ rules, isCompact = false, onUpdateRules }: RunRulesBadgeProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftRules, setDraftRules] = useState<string[]>(rules);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setIsEditing(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
        setIsEditing(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (rules.length === 0 && !onUpdateRules) return null;

  const startEditing = (): void => {
    setDraftRules([...rules]);
    setIsEditing(true);
  };

  const toggleDraftRule = (ruleId: string): void => {
    setDraftRules((prev) => (prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId]));
  };

  const handleSave = (): void => {
    onUpdateRules?.(draftRules);
    setIsEditing(false);
  };

  const knownRuleIds = Object.keys(KNOWN_RULES);
  const customRuleIds = draftRules.filter((id) => !(id in KNOWN_RULES));
  const editableRuleIds = [...knownRuleIds, ...customRuleIds];

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => {
            if (prev) setIsEditing(false);
            return !prev;
          });
        }}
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
          aria-label={isEditing ? "Edit run rules" : "Active run rules"}
          className="absolute left-0 top-full z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-80"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
            <span className="text-xs font-semibold text-slate-900">
              {isEditing ? "Edit Run Rules" : "Active Run Rules"}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
              {isEditing ? draftRules.length : rules.length}
            </span>
          </div>

          {isEditing ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500">Presets:</span>
                <button
                  type="button"
                  onClick={() => setDraftRules([...STANDARD_PRESET])}
                  className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setDraftRules([...HARDCORE_PRESET])}
                  className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  Hardcore
                </button>
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto overscroll-contain pr-1">
                {editableRuleIds.map((ruleId) => {
                  const info = KNOWN_RULES[ruleId];
                  const checked = draftRules.includes(ruleId);
                  return (
                    <label
                      key={ruleId}
                      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2 py-1.5 text-xs transition ${
                        checked
                          ? "border-indigo-200 bg-indigo-50/40"
                          : "border-transparent hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDraftRule(ruleId)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">{info?.label ?? ruleId}</div>
                        {info?.description && (
                          <p className="text-[11px] leading-snug text-slate-500">{info.description}</p>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className={`cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 ${FOCUS_RING}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className={`cursor-pointer rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`}
                >
                  Save Rules
                </button>
              </div>
            </div>
          ) : (
            <>
              {rules.length === 0 ? (
                <p className="py-1 text-xs text-slate-500">No rules enabled for this run.</p>
              ) : (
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
              )}
              {onUpdateRules && (
                <div className="mt-2.5 border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={startEditing}
                    className={`inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 ${FOCUS_RING}`}
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                    <span>Edit Rules</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
