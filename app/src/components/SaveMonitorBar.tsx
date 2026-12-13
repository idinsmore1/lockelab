import type { ReactElement } from "react";
import {
  AlertTriangle,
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
import type { SaveMonitorStatus } from "../data/save/monitor";
import type { PendingMonitorCandidate } from "../hooks/useSaveMonitor";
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
  onToggleEnabled: (next: boolean) => void;
  onCheckNow: () => void;
  onReconnect: () => void;
  onResumePreviousFile: () => void;
  onOpenManualImport: () => void;
  onUnlink: () => void;
  onOpenPendingReview: () => void;
  onCancelPending: () => void;
  onDownloadDraftCopy?: () => void;
  onDiscardDraftAndLoadIncoming?: () => void;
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
    badge: "border-indigo-200 bg-indigo-50/70 text-indigo-900",
    dot: "bg-indigo-500 animate-pulse",
    label: "Checking save…",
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

export function SaveMonitorBar({
  enabled,
  status,
  statusDetail,
  canUseNativePicker,
  linkedFileName,
  pausedAfterActiveDownload,
  pendingCandidate,
  isCompact = false,
  onToggleEnabled,
  onCheckNow,
  onReconnect,
  onResumePreviousFile,
  onOpenManualImport,
  onUnlink,
  onOpenPendingReview,
  onCancelPending,
  onDownloadDraftCopy,
  onDiscardDraftAndLoadIncoming,
}: SaveMonitorBarProps): ReactElement {
  const style = STATUS_STYLE[status];
  const needsLink = !linkedFileName || status === "paused_permission" || status === "paused_reconnect";

  return (
    <section
      aria-label="Local save file monitoring"
      className={`rounded-xl border transition ${style.badge} ${
        isCompact ? "mb-3 px-3 py-2" : "mb-4 px-3.5 py-2.5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold">
            {status === "error" ? (
              <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
            ) : status === "paused_draft" || status === "paused_permission" || status === "paused_reconnect" ? (
              <PauseCircle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            ) : status === "paused_review" ? (
              <ShieldAlert className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
            ) : (
              <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true" />
            )}
            <span>{style.label}</span>
          </span>

          {linkedFileName && (
            <span className="inline-flex max-w-[200px] items-center gap-1 truncate rounded-md border border-black/10 bg-white/75 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-800">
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
          {status === "paused_review" && pendingCandidate && (
            <>
              <button
                type="button"
                onClick={onOpenPendingReview}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                <span>Review Changes</span>
              </button>
              <button
                type="button"
                onClick={onCancelPending}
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
                onClick={onReconnect}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>{pausedAfterActiveDownload ? "Link New Copy" : "Reconnect"}</span>
              </button>
              {pausedAfterActiveDownload && linkedFileName && (
                <button
                  type="button"
                  onClick={onResumePreviousFile}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-50 ${FOCUS_RING}`}
                >
                  <span>Follow {linkedFileName}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenManualImport}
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
              onClick={onReconnect}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
            >
              <FileUp className="h-3 w-3" aria-hidden="true" />
              <span>Link Save File</span>
            </button>
          )}

          {(status === "watching" || status === "error") && linkedFileName && (
            <button
              type="button"
              onClick={onCheckNow}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/10 bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white ${FOCUS_RING}`}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Check Now</span>
            </button>
          )}

          {status === "error" && (
            <button
              type="button"
              onClick={onOpenManualImport}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-800 transition hover:bg-red-50 ${FOCUS_RING}`}
            >
              <FileUp className="h-3 w-3" aria-hidden="true" />
              <span>Import Manually</span>
            </button>
          )}

          {linkedFileName && (
            <button
              type="button"
              onClick={onUnlink}
              title={`Unlink ${linkedFileName} from this run`}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/10 bg-white/80 px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 ${FOCUS_RING}`}
            >
              <Link2Off className="h-3 w-3" aria-hidden="true" />
              <span className="hidden sm:inline">Unlink</span>
            </button>
          )}

          {canUseNativePicker && (
            <label className="inline-flex items-center gap-1.5 pl-1 text-[11px] font-medium text-slate-700 select-none">
              <span>Auto-sync</span>
              <ToggleSwitch
                ariaLabel="Auto-sync"
                checked={enabled && !needsLink && status !== "error"}
                onChange={(next) => {
                  if (next && needsLink) onReconnect();
                  else if (next && status === "error") onCheckNow();
                  else onToggleEnabled(next);
                }}
              />
            </label>
          )}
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
