import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENTS, LAB_THEME_PREVIEWS, THEMES, type AccentId, type ThemeId } from "../state/settingsStore";

const SRC_DIR = path.resolve(__dirname, "..");
const INDEX_CSS_PATH = path.join(SRC_DIR, "index.css");
const LAB_TOKENS_PATH = path.join(SRC_DIR, "styles/lab-tokens.css");
const LAB_COMPONENTS_PATH = path.join(SRC_DIR, "styles/lab-components.css");
const FONTS_DIR = path.join(SRC_DIR, "assets/fonts");
const LATIN_FONT_PATH = path.join(FONTS_DIR, "plus-jakarta-sans-latin-wght-normal.woff2");

const CONTRAST_PLANES = [
  "--ce-bg",
  "--ce-well",
  "--ce-surface",
  "--ce-floating",
  "--ce-header-bg",
] as const;

const CE_PRIMITIVE_NAMES = [
  "ce-sheet",
  "ce-sheet-lab",
  "ce-well",
  "ce-floating",
  "ce-scrim",
  "ce-input",
  "ce-btn-primary",
  "ce-btn-secondary",
  "ce-btn-ghost",
] as const;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Expected opaque 6-digit hex color, got "${hex}"`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(hexToRgb(bgHex));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function expectContrastAcrossPlanes(
  tokens: Record<string, string>,
  fgToken: string,
  minRatio: number,
  contextLabel: string,
): void {
  const fg = tokens[fgToken];
  for (const plane of CONTRAST_PLANES) {
    const bg = tokens[plane];
    const ratio = contrastRatio(fg, bg);
    expect(
      ratio,
      `${contextLabel}: ${fgToken} (${fg}) on ${plane} (${bg}) = ${ratio.toFixed(2)} < ${minRatio}`,
    ).toBeGreaterThanOrEqual(minRatio);
  }
}

interface ParsedCssRule {
  order: number;
  selector: string;
  specificity: number;
  props: Record<string, string>;
}

/**
 * Computes class/attribute/pseudo-class specificity count `(0, b, 0)` for root
 * attribute & `:root` selectors (`:root`, `[data-theme="..."]`, `[data-ui-style="lab"]`, etc.).
 */
function rootSelectorSpecificity(selector: string): number {
  let b = 0;
  if (selector.includes(":root")) b += 1;
  const attrs = selector.match(/\[[^\]]+\]/g);
  if (attrs) b += attrs.length;
  return b;
}

function matchesRootAttrs(selector: string, attrs: Record<string, string | undefined>): boolean {
  // Ignore descendant/element rules (`body`, `kbd`, `.class`, `@font-face`, etc.)
  const clean = selector.trim();
  if (!clean || clean.startsWith("@") || /[\s>+~.]/.test(clean.replace(/\[[^\]]+\]/g, ""))) {
    return false;
  }
  const stripped = clean.replace(/:root/g, "").replace(/\[[^\]]+\]/g, "").trim();
  if (stripped !== "" && stripped !== "html") return false;

  for (const attrMatch of clean.matchAll(/\[([a-z0-9-]+)(?:="([^"]*)")?\]/gi)) {
    const name = attrMatch[1];
    const expected = attrMatch[2];
    const actual = attrs[name];
    if (actual === undefined) return false;
    if (expected !== undefined && actual !== expected) return false;
  }
  return true;
}

function parseCombinedRootTokenRules(combinedCss: string): ParsedCssRule[] {
  const withoutComments = combinedCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: ParsedCssRule[] = [];
  let order = 0;
  // Match non-nested rule blocks
  for (const match of withoutComments.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const selectorGroup = match[1].trim();
    const body = match[2];
    const props: Record<string, string> = {};
    for (const prop of body.matchAll(/(--ce-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      props[prop[1].trim()] = prop[2].trim();
    }
    if (Object.keys(props).length === 0) continue;
    for (const sel of selectorGroup.split(",").map((s) => s.trim()).filter(Boolean)) {
      rules.push({
        order: order++,
        selector: sel,
        specificity: rootSelectorSpecificity(sel),
        props,
      });
    }
  }
  return rules;
}

function resolveCascadeTokens(
  rules: ParsedCssRule[],
  attrs: Record<string, string | undefined>,
): Record<string, string> {
  const matching = rules
    .filter((r) => matchesRootAttrs(r.selector, attrs))
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);

  const resolved: Record<string, string> = {};
  for (const rule of matching) {
    Object.assign(resolved, rule.props);
  }
  return resolved;
}

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkSourceFiles(full));
    } else if (
      (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx")
    ) {
      results.push(full);
    }
  }
  return results;
}

describe("Lab self-hosted font & modular stylesheet isolation", () => {
  it("bundles only the single Latin-only Plus Jakarta Sans Variable WOFF2 (~27 KB) and scopes it under [data-ui-style='lab'] including --font-sans and <kbd>", () => {
    expect(existsSync(LATIN_FONT_PATH)).toBe(true);
    const fontFiles = readdirSync(FONTS_DIR).filter((f) => f.endsWith(".woff2"));
    expect(fontFiles).toEqual(["plus-jakarta-sans-latin-wght-normal.woff2"]);

    const bytes = statSync(LATIN_FONT_PATH).size;
    expect(bytes).toBeGreaterThan(20_000);
    expect(bytes).toBeLessThan(35_000);

    const tokensCss = readFileSync(LAB_TOKENS_PATH, "utf8");
    expect(tokensCss).toContain('font-family: "Plus Jakarta Sans Variable"');
    expect(tokensCss).toContain("plus-jakarta-sans-latin-wght-normal.woff2");
    expect(tokensCss).not.toContain("@fontsource-variable/plus-jakarta-sans");
    expect(tokensCss).toContain("--font-sans: var(--ce-font-sans);");
    expect(tokensCss).toMatch(/\[data-ui-style="lab"\]\s+kbd\s*\{[\s\S]*tabular-nums/);

    // Original index.css must keep its system-ui body font untouched and import modular Lab files
    const indexCss = readFileSync(INDEX_CSS_PATH, "utf8");
    expect(indexCss).toContain('@import "./styles/lab-tokens.css";');
    expect(indexCss).toContain('@import "./styles/lab-components.css";');
    expect(indexCss).not.toContain("Plus Jakarta Sans");
  });

  it("defines @theme inline tokens, :where()-wrapped @custom-variant lab, and all 9 canonical @layer components primitives", () => {
    const tokensCss = readFileSync(LAB_TOKENS_PATH, "utf8");
    expect(tokensCss).toContain("@theme inline");
    expect(tokensCss).toContain(
      '@custom-variant lab (&:where([data-ui-style="lab"], [data-ui-style="lab"] *));',
    );
    expect(tokensCss).toContain("prefers-reduced-motion: reduce");

    const componentsCss = readFileSync(LAB_COMPONENTS_PATH, "utf8");
    expect(componentsCss).toContain("@layer components");
    for (const primitive of CE_PRIMITIVE_NAMES) {
      expect(componentsCss).toContain(`.${primitive}`);
    }
  });

  it("enforces raw-utility stripping (bg-white, bg-slate-50, bg-slate-900, border-slate-200, shadow-*) on every element adopting a .ce-* primitive", () => {
    const primitivePattern = new RegExp(
      `(?:^|\\s)(?:${CE_PRIMITIVE_NAMES.join("|")})(?=\\s|$)`,
    );
    const forbiddenRawPattern =
      /(?:^|\s)(?:bg-white(?:\/\d+)?|bg-slate-50(?:\/\d+)?|bg-slate-900(?:\/\d+)?|border-slate-200(?:\/\d+)?|shadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner|none))(?=\s|$)/;
    const violations: string[] = [];

    for (const file of walkSourceFiles(SRC_DIR)) {
      const content = readFileSync(file, "utf8");
      if (!primitivePattern.test(content)) continue;
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      // Inspect single-line quotes and template literals containing any .ce-* primitive token
      for (const literal of content.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
        const text = literal[1] ?? literal[2] ?? literal[3] ?? "";
        if (!primitivePattern.test(text)) continue;
        // Strip `${...}` expressions inside template literals so we check static class tokens on the same literal
        const staticPart = text.replace(/\$\{[^}]*\}/g, " ");
        const badMatch = staticPart.match(forbiddenRawPattern);
        if (badMatch) {
          violations.push(`${rel}: "${badMatch[0].trim()}" paired with .ce-* in \`${staticPart.trim()}\``);
        }
      }
    }

    expect(
      violations,
      `Conflicting raw utilities found alongside .ce-* primitives (violates ADR 0001 cascade stripping rule):\n${violations.join("\n")}`,
    ).toEqual([]);
  });
});

