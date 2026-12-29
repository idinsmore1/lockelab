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
export type CalcRollLedgerStyle = "compact" | "distribution";

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  mode: ThemeMode;
  tag: string;
  description: string;
  /** [header, canvas, surface, accent] swatches for the theme picker preview & theme-color */
  swatches: readonly [string, string, string, string];
}

export interface AccentDefinition {
  id: AccentId;
  label: string;
  swatch: string;
  labLightSwatch: string;
  labDarkSwatch: string;
}

export interface UserSettingsV1 {
  version: 1;
  theme: ThemeId;
  accent: AccentId;
  density: UiDensity;
  followSystem: boolean;
  showLeagueBosses: boolean;
  showStoryBattles: boolean;
  promptBossVictoryTeam: boolean;
  mobileSwipeTabs: boolean;
  calcRollLedgerStyle: CalcRollLedgerStyle;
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
  t("classic", "Classic Slate", "light", "Default", "Crisp cool-neutral slate paper with unified light chrome and cobalt ink.", ["#f6f8fb", "#eef2f6", "#ffffff", "#4f46e5"]),
  t("pokedex", "Pokédex Crimson", "light", "Themed", "Restrained rose-tinted light paper with crisp crimson signatures.", ["#f9f3f2", "#f5edec", "#fffcfb", "#c81e1e"]),
  t("emerald", "Hoenn Emerald", "light", "Themed", "Fresh mint-tinted archival paper with pine-emerald highlights.", ["#f3f8f4", "#ecf3ee", "#fbfdfb", "#047857"]),
  t("warm", "Silph Warm Paper", "light", "Light", "Warm archival sepia notebook paper with espresso ink and amber brass.", ["#f5efe4", "#efe8dc", "#fffdf7", "#b45309"]),
  t("midnight", "Midnight Navy", "dark", "Slate Dark", "Deep navy 4-plane dark workspace with luminous indigo accents.", ["#0d1425", "#0b1120", "#162036", "#99a3fc"]),
  t("graphite", "Charcoal Graphite", "dark", "Neutral Dark", "Neutral charcoal elevation ladder with crisp sky-blue focus.", ["#13151a", "#111317", "#1d2028", "#60a5fa"]),
  t("oled", "OLED Obsidian", "dark", "High Contrast", "True #000000 OLED canvas and header with high-contrast elevated sheets.", ["#000000", "#000000", "#0d1118", "#38bdf8"]),
  t("gengar", "Gengar Dusk", "dark", "Plum & Violet", "Plum-harmonized dark surfaces with luminous violet ink.", ["#141020", "#120e1c", "#1f1930", "#cb98fd"]),
  t("rocket", "Rocket Carbon", "dark", "Carbon & Red", "Matte carbon surfaces paired with sharp Team Rocket crimson.", ["#121216", "#101013", "#1c1c22", "#fa8585"]),
  t("viridian", "Viridian Canopy", "dark", "Pine & Emerald", "Forest-pine dark surfaces with soothing emerald highlights.", ["#0c1714", "#0a1411", "#152520", "#34d399"]),
  t("nord", "Nordic Frost", "dark", "Steel Blue", "Arctic steel-blue surfaces with Nord frost cyan text highlights.", ["#1e2430", "#1b202b", "#272f3f", "#88c0d0"]),
  t("espresso", "Amber Espresso", "dark", "Warm Dark", "Warm roasted-espresso dark paper with golden amber accents.", ["#181310", "#15110e", "#231d18", "#fbbf24"]),
];

export const THEME_MAP: Readonly<Record<ThemeId, ThemeDefinition>> = Object.fromEntries(
  THEMES.map((def) => [def.id, def]),
) as Record<ThemeId, ThemeDefinition>;

