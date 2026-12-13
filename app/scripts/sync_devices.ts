// Run with `bun scripts/sync_devices.ts`.
// Two disposable Chrome profiles (plus a second tab in the desktop profile)
// exercise the real IndexedDB + Web Locks sync engine against an in-process
// loopback revision stub — deterministic and strictly loopback-only.
import { rmSync } from "node:fs";
import { strict as assert } from "node:assert";
import { connectChrome } from "./e2e_verify";
import type {
  Conflict,
  ResolveConflictResult,
  SyncResult,
  SyncedRunRecord,
} from "../src/sync/engine";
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

// In-memory account-scoped server store keyed by accountId -> runId -> ServerRecord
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

    const match = path.match(/^\/api\/runs\/([^/]+?)(?:\/(restore|purge))?$/);
    if (!match) return Response.json({ error: "Not found" }, { status: 404 });

    const runId = decodeURIComponent(match[1]);
    const action = match[2] ?? null;
    const existing = acct.get(runId);

    if (request.method === "GET" && !action) {
      requestTrace.push(`GET /api/runs/${runId} [${accountId}]`);
      if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
      return Response.json({ revision: existing.revision, run: existing.run }, { headers: { "Cache-Control": "no-store" } });
    }

    const input = (await request.json()) as {
      revision?: number;
      run?: RunState;
      requestId?: string;
    };

    if (request.method === "PUT" && !action) {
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
      const next: ServerRecord = {
        run: structuredClone(input.run),
        revision: nextRev,
        deletedAt: null,
        acceptedHash: input.run.lastSave?.hash ?? null,
      };
      acct.set(runId, next);
      requestTrace.push(`PUT-end /api/runs/${runId} rev=${nextRev} [${accountId}]`);
      return Response.json({ revision: nextRev }, { headers: { "Cache-Control": "no-store" } });
    }

    if (request.method === "DELETE" && !action) {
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

    if (request.method === "POST" && action === "restore") {
      requestTrace.push(`RESTORE /api/runs/${runId} rev=${input.revision} [${accountId}]`);
      if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
      if (input.revision !== existing.revision) {
        return Response.json({ revision: existing.revision }, { status: 409 });
      }
      existing.deletedAt = null;
      existing.revision += 1;
      return Response.json(
        { revision: existing.revision },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (request.method === "POST" && action === "purge") {
      requestTrace.push(`PURGE /api/runs/${runId} rev=${input.revision} [${accountId}]`);
      if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
      if (input.revision !== existing.revision) {
        return Response.json({ revision: existing.revision }, { status: 409 });
      }
      acct.delete(runId);
      return Response.json(
        { revision: input.revision + 1 },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ error: "Bad request" }, { status: 400 });
  },
});

const chrome = await connectChrome().catch(error => { server.stop(true); throw error; });
const { cdp } = chrome;
let nextBootNonce = 1;

interface TabHandle {
  browserContextId: string;
  targetId: string;
  sessionId: string;
  load: () => Promise<void>;
  evalExpr: <T = unknown>(expression: string) => Promise<T>;
  run: <T = unknown>(code: string, accountId?: string) => Promise<T>;
  sync: (accountId?: string, overrideRuns?: RunState[]) => Promise<SyncResult>;
  syncPersisted: (accountId?: string) => Promise<SyncResult>;
  loadEnrolled: (accountId?: string) => Promise<RunState[]>;
  saveEdits: (runs: RunState[], accountId?: string) => Promise<void>;
  enroll: (run: RunState, accountId?: string) => Promise<RunState>;
  unenroll: (runId: string, accountId?: string) => Promise<void>;
  deleteSynced: (runId: string, accountId?: string) => Promise<unknown>;
  restoreSynced: (runId: string, accountId?: string) => Promise<unknown>;
  resolveConflict: (
    conflict: Conflict,
    choice: "local" | "remote" | "copy",
    accountId?: string,
  ) => Promise<ResolveConflictResult>;
  readRawIdbRecord: (runId: string, accountId?: string) => Promise<SyncedRunRecord | null>;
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

