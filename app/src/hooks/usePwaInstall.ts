import { useCallback, useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

export function detectStandaloneMode(
  win: Pick<Window, "matchMedia"> | undefined = typeof window !== "undefined" ? window : undefined,
  nav: StandaloneNavigator | undefined = typeof navigator !== "undefined"
    ? (navigator as StandaloneNavigator)
    : undefined,
): boolean {
  return (
    nav?.standalone === true ||
    Boolean(
      win?.matchMedia &&
        (win.matchMedia("(display-mode: standalone)").matches ||
          win.matchMedia("(display-mode: window-controls-overlay)").matches),
    )
  );
}

export function detectIosSafari(
  userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
  maxTouchPoints: number = typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
): boolean {
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  return isIosDevice && /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();
let globalListenersAttached = false;

function notifyPromptListeners(): void {
  for (const listener of promptListeners) listener();
}

function ensureGlobalInstallListeners(): void {
  if (globalListenersAttached || typeof window === "undefined") return;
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

if (typeof window !== "undefined") ensureGlobalInstallListeners();

export interface UsePwaInstallResult {
  canInstall: boolean;
  isInstalled: boolean;
  isIosSafari: boolean;
  isInstalling: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
}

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
      if (detectStandaloneMode()) setIsInstalled(true);
    };
    promptListeners.add(syncPrompt);
    syncPrompt();

    const onInstalled = (): void => {
      setIsInstalled(true);
      setPromptEvent(null);
    };
    const mq = window.matchMedia?.("(display-mode: standalone)");
    const onDisplayChange = (e: MediaQueryListEvent): void => {
      if (e.matches) setIsInstalled(true);
    };
    window.addEventListener("appinstalled", onInstalled);
    mq?.addEventListener?.("change", onDisplayChange);
    return () => {
      promptListeners.delete(syncPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      mq?.removeEventListener?.("change", onDisplayChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    const activePrompt = promptEvent ?? deferredInstallPrompt;
    if (!activePrompt) return "unavailable";
    setIsInstalling(true);
    try {
      await activePrompt.prompt();
      const choice = await activePrompt.userChoice;
      deferredInstallPrompt = null;
      setPromptEvent(null);
      if (choice.outcome === "accepted") setIsInstalled(true);
      return choice.outcome;
    } finally {
      setIsInstalling(false);
    }
  }, [promptEvent]);

  return {
    canInstall: !isInstalled && promptEvent !== null,
    isInstalled,
    isIosSafari: !isInstalled && detectIosSafari(),
    isInstalling,
    promptInstall,
  };
}
