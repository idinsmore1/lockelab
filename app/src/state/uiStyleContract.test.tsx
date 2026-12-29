// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  LEGACY_SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SettingsProvider,
  THEMES,
  applySettingsToDocument,
  parsePersistedSettings,
  resolveEffectiveTheme,
  resolveThemeColor,
  useSettingsStore,
  type ThemeId,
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
  let metaThemeColor = "#f6f8fb";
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

describe("Settings contract (unified UI style)", () => {
  it("ignores legacy persisted uiStyle keys while preserving all other preferences", () => {
    const parsedOriginal = parsePersistedSettings(
      JSON.stringify({ version: 1, theme: "warm", accent: "crimson", density: "compact", uiStyle: "original" }),
    );
    expect("uiStyle" in parsedOriginal).toBe(false);
    expect(parsedOriginal.theme).toBe("warm");
    expect(parsedOriginal.accent).toBe("crimson");
    expect(parsedOriginal.density).toBe("compact");

    const parsedEmpty = parsePersistedSettings(null);
    expect(parsedEmpty).toEqual(DEFAULT_SETTINGS);
  });

  it("always applies data-ui-style='lab' and theme-accurate <meta name='theme-color'>", () => {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }

    applySettingsToDocument(DEFAULT_SETTINGS, "classic");
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");
    expect(meta.getAttribute("content")).toBe("#f6f8fb");

    applySettingsToDocument(DEFAULT_SETTINGS, "warm");
    expect(meta.getAttribute("content")).toBe("#f5efe4");

    applySettingsToDocument(DEFAULT_SETTINGS, "oled");
    expect(meta.getAttribute("content")).toBe("#000000");
  });
});

describe("pre-paint theme-init.js <-> settingsStore sync", () => {
  it("writes data-ui-style='lab' and theme-color even when localStorage is empty", () => {
    const boot = runThemeInitScript({ storage: {} });
    expect(boot.attrs["data-ui-style"]).toBe("lab");
    expect(boot.attrs["data-theme"]).toBe("classic");
    expect(boot.attrs["data-theme-mode"]).toBe("light");
    expect(boot.attrs["data-density"]).toBe("comfortable");
    expect(boot.colorScheme).toBe("light");
    expect(boot.metaThemeColor).toBe(resolveThemeColor("classic"));
  });

  it("matches settingsStore theme-color across all 12 themes even if legacy uiStyle='original' is stored", () => {
    for (const theme of THEMES) {
      const raw = JSON.stringify({
        version: 1,
        theme: theme.id,
        accent: "crimson",
        density: "compact",
        followSystem: false,
        uiStyle: "original",
      });
      const boot = runThemeInitScript({
        storage: { [SETTINGS_STORAGE_KEY]: raw },
      });
      expect(boot.attrs["data-ui-style"]).toBe("lab");
      expect(boot.attrs["data-theme"]).toBe(theme.id);
      expect(boot.attrs["data-theme-mode"]).toBe(theme.mode);
      expect(boot.attrs["data-density"]).toBe("compact");
      expect(boot.attrs["data-accent"]).toBe("crimson");
      expect(boot.metaThemeColor).toBe(resolveThemeColor(theme.id as ThemeId));
    }
  });

  it("falls back to legacy catchem:settings:v1 and honors followSystem in pre-paint bootstrap", () => {
    const raw = JSON.stringify({
      version: 1,
      theme: "classic",
      followSystem: true,
    });
    const darkBoot = runThemeInitScript({
      storage: { [LEGACY_SETTINGS_STORAGE_KEY]: raw },
      prefersDark: true,
    });
    const expectedTheme = resolveEffectiveTheme(parsePersistedSettings(raw), true);
    expect(darkBoot.attrs["data-theme"]).toBe(expectedTheme);
    expect(darkBoot.attrs["data-ui-style"]).toBe("lab");
    expect(darkBoot.metaThemeColor).toBe(resolveThemeColor(expectedTheme));
  });
});

describe("SettingsProvider persistence cleanup", () => {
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

  it("drops any leftover uiStyle='original' key on mount and keeps data-ui-style='lab'", () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ version: 1, theme: "emerald", uiStyle: "original" }),
    );
    let latestStore: ReturnType<typeof useSettingsStore> | null = null;

    function Probe() {
      latestStore = useSettingsStore();
      return null;
    }

    act(() => {
      root.render(
        <SettingsProvider>
          <Probe />
        </SettingsProvider>,
      );
    });

    const saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in saved).toBe(false);
    expect(saved.theme).toBe("emerald");
    expect(latestStore!.effectiveTheme).toBe("emerald");
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");

    act(() => {
      latestStore!.resetSettings();
    });
    const resetSaved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in resetSaved).toBe(false);
    expect(resetSaved.theme).toBe("classic");
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");
  });
});
