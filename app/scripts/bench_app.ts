#!/usr/bin/env bun
/**
 * Reproducible Web App LOC, production bundle size, Bun/JSC microbenchmark,
 * and Headless Chrome V8 CDP benchmark matching BASELINE.md / baseline.json.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

const SCRIPT_DIR = import.meta.dir;
const APP_DIR = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(APP_DIR, "..");
const APP_SRC_DIR = path.join(APP_DIR, "src");
const APP_DIST_DIR = path.join(APP_DIR, "dist");
const DIST_GAMES_DIR = path.join(REPO_ROOT, "dist", "games");
const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const BUN_BENCH_GAMES = [
  "red",
  "emerald",
  "platinum",
  "renegade-platinum-demo",
  "black-2",
  "ultra-sun",
  "scarlet",
] as const;

const PRECACHE_EXTS = new Set([".js", ".css", ".html", ".svg", ".ico", ".woff2"]);

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function countWebAppCodeLines(
  text: string,
  isCss: boolean,
): { total_lines: number; code_lines: number } {
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  let inBlock = false;
  let code = 0;
  for (const line of lines) {
    let hasCode = false;
    let i = 0;
    let inSingle = false;
    let inDouble = false;
    let inTmpl = false;
    while (i < line.length) {
      const ch = line[i];
      const next = line[i + 1] ?? "";
      if (inBlock) {
        if (ch === "*" && next === "/") {
          inBlock = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (inSingle) {
        hasCode = true;
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === "'") inSingle = false;
        i += 1;
        continue;
      }
      if (inDouble) {
        hasCode = true;
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === '"') inDouble = false;
        i += 1;
        continue;
      }
      if (inTmpl) {
        hasCode = true;
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === "`") inTmpl = false;
        i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlock = true;
        i += 2;
        continue;
      }
      if (!isCss && ch === "/" && next === "/") {
        break;
      }
      if (ch === "'") {
        inSingle = true;
        hasCode = true;
        i += 1;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        hasCode = true;
        i += 1;
        continue;
      }
      if (!isCss && ch === "`") {
        inTmpl = true;
        hasCode = true;
        i += 1;
        continue;
      }
      if (!/\s/.test(ch)) {
        hasCode = true;
      }
      i += 1;
    }
    if (hasCode) code += 1;
  }
  return { total_lines: lines.length, code_lines: code };
}

function measureAppLoc() {
  const allFiles = walkFiles(APP_SRC_DIR).filter((p) =>
    /\.(ts|tsx|css)$/.test(p),
  );
  const srcByFile: Array<{ path: string; total_lines: number; code_lines: number }> = [];
  const testByFile: Array<{ path: string; total_lines: number; code_lines: number }> = [];
  let srcTotal = 0;
  let srcCode = 0;
  let testTotal = 0;
  let testCode = 0;

  for (const filePath of allFiles) {
    const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
    const isTest = /\.test\.(ts|tsx)$/.test(filePath);
    const counts = countWebAppCodeLines(
      readFileSync(filePath, "utf8"),
      filePath.endsWith(".css"),
    );
    if (isTest) {
      testTotal += counts.total_lines;
      testCode += counts.code_lines;
      testByFile.push({ path: rel, ...counts });
    } else {
      srcTotal += counts.total_lines;
      srcCode += counts.code_lines;
      srcByFile.push({ path: rel, ...counts });
    }
  }

  return {
    summary: {
      web_app_src: {
        files: srcByFile.length,
        total_lines: srcTotal,
        code_lines: srcCode,
      },
      web_app_tests: {
        files: testByFile.length,
        total_lines: testTotal,
        code_lines: testCode,
      },
    },
    by_file: {
      web_app_src: srcByFile,
      web_app_tests: testByFile,
    },
  };
}

function measureAppDistBundle() {
  if (!existsSync(APP_DIST_DIR)) {
    throw new Error(`Missing production build directory: ${APP_DIST_DIR}`);
  }
  const files = walkFiles(APP_DIST_DIR).filter((p) => {
    const rel = path.relative(APP_DIST_DIR, p).split(path.sep).join("/");
    return !rel.startsWith("games/");
  });

  let totalRaw = 0;
  let totalGzip = 0;
  let jsRaw = 0;
  let jsGzip = 0;
  let cssRaw = 0;
  let cssGzip = 0;
  let assetsRaw = 0;
  let assetsGzip = 0;
  let precacheRaw = 0;
  let precacheGzip = 0;

  const entries: Array<{
    path: string;
    category: "js" | "css" | "assets_and_html";
    raw_bytes: number;
    gzip_bytes: number;
  }> = [];

  for (const full of files) {
    const rel = path.relative(APP_DIST_DIR, full).split(path.sep).join("/");
    const buf = readFileSync(full);
    const raw = buf.byteLength;
    const gz = gzipSync(buf, { level: 9 }).byteLength;
    const ext = path.extname(rel).toLowerCase();
    const category: "js" | "css" | "assets_and_html" =
      ext === ".js" ? "js" : ext === ".css" ? "css" : "assets_and_html";

    totalRaw += raw;
    totalGzip += gz;
    if (category === "js") {
      jsRaw += raw;
      jsGzip += gz;
    } else if (category === "css") {
      cssRaw += raw;
      cssGzip += gz;
    } else {
      assetsRaw += raw;
      assetsGzip += gz;
    }

    const isPrecached =
      (PRECACHE_EXTS.has(ext) && rel !== "sw.js" && !/^workbox-/.test(rel)) ||
      rel === "icons/apple-touch-icon-180x180.png" ||
      rel === "manifest.webmanifest";
    if (isPrecached) {
      precacheRaw += raw;
      precacheGzip += gz;
    }

    entries.push({ path: rel, category, raw_bytes: raw, gzip_bytes: gz });
  }

  const findChunk = (re: RegExp) => entries.find((e) => re.test(e.path)) ?? null;
  const entryChunk = findChunk(/^assets\/index-.*\.js$/);
  const calcChunk = findChunk(/^assets\/.*DamageCalcWorkspace.*\.js$/);
  const saveChunk = findChunk(/^assets\/save-.*\.js$/);

  return {
    excluding_games_dir: {
      file_count: entries.length,
      total_raw_bytes: totalRaw,
      total_gzip_bytes: totalGzip,
      js_raw_bytes: jsRaw,
      js_gzip_bytes: jsGzip,
      css_raw_bytes: cssRaw,
      css_gzip_bytes: cssGzip,
      assets_and_html_raw_bytes: assetsRaw,
      assets_and_html_gzip_bytes: assetsGzip,
      precache_raw_bytes: precacheRaw,
      precache_gzip_bytes: precacheGzip,
      chunks: {
        entry_index: entryChunk,
        damage_calc: calcChunk,
        save: saveChunk,
      },
      files: entries,
    },
  };
}

function summarizeMs(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    min_ms: round3(sorted[0]),
    median_ms: round3(median),
    mean_ms: round3(mean),
    max_ms: round3(sorted[sorted.length - 1]),
  };
}

async function runInternalBunTarget(target: string): Promise<void> {
  if (target === "__catalog__") {
    const raw = readFileSync(path.join(DIST_GAMES_DIR, "index.json"), "utf8");
    const { groupCatalogByGeneration } = await import("../src/data/catalog.ts");
    const parseSamples: number[] = [];
    const groupSamples: number[] = [];
    let gameCount = 0;
    for (let i = 0; i < 6; i += 1) {
      const t0 = Bun.nanoseconds();
      const cat = JSON.parse(raw) as { games: Parameters<typeof groupCatalogByGeneration>[0] };
      const t1 = Bun.nanoseconds();
      groupCatalogByGeneration(cat.games);
      const t2 = Bun.nanoseconds();
      gameCount = cat.games.length;
      if (i > 0) {
        parseSamples.push((t1 - t0) / 1e6);
        groupSamples.push((t2 - t1) / 1e6);
      }
    }
    console.log(
      JSON.stringify({
        json_bytes: Buffer.byteLength(raw, "utf8"),
        game_count: gameCount,
        latency_ms: {
          json_parse: summarizeMs(parseSamples),
          group_by_generation: summarizeMs(groupSamples),
        },
      }),
    );
    return;
  }

  const filePath = path.join(DIST_GAMES_DIR, `${target}.json`);
  const raw = readFileSync(filePath, "utf8");
  const jsonBytes = Buffer.byteLength(raw, "utf8");

  const loaderMod = (await import("../src/data/loader.ts")) as Record<string, unknown>;
  const decodeGameBundle =
    typeof loaderMod.decodeGameBundle === "function"
      ? (loaderMod.decodeGameBundle as (input: unknown) => any)
      : (input: unknown) => input as any;
  const { buildOmnisearchIndex } = await import("../src/data/search.ts");
  const { buildDerivedDexIndex } = await import("../src/data/dex.ts");

  // Measure retained heap FIRST on a clean heap (before timing iterations allocate nursery/old-gen objects)
  Bun.gc(true);
  Bun.gc(true);
  const memBase = process.memoryUsage();

  const heldBundle = decodeGameBundle(JSON.parse(raw));
  Bun.gc(true);
  Bun.gc(true);
  const memBundle = process.memoryUsage();

  const heldOmni = buildOmnisearchIndex(heldBundle);
  Bun.gc(true);
  Bun.gc(true);
  const memOmni = process.memoryUsage();

  const heldDex = buildDerivedDexIndex(heldBundle);
  Bun.gc(true);
  Bun.gc(true);
  const memDex = process.memoryUsage();

  (globalThis as Record<string, unknown>).__benchKeep = [
    heldBundle,
    heldOmni,
    heldDex,
  ];

  const bundleDelta = memBundle.heapUsed - memBase.heapUsed;
  const omniDelta = memOmni.heapUsed - memBundle.heapUsed;
  const dexDelta = memDex.heapUsed - memOmni.heapUsed;
  const totalDelta = memDex.heapUsed - memBase.heapUsed;

  const counts = {
    pokemon: Object.keys(heldBundle.pokemon).length,
    moves: Object.keys(heldBundle.moves).length,
    locations: Object.keys(heldBundle.locations).length,
    trainers: Object.keys(heldBundle.trainers).length,
    search_docs: heldOmni.documents.length,
    dex_loc_keys: Object.keys(heldDex.pokemonLocations).length,
  };

  delete (globalThis as Record<string, unknown>).__benchKeep;
  Bun.gc(true);

  const parseSamples: number[] = [];
  const omniSamples: number[] = [];
  const dexSamples: number[] = [];
  const totalSamples: number[] = [];

  for (let i = 0; i < 6; i += 1) {
    const t0 = Bun.nanoseconds();
    const bundle = decodeGameBundle(JSON.parse(raw));
    const t1 = Bun.nanoseconds();
    const omni = buildOmnisearchIndex(bundle);
    const t2 = Bun.nanoseconds();
    const dex = buildDerivedDexIndex(bundle);
    const t3 = Bun.nanoseconds();
    void omni;
    void dex;
    if (i > 0) {
      parseSamples.push((t1 - t0) / 1e6);
      omniSamples.push((t2 - t1) / 1e6);
      dexSamples.push((t3 - t2) / 1e6);
      totalSamples.push((t3 - t0) / 1e6);
    }
  }

  console.log(
    JSON.stringify({
      game_id: target,
      json_bytes: jsonBytes,
      counts,
      latency_ms: {
        json_parse: summarizeMs(parseSamples),
        build_omnisearch_index: summarizeMs(omniSamples),
        build_derived_dex_index: summarizeMs(dexSamples),
        total_parse_and_index: summarizeMs(totalSamples),
      },
      memory_bytes: {
        baseline: {
          rss_bytes: memBase.rss,
          heap_used_bytes: memBase.heapUsed,
          heap_total_bytes: memBase.heapTotal,
          external_bytes: memBase.external,
        },
        bundle_retained_heap_delta: bundleDelta,
        omnisearch_retained_heap_delta: omniDelta,
        derived_dex_retained_heap_delta: dexDelta,
        total_retained_heap_delta: totalDelta,
        after_all: {
          rss_bytes: memDex.rss,
          heap_used_bytes: memDex.heapUsed,
          heap_total_bytes: memDex.heapTotal,
          external_bytes: memDex.external,
        },
      },
    }),
  );
}

function runBunSubprocess(target: string): any {
  const proc = Bun.spawnSync(
    ["bun", "run", import.meta.path, "--internal-bun-target", target],
    { cwd: APP_DIR, stdout: "pipe", stderr: "pipe" },
  );
  const stdout = proc.stdout.toString("utf8").trim();
  const stderr = proc.stderr.toString("utf8").trim();
  if (proc.exitCode !== 0 || !stdout) {
    return {
      error: `Bun microbench failed for ${target} (exit ${proc.exitCode}): ${stderr || stdout}`,
    };
  }
  const lines = stdout.split(/\r?\n/);
  return JSON.parse(lines[lines.length - 1]);
}

// --- Lightweight CDP Client + Static HTTP Server ---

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
};

function startStaticServer(rootDir: string) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/__bench_seed.html") {
        return new Response("<!doctype html><html><body>seed</body></html>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      if (rel === "privacy" || rel === "terms") rel += ".html";
      if (!rel || rel.endsWith("/")) rel += "index.html";
      const target = path.resolve(rootDir, rel);
      if (!target.startsWith(rootDir)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (!existsSync(target) || statSync(target).isDirectory()) {
        const fallback = path.join(rootDir, "index.html");
        if (!url.pathname.startsWith("/games/") && existsSync(fallback)) {
          return new Response(Bun.file(fallback), {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not Found", { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      return new Response(Bun.file(target), {
        headers: {
          "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        },
      });
    },
  });
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: any) => void; reject: (err: Error) => void }
  >();
  private eventListeners = new Map<string, Array<(params: any) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
      } else if (msg.method) {
        const listeners = this.eventListeners.get(msg.method);
        if (listeners) {
          for (const fn of listeners) fn(msg.params ?? {});
        }
      }
    };
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), 10_000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket error"));
      };
    });
    return new CdpClient(ws);
  }

  on(method: string, fn: (params: any) => void) {
    const arr = this.eventListeners.get(method) ?? [];
    arr.push(fn);
    this.eventListeners.set(method, arr);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method}`));
      }, 20_000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function launchChromeForCdp(): Promise<{
  proc: ReturnType<typeof Bun.spawn>;
  wsUrl: string;
  userDataDir: string;
}> {
  const userDataDir = mkdtempSync(path.join(tmpdir(), "lockelab-cdp-"));
  const proc = Bun.spawn(
    [
      CHROME_BIN,
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--metrics-recording-only",
      "--disable-default-apps",
      "--mute-audio",
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdout: "ignore", stderr: "pipe" },
  );

  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const content = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      if (content.length >= 2 && content[0] && content[1]) {
        return {
          proc,
          wsUrl: `ws://127.0.0.1:${content[0]}${content[1]}`,
          userDataDir,
        };
      }
    }
    await Bun.sleep(25);
  }
  proc.kill();
  rmSync(userDataDir, { recursive: true, force: true });
  throw new Error("Timed out waiting for Chrome DevToolsActivePort");
}

function makeSeedRunsPayload(gameId: string, name: string, starterSlug: string): string {
  const runId = `bench-${gameId}`;
  return JSON.stringify({
    version: 1,
    activeRunId: runId,
    runs: [
      {
        id: runId,
        name,
        gameId,
        createdAt: "2026-12-08T00:00:00.000Z",
        rules: ["first-encounter", "dupes-clause", "level-caps"],
        encounters: {
          __starter__: {
            locationId: "__starter__",
            outcome: "caught",
            pokemonSlug: starterSlug,
            nickname: "",
            level: 5,
            status: "party",
            deathNote: "",
            caughtAt: "2026-12-08T00:00:00.000Z",
          },
        },
        beatenTrainers: {},
        partyOrder: ["__starter__"],
      },
    ],
  });
}

function medianOf(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function runChromeTrial(
  baseUrl: string,
  scenario: "initial_no_run" | "with_platinum_run" | "with_scarlet_run",
) {
  const { proc, wsUrl, userDataDir } = await launchChromeForCdp();
  const cdp = await CdpClient.connect(wsUrl);
  try {
    const { targetInfos } = await cdp.send("Target.getTargets");
    let pageTarget = targetInfos.find((t: any) => t.type === "page");
    if (!pageTarget) {
      const created = await cdp.send("Target.createTarget", { url: "about:blank" });
      pageTarget = { targetId: created.targetId };
    }
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: pageTarget.targetId,
      flatten: true,
    });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Network.enable", {}, sessionId);
    await cdp.send("Performance.enable", {}, sessionId);
    await cdp.send("HeapProfiler.enable", {}, sessionId);

    const evalPage = async (expression: string) => {
      const res = await cdp.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (res.exceptionDetails) {
        throw new Error(
          `Page eval error: ${res.exceptionDetails.text ?? JSON.stringify(res.exceptionDetails)}`,
        );
      }
      return res.result?.value;
    };

    if (scenario !== "initial_no_run") {
      await cdp.send("Page.navigate", { url: `${baseUrl}/__bench_seed.html` }, sessionId);
      await Bun.sleep(100);
      const seedJson =
        scenario === "with_platinum_run"
          ? makeSeedRunsPayload("platinum", "Bench Platinum", "turtwig")
          : makeSeedRunsPayload("scarlet", "Bench Scarlet", "sprigatito");
      await evalPage(`(() => {
        localStorage.setItem("lockelab:runs:v1", ${JSON.stringify(seedJson)});
        localStorage.setItem("lockelab:shortcuts-tour-seen:v1", "true");
      })()`);
    }

    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true }, sessionId);
    await cdp.send("Page.navigate", { url: `${baseUrl}/` }, sessionId);

    const expectedTexts =
      scenario === "initial_no_run"
        ? ["Start a Nuzlocke run"]
        : scenario === "with_platinum_run"
          ? ["Bench Platinum", "Turtwig"]
          : ["Bench Scarlet", "Sprigatito"];

    const waitExpr = `new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const check = () => {
        const text = document.body?.innerText ?? "";
        const nav = performance.getEntriesByType("navigation")[0];
        const loaded = nav && nav.loadEventEnd > 0;
        const ready = ${JSON.stringify(expectedTexts)}.every((t) => text.includes(t));
        if (loaded && ready) {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for scenario UI: " + text.slice(0, 200)));
          return;
        }
        setTimeout(check, 25);
      };
      check();
    })`;
    await evalPage(waitExpr);

    await cdp.send("HeapProfiler.collectGarbage", {}, sessionId);
    await Bun.sleep(50);
    await cdp.send("HeapProfiler.collectGarbage", {}, sessionId);

    const perfMetricsRes = await cdp.send("Performance.getMetrics", {}, sessionId);
    const metricsMap: Record<string, number> = {};
    for (const m of perfMetricsRes.metrics ?? []) {
      metricsMap[m.name] = m.value;
    }

    const timing = await evalPage(`(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const paints = performance.getEntriesByType("paint");
      const fp = paints.find((p) => p.name === "first-paint");
      const fcp = paints.find((p) => p.name === "first-contentful-paint");
      const round1 = (n) => Math.round(n * 10) / 10;
      return {
        domInteractive_ms: nav ? round1(nav.domInteractive) : 0,
        domContentLoaded_ms: nav ? round1(nav.domContentLoadedEventEnd) : 0,
        loadEventEnd_ms: nav ? round1(nav.loadEventEnd) : 0,
        first_paint_ms: fp ? Math.round(fp.startTime) : 0,
        first_contentful_paint_ms: fcp ? Math.round(fcp.startTime) : 0,
      };
    })()`);

    return {
      timing,
      cdp_metrics: {
        JSHeapUsedSize: metricsMap.JSHeapUsedSize ?? 0,
        JSHeapTotalSize: metricsMap.JSHeapTotalSize ?? 0,
        ScriptDuration: metricsMap.ScriptDuration ?? 0,
        TaskDuration: metricsMap.TaskDuration ?? 0,
        LayoutDuration: metricsMap.LayoutDuration ?? 0,
        RecalcStyleDuration: metricsMap.RecalcStyleDuration ?? 0,
        Nodes: metricsMap.Nodes ?? 0,
      },
    };
  } finally {
    cdp.close();
    proc.kill();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function runChromeBenchmark() {
  if (!existsSync(CHROME_BIN)) {
    throw new Error(`Google Chrome binary not found at ${CHROME_BIN}`);
  }
  const server = startStaticServer(APP_DIST_DIR);
  const baseUrl = `http://127.0.0.1:${server.port}`;
  try {
    const scenarios = ["initial_no_run", "with_platinum_run", "with_scarlet_run"] as const;
    const out: Record<string, any> = {};
    for (const scenario of scenarios) {
      const trials = [];
      for (let t = 0; t < 3; t += 1) {
        trials.push(await runChromeTrial(baseUrl, scenario));
      }
      const timingKeys = [
        "domInteractive_ms",
        "domContentLoaded_ms",
        "loadEventEnd_ms",
        "first_paint_ms",
        "first_contentful_paint_ms",
      ] as const;
      const cdpKeys = [
        "JSHeapUsedSize",
        "JSHeapTotalSize",
        "ScriptDuration",
        "TaskDuration",
        "LayoutDuration",
        "RecalcStyleDuration",
        "Nodes",
      ] as const;
      const timing_median: Record<string, number> = {};
      for (const k of timingKeys) {
        timing_median[k] = medianOf(trials.map((tr) => tr.timing[k]));
      }
      const cdp_metrics_median: Record<string, number> = {};
      for (const k of cdpKeys) {
        cdp_metrics_median[k] = medianOf(trials.map((tr) => tr.cdp_metrics[k]));
      }
      out[scenario] = {
        trials: trials.length,
        timing_median,
        cdp_metrics_median,
      };
    }
    return out;
  } finally {
    server.stop(true);
  }
}

function fmtKib(bytes?: number | null): string {
  return bytes == null ? "n/a" : `${(bytes / 1024).toFixed(1)} KiB`;
}
function fmtMib(bytes?: number | null): string {
  return bytes == null ? "n/a" : `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}
function fmtDelta(
  cur: number | undefined | null,
  base: number | undefined | null,
  mode: "int" | "kib" | "mib" | "ms" | "sec_to_ms" = "int",
): string {
  if (cur == null || base == null || base === 0) return "";
  const diff = cur - base;
  const pct = (diff / base) * 100;
  const sign = diff > 0 ? "+" : "";
  if (mode === "kib") return ` (${sign}${(diff / 1024).toFixed(1)} KiB, ${sign}${pct.toFixed(1)}%)`;
  if (mode === "mib") return ` (${sign}${(diff / (1024 * 1024)).toFixed(2)} MiB, ${sign}${pct.toFixed(1)}%)`;
  if (mode === "ms") return ` (${sign}${diff.toFixed(2)} ms, ${sign}${pct.toFixed(1)}%)`;
  if (mode === "sec_to_ms") return ` (${sign}${(diff * 1000).toFixed(2)} ms, ${sign}${pct.toFixed(1)}%)`;
  return ` (${sign}${Math.round(diff).toLocaleString()}, ${sign}${pct.toFixed(1)}%)`;
}

function printReport(result: any, baseline: any | null) {
  const src = result.loc.summary.web_app_src;
  const tests = result.loc.summary.web_app_tests;
  const baseSrc = baseline?.loc?.summary?.web_app_src;
  const baseTests = baseline?.loc?.summary?.web_app_tests;

  console.log("=== LockeLab Web App Benchmark ===");
  console.log(
    `App Source LOC (excl. *.test.*): ${src.files} files · ${src.total_lines.toLocaleString()} total${fmtDelta(src.total_lines, baseSrc?.total_lines)} / ${src.code_lines.toLocaleString()} code${fmtDelta(src.code_lines, baseSrc?.code_lines)}`,
  );
  console.log(
    `App Test LOC   (*.test.{ts,tsx}): ${tests.files} files · ${tests.total_lines.toLocaleString()} total${fmtDelta(tests.total_lines, baseTests?.total_lines)} / ${tests.code_lines.toLocaleString()} code${fmtDelta(tests.code_lines, baseTests?.code_lines)}`,
  );

  const dist = result.app_dist_bundle.excluding_games_dir;
  const baseDist = baseline?.app_dist_bundle?.excluding_games_dir;
  const findBaseFile = (re: RegExp) =>
    baseDist?.files?.find((f: any) => re.test(f.path)) ?? null;

  console.log("\n--- Production Bundle Sizes (app/dist excl. games/) ---");
  console.log(
    `  JS total:        ${fmtKib(dist.js_raw_bytes)} raw${fmtDelta(dist.js_raw_bytes, baseDist?.js_raw_bytes, "kib")} · ${fmtKib(dist.js_gzip_bytes)} gzip${fmtDelta(dist.js_gzip_bytes, baseDist?.js_gzip_bytes, "kib")}`,
  );
  for (const [label, chunk, re] of [
    ["Entry index", dist.chunks.entry_index, /^assets\/index-.*\.js$/],
    ["DamageCalc", dist.chunks.damage_calc, /^assets\/DamageCalcWorkspace-.*\.js$/],
    ["Save chunk", dist.chunks.save, /^assets\/save-.*\.js$/],
  ] as const) {
    if (!chunk) continue;
    const b = findBaseFile(re);
    console.log(
      `    ${label.padEnd(13)} ${chunk.path}: ${fmtKib(chunk.raw_bytes)} raw${fmtDelta(chunk.raw_bytes, b?.raw_bytes, "kib")} · ${fmtKib(chunk.gzip_bytes)} gzip${fmtDelta(chunk.gzip_bytes, b?.gzip_bytes, "kib")}`,
    );
  }
  console.log(
    `  CSS total:       ${fmtKib(dist.css_raw_bytes)} raw${fmtDelta(dist.css_raw_bytes, baseDist?.css_raw_bytes, "kib")} · ${fmtKib(dist.css_gzip_bytes)} gzip${fmtDelta(dist.css_gzip_bytes, baseDist?.css_gzip_bytes, "kib")}`,
  );
  console.log(
    `  Precache total:  ${fmtKib(dist.precache_raw_bytes)} raw · ${fmtKib(dist.precache_gzip_bytes)} gzip`,
  );
  console.log(
    `  Dist excl games: ${fmtKib(dist.total_raw_bytes)} raw${fmtDelta(dist.total_raw_bytes, baseDist?.total_raw_bytes, "kib")} · ${fmtKib(dist.total_gzip_bytes)} gzip${fmtDelta(dist.total_gzip_bytes, baseDist?.total_gzip_bytes, "kib")}`,
  );

  if (result.js_runtime_bun) {
    console.log("\n--- Bun / JSC Parse + Index Microbenchmark ---");
    for (const gid of BUN_BENCH_GAMES) {
      const cur = result.js_runtime_bun[gid];
      if (!cur) continue;
      if (cur.error) {
        console.log(`  ${gid}: ERROR (${cur.error})`);
        continue;
      }
      const b = baseline?.js_runtime_bun?.[gid];
      const totMs = cur.latency_ms.total_parse_and_index.median_ms;
      const heap = cur.memory_bytes.total_retained_heap_delta;
      console.log(
        `  ${gid.padEnd(23)} total=${totMs.toFixed(3)}ms${fmtDelta(totMs, b?.latency_ms?.total_parse_and_index?.median_ms, "ms")} | retainedHeap=${fmtMib(heap)}${fmtDelta(heap, b?.memory_bytes?.total_retained_heap_delta, "mib")}`,
      );
    }
  }

  if (result.browser_headless_chrome) {
    console.log("\n--- Headless Chrome V8 CDP Benchmark (3-trial median) ---");
    for (const sc of ["initial_no_run", "with_platinum_run", "with_scarlet_run"] as const) {
      const cur = result.browser_headless_chrome[sc];
      if (!cur) continue;
      const b = baseline?.browser_headless_chrome?.[sc];
      const t = cur.timing_median;
      const m = cur.cdp_metrics_median;
      const bt = b?.timing_median;
      const bm = b?.cdp_metrics_median;
      console.log(
        `  ${sc.padEnd(18)} DCL=${t.domContentLoaded_ms}ms | load=${t.loadEventEnd_ms}ms | FCP=${t.first_contentful_paint_ms}ms | Script=${(m.ScriptDuration * 1000).toFixed(2)}ms${fmtDelta(m.ScriptDuration, bm?.ScriptDuration, "sec_to_ms")} | Task=${(m.TaskDuration * 1000).toFixed(2)}ms | Nodes=${m.Nodes} | Heap=${fmtMib(m.JSHeapUsedSize)}${fmtDelta(m.JSHeapUsedSize, bm?.JSHeapUsedSize, "mib")}`,
      );
      void bt;
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const internalIdx = args.indexOf("--internal-bun-target");
  if (internalIdx !== -1 && args[internalIdx + 1]) {
    await runInternalBunTarget(args[internalIdx + 1]);
    return;
  }

  let jsonPath: string | null = null;
  let comparePath: string | null = null;
  let skipBun = false;
  let skipCdp = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--json" && args[i + 1]) {
      jsonPath = args[++i];
    } else if (args[i] === "--compare" && args[i + 1]) {
      comparePath = args[++i];
    } else if (args[i] === "--skip-bun") {
      skipBun = true;
    } else if (args[i] === "--skip-cdp") {
      skipCdp = true;
    }
  }

  const loc = measureAppLoc();
  const app_dist_bundle = measureAppDistBundle();

  let js_runtime_bun: Record<string, any> | undefined;
  if (!skipBun) {
    js_runtime_bun = {
      catalog: runBunSubprocess("__catalog__"),
    };
    for (const gid of BUN_BENCH_GAMES) {
      js_runtime_bun[gid] = runBunSubprocess(gid);
    }
  }

  let browser_headless_chrome: Record<string, any> | undefined;
  if (!skipCdp) {
    browser_headless_chrome = await runChromeBenchmark();
  }

  const result: Record<string, any> = {
    recorded_at_utc: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    loc,
    app_dist_bundle,
    ...(js_runtime_bun ? { js_runtime_bun } : {}),
    ...(browser_headless_chrome ? { browser_headless_chrome } : {}),
  };

  const baseline = comparePath
    ? JSON.parse(readFileSync(path.resolve(comparePath), "utf8"))
    : null;

  printReport(result, baseline);

  if (jsonPath) {
    const resolved = path.resolve(jsonPath);
    mkdirSync(path.dirname(resolved), { recursive: true });
    writeFileSync(resolved, JSON.stringify(result, null, 2) + "\n", "utf8");
    console.log(`\nWrote benchmark JSON -> ${resolved}`);
  }
}

await main();
