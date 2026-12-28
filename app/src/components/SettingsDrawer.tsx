import { useRef, useState, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { Check, ChevronRight, Download, FilePenLine, MessageSquarePlus, Monitor, Moon, RotateCcw, Share, Smartphone, Sparkles, Sun, Upload, type LucideIcon } from "lucide-react";
import { GITHUB_REPO_URL, KOFI_URL } from "../data/feedback";
import { LATEST_WHATS_NEW } from "../data/whatsNew";
import { usePwaInstall } from "../hooks/usePwaInstall";
import {
  ACCENTS,
  LAB_THEME_PREVIEWS,
  THEMES,
  useSettingsStore,
  useUiStyle,
  type ThemeDefinition,
  type ThemeMode,
  type UiDensity,
} from "../state/settingsStore";
import { LegalLinks } from "./Footer";
import type { LegalSection } from "./LegalModal";
import { ModalShell } from "./ModalShell";
import type { WorkspaceMode } from "./TopBar";
import { FOCUS_RING, ToggleSwitch } from "./ui";

export interface SettingsDrawerProps {
  isOpen: boolean;
  feedbackUrl?: string;
  workspaceMode?: WorkspaceMode;
  onGoToEditor?: () => void;
  onExportRun?: () => void;
  onExportAllRuns?: () => void;
  onImportRunFile?: (file: File) => void;
  onOpenWhatsNew?: () => void;
  onOpenLegal?: (section?: LegalSection) => void;
  runCount?: number;
  onClose: () => void;
}
type ThemeFilter = "all" | ThemeMode;

const DENSITY_OPTIONS: Array<{ id: UiDensity; label: string; description: string }> = [
  { id: "comfortable", label: "Comfortable", description: "Default generous spacing" },
  { id: "compact", label: "Compact", description: "High-density rows & slim bars" },
];
const ACTIVE_CARD = "border border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]";
const IDLE_CARD = "ce-sheet hover:bg-slate-50 lab:hover:bg-ce-well";
const SECTION_BORDER = "border-slate-200 lab:border-ce-border";
const TEXT_PRIMARY = "text-slate-900 lab:text-ce-text";
const TEXT_MUTED = "text-slate-500 lab:text-ce-text-muted";

function SectionHead({ title, subtitle }: { title: string; subtitle: string }): ReactElement {
  return (
    <div>
      <h3 className={`text-xs font-semibold tracking-wider uppercase ${TEXT_MUTED}`}>{title}</h3>
      <p className={`mt-0.5 text-xs ${TEXT_MUTED}`}>{subtitle}</p>
    </div>
  );
}

function ThemeCard({ theme, isActive, isLab, onSelect }: { theme: ThemeDefinition; isActive: boolean; isLab: boolean; onSelect: () => void }): ReactElement {
  const labPreview = isLab ? LAB_THEME_PREVIEWS[theme.id] : null;
  const [headerColor, canvasColor, surfaceColor, accentColor] = labPreview ? labPreview.swatches : theme.swatches;
  const description = labPreview && theme.mode === "light" ? labPreview.description : theme.description;
  const isLightLabHeader = isLab && theme.mode === "light";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isActive}
      className={`group relative flex flex-col rounded-xl p-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${
        isActive ? ACTIVE_CARD : `${IDLE_CARD} hover:border-slate-300 lab:hover:border-ce-border`
      }`}
    >
      <div className="mb-2 flex h-12 flex-col overflow-hidden rounded-lg border border-black/10" style={{ backgroundColor: canvasColor }}>
        <div
          className={`flex h-3 items-center justify-between px-1.5 ${isLightLabHeader ? "border-b border-black/5" : ""}`}
          style={{ backgroundColor: headerColor }}
        >
          <span
            className="h-1 w-6 rounded-full"
            style={{ backgroundColor: isLightLabHeader ? "rgba(17,24,39,0.55)" : "rgba(255,255,255,0.75)" }}
          />
          <span className="h-1 w-2.5 rounded-full" style={{ backgroundColor: accentColor }} />
        </div>
        <div className="flex flex-1 gap-1 p-1">
          <div className="flex flex-1 flex-col justify-between rounded-xs border border-black/10 p-1" style={{ backgroundColor: surfaceColor }}>
            <span className="h-1 w-7 rounded-full" style={{ backgroundColor: accentColor }} />
            <span className="h-1 w-10 rounded-full opacity-25" style={{ backgroundColor: theme.mode === "dark" ? "#ffffff" : "#0f172a" }} />
          </div>
          <div className="w-6 rounded-xs border border-black/10" style={{ backgroundColor: surfaceColor }} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-1.5">
        <span className={`truncate text-xs font-semibold ${TEXT_PRIMARY}`}>{theme.name}</span>
        {isActive ? (
          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full lab:rounded-md bg-[var(--ce-accent)] text-white">
            <Check className="h-2.5 w-2.5" />
          </span>
        ) : (
          <span className="hidden sm:inline shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 lab:bg-ce-well lab:text-ce-text-muted">
            {theme.tag}
          </span>
        )}
      </div>
      <p className={`mt-0.5 line-clamp-2 text-[11px] leading-snug ${TEXT_MUTED}`}>{description}</p>
    </button>
  );
}