export const ACCENTS: readonly AccentDefinition[] = [
  { id: "default", label: "Theme Default", swatch: "linear-gradient(135deg, #4f46e5, #059669)", labLightSwatch: "linear-gradient(135deg, #4f46e5, #047857)", labDarkSwatch: "linear-gradient(135deg, #99a3fc, #34d399)" },
  { id: "indigo", label: "Indigo", swatch: "#4f46e5", labLightSwatch: "#4f46e5", labDarkSwatch: "#99a3fc" },
  { id: "crimson", label: "Crimson", swatch: "#dc2626", labLightSwatch: "#c81e1e", labDarkSwatch: "#fa8585" },
  { id: "emerald", label: "Emerald", swatch: "#059669", labLightSwatch: "#047857", labDarkSwatch: "#34d399" },
  { id: "amber", label: "Amber", swatch: "#d97706", labLightSwatch: "#b45309", labDarkSwatch: "#fbbf24" },
  { id: "violet", label: "Violet", swatch: "#7c3aed", labLightSwatch: "#7c3aed", labDarkSwatch: "#cb98fd" },
  { id: "sky", label: "Sky", swatch: "#0284c7", labLightSwatch: "#0369a1", labDarkSwatch: "#38bdf8" },
];

export const DEFAULT_SETTINGS: UserSettingsV1 = {
  version: 1,
  theme: "classic",
  accent: "default",
  density: "comfortable",
  followSystem: false,
  showLeagueBosses: false,
  showStoryBattles: false,
  promptBossVictoryTeam: true,
  mobileSwipeTabs: true,
  calcRollLedgerStyle: "compact",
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
      calcRollLedgerStyle:
        p.calcRollLedgerStyle === "distribution" ? "distribution" : "compact",
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function resolveThemeColor(effectiveTheme: ThemeId): string {
  return THEME_MAP[effectiveTheme].swatches[0];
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
  root.setAttribute("data-ui-style", "lab");
  root.setAttribute("data-theme", effectiveTheme);
  root.setAttribute("data-theme-mode", def.mode);
  root.setAttribute("data-density", settings.density);
  if (settings.accent === "default") root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", settings.accent);
  root.style.colorScheme = def.mode;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", resolveThemeColor(effectiveTheme));
}

interface SettingsContextValue {
  settings: UserSettingsV1;
  effectiveTheme: ThemeId;
  effectiveThemeDef: ThemeDefinition;
  isCompact: boolean;
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: AccentId) => void;
  setDensity: (density: UiDensity) => void;
  setFollowSystem: (followSystem: boolean) => void;
  setShowLeagueBosses: (showLeagueBosses: boolean) => void;
  setShowStoryBattles: (showStoryBattles: boolean) => void;
  setPromptBossVictoryTeam: (promptBossVictoryTeam: boolean) => void;
  setMobileSwipeTabs: (mobileSwipeTabs: boolean) => void;
  setCalcRollLedgerStyle: (calcRollLedgerStyle: CalcRollLedgerStyle) => void;
  resetSettings: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);
const CompactDensityContext = createContext<boolean>(false);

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
      setFollowSystem: setField("followSystem"),
      setShowLeagueBosses: setField("showLeagueBosses"),
      setShowStoryBattles: setField("showStoryBattles"),
      setPromptBossVictoryTeam: setField("promptBossVictoryTeam"),
      setMobileSwipeTabs: setField("mobileSwipeTabs"),
      setCalcRollLedgerStyle: setField("calcRollLedgerStyle"),
      resetSettings: () => setSettings({ ...DEFAULT_SETTINGS }),
    };
  }, []);

  const isCompact = settings.density === "compact";

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      effectiveTheme,
      effectiveThemeDef,
      isCompact,
      ...actions,
    }),
    [settings, effectiveTheme, effectiveThemeDef, isCompact, actions],
  );

  return (
    <CompactDensityContext.Provider value={isCompact}>
      <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
    </CompactDensityContext.Provider>
  );
}

export function useSettingsStore(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettingsStore must be used within a SettingsProvider");
  return ctx;
}

export function useIsCompact(): boolean {
  return useContext(CompactDensityContext);
}

export function useCalcRollLedgerStyle(): CalcRollLedgerStyle {
  return useContext(SettingsContext)?.settings.calcRollLedgerStyle ?? DEFAULT_SETTINGS.calcRollLedgerStyle;
}
