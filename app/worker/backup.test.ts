import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_BACKUP_LIMIT_BYTES,
  GLOBAL_BACKUP_LIMIT_BYTES,
  MAX_BACKUP_RAW_BYTES,
  MAX_BACKUP_STORED_BYTES,
  backupUsage,
  deleteAccountBackupsBatch,
  deleteBackup,
  handleBackup,
} from "./backup";
import {
  backupInfo as browserBackupInfo,
  downloadBackup as browserDownloadBackup,
  removeBackup as browserRemoveBackup,
  uploadBackup as browserUploadBackup,
} from "../src/sync/backup";
import { crc16Ccitt } from "../src/data/save/crypto";

const BACKUP_MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../backup-migrations");
const MIGRATION_SQL = readdirSync(BACKUP_MIGRATIONS_DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(path.join(BACKUP_MIGRATIONS_DIR, name), "utf8"))
  .join("\n");

interface FakeD1Meta {
  changes: number;
}

interface FakeD1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: FakeD1Meta;
}

class FakeD1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): FakeD1PreparedStatement {
    return new FakeD1PreparedStatement(this.db, this.sql, values);
  }

  _executeSync<T = Record<string, unknown>>(): FakeD1Result<T> {
    const stmt = this.db.prepare(this.sql);
    const trimmed = this.sql.trimStart().toUpperCase();
    const bound = this.params.map((v) =>
      v instanceof ArrayBuffer ? new Uint8Array(v) : v,
    ) as Parameters<typeof stmt.all>;

    if (trimmed.startsWith("SELECT")) {
      const rows = stmt.all(...bound) as T[];
      return { results: rows, success: true, meta: { changes: 0 } };
    }
    const info = stmt.run(...bound);
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes ?? 0) },
    };
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const res = this._executeSync<Record<string, unknown>>();
    if (res.results.length === 0) return null;
    if (colName) {
      return (res.results[0][colName] as T) ?? null;
    }
    return res.results[0] as T;
  }

  async all<T = Record<string, unknown>>(): Promise<FakeD1Result<T>> {
    return this._executeSync<T>();
  }

  async run<T = Record<string, unknown>>(): Promise<FakeD1Result<T>> {
    return this._executeSync<T>();
  }
}

class FakeD1Database {
  readonly sqlite: DatabaseSync;
  readonly executedQueries: string[] = [];

  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec(MIGRATION_SQL);
  }

  prepare(sql: string): FakeD1PreparedStatement {
    this.executedQueries.push(sql);
    return new FakeD1PreparedStatement(this.sqlite, sql);
  }

  async batch<T = Record<string, unknown>>(
    statements: FakeD1PreparedStatement[],
  ): Promise<FakeD1Result<T>[]> {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results: FakeD1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(stmt._executeSync<T>());
      }
      this.sqlite.exec("COMMIT");
      return results;
    } catch (err) {
      this.sqlite.exec("ROLLBACK");
      throw err;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }
}

function createTestEnv(): { env: { BACKUPS: FakeD1Database }; db: FakeD1Database } {
  const db = new FakeD1Database();
  return { env: { BACKUPS: db }, db };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function makePatternBytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i += 1) {
    // Low-entropy-ish deterministic pattern (compressible) or high-entropy depending on seed
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = seed < 0 ? (i & 0xff) : (state >>> 24) & 0xff;
  }
  return out;
}

async function makePutRequest(opts: {
  runId?: string;
  rawBytes: Uint8Array;
  payloadBytes?: Uint8Array;
  encoding?: "gzip" | "identity";
  fileName?: string;
  format?: string;
  revision?: number;
  sha256Override?: string;
  originalBytesOverride?: number;
  extraHeaders?: Record<string, string>;
}): Promise<Request> {
  const encoding = opts.encoding ?? "identity";
  const payload =
    opts.payloadBytes ??
    (encoding === "gzip" ? await gzipBytes(opts.rawBytes) : opts.rawBytes);
  const sha = opts.sha256Override ?? (await sha256Hex(opts.rawBytes));
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "X-Backup-Revision": String(opts.revision ?? 1),
    "X-Backup-Filename": encodeURIComponent(opts.fileName ?? "platinum.dsv"),
    "X-Backup-Format": opts.format ?? "gen4-dsv",
    "X-Backup-Encoding": encoding,
    "X-Backup-Original-Bytes": String(opts.originalBytesOverride ?? opts.rawBytes.byteLength),
    "X-Backup-Sha256": sha,
    ...opts.extraHeaders,
  });

  const bodyCopy = new Uint8Array(payload.byteLength);
  bodyCopy.set(payload);

  return new Request(`https://lockelab.app/api/runs/${opts.runId ?? "run-1"}/backup`, {
    method: "PUT",
    headers,
    body: bodyCopy.buffer,
  });
}

