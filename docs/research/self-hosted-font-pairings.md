# Self-Hosted Font Pairings for Dense Game Workspaces

> Research ticket: [idinsmore1/lockelab#44](https://github.com/idinsmore1/lockelab/issues/44) (child of [#42](https://github.com/idinsmore1/lockelab/issues/42), blocking [#47](https://github.com/idinsmore1/lockelab/issues/47))
>
> **Question:** What open-source, self-hostable font pairings (UI sans + tabular monospace + optional display face) best fit a dense, data-heavy workspace like LockeLab? Evaluate WOFF2 bundle size budgets for offline PWA caching, `tabular-nums` (`tnum`) alignment for damage calc/stat tables, legibility at small compact-mode sizes (11–13px), and licensing from primary sources.

---

## Executive Summary

1. **Current state in LockeLab:** `app/src/index.css` declares `font-family: Inter, ui-sans-serif, system-ui, ...` on `body`, but **no web fonts are bundled or loaded** (`app/package.json` has zero font packages and `app/index.html` has no `<link>` to external font CDNs). Users only see Inter if installed locally; otherwise they fall back to OS defaults. Meanwhile, the UI relies heavily on dense micro-typography: `101` `tabular-nums` usages, `62` `font-mono` usages, `325` `text-[11px]` usages, and `126` `text-[10px]` usages across `app/src/`.
2. **Critical PWA caching constraint:** `app/vite.config.ts` configures `vite-plugin-pwa` (Workbox) with `globPatterns: ["**/*.{js,css,html,svg,ico,woff2}"]` and `maximumFileSizeToCacheInBytes: 3 * 1024 * 1024`. Workbox precaches **every `.woff2` emitted into `dist/`** regardless of CSS `unicode-range`. Importing a default `@fontsource-variable/*` entrypoint emits Cyrillic, Greek, Vietnamese, and Latin-Extended WOFF2 files that Workbox would eagerly precache (3×–5× bloat). **Recommendation:** Reference only the `latin` (and `latin-ext` only if needed) `.woff2` files via explicit `@font-face` rules (or exclude non-latin subsets in `workbox.globIgnores`). Note that accented Pokémon glyphs like `é` (`U+00E9`) and `×` (`U+00D7`) are in **Latin-1 Supplement (`U+0000–00FF`)**, which is already included in Fontsource's `latin` subset.
3. **Recommended pairings (all SIL OFL 1.1, self-hostable, `tnum`-verified):**
   - **Top Overall ("Precision Workspace"):** **Inter Variable** + **JetBrains Mono Variable** (optional display: **Space Grotesk Variable**). Best 11–13px legibility (`opsz` axis + `ss02` disambiguation) and elevated x-height monospace; **~82–102 KB** Latin WOFF2 (`wght`-only) or **~106–126 KB** with Inter's `opsz` axis.
   - **Lightest Full-Variable ("Crisp Dashboard"):** **Geist Variable** + **Geist Mono Variable**. Unified sans/mono geometry, native `tnum` + `zero`, smallest variable footprint at **~55–75 KB** Latin WOFF2 total.
   - **Distinctive Technical Alt ("Field Manual / Lab"):** **IBM Plex Sans Variable** + **IBM Plex Mono** (static 400 + 600). High-character instrumentation feel that pairs well with LockeLab's *Silph Warm Paper*, *Hoenn Emerald*, and *Nordic Frost* themes; **~105–117 KB** Latin WOFF2.
   - **Classic Baseline:** Keep `system-ui` / `ui-monospace` (**0 KB**) for the toggleable Classic style.

---

## 1. LockeLab Build & PWA Asset Pipeline Audit

Inspection of LockeLab's frontend build configuration reveals three constraints any font choice must respect:

- **Zero external font dependencies (local-first & offline PWA):** LockeLab currently loads no third-party font CDNs (`app/index.html`, `app/package.json`). Self-hosting WOFF2 files via Vite preserves 100% offline functionality and avoids adding external origins or `runtimeCaching` rules.
- **Workbox precache glob includes all `.woff2` files:** In `app/vite.config.ts` (line 100):
  ```ts
  workbox: {
    globIgnores: ["games/update/**", "update-check.js"],
    globPatterns: ["**/*.{js,css,html,svg,ico,woff2}"],
    maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
  }
  ```
  Workbox generates its precache manifest by scanning Vite's `dist/` output directory after bundling ([Workbox precaching docs](https://developer.chrome.com/docs/workbox/precaching-with-workbox/), [`vite-plugin-pwa`](https://vite-pwa-org.netlify.app/guide/static-assets.html)).
- **The Fontsource Variable + Workbox trap:** Fontsource's static packages (`@fontsource/<font>`) provide per-subset CSS files (e.g., `latin-400.css`), whereas **variable packages (`@fontsource-variable/<font>`) do not ship `latin.css` entrypoints** ([Fontsource Variable Fonts docs](https://fontsource.org/docs/getting-started/variable)). Instead, importing `@fontsource-variable/inter` imports `@font-face` blocks for every language subset (`latin`, `latin-ext`, `cyrillic`, `cyrillic-ext`, `greek`, `greek-ext`, `vietnamese`) and relies on browser `unicode-range` filtering. While browsers skip unused subsets on normal page loads, **Vite emits every referenced `.woff2` into `dist/assets/` and Workbox precaches all of them on Service Worker install**.
  - **Fix:** Either write explicit `@font-face` rules in `app/src/index.css` pointing directly to the package's Latin WOFF2 asset (e.g., `@fontsource-variable/inter/files/inter-latin-wght-normal.woff2`), so Vite only emits the Latin file, **or** add a `workbox.globIgnores` pattern for non-Latin font subsets. Direct `@font-face` is cleaner because it also shrinks the deployed asset directory.
  - **Pokémon glyph coverage check:** Fontsource's `latin` `unicode-range` (`U+0000-00FF, U+0131, U+0152-0153, ..., U+2000-206F, U+2191, U+2193, U+2212, ...`) already covers `é` (`U+00E9`, *Pokémon*, *Flabébé*, *Poké Ball*), `×` (`U+00D7`, type multipliers), `—` (`U+2014`, empty stat dashes), and `–` (`U+2013`, damage ranges). Symbols outside Latin (e.g., `♀` `U+2640`, `♂` `U+2642`, `→` `U+2192`) fall back cleanly to system fonts.

---

## 2. Candidate Evaluation Matrix

All candidates below are **open-source under SIL Open Font License 1.1 (`OFL-1.1`)**, allowing free personal and commercial self-hosting, bundling, and modification (the only restrictions are no standalone sale of the font files and no reuse of Reserved Font Names in modified derivatives).

### UI Sans-Serif Candidates

| Face | Primary Repo & License | Fontsource Package | Variable Axes | `tnum` (`tabular-nums`) | Small-Size Legibility (11–13px) | Latin WOFF2 Size (Approx.) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Inter** | [`rsms/inter`](https://github.com/rsms/inter) — SIL OFL 1.1 | `@fontsource-variable/inter` / `@fontsource/inter` | `wght` (100–900), `opsz` (14–32) | Yes (`tnum`, plus `zero`, `ss02` disambiguation, `cv05`, `cv11`) | **Best-in-class.** Tall x-height; `opsz` thickens strokes and widens tracking at small sizes via `font-optical-sizing: auto` ([W3C CSS Fonts 4 §8.1](https://www.w3.org/TR/css-fonts-4/#font-optical-sizing-def)). | `wght`: **~47 KB**; `opsz`+`wght`: **~71 KB** |
| **Geist** | [`vercel/geist-font`](https://github.com/vercel/geist-font) — SIL OFL 1.1 | `@fontsource-variable/geist` | `wght` (100–900) | Yes (`tnum`, `zero`, `ss01`–`ss11`) | **Excellent.** Neo-grotesque engineered specifically for dense developer/data UIs; crisp counters at 11–12px. | `wght`: **~25–30 KB** |
| **IBM Plex Sans** | [`IBM/plex`](https://github.com/IBM/plex) — SIL OFL 1.1 | `@fontsource-variable/ibm-plex-sans` | `wght` (100–700) | Yes (`tnum`, `pnum`, `zero`) | **Very Good.** Generous apertures and humanist-grotesque cues distinguish `I`/`l`/`1` and `0`/`O` well at 11–13px. | `wght`: **~35–45 KB** |
| **Instrument Sans** | [`Instrument/instrument-sans`](https://github.com/Instrument/instrument-sans) — SIL OFL 1.1 | `@fontsource-variable/instrument-sans` | `wght` (400–700), `wdth` | Yes (`tnum`, `pnum`, `ss01`–`ss12`) | **Good.** Clean neo-grotesque; slightly tighter apertures than Inter at 10–11px. | `wght`: **~28–40 KB** |
| **Plus Jakarta Sans** | [`tokotype/PlusJakartaSans`](https://github.com/tokotype/PlusJakartaSans) — SIL OFL 1.1 | `@fontsource-variable/plus-jakarta-sans` | `wght` (200–800) | Yes (added in `v2.500`; verify build version ≥ 2.7.1) | **Good at 13–14px+; softer at 10–11px.** Geometric circular bowls make it stronger as a display/heading face than a micro-label UI font. | `wght`: **~20–30 KB** |

### Tabular Monospace Candidates

All true monospace faces have fixed-width digits by construction, guaranteeing vertical alignment in damage calc rolls, HP bars, base stat bars, IV/EV inputs, and level caps.

| Face | Primary Repo & License | Fontsource Package | Variable / Static | Small-Size Legibility (11–13px) & Notes | Latin WOFF2 Size (Approx.) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **JetBrains Mono** | [`JetBrains/JetBrainsMono`](https://github.com/JetBrains/JetBrainsMono) — SIL OFL 1.1 | `@fontsource-variable/jetbrains-mono` | Variable (`wght` 100–800) | **Best-in-class at 11–12px.** Deliberately increased x-height, dotted `0` default (slashed via `zero`), strong `1`/`l`/`I` distinction. **Caveat:** Enables code ligatures (`calt`) by default (`->`, `--`); set `font-variant-ligatures: none` in UI CSS so damage ranges and arrows render literally. | `wght`: **~35–55 KB** |
| **Geist Mono** | [`vercel/geist-font`](https://github.com/vercel/geist-font) — SIL OFL 1.1 | `@fontsource-variable/geist-mono` | Variable (`wght` 100–900) | **Excellent.** Matched x-height and stroke contrast to Geist Sans; clean `zero` and `ss` alternates; no distracting ligatures. | `wght`: **~30–45 KB** |
| **IBM Plex Mono** | [`IBM/plex`](https://github.com/IBM/plex) — SIL OFL 1.1 | `@fontsource/ibm-plex-mono` | **Static only** on Fontsource (100–700) | **Very Good.** Distinct technical personality with clear dotted zero and crisp numerals. Because Fontsource ships it as static weights, load only `latin-400` + `latin-600` (or `500` + `700`) to stay within budget. | ~34–36 KB per weight (**~70 KB** for 2 weights) |

### Optional Display Face Candidates (Headings, Boss/Route Headers, Empty States)

For a "tasteful toggleable visual redesign" across LockeLab's 12 themes, a display face should add personality at `18px–28px` without clashing with Pokémon sprites or hurting compact tables:

| Face | Primary Repo & License | Fontsource Package | Character & Fit for LockeLab | Latin WOFF2 Size (Approx.) |
| :--- | :--- | :--- | :--- | :--- |
| **Space Grotesk** | [`floriankarsten/space-grotesk`](https://github.com/floriankarsten/space-grotesk) — SIL OFL 1.1 | `@fontsource-variable/space-grotesk` | Technical, geometric-quirky proportional grotesque derived from Space Mono; includes `tnum`. Feels like a modern Pokédex / tactical instrument without looking gimmicky. | `wght`: **~30–48 KB** |
| **Plus Jakarta Sans** | [`tokotype/PlusJakartaSans`](https://github.com/tokotype/PlusJakartaSans) — SIL OFL 1.1 | `@fontsource-variable/plus-jakarta-sans` | Friendly, polished modern geometric sans. Great for approachable, clean card headers paired with Inter or Geist body text. | `wght`: **~20–30 KB** |
| **Bricolage Grotesque** | [`ateliertriay/bricolage`](https://github.com/ateliertriay/bricolage) — SIL OFL 1.1 | `@fontsource-variable/bricolage-grotesque` | Expressive neo-grotesque with `opsz` + `wght` axes; high personality for editorial/warm themes (*Silph Warm Paper*, *Amber Espresso*), heavier payload if full multi-axis is loaded. | `wght`: **~25–45 KB** (multi-axis up to **~67 KB**) |

> **Why not retro pixel fonts (e.g., Press Start 2P, Silkscreen) for headings/UI?** Pixel fonts fail legibility and line-height consistency at dense workspace sizes, clip poorly on mobile (`390px`), and clash with LockeLab's "tasteful" design goal and multi-theme system. Reserve pixel rendering (`image-rendering: pixelated`) for Pokémon sprites.

---

## 3. Recommended Pairings & PWA Bundle Budgets

For an offline-first PWA precaching fonts on install, a sensible **total font precache budget is ≤ 150 KB** (ideally **60–125 KB**) for the active style's Latin WOFF2 assets.

### Pairing 1 — "Precision Workspace" (Recommended Default for Redesigned Style)
- **UI Sans:** **Inter Variable** (`inter-latin-wght-normal.woff2` ~47 KB, or `inter-latin-opsz-normal.woff2` ~71 KB for automatic optical sizing)
- **Tabular Mono:** **JetBrains Mono Variable** (`jetbrains-mono-latin-wght-normal.woff2` ~35–55 KB, with `font-variant-ligatures: none`)
- **Optional Display:** **Space Grotesk Variable** (~30–48 KB) — or omit and use Inter at `opsz` 24–32 with tight tracking (`-0.02em`), saving ~40 KB.
- **Total Latin WOFF2 Precache Budget:** **~82–102 KB** (sans `wght` + mono) | **~106–126 KB** (sans `opsz` + mono) | **~136–174 KB** (+ Space Grotesk display).
- **Recommended CSS OpenType defaults:**
  ```css
  /* UI Sans (Inter): disambiguate 1/l/I and enable crisp small-size rendering */
  font-optical-sizing: auto;
  font-feature-settings: "cv05" 1, "ss02" 1; /* optional: test against Pokédex names */

  /* Numeric tables & damage calc: */
  font-variant-numeric: tabular-nums; /* activates tnum */

  /* Monospace (JetBrains Mono): disable code ligatures in calc/stat UI */
  font-variant-ligatures: none;
  ```
- **Why it wins:** Directly fulfills the `Inter` already declared in `app/src/index.css`, handles LockeLab's 451 `text-[10px]`/`text-[11px]` micro-labels better than any other open-source sans thanks to `opsz` and tall x-height, and pairs with the most legible small-size monospace available.

### Pairing 2 — "Crisp Dashboard" (Lightest Full-Variable Option)
- **UI Sans:** **Geist Variable** (`geist-latin-wght-normal.woff2` ~25–30 KB)
- **Tabular Mono:** **Geist Mono Variable** (`geist-mono-latin-wght-normal.woff2` ~30–45 KB)
- **Optional Display:** Geist itself (SemiBold/Bold, `-0.025em` tracking) or **Plus Jakarta Sans Variable** (~20–30 KB).
- **Total Latin WOFF2 Precache Budget:** **~55–75 KB** (sans + mono) | **~75–105 KB** (+ Plus Jakarta Sans display).
- **Why it's compelling:** Smallest full-variable footprint of all tested pairings, zero visual friction between sans and mono (shared metrics and stroke geometry), and native `tnum` + `zero` support. Ideal if LockeLab wants a sleek, ultra-fast single-family feel with minimal PWA cache cost.

### Pairing 3 — "Technical Field Manual" (High-Character Alternative)
- **UI Sans:** **IBM Plex Sans Variable** (`ibm-plex-sans-latin-wght-normal.woff2` ~35–45 KB)
- **Tabular Mono:** **IBM Plex Mono** static `latin-400` + `latin-600` (~35 KB × 2 ≈ ~70 KB)
- **Optional Display:** IBM Plex Sans Bold/SemiBold or **Bricolage Grotesque Variable** (~25–45 KB).
- **Total Latin WOFF2 Precache Budget:** **~105–115 KB** (sans + 2 mono weights).
- **Why it's compelling:** Gives LockeLab a distinctive, tactile "scientific Pokédex / field notes" personality without sacrificing 11–13px data density. Pairs especially well with *Silph Warm Paper*, *Hoenn Emerald*, *Nordic Frost*, and *Amber Espresso*.

### Baseline — "Classic / System" (0 KB)
- Retain `ui-sans-serif, system-ui, ...` and `ui-monospace, ...` for the toggleable Classic style so users who prefer OS-native rendering pay zero font cost.
- **Note for toggleable styles:** If multiple font pairings are shipped simultaneously for user-selectable styles, **do not precache inactive styles' `.woff2` files** in Workbox if the combined total exceeds ~150–200 KB. Instead, precache only the default pairing and cache optional pairings via Workbox `runtimeCaching` (`CacheFirst`) on first selection—or standardize on **one** bundled pairing (e.g., Pairing 1 or Pairing 2) for the redesigned style while keeping Classic on system fonts.

---

## 4. Implementation Checklist for Ticket #47

1. **Subset strictly to Latin in Vite:** Define explicit `@font-face` rules importing only `*-latin-wght-normal.woff2` (or `*-latin-opsz-normal.woff2`) from `@fontsource-variable/*` rather than importing the package root CSS, so `vite-plugin-pwa`'s `**/*.woff2` glob never precaches unused Cyrillic/Greek/Vietnamese subsets.
2. **Use `font-display: swap` (or `optional`) + preload primary sans:** Preload only the single primary UI sans `.woff2` via Vite's `?url` import if eliminating first-paint font swap matters; let mono and display swap cleanly.
3. **Wire Tailwind v4 `@theme` tokens:** Map `--font-sans`, `--font-mono`, and optional `--font-display` in `app/src/index.css` so all existing `font-mono` (`62` usages) and `tabular-nums` (`101` usages) utilities automatically inherit the self-hosted faces.
4. **Verify `tabular-nums` visually on Damage Calc & Stat tables:** Confirm `0–9`, `%`, `.`, and `—` widths align in `CalcView` damage roll breakdowns, `PokemonView` base stat bars, and compact-mode (`[data-density="compact"]`) tables at `390px` mobile and `1280px` desktop viewports.

---

## Primary Sources

- **Inter:** [`rsms/inter`](https://github.com/rsms/inter) (SIL OFL 1.1, `opsz` 14–32, `tnum`, `zero`, `cv05`, `cv11`, `ss02`); [`@fontsource-variable/inter`](https://fontsource.org/fonts/inter)
- **Geist & Geist Mono:** [`vercel/geist-font`](https://github.com/vercel/geist-font) (SIL OFL 1.1, `tnum`, `zero`, `ss01`–`ss11`); [`@fontsource-variable/geist`](https://fontsource.org/fonts/geist), [`@fontsource-variable/geist-mono`](https://fontsource.org/fonts/geist-mono)
- **JetBrains Mono:** [`JetBrains/JetBrainsMono`](https://github.com/JetBrains/JetBrainsMono) (SIL OFL 1.1, elevated x-height, `zero`, `calt` ligatures, `ss01`–`ss20`, `cv01`–`cv99`); [`@fontsource-variable/jetbrains-mono`](https://fontsource.org/fonts/jetbrains-mono)
- **IBM Plex Sans & Mono:** [`IBM/plex`](https://github.com/IBM/plex) (SIL OFL 1.1, `tnum`, `pnum`); [`@fontsource-variable/ibm-plex-sans`](https://fontsource.org/fonts/ibm-plex-sans), [`@fontsource/ibm-plex-mono`](https://fontsource.org/fonts/ibm-plex-mono)
- **Space Grotesk:** [`floriankarsten/space-grotesk`](https://github.com/floriankarsten/space-grotesk) (SIL OFL 1.1, `tnum`, `pnum`)
- **Plus Jakarta Sans:** [`tokotype/PlusJakartaSans`](https://github.com/tokotype/PlusJakartaSans) (SIL OFL 1.1, `tnum` since `v2.500`)
- **Bricolage Grotesque:** [`ateliertriay/bricolage`](https://github.com/ateliertriay/bricolage) (SIL OFL 1.1, `opsz`, `wght`, `tnum`)
- **Instrument Sans:** [`Instrument/instrument-sans`](https://github.com/Instrument/instrument-sans) (SIL OFL 1.1, `tnum`, `ss01`–`ss12`)
- **Fontsource Subsetting & Vite Integration:** [Fontsource Variable Fonts](https://fontsource.org/docs/getting-started/variable), [Fontsource Vite Guide](https://fontsource.org/docs/guides/vite)
- **W3C CSS Fonts Module Level 4:** [`font-optical-sizing` (§8.1)](https://www.w3.org/TR/css-fonts-4/#font-optical-sizing-def), [`font-variant-numeric`](https://www.w3.org/TR/css-fonts-4/#font-variant-numeric-prop)
- **LockeLab Codebase:** `app/vite.config.ts` (Workbox `globPatterns`), `app/src/index.css` (current `font-family` and compact density rules), `app/package.json`