  const sync = async (accountId = OWNER, overrideRuns?: RunState[]): Promise<SyncResult> => {
    if (overrideRuns !== undefined) {
      return run<SyncResult>(
        `return api.syncRuns(owner, ${JSON.stringify(overrideRuns)}, new AbortController().signal);`,
        accountId,
      );
    }
    return run<SyncResult>("return sync();", accountId);
  };

  const syncPersisted = async (accountId = OWNER): Promise<SyncResult> =>
    run<SyncResult>(
      "return api.syncRuns(owner, [], new AbortController().signal);",
      accountId,
    );

  const loadEnrolled = (accountId = OWNER) =>
    run<RunState[]>("return api.loadEnrolled(owner);", accountId);

  const saveEdits = (runs: RunState[], accountId = OWNER) =>
    run<void>(`await api.saveEdits(owner, ${JSON.stringify(runs)});`, accountId);

  const enroll = (runState: RunState, accountId = OWNER) =>
    run<RunState>(`return api.enroll(owner, ${JSON.stringify(runState)});`, accountId);

  const unenroll = (runId: string, accountId = OWNER) =>
    run<void>(`await api.unenroll(owner, ${JSON.stringify(runId)});`, accountId);

  const deleteSynced = (runId: string, accountId = OWNER) =>
    run(`return api.deleteSynced(owner, ${JSON.stringify(runId)});`, accountId);

  const restoreSynced = (runId: string, accountId = OWNER) =>
    run(`return api.restoreSynced(owner, ${JSON.stringify(runId)});`, accountId);

  const resolveConflict = (
    conflict: Conflict,
    choice: "local" | "remote" | "copy",
    accountId = OWNER,
  ) =>
    run<ResolveConflictResult>(
      `return api.resolveConflict(owner, ${JSON.stringify(conflict)}, ${JSON.stringify(choice)}, new AbortController().signal);`,
      accountId,
    );

