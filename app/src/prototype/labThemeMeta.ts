/**
 * THROWAWAY PROTOTYPE — Style-aware Lab theme preview swatches & descriptions per #48.
 * Original uses THEMES from settingsStore.tsx untouched.
 */
import type { AccentId, ThemeId } from "../state/settingsStore";

export interface LabThemePreview {
  /** [header, canvas, surface, accent] */
  swatches: readonly [string, string, string, string];
  description: string;
}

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

export const LAB_ACCENT_SWATCHES: Readonly<Record<AccentId, { fill: string; darkText: string }>> = {
  default: { fill: "linear-gradient(135deg, #4f46e5, #047857)", darkText: "#99a3fc" },
  indigo: { fill: "#4f46e5", darkText: "#99a3fc" },
  crimson: { fill: "#c81e1e", darkText: "#fa8585" },
  emerald: { fill: "#047857", darkText: "#34d399" },
  amber: { fill: "#b45309", darkText: "#fbbf24" },
  violet: { fill: "#7c3aed", darkText: "#cb98fd" },
  sky: { fill: "#0369a1", darkText: "#38bdf8" },
};
