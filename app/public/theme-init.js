// Applies the saved theme before first paint. Kept as a separate same-origin file
// (not inline) so the Content-Security-Policy in public/_headers can forbid inline scripts.
(function () {
  try {
    var raw = localStorage.getItem("lockelab:settings:v1");
    if (raw === null) {
      raw = localStorage.getItem("catchem:settings:v1");
    }
    if (!raw) return;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    var headerColors = {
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
    var has = Object.prototype.hasOwnProperty;
    var theme = typeof parsed.theme === "string" && (has.call(darkThemes, parsed.theme) || has.call(lightThemes, parsed.theme))
      ? parsed.theme
      : "classic";
    if (parsed.followSystem && window.matchMedia) {
      var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      if (prefersDark && !darkThemes[theme]) theme = "midnight";
      if (!prefersDark && !lightThemes[theme]) theme = "classic";
    }
    var mode = darkThemes[theme] ? "dark" : "light";
    var root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-theme-mode", mode);
    root.setAttribute("data-density", parsed.density === "compact" ? "compact" : "comfortable");
    if (typeof parsed.accent === "string" && parsed.accent !== "default") {
      root.setAttribute("data-accent", parsed.accent);
    }
    root.style.colorScheme = mode;
    var themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && headerColors[theme]) {
      themeMeta.setAttribute("content", headerColors[theme]);
    }
  } catch (e) {}
})();
