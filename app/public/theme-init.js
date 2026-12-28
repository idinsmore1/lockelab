// Applies the saved UI Style and theme before first paint. Kept as a separate same-origin file
// (not inline) so the Content-Security-Policy in public/_headers can forbid inline scripts.
// DEFAULT_UI_STYLE and both styles' headerColors maps must stay strictly synced with settingsStore.tsx.
(function () {
  try {
    var DEFAULT_UI_STYLE = "original";
    var originalHeaderColors = {
      classic: "#161e2e",
      pokedex: "#991b1b",
      emerald: "#0f3d2e",
      warm: "#2c2620",
      midnight: "#080d19",
      graphite: "#0d0e11",
      oled: "#000000",
      gengar: "#0d0a14",
      rocket: "#0a0a0c",
      viridian: "#070e0c",
      nord: "#191e28",
      espresso: "#100e0b"
    };
    var labHeaderColors = {
      classic: "#f6f8fb",
      pokedex: "#f9f3f2",
      emerald: "#f3f8f4",
      warm: "#f5efe4",
      midnight: "#0d1425",
      graphite: "#13151a",
      oled: "#000000",
      gengar: "#141020",
      rocket: "#121216",
      viridian: "#0c1714",
      nord: "#1e2430",
      espresso: "#181310"
    };
    var darkThemes = {
      midnight: 1,
      graphite: 1,
      oled: 1,
      gengar: 1,
      rocket: 1,
      viridian: 1,
      nord: 1,
      espresso: 1
    };
    var lightThemes = {
      classic: 1,
      pokedex: 1,
      emerald: 1,
      warm: 1
    };

    var parsed = null;
    try {
      var raw = localStorage.getItem("lockelab:settings:v1");
      if (raw === null) {
        raw = localStorage.getItem("catchem:settings:v1");
      }
      if (raw) {
        var candidate = JSON.parse(raw);
        if (candidate && typeof candidate === "object") {
          parsed = candidate;
        }
      }
    } catch (storageErr) {}

    var has = Object.prototype.hasOwnProperty;
    var uiStyle =
      parsed && (parsed.uiStyle === "original" || parsed.uiStyle === "lab")
        ? parsed.uiStyle
        : DEFAULT_UI_STYLE;
    var theme =
      parsed &&
      typeof parsed.theme === "string" &&
      (has.call(darkThemes, parsed.theme) || has.call(lightThemes, parsed.theme))
        ? parsed.theme
        : "classic";
    if (parsed && parsed.followSystem && window.matchMedia) {
      var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      if (prefersDark && !darkThemes[theme]) theme = "midnight";
      if (!prefersDark && !lightThemes[theme]) theme = "classic";
    }
    var mode = darkThemes[theme] ? "dark" : "light";
    var root = document.documentElement;
    root.setAttribute("data-ui-style", uiStyle);
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-theme-mode", mode);
    root.setAttribute("data-density", parsed && parsed.density === "compact" ? "compact" : "comfortable");
    if (parsed && typeof parsed.accent === "string" && parsed.accent !== "default") {
      root.setAttribute("data-accent", parsed.accent);
    } else {
      root.removeAttribute("data-accent");
    }
    root.style.colorScheme = mode;
    var headerColors = uiStyle === "lab" ? labHeaderColors : originalHeaderColors;
    var themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && headerColors[theme]) {
      themeMeta.setAttribute("content", headerColors[theme]);
    }
  } catch (e) {}
})();
