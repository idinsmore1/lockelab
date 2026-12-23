type NetworkHints = { saveData?: boolean; effectiveType?: string; downlink?: number };

function canPreload() {
  const { connection } = navigator as Navigator & { connection?: NetworkHints };
  return navigator.onLine !== false && !connection?.saveData &&
    !["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "") &&
    (connection?.downlink === undefined || connection.downlink > 1.5);
}

// Import code only. React still mounts each view and builds its data on demand.
export function preloadWorkspaces(loaders: readonly (() => Promise<unknown>)[]) {
  let next = 0;
  let stopped = false;
  let timer: number | undefined;
  let idle: number | undefined;

  function schedule() {
    if (stopped || next >= loaders.length || !canPreload()) return;
    if (document.hidden) {
      document.addEventListener("visibilitychange", schedule, { once: true });
      return;
    }
    // Leave the first paint and game initialization alone. Browsers without
    // idle callbacks get a longer delay between the two imports.
    timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(loadNext, { timeout: 1500 });
      } else {
        loadNext();
      }
    }, typeof window.requestIdleCallback === "function" ? 400 : 1200);
  }

  function loadNext() {
    if (stopped || !canPreload()) return;
    if (document.hidden) return schedule();
    // Keep one speculative import in flight. A failure must not invoke the
    // app's error boundary or prevent the other view from warming up.
    void loaders[next++]().then(schedule, schedule);
  }

  schedule();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", schedule);
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
