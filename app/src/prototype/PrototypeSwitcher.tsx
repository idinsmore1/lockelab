/**
 * THROWAWAY PROTOTYPE — Floating Bottom Workbench & Multi-Viewport Stage for Wayfinder #50.
 * Includes:
 *   - Variant cycling (← / → + direct buttons: Original, A · Binder, B · Ledger, C · Instrument)
 *   - Live 12 Color Theme + 6 Mode-Aware Accent switcher (per #48)
 *   - Live Density toggle (Comfortable / Compact)
 *   - Live Chrome Surface launcher (Omnisearch, Settings Drawer, Mobile Tab Deck)
 *   - Live Viewport stage: Current, All 3 (1360px / 1024px / 390px), or single width
 * Hidden in production builds via import.meta.env.DEV.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  BookOpen,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Eye,
  EyeOff,
  HardDrive,
  Monitor,
  Palette,
  Save,
  Smartphone,
  Tablet,
} from "lucide-react";
import { ACCENTS, THEMES, useSettingsStore, type AccentId, type ThemeId } from "../state/settingsStore";
import { LAB_ACCENT_SWATCHES, LAB_THEME_PREVIEWS } from "./labThemeMeta";
import {
  SHELL_VARIANTS,
  usePrototype,
  type ExternalSyncMessage,
  type PrototypeTabView,
  type PrototypeViewportMode,
} from "./prototypeContext";

const VIEWPORT_FRAMES: ReadonlyArray<{
  id: Exclude<PrototypeViewportMode, "current" | "all3">;
  label: string;
  width: number;
  height: number;
  note: string;
}> = [
  { id: "desktop", label: "Full Desktop", width: 1360, height: 820, note: ">= 1280px (xl)" },
  { id: "narrow", label: "Narrow Desktop", width: 1024, height: 760, note: "~1024px (lg)" },
  { id: "mobile", label: "Mobile", width: 390, height: 780, note: "~390px (phone)" },
];

function ScaledViewportFrame({
  label,
  width,
  height,
  note,
  src,
  iframeRef,
}: {
  label: string;
  width: number;
  height: number;
  note: string;
  src: string;
  iframeRef: (el: HTMLIFrameElement | null) => void;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const avail = el.clientWidth;
      if (avail > 0) setScale(Math.min(1, avail / width));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between px-1 text-xs text-slate-300">
        <span className="font-bold text-white">{label}</span>
        <span className="font-mono text-[11px] text-slate-400">
          {width}×{height} · {note} {scale < 0.99 ? `(${Math.round(scale * 100)}%)` : ""}
        </span>
      </div>
      <div
        ref={hostRef}
        className="relative w-full overflow-hidden rounded-xl border border-slate-700 bg-slate-950 shadow-2xl"
        style={{ height: `${Math.round(height * scale)}px` }}
      >
        <iframe
          ref={iframeRef}
          src={src}
          title={`${label} prototype preview`}
          className="origin-top-left border-0 bg-white"
          style={{
            width: `${width}px`,
            height: `${height}px`,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    </div>
  );
}

export function PrototypeSwitcher(): ReactElement | null {
  if (!import.meta.env.DEV) return null;

  const {
    variant,
    variantMeta,
    isLab,
    surface,
    protoTab,
    viewport,
    isEmbedded,
    setVariant,
    cycleVariant,
    setSurface,
    setProtoTab,
    setViewport,
  } = usePrototype();
  const { settings, effectiveTheme, setTheme, setAccent, setDensity } = useSettingsStore();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});

  // Sync live changes from parent bar into all multi-viewport iframes
  useEffect(() => {
    if (isEmbedded || viewport === "current") return;
    const msg: ExternalSyncMessage = {
      type: "lockelab-proto-sync",
      variant,
      theme: effectiveTheme,
      accent: settings.accent,
      density: settings.density,
      surface,
      protoTab,
    };
    for (const iframe of Object.values(iframeRefs.current)) {
      iframe?.contentWindow?.postMessage(msg, window.location.origin);
    }
  }, [variant, effectiveTheme, settings.accent, settings.density, surface, protoTab, viewport, isEmbedded]);

  if (isEmbedded) return null;

  const embedSrc = (() => {
    const url = new URL(window.location.href);
    url.searchParams.set("proto_embed", "1");
    url.searchParams.set("variant", variant);
    if (protoTab !== "editor") url.searchParams.set("tab", protoTab);
    else url.searchParams.delete("tab");
    if (surface !== "none") url.searchParams.set("surface", surface);
    else url.searchParams.delete("surface");
    url.searchParams.delete("vp");
    return url.toString();
  })();

  const activeFrames =
    viewport === "all3"
      ? VIEWPORT_FRAMES
      : VIEWPORT_FRAMES.filter((f) => f.id === viewport);

  const tabButtons: Array<{ id: PrototypeTabView; label: string; icon: ReactElement }> = [
    { id: "editor", label: "Save Editor", icon: <HardDrive className="h-3 w-3" /> },
    { id: "calc", label: "Calc", icon: <Calculator className="h-3 w-3" /> },
    { id: "pokemon", label: "Pokédex", icon: <BookOpen className="h-3 w-3" /> },
  ];

  const handleSelectTheme = (id: ThemeId) => {
    setTheme(id);
  };

  const handleSelectAccent = (id: AccentId) => {
    setAccent(id);
  };

  return (
    <>
      {/* Multi-viewport stage overlay when vp !== current */}
      {viewport !== "current" && (
        <div className="fixed inset-0 z-[90] overflow-y-auto bg-slate-950/95 px-4 pt-4 pb-28 text-slate-100 backdrop-blur-sm">
          <div className="mx-auto max-w-[1920px] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
                    Prototype #55
                  </span>
                  <h2 className="text-sm font-bold text-white">{variantMeta.label}</h2>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                    {THEMES.find((t) => t.id === effectiveTheme)?.name} · {settings.accent} · {settings.density}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-400">{variantMeta.chromeSummary}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewport("current")}
                className="cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Exit Multi-Viewport
              </button>
            </div>

            {viewport === "all3" ? (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1.05fr)_390px]">
                {activeFrames.map((frame) => (
                  <ScaledViewportFrame
                    key={frame.id}
                    {...frame}
                    src={embedSrc}
                    iframeRef={(el) => {
                      iframeRefs.current[frame.id] = el;
                    }}
                  />
                ))}
              </div>
            ) : (
              <div className="mx-auto" style={{ maxWidth: `${activeFrames[0]?.width ?? 1024}px` }}>
                {activeFrames.map((frame) => (
                  <ScaledViewportFrame
                    key={frame.id}
                    {...frame}
                    src={embedSrc}
                    iframeRef={(el) => {
                      iframeRefs.current[frame.id] = el;
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Bottom Prototype Switcher */}
      <div className="fixed bottom-3 left-1/2 z-[100] -translate-x-1/2 max-w-[calc(100vw-1rem)]">
        {paletteOpen && !collapsed && (
          <div className="mb-2 w-[min(92vw,680px)] rounded-2xl border border-slate-700 bg-slate-900/95 p-3 text-slate-100 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <span className="text-xs font-bold text-white">12 Color Themes &amp; 6 Mode-Aware Accents (#48)</span>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {THEMES.map((t) => {
                const active = effectiveTheme === t.id;
                const sw = isLab ? LAB_THEME_PREVIEWS[t.id].swatches : t.swatches;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectTheme(t.id)}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] font-semibold transition ${
                      active
                        ? "border-indigo-400 bg-indigo-500/20 text-white"
                        : "border-slate-700/80 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-white"
                    }`}
                  >
                    <span className="flex h-4 w-4 shrink-0 overflow-hidden rounded border border-white/20">
                      <span className="w-1/2" style={{ backgroundColor: sw[1] }} />
                      <span className="w-1/2" style={{ backgroundColor: sw[3] }} />
                    </span>
                    <span className="truncate">{t.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-2.5">
              <span className="mr-1 text-[11px] font-semibold text-slate-400">Accent:</span>
              {ACCENTS.map((acc) => {
                const active = settings.accent === acc.id;
                const fill = isLab ? LAB_ACCENT_SWATCHES[acc.id].fill : acc.swatch;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => handleSelectAccent(acc.id)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                      active
                        ? "border-white bg-white/15 text-white"
                        : "border-slate-700 bg-slate-800 text-slate-300 hover:text-white"
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white/25" style={{ background: fill }} />
                    <span>{acc.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-slate-700/90 bg-slate-900/95 px-2.5 py-1.5 text-xs text-slate-100 shadow-2xl backdrop-blur-md">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="inline-flex cursor-pointer items-center gap-1.5 px-1 py-0.5 text-xs font-bold text-amber-300"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Proto #55: {variantMeta.shortName}</span>
            </button>
          ) : (
            <>
              {/* ← Variant → */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => cycleVariant(-1)}
                  aria-label="Previous variant"
                  title="Previous variant (←)"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="flex items-center gap-0.5 rounded-lg bg-slate-800/90 p-0.5">
                  {SHELL_VARIANTS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVariant(v.id)}
                      className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-bold transition ${
                        variant === v.id
                          ? "bg-amber-400 text-slate-950"
                          : "text-slate-300 hover:bg-slate-700 hover:text-white"
                      }`}
                    >
                      {v.shortName}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => cycleVariant(1)}
                  aria-label="Next variant"
                  title="Next variant (→)"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <span className="hidden h-4 w-px bg-slate-700 sm:inline-block" />

              {/* Core View quick-switch */}
              <div className="flex items-center gap-0.5 rounded-lg bg-slate-800/90 p-0.5">
                {tabButtons.map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setProtoTab(tb.id)}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                      protoTab === tb.id
                        ? "bg-indigo-500 text-white"
                        : "text-slate-300 hover:bg-slate-700 hover:text-white"
                    }`}
                  >
                    {tb.icon}
                    <span className="hidden sm:inline">{tb.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSurface(surface === "export" ? "none" : "export")}
                  title="Toggle Verified Save Patch Preview modal across all viewports"
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                    surface === "export"
                      ? "bg-emerald-500 text-slate-950"
                      : "text-slate-300 hover:bg-slate-700 hover:text-white"
                  }`}
                >
                  <Save className="h-3 w-3" />
                  <span className="hidden sm:inline">Export Modal</span>
                </button>
              </div>

              <span className="hidden h-4 w-px bg-slate-700 sm:inline-block" />

              {/* Theme + Accent popover trigger & Density */}
              <button
                type="button"
                onClick={() => setPaletteOpen((o) => !o)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition ${
                  paletteOpen
                    ? "border-indigo-400 bg-indigo-500/25 text-white"
                    : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                }`}
              >
                <Palette className="h-3.5 w-3.5 text-amber-300" />
                <span className="max-w-[92px] truncate">{THEMES.find((t) => t.id === effectiveTheme)?.name}</span>
              </button>

              <button
                type="button"
                onClick={() => setDensity(settings.density === "compact" ? "comfortable" : "compact")}
                className="h-7 cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-2 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                title="Toggle Comfortable / Compact density"
              >
                {settings.density === "compact" ? "Compact" : "Comfy"}
              </button>

              {/* Viewport preview */}
              <div className="hidden md:flex items-center gap-0.5 rounded-lg bg-slate-800/90 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewport("current")}
                  title="Current browser width"
                  className={`cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-semibold ${viewport === "current" ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:text-white"}`}
                >
                  Live
                </button>
                <button
                  type="button"
                  onClick={() => setViewport("all3")}
                  title="Compare all 3 breakpoints side by side"
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold ${viewport === "all3" ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:text-white"}`}
                >
                  <Columns3 className="h-3 w-3" />
                  <span>All 3</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewport("desktop")}
                  title="Full Desktop (1360px)"
                  className={`cursor-pointer rounded-md p-1 ${viewport === "desktop" ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:text-white"}`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport("narrow")}
                  title="Narrow Desktop (1024px)"
                  className={`cursor-pointer rounded-md p-1 ${viewport === "narrow" ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:text-white"}`}
                >
                  <Tablet className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport("mobile")}
                  title="Mobile (390px)"
                  className={`cursor-pointer rounded-md p-1 ${viewport === "mobile" ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:text-white"}`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => { setPaletteOpen(false); setCollapsed(true); }}
                aria-label="Minimize prototype bar"
                title="Minimize bar"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
