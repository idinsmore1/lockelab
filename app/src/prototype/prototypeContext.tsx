/**
 * THROWAWAY PROTOTYPE — Wayfinder #50 (App Shell, Tab Bar, Omnisearch, Mobile Dock, Tab Sheet & Settings Drawer)
 * Question: How should the core app chrome look and behave in `Lab` across full desktop (>=1280px),
 * narrow desktop (~1024px), and mobile (~390px) across all 12 themes and 6 mode-aware accents?
 *
 * Four variants switchable via `?variant=`:
 *   - orig: Original (Baseline) — untouched production chrome
 *   - A:    Archival Binder — classic 3-zone tonal header, physical index folder tabs, 2-part spotlight, 3-piece dock
 *   - B:    Integrated Ledger — Run+Badges/Cap ledger left, wide search, right mode toggle, top-accent bookmark tabs, single-card command palette, unified capsule dock, compact sheet list
 *   - C:    Instrument Rail — left-anchored search (never collapses at 1024px), centered mode pivot, fused telemetry badge, recessed pill-well tabs, scope-bar spotlight, 2-part swipe bar + search FAB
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
    tagline: "Untouched production LockeLab chrome for direct A/B comparison.",
    chromeSummary: "Dark light-mode header · standard folder tabs · 2-part spotlight · 3-piece dock",
  },
  {
    id: "A",
    shortName: "A · Binder",
    label: "A · Archival Binder",
    tagline: "Refined Variant B: unified tonal 3-zone header, physical index folder tabs, 2-part floating spotlight, 3-piece notebook dock.",
    chromeSummary: "3-zone tonal header · rising index folder tabs · 2-part spotlight · 3-piece floating dock · bookmark-spine deck cards",
  },
  {
    id: "B",
    shortName: "B · Ledger",
    label: "B · Integrated Ledger",
    tagline: "Run + Badges/Cap ledger on left, wider search, right mode toggle, top-accent bookmark tabs, single-sheet command palette, unified capsule dock.",
    chromeSummary: "Run+telemetry left · right mode toggle · hairline bookmark tabs · unified command palette · single-capsule dock · scannable research list",
  },
  {
    id: "C",
    shortName: "C · Instrument",
    label: "C · Instrument Rail",
    tagline: "Left-anchored search (stays wide at 1024px), centered mode pivot, fused telemetry pill, recessed card-well tabs, scope-bar spotlight, 2-part bar + FAB.",
    chromeSummary: "Left search + centered mode · recessed well tabs · scope-bar spotlight · 2-part swipe bar + search FAB · horizontal core strip",
  },
];

export const SHELL_VARIANT_ORDER: readonly ShellVariantId[] = ["orig", "A", "B", "C"];

const VALID_VARIANTS = new Set<string>(SHELL_VARIANT_ORDER);
const VALID_SURFACES = new Set<string>(["none", "search", "settings", "deck"]);
const VALID_VIEWPORTS = new Set<string>(["current", "all3", "desktop", "narrow", "mobile"]);

function readInitialParams(): {
  variant: ShellVariantId;
  surface: PrototypeSurface;
  viewport: PrototypeViewportMode;
  isEmbedded: boolean;
} {
  if (typeof window === "undefined") {
    return { variant: "A", surface: "none", viewport: "current", isEmbedded: false };
  }
  const params = new URLSearchParams(window.location.search);
  const rawVariant = params.get("variant") ?? "A";
  const rawSurface = params.get("surface") ?? "none";
  const rawVp = params.get("vp") ?? "current";
  const isEmbedded = params.get("proto_embed") === "1";

  return {
    variant: VALID_VARIANTS.has(rawVariant) ? (rawVariant as ShellVariantId) : "A",
    surface: VALID_SURFACES.has(rawSurface) ? (rawSurface as PrototypeSurface) : "none",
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
}

export interface PrototypeContextValue {
  variant: ShellVariantId;
  variantMeta: ShellVariantMeta;
  isLab: boolean;
  surface: PrototypeSurface;
  viewport: PrototypeViewportMode;
  isEmbedded: boolean;
  setVariant: (v: ShellVariantId) => void;
  cycleVariant: (dir: -1 | 1) => void;
  setSurface: (s: PrototypeSurface) => void;
  setViewport: (vp: PrototypeViewportMode) => void;
}

const PrototypeContext = createContext<PrototypeContextValue | null>(null);

function syncUrlParams(variant: ShellVariantId, surface: PrototypeSurface, viewport: PrototypeViewportMode, isEmbedded: boolean): void {
  if (typeof window === "undefined" || isEmbedded) return;
  const url = new URL(window.location.href);
  url.searchParams.set("variant", variant);
  if (surface === "none") url.searchParams.delete("surface");
  else url.searchParams.set("surface", surface);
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
  const [viewport, setViewportState] = useState<PrototypeViewportMode>(initial.viewport);
  const isEmbedded = initial.isEmbedded;

  const setVariant = useCallback(
    (next: ShellVariantId) => {
      setVariantState(next);
      syncUrlParams(next, surface, viewport, isEmbedded);
    },
    [surface, viewport, isEmbedded],
  );

  const cycleVariant = useCallback(
    (dir: -1 | 1) => {
      setVariantState((prev) => {
        const idx = SHELL_VARIANT_ORDER.indexOf(prev);
        const next = SHELL_VARIANT_ORDER[(idx + dir + SHELL_VARIANT_ORDER.length) % SHELL_VARIANT_ORDER.length];
        syncUrlParams(next, surface, viewport, isEmbedded);
        return next;
      });
    },
    [surface, viewport, isEmbedded],
  );

  const setSurface = useCallback(
    (next: PrototypeSurface) => {
      setSurfaceState(next);
      syncUrlParams(variant, next, viewport, isEmbedded);
    },
    [variant, viewport, isEmbedded],
  );

  const setViewport = useCallback(
    (next: PrototypeViewportMode) => {
      if (isEmbedded) return;
      setViewportState(next);
      syncUrlParams(variant, surface, next, isEmbedded);
    },
    [variant, surface, isEmbedded],
  );

  // Reflect data-ui-style and data-shell-variant on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (variant === "orig") {
      root.setAttribute("data-ui-style", "original");
      root.removeAttribute("data-shell-variant");
    } else {
      root.setAttribute("data-ui-style", "lab");
      root.setAttribute("data-shell-variant", variant);
    }
    return () => {
      root.removeAttribute("data-ui-style");
      root.removeAttribute("data-shell-variant");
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
      variantMeta,
      isLab: variant !== "orig",
      surface,
      viewport,
      isEmbedded,
      setVariant,
      cycleVariant,
      setSurface,
      setViewport,
    }),
    [variant, variantMeta, surface, viewport, isEmbedded, setVariant, cycleVariant, setSurface, setViewport],
  );

  return <PrototypeContext.Provider value={value}>{children}</PrototypeContext.Provider>;
}

export function usePrototype(): PrototypeContextValue {
  const ctx = useContext(PrototypeContext);
  if (!ctx) {
    return {
      variant: "orig",
      variantMeta: SHELL_VARIANTS[0],
      isLab: false,
      surface: "none",
      viewport: "current",
      isEmbedded: false,
      setVariant: () => {},
      cycleVariant: () => {},
      setSurface: () => {},
      setViewport: () => {},
    };
  }
  return ctx;
}
