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
export type UiStyle = "original" | "lab";

// Stage 1 (Opt-in Beta): "original"
// Stage 2 (Default Graduation): "lab"
// Must stay strictly synced between Settings store and app/public/theme-init.js.
export const DEFAULT_UI_STYLE: UiStyle = "original";

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  mode: ThemeMode;
  tag: string;
  description: string;
  /** [header, canvas, surface, accent] swatches for the theme picker preview */
  swatches: readonly [string, string, string, string];
}

export interface LabThemePreview {
  /** [header, canvas, surface, accent] swatches for Lab UI Style preview & theme-color */
  swatches: readonly [string, string, string, string];
  description: string;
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
  /** Intentionally omitted until the user explicitly selects a UI Style. */
  uiStyle?: UiStyle;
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

export const LAB_THEME_PREVIEWS: Readonly<Record<ThemeId, LabThemePreview>> = {
  classic: {
    swatches: ["#f6f8fb", "#eef2f6", "#ffffff", "#4f46e5"],
    description: "Crisp cool-neutral slate paper with unified light chrome and cobalt ink.",
  },
  pokedex: {
    swatches: ["#f9f3f2", "#f5edec", "#fffcfb", "#c81e1e"],
    description: "Restrained rose-tinted light paper with crisp crimson signatures.",
  },
  emerald: {
    swatches: ["#f3f8f4", "#ecf3ee", "#fbfdfb", "#047857"],
    description: "Fresh mint-tinted archival paper with pine-emerald highlights.",
  },
  warm: {
    swatches: ["#f5efe4", "#efe8dc", "#fffdf7", "#b45309"],
    description: "Warm archival sepia notebook paper with espresso ink and amber brass.",
  },
  midnight: {
    swatches: ["#0d1425", "#0b1120", "#162036", "#99a3fc"],
    description: "Deep navy 4-plane dark workspace with luminous indigo accents.",
  },
  graphite: {
    swatches: ["#13151a", "#111317", "#1d2028", "#60a5fa"],
    description: "Neutral charcoal elevation ladder with crisp sky-blue focus.",
  },
  oled: {
    swatches: ["#000000", "#000000", "#0d1118", "#38bdf8"],
    description: "True #000000 OLED canvas and header with high-contrast elevated sheets.",
  },
  gengar: {
    swatches: ["#141020", "#120e1c", "#1f1930", "#cb98fd"],
    description: "Plum-harmonized dark surfaces with luminous violet ink.",
  },
  rocket: {
    swatches: ["#121216", "#101013", "#1c1c22", "#fa8585"],
    description: "Matte carbon surfaces paired with sharp Team Rocket crimson.",
  },
  viridian: {
    swatches: ["#0c1714", "#0a1411", "#152520", "#34d399"],
    description: "Forest-pine dark surfaces with soothing emerald highlights.",
  },
  nord: {
    swatches: ["#1e2430", "#1b202b", "#272f3f", "#88c0d0"],
    description: "Arctic steel-blue surfaces with Nord frost cyan text highlights.",
  },
  espresso: {
    swatches: ["#181310", "#15110e", "#231d18", "#fbbf24"],
    description: "Warm roasted-espresso dark paper with golden amber accents.",
  },
};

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
};

const VALID_THEMES = new Set<string>(THEMES.map((x) => x.id));
const VALID_ACCENTS = new Set<string>(ACCENTS.map((x) => x.id));

