/**
 * THROWAWAY PROTOTYPE — Floating switcher bar + 3-breakpoint viewport workbench.
 * Hidden in production builds and inside framed preview iframes.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Info,
  Laptop,
  Maximize2,
  Monitor,
  Palette,
  Smartphone,
  SlidersHorizontal,
  Type,
  X,
} from "lucide-react";
import { THEMES, useSettingsStore, type ThemeId } from "../state/settingsStore";
import {
  PROTOTYPE_FONTS,
  PROTOTYPE_VARIANTS,
  usePrototypeVariant,
  type PrototypeFontId,
  type PrototypeSyncMessage,
  type PrototypeViewportMode,
} from "./prototypeContext";

interface ViewportFrameSpec {
  id: string;
  label: string;
  width: number;
  height: number;
  note: string;
}

const VIEWPORT_SPECS: Record<"desktop" | "narrow" | "mobile", ViewportFrameSpec> = {
  desktop: { id: "desktop", label: "Full Desktop", width: 1360, height: 800, note: ">=1280px (xl)" },
  narrow: { id: "narrow", label: "Narrow Desktop", width: 1024, height: 760, note: "~1024px (lg)" },
  mobile: { id: "mobile", label: "Mobile", width: 390, height: 780, note: "~390px (<md)" },
};

function ScaledViewportFrame({
  spec,
  src,
  iframeRef,
  onLoad,
  maxContainerWidth,
}: {
  spec: ViewportFrameSpec;
  src: string;
  iframeRef: (el: HTMLIFrameElement | null) => void;
  onLoad: (el: HTMLIFrameElement) => void;
  maxContainerWidth: number;
}): ReactElement {
  const scale = Math.min(1, maxContainerWidth / spec.width);
  const scaledW = Math.round(spec.width * scale);
  const scaledH = Math.round(spec.height * scale);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex w-full items-center justify-between px-1 text-[11px] text-slate-400">
        <span className="font-semibold text-slate-200">{spec.label}</span>
        <span className="font-mono text-[10px] text-slate-400">
          {spec.width}×{spec.height} · {spec.note}
          {scale < 0.99 ? ` (${Math.round(scale * 100)}%)` : ""}
        </span>
      </div>
      <div
        className={`relative overflow-hidden border border-white/15 bg-black shadow-2xl ${
          spec.id === "mobile" ? "rounded-[28px] ring-4 ring-slate-800" : "rounded-xl"
        }`}
        style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
      >
        <iframe
          ref={iframeRef}
          title={`${spec.label} prototype preview`}
          src={src}
          onLoad={(e) => onLoad(e.currentTarget)}
          className="origin-top-left border-0 bg-white"
          style={{
            width: `${spec.width}px`,
            height: `${spec.height}px`,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    </div>
  );
}

export function PrototypeSwitcher(): ReactElement | null {
  const {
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
  } = usePrototypeVariant();
  const { settings, effectiveTheme, setTheme, setDensity } = useSettingsStore();
  const [showInfo, setShowInfo] = useState(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [winWidth, setWinWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440,
  );
  const iframeMapRef = useRef<Record<string, HTMLIFrameElement | null>>({});
  const initialHashRef = useRef<string>(typeof window !== "undefined" ? window.location.hash : "");

  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Keyboard ← / → variant cycling (skip when typing in any form field).
  useEffect(() => {
    if (!import.meta.env.DEV || isFramed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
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
      e.preventDefault();
      cycleVariant(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleVariant, isFramed]);

  // Broadcast live variant/font/theme/density changes to any mounted viewport preview iframes.
  useEffect(() => {
    if (viewportMode === "native") return;
    const payload: PrototypeSyncMessage = {
      type: "lockelab-proto-sync",
      variant,
      font,
      useMono,
      theme: effectiveTheme,
      density: settings.density,
    };
    for (const frame of Object.values(iframeMapRef.current)) {
      frame?.contentWindow?.postMessage(payload, window.location.origin);
    }
  }, [variant, font, useMono, effectiveTheme, settings.density, viewportMode]);

  if (!import.meta.env.DEV || isFramed) return null;

  const framedSrc = `${window.location.pathname}?variant=${encodeURIComponent(variant)}&font=${encodeURIComponent(font)}${useMono ? "" : "&mono=0"}&framed=1${initialHashRef.current}`;

  const handleIframeLoad = (el: HTMLIFrameElement) => {
    const payload: PrototypeSyncMessage = {
      type: "lockelab-proto-sync",
      variant,
      font,
      useMono,
      theme: effectiveTheme,
      density: settings.density,
    };
    el.contentWindow?.postMessage(payload, window.location.origin);
  };

  const activeFontSummary =
    variant === "original"
      ? variantMeta.fonts
      : useMono
        ? `${fontMeta.name} + ${fontMeta.monoName}`
        : `${fontMeta.name} (1-font only · tabular-nums)`;

  const lightThemes = THEMES.filter((t) => t.mode === "light");
  const darkThemes = THEMES.filter((t) => t.mode === "dark");

  const vpButtons: Array<{ id: PrototypeViewportMode; label: string; icon: ReactElement; title: string }> = [
    { id: "native", label: "Live", icon: <Maximize2 className="h-3.5 w-3.5" />, title: "Full browser window" },
    { id: "desktop", label: "1360", icon: <Monitor className="h-3.5 w-3.5" />, title: "Full desktop (1360px)" },
    { id: "narrow", label: "1024", icon: <Laptop className="h-3.5 w-3.5" />, title: "Narrow desktop (1024px)" },
    { id: "mobile", label: "390", icon: <Smartphone className="h-3.5 w-3.5" />, title: "Mobile (390px)" },
    { id: "all3", label: "All 3", icon: <Columns3 className="h-3.5 w-3.5" />, title: "Compare all 3 breakpoints" },
  ];

  const availableW = Math.max(320, winWidth - 48);

  return (
    <>
      {viewportMode !== "native" && (
        <div
          className="ce-force-dark-slate fixed inset-0 z-[80] overflow-auto bg-[#0b0e14] px-6 pt-5 pb-28 text-slate-100"
          role="region"
          aria-label="Responsive breakpoint prototype stage"
        >
          <div className="mx-auto mb-4 flex max-w-[1600px] flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-indigo-300 uppercase">
                Prototype Stage
              </span>
              <span className="text-sm font-semibold text-white">{variantMeta.name}</span>
              <span className="hidden text-xs text-slate-400 sm:inline">· {activeFontSummary}</span>
            </div>
            <button
              type="button"
              onClick={() => setViewportMode("native")}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-200 transition hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
              <span>Exit frame preview</span>
            </button>
          </div>

          {viewportMode === "all3" ? (
            <div className="mx-auto flex max-w-[1640px] flex-col items-center gap-7">
              <ScaledViewportFrame
                spec={VIEWPORT_SPECS.desktop}
                src={framedSrc}
                iframeRef={(el) => { iframeMapRef.current.desktop = el; }}
                onLoad={handleIframeLoad}
                maxContainerWidth={Math.min(1360, availableW)}
              />
              <div className="flex w-full flex-wrap items-start justify-center gap-6">
                <ScaledViewportFrame
                  spec={VIEWPORT_SPECS.narrow}
                  src={framedSrc}
                  iframeRef={(el) => { iframeMapRef.current.narrow = el; }}
                  onLoad={handleIframeLoad}
                  maxContainerWidth={availableW > 1100 ? Math.min(1024, availableW - 430) : Math.min(1024, availableW)}
                />
                <ScaledViewportFrame
                  spec={VIEWPORT_SPECS.mobile}
                  src={framedSrc}
                  iframeRef={(el) => { iframeMapRef.current.mobile = el; }}
                  onLoad={handleIframeLoad}
                  maxContainerWidth={390}
                />
              </div>
            </div>
          ) : (
            <div className="mx-auto flex justify-center">
              <ScaledViewportFrame
                spec={VIEWPORT_SPECS[viewportMode]}
                src={framedSrc}
                iframeRef={(el) => { iframeMapRef.current[viewportMode] = el; }}
                onLoad={handleIframeLoad}
                maxContainerWidth={availableW}
              />
            </div>
          )}
        </div>
      )}

      {/* Floating Prototype Switcher Bar (Desktop bottom-center; Mobile compact pill above omni dock) */}
      <div
        className="ce-force-dark-slate fixed right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-[90] flex flex-col items-end gap-2 md:right-auto md:bottom-3.5 md:left-1/2 md:-translate-x-1/2 md:items-center"
        role="region"
        aria-label="Prototype variant switcher"
      >
        {showInfo && (
          <div className="w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-white/15 bg-slate-950/95 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md md:w-[440px]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-white">{variantMeta.name}</div>
                <div className="mt-0.5 font-mono text-[10.5px] text-indigo-300">{activeFontSummary}</div>
                {variant !== "original" && (
                  <div className="mt-0.5 text-[10.5px] text-slate-400">
                    {fontMeta.vibe} · {fontMeta.budget}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                aria-label="Close variant notes"
                className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-300">{variantMeta.summary}</p>
            <p className="mt-2 border-t border-white/10 pt-1.5 font-mono text-[10px] text-slate-400">
              Tip: Press ← / → keys to flip variants · URL updates ?variant=
            </p>
          </div>
        )}

        {/* Mobile compact toggle when collapsed */}
        <div className="flex items-center gap-1 rounded-xl border border-white/15 bg-slate-950/92 px-1.5 py-1 text-xs text-white shadow-2xl backdrop-blur-md md:hidden">
          <button
            type="button"
            onClick={() => cycleVariant(-1)}
            aria-label="Previous aesthetic variant"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setMobileExpanded((o) => !o)}
            className="cursor-pointer px-1.5 font-semibold whitespace-nowrap text-white"
          >
            {variantMeta.shortLabel}
          </button>
          <button
            type="button"
            onClick={() => cycleVariant(1)}
            aria-label="Next aesthetic variant"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {mobileExpanded && (
          <div className="flex w-72 flex-col gap-2 rounded-xl border border-white/15 bg-slate-950/95 p-2.5 text-xs text-white shadow-2xl backdrop-blur-md md:hidden">
            <div className="grid grid-cols-2 gap-1">
              {PROTOTYPE_VARIANTS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVariant(v.id)}
                  className={`cursor-pointer rounded-md px-2 py-1.5 text-left text-[11px] font-semibold whitespace-nowrap transition ${
                    variant === v.id ? "bg-indigo-600 text-white" : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {v.shortLabel}
                </button>
              ))}
            </div>
            {variant !== "original" && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Unified Font"
                  value={font}
                  onChange={(e) => setFont(e.target.value as PrototypeFontId)}
                  className="min-w-0 flex-1 rounded-md border border-white/15 bg-slate-900 px-2 py-1 text-xs text-white"
                >
                  {PROTOTYPE_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>{f.shortLabel}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setUseMono(!useMono)}
                  className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                    useMono
                      ? "border-indigo-400/40 bg-indigo-500/20 text-indigo-200"
                      : "border-white/15 bg-white/5 text-slate-200"
                  }`}
                >
                  {useMono ? "+Mono" : "1-Font"}
                </button>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Color Theme"
                value={effectiveTheme}
                onChange={(e) => setTheme(e.target.value as ThemeId)}
                className="min-w-0 flex-1 rounded-md border border-white/15 bg-slate-900 px-2 py-1 text-xs text-white"
              >
                <optgroup label="Light Themes">
                  {lightThemes.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </optgroup>
                <optgroup label="Dark Themes">
                  {darkThemes.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </optgroup>
              </select>
              <button
                type="button"
                onClick={() => setDensity(settings.density === "compact" ? "comfortable" : "compact")}
                className="cursor-pointer rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-slate-200"
              >
                {settings.density === "compact" ? "Compact" : "Comfy"}
              </button>
            </div>
          </div>
        )}

        {/* Desktop floating bar */}
        <div className="hidden md:flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-slate-950/92 px-2 py-1.5 text-xs text-white shadow-[0_16px_40px_-8px_rgba(0,0,0,0.55)] backdrop-blur-md">
          {/* Prev / Current Label / Next */}
          <button
            type="button"
            onClick={() => cycleVariant(-1)}
            aria-label="Previous variant (Left Arrow)"
            title="Previous variant (←)"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
            {PROTOTYPE_VARIANTS.map((v) => {
              const active = v.id === variant;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVariant(v.id)}
                  title={v.name}
                  className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition ${
                    active ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {v.shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => cycleVariant(1)}
            aria-label="Next variant (Right Arrow)"
            title="Next variant (→)"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <span className="mx-0.5 h-4 w-px shrink-0 bg-white/15" aria-hidden="true" />

          {/* Unified Font quick-picker */}
          {variant !== "original" && (
            <>
              <label className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white/5 px-2 py-1 text-[11px] text-slate-200 whitespace-nowrap" title="Unified sans font across headings, brand, and UI">
                <Type className="h-3.5 w-3.5 shrink-0 text-indigo-300" aria-hidden="true" />
                <select
                  aria-label="Switch Unified Font"
                  value={font}
                  onChange={(e) => setFont(e.target.value as PrototypeFontId)}
                  style={{ color: "#f8fafc" }}
                  className="cursor-pointer bg-transparent text-[11px] font-medium whitespace-nowrap text-white focus:outline-none"
                >
                  {PROTOTYPE_FONTS.map((f) => (
                    <option key={f.id} value={f.id} className="bg-slate-900 text-white">
                      {f.shortLabel}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => setUseMono(!useMono)}
                title={useMono ? "Using paired monospace for caps/headers/badges — click for pure 1-font" : "Pure 1-font (sans + tabular-nums) — click to restore paired mono"}
                className={`inline-flex h-7 shrink-0 cursor-pointer items-center rounded-md px-2 font-mono text-[10.5px] font-medium whitespace-nowrap transition ${
                  useMono
                    ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/35 hover:bg-indigo-500/30"
                    : "bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                {useMono ? "+Mono" : "1-Font"}
              </button>
              <span className="mx-0.5 h-4 w-px shrink-0 bg-white/15" aria-hidden="true" />
            </>
          )}

          {/* Theme quick-picker */}
          <label className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white/5 px-2 py-1 text-[11px] text-slate-200 whitespace-nowrap">
            <Palette className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <select
              aria-label="Switch Color Theme"
              value={effectiveTheme}
              onChange={(e) => setTheme(e.target.value as ThemeId)}
              style={{ color: "#f8fafc" }}
              className="cursor-pointer bg-transparent text-[11px] font-medium whitespace-nowrap text-white focus:outline-none"
            >
              <optgroup label="Light Themes" className="bg-slate-900 text-white">
                {lightThemes.map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900 text-white">
                    {t.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Dark Themes" className="bg-slate-900 text-white">
                {darkThemes.map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900 text-white">
                    {t.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          {/* Density toggle */}
          <button
            type="button"
            onClick={() => setDensity(settings.density === "compact" ? "comfortable" : "compact")}
            title="Toggle Comfortable / Compact density"
            className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium whitespace-nowrap transition ${
              settings.density === "compact"
                ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30"
                : "bg-white/5 text-slate-200 hover:bg-white/10 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{settings.density === "compact" ? "Compact" : "Comfy"}</span>
          </button>

          <span className="mx-0.5 h-4 w-px shrink-0 bg-white/15" aria-hidden="true" />

          {/* 3-Breakpoint Viewport Preview */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-white/5 p-0.5" role="group" aria-label="Viewport preview">
            {vpButtons.map((btn) => {
              const active = viewportMode === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setViewportMode(btn.id)}
                  title={btn.title}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition ${
                    active ? "bg-slate-100 text-slate-950 font-semibold" : "text-slate-200 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {btn.icon}
                  <span className="hidden lg:inline">{btn.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowInfo((o) => !o)}
            aria-label="Show variant design notes"
            title="Variant details & font pairing"
            className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition ${
              showInfo ? "bg-white/20 text-white" : "text-slate-400 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </>
  );
}
