/**
 * THROWAWAY PROTOTYPE — Wayfinder #51 (Run Tracker, Bosses, and Roster Views)
 * Question: How should the core run-tracking views—Run Tracker (RunView, RunWorkspaceHeader,
 * Up Next boss strip, encounters ledger/list), Bosses (BossesView), and Roster (RosterView +
 * RosterInspectorCard)—look and behave in `Lab` (building on locked-in Variant B · Integrated
 * Ledger shell from #50, Plus Jakarta Sans + 4-plane surface hierarchy from #47, and 12 themes +
 * 6 accents from #48) across full desktop (>=1280px), narrow desktop (~1024px), and mobile (~390px),
 * in both Comfortable and Compact density?
 *
 * Four variants switchable via `?variant=`:
 *   - orig: Original (Baseline) — untouched production chrome + views
 *   - A:    Ledger & Split Desk — editorial header + bookmark Up Next chip, single-sheet ledger,
 *           left-rail + prep sheet bosses (toolbar folded into rail), docked 2-col Roster + Inspector
 *   - B:    Field Journal — unified progress ribbon header, grouped two-line journal rows,
 *           horizontal top gauntlet timeline + full-width Boss War Room, wide full-kit Party Bench + floating inspector drawer
 *   - C:    Tactical Cockpit — ultra-compact 40px instrument header, Run Tracker with pinned Party + Cap
 *           side cockpit, dense text-first Boss list + Party-vs-Cap matchup bar, 3-col PC Box Board
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import type { AccentId, ThemeId, UiDensity } from "../state/settingsStore";

export type ShellVariantId = "orig" | "A" | "B" | "C";
export type PrototypeSurface = "none" | "search" | "settings" | "deck";
export type PrototypeTabView = "run" | "bosses" | "roster";
export type PrototypeViewportMode = "current" | "all3" | "desktop" | "narrow" | "mobile";

export interface ShellVariantMeta {
  id: ShellVariantId;
  shortName: string;
  label: string;
  tagline: string;
  chromeSummary: string;
}

export const SHELL_VARIANTS: readonly ShellVariantMeta[] = [
  {
    id: "orig",
    shortName: "Original",
    label: "Original (Baseline)",
    tagline: "Untouched production LockeLab chrome and views for direct A/B comparison.",
    chromeSummary: "Original chrome · flat table · split bosses with top toolbar · modal roster inspector",
  },
  {
    id: "A",
    shortName: "A · Split Desk",
    label: "A · Ledger & Split Desk",
    tagline: "Clean editorial header + bookmark Up Next chip, elevated ledger sheet, rail-integrated Bosses toolbar, and always-docked Roster Inspector.",
    chromeSummary: "Editorial header · single-sheet encounters ledger · folded-toolbar boss rail · docked 2-col Roster + Inspector",
  },
  {
    id: "B",
    shortName: "B · Journal",
    label: "B · Field Journal",
    tagline: "Unified progress ribbon header, chapter-grouped rich journal encounters, horizontal top boss gauntlet + full-width War Room, and full-kit Party Bench.",
    chromeSummary: "Progress ribbon · grouped 2-line journal rows · horizontal boss timeline + full-width War Room · full-kit Party Bench + slide-over drawer",
  },
  {
    id: "C",
    shortName: "C · Cockpit",
    label: "C · Tactical Cockpit",
    tagline: "Ultra-compact 40px instrument header, Run Tracker with pinned Party + Cap side rail, dense Boss list + Party-vs-Cap bar, and 3-column PC Box Board.",
    chromeSummary: "40px instrument bar · Encounters + pinned Party/Cap rail · dense Boss list + Party-vs-Cap strip · 3-col PC Box Board",
  },
];

export const SHELL_VARIANT_ORDER: readonly ShellVariantId[] = ["orig", "A", "B", "C"];

const VALID_VARIANTS = new Set<string>(SHELL_VARIANT_ORDER);
const VALID_SURFACES = new Set<string>(["none", "search", "settings", "deck"]);
const VALID_TABS = new Set<string>(["run", "bosses", "roster"]);
const VALID_VIEWPORTS = new Set<string>(["current", "all3", "desktop", "narrow", "mobile"]);

function readInitialParams(): {
  variant: ShellVariantId;
  surface: PrototypeSurface;
  protoTab: PrototypeTabView;
  viewport: PrototypeViewportMode;
  isEmbedded: boolean;
} {
  if (typeof window === "undefined") {
    return { variant: "A", surface: "none", protoTab: "run", viewport: "current", isEmbedded: false };
  }
  const params = new URLSearchParams(window.location.search);
  const rawVariant = params.get("variant") ?? "A";
  const rawSurface = params.get("surface") ?? "none";
  const rawTab = params.get("tab") ?? "run";
  const rawVp = params.get("vp") ?? "current";
  const isEmbedded = params.get("proto_embed") === "1";

  return {
    variant: VALID_VARIANTS.has(rawVariant) ? (rawVariant as ShellVariantId) : "A",
    surface: VALID_SURFACES.has(rawSurface) ? (rawSurface as PrototypeSurface) : "none",
    protoTab: VALID_TABS.has(rawTab) ? (rawTab as PrototypeTabView) : "run",
    viewport: isEmbedded
      ? "current"
      : VALID_VIEWPORTS.has(rawVp)
        ? (rawVp as PrototypeViewportMode)
        : "current",
    isEmbedded,
  };
}

export interface ExternalSyncMessage {
  type: "lockelab-proto-sync";
  variant?: ShellVariantId;
  theme?: ThemeId;
  accent?: AccentId;
  density?: UiDensity;
  surface?: PrototypeSurface;
  protoTab?: PrototypeTabView;
}

export interface PrototypeContextValue {
  /** Active #51 view variant (orig | A | B | C). */
  variant: ShellVariantId;
  /** Locked-in #50 shell chrome variant: always "B" (Integrated Ledger) for Lab, "orig" for Original. */
  shellVariant: ShellVariantId;
  variantMeta: ShellVariantMeta;
  isLab: boolean;
  surface: PrototypeSurface;
  protoTab: PrototypeTabView;
  viewport: PrototypeViewportMode;
  isEmbedded: boolean;
  setVariant: (v: ShellVariantId) => void;
  cycleVariant: (dir: -1 | 1) => void;
  setSurface: (s: PrototypeSurface) => void;
  setProtoTab: (t: PrototypeTabView) => void;
  setViewport: (vp: PrototypeViewportMode) => void;
}