function UiStylePreviewCard({
  label,
  description,
  badge,
  selected,
  squareCheck = false,
  onSelect,
  preview,
}: {
  label: string;
  description: string;
  badge?: ReactNode;
  selected: boolean;
  squareCheck?: boolean;
  onSelect: () => void;
  preview: ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex flex-col rounded-xl p-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${
        selected ? ACTIVE_CARD : IDLE_CARD
      }`}
    >
      {preview}
      <div className="flex items-center justify-between gap-1">
        <span className={`flex items-center gap-1.5 text-xs font-bold ${TEXT_PRIMARY}`}>
          <span>{label}</span>
          {badge}
        </span>
        {selected && (
          <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center bg-[var(--ce-accent)] text-white ${squareCheck ? "rounded-md" : "rounded-full"}`}>
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
      </div>
      <p className={`mt-0.5 text-[11px] leading-snug ${TEXT_MUTED}`}>{description}</p>
    </button>
  );
}

function SettingToggleRow({ title, description, checked, onChange, icon }: { title: string; description: string; checked: boolean; onChange: (v: boolean) => void; icon?: ReactNode }): ReactElement {
  return (
    <div className="ce-well flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        {icon}
        <div className="min-w-0">
          <div className={`text-xs font-semibold ${TEXT_PRIMARY}`}>{title}</div>
          <div className={`text-[11px] ${TEXT_MUTED}`}>{description}</div>
        </div>
      </div>
      <ToggleSwitch checked={checked} onChange={onChange} />
    </div>
  );
}

