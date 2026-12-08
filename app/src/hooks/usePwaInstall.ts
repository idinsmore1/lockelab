import { useCallback, useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

/**
 * Detect whether the app is currently running in installed standalone / PWA mode.
 */
export function detectStandaloneMode(
  win: Pick<Window, "matchMedia"> | undefined = typeof window !== "undefined" ? window : undefined,
  nav: StandaloneNavigator | undefined = typeof navigator !== "undefined"
    ? (navigator as StandaloneNavigator)
    : undefined,
): boolean {
  if (nav?.standalone === true) {
    return true;
  }
  if (win?.matchMedia) {
    return (
      win.matchMedia("(display-mode: standalone)").matches ||
      win.matchMedia("(display-mode: window-controls-overlay)").matches
    );
  }
  return false;
}

/**
 * Detect iOS / iPadOS Safari where `beforeinstallprompt` is unsupported and
 * users install via Share → Add to Home Screen.
 */
export function detectIosSafari(
  userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
  maxTouchPoints: number = typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
): boolean {
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIosDevice) {
    return false;
  }
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
  return /Safari/i.test(userAgent) && !isOtherIosBrowser;
}

// Module-level capture so we never miss an early `beforeinstallprompt` event
// fired before the Settings drawer is opened.
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();
let globalListenersAttached = false;

function notifyPromptListeners(): void {
  for (const listener of promptListeners) {
    listener();
  }
}

function ensureGlobalInstallListeners(): void {
  if (globalListenersAttached || typeof window === "undefined") {
    return;
  }
  globalListenersAttached = true;

  window.addEventListener("beforeinstallprompt", (event: Event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyPromptListeners();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    notifyPromptListeners();
  });
}

if (typeof window !== "undefined") {
  ensureGlobalInstallListeners();
}

export interface UsePwaInstallResult {
  /** True when the browser has provided an install prompt ready to trigger. */
  canInstall: boolean;
  /** True when running in standalone / installed PWA mode. */
  isInstalled: boolean;
  /** True on iOS/iPadOS Safari when not yet installed. */
  isIosSafari: boolean;
  /** True while the native install dialog is open. */
  isInstalling: boolean;
  /** Trigger the browser's native install prompt. */
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
}

/**
 * Tracks PWA installation state and exposes a trigger for Chromium's native install prompt.
 */
export function usePwaInstall(): UsePwaInstallResult {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(
    deferredInstallPrompt,
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandaloneMode());
  const [isInstalling, setIsInstalling] = useState(false);

  useEffect(() => {
    ensureGlobalInstallListeners();

    const syncPrompt = (): void => {
      setPromptEvent(deferredInstallPrompt);
      if (detectStandaloneMode()) {
        setIsInstalled(true);
      }
    };

    promptListeners.add(syncPrompt);
    syncPrompt();

    const handleAppInstalled = (): void => {
      setIsInstalled(true);
      setPromptEvent(null);
    };

    const mediaQuery = window.matchMedia?.("(display-mode: standalone)");
    const handleDisplayModeChange = (event: MediaQueryListEvent): void => {
      if (event.matches) {
        setIsInstalled(true);
      }
    };

    window.addEventListener("appinstalled", handleAppInstalled);
    mediaQuery?.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      promptListeners.delete(syncPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      mediaQuery?.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<
    "accepted" | "dismissed" | "unavailable"
  > => {
    const activePrompt = promptEvent ?? deferredInstallPrompt;
    if (!activePrompt) {
      return "unavailable";
    }
    setIsInstalling(true);
    try {
      await activePrompt.prompt();
      const choice = await activePrompt.userChoice;
      deferredInstallPrompt = null;
      setPromptEvent(null);
      if (choice.outcome === "accepted") {
        setIsInstalled(true);
      }
      return choice.outcome;
    } finally {
      setIsInstalling(false);
    }
  }, [promptEvent]);

  const isIosSafari = !isInstalled && detectIosSafari();

  return {
    canInstall: !isInstalled && promptEvent !== null,
    isInstalled,
    isIosSafari,
    isInstalling,
    promptInstall,
  };
}
