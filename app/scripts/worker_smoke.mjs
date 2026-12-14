// Local workerd integration, disposable D1 bindings and synthetic sessions.
// Run from app with node scripts/worker_smoke.mjs [built-assets-directory].
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { migrateLocal } from "./migrate_local.mjs";
import { createHmac, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import assert from "node:assert/strict";

const DAY_MS = 24 * 60 * 60 * 1000;
const ACCOUNT_QUOTA_BYTES = 2 * 1024 * 1024;
const QUOTA_CHUNK_BYTES = 512 * 1024;

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function deterministicBytes(seed, length) {
  const out = Buffer.allocUnsafe(length);
  let state = (seed >>> 0) || 1;
  for (let i = 0; i < length; i += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    const remaining = Math.min(4, length - i);
    for (let j = 0; j < remaining; j += 1) {
      out[i + j] = (state >>> (j * 8)) & 0xff;
    }
  }
  return out;
}

const { outputFiles } = await build({
  entryPoints: ["worker/index.ts"],
  bundle: true,
  format: "esm",
  write: false,
});

const secret = sha256Hex("lockelab-worker-smoke-secret");
const tokenFor = (label) => createHash("sha256").update(`lockelab-worker-smoke-token:${label}`).digest("base64url");
const hashToken = (token) => createHmac("sha256", secret).update(token).digest("hex");

const alice = { id: "alice", token: tokenFor("alice") };
const bob = { id: "bob", token: tokenFor("bob") };
const expiredAlice = { id: "alice", token: tokenFor("alice-expired") };

const persistDir = mkdtempSync(join(tmpdir(), "lockelab-worker-smoke-"));

function makeOptions(overrides = {}) {
  return convertV4MiniflareOptions({
    host: "127.0.0.1",
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: "2026-11-30",
    resourcePersistencePath: persistDir,
    d1Databases: ["DB", "BACKUPS"],
    bindings: {
      CLOUD_ENABLED: "true",
      WRITES_ENABLED: "true",
      BACKUPS_ENABLED: "true",
      GOOGLE_CLIENT_ID: "local",
      GOOGLE_CLIENT_SECRET: "local",
      SESSION_SECRET: secret,
      ...overrides,
    },
  });
}

let mf;
let origin;
let db;
let files;

async function startWorker(overrides = {}) {
  if (mf) {
    await mf.dispose();
    mf = undefined;
  }
  mf = new Miniflare(makeOptions(overrides));
  origin = (await mf.ready).origin;
  db = await mf.getD1Database("DB");
  files = await mf.getD1Database("BACKUPS");
}

async function setSwitches(overrides = {}) {
  await startWorker(overrides);
}

async function sendAs(account, path, { method = "GET", body, headers = {}, expected = 200, pin = account.id } = {}) {
  const reqHeaders = {
    Origin: origin,
    Cookie: `lockelab_session=${account.token}`,
    ...(pin !== null ? { "X-LockeLab-Account": pin } : {}),
    ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
    ...headers,
  };
  const response = await fetch(origin + path, { method, body, headers: reqHeaders });
  assert.equal(response.headers.get("cache-control"), "no-store", `Expected no-store on ${method} ${path}`);
  if (response.status !== expected) {
    throw new Error(`${method} ${path} expected ${expected}, got ${response.status}: ${await response.text()}`);
  }
  return response;
}

async function expectErrorCode(account, path, opts, expectedCode) {
  const response = await sendAs(account, path, opts);
  const json = await response.json();
  assert.equal(json.code ?? json.error, expectedCode, `Unexpected error code on ${opts.method ?? "GET"} ${path}`);
  return json;
}

function makeRun(id, name, hash) {
  return {
    id,
    gameId: "platinum",
    name,
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: {},
    beatenTrainers: {},
    ...(hash ? { lastSave: { hash } } : {}),
  };
}

function makeBackupHeaders(revision, bytes, digest, encoding = "gzip", fileName = "test.dsv") {
  return {
    "Content-Type": "application/octet-stream",
    "X-Backup-Revision": String(revision),
    "X-Backup-Format": "gen4-dsv",
    "X-Backup-Filename": fileName,
    "X-Backup-Encoding": encoding,
    "X-Backup-Original-Bytes": String(bytes.length),
    "X-Backup-Sha256": digest,
  };
}

// Release checks pass the fresh build. Exercise the generated test routing and
// real ASSETS binding, with no remote D1 resources or preview credentials.
async function checkTestHeaders(directory) {
  if (process.versions.bun) throw new Error("Use Node for local Miniflare asset routing.");
  copyFileSync("wrangler.jsonc", join(persistDir, "wrangler.jsonc"));
  execFileSync(process.execPath, [resolve("scripts/deploy_config.mjs"), "test"], { cwd: persistDir });
  const config = JSON.parse(readFileSync(join(persistDir, "wrangler.test.generated.json"), "utf8"));
  const { binding, run_worker_first, not_found_handling } = config.assets;
  assert.equal(run_worker_first, true);
  const preview = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1", modules: true, script: outputFiles[0].text,
    compatibilityDate: config.compatibility_date, bindings: config.previews.vars,
    assets: {
      directory: resolve(directory), binding, run_worker_first,
      routerConfig: { has_user_worker: true }, assetConfig: { not_found_handling },
    },
  }));
  try {
    // A rejected alias proves that the request actually went through our Worker.
    const alias = await preview.dispatchFetch("https://alias.invalid/");
    assert.equal(alias.status, 403, await alias.text());
    const res = await preview.dispatchFetch(config.previews.vars.APP_ORIGIN + "/");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /text\/html/);
    assert.match(res.headers.get("Content-Security-Policy"), /script-src 'self'/);
    await res.body?.cancel();
    console.log("Test preview served HTML through the Worker with the static CSP.");
  } finally {
    await preview.dispose();
  }
}

