import { Component, useState, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { AlertTriangle, Download, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { buildRawStorageSnapshot, describeError, listAppStorageKeys, rawStorageSnapshotFilename } from "./errorRecovery";

export interface ErrorFallbackProps {
  error: unknown;
  reset: () => void;
}

interface ErrorBoundaryProps {
  /** When this value changes while the fallback is showing, the boundary resets and re-renders children. */
  resetKey?: unknown;
  /** Optional label used in the console message to say which boundary caught the error. */
  name?: string;
  fallback: (props: ErrorFallbackProps) => ReactNode;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

/**
 * Catches exceptions thrown while rendering its children (including lazy
 * chunk load failures) and renders `fallback` instead of unmounting the
 * whole React tree to a blank page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[LockeLab] ${this.props.name ?? "view"} crashed`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && !Object.is(prevProps.resetKey, this.props.resetKey)) this.reset();
  }

  reset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) return this.props.fallback({ error: this.state.error, reset: this.reset });
    return this.props.children;
  }
}

const BTN_BASE =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60";
const BTN_PRIMARY = `${BTN_BASE} bg-[var(--ce-accent)] text-white hover:bg-[var(--ce-accent-hover)]`;
const BTN_SECONDARY = `${BTN_BASE} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const BTN_DANGER = `${BTN_BASE} bg-red-600 text-white hover:bg-red-700`;
const BTN_DANGER_OUTLINE = `${BTN_BASE} border border-red-300 bg-white text-red-700 hover:bg-red-50`;

function reloadPage(): void {
  window.location.reload();
}

function ErrorDetails({ detail }: { detail: string }): ReactElement {
  return (
    <details className="mt-3 text-xs text-slate-500">
      <summary className="cursor-pointer select-none font-medium text-slate-600">Technical details</summary>
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-100 p-2 font-mono text-[11px] text-slate-700">{detail}</pre>
    </details>
  );
}

export interface ViewErrorFallbackProps extends ErrorFallbackProps {
  /** What crashed, e.g. "This tab" or "The damage calculator". */
  scopeLabel: string;
  /** Present only when the crashed view can be closed (a closeable tab or a popup). */
  onCloseTab?: () => void;
  /** Label for the close button; defaults to "Close this tab". */
  closeLabel?: string;
}

/** Inline fallback for a single tab/workspace view; the surrounding chrome stays usable. */
export function ViewErrorFallback({ error, reset, scopeLabel, onCloseTab, closeLabel = "Close this tab" }: ViewErrorFallbackProps): ReactElement {
  const { summary, detail, isChunkLoadError } = describeError(error);
  return (
    <div role="alert" className="mx-auto max-w-xl rounded-xl border border-red-200 bg-white p-5 shadow-xs sm:p-6">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-red-700">{scopeLabel} could not be displayed</h2>
          <p className="mt-1 text-sm text-slate-600">{summary}</p>
          {!isChunkLoadError && (
            <p className="mt-1 text-sm text-slate-600">
              The rest of the app still works. If this keeps happening, close it or reload the app.
            </p>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={reset} className={BTN_PRIMARY}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
        {onCloseTab && (
          <button type="button" onClick={onCloseTab} className={BTN_SECONDARY}>
            <X className="h-4 w-4" aria-hidden="true" />
            {closeLabel}
          </button>
        )}
        <button type="button" onClick={reloadPage} className={BTN_SECONDARY}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Reload
        </button>
      </div>
      <ErrorDetails detail={detail} />
    </div>
  );
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function downloadSavedData(): string | null {
  const storage = getLocalStorage();
  if (!storage) return "Saved data could not be read in this browser.";
  try {
    const now = new Date();
    const json = JSON.stringify(buildRawStorageSnapshot(storage, now), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: rawStorageSnapshotFilename(now) });
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return null;
  } catch (err) {
    return `Download failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function resetAppData(): string | null {
  const storage = getLocalStorage();
  if (!storage) return "Saved data could not be accessed in this browser.";
  try {
    for (const key of listAppStorageKeys(storage)) storage.removeItem(key);
  } catch (err) {
    return `Reset failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  // Drop the tab hash and any ?mode= launch param so the app starts clean.
  window.location.replace(window.location.pathname);
  return null;
}

/** Full-page fallback used when the app shell itself crashes (rendered outside all providers). */
export function RootErrorFallback({ error, reset }: ErrorFallbackProps): ReactElement {
  const { summary, detail } = describeError(error);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [hasDownloaded, setHasDownloaded] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleDownload = (): void => {
    const err = downloadSavedData();
    setMessage(err);
    if (!err) setHasDownloaded(true);
  };

  return (
    <div className="flex min-h-screen min-h-[100dvh] items-center justify-center bg-slate-100 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] text-slate-900 sm:p-6">
      <div role="alert" className="w-full max-w-lg rounded-xl border border-red-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-red-700">LockeLab ran into a problem</h1>
            <p className="mt-1 text-sm text-slate-600">{summary}</p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={reset} className={BTN_PRIMARY}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Try again
          </button>
          <button type="button" onClick={reloadPage} className={BTN_SECONDARY}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Reload
          </button>
        </div>

        <ErrorDetails detail={detail} />

        <div className="mt-5 border-t border-slate-200 pt-4">
          <h2 className="text-sm font-semibold text-slate-900">If reloading does not help</h2>
          <p className="mt-1 text-sm text-slate-600">
            Your runs are stored only in this browser. Download a backup of your saved data first; you can keep it or attach it to a bug report.
          </p>
          <button type="button" onClick={handleDownload} className={`${BTN_SECONDARY} mt-3`}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download saved data
          </button>
          {hasDownloaded && <p className="mt-2 text-xs text-emerald-700">Backup downloaded.</p>}

          <div className="mt-4 rounded-lg border border-red-200 bg-red-50/60 p-3">
            {!confirmingReset ? (
              <>
                <p className="text-xs text-red-800">
                  Last resort: deleting all saved data lets the app start fresh, but every run, tab and setting in this browser will be lost.
                </p>
                <button type="button" onClick={() => setConfirmingReset(true)} className={`${BTN_DANGER_OUTLINE} mt-2`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Reset app data…
                </button>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-red-800">Delete all LockeLab data in this browser?</p>
                <p className="mt-1 text-xs text-red-800">
                  This permanently removes every saved run, open tab and setting. It cannot be undone.
                  {!hasDownloaded && " You have not downloaded a backup yet."}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setConfirmingReset(false)} className={BTN_SECONDARY} autoFocus>
                    Cancel
                  </button>
                  <button type="button" onClick={() => setMessage(resetAppData())} className={BTN_DANGER}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Yes, delete all saved data
                  </button>
                </div>
              </>
            )}
          </div>
          {message && <p role="status" className="mt-2 text-xs text-red-700">{message}</p>}
        </div>
      </div>
    </div>
  );
}
