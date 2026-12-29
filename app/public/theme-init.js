// Applies the saved theme before first paint. Kept as a separate same-origin file
// (not inline) so the Content-Security-Policy in public/_headers can forbid inline scripts.
// headerColors must stay strictly synced with THEMES swatches in settingsStore.tsx.
(function () {
  try {
    var headerColors = {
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
    root.setAttribute("data-ui-style", "lab");
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-theme-mode", mode);
    root.setAttribute("data-density", parsed && parsed.density === "compact" ? "compact" : "comfortable");
    if (parsed && typeof parsed.accent === "string" && parsed.accent !== "default") {
      root.setAttribute("data-accent", parsed.accent);
    } else {
      root.removeAttribute("data-accent");
    }
    root.style.colorScheme = mode;
    var themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && headerColors[theme]) {
      themeMeta.setAttribute("content", headerColors[theme]);
    }
  } catch (e) {}
})();
