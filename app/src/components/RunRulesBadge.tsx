import { useCallback, useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, Pencil, ShieldCheck } from "lucide-react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import {
  applyRulesetPreset,
  countCoreRules,
  formatRuleToken,
  getRunRulesetSummary,
  isTypeRestrictionToken,
  parseRunTypeRestriction,
  RULESET_PRESETS,
} from "../data/rulesets";
import { KNOWN_RULES } from "../types/run";
import { ModalShell } from "./ModalShell";
import { TypeBadge } from "./TypeBadge";
import { FOCUS_RING } from "./ui";

export interface RunRulesBadgeProps {
  rules: string[];
  isCompact?: boolean;
  onUpdateRules?: (rules: string[]) => void;
}

export function RunRulesBadge({ rules, isCompact = false, onUpdateRules }: RunRulesBadgeProps): ReactElement | null {
  const isDesktop = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftRules, setDraftRules] = useState<string[]>(rules);
  const containerRef = useRef<HTMLDivElement>(null);

  const closePopover = useCallback(() => {
    setOpen(false);
    setIsEditing(false);
  }, []);

  usePopoverDismiss(open && isDesktop, containerRef, closePopover);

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
  const customRuleIds = draftRules.filter((id) => !(id in KNOWN_RULES) && !isTypeRestrictionToken(id));
  const editableRuleIds = [...knownRuleIds, ...customRuleIds];
  const typeRestriction = parseRunTypeRestriction(rules);
  const displayCoreRules = rules.filter((id) => !isTypeRestrictionToken(id));
  const headingLabel = isEditing ? "Edit Run Rules" : "Active Run Rules";
  const rulesCount = countCoreRules(isEditing ? draftRules : rules);

  const panelBody = isEditing ? (
    <div className="space-y-2.5">
      <div className="grid grid-cols-4 gap-1">
        {RULESET_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => setDraftRules((prev) => applyRulesetPreset(prev, preset.id))}
            className="ce-btn-secondary min-h-[36px] cursor-pointer truncate rounded-md px-1.5 py-1 text-center text-[11px] sm:min-h-0"
          >
            {preset.label}
          </button>
        ))}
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

      <div className="flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2 lab:border-[var(--ce-border)]">
        <button
          type="button"
          onClick={() => setIsEditing(false)}
          className={`ce-btn-secondary min-h-[40px] cursor-pointer px-2.5 py-1 sm:min-h-0 ${FOCUS_RING}`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          className={`ce-btn-primary min-h-[40px] cursor-pointer px-3 py-1 sm:min-h-0 ${FOCUS_RING}`}
        >
          Save Rules
        </button>
      </div>
    </div>
  ) : (
    <>
      {typeRestriction.mode !== "none" && (
        <div className="mb-2.5 rounded-lg border border-indigo-100 bg-indigo-50/50 p-2 text-xs">
          <div className="font-semibold text-indigo-900">
            {typeRestriction.mode === "monolocke" ? "Monolocke" : "Apocalocke"}
          </div>
          {typeRestriction.types.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {typeRestriction.types.map((t) => (
                <TypeBadge key={t} type={t} size="xs" />
              ))}
            </div>
          )}
          {typeRestriction.allowFutureEvos && (
            <p className="mt-1 text-[11px] text-indigo-700">Pre-evolutions that evolve into an allowed type count.</p>
          )}
        </div>
      )}
      {displayCoreRules.length === 0 && typeRestriction.mode === "none" ? (
        <p className="py-1 text-xs text-slate-500">No rules enabled for this run.</p>
      ) : (
        <ul className="space-y-1.5">
          {displayCoreRules.map((ruleId) => {
            const info = formatRuleToken(ruleId);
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
        <div className="mt-2.5 border-t border-slate-100 pt-2 lab:border-[var(--ce-border)]">
          <button
            type="button"
            onClick={startEditing}
            className={`ce-btn-secondary min-h-[40px] w-full cursor-pointer sm:min-h-0 ${FOCUS_RING}`}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            <span>Edit Rules</span>
          </button>
        </div>
      )}
    </>
  );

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
        aria-haspopup={isDesktop ? undefined : "dialog"}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border font-medium transition ${
          open
            ? "border-indigo-300 bg-indigo-50 text-indigo-700 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]"
            : "border-[var(--ce-border)] bg-[var(--ce-surface)] text-slate-600 hover:border-indigo-300 hover:text-indigo-700 lab:text-[var(--ce-text-muted)] lab:hover:border-[var(--ce-accent)] lab:hover:text-[var(--ce-accent-text)]"
        } ${isCompact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"} ${FOCUS_RING}`}
      >
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
        <span className="whitespace-nowrap sm:hidden">{getRunRulesetSummary(rules).split(" · ")[0]}</span>
        <span className="hidden whitespace-nowrap sm:inline">{getRunRulesetSummary(rules)}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && isDesktop && (
        <div
          role="region"
          aria-label={headingLabel}
          className="ce-floating absolute left-0 top-full z-30 mt-2 w-80 rounded-xl p-3 lab:rounded-[var(--ce-radius-popover)]"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5 lab:border-[var(--ce-border)]">
            <span className="text-xs font-semibold text-slate-900 lab:text-[var(--ce-text)]">{headingLabel}</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]">
              {rulesCount}
            </span>
          </div>
          {panelBody}
        </div>
      )}

      {open && !isDesktop && (
        <ModalShell
          isOpen
          onClose={closePopover}
          escapeOptions={{ exclusive: true, preventDefault: true }}
          maxWidthClass="max-w-md"
          titleId="run-rules-modal-title"
          closeLabel="Close run rules"
          bodyClassName="flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          headerContent={
            <div className="flex items-center gap-2">
              <span id="run-rules-modal-title" className="text-sm font-semibold text-slate-900">{headingLabel}</span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
                {rulesCount}
              </span>
            </div>
          }
        >
          {panelBody}
        </ModalShell>
      )}
    </div>
  );
}