  const readRawIdbRecord = (runId: string, accountId = OWNER) =>
    evalExpr<SyncedRunRecord | null>(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("lockelab-sync-v1", 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains("runRecords")) {
            const store = d.createObjectStore("runRecords", { keyPath: ["accountId", "runId"] });
            store.createIndex("byAccount", "accountId", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction("runRecords", "readonly");
        const rec = await new Promise((resolve, reject) => {
          const req = tx.objectStore("runRecords").get([${JSON.stringify(accountId)}, ${JSON.stringify(runId)}]);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => reject(req.error);
        });
        return rec;
      } finally {
        db.close();
      }
    })()`);

  return {
    browserContextId,
    targetId,
    sessionId,
    load,
    evalExpr,
    run,
    sync,
    syncPersisted,
    loadEnrolled,
    saveEdits,
    enroll,
    unenroll,
    deleteSynced,
    restoreSynced,
    resolveConflict,
    readRawIdbRecord,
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

  // -------------------------------------------------------------------------
  // 1. Verify real browser IndexedDB + Web Locks + loopback-only secure context
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // 2. Baseline two-profile enrollment, offline non-conflicting merge, delete & restore
  // -------------------------------------------------------------------------
  await desktop.enroll(makeBaseRun(RUN_ID, "Test"));
  await desktop.sync();
  const phoneInitial = await phone.sync();
  assert.equal(phoneInitial.conflicts.length, 0);
  assert.equal(phoneInitial.runs.length, 1);
  assert.equal(phoneInitial.runs[0].name, "Test");
  assert.equal(phoneInitial.runs[0].encounters["route-1"].nickname, "Sparky");

  // Non-conflicting concurrent edits across offline reload -> automatic 3-way merge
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

  // Soft delete and recovery across profiles
  await desktop.deleteSynced(RUN_ID);
  const phoneDeleted = await phone.sync();
  assert.equal(phoneDeleted.runs.length, 0);
  assert.equal(phoneDeleted.deleted.length, 1);
  assert.equal(phoneDeleted.deleted[0].id, RUN_ID);
  assert.ok(phoneDeleted.deleted[0].deletedAt !== null);

  await phone.restoreSynced(RUN_ID);
  const desktopRestored = await desktop.sync();
  assert.equal(desktopRestored.runs.length, 1);
  assert.equal(desktopRestored.runs[0].name, "Renamed");
  assert.equal(desktopRestored.runs[0].encounters["route-1"].nickname, "Sparky");
  checksPassed.push("enrollment-offline-merge-delete-restore");

  // -------------------------------------------------------------------------
  // 3a. Offline divergent same-field conflict + reload persistence + explicit "local" resolution
  // -------------------------------------------------------------------------
  const phoneBeforeConflict1 = (await phone.loadEnrolled())[0];
  await phone.saveEdits([
    {
      ...phoneBeforeConflict1,
      name: "Phone Run",
      encounters: {
        ...phoneBeforeConflict1.encounters,
        "route-1": { ...phoneBeforeConflict1.encounters["route-1"], nickname: "Bolt" },
      },
    },
  ]);
  await phone.load(); // Offline reload before remote change

  const desktopBeforeConflict1 = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([
    {
      ...desktopBeforeConflict1,
      name: "Desktop Run",
      encounters: {
        ...desktopBeforeConflict1.encounters,
        "route-1": { ...desktopBeforeConflict1.encounters["route-1"], nickname: "Volt" },
      },
    },
  ]);
  await desktop.sync();

  const conflictSync1 = await phone.sync();
  assert.equal(conflictSync1.conflicts.length, 1, "Same-field divergence must surface 1 conflict");
  const conflict1 = conflictSync1.conflicts[0];
  assert.equal(conflict1.reason, "concurrent-edit");
  assert.equal(conflict1.runId, RUN_ID);
  const nameField = conflict1.fields.find((f) => f.path === "name");
  const nickField = conflict1.fields.find((f) => f.path === "encounters.route-1.nickname");
  assert.ok(nameField, "Conflict must include 'name' field");
  assert.equal(nameField.base, "Renamed");
  assert.equal(nameField.local, "Phone Run");
  assert.equal(nameField.remote, "Desktop Run");
  assert.ok(nickField, "Conflict must include 'encounters.route-1.nickname' field");
  assert.equal(nickField.base, "Sparky");
  assert.equal(nickField.local, "Bolt");
  assert.equal(nickField.remote, "Volt");

  // Reloading before explicit resolution must keep offline edits intact in IndexedDB
  await phone.load();
  const phoneStillDirty = await phone.loadEnrolled();
  assert.equal(phoneStillDirty[0].name, "Phone Run");
  assert.equal(phoneStillDirty[0].encounters["route-1"].nickname, "Bolt");
  const conflictSync1Retry = await phone.sync();
  assert.equal(conflictSync1Retry.conflicts.length, 1, "Unresolved conflict must persist across reload");

  // Explicit resolution: choose "local"
  const resolvedLocal = await phone.resolveConflict(conflictSync1Retry.conflicts[0], "local");
  assert.equal(resolvedLocal.status, "resolved");
  assert.ok(resolvedLocal.run);
  assert.equal(resolvedLocal.run.name, "Phone Run");
  assert.equal(resolvedLocal.run.encounters["route-1"].nickname, "Bolt");

  await phone.load();
  const phoneAfterLocal = await phone.sync();
  assert.equal(phoneAfterLocal.conflicts.length, 0);
  assert.equal(phoneAfterLocal.runs[0].name, "Phone Run");
  assert.equal(phoneAfterLocal.runs[0].encounters["route-1"].nickname, "Bolt");

  const desktopAfterLocal = await desktop.sync();
  assert.equal(desktopAfterLocal.conflicts.length, 0);
  assert.equal(desktopAfterLocal.runs[0].name, "Phone Run");
  assert.equal(desktopAfterLocal.runs[0].encounters["route-1"].nickname, "Bolt");
  checksPassed.push("offline-same-field-conflict-reload-and-resolve-local");

  // -------------------------------------------------------------------------
  // 3b. Offline same-field conflict + server-advanced race during review + explicit "remote" resolution
  // -------------------------------------------------------------------------
  const phoneBeforeConflict2 = (await phone.loadEnrolled())[0];
  await phone.saveEdits([{ ...phoneBeforeConflict2, name: "Phone Draft" }]);
  await phone.load();

  const desktopBeforeConflict2 = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([{ ...desktopBeforeConflict2, name: "Desktop Final v1" }]);
  await desktop.sync();

  const conflictSync2 = await phone.sync();
  assert.equal(conflictSync2.conflicts.length, 1);
  const staleConflict = conflictSync2.conflicts[0];
  assert.equal(staleConflict.remote?.name, "Desktop Final v1");

  // Desktop advances the server revision while phone is reviewing the conflict
  const desktopV1 = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([{ ...desktopV1, name: "Desktop Final v2" }]);
  await desktop.sync();

  // Resolving stale conflict with "remote" must re-compare and return refreshed conflict
  const staleAttempt = await phone.resolveConflict(staleConflict, "remote");
  assert.equal(
    staleAttempt.status,
    "conflict",
    "resolveConflict('remote') must re-prompt if server advanced during review",
  );
  assert.equal(staleAttempt.conflict.remote?.name, "Desktop Final v2");
  assert.equal(staleAttempt.conflict.remoteRevision, (staleConflict.remoteRevision ?? 0) + 1);

  // Explicitly accept the refreshed remote snapshot
  const resolvedRemote = await phone.resolveConflict(staleAttempt.conflict, "remote");
  assert.equal(resolvedRemote.status, "resolved");
  assert.equal(resolvedRemote.run?.name, "Desktop Final v2");

  await phone.load();
  const phoneAfterRemote = await phone.sync();
  assert.equal(phoneAfterRemote.conflicts.length, 0);
  assert.equal(phoneAfterRemote.runs[0].name, "Desktop Final v2");
  checksPassed.push("offline-same-field-conflict-stale-recheck-and-resolve-remote");

  // -------------------------------------------------------------------------
  // 3c. Offline same-field conflict + explicit "copy" resolution
  // -------------------------------------------------------------------------
  const phoneBeforeConflict3 = (await phone.loadEnrolled())[0];
  await phone.saveEdits([{ ...phoneBeforeConflict3, name: "Phone Branch" }]);
  await phone.load();

  const desktopBeforeConflict3 = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([{ ...desktopBeforeConflict3, name: "Desktop Main" }]);
  await desktop.sync();

  const conflictSync3 = await phone.sync();
  assert.equal(conflictSync3.conflicts.length, 1);

  const resolvedCopy = await phone.resolveConflict(conflictSync3.conflicts[0], "copy");
  assert.equal(resolvedCopy.status, "resolved");
  assert.equal(resolvedCopy.run?.name, "Desktop Main");
  assert.ok(resolvedCopy.copyRun, "choice='copy' must produce a local copyRun");
  assert.notEqual(resolvedCopy.copyRun.id, RUN_ID);
  assert.equal(resolvedCopy.copyRun.name, "Phone Branch (Copy)");
  assert.equal(resolvedCopy.copyRun.encounters["route-1"].nickname, "Bolt");

  // Copy run must NOT be auto-enrolled or auto-uploaded even when passed to syncRuns
  await phone.load();
  const phoneEnrolledAfterCopy = await phone.loadEnrolled();
  assert.deepEqual(
    phoneEnrolledAfterCopy.map((r) => ({ id: r.id, name: r.name })),
    [{ id: RUN_ID, name: "Desktop Main" }],
  );
  const phoneSyncWithCopy = await phone.sync(OWNER, [
    phoneEnrolledAfterCopy[0],
    resolvedCopy.copyRun,
  ]);
  assert.equal(phoneSyncWithCopy.conflicts.length, 0);
  assert.equal(phoneSyncWithCopy.runs.length, 1);
  assert.equal(
    getAccountStore(OWNER).has(resolvedCopy.copyRun.id),
    false,
    "Copy run must not be auto-uploaded to server",
  );
  checksPassed.push("offline-same-field-conflict-resolve-copy-no-auto-enroll");

  // -------------------------------------------------------------------------
  // 4. Unenroll / reload (synced + pending-create) and re-enroll
  // -------------------------------------------------------------------------
  const phoneSnapshotBeforeUnenroll = (await phone.loadEnrolled())[0];
  await phone.unenroll(RUN_ID);
  assert.deepEqual(await phone.loadEnrolled(), []);

  // Reloading phone must preserve the unenrolled tombstone in real IndexedDB
  await phone.load();
  assert.deepEqual(await phone.loadEnrolled(), []);
  const unenrolledIdb = await phone.readRawIdbRecord(RUN_ID);
  assert.ok(unenrolledIdb, "Synced run unenroll should keep IndexedDB tombstone");
  assert.equal(unenrolledIdb.state, "unenrolled");
  assert.ok(unenrolledIdb.serverRevision > 0);

  // Desktop continues syncing the cloud run unaffected by phone's unenroll
  const desktopPreUnenrollEdit = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([{ ...desktopPreUnenrollEdit, name: "Post-Unenroll Desktop" }]);
  await desktop.sync();

  // Phone syncing with local edits for the unenrolled ID and an unrelated local run
  // must neither re-pull the unenrolled run nor upload either local run.
  const unrelatedLocal = makeBaseRun("run-never-enrolled", "Local Only");
  const phoneSyncWhileUnenrolled = await phone.sync(OWNER, [
    { ...phoneSnapshotBeforeUnenroll, name: "Local Unenrolled Edit" },
    unrelatedLocal,
  ]);
  assert.deepEqual(phoneSyncWhileUnenrolled.runs, []);
  assert.deepEqual(phoneSyncWhileUnenrolled.conflicts, []);
  assert.equal(getAccountStore(OWNER).get(RUN_ID)?.run.name, "Post-Unenroll Desktop");
  assert.equal(getAccountStore(OWNER).has("run-never-enrolled"), false);

  await phone.load();
  assert.deepEqual(await phone.loadEnrolled(), []);

  // Unenrolling a never-synced (pending-create, rev 0) run deletes its IDB record cleanly
  await phone.enroll(makeBaseRun("run-pending-unenroll", "Pending Only"));
  assert.equal((await phone.loadEnrolled()).length, 1);
  await phone.unenroll("run-pending-unenroll");
  await phone.load();
  assert.deepEqual(await phone.loadEnrolled(), []);
  assert.equal(await phone.readRawIdbRecord("run-pending-unenroll"), null);
  await phone.sync();
  assert.equal(getAccountStore(OWNER).has("run-pending-unenroll"), false);

  // Re-enrolling after unenroll keeps prior baseSnapshot/serverRevision and detects divergence
  await phone.enroll({ ...phoneSnapshotBeforeUnenroll, name: "Phone Re-enrolled" });
  await phone.load();
  const reEnrollSync = await phone.sync();
  assert.equal(
    reEnrollSync.conflicts.length,
    1,
    "Re-enrolling diverged snapshot must compare against prior base instead of blind create",
  );
  assert.equal(reEnrollSync.conflicts[0].reason, "concurrent-edit");
  assert.equal(reEnrollSync.conflicts[0].remote?.name, "Post-Unenroll Desktop");
  const reEnrollResolved = await phone.resolveConflict(reEnrollSync.conflicts[0], "remote");
  assert.equal(reEnrollResolved.status, "resolved");
  assert.equal(reEnrollResolved.run?.name, "Post-Unenroll Desktop");
  checksPassed.push("unenroll-reload-isolation-and-reenroll");

  // -------------------------------------------------------------------------
  // 5. Cross-account (same runId in same Chrome profile) & cross-profile IndexedDB isolation
  // -------------------------------------------------------------------------
  await phone.enroll(makeBaseRun(RUN_ID, "Other Account Run"), OTHER_OWNER);
  const otherSync = await phone.sync(OTHER_OWNER);
  assert.equal(otherSync.conflicts.length, 0);
  assert.equal(otherSync.runs[0].name, "Other Account Run");

  await phone.load();
  const phoneOwnerRuns = await phone.loadEnrolled(OWNER);
  const phoneOtherRuns = await phone.loadEnrolled(OTHER_OWNER);
  assert.equal(phoneOwnerRuns.length, 1);
  assert.equal(phoneOwnerRuns[0].name, "Post-Unenroll Desktop");
  assert.equal(phoneOtherRuns.length, 1);
  assert.equal(phoneOtherRuns[0].name, "Other Account Run");

  // Separate Chrome profile (desktop) must not see phone's IndexedDB records for OTHER_OWNER
  assert.deepEqual(await desktop.loadEnrolled(OTHER_OWNER), []);
  // Desktop syncing OWNER must remain completely unaffected by OTHER_OWNER sharing the same runId
  const desktopOwnerStillClean = await desktop.sync(OWNER);
  assert.equal(desktopOwnerStillClean.runs.length, 1);
  assert.equal(desktopOwnerStillClean.runs[0].name, "Post-Unenroll Desktop");

  // Deleting same runId under OTHER_OWNER must not touch OWNER
  await phone.deleteSynced(RUN_ID, OTHER_OWNER);
  assert.equal((await phone.sync(OTHER_OWNER)).runs.length, 0);
  assert.equal((await phone.sync(OWNER)).runs[0].name, "Post-Unenroll Desktop");
  assert.equal((await desktop.sync(OWNER)).runs[0].name, "Post-Unenroll Desktop");
  checksPassed.push("cross-account-and-cross-profile-idb-isolation");

  // -------------------------------------------------------------------------
  // 6. Multi-tab same-profile real IndexedDB sharing + Web Locks serialization + stale guard
  // -------------------------------------------------------------------------
  const desktopTab2 = await openTabInContext(desktop.browserContextId);

  // 6a. Shared IndexedDB visibility across tabs & reloads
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

  // 6b. Deterministic Web Locks mutual exclusion + concurrent saveEdits stale guard across tabs
  const tab1PreGate = (await desktop.loadEnrolled())[0];
  await desktop.saveEdits([
    { ...tab1PreGate, rules: ["dupes-clause", "level-caps", "set-mode"] },
  ]);

  requestTrace.length = 0;
  const putGate = createPutGate(OWNER, RUN_ID);
  activePutGate = putGate;

  // Start tab1 sync; wait deterministically until tab1 is paused mid-PUT holding the net Web Lock.
  const tab1SyncPromise = desktop.sync();
  await putGate.entered;

  // Start tab2 sync (persisted mode) while tab1 holds lockelab:sync:net:v1:<owner>.
  const tab2SyncPromise = desktopTab2.syncPersisted();
  await waitForLockContention(desktopTab2, `lockelab:sync:net:v1:${OWNER}`);

  // Confirm tab2 has NOT issued a network list request while blocked on the Web Lock.
  const getsWhileHeld = requestTrace.filter((entry) => entry === `GET /api/runs [${OWNER}]`);
  assert.equal(
    getsWhileHeld.length,
    1,
    `Expected only tab1's GET /api/runs while net lock is held, saw: ${JSON.stringify(requestTrace)}`,
  );

  // Concurrent local edit in tab2 must NOT be blocked by tab1's net lock (uses separate db lock),
  // and must increment localEditSeq so tab1's completion does not clobber it.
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

  // Release tab1's in-flight PUT and await both tabs' serialized syncs.
  putGate.release();
  activePutGate = null;

  const [tab1Result, tab2Result] = await Promise.all([tab1SyncPromise, tab2SyncPromise]);
  assert.equal(tab1Result.conflicts.length, 0);
  assert.equal(tab2Result.conflicts.length, 0);

  // Verify strict non-overlapping request order on the server:
  // tab1 GET -> tab1 PUT-start -> tab1 PUT-end -> tab2 GET -> tab2 PUT-start -> tab2 PUT-end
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

  // Verify tab1's stale guard preserved tab2's edit and both tabs + phone converge cleanly.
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
