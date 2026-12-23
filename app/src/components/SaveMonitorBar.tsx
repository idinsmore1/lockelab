import { memo, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Download,
  Eye,
  FileUp,
  HardDrive,
  Link2Off,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import type { SaveMonitorStatus } from "../data/save/monitorPrefs";
import type { PendingMonitorCandidate, SaveReconnectResult } from "../hooks/useSaveMonitor";
import { FOCUS_RING, ToggleSwitch } from "./ui";

export interface SaveMonitorBarProps {
  enabled: boolean;
  status: SaveMonitorStatus;
  statusDetail: string | null;
  canUseNativePicker: boolean;
  linkedFileName: string | null;
  pausedAfterActiveDownload: boolean;
  pendingCandidate: PendingMonitorCandidate | null;
  isCompact?: boolean;
  className?: string;
  onToggleEnabled: (next: boolean) => void;
  onCheckNow: () => void;
  onReconnect: () => void | Promise<SaveReconnectResult | void>;
  onResumePreviousFile: () => void;
  onOpenSaveImport?: () => void;
  onOpenManualImport: () => void;
  onUnlink: () => void;
  onOpenPendingReview: () => void;
  onCancelPending: () => void;
  onDownloadDraftCopy?: () => void;
  onDiscardDraftAndLoadIncoming?: () => void;
}

const ATTENTION_STATUSES = new Set<SaveMonitorStatus>([
  "paused_review",
  "paused_permission",
  "paused_reconnect",
  "paused_draft",
  "error",
]);

export function isSaveMonitorAttentionStatus(status: SaveMonitorStatus): boolean {
  return ATTENTION_STATUSES.has(status);
}

const STATUS_STYLE: Record<SaveMonitorStatus, { badge: string; dot: string; label: string }> = {
  unsupported: {
    badge: "border-slate-200 bg-slate-50 text-slate-600",
    dot: "bg-slate-400",
    label: "Manual sync only",
  },
  off: {
    badge: "border-slate-200 bg-white text-slate-700",
    dot: "bg-slate-300",
    label: "Auto-sync off",
  },
  paused_no_file: {
    badge: "border-amber-200 bg-amber-50/70 text-amber-900",
    dot: "bg-amber-500",
    label: "Local file needed",
  },
  paused_reconnect: {
    badge: "border-amber-200 bg-amber-50 text-amber-900",
    dot: "bg-amber-500",
    label: "Auto-sync paused",
  },
  paused_permission: {
    badge: "border-amber-200 bg-amber-50 text-amber-900",
    dot: "bg-amber-500",
    label: "Paused · Access needed",
  },
  paused_draft: {
    badge: "border-amber-300 bg-amber-50 text-amber-950",
    dot: "bg-amber-500",
    label: "Paused · Unsaved editor draft",
  },
  paused_review: {
    badge: "border-indigo-200 bg-indigo-50 text-indigo-950",
    dot: "bg-indigo-500",
    label: "Paused · Review changes",
  },
  watching: {
    badge: "border-emerald-200 bg-emerald-50/70 text-emerald-900",
    dot: "bg-emerald-500",
    label: "Watching save",
  },
  reading: {
    badge: "border-emerald-200 bg-emerald-50/70 text-emerald-900",
    dot: "bg-emerald-500",
    label: "Watching save",
  },
  other_tab: {
    badge: "border-slate-200 bg-slate-50 text-slate-700",
    dot: "bg-indigo-400",
    label: "Syncing in another tab",
  },
  error: {
    badge: "border-red-200 bg-red-50 text-red-900",
    dot: "bg-red-500",
    label: "Read error",
  },
};

function resolveDisplayState(
  status: SaveMonitorStatus,
  statusDetail: string | null,
  linkedFileName: string | null,
): { status: SaveMonitorStatus; detail: string | null } {
  if (status !== "reading") return { status, detail: statusDetail };
  // Keep background polling visually steady so 3s reads don't flash colors,
  // shift label/detail widths, or unmount Check Now.
  const detail =
    linkedFileName && (!statusDetail || statusDetail.startsWith("Checking "))
      ? `Watching "${linkedFileName}" locally while LockeLab is open.`
      : statusDetail;
  return { status: "watching", detail };
}

function renderStatusIndicator(status: SaveMonitorStatus, dotClass: string): ReactNode {
  if (status === "error") {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />;
  }
  if (status === "paused_draft" || status === "paused_permission" || status === "paused_reconnect") {
    return <PauseCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />;
  }
  if (status === "paused_review") {
    return <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />;
  }
  return <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />;
}

function renderActionButtons(
  props: SaveMonitorBarProps,
  options?: { afterAction?: () => void; alwaysShowUnlinkLabel?: boolean; showSwitchFile?: boolean },
): ReactNode {
  const {
    status,
    canUseNativePicker,
    linkedFileName,
    pausedAfterActiveDownload,
    pendingCandidate,
    onCheckNow,
    onReconnect,
    onResumePreviousFile,
    onOpenSaveImport,
    onOpenManualImport,
    onUnlink,
    onOpenPendingReview,
    onCancelPending,
  } = props;
  const wrap = (fn: () => void) => () => {
    fn();
    options?.afterAction?.();
  };

  return (
    <>
      {status === "paused_review" && pendingCandidate && (
        <>
          <button
            type="button"
            onClick={wrap(onOpenPendingReview)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            <span>Review Changes</span>
          </button>
          <button
            type="button"
            onClick={wrap(onCancelPending)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>Cancel</span>
          </button>
        </>
      )}

      {(status === "paused_permission" || status === "paused_reconnect") && canUseNativePicker && (
        <>
          <button
            type="button"
            onClick={wrap(onReconnect)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>{pausedAfterActiveDownload ? "Link New Copy" : "Reconnect"}</span>
          </button>
          {pausedAfterActiveDownload && linkedFileName && (
            <button
              type="button"
              onClick={wrap(onResumePreviousFile)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-50 ${FOCUS_RING}`}
            >
              <span>Follow {linkedFileName}</span>
            </button>
          )}
          <button
            type="button"
            onClick={wrap(onOpenManualImport)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
          >
            <FileUp className="h-3 w-3" aria-hidden="true" />
            <span>Import Manually</span>
          </button>
        </>
      )}

      {canUseNativePicker && !linkedFileName && ["paused_no_file", "off", "error"].includes(status) && (
        <button
          type="button"
          onClick={wrap(onReconnect)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
        >
          <FileUp className="h-3 w-3" aria-hidden="true" />
          <span>Link Save File</span>
        </button>
      )}

      {(status === "watching" || status === "reading" || status === "off" || status === "error") && linkedFileName && (
        <button
          type="button"
          onClick={wrap(onCheckNow)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white ${FOCUS_RING}`}
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span>Check Now</span>
        </button>
      )}

      {options?.showSwitchFile &&
        onOpenSaveImport &&
        linkedFileName &&
        status !== "paused_review" &&
        status !== "paused_permission" &&
        status !== "paused_reconnect" &&
        status !== "error" && (
          <button
            type="button"
            onClick={wrap(onOpenSaveImport)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white ${FOCUS_RING}`}
          >
            <FileUp className="h-3 w-3" aria-hidden="true" />
            <span>Sync Another File</span>
          </button>
        )}

      {status === "error" && (
        <button
          type="button"
          onClick={wrap(onOpenManualImport)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-800 transition hover:bg-red-50 ${FOCUS_RING}`}
        >
          <FileUp className="h-3 w-3" aria-hidden="true" />
          <span>Import Manually</span>
        </button>
      )}

      {linkedFileName && (
        <button
          type="button"
          onClick={wrap(onUnlink)}
          title={`Unlink ${linkedFileName} from this run`}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white/80 px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 ${FOCUS_RING}`}
        >
          <Link2Off className="h-3 w-3" aria-hidden="true" />
          <span className={options?.alwaysShowUnlinkLabel ? "" : "hidden sm:inline"}>Unlink</span>
        </button>
      )}
    </>
  );
}

function renderAutoSyncToggle(props: SaveMonitorBarProps): ReactNode {
  const { enabled, status, canUseNativePicker, linkedFileName, onToggleEnabled, onReconnect, onCheckNow } = props;
  if (!canUseNativePicker || !linkedFileName) return null;
  const needsReconnect = status === "paused_permission" || status === "paused_reconnect";

  return (
    <label className="inline-flex items-center gap-1.5 pl-1 text-[11px] font-medium text-slate-700 select-none">
      <span>Auto-sync</span>
      <ToggleSwitch
        ariaLabel="Auto-sync"
        checked={enabled && !needsReconnect && status !== "error"}
        onChange={(next) => {
          if (next && needsReconnect) onReconnect();
          else if (next && status === "error") onCheckNow();
          else onToggleEnabled(next);
        }}
      />
    </label>
  );
}

export const SaveMonitorPill = memo(function SaveMonitorPill(props: SaveMonitorBarProps): ReactElement {
  const { linkedFileName, onOpenSaveImport, onOpenManualImport } = props;
  const display = resolveDisplayState(props.status, props.statusDetail, linkedFileName);
  const status = display.status;
  const statusDetail = display.detail;
  const effectiveProps = status === props.status ? props : { ...props, status, statusDetail };
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const style = STATUS_STYLE[status];
  const isUnlinkedIdle = !linkedFileName && !isSaveMonitorAttentionStatus(status);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  if (isUnlinkedIdle) {
    return (
      <button
        type="button"
        onClick={onOpenSaveImport ?? onOpenManualImport}
        title="Import or sync a Gen 1–7 or supported ROM hack save file (.sav, .dsv, .srm, main)"
        className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 ${FOCUS_RING}`}
      >
        <FileUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Link Save</span>
      </button>
    );
  }

  const pillLabel = status === "watching" ? "Watching" : style.label;
  const canQuickSync = Boolean(linkedFileName) && (status === "watching" || status === "off" || status === "error");
  const isCompactWatching = status === "watching" && canQuickSync;
  const isCompactAttention = isSaveMonitorAttentionStatus(status);
  const isCompactIconOnly = isCompactWatching || isCompactAttention;
  const attentionPauseColor =
    status === "error" ? "text-red-600" : status === "paused_review" ? "text-indigo-600" : "text-amber-600";
  const handlePrimaryClick = () => {
    setOpen(false);
    if (status === "paused_review" && props.pendingCandidate) {
      props.onOpenPendingReview();
    } else if (status === "paused_permission" || status === "paused_reconnect" || status === "error") {
      if (props.canUseNativePicker) {
        void Promise.resolve(props.onReconnect()).then((result) => {
          if (result === "failed") props.onOpenManualImport();
        });
      } else {
        props.onOpenManualImport();
      }
    } else if (canQuickSync) {
      props.onCheckNow();
    } else {
      setOpen((prev) => !prev);
    }
  };
  const primaryTitle = canQuickSync && linkedFileName
    ? `Sync ${linkedFileName} now`
    : statusDetail ?? style.label;

  return (
    <div ref={rootRef} className="relative">
      <div
        className={`inline-flex h-7 items-center overflow-hidden rounded-lg border text-[11px] font-semibold ${style.badge}`}
      >
        <button
          type="button"
          onClick={handlePrimaryClick}
          title={primaryTitle}
          className={`inline-flex h-full cursor-pointer items-center gap-1.5 transition hover:brightness-95 ${
            isCompactIconOnly ? "px-2" : "px-2.5"
          } ${FOCUS_RING}`}
        >
          {isCompactAttention ? (
            <PauseCircle className={`h-3.5 w-3.5 shrink-0 ${attentionPauseColor}`} aria-hidden="true" />
          ) : (
            renderStatusIndicator(status, style.dot)
          )}
          <span className={isCompactIconOnly ? "sr-only" : "truncate"}>{pillLabel}</span>
          {canQuickSync && !isCompactAttention && (
            <RefreshCw
              className={`${isCompactWatching ? "h-3.5 w-3.5" : "h-3 w-3"} shrink-0 opacity-80 ${props.status === "reading" ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
          )}
        </button>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Local save file monitoring"
          title={linkedFileName ? `${linkedFileName} — monitoring options` : "Save monitoring options"}
          className={`inline-flex h-full cursor-pointer items-center justify-center border-l border-current/20 px-1.5 transition hover:brightness-95 ${FOCUS_RING}`}
        >
          <ChevronDown
            className={`h-3 w-3 shrink-0 opacity-70 transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Save file monitoring controls"
          className="absolute top-[calc(100%+6px)] right-0 z-30 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-slate-900">
              {renderStatusIndicator(status, style.dot)}
              <span className="truncate">{style.label}</span>
            </span>
            {renderAutoSyncToggle(effectiveProps)}
          </div>

          {linkedFileName && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-800">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                <span className="truncate">{linkedFileName}</span>
              </span>
              <span className="shrink-0 font-sans text-[10px] font-medium text-slate-500">Linked</span>
            </div>
          )}

          {statusDetail && (
            <p className="mt-2 text-[11px] leading-relaxed text-slate-600">{statusDetail}</p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {renderActionButtons(effectiveProps, {
              afterAction: () => setOpen(false),
              alwaysShowUnlinkLabel: true,
              showSwitchFile: true,
            })}
          </div>
        </div>
      )}
    </div>
  );
});

export function SaveMonitorBar(props: SaveMonitorBarProps): ReactElement {
  const {
    linkedFileName,
    pendingCandidate,
    isCompact = false,
    className = "",
    onCancelPending,
    onDownloadDraftCopy,
    onDiscardDraftAndLoadIncoming,
  } = props;
  const display = resolveDisplayState(props.status, props.statusDetail, linkedFileName);
  const status = display.status;
  const statusDetail = display.detail;
  const effectiveProps = status === props.status ? props : { ...props, status, statusDetail };
  const style = STATUS_STYLE[status];

  return (
    <section
      aria-label="Local save file monitoring"
      className={`rounded-xl border transition ${style.badge} ${
        isCompact ? "mb-3 px-3 py-2" : "mb-4 px-3.5 py-2.5"
      } ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold">
            {renderStatusIndicator(status, style.dot)}
            <span>{style.label}</span>
          </span>

          {linkedFileName && (
            <span className="inline-flex max-w-[200px] items-center gap-1 truncate rounded-md border border-slate-200 bg-white/80 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-800">
              <HardDrive className="h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
              <span className="truncate">{linkedFileName}</span>
            </span>
          )}

          {statusDetail && (
            <span className="min-w-0 max-w-full text-[11px] wrap-anywhere opacity-85 sm:truncate" title={statusDetail}>
              {statusDetail}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {renderActionButtons(effectiveProps)}
          {renderAutoSyncToggle(effectiveProps)}
        </div>
      </div>

      {/* Unsaved Save Editor Draft Conflict Action Row */}
      {status === "paused_draft" && pendingCandidate && (
        <div
          role="alert"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/80 pt-2.5 text-xs"
        >
          <p className="text-[11px] text-amber-950">
            <strong>Save Editor has unsaved edits.</strong> Automatic sync is paused so your draft and active run stay untouched until you choose:
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {onDownloadDraftCopy && (
              <button
                type="button"
                onClick={onDownloadDraftCopy}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-100/60 ${FOCUS_RING}`}
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download draft copy</span>
              </button>
            )}
            {onDiscardDraftAndLoadIncoming && (
              <button
                type="button"
                onClick={onDiscardDraftAndLoadIncoming}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Discard edits &amp; load incoming</span>
              </button>
            )}
            <button
              type="button"
              onClick={onCancelPending}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Cancel sync</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
