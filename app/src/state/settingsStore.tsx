import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { isPlainObject } from "./guards";
import { loadJson, saveJson } from "./storage";

export const SETTINGS_STORAGE_KEY = "lockelab:settings:v1";
export const LEGACY_SETTINGS_STORAGE_KEY = "catchem:settings:v1";

export type ThemeMode = "light" | "dark";
export type LightThemeId = "classic" | "pokedex" | "emerald" | "warm";
export type DarkThemeId =
  | "midnight"
  | "graphite"
  | "oled"
  | "gengar"
  | "rocket"
  | "viridian"
  | "nord"
  | "espresso";
export type ThemeId = LightThemeId | DarkThemeId;
export type AccentId = "default" | "indigo" | "crimson" | "emerald" | "amber" | "violet" | "sky";
export type UiDensity = "comfortable" | "compact";
export type RunLayoutMode = "stacked" | "parallel";

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  mode: ThemeMode;
  tag: string;
  description: string;
  /** [header, canvas, surface, accent] swatches for the theme picker preview */
  swatches: readonly [string, string, string, string];
}

export interface AccentDefinition {
  id: AccentId;
  label: string;
  swatch: string;
}

export interface UserSettingsV1 {
  version: 1;
  theme: ThemeId;
  accent: AccentId;
  density: UiDensity;
  runLayout: RunLayoutMode;
  unifiedRunTab: boolean;
  followSystem: boolean;
  showLeagueBosses: boolean;
  showStoryBattles: boolean;
  promptBossVictoryTeam: boolean;
  mobileSwipeTabs: boolean;
}

const t = (
  id: ThemeId,
  name: string,
  mode: ThemeMode,
  tag: string,
  description: string,
  swatches: readonly [string, string, string, string],
): ThemeDefinition => ({ id, name, mode, tag, description, swatches });

export const THEMES: readonly ThemeDefinition[] = [
  t("classic", "Classic Slate", "light", "Default", "Crisp light canvas with LockeLab's signature dark navy header.", ["#161e2e", "#f1f5f9", "#ffffff", "#4f46e5"]),
  t("pokedex", "Pokédex Crimson", "light", "Themed", "Classic crimson header with warm off-white cards.", ["#991b1b", "#f8f4f4", "#ffffff", "#dc2626"]),
  t("emerald", "Hoenn Emerald", "light", "Themed", "Deep pine header paired with fresh mint-tinted surfaces.", ["#0f3d2e", "#eef5f1", "#ffffff", "#059669"]),
  t("warm", "Silph Warm Paper", "light", "Light", "Soft sepia paper palette to reduce bright-white eye strain.", ["#2c2620", "#f4efe6", "#fffdf9", "#b45309"]),
  t("midnight", "Midnight Navy", "dark", "Slate Dark", "Low-glare navy slate surfaces tuned for late-night runs.", ["#080d19", "#0b1120", "#131c31", "#6366f1"]),
  t("graphite", "Charcoal Graphite", "dark", "Neutral Dark", "Clean neutral charcoal dark mode with crisp blue accents.", ["#0d0e11", "#121316", "#1b1d22", "#3b82f6"]),
  t("oled", "OLED Obsidian", "dark", "High Contrast", "True-black background with crisp borders and sky accents.", ["#000000", "#05070a", "#0e1219", "#38bdf8"]),
  t("gengar", "Gengar Dusk", "dark", "Plum & Violet", "Deep shadow-plum surfaces with glowing violet accents.", ["#0d0a14", "#13101c", "#1c1729", "#a855f7"]),
  t("rocket", "Rocket Carbon", "dark", "Carbon & Red", "Matte carbon surfaces accented with sharp crimson highlights.", ["#0a0a0c", "#111113", "#19191d", "#ef4444"]),
  t("viridian", "Viridian Canopy", "dark", "Pine & Emerald", "Deep forest-pine dark mode with soothing emerald accents.", ["#070e0c", "#0b1411", "#12201b", "#10b981"]),
  t("nord", "Nordic Frost", "dark", "Steel Blue", "Soft arctic steel-blue surfaces with cool frost highlights.", ["#191e28", "#1e2430", "#262e3d", "#88c0d0"]),
  t("espresso", "Amber Espresso", "dark", "Warm Dark", "Warm espresso dark palette with zero blue-light glare.", ["#100e0b", "#161310", "#211c17", "#d97706"]),
];

export const THEME_MAP: Readonly<Record<ThemeId, ThemeDefinition>> = Object.fromEntries(
  THEMES.map((def) => [def.id, def]),
) as Record<ThemeId, ThemeDefinition>;

export const ACCENTS: readonly AccentDefinition[] = [
  { id: "default", label: "Theme Default", swatch: "linear-gradient(135deg, #4f46e5, #059669)" },
  { id: "indigo", label: "Indigo", swatch: "#4f46e5" },
  { id: "crimson", label: "Crimson", swatch: "#dc2626" },
  { id: "emerald", label: "Emerald", swatch: "#059669" },
  { id: "amber", label: "Amber", swatch: "#d97706" },
  { id: "violet", label: "Violet", swatch: "#7c3aed" },
  { id: "sky", label: "Sky", swatch: "#0284c7" },
];

export const DEFAULT_SETTINGS: UserSettingsV1 = {
  version: 1,
  theme: "classic",
  accent: "default",
  density: "comfortable",
  runLayout: "parallel",
  unifiedRunTab: false,
  followSystem: false,
  showLeagueBosses: false,
  showStoryBattles: false,
  promptBossVictoryTeam: true,
  mobileSwipeTabs: true,
};

