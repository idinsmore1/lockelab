import { useEffect, useRef, useState, type ReactElement } from "react";
import { RefreshCw, Sparkles, X } from "lucide-react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { useToastSwipeDismiss } from "../hooks/useToastSwipeDismiss";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export function PwaUpdateToast(): ReactElement | null {
  const [isUpdating, setIsUpdating] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const toastCardRef = useRef<HTMLDivElement | null>(null);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    // Only the tab that requested activation should reload.
    onNeedReload() {},
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      registrationRef.current = registration;
      if (registration.waiting && navigator.serviceWorker.controller) setNeedRefresh(true);
    },
    onRegisterError(error) {
      console.error("PWA service worker registration failed:", error);
    },
  });

  useEffect(() => {
    const checkForUpdate = () => {
      const reg = registrationRef.current;
      if (reg && navigator.onLine) void reg.update().catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      // A dismissed prompt leaves the new worker waiting; it only activates once
      // every LockeLab window is closed, which rarely happens for a backgrounded
      // mobile PWA, and reg.update() fires no new "waiting" event for it. Re-offer
      // it each time the app returns to the foreground.
      const reg = registrationRef.current;
      if (reg?.waiting && navigator.serviceWorker?.controller) setNeedRefresh(true);
      checkForUpdate();
    };
    // Safari can restore a page from its back/forward cache without remounting React.
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) onVisibility(); };
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    const intervalId = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onVisibility);
      window.clearInterval(intervalId);
    };
  }, [setNeedRefresh]);

  useToastSwipeDismiss({
    toastRef: toastCardRef,
    axis: "up",
    enabled: needRefresh && !isUpdating,
    onDismiss: () => setNeedRefresh(false),
  });

  if (!needRefresh) return null;

  const handleApplyUpdate = () => {
    if (isUpdating) return;
    setIsUpdating(true);
    // Workbox may have missed the waiting event before this tab was restored.
    const timeout = window.setTimeout(() => window.location.assign("/games/update/"), 15000);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      window.clearTimeout(timeout);
      window.location.reload();
    }, { once: true });
    void updateServiceWorker(true).catch(() => {
      window.clearTimeout(timeout);
      window.location.assign("/games/update/");
    });
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="ce-pwa-update-enter fixed top-[calc(0.75rem+env(safe-area-inset-top))] left-1/2 z-[70] w-[calc(100%-1.5rem)] max-w-lg -translate-x-1/2"
    >
      <div
        ref={toastCardRef}
        className="touch-pan-x overflow-hidden rounded-2xl border-2 border-[var(--ce-accent)] bg-[var(--ce-header-bg)] text-[var(--ce-header-text)]"
      >
        <div className="h-1 w-full bg-[var(--ce-accent)]" aria-hidden="true" />
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ce-accent)] text-white shadow-md">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            <span className="absolute -top-1 -right-1 flex h-3 w-3" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full border-2 border-[var(--ce-header-bg)] bg-emerald-400" />
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold tracking-tight text-[var(--ce-header-text)]">LockeLab Update Ready</p>
              <span className="rounded-full bg-[var(--ce-accent)] px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">New</span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ce-header-muted)]">Reload now to apply the latest features and fixes.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button
            type="button"
            disabled={isUpdating}
            onClick={handleApplyUpdate}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-4 py-2 text-xs font-bold text-white shadow-md transition hover:bg-[var(--ce-accent-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-wait disabled:opacity-80"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isUpdating ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{isUpdating ? "Updating..." : "Update Now"}</span>
          </button>
          <button
            type="button"
            disabled={isUpdating}
            onClick={() => setNeedRefresh(false)}
            aria-label="Dismiss update notification"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ce-header-chip-border)] bg-[var(--ce-header-chip)] text-[var(--ce-header-muted)] transition hover:bg-[var(--ce-header-chip-hover)] hover:text-[var(--ce-header-text)] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