describe("worker/backup.ts (Phase 8 D1 backup handler)", () => {
  it("applies migration idempotently and initializes global usage counter to 0", () => {
    const { db } = createTestEnv();
    // Re-running migration SQL must succeed without error or changing state
    expect(() => db.sqlite.exec(MIGRATION_SQL)).not.toThrow();
    const row = db.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(row.total_bytes).toBe(0);
  });

  it("uploads, inspects via HEAD, downloads via GET byte-for-byte, and reports isCurrent against acceptedHash", async () => {
    const { env } = createTestEnv();
    const raw = makePatternBytes(524_410, -1); // 512 KiB + 122B DeSmuME footer size
    const rawSha = await sha256Hex(raw);
    const compressed = await gzipBytes(raw);
    expect(compressed.byteLength).toBeLessThan(raw.byteLength);

    // HEAD before upload returns 404 with usage headers and no-store
    const headMissing = await handleBackup(
      new Request("https://lockelab.app/api/runs/run-1/backup", { method: "HEAD" }),
      env as never,
      "user-1",
      "run-1",
      rawSha,
    );
    expect(headMissing.status).toBe(404);
    expect(headMissing.headers.get("Cache-Control")).toBe("no-store");
    expect(headMissing.headers.get("X-Backup-Usage-Bytes")).toBe("0");

    // PUT compressed backup with Unicode filename
    const putReq = await makePutRequest({
      rawBytes: raw,
      payloadBytes: compressed,
      encoding: "gzip",
      fileName: "Pokémon Platinum.dsv",
      format: "gen4-dsv",
      revision: 1,
    });
    const putRes = await handleBackup(putReq, env as never, "user-1", "run-1", rawSha);
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get("Cache-Control")).toBe("no-store");
    expect(putRes.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const putBody = (await putRes.json()) as {
      backup: {
        fileName: string;
        encoding: string;
        originalBytes: number;
        storedBytes: number;
        sha256: string;
        isCurrent: boolean;
      };
      usage: { usedBytes: number; limitBytes: number };
    };
    expect(putBody.backup.fileName).toBe("Pokémon Platinum.dsv");
    expect(putBody.backup.encoding).toBe("gzip");
    expect(putBody.backup.originalBytes).toBe(524_410);
    expect(putBody.backup.storedBytes).toBe(compressed.byteLength);
    expect(putBody.backup.sha256).toBe(rawSha);
    expect(putBody.backup.isCurrent).toBe(true);
    expect(putBody.usage).toEqual({
      usedBytes: compressed.byteLength,
      limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
    });

    // HEAD with matching acceptedHash -> isCurrent = true
    const headMatch = await handleBackup(
      new Request("https://lockelab.app/api/runs/run-1/backup", { method: "HEAD" }),
      env as never,
      "user-1",
      "run-1",
      rawSha,
    );
    expect(headMatch.status).toBe(200);
    expect(headMatch.headers.get("X-Backup-Current")).toBe("true");
    expect(decodeURIComponent(headMatch.headers.get("X-Backup-Filename")!)).toBe(
      "Pokémon Platinum.dsv",
    );
    expect(headMatch.headers.get("Content-Encoding")).toBeNull();
    expect(await headMatch.arrayBuffer()).toEqual(new ArrayBuffer(0));

    // HEAD with diverged acceptedHash -> isCurrent = false
    const otherHash = "a".repeat(64);
    const headDiverged = await handleBackup(
      new Request("https://lockelab.app/api/runs/run-1/backup", { method: "HEAD" }),
      env as never,
      "user-1",
      "run-1",
      otherHash,
    );
    expect(headDiverged.status).toBe(200);
    expect(headDiverged.headers.get("X-Backup-Current")).toBe("false");
    expect(headDiverged.headers.get("X-Backup-Accepted-Hash")).toBe(otherHash);

    // GET returns exact stored gzip bytes without Content-Encoding auto-decompression
    const getRes = await handleBackup(
      new Request("https://lockelab.app/api/runs/run-1/backup", { method: "GET" }),
      env as never,
      "user-1",
      "run-1",
      rawSha,
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Content-Encoding")).toBeNull();
    expect(getRes.headers.get("X-Backup-Encoding")).toBe("gzip");
    const gotBytes = new Uint8Array(await getRes.arrayBuffer());
    expect(gotBytes).toEqual(compressed);

    // O(1) usage lookup matches exact stored bytes
    expect(await backupUsage(env as never, "user-1")).toBe(compressed.byteLength);
    expect(await backupUsage(env as never, "user-2")).toBe(0);
  });

  it("enforces exact 2 MiB account boundary and rejects 1 byte over while retaining prior backup", async () => {
    const { env, db } = createTestEnv();
    // 4 runs x 524,288 bytes (identity) = 2,097,152 bytes = EXACTLY 2 MiB!
    const chunkSize = 512 * 1024;
    for (let i = 1; i <= 4; i += 1) {
      const raw = makePatternBytes(chunkSize, i * 100);
      const req = await makePutRequest({
        runId: `run-${i}`,
        rawBytes: raw,
        encoding: "identity",
        revision: 1,
      });
      const res = await handleBackup(req, env as never, "user-1", `run-${i}`, null);
      expect(res.status).toBe(200);
    }

    expect(await backupUsage(env as never, "user-1")).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Replacing run-4 with a 524,289-byte save (+1 byte over 2 MiB) MUST fail and retain prior run-4 backup!
    const overByOne = makePatternBytes(chunkSize + 1, 999);
    const overReq = await makePutRequest({
      runId: "run-4",
      rawBytes: overByOne,
      encoding: "identity",
      revision: 2,
    });
    const overRes = await handleBackup(overReq, env as never, "user-1", "run-4", null);
    expect(overRes.status).toBe(507);
    const overJson = (await overRes.json()) as {
      error: string;
      backup: { revision: number; storedBytes: number };
      usage: { usedBytes: number; limitBytes: number };
    };
    expect(overJson.error).toBe("account_quota_exceeded");
    expect(overJson.backup.revision).toBe(1);
    expect(overJson.backup.storedBytes).toBe(chunkSize);
    expect(overJson.usage.usedBytes).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Usage counters and global usage remain exact (no drift, no corruption)
    expect(await backupUsage(env as never, "user-1")).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);
    const globalRow = db.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(globalRow.total_bytes).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Replacing run-4 with the exact same size (524,288) at revision 2 MUST succeed!
    const sameSizeReplacement = makePatternBytes(chunkSize, 444);
    const replaceReq = await makePutRequest({
      runId: "run-4",
      rawBytes: sameSizeReplacement,
      encoding: "identity",
      revision: 2,
    });
    const replaceRes = await handleBackup(replaceReq, env as never, "user-1", "run-4", null);
    expect(replaceRes.status).toBe(200);
    expect(await backupUsage(env as never, "user-1")).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Replacing run-4 with a smaller backup (32 KiB) reduces usage cleanly
    const smaller = makePatternBytes(32_768, 555);
    const smallerReq = await makePutRequest({
      runId: "run-4",
      rawBytes: smaller,
      encoding: "identity",
      revision: 3,
    });
    const smallerRes = await handleBackup(smallerReq, env as never, "user-1", "run-4", null);
    expect(smallerRes.status).toBe(200);
    expect(await backupUsage(env as never, "user-1")).toBe(3 * chunkSize + 32_768);
  });

  it("rejects 4 uncompressed DeSmuME saves (+488 bytes over 2 MiB) on the 4th upload", async () => {
    const { env } = createTestEnv();
    const dsvSize = 524_410; // 512 KiB + 122B footer; 4 * 524,410 = 2,097,640 = 2 MiB + 488
    for (let i = 1; i <= 3; i += 1) {
      const req = await makePutRequest({
        runId: `dsv-${i}`,
        rawBytes: makePatternBytes(dsvSize, i * 17),
        encoding: "identity",
        revision: 1,
      });
      expect((await handleBackup(req, env as never, "user-dsv", `dsv-${i}`, null)).status).toBe(200);
    }
    const fourthReq = await makePutRequest({
      runId: "dsv-4",
      rawBytes: makePatternBytes(dsvSize, 99),
      encoding: "identity",
      revision: 1,
    });
    const fourthRes = await handleBackup(fourthReq, env as never, "user-dsv", "dsv-4", null);
    expect(fourthRes.status).toBe(507);
    const body = (await fourthRes.json()) as { error: string; backup: null };
    expect(body.error).toBe("account_quota_exceeded");
    expect(body.backup).toBeNull();
    expect(await backupUsage(env as never, "user-dsv")).toBe(3 * dsvSize);
  });

  it("grandfathers larger collections when the file limit migration is applied", () => {
    const migration = readFileSync(path.join(BACKUP_MIGRATIONS_DIR, "0003_backup_files.sql"), "utf8");
    const db = new DatabaseSync(":memory:");
    db.exec(MIGRATION_SQL.replace(migration, ""));
    const insert = db.prepare(`INSERT INTO run_backups VALUES ('a', ?, 1, 's.sav', 'gen4', 'identity',
      1, 1, ?, 1, zeroblob(1))`);
    for (let i = 0; i < 33; i++) insert.run("r" + i, "a".repeat(64));
    db.exec(migration);
    expect(db.prepare("SELECT count(*) AS n FROM run_backups").get()).toEqual({ n: 33 });
    expect(() => insert.run("another", "a".repeat(64))).toThrow("BACKUP_FILE_LIMIT");
    db.exec("UPDATE run_backups SET revision = 2 WHERE run_id = 'r1'");
    expect(db.prepare("SELECT used_bytes FROM backup_account_usage").get()).toEqual({ used_bytes: 33 });
    db.close();
  });

  it("limits new files per account, preserving replacements, recovery and exact usage", async () => {
    const { env, db } = createTestEnv();
    const rawBytes = makePatternBytes(1024);
    const put = async (owner: string, runId: string, revision = 1) =>
      handleBackup(await makePutRequest({ rawBytes, revision }), env as never, owner, runId, null);
    for (let i = 0; i < 32; i++) expect((await put("alice", "r" + i)).status).toBe(200);
    const denied = await put("alice", "extra");
    expect(denied.status).toBe(507);
    expect(await denied.json()).toMatchObject({ error: "account_quota_exceeded", message: expect.stringContaining("32-file") });
    expect(await backupUsage(env as never, "alice")).toBe(32768);
    expect(db.sqlite.prepare("SELECT reserved FROM backup_overhead").get()).toEqual({ reserved: 32 * 4608 });
    expect((await put("bob", "extra")).status).toBe(200);
    expect((await put("alice", "r1", 2)).status).toBe(200);
    await deleteBackup(env as never, "alice", "r1");
    expect((await put("alice", "extra")).status).toBe(200);
  });

  it("enforces global 400 MB capacity exhaustion and rolls back account usage atomically", async () => {
    const { env, db } = createTestEnv();
    // Seed global counter near 400 MB ceiling (50,000 bytes headroom)
    db.sqlite
      .prepare("UPDATE backup_global_usage SET total_bytes = ? WHERE id = 1")
      .run(GLOBAL_BACKUP_LIMIT_BYTES - 50_000);

    // 40,000-byte upload fits
    const okRaw = makePatternBytes(40_000, 1);
    const okRes = await handleBackup(
      await makePutRequest({ rawBytes: okRaw, encoding: "identity", revision: 1 }),
      env as never,
      "user-g",
      "run-g",
      null,
    );
    expect(okRes.status).toBe(200);
    expect(await backupUsage(env as never, "user-g")).toBe(40_000);

    // Replacing with 60,000 bytes (net +20,000 > remaining 10,000) hits global cap!
    const overRaw = makePatternBytes(60_000, 2);
    const overRes = await handleBackup(
      await makePutRequest({ rawBytes: overRaw, encoding: "identity", revision: 2 }),
      env as never,
      "user-g",
      "run-g",
      null,
    );
    expect(overRes.status).toBe(507);
    const overJson = (await overRes.json()) as {
      error: string;
      backup: { revision: number; storedBytes: number };
      usage: { usedBytes: number };
    };
    expect(overJson.error).toBe("global_quota_exceeded");
    expect(overJson.backup.revision).toBe(1);
    expect(overJson.backup.storedBytes).toBe(40_000);
    // Account counter was rolled back cleanly too!
    expect(overJson.usage.usedBytes).toBe(40_000);
    expect(await backupUsage(env as never, "user-g")).toBe(40_000);

    const globalRow = db.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(globalRow.total_bytes).toBe(GLOBAL_BACKUP_LIMIT_BYTES - 10_000);
  });

  it("prevents stale PUT/DELETE retries, supports idempotent retries, and blocks resurrection after DELETE", async () => {
    const { env } = createTestEnv();
    const saveV1 = makePatternBytes(32_768, 1);
    const saveV2 = makePatternBytes(65_536, 2);
    const saveV2Different = makePatternBytes(65_536, 3);
    const saveV3 = makePatternBytes(40_000, 4);

    // Upload rev 1
    expect(
      (
        await handleBackup(
          await makePutRequest({ rawBytes: saveV1, encoding: "identity", revision: 1 }),
          env as never,
          "u1",
          "r1",
          null,
        )
      ).status,
    ).toBe(200);

    // Upload rev 2
    expect(
      (
        await handleBackup(
          await makePutRequest({ rawBytes: saveV2, encoding: "identity", revision: 2 }),
          env as never,
          "u1",
          "r1",
          null,
        )
      ).status,
    ).toBe(200);
    expect(await backupUsage(env as never, "u1")).toBe(65_536);

    // Exact idempotent retry of rev 2 returns 200 without double-counting quota
    const retryV2 = await handleBackup(
      await makePutRequest({ rawBytes: saveV2, encoding: "identity", revision: 2 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(retryV2.status).toBe(200);
    expect(await backupUsage(env as never, "u1")).toBe(65_536);

    // Conflicting PUT at same revision 2 with different content -> 409 Conflict
    const conflictSameRev = await handleBackup(
      await makePutRequest({ rawBytes: saveV2Different, encoding: "identity", revision: 2 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(conflictSameRev.status).toBe(409);
    const conflictJson = (await conflictSameRev.json()) as {
      error: string;
      currentRevision: number;
    };
    expect(conflictJson.error).toBe("stale_revision");
    expect(conflictJson.currentRevision).toBe(2);

    // Stale PUT at rev 1 -> 409 Conflict
    const stalePut = await handleBackup(
      await makePutRequest({ rawBytes: saveV1, encoding: "identity", revision: 1 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(stalePut.status).toBe(409);

    // Stale DELETE at rev 1 -> 409 Conflict (rev 2 backup stays intact!)
    const staleDelete = await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", {
        method: "DELETE",
        headers: { "X-Backup-Revision": "1" },
      }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(staleDelete.status).toBe(409);
    expect(await backupUsage(env as never, "u1")).toBe(65_536);

    // Valid DELETE at rev 2 -> 200, quota reclaimed immediately
    const delRes = await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", {
        method: "DELETE",
        headers: { "X-Backup-Revision": "2" },
      }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({
      deleted: true,
      revision: 2,
      usage: { usedBytes: 0, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
    });
    expect(await backupUsage(env as never, "u1")).toBe(0);

    // Duplicate DELETE at rev 2 -> idempotent 200, deleted: false, no negative usage
    const delRetry = await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup?revision=2", {
        method: "DELETE",
      }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(delRetry.status).toBe(200);
    expect(await delRetry.json()).toEqual({
      deleted: false,
      revision: 2,
      usage: { usedBytes: 0, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
    });

    // Stale PUT at rev 2 AFTER deletion MUST be rejected with 409 (no resurrection!)
    const resurrect = await handleBackup(
      await makePutRequest({ rawBytes: saveV2, encoding: "identity", revision: 2 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(resurrect.status).toBe(409);
    expect(await backupUsage(env as never, "u1")).toBe(0);

    // New PUT at rev 3 succeeds cleanly!
    const v3Res = await handleBackup(
      await makePutRequest({ rawBytes: saveV3, encoding: "identity", revision: 3 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(v3Res.status).toBe(200);
    expect(await backupUsage(env as never, "u1")).toBe(40_000);
  });

  it("handles concurrent uploads without quota drift or exceeding limits", async () => {
    const { env, db } = createTestEnv();

    // 5 concurrent uploads of 524,288 bytes each for the same account:
    // exactly 4 can fit (2,097,152 bytes) and 1 must be rejected with 507!
    const chunkSize = 512 * 1024;
    const reqs = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        makePutRequest({
          runId: `race-${i}`,
          rawBytes: makePatternBytes(chunkSize, i * 33),
          encoding: "identity",
          revision: 1,
        }),
      ),
    );
    const responses = await Promise.all(
      reqs.map((req, idx) =>
        handleBackup(req, env as never, "race-user", `race-${idx + 1}`, null),
      ),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 507]);
    expect(await backupUsage(env as never, "race-user")).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Cross-check counter against actual stored rows in test assertion
    const actualSum = (
      db.sqlite
        .prepare("SELECT COALESCE(SUM(stored_bytes), 0) AS s FROM run_backups WHERE owner_id = ?")
        .get("race-user") as { s: number }
    ).s;
    expect(actualSum).toBe(ACCOUNT_BACKUP_LIMIT_BYTES);

    // Concurrent uploads to an existing stored run with competing revisions
    const storedRunIdx = responses.findIndex((r) => r.status === 200);
    expect(storedRunIdx).toBeGreaterThanOrEqual(0);
    const storedRunId = `race-${storedRunIdx + 1}`;
    const sameRunReqs = await Promise.all([
      makePutRequest({
        runId: storedRunId,
        rawBytes: makePatternBytes(100_000, 701),
        encoding: "identity",
        revision: 3,
      }),
      makePutRequest({
        runId: storedRunId,
        rawBytes: makePatternBytes(200_000, 702),
        encoding: "identity",
        revision: 2,
      }),
    ]);
    const [r3, r2] = await Promise.all([
      handleBackup(sameRunReqs[0], env as never, "race-user", storedRunId, null),
      handleBackup(sameRunReqs[1], env as never, "race-user", storedRunId, null),
    ]);
    // Rev 3 wins; rev 2 loses with 409 (or if rev 2 won first, rev 3 wins after — either way final rev is 3!)
    expect(r3.status).toBe(200);
    expect([200, 409]).toContain(r2.status);

    const finalActual = (
      db.sqlite
        .prepare("SELECT COALESCE(SUM(stored_bytes), 0) AS s FROM run_backups WHERE owner_id = ?")
        .get("race-user") as { s: number }
    ).s;
    expect(await backupUsage(env as never, "race-user")).toBe(finalActual);
    expect(finalActual).toBe(3 * chunkSize + 100_000);
  });

  it("deleteBackup cleans up backup + revision watermark idempotently and isolates accounts", async () => {
    const { env, db } = createTestEnv();

    await handleBackup(
      await makePutRequest({ rawBytes: makePatternBytes(50_000, 1), encoding: "identity", revision: 5 }),
      env as never,
      "alice",
      "shared-run-id",
      null,
    );
    await handleBackup(
      await makePutRequest({ rawBytes: makePatternBytes(70_000, 2), encoding: "identity", revision: 3 }),
      env as never,
      "bob",
      "shared-run-id",
      null,
    );

    expect(await backupUsage(env as never, "alice")).toBe(50_000);
    expect(await backupUsage(env as never, "bob")).toBe(70_000);

    // Calling deleteBackup twice for alice reclaims alice's quota exactly once and leaves bob untouched
    await deleteBackup(env as never, "alice", "shared-run-id");
    await deleteBackup(env as never, "alice", "shared-run-id");

    expect(await backupUsage(env as never, "alice")).toBe(0);
    expect(await backupUsage(env as never, "bob")).toBe(70_000);
    const globalRow = db.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(globalRow.total_bytes).toBe(70_000);

    // Watermark for alice was also cleared so a recreated run can start from rev 1
    const revRow = db.sqlite
      .prepare("SELECT last_revision FROM backup_revisions WHERE owner_id = ? AND run_id = ?")
      .get("alice", "shared-run-id");
    expect(revRow).toBeUndefined();
  });

  it("enforces bounded memory, rejects oversized streams, gzip bombs, corrupt payloads, bad filenames, and unsupported methods", async () => {
    const { env } = createTestEnv();

    // 1. Oversized Content-Length rejected immediately without reading body
    let bodyRead = false;
    const hugeStream = new ReadableStream<Uint8Array>(
      {
        pull() {
          bodyRead = true;
        },
      },
      { highWaterMark: 0 },
    );
    const rawSha = "b".repeat(64);
    const hugeHeaderReq = new Request("https://lockelab.app/api/runs/r1/backup", {
      method: "PUT",
      headers: {
        "Content-Length": String(MAX_BACKUP_STORED_BYTES + 1),
        "X-Backup-Revision": "1",
        "X-Backup-Filename": "save.sav",
        "X-Backup-Format": "gen4-sav",
        "X-Backup-Encoding": "identity",
        "X-Backup-Original-Bytes": String(MAX_BACKUP_RAW_BYTES),
        "X-Backup-Sha256": rawSha,
      },
      body: hugeStream,
      // @ts-expect-error Node/Undici requires duplex for ReadableStream request body
      duplex: "half",
    });
    const hugeHeaderRes = await handleBackup(hugeHeaderReq, env as never, "u1", "r1", null);
    expect(hugeHeaderRes.status).toBe(413);
    expect(hugeHeaderReq.bodyUsed).toBe(false);
    expect(bodyRead).toBe(false);

    // 2. Chunked stream exceeding MAX_BACKUP_STORED_BYTES without Content-Length cancels mid-stream
    let chunksEmitted = 0;
    let streamCancelled = false;
    const streamingOversize = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksEmitted += 1;
        controller.enqueue(new Uint8Array(65_536));
        if (chunksEmitted > 100) controller.close();
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const chunkedReq = new Request("https://lockelab.app/api/runs/r1/backup", {
      method: "PUT",
      headers: {
        "X-Backup-Revision": "1",
        "X-Backup-Filename": "save.sav",
        "X-Backup-Format": "gen4-sav",
        "X-Backup-Encoding": "gzip",
        "X-Backup-Original-Bytes": "524288",
        "X-Backup-Sha256": rawSha,
      },
      body: streamingOversize,
      // @ts-expect-error Node/Undici requires duplex for ReadableStream request body
      duplex: "half",
    });
    const chunkedRes = await handleBackup(chunkedReq, env as never, "u1", "r1", null);
    expect(chunkedRes.status).toBe(413);
    expect(streamCancelled).toBe(true);
    expect(chunksEmitted).toBeLessThan(15); // aborted shortly after crossing 528 KiB, never read 100 chunks!

    // 3. Gzip bomb: compresses 2 MiB of zeros into ~2 KiB, claims originalBytes = 32768
    const zeros2MiB = new Uint8Array(2 * 1024 * 1024);
    const bombGzip = await gzipBytes(zeros2MiB);
    expect(bombGzip.byteLength).toBeLessThan(10_000);
    const bombReq = await makePutRequest({
      rawBytes: new Uint8Array(32_768),
      payloadBytes: bombGzip,
      encoding: "gzip",
      originalBytesOverride: 32_768,
      revision: 1,
    });
    const bombRes = await handleBackup(bombReq, env as never, "u1", "r1", null);
    expect(bombRes.status).toBe(400);
    expect(((await bombRes.json()) as { error: string }).error).toBe("size_mismatch");

    // 4. Corrupted gzip bytes
    const corruptReq = await makePutRequest({
      rawBytes: makePatternBytes(1024, 1),
      payloadBytes: new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
      encoding: "gzip",
      revision: 1,
    });
    const corruptRes = await handleBackup(corruptReq, env as never, "u1", "r1", null);
    expect(corruptRes.status).toBe(400);
    expect(((await corruptRes.json()) as { error: string }).error).toBe("corrupted_payload");

    // 5. Digest mismatch
    const badDigestReq = await makePutRequest({
      rawBytes: makePatternBytes(1024, 1),
      encoding: "identity",
      sha256Override: "0".repeat(64),
      revision: 1,
    });
    const badDigestRes = await handleBackup(badDigestReq, env as never, "u1", "r1", null);
    expect(badDigestRes.status).toBe(400);
    expect(((await badDigestRes.json()) as { error: string }).error).toBe("digest_mismatch");

    // 6. Path traversal filename rejected
    const badNameReq = await makePutRequest({
      rawBytes: makePatternBytes(1024, 1),
      encoding: "identity",
      fileName: "../secret.sav",
      revision: 1,
    });
    const badNameRes = await handleBackup(badNameReq, env as never, "u1", "r1", null);
    expect(badNameRes.status).toBe(400);

    // 7. Unsupported method -> 405 with Allow header
    const postRes = await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", { method: "POST" }),
      env as never,
      "u1",
      "r1",
      null,
    );
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get("Allow")).toBe("GET, HEAD, PUT, DELETE");
    expect(postRes.headers.get("Cache-Control")).toBe("no-store");
  });

  it("never performs aggregate table scans in production queries", async () => {
    const { env, db } = createTestEnv();
    const raw = makePatternBytes(4096, 1);
    await handleBackup(
      await makePutRequest({ rawBytes: raw, encoding: "identity", revision: 1 }),
      env as never,
      "u1",
      "r1",
      null,
    );
    await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", { method: "HEAD" }),
      env as never,
      "u1",
      "r1",
      null,
    );
    await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", { method: "GET" }),
      env as never,
      "u1",
      "r1",
      null,
    );
    await backupUsage(env as never, "u1");
    await handleBackup(
      new Request("https://lockelab.app/api/runs/r1/backup", {
        method: "DELETE",
        headers: { "X-Backup-Revision": "1" },
      }),
      env as never,
      "u1",
      "r1",
      null,
    );

    for (const q of db.executedQueries) {
      expect(q.toUpperCase()).not.toContain("SUM(");
      expect(q.toUpperCase()).not.toContain("COUNT(");
    }
  });

  it("handles D1 BLOB rows returned as number arrays on GET", async () => {
    const raw = makePatternBytes(256, 42);
    const sha = await sha256Hex(raw);
    const fakeEnv = {
      BACKUPS: {
        prepare: () => ({
          bind: () => ({}),
        }),
        batch: async () => [
          {
            results: [
              {
                revision: 1,
                file_name: "emerald.sav",
                format: "gen3-sav",
                encoding: "identity",
                original_bytes: raw.byteLength,
                stored_bytes: raw.byteLength,
                sha256: sha,
                uploaded_at: 1_700_000_000_000,
                data: Array.from(raw),
              },
            ],
            success: true,
            meta: { changes: 0 },
          },
          {
            results: [{ used_bytes: raw.byteLength }],
            success: true,
            meta: { changes: 0 },
          },
        ],
      },
    };

    const res = await handleBackup(
      new Request("https://lockelab.app/api/runs/r-arr/backup", { method: "GET" }),
      fakeEnv as never,
      "u1",
      "r-arr",
      sha,
    );
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(raw);
  });

  it("round-trips browser src/sync/backup.ts directly against worker handleBackup + SQLite D1", async () => {
    const { env } = createTestEnv();
    // Build a valid Gen 4 Platinum DeSmuME .dsv (524,410 bytes with 122B footer)
    const dsv = new Uint8Array(0x80000 + 122);
    const view = new DataView(dsv.buffer);
    view.setUint16(0x0078, 54321, true);
    view.setUint8(0x0082, 0x0f);
    view.setUint32(0x009c, 0, true);
    const genFooter = 0xcf2c - 20;
    view.setUint32(genFooter + 0x08, 0xcf2c, true);
    view.setUint32(genFooter + 0x0c, 0x20060623, true);
    view.setUint8(genFooter + 0x10, 0);
    view.setUint16(genFooter + 0x12, crc16Ccitt(dsv, 0, genFooter), true);
    const storFooter = 0xcf2c + 0x121e4 - 20;
    view.setUint32(storFooter + 0x08, 0x121e4, true);
    view.setUint32(storFooter + 0x0c, 0x20060623, true);
    view.setUint8(storFooter + 0x10, 1);
    view.setUint16(storFooter + 0x12, crc16Ccitt(dsv, 0xcf2c, 0x121e4 - 20), true);
    for (let i = 0x80000; i < dsv.length - 16; i += 1) dsv[i] = (i * 5 + 7) & 0xff;
    dsv.set(new TextEncoder().encode("|-DESMUME SAVE-|"), dsv.length - 16);

    const dsvSha = await sha256Hex(dsv);
    let acceptedHash: string | null = dsvSha;

    const bridgeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? `https://lockelab.app${input}` : String(input);
      const req = new Request(url, init);
      const runId = decodeURIComponent(
        new URL(req.url).pathname.replace(/^\/api\/runs\/([^/]+)\/backup$/, "$1"),
      );
      return handleBackup(req, env as never, "e2e-owner", runId, acceptedHash);
    };

    expect(await browserBackupInfo("run-e2e", { fetch: bridgeFetch })).toBeNull();

    const uploaded = await browserUploadBackup(
      "run-e2e",
      dsv,
      "Pokémon Platinum.dsv",
      1,
      { fetch: bridgeFetch },
    );
    expect(uploaded.backup.encoding).toBe("gzip");
    expect(uploaded.backup.isCurrent).toBe(true);
    expect(uploaded.backup.storedBytes).toBeLessThan(dsv.byteLength);
    expect(await backupUsage(env as never, "e2e-owner")).toBe(uploaded.backup.storedBytes);

    const info = await browserBackupInfo("run-e2e", { fetch: bridgeFetch });
    expect(info?.fileName).toBe("Pokémon Platinum.dsv");
    expect(info?.isCurrent).toBe(true);

    acceptedHash = "f".repeat(64);
    const staleInfo = await browserBackupInfo("run-e2e", { fetch: bridgeFetch });
    expect(staleInfo?.isCurrent).toBe(false);

    const downloaded = await browserDownloadBackup("run-e2e", { fetch: bridgeFetch });
    expect(downloaded.bytes).toEqual(dsv);
    expect(downloaded.info.sha256).toBe(dsvSha);

    const removed = await browserRemoveBackup("run-e2e", 1, { fetch: bridgeFetch });
    expect(removed.deleted).toBe(true);
    expect(removed.usage.usedBytes).toBe(0);
    expect(await backupUsage(env as never, "e2e-owner")).toBe(0);

    // Stale upload after removal rejected end-to-end
    await expect(
      browserUploadBackup("run-e2e", dsv, "Pokémon Platinum.dsv", 1, { fetch: bridgeFetch }),
    ).rejects.toMatchObject({ code: "stale_revision", status: 409 });
  });

  it("deletes an account's backups and watermarks in bounded batches while releasing quota and headroom", async () => {
    const { db, env } = createTestEnv();

    // Seed 3 live backups + 1 deleted-backup revision watermark for owner-a, and 1 live backup for owner-b.
    const aPayloads = [makePatternBytes(4096, 1), makePatternBytes(6144, 2), makePatternBytes(2048, 3)];
    for (let i = 0; i < aPayloads.length; i += 1) {
      const putRes = await handleBackup(
        await makePutRequest({ rawBytes: aPayloads[i], revision: 1, encoding: "identity" }),
        env as never,
        "owner-a",
        `run-a-${i}`,
        null,
      );
      expect(putRes.status).toBe(200);
    }
    // Create a 4th backup then delete it so a revision watermark remains without a backup row.
    const removedPayload = makePatternBytes(1024, 4);
    const putRemoved = await handleBackup(
      await makePutRequest({ rawBytes: removedPayload, revision: 1, encoding: "identity" }),
      env as never,
      "owner-a",
      "run-a-removed",
      null,
    );
    expect(putRemoved.status).toBe(200);
    const delRemoved = await handleBackup(
      new Request("https://lockelab.app/api/runs/run-a-removed/backup?revision=1", { method: "DELETE" }),
      env as never,
      "owner-a",
      "run-a-removed",
      null,
    );
    expect(delRemoved.status).toBe(200);

    const bPayload = makePatternBytes(8192, 9);
    const putB = await handleBackup(
      await makePutRequest({ rawBytes: bPayload, revision: 1, encoding: "identity" }),
      env as never,
      "owner-b",
      "run-b-1",
      null,
    );
    expect(putB.status).toBe(200);

    // Bounded batch of 2 requires multiple passes for 3 backups + 4 watermarks.
    const pass1 = await deleteAccountBackupsBatch(env as never, "owner-a", 2);
    expect(pass1.deletedBackups).toBe(2);
    expect(pass1.deletedRevisions).toBe(2);
    expect(pass1.hasMore).toBe(true);

    const pass2 = await deleteAccountBackupsBatch(env as never, "owner-a", 2);
    expect(pass2.deletedBackups).toBe(1);
    expect(pass2.deletedRevisions).toBe(2);
    expect(pass2.hasMore).toBe(false);

    // Verify owner-a is completely gone and global + overhead counters match owner-b exactly.
    expect(await backupUsage(env as never, "owner-a")).toBe(0);
    expect(await backupUsage(env as never, "owner-b")).toBe(bPayload.byteLength);

    const acctARow = db.sqlite
      .prepare("SELECT used_bytes FROM backup_account_usage WHERE owner_id = 'owner-a'")
      .get();
    expect(acctARow).toBeUndefined();

    const globalRow = db.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(globalRow.total_bytes).toBe(bPayload.byteLength);

    const overheadRow = db.sqlite
      .prepare("SELECT reserved FROM backup_overhead WHERE id = 1")
      .get() as { reserved: number };
    // Only owner-b's 1 live file (4096) + 1 watermark (512) remain reserved.
    expect(overheadRow.reserved).toBe(4096 + 512);
  });

  it("enforces global storage headroom without partial writes and leaks zero backup_overhead", () => {
    const db = new FakeD1Database();
    db.sqlite.exec("UPDATE backup_global_usage SET total_bytes = 399998000 WHERE id = 1");
    const insert = db.sqlite.prepare(`INSERT INTO run_backups
      (owner_id,run_id,revision,file_name,format,encoding,original_bytes,stored_bytes,sha256,uploaded_at,data)
      VALUES ('a','r',1,'red.sav','sav','gzip',32768,512,?,1,zeroblob(512))`);
    expect(() => insert.run("a".repeat(64))).toThrow(/GLOBAL_QUOTA_EXCEEDED/);
    expect(db.sqlite.prepare("SELECT * FROM backup_account_usage").get()).toBeUndefined();

    db.sqlite.exec("UPDATE backup_global_usage SET total_bytes = 0 WHERE id = 1");
    insert.run("b".repeat(64));
    db.sqlite.exec("DELETE FROM run_backups");
    const row = db.sqlite
      .prepare("SELECT reserved FROM backup_overhead WHERE id = 1")
      .get() as { reserved: number };
    expect(row.reserved).toBe(0);
  });
});
