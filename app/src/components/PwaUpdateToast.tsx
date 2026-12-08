import type { ReactElement } from "react";
import { RefreshCw, X } from "lucide-react";
import { useRegisterSW } from "virtual:pwa-register/react";

/**
 * Registers the static Workbox Service Worker and displays a non-intrusive
 * reload toast whenever a newly deployed version of LockeLab is ready.
 */
export function PwaUpdateToast(): ReactElement | null {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error) {
      console.error("PWA service worker registration failed:", error);
    },
  });

  if (!needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-[56] flex items-center justify-between gap-3 rounded-xl border border-[var(--ce-header-border)] bg-[var(--ce-header-bg)] px-3.5 py-2.5 text-sm text-[var(--ce-header-text)] shadow-xl md:right-4 md:bottom-4 md:left-auto md:max-w-sm"
    >
      <span className="min-w-0 truncate text-xs font-medium">
        A new version of LockeLab is ready
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void updateServiceWorker(true)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--ce-accent)] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ce-accent)]"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span>Update</span>
        </button>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          aria-label="Dismiss update notification"
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ce-header-muted)] transition hover:bg-[var(--ce-header-chip)] hover:text-[var(--ce-header-text)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
