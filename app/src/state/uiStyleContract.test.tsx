// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  DEFAULT_UI_STYLE,
  LEGACY_SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SettingsProvider,
  THEMES,
  applySettingsToDocument,
  parsePersistedSettings,
  resolveEffectiveTheme,
  resolveEffectiveUiStyle,
  resolveThemeColor,
  useIsLab,
  useSettingsStore,
  useUiStyle,
  type ThemeId,
  type UiStyle,
  type UserSettingsV1,
} from "./settingsStore";

const THEME_INIT_PATH = path.resolve(__dirname, "../../public/theme-init.js");

function runThemeInitScript(options: {
  storage?: Record<string, string>;
  prefersDark?: boolean;
}): {
  attrs: Record<string, string>;
  colorScheme: string;
  metaThemeColor: string;
} {
  const attrs: Record<string, string> = {};
  let metaThemeColor = "#161e2e";
  const rootStyle = { colorScheme: "" };
  const store = new Map<string, string>(Object.entries(options.storage ?? {}));

  const sandbox = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
    },
    window: {
      matchMedia: (query: string) => ({
        matches: query.includes("dark") ? Boolean(options.prefersDark) : false,
      }),
    },
    document: {
      documentElement: {
        setAttribute: (name: string, val: string) => {
          attrs[name] = String(val);
        },
        removeAttribute: (name: string) => {
          delete attrs[name];
        },
        style: rootStyle,
      },
      querySelector: (sel: string) => {
        if (sel === 'meta[name="theme-color"]') {
          return {
            setAttribute: (name: string, val: string) => {
              if (name === "content") metaThemeColor = String(val);
            },
          };
        }
        return null;
      },
    },
  };

  const code = readFileSync(THEME_INIT_PATH, "utf8");
  vm.runInNewContext(code, sandbox);

  return {
    attrs,
    colorScheme: rootStyle.colorScheme,
    metaThemeColor,
  };
}

describe("UI Style settings contract & graduation lifecycle", () => {
  it("omits uiStyle by default and resolves unset uiStyle via DEFAULT_UI_STYLE", () => {
    expect(DEFAULT_UI_STYLE).toBe("original");
    expect("uiStyle" in DEFAULT_SETTINGS).toBe(false);
    expect(DEFAULT_SETTINGS.uiStyle).toBeUndefined();

    const parsedEmpty = parsePersistedSettings(null);
    expect("uiStyle" in parsedEmpty).toBe(false);
    expect(resolveEffectiveUiStyle(parsedEmpty)).toBe(DEFAULT_UI_STYLE);
    expect(resolveEffectiveUiStyle(parsedEmpty, "lab")).toBe("lab");
  });

  it("preserves explicit 'original' or 'lab' selections across default graduation while rejecting invalid values", () => {
    const explicitOriginal = parsePersistedSettings(
      JSON.stringify({ version: 1, theme: "classic", uiStyle: "original" }),
    );
    expect(explicitOriginal.uiStyle).toBe("original");
    // Even after Stage 2 flips default to "lab", explicit "original" stays "original"
    expect(resolveEffectiveUiStyle(explicitOriginal, "lab")).toBe("original");

    const explicitLab = parsePersistedSettings(
      JSON.stringify({ version: 1, theme: "warm", uiStyle: "lab" }),
    );
    expect(explicitLab.uiStyle).toBe("lab");
    expect(resolveEffectiveUiStyle(explicitLab, "original")).toBe("lab");

    const invalidStyle = parsePersistedSettings(
      JSON.stringify({ version: 1, theme: "classic", uiStyle: "futuristic" }),
    );
    expect("uiStyle" in invalidStyle).toBe(false);
    expect(invalidStyle.uiStyle).toBeUndefined();
  });

  it("applies data-ui-style and style-aware <meta name='theme-color'> via applySettingsToDocument", () => {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }

    const passiveSettings: UserSettingsV1 = { ...DEFAULT_SETTINGS };
    applySettingsToDocument(passiveSettings, "classic");
    expect(document.documentElement.getAttribute("data-ui-style")).toBe(DEFAULT_UI_STYLE);
    expect(meta.getAttribute("content")).toBe("#161e2e");

    const labSettings: UserSettingsV1 = { ...DEFAULT_SETTINGS, uiStyle: "lab" };
    applySettingsToDocument(labSettings, "classic");
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");
    expect(meta.getAttribute("content")).toBe("#f6f8fb");

    applySettingsToDocument(labSettings, "warm");
    expect(meta.getAttribute("content")).toBe("#f5efe4");

    applySettingsToDocument(labSettings, "oled");
    expect(meta.getAttribute("content")).toBe("#000000");
  });
});

