#!/usr/bin/env bun
/**
 * End-to-end headless Chrome CDP verification against production `app/dist/`.
 * Verifies all core LockeLab user workflows with zero console errors and zero uncaught page errors.
 */

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { deepStrictEqual } from "node:assert";
import { threeDS } from "./synthetic/three_ds";
import { buildYellowSave } from "../src/data/save/yellowFixture";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT_DIR = import.meta.dir;
const APP_DIR = path.resolve(SCRIPT_DIR, "..");
const APP_DIST_DIR = process.env.LOCKELAB_E2E_DIST || path.join(APP_DIR, "dist");
const CHROME_BIN = process.env.CHROME_BIN || Bun.which("google-chrome") || Bun.which("google-chrome-stable") ||
  Bun.which("chromium") || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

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

/** Reads the `/*` block of the deployed `_headers` file so the CSP is exercised exactly as shipped. */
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

const apiRequests: string[] = [];
let probeCount = 0;
let testSession: { accountId: string; providers: string[]; freshUntil: number } | null = null;
let swVersionComment: string | null = null;
function startStaticServer(rootDir: string) {
  const globalHeaders = readGlobalHeaders(rootDir);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.startsWith("/api/")) {
        apiRequests.push(req.method + " " + url.pathname);
        if (url.pathname === "/api/auth/session") {
          return Response.json(testSession ?? { accountId: null, providers: [] }, { headers: { "Cache-Control": "no-store" } });
        }
        if (testSession && url.pathname === "/api/runs" && req.method === "GET") return Response.json({ runs: [] });
        if (testSession && url.pathname === "/api/account/delete" && req.method === "POST" &&
            req.headers.get("X-LockeLab-Account") === testSession.accountId) {
          testSession = null;
          return Response.json({ ok: true });
        }
        if (url.pathname === "/api/runs/probe") {
          return Response.json({ sequence: ++probeCount });
        }
        return new Response(null, { status: 404 });
      }
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      if (rel === "privacy" || rel === "terms") rel += ".html";
      if (!rel || rel.endsWith("/")) rel += "index.html";
      const target = path.resolve(rootDir, rel);
      if (!target.startsWith(rootDir + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (!existsSync(target) || statSync(target).isDirectory()) {
        const fallback = path.join(rootDir, "index.html");
        if (!url.pathname.startsWith("/games/") && existsSync(fallback)) {
          return new Response(Bun.file(fallback), {
            headers: { ...globalHeaders, "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not Found", { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      if (url.pathname === "/sw.js" && swVersionComment) {
        return new Response(`${readFileSync(target, "utf8")}\n// ${swVersionComment}\n`, {
          headers: {
            ...globalHeaders,
            "Content-Type": MIME_TYPES[".js"],
            "Cache-Control": "no-store",
          },
        });
      }
      return new Response(Bun.file(target), {
        headers: {
          ...globalHeaders,
          "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": "no-store",
        },
      });
    },
  });
}

export class CdpClient {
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
      const timer = setTimeout(() => reject(new Error("CDP connect timeout")), 10_000);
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

export async function launchChrome(): Promise<{
  proc: ReturnType<typeof Bun.spawn>;
  wsUrl: string;
  userDataDir: string;
}> {
  const userDataDir = mkdtempSync(path.join(tmpdir(), "lockelab-e2e-"));
  const linuxArgs = process.platform === "linux"
    ? [
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--password-store=basic",
        ...(process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : []),
      ]
    : [];
  const proc = Bun.spawn(
    [
      CHROME_BIN,
      "--headless=new",
      ...linuxArgs,
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-default-apps",
      "--use-mock-keychain",
      "--mute-audio",
      "--window-size=1440,960",
      "about:blank",
    ],
    { stdout: "ignore", stderr: "pipe" },
  );

  // Drain stderr continuously so Chrome cannot block on a full pipe buffer,
  // capture the DevTools WebSocket URL as a fallback, and surface stderr on failure.
  let stderrTail = "";
  let stderrWsUrl: string | null = null;
  const stderrDone = (async () => {
    const stream = proc.stderr;
    if (!stream || typeof stream === "number") return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    void proc.exited.then(() => {
      cancelTimer = setTimeout(() => {
        void reader.cancel().catch(() => {});
      }, 200);
      cancelTimer.unref?.();
    });
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        stderrTail = (stderrTail + text).slice(-8192);
        if (!stderrWsUrl) {
          const match = stderrTail.match(/DevTools listening on (ws:\/\/\S+)/);
          if (match) stderrWsUrl = match[1];
        }
      }
      stderrTail = (stderrTail + decoder.decode()).slice(-8192);
    } catch {
      // Ignore stream errors on shutdown.
    } finally {
      if (cancelTimer) clearTimeout(cancelTimer);
      reader.releaseLock();
    }
  })();

  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const timeoutMs = process.env.CI ? 30_000 : 15_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      if (lines.length >= 2 && lines[0] && lines[1]) {
        return {
          proc,
          wsUrl: `ws://127.0.0.1:${lines[0]}${lines[1]}`,
          userDataDir,
        };
      }
    }
    if (stderrWsUrl) {
      return {
        proc,
        wsUrl: stderrWsUrl,
        userDataDir,
      };
    }
    if (proc.exitCode !== null) break;
    await Bun.sleep(25);
  }

  const exitedEarly = proc.exitCode !== null;
  if (!exitedEarly) {
    proc.kill();
    const exitedAfterTerm = await Promise.race([
      proc.exited.then(() => true),
      Bun.sleep(2_000).then(() => false),
    ]);
    if (!exitedAfterTerm) {
      proc.kill("SIGKILL");
      await proc.exited;
    }
  }
  await Promise.race([stderrDone, Bun.sleep(500)]);
  rmSync(userDataDir, { recursive: true, force: true });
  const stderrText = stderrTail.trim();
  const detail = stderrText ? `\nChrome stderr:\n${stderrText}` : "";
  if (exitedEarly) {
    throw new Error(`Chrome exited with code ${proc.exitCode} before opening DevTools${detail}`);
  }
  throw new Error(`Timed out waiting for Chrome DevToolsActivePort (${timeoutMs}ms)${detail}`);
}

export async function connectChrome() {
  const chrome = await launchChrome();
  try {
    return { ...chrome, cdp: await CdpClient.connect(chrome.wsUrl) };
  } catch (error) {
    chrome.proc.kill();
    await chrome.proc.exited;
    rmSync(chrome.userDataDir, { recursive: true, force: true });
    throw error;
  }
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function main() {
  if (!existsSync(APP_DIST_DIR)) {
    throw new Error(`Missing production build: ${APP_DIST_DIR}. Run 'cd app && bun run build' first.`);
  }
  if (!existsSync(CHROME_BIN)) {
    throw new Error(`Chrome binary not found at ${CHROME_BIN}`);
  }

  const server = startStaticServer(APP_DIST_DIR);
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const { proc, cdp, userDataDir } = await connectChrome().catch(error => { server.stop(true); throw error; });

  const consoleErrors: string[] = [];
  const pageExceptions: string[] = [];
  const localHttpErrors: string[] = [];
  const requestedFonts: string[] = [];
  const uiStyleArg = process.argv.find((arg) => arg.startsWith("--ui-style="));
  const forcedUiStyle: "original" | "lab" | null = uiStyleArg
    ? (() => {
        const val = uiStyleArg.slice("--ui-style=".length);
        if (val !== "original" && val !== "lab") {
          throw new Error(`Unsupported --ui-style value "${val}" (expected "original" or "lab")`);
        }
        return val;
      })()
    : null;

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

    if (forcedUiStyle) {
      await cdp.send(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source: `(() => {
            try {
              const key = "lockelab:settings:v1";
              const raw = localStorage.getItem(key);
              const parsed = raw ? JSON.parse(raw) : { version: 1 };
              if (!parsed.uiStyle) {
                parsed.uiStyle = ${JSON.stringify(forcedUiStyle)};
                localStorage.setItem(key, JSON.stringify(parsed));
              }
            } catch {}
          })();`,
        },
        sessionId,
      );
    }

    cdp.on("Network.requestWillBeSent", (params) => {
      const url: string = params.request?.url ?? "";
      if (url.startsWith(baseUrl) && /\.woff2(\?|$)/i.test(url)) {
        requestedFonts.push(new URL(url).pathname);
      }
    });

    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error" || params.type === "assert") {
        const text = (params.args ?? [])
          .map((a: any) => a.value ?? a.description ?? JSON.stringify(a))
          .join(" ");
        consoleErrors.push(text);
      }
    });

    // Content-Security-Policy violations are reported through the Log domain, not console.error.
    await cdp.send("Log.enable", {}, sessionId);
    cdp.on("Log.entryAdded", (params) => {
      const text: string = params.entry?.text ?? "";
      if (/Content Security Policy/i.test(text)) consoleErrors.push(`CSP: ${text}`);
    });

    cdp.on("Runtime.exceptionThrown", (params) => {
      const det = params.exceptionDetails ?? {};
      const msg =
        det.exception?.description ??
        det.text ??
        JSON.stringify(det);
      pageExceptions.push(msg);
    });

    cdp.on("Network.responseReceived", (params) => {
      const url: string = params.response?.url ?? "";
      const status: number = params.response?.status ?? 0;
      if (url.startsWith(baseUrl) && status >= 400) {
        localHttpErrors.push(`${status} ${url}`);
      }
    });

    const evalPage = async <T = any>(expression: string): Promise<T> => {
      const res = await cdp.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (res.exceptionDetails) {
        throw new Error(
          `Eval exception: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`,
        );
      }
      return res.result?.value as T;
    };

    const waitFor = async (predicateJs: string, label: string, timeoutMs = 15_000) => {
      const ok = await evalPage<boolean>(`new Promise((resolve, reject) => {
        const deadline = Date.now() + ${timeoutMs};
        const tick = async () => {
          try {
            if (await (${predicateJs})) {
              resolve(true);
              return;
            }
          } catch (err) {
            reject(err);
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error("Timed out waiting for: " + ${JSON.stringify(label)} + " | body: " + (document.body?.innerText ?? "").slice(0, 900)));
            return;
          }
          setTimeout(tick, 30);
        };
        tick();
      })`);
      assert(ok, label);
    };

    const step = async (name: string, fn: () => Promise<void>) => {
      await fn();
      console.log(`PASS: ${name}`);
    };

    // Helper functions injected once per page load if needed, or self-contained expressions
    const clickButtonByText = async (exactOrPrefix: string, withinSelector = "body") => {
      const clicked = await evalPage<boolean>(`(() => {
        const root = document.querySelector(${JSON.stringify(withinSelector)}) || document.body;
        const els = Array.from(root.querySelectorAll("button, [role='tab'], [role='menuitem'], [role='option']"));
        const target = els.find((el) => {
          if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") return false;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return false;
          const txt = (el.textContent || "").replace(/\\s+/g, " ").trim();
          return txt === ${JSON.stringify(exactOrPrefix)} || txt.startsWith(${JSON.stringify(exactOrPrefix)});
        });
        if (!target) return false;
        target.click();
        return true;
      })()`);
      assert(clicked, `Expected clickable element matching "${exactOrPrefix}" in ${withinSelector}`);
    };

    const clickByAriaLabel = async (label: string) => {
      const clicked = await evalPage<boolean>(`(() => {
        const el = document.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']');
        if (!el) return false;
        el.click();
        return true;
      })()`);
      assert(clicked, `Expected element with aria-label="${label}"`);
    };

    const bodyHas = (text: string) => `(document.body?.innerText || "").includes(${JSON.stringify(text)})`;
    const openTabBar = (label: string) => clickButtonByText(label, "nav[aria-label='Workspace tabs']");

    if (process.argv.includes("--static-smoke")) {
      await step("1. Static build boot, zero auth UI, and zero /api/ requests", async () => {
        await cdp.send("Page.navigate", { url: `${baseUrl}/` }, sessionId);
        await waitFor(bodyHas("Start a Nuzlocke run"), "New Run modal visible");
        assert(
          await evalPage<number>(`document.querySelectorAll('form[action$="/login"]').length`) === 0,
          "Static build must not render OAuth login forms",
        );
        assert(
          !await evalPage(`document.querySelector('input[name="code"], form[action="/api/local/login"]') !== null`),
          "Static build must not render PIN login",
        );
        await clickButtonByText("Gen IV", "[role='tablist'][aria-label='Game generations']");
        await clickButtonByText("Platinum", "[role='tabpanel']");
        await clickButtonByText("Start run");
        await waitFor(
          `${bodyHas("Encounters")} && ${bodyHas("Route 201")} && Boolean(document.querySelector('nav[aria-label="Workspace tabs"]'))`,
          "Static run tab rendered for Platinum",
        );
        assert(
          !await evalPage(`Boolean(document.querySelector('header button[aria-label="Sign in"], header button[aria-label="Account"]'))`),
          "Static build must not render header sign-in or account controls",
        );
        assert(apiRequests.length === 0, `Static build must not call /api/* (saw: ${apiRequests.join(", ")})`);
      });

      await step("2. Static service worker boots offline after a single session and keeps API data out of Cache Storage", async () => {
        await evalPage("navigator.serviceWorker.ready.then(() => true)");
        await waitFor(
          `(async () => {
            const cache = await caches.open("lockelab-game-bundles");
            const urls = (await cache.keys()).map((r) => new URL(r.url).pathname);
            return urls.includes("/games/index.json") && urls.includes("/games/platinum.json");
          })()`,
          "First-session game catalog and active bundle warmed in Cache Storage",
        );
        await cdp.send(
          "Network.emulateNetworkConditions",
          { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
          sessionId,
        );
        try {
          await cdp.send("Page.reload", {}, sessionId);
          await waitFor(
            `Boolean(navigator.serviceWorker.controller) && ${bodyHas("Encounters")} && ${bodyHas("Route 201")}`,
            "Page booted Platinum run from Service Worker cache while browser was offline",
          );
        } finally {
          await cdp.send(
            "Network.emulateNetworkConditions",
            { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
            sessionId,
          );
        }
        assert(apiRequests.length === 0, `Static reload must not call /api/* (saw: ${apiRequests.join(", ")})`);
        const result = await evalPage(`(async () => {
          const responses = [];
          for (let i = 0; i < 2; i++) responses.push((await (await fetch("/api/runs/probe")).json()).sequence);
          for (const key of await caches.keys()) {
            const stored = await (await caches.open(key)).keys();
            if (stored.some(r=>new URL(r.url).pathname.startsWith("/api/"))) return false;
          }
          return responses.join(",") === "1,2";
        })()`);
        assert(result, "API responses must come from the network");
      });

      assert(consoleErrors.length === 0, `Console errors detected:\n${consoleErrors.join("\n")}`);
      assert(pageExceptions.length === 0, `Uncaught page exceptions:\n${pageExceptions.join("\n")}`);
      assert(localHttpErrors.length === 0, `Local HTTP >=400 errors:\n${localHttpErrors.join("\n")}`);

      console.log("\nALL STATIC SMOKE E2E CHECKS PASSED (0 console errors, 0 page errors)");
      return;
    }

    // 1. Catalog load & New Run creation (Platinum)
    await step("1. Catalog load & New Run creation (Platinum)", async () => {
      await cdp.send("Page.navigate", { url: `${baseUrl}/` }, sessionId);
      await waitFor(bodyHas("Start a Nuzlocke run"), "New Run modal visible");
      if (process.argv.includes("--cloud")) {
        const expected = process.argv.includes("--github-only") ? ["github"] : ["discord","github","google"];
        await waitFor(`document.querySelectorAll('form[action$="/login"]').length === ${expected.length}`, "Configured OAuth forms visible");
        const forms = await evalPage<string[]>(`Array.from(document.forms)
          .filter(f=>f.action.endsWith("/login")).map(f=>f.method+" "+f.getAttribute("action")).sort()`);
        assert(forms.join(",") === expected.map(p=>"post /api/auth/"+p+"/login").join(","),
          "Only configured same-origin provider forms are present");
        try {
          for (const [width, height] of [[320, 568], [390, 700], [402, 730], [430, 820]]) {
            await cdp.send("Emulation.setDeviceMetricsOverride", {
              width, height, deviceScaleFactor: 2, mobile: true,
            }, sessionId);
            await waitFor(`window.innerWidth === ${width}`, "Mobile sign-in viewport");
            const accessible = await evalPage<boolean>(`(() => {
              const scrollParent = el => {
                while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
                return el;
              };
              const body = scrollParent(document.querySelector("#new-run-name"));
              const buttons = [...document.querySelectorAll('form[action$="/login"] button')];
              if (!body || !buttons.length || body.scrollWidth > body.clientWidth + 1) return false;
              const bounds = body.getBoundingClientRect();
              const reachable = buttons.every(button => {
                if (scrollParent(button) !== body) return false;
                button.scrollIntoView({block: "nearest", behavior: "instant"});
                const r = button.getBoundingClientRect();
                return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1 &&
                  r.left >= 0 && r.right <= innerWidth && r.height > 0 &&
                  button.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
              });
              body.scrollTop = 0;
              return reachable;
            })()`);
            assert(accessible, "All sign-in buttons share the run form scroll area and are tappable at " + width);
          }
        } finally {
          await cdp.send("Emulation.clearDeviceMetricsOverride", {}, sessionId);
        }
      }
      assert(!await evalPage('document.querySelector(\'input[name="code"], form[action="/api/local/login"]\') !== null'), "PIN login absent");
      await clickButtonByText("Gen IV", "[role='tablist'][aria-label='Game generations']");
      await clickButtonByText("Platinum", "[role='tabpanel']");
      // Host network estimates fluctuate in headless Chrome. Exercise the
      // eligible path explicitly before mounting the workspace.
      await evalPage(`Object.defineProperty(navigator, "connection", {
        configurable: true, value: { effectiveType: "4g", downlink: 10, saveData: false }
      }); performance.setResourceTimingBufferSize(1000); true`);
      await clickButtonByText("Start run");
      await waitFor(
        `${bodyHas("Encounters")} && ${bodyHas("Route 201")} && Boolean(document.querySelector('nav[aria-label="Workspace tabs"]'))`,
        "Run tab rendered for Platinum with encounters table (Route 201)",
      );
      // Dismiss first-run ShortcutsWalkthrough if visible so it doesn't cover UI
      await evalPage(`(() => {
        const skip = Array.from(document.querySelectorAll("button")).find(b => (b.textContent || "").trim() === "Skip tour");
        if (skip) skip.click();
      })()`);
    });

    await step("1b. Roster and Calc code loads before first use", async () => {
      await waitFor(
        `["RosterView-", "DamageCalcWorkspace-"].every(chunk =>
          performance.getEntriesByType("resource").some(entry => entry.name.includes("/assets/" + chunk)))`,
        "Both workspace chunks downloaded while the tracker is idle",
      );
    });

    // 2. Log an encounter on Route 201 via EncounterModal
    await step("2. Log encounter (Route 201 -> Starly) via EncounterModal", async () => {
      const clicked = await evalPage<boolean>(`(() => {
        for (const row of Array.from(document.querySelectorAll("table tbody tr"))) {
          if (!(row.querySelector("td")?.textContent || "").includes("Route 201")) continue;
          const btn = Array.from(row.querySelectorAll("button")).find(b => (b.textContent || "").trim() === "Log encounter");
          if (btn) { btn.click(); return true; }
        }
        return false;
      })()`);
      assert(clicked, "Could not click 'Log encounter' on the Route 201 row");
      await waitFor(
        `Boolean(document.querySelector('[role="dialog"]')) && ${bodyHas("Save encounter")}`,
        "EncounterModal opened",
      );
      await clickButtonByText("Starly", "[role='dialog']");
      await clickButtonByText("Save encounter", "[role='dialog']");
      await waitFor(
        `!${bodyHas("Save encounter")} && Array.from(document.querySelectorAll("table tbody tr")).some(r => (r.textContent || "").includes("Route 201") && (r.textContent || "").includes("Starly") && /In party|In box/.test(r.textContent || ""))`,
        "Route 201 row shows caught Starly",
      );
    });

    await step("2b. Mobile roster and fixed navigation fit the viewport", async () => {
      await clickButtonByText("Roster", "nav[aria-label='Workspace tabs']");
      await waitFor(bodyHas("Active Party"), "Roster visible");
      try {
        for (const width of [320, 375, 402, 430]) {
          await cdp.send("Emulation.setDeviceMetricsOverride", {
            width, height: 800, deviceScaleFactor: 2, mobile: true,
          }, sessionId);
          await waitFor(`window.innerWidth === ${width}`, "Mobile viewport");
          const fits = await evalPage<boolean>(`(() => {
            const dock = document.querySelector('[aria-label="Mobile navigation dock"]');
            const party = Array.from(document.querySelectorAll('main h2')).find(h => h.textContent.includes('Active Party'));
            const grid = party?.parentElement?.parentElement?.nextElementSibling;
            const visible = el => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.left >= -1 && r.right <= window.innerWidth + 1;
            };
            return document.documentElement.scrollWidth <= window.innerWidth &&
              dock && visible(dock) && dock.getBoundingClientRect().bottom <= window.innerHeight + 1 &&
              grid?.children.length === 6 && Array.from(grid.children).every(visible);
          })()`);
          assert(fits, "Roster fits at " + width + "px");
        }
      } finally {
        await cdp.send("Emulation.clearDeviceMetricsOverride", {}, sessionId);
      }
      await evalPage(`document.querySelector('nav[aria-label="Workspace tabs"] button[title$="(E)"]').click()`);
      await waitFor(
        `${bodyHas("Route 201")} && !!document.querySelector("table tbody tr")`,
        "Returned to encounters",
      );
    });

    if (process.argv.includes("--cloud")) {
      await step("2c. Header account access and branded sign-in", async () => {
        await evalPage(`document.querySelector('header button[aria-label="Sign in"]').click()`);
        await waitFor(bodyHas("Sign in to LockeLab"), "Sign-in drawer");
        const count = process.argv.includes("--github-only") ? 1 : 3;
        await waitFor(`document.querySelectorAll('[role="dialog"] form[action$="/login"] button svg').length === ${count}`, "Local provider logos");
        assert(!await evalPage(`!!document.querySelector('form[action="/api/local/login"]')`), "No PIN in account drawer");
        assert(
          !await evalPage<boolean>(`Array.from(document.querySelectorAll('[aria-labelledby="manage-account-title"] button')).some(b => (b.textContent || "").trim() === "Done")`),
          "Account drawer has no Done button",
        );
        await evalPage(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
        await waitFor(`!${bodyHas("Sign in to LockeLab")}`, "Drawer closed");
      });
    }

    // 3. Navigating to LocationView (wild encounters table)
    await step("3. Navigating to LocationView (wild encounters table)", async () => {
      const clickedRoute = await evalPage<boolean>(`(() => {
        for (const row of Array.from(document.querySelectorAll("table tbody tr"))) {
          const btn = row.querySelector("td button");
          if (btn && (btn.textContent || "").includes("Route 201")) { btn.click(); return true; }
        }
        return false;
      })()`);
      assert(clickedRoute, "Could not find Route 201 button in Encounters table");
      await waitFor(
        `${bodyHas("WILD POKÉMON")} && ${bodyHas("Starly")}`,
        "LocationView rendered Route 201 wild encounters with Starly",
      );
    });

    // 4. Navigating to PokemonView (learnset tabs + evolution tree)
    await step("4. Navigating to PokemonView (learnset tabs + evolution tree)", async () => {
      await clickButtonByText("Starly", "main");
      await waitFor(
        `${bodyHas("Base stats")} && ${bodyHas("Level up")} && ${bodyHas("TM and HM")}`,
        "PokemonView rendered Starly base stats and learnset tabs",
      );
      const hasEvo = await evalPage<boolean>(`(() => {
        const txt = document.body?.innerText || "";
        return txt.includes("Staravia") && txt.includes("Staraptor");
      })()`);
      assert(hasEvo, "Expected Starly evolution tree to include Staravia and Staraptor");

      await clickButtonByText("TM and HM", "main");
      await waitFor(`${bodyHas("Protect")} || ${bodyHas("Return")}`, "TM and HM learnset tab rendered moves");
    });

    const bossRail = `document.querySelector('[role="list"][aria-label="Boss progression order"]')`;
    // 5. Bosses tab: defeat a boss, BossVictoryModal, then open the trainer in the damage calc
    await step("5. Bosses tab: defeat Roark + BossVictoryModal", async () => {
      await openTabBar("Bosses");
      await waitFor(
        `${bossRail}?.innerText.includes("Roark") && ${bossRail}?.innerText.includes("Oreburgh Gym")`,
        "Boss progression lists Roark at Oreburgh Gym",
      );
      await clickByAriaLabel("Mark Roark as defeated");
      await waitFor(
        `(document.body?.textContent || "").includes("Boss Defeated") && (document.body?.textContent || "").includes("Save Winning Team")`,
        "BossVictoryModal opened for Roark",
      );
      await clickButtonByText("Save Winning Team");
      await waitFor(
        `/1\\s*\\/\\s*\\d+ defeated/.test(document.body?.innerText || "") && Boolean(document.querySelector('[aria-label="Mark Roark as undefeated"]'))`,
        "Roark shown as defeated (1 / N defeated)",
      );
    });

    await step("5b. Boss inspector -> Calc vs Boss -> DamageCalcWorkspace damage rolls", async () => {
      await clickByAriaLabel("Inspect Gardenia");
      await waitFor(`${bodyHas("Calc vs Boss")}`, "Boss inspector shows Calc vs Boss");
      await clickButtonByText("Calc vs Boss");

      await waitFor(
        `Boolean(document.querySelector('[aria-label="Field conditions"]')) && (document.body?.textContent || "").includes("Speed Check")`,
        "DamageCalcWorkspace rendered Field conditions and Speed Check",
      );
      await waitFor(
        `/\\d+(?:\\.\\d+)?%\\s*[–-]\\s*\\d+(?:\\.\\d+)?%/.test(document.body?.textContent || "")`,
        "DamageCalcWorkspace computed damage roll percentages",
      );

      await clickButtonByText("Tracker", "[role='group'][aria-label='Workspace mode']");
      await waitFor(
        `Boolean(document.querySelector('nav[aria-label="Workspace tabs"]'))`,
        "Switched back to Tracker workspace",
      );
    });

    // 6. OmnisearchModal query & result click
    await step("6. OmnisearchModal query & result click", async () => {
      await clickButtonByText("Search Pokémon, trainers, routes, moves, items");
      await waitFor(
        `Boolean(document.querySelector('[role="dialog"] input[role="combobox"]'))`,
        "OmnisearchModal combobox visible",
      );
      await evalPage(`(() => {
        const input = document.querySelector('[role="dialog"] input[role="combobox"]');
        input.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(input, "Garchomp");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await waitFor(
        `Array.from(document.querySelectorAll('[role="dialog"] [role="option"]')).some(el => (el.textContent || "").includes("Garchomp"))`,
        "Omnisearch results show Garchomp",
      );
      const clickedOption = await evalPage<string | null>(`(() => {
        const opts = Array.from(document.querySelectorAll('[role="dialog"] [role="option"]'));
        const opt = opts.find(el => (el.textContent || "").includes("Garchomp"));
        if (!opt) return null;
        const txt = (opt.textContent || "").trim();
        opt.click();
        return txt;
      })()`);
      assert(clickedOption, "Could not click Garchomp in OmnisearchModal");
      await waitFor(
        `(document.body?.textContent || "").includes("Garchomp") && (document.body?.textContent || "").includes("Base stats")`,
        "PokemonView opened for Garchomp (clicked: " + clickedOption + ")",
      );
    });

    // 7. SaveImportModal opening
    await step("7. SaveImportModal opening", async () => {
      await openTabBar("Encounters");
      await waitFor(
        `(document.body?.innerText || "").includes("Link Save")`,
        "RunView Link Save button visible",
      );
      await clickButtonByText("Link Save");
      await waitFor(
        `(document.body?.innerText || "").includes("Sync Native Save File") && (document.body?.innerText || "").includes("Choose Save File")`,
        "SaveImportModal opened",
      );
      await clickButtonByText("Cancel", "[role='dialog']");
      await waitFor(
        `!(document.body?.innerText || "").includes("Sync Native Save File")`,
        "SaveImportModal closed",
      );
    });

    // 8. SettingsDrawer theme switch
    await step("8. SettingsDrawer theme switch", async () => {
      const beforeTheme = await evalPage<string>(
        `document.documentElement.dataset.theme || ""`,
      );
      await clickByAriaLabel("Open Appearance and Settings");
      await waitFor(
        `(document.body?.innerText || "").includes("Appearance & Settings")`,
        "SettingsDrawer opened",
      );
      const settingsText = await evalPage<string>(
        `document.querySelector('[aria-labelledby="settings-drawer-title"]')?.innerText || ""`,
      );
      assert(
        !/Cloud Sync|Sign in to sync|Sign in to local test account|Sign out|Manage account|Manage backups|Export synced runs|Delete cloud account|Emulator backup/i.test(settingsText),
        "SettingsDrawer must not contain account or cloud sync controls",
      );
      assert(
        !await evalPage<boolean>(
          `Boolean(document.querySelector('[aria-labelledby="settings-drawer-title"] [aria-label="Cloud Sync"], [aria-labelledby="settings-drawer-title"] form[action*="/api/auth/"]'))`,
        ),
        "SettingsDrawer must not render CloudPanel or auth forms",
      );
      await clickButtonByText("Hoenn Emerald", "[role='dialog']");
      await waitFor(
        `document.documentElement.dataset.theme === "emerald"`,
        "Theme switched to emerald",
      );
      assert(beforeTheme !== "emerald", "Theme should change from initial theme");

      // Opposite-style live toggle smoke check (Original <-> Lab)
      const startingStyle = await evalPage<string>(`document.documentElement.dataset.uiStyle || ""`);
      assert(
        startingStyle === "original" || startingStyle === "lab",
        `Expected explicit data-ui-style on <html>, saw "${startingStyle}"`,
      );
      if (forcedUiStyle) {
        assert(
          startingStyle === forcedUiStyle,
          `Expected forced --ui-style=${forcedUiStyle}, saw "${startingStyle}"`,
        );
      }
      if (startingStyle === "original") {
        assert(
          requestedFonts.length === 0,
          `Original UI Style must fetch zero custom WOFF2 fonts, saw: ${requestedFonts.join(", ")}`,
        );
      } else {
        await waitFor(
          `document.fonts.check('14px "Plus Jakarta Sans Variable"')`,
          "Plus Jakarta Sans Variable loaded in Lab UI Style",
        );
        assert(
          requestedFonts.some((p) => p.includes("plus-jakarta-sans-latin-wght-normal")),
          `Expected Plus Jakarta Sans Variable WOFF2 request in Lab, saw: ${requestedFonts.join(", ")}`,
        );
      }

      const oppositeStyle = startingStyle === "lab" ? "original" : "lab";
      const oppositeLabel = oppositeStyle === "lab" ? "Lab" : "Original";
      const restoreLabel = startingStyle === "lab" ? "Lab" : "Original";
      const expectedEmeraldMeta: Record<string, string> = {
        original: "#0f3d2e",
        lab: "#f3f8f4",
      };

      const beforeMeta = await evalPage<string>(
        `document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || ""`,
      );
      assert(
        beforeMeta.toLowerCase() === expectedEmeraldMeta[startingStyle],
        `Expected emerald theme-color ${expectedEmeraldMeta[startingStyle]} in ${startingStyle}, saw ${beforeMeta}`,
      );

      await clickButtonByText(oppositeLabel, "[role='group'][aria-label='UI Style']");
      await waitFor(
        `document.documentElement.dataset.uiStyle === ${JSON.stringify(oppositeStyle)} && (document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || "").toLowerCase() === ${JSON.stringify(expectedEmeraldMeta[oppositeStyle])}`,
        `Switched live in place to ${oppositeStyle} with updated theme-color`,
      );
      if (oppositeStyle === "lab") {
        await waitFor(
          `document.fonts.check('14px "Plus Jakarta Sans Variable"') && getComputedStyle(document.body).fontFamily.includes("Plus Jakarta Sans Variable")`,
          "Plus Jakarta Sans Variable loaded and active on body after toggling into Lab",
        );
        const kbdUsesJakarta = await evalPage<boolean>(`(() => {
          const kbd = document.querySelector("kbd");
          return !kbd || getComputedStyle(kbd).fontFamily.includes("Plus Jakarta Sans Variable");
        })()`);
        assert(kbdUsesJakarta, "Expected <kbd> badges to use Plus Jakarta Sans Variable in Lab");
        assert(
          requestedFonts.some((p) => p.includes("plus-jakarta-sans-latin-wght-normal")),
          `Expected Plus Jakarta Sans Variable WOFF2 request after toggling into Lab, saw: ${requestedFonts.join(", ")}`,
        );
        assert(
          requestedFonts.every((p) => p.includes("plus-jakarta-sans-latin-wght-normal")),
          `Only the Latin-only Plus Jakarta Sans WOFF2 may be fetched, saw: ${requestedFonts.join(", ")}`,
        );
      }

      // Toggle back to starting UI Style and verify clean restoration
      await clickButtonByText(restoreLabel, "[role='group'][aria-label='UI Style']");
      await waitFor(
        `document.documentElement.dataset.uiStyle === ${JSON.stringify(startingStyle)} && (document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || "").toLowerCase() === ${JSON.stringify(expectedEmeraldMeta[startingStyle])}`,
        `Restored ${startingStyle} UI Style and theme-color cleanly`,
      );

      await clickButtonByText("Done", "[role='dialog']");
      await waitFor(
        `!(document.body?.innerText || "").includes("Appearance & Settings")`,
        "SettingsDrawer closed",
      );
    });

    // 9. HallOfFame / winning run export check
    await step("9. HallOfFame / winning run export check", async () => {
      // Bosses tab -> enable Elite Four & Champion rows
      await openTabBar("Bosses");
      await waitFor(`Boolean(${bossRail}) && ${bodyHas("Elite Four & Champion")}`, "Boss progression and league controls visible");
      const toggledE4 = await evalPage<boolean>(`(() => {
        const labels = Array.from(document.querySelectorAll("label"));
        const lbl = labels.find(l => (l.textContent || "").includes("Elite Four & Champion"));
        const input = lbl?.querySelector("input[type='checkbox']");
        if (!input) return false;
        if (!input.checked) input.click();
        return true;
      })()`);
      assert(toggledE4, "Could not toggle Elite Four & Champion");

      await waitFor(
        `Boolean(document.querySelector('button[aria-label="Mark Cynthia as defeated"]'))`,
        "Champion Cynthia row visible",
      );
      await clickByAriaLabel("Mark Cynthia as defeated");

      // Champion defeat opens HallOfFameModal directly
      await waitFor(
        `(document.body?.textContent || "").includes("Hall of Fame · Run Cleared") && (document.body?.textContent || "").includes("Save & Open Hall of Fame")`,
        "HallOfFameModal opened",
      );
      await clickButtonByText("Save & Open Hall of Fame");

      await waitFor(
        `(document.body?.textContent || "").includes("Champion Squad") && (document.body?.textContent || "").includes("Inspect JSON")`,
        "HallOfFameView rendered",
      );

      await clickButtonByText("Inspect JSON", "main");
      await waitFor(
        `Boolean(document.querySelector("main pre")) && (document.querySelector("main pre")?.textContent || "").includes("lockelab-runs-v1")`,
        "Winning run export JSON preview valid",
      );

      const exportedRaw = await evalPage<string>(
        `document.querySelector("main pre")?.textContent || ""`,
      );
      const parsedExport = JSON.parse(exportedRaw);
      assert(parsedExport.format === "lockelab-runs-v1", "Export format mismatch");
      assert(typeof parsedExport.exportedAt === "string" && parsedExport.activeRunId === parsedExport.runs?.[0]?.id, "Export envelope metadata mismatch");
      assert(parsedExport.runs?.[0]?.gameId === "platinum", "Export runs[0].gameId mismatch");
      assert(Boolean(parsedExport.runs?.[0]?.hallOfFame), "Export runs[0].hallOfFame missing");
    });

    await step("10. Same-name inventory-only import refreshes the mounted editor", async () => {
      const run = {id:"run-yellow", name:"Yellow regression", gameId:"yellow", createdAt:new Date().toISOString(),
        rules:[], encounters:{}, beatenTrainers:{}};
      const stored = JSON.stringify({version:1,activeRunId:run.id,runs:[run]});
      await evalPage(`localStorage.setItem("lockelab:runs:v1", ${JSON.stringify(stored)})`);
      if (process.argv.includes("--static") || process.argv.includes("--cloud")) {
        await evalPage("navigator.serviceWorker.ready.then(() => true)");
      }
      await cdp.send("Page.reload", {}, sessionId);
      await waitFor(bodyHas("Yellow regression"), "Yellow loaded");
      for (const money of [30, 42]) {
        const bytes = buildYellowSave({pikachuLevel:18, potionCount:money / 2, moneyHundreds:money});
        await waitFor(bodyHas("Link Save"), "Tracker active");
        await clickButtonByText("Link Save");
        await waitFor(bodyHas("Choose Save File"), "Import dialog");
        await evalPage(`(() => {
          const input = document.querySelector('[role="dialog"] input[type=file]');
          const transfer = new DataTransfer();
          transfer.items.add(new File([Uint8Array.from(atob("${Buffer.from(bytes).toString("base64")}"), c=>c.charCodeAt(0))], "yellow.sav"));
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", {bubbles:true}));
        })()`);
        await waitFor(`Array.from(document.querySelectorAll('[role="dialog"] button')).some(b=>!b.disabled && /Apply Sync|Accept Save/.test(b.textContent))`, "Review ready");
        await evalPage(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b=>!b.disabled && /Apply Sync|Accept Save/.test(b.textContent)).click()`);
        await waitFor(`!document.getElementById("save-import-modal-title")`, "Import accepted");
        const trainerSubTabLabel = forcedUiStyle === "lab" ? "Trainer" : "Trainer & Badges";
        await clickButtonByText("Editor", "[role='group'][aria-label='Workspace mode']");
        await waitFor(bodyHas(trainerSubTabLabel), "Editor loaded");
        await clickButtonByText(trainerSubTabLabel);
        await waitFor(`Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value === "${money*100}")`, "Money refreshed");
        await clickButtonByText("Tracker", "[role='group'][aria-label='Workspace mode']");
      }
    });

    await step("10b. Gen 7 edited saves cannot replace the linked file or active backup", async () => {
      const run = { id:"run-sun", name:"Sun regression", gameId:"sun", createdAt:new Date().toISOString(),
        rules:[], encounters:{}, beatenTrainers:{} };
      const stored = JSON.stringify({ version:1, activeRunId:run.id, runs:[run] });
      await evalPage(`localStorage.setItem("lockelab:runs:v1", ${JSON.stringify(stored)})`);
      await cdp.send("Page.reload", {}, sessionId);
      await waitFor(bodyHas("Sun regression"), "Sun loaded");
      await clickButtonByText("Editor", "[role='group'][aria-label='Workspace mode']");
      await waitFor(bodyHas("Open a Save File in the Save Editor"), "Editor empty state");
      await evalPage(`(async () => {
        const handle = await (await navigator.storage.getDirectory()).getFileHandle("main", {create:true});
        const writer = await handle.createWritable();
        await writer.write(Uint8Array.from(atob("${Buffer.from(threeDS("sun")).toString("base64")}"), c=>c.charCodeAt(0)));
        await writer.close();
        window.showOpenFilePicker = async () => [handle];
      })()`);
      await clickButtonByText("Choose Save File");
      await waitFor(bodyHas("Gen 7 edits are copy-only"), "Gen 7 warning");
      await clickButtonByText(forcedUiStyle === "lab" ? "Trainer" : "Trainer & Badges");
      await waitFor("Array.from(document.querySelectorAll('label')).some(l=>l.textContent.includes('Money'))", "Trainer editor");
      await evalPage("Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('Money')).querySelector('button').click()");
      await waitFor("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Revert' && !b.disabled)", "Edited money");
      await clickButtonByText("Export .sav");
      await waitFor(`document.querySelector('[role=dialog]')?.innerText.includes("open the copy in PKHeX and export it again under the save's original file name to re-sign it")`, "Signature warning");
      const options = await evalPage<string>("document.querySelector('[role=dialog]').innerText");
      assert(options.includes("Download a copy") && !/Write to Linked File|use as active save|Also sync edits/.test(options),
        "Only a separate copy is available");
      await clickButtonByText("Cancel", "[role=dialog]");
    });

    if (process.argv.includes("--cloud") || process.argv.includes("--static")) {
      const cloud = process.argv.includes("--cloud");
      assert(apiRequests.length > 0 === cloud, "Only cloud builds should check a session");
      assert(apiRequests.every(r => r === "GET /api/auth/session"), "Guest actions never send tracker or backup data");
      await step("11. Production service worker keeps API data out of Cache Storage", async () => {
        await waitFor("Boolean(navigator.serviceWorker.controller)", "Page controlled after reload");
        const result = await evalPage(`(async () => {
          const responses = [];
          for (let i = 0; i < 2; i++) responses.push((await (await fetch("/api/runs/probe")).json()).sequence);
          for (const key of await caches.keys()) {
            const stored = await (await caches.open(key)).keys();
            if (stored.some(r=>new URL(r.url).pathname.startsWith("/api/"))) return false;
          }
          return responses.join(",") === "1,2";
        })()`);
        assert(result, "API responses must come from the network");
      });
    }

    if (process.argv.includes("--cloud") && !process.argv.includes("--github-only")) {
      await step("12. Account onboarding, reauthentication and deletion in an isolated profile", async () => {
        testSession = { accountId: "qa-account", providers: ["github"], freshUntil: 1 };

        // The previous scenario linked an OPFS save. Use a separate run so the
        // local watcher cannot legitimately import new encounters during login.
        const guest = await evalPage<string>(`(() => {
          const data = JSON.parse(localStorage.getItem("lockelab:runs:v1"));
          data.runs[0].id = data.activeRunId = "local-only-account-test";
          data.runs[0].name = "Phone local only";
          data.runs[0].rules = ["first-encounter"];
          const value = JSON.stringify(data);
          localStorage.setItem("lockelab:runs:v1", value);
          return value;
        })()`);
        const openAccount = async () => {
          await waitFor(`!!document.querySelector('header button[aria-label="Account"]')`, "Account trigger");
          await evalPage(`document.querySelector('header button[aria-label="Account"]').click()`);
          await waitFor(bodyHas("Manage account"), "Account menu");
          await clickButtonByText("Manage account", "header");
          await waitFor(bodyHas("Delete cloud account"), "Account data controls");
          assert(
            !await evalPage<boolean>(`Array.from(document.querySelectorAll('[aria-labelledby="manage-account-title"] button')).some(b => (b.textContent || "").trim() === "Done")`),
            "Account drawer has no Done button",
          );
        };
        await cdp.send("Page.reload", {}, sessionId);
        await Bun.sleep(400);
        await waitFor('!!document.getElementById("cloud-first-signin-title")', "First sign-in");
        assert(!await evalPage(`!!document.querySelector('[aria-labelledby="cloud-first-signin-title"] input:checked')`), "No automatic enrollment");
        await clickButtonByText("Local only", '[role="dialog"]');
        await openAccount();
        await waitFor(`!!document.querySelector('form[action="/api/auth/google/link"] button:enabled')`, "Link enabled");
        await evalPage(`document.querySelector('form[action="/api/auth/google/link"] button').click()`);
        await waitFor(`document.querySelector('form[action="/api/auth/github/reauth"] input[name="linkProvider"]')?.value === "google"`, "Link intent preserved");
        await clickButtonByText("Cancel", '[aria-labelledby="reauth-title"]');
        await evalPage(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
        await waitFor(`!document.querySelector('[aria-labelledby="manage-account-title"]')`, "Account drawer closed via Escape");
        await clickByAriaLabel("Open Appearance and Settings");
        await waitFor(bodyHas("Appearance & Settings"), "SettingsDrawer opened while signed in");
        const signedInSettingsText = await evalPage<string>(
          `document.querySelector('[aria-labelledby="settings-drawer-title"]')?.innerText || ""`,
        );
        assert(
          !/Cloud Sync|Sign out|Manage account|Manage backups|Export synced runs|Delete cloud account|Runs & Emulator Backups/i.test(signedInSettingsText),
          "SettingsDrawer must not contain account controls while signed in",
        );
        assert(
          !await evalPage<boolean>(
            `Boolean(document.querySelector('[aria-labelledby="settings-drawer-title"] [aria-label="Cloud Sync"], [aria-labelledby="settings-drawer-title"] form[action*="/api/auth/"]'))`,
          ),
          "SettingsDrawer must not render CloudPanel while signed in",
        );
        await clickButtonByText("Done", '[aria-labelledby="settings-drawer-title"]');
        await waitFor(`!document.querySelector('[aria-labelledby="settings-drawer-title"]')`, "SettingsDrawer closed");
        testSession.freshUntil = Date.now() + 600000;
        await cdp.send("Page.reload", {}, sessionId);
        await Bun.sleep(400);
        await openAccount();
        await waitFor(`[...document.querySelectorAll('button:enabled')].some(b=>b.textContent==='Delete cloud account')`, "Fresh account");
        await clickButtonByText("Delete cloud account");
        await waitFor(`[...document.querySelectorAll('button:disabled')].some(b=>b.textContent==='Permanently delete')`, "Confirmation required");
        await evalPage(`(() => {
          const input = [...document.querySelectorAll("label")].find(el => el.textContent.includes("Type DELETE")).querySelector("input");
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"DELETE");
          input.dispatchEvent(new Event("input", {bubbles:true}));
          window.alert = () => {};
        })()`);
        const beforeDelete = await evalPage<string>('localStorage.getItem("lockelab:runs:v1")');
        await clickButtonByText("Permanently delete");
        await waitFor(`!!document.querySelector('header button[aria-label="Sign in"]')`, "Signed out on deletion");
        const afterDelete = await evalPage<string>('localStorage.getItem("lockelab:runs:v1")');
        assert(testSession === null && guest, "Test account deleted");
        deepStrictEqual(JSON.parse(afterDelete), JSON.parse(guest));
        assert(beforeDelete === afterDelete, "Local-only runs unchanged on account deletion");
      });
    }

    if (process.argv.includes("--cloud") || process.argv.includes("--static")) {
      await step("13. /games/update/ checks for updates without losing runs and applies a new worker", async () => {
        const runsBefore = await evalPage<string>('localStorage.getItem("lockelab:runs:v1") || ""');
        assert(runsBefore.length > 0, "Expected existing run data in localStorage before update check");

        await cdp.send("Page.navigate", { url: `${baseUrl}/games/update/` }, sessionId);
        await waitFor(
          `window.location.pathname === "/games/update/" && (document.querySelector("#status")?.textContent || "").includes("LockeLab is up to date")`,
          "Update page reports LockeLab is up to date",
        );

        const applyHidden = await evalPage<boolean>(`(() => {
          const btn = document.querySelector("#apply");
          if (!btn) return false;
          const style = getComputedStyle(btn);
          return btn.hidden || style.display === "none" || style.visibility === "hidden" || btn.getBoundingClientRect().width === 0;
        })()`);
        assert(applyHidden, "Button #apply must be hidden when LockeLab is up to date");

        const runsAfterCheck = await evalPage<string>('localStorage.getItem("lockelab:runs:v1") || ""');
        assert(runsAfterCheck === runsBefore, "localStorage run data unchanged after up-to-date check");

        swVersionComment = `e2e-sw-update-${Date.now()}`;
        await cdp.send("Page.reload", {}, sessionId);
        await waitFor(
          `(() => {
            const btn = document.querySelector("#apply");
            if (!btn || btn.hidden || btn.disabled) return false;
            const style = getComputedStyle(btn);
            const rect = btn.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
          })()`,
          "Button #apply visible when a new service worker is available",
        );

        await evalPage(`document.querySelector("#apply")?.click()`);
        let lastErr: unknown = null;
        const deadline = Date.now() + 15_000;
        while (true) {
          try {
            const arrived = await evalPage<boolean>(
              `window.location.pathname === "/" && Boolean(document.querySelector('nav[aria-label="Workspace tabs"]'))`,
            );
            if (arrived) break;
            lastErr = null;
          } catch (err) {
            lastErr = err;
          }
          if (Date.now() > deadline) {
            throw new Error(
              `Timed out waiting for #apply to return to /${lastErr instanceof Error ? ` (${lastErr.message})` : ""}`,
            );
          }
          await Bun.sleep(50);
        }

        const runsAfterApply = await evalPage<string>('localStorage.getItem("lockelab:runs:v1") || ""');
        deepStrictEqual(JSON.parse(runsAfterApply), JSON.parse(runsBefore));
        deepStrictEqual(Object.keys(JSON.parse(runsAfterApply).runs[0]), Object.keys(JSON.parse(runsBefore).runs[0]));
        assert(runsAfterApply === runsBefore, "localStorage run data preserved after applying update");
      });
    }

    assert(consoleErrors.length === 0, `Console errors detected:\n${consoleErrors.join("\n")}`);
    assert(pageExceptions.length === 0, `Uncaught page exceptions:\n${pageExceptions.join("\n")}`);
    assert(localHttpErrors.length === 0, `Local HTTP >=400 errors:\n${localHttpErrors.join("\n")}`);

    console.log("\nALL E2E CHECKS PASSED (0 console errors, 0 page errors)");
  } finally {
    swVersionComment = null;
    cdp.close();
    proc.kill();
    await proc.exited;
    rmSync(userDataDir, { recursive: true, force: true });
    server.stop(true);
  }
}

if (import.meta.main) await main();