export function parsePersistedSettings(raw: string | null): UserSettingsV1 {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const p: unknown = JSON.parse(raw);
    if (!isPlainObject(p)) return { ...DEFAULT_SETTINGS };
    const uiStyle: UiStyle | undefined =
      p.uiStyle === "original" || p.uiStyle === "lab" ? p.uiStyle : undefined;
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
      ...(uiStyle !== undefined ? { uiStyle } : {}),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function resolveEffectiveUiStyle(
  settings: Pick<UserSettingsV1, "uiStyle">,
  defaultUiStyle: UiStyle = DEFAULT_UI_STYLE,
): UiStyle {
  return settings.uiStyle ?? defaultUiStyle;
}

export function resolveThemeColor(effectiveTheme: ThemeId, effectiveUiStyle: UiStyle): string {
  return effectiveUiStyle === "lab"
    ? LAB_THEME_PREVIEWS[effectiveTheme].swatches[0]
    : THEME_MAP[effectiveTheme].swatches[0];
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
  const effectiveUiStyle = resolveEffectiveUiStyle(settings);
  root.setAttribute("data-ui-style", effectiveUiStyle);
  root.setAttribute("data-theme", effectiveTheme);
  root.setAttribute("data-theme-mode", def.mode);
  root.setAttribute("data-density", settings.density);
  if (settings.accent === "default") root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", settings.accent);
  root.style.colorScheme = def.mode;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", resolveThemeColor(effectiveTheme, effectiveUiStyle));
}

export interface UiStyleContextValue {
  effectiveUiStyle: UiStyle;
  isLab: boolean;
  setUiStyle: (style: UiStyle) => void;
}

interface SettingsContextValue {
  settings: UserSettingsV1;
  effectiveTheme: ThemeId;
  effectiveThemeDef: ThemeDefinition;
  effectiveUiStyle: UiStyle;
  isLab: boolean;
  isCompact: boolean;
  setTheme: (theme: ThemeId) => void;
  setAccent: (accent: AccentId) => void;
  setDensity: (density: UiDensity) => void;
  setUiStyle: (style: UiStyle) => void;
  setFollowSystem: (followSystem: boolean) => void;
  setShowLeagueBosses: (showLeagueBosses: boolean) => void;
  setShowStoryBattles: (showStoryBattles: boolean) => void;
  setPromptBossVictoryTeam: (promptBossVictoryTeam: boolean) => void;
  setMobileSwipeTabs: (mobileSwipeTabs: boolean) => void;
  resetSettings: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);
const CompactDensityContext = createContext<boolean>(false);
const UiStyleContext = createContext<UiStyleContextValue>({
  effectiveUiStyle: DEFAULT_UI_STYLE,
  isLab: resolveEffectiveUiStyle({}) === "lab",
  setUiStyle: () => {},
});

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
  const effectiveUiStyle = resolveEffectiveUiStyle(settings);
  const isLab = effectiveUiStyle === "lab";

  useEffect(() => {
    applySettingsToDocument(settings, effectiveTheme);
  }, [settings, effectiveTheme]);

  useEffect(() => {
    saveJson(SETTINGS_STORAGE_KEY, settings);
  }, [settings]);

  const setUiStyle = useCallback(
    (uiStyle: UiStyle) => setSettings((prev) => ({ ...prev, uiStyle })),
    [],
  );

  const actions = useMemo(() => {
    const setField = <K extends keyof UserSettingsV1>(key: K) => (value: UserSettingsV1[K]) =>
      setSettings((prev) => ({ ...prev, [key]: value }));
    return {
      setTheme: (theme: ThemeId) => setSettings((prev) => ({ ...prev, theme, followSystem: false })),
      setAccent: setField("accent"),
      setDensity: setField("density"),
      setUiStyle,
      setFollowSystem: setField("followSystem"),
      setShowLeagueBosses: setField("showLeagueBosses"),
      setShowStoryBattles: setField("showStoryBattles"),
      setPromptBossVictoryTeam: setField("promptBossVictoryTeam"),
      setMobileSwipeTabs: setField("mobileSwipeTabs"),
      resetSettings: () => setSettings({ ...DEFAULT_SETTINGS }),
    };
  }, [setUiStyle]);

  const isCompact = settings.density === "compact";
  const uiStyleValue = useMemo<UiStyleContextValue>(
    () => ({ effectiveUiStyle, isLab, setUiStyle }),
    [effectiveUiStyle, isLab, setUiStyle],
  );

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      effectiveTheme,
      effectiveThemeDef,
      effectiveUiStyle,
      isLab,
      isCompact,
      ...actions,
    }),
    [settings, effectiveTheme, effectiveThemeDef, effectiveUiStyle, isLab, isCompact, actions],
  );

  return (
    <UiStyleContext.Provider value={uiStyleValue}>
      <CompactDensityContext.Provider value={isCompact}>
        <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
      </CompactDensityContext.Provider>
    </UiStyleContext.Provider>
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

export function useUiStyle(): UiStyleContextValue {
  return useContext(UiStyleContext);
}

export function useIsLab(): boolean {
  return useContext(UiStyleContext).isLab;
}