const PrototypeContext = createContext<PrototypeContextValue | null>(null);

function syncUrlParams(
  variant: ShellVariantId,
  surface: PrototypeSurface,
  protoTab: PrototypeTabView,
  viewport: PrototypeViewportMode,
  isEmbedded: boolean,
): void {
  if (typeof window === "undefined" || isEmbedded) return;
  const url = new URL(window.location.href);
  url.searchParams.set("variant", variant);
  if (surface === "none") url.searchParams.delete("surface");
  else url.searchParams.set("surface", surface);
  if (protoTab === "run") url.searchParams.delete("tab");
  else url.searchParams.set("tab", protoTab);
  if (viewport === "current") url.searchParams.delete("vp");
  else url.searchParams.set("vp", viewport);
  window.history.replaceState(window.history.state, "", url.toString());
}

export function PrototypeProvider({
  children,
  onExternalSettingsSync,
}: {
  children: ReactNode;
  onExternalSettingsSync?: (msg: { theme?: ThemeId; accent?: AccentId; density?: UiDensity }) => void;
}): ReactElement {
  const initial = useMemo(() => readInitialParams(), []);
  const [variant, setVariantState] = useState<ShellVariantId>(initial.variant);
  const [surface, setSurfaceState] = useState<PrototypeSurface>(initial.surface);
  const [protoTab, setProtoTabState] = useState<PrototypeTabView>(initial.protoTab);
  const [viewport, setViewportState] = useState<PrototypeViewportMode>(initial.viewport);
  const isEmbedded = initial.isEmbedded;

  const setVariant = useCallback(
    (next: ShellVariantId) => {
      setVariantState(next);
      syncUrlParams(next, surface, protoTab, viewport, isEmbedded);
    },
    [surface, protoTab, viewport, isEmbedded],
  );

  const cycleVariant = useCallback(
    (dir: -1 | 1) => {
      setVariantState((prev) => {
        const idx = SHELL_VARIANT_ORDER.indexOf(prev);
        const next = SHELL_VARIANT_ORDER[(idx + dir + SHELL_VARIANT_ORDER.length) % SHELL_VARIANT_ORDER.length];
        syncUrlParams(next, surface, protoTab, viewport, isEmbedded);
        return next;
      });
    },
    [surface, protoTab, viewport, isEmbedded],
  );

  const setSurface = useCallback(
    (next: PrototypeSurface) => {
      setSurfaceState(next);
      syncUrlParams(variant, next, protoTab, viewport, isEmbedded);
    },
    [variant, protoTab, viewport, isEmbedded],
  );

  const setProtoTab = useCallback(
    (next: PrototypeTabView) => {
      setProtoTabState(next);
      syncUrlParams(variant, surface, next, viewport, isEmbedded);
    },
    [variant, surface, viewport, isEmbedded],
  );

  const setViewport = useCallback(
    (next: PrototypeViewportMode) => {
      if (isEmbedded) return;
      setViewportState(next);
      syncUrlParams(variant, surface, protoTab, next, isEmbedded);
    },
    [variant, surface, protoTab, isEmbedded],
  );

  // Reflect data-ui-style, locked-in #50 data-shell-variant="B", and #51 data-view-variant on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (variant === "orig") {
      root.setAttribute("data-ui-style", "original");
      root.removeAttribute("data-shell-variant");
      root.removeAttribute("data-view-variant");
    } else {
      root.setAttribute("data-ui-style", "lab");
      root.setAttribute("data-shell-variant", "B");
      root.setAttribute("data-view-variant", variant);
    }
    return () => {
      root.removeAttribute("data-ui-style");
      root.removeAttribute("data-shell-variant");
      root.removeAttribute("data-view-variant");
    };
  }, [variant]);

  // Listen for postMessage sync when embedded in multi-viewport preview iframes
  useEffect(() => {
    if (!isEmbedded) return;
    const onMessage = (e: MessageEvent<unknown>): void => {
      if (e.origin !== window.location.origin) return;
      if (!e.data || typeof e.data !== "object") return;
      const msg = e.data as Partial<ExternalSyncMessage>;
      if (msg.type !== "lockelab-proto-sync") return;
      if (msg.variant && VALID_VARIANTS.has(msg.variant)) {
        setVariantState(msg.variant);
      }
      if (msg.surface && VALID_SURFACES.has(msg.surface)) {
        setSurfaceState(msg.surface);
      }
      if (msg.protoTab && VALID_TABS.has(msg.protoTab)) {
        setProtoTabState(msg.protoTab);
      }
      if (msg.theme || msg.accent || msg.density) {
        onExternalSettingsSync?.({
          theme: msg.theme,
          accent: msg.accent,
          density: msg.density,
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isEmbedded, onExternalSettingsSync]);

  // Keyboard ← / → cycles variants (unless typing in an input or modal is open)
  useEffect(() => {
    if (isEmbedded) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (surface === "search") return;
      e.preventDefault();
      cycleVariant(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleVariant, isEmbedded, surface]);

  const variantMeta = useMemo(
    () => SHELL_VARIANTS.find((v) => v.id === variant) ?? SHELL_VARIANTS[1],
    [variant],
  );

  const value = useMemo<PrototypeContextValue>(
    () => ({
      variant,
      shellVariant: variant === "orig" ? "orig" : "B",
      variantMeta,
      isLab: variant !== "orig",
      surface,
      protoTab,
      viewport,
      isEmbedded,
      setVariant,
      cycleVariant,
      setSurface,
      setProtoTab,
      setViewport,
    }),
    [variant, variantMeta, surface, protoTab, viewport, isEmbedded, setVariant, cycleVariant, setSurface, setProtoTab, setViewport],
  );

  return <PrototypeContext.Provider value={value}>{children}</PrototypeContext.Provider>;
}

export function usePrototype(): PrototypeContextValue {
  const ctx = useContext(PrototypeContext);
  if (!ctx) {
    return {
      variant: "orig",
      shellVariant: "orig",
      variantMeta: SHELL_VARIANTS[0],
      isLab: false,
      surface: "none",
      protoTab: "run",
      viewport: "current",
      isEmbedded: false,
      setVariant: () => {},
      cycleVariant: () => {},
      setSurface: () => {},
      setProtoTab: () => {},
      setViewport: () => {},
    };
  }
  return ctx;
}
