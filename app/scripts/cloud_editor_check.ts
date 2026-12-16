// Exercise the compiled UI against the real local Worker with a fresh browser profile.
// Run standalone against an already-built cloud dist: `bun scripts/cloud_editor_check.ts [dist-dir]`.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { connectChrome } from "./e2e_verify";
import { migrateLocal } from "./migrate_local.mjs";

export async function verifyCloudEditor(
  host: string,
  auth: string | { sessionToken: string },
  bytes: Uint8Array,
  updated: Uint8Array,
) {
  const chrome = await connectChrome();
  const { cdp } = chrome;
  try {
    const {targetId} = await cdp.send("Target.createTarget", {url:"about:blank"});
    const {sessionId} = await cdp.send("Target.attachToTarget", {targetId, flatten:true});
    const browserErrors: string[] = [];
    cdp.on("Runtime.exceptionThrown", ({exceptionDetails}) => browserErrors.push(exceptionDetails.text));
    cdp.on("Runtime.consoleAPICalled", ({type, args}) => {
      if (type === "error") browserErrors.push(args[0]?.description ?? args[0]?.value ?? "console.error");
    });
    await cdp.send("Runtime.enable", {}, sessionId);
    if (typeof auth === "object") {
      await cdp.send("Network.enable", {}, sessionId);
      const set = await cdp.send("Network.setCookie", {
        name: "lockelab_session",
        value: auth.sessionToken,
        url: host,
        httpOnly: true,
        sameSite: "Strict",
      }, sessionId);
      assert.equal(set.success, true, "Failed to seed session cookie");
    }
    const evaluate = async (expression: string) => {
      const response = await cdp.send("Runtime.evaluate", {
        expression, returnByValue:true, awaitPromise:true,
      }, sessionId);
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      return response.result?.value;
    };
    async function waitFor(expression:string, label:string) {
      for (let i=0; i<100; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
      }
      throw new Error(label + ": " + await evaluate("document.querySelector(\"details\")?.textContent ?? document.body.innerText.slice(-1300)"));
    }
    const click = (label:string, selector = "button") => waitFor(`(() => {
      const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.offsetWidth && el.textContent.trim()===${JSON.stringify(label)});
      if (!b || b.matches(":disabled")) return false;
      b.click(); return true;
    })()`,label);
    await cdp.send("Page.navigate", {url:host}, sessionId);
    if (typeof auth === "string") {
      await waitFor("!!document.querySelector('input[name=code]:enabled')","Pairing form");
      await evaluate(`(() => {
        const field = document.querySelector("input[name=code]");
        field.value = ${JSON.stringify(auth)};
        field.form.requestSubmit();
      })()`);
    }
    for (const direct of [false,true]) {
      if (direct) {
        await cdp.send("Page.reload", {}, sessionId);
        await Bun.sleep(300);
      }
      await waitFor('document.body?.innerText.includes("Link Save")',"Cloud run");
      await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Skip tour")?.click()');
      const count = 'performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length';
      assert.equal(await evaluate(count),0);
      if (!direct) {
        await click("Link Save");
        await waitFor('document.body.innerText.includes("Cloud save loaded")',"Current cloud file");
      }
      await click(direct ? "Editor" : "Open in Editor");
      await click("Trainer & Badges");
      await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="4200")',"Restored money");
      assert.equal(await evaluate(count),1);
      const preference = `localStorage.getItem(JSON.stringify(["lockelab-backup", (await (await fetch("/api/auth/session")).json()).accountId, "test-run"]))`;
      assert.equal(await evaluate(`(async () => ${preference})()`), direct ? "paused" : "1");
      if (!direct) {
        await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
        await click("Manage backups");
        await waitFor('document.querySelector("details[open] summary")?.textContent.includes("Emulator backup")', "Backup settings");
        await click("Pause on this device");
        await waitFor('document.body.innerText.includes("Enable backups")', "Device pause");
        await click("Done");
        await waitFor('!document.querySelector(\'[aria-labelledby="backup-settings-title"]\')', "Backup drawer closed");
      }
    }
    // Use a real, persistable Chromium file handle. Only the OS picker is stubbed.
    await click("Tracker");
    const pill = `document.querySelector('button[aria-label="Local save file monitoring"]')`;
    const controls = '[role="dialog"][aria-label="Save file monitoring controls"]';
    // Only a linked file has an Auto-sync switch. Actions close the pill's dialog.
    const toggle = `document.querySelector('${controls} [role="switch"][aria-label="Auto-sync"]')`;
    const openMonitor = async () => {
      await waitFor(`${pill}?.offsetWidth > 0`, "Save monitor pill");
      await evaluate(`${pill}.click()`);
      await waitFor(`!!document.querySelector('${controls}')`, "Save monitor controls");
    };

    await evaluate(`(() => {
      window.picks = 0;
      window.manualPicks = 0;
      document.addEventListener("click", e => {
        if (e.target.matches('input[type="file"]')) { window.manualPicks++; e.preventDefault(); }
      }, true);
      window.showOpenFilePicker = async () => {
        window.picks++;
        return [{getFile: async () => { throw new DOMException("Denied", "NotAllowedError"); }}];
      };
    })()`);
    // An unlinked run shows one Link Save button in place of the monitor pill.
    assert.equal(await evaluate(pill), null);
    await click("Link Save");
    await waitFor('document.body.innerText.includes("Cloud save loaded")', "Matching cloud file");
    await click("Choose Local Save");
    await waitFor('document.body.innerText.includes("Import a copy")', "Explicit fallback");
    assert.deepEqual(await evaluate("[window.picks, window.manualPicks]"), [1,0]);
    const writeFile = `(async () => {
      const dir = await navigator.storage.getDirectory();
      const file = await dir.getFileHandle("local.sav", {create:true});
      const writer = await file.createWritable();
      await writer.write(Uint8Array.from(atob("${Buffer.from(bytes).toString("base64")}"), c=>c.charCodeAt(0)));
      await writer.close();
      window.showOpenFilePicker = async () => [file];
      return true;
    })()`;
    assert.equal(await evaluate(writeFile), true);
    await click("Choose Local Save");
    await waitFor('document.body.textContent.includes("Link Local File")', "Link identical save");
    await evaluate(`(async () => {
      const [file] = await showOpenFilePicker();
      const writer = await file.createWritable({keepExistingData:true});
      await writer.write(new Uint8Array([123,45,67]));
      await writer.close();
    })()`);
    await click("Link Local File");
    await waitFor('document.body.innerText.includes("The linked file changed")', "Changed file rejected");
    assert.equal(await evaluate(writeFile), true);
    await evaluate(`(() => {
      const pick = window.showOpenFilePicker;
      window.showOpenFilePicker = () => new Promise(resolve => {
        window.finishPick = () => resolve(pick());
      });
    })()`);
    await click("Pick another");
    await waitFor(`typeof window.finishPick === "function" &&
      [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Link Local File" && b.disabled)`,
      "Previous link cannot be accepted during selection");
    await evaluate("window.finishPick()");
    await click("Link Local File");
    const watching = `${pill}?.title.startsWith("local.sav") && ${pill}.previousElementSibling?.textContent.trim() === "Watching"`;
    await waitFor(watching, "Watching matching local file");
    await openMonitor();
    assert.equal(await evaluate(`${toggle}?.getAttribute("aria-checked")`), "true");
    // The fresh profile has one linked file. The UI updates before the async
    // handle transaction commits, and reloading can abort a pending write.
    const handleCount = `(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("lockelab-save-handles-v1");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const req = db.transaction("handles").objectStore("handles").count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } finally { db.close(); }
    })()`;
    await waitFor(`${handleCount}.then(n => n === 1)`, "Initial file handle persisted");
    await click("Unlink", controls + " button");
    await waitFor(`${handleCount}.then(n => n === 0)`, "Unlink persisted");
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    // Wait for the restored status before opening its menu: a status change while
    // the menu is open re-renders the pill and closes it.
    await waitFor(`document.body && !document.documentElement.dataset.beforeReload && ${pill}?.previousElementSibling?.title.includes("reconnect")`, "Reconnect status after reload");
    await openMonitor();
    await waitFor(`document.querySelector('${controls}')?.innerText.includes("reconnect")`, "Unlinked after reload");
    assert.equal(await evaluate(toggle), null);
    assert.equal(await evaluate(writeFile), true);
    await evaluate(`(() => {
      const pick = window.showOpenFilePicker;
      window.picks = 0;
      window.showOpenFilePicker = () => { window.picks++; return pick(); };
    })()`);
    await click("Reconnect", controls + " button");
    await waitFor(watching, "Direct local link from the synced fingerprint");
    assert.equal(await evaluate("window.picks"), 1);
    assert.equal(await evaluate('performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length'), 0);
    await waitFor(`${handleCount}.then(n => n === 1)`, "Reconnected handle persisted");
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    await waitFor("document.body && !document.documentElement.dataset.beforeReload", "Reload after reconnect");
    await waitFor(watching, "Persistent link after reload");
    await click("Editor");
    await click("Trainer & Badges");
    await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="4200")',"Linked money");
    // Real browser file writes -> monitor -> editor -> Worker -> independent session.
    const remote = '(async () => (await fetch("/api/runs/test-run")).json())()';
    assert.equal((await evaluate(remote)).revision, 1, "Linking must not edit the cloud run");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage backups");
    await waitFor('document.querySelector("details[open] summary")?.textContent.includes("Emulator backup")', "Backup controls");
    await click("Enable backups");
    await waitFor('document.body.innerText.includes("Pause on this device")', "Backup opt-in");
    await click("Done");
    await waitFor('!document.querySelector(\'[aria-labelledby="backup-settings-title"]\')', "Backup drawer closed");
    const writeLinked = async (data: Uint8Array) => {
      assert.equal(await evaluate(`(async () => {
        const handle = await (await navigator.storage.getDirectory()).getFileHandle("local.sav");
        const stream = await handle.createWritable();
        await stream.write(Uint8Array.from(atob("${Buffer.from(data).toString("base64")}"), c=>c.charCodeAt(0)));
        await stream.close();
        return true;
      })()`), true);
    };
    // Exercise a real editor write before the next simulated in-game save.
    // Block automatic .bak downloads outside the disposable browser profile.
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" });
    await evaluate(`(() => {
      const input = [...document.querySelectorAll("label")].find(l=>l.textContent.includes("Money")).querySelector("input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "4300");
      input.dispatchEvent(new Event("input", { bubbles:true }));
    })()`);
    await click("Export .sav");
    await waitFor(
      `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Write to Linked File" && b.disabled)`,
      "Write to Linked File requires emulator-closed acknowledgement",
    );
    await evaluate(`(() => {
      const box = [...document.querySelectorAll("label")].find(l => l.textContent.includes("I have closed the game in my emulator"))?.querySelector('input[type="checkbox"]');
      if (!box) throw new Error("Missing emulator-closed checkbox");
      box.click();
    })()`);
    await click("Write to Linked File");
    // A File snapshot becomes unreadable if the editor replaces it between
    // getFile() and arrayBuffer(). Tracker publication follows the write.
    await waitFor(`(async () => (await ${remote}).revision === 2)()`, "Editor revision published");
    await waitFor(`(async () => {
      const file = await (await (await navigator.storage.getDirectory()).getFileHandle("local.sav")).getFile();
      const data = new Uint8Array(await file.arrayBuffer());
      if (data[0x25f3] !== 0 || data[0x25f4] !== 0x43 || data[0x25f5] !== 0) return false;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
      const hash = Array.from(digest, n=>n.toString(16).padStart(2,"0")).join("");
      const backup = await fetch("/api/runs/test-run/backup", { method:"HEAD" });
      return backup.headers.get("X-Backup-Sha256") === hash;
    })()`, "Editor write-back and automatic backup");
    assert.equal((await evaluate(remote)).revision, 2);
    await writeLinked(updated);
    const updatedHash = createHash("sha256").update(updated).digest("hex");
    await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="5000")', "Live editor refresh");
    await waitFor(`(async () => (await fetch("/api/runs/test-run/backup",{method:"HEAD"})).headers.get("X-Backup-Sha256")==="${updatedHash}")()`, "Backup updated");
    const latest = await evaluate(remote);
    assert.equal(latest.revision, 3);
    assert.equal(latest.run.lastSave.hash, updatedHash);
    assert.equal(Object.values<{ level: number }>(latest.run.encounters)[0].level, 19);

    await writeLinked(bytes);
    await waitFor('document.body.innerText.includes("Review Changes")', "Older save paused");
    assert.equal((await evaluate(remote)).revision, 3);
    await click("Cancel");
    await click("Tracker");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage account");
    await click("Export synced runs");
    await waitFor('document.body.innerText.includes("Export ready")', "Cloud JSON export");
    const enrollment = `document.querySelector('[aria-label="Disable cloud sync for Test"]')`;
    await waitFor(`Boolean(${enrollment})`, "Enrollment control");
    await evaluate(`${enrollment}.click()`);
    await waitFor('document.body.innerText.includes("Local only on this device.")', "Unenrolled");
    await click("Sign out");
    await waitFor(
      '!!document.querySelector(\'input[name=code], form[action$="/login"], header button[aria-label="Sign in"]\')',
      "Signed out",
    );
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    await waitFor('document.body && !document.documentElement.dataset.beforeReload && document.body.innerText.includes("Sparky")', "Local copy survives sign-out");
    const local = await evaluate('JSON.parse(localStorage.getItem("lockelab:runs:v1")).runs');
    assert.equal(local.length, 1);
    assert.equal(local[0].lastSave.hash, updatedHash);
    assert.deepEqual(browserErrors, []);
    console.log("Live save, backup, rollback pause, unenrollment and local retention passed.");
    console.log("Verified identical-file linking, stale-file rejection and local editor reload.");
    console.log("Cloud save loaded through Link Save and direct Editor after reload, once per page.");
  } finally {
    cdp.close();
    chrome.proc.kill();
    await chrome.proc.exited;
    rmSync(chrome.userDataDir,{recursive:true,force:true});
  }
}

