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

export type AccentId =
  | "default"
  | "indigo"
  | "crimson"
  | "emerald"
  | "amber"
  | "violet"
  | "sky";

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
  followSystem: boolean;
  showLeagueBosses: boolean;
  showStoryBattles: boolean;
  promptBossVictoryTeam: boolean;
}

export const THEMES: readonly ThemeDefinition[] = [
  // Light themes (4)
  {
    id: "classic",
    name: "Classic Slate",
    mode: "light",
    tag: "Default",
    description: "Crisp light canvas with LockeLab's signature dark navy header.",
    swatches: ["#161e2e", "#f1f5f9", "#ffffff", "#4f46e5"],
  },
  {
    id: "pokedex",
    name: "Pokédex Crimson",
    mode: "light",
    tag: "Themed",
    description: "Classic crimson header with warm off-white cards.",
    swatches: ["#991b1b", "#f8f4f4", "#ffffff", "#dc2626"],
  },
  {
    id: "emerald",
    name: "Hoenn Emerald",
    mode: "light",
    tag: "Themed",
    description: "Deep pine header paired with fresh mint-tinted surfaces.",
    swatches: ["#0f3d2e", "#eef5f1", "#ffffff", "#059669"],
  },
  {
    id: "warm",
    name: "Silph Warm Paper",
    mode: "light",
    tag: "Light",
    description: "Soft sepia paper palette to reduce bright-white eye strain.",
    swatches: ["#2c2620", "#f4efe6", "#fffdf9", "#b45309"],
  },
  // Dark themes (8)
  {
    id: "midnight",
    name: "Midnight Navy",
    mode: "dark",
    tag: "Slate Dark",
    description: "Low-glare navy slate surfaces tuned for late-night runs.",
    swatches: ["#080d19", "#0b1120", "#131c31", "#6366f1"],
  },
  {
    id: "graphite",
    name: "Charcoal Graphite",
    mode: "dark",
    tag: "Neutral Dark",
    description: "Clean neutral charcoal dark mode with crisp blue accents.",
    swatches: ["#0d0e11", "#121316", "#1b1d22", "#3b82f6"],
  },
  {
    id: "oled",
    name: "OLED Obsidian",
    mode: "dark",
    tag: "High Contrast",
    description: "True-black background with crisp borders and sky accents.",
    swatches: ["#000000", "#05070a", "#0e1219", "#38bdf8"],
  },
  {
    id: "gengar",
    name: "Gengar Dusk",
    mode: "dark",
    tag: "Plum & Violet",
    description: "Deep shadow-plum surfaces with glowing violet accents.",
    swatches: ["#0d0a14", "#13101c", "#1c1729", "#a855f7"],
  },
  {
    id: "rocket",
    name: "Rocket Carbon",
    mode: "dark",
    tag: "Carbon & Red",
    description: "Matte carbon surfaces accented with sharp crimson highlights.",
    swatches: ["#0a0a0c", "#111113", "#19191d", "#ef4444"],
  },
  {
    id: "viridian",
    name: "Viridian Canopy",
    mode: "dark",
    tag: "Pine & Emerald",
    description: "Deep forest-pine dark mode with soothing emerald accents.",
    swatches: ["#070e0c", "#0b1411", "#12201b", "#10b981"],
  },
  {
    id: "nord",
    name: "Nordic Frost",
    mode: "dark",
    tag: "Steel Blue",
    description: "Soft arctic steel-blue surfaces with cool frost highlights.",
    swatches: ["#191e28", "#1e2430", "#262e3d", "#88c0d0"],
  },
  {
    id: "espresso",
    name: "Amber Espresso",
    mode: "dark",
    tag: "Warm Dark",
    description: "Warm espresso dark palette with zero blue-light glare.",
    swatches: ["#100e0b", "#161310", "#211c17", "#d97706"],
  },
];

export const THEME_MAP: Readonly<Record<ThemeId, ThemeDefinition>> =
  Object.fromEntries(THEMES.map((t) => [t.id, t])) as Record<
    ThemeId,
    ThemeDefinition
  >;

export const ACCENTS: readonly AccentDefinition[] = [
  {
    id: "default",
    label: "Theme Default",
    swatch: "linear-gradient(135deg, #4f46e5, #059669)",
  },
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
  followSystem: false,
  showLeagueBosses: false,
  showStoryBattles: false,
  promptBossVictoryTeam: true,
};

const VALID_THEME_IDS: ReadonlySet<string> = new Set(THEMES.map((t) => t.id));
const VALID_ACCENT_IDS: ReadonlySet<string> = new Set(ACCENTS.map((a) => a.id));

