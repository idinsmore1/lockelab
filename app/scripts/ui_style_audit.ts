#!/usr/bin/env bun
/**
 * On-demand headless Chrome CDP visual & invariant audit + HTML contact-sheet gallery generator.
 *
 * Verifies the stratified UI Style Overhaul matrix against production `app/dist/`:
 * - Original computed-style parity guard & zero custom WOFF2 font fetches in Original
 * - Live computed WCAG AA contrast across all 12 Color Themes × 6 Accents (72 pairs + 12 defaults)
 * - Stratified core matrix: 8 views/overlays × 3 viewports (1440×900, 1024×768, 390×844) × 4 themes
 * - Secondary views & modals spot-checks (Location, Trainer, Hall of Fame, New Tab, Shortcuts)
 * - Full 12-Color Theme sweep on the primary shell & Tracker view
 * - Comfortable vs Compact Density pass on Tracker & Damage Calculator
 * - Original vs Lab side-by-side parity pass across core views
 * - Automated DOM/computed-style invariants: zero horizontal overflow, zero `rounded-full` text badges,
 *   zero console/page errors, and zero committed PNGs (output lands in gitignored `app/.audit/`).
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ds } from "./synthetic/ds";

const SCRIPT_DIR = import.meta.dir;
const APP_DIR = path.resolve(SCRIPT_DIR, "..");
const APP_DIST_DIR = process.env.LOCKELAB_E2E_DIST || path.join(APP_DIR, "dist");
const CHROME_BIN =
  process.env.CHROME_BIN ||
  Bun.which("google-chrome") ||
  Bun.which("google-chrome-stable") ||
  Bun.which("chromium") ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const NO_SCREENSHOTS = process.argv.includes("--no-screenshots");
const OUT_ARG = process.argv.find((a) => a.startsWith("--out="));
const AUDIT_DIR = OUT_ARG
  ? path.resolve(OUT_ARG.slice("--out=".length))
  : path.join(APP_DIR, ".audit");
const SHOTS_DIR = path.join(AUDIT_DIR, "shots");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

interface ThemeSpec {
  id: string;
  name: string;
  mode: "light" | "dark";
}

const ALL_THEMES: readonly ThemeSpec[] = [
  { id: "classic", name: "Classic Slate", mode: "light" },
  { id: "pokedex", name: "Pokédex Crimson", mode: "light" },
  { id: "emerald", name: "Hoenn Emerald", mode: "light" },
  { id: "warm", name: "Silph Warm Paper", mode: "light" },
  { id: "midnight", name: "Midnight Navy", mode: "dark" },
  { id: "graphite", name: "Charcoal Graphite", mode: "dark" },
  { id: "oled", name: "OLED Obsidian", mode: "dark" },
  { id: "gengar", name: "Gengar Dusk", mode: "dark" },
  { id: "rocket", name: "Rocket Carbon", mode: "dark" },
  { id: "viridian", name: "Viridian Canopy", mode: "dark" },
  { id: "nord", name: "Nordic Frost", mode: "dark" },
  { id: "espresso", name: "Amber Espresso", mode: "dark" },
];

const REPRESENTATIVE_THEMES: readonly ThemeSpec[] = [
  ALL_THEMES[0], // Classic Slate
  ALL_THEMES[3], // Silph Warm Paper
  ALL_THEMES[4], // Midnight Navy (Dark Slate)
  ALL_THEMES[6], // OLED Obsidian
];

const EXPLICIT_ACCENTS = ["indigo", "crimson", "emerald", "amber", "violet", "sky"] as const;

interface ViewportSpec {
  id: "desktop" | "narrow" | "mobile";
  label: string;
  width: number;
  height: number;
  mobile: boolean;
}

const VIEWPORTS: readonly ViewportSpec[] = [
  { id: "desktop", label: "Desktop 1440×900", width: 1440, height: 900, mobile: false },
  { id: "narrow", label: "Narrow 1024×768", width: 1024, height: 768, mobile: false },
  { id: "mobile", label: "Mobile 390×844", width: 390, height: 844, mobile: true },
];

type CoreSurfaceId =
  | "tracker"
  | "bosses"
  | "roster"
  | "calc"
  | "pokedex"
  | "save-editor"
  | "settings"
  | "omnisearch";

type SecondarySurfaceId = "location" | "trainer" | "hall-of-fame" | "new-tab" | "shortcuts";
type SurfaceId = CoreSurfaceId | SecondarySurfaceId;

const CORE_SURFACES: ReadonlyArray<{ id: CoreSurfaceId; label: string }> = [
  { id: "tracker", label: "Tracker" },
  { id: "bosses", label: "Bosses" },
  { id: "roster", label: "Roster" },
  { id: "calc", label: "Damage Calculator" },
  { id: "pokedex", label: "Pokédex (Eevee)" },
  { id: "save-editor", label: "Save Editor" },
  { id: "settings", label: "Settings Drawer" },
  { id: "omnisearch", label: "Omnisearch" },
];

const SECONDARY_SURFACES: ReadonlyArray<{ id: SecondarySurfaceId; label: string }> = [
  { id: "location", label: "LocationView" },
  { id: "trainer", label: "TrainerView" },
  { id: "hall-of-fame", label: "HallOfFameView" },
  { id: "new-tab", label: "NewTabView" },
  { id: "shortcuts", label: "KeyboardShortcutsModal" },
];

interface CaptureRecord {
  id: string;
  section: "matrix" | "secondary" | "themes" | "density" | "parity";
  surface: SurfaceId;
  surfaceLabel: string;
  uiStyle: "original" | "lab";
  themeId: string;
  themeName: string;
  density: "comfortable" | "compact";
  viewportId: ViewportSpec["id"];
  viewportLabel: string;
  file: string | null;
  overflowPx: number;
  roundedFullViolations: string[];
  passed: boolean;
}

interface ContrastSummary {
  checkedPairs: number;
  checkedDefaults: number;
  failures: string[];
}

function readGlobalHeaders(rootDir: string): Record<string, string> {
  const file = path.join(rootDir, "_headers");
  const headers: Record<string, string> = {};
  if (!existsSync(file)) return headers;
  let inGlobalBlock = false;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      inGlobalBlock = line.trim() === "/*";
      continue;
    }
    if (!inGlobalBlock) continue;
    const idx = line.indexOf(":");
    if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return headers;
}

function parseRgb(colorStr: string): [number, number, number] | null {
  const s = colorStr.trim();
  const hex3 = s.match(/^#([0-9a-fA-F]{3})$/);
  if (hex3) {
    const h = hex3[1];
    return [
      Number.parseInt(h[0] + h[0], 16),
      Number.parseInt(h[1] + h[1], 16),
      Number.parseInt(h[2] + h[2], 16),
    ];
  }
  const hex = s.match(/^#([0-9a-fA-F]{6})$/);
  if (hex) {
    const h = hex[1];
    return [
      Number.parseInt(h.slice(0, 2), 16),
      Number.parseInt(h.slice(2, 4), 16),
      Number.parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function contrastRatio(fg: string, bg: string): number {
  const c1 = parseRgb(fg);
  const c2 = parseRgb(bg);
  if (!c1 || !c2) throw new Error(`Unable to parse RGB colors: fg="${fg}", bg="${bg}"`);
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

class CDPClient {
  private ws: WebSocket;
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  public consoleErrors: string[] = [];
  public pageErrors: string[] = [];

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
          else entry.resolve(msg.result);
        }
      } else if (msg.method === "Runtime.exceptionThrown") {
        const details = msg.params?.exceptionDetails;
        this.pageErrors.push(details?.exception?.description || details?.text || "Uncaught page exception");
      } else if (msg.method === "Console.messageAdded" && msg.params?.message?.level === "error") {
        this.consoleErrors.push(msg.params.message.text || "Console error");
      }
    };
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send<any>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Runtime.evaluate failed: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description ?? ""}`,
      );
    }
    return res.result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

async function readDevToolsWsUrl(chrome: ReturnType<typeof Bun.spawn>): Promise<string> {
  const reader = (chrome.stderr as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Chrome exited before publishing DevTools URL:\n" + buf);
    buf += dec.decode(value, { stream: true });
    const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) return m[1];
  }
}

function buildSeedRunState() {
  const runId = "run-audit-platinum";
  return {
    runId,
    runsStorage: {
      version: 1,
      activeRunId: runId,
      runs: [
        {
          id: runId,
          gameId: "platinum",
          name: "Sinnoh Audit",
          rules: ["first-encounter", "dupes-clause", "level-caps"],
          createdAt: "2026-01-01T00:00:00.000Z",
          encounters: {
            starter: {
              locationId: "starter",
              outcome: "caught",
              pokemonSlug: "infernape",
              nickname: "Blaze",
              level: 36,
              status: "party",
              deathNote: "",
              caughtAt: "2026-01-01T00:00:00.000Z",
              ability: "blaze",
              nature: "jolly",
              heldItem: "expert-belt",
              moves: ["close-combat", "flamethrower", "mach-punch", "grass-knot"],
              ivs: { hp: 28, attack: 31, defense: 22, sp_atk: 26, sp_def: 20, speed: 31 },
              evs: { hp: 0, attack: 180, defense: 0, sp_atk: 76, sp_def: 0, speed: 252 },
            },
            "sinnoh-route-201": {
              locationId: "sinnoh-route-201",
              outcome: "caught",
              pokemonSlug: "staraptor",
              nickname: "Aero",
              level: 35,
              status: "party",
              deathNote: "",
              caughtAt: "2026-01-01T01:00:00.000Z",
              ability: "intimidate",
              nature: "adamant",
              moves: ["return", "brave-bird", "close-combat", "u-turn"],
            },
            "sinnoh-route-202": {
              locationId: "sinnoh-route-202",
              outcome: "caught",
              pokemonSlug: "luxray",
              nickname: "Spark",
              level: 34,
              status: "party",
              deathNote: "",
              caughtAt: "2026-01-01T02:00:00.000Z",
              ability: "intimidate",
              nature: "adamant",
              moves: ["spark", "crunch", "ice-fang", "thunder-wave"],
            },
            "sinnoh-route-203": {
              locationId: "sinnoh-route-203",
              outcome: "caught",
              pokemonSlug: "garchomp",
              nickname: "Chomp",
              level: 36,
              status: "party",
              deathNote: "",
              caughtAt: "2026-01-01T03:00:00.000Z",
              ability: "sand-veil",
              nature: "jolly",
              moves: ["earthquake", "dragon-claw", "crunch", "swords-dance"],
            },
            "sinnoh-route-204": {
              locationId: "sinnoh-route-204",
              outcome: "caught",
              pokemonSlug: "gyarados",
              nickname: "Leviathan",
              level: 35,
              status: "box",
              deathNote: "",
              caughtAt: "2026-01-01T04:00:00.000Z",
              ability: "intimidate",
              nature: "impish",
              moves: ["waterfall", "ice-fang", "dragon-dance", "bite"],
            },
            "oreburgh-mine": {
              locationId: "oreburgh-mine",
              outcome: "caught",
              pokemonSlug: "geodude",
              nickname: "Pebble",
              level: 14,
              status: "dead",
              deathNote: "Crit by Roserade",
              caughtAt: "2026-01-01T05:00:00.000Z",
            },
          },
          beatenTrainers: {
            "leader-roark": {
              beaten: true,
              beatenAt: "2026-01-01T06:00:00.000Z",
              teamLocationIds: ["starter", "sinnoh-route-201"],
              notes: "Lead Chimchar sweep",
            },
            "leader-gardenia": {
              beaten: true,
              beatenAt: "2026-01-01T07:00:00.000Z",
              teamLocationIds: ["starter", "sinnoh-route-201", "sinnoh-route-202"],
              notes: "Lost Pebble to Magical Leaf crit",
            },
          },
          hallOfFame: {
            completedAt: "2026-01-05T00:00:00.000Z",
            championTrainerId: null,
            notes: "Tactile Field Notebook audit run!",
            team: [
              {
                locationId: "starter",
                pokemonSlug: "infernape",
                nickname: "Blaze",
                level: 62,
                survivedGauntlet: true,
                ability: "blaze",
                nature: "jolly",
                heldItem: "expert-belt",
                moves: ["close-combat", "flamethrower", "mach-punch", "grass-knot"],
              },
              {
                locationId: "sinnoh-route-201",
                pokemonSlug: "staraptor",
                nickname: "Aero",
                level: 61,
                survivedGauntlet: true,
                ability: "intimidate",
                nature: "adamant",
                moves: ["return", "brave-bird", "close-combat", "u-turn"],
              },
              {
                locationId: "sinnoh-route-203",
                pokemonSlug: "garchomp",
                nickname: "Chomp",
                level: 62,
                survivedGauntlet: false,
                ability: "sand-veil",
                nature: "jolly",
                moves: ["earthquake", "dragon-claw", "crunch", "swords-dance"],
              },
            ],
          },
        },
      ],
    },
    tabsStorage: {
      tabs: [
        { id: "run", kind: "run", slug: "run", label: "Encounters", pinned: true },
        { id: "bosses", kind: "bosses", slug: "bosses", label: "Bosses", pinned: true },
        { id: "roster", kind: "roster", slug: "roster", label: "Roster", pinned: true },
        { id: "hallOfFame", kind: "hallOfFame", slug: "hallOfFame", label: "Hall of Fame", pinned: true },
        { id: "pokemon:eevee", kind: "pokemon", slug: "eevee", label: "Eevee", pinned: false },
        { id: "location:sinnoh-route-201", kind: "location", slug: "sinnoh-route-201", label: "Route 201", pinned: false },
        { id: "trainer:leader-roark", kind: "trainer", slug: "leader-roark", label: "Roark", pinned: false },
        { id: "new:audit", kind: "new", slug: "new-audit", label: "New Tab", pinned: false },
      ],
      activeTabId: "run",
    },
  };
}

const INVARIANT_AUDIT_JS = `(() => {
  const sw = document.documentElement.scrollWidth;
  const cw = document.documentElement.clientWidth;
  const overflowPx = Math.max(0, sw - cw);

  // Check for rounded-full regressions on text badges / tags / status labels
  const roundedFullViolations = [];
  const all = document.querySelectorAll("*");
  for (const el of all) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 8) continue;

    const cls = typeof el.className === "string" ? el.className : "";
    const hasRoundedFullClass = /\\brounded-full\\b/.test(cls);
    const br = parseFloat(style.borderTopLeftRadius) || 0;
    const looksPill = hasRoundedFullClass || br >= 999;
    if (!looksPill) continue;

    // Exclude circular elements (icon buttons, avatars, status dots, switches)
    const isNearlySquare = Math.abs(rect.width - rect.height) <= 6;
    if (isNearlySquare) continue;

    // Exclude role="switch", progress bars, drag handles, mobile omni pill capsule & segmented dock
    if (el.getAttribute("role") === "switch") continue;
    if (el.closest('[role="switch"]')) continue;
    if (el.hasAttribute("data-sheet-drag-handle") || el.getAttribute("aria-hidden") === "true") continue;
    if (el.closest('[data-mobile-omni-dock]') || el.hasAttribute("data-mobile-omni-dock")) continue;
    if (el.closest('nav[aria-label*="Mobile"]') || el.matches('nav[aria-label*="Mobile"]')) continue;
    // Exclude structural mobile bottom dock pill (large floating capsule containing buttons/nav)
    if (rect.height >= 44 && rect.width >= 200 && el.querySelectorAll("button").length >= 2) continue;

    // Gather visible text content (ignoring screen-reader-only spans)
    const text = (el.innerText || "").trim().replace(/\\s+/g, " ");
    if (!text) continue;

    // Only flag compact badge/tag/label/chip shapes (not large modal containers or inputs)
    if (rect.height <= 42 && text.length <= 64) {
      roundedFullViolations.push(
        el.tagName.toLowerCase() +
        '("' + text.slice(0, 32) + '", ' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ', cls="' + cls.slice(0, 80) + '")'
      );
    }
  }

  return {
    overflowPx,
    scrollWidth: sw,
    clientWidth: cw,
    roundedFullViolations: roundedFullViolations.slice(0, 12),
    uiStyle: document.documentElement.dataset.uiStyle || "",
    theme: document.documentElement.dataset.theme || "",
    density: document.documentElement.dataset.density || "",
    bodyFont: getComputedStyle(document.body).fontFamily,
  };
})()`;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderContactSheetHtml(opts: {
  captures: CaptureRecord[];
  contrast: ContrastSummary;
  originalParityPassed: boolean;
  originalWoff2Requests: string[];
  labWoff2Requests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  failures: string[];
}): string {
  const totalCaps = opts.captures.length;
  const passedCaps = opts.captures.filter((c) => c.passed).length;
  const sections: Array<{ id: CaptureRecord["section"]; title: string; subtitle: string }> = [
    {
      id: "matrix",
      title: "1. Stratified Core Matrix (8 Views/Overlays × 3 Viewports × 4 Representative Themes)",
      subtitle: "Classic Slate, Silph Warm Paper, Midnight Navy, OLED Obsidian across 1440×900, 1024×768, and 390×844.",
    },
    {
      id: "secondary",
      title: "2. Secondary Views & Modals Spot-Checks",
      subtitle: "LocationView, TrainerView, HallOfFameView, NewTabView, and KeyboardShortcutsModal across Desktop & Mobile (Light & Dark).",
    },
    {
      id: "themes",
      title: "3. Full 12-Color Theme Sweep (Primary Shell & Tracker)",
      subtitle: "All 4 Light + 8 Dark themes verified at 1440×900 and 390×844.",
    },
    {
      id: "density",
      title: "4. Comfortable vs Compact Density Pass (Tracker & Damage Calculator)",
      subtitle: "Identical typography scale with tightened spacing and 36px → 32px desktop controls.",
    },
    {
      id: "parity",
      title: "5. Original vs Lab Side-by-Side Parity Pass",
      subtitle: "Direct comparison verifying Original visual stability alongside Lab upgrades.",
    },
  ];

  const cardHtml = (c: CaptureRecord) => `
    <figure class="shot-card ${c.passed ? "ok" : "fail"}" data-surface="${c.surface}" data-viewport="${c.viewportId}" data-theme="${c.themeId}" data-style="${c.uiStyle}">
      <figcaption>
        <div class="cap-title">${escapeHtml(c.surfaceLabel)} <span class="badge ${c.uiStyle}">${c.uiStyle}</span></div>
        <div class="cap-meta">${escapeHtml(c.themeName)} · ${escapeHtml(c.viewportLabel)} · ${c.density}</div>
        <div class="cap-status ${c.passed ? "ok" : "fail"}">
          ${c.passed ? "PASS (0 overflow, 0 pill regressions)" : `FAIL (overflow=${c.overflowPx}px, pills=${c.roundedFullViolations.length})`}
        </div>
      </figcaption>
      ${c.file ? `<a href="${escapeHtml(c.file)}" target="_blank"><img loading="lazy" src="${escapeHtml(c.file)}" alt="${escapeHtml(c.id)}" /></a>` : `<div class="no-img">Screenshot skipped (--no-screenshots)</div>`}
    </figure>
  `;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>LockeLab UI Style Visual &amp; Invariant Audit Contact Sheet</title>
  <style>
    :root { color-scheme: dark; --bg: #0f1420; --surface: #171f30; --well: #111827; --border: #28354e; --text: #f1f5f9; --muted: #94a3b8; --ok: #10b981; --fail: #f43f5e; --accent: #6366f1; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
    header { position: sticky; top: 0; z-index: 20; background: rgba(15, 20, 32, 0.94); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); padding: 14px 20px; }
    h1 { margin: 0 0 6px; font-size: 18px; }
    .summary { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12px; color: var(--muted); }
    .pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); font-weight: 600; color: var(--text); }
    .pill.ok { border-color: rgba(16, 185, 129, 0.45); color: #6ee7b7; }
    .pill.fail { border-color: rgba(244, 63, 94, 0.5); color: #fda4af; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    select { background: var(--well); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px; font-size: 12px; }
    main { max-width: 1680px; margin: 0 auto; padding: 20px; }
    section { margin-bottom: 36px; }
    section h2 { margin: 0 0 4px; font-size: 16px; }
    section p.sub { margin: 0 0 14px; font-size: 12px; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
    .shot-card { margin: 0; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
    .shot-card.fail { border-color: var(--fail); }
    figcaption { padding: 9px 11px; border-bottom: 1px solid var(--border); background: var(--well); }
    .cap-title { font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .cap-meta { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .cap-status { font-size: 11px; font-weight: 600; margin-top: 4px; }
    .cap-status.ok { color: #6ee7b7; }
    .cap-status.fail { color: #fda4af; }
    .badge { font-size: 10px; text-transform: uppercase; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--border); }
    .badge.lab { background: rgba(99, 102, 241, 0.2); border-color: rgba(129, 140, 248, 0.45); color: #c7d2fe; }
    .badge.original { background: rgba(148, 163, 184, 0.14); color: #cbd5e1; }
    .shot-card img { display: block; width: 100%; height: auto; background: #000; }
    .no-img { padding: 28px; text-align: center; font-size: 12px; color: var(--muted); }
    .errors-box { background: rgba(244, 63, 94, 0.12); border: 1px solid rgba(244, 63, 94, 0.45); border-radius: 10px; padding: 12px 16px; margin-bottom: 20px; font-size: 12px; }
    .errors-box pre { margin: 6px 0 0; white-space: pre-wrap; color: #fecdd3; }
  </style>
</head>
<body>
  <header>
    <h1>LockeLab UI Style Visual &amp; Invariant Audit Contact Sheet</h1>
    <div class="summary">
      <span class="pill ${passedCaps === totalCaps ? "ok" : "fail"}">Captures: ${passedCaps}/${totalCaps} passed</span>
      <span class="pill ${opts.contrast.failures.length === 0 ? "ok" : "fail"}">Live Contrast: ${opts.contrast.checkedPairs} Theme×Accent pairs + ${opts.contrast.checkedDefaults} defaults</span>
      <span class="pill ${opts.originalParityPassed ? "ok" : "fail"}">Original Parity &amp; 0 WOFF2 Fetches: ${opts.originalParityPassed ? "PASS" : "FAIL"} (${opts.originalWoff2Requests.length} WOFF2 in Original, ${opts.labWoff2Requests.length} in Lab)</span>
      <span class="pill ${opts.consoleErrors.length + opts.pageErrors.length === 0 ? "ok" : "fail"}">Errors: ${opts.consoleErrors.length} console / ${opts.pageErrors.length} page</span>
    </div>
    <div class="filters">
      <select id="f-surface"><option value="">All Views/Overlays</option>${[...CORE_SURFACES, ...SECONDARY_SURFACES].map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join("")}</select>
      <select id="f-vp"><option value="">All Viewports</option>${VIEWPORTS.map((v) => `<option value="${v.id}">${escapeHtml(v.label)}</option>`).join("")}</select>
      <select id="f-theme"><option value="">All Themes</option>${ALL_THEMES.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join("")}</select>
      <select id="f-style"><option value="">All UI Styles</option><option value="lab">Lab</option><option value="original">Original</option></select>
    </div>
  </header>
  <main>
    ${opts.failures.length > 0 ? `<div class="errors-box"><strong>Audit Failures (${opts.failures.length})</strong><pre>${escapeHtml(opts.failures.join("\n"))}</pre></div>` : ""}
    ${sections
      .map((sec) => {
        const items = opts.captures.filter((c) => c.section === sec.id);
        if (items.length === 0) return "";
        return `<section><h2>${escapeHtml(sec.title)} (${items.length})</h2><p class="sub">${escapeHtml(sec.subtitle)}</p><div class="grid">${items.map(cardHtml).join("")}</div></section>`;
      })
      .join("")}
  </main>
  <script>
    const filters = ["f-surface", "f-vp", "f-theme", "f-style"].map((id) => document.getElementById(id));
    function applyFilters() {
      const [s, v, t, st] = filters.map((el) => el.value);
      for (const el of document.querySelectorAll(".shot-card")) {
        const ok = (!s || el.dataset.surface === s) && (!v || el.dataset.viewport === v) && (!t || el.dataset.theme === t) && (!st || el.dataset.style === st);
        el.style.display = ok ? "" : "none";
      }
    }
    filters.forEach((el) => el.addEventListener("change", applyFilters));
  </script>
</body>
</html>`;
}

async function main(): Promise<void> {
  if (!existsSync(path.join(APP_DIST_DIR, "index.html"))) {
    throw new Error(`Production bundle not found at ${APP_DIST_DIR}. Run \`bun run build\` first.`);
  }
  if (!existsSync(CHROME_BIN)) {
    throw new Error(`Chrome binary not found at ${CHROME_BIN}. Set CHROME_BIN to a valid Chrome/Chromium path.`);
  }

  rmSync(AUDIT_DIR, { recursive: true, force: true });
  mkdirSync(SHOTS_DIR, { recursive: true });

  const globalHeaders = readGlobalHeaders(APP_DIST_DIR);
  const requestedWoff2: string[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/api/")) {
        if (url.pathname === "/api/auth/session") {
          return Response.json({ accountId: null, providers: [] }, { headers: { "Cache-Control": "no-store" } });
        }
        return new Response(null, { status: 404 });
      }
      if (url.pathname.endsWith(".woff2")) {
        requestedWoff2.push(url.pathname);
      }
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      if (rel === "privacy" || rel === "terms") rel += ".html";
      if (!rel || rel.endsWith("/")) rel += "index.html";
      let target = path.resolve(APP_DIST_DIR, rel);
      if (!target.startsWith(APP_DIST_DIR + path.sep) || !existsSync(target) || statSync(target).isDirectory()) {
        target = path.join(APP_DIST_DIR, "index.html");
      }
      const ext = path.extname(target).toLowerCase();
      return new Response(Bun.file(target), {
        headers: {
          ...globalHeaders,
          "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        },
      });
    },
  });

  const userDataDir = mkdtempSync(path.join(tmpdir(), "lockelab-audit-"));
  const chrome = Bun.spawn(
    [
      CHROME_BIN,
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-background-timer-throttling",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );

  const captures: CaptureRecord[] = [];
  const failures: string[] = [];
  const contrastSummary: ContrastSummary = { checkedPairs: 0, checkedDefaults: 0, failures: [] };
  let originalParityPassed = true;
  let originalWoff2Requests: string[] = [];
  let labWoff2Requests: string[] = [];
  let saveLoadedInEditor = false;
  let cdp: CDPClient | null = null;

  try {
    const browserWs = await readDevToolsWsUrl(chrome);
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const listUrl = `${browserWs.replace(/^ws/, "http").replace(/\/devtools\/browser\/.*$/, "")}/json/list`;
    const targets = (await (await fetch(listUrl)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) throw new Error("No Chrome page target found");

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("WebSocket failed"));
    });
    cdp = new CDPClient(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Console.enable");

    const seed = buildSeedRunState();
    const syntheticPlatinumSaveB64 = Buffer.from(ds("platinum")).toString("base64");

    async function setViewport(vp: ViewportSpec): Promise<void> {
      await cdp!.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.mobile ? 2 : 1,
        mobile: vp.mobile,
      });
      await Bun.sleep(60);
    }

    async function waitForExpr(expr: string, label: string, timeoutMs = 8000): Promise<void> {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const ok = await cdp!.eval<boolean>(`Boolean(${expr})`);
        if (ok) return;
        await Bun.sleep(60);
      }
      const diag = await cdp!.eval<string>(
        `JSON.stringify({ dialog: Boolean(document.querySelector('[role="dialog"]')), main: (document.querySelector("main")?.innerText || "").slice(0, 140), body: (document.body?.innerText || "").slice(0, 140) })`,
      );
      throw new Error(`Timed out waiting for: ${label} | diag=${diag}`);
    }

    async function applySettingsLive(opts: {
      uiStyle: "original" | "lab";
      theme: ThemeSpec;
      accent?: string;
      density?: "comfortable" | "compact";
      reload?: boolean;
    }): Promise<void> {
      const density = opts.density ?? "comfortable";
      const accent = opts.accent ?? "default";
      await cdp!.eval(`(() => {
        const next = {
          version: 1,
          theme: ${JSON.stringify(opts.theme.id)},
          accent: ${JSON.stringify(accent)},
          density: ${JSON.stringify(density)},
          followSystem: false,
          showLeagueBosses: true,
          showStoryBattles: true,
          promptBossVictoryTeam: true,
          mobileSwipeTabs: true,
          uiStyle: ${JSON.stringify(opts.uiStyle)},
        };
        localStorage.setItem("lockelab:settings:v1", JSON.stringify(next));
        if (!${Boolean(opts.reload)}) {
          document.documentElement.setAttribute("data-ui-style", ${JSON.stringify(opts.uiStyle)});
          document.documentElement.setAttribute("data-theme", ${JSON.stringify(opts.theme.id)});
          document.documentElement.setAttribute("data-theme-mode", ${JSON.stringify(opts.theme.mode)});
          document.documentElement.setAttribute("data-density", ${JSON.stringify(density)});
          if (${JSON.stringify(accent)} === "default") document.documentElement.removeAttribute("data-accent");
          else document.documentElement.setAttribute("data-accent", ${JSON.stringify(accent)});
        }
      })()`);
      if (opts.reload) {
        saveLoadedInEditor = false;
        await cdp!.send("Page.navigate", { url: `${baseUrl}/?audit=${opts.uiStyle}-${opts.theme.id}-${density}-${Date.now()}` });
        await Bun.sleep(350);
        await waitForExpr(
          `document.documentElement.dataset.uiStyle === ${JSON.stringify(opts.uiStyle)} && document.documentElement.dataset.theme === ${JSON.stringify(opts.theme.id)} && Boolean(document.querySelector("main")) && !document.body.innerText.includes("Loading")`,
          `boot ${opts.uiStyle}/${opts.theme.id}`,
          12000,
        );
      } else {
        await Bun.sleep(60);
      }
    }

    async function closeOverlays(): Promise<void> {
      for (let i = 0; i < 3; i++) {
        const hasDialog = await cdp!.eval<boolean>(`Boolean(document.querySelector('[role="dialog"]'))`);
        if (!hasDialog) return;
        await cdp!.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
        await Bun.sleep(80);
      }
    }

    async function openMode(mode: "Tracker" | "Calc" | "Editor"): Promise<void> {
      await closeOverlays();
      const clicked = await cdp!.eval<boolean>(`(() => {
        const desktopBtn = Array.from(document.querySelectorAll('[role="group"][aria-label="Workspace mode"] button'))
          .find((b) => (b.textContent || "").trim() === ${JSON.stringify(mode)});
        if (desktopBtn && getComputedStyle(desktopBtn).display !== "none" && desktopBtn.offsetParent !== null) {
          desktopBtn.click();
          return true;
        }
        return false;
      })()`);
      if (!clicked) {
        // Mobile viewport: open tab switcher sheet and click the mode tile
        await cdp!.eval(`(() => {
          const trigger = document.querySelector('button[aria-label^="Open tab deck"]');
          if (trigger) trigger.click();
        })()`);
        await waitForExpr(`Boolean(document.querySelector('[role="dialog"]'))`, "Mobile tab switcher open");
        await cdp!.eval(`(() => {
          const targetLabel = ${JSON.stringify(mode === "Calc" ? "Damage Calc" : mode === "Editor" ? "Save Editor" : "Encounters")};
          const btn = Array.from(document.querySelectorAll('[role="dialog"] button'))
            .find((b) => (b.textContent || "").includes(targetLabel));
          if (btn) btn.click();
        })()`);
        await Bun.sleep(200);
      }
      await Bun.sleep(150);
    }

    async function activateTab(tabLabel: string): Promise<void> {
      await openMode("Tracker");
      const clickedDesktop = await cdp!.eval<boolean>(`(() => {
        const tab = Array.from(document.querySelectorAll('[role="tab"]'))
          .find((t) => (t.textContent || "").includes(${JSON.stringify(tabLabel)}) && t.offsetParent !== null);
        if (tab) {
          tab.click();
          return true;
        }
        return false;
      })()`);
      if (!clickedDesktop) {
        // Mobile: open tab switcher sheet and select tab
        await cdp!.eval(`(() => {
          const trigger = document.querySelector('button[aria-label^="Open tab deck"]');
          if (trigger) trigger.click();
        })()`);
        await waitForExpr(`Boolean(document.querySelector('[role="dialog"]'))`, `Mobile switcher for ${tabLabel}`);
        await cdp!.eval(`(() => {
          const btn = Array.from(document.querySelectorAll('[role="dialog"] button'))
            .find((b) => (b.textContent || "").includes(${JSON.stringify(tabLabel)}));
          if (btn) btn.click();
        })()`);
      }
      await Bun.sleep(160);
    }

    async function openSurface(surface: SurfaceId): Promise<void> {
      await closeOverlays();
      switch (surface) {
        case "tracker":
          await activateTab("Encounters");
          await waitForExpr(`(document.body.innerText || "").includes("Route 201")`, "Tracker ready");
          break;
        case "bosses":
          await activateTab("Bosses");
          await waitForExpr(`(document.body.innerText || "").includes("Roark")`, "Bosses ready");
          break;
        case "roster":
          await activateTab("Roster");
          await waitForExpr(`/Active Party/i.test(document.body.innerText || "")`, "Roster ready");
          break;
        case "calc":
          await openMode("Calc");
          await waitForExpr(`/Your Team/i.test(document.body.innerText || "")`, "Calc ready");
          break;
        case "pokedex":
          await activateTab("Eevee");
          await waitForExpr(`/Eevee/i.test(document.body.innerText || "") && /Base Stats/i.test(document.body.innerText || "")`, "Pokédex ready");
          break;
        case "save-editor":
          await openMode("Editor");
          await waitForExpr(
            `/Open a Save File|Export \\.sav|Verify & Export/i.test(document.body.innerText || "")`,
            "Save Editor mounted",
            10000,
          );
          if (!saveLoadedInEditor) {
            const needsLoad = await cdp!.eval<boolean>(`/Open a Save File/i.test(document.body.innerText || "")`);
            if (needsLoad) {
              await cdp!.eval(`(async () => {
                const bin = Uint8Array.from(atob(${JSON.stringify(syntheticPlatinumSaveB64)}), (c) => c.charCodeAt(0));
                const root = await navigator.storage.getDirectory();
                const handle = await root.getFileHandle("platinum-audit.sav", { create: true });
                const writer = await handle.createWritable();
                await writer.write(bin);
                await writer.close();
                window.showOpenFilePicker = async () => [handle];
                const btn = Array.from(document.querySelectorAll("button")).find((b) =>
                  /Choose Save File/i.test(b.textContent || "") && b.offsetParent !== null,
                );
                if (btn) btn.click();
              })()`);
              await waitForExpr(
                `/Export \\.sav|Verify & Export/i.test(document.body.innerText || "") && !/Open a Save File/i.test(document.body.innerText || "")`,
                "Synthetic Platinum save loaded in Editor",
                10000,
              );
            }
            saveLoadedInEditor = true;
          }
          break;
        case "settings":
          await activateTab("Encounters");
          await cdp!.eval(`(() => {
            const btn = document.querySelector('button[aria-label="Open Appearance and Settings"]');
            if (btn) btn.click();
          })()`);
          await waitForExpr(`Boolean(document.querySelector('[role="dialog"]')) && /Appearance/i.test(document.body.innerText || "")`, "SettingsDrawer open");
          break;
        case "omnisearch":
          await activateTab("Encounters");
          await cdp!.eval(`(() => {
            const btn = document.querySelector('button[aria-label="Open Omnisearch"], button[aria-label*="Search"], button[title*="Omnisearch"]');
            if (btn && btn.offsetParent !== null) btn.click();
            else window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
          })()`);
          await waitForExpr(`Boolean(document.querySelector('[role="dialog"] input[role="combobox"]'))`, "Omnisearch open");
          await cdp!.eval(`(() => {
            const input = document.querySelector('[role="dialog"] input[role="combobox"]');
            if (input) {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
              setter.call(input, "garchomp");
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }
          })()`);
          await Bun.sleep(150);
          break;
        case "location":
          await activateTab("Route 201");
          await waitForExpr(`/Wild Pokémon/i.test(document.body.innerText || "")`, "LocationView ready");
          break;
        case "trainer":
          await activateTab("Roark");
          await waitForExpr(`/Party/i.test(document.body.innerText || "")`, "TrainerView ready");
          break;
        case "hall-of-fame":
          await activateTab("Hall of Fame");
          await waitForExpr(`/Champion Record/i.test(document.body.innerText || "")`, "HallOfFameView ready");
          break;
        case "new-tab":
          await activateTab("New Tab");
          await waitForExpr(`/Open in this tab/i.test(document.body.innerText || "")`, "NewTabView ready");
          break;
        case "shortcuts":
          await activateTab("Encounters");
          await cdp!.eval(`(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          })()`);
          await waitForExpr(`Boolean(document.querySelector('[role="dialog"]')) && /Keyboard Shortcuts/i.test(document.body.innerText || "")`, "KeyboardShortcutsModal open");
          break;
      }
      await Bun.sleep(120);
    }

    async function auditAndCapture(params: {
      section: CaptureRecord["section"];
      surface: SurfaceId;
      surfaceLabel: string;
      uiStyle: "original" | "lab";
      theme: ThemeSpec;
      density: "comfortable" | "compact";
      viewport: ViewportSpec;
    }): Promise<void> {
      const id = `${params.section}_${params.surface}_${params.uiStyle}_${params.theme.id}_${params.density}_${params.viewport.id}`;
      const metrics = await cdp!.eval<{
        overflowPx: number;
        roundedFullViolations: string[];
      }>(INVARIANT_AUDIT_JS);

      const passed = metrics.overflowPx === 0 && metrics.roundedFullViolations.length === 0;
      if (!passed) {
        if (metrics.overflowPx > 0) {
          failures.push(`OVERFLOW [${id}]: ${metrics.overflowPx}px horizontal overflow`);
        }
        if (metrics.roundedFullViolations.length > 0) {
          failures.push(`ROUNDED-FULL [${id}]: ${metrics.roundedFullViolations.join("; ")}`);
        }
      }

      let relFile: string | null = null;
      if (!NO_SCREENSHOTS) {
        const shot = await cdp!.send<{ data: string }>("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
        });
        const fileName = `${id}.png`;
        writeFileSync(path.join(SHOTS_DIR, fileName), Buffer.from(shot.data, "base64"));
        relFile = `shots/${fileName}`;
      }

      captures.push({
        id,
        section: params.section,
        surface: params.surface,
        surfaceLabel: params.surfaceLabel,
        uiStyle: params.uiStyle,
        themeId: params.theme.id,
        themeName: params.theme.name,
        density: params.density,
        viewportId: params.viewport.id,
        viewportLabel: params.viewport.label,
        file: relFile,
        overflowPx: metrics.overflowPx,
        roundedFullViolations: metrics.roundedFullViolations,
        passed,
      });
    }

    // ------------------------------------------------------------------------
    // Step 0: Seed localStorage & verify Original Parity + Zero WOFF2 Font Guard
    // ------------------------------------------------------------------------
    console.log("1/6 Checking Original computed-style parity & zero custom WOFF2 font requests...");
    await setViewport(VIEWPORTS[0]);
    await cdp.send("Page.navigate", { url: baseUrl });
    await Bun.sleep(500);

    await cdp.eval(`(() => {
      localStorage.clear();
      localStorage.setItem("lockelab:runs:v1", ${JSON.stringify(JSON.stringify(seed.runsStorage))});
      localStorage.setItem("lockelab:tabs:v1:${seed.runId}", ${JSON.stringify(JSON.stringify(seed.tabsStorage))});
      localStorage.setItem("lockelab:whats-new-seen:v1", "99.0.0");
      localStorage.setItem("lockelab:settings:v1", JSON.stringify({
        version: 1,
        theme: "classic",
        accent: "default",
        density: "comfortable",
        followSystem: false,
        showLeagueBosses: true,
        showStoryBattles: true,
        promptBossVictoryTeam: true,
        mobileSwipeTabs: true,
        uiStyle: "original"
      }));
    })()`);

    requestedWoff2.length = 0;
    await applySettingsLive({ uiStyle: "original", theme: ALL_THEMES[0], reload: true });

    const origMetrics = await cdp.eval<{
      uiStyle: string;
      bodyFont: string;
      headerBg: string;
      canvasBg: string;
      surfaceBg: string;
      themeColorMeta: string;
    }>(`(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        uiStyle: document.documentElement.dataset.uiStyle || "",
        bodyFont: getComputedStyle(document.body).fontFamily,
        headerBg: root.getPropertyValue("--ce-header-bg").trim(),
        canvasBg: root.getPropertyValue("--ce-bg").trim(),
        surfaceBg: root.getPropertyValue("--ce-surface").trim(),
        themeColorMeta: (document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || "").toLowerCase(),
      };
    })()`);

    // Capture Original parity pass (Desktop & Mobile) BEFORE ever activating Lab so font guard spans every core view!
    for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
      await setViewport(vp);
      for (const s of CORE_SURFACES) {
        await openSurface(s.id);
        await auditAndCapture({
          section: "parity",
          surface: s.id,
          surfaceLabel: s.label,
          uiStyle: "original",
          theme: ALL_THEMES[0],
          density: "comfortable",
          viewport: vp,
        });
      }
    }

    originalWoff2Requests = [...requestedWoff2];
    if (originalWoff2Requests.length > 0) {
      originalParityPassed = false;
      failures.push(`ORIGINAL FONT GUARD: Expected 0 WOFF2 requests in Original, saw ${originalWoff2Requests.join(", ")}`);
    }
    if (origMetrics.bodyFont.includes("Plus Jakarta Sans")) {
      originalParityPassed = false;
      failures.push(`ORIGINAL FONT GUARD: Plus Jakarta Sans leaked into Original body fontFamily: ${origMetrics.bodyFont}`);
    }
    if (origMetrics.headerBg.toLowerCase() !== "#161e2e" || origMetrics.themeColorMeta !== "#161e2e") {
      originalParityPassed = false;
      failures.push(`ORIGINAL PARITY GUARD: Expected Classic Slate header #161e2e, got headerBg=${origMetrics.headerBg}, meta=${origMetrics.themeColorMeta}`);
    }

    // ------------------------------------------------------------------------
    // Step 2: Boot into Lab & verify Live Computed WCAG AA Contrast (12 × 6 = 72 pairs + 12 defaults)
    // ------------------------------------------------------------------------
    console.log("2/6 Checking live computed WCAG AA contrast across all 12 Themes × 6 Accents (72 pairs)...");
    requestedWoff2.length = 0;
    await setViewport(VIEWPORTS[0]);
    await applySettingsLive({ uiStyle: "lab", theme: ALL_THEMES[0], reload: true });
    await waitForExpr(`getComputedStyle(document.body).fontFamily.includes("Plus Jakarta Sans")`, "Plus Jakarta Sans active in Lab");
    labWoff2Requests = [...requestedWoff2];

    const planes = ["--ce-bg", "--ce-well", "--ce-surface", "--ce-floating", "--ce-header-bg"] as const;
    for (const theme of ALL_THEMES) {
      const accentsToCheck = ["default", ...EXPLICIT_ACCENTS] as const;
      for (const accent of accentsToCheck) {
        await applySettingsLive({ uiStyle: "lab", theme, accent });
        const tokens = await cdp.eval<Record<string, string>>(`(() => {
          const cs = getComputedStyle(document.documentElement);
          const keys = [
            "--ce-bg", "--ce-well", "--ce-surface", "--ce-floating", "--ce-header-bg",
            "--ce-text", "--ce-text-muted", "--ce-accent", "--ce-accent-hover", "--ce-accent-fg", "--ce-accent-text"
          ];
          const out = {};
          for (const k of keys) out[k] = cs.getPropertyValue(k).trim();
          return out;
        })()`);

        const ctx = `${theme.id}/${accent}`;
        for (const p of planes) {
          const rText = contrastRatio(tokens["--ce-text"], tokens[p]);
          if (rText < 7.0) {
            contrastSummary.failures.push(`CONTRAST [${ctx}]: --ce-text on ${p} = ${rText.toFixed(2)} < 7.0`);
          }
          const rMuted = contrastRatio(tokens["--ce-text-muted"], tokens[p]);
          if (rMuted < 4.5) {
            contrastSummary.failures.push(`CONTRAST [${ctx}]: --ce-text-muted on ${p} = ${rMuted.toFixed(2)} < 4.5`);
          }
          const rAccentText = contrastRatio(tokens["--ce-accent-text"], tokens[p]);
          if (rAccentText < 4.5) {
            contrastSummary.failures.push(`CONTRAST [${ctx}]: --ce-accent-text on ${p} = ${rAccentText.toFixed(2)} < 4.5`);
          }
        }
        const rFill = contrastRatio(tokens["--ce-accent-fg"] || "#ffffff", tokens["--ce-accent"]);
        if (rFill < 4.5) {
          contrastSummary.failures.push(`CONTRAST [${ctx}]: --ce-accent-fg on --ce-accent = ${rFill.toFixed(2)} < 4.5`);
        }
        const rHover = contrastRatio(tokens["--ce-accent-fg"] || "#ffffff", tokens["--ce-accent-hover"]);
        if (rHover < 4.5) {
          contrastSummary.failures.push(`CONTRAST [${ctx}]: --ce-accent-fg on --ce-accent-hover = ${rHover.toFixed(2)} < 4.5`);
        }

        if (accent === "default") contrastSummary.checkedDefaults += 1;
        else contrastSummary.checkedPairs += 1;
      }
    }
    failures.push(...contrastSummary.failures);

    // ------------------------------------------------------------------------
    // Step 3: Stratified Core Matrix (8 views × 3 viewports × 4 representative themes)
    //         Also records Lab side of the Parity section on Classic Desktop/Mobile
    // ------------------------------------------------------------------------
    console.log("3/6 Running Stratified Core Matrix (8 views × 3 viewports × 4 representative themes)...");
    for (const theme of REPRESENTATIVE_THEMES) {
      await applySettingsLive({ uiStyle: "lab", theme, accent: "default", density: "comfortable" });
      for (const vp of VIEWPORTS) {
        await setViewport(vp);
        for (const s of CORE_SURFACES) {
          await openSurface(s.id);
          await auditAndCapture({
            section: "matrix",
            surface: s.id,
            surfaceLabel: s.label,
            uiStyle: "lab",
            theme,
            density: "comfortable",
            viewport: vp,
          });
          // Reuse Lab Classic Desktop & Mobile captures in Parity comparison section too
          if (theme.id === "classic" && (vp.id === "desktop" || vp.id === "mobile")) {
            const latest = captures[captures.length - 1];
            captures.push({ ...latest, id: `parity_${latest.id}`, section: "parity" });
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // Step 4: Secondary Views & Modals Spot-Checks (Desktop & Mobile × Light & Dark)
    // ------------------------------------------------------------------------
    console.log("4/6 Running Secondary Views & Modals spot-checks...");
    for (const theme of [ALL_THEMES[0], ALL_THEMES[4]]) {
      await applySettingsLive({ uiStyle: "lab", theme, accent: "default", density: "comfortable" });
      for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
        await setViewport(vp);
        for (const s of SECONDARY_SURFACES) {
          await openSurface(s.id);
          await auditAndCapture({
            section: "secondary",
            surface: s.id,
            surfaceLabel: s.label,
            uiStyle: "lab",
            theme,
            density: "comfortable",
            viewport: vp,
          });
        }
      }
    }

    // ------------------------------------------------------------------------
    // Step 5: Full 12-Color Theme Sweep on Primary Shell & Tracker (Desktop & Mobile)
    // ------------------------------------------------------------------------
    console.log("5/6 Running full 12-Color Theme sweep on Primary Shell & Tracker...");
    for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
      await setViewport(vp);
      await openSurface("tracker");
      for (const theme of ALL_THEMES) {
        await applySettingsLive({ uiStyle: "lab", theme, accent: "default", density: "comfortable" });
        await auditAndCapture({
          section: "themes",
          surface: "tracker",
          surfaceLabel: "Shell & Tracker",
          uiStyle: "lab",
          theme,
          density: "comfortable",
          viewport: vp,
        });
      }
    }

    // ------------------------------------------------------------------------
    // Step 6: Comfortable vs Compact Density Pass (Tracker & Damage Calculator)
    // ------------------------------------------------------------------------
    console.log("6/6 Running Comfortable vs Compact Density pass on Tracker & Damage Calculator...");
    for (const density of ["comfortable", "compact"] as const) {
      await applySettingsLive({ uiStyle: "lab", theme: ALL_THEMES[0], accent: "default", density });
      for (const vp of [VIEWPORTS[0], VIEWPORTS[1]]) {
        await setViewport(vp);
        for (const s of [CORE_SURFACES[0], CORE_SURFACES[3]]) {
          await openSurface(s.id);
          await auditAndCapture({
            section: "density",
            surface: s.id,
            surfaceLabel: s.label,
            uiStyle: "lab",
            theme: ALL_THEMES[0],
            density,
            viewport: vp,
          });
        }
      }
    }

    if (cdp.consoleErrors.length > 0) {
      failures.push(...cdp.consoleErrors.map((e) => `CONSOLE ERROR: ${e}`));
    }
    if (cdp.pageErrors.length > 0) {
      failures.push(...cdp.pageErrors.map((e) => `PAGE ERROR: ${e}`));
    }

    const html = renderContactSheetHtml({
      captures,
      contrast: contrastSummary,
      originalParityPassed,
      originalWoff2Requests,
      labWoff2Requests,
      consoleErrors: cdp.consoleErrors,
      pageErrors: cdp.pageErrors,
      failures,
    });
    writeFileSync(path.join(AUDIT_DIR, "index.html"), html, "utf8");
    writeFileSync(
      path.join(AUDIT_DIR, "report.json"),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          capturesCount: captures.length,
          passedCaptures: captures.filter((c) => c.passed).length,
          contrastSummary,
          originalParityPassed,
          originalWoff2Requests,
          labWoff2Requests,
          consoleErrors: cdp.consoleErrors,
          pageErrors: cdp.pageErrors,
          failures,
        },
        null,
        2,
      ),
      "utf8",
    );

    console.log(`\nContact sheet written to: ${path.join(AUDIT_DIR, "index.html")}`);
    console.log(
      `Summary: ${captures.filter((c) => c.passed).length}/${captures.length} captures passed | ` +
        `${contrastSummary.checkedPairs} Theme×Accent pairs + ${contrastSummary.checkedDefaults} defaults verified | ` +
        `${cdp.consoleErrors.length} console errors | ${cdp.pageErrors.length} page errors`,
    );

    if (failures.length > 0) {
      console.error(`\nAUDIT FAILED (${failures.length} issues):\n- ${failures.join("\n- ")}`);
      process.exitCode = 1;
    } else {
      console.log("\nALL UI STYLE AUDIT INVARIANTS PASSED!");
    }
  } finally {
    cdp?.close();
    chrome.kill();
    server.stop();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

await main();