async function runStandalone(distDir: string) {
  const resolvedDist = path.resolve(distDir);
  if (!existsSync(path.join(resolvedDist, "index.html"))) {
    throw new Error(`Missing built cloud dist: ${resolvedDist}`);
  }
  const paths = new Set(readdirSync(resolvedDist, { recursive: true }) as string[]);
  const secret = randomBytes(32).toString("hex");
  const account = crypto.randomUUID();
  const browserToken = randomBytes(32).toString("base64url");
  const peerToken = randomBytes(32).toString("base64url");
  const hashToken = (token: string) => createHmac("sha256", secret).update(token).digest("hex");

  let internal = "";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 528384,
    async fetch(req) {
      const url = new URL(req.url);
      const pathname = url.pathname;
      const origin = `http://127.0.0.1:${server.port}`;
      if (pathname.startsWith("/api/")) {
        const headers = new Headers();
        for (const [name, value] of req.headers) {
          if (/^(cookie|origin|referer|sec-fetch-site|sec-fetch-mode|content-type|x-lockelab-account|x-backup-[a-z0-9-]+)$/.test(name)) {
            headers.set(name, value);
          }
        }
        headers.set("X-Local-Origin", origin);
        headers.set("Accept-Encoding", "identity");
        return fetch(internal + pathname + url.search, {
          method: req.method,
          headers,
          redirect: "manual",
          body: req.body ? new Uint8Array(await req.arrayBuffer()) : undefined,
        });
      }
      const name = pathname === "/" ? "index.html" : pathname.slice(1) + (["/privacy", "/terms"].includes(pathname) ? ".html" : "");
      if (!["GET", "HEAD"].includes(req.method) || !paths.has(name)) return new Response(null, { status: 404 });
      const file = Bun.file(path.join(resolvedDist, name));
      if (!await file.exists()) return new Response(null, { status: 404 });
      const cache = /^assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(name)
        ? "private, max-age=31536000, immutable" : "no-store";
      return new Response(file, { headers: { "Cache-Control": cache, "X-Frame-Options": "DENY" } });
    },
  });

  const host = `http://127.0.0.1:${server.port}`;
  let mf: Miniflare | undefined;
  try {
    const appDir = path.resolve(import.meta.dir, "..");
    const { outputFiles } = await build({
      stdin: {
        resolveDir: appDir,
        contents: `
          import worker from "./worker/index.ts";
          export default {
            fetch(request, env, ctx) {
              const url = new URL(request.url);
              const origin = request.headers.get("X-Local-Origin");
              if (!env.AUTH_ALLOWED_ORIGINS.split(",").includes(origin)) return new Response(null, { status: 403 });
              const forwarded = new Request(origin + url.pathname + url.search, request);
              forwarded.headers.delete("X-Local-Origin");
              return worker.fetch(forwarded, env, ctx);
            }
          };`,
      },
      bundle: true,
      format: "esm",
      write: false,
    });

    mf = new Miniflare(convertV4MiniflareOptions({
      host: "127.0.0.1",
      modules: true,
      script: outputFiles[0].text,
      compatibilityDate: "2026-11-30",
      d1Databases: ["DB", "BACKUPS"],
      bindings: {
        CLOUD_ENABLED: "true",
        WRITES_ENABLED: "true",
        BACKUPS_ENABLED: "true",
        AUTH_ALLOWED_ORIGINS: host,
        GOOGLE_CLIENT_ID: "local",
        GOOGLE_CLIENT_SECRET: "local",
        SESSION_SECRET: secret,
      },
    }));
    internal = (await mf.ready).origin;
    const db = await mf.getD1Database("DB");
    await migrateLocal(db, await mf.getD1Database("BACKUPS"));
    const now = Date.now();
    await db.batch([
      db.prepare("INSERT INTO accounts(id) VALUES (?)").bind(account),
      db.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, ?, NULL)").bind(
        hashToken(browserToken), account, now, now, now, now + 86_400_000,
      ),
      db.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, ?, NULL)").bind(
        hashToken(peerToken), account, now, now, now, now + 86_400_000,
      ),
    ]);

    const peer = (apiPath: string, method = "GET", body?: BodyInit, extra: Record<string, string> = {}) =>
      fetch(`${host}/api/${apiPath}`, {
        method,
        body,
        headers: {
          cookie: `lockelab_session=${peerToken}`,
          origin: host,
          "X-LockeLab-Account": account,
          ...extra,
        },
        redirect: "manual",
      });

    const { buildYellowSave } = await import("../src/data/save/yellowFixture");
    const { loadTestBundle } = await import("../src/data/testBundle");
    const { parseSaveBuffer } = await import("../src/data/save/detect");
    const { buildSaveSyncPlan, applySaveSyncPlan } = await import("../src/data/save/reconcile");

    const bytes = Buffer.from(buildYellowSave({ pikachuLevel: 18, potionCount: 12, moneyHundreds: 42 }));
    const fileName = "yellow.sav";
    const hash = createHash("sha256").update(bytes).digest("hex");
    const fingerprint = { hash, fileName, byteLength: bytes.length, acceptedAt: new Date().toISOString() };
    const baseRun = {
      id: "test-run",
      gameId: "yellow",
      name: "Test",
      createdAt: new Date().toISOString(),
      rules: [] as string[],
      encounters: {},
      beatenTrainers: {},
    };
    const bundle = loadTestBundle("yellow");
    const parsed = parseSaveBuffer(Uint8Array.from(bytes).buffer, fileName);
    const options = { syncBadges: true, includeBoxes: true, graveBoxIndex: null, fingerprint };
    const run = applySaveSyncPlan(baseRun, buildSaveSyncPlan(parsed, bundle, baseRun, options), { fingerprint }, bundle);
    const repeat = buildSaveSyncPlan(parsed, bundle, run, options);
    assert.equal(repeat.addedCount + repeat.updatedCount, 0);
    assert.equal(repeat.requiresReview, false);

    const runApiPath = "runs/test-run";
    assert.equal(
      (await peer(runApiPath, "PUT", JSON.stringify({ run, revision: 0, requestId: "create" }), { "content-type": "application/json" })).status,
      200,
    );
    const backupApiPath = `${runApiPath}/backup`;
    assert.equal(
      (await peer(backupApiPath, "PUT", gzipSync(bytes), {
        "X-Backup-Revision": "1",
        "X-Backup-Filename": fileName,
        "X-Backup-Format": "gen1-sav",
        "X-Backup-Encoding": "gzip",
        "X-Backup-Original-Bytes": String(bytes.length),
        "X-Backup-Sha256": hash,
      })).status,
      200,
    );

    const updated = buildYellowSave({ pikachuLevel: 19, potionCount: 14, moneyHundreds: 50 });
    await verifyCloudEditor(host, { sessionToken: browserToken }, bytes, updated);

    const synced = await (await peer(runApiPath)).json();
    assert.equal(synced.revision, 3);
    assert.equal(synced.run.lastSave.hash, createHash("sha256").update(updated).digest("hex"));
    const restored = await peer(backupApiPath);
    assert.equal(restored.status, 200);
    assert.deepEqual(gunzipSync(Buffer.from(await restored.arrayBuffer())), Buffer.from(updated));
  } finally {
    server.stop(true);
    await mf?.dispose();
  }
}

if (import.meta.main) {
  const distDir = process.argv[2] || process.env.LOCKELAB_E2E_DIST || path.resolve(import.meta.dir, "../dist");
  await runStandalone(distDir);
}