export function parsePersistedSettings(raw: string | null): UserSettingsV1 {
  if (!raw) {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { ...DEFAULT_SETTINGS };
    }
    const theme =
      typeof parsed.theme === "string" && VALID_THEME_IDS.has(parsed.theme)
        ? (parsed.theme as ThemeId)
        : DEFAULT_SETTINGS.theme;
    const accent =
      typeof parsed.accent === "string" && VALID_ACCENT_IDS.has(parsed.accent)
        ? (parsed.accent as AccentId)
        : DEFAULT_SETTINGS.accent;
    const density: UiDensity =
      parsed.density === "compact" ? "compact" : "comfortable";
    const runLayout: RunLayoutMode =
      parsed.runLayout === "stacked" ? "stacked" : "parallel";
    const followSystem = Boolean(parsed.followSystem);
    const showLeagueBosses = Boolean(parsed.showLeagueBosses);
    const showStoryBattles = Boolean(parsed.showStoryBattles);
    const promptBossVictoryTeam =
      typeof parsed.promptBossVictoryTeam === "boolean"
        ? parsed.promptBossVictoryTeam
        : DEFAULT_SETTINGS.promptBossVictoryTeam;
    return {
      version: 1,
      theme,
      accent,
      density,
      runLayout,
      followSystem,
      showLeagueBosses,
      showStoryBattles,
      promptBossVictoryTeam,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function resolveEffectiveTheme(
  settings: UserSettingsV1,
  systemPrefersDark: boolean,
): ThemeId {
  if (!settings.followSystem) {
    return settings.theme;
  }
  const currentDef = THEME_MAP[settings.theme];
  if (systemPrefersDark) {
    return currentDef.mode === "dark" ? settings.theme : "midnight";
  }
  return currentDef.mode === "light" ? settings.theme : "classic";
}

function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applySettingsToDocument(
  settings: UserSettingsV1,
  effectiveTheme: ThemeId,
): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  const def = THEME_MAP[effectiveTheme];
  root.setAttribute("data-theme", effectiveTheme);
  root.setAttribute("data-theme-mode", def.mode);
  root.setAttribute("data-density", settings.density);
  if (settings.accent === "default") {
    root.removeAttribute("data-accent");
  } else {
    root.setAttribute("data-accent", settings.accent);
  }
  root.style.colorScheme = def.mode;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute("content", def.swatches[0]);
  }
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
  setFollowSystem: (followSystem: boolean) => void;
  setShowLeagueBosses: (showLeagueBosses: boolean) => void;
  setShowStoryBattles: (showStoryBattles: boolean) => void;
  setPromptBossVictoryTeam: (promptBossVictoryTeam: boolean) => void;
  resetSettings: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function loadPersistedSettings(): UserSettingsV1 {
  return loadJson(
    SETTINGS_STORAGE_KEY,
    parsePersistedSettings,
    LEGACY_SETTINGS_STORAGE_KEY,
  );
}

export function SettingsProvider({ children }: { children: ReactNode }): ReactElement {
  const [settings, setSettings] = useState<UserSettingsV1>(loadPersistedSettings);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(getSystemPrefersDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent): void => {
      setSystemPrefersDark(event.matches);
    };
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

  const actions = useMemo(
    () => ({
      setTheme: (theme: ThemeId) =>
        setSettings((prev) => ({
          ...prev,
          theme,
          // Explicitly picking a theme turns off followSystem so the user sees what they clicked
          followSystem: false,
        })),
      setAccent: (accent: AccentId) =>
        setSettings((prev) => ({ ...prev, accent })),
      setDensity: (density: UiDensity) =>
        setSettings((prev) => ({ ...prev, density })),
      setRunLayout: (runLayout: RunLayoutMode) =>
        setSettings((prev) => ({ ...prev, runLayout })),
      setFollowSystem: (followSystem: boolean) =>
        setSettings((prev) => ({ ...prev, followSystem })),
      setShowLeagueBosses: (showLeagueBosses: boolean) =>
        setSettings((prev) => ({ ...prev, showLeagueBosses })),
      setShowStoryBattles: (showStoryBattles: boolean) =>
        setSettings((prev) => ({ ...prev, showStoryBattles })),
      setPromptBossVictoryTeam: (promptBossVictoryTeam: boolean) =>
        setSettings((prev) => ({ ...prev, promptBossVictoryTeam })),
      resetSettings: () => setSettings({ ...DEFAULT_SETTINGS }),
    }),
    [],
  );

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

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  );
}

export function useSettingsStore(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error("useSettingsStore must be used within a SettingsProvider");
  }
  return ctx;
}
