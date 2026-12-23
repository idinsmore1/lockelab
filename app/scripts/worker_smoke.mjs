// Local workerd integration, disposable D1 bindings and synthetic sessions.
// Exhaustive API, quota, conflict, and switch edge cases live in worker/worker.test.ts.
// Run from app with:
//   node scripts/worker_smoke.mjs                       # Worker + D1 + scheduled() lifecycle
//   node scripts/worker_smoke.mjs --headers-only <dist> # Real ASSETS binding + dev preview CSP
//   node scripts/worker_smoke.mjs <dist>                # Both checks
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

const args = process.argv.slice(2);
const headersOnly = args.includes("--headers-only");
const distDir = args.find((arg) => !arg.startsWith("--"));
if (headersOnly && !distDir) {
  throw new Error("--headers-only requires a built assets directory.");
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

// Exercise the generated dev preview routing and real ASSETS binding with no remote D1 resources.
async function checkPreviewHeaders(directory) {
  if (process.versions.bun) throw new Error("Use Node for local Miniflare asset routing.");
  copyFileSync("wrangler.jsonc", join(persistDir, "wrangler.jsonc"));
  execFileSync(process.execPath, [resolve("scripts/deploy_config.mjs"), "dev"], { cwd: persistDir });
  const config = JSON.parse(readFileSync(join(persistDir, "wrangler.dev.generated.json"), "utf8"));
  const { binding, not_found_handling } = config.assets;
  const preview = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1", modules: true, script: outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    bindings: { ...config.previews.vars, RESTRICT_TO_APP_ORIGIN: "true" },
    assets: {
      directory: resolve(directory), binding, run_worker_first: true,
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
    const robots = await preview.dispatchFetch(config.previews.vars.APP_ORIGIN + "/robots.txt");
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get("Content-Type"), /text\/plain/);
    assert.match(await robots.text(), /Disallow: \/api\//);
    console.log("Preview served HTML through the Worker with the static CSP.");
  } finally {
    await preview.dispose();
  }

  // Also verify exact config.assets.run_worker_first routing (including bare `/api`).
  const routed = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1", modules: true, script: outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    bindings: { ...config.previews.vars, RESTRICT_TO_APP_ORIGIN: "true" },
    assets: {
      directory: resolve(directory), binding, run_worker_first: config.assets.run_worker_first,
      routerConfig: { has_user_worker: true }, assetConfig: { not_found_handling },
    },
  }));
  try {
    const bareApi = await routed.dispatchFetch(config.previews.vars.APP_ORIGIN + "/api");
    assert.equal(bareApi.status, 503);
    assert.match(bareApi.headers.get("Content-Type") ?? "", /application\/json/);
    assert.equal(bareApi.headers.get("Cache-Control"), "no-store");
    assert.equal((await bareApi.json()).code, "DB_UNAVAILABLE");
  } finally {
    await routed.dispose();
  }
}

