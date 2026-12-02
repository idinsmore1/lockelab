import { useEffect, useState, type ReactElement } from "react";
import { Check, MessageSquarePlus, Monitor, Moon, RotateCcw, Sun, X } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import {
  ACCENTS,
  THEMES,
  useSettingsStore,
  type ThemeDefinition,
  type ThemeMode,
} from "../state/settingsStore";

export interface SettingsDrawerProps {
  isOpen: boolean;
  feedbackUrl?: string;
  onClose: () => void;
}

type ThemeFilter = "all" | ThemeMode;

function ThemeCard({
  theme,
  isActive,
  onSelect,
}: {
  theme: ThemeDefinition;
  isActive: boolean;
  onSelect: () => void;
}): ReactElement {
  const [headerColor, canvasColor, surfaceColor, accentColor] = theme.swatches;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isActive}
      className={`group relative flex flex-col rounded-xl border p-2.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        isActive
          ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
      }`}
    >
      {/* Mini UI wireframe preview */}
      <div
        className="mb-2 flex h-12 flex-col overflow-hidden rounded-lg border border-black/10"
        style={{ backgroundColor: canvasColor }}
      >
        <div
          className="flex h-3 items-center justify-between px-1.5"
          style={{ backgroundColor: headerColor }}
        >
          <span className="h-1 w-6 rounded-full bg-white/75" />
          <span
            className="h-1 w-2.5 rounded-full"
            style={{ backgroundColor: accentColor }}
          />
        </div>
        <div className="flex flex-1 gap-1 p-1">
          <div
            className="flex flex-1 flex-col justify-between rounded-xs border border-black/10 p-1"
            style={{ backgroundColor: surfaceColor }}
          >
            <span
              className="h-1 w-7 rounded-full"
              style={{ backgroundColor: accentColor }}
            />
            <span
              className="h-1 w-10 rounded-full opacity-25"
              style={{
                backgroundColor: theme.mode === "dark" ? "#ffffff" : "#0f172a",
              }}
            />
          </div>
          <div
            className="w-6 rounded-xs border border-black/10"
            style={{ backgroundColor: surfaceColor }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-xs font-semibold text-slate-900">
          {theme.name}
        </span>
        {isActive ? (
          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--ce-accent)] text-white">
            <Check className="h-2.5 w-2.5" />
          </span>
        ) : (
          <span className="hidden sm:inline shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
            {theme.tag}
          </span>
        )}
      </div>

      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
        {theme.description}
      </p>
    </button>
  );
}

/**
 * Slide-over user settings drawer for live-previewing themes, accent colors, and UI density.
 */
export function SettingsDrawer({
  isOpen,
  feedbackUrl,
  onClose,
}: SettingsDrawerProps): ReactElement | null {
  useBodyScrollLock(isOpen);
  const {
    settings,
    effectiveTheme,
    setTheme,
    setAccent,
    setDensity,
    setFollowSystem,
    resetSettings,
  } = useSettingsStore();

  const [filter, setFilter] = useState<ThemeFilter>("all");

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const lightThemes = THEMES.filter((t) => t.mode === "light");
  const darkThemes = THEMES.filter((t) => t.mode === "dark");

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-drawer-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="flex h-[100dvh] w-full max-w-md flex-col border-l border-slate-200 bg-white text-slate-900 shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 pt-[calc(0.875rem+env(safe-area-inset-top))] pb-3.5 sm:px-5">
          <div>
            <h2
              id="settings-drawer-title"
              className="text-sm font-bold text-slate-900"
            >
              Appearance &amp; Settings
            </h2>
            <p className="text-xs text-slate-500">
              Changes preview live and save automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          {/* UI Density */}
          <section className="space-y-2.5">
            <div>
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                UI Density
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Compact mode slims the header, Next Boss strip, encounter rows,
                and sidebar cards to fit more run data on screen.
              </p>
            </div>
            <div
              role="group"
              aria-label="UI Density"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                onClick={() => setDensity("comfortable")}
                aria-pressed={settings.density === "comfortable"}
                className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  settings.density === "comfortable"
                    ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">
                  Comfortable
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Default generous spacing
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDensity("compact")}
                aria-pressed={settings.density === "compact"}
                className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  settings.density === "compact"
                    ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">
                  Compact
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  High-density rows &amp; slim bars
                </div>
              </button>
            </div>
          </section>

          {/* Theme Palette */}
          <section className="space-y-3 border-t border-slate-200 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Color Theme
              </h3>
              <div
                role="group"
                aria-label="Filter themes"
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className={`rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${
                    filter === "all"
                      ? "bg-[var(--ce-accent)] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  All ({THEMES.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter("dark")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${
                    filter === "dark"
                      ? "bg-[var(--ce-accent)] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Moon className="h-3 w-3" />
                  Dark ({darkThemes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter("light")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${
                    filter === "light"
                      ? "bg-[var(--ce-accent)] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Sun className="h-3 w-3" />
                  Light ({lightThemes.length})
                </button>
              </div>
            </div>

            {/* Follow System Toggle */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Monitor className="h-4 w-4 shrink-0 text-slate-500" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">
                    Follow System Light/Dark
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Auto-switches between Classic Slate and Midnight Navy
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.followSystem}
                onClick={() => setFollowSystem(!settings.followSystem)}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  settings.followSystem ? "bg-[var(--ce-accent)]" : "bg-slate-300"
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    settings.followSystem ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {(filter === "all" || filter === "dark") && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                  <Moon className="h-3.5 w-3.5" />
                  <span>Dark Themes</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {darkThemes.map((theme) => (
                    <ThemeCard
                      key={theme.id}
                      theme={theme}
                      isActive={effectiveTheme === theme.id}
                      onSelect={() => setTheme(theme.id)}
                    />
                  ))}
                </div>
              </div>
            )}

            {(filter === "all" || filter === "light") && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                  <Sun className="h-3.5 w-3.5" />
                  <span>Light Themes</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {lightThemes.map((theme) => (
                    <ThemeCard
                      key={theme.id}
                      theme={theme}
                      isActive={effectiveTheme === theme.id}
                      onSelect={() => setTheme(theme.id)}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Accent Color Override */}
          <section className="space-y-2.5 border-t border-slate-200 pt-5">
            <div>
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Accent Color
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Override buttons, links, and active highlights for any theme.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ACCENTS.map((accent) => {
                const selected = settings.accent === accent.id;
                return (
                  <button
                    key={accent.id}
                    type="button"
                    onClick={() => setAccent(accent.id)}
                    aria-pressed={selected}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      selected
                        ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-slate-900 ring-1 ring-[var(--ce-accent)]"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/15"
                      style={{ background: accent.swatch }}
                    />
                    <span>{accent.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
          {/* Mobile Feedback Link (shown in TopBar on sm+) */}
          {feedbackUrl && (
            <section className="border-t border-slate-200 pt-5 sm:hidden">
              <a
                href={feedbackUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquarePlus className="h-4 w-4 text-slate-500" />
                  <span>Send Beta Feedback on GitHub</span>
                </span>
                <span className="text-[11px] font-normal text-slate-400">↗</span>
              </a>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5">
          <button
            type="button"
            onClick={resetSettings}
            className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset to Default</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] sm:min-h-0 rounded-lg bg-[var(--ce-accent)] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
}
