# Tailwind CSS v4 Multi-Style Token and CSS Layer Architecture

**Ticket:** [#45](https://github.com/idinsmore1/lockelab/issues/45) (parent: [#42](https://github.com/idinsmore1/lockelab/issues/42))  
**Question:** What are the primary-source best practices in Tailwind CSS v4 (`@theme`, `@layer`, `@custom-variant`, CSS custom properties, and attribute scoping) for running two coexisting UI Styles (`data-ui-style="classic"` vs the new style) alongside 12 `data-theme` palettes and `data-density`, without breaking `Classic` or duplicating component trees? Specifically, how does Tailwind v4 interact with LockeLab's existing `--color-*` overrides in `app/src/index.css`?

---

## Executive Summary

1. **Keep two orthogonal token axes on `<html>`**: `data-theme` + `data-theme-mode` + `data-accent` own **color palettes** (12 themes + 6 accents), while `data-ui-style` (`"classic"` vs the new style) owns **structural/surface/typography/radius/elevation/motion tokens** (`--ce-radius-*`, `--ce-shadow-*`, `--ce-font-*`, `--ce-surface-elevated`, etc.), and `data-density` owns **spacing density**.
2. **Use `@theme inline` whenever mapping Tailwind utilities to dynamic `--ce-*` custom properties.** Standard `@theme` emits `:root, :host { --color-x: var(--ce-x); }` in `@layer theme`, which freezes variable resolution at `:root` and breaks scoped overrides (such as live theme/style preview cards or `.ce-force-dark-slate`). `@theme inline` compiles utilities directly to `var(--ce-x)` so descendant scopes resolve dynamically.
3. **Wrap new style/component overrides in explicit `@layer` blocks — and beware LockeLab's existing unlayered overrides.** Per W3C CSS Cascade Level 5, unlayered normal CSS always beats every `@layer` (including `@layer utilities`) regardless of specificity. `app/src/index.css` currently has unlayered utility-class overrides (lines 328–399) and unlayered density overrides (lines 401–404). Any `@custom-variant` utility (in `@layer utilities`) **cannot** override an unlayered `.bg-white` or `.bg-slate-900` rule.
4. **Define `@custom-variant` with `:where(...)` for zero extra specificity.** Use `@custom-variant <style> (&:where([data-ui-style="<style>"], [data-ui-style="<style>"] *));` so generated utilities keep `(0, 1, 0)` specificity and compose cleanly with base utilities and other variants (`hover:`, `sm:`, `focus:`).
5. **Do not touch Classic's `--color-slate-*` / `--color-indigo-*` overrides.** LockeLab relies on unlayered overrides of Tailwind's `--color-slate-*` and `--color-indigo-*` custom properties across all 12 themes. Scope any new style's token overrides strictly under `[data-ui-style="<new>"]` (and `[data-ui-style="<new>"][data-theme-mode="dark"]` where needed) so `Classic` remains byte-for-byte visually identical.
6. **Bootstrap `data-ui-style` in `app/public/theme-init.js` before first paint** alongside `data-theme`, `data-theme-mode`, `data-density`, and `data-accent` (CSP-safe external script, zero FOUC).

---

## 1. How Tailwind CSS v4 Compiles Layers and Theme Tokens

LockeLab uses `tailwindcss` (`^4.1.8` in `app/package.json`, resolved to `4.3.5` in `node_modules`) via `@tailwindcss/vite` (`app/vite.config.ts`).

### 1.1 Native CSS Cascade Layers
Importing Tailwind (`@import "tailwindcss";` in `app/src/index.css:1`) expands directly to the four native cascade layers declared in `node_modules/tailwindcss/index.css:1`:

```css
@layer theme, base, components, utilities;
```

- `@layer theme` holds `@theme default` variables emitted onto `:root, :host` (`node_modules/tailwindcss/index.css:3–533`).
- `@layer base` holds Preflight resets (`node_modules/tailwindcss/index.css:535+`).
- `@layer components` is reserved for author component classes.
- `@layer utilities` holds all generated utility classes, including `@custom-variant` utilities and `@utility` definitions.

**W3C Cascade Level 5 rule (primary spec):** Within the author origin, **cascade layer order takes precedence over selector specificity**, and **unlayered normal declarations sit above all explicit `@layer` blocks** (W3C CSS Cascading and Inheritance Level 5, §6.4 *Cascade Layers*).
- Normal cascade priority (lowest → highest):
  1. `@layer theme`
  2. `@layer base`
  3. `@layer components`
  4. `@layer utilities`
  5. **Unlayered normal CSS** (beats all layered rules, regardless of specificity!)
  6. Inline `style="..."`
  7. Layered `!important` (layer order inverted: earlier layer beats later layer)
  8. Unlayered `!important`

### 1.2 `@theme` vs `@theme inline` (Empirical Verification on Tailwind v4.3.5)

Tailwind v4's official documentation (*Theme variables — Referencing other variables*, `tailwindcss.com/docs/theme`) specifies: use **`@theme inline`** whenever a theme variable references another CSS custom property.

Compiling with LockeLab's installed `tailwindcss@4.3.5` proves why:

```css
/* Input */
@theme {
  --color-bad-surface: var(--ce-surface);
}
@theme inline {
  --color-good-surface: var(--ce-surface);
}
```

```css
/* Compiled output from tailwindcss@4.3.5 */
@layer theme {
  :root, :host {
    --color-bad-surface: var(--ce-surface);
  }
}
@layer utilities {
  .bg-bad-surface {
    background-color: var(--color-bad-surface);
  }
  .bg-good-surface {
    background-color: var(--ce-surface);
  }
  .bg-good-surface\/80 {
    background-color: var(--ce-surface);
    @supports (color: color-mix(in lab, red, red)) {
      background-color: color-mix(in oklab, var(--ce-surface) 80%, transparent);
    }
  }
}
```

**Why this matters (W3C CSS Custom Properties Level 1, §3):** Custom properties substitute `var()` at **computed-value time on the element where the property is declared**.
- With plain `@theme`, `--color-bad-surface` is declared on `:root`. Its computed value is resolved against `:root`'s `--ce-surface` and inherited as a concrete color down the tree. If a descendant container overrides `--ce-surface` (for example, a settings theme-preview card `<div data-theme="midnight">` or a style-preview card `<div data-ui-style="classic">`), `.bg-bad-surface` inside that container **ignores the local override** and stays stuck on `:root`'s value.
- With `@theme inline`, no `:root` alias is emitted. `.bg-good-surface` references `var(--ce-surface)` directly on the target element, so both root attributes and local descendant scopes resolve dynamically, and opacity modifiers (`/80`) still compile to `color-mix(in oklab, var(--ce-surface) 80%, transparent)`.

---

## 2. Audit of LockeLab's Current `app/src/index.css` & Specific Pitfalls

LockeLab's `app/src/index.css` (587 lines) was built to theme 4 light palettes, 8 dark palettes, 6 accent overrides, and 2 densities across existing Tailwind utility classes. Several patterns in `index.css` interact directly with Tailwind v4's cascade and compiler:

### Pitfall A: Unlayered Custom Property Overrides (Intentionally Working — Keep Scoped)
- `app/src/index.css:15–322` defines `:root, [data-theme="classic"]`, `[data-theme="..."]`, `[data-theme-mode="dark"]`, and `[data-accent="..."]` **outside** any `@layer`.
- Because Tailwind's default `--color-slate-*` and `--color-indigo-*` live inside `@layer theme { :root, :host { ... } }`, LockeLab's unlayered overrides win cleanly on `:root`.
- **Nuance for multi-style coexistence:** If the new UI style also overrides tokens on `[data-ui-style="<new>"]`, put those token declarations in the **same layer (or unlayered, after the base theme blocks)** with explicit selector ordering so `[data-theme]` + `[data-accent]` + `[data-ui-style]` compose deterministically without accidentally clobbering user accent overrides (`[data-accent="..."]` at lines 270–322).
  - Specifically, `[data-accent="..."]` overrides `--ce-accent`, `--ce-accent-hover`, `--ce-accent-soft`, and `--color-indigo-*`. Because `[data-ui-style="<new>"]` has the same specificity `(0, 1, 0)` as `[data-accent="..."]`, any `[data-ui-style="<new>"]` block that appears *after* `[data-accent="..."]` must **not** overwrite `--ce-accent` or `--color-indigo-*`, or it will break the user's Accent setting.

### Pitfall B: Unlayered Utility-Class Overrides Beat `@layer utilities` (CRITICAL!)
- `app/src/index.css:328–399` contains **unlayered** selectors targeting compiled Tailwind utility classes:
  - `[data-theme-mode="dark"] .bg-white` / `[data-theme="warm"] .bg-white` (lines 328–333)
  - `[data-theme-mode="dark"] .bg-white\/95`, `/90`, `/85`, `/80`, `/70`, `/60` (lines 335–354)
  - `[data-theme-mode="dark"] .bg-slate-900`, `.hover\:bg-slate-800:hover`, `.bg-slate-900\/75`, `/50`, `/45`, `/40` (lines 371–378)
  - `.ce-force-dark-slate .bg-slate-900` (lines 396–398)
- `app/src/index.css:401–404` contains **unlayered** density overrides:
  - `[data-density="compact"] main table th, [data-density="compact"] main table td`
  - `[data-density="compact"] .ce-sidebar section`
- **Consequence under CSS Cascade Level 5:** Because these rules are **unlayered**, they sit *above* `@layer utilities`. If a component has `className="bg-white ui-new:bg-surface-elevated"` (or `ui-new:p-4` inside `.ce-sidebar section`), the unlayered `[data-theme-mode="dark"] .bg-white` rule will **still beat** `.ui-new\:bg-surface-elevated` in dark mode (and `[data-theme="warm"]`)!
- **Mitigation:**
  1. Never rely on a `@custom-variant` utility in `@layer utilities` to override a property on an element that also carries a class targeted by an unlayered rule (`bg-white`, `bg-slate-900`, `bg-red-700`, `bg-rose-700`, or `.ce-sidebar section` in compact mode) — **unless** either:
     - the component uses a semantic token utility (e.g. `bg-surface` via `@theme inline`) instead of `bg-white`, **or**
     - the legacy unlayered overrides in lines 328–378 are scoped or moved carefully (note: moving lines 328–378 into `@layer utilities` changes their cascade relative to other utilities in the same layer, so any migration must be verified across all 12 themes in Classic; scoping new style overrides via semantic tokens is much safer for Classic!).

### Pitfall C: Opacity Modifiers on Translucent `--color-*` Overrides Multiply Alpha
- `app/src/index.css:127–135` and `149–264` override light steps of Tailwind palettes in dark mode to translucent `rgba(...)` values (e.g., `--color-indigo-50: rgba(99, 102, 241, 0.16);`, `--color-amber-50: rgba(245, 158, 11, 0.14);`).
- Empirically verified in `tailwindcss@4.3.5`: any `/NN` opacity modifier compiles to:
  ```css
  @supports (color: color-mix(in lab, red, red)) {
    background-color: color-mix(in oklab, var(--color-indigo-600) 20%, transparent);
  }
  ```
- Applying an opacity modifier to an already-translucent `--color-*-50/100/200` token in dark mode multiplies the alpha (e.g., `0.16 × 0.50 = 0.08`).
- **Rule of thumb:** Keep semantic surface/accent tokens (`--ce-surface`, `--ce-bg`, `--ce-accent`) as **opaque** colors so `bg-surface/80` or `bg-accent/15` works predictably via `color-mix()` in both light and dark themes. Keep pre-blended translucent tints (`--ce-accent-soft`) as dedicated soft-tint tokens without stacking `/NN` modifiers on top.

### Pitfall D: `@custom-variant` Specificity Trap
Empirically verified in `tailwindcss@4.3.5`:

```css
/* BAD: specificity (0, 2, 0) — beats plain (0, 1, 0) utilities regardless of order */
@custom-variant ui-new-naive ([data-ui-style="new"] &);
/* Compiles to: [data-ui-style="new"] .ui-new-naive\:rounded-xl { ... } */

/* GOOD: specificity (0, 1, 0) — matches Tailwind v4's official dark-mode pattern */
@custom-variant ui-new (&:where([data-ui-style="new"], [data-ui-style="new"] *));
/* Compiles to: .ui-new\:rounded-xl:where([data-ui-style="new"], [data-ui-style="new"] *) { ... } */
```

- Because `:where(...)` contributes `(0, 0, 0)` specificity (Selectors Level 4), `.ui-new\:rounded-xl:where(...)` has the exact same `(0, 1, 0)` specificity as `.rounded-md`.
- Inside `@layer utilities`, Tailwind v4 emits variant utilities after unprefixed utilities in source order, so `className="rounded-md ui-new:rounded-xl"` cleanly applies `rounded-md` in Classic and `rounded-xl` in the new style, while still allowing a parent or caller to override it with a stacked variant (`ui-new:sm:rounded-lg`, `ui-new:hover:...`) or a utility in a higher-order rule without `!important`.

### Pitfall E: `dark:` Variant Is Not Wired to `[data-theme-mode="dark"]`
- `app/src/index.css` does **not** declare `@custom-variant dark`. By default in Tailwind v4, `dark:` compiles to `@media (prefers-color-scheme: dark)` (`tailwindcss.com/docs/dark-mode`).
- Currently `app/src/` has zero Tailwind `dark:` utilities (only Pokémon Dark-type color maps).
- If the new UI style wants to use Tailwind's `dark:` variant (e.g., `ui-new:dark:shadow-none`), we **must** first register:
  ```css
  @custom-variant dark (&:where([data-theme-mode="dark"], [data-theme-mode="dark"] *));
  ```
  so `dark:` follows LockeLab's 8 dark themes rather than the OS media query (which may disagree when `followSystem` is `false`).

### Pitfall F: Unlayered Component Helpers in `app/src/index.css`
- Utility-like classes at `app/src/index.css:423–579` (`.ce-chrome-no-select`, `.no-scrollbar`, `.pb-safe`, `.pt-safe`, `.sprite-pixelated`, `.ce-tabbar-elevated`) are currently unlayered.
- Any **new** reusable style classes for the redesign (e.g., `.ce-card`, `.ce-panel`, `.ce-tab-pill`) should live inside `@layer components { ... }` so Tailwind utility classes (`@layer utilities`) on individual call sites can always override padding, radius, or background without `!important` (`tailwindcss.com/docs/adding-custom-styles#adding-component-styles`).
- Custom utilities that need variant support (`hover:`, `sm:`, `ui-new:`) should use `@utility name { ... }` instead of raw classes inside `@layer utilities` (`tailwindcss.com/docs/adding-custom-styles#adding-custom-utilities`).

---

## 3. Recommended Multi-Style Architecture for LockeLab

### 3.1 Attribute & Storage Contract (Single Source of Truth)
Keep the four orthogonal `<html>` attributes cleanly separated:
- `data-theme`: one of the 12 color palettes (`classic`, `pokedex`, `emerald`, `warm`, `midnight`, `graphite`, `oled`, `gengar`, `rocket`, `viridian`, `nord`, `espresso`)
- `data-theme-mode`: `"light"` | `"dark"`
- `data-accent`: optional accent override (`indigo`, `crimson`, `emerald`, `amber`, `violet`, `sky`; omitted when `"default"`)
- `data-density`: `"comfortable"` | `"compact"`
- **`data-ui-style`**: `"classic"` | `"<new-style-id>"` (e.g., `"studio"` / `"modern"` — final name TBD in #49)

Both `app/public/theme-init.js` (pre-paint, CSP-safe external script) and `applySettingsToDocument()` in `app/src/state/settingsStore.tsx` must set `data-ui-style` from `lockelab:settings:v1` with a deterministic default so there is no FOUC.

### 3.2 Three-Layer Styling Strategy (Zero Component Tree Duplication)

Avoid duplicating React component trees (`ClassicTopBar` vs `NewTopBar`) except where DOM structure genuinely diverges. Instead, resolve 90%+ of visual differences through three ordered mechanisms:

1. **Tier 1 — Style-Driven Semantic Tokens (preferred default, zero JSX churn after wiring):**
   - Define structural/surface/typography tokens on `:root, [data-ui-style="classic"]` with Classic's exact current values, and override them under `[data-ui-style="<new>"]` (plus `[data-ui-style="<new>"][data-theme-mode="dark"]` for dark elevation/border tuning).
   - Examples:
     - Surfaces & borders: `--ce-surface-elevated`, `--ce-border-subtle`, `--ce-border-strong`
     - Radii: `--ce-radius-card`, `--ce-radius-control`, `--ce-radius-badge` (respecting `AGENTS.md`'s rectangular `rounded-md` / `rounded` badge rule)
     - Shadows/elevation: `--ce-shadow-card`, `--ce-shadow-popover`, `--ce-shadow-tabbar`
     - Typography: `--ce-font-sans`, `--ce-font-display`, `--ce-font-mono`
     - Motion/focus: `--ce-ring-width`, `--ce-transition-fast`
   - Expose them to Tailwind utilities via **`@theme inline`** so components can write semantic classes (`bg-ce-surface`, `rounded-ce-card`, `shadow-ce-card`, `font-ce-display`) that work in both styles AND inside scoped preview cards:
     ```css
     @theme inline {
       --color-ce-bg: var(--ce-bg);
       --color-ce-surface: var(--ce-surface);
       --color-ce-surface-muted: var(--ce-surface-muted);
       --color-ce-border: var(--ce-border);
       --color-ce-text: var(--ce-text);
       --color-ce-accent: var(--ce-accent);
       --color-ce-accent-hover: var(--ce-accent-hover);
       --color-ce-accent-soft: var(--ce-accent-soft);
       --radius-ce-card: var(--ce-radius-card);
       --shadow-ce-card: var(--ce-shadow-card);
       --font-ce-display: var(--ce-font-display);
     }
     ```
2. **Tier 2 — `@layer components` Primitives + Style Scoping:**
   - For multi-property surfaces (cards, panels, nav tabs, headers, sticky toolbars) that share a single semantic hook class (e.g. `.ce-card`, `.ce-header`), define base rules in `@layer components` driven by the tokens above, and scope any style-specific structural adjustments inside `@layer components` using `[data-ui-style="<new>"] .ce-card { ... }`.
   - Keeping these in `@layer components` ensures per-instance Tailwind utilities (`p-0`, `border-0`, `sm:p-6`) in `@layer utilities` always override them cleanly.
3. **Tier 3 — Surgical `@custom-variant` Utilities (for targeted per-element tweaks):**
   - Register zero-specificity variants:
     ```css
     @custom-variant dark (&:where([data-theme-mode="dark"], [data-theme-mode="dark"] *));
     @custom-variant ui-classic (&:where([data-ui-style="classic"], [data-ui-style="classic"] *));
     @custom-variant ui-new (&:where([data-ui-style="<new>"], [data-ui-style="<new>"] *));
     ```
   - Use `ui-new:*` sparingly for layout/spacing/chrome differences that don't belong in a global token (e.g. `ui-new:gap-4`, `ui-new:tracking-tight`, `ui-new:backdrop-blur-md`).
   - **Guardrail:** Never apply `ui-new:bg-*` on an element that still carries `bg-white` or `bg-slate-900` until those elements are migrated off the unlayered overrides in `app/src/index.css:328–378` (see Pitfall B).

### 3.3 Guaranteeing Zero Regressions to `Classic`
1. **Never alter existing `:root, [data-theme="..."]`, `[data-theme-mode="dark"]`, `[data-accent="..."]`, or `.ce-force-dark-slate` values** for `Classic`.
2. **Scope every new-style CSS variable override strictly under `[data-ui-style="<new>"]`** (never change `:root` defaults unless the value is identical to Classic's current rendering).
3. **Never place new-style visual rules unlayered outside `@layer`** — keep component rules in `@layer components` and utility overrides via `@custom-variant` in `@layer utilities`.
4. **Preserve `[data-accent="..."]` precedence**: place `[data-ui-style="<new>"]` token blocks *before* `[data-accent="..."]` (or avoid setting `--ce-accent*` / `--color-indigo-*` inside `[data-ui-style="<new>"]`), so all 6 user accent overrides continue to work across all 12 themes in both UI styles.
5. **Preserve `[data-density="compact"]` orthogonality**: define density spacing tokens (`--ce-table-cell-py`, `--ce-sidebar-pad`) or scope compact overrides so both `Classic` and `<new>` honor Compact mode across desktop and mobile viewports.

---

## Primary Sources Cited

- **Tailwind CSS v4 Official Documentation — Theme Variables (`@theme`, `@theme inline`, referencing other variables):** <https://tailwindcss.com/docs/theme>
- **Tailwind CSS v4 Official Documentation — Adding Custom Styles (`@layer`, `@custom-variant`, `@utility`):** <https://tailwindcss.com/docs/adding-custom-styles>
- **Tailwind CSS v4 Official Documentation — Dark Mode (`@custom-variant dark` with `:where()`):** <https://tailwindcss.com/docs/dark-mode>
- **Tailwind CSS v4.3.5 Source & Compiler (installed in repo):** `app/node_modules/tailwindcss/index.css` (lines 1–535), `app/node_modules/tailwindcss/theme.css`, and `compile()` output from `app/node_modules/tailwindcss/dist/lib.mjs`.
- **W3C CSS Cascading and Inheritance Level 5 (Candidate Recommendation — §6.4 Cascade Layers & unlayered precedence):** <https://www.w3.org/TR/css-cascade-5/#layering>
- **W3C CSS Custom Properties for Cascading Variables Module Level 1 (§3 `var()` computed-value resolution):** <https://www.w3.org/TR/css-variables-1/#using-variables>
- **W3C Selectors Level 4 (`:where()` zero specificity):** <https://www.w3.org/TR/selectors-4/#zero-matches>
- **LockeLab Codebase:** `app/src/index.css` (lines 1–587), `app/src/state/settingsStore.tsx` (lines 155–166), `app/public/theme-init.js` (lines 1–65), `app/package.json`, `app/vite.config.ts`.
