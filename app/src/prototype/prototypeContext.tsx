/**
 * THROWAWAY PROTOTYPE — Aesthetic direction variant state for Wayfinder ticket #46.
 * Plan: Four UI Style variants (Original, A Precision Instrument, B Tactile Field Notebook,
 * AB Precision Notebook) switchable via ?variant= on LockeLab's live workspace.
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
import type { ThemeId, UiDensity } from "../state/settingsStore";

export type PrototypeVariantId = "original" | "A" | "B" | "AB";
export type PrototypeViewportMode = "native" | "desktop" | "narrow" | "mobile" | "all3";
export type PrototypeFontId = "jakarta" | "geist" | "inter" | "plex" | "dmsans";

export interface PrototypeFontMeta {
  id: PrototypeFontId;
  shortLabel: string;
  name: string;
  monoName: string;
  vibe: string;
  budget: string;
}

export const PROTOTYPE_FONTS: readonly PrototypeFontMeta[] = [
  {
    id: "jakarta",
    shortLabel: "Plus Jakarta Sans",
    name: "Plus Jakarta Sans",
    monoName: "JetBrains Mono",
    vibe: "Warm geometric · friendly headings & clean UI",
    budget: "~75–95 KB Latin WOFF2",
  },
  {
    id: "geist",
    shortLabel: "Geist",
    name: "Geist (Superfamily)",
    monoName: "Geist Mono",
    vibe: "Crisp modern sans + matched mono · lightest bundle",
    budget: "~55–75 KB Latin WOFF2",
  },
  {
    id: "inter",
    shortLabel: "Inter",
    name: "Inter",
    monoName: "JetBrains Mono",
    vibe: "Swiss precision · best 11–13px optical legibility",
    budget: "~82–126 KB Latin WOFF2",
  },
  {
    id: "plex",
    shortLabel: "IBM Plex Sans",
    name: "IBM Plex (Superfamily)",
    monoName: "IBM Plex Mono",
    vibe: "Technical field manual · humanist warmth + matched mono",
    budget: "~105–115 KB Latin WOFF2",
  },
  {
    id: "dmsans",
    shortLabel: "DM Sans",
    name: "DM Sans",
    monoName: "JetBrains Mono",
    vibe: "Soft editorial geometric · optical sizing for warm paper",
    budget: "~75–100 KB Latin WOFF2",
  },
];

const VALID_FONTS = new Set<string>(PROTOTYPE_FONTS.map((f) => f.id));

export interface PrototypeVariantMeta {
  id: PrototypeVariantId;
  shortLabel: string;
  name: string;
  summary: string;
  fonts: string;
}

export const PROTOTYPE_VARIANTS: readonly PrototypeVariantMeta[] = [
  {
    id: "original",
    shortLabel: "Original",
    name: "Original (Baseline)",
    summary: "Current LockeLab shipping look: dark header slab, browser folder tabs, bordered cards.",
    fonts: "System Sans",
  },
  {
    id: "A",
    shortLabel: "A · Precision",
    name: "A · Precision Instrument",
    summary: "Cool neutral tonal planes, slim instrument header, inline mono telemetry, flush underline tab rail, sharp 6px zero-shadow geometry.",
    fonts: "Inter + JetBrains Mono",
  },
  {
    id: "B",
    shortLabel: "B · Notebook",
    name: "B · Tactile Field Notebook",
    summary: "Warm archival paper tones, unified Plus Jakarta Sans typography (no serif), physical index folder tabs, bookmark boss card, warm ledger elevation.",
    fonts: "Plus Jakarta Sans (unified) + JetBrains Mono",
  },
  {
    id: "AB",
    shortLabel: "AB · Hybrid",
    name: "AB · Precision Notebook",
    summary: "Unified two-tier studio header, floating elevated pill-tabs, warm-neutral tonal depth, crisp geometric headings without serifs.",
    fonts: "Plus Jakarta Sans + Inter + JetBrains Mono",
  },
];

const VALID_VARIANTS = new Set<string>(PROTOTYPE_VARIANTS.map((v) => v.id));

function parseVariantFromUrl(): PrototypeVariantId {
  if (typeof window === "undefined") return "B";
  const raw = new URLSearchParams(window.location.search).get("variant");
  if (raw && VALID_VARIANTS.has(raw)) return raw as PrototypeVariantId;
  return "B";
}

function parseFontFromUrl(): PrototypeFontId {
  if (typeof window === "undefined") return "jakarta";
  const raw = new URLSearchParams(window.location.search).get("font");
  if (raw && VALID_FONTS.has(raw)) return raw as PrototypeFontId;
  return "jakarta";
}

function parseUseMonoFromUrl(): boolean {
  if (typeof window === "undefined") return true;
  return new URLSearchParams(window.location.search).get("mono") !== "0";
}

function parseViewportFromUrl(): PrototypeViewportMode {
  if (typeof window === "undefined") return "native";
  const raw = new URLSearchParams(window.location.search).get("vp");
  if (raw === "desktop" || raw === "narrow" || raw === "mobile" || raw === "all3") return raw;
  return "native";
}

export function isFramedPrototypeWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("framed") === "1";
}

interface PrototypeContextValue {
  variant: PrototypeVariantId;
  variantMeta: PrototypeVariantMeta;
  setVariant: (next: PrototypeVariantId) => void;
  cycleVariant: (dir: -1 | 1) => void;
  font: PrototypeFontId;
  fontMeta: PrototypeFontMeta;
  setFont: (next: PrototypeFontId) => void;
  useMono: boolean;
  setUseMono: (next: boolean) => void;
  viewportMode: PrototypeViewportMode;
  setViewportMode: (next: PrototypeViewportMode) => void;
  isFramed: boolean;
}

const PrototypeContext = createContext<PrototypeContextValue>({
  variant: "original",
  variantMeta: PROTOTYPE_VARIANTS[0],
  setVariant: () => {},
  cycleVariant: () => {},
  font: "jakarta",
  fontMeta: PROTOTYPE_FONTS[0],
  setFont: () => {},
  useMono: true,
  setUseMono: () => {},
  viewportMode: "native",
  setViewportMode: () => {},
  isFramed: false,
});

export interface PrototypeSyncMessage {
  type: "lockelab-proto-sync";
  variant?: PrototypeVariantId;
  font?: PrototypeFontId;
  useMono?: boolean;
  theme?: ThemeId;
  density?: UiDensity;
}

export function PrototypeProvider({
  children,
  onExternalSettingsSync,
}: {
  children: ReactNode;
  onExternalSettingsSync?: (msg: { theme?: ThemeId; density?: UiDensity }) => void;
}): ReactElement {
  const isFramed = useMemo(() => isFramedPrototypeWindow(), []);
  const [variant, setVariantState] = useState<PrototypeVariantId>(parseVariantFromUrl);
  const [font, setFontState] = useState<PrototypeFontId>(parseFontFromUrl);
  const [useMono, setUseMonoState] = useState<boolean>(parseUseMonoFromUrl);
  const [viewportMode, setViewportModeState] = useState<PrototypeViewportMode>(() =>
    isFramed ? "native" : parseViewportFromUrl(),
  );

  const syncUrlParam = useCallback((key: string, val: string | null) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (val === null) url.searchParams.delete(key);
    else url.searchParams.set(key, val);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const setVariant = useCallback(
    (next: PrototypeVariantId) => {
      setVariantState(next);
      if (!isFramed) syncUrlParam("variant", next);
    },
    [isFramed, syncUrlParam],
  );

  const cycleVariant = useCallback(
    (dir: -1 | 1) => {
      setVariantState((prev) => {
        const idx = PROTOTYPE_VARIANTS.findIndex((v) => v.id === prev);
        const nextIdx = (idx + dir + PROTOTYPE_VARIANTS.length) % PROTOTYPE_VARIANTS.length;
        const next = PROTOTYPE_VARIANTS[nextIdx].id;
        if (!isFramed) syncUrlParam("variant", next);
        return next;
      });
    },
    [isFramed, syncUrlParam],
  );

  const setFont = useCallback(
    (next: PrototypeFontId) => {
      setFontState(next);
      if (!isFramed) syncUrlParam("font", next);
    },
    [isFramed, syncUrlParam],
  );

  const setUseMono = useCallback(
    (next: boolean) => {
      setUseMonoState(next);
      if (!isFramed) syncUrlParam("mono", next ? null : "0");
    },
    [isFramed, syncUrlParam],
  );

  const setViewportMode = useCallback(
    (next: PrototypeViewportMode) => {
      setViewportModeState(next);
      if (!isFramed) syncUrlParam("vp", next === "native" ? null : next);
    },
    [isFramed, syncUrlParam],
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-proto-variant", variant);
    document.documentElement.setAttribute("data-proto-font", font);
    document.documentElement.setAttribute("data-proto-mono", useMono ? "on" : "off");
    return () => {
      document.documentElement.removeAttribute("data-proto-variant");
      document.documentElement.removeAttribute("data-proto-font");
      document.documentElement.removeAttribute("data-proto-mono");
    };
  }, [variant, font, useMono]);

  // Framed preview windows listen for live variant/font/theme/density broadcasts from the outer shell.
  useEffect(() => {
    if (!isFramed) return;
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as PrototypeSyncMessage | null;
      if (!data || data.type !== "lockelab-proto-sync") return;
      if (data.variant && VALID_VARIANTS.has(data.variant)) {
        setVariantState(data.variant);
      }
      if (data.font && VALID_FONTS.has(data.font)) {
        setFontState(data.font);
      }
      if (typeof data.useMono === "boolean") {
        setUseMonoState(data.useMono);
      }
      if (data.theme || data.density) {
        onExternalSettingsSync?.({ theme: data.theme, density: data.density });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isFramed, onExternalSettingsSync]);

  // Respond to browser back/forward changes if ?variant= or ?font= changes.
  useEffect(() => {
    if (isFramed) return;
    const onPop = () => {
      setVariantState(parseVariantFromUrl());
      setFontState(parseFontFromUrl());
      setUseMonoState(parseUseMonoFromUrl());
      setViewportModeState(parseViewportFromUrl());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [isFramed]);

  const variantMeta = useMemo(
    () => PROTOTYPE_VARIANTS.find((v) => v.id === variant) ?? PROTOTYPE_VARIANTS[0],
    [variant],
  );

  const fontMeta = useMemo(
    () => PROTOTYPE_FONTS.find((f) => f.id === font) ?? PROTOTYPE_FONTS[0],
    [font],
  );

  const value = useMemo<PrototypeContextValue>(
    () => ({
      variant,
      variantMeta,
      setVariant,
      cycleVariant,
      font,
      fontMeta,
      setFont,
      useMono,
      setUseMono,
      viewportMode,
      setViewportMode,
      isFramed,
    }),
    [variant, variantMeta, setVariant, cycleVariant, font, fontMeta, setFont, useMono, setUseMono, viewportMode, setViewportMode, isFramed],
  );

  return <PrototypeContext.Provider value={value}>{children}</PrototypeContext.Provider>;
}

export function usePrototypeVariant(): PrototypeContextValue {
  return useContext(PrototypeContext);
}
