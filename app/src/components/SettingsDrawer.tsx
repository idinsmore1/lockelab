import { useState, type ReactElement } from "react";
import {
  Check,
  Download,
  MessageSquarePlus,
  Monitor,
  Moon,
  RotateCcw,
  Share,
  Smartphone,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { usePwaInstall } from "../hooks/usePwaInstall";
import {
  ACCENTS,
  THEMES,
  useSettingsStore,
  type RunLayoutMode,
  type ThemeDefinition,
  type ThemeMode,
  type UiDensity,
} from "../state/settingsStore";
import { ModalShell } from "./ModalShell";

export interface SettingsDrawerProps {
  isOpen: boolean;
  feedbackUrl?: string;
  onClose: () => void;
}

type ThemeFilter = "all" | ThemeMode;

const DENSITY_OPTIONS: Array<{ id: UiDensity; label: string; description: string }> = [
  { id: "comfortable", label: "Comfortable", description: "Default generous spacing" },
  { id: "compact", label: "Compact", description: "High-density rows & slim bars" },
];

const RUN_LAYOUT_OPTIONS: Array<{ id: RunLayoutMode; label: string; description: string }> = [
  { id: "parallel", label: "Parallel", description: "Encounters left, Boss Fights right" },
  { id: "stacked", label: "Stacked", description: "Boss Fights above Encounters" },
];

const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const ACTIVE_CARD = "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]";
const INACTIVE_CARD = "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50";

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
      className={`group relative flex flex-col rounded-xl border p-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${
        isActive ? ACTIVE_CARD : INACTIVE_CARD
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
          <span className="h-1 w-2.5 rounded-full" style={{ backgroundColor: accentColor }} />
        </div>
        <div className="flex flex-1 gap-1 p-1">
          <div
            className="flex flex-1 flex-col justify-between rounded-xs border border-black/10 p-1"
            style={{ backgroundColor: surfaceColor }}
          >
            <span className="h-1 w-7 rounded-full" style={{ backgroundColor: accentColor }} />
            <span
              className="h-1 w-10 rounded-full opacity-25"
              style={{ backgroundColor: theme.mode === "dark" ? "#ffffff" : "#0f172a" }}
            />
          </div>
          <div className="w-6 rounded-xs border border-black/10" style={{ backgroundColor: surfaceColor }} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-xs font-semibold text-slate-900">{theme.name}</span>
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
  const {
    settings,
    effectiveTheme,
    setTheme,
    setAccent,
    setDensity,
    setRunLayout,
    setFollowSystem,
    setShowLeagueBosses,
    setShowStoryBattles,
    setPromptBossVictoryTeam,
    resetSettings,
  } = useSettingsStore();

  const [filter, setFilter] = useState<ThemeFilter>("all");
  const { canInstall, isInstalled, isIosSafari, isInstalling, promptInstall } = usePwaInstall();

  const handleResetAppearance = (): void => {
    const { showLeagueBosses, showStoryBattles, promptBossVictoryTeam } = settings;
    resetSettings();
    if (showLeagueBosses) setShowLeagueBosses(true);
    if (showStoryBattles) setShowStoryBattles(true);
    if (!promptBossVictoryTeam) setPromptBossVictoryTeam(false);
  };

  const lightThemes = THEMES.filter((t) => t.mode === "light");
  const darkThemes = THEMES.filter((t) => t.mode === "dark");

  const filterButtons: Array<{ id: ThemeFilter; label: string; Icon?: LucideIcon }> = [
    { id: "all", label: `All (${THEMES.length})` },
    { id: "dark", label: `Dark (${darkThemes.length})`, Icon: Moon },
    { id: "light", label: `Light (${lightThemes.length})`, Icon: Sun },
  ];

  const themeGroups: Array<{
    mode: ThemeMode;
    label: string;
    Icon: LucideIcon;
    themes: ThemeDefinition[];
  }> = [
    { mode: "dark", label: "Dark Themes", Icon: Moon, themes: darkThemes },
    { mode: "light", label: "Light Themes", Icon: Sun, themes: lightThemes },
  ];

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      variant="drawer"
      escapeOptions={{ exclusive: true }}
      titleId="settings-drawer-title"
      title="Appearance & Settings"
      subtitle="Changes preview live and save automatically."
      closeLabel="Close settings"
      footer={
        <>
          <button
            type="button"
            onClick={handleResetAppearance}
            className={`inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset to Default</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 cursor-pointer ${FOCUS_RING}`}
          >
            Done
          </button>
        </>
      }
    >
      {/* UI Density */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">UI Density</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Compact mode slims the header, Next Boss strip, encounter rows, and sidebar cards to fit more run data on
            screen.
          </p>
        </div>
        <div role="group" aria-label="UI Density" className="grid grid-cols-2 gap-2">
          {DENSITY_OPTIONS.map((opt) => {
            const active = settings.density === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDensity(opt.id)}
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${
                  active ? ACTIVE_CARD : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">{opt.description}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Run Overview Layout */}
      <section className="space-y-2.5 border-t border-slate-200 pt-5">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Run Overview Layout</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Choose whether Boss Fights and Encounters stack vertically or sit side-by-side on desktop.
          </p>
        </div>
        <div role="group" aria-label="Run Overview Layout" className="grid grid-cols-2 gap-2">
          {RUN_LAYOUT_OPTIONS.map((opt) => {
            const active = settings.runLayout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRunLayout(opt.id)}
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${
                  active ? ACTIVE_CARD : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="mb-2 flex h-9 flex-col gap-1 rounded-md border border-slate-200/80 bg-slate-50 p-1">
                  {opt.id === "stacked" ? (
                    <>
                      <div className="grid h-2.5 grid-cols-4 gap-0.5">
                        <span className="rounded-[2px] bg-[var(--ce-accent)]/35" />
                        <span className="rounded-[2px] bg-[var(--ce-accent)]/35" />
                        <span className="rounded-[2px] bg-[var(--ce-accent)]/35" />
                        <span className="rounded-[2px] bg-[var(--ce-accent)]/35" />
                      </div>
                      <div className="flex-1 rounded-[2px] bg-slate-300/70" />
                    </>
                  ) : (
                    <div className="grid h-full grid-cols-[1.45fr_1fr] gap-1">
                      <div className="rounded-[2px] bg-slate-300/70" />
                      <div className="flex flex-col gap-0.5">
                        <span className="flex-1 rounded-[2px] bg-[var(--ce-accent)]/40" />
                        <span className="flex-1 rounded-[2px] bg-[var(--ce-accent)]/30" />
                        <span className="flex-1 rounded-[2px] bg-[var(--ce-accent)]/25" />
                      </div>
                    </div>
                  )}
                </div>
                <div className="text-xs font-semibold text-slate-900">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">{opt.description}</div>
              </button>
            );
          })}
        </div>

        {/* Boss Victory Team Popup Toggle */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900">Boss Victory Team Popup</div>
            <div className="text-[11px] text-slate-500">
              Ask to log the Pokémon used whenever you defeat a boss battle
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.promptBossVictoryTeam}
            onClick={() => setPromptBossVictoryTeam(!settings.promptBossVictoryTeam)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition cursor-pointer ${FOCUS_RING} ${
              settings.promptBossVictoryTeam ? "bg-[var(--ce-accent)]" : "bg-slate-300"
            }`}
          >
            <span
              className={`h-4 w-4 rounded-full bg-[#ffffff] shadow transition-transform ${
                settings.promptBossVictoryTeam ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      {/* Theme Palette */}
      <section className="space-y-3 border-t border-slate-200 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Color Theme</h3>
          <div
            role="group"
            aria-label="Filter themes"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]"
          >
            {filterButtons.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${FOCUS_RING} ${
                  filter === id ? "bg-[var(--ce-accent)] text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {Icon && <Icon className="h-3 w-3" />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Follow System Toggle */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Monitor className="h-4 w-4 shrink-0 text-slate-500" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900">Follow System Light/Dark</div>
              <div className="text-[11px] text-slate-500">
                Follows your OS light/dark mode (defaults to Classic Slate / Midnight Navy)
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.followSystem}
            onClick={() => setFollowSystem(!settings.followSystem)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition cursor-pointer ${FOCUS_RING} ${
              settings.followSystem ? "bg-[var(--ce-accent)]" : "bg-slate-300"
            }`}
          >
            <span
              className={`h-4 w-4 rounded-full bg-[#ffffff] shadow transition-transform ${
                settings.followSystem ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {themeGroups
          .filter((group) => filter === "all" || filter === group.mode)
          .map(({ mode, label, Icon, themes }) => (
            <div key={mode} className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {themes.map((theme) => (
                  <ThemeCard
                    key={theme.id}
                    theme={theme}
                    isActive={effectiveTheme === theme.id}
                    onSelect={() => setTheme(theme.id)}
                  />
                ))}
              </div>
            </div>
          ))}
      </section>

      {/* Accent Color Override */}
      <section className="space-y-2.5 border-t border-slate-200 pt-5">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Accent Color</h3>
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
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${FOCUS_RING} ${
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

      {/* Install App (PWA) */}
      {(isInstalled || canInstall || isIosSafari) && (
        <section className="space-y-2.5 border-t border-slate-200 pt-5">
          <div>
            <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">App</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Install LockeLab on your device for a standalone window and offline access.
            </p>
          </div>
          {isInstalled ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check className="h-3 w-3" aria-hidden="true" />
              </span>
              <span className="font-medium">Installed as App · Offline ready</span>
            </div>
          ) : canInstall ? (
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => void promptInstall()}
              className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ce-accent)] bg-[var(--ce-accent)] px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
            >
              <span className="inline-flex items-center gap-2">
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{isInstalling ? "Opening install prompt…" : "Install LockeLab"}</span>
              </span>
              <Smartphone className="h-4 w-4 opacity-80" aria-hidden="true" />
            </button>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <Share className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              <p className="leading-relaxed">
                To install on iOS, tap <strong className="font-semibold text-slate-900">Share</strong> in Safari and choose{" "}
                <strong className="font-semibold text-slate-900">Add to Home Screen</strong>.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Mobile Feedback Link (shown in TopBar on sm+) */}
      {feedbackUrl && (
        <section className="border-t border-slate-200 pt-5 sm:hidden">
          <a
            href={feedbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            <span className="inline-flex items-center gap-2">
              <MessageSquarePlus className="h-4 w-4 text-slate-500" />
              <span>Send Beta Feedback</span>
            </span>
            <span className="text-[11px] font-normal text-slate-400">↗</span>
          </a>
        </section>
      )}
    </ModalShell>
  );
}