try {
  if (distDir) await checkPreviewHeaders(distDir);
  if (headersOnly) process.exit(0);

  mf = new Miniflare(makeOptions());
  origin = (await mf.ready).origin;
  db = await mf.getD1Database("DB");
  files = await mf.getD1Database("BACKUPS");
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

  await expectErrorCode(alice, "/api", { expected: 404 }, "NOT_FOUND");

  // 1. Run PUT/GET, gzip storage, and real D1 batch rollback on request-ID conflict.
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

  // Reused requestId fails on the second batch statement; run + quota trigger must roll back together in real workerd.
  await expectErrorCode(alice, runPath, {
    method: "PUT", expected: 409,
    body: JSON.stringify({ run: { ...aliceRun, name: "Must roll back" }, revision: 1, requestId: "create" }),
  }, "REQUEST_ID_CONFLICT");
  assert.deepEqual(await (await sendAs(alice, runPath)).json(), { run: aliceRun, revision: 1 });
  assert.equal(await db.prepare("SELECT bytes FROM tracker_usage WHERE owner_id='alice'").first("bytes"), storage.bytes);

  // 2. Gzip backup PUT/GET round-trip in real BACKUPS D1.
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
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  // 3. Real scheduled() cleanup sweep across DB + BACKUPS.
  const bobBytes = deterministicBytes(2, 4096);
  const bobDigest = sha256Hex(bobBytes);
  await sendAs(bob, "/api/runs/bob-expired", {
    method: "PUT",
    body: JSON.stringify({ run: makeRun("bob-expired", "Expired", bobDigest), revision: 0, requestId: "bob-create-exp" }),
  });
  await sendAs(bob, "/api/runs/bob-expired/backup", {
    method: "PUT",
    body: bobBytes,
    headers: makeBackupHeaders(1, bobBytes, bobDigest, "identity", "bob.dsv"),
  });
  await sendAs(bob, "/api/runs/bob-expired", {
    method: "DELETE",
    body: JSON.stringify({ revision: 1, requestId: "bob-del-exp" }),
  });
  const eightDaysAgo = Date.now() - 8 * DAY_MS;
  await db.batch([
    db.prepare("UPDATE runs SET deleted_at = ? WHERE owner_id = 'bob' AND run_id = 'bob-expired'").bind(eightDaysAgo),
    db.prepare("UPDATE run_requests SET created_at = ? WHERE owner_id = 'bob' AND run_id = 'bob-expired'").bind(eightDaysAgo),
  ]);

  const globalBefore = await files.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").first();
  const overheadBefore = await files.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").first();
  const cronResult = await (await mf.getWorker()).scheduled({ cron: "0 * * * *" });
  assert.equal(cronResult.outcome, "ok");

  assert.equal(await db.prepare("SELECT 1 FROM runs WHERE owner_id = 'bob' AND run_id = 'bob-expired'").first(), null);
  assert.equal(await db.prepare("SELECT 1 FROM auth_sessions WHERE token_hash = ?").bind(hashToken(expiredAlice.token)).first(), null);
  assert.equal(await files.prepare("SELECT 1 FROM run_backups WHERE owner_id = 'bob' AND run_id = 'bob-expired'").first(), null);
  assert.equal(await files.prepare("SELECT 1 FROM backup_revisions WHERE owner_id = 'bob' AND run_id = 'bob-expired'").first(), null);
  const globalAfter = await files.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").first();
  const overheadAfter = await files.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").first();
  assert.equal(Number(globalAfter.total_bytes), Number(globalBefore.total_bytes) - bobBytes.length);
  assert.equal(Number(overheadAfter.reserved), Number(overheadBefore.reserved) - (4096 + 512));

  // 4. Account deletion across both real D1 databases.
  await sendAs(bob, "/api/runs/bob-del", {
    method: "PUT",
    body: JSON.stringify({ run: makeRun("bob-del", "Bob Delete"), revision: 0, requestId: "bob-del-create" }),
  });
  assert.deepEqual(
    await (await sendAs(bob, "/api/account/delete", { method: "POST", body: JSON.stringify({ confirm: "DELETE" }) })).json(),
    { ok: true },
  );
  await sendAs(bob, "/api/runs", { expected: 401 });
  assert.equal(await db.prepare("SELECT 1 FROM runs WHERE owner_id = 'bob'").first(), null);
  assert.deepEqual(gunzipSync(Buffer.from(await (await sendAs(alice, `${runPath}/backup`)).arrayBuffer())), aliceBytes);

  // 5. Master cloud switch (CLOUD_ENABLED="false") in-place via setOptions.
  await mf.setOptions(makeOptions({ CLOUD_ENABLED: "false" }));
  origin = (await mf.ready).origin;
  await expectErrorCode(alice, "/api/auth/session", { pin: null, expected: 503 }, "CLOUD_DISABLED");
  await expectErrorCode(alice, "/api/runs", { expected: 503 }, "CLOUD_DISABLED");

  console.log("Local Worker, real D1 run/backup round trip, batch rollback, scheduled() sweep, account delete, and CLOUD_ENABLED=false passed.");
} finally {
  if (mf) await mf.dispose();
  rmSync(persistDir, { recursive: true, force: true });
}
