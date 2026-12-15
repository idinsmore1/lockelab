// Run with `bun scripts/sync_devices.ts`.
// Two disposable Chrome profiles (plus a second tab in the desktop profile)
// exercise the real browser invariants that unit tests cannot mock:
// IndexedDB persistence across reloads, cross-profile / cross-account storage
// isolation, and multi-tab Web Locks (`navigator.locks`) serialization.
// Exhaustive 3-way merge, conflict, and unenroll branches live in src/sync/engine.test.ts.
import { rmSync } from "node:fs";
import { strict as assert } from "node:assert";
import { connectChrome } from "./e2e_verify";
import type { SyncResult } from "../src/sync/engine";
import type { EncounterRecord, RunState } from "../src/types/run";

const OWNER = "synthetic-account";
const OTHER_OWNER = "another-account";
const ALLOWED_ACCOUNTS = new Set([OWNER, OTHER_OWNER]);
const RUN_ID = "run-synthetic";

interface ServerRecord {
  run: RunState;
  revision: number;
  deletedAt: number | null;
  acceptedHash: string | null;
}

interface PutGate {
  accountId: string;
  runId: string;
  entered: Promise<void>;
  markEntered: () => void;
  release: () => void;
  released: Promise<void>;
  triggered: boolean;
}

function createPutGate(accountId: string, runId: string): PutGate {
  let markEntered!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    accountId,
    runId,
    entered,
    markEntered,
    release,
    released,
    triggered: false,
  };
}