try {
  if (process.argv[2]) await checkTestHeaders(process.argv[2]);
  await startWorker();
  await migrateLocal(db, files);

  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO accounts(id) VALUES ('alice')"),
    db.prepare("INSERT INTO accounts(id) VALUES ('bob')"),
    db.prepare("INSERT INTO auth_sessions VALUES (?, 'alice', ?, ?, ?, ?, NULL)").bind(
      hashToken(alice.token), now, now, now, now + 600_000,
    ),
    db.prepare("INSERT INTO auth_sessions VALUES (?, 'bob', ?, ?, ?, ?, NULL)").bind(
      hashToken(bob.token), now, now, now, now + 600_000,
    ),
    db.prepare("INSERT INTO auth_sessions VALUES (?, 'alice', ?, ?, ?, ?, NULL)").bind(
      hashToken(expiredAlice.token), now - 120_000, now - 120_000, now - 120_000, now - 60_000,
    ),
  ]);

  // 1. Core run sync, idempotency, session pinning, gzip backup, soft-delete, and recovery.
  const runPath = "/api/runs/run-test";
  const aliceBytes = Buffer.concat([deterministicBytes(1, 262_144), Buffer.alloc(262_144), Buffer.alloc(122)]);
  const aliceDigest = sha256Hex(aliceBytes);
  const aliceRun = makeRun("run-test", "Test", aliceDigest);
  for (let i = 0; i < 60; i++) {
    const locationId = "route-" + i;
    aliceRun.encounters[locationId] = {
      locationId, encounterId: sha256Hex(locationId).slice(0, 32), outcome: "caught",
      pokemonSlug: "species-" + i, nickname: "Pokémon " + i, level: i + 3, status: "boxed",
      deathNote: "", caughtAt: new Date(1700000000000 + i * 789342).toISOString(),
    };
  }
  const createBody = JSON.stringify({ run: aliceRun, revision: 0, requestId: "create" });

  assert.deepEqual(await (await sendAs(alice, runPath, { method: "PUT", body: createBody })).json(), { revision: 1 });
  assert.deepEqual(await (await sendAs(alice, runPath, { method: "PUT", body: createBody })).json(), { revision: 1 });
  const storage = await db.prepare(
    "SELECT typeof(run_json) AS format, length(run_json) AS stored, bytes FROM runs JOIN tracker_usage USING (owner_id) WHERE owner_id='alice'"
  ).first();
  assert.equal(storage.format, "blob");
  assert.equal(storage.bytes, Buffer.byteLength(JSON.stringify(aliceRun)));
  assert.ok(storage.stored < storage.bytes);
  assert.equal(await db.prepare("SELECT total_bytes FROM tracker_global_usage").first("total_bytes"), storage.stored + 4096);
  assert.deepEqual(await (await sendAs(alice, runPath)).json(), { run: aliceRun, revision: 1 });
  console.log("60-encounter tracker storage", storage);
  await expectErrorCode(
    alice,
    runPath,
    { method: "PUT", body: JSON.stringify({ run: { ...aliceRun, name: "changed" }, revision: 0, requestId: "create" }), expected: 409 },
    "REQUEST_ID_CONFLICT",
  );

  // A reused request ID fails on the second statement of the batch. The first
  // statement and its quota trigger must roll back together in real workerd.
  await expectErrorCode(alice, runPath, {
    method: "PUT", expected: 409,
    body: JSON.stringify({ run: { ...aliceRun, name: "Must roll back" }, revision: 1, requestId: "create" }),
  }, "REQUEST_ID_CONFLICT");
  assert.deepEqual(await (await sendAs(alice, runPath)).json(), { run: aliceRun, revision: 1 });
  assert.equal(await db.prepare("SELECT bytes FROM tracker_usage WHERE owner_id='alice'").first("bytes"), storage.bytes);

  // Bidirectional account pinning mismatch checks.
  await expectErrorCode(alice, runPath, { pin: "bob", expected: 401 }, "ACCOUNT_MISMATCH");
  await expectErrorCode(bob, runPath, { pin: "alice", expected: 401 }, "ACCOUNT_MISMATCH");

  const aliceGzip = gzipSync(aliceBytes);
  const aliceUpload = await (
    await sendAs(alice, `${runPath}/backup`, {
      method: "PUT",
      body: aliceGzip,
      headers: makeBackupHeaders(1, aliceBytes, aliceDigest, "gzip", "test.dsv"),
    })
  ).json();
  const aliceStoredBytes = aliceUpload.backup.storedBytes;
  assert.equal(aliceStoredBytes, aliceGzip.length);
  assert.deepEqual(await (await sendAs(alice, "/api/usage")).json(), { bytes: aliceStoredBytes });

  // Soft-delete Alice's run and verify recovery-path isolation for Bob before Alice restores.
  assert.deepEqual(
    await (await sendAs(alice, runPath, { method: "DELETE", body: JSON.stringify({ revision: 1, requestId: "delete" }) })).json(),
    { revision: 2 },
  );
  await sendAs(alice, `${runPath}/backup`, { expected: 404 });

  assert.deepEqual(await (await sendAs(bob, "/api/runs")).json(), { runs: [] });
  await expectErrorCode(bob, runPath, { expected: 404 }, "RUN_NOT_FOUND");
  await expectErrorCode(
    bob,
    `${runPath}/restore`,
    { method: "POST", body: JSON.stringify({ revision: 2, requestId: "bob-restore-alice" }), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await expectErrorCode(
    bob,
    `${runPath}/purge`,
    { method: "POST", body: JSON.stringify({ revision: 2, requestId: "bob-purge-alice" }), expected: 404 },
    "RUN_NOT_FOUND",
  );

  assert.deepEqual(
    await (await sendAs(alice, `${runPath}/restore`, { method: "POST", body: JSON.stringify({ revision: 2, requestId: "restore" }) })).json(),
    { revision: 3 },
  );
  // Retries after recovery return the original revisions without repeating either mutation.
  assert.deepEqual(
    await (await sendAs(alice, runPath, { method: "DELETE", body: JSON.stringify({ revision: 1, requestId: "delete" }) })).json(),
    { revision: 2 },
  );
  assert.deepEqual(
    await (await sendAs(alice, runPath + "/restore", { method: "POST", body: JSON.stringify({ revision: 2, requestId: "restore" }) })).json(),
    { revision: 3 },
  );
  assert.deepEqual(await (await sendAs(alice, runPath)).json(), { run: aliceRun, revision: 3 });
  const restoredDownload = await sendAs(alice, `${runPath}/backup`);
  assert.deepEqual(gunzipSync(Buffer.from(await restoredDownload.arrayBuffer())), aliceBytes);

  // 2. Second account isolation on active run, backup, usage, and colliding run IDs.
  assert.deepEqual(await (await sendAs(bob, "/api/runs")).json(), { runs: [] });
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: 0 });
  await expectErrorCode(bob, runPath, { expected: 404 }, "RUN_NOT_FOUND");
  await expectErrorCode(
    bob,
    runPath,
    { method: "PUT", body: JSON.stringify({ run: makeRun("run-test", "Hijack", aliceDigest), revision: 3, requestId: "bob-put-alice" }), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await expectErrorCode(
    bob,
    runPath,
    { method: "DELETE", body: JSON.stringify({ revision: 3, requestId: "bob-del-alice" }), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await expectErrorCode(
    bob,
    `${runPath}/purge`,
    { method: "POST", body: JSON.stringify({ revision: 3, requestId: "bob-purge-active-alice" }), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await sendAs(bob, `${runPath}/backup`, { method: "HEAD", expected: 404 });
  await expectErrorCode(bob, `${runPath}/backup`, { expected: 404 }, "RUN_NOT_FOUND");
  await expectErrorCode(
    bob,
    `${runPath}/backup`,
    { method: "PUT", body: aliceGzip, headers: makeBackupHeaders(1, aliceBytes, aliceDigest, "gzip", "hijack.dsv"), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await expectErrorCode(bob, `${runPath}/backup?revision=1`, { method: "DELETE", expected: 404 }, "RUN_NOT_FOUND");

  // Bob creates his own run with the same runId ("run-test") and distinct backup, then purges it.
  const bobBytes = deterministicBytes(2, 4096);
  const bobDigest = sha256Hex(bobBytes);
  const bobRun = makeRun("run-test", "Bob Run", bobDigest);
  assert.deepEqual(
    await (await sendAs(bob, runPath, { method: "PUT", body: JSON.stringify({ run: bobRun, revision: 0, requestId: "bob-create" }) })).json(),
    { revision: 1 },
  );
  await sendAs(bob, `${runPath}/backup`, {
    method: "PUT",
    body: bobBytes,
    headers: makeBackupHeaders(1, bobBytes, bobDigest, "identity", "bob.dsv"),
  });
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: bobBytes.length });
  assert.equal((await (await sendAs(bob, runPath)).json()).run.name, "Bob Run");
  assert.deepEqual(Buffer.from(await (await sendAs(bob, `${runPath}/backup`)).arrayBuffer()), bobBytes);

  // Alice's same-ID run, backup, and usage remain isolated and untouched.
  assert.equal((await (await sendAs(alice, runPath)).json()).run.name, "Test");
  assert.deepEqual(await (await sendAs(alice, "/api/usage")).json(), { bytes: aliceStoredBytes });
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  // Bob purges his run-test; Alice's run-test and backup survive intact.
  assert.deepEqual(
    await (await sendAs(bob, `${runPath}/purge`, { method: "POST", body: JSON.stringify({ revision: 1, requestId: "bob-purge-own" }) })).json(),
    { revision: 2 },
  );
  assert.deepEqual(await (await sendAs(bob, "/api/runs")).json(), { runs: [] });
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: 0 });
  assert.equal((await (await sendAs(alice, runPath)).json()).revision, 3);
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  // 3. Expired session rejection across auth and protected API paths.
  assert.deepEqual(
    await (await sendAs(expiredAlice, "/api/auth/session", { pin: null })).json(),
    { accountId: null, providers: [] },
  );
  await expectErrorCode(expiredAlice, "/api/runs", { expected: 401 }, "UNAUTHORIZED");
  await expectErrorCode(expiredAlice, runPath, { expected: 401 }, "UNAUTHORIZED");
  await expectErrorCode(
    expiredAlice,
    runPath,
    { method: "PUT", body: JSON.stringify({ run: aliceRun, revision: 3, requestId: "expired-put" }), expected: 401 },
    "UNAUTHORIZED",
  );
  await expectErrorCode(expiredAlice, `${runPath}/backup`, { expected: 401 }, "UNAUTHORIZED");
  await expectErrorCode(expiredAlice, "/api/usage", { expected: 401 }, "UNAUTHORIZED");

  // 4. Account 2 MiB backup quota + 7-day expiry + paused writes + scheduled cleanup reclamation.
  // Fill Bob's exact 2 MiB allowance (4 x 512 KiB identity-encoded backups).
  let quota2Bytes;
  for (let i = 1; i <= 4; i += 1) {
    const chunk = deterministicBytes(10 + i, QUOTA_CHUNK_BYTES);
    if (i === 2) quota2Bytes = chunk;
    const chunkDigest = sha256Hex(chunk);
    const id = `quota-${i}`;
    await sendAs(bob, `/api/runs/${id}`, {
      method: "PUT",
      body: JSON.stringify({ run: makeRun(id, `Quota ${i}`, chunkDigest), revision: 0, requestId: `bob-create-${id}` }),
    });
    await sendAs(bob, `/api/runs/${id}/backup`, {
      method: "PUT",
      body: chunk,
      headers: makeBackupHeaders(1, chunk, chunkDigest, "identity", `${id}.dsv`),
    });
  }
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: ACCOUNT_QUOTA_BYTES });

  // A 5th backup exceeds Bob's 2 MiB allowance (507) without poisoning backup_revisions.
  const overflowBytes = deterministicBytes(20, 1024);
  const overflowDigest = sha256Hex(overflowBytes);
  await sendAs(bob, "/api/runs/quota-5", {
    method: "PUT",
    body: JSON.stringify({ run: makeRun("quota-5", "Quota 5", overflowDigest), revision: 0, requestId: "bob-create-quota-5" }),
  });
  await expectErrorCode(
    bob,
    "/api/runs/quota-5/backup",
    { method: "PUT", body: overflowBytes, headers: makeBackupHeaders(1, overflowBytes, overflowDigest, "identity", "quota-5.dsv"), expected: 507 },
    "account_quota_exceeded",
  );

  const summary = await sendAs(bob, "/api/runs");
  const listTag = summary.headers.get("ETag");
  assert.ok(listTag);
  const conditional = { "If-None-Match": listTag };
  const unchanged = await sendAs(bob, "/api/runs", { headers: conditional, expected: 304 });
  assert.equal(unchanged.headers.get("ETag"), listTag);
  assert.equal(await unchanged.text(), "");
  await expectErrorCode(alice, "/api/runs", { headers: conditional, pin: "bob", expected: 401 }, "ACCOUNT_MISMATCH");

  // Soft-deleting quota-1 (will expire) and quota-2 (stays within 7-day recovery window) keeps both charged to quota.
  await sendAs(bob, "/api/runs/quota-1", {
    method: "DELETE",
    body: JSON.stringify({ revision: 1, requestId: "bob-delete-quota-1" }),
  });
  await sendAs(bob, "/api/runs/quota-2", {
    method: "DELETE",
    body: JSON.stringify({ revision: 1, requestId: "bob-delete-quota-2" }),
  });
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: ACCOUNT_QUOTA_BYTES });
  await expectErrorCode(
    bob,
    "/api/runs/quota-5/backup",
    { method: "PUT", body: overflowBytes, headers: makeBackupHeaders(1, overflowBytes, overflowDigest, "identity", "quota-5.dsv"), expected: 507 },
    "account_quota_exceeded",
  );

  const refreshed = await sendAs(bob, "/api/runs", { headers: conditional });
  assert.notEqual(refreshed.headers.get("ETag"), listTag);
  assert.ok((await refreshed.json()).runs.find(r => r.id === "quota-1").deletedAt);

  // Capture pre-cleanup DB and BACKUPS accounting, then age quota-1 past 7 days.
  const quota1Row = await db
    .prepare("SELECT length(CAST(run_json AS BLOB)) AS json_bytes FROM runs WHERE owner_id = 'bob' AND run_id = 'quota-1'")
    .first();
  const trackerBefore = await db.prepare("SELECT bytes, runs FROM tracker_usage WHERE owner_id = 'bob'").first();
  const globalBefore = await files.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").first();
  const overheadBefore = await files.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").first();

  const eightDaysAgo = Date.now() - 8 * DAY_MS;
  await db.batch([
    db.prepare("UPDATE runs SET deleted_at = ? WHERE owner_id = 'bob' AND run_id = 'quota-1'").bind(eightDaysAgo),
    db.prepare("UPDATE run_requests SET created_at = ? WHERE owner_id = 'bob' AND run_id = 'quota-1'").bind(eightDaysAgo),
  ]);

  // Past 7 days (before cron sweep): hidden from list/get/restore, ID unavailable, quota still held.
  const bobVisible = await (await sendAs(bob, "/api/runs")).json();
  assert.equal(bobVisible.runs.some((r) => r.id === "quota-1"), false);
  await expectErrorCode(bob, "/api/runs/quota-1", { expected: 404 }, "RUN_NOT_FOUND");
  await expectErrorCode(
    bob,
    "/api/runs/quota-1/restore",
    { method: "POST", body: JSON.stringify({ revision: 2, requestId: "bob-restore-expired" }), expected: 404 },
    "RUN_NOT_FOUND",
  );
  await expectErrorCode(
    bob,
    "/api/runs/quota-1",
    { method: "PUT", body: JSON.stringify({ run: makeRun("quota-1", "Reuse", overflowDigest), revision: 0, requestId: "bob-reuse-expired" }), expected: 409 },
    "RUN_ID_UNAVAILABLE",
  );
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: ACCOUNT_QUOTA_BYTES });

  // 5a. Paused writes switch (WRITES_ENABLED="false"): reads work, writes and run purges pause.
  await setSwitches({ WRITES_ENABLED: "false" });
  assert.equal((await (await sendAs(alice, "/api/auth/session", { pin: null })).json()).accountId, "alice");
  assert.equal((await (await sendAs(alice, "/api/runs")).json()).runs.length, 1);
  assert.equal((await (await sendAs(alice, runPath)).json()).revision, 3);
  assert.deepEqual(await (await sendAs(alice, "/api/usage")).json(), { bytes: aliceStoredBytes });
  await sendAs(alice, `${runPath}/backup`, { method: "HEAD", expected: 200 });
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  await expectErrorCode(
    alice,
    runPath,
    { method: "PUT", body: JSON.stringify({ run: aliceRun, revision: 3, requestId: "paused-put" }), expected: 503 },
    "WRITES_DISABLED",
  );
  await expectErrorCode(
    alice,
    runPath,
    { method: "DELETE", body: JSON.stringify({ revision: 3, requestId: "paused-delete" }), expected: 503 },
    "WRITES_DISABLED",
  );
  await expectErrorCode(
    alice,
    `${runPath}/restore`,
    { method: "POST", body: JSON.stringify({ revision: 3, requestId: "paused-restore" }), expected: 503 },
    "WRITES_DISABLED",
  );
  await expectErrorCode(
    alice,
    `${runPath}/purge`,
    { method: "POST", body: JSON.stringify({ revision: 3, requestId: "paused-purge" }), expected: 503 },
    "WRITES_DISABLED",
  );
  await expectErrorCode(
    alice,
    `${runPath}/backup`,
    { method: "PUT", body: aliceGzip, headers: makeBackupHeaders(2, aliceBytes, aliceDigest, "gzip", "test.dsv"), expected: 503 },
    "WRITES_DISABLED",
  );
  await expectErrorCode(alice, `${runPath}/backup?revision=1`, { method: "DELETE", expected: 503 }, "WRITES_DISABLED");

  // A write pause preserves runs but still expires session data.
  assert.ok(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(expiredAlice.token)).first());
  const pausedCron = await (await mf.getWorker()).scheduled({ cron: "0 * * * *" });
  assert.equal(pausedCron.outcome, "ok");
  assert.ok(await db.prepare("SELECT 1 FROM runs WHERE owner_id = 'bob' AND run_id = 'quota-1'").first());
  assert.equal(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(expiredAlice.token)).first(), null);

  // Re-enable writes and run real scheduled() cleanup in workerd.
  await setSwitches({ WRITES_ENABLED: "true" });
  const cronResult = await (await mf.getWorker()).scheduled({ cron: "0 * * * *" });
  assert.equal(cronResult.outcome, "ok");

  // Verify expired run, backup, revision watermark, old request rows, and expired session are swept,
  // while the in-window soft-deleted run (quota-2) survives cleanup and can still be restored.
  assert.equal(await db.prepare("SELECT 1 FROM runs WHERE owner_id = 'bob' AND run_id = 'quota-1'").first(), null);
  assert.equal(await db.prepare("SELECT 1 FROM run_requests WHERE owner_id = 'bob' AND run_id = 'quota-1'").first(), null);
  assert.equal(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(expiredAlice.token)).first(), null);
  assert.ok(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(alice.token)).first());
  assert.ok(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(bob.token)).first());
  assert.equal(await files.prepare("SELECT 1 FROM run_backups WHERE owner_id = 'bob' AND run_id = 'quota-1'").first(), null);
  assert.equal(await files.prepare("SELECT 1 FROM backup_revisions WHERE owner_id = 'bob' AND run_id = 'quota-1'").first(), null);
  assert.deepEqual(
    await (await sendAs(bob, "/api/runs/quota-2/restore", { method: "POST", body: JSON.stringify({ revision: 2, requestId: "bob-restore-quota-2" }) })).json(),
    { revision: 3 },
  );
  assert.deepEqual(Buffer.from(await (await sendAs(bob, "/api/runs/quota-2/backup")).arrayBuffer()), quota2Bytes);

  // Verify account, global, overhead, and tracker quotas were all reclaimed accurately.
  const expectedBobAfterCleanup = ACCOUNT_QUOTA_BYTES - QUOTA_CHUNK_BYTES;
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: expectedBobAfterCleanup });
  const globalAfter = await files.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").first();
  const overheadAfter = await files.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").first();
  const trackerAfter = await db.prepare("SELECT bytes, runs FROM tracker_usage WHERE owner_id = 'bob'").first();
  assert.equal(Number(globalAfter.total_bytes), Number(globalBefore.total_bytes) - QUOTA_CHUNK_BYTES);
  assert.equal(Number(overheadAfter.reserved), Number(overheadBefore.reserved) - (4096 + 512));
  assert.equal(Number(trackerAfter.runs), Number(trackerBefore.runs) - 1);
  assert.equal(Number(trackerAfter.bytes), Number(trackerBefore.bytes) - Number(quota1Row.json_bytes));

  // Previously quota-blocked upload now succeeds after 7-day cleanup freed space.
  await sendAs(bob, "/api/runs/quota-5/backup", {
    method: "PUT",
    body: overflowBytes,
    headers: makeBackupHeaders(1, overflowBytes, overflowDigest, "identity", "quota-5.dsv"),
  });
  assert.deepEqual(await (await sendAs(bob, "/api/usage")).json(), { bytes: expectedBobAfterCleanup + overflowBytes.length });

  // 5b. Backups switch (BACKUPS_ENABLED="false"): backups & usage return 503 while tracker sync works.
  await setSwitches({ BACKUPS_ENABLED: "false" });
  await expectErrorCode(alice, "/api/usage", { expected: 503 }, "BACKUPS_DISABLED");
  await sendAs(alice, `${runPath}/backup`, { method: "HEAD", expected: 503 });
  await expectErrorCode(alice, `${runPath}/backup`, { expected: 503 }, "BACKUPS_DISABLED");
  await expectErrorCode(
    alice,
    `${runPath}/backup`,
    { method: "PUT", body: aliceGzip, headers: makeBackupHeaders(2, aliceBytes, aliceDigest, "gzip", "test.dsv"), expected: 503 },
    "BACKUPS_DISABLED",
  );
  await expectErrorCode(alice, `${runPath}/backup?revision=1`, { method: "DELETE", expected: 503 }, "BACKUPS_DISABLED");
  assert.deepEqual(
    await (
      await sendAs(alice, runPath, {
        method: "PUT",
        body: JSON.stringify({ run: { ...aliceRun, name: "Backups Off Edit" }, revision: 3, requestId: "edit-backups-off" }),
      })
    ).json(),
    { revision: 4 },
  );

  // 5c. Master cloud switch (CLOUD_ENABLED="false"): all /api/* routes return 503.
  await setSwitches({ CLOUD_ENABLED: "false" });
  await expectErrorCode(alice, "/api/auth/session", { pin: null, expected: 503 }, "CLOUD_DISABLED");
  await expectErrorCode(alice, "/api/runs", { expected: 503 }, "CLOUD_DISABLED");
  await expectErrorCode(alice, "/api/usage", { expected: 503 }, "CLOUD_DISABLED");
  await expectErrorCode(alice, `${runPath}/backup`, { expected: 503 }, "CLOUD_DISABLED");

  // Re-enable all switches and verify Alice's updated run and backup remain intact.
  await setSwitches();
  const finalRun = await (await sendAs(alice, runPath)).json();
  assert.equal(finalRun.revision, 4);
  assert.equal(finalRun.run.name, "Backups Off Edit");
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  for (const [binding, table] of [[db, "runs"], [files, "run_backups"]]) {
    const { meta } = await binding.prepare(`SELECT revision FROM ${table} WHERE owner_id=? AND run_id=?`).bind("alice", "run-test").all();
    console.log(table, { size: meta.size_after, reads: meta.rows_read, writes: meta.rows_written });
  }
  // Exercise the real account deletion route against both disposable databases.
  const deletion = { method: "POST", body: JSON.stringify({ confirm: "DELETE" }) };
  await expectErrorCode(bob, "/api/account/delete", { ...deletion, pin: "alice", expected: 401 }, "ACCOUNT_MISMATCH");
  await expectErrorCode(bob, "/api/account/delete", { ...deletion, pin: null, expected: 400 }, "ACCOUNT_HEADER_REQUIRED");
  assert.deepEqual(await (await sendAs(bob, "/api/account/delete", deletion)).json(), { ok: true });
  await sendAs(bob, "/api/runs", { expected: 401 });
  for (const [binding, table] of [[db,"runs"], [db,"run_requests"], [db,"tracker_usage"], [db,"run_list_versions"],
    [files,"run_backups"], [files,"backup_revisions"], [files,"backup_account_usage"]]) {
    assert.equal(await binding.prepare("SELECT 1 FROM " + table + " WHERE owner_id = ?").bind("bob").first(), null, table);
  }
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, runPath + "/backup")).arrayBuffer())), aliceBytes);
  console.log("Account deletion revoked the session, removed tracker and backup data, and preserved the other account.");
  console.log(
    "Local Worker, D1, session pinning, conditional writes, recovery, gzip round trip, " +
      "second-account isolation, expired session, 7-day cleanup + quota reclamation, and kill switches passed.",
  );
} finally {
  if (mf) await mf.dispose();
  rmSync(persistDir, { recursive: true, force: true });
}