describe("Lab 12 Color Themes x 6 Accents (72 pairs) WCAG AA contrast & full CSS cascade contract", () => {
  const OPAQUE_PLANE_TOKENS = [
    "--ce-bg",
    "--ce-well",
    "--ce-surface",
    "--ce-floating",
    "--ce-header-bg",
    "--ce-tabbar",
    "--ce-border",
    "--ce-text",
    "--ce-text-muted",
    "--ce-accent",
    "--ce-accent-hover",
    "--ce-accent-fg",
    "--ce-accent-text",
  ] as const;

  it("resolves opaque semantic tokens across the combined index.css + lab-tokens.css cascade and satisfies WCAG AA/AAA across all 72 Theme x Accent pairs", () => {
    const indexCss = readFileSync(INDEX_CSS_PATH, "utf8");
    const labTokensCss = readFileSync(LAB_TOKENS_PATH, "utf8");
    // Expand @import "./styles/lab-tokens.css" in exact bundle source order so specificity + cascade order bugs are caught!
    const combinedCss = indexCss.replace('@import "./styles/lab-tokens.css";', labTokensCss);
    const cascadeRules = parseCombinedRootTokenRules(combinedCss);

    const nonDefaultAccents = ACCENTS.filter(
      (a): a is typeof a & { id: Exclude<AccentId, "default"> } => a.id !== "default",
    );
    expect(THEMES).toHaveLength(12);
    expect(nonDefaultAccents).toHaveLength(6);

    // Bare data-ui-style="lab" without data-theme must also resolve Lab's Classic Slate tokens over :root
    const bareLab = resolveCascadeTokens(cascadeRules, { "data-ui-style": "lab" });
    expect(bareLab["--ce-header-bg"].toLowerCase()).toBe("#f6f8fb");

    let verifiedPairs = 0;

    for (const theme of THEMES) {
      const themeTokens = resolveCascadeTokens(cascadeRules, {
        "data-ui-style": "lab",
        "data-theme": theme.id,
        "data-theme-mode": theme.mode,
      });

      // Every base semantic surface/text/accent token must be an opaque 6-digit hex color
      for (const tokenName of OPAQUE_PLANE_TOKENS) {
        const val = themeTokens[tokenName];
        expect(val, `${theme.id} missing ${tokenName}`).toMatch(/^#[0-9a-fA-F]{6}$/);
      }

      // Header preview swatch must match Lab --ce-header-bg so <meta name="theme-color"> is exact
      expect(LAB_THEME_PREVIEWS[theme.id as ThemeId].swatches[0].toLowerCase()).toBe(
        themeTokens["--ce-header-bg"].toLowerCase(),
      );
      expect(LAB_THEME_PREVIEWS[theme.id as ThemeId].swatches[1].toLowerCase()).toBe(
        themeTokens["--ce-bg"].toLowerCase(),
      );
      expect(LAB_THEME_PREVIEWS[theme.id as ThemeId].swatches[2].toLowerCase()).toBe(
        themeTokens["--ce-surface"].toLowerCase(),
      );

      // Theme-intrinsic text contrast checks across all 5 planes
      expectContrastAcrossPlanes(themeTokens, "--ce-text", 7.0, theme.id);
      expectContrastAcrossPlanes(themeTokens, "--ce-text-muted", 4.5, theme.id);

      // Theme-default accent contrast checks
      expect(contrastRatio("#ffffff", themeTokens["--ce-accent"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#ffffff", themeTokens["--ce-accent-hover"])).toBeGreaterThanOrEqual(4.5);
      expectContrastAcrossPlanes(themeTokens, "--ce-accent-text", 4.5, `${theme.id} (default accent)`);

      // Verify all 6 explicit mode-aware Accents on top of this Color Theme across the FULL cascade (12 x 6 = 72 pairs)
      for (const accent of nonDefaultAccents) {
        const merged = resolveCascadeTokens(cascadeRules, {
          "data-ui-style": "lab",
          "data-theme": theme.id,
          "data-theme-mode": theme.mode,
          "data-accent": accent.id,
        });

        expect(merged["--ce-accent-fg"].toLowerCase()).toBe("#ffffff");
        const fillRatio = contrastRatio("#ffffff", merged["--ce-accent"]);
        const hoverRatio = contrastRatio("#ffffff", merged["--ce-accent-hover"]);
        expect(
          fillRatio,
          `${theme.id} + ${accent.id}: #fff on --ce-accent (${merged["--ce-accent"]}) = ${fillRatio.toFixed(2)} < 4.5`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          hoverRatio,
          `${theme.id} + ${accent.id}: #fff on --ce-accent-hover (${merged["--ce-accent-hover"]}) = ${hoverRatio.toFixed(2)} < 4.5`,
        ).toBeGreaterThanOrEqual(4.5);

        expectContrastAcrossPlanes(merged, "--ce-accent-text", 4.5, `${theme.id} + ${accent.id}`);

        verifiedPairs += 1;
      }
    }

    expect(verifiedPairs).toBe(72);
  });

  it("verifies WCAG AA contrast for HallOfFameView gold, rose, and slate Lab hero tints across all 12 Color Themes", () => {
    const indexCss = readFileSync(INDEX_CSS_PATH, "utf8");
    const labTokensCss = readFileSync(LAB_TOKENS_PATH, "utf8");
    const labComponentsCss = readFileSync(LAB_COMPONENTS_PATH, "utf8");
    const combinedCss = indexCss.replace('@import "./styles/lab-tokens.css";', labTokensCss);
    const cascadeRules = parseCombinedRootTokenRules(combinedCss);

    const extractBlockVars = (selectorPattern: RegExp): Record<string, string> => {
      const m = labComponentsCss.match(selectorPattern);
      expect(m, `Missing CSS block matching ${selectorPattern}`).not.toBeNull();
      const vars: Record<string, string> = {};
      for (const prop of m![1].matchAll(/(--ce-hof-[a-z-]+)\s*:\s*([^;]+);/gi)) {
        vars[prop[1].trim()] = prop[2].trim();
      }
      return vars;
    };

    const goldLight = extractBlockVars(/\[data-ui-style="lab"\]\s+\.ce-hof-hero-gold\s*\{([^}]*)\}/);
    const roseLight = extractBlockVars(/\[data-ui-style="lab"\]\s+\.ce-hof-hero-rose\s*\{([^}]*)\}/);
    const goldDark = extractBlockVars(/\[data-ui-style="lab"\]\[data-theme-mode="dark"\]\s+\.ce-hof-hero-gold\s*\{([^}]*)\}/);
    const roseDark = extractBlockVars(/\[data-ui-style="lab"\]\[data-theme-mode="dark"\]\s+\.ce-hof-hero-rose\s*\{([^}]*)\}/);

    for (const theme of THEMES) {
      const tokens = resolveCascadeTokens(cascadeRules, {
        "data-ui-style": "lab",
        "data-theme": theme.id,
        "data-theme-mode": theme.mode,
      });

      const variants = [
        { name: "gold", vars: theme.mode === "dark" ? goldDark : goldLight },
        { name: "rose", vars: theme.mode === "dark" ? roseDark : roseLight },
        {
          name: "slate",
          vars: {
            "--ce-hof-bg": tokens["--ce-well"],
            "--ce-hof-icon-bg": tokens["--ce-surface"],
            "--ce-hof-icon-fg": tokens["--ce-text-muted"],
            "--ce-hof-kicker": tokens["--ce-text-muted"],
          },
        },
      ];

      for (const { name, vars } of variants) {
        const bg = vars["--ce-hof-bg"];
        const iconBg = vars["--ce-hof-icon-bg"];
        const iconFg = vars["--ce-hof-icon-fg"];
        const kicker = vars["--ce-hof-kicker"];
        expect(contrastRatio(tokens["--ce-text"], bg), `${theme.id} ${name}: text on hero`).toBeGreaterThanOrEqual(7.0);
        expect(contrastRatio(tokens["--ce-text-muted"], bg), `${theme.id} ${name}: muted on hero`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(kicker, bg), `${theme.id} ${name}: kicker on hero`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(iconFg, iconBg), `${theme.id} ${name}: icon on icon box`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