const VALID_THEMES = new Set<string>(THEMES.map((x) => x.id));
const VALID_ACCENTS = new Set<string>(ACCENTS.map((x) => x.id));

export function parsePersistedSettings(raw: string | null): UserSettingsV1 {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const p: unknown = JSON.parse(raw);
    if (!isPlainObject(p)) return { ...DEFAULT_SETTINGS };
    return {
      version: 1,
      theme: typeof p.theme === "string" && VALID_THEMES.has(p.theme) ? (p.theme as ThemeId) : DEFAULT_SETTINGS.theme,
      accent: typeof p.accent === "string" && VALID_ACCENTS.has(p.accent) ? (p.accent as AccentId) : DEFAULT_SETTINGS.accent,
      density: p.density === "compact" ? "compact" : "comfortable",
      runLayout: p.runLayout === "stacked" ? "stacked" : "parallel",
      unifiedRunTab:
        typeof p.unifiedRunTab === "boolean"
          ? p.unifiedRunTab
          : DEFAULT_SETTINGS.unifiedRunTab,
      followSystem: Boolean(p.followSystem),
      showLeagueBosses: Boolean(p.showLeagueBosses),
      showStoryBattles: Boolean(p.showStoryBattles),
      promptBossVictoryTeam:
        typeof p.promptBossVictoryTeam === "boolean"
          ? p.promptBossVictoryTeam
          : DEFAULT_SETTINGS.promptBossVictoryTeam,
      mobileSwipeTabs:
        typeof p.mobileSwipeTabs === "boolean"
          ? p.mobileSwipeTabs
          : DEFAULT_SETTINGS.mobileSwipeTabs,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function resolveEffectiveTheme(settings: UserSettingsV1, systemPrefersDark: boolean): ThemeId {
  if (!settings.followSystem) return settings.theme;
  const mode = THEME_MAP[settings.theme].mode;
  return systemPrefersDark
    ? mode === "dark" ? settings.theme : "midnight"
    : mode === "light" ? settings.theme : "classic";
}

function getSystemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function applySettingsToDocument(settings: UserSettingsV1, effectiveTheme: ThemeId): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const def = THEME_MAP[effectiveTheme];
  root.setAttribute("data-theme", effectiveTheme);
  root.setAttribute("data-theme-mode", def.mode);
  root.setAttribute("data-density", settings.density);
  if (settings.accent === "default") root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", settings.accent);
  root.style.colorScheme = def.mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", def.swatches[0]);
}

interface SettingsContextValue {
  settings: UserSettingsV1;
  effectiveTheme: ThemeId;
  effectiveThemeDef: ThemeDefinition;
  isCompact: boolean;
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: AccentId) => void;
  setDensity: (density: UiDensity) => void;
  setRunLayout: (runLayout: RunLayoutMode) => void;
  setUnifiedRunTab: (unifiedRunTab: boolean) => void;
  setFollowSystem: (followSystem: boolean) => void;
  setShowLeagueBosses: (showLeagueBosses: boolean) => void;
  setShowStoryBattles: (showStoryBattles: boolean) => void;
  setPromptBossVictoryTeam: (promptBossVictoryTeam: boolean) => void;
  setMobileSwipeTabs: (mobileSwipeTabs: boolean) => void;
  resetSettings: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function loadPersistedSettings(): UserSettingsV1 {
  return loadJson(SETTINGS_STORAGE_KEY, parsePersistedSettings, LEGACY_SETTINGS_STORAGE_KEY);
}

export function SettingsProvider({ children }: { children: ReactNode }): ReactElement {
  const [settings, setSettings] = useState<UserSettingsV1>(loadPersistedSettings);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(getSystemPrefersDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent): void => setSystemPrefersDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(settings, systemPrefersDark),
    [settings, systemPrefersDark],
  );
  const effectiveThemeDef = THEME_MAP[effectiveTheme];

  useEffect(() => {
    applySettingsToDocument(settings, effectiveTheme);
  }, [settings, effectiveTheme]);

  useEffect(() => {
    saveJson(SETTINGS_STORAGE_KEY, settings);
  }, [settings]);

  const actions = useMemo(() => {
    const setField = <K extends keyof UserSettingsV1>(key: K) => (value: UserSettingsV1[K]) =>
      setSettings((prev) => ({ ...prev, [key]: value }));
    return {
      setTheme: (theme: ThemeId) => setSettings((prev) => ({ ...prev, theme, followSystem: false })),
      setAccent: setField("accent"),
      setDensity: setField("density"),
      setRunLayout: setField("runLayout"),
      setUnifiedRunTab: setField("unifiedRunTab"),
      setFollowSystem: setField("followSystem"),
      setShowLeagueBosses: setField("showLeagueBosses"),
      setShowStoryBattles: setField("showStoryBattles"),
      setPromptBossVictoryTeam: setField("promptBossVictoryTeam"),
      setMobileSwipeTabs: setField("mobileSwipeTabs"),
      resetSettings: () => setSettings({ ...DEFAULT_SETTINGS }),
    };
  }, []);

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      effectiveTheme,
      effectiveThemeDef,
      isCompact: settings.density === "compact",
      ...actions,
    }),
    [settings, effectiveTheme, effectiveThemeDef, actions],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettingsStore(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettingsStore must be used within a SettingsProvider");
  return ctx;
}