describe("pre-paint theme-init.js <-> settingsStore sync", () => {
  it("writes explicit data-ui-style and style-aware theme-color even when localStorage is empty", () => {
    const boot = runThemeInitScript({ storage: {} });
    expect(boot.attrs["data-ui-style"]).toBe(DEFAULT_UI_STYLE);
    expect(boot.attrs["data-theme"]).toBe("classic");
    expect(boot.attrs["data-theme-mode"]).toBe("light");
    expect(boot.attrs["data-density"]).toBe("comfortable");
    expect(boot.colorScheme).toBe("light");
    expect(boot.metaThemeColor).toBe(resolveThemeColor("classic", DEFAULT_UI_STYLE));
  });

  it("matches settingsStore DEFAULT_UI_STYLE and theme-color across all 12 themes in both Original and Lab", () => {
    const styles: UiStyle[] = ["original", "lab"];
    for (const uiStyle of styles) {
      for (const theme of THEMES) {
        const raw = JSON.stringify({
          version: 1,
          theme: theme.id,
          accent: "crimson",
          density: "compact",
          followSystem: false,
          uiStyle,
        });
        const boot = runThemeInitScript({
          storage: { [SETTINGS_STORAGE_KEY]: raw },
        });
        expect(boot.attrs["data-ui-style"]).toBe(uiStyle);
        expect(boot.attrs["data-theme"]).toBe(theme.id);
        expect(boot.attrs["data-theme-mode"]).toBe(theme.mode);
        expect(boot.attrs["data-density"]).toBe("compact");
        expect(boot.attrs["data-accent"]).toBe("crimson");
        expect(boot.metaThemeColor).toBe(resolveThemeColor(theme.id as ThemeId, uiStyle));
      }
    }
  });

  it("falls back to legacy catchem:settings:v1 and honors followSystem in pre-paint bootstrap", () => {
    const raw = JSON.stringify({
      version: 1,
      theme: "classic",
      followSystem: true,
      uiStyle: "lab",
    });
    const darkBoot = runThemeInitScript({
      storage: { [LEGACY_SETTINGS_STORAGE_KEY]: raw },
      prefersDark: true,
    });
    const expectedTheme = resolveEffectiveTheme(parsePersistedSettings(raw), true);
    expect(darkBoot.attrs["data-theme"]).toBe(expectedTheme);
    expect(darkBoot.attrs["data-ui-style"]).toBe("lab");
    expect(darkBoot.metaThemeColor).toBe(resolveThemeColor(expectedTheme, "lab"));
  });
});

describe("SettingsProvider UiStyleContext, persistence omission, and Reset to Default", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("keeps uiStyle omitted in persisted JSON until setUiStyle is called, updates hooks live, and clears on resetSettings", () => {
    let latestStore: ReturnType<typeof useSettingsStore> | null = null;
    let latestUiStyleCtx: ReturnType<typeof useUiStyle> | null = null;
    let latestIsLab = false;

    function Probe() {
      latestStore = useSettingsStore();
      latestUiStyleCtx = useUiStyle();
      latestIsLab = useIsLab();
      return null;
    }

    act(() => {
      root.render(
        <SettingsProvider>
          <Probe />
        </SettingsProvider>,
      );
    });

    // Passive mount must NOT write uiStyle into localStorage
    const initialSaved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in initialSaved).toBe(false);
    expect(latestUiStyleCtx!.effectiveUiStyle).toBe("original");
    expect(latestUiStyleCtx!.isLab).toBe(false);
    expect(latestIsLab).toBe(false);
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("original");

    // Opt into Lab
    act(() => {
      latestUiStyleCtx!.setUiStyle("lab");
    });
    const labSaved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect(labSaved.uiStyle).toBe("lab");
    expect(latestUiStyleCtx!.effectiveUiStyle).toBe("lab");
    expect(latestUiStyleCtx!.isLab).toBe(true);
    expect(latestIsLab).toBe(true);
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");

    // Explicit opt-back into Original persists "original" so graduation won't override it
    act(() => {
      latestStore!.setUiStyle("original");
    });
    const origSaved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect(origSaved.uiStyle).toBe("original");
    expect(latestUiStyleCtx!.effectiveUiStyle).toBe("original");
    expect(latestIsLab).toBe(false);

    // Reset to Default clears uiStyle back to unset
    act(() => {
      latestStore!.resetSettings();
    });
    const resetSaved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in resetSaved).toBe(false);
    expect(latestStore!.settings.uiStyle).toBeUndefined();
    expect(latestUiStyleCtx!.effectiveUiStyle).toBe(DEFAULT_UI_STYLE);
  });
});
