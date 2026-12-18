import { useState, type ReactElement } from "react";
import { ArrowRight, ChevronDown, ChevronUp, Minus, Plus, Sparkles } from "lucide-react";
import {
  LATEST_WHATS_NEW,
  type WhatsNewActionId,
  type WhatsNewBadge,
  type WhatsNewRelease,
} from "../data/whatsNew";
import { ModalShell } from "./ModalShell";

export interface WhatsNewModalProps {
  isOpen?: boolean;
  release?: WhatsNewRelease;
  onClose: () => void;
  onAction?: (actionId: WhatsNewActionId) => void;
}

const FOCUS_RING =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)] focus-visible:ring-offset-1";

const BADGE_META: Record<WhatsNewBadge, { label: string; className: string }> = {
  new: {
    label: "New",
    className:
      "border border-[var(--ce-accent)]/30 bg-[var(--ce-accent-soft)] text-[var(--ce-accent)]",
  },
  improved: {
    label: "Improved",
    className:
      "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700",
  },
  mobile: {
    label: "Mobile",
    className:
      "border border-amber-500/25 bg-amber-500/10 text-amber-700",
  },
  beta: {
    label: "Beta",
    className:
      "border border-slate-300/70 bg-slate-100 text-slate-600",
  },
};

function HighlightBadge({ badge }: { badge: WhatsNewBadge }): ReactElement {
  const meta = BADGE_META[badge];
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-md px-1.5 py-1 text-[11px] font-semibold leading-none ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function WhatsNewModal({
  isOpen = true,
  release = LATEST_WHATS_NEW,
  onClose,
  onAction,
}: WhatsNewModalProps): ReactElement | null {
  const [expandedMobileId, setExpandedMobileId] = useState<string | null>(
    release.highlights[0]?.id ?? null,
  );
  const [fixesOpen, setFixesOpen] = useState(false);

  const handleAction = (actionId: WhatsNewActionId): void => {
    onClose();
    onAction?.(actionId);
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="max-w-[600px]"
      escapeOptions={{ exclusive: true }}
      titleId="whats-new-modal-title"
      closeLabel="Close what's new"
      headerClassName="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5 sm:py-4"
      headerContent={
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--ce-accent-soft)] text-[var(--ce-accent)]"
              aria-hidden="true"
            >
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <h2
              id="whats-new-modal-title"
              className="text-base font-bold tracking-tight text-slate-900 sm:text-lg"
            >
              <span className="sm:hidden">What’s New</span>
              <span className="hidden sm:inline">What’s New in LockeLab</span>
            </h2>
            <span className="inline-flex items-center justify-center rounded-md border border-[var(--ce-accent)]/30 bg-[var(--ce-accent-soft)] px-1.5 py-1 text-xs font-bold leading-none text-[var(--ce-accent)]">
              v{release.version}
            </span>
          </div>
          <p className="mt-1 hidden text-xs text-slate-500 sm:block">
            {release.subtitle}
          </p>
        </div>
      }
      bodyClassName="flex-1 overflow-y-auto overscroll-contain px-3.5 py-3.5 sm:px-5 sm:py-4"
      footerClassName="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-3"
      footer={
        <>
          <span className="hidden text-xs text-slate-500 sm:inline">
            Reopen anytime in Settings → What’s New
          </span>
          <button
            type="button"
            onClick={onClose}
            className={`inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center rounded-xl bg-[var(--ce-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] sm:min-h-[36px] sm:w-auto ${FOCUS_RING}`}
          >
            Continue to Run
          </button>
        </>
      }
    >
      {/* Desktop: Scannable highlight cards */}
      <div className="hidden space-y-2.5 sm:block">
        {release.highlights.map((item) => (
          <div
            key={item.id}
            className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 transition hover:border-slate-300"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <HighlightBadge badge={item.badge} />
                <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                  {item.title}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                {item.summary}
              </p>
            </div>
            {item.action && onAction && (
              <button
                type="button"
                onClick={() => handleAction(item.action!.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-[var(--ce-accent)] transition hover:border-[var(--ce-accent)]/40 hover:bg-[var(--ce-accent-soft)] ${FOCUS_RING}`}
              >
                <span>Try</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Mobile: Compact tap-to-expand accordion rows */}
      <div className="space-y-2 sm:hidden">
        {release.highlights.map((item) => {
          const isExpanded = expandedMobileId === item.id;
          return (
            <div
              key={item.id}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() =>
                  setExpandedMobileId((prev) =>
                    prev === item.id ? null : item.id,
                  )
                }
                className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left ${FOCUS_RING}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <HighlightBadge badge={item.badge} />
                  <span className="truncate text-xs font-semibold text-slate-900">
                    {item.shortTitle}
                  </span>
                </span>
                <span className="shrink-0 text-slate-400" aria-hidden="true">
                  {isExpanded ? (
                    <Minus className="h-3.5 w-3.5" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>
              {isExpanded && (
                <div className="space-y-2 border-t border-slate-100 px-3 pt-2 pb-3 text-xs text-slate-600">
                  <p className="leading-relaxed">
                    {item.mobileSummary ?? item.summary}
                  </p>
                  {item.action && onAction && (
                    <button
                      type="button"
                      onClick={() => handleAction(item.action!.id)}
                      className={`inline-flex cursor-pointer items-center gap-1 font-semibold text-[var(--ce-accent)] ${FOCUS_RING}`}
                    >
                      <span>{item.action.label}</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible Bug Fixes & Polish */}
      {release.fixes.length > 0 && (
        <div className="mt-2.5 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/80 sm:mt-3">
          <button
            type="button"
            aria-expanded={fixesOpen}
            onClick={() => setFixesOpen((open) => !open)}
            className={`flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-semibold text-slate-800 transition hover:bg-slate-100/70 ${FOCUS_RING}`}
          >
            <span>
              <span className="sm:hidden">
                Bug fixes ({release.fixes.length})
              </span>
              <span className="hidden sm:inline">
                Bug fixes &amp; polish ({release.fixes.length})
              </span>
            </span>
            {fixesOpen ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            )}
          </button>
          {fixesOpen && (
            <ul className="list-disc space-y-1.5 border-t border-slate-200/80 px-5 pt-2.5 pb-3 text-xs leading-relaxed text-slate-600">
              {release.fixes.map((fix) => (
                <li key={fix}>{fix}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </ModalShell>
  );
}