function makeEncounter(
  locationId: string,
  pokemonSlug: string,
  nickname: string,
  status: EncounterRecord["status"],
  level: number,
): EncounterRecord {
  return {
    locationId,
    outcome: "caught",
    pokemonSlug,
    nickname,
    level,
    status,
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeBaseRun(id = RUN_ID, name = "Test"): RunState {
  return {
    id,
    name,
    gameId: "red",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: {
      "route-1": makeEncounter("route-1", "pikachu", "Sparky", "party", 5),
    },
    beatenTrainers: {},
  };
}

const bundle = await Bun.build({
  entrypoints: [import.meta.dir + "/../src/sync/engine.ts"],
  target: "browser",
  format: "esm",
  define: {
    "import.meta.env.VITE_CLOUD_ENABLED": '"true"',
    "import.meta.env.VITE_BACKUPS_ENABLED": '"false"',
  },
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const engineJs = await bundle.outputs[0].text();

const store = new Map<string, Map<string, ServerRecord>>();
const getAccountStore = (accountId: string): Map<string, ServerRecord> => {
  let map = store.get(accountId);
  if (!map) {
    map = new Map();
    store.set(accountId, map);
  }
  return map;
};

let activePutGate: PutGate | null = null;
const requestTrace: string[] = [];

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request: Request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/") {
      return new Response("<!DOCTYPE html><title>Sync test</title>", {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
    if (path === "/engine.js") {
      return new Response(engineJs, {
        headers: {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const accountId = request.headers.get("X-LockeLab-Account");
    if (!accountId || !ALLOWED_ACCOUNTS.has(accountId)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const acct = getAccountStore(accountId);
    if (path === "/api/runs" && request.method === "GET") {
      requestTrace.push(`GET /api/runs [${accountId}]`);
      const runs = Array.from(acct.values()).map((rec) => ({
        id: rec.run.id,
        revision: rec.revision,
        deletedAt: rec.deletedAt,
        acceptedHash: rec.acceptedHash,
      }));
      return Response.json({ runs }, { headers: { "Cache-Control": "no-store" } });
    }

    const match = path.match(/^\/api\/runs\/([^/]+)$/);
    if (!match) return Response.json({ error: "Not found" }, { status: 404 });

    const runId = decodeURIComponent(match[1]);
    const existing = acct.get(runId);

    if (request.method === "GET") {
      requestTrace.push(`GET /api/runs/${runId} [${accountId}]`);
      if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
      return Response.json({ revision: existing.revision, run: existing.run }, { headers: { "Cache-Control": "no-store" } });
    }

    const input = (await request.json()) as {
      revision?: number;
      run?: RunState;
      requestId?: string;
    };

    if (request.method === "PUT") {
      requestTrace.push(`PUT-start /api/runs/${runId} rev=${input.revision} [${accountId}]`);
      if (
        activePutGate &&
        !activePutGate.triggered &&
        activePutGate.accountId === accountId &&
        activePutGate.runId === runId
      ) {
        activePutGate.triggered = true;
        activePutGate.markEntered();
        await activePutGate.released;
      }

      const current = acct.get(runId);
      if (current && current.deletedAt !== null) {
        return Response.json(
          { error: "Deleted", code: "RUN_DELETED", revision: current.revision },
          { status: 409 },
        );
      }
      if (input.revision !== (current?.revision ?? 0)) {
        return Response.json({ revision: current?.revision ?? 0 }, { status: 409 });
      }
      if (!input.run) return Response.json({ error: "Missing run" }, { status: 400 });

      const nextRev = input.revision + 1;
      acct.set(runId, {
        run: structuredClone(input.run),
        revision: nextRev,
        deletedAt: null,
        acceptedHash: input.run.lastSave?.hash ?? null,
      });
      requestTrace.push(`PUT-end /api/runs/${runId} rev=${nextRev} [${accountId}]`);
      return Response.json({ revision: nextRev }, { headers: { "Cache-Control": "no-store" } });
    }

    if (request.method === "DELETE") {
      requestTrace.push(`DELETE /api/runs/${runId} rev=${input.revision} [${accountId}]`);
      if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
      if (input.revision !== existing.revision) {
        return Response.json({ revision: existing.revision }, { status: 409 });
      }
      existing.deletedAt = Date.now();
      existing.revision += 1;
      return Response.json(
        { revision: existing.revision, deletedAt: existing.deletedAt },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ error: "Bad request" }, { status: 400 });
  },
});

const chrome = await connectChrome().catch((error) => {
  server.stop(true);
  throw error;
});
const { cdp } = chrome;
let nextBootNonce = 1;

interface TabHandle {
  browserContextId: string;
  targetId: string;
  sessionId: string;
  load: () => Promise<void>;
  evalExpr: <T = unknown>(expression: string) => Promise<T>;
  run: <T = unknown>(code: string, accountId?: string) => Promise<T>;
  sync: (accountId?: string) => Promise<SyncResult>;
  syncPersisted: (accountId?: string) => Promise<SyncResult>;
  loadEnrolled: (accountId?: string) => Promise<RunState[]>;
  saveEdits: (runs: RunState[], accountId?: string) => Promise<void>;
  enroll: (run: RunState, accountId?: string) => Promise<RunState>;
  deleteSynced: (runId: string, accountId?: string) => Promise<unknown>;
}

async function openTabInContext(browserContextId: string): Promise<TabHandle> {
  const { targetId } = await cdp.send("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  });
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  await cdp.send("Page.enable", {}, sessionId);

  const evalExpr = async <T = unknown>(expression: string): Promise<T> => {
    const response = await cdp.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (response.exceptionDetails) {
      const desc =
        response.exceptionDetails.exception?.description ??
        response.exceptionDetails.text ??
        "Browser evaluation failed";
      throw new Error(desc);
    }
    return response.result.value as T;
  };

  // Navigate to a fresh loopback query nonce on the exact same origin so every
  // reload deterministically destroys the old JS realm and re-opens real IndexedDB.
  const load = async (): Promise<void> => {
    const nonce = nextBootNonce++;
    const targetUrl = `${server.url}?boot=${nonce}`;
    await cdp.send("Page.navigate", { url: targetUrl }, sessionId);
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      try {
        const ready = await evalExpr<boolean>(
          `document.readyState === "complete" && location.search === "?boot=${nonce}"`,
        );
        if (ready) return;
      } catch {
        // Execution context may be transiently destroyed while navigating.
      }
      await Bun.sleep(15);
    }
    throw new Error(`Page load timed out for ${targetUrl}`);
  };

  await load();

  const run = async <T = unknown>(code: string, accountId = OWNER): Promise<T> =>
    evalExpr<T>(`(async () => {
      const api = await import("/engine.js");
      const owner = ${JSON.stringify(accountId)};
      const runs = await api.loadEnrolled(owner);
      const sync = () => api.syncRuns(owner, runs, new AbortController().signal);
      ${code}
    })()`);

  return {
    browserContextId,
    targetId,
    sessionId,
    load,
    evalExpr,
    run,
    sync: (accountId = OWNER) => run<SyncResult>("return sync();", accountId),
    syncPersisted: (accountId = OWNER) =>
      run<SyncResult>("return api.syncRuns(owner, [], new AbortController().signal);", accountId),
    loadEnrolled: (accountId = OWNER) => run<RunState[]>("return api.loadEnrolled(owner);", accountId),
    saveEdits: (runs: RunState[], accountId = OWNER) =>
      run<void>(`await api.saveEdits(owner, ${JSON.stringify(runs)});`, accountId),
    enroll: (runState: RunState, accountId = OWNER) =>
      run<RunState>(`return api.enroll(owner, ${JSON.stringify(runState)});`, accountId),
    deleteSynced: (runId: string, accountId = OWNER) =>
      run(`return api.deleteSynced(owner, ${JSON.stringify(runId)});`, accountId),
  };
}

async function createProfile(): Promise<TabHandle> {
  const { browserContextId } = await cdp.send("Target.createBrowserContext");
  return openTabInContext(browserContextId);
}

async function waitForLockContention(tab: TabHandle, lockName: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await tab.evalExpr<{ held: string[]; pending: string[] }>(`(async () => {
      const q = await navigator.locks.query();
      return {
        held: (q.held ?? []).map((l) => l.name ?? ""),
        pending: (q.pending ?? []).map((l) => l.name ?? ""),
      };
    })()`);
    if (state.held.includes(lockName) && state.pending.includes(lockName)) {
      return;
    }
    await Bun.sleep(10);
  }
  throw new Error(`Timed out waiting for Web Lock contention on ${lockName}`);
}

const checksPassed: string[] = [];

try {
  const desktop = await createProfile();
  const phone = await createProfile();

  // 1. Real browser IndexedDB + Web Locks + loopback-only secure context
  for (const [label, tab] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const caps = await tab.evalExpr<{
      origin: string;
      secure: boolean;
      hasIdb: boolean;
      hasLocks: boolean;
    }>(`({
      origin: location.origin,
      secure: window.isSecureContext,
      hasIdb: typeof indexedDB?.open === "function",
      hasLocks: typeof navigator.locks?.request === "function",
    })`);
    assert.match(caps.origin, /^http:\/\/127\.0\.0\.1:\d+$/, `${label} must stay on loopback`);
    assert.equal(caps.secure, true, `${label} must be a secure context`);
    assert.equal(caps.hasIdb, true, `${label} must expose real IndexedDB`);
    assert.equal(caps.hasLocks, true, `${label} must expose real Web Locks`);
  }
  const unauthStatus = await desktop.evalExpr<number>(
    `(async () => (await fetch("/api/runs", { headers: { "X-LockeLab-Account": "intruder" } })).status)()`,
  );
  assert.equal(unauthStatus, 401, "Unknown account header must be rejected");
  checksPassed.push("browser-capabilities-and-loopback-auth");

  // 2. IndexedDB persistence across reload + two-profile offline 3-way merge
  await desktop.enroll(makeBaseRun(RUN_ID, "Test"));
  await desktop.sync();
  const phoneInitial = await phone.sync();
  assert.equal(phoneInitial.conflicts.length, 0);
  assert.equal(phoneInitial.runs[0].name, "Test");

  await phone.saveEdits([{ ...phoneInitial.runs[0], rules: ["dupes-clause"] }]);
  await phone.load();
  const desktopAfterInit = await desktop.loadEnrolled();
  await desktop.saveEdits([{ ...desktopAfterInit[0], name: "Renamed" }]);
  await desktop.sync();

  const merged = await phone.sync();
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.runs[0].name, "Renamed");
  assert.deepEqual(merged.runs[0].rules, ["dupes-clause"]);
  const desktopMerged = await desktop.sync();
  assert.deepEqual(desktopMerged.runs[0].rules, ["dupes-clause"]);
  assert.equal(desktopMerged.runs[0].name, "Renamed");
  checksPassed.push("idb-reload-persistence-and-two-profile-merge");

  // 3. Cross-account (same runId in same Chrome profile) & cross-profile IndexedDB isolation
  await phone.enroll(makeBaseRun(RUN_ID, "Other Account Run"), OTHER_OWNER);
  const otherSync = await phone.sync(OTHER_OWNER);
  assert.equal(otherSync.conflicts.length, 0);
  assert.equal(otherSync.runs[0].name, "Other Account Run");

  await phone.load();
  const phoneOwnerRuns = await phone.loadEnrolled(OWNER);
  const phoneOtherRuns = await phone.loadEnrolled(OTHER_OWNER);
  assert.equal(phoneOwnerRuns.length, 1);
  assert.equal(phoneOwnerRuns[0].name, "Renamed");
  assert.equal(phoneOtherRuns.length, 1);
  assert.equal(phoneOtherRuns[0].name, "Other Account Run");

  assert.deepEqual(await desktop.loadEnrolled(OTHER_OWNER), []);
  assert.equal((await desktop.sync(OWNER)).runs[0].name, "Renamed");

  await phone.deleteSynced(RUN_ID, OTHER_OWNER);
  assert.equal((await phone.sync(OTHER_OWNER)).runs.length, 0);
  assert.equal((await phone.sync(OWNER)).runs[0].name, "Renamed");
  checksPassed.push("cross-account-and-cross-profile-idb-isolation");

  // 4. Multi-tab same-profile IndexedDB sharing + real navigator.locks contention + stale guard
  const desktopTab2 = await openTabInContext(desktop.browserContextId);

  const tab1Base = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([
    {
      ...tab1Base,
      encounters: {
        ...tab1Base.encounters,
        "route-1": { ...tab1Base.encounters["route-1"], nickname: "Tab1Edit" },
      },
    },
  ]);
  const tab2Observed = await desktopTab2.loadEnrolled();
  assert.equal(tab2Observed[0].encounters["route-1"].nickname, "Tab1Edit");

  await desktopTab2.saveEdits([{ ...tab2Observed[0], rules: ["dupes-clause", "level-caps"] }]);
  await desktop.load();
  const tab1AfterReload = await desktop.loadEnrolled();
  assert.equal(tab1AfterReload[0].encounters["route-1"].nickname, "Tab1Edit");
  assert.deepEqual(tab1AfterReload[0].rules, ["dupes-clause", "level-caps"]);
  await desktop.sync();

  const tab1PreGate = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([
    { ...tab1PreGate, rules: ["dupes-clause", "level-caps", "set-mode"] },
  ]);

  requestTrace.length = 0;
  const putGate = createPutGate(OWNER, RUN_ID);
  activePutGate = putGate;

  const tab1SyncPromise = desktop.sync();
  await putGate.entered;

  const tab2SyncPromise = desktopTab2.syncPersisted();
  await waitForLockContention(desktopTab2, `lockelab:sync:net:v1:${OWNER}`);

  const getsWhileHeld = requestTrace.filter((entry) => entry === `GET /api/runs [${OWNER}]`);
  assert.equal(
    getsWhileHeld.length,
    1,
    `Expected only tab1's GET /api/runs while net lock is held, saw: ${JSON.stringify(requestTrace)}`,
  );

  // Concurrent local edit in tab2 uses the separate db lock and must survive tab1's completion.
  const tab2MidFlight = (await desktopTab2.loadEnrolled())[0];
  await desktopTab2.saveEdits([
    {
      ...tab2MidFlight,
      encounters: {
        ...tab2MidFlight.encounters,
        "route-2": makeEncounter("route-2", "pidgey", "Zephyr", "box", 4),
      },
    },
  ]);

  putGate.release();
  activePutGate = null;

  const [tab1Result, tab2Result] = await Promise.all([tab1SyncPromise, tab2SyncPromise]);
  assert.equal(tab1Result.conflicts.length, 0);
  assert.equal(tab2Result.conflicts.length, 0);

  const put1EndIdx = requestTrace.findIndex((e) => e.startsWith(`PUT-end /api/runs/${RUN_ID}`));
  const get2Idx = requestTrace.findIndex(
    (e, idx) => idx > 0 && e === `GET /api/runs [${OWNER}]`,
  );
  const put2EndIdx = requestTrace.findLastIndex((e) =>
    e.startsWith(`PUT-end /api/runs/${RUN_ID}`),
  );
  assert.ok(put1EndIdx > 0, `Missing tab1 PUT-end in trace: ${JSON.stringify(requestTrace)}`);
  assert.ok(
    get2Idx > put1EndIdx,
    `Tab2 GET /api/runs must occur strictly after tab1 PUT-end: ${JSON.stringify(requestTrace)}`,
  );
  assert.ok(
    put2EndIdx > get2Idx,
    `Tab2 must push its concurrent edit after tab1 releases lock: ${JSON.stringify(requestTrace)}`,
  );

  assert.equal(tab1Result.runs[0].encounters["route-2"]?.nickname, "Zephyr");
  assert.equal(tab2Result.runs[0].encounters["route-2"]?.nickname, "Zephyr");
  assert.deepEqual(tab2Result.runs[0].rules, ["dupes-clause", "level-caps", "set-mode"]);

  await desktop.load();
  const desktopFinal = await desktop.loadEnrolled();
  assert.equal(desktopFinal[0].encounters["route-2"]?.nickname, "Zephyr");
  assert.deepEqual(desktopFinal[0].rules, ["dupes-clause", "level-caps", "set-mode"]);

  const phoneFinal = await phone.sync();
  assert.equal(phoneFinal.conflicts.length, 0);
  assert.equal(phoneFinal.runs[0].encounters["route-1"].nickname, "Tab1Edit");
  assert.equal(phoneFinal.runs[0].encounters["route-2"]?.nickname, "Zephyr");
  assert.deepEqual(phoneFinal.runs[0].rules, ["dupes-clause", "level-caps", "set-mode"]);
  checksPassed.push("multi-tab-idb-web-locks-serialization-and-stale-guard");

  console.log(
    `All ${checksPassed.length} Chrome two-profile + multi-tab IndexedDB sync scenarios passed:\n- ${checksPassed.join("\n- ")}`,
  );
} finally {
  activePutGate?.release();
  cdp.close();
  chrome.proc.kill();
  await chrome.proc.exited;
  server.stop(true);
  rmSync(chrome.userDataDir, { recursive: true, force: true });
}