export function SettingsDrawer({
  isOpen,
  feedbackUrl,
  workspaceMode,
  onGoToEditor,
  onExportRun,
  onExportAllRuns,
  onImportRunFile,
  onOpenWhatsNew,
  onOpenLegal,
  runCount = 1,
  onClose,
}: SettingsDrawerProps): ReactElement | null {
  const { settings, effectiveTheme, effectiveThemeDef, setTheme, setAccent, setDensity, setFollowSystem, setShowLeagueBosses, setShowStoryBattles, setPromptBossVictoryTeam, setMobileSwipeTabs, resetSettings } = useSettingsStore();
  const { isLab, setUiStyle } = useUiStyle();
  const [filter, setFilter] = useState<ThemeFilter>("all");
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const { canInstall, isInstalled, isIosSafari, isInstalling, promptInstall } = usePwaInstall();

  const handleResetAppearance = (): void => {
    const { showLeagueBosses, showStoryBattles, promptBossVictoryTeam, mobileSwipeTabs } = settings;
    resetSettings();
    if (showLeagueBosses) setShowLeagueBosses(true);
    if (showStoryBattles) setShowStoryBattles(true);
    if (!promptBossVictoryTeam) setPromptBossVictoryTeam(false);
    if (!mobileSwipeTabs) setMobileSwipeTabs(false);
  };

  const lightThemes = THEMES.filter((t) => t.mode === "light");
  const darkThemes = THEMES.filter((t) => t.mode === "dark");
  const filterButtons: Array<{ id: ThemeFilter; label: string; Icon?: LucideIcon }> = [
    { id: "all", label: `All (${THEMES.length})` }, { id: "dark", label: `Dark (${darkThemes.length})`, Icon: Moon }, { id: "light", label: `Light (${lightThemes.length})`, Icon: Sun },
  ];
  const themeGroups: Array<{ mode: ThemeMode; label: string; Icon: LucideIcon; themes: ThemeDefinition[] }> = [
    { mode: "dark", label: "Dark Themes", Icon: Moon, themes: darkThemes }, { mode: "light", label: "Light Themes", Icon: Sun, themes: lightThemes },
  ];

  return (
    <ModalShell
      isOpen={isOpen} onClose={onClose} variant="drawer" escapeOptions={{ exclusive: true }}
      titleId="settings-drawer-title" title="Appearance & Settings" subtitle="Changes preview live and save automatically." closeLabel="Close settings"
      footer={
        <>
          <button type="button" onClick={handleResetAppearance} className={`ce-btn-secondary min-h-[40px] shrink-0 whitespace-nowrap sm:min-h-0 px-2.5 sm:px-3 py-1.5 cursor-pointer ${FOCUS_RING}`}><RotateCcw className="h-3.5 w-3.5 shrink-0" /><span>Reset to Default</span></button>
          <a
            href={KOFI_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex shrink-0 items-center rounded transition opacity-90 hover:opacity-100 ${FOCUS_RING}`}
            aria-label="Support me on Ko-fi"
          >
            <img src="/kofi-button.svg" alt="Support me on Ko-fi" className="h-7 w-auto" />
          </a>
          <button type="button" onClick={onClose} className={`ce-btn-primary min-h-[40px] shrink-0 whitespace-nowrap sm:min-h-0 px-4 py-1.5 cursor-pointer ${FOCUS_RING}`}>Done</button>
        </>
      }
    >
      {(feedbackUrl || onGoToEditor) && (
        <section className="space-y-2.5 md:hidden">
          {feedbackUrl && (
            <a
              href={feedbackUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-semibold text-slate-800 lab:text-ce-text transition ${IDLE_CARD}`}
            >
              <span className="inline-flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-[var(--ce-accent)]" aria-hidden="true" />
                <span>Send Feedback</span>
              </span>
              <span className="text-[11px] font-normal text-slate-400 lab:text-ce-text-muted">↗</span>
            </a>
          )}
          {onGoToEditor && (
            <button
              type="button"
              onClick={() => { onClose(); onGoToEditor(); }}
              className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${FOCUS_RING} ${
                workspaceMode === "editor" ? ACTIVE_CARD : IDLE_CARD
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <FilePenLine className="h-4 w-4 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className={`block text-xs font-semibold ${TEXT_PRIMARY}`}>Save Editor</span>
                  <span className={`block truncate text-[11px] ${TEXT_MUTED}`}>Inspect, edit &amp; sync Pokémon .sav files</span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 lab:text-ce-text-muted" aria-hidden="true" />
            </button>
          )}
        </section>
      )}

      {(onExportRun || onExportAllRuns || onImportRunFile) && (
        <section className={`space-y-2.5 ${(feedbackUrl || onGoToEditor) ? `border-t ${SECTION_BORDER} pt-5 md:border-t-0 md:pt-0` : ""}`}>
          <SectionHead title="Local Backup & Restore" subtitle="Download or restore runs as local JSON backups." />
          <div className="grid grid-cols-2 gap-2">
            {onExportRun && (
              <button type="button" onClick={() => { onExportRun(); onClose(); }} className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-slate-700 lab:text-ce-text transition ${FOCUS_RING} ${IDLE_CARD}`}>
                <Download className={`h-3.5 w-3.5 ${TEXT_MUTED}`} aria-hidden="true" />
                <span>Export run</span>
              </button>
            )}
            {onImportRunFile && (
              <button type="button" onClick={() => importInputRef.current?.click()} className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-slate-700 lab:text-ce-text transition ${FOCUS_RING} ${IDLE_CARD}`}>
                <Upload className={`h-3.5 w-3.5 ${TEXT_MUTED}`} aria-hidden="true" />
                <span>Import run</span>
              </button>
            )}
            {onExportAllRuns && runCount >= 1 && (
              <button type="button" onClick={() => { onExportAllRuns(); onClose(); }} className={`col-span-2 inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-slate-700 lab:text-ce-text transition ${FOCUS_RING} ${IDLE_CARD}`}>
                <Download className={`h-3.5 w-3.5 ${TEXT_MUTED}`} aria-hidden="true" />
                <span>Export all runs ({runCount})</span>
              </button>
            )}
            {onImportRunFile && (
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const f = e.target.files?.[0];
                  if (f) { onImportRunFile(f); onClose(); }
                  e.target.value = "";
                }}
                className="hidden"
                aria-label="Import run JSON file"
              />
            )}
          </div>
        </section>
      )}

      <section className={`space-y-2.5 ${(onExportRun || onExportAllRuns || onImportRunFile) ? `border-t ${SECTION_BORDER} pt-5` : (feedbackUrl || onGoToEditor) ? `border-t ${SECTION_BORDER} pt-5 md:border-t-0 md:pt-0` : ""}`}>
        <SectionHead title="UI Style" subtitle="Switch between LockeLab's tactile Field Notebook style (Lab) and the Original chrome." />
        <div role="group" aria-label="UI Style" className="grid grid-cols-2 gap-2.5">
          <UiStylePreviewCard
            label="Lab"
            selected={isLab}
            squareCheck
            onSelect={() => setUiStyle("lab")}
            badge={
              <span className="inline-flex items-center rounded-md bg-[var(--ce-accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                Beta
              </span>
            }
            description="Tactile paper planes, unified light chrome & refined 12 themes."
            preview={
              <div className="mb-2 flex h-11 flex-col overflow-hidden rounded-lg border border-black/10 bg-[#efe8dc]">
                <div className="flex h-3 items-center justify-between border-b border-[#d3c6b0] bg-[#f5efe4] px-1.5">
                  <span className="h-1 w-6 rounded-full bg-[#251e16]/70" />
                  <span className="h-1 w-3 rounded-full bg-[#b45309]" />
                </div>
                <div className="flex flex-1 gap-1 p-1">
                  <div className="flex-1 rounded-xs border border-[#d3c6b0] bg-[#fffdf7] p-1">
                    <span className="block h-1 w-8 rounded-full bg-[#b45309]" />
                  </div>
                  <div className="w-6 rounded-xs border border-[#d3c6b0] bg-[#fffdf7]" />
                </div>
              </div>
            }
          />

          <UiStylePreviewCard
            label="Original"
            selected={!isLab}
            onSelect={() => setUiStyle("original")}
            description="Baseline LockeLab layout with dark light-mode headers."
            preview={
              <div className="mb-2 flex h-11 flex-col overflow-hidden rounded-lg border border-black/10 bg-[#f1f5f9]">
                <div className="flex h-3 items-center justify-between bg-[#161e2e] px-1.5">
                  <span className="h-1 w-6 rounded-full bg-white/80" />
                  <span className="h-1 w-3 rounded-full bg-[#4f46e5]" />
                </div>
                <div className="flex flex-1 gap-1 p-1">
                  <div className="flex-1 rounded-xs border border-slate-200 bg-white p-1">
                    <span className="block h-1 w-8 rounded-full bg-[#4f46e5]" />
                  </div>
                  <div className="w-6 rounded-xs border border-slate-200 bg-white" />
                </div>
              </div>
            }
          />
        </div>
      </section>

      <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-5`}>
        <SectionHead title="UI Density" subtitle="Compact mode slims the header, Next Boss strip, encounter rows, and sidebar cards to fit more run data on screen." />
        <div role="group" aria-label="UI Density" className="grid grid-cols-2 gap-2">
          {DENSITY_OPTIONS.map((opt) => (
            <button key={opt.id} type="button" onClick={() => setDensity(opt.id)} aria-pressed={settings.density === opt.id} className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${FOCUS_RING} ${settings.density === opt.id ? ACTIVE_CARD : IDLE_CARD}`}>
              <div className={`text-xs font-semibold ${TEXT_PRIMARY}`}>{opt.label}</div>
              <div className={`mt-0.5 text-[11px] ${TEXT_MUTED}`}>{opt.description}</div>
            </button>
          ))}
        </div>
      </section>

      <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-5`}>
        <SectionHead title="Run & Navigation" subtitle="Configure boss victory prompts and mobile tab gestures." />
        <SettingToggleRow title="Boss Victory Team Popup" description="Ask to log the Pokémon used whenever you defeat a boss battle" checked={settings.promptBossVictoryTeam} onChange={setPromptBossVictoryTeam} />
        <SettingToggleRow title="Swipe Between Tabs (Mobile)" description="Swipe left or right on the page to move across open tracker tabs" checked={settings.mobileSwipeTabs} onChange={setMobileSwipeTabs} />
      </section>

      <section className={`space-y-3 border-t ${SECTION_BORDER} pt-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className={`text-xs font-semibold tracking-wider uppercase ${TEXT_MUTED}`}>Color Theme</h3>
          <div role="group" aria-label="Filter themes" className="ce-well inline-flex rounded-lg p-0.5 text-[11px]">
            {filterButtons.map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${FOCUS_RING} ${filter === id ? "bg-[var(--ce-accent)] text-white" : "text-slate-600 hover:text-slate-900 lab:text-ce-text-muted lab:hover:text-ce-text"}`}>{Icon && <Icon className="h-3 w-3" />}<span>{label}</span></button>
            ))}
          </div>
        </div>
        <SettingToggleRow title="Follow System Light/Dark" description="Follows your OS light/dark mode (defaults to Classic Slate / Midnight Navy)" checked={settings.followSystem} onChange={setFollowSystem} icon={<Monitor className={`h-4 w-4 shrink-0 ${TEXT_MUTED}`} />} />
        {themeGroups.filter((g) => filter === "all" || filter === g.mode).map(({ mode, label, Icon, themes }) => (
          <div key={mode} className="space-y-2">
            <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${TEXT_MUTED}`}><Icon className="h-3.5 w-3.5" /><span>{label}</span></div>
            <div className="grid grid-cols-2 gap-2">{themes.map((theme) => <ThemeCard key={theme.id} theme={theme} isActive={effectiveTheme === theme.id} isLab={isLab} onSelect={() => setTheme(theme.id)} />)}</div>
          </div>
        ))}
      </section>

      <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-5`}>
        <SectionHead title="Accent Color" subtitle="Override buttons, links, and active highlights for any theme." />
        <div className="flex flex-wrap gap-1.5">
          {ACCENTS.map((accent) => {
            const selected = settings.accent === accent.id;
            const isDarkMode = effectiveThemeDef.mode === "dark";
            const swatchBg = isLab
              ? isDarkMode
                ? accent.labDarkSwatch
                : accent.labLightSwatch
              : accent.swatch;
            return (
              <button
                key={accent.id}
                type="button"
                onClick={() => setAccent(accent.id)}
                aria-pressed={selected}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${FOCUS_RING} ${
                  selected
                    ? `${ACTIVE_CARD} ${TEXT_PRIMARY}`
                    : `${IDLE_CARD} text-slate-700 lab:text-ce-text`
                }`}
              >
                <span className={`h-3 w-3 shrink-0 rounded-full ring-1 ${isLab && isDarkMode ? "ring-white/25" : "ring-black/15"}`} style={{ background: swatchBg }} /><span>{accent.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {(isInstalled || canInstall || isIosSafari) && (
        <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-5`}>
          <SectionHead title="App" subtitle="Install LockeLab on your device for a standalone window and offline access." />
          {isInstalled ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-3 w-3" aria-hidden="true" /></span>
              <span className="font-medium">Installed as App · Offline ready</span>
            </div>
          ) : canInstall ? (
            <button type="button" disabled={isInstalling} onClick={() => void promptInstall()} className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ce-accent)] bg-[var(--ce-accent)] px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}>
              <span className="inline-flex items-center gap-2"><Download className="h-4 w-4" aria-hidden="true" /><span>{isInstalling ? "Opening install prompt…" : "Install LockeLab"}</span></span>
              <Smartphone className="h-4 w-4 opacity-80" aria-hidden="true" />
            </button>
          ) : (
            <div className="ce-well flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs text-slate-700 lab:text-ce-text-muted">
              <Share className={`mt-0.5 h-4 w-4 shrink-0 ${TEXT_MUTED}`} aria-hidden="true" />
              <p className="leading-relaxed">To install on iOS, tap <strong className={`font-semibold ${TEXT_PRIMARY}`}>Share</strong> in Safari and choose <strong className={`font-semibold ${TEXT_PRIMARY}`}>Add to Home Screen</strong>.</p>
            </div>
          )}
        </section>
      )}
      {onOpenWhatsNew && (
        <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-5`}>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenWhatsNew();
            }}
            className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${FOCUS_RING} ${IDLE_CARD}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Sparkles className="h-4 w-4 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
              <span className="min-w-0">
                <span className={`flex items-center gap-1.5 text-xs font-semibold ${TEXT_PRIMARY}`}>
                  <span>What’s New</span>
                  <span className="inline-flex items-center justify-center rounded-md bg-[var(--ce-accent-soft)] px-1.5 py-1 text-[10px] font-bold leading-none text-[var(--ce-accent)] lab:text-ce-accent-text">
                    v{LATEST_WHATS_NEW.version}
                  </span>
                </span>
                <span className={`block truncate text-[11px] ${TEXT_MUTED}`}>
                  See recent LockeLab improvements &amp; fixes
                </span>
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 lab:text-ce-text-muted" aria-hidden="true" />
          </button>
        </section>
      )}
      {import.meta.env.PROD && (
        <a href="/games/update/" className={`block border-t ${SECTION_BORDER} pt-4 text-sm font-semibold text-indigo-700 hover:text-indigo-900 lab:text-ce-accent-text lab:hover:underline`}>
          Check for updates
        </a>
      )}
      <section className={`space-y-2.5 border-t ${SECTION_BORDER} pt-4 text-xs md:hidden ${TEXT_MUTED}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-slate-600 hover:text-indigo-700 lab:text-ce-text-muted lab:hover:text-ce-accent-text">
            GitHub · idinsmore1
          </a>
          <a href={KOFI_URL} target="_blank" rel="noopener noreferrer" aria-label="Support me on Ko-fi" className="inline-flex shrink-0 items-center">
            <img src="/kofi-button.svg" alt="Support me on Ko-fi" className="h-5 w-auto" />
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          <span>© 2026 LockeLab</span>
          <span aria-hidden="true" className="text-slate-300 lab:text-ce-border">·</span>
          <LegalLinks onOpenLegal={onOpenLegal} />
          <span aria-hidden="true" className="text-slate-300 lab:text-ce-border">·</span>
          <button type="button" onClick={() => { onClose(); onOpenLegal?.("credits"); }} className="cursor-pointer font-medium text-slate-600 hover:text-indigo-700 lab:text-ce-text-muted lab:hover:text-ce-accent-text">Credits</button>
        </div>
      </section>
    </ModalShell>
  );
}
