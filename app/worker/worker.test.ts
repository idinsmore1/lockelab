import { gzipSync } from "node:zlib";
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import {
  authenticate as realAuthenticate,
  authenticateFresh as realAuthenticateFresh,
  FRESH_AUTH_WINDOW_MS,
  handleAuth as realHandleAuth,
} from "./auth";
import {
  backupUsage,
  deleteAccountBackupsBatch,
  deleteBackup,
  handleBackup,
} from "./backup";
import { runCleanupBatch } from "./cleanup";
import { createWorker, rateLimitIpKey } from "./handler";
import {
  ACCOUNT_DELETION_TOMBSTONE_TTL_MS,
  type Env,
  MAX_RUN_BODY_BYTES,
  RECOVERY_WINDOW_MS,
  REQUEST_ID_TTL_MS,
  type WorkerDeps,
} from "./types";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..");
const RUNS_MIGRATION_SQL = readFileSync(path.join(APP_ROOT, "migrations/0001_runs.sql"), "utf8");
const ALL_DB_MIGRATIONS_SQL = readdirSync(path.join(APP_ROOT, "migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(path.join(APP_ROOT, "migrations", name), "utf8"))
  .join("\n");
const BACKUPS_MIGRATION_SQL = readdirSync(path.join(APP_ROOT, "backup-migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(path.join(APP_ROOT, "backup-migrations", name), "utf8"))
  .join("\n");

const ORIGIN = "https://lockelab.example";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

/**
 * Lightweight SQLite-backed D1 implementation matching D1Database semantics
 * (prepared statements, bind, first, all, run with meta.changes, atomic batch transactions).
 */
class SqliteD1Statement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): SqliteD1Statement {
    return new SqliteD1Statement(this.db, this.sql, values);
  }

  private normalizeParams(): (string | number | Uint8Array | null)[] {
    return this.params.map((v) => {
      if (v === undefined || v === null) return null;
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      if (typeof v === "boolean") return v ? 1 : 0;
      return v as string | number;
    });
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.normalizeParams()) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName !== undefined) {
      return (row[colName] ?? null) as T | null;
    }
    return { ...row } as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{
    results: T[];
    success: boolean;
    meta: { changes: number };
  }> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.normalizeParams()) as Record<string, unknown>[];
    return {
      results: rows.map((r) => ({ ...r }) as T),
      success: true,
      meta: { changes: 0 },
    };
  }

  async run(): Promise<{
    results: unknown[];
    success: boolean;
    meta: { changes: number };
  }> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.normalizeParams());
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes ?? 0) },
    };
  }

  executeSync(): { results: unknown[]; success: boolean; meta: { changes: number } } {
    const stmt = this.db.prepare(this.sql);
    const trimmed = this.sql.trimStart().toUpperCase();
    if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH") || trimmed.startsWith("PRAGMA")) {
      const rows = stmt.all(...this.normalizeParams()) as Record<string, unknown>[];
      return { results: rows.map((r) => ({ ...r })), success: true, meta: { changes: 0 } };
    }
    const info = stmt.run(...this.normalizeParams());
    return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
  }
}

class SqliteD1Database {
  readonly sqlite: DatabaseSync;

  constructor(migrationSql?: string) {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    if (migrationSql) {
      this.sqlite.exec(migrationSql);
    }
  }

  prepare(query: string): SqliteD1Statement {
    return new SqliteD1Statement(this.sqlite, query);
  }

  async batch(
    statements: SqliteD1Statement[],
  ): Promise<Array<{ results: unknown[]; success: boolean; meta: { changes: number } }>> {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const out = statements.map((stmt) => stmt.executeSync());
      this.sqlite.exec("COMMIT");
      return out;
    } catch (err) {
      this.sqlite.exec("ROLLBACK");
      throw err;
    }
  }

  async exec(query: string): Promise<{ count: number; duration: number }> {
    this.sqlite.exec(query);
    return { count: 1, duration: 0 };
  }
}

function makeRun(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: `Run ${id}`,
    gameId: "platinum",
    createdAt: "2026-12-01T00:00:00.000Z",
    rules: ["first-encounter", "dupes-clause"],
    encounters: {
      "route-201": {
        locationId: "route-201",
        outcome: "caught",
        pokemonSlug: "starly",
        nickname: "Birb",
        level: 5,
        status: "party",
        deathNote: "",
        caughtAt: "2026-12-01T00:05:00.000Z",
      },
    },
    beatenTrainers: {},
    ...overrides,
  };
}

function makeRequest(
  pathAndQuery: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: BodyInit | null;
    headers?: Record<string, string>;
    account?: string | null;
    sameOrigin?: boolean;
  } = {},
): Request {
  const method = options.method ?? "GET";
  const headers = new Headers(options.headers);
  if (options.account !== undefined && options.account !== null) {
    headers.set("Authorization", `Bearer ${options.account}`);
  }
  const shouldSetOrigin = options.sameOrigin ?? method !== "GET";
  if (shouldSetOrigin && !headers.has("Origin") && !headers.has("Sec-Fetch-Site")) {
    headers.set("Origin", ORIGIN);
    headers.set("Sec-Fetch-Site", "same-origin");
  }
  let body: BodyInit | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody ?? undefined;
  } else if (options.body !== undefined) {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    body = JSON.stringify(options.body);
  }
  // Node's fetch requires half-duplex for streamed request bodies.
  const init = { method, headers, body, ...(body instanceof ReadableStream ? { duplex: "half" as const } : {}) };
  return new Request(`${ORIGIN}${pathAndQuery}`, init);
}

interface HarnessOptions {
  envOverrides?: Partial<Env>;
  depsOverrides?: Partial<WorkerDeps>;
  initialNow?: number;
  useRealBackups?: boolean;
}

function createHarness(options: HarnessOptions = {}) {
  const db = new SqliteD1Database(ALL_DB_MIGRATIONS_SQL);
  const backupsDb = new SqliteD1Database(BACKUPS_MIGRATION_SQL);
  let clock = options.initialNow ?? 1_700_000_000_000;

  const assetsFetch = vi.fn(async () => new Response("<html><body>LockeLab SPA</body></html>", {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }));

  const env: Env = {
    DB: db as unknown as D1Database,
    BACKUPS: backupsDb as unknown as D1Database,
    ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
    CLOUD_ENABLED: "true",
    WRITES_ENABLED: "true",
    BACKUPS_ENABLED: "true",
    ...options.envOverrides,
  };

  const mockAuth = vi.fn(async (_req: Request, _env: Env) => {
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
    });
    headers.append("Set-Cookie", "session=abc; HttpOnly; Secure; SameSite=Lax");
    headers.append("Set-Cookie", "state=; Max-Age=0; HttpOnly; Secure");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  });

  const mockAuthenticate = vi.fn(async (req: Request) => {
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return null;
    return auth.slice("Bearer ".length) || null;
  });

  const mockAuthenticateFresh = vi.fn(async (req: Request) => {
    if (req.headers.get("X-Test-Stale-Session") === "true") return null;
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return null;
    return auth.slice("Bearer ".length) || null;
  });

  const mockHandleBackup = options.useRealBackups
    ? vi.fn(handleBackup)
    : vi.fn(async (_req: Request, _env: Env, ownerId: string, runId: string, acceptedHash: string | null) =>
        new Response(JSON.stringify({ ownerId, runId, acceptedHash }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=600",
          },
        }),
      );

  const mockDeleteBackup = options.useRealBackups
    ? vi.fn(deleteBackup)
    : vi.fn(async () => undefined);

  const mockDeleteAccountBackupsBatch = vi.fn(deleteAccountBackupsBatch);

  const mockBackupUsage = options.useRealBackups
    ? vi.fn(backupUsage)
    : vi.fn(async () => 4096);

  const deps: WorkerDeps = {
    handleAuth: mockAuth,
    authenticate: mockAuthenticate,
    authenticateFresh: mockAuthenticateFresh,
    handleBackup: mockHandleBackup,
    deleteBackup: mockDeleteBackup,
    deleteAccountBackupsBatch: mockDeleteAccountBackupsBatch,
    backupUsage: mockBackupUsage,
    now: () => clock,
    ...options.depsOverrides,
  };

  const worker = createWorker(deps);

  const ctx = {
    waitUntil: vi.fn((p: Promise<unknown>) => {
      pendingTasks.push(p);
    }),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
  const pendingTasks: Promise<unknown>[] = [];

  async function call(req: Request): Promise<Response> {
    return worker.fetch!(req as unknown as Request<unknown, IncomingRequestCfProperties>, env, ctx);
  }

  async function runCron(): Promise<void> {
    pendingTasks.length = 0;
    await worker.scheduled!({ cron: "0 * * * *", scheduledTime: clock } as ScheduledController, env, ctx);
    await Promise.all(pendingTasks);
  }

  return {
    db,
    backupsDb,
    env,
    deps,
    worker,
    assetsFetch,
    mockAuth,
    mockAuthenticate,
    mockAuthenticateFresh,
    mockHandleBackup,
    mockDeleteBackup,
    mockDeleteAccountBackupsBatch,
    mockBackupUsage,
    call,
    runCron,
    getNow: () => clock,
    setNow: (ms: number) => {
      clock = ms;
    },
    advanceMs: (delta: number) => {
      clock += delta;
    },
  };
}

describe("Worker rate limits", () => {
  it("limits the connecting IP before auth, including login starts", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const h = createHarness({ envOverrides: { API_IP_LIMIT: { limit } } });
    for (const path of ["/api/auth/google/login", "/api/runs", "/api/usage"]) {
      const res = await h.call(makeRequest(path, {
        method: path.includes("login") ? "POST" : "GET",
        headers: { "CF-Connecting-IP": "192.0.2.1", "X-Forwarded-For": "192.0.2.2" },
      }));
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("60");
      expectNoStore(res);
    }
    expect(limit).toHaveBeenCalledWith({ key: "192.0.2.1" });
    expect(h.mockAuth).not.toHaveBeenCalled();
    expect(h.mockAuthenticate).not.toHaveBeenCalled();
  });

  it("shares one authenticated write limit across runs and backups, without blocking reads", async () => {
    const limit = vi.fn(async ({ key }: { key: string }) => ({ success: key !== "alice" }));
    const h = createHarness({ envOverrides: { ACCOUNT_WRITE_LIMIT: { limit } } });
    for (const [method, suffix] of [["PUT", ""], ["DELETE", ""], ["POST", "/restore"],
      ["POST", "/purge"], ["PUT", "/backup"], ["DELETE", "/backup"]]) {
      const res = await h.call(makeRequest("/api/runs/r1" + suffix, { method, account: "alice" }));
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ code: "RATE_LIMITED" });
      expect(res.headers.get("Retry-After")).toBe("60");
    }
    expect((await h.call(makeRequest("/api/runs/r1", { account: "alice" }))).status).toBe(404);
    expect(limit).toHaveBeenCalledTimes(6);
    expect((await h.call(makeRequest("/api/runs/r1", { method: "DELETE", account: "bob", body: {} }))).status).toBe(400);
    expect(limit).toHaveBeenLastCalledWith({ key: "bob" });
  });

  it("counts an IPv6 network as one client, however the address is written", async () => {
    for (const [ip, key] of [
      ["2001:db8:12:3400:1:2:3:4", "2001:db8:12:3400::/64"],
      ["2001:0DB8:0012:3400:ffff:ffff:ffff:ffff", "2001:db8:12:3400::/64"],
      ["2001:db8::1", "2001:db8:0:0::/64"],
      ["2001:db8:0:0:1::", "2001:db8:0:0::/64"],
      ["::1", "0:0:0:0::/64"],
      ["::ffff:192.0.2.1", "192.0.2.1"],
      ["::FFFF:192.0.2.1", "192.0.2.1"],
      ["64:ff9b:1:2:3:4:192.0.2.1", "64:ff9b:1:2::/64"],
      ["fe80::1%eth0", "fe80:0:0:0::/64"],
      ["192.0.2.1", "192.0.2.1"],
    ]) expect(rateLimitIpKey(ip), ip).toBe(key);

    const limit = vi.fn(async () => ({ success: false }));
    const h = createHarness({ envOverrides: { API_IP_LIMIT: { limit } } });
    const res = await h.call(makeRequest("/api/runs", { headers: { "CF-Connecting-IP": "2001:db8:12:3400:1:2:3:4" } }));
    expect(res.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "2001:db8:12:3400::/64" });
  });

  it("lets requests through when a limiter itself fails", async () => {
    const limit = vi.fn(async () => { throw new Error("limiter unavailable"); });
    const h = createHarness({ envOverrides: { API_IP_LIMIT: { limit }, ACCOUNT_WRITE_LIMIT: { limit } } });
    const res = await h.call(makeRequest("/api/runs/r1", {
      method: "DELETE", account: "alice", body: {}, headers: { "CF-Connecting-IP": "192.0.2.1" },
    }));
    expect(res.status).toBe(400);
    expect(limit).toHaveBeenCalledTimes(2);
  });
});

describe("Hourly cleanup stays inside the D1 Free call limit", () => {
  it("makes at most 50 D1 calls on a tick where every queue is full", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness({ initialNow: start, useRealBackups: true });
    // More expired runs than one tick may purge.
    for (let i = 1; i <= 12; i += 1) {
      await h.call(makeRequest(`/api/runs/r${i}`, {
        method: "PUT", account: "acct-1", body: { run: makeRun(`r${i}`), revision: 0, requestId: `c-${i}` },
      }));
      await h.call(makeRequest(`/api/runs/r${i}`, {
        method: "DELETE", account: "acct-1", body: { revision: 1, requestId: `d-${i}` },
      }));
    }
    // Enough expired request records for all three pruning rounds.
    const request = h.db.sqlite.prepare("INSERT INTO run_requests VALUES ('acct-2', ?, 'r', 'put', NULL, 0, 1, 1)");
    for (let i = 0; i < 500; i += 1) request.run("old-" + i);
    // More account deletions and expired tombstones than one tick may handle.
    const deletion = h.db.sqlite.prepare("INSERT INTO account_deletions VALUES (?, ?, ?, ?)");
    for (let i = 1; i <= 5; i += 1) {
      deletion.run("pending-" + i, i, i, null);
      deletion.run("done-" + i, i, i, i);
    }
    // A stored file, so the orphan sweep has a run to look up.
    h.backupsDb.sqlite.prepare(`INSERT INTO run_backups VALUES
      ('acct-3', 'gone', 1, 'red.sav', 'gen1-sav', 'identity', 1, 1, ?, 1, x'00')`).run("a".repeat(64));
    h.setNow(start + RECOVERY_WINDOW_MS + REQUEST_ID_TTL_MS + 1000);

    // D1 counts each batch as one call, and each statement run on its own as one.
    let calls = 0;
    const count = <T extends object, K extends keyof T>(target: T, method: K) => {
      const original = target[method] as (...args: unknown[]) => unknown;
      vi.spyOn(target, method as never).mockImplementation(function (this: unknown, ...args: unknown[]) {
        calls += 1;
        return original.apply(this, args);
      } as never);
    };
    const statement = Object.getPrototypeOf(h.db.prepare("SELECT 1")) as { run: unknown; all: unknown; first: unknown };
    count(statement, "run");
    count(statement, "all");
    count(statement, "first");
    count(h.db, "batch");
    count(h.backupsDb, "batch");
    try {
      await h.runCron();
    } finally {
      vi.restoreAllMocks();
    }

    // The tick did a full load of every kind of work. Failed steps never cost more calls than successful ones.
    const rows = (db: typeof h.db, sql: string) => (db.sqlite.prepare(sql).get() as { n: number }).n;
    expect(rows(h.db, "SELECT COUNT(*) AS n FROM runs")).toBe(4);
    expect(rows(h.db, "SELECT COUNT(*) AS n FROM run_requests WHERE owner_id = 'acct-2'")).toBe(500 - 3 * 128);
    expect(rows(h.db, "SELECT COUNT(*) AS n FROM account_deletions WHERE account_id LIKE 'pending-%' AND completed_at IS NOT NULL")).toBe(2);
    expect(rows(h.db, "SELECT COUNT(*) AS n FROM account_deletions WHERE account_id LIKE 'done-%'")).toBe(3);
    expect(rows(h.backupsDb, "SELECT COUNT(*) AS n FROM run_backups")).toBe(0);
    expect(calls).toBeGreaterThan(40);
    expect(calls).toBeLessThanOrEqual(50);
  });
});

function expectNoStore(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Pragma")).toBe("no-cache");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  const vary = (res.headers.get("Vary") ?? "").toLowerCase();
  expect(vary).toContain("cookie");
  expect(vary).toContain("origin");
}

describe("D1 migrations and indexed query plans", () => {
  it("applies 0001_runs.sql cleanly on empty and populated databases without losing rows", () => {
    const db = new SqliteD1Database(RUNS_MIGRATION_SQL);
    db.sqlite
      .prepare(
        `INSERT INTO runs (owner_id, run_id, revision, run_json, accepted_hash, created_at, updated_at, deleted_at, purging_at, last_request_id)
         VALUES (?, ?, 1, '{}', ?, 100, 100, NULL, NULL, 'req-1')`,
      )
      .run("acct-1", "run-1", HASH_A);

    // Re-applying additive migration against a populated database succeeds and preserves data.
    db.sqlite.exec(RUNS_MIGRATION_SQL);
    const row = db.sqlite
      .prepare(`SELECT run_id, revision, accepted_hash FROM runs WHERE owner_id = 'acct-1' AND run_id = 'run-1'`)
      .get() as Record<string, unknown>;
    expect(row).toEqual({ run_id: "run-1", revision: 1, accepted_hash: HASH_A });
  });

  it("keeps populated legacy runs readable and preserves logical usage across the storage migration", async () => {
    const h = createHarness();
    const db = h.db.sqlite;
    const legacy = JSON.stringify(makeRun("legacy", { name: "Pokémon 🐦" }));
    db.prepare("INSERT INTO runs(owner_id,run_id,revision,run_json,created_at,updated_at,last_request_id) VALUES ('acct-1','legacy',1,?,1,1,'first')").run(legacy);
    const migration = readFileSync(path.join(APP_ROOT, "migrations/0005_tracker_storage.sql"), "utf8");
    db.exec(migration);
    const get = () => h.call(makeRequest("/api/runs/legacy", { account: "acct-1" }));
    expect(await (await get()).json()).toEqual({ run: JSON.parse(legacy), revision: 1 });
    const usage = () => db.prepare("SELECT bytes, runs FROM tracker_usage WHERE owner_id='acct-1'").get();
    const size = Buffer.byteLength(legacy);
    expect(usage()).toEqual({ bytes: size, runs: 1 });

    const replace = db.prepare("UPDATE runs SET run_json=? WHERE run_id='legacy'");
    const packed = (length: number) => Buffer.concat([
      Buffer.from("gz1:" + String(length).padStart(6, "0")), gzipSync(legacy),
    ]);
    replace.run(packed(size));
    expect(await (await get()).json()).toEqual({ run: JSON.parse(legacy), revision: 1 });
    expect(usage()).toEqual({ bytes: size, runs: 1 });
    for (const corrupt of [packed(size - 1), packed(size + 1), packed(524289), packed(size).subarray(0, 16)]) {
      replace.run(corrupt);
      const response = await get();
      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({ code: "CORRUPT_RUN_DATA" });
    }
    replace.run("{}");
    expect(usage()).toEqual({ bytes: 2, runs: 1 });
    db.exec("DELETE FROM runs");
    expect(usage()).toBeUndefined();
  });

  it("uses indexes for listing, lookup, cleanup, and request pruning", () => {
    const db = new SqliteD1Database(RUNS_MIGRATION_SQL);
    const explain = (sql: string) =>
      (db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>)
        .map((r) => r.detail)
        .join(" | ");

    expect(
      explain(
        `SELECT run_id, revision, deleted_at, accepted_hash FROM runs
         WHERE owner_id = 'u1' AND purging_at IS NULL AND (deleted_at IS NULL OR deleted_at > 100)
         ORDER BY run_id ASC LIMIT 200`,
      ),
    ).toContain("idx_runs_owner_listing");

    expect(
      explain(
        `SELECT owner_id, run_id, revision, deleted_at FROM runs
         WHERE deleted_at IS NOT NULL AND deleted_at <= 100 AND purging_at IS NULL
         ORDER BY deleted_at ASC LIMIT 25`,
      ),
    ).toContain("idx_runs_cleanup_deleted");

    expect(
      explain(
        `SELECT owner_id, run_id FROM runs
         WHERE purging_at IS NOT NULL
         ORDER BY purging_at ASC LIMIT 25`,
      ),
    ).toContain("idx_runs_cleanup_purging");

    expect(
      explain(
        `SELECT rowid FROM run_requests WHERE created_at <= 100 ORDER BY created_at ASC LIMIT 100`,
      ),
    ).toContain("idx_run_requests_created_at");
  });
});

describe("Routing, no-store headers, and same-origin CSRF", () => {
  it("blocks private preview aliases before serving static files or API requests", async () => {
    const origin = "https://test.lockelab.app";
    const h = createHarness({ envOverrides: { RESTRICT_TO_APP_ORIGIN: "true", APP_ORIGIN: origin } });
    for (const alias of ["https://abcd1234.lockelab.app", "https://abcd1234-lockelab.idinsmore1.workers.dev"]) {
      for (const path of ["/", "/assets/app.js", "/api/auth/session"]) {
        const response = await h.call(new Request(alias + path));
        expect(response.status).toBe(403);
        expectNoStore(response);
      }
    }
    expect(h.assetsFetch).not.toHaveBeenCalled();
    expect(h.mockAuth).not.toHaveBeenCalled();
    expect((await h.call(new Request(origin))).status).toBe(200);
    h.env.APP_ORIGIN = undefined;
    expect((await h.call(new Request(origin))).status).toBe(403);
  });

  it("passes non-API paths to ASSETS and never serves SPA HTML on API failures", async () => {
    const h = createHarness();

    const spaRes = await h.call(makeRequest("/roster", { method: "GET", sameOrigin: false }));
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain("LockeLab SPA");
    expect(h.assetsFetch).toHaveBeenCalledTimes(1);

    const api404 = await h.call(makeRequest("/api/does-not-exist", { method: "GET", account: "acct-1" }));
    expect(api404.status).toBe(404);
    expectNoStore(api404);
    expect(api404.headers.get("Content-Type")).toContain("application/json");
    expect(await api404.json()).toMatchObject({ code: "NOT_FOUND" });
    expect(h.assetsFetch).toHaveBeenCalledTimes(1);
  });

  it("enforces Cache-Control: no-store on delegated auth & backup responses while preserving Set-Cookie", async () => {
    const h = createHarness();

    const authRes = await h.call(makeRequest("/api/auth/session", { method: "GET", sameOrigin: false }));
    expect(authRes.status).toBe(200);
    expectNoStore(authRes);
    const cookies = authRes.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain("session=abc");

    // Create a run so backup route delegates to handleBackup.
    const createRes = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("run-1", { lastSave: { hash: HASH_A } }), revision: 0, requestId: "r-1" },
      }),
    );
    expect(createRes.status).toBe(200);

    const backupRes = await h.call(makeRequest("/api/runs/run-1/backup", { method: "GET", account: "acct-1" }));
    expect(backupRes.status).toBe(200);
    expectNoStore(backupRes);
  });

  it("enforces same-origin CSRF on ALL state-changing and cross-site API requests", async () => {
    const h = createHarness();

    // Missing origin proof on state-changing requests -> 403 across runs and auth.
    const noOriginPut = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        sameOrigin: false,
        body: { run: makeRun("run-1"), revision: 0, requestId: "r-1" },
      }),
    );
    expect(noOriginPut.status).toBe(403);
    expectNoStore(noOriginPut);

    const noOriginAuth = await h.call(
      makeRequest("/api/auth/logout", {
        method: "POST",
        sameOrigin: false,
      }),
    );
    expect(noOriginAuth.status).toBe(403);
    expectNoStore(noOriginAuth);
    expect(h.mockAuth).not.toHaveBeenCalled();

    // Cross-origin Origin header -> 403.
    const evilOrigin = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        sameOrigin: false,
        headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
        body: { run: makeRun("run-1"), revision: 0, requestId: "r-2" },
      }),
    );
    expect(evilOrigin.status).toBe(403);
    expectNoStore(evilOrigin);

    // Cross-site GET fetch on /api/runs -> 403.
    const crossSiteGet = await h.call(
      makeRequest("/api/runs", {
        method: "GET",
        account: "acct-1",
        sameOrigin: false,
        headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" },
      }),
    );
    expect(crossSiteGet.status).toBe(403);

    // Cross-site fetch on /api/auth/session -> 403, while top-level OAuth callback navigation -> allowed.
    const crossSiteAuthFetch = await h.call(
      makeRequest("/api/auth/session", {
        method: "GET",
        sameOrigin: false,
        headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" },
      }),
    );
    expect(crossSiteAuthFetch.status).toBe(403);

    const oauthCallbackNav = await h.call(
      makeRequest("/api/auth/google/callback?code=123&state=xyz", {
        method: "GET",
        sameOrigin: false,
        headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" },
      }),
    );
    expect(oauthCallbackNav.status).toBe(200);

    // OPTIONS preflight rejected without CORS headers.
    const optionsRes = await h.call(
      makeRequest("/api/runs", {
        method: "OPTIONS",
        sameOrigin: false,
        headers: { Origin: "https://evil.example" },
      }),
    );
    expect(optionsRes.status).toBe(405);
    expect(optionsRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expectNoStore(optionsRes);
  });
});

describe("Feature gates (CLOUD_ENABLED, WRITES_ENABLED, BACKUPS_ENABLED)", () => {
  it("blocks all /api/* routes when CLOUD_ENABLED is false while keeping static assets online", async () => {
    const h = createHarness({
      envOverrides: { CLOUD_ENABLED: "false", WRITES_ENABLED: "true", BACKUPS_ENABLED: "true" },
    });

    for (const path of ["/api/auth/session", "/api/runs", "/api/usage", "/api/runs/r1/backup"]) {
      const res = await h.call(makeRequest(path, { method: "GET", account: "acct-1" }));
      expect(res.status).toBe(503);
      expectNoStore(res);
      expect(await res.json()).toMatchObject({ code: "CLOUD_DISABLED" });
    }

    const assetRes = await h.call(makeRequest("/", { method: "GET", sameOrigin: false }));
    expect(assetRes.status).toBe(200);
  });

  it("allows reads and auth while rejecting all writes when WRITES_ENABLED is false", async () => {
    const h = createHarness({
      envOverrides: { CLOUD_ENABLED: "true", WRITES_ENABLED: "true", BACKUPS_ENABLED: "true" },
    });

    // Seed one run while writes are enabled.
    const seed = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r1"), revision: 0, requestId: "seed-1" },
      }),
    );
    expect(seed.status).toBe(200);

    // Pause writes.
    h.env.WRITES_ENABLED = "false";

    expect((await h.call(makeRequest("/api/auth/session", { method: "GET" }))).status).toBe(200);
    expect((await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-1" }))).status).toBe(200);
    expect((await h.call(makeRequest("/api/runs/r1", { method: "GET", account: "acct-1" }))).status).toBe(200);
    expect((await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).status).toBe(200);
    expect((await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }))).status).toBe(200);

    const putRes = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r1"), revision: 1, requestId: "w-1" },
      }),
    );
    expect(putRes.status).toBe(503);
    expect(await putRes.json()).toMatchObject({ code: "WRITES_DISABLED" });

    const delRes = await h.call(
      makeRequest("/api/runs/r1", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 1, requestId: "w-2" },
      }),
    );
    expect(delRes.status).toBe(503);

    const restoreRes = await h.call(
      makeRequest("/api/runs/r1/restore", {
        method: "POST",
        account: "acct-1",
        body: { revision: 1, requestId: "w-3" },
      }),
    );
    expect(restoreRes.status).toBe(503);

    const purgeRes = await h.call(
      makeRequest("/api/runs/r1/purge", {
        method: "POST",
        account: "acct-1",
        body: { revision: 1, requestId: "w-4" },
      }),
    );
    expect(purgeRes.status).toBe(503);

    const backupPut = await h.call(
      makeRequest("/api/runs/r1/backup", {
        method: "PUT",
        account: "acct-1",
        rawBody: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(backupPut.status).toBe(503);
  });

  it("disables backup routes and /api/usage while keeping tracker sync active when BACKUPS_ENABLED is false", async () => {
    const h = createHarness({
      envOverrides: { CLOUD_ENABLED: "true", WRITES_ENABLED: "true", BACKUPS_ENABLED: "false" },
    });

    const create = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r1"), revision: 0, requestId: "req-1" },
      }),
    );
    expect(create.status).toBe(200);

    const usage = await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }));
    expect(usage.status).toBe(503);
    expect(await usage.json()).toMatchObject({ code: "BACKUPS_DISABLED" });

    const backup = await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }));
    expect(backup.status).toBe(503);
    expect(h.mockHandleBackup).not.toHaveBeenCalled();
  });
});

describe("Tracker runs contract, concurrency, idempotency, validation, and isolation", () => {
  it("revalidates per account across same-size edits, recovery expiry, restores and permanent purges", async () => {
    const h = createHarness();
    const list = (tag = "", account: string | null = "acct-1") => h.call(makeRequest("/api/runs", {
      account, headers: { "If-None-Match": tag },
    }));
    const mutate = async (id: string, revision: number, op: "put" | "delete" | "restore" | "purge") => {
      const response = await h.call(makeRequest("/api/runs/" + id + (op === "restore" || op === "purge" ? "/" + op : ""), {
        method: op === "put" ? "PUT" : op === "delete" ? "DELETE" : "POST",
        account: "acct-1",
        body: { revision, requestId: id + "-" + revision, run: op === "put" ? makeRun(id, { name: "Test " + revision }) : undefined },
      }));
      expect(response.status).toBe(200);
    };
    const changed = async (previous: string, ids: string[]) => {
      const response = await list(previous);
      expect(response.status).toBe(200);
      expect((await response.json()).runs.map((r: { id: string }) => r.id)).toEqual(ids);
      const tag = response.headers.get("ETag");
      expect(tag).toBeTruthy();
      expect(tag).not.toBe(previous);
      const hit = await list(tag!);
      expect(hit.status).toBe(304);
      expect(hit.headers.get("ETag")).toBe(tag);
      expectNoStore(hit);
      expect(await hit.text()).toBe("");
      return tag!;
    };

    let tag = await changed("", []);
    await mutate("b", 0, "put");
    tag = await changed(tag, ["b"]);
    expect(h.db.sqlite.prepare("SELECT * FROM run_list_versions").all()).toEqual([]);
    await mutate("a", 0, "put");
    tag = await changed(tag, ["a", "b"]);
    expect(await (await list(tag, "acct-2")).json()).toEqual({ runs: [] });
    expect((await list(tag, null)).status).toBe(401);
    await mutate("b", 1, "put");
    tag = await changed(tag, ["a", "b"]);
    await mutate("a", 1, "delete");
    tag = await changed(tag, ["a", "b"]);
    await mutate("a", 2, "restore");
    tag = await changed(tag, ["a", "b"]);
    await mutate("a", 3, "delete");
    tag = await changed(tag, ["a", "b"]);
    h.advanceMs(RECOVERY_WINDOW_MS - 1);
    expect((await list(tag)).status).toBe(304);
    h.advanceMs(1);
    tag = await changed(tag, ["b"]);
    await mutate("c", 0, "put");
    tag = await changed(tag, ["b", "c"]);
    await mutate("b", 2, "purge");
    tag = await changed(tag, ["c"]);
    await h.runCron();
    await changed(tag, ["c"]);
    expect(h.db.sqlite.prepare("SELECT * FROM run_list_versions").all()).toEqual([]);
  });

  it("uses one batch per successful PUT and skips equal-size usage writes without losing replay protection", async () => {
    const h = createHarness();
    const db = h.db.sqlite;
    const prepare = vi.spyOn(h.db, "prepare");
    const batch = vi.spyOn(h.db, "batch");
    const put = (id: string, revision: number, requestId: string, note: string) =>
      h.call(makeRequest("/api/runs/" + id, {
        method: "PUT", account: "acct-1", body: { run: makeRun(id, { note }), revision, requestId },
      }));
    const changes = () => Number(db.prepare("SELECT total_changes() AS n").get()!.n);
    const note = "A".repeat(4096);
    expect((await put("one", 0, "create", note)).status).toBe(200);
    const before = changes();
    expect((await put("one", 1, "edit", "B".repeat(4096))).status).toBe(200);
    expect(changes() - before).toBe(2); // runs + run_requests, no tracker_usage write
    expect(batch).toHaveBeenCalledTimes(2);
    expect(prepare.mock.calls.map(([sql]) => sql.trim().split(/\s/)[0])).toEqual(["INSERT", "INSERT", "UPDATE", "INSERT"]);

    // A request ID collision on the second statement must undo a successful first statement.
    expect((await put("other", 0, "create", note)).status).toBe(409);
    expect((await put("one", 2, "edit", "wrong")).status).toBe(409);
    expect(await (await put("one", 1, "edit", "B".repeat(4096))).json()).toEqual({ revision: 2 });
    expect(await (await put("one", 0, "create", note)).json()).toEqual({ revision: 1 });
    expect(db.prepare("SELECT run_id, revision FROM runs").all()).toEqual([{ run_id: "one", revision: 2 }]);
    expect(db.prepare("SELECT runs, bytes FROM tracker_usage").get())
      .toEqual({ runs: 1, bytes: Buffer.byteLength(JSON.stringify(makeRun("one", { note }))) });
  });

  it("enforces the account run limit atomically and still recognizes retries at capacity", async () => {
    const h = createHarness();
    const create = (id: string, requestId: string) => h.call(makeRequest("/api/runs/" + id, {
      method: "PUT", account: "acct-1", body: { run: makeRun(id), revision: 0, requestId },
    }));
    for (let i = 0; i < 200; i++) expect((await create("r" + i, "req" + i)).status).toBe(200);
    const full = await create("extra", "extra");
    expect(full.status).toBe(403);
    expect(await full.json()).toMatchObject({ code: "RUN_LIMIT_REACHED" });
    expect((await create("r1", "req1")).status).toBe(200);
    expect((await create("r1", "different")).status).toBe(409);
    expect((await create("extra", "req1")).status).toBe(409);
    expect(h.db.sqlite.prepare("SELECT runs FROM tracker_usage").get()).toEqual({ runs: 200 });
  });

  it("backfills stored bytes and per-run overhead on an already populated tracker", () => {
    const migration = readFileSync(path.join(APP_ROOT, "migrations/0007_tracker_headroom.sql"), "utf8");
    const db = new SqliteD1Database(ALL_DB_MIGRATIONS_SQL.replace(migration, "")).sqlite;
    db.exec(`INSERT INTO runs VALUES
      ('a','r',1,'é',NULL,1,1,NULL,NULL,'a'),
      ('b','r',1,CAST('gz1:000500abc' AS BLOB),NULL,1,1,1,NULL,'b')`);
    const before = db.prepare("SELECT * FROM runs").all();
    db.exec(migration);
    expect(db.prepare("SELECT * FROM runs").all()).toEqual(before);
    const bytes = () => db.prepare("SELECT total_bytes FROM tracker_global_usage").get()?.total_bytes;
    expect(bytes()).toBe(8192 + 2 + 13);
    db.exec("UPDATE runs SET run_json = 'abc' WHERE owner_id = 'a'");
    expect(bytes()).toBe(8192 + 3 + 13);
    db.exec("DELETE FROM runs");
    expect(bytes()).toBe(0);
  });

  it("blocks growth across accounts at the global limit but permits shrink, delete and account removal", async () => {
    const h = createHarness();
    const put = (account: string, revision: number, note: string) => h.call(makeRequest("/api/runs/r1", {
      account, method: "PUT", body: { run: makeRun("r1", { note }), revision, requestId: "put-" + revision },
    }));
    expect((await put("alice", 0, "hello")).status).toBe(200);
    h.db.sqlite.exec("UPDATE tracker_global_usage SET total_bytes = 300000000");
    for (const res of [await put("bob", 0, "hello"), await put("alice", 1, "longer")]) {
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ code: "CLOUD_STORAGE_FULL", error: "Cloud storage is full." });
    }
    expect(h.db.sqlite.prepare("SELECT revision FROM runs").all()).toEqual([{ revision: 1 }]);
    expect((await put("alice", 1, "hi")).status).toBe(200);
    expect(h.db.sqlite.prepare("SELECT total_bytes FROM tracker_global_usage").get()).toEqual({ total_bytes: 299999997 });
    h.db.sqlite.exec("UPDATE tracker_global_usage SET total_bytes = 300000000");
    expect((await h.call(makeRequest("/api/runs/r1", {
      method: "DELETE", account: "alice", body: { revision: 2, requestId: "del" },
    }))).status).toBe(200);
    expect((await h.call(makeRequest("/api/account/delete", {
      method: "POST", account: "alice", headers: { "X-LockeLab-Account": "alice" }, body: { confirm: "DELETE" },
    }))).status).toBe(200);
    expect((await put("bob", 0, "hi")).status).toBe(200);
  });

  it("charges original bytes for compressed runs and rolls back an over-budget update", async () => {
    const h = createHarness();
    const put = (id: string, revision: number, note: string) => h.call(makeRequest("/api/runs/" + id, {
      method: "PUT", account: "acct-1",
      body: { run: makeRun(id, { note }), revision, requestId: id + "-" + revision },
    }));
    const db = h.db.sqlite;
    const usage = () => db.prepare("SELECT bytes, runs FROM tracker_usage").get();
    const big = "x".repeat(500_000);
    for (let i = 0; i < 8; i++) expect((await put("run-" + i, 0, big)).status).toBe(200);
    expect((await put("small", 0, "ok")).status).toBe(200);
    expect(db.prepare("SELECT count(*) AS n FROM runs WHERE typeof(run_json)='blob'").get()).toEqual({ n: 8 });
    const before = usage();
    const denied = await put("small", 1, big);
    expect(denied.status).toBe(413);
    expect(await denied.json()).toMatchObject({ code: "TRACKER_CAPACITY" });
    expect(usage()).toEqual(before);
    expect(db.prepare("SELECT revision, typeof(run_json) AS format FROM runs WHERE run_id='small'").get())
      .toEqual({ revision: 1, format: "text" });
    expect((await put("run-0", 1, "short")).status).toBe(200);
    expect((await put("small", 1, big)).status).toBe(200);
    const get = await h.call(makeRequest("/api/runs/small", { account: "acct-1" }));
    expect(await get.json()).toEqual({ revision: 2, run: makeRun("small", { note: big }) });
  });

  it("supports create (revision 0), update, SHA-256 extraction, optimistic locking, and idempotent retries", async () => {
    const h = createHarness();

    // Unauthenticated rejected.
    expect((await h.call(makeRequest("/api/runs", { method: "GET" }))).status).toBe(401);

    // Mismatched X-LockeLab-Account rejected with 401.
    const mismatch = await h.call(
      makeRequest("/api/runs", {
        method: "GET",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-2" },
      }),
    );
    expect(mismatch.status).toBe(401);

    // Updating a missing run (revision > 0) returns 404 (never auto-creates).
    const missingUpdate = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("run-1"), revision: 1, requestId: "miss-1" },
      }),
    );
    expect(missingUpdate.status).toBe(404);

    // Create with revision 0 and uppercase SHA-256 hash -> normalized lowercase.
    const createReq = () =>
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: {
          run: makeRun("run-1", { lastSave: { hash: HASH_A.toUpperCase(), fileName: "plat.dsv" } }),
          revision: 0,
          requestId: "req-create-1",
        },
      });

    const create1 = await h.call(createReq());
    expect(create1.status).toBe(200);
    expectNoStore(create1);
    expect(await create1.json()).toEqual({ revision: 1 });

    // Duplicate retry with identical requestId has ONE effect and returns { revision: 1 }.
    const createRetry = await h.call(createReq());
    expect(createRetry.status).toBe(200);
    expect(await createRetry.json()).toEqual({ revision: 1 });

    // Second create with a new requestId on the same ID -> 409 returning current revision.
    const dupCreate = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("run-1"), revision: 0, requestId: "req-create-2" },
      }),
    );
    expect(dupCreate.status).toBe(409);
    expect(await dupCreate.json()).toMatchObject({ revision: 1 });

    // GET /api/runs returns exact contract shape.
    const listRes = await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-1" }));
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({
      runs: [{ id: "run-1", revision: 1, deletedAt: null, acceptedHash: HASH_A }],
    });

    // GET /api/runs/:id returns { run, revision }.
    const detailRes = await h.call(makeRequest("/api/runs/run-1", { method: "GET", account: "acct-1" }));
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as { run: Record<string, unknown>; revision: number };
    expect(detail.revision).toBe(1);
    expect(detail.run.id).toBe("run-1");

    // Two concurrent updates based on revision 1: only one can win; loser gets 409 { revision: 2 }.
    const [updA, updB] = await Promise.all([
      h.call(
        makeRequest("/api/runs/run-1", {
          method: "PUT",
          account: "acct-1",
          body: {
            run: makeRun("run-1", { name: "Device A", lastSave: { hash: HASH_B } }),
            revision: 1,
            requestId: "req-upd-a",
          },
        }),
      ),
      h.call(
        makeRequest("/api/runs/run-1", {
          method: "PUT",
          account: "acct-1",
          body: {
            run: makeRun("run-1", { name: "Device B" }),
            revision: 1,
            requestId: "req-upd-b",
          },
        }),
      ),
    ]);

    const statuses = [updA.status, updB.status].sort();
    expect(statuses).toEqual([200, 409]);
    const winnerBody = await (updA.status === 200 ? updA : updB).json();
    const loserBody = await (updA.status === 409 ? updA : updB).json();
    expect(winnerBody).toEqual({ revision: 2 });
    expect(loserBody).toMatchObject({ revision: 2 });

    // Reusing requestId for a different operation -> 409 REQUEST_ID_CONFLICT.
    const reusedReqId = await h.call(
      makeRequest("/api/runs/run-1", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 2, requestId: "req-create-1" },
      }),
    );
    expect(reusedReqId.status).toBe(409);
    expect(await reusedReqId.json()).toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  });

  it("isolates accounts completely across read, write, delete, restore, purge, and backup routes", async () => {
    const h = createHarness();

    await h.call(
      makeRequest("/api/runs/shared-id", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("shared-id", { lastSave: { hash: HASH_A } }), revision: 0, requestId: "a-1" },
      }),
    );

    expect(await (await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-2" }))).json()).toEqual({
      runs: [],
    });
    expect((await h.call(makeRequest("/api/runs/shared-id", { method: "GET", account: "acct-2" }))).status).toBe(404);
    expect(
      (
        await h.call(
          makeRequest("/api/runs/shared-id", {
            method: "PUT",
            account: "acct-2",
            body: { run: makeRun("shared-id"), revision: 1, requestId: "b-1" },
          }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await h.call(
          makeRequest("/api/runs/shared-id", {
            method: "DELETE",
            account: "acct-2",
            body: { revision: 1, requestId: "b-2" },
          }),
        )
      ).status,
    ).toBe(404);
    expect(
      (await h.call(makeRequest("/api/runs/shared-id/backup", { method: "GET", account: "acct-2" }))).status,
    ).toBe(404);
    expect(h.mockHandleBackup).not.toHaveBeenCalled();
  });

  it("rejects oversized streaming payloads, malformed JSON, invalid hashes, and prototype keys", async () => {
    const h = createHarness();

    // Streaming body exceeding MAX_RUN_BODY_BYTES without Content-Length header -> 413.
    const chunk = new Uint8Array(64 * 1024).fill(97); // 64 KiB of 'a'
    let chunksSent = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksSent * chunk.byteLength > MAX_RUN_BODY_BYTES + 128 * 1024) {
          controller.close();
          return;
        }
        chunksSent += 1;
        controller.enqueue(chunk);
      },
    });
    const oversizedRes = await h.call(
      makeRequest("/api/runs/big", {
        method: "PUT",
        account: "acct-1",
        headers: { "Content-Type": "application/json" },
        rawBody: oversizedStream,
      }),
    );
    expect(oversizedRes.status).toBe(413);
    expectNoStore(oversizedRes);

    // Non-JSON Content-Type -> 415.
    const wrongType = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        headers: { "Content-Type": "text/plain" },
        rawBody: "{}",
      }),
    );
    expect(wrongType.status).toBe(415);

    // Invalid SHA-256 hash -> 400.
    const badHash = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: {
          run: makeRun("r1", { lastSave: { hash: "not-a-sha256" } }),
          revision: 0,
          requestId: "bad-hash",
        },
      }),
    );
    expect(badHash.status).toBe(400);

    // Mismatched run.id -> 400.
    const badId = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("other-id"), revision: 0, requestId: "bad-id" },
      }),
    );
    expect(badId.status).toBe(400);

    // Prototype-pollution key in JSON -> 400.
    const protoPayload = `{"revision":0,"requestId":"proto-1","run":${JSON.stringify(
      makeRun("r1"),
    ).replace('"beatenTrainers":{}', '"beatenTrainers":{"__proto__":{"polluted":true}}')}}`;
    const protoRes = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        headers: { "Content-Type": "application/json" },
        rawBody: protoPayload,
      }),
    );
    expect(protoRes.status).toBe(400);
  });
});

describe("Phase 9: seven-day recovery, expiry enforcement, backup gating, purge, and cleanup", () => {
  it("hides backups on soft delete while keeping usage counted, allows restore before expiry, and rejects after expiry", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness({ initialNow: start });

    // Create run with acceptedHash.
    await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: {
          run: makeRun("r1", { lastSave: { hash: HASH_A } }),
          revision: 0,
          requestId: "c-1",
        },
      }),
    );

    // Backup route works and receives exact acceptedHash.
    const b1 = await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }));
    expect(b1.status).toBe(200);
    expect(await b1.json()).toEqual({ ownerId: "acct-1", runId: "r1", acceptedHash: HASH_A });

    // Soft delete at t = start + 1000.
    h.setNow(start + 1000);
    const del1 = await h.call(
      makeRequest("/api/runs/r1", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 1, requestId: "d-1" },
      }),
    );
    expect(del1.status).toBe(200);
    expect(await del1.json()).toEqual({ revision: 2 });

    // Idempotent duplicate delete returns same revision.
    const delRetry = await h.call(
      makeRequest("/api/runs/r1", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 1, requestId: "d-1" },
      }),
    );
    expect(delRetry.status).toBe(200);
    expect(await delRetry.json()).toEqual({ revision: 2 });

    // Backup is NOT deleted on soft delete, usage still counts it, but /backup is gated (404).
    expect(h.mockDeleteBackup).not.toHaveBeenCalled();
    expect(await (await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).json()).toEqual({
      bytes: 4096,
    });
    h.mockHandleBackup.mockClear();
    expect((await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }))).status).toBe(404);
    expect(h.mockHandleBackup).not.toHaveBeenCalled();

    // GET /api/runs includes the recoverable deleted run with server deletedAt.
    const listDeleted = await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-1" }));
    expect(await listDeleted.json()).toEqual({
      runs: [{ id: "r1", revision: 2, deletedAt: start + 1000, acceptedHash: HASH_A }],
    });

    // Offline device attempting to update the deleted run is rejected (409).
    const offlineUpdate = await h.call(
      makeRequest("/api/runs/r1", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r1", { name: "Offline Edit" }), revision: 2, requestId: "off-1" },
      }),
    );
    expect(offlineUpdate.status).toBe(409);
    expect(await offlineUpdate.json()).toMatchObject({ code: "RUN_DELETED", revision: 2 });

    // Restore 1 ms before seven-day expiry succeeds.
    h.setNow(start + 1000 + RECOVERY_WINDOW_MS - 1);
    const restoreRes = await h.call(
      makeRequest("/api/runs/r1/restore", {
        method: "POST",
        account: "acct-1",
        body: { revision: 2, requestId: "res-1" },
      }),
    );
    expect(restoreRes.status).toBe(200);
    expect(await restoreRes.json()).toEqual({ revision: 3 });

    // Restored run is active again and backup access resumes.
    expect((await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }))).status).toBe(200);
    expect(await (await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-1" }))).json()).toEqual({
      runs: [{ id: "r1", revision: 3, deletedAt: null, acceptedHash: HASH_A }],
    });

    // Delete again and advance clock to exact seven-day expiry WITHOUT running cleanup.
    const deletedAt2 = start + 10_000_000;
    h.setNow(deletedAt2);
    const del2 = await h.call(
      makeRequest("/api/runs/r1", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 3, requestId: "d-2" },
      }),
    );
    expect(del2.status).toBe(200);

    h.setNow(deletedAt2 + RECOVERY_WINDOW_MS);

    // Expiry is enforced immediately on access even before scheduled cleanup runs.
    expect(await (await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-1" }))).json()).toEqual({
      runs: [],
    });
    expect((await h.call(makeRequest("/api/runs/r1", { method: "GET", account: "acct-1" }))).status).toBe(404);
    expect((await h.call(makeRequest("/api/runs/r1/backup", { method: "GET", account: "acct-1" }))).status).toBe(404);
    expect(
      (
        await h.call(
          makeRequest("/api/runs/r1/restore", {
            method: "POST",
            account: "acct-1",
            body: { revision: 4, requestId: "res-late" },
          }),
        )
      ).status,
    ).toBe(404);

    // Reconnecting offline device after expiry must never recreate the run automatically.
    expect(
      (
        await h.call(
          makeRequest("/api/runs/r1", {
            method: "PUT",
            account: "acct-1",
            body: { run: makeRun("r1"), revision: 4, requestId: "off-late" },
          }),
        )
      ).status,
    ).toBe(404);
  });

  it("reclaims orphan uploads after failed compensation without touching recoverable or replaced files", async () => {
    const h = createHarness({ useRealBackups: true });
    const files = h.backupsDb.sqlite;
    const seed = (id: string) => {
      files.prepare(`INSERT INTO run_backups VALUES ('alice', ?, 1, 'save.sav', 'gen4', 'identity',
        1024, 1024, ?, 1, zeroblob(1024))`).run(id, HASH_A);
      files.prepare("INSERT INTO backup_revisions VALUES ('alice', ?, 1, 1)").run(id);
    };
    for (let i = 0; i < 16; i++) {
      const id = "r" + i;
      seed(id);
      h.db.sqlite.prepare("INSERT INTO runs VALUES ('alice', ?, 1, '{}', NULL, 1, 1, ?, NULL, 'init')")
        .run(id, i === 0 ? h.getNow() : null);
    }
    seed("orphan");
    seed("replaced");
    await h.runCron();
    expect(await backupUsage(h.env, "alice")).toBe(18 * 1024);
    const batch = h.backupsDb.batch.bind(h.backupsDb);
    vi.spyOn(h.backupsDb, "batch").mockImplementationOnce(async statements => {
      files.exec(`UPDATE run_backups SET revision = 2, uploaded_at = 2 WHERE run_id = 'replaced';
        UPDATE backup_revisions SET last_revision = 2, updated_at = 2 WHERE run_id = 'replaced'`);
      return batch(statements);
    });
    await h.runCron();
    expect(await backupUsage(h.env, "alice")).toBe(17 * 1024);
    expect(files.prepare("SELECT reserved FROM backup_overhead").get()).toEqual({ reserved: 17 * 4608 });
    expect(files.prepare("SELECT * FROM backup_revisions WHERE run_id = 'orphan'").get()).toBeUndefined();
    expect(files.prepare("SELECT revision FROM run_backups WHERE run_id = 'replaced'").get()).toEqual({ revision: 2 });
    expect(files.prepare("SELECT last_row FROM backup_sweep").get()).toEqual({ last_row: 0 });
  });

  it("permanently purges run and real backup, reclaiming backup quota exactly once even after partial failure", async () => {
    const start = 1_700_000_000_000;
    let failDeleteOnce = true;

    const h = createHarness({
      initialNow: start,
      useRealBackups: true,
      depsOverrides: {
        deleteBackup: async (env, ownerId, runId) => {
          if (failDeleteOnce) {
            failDeleteOnce = false;
            throw new Error("Simulated transient BACKUPS D1 outage");
          }
          await deleteBackup(env, ownerId, runId);
        },
      },
    });

    // Compute real SHA-256 of synthetic save bytes.
    const saveBytes = new Uint8Array(1024).fill(0x42);
    const digestBuf = await crypto.subtle.digest("SHA-256", saveBytes);
    const saveHash = Array.from(new Uint8Array(digestBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // Create run and upload a real backup via ./backup.
    const createRes = await h.call(
      makeRequest("/api/runs/run-purge", {
        method: "PUT",
        account: "acct-1",
        body: {
          run: makeRun("run-purge", { lastSave: { hash: saveHash } }),
          revision: 0,
          requestId: "p-create",
        },
      }),
    );
    expect(createRes.status).toBe(200);

    const uploadRes = await h.call(
      makeRequest("/api/runs/run-purge/backup", {
        method: "PUT",
        account: "acct-1",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Backup-Revision": "1",
          "X-Backup-Encoding": "identity",
          "X-Backup-Filename": "platinum.dsv",
          "X-Backup-Format": "gen4-dsv",
          "X-Backup-Original-Bytes": String(saveBytes.byteLength),
          "X-Backup-Sha256": saveHash,
        },
        rawBody: saveBytes,
      }),
    );
    expect(uploadRes.status).toBe(200);

    // Usage reflects the stored backup bytes.
    expect(await (await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).json()).toEqual({
      bytes: saveBytes.byteLength,
    });

    // Soft-delete: backup bytes stay counted.
    const softDel = await h.call(
      makeRequest("/api/runs/run-purge", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 1, requestId: "p-del" },
      }),
    );
    expect(softDel.status).toBe(200);
    expect(await (await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).json()).toEqual({
      bytes: saveBytes.byteLength,
    });

    // Permanent purge hits simulated BACKUPS outage -> 503 PURGE_INCOMPLETE.
    const failedPurge = await h.call(
      makeRequest("/api/runs/run-purge/purge", {
        method: "POST",
        account: "acct-1",
        body: { revision: 2, requestId: "p-purge" },
      }),
    );
    expect(failedPurge.status).toBe(503);
    expect(await failedPurge.json()).toMatchObject({ code: "PURGE_INCOMPLETE" });

    // Run is already permanently hidden and cannot be restored while purge retry is pending.
    expect((await h.call(makeRequest("/api/runs/run-purge", { method: "GET", account: "acct-1" }))).status).toBe(404);
    expect(
      (
        await h.call(
          makeRequest("/api/runs/run-purge/restore", {
            method: "POST",
            account: "acct-1",
            body: { revision: 3, requestId: "p-restore-blocked" },
          }),
        )
      ).status,
    ).toBe(404);

    // Scheduled cleanup completes the interrupted purge and reclaims quota once.
    await h.runCron();
    expect(await (await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).json()).toEqual({
      bytes: 0,
    });

    // Retrying the original purge requestId after cron finished returns idempotent { revision: 3 }.
    const purgeRetry = await h.call(
      makeRequest("/api/runs/run-purge/purge", {
        method: "POST",
        account: "acct-1",
        body: { revision: 2, requestId: "p-purge" },
      }),
    );
    expect(purgeRetry.status).toBe(200);
    expect(await purgeRetry.json()).toEqual({ revision: 3 });

    // Another cron tick is a no-op and quota remains 0.
    await h.runCron();
    expect(await (await h.call(makeRequest("/api/usage", { method: "GET", account: "acct-1" }))).json()).toEqual({
      bytes: 0,
    });
  });

  it("drains indexed expiry queues in bounded rounds while writes are paused", async () => {
    const h = createHarness({ envOverrides: { CLOUD_ENABLED: "false", WRITES_ENABLED: "false" } });
    const db = h.db.sqlite;
    const now = h.getNow();
    db.exec("INSERT INTO accounts VALUES ('a')");
    const session = db.prepare("INSERT INTO auth_sessions VALUES (?, 'a', 1, 1, 1, ?, NULL)");
    const state = db.prepare(`INSERT INTO auth_oauth_states VALUES
      (?, ?, 'github', 'login', NULL, ?, NULL, '/', 1, ?)`);
    const request = db.prepare("INSERT INTO run_requests VALUES ('a', ?, 'r', 'put', NULL, 0, 1, ?)");
    for (let i = 0; i <= 400; i++) {
      const hash = String(i).padStart(64, "0");
      if (i <= 180) session.run(hash, i === 180 ? now + 1 : now);
      if (i <= 140) state.run(hash, hash, hash, i === 140 ? now + 1 : now);
      request.run(hash, now - REQUEST_ID_TTL_MS + (i === 400 ? 1 : 0));
    }
    const counts = () => ["auth_sessions", "auth_oauth_states", "run_requests"].map(table =>
      db.prepare("SELECT COUNT(*) AS n FROM " + table).get()?.n);
    await h.runCron();
    expect(counts()).toEqual([181, 141, 401]);
    h.env.CLOUD_ENABLED = "true";
    const batch = vi.spyOn(h.db, "batch");
    await h.runCron();
    expect(counts()).toEqual([13, 1, 17]);
    expect(batch).toHaveBeenCalledTimes(3);
    await h.runCron();
    expect(counts()).toEqual([1, 1, 1]);
    expect(batch).toHaveBeenCalledTimes(4);
  });

  it("runs bounded cleanup batches, retries failed backups, prunes old requests, and never deletes a restored run", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness({ initialNow: start });

    // Create and soft-delete 5 runs.
    for (let i = 1; i <= 5; i += 1) {
      await h.call(
        makeRequest(`/api/runs/r${i}`, {
          method: "PUT",
          account: "acct-1",
          body: { run: makeRun(`r${i}`), revision: 0, requestId: `c-${i}` },
        }),
      );
      await h.call(
        makeRequest(`/api/runs/r${i}`, {
          method: "DELETE",
          account: "acct-1",
          body: { revision: 1, requestId: `d-${i}` },
        }),
      );
    }

    // Advance past 7-day expiry + request TTL.
    const expiredNow = start + RECOVERY_WINDOW_MS + REQUEST_ID_TTL_MS + 1000;
    h.setNow(expiredNow);

    // Batch size 2 processes only 2 runs per tick.
    const tick1 = await runCleanupBatch(h.env, h.mockDeleteBackup, { now: expiredNow, batchSize: 2 });
    expect(tick1.claimed).toBe(2);
    expect(tick1.deleted).toBe(2);
    expect(tick1.failed).toBe(0);
    expect(tick1.prunedRequests).toBeGreaterThan(0);

    const tick2 = await runCleanupBatch(h.env, h.mockDeleteBackup, { now: expiredNow, batchSize: 2 });
    expect(tick2.claimed).toBe(2);
    expect(tick2.deleted).toBe(2);

    const tick3 = await runCleanupBatch(h.env, h.mockDeleteBackup, { now: expiredNow, batchSize: 2 });
    expect(tick3.claimed).toBe(1);
    expect(tick3.deleted).toBe(1);

    const remainingRows = h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs").get() as { n: number };
    expect(remainingRows.n).toBe(0);

    // Race test: simulate a run restored between cleanup's candidate SELECT and its claim UPDATE.
    await h.call(
      makeRequest("/api/runs/r-race", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r-race"), revision: 0, requestId: "race-c" },
      }),
    );
    await h.call(
      makeRequest("/api/runs/r-race", {
        method: "DELETE",
        account: "acct-1",
        body: { revision: 1, requestId: "race-d" },
      }),
    );

    const raceExpiry = expiredNow + RECOVERY_WINDOW_MS + 1;
    h.mockDeleteBackup.mockClear();

    // Intercept the claim UPDATE to restore the run right before claim executes.
    const originalPrepare = h.db.prepare.bind(h.db);
    let restoredMidRace = false;
    const racingDb = Object.create(h.db) as typeof h.db;
    racingDb.prepare = (sql: string) => {
      if (!restoredMidRace && sql.includes("SET purging_at = ?")) {
        restoredMidRace = true;
        h.db.sqlite
          .prepare(
            `UPDATE runs SET deleted_at = NULL, revision = revision + 1 WHERE owner_id = 'acct-1' AND run_id = 'r-race'`,
          )
          .run();
      }
      return originalPrepare(sql);
    };

    const raceEnv: Env = { ...h.env, DB: racingDb as unknown as D1Database };
    const raceResult = await runCleanupBatch(raceEnv, h.mockDeleteBackup, { now: raceExpiry, batchSize: 10 });

    expect(raceResult.skippedRestored).toBe(1);
    expect(raceResult.claimed).toBe(0);
    expect(raceResult.deleted).toBe(0);
    expect(h.mockDeleteBackup).not.toHaveBeenCalled();

    // Restored run is still intact and accessible.
    const restoredCheck = await h.call(makeRequest("/api/runs/r-race", { method: "GET", account: "acct-1" }));
    expect(restoredCheck.status).toBe(200);
    expect(await restoredCheck.json()).toMatchObject({ revision: 3 });
  });
});

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function hmacSessionToken(token: string, secret: string): string {
  return createHmac("sha256", secret).update(token).digest("hex");
}

function makeBackupBytes(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = (i * 31 + seed) & 0xff;
  }
  return out;
}

describe("Complete account deletion (POST /api/account/delete)", () => {
  it("bounds both cleanup queues and rotates failed final sweeps behind other accounts", async () => {
    const h = createHarness();
    const now = h.getNow();
    const insert = h.db.sqlite.prepare("INSERT INTO account_deletions VALUES (?, ?, ?, ?)");
    for (let i = 1; i <= 5; i++) {
      insert.run("pending-" + i, i, i, null);
      insert.run("done-" + i, i, i, i);
    }
    const calls: string[] = [];
    const result = await runCleanupBatch(h.env, h.mockDeleteBackup, {
      now, batchSize: 100,
      deleteAccountBackupsBatch: async (_, owner) => {
        calls.push(owner);
        if (owner === "done-1") throw new Error("Transient outage");
        return { deletedBackups: 0, deletedRevisions: 0, hasMore: false };
      },
    });
    expect(calls).toEqual(["pending-1", "pending-2", "done-1", "done-2"]);
    expect(result.accountDeletionsFailed).toBe(1);
    expect(h.db.sqlite.prepare("SELECT completed_at, updated_at FROM account_deletions WHERE account_id='done-1'").get())
      .toEqual({ completed_at: null, updated_at: now });
  });

  it("uses indexes for account_deletions queues and auth_oauth_states account lookup", () => {
    const db = new SqliteD1Database(ALL_DB_MIGRATIONS_SQL);
    const explain = (sql: string) =>
      (db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>)
        .map((r) => r.detail)
        .join(" | ");

    expect(
      explain(
        `SELECT account_id FROM account_deletions WHERE completed_at IS NULL ORDER BY updated_at ASC LIMIT 10`,
      ),
    ).toContain("idx_account_deletions_pending");

    expect(
      explain(
        `SELECT account_id FROM account_deletions WHERE completed_at IS NOT NULL AND completed_at <= 100 ORDER BY completed_at ASC LIMIT 10`,
      ),
    ).toContain("idx_account_deletions_completed");

    expect(
      explain(`DELETE FROM auth_oauth_states WHERE account_id = 'acct-1'`),
    ).toContain("idx_auth_oauth_states_account");

    // Re-applying all migrations against a populated database is idempotent.
    db.sqlite.exec(ALL_DB_MIGRATIONS_SQL);
  });

  it("enforces method, CSRF, kill switches, mandatory X-LockeLab-Account, freshness, and confirm body", async () => {
    const h = createHarness({ useRealBackups: true });

    // Seed a run so we verify failed requests never mutate anything.
    const createRes = await h.call(
      makeRequest("/api/runs/r-keep", {
        method: "PUT",
        account: "acct-1",
        body: { run: makeRun("r-keep"), revision: 0, requestId: "req-keep" },
      }),
    );
    expect(createRes.status).toBe(200);

    // 1. Method checks
    const getRes = await h.call(makeRequest("/api/account/delete", { method: "GET", account: "acct-1" }));
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toBe("POST");
    expectNoStore(getRes);

    const optRes = await h.call(
      new Request(`${ORIGIN}/api/account/delete`, {
        method: "OPTIONS",
        headers: { Origin: ORIGIN },
      }),
    );
    expect(optRes.status).toBe(405);

    // 2. CSRF checks
    const crossOriginRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        sameOrigin: false,
        headers: { Origin: "https://evil.example", "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(crossOriginRes.status).toBe(403);
    expect(await crossOriginRes.json()).toMatchObject({ code: "CSRF_REJECTED" });

    const noOriginProofRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        sameOrigin: false,
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(noOriginProofRes.status).toBe(403);
    expect(await noOriginProofRes.json()).toMatchObject({ code: "CSRF_REJECTED" });

    // 3. Kill switches
    h.env.CLOUD_ENABLED = "false";
    const cloudOffRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(cloudOffRes.status).toBe(503);
    expect(await cloudOffRes.json()).toMatchObject({ code: "CLOUD_DISABLED" });
    h.env.CLOUD_ENABLED = "true";

    h.env.WRITES_ENABLED = "false";
    const writesOffRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(writesOffRes.status).toBe(503);
    expect(await writesOffRes.json()).toMatchObject({ code: "WRITES_DISABLED" });
    h.env.WRITES_ENABLED = "true";

    h.env.AUTH_ENABLED = "false";
    const authOffRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(authOffRes.status).toBe(503);
    expect(await authOffRes.json()).toMatchObject({ code: "AUTH_DISABLED" });
    h.env.AUTH_ENABLED = undefined;

    const savedBackups = h.env.BACKUPS;
    h.env.BACKUPS = undefined as unknown as D1Database;
    const noBackupsRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(noBackupsRes.status).toBe(503);
    expect(await noBackupsRes.json()).toMatchObject({ code: "BACKUPS_UNAVAILABLE" });
    h.env.BACKUPS = savedBackups;

    // 4. Auth, mandatory X-LockeLab-Account, and session freshness
    const unauthRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        headers: { "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toMatchObject({ code: "UNAUTHORIZED" });

    const missingHeaderRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        body: { confirm: "DELETE" },
      }),
    );
    expect(missingHeaderRes.status).toBe(400);
    expect(await missingHeaderRes.json()).toMatchObject({ code: "ACCOUNT_HEADER_REQUIRED" });

    const mismatchHeaderRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-2" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(mismatchHeaderRes.status).toBe(401);
    expect(await mismatchHeaderRes.json()).toMatchObject({ code: "ACCOUNT_MISMATCH" });

    const emptyHeaderRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(emptyHeaderRes.status).toBe(401);
    expect(await emptyHeaderRes.json()).toMatchObject({ code: "ACCOUNT_MISMATCH" });

    const staleRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1", "X-Test-Stale-Session": "true" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(staleRes.status).toBe(403);
    expect(await staleRes.json()).toMatchObject({ code: "REAUTH_REQUIRED" });

    // 5. Confirmation JSON validation
    const wrongContentType = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-1",
        headers: { "X-LockeLab-Account": "acct-1", "Content-Type": "text/plain" },
        rawBody: JSON.stringify({ confirm: "DELETE" }),
      }),
    );
    expect(wrongContentType.status).toBe(415);
    expect(await wrongContentType.json()).toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE" });

    for (const badBody of [
      {},
      { confirm: "delete" },
      { confirm: "DELETE " },
      { confirm: "DELETE", extra: true },
      ["DELETE"],
      "DELETE",
    ]) {
      const badRes = await h.call(
        makeRequest("/api/account/delete", {
          method: "POST",
          account: "acct-1",
          headers: { "X-LockeLab-Account": "acct-1" },
          body: badBody,
        }),
      );
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    }

    // Account data must remain completely untouched after every rejected attempt.
    const checkRun = await h.call(makeRequest("/api/runs/r-keep", { method: "GET", account: "acct-1" }));
    expect(checkRun.status).toBe(200);
  });

  it("deletes all auth, tracker, and backup data with real auth.ts + backup.ts, releases quota, clears cookies, and isolates other accounts", async () => {
    const secret = "test-session-secret-0123456789abcdef";
    const initialNow = 1_770_000_000_000;
    let clock = initialNow;

    const h = createHarness({
      initialNow,
      useRealBackups: true,
      envOverrides: {
        SESSION_SECRET: secret,
        GOOGLE_CLIENT_ID: "gid",
        GOOGLE_CLIENT_SECRET: "gsec",
        APP_ORIGIN: ORIGIN,
      },
      depsOverrides: {
        handleAuth: (req, env) => realHandleAuth(req, env, { now: () => clock }),
        authenticate: (req, env) => realAuthenticate(req, env, { now: () => clock }),
        authenticateFresh: (req, env) => realAuthenticateFresh(req, env, { now: () => clock }),
        now: () => clock,
      },
    });

    // Seed two accounts with linked providers, multiple sessions (fresh & stale), and pending OAuth states.
    const freshTokenA = "A".repeat(44);
    const staleTokenA = "S".repeat(44);
    const freshTokenB = "B".repeat(44);

    h.db.sqlite.prepare("INSERT INTO accounts (id) VALUES (?)").run("acct-1");
    h.db.sqlite.prepare("INSERT INTO accounts (id) VALUES (?)").run("acct-2");

    h.db.sqlite
      .prepare("INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at) VALUES (?, ?, ?, ?)")
      .run("google", "g-user-1", "acct-1", clock);
    h.db.sqlite
      .prepare("INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at) VALUES (?, ?, ?, ?)")
      .run("github", "gh-user-1", "acct-1", clock);
    h.db.sqlite
      .prepare("INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at) VALUES (?, ?, ?, ?)")
      .run("google", "g-user-2", "acct-2", clock);

    // acct-1 Device A (fresh), acct-1 Device B (stale), acct-2 Device C (fresh)
    const insertSession = h.db.sqlite.prepare(
      `INSERT INTO auth_sessions (token_hash, account_id, created_at, authenticated_at, last_seen_at, expires_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    );
    insertSession.run(
      hmacSessionToken(freshTokenA, secret),
      "acct-1",
      clock,
      clock,
      clock,
      clock + 30 * 24 * 60 * 60 * 1000,
    );
    insertSession.run(
      hmacSessionToken(staleTokenA, secret),
      "acct-1",
      clock - FRESH_AUTH_WINDOW_MS - 60_000,
      clock - FRESH_AUTH_WINDOW_MS - 60_000,
      clock - 10_000,
      clock + 30 * 24 * 60 * 60 * 1000,
    );
    insertSession.run(
      hmacSessionToken(freshTokenB, secret),
      "acct-2",
      clock,
      clock,
      clock,
      clock + 30 * 24 * 60 * 60 * 1000,
    );

    // Pending link/reauth OAuth state for acct-1 and acct-2
    const insertOauth = h.db.sqlite.prepare(
      `INSERT INTO auth_oauth_states (state_hash, browser_binding_hash, provider, intent, account_id, code_verifier, nonce, return_to, created_at, expires_at)
       VALUES (?, ?, 'github', 'link', ?, ?, NULL, '/', ?, ?)`,
    );
    insertOauth.run("1".repeat(64), "2".repeat(64), "acct-1", "v".repeat(48), clock, clock + 600_000);
    insertOauth.run("3".repeat(64), "4".repeat(64), "acct-2", "w".repeat(48), clock, clock + 600_000);

    const cookieHeader = (token: string) => `__Host-lockelab_session=${token}`;

    // Upload runs + backups for acct-1 (2 runs, 1 soft-deleted, 2 backups + 1 removed-backup watermark) and acct-2 (1 run + 1 backup).
    const saveA1 = makeBackupBytes(4096, 11);
    const saveA2 = makeBackupBytes(3072, 22);
    const saveA3 = makeBackupBytes(1024, 33);
    const saveB1 = makeBackupBytes(5120, 44);
    const [hashA1, hashA2, hashA3, hashB1] = await Promise.all([
      sha256Hex(saveA1),
      sha256Hex(saveA2),
      sha256Hex(saveA3),
      sha256Hex(saveB1),
    ]);

    for (const [token, acct, runId, hash, bytes] of [
      [freshTokenA, "acct-1", "a-1", hashA1, saveA1],
      [freshTokenA, "acct-1", "a-2", hashA2, saveA2],
      [freshTokenA, "acct-1", "a-3", hashA3, saveA3],
      [freshTokenB, "acct-2", "b-1", hashB1, saveB1],
    ] as const) {
      const putRunRes = await h.call(
        makeRequest(`/api/runs/${runId}`, {
          method: "PUT",
          headers: { Cookie: cookieHeader(token), "X-LockeLab-Account": acct },
          body: { run: makeRun(runId, { lastSave: { hash } }), revision: 0, requestId: `req-${runId}` },
        }),
      );
      expect(putRunRes.status).toBe(200);

      const putBackupRes = await h.call(
        makeRequest(`/api/runs/${runId}/backup`, {
          method: "PUT",
          headers: {
            Cookie: cookieHeader(token),
            "X-LockeLab-Account": acct,
            "X-Backup-Revision": "1",
            "X-Backup-Filename": encodeURIComponent(`${runId}.sav`),
            "X-Backup-Format": "gen4",
            "X-Backup-Encoding": "identity",
            "X-Backup-Original-Bytes": String(bytes.byteLength),
            "X-Backup-Sha256": hash,
          },
          rawBody: bytes,
        }),
      );
      expect(putBackupRes.status).toBe(200);
    }

    // Soft-delete a-2 and remove backup on a-3 (leaving a revision watermark on a-3).
    expect(
      (
        await h.call(
          makeRequest("/api/runs/a-2", {
            method: "DELETE",
            headers: { Cookie: cookieHeader(freshTokenA), "X-LockeLab-Account": "acct-1" },
            body: { revision: 1, requestId: "req-del-a2" },
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await h.call(
          makeRequest("/api/runs/a-3/backup?revision=1", {
            method: "DELETE",
            headers: { Cookie: cookieHeader(freshTokenA), "X-LockeLab-Account": "acct-1" },
          }),
        )
      ).status,
    ).toBe(200);

    // 1. Stale Device B session is rejected with 403 REAUTH_REQUIRED and leaves everything intact.
    const staleAttempt = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        headers: { Cookie: cookieHeader(staleTokenA), "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(staleAttempt.status).toBe(403);
    expect(await staleAttempt.json()).toMatchObject({ code: "REAUTH_REQUIRED" });

    // Even when BACKUPS_ENABLED="false", account deletion still succeeds and cleans up stored backups.
    h.env.BACKUPS_ENABLED = "false";

    // 2. Fresh Device A session deletes the account completely.
    const delRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        headers: { Cookie: cookieHeader(freshTokenA), "X-LockeLab-Account": "acct-1" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(delRes.status).toBe(200);
    expectNoStore(delRes);
    expect(await delRes.json()).toEqual({ ok: true });

    const setCookies = delRes.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith("__Host-lockelab_session=;") && c.includes("Max-Age=0") && c.includes("Secure"))).toBe(true);
    expect(setCookies.some((c) => c.startsWith("__Host-lockelab_oauth=;") && c.includes("Max-Age=0") && c.includes("Secure"))).toBe(true);

    // 3. Verify EVERY table in DB and BACKUPS has 0 rows for acct-1.
    const countDb = (sql: string, param: string) =>
      (h.db.sqlite.prepare(sql).get(param) as { n: number }).n;
    const countBackups = (sql: string, param: string) =>
      (h.backupsDb.sqlite.prepare(sql).get(param) as { n: number }).n;

    expect(countDb("SELECT COUNT(*) AS n FROM accounts WHERE id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM auth_identities WHERE account_id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM auth_sessions WHERE account_id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM auth_oauth_states WHERE account_id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM runs WHERE owner_id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM run_requests WHERE owner_id = ?", "acct-1")).toBe(0);
    expect(countDb("SELECT COUNT(*) AS n FROM tracker_usage WHERE owner_id = ?", "acct-1")).toBe(0);

    expect(countBackups("SELECT COUNT(*) AS n FROM run_backups WHERE owner_id = ?", "acct-1")).toBe(0);
    expect(countBackups("SELECT COUNT(*) AS n FROM backup_revisions WHERE owner_id = ?", "acct-1")).toBe(0);
    expect(countBackups("SELECT COUNT(*) AS n FROM backup_account_usage WHERE owner_id = ?", "acct-1")).toBe(0);

    // 4. Global backup quota & storage headroom match acct-2 alone.
    const globalUsage = h.backupsDb.sqlite
      .prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1")
      .get() as { total_bytes: number };
    expect(globalUsage.total_bytes).toBe(saveB1.byteLength);

    const overhead = h.backupsDb.sqlite
      .prepare("SELECT reserved FROM backup_overhead WHERE id = 1")
      .get() as { reserved: number };
    expect(overhead.reserved).toBe(4096 + 512);

    // 5. Both Device A and Device B cookies for acct-1 are immediately invalid.
    for (const token of [freshTokenA, staleTokenA]) {
      const runsRes = await h.call(
        makeRequest("/api/runs", { method: "GET", headers: { Cookie: cookieHeader(token) } }),
      );
      expect(runsRes.status).toBe(401);

      const sessRes = await h.call(
        makeRequest("/api/auth/session", { method: "GET", headers: { Cookie: cookieHeader(token) } }),
      );
      expect(sessRes.status).toBe(200);
      expect(await sessRes.json()).toEqual({ accountId: null, providers: [] });
    }

    // 6. acct-2 is completely untouched.
    h.env.BACKUPS_ENABLED = "true";
    expect(countDb("SELECT COUNT(*) AS n FROM accounts WHERE id = ?", "acct-2")).toBe(1);
    expect(countDb("SELECT COUNT(*) AS n FROM auth_identities WHERE account_id = ?", "acct-2")).toBe(1);
    expect(countDb("SELECT COUNT(*) AS n FROM auth_oauth_states WHERE account_id = ?", "acct-2")).toBe(1);
    const bRuns = await h.call(
      makeRequest("/api/runs", { method: "GET", headers: { Cookie: cookieHeader(freshTokenB) } }),
    );
    expect(bRuns.status).toBe(200);
    expect(await bRuns.json()).toMatchObject({ runs: [{ id: "b-1", revision: 1 }] });
    const bUsage = await h.call(
      makeRequest("/api/usage", { method: "GET", headers: { Cookie: cookieHeader(freshTokenB) } }),
    );
    expect(bUsage.status).toBe(200);
    expect(await bUsage.json()).toEqual({ bytes: saveB1.byteLength });

    // 7. Tombstone stays during grace window, then gets pruned cleanly by scheduled cleanup.
    const tombstone = h.db.sqlite
      .prepare("SELECT completed_at FROM account_deletions WHERE account_id = 'acct-1'")
      .get() as { completed_at: number | null };
    expect(tombstone.completed_at).toBe(clock);

    clock += ACCOUNT_DELETION_TOMBSTONE_TTL_MS - 1;
    await h.runCron();
    expect(countDb("SELECT COUNT(*) AS n FROM account_deletions WHERE account_id = ?", "acct-1")).toBe(1);

    clock += 1;
    await h.runCron();
    expect(countDb("SELECT COUNT(*) AS n FROM account_deletions WHERE account_id = ?", "acct-1")).toBe(0);
  });

  it("completes bounded multi-batch cleanup and recovers durably from transient BACKUPS failures via cron", async () => {
    // Part 1: Bounded rounds exceeded during HTTP request -> scheduled ticks finish cleanly.
    const h = createHarness({
      useRealBackups: true,
      depsOverrides: {
        accountDeleteBatchSize: 2,
        accountDeleteMaxRounds: 1,
      },
    });

    for (let i = 0; i < 5; i += 1) {
      const bytes = makeBackupBytes(1024, i + 1);
      const hash = await sha256Hex(bytes);
      expect(
        (
          await h.call(
            makeRequest(`/api/runs/bulk-${i}`, {
              method: "PUT",
              account: "acct-bulk",
              body: { run: makeRun(`bulk-${i}`, { lastSave: { hash } }), revision: 0, requestId: `req-bulk-${i}` },
            }),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await h.call(
            makeRequest(`/api/runs/bulk-${i}/backup`, {
              method: "PUT",
              account: "acct-bulk",
              headers: {
                "X-Backup-Revision": "1",
                "X-Backup-Filename": `bulk-${i}.sav`,
                "X-Backup-Format": "gen4",
                "X-Backup-Encoding": "identity",
                "X-Backup-Original-Bytes": String(bytes.byteLength),
                "X-Backup-Sha256": hash,
              },
              rawBody: bytes,
            }),
          )
        ).status,
      ).toBe(200);
    }

    const delRes = await h.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-bulk",
        headers: { "X-LockeLab-Account": "acct-bulk" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true });

    // Only 1 round of 2 rows ran synchronously; remaining 3 rows are durably pending (`completed_at IS NULL`).
    const pendingRow = h.db.sqlite
      .prepare("SELECT completed_at FROM account_deletions WHERE account_id = 'acct-bulk'")
      .get() as { completed_at: number | null };
    expect(pendingRow.completed_at).toBeNull();
    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM run_backups WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(3);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(3);

    // Remaining runs are already hidden/frozen (purging_at IS NOT NULL).
    const listAfter = await h.call(makeRequest("/api/runs", { method: "GET", account: "acct-bulk" }));
    expect(await listAfter.json()).toEqual({ runs: [] });

    // Two bounded cleanup ticks finish the remaining 3 rows (2 + 1).
    const tick1 = await runCleanupBatch(h.env, h.mockDeleteBackup, {
      now: h.getNow() + 1_000,
      batchSize: 2,
      accountDeleteBatchSize: 2,
    });
    expect(tick1.accountDeletionsProcessed).toBe(1);
    expect(tick1.accountDeletionsCompleted).toBe(0);

    const tick2 = await runCleanupBatch(h.env, h.mockDeleteBackup, {
      now: h.getNow() + 2_000,
      batchSize: 2,
      accountDeleteBatchSize: 2,
    });
    expect(tick2.accountDeletionsProcessed).toBe(1);
    expect(tick2.accountDeletionsCompleted).toBe(1);

    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM run_backups WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM backup_revisions WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").get() as { total_bytes: number }).total_bytes,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").get() as { reserved: number }).reserved,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM run_requests WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM tracker_usage WHERE owner_id = 'acct-bulk'").get() as { n: number }).n,
    ).toBe(0);

    // Part 2: Transient BACKUPS failure during POST /api/account/delete -> cron finishes once BACKUPS recovers.
    let failBackups = true;
    const h2 = createHarness({
      useRealBackups: true,
      depsOverrides: {
        deleteAccountBackupsBatch: async (env, ownerId, batchSize) => {
          if (failBackups) throw new Error("Simulated BACKUPS outage");
          return deleteAccountBackupsBatch(env, ownerId, batchSize);
        },
      },
    });
    const payload = makeBackupBytes(2048, 77);
    const hash = await sha256Hex(payload);
    await h2.call(
      makeRequest("/api/runs/r-outage", {
        method: "PUT",
        account: "acct-outage",
        body: { run: makeRun("r-outage", { lastSave: { hash } }), revision: 0, requestId: "req-outage" },
      }),
    );
    await h2.call(
      makeRequest("/api/runs/r-outage/backup", {
        method: "PUT",
        account: "acct-outage",
        headers: {
          "X-Backup-Revision": "1",
          "X-Backup-Filename": "outage.sav",
          "X-Backup-Format": "gen4",
          "X-Backup-Encoding": "identity",
          "X-Backup-Original-Bytes": String(payload.byteLength),
          "X-Backup-Sha256": hash,
        },
        rawBody: payload,
      }),
    );

    const outageDelRes = await h2.call(
      makeRequest("/api/account/delete", {
        method: "POST",
        account: "acct-outage",
        headers: { "X-LockeLab-Account": "acct-outage" },
        body: { confirm: "DELETE" },
      }),
    );
    expect(outageDelRes.status).toBe(200);
    expect(await outageDelRes.json()).toEqual({ ok: true });

    // Tracker data is already gone, while backup cleanup remains durably pending until BACKUPS recovers.
    expect(
      (h2.db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE owner_id = 'acct-outage'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h2.db.sqlite.prepare("SELECT completed_at FROM account_deletions WHERE account_id = 'acct-outage'").get() as { completed_at: number | null }).completed_at,
    ).toBeNull();
    expect(
      (h2.backupsDb.sqlite.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").get() as { total_bytes: number }).total_bytes,
    ).toBe(payload.byteLength);

    // Cron while BACKUPS is still down records a failure without dropping the durable work item.
    const failedTick = await runCleanupBatch(h2.env, h2.mockDeleteBackup, {
      now: h2.getNow() + 1_000,
      deleteAccountBackupsBatch: h2.deps.deleteAccountBackupsBatch,
    });
    expect(failedTick.accountDeletionsFailed).toBe(1);
    expect(failedTick.accountDeletionsCompleted).toBe(0);

    // BACKUPS recovers -> cron finishes deletion and releases all global quota and headroom.
    failBackups = false;
    const recoveredTick = await runCleanupBatch(h2.env, h2.mockDeleteBackup, {
      now: h2.getNow() + 2_000,
      deleteAccountBackupsBatch: h2.deps.deleteAccountBackupsBatch,
    });
    expect(recoveredTick.accountDeletionsCompleted).toBe(1);
    expect(recoveredTick.accountDeletionsFailed).toBe(0);
    expect(
      (h2.backupsDb.sqlite.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").get() as { total_bytes: number }).total_bytes,
    ).toBe(0);
    expect(
      (h2.backupsDb.sqlite.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").get() as { reserved: number }).reserved,
    ).toBe(0);
  });

  it("prevents racing tracker writes, auth inserts, backup uploads, and stray crashed uploads from resurrecting deleted accounts", async () => {
    const h = createHarness({ useRealBackups: true });
    const bytes = makeBackupBytes(2048, 55);
    const hash = await sha256Hex(bytes);

    await h.call(
      makeRequest("/api/runs/r-race", {
        method: "PUT",
        account: "acct-race",
        body: { run: makeRun("r-race", { lastSave: { hash } }), revision: 0, requestId: "race-init" },
      }),
    );

    // Race 1: Concurrent backup upload that passed getActiveRunForBackup right before account deletion.
    let triggeredAccountDelete = false;
    const racingHandleBackup: WorkerDeps["handleBackup"] = async (req, env, ownerId, runId, acceptedHash) => {
      if (!triggeredAccountDelete && req.method === "PUT") {
        triggeredAccountDelete = true;
        const del = await h.call(
          makeRequest("/api/account/delete", {
            method: "POST",
            account: "acct-race",
            headers: { "X-LockeLab-Account": "acct-race" },
            body: { confirm: "DELETE" },
          }),
        );
        expect(del.status).toBe(200);
      }
      return handleBackup(req, env, ownerId, runId, acceptedHash);
    };
    const hRace = createHarness({
      useRealBackups: true,
      depsOverrides: { handleBackup: racingHandleBackup },
    });
    // Share the same underlying DBs so the racing backup and account delete hit the same databases.
    (hRace.env as { DB: D1Database }).DB = h.env.DB;
    (hRace.env as { BACKUPS: D1Database }).BACKUPS = h.env.BACKUPS;

    const racedBackupRes = await hRace.call(
      makeRequest("/api/runs/r-race/backup", {
        method: "PUT",
        account: "acct-race",
        headers: {
          "X-Backup-Revision": "1",
          "X-Backup-Filename": "race.sav",
          "X-Backup-Format": "gen4",
          "X-Backup-Encoding": "identity",
          "X-Backup-Original-Bytes": String(bytes.byteLength),
          "X-Backup-Sha256": hash,
        },
        rawBody: bytes,
      }),
    );
    expect(racedBackupRes.status).toBe(409);
    expect(await racedBackupRes.json()).toMatchObject({ code: "RUN_REMOVED" });
    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM run_backups WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM backup_revisions WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").get() as { total_bytes: number }).total_bytes,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").get() as { reserved: number }).reserved,
    ).toBe(0);

    // Race 2: Already-authenticated in-flight run create/write after account deletion is blocked by DB triggers.
    const racedPut = await h.call(
      makeRequest("/api/runs/r-zombie", {
        method: "PUT",
        account: "acct-race",
        body: { run: makeRun("r-zombie"), revision: 0, requestId: "race-zombie" },
      }),
    );
    expect(racedPut.status).toBe(401);
    expect(await racedPut.json()).toMatchObject({ code: "ACCOUNT_DELETED" });
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM run_requests WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM tracker_usage WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);

    // Race 3: In-flight auth session / identity / OAuth state inserts for the deleted account are blocked.
    h.db.sqlite.prepare("INSERT INTO accounts (id) VALUES ('acct-race')").run();
    expect(() =>
      h.db.sqlite
        .prepare(
          `INSERT INTO auth_sessions (token_hash, account_id, created_at, authenticated_at, last_seen_at, expires_at, revoked_at)
           VALUES (?, 'acct-race', 100, 100, 100, 200, NULL)`,
        )
        .run("a".repeat(64)),
    ).toThrow(/ACCOUNT_DELETED/);
    expect(() =>
      h.db.sqlite
        .prepare(
          `INSERT INTO auth_identities (provider, provider_user_id, account_id, created_at)
           VALUES ('google', 'g-race', 'acct-race', 100)`,
        )
        .run(),
    ).toThrow(/ACCOUNT_DELETED/);
    expect(() =>
      h.db.sqlite
        .prepare(
          `INSERT INTO auth_oauth_states (state_hash, browser_binding_hash, provider, intent, account_id, code_verifier, nonce, return_to, created_at, expires_at)
           VALUES (?, ?, 'github', 'link', 'acct-race', ?, NULL, '/', 100, 200)`,
        )
        .run("b".repeat(64), "c".repeat(64), "v".repeat(48)),
    ).toThrow(/ACCOUNT_DELETED/);
    h.db.sqlite.prepare("DELETE FROM accounts WHERE id = 'acct-race'").run();

    // Race 4: Stray backup left by an isolate crash right before post-upload deleteBackup is swept on tombstone expiry.
    const strayUpload = await handleBackup(
      makeRequest("/api/runs/r-stray/backup", {
        method: "PUT",
        headers: {
          "X-Backup-Revision": "1",
          "X-Backup-Filename": "stray.sav",
          "X-Backup-Format": "gen4",
          "X-Backup-Encoding": "identity",
          "X-Backup-Original-Bytes": String(bytes.byteLength),
          "X-Backup-Sha256": hash,
        },
        rawBody: bytes,
      }),
      h.env,
      "acct-race",
      "r-stray",
      hash,
    );
    expect(strayUpload.status).toBe(200);

    // Advance past tombstone grace window -> final sweep removes stray backup, releases quota, and prunes tombstone.
    const sweep = await runCleanupBatch(h.env, h.mockDeleteBackup, {
      now: h.getNow() + ACCOUNT_DELETION_TOMBSTONE_TTL_MS + 1,
    });
    expect(sweep.prunedAccountDeletions).toBe(1);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT COUNT(*) AS n FROM run_backups WHERE owner_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT total_bytes FROM backup_global_usage WHERE id = 1").get() as { total_bytes: number }).total_bytes,
    ).toBe(0);
    expect(
      (h.backupsDb.sqlite.prepare("SELECT reserved FROM backup_overhead WHERE id = 1").get() as { reserved: number }).reserved,
    ).toBe(0);
    expect(
      (h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM account_deletions WHERE account_id = 'acct-race'").get() as { n: number }).n,
    ).toBe(0);

    // Race 5: Concurrent double POST /api/account/delete converges cleanly without errors.
    const hDouble = createHarness({ useRealBackups: true });
    await hDouble.call(
      makeRequest("/api/runs/r-dbl", {
        method: "PUT",
        account: "acct-dbl",
        body: { run: makeRun("r-dbl"), revision: 0, requestId: "dbl-1" },
      }),
    );
    const [d1, d2] = await Promise.all([
      hDouble.call(
        makeRequest("/api/account/delete", {
          method: "POST",
          account: "acct-dbl",
          headers: { "X-LockeLab-Account": "acct-dbl" },
          body: { confirm: "DELETE" },
        }),
      ),
      hDouble.call(
        makeRequest("/api/account/delete", {
          method: "POST",
          account: "acct-dbl",
          headers: { "X-LockeLab-Account": "acct-dbl" },
          body: { confirm: "DELETE" },
        }),
      ),
    ]);
    expect(d1.status).toBe(200);
    expect(d2.status).toBe(200);
    expect(await d1.json()).toEqual({ ok: true });
    expect(await d2.json()).toEqual({ ok: true });
  });
});

describe("Deployment isolation and static config guards", () => {
  it("isolates preview D1 databases and restricts production cloud access to lockelab.app", () => {
    const raw = readFileSync(path.join(APP_ROOT, "wrangler.jsonc"), "utf8");
    const stripped = raw.replace(/^\s*\/\/.*$/gm, "");
    const config = JSON.parse(stripped) as {
      main?: string;
      assets?: { binding?: string; run_worker_first?: string[] | boolean };
      vars?: Record<string, string>;
      d1_databases?: Array<{ binding: string; database_name?: string; database_id?: string; migrations_dir?: string }>;
      triggers?: { crons?: string[] };
      previews?: {
        vars?: Record<string, string>;
        d1_databases?: Array<{ binding: string; database_name?: string; database_id?: string; migrations_dir?: string }>;
      };
      env?: {
        preview?: {
          d1_databases?: Array<{ binding: string; database_name?: string; database_id?: string }>;
        };
      };
    };

    expect(config.main).toBe("./worker/index.ts");
    expect(config.assets?.binding).toBe("ASSETS");
    expect(config.assets?.run_worker_first).toContain("/api/*");
    expect(config.triggers?.crons?.length).toBeGreaterThan(0);

    expect(config.vars).toMatchObject({
      APP_ORIGIN: "https://lockelab.app", RESTRICT_TO_APP_ORIGIN: "true",
      CLOUD_ENABLED: "true", AUTH_ENABLED: "true", WRITES_ENABLED: "true", BACKUPS_ENABLED: "true",
    });

    const prodDbs = config.d1_databases ?? [];
    expect(prodDbs.map((d) => d.binding).sort()).toEqual(["BACKUPS", "DB"]);
    const prodNames = new Set(prodDbs.map((d) => d.database_name).filter(Boolean));
    const prodDirs = new Set(prodDbs.map((d) => d.migrations_dir).filter(Boolean));
    expect(prodDirs.size).toBe(2);

    for (const previewDbs of [config.previews?.d1_databases ?? [], config.env?.preview?.d1_databases ?? []]) {
      expect(previewDbs.map((d) => d.binding).sort()).toEqual(["BACKUPS", "DB"]);
      for (const db of previewDbs) {
        expect(db.database_name).toBeTruthy();
        expect(prodNames.has(db.database_name)).toBe(false);
      }
    }
  });

  it("restricts external images and service worker fetches to the sprite directories", () => {
    const headers = readFileSync(path.join(APP_ROOT, "public/_headers"), "utf8");
    const policy = headers.split("\n").find(line => line.includes("Content-Security-Policy:"))!;
    expect(policy.length).toBeLessThanOrEqual(2000);
    const sprites = [
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/",
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/",
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/",
      "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen7x/regular/",
      "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen8/regular/",
      "https://play.pokemonshowdown.com/sprites/trainers/",
      "https://archives.bulbagarden.net/media/upload/",
    ];
    for (const directive of ["img-src", "connect-src"]) {
      const sources = policy.split(";").find(part => part.trim().startsWith(directive + " "));
      expect(sources?.trim().split(/\s+/).slice(1).sort()).toEqual([
        "'self'", ...(directive === "img-src" ? ["data:", "blob:"] : ["https://cloudflareinsights.com"]), ...sprites,
      ].sort());
    }
  });

  it("allows only Cloudflare Web Analytics beyond the app's own scripts", () => {
    const headers = readFileSync(path.join(APP_ROOT, "public/_headers"), "utf8");
    const policy = headers.split("\n").find(line => line.includes("Content-Security-Policy:"))!;
    const scripts = policy.split(";").find(part => part.trim().startsWith("script-src "))!.trim().split(/\s+/).slice(1);
    expect(scripts).toEqual(["'self'", "https://static.cloudflareinsights.com", expect.stringMatching(/^'sha256-[A-Za-z0-9+/]{43}='$/)]);
  });

  it("excludes /api/* from Workbox navigation fallback and response caching", () => {
    const viteConfig = readFileSync(path.join(APP_ROOT, "vite.config.ts"), "utf8");
    expect(viteConfig).toContain("/^\\/api(\\/|$)/");
    expect(viteConfig).toContain('handler: "NetworkOnly"');
  });

  it("keeps a production Worker for secrets while the guest build has no cloud access", () => {
    const config = JSON.parse(readFileSync(path.join(APP_ROOT, "wrangler.static.jsonc"), "utf8")
      .replace(/^\s*\/\/.*$/gm, ""));
    expect(config.main).toBe("./worker/index.ts");
    expect(config.assets).toMatchObject({ binding: "ASSETS", run_worker_first: ["/api", "/api/*"] });
    expect(config.vars).toMatchObject({
      APP_ORIGIN: "https://lockelab.app",
      CLOUD_ENABLED: "false", AUTH_ENABLED: "false", WRITES_ENABLED: "false", BACKUPS_ENABLED: "false",
    });
    const production = JSON.parse(readFileSync(path.join(APP_ROOT, "wrangler.jsonc"), "utf8")
      .replace(/^\s*\/\/.*$/gm, ""));
    expect(config.d1_databases).toEqual(production.d1_databases);
    for (const db of config.d1_databases) expect(db.database_id).toBeTruthy();
    expect(config.triggers).toBeUndefined();
  });

  it("keeps dev preview migrations and Worker bindings isolated from production", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "lockelab-preview-"));
    try {
      copyFileSync(path.join(APP_ROOT, "wrangler.jsonc"), path.join(cwd, "wrangler.jsonc"));
      const ids = new Set<string>();
      const namespaces = new Set<string>();
      execFileSync(process.execPath, [path.join(APP_ROOT, "scripts/deploy_config.mjs"), "dev"], { cwd });
      const config = JSON.parse(readFileSync(path.join(cwd, "wrangler.dev.generated.json"), "utf8"));
      expect(config.assets.run_worker_first).toEqual(["/api", "/api/*"]);
      expect(config.observability).toMatchObject({
        enabled: true,
        logs: { enabled: true, head_sampling_rate: 1 },
        traces: { enabled: true, head_sampling_rate: 0.1 },
      });
      expect(config.previews.vars.RESTRICT_TO_APP_ORIGIN).toBeUndefined();
      expect(config.previews.vars).toMatchObject({
        APP_ORIGIN: "https://dev.lockelab.app",
        CLOUD_ENABLED: "true", AUTH_ENABLED: "true", WRITES_ENABLED: "true", BACKUPS_ENABLED: "true",
      });
      for (const limits of [config.ratelimits, config.previews.ratelimits]) {
        expect(limits).toMatchObject([
          { name: "API_IP_LIMIT", simple: { limit: 300, period: 60 } },
          { name: "ACCOUNT_WRITE_LIMIT", simple: { limit: 30, period: 60 } },
        ]);
        for (const binding of limits) namespaces.add(binding.namespace_id);
      }
      const databases = config.previews.d1_databases;
      expect(databases).toEqual(config.env.preview.d1_databases);
      expect(databases).toEqual(expect.arrayContaining([
        expect.objectContaining({ binding: "DB", database_name: "lockelab-db-preview" }),
        expect.objectContaining({ binding: "BACKUPS", database_name: "lockelab-backups-preview" }),
      ]));
      for (const db of [...databases, ...config.d1_databases]) ids.add(db.database_id);
      expect(ids.size).toBe(4);
      expect(namespaces.size).toBe(4);
    } finally {
      rmSync(cwd, { recursive: true });
    }
  });

  it("normalizes uppercase and padded X-Backup-Sha256 headers when gating backup uploads", async () => {
    const h = createHarness({ useRealBackups: true });
    const raw = new Uint8Array(64).fill(7);
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", raw)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    const run = makeRun("r-hash", { lastSave: { hash: digest, byteLength: raw.byteLength, fileName: "plat.sav" } });
    const putRunRes = await h.call(makeRequest("/api/runs/r-hash", {
      method: "PUT",
      account: "acct-1",
      body: { run, revision: 0, requestId: "req-hash-1" },
    }));
    expect(putRunRes.status).toBe(200);

    const backupRes = await h.call(makeRequest("/api/runs/r-hash/backup", {
      method: "PUT",
      account: "acct-1",
      rawBody: raw,
      headers: {
        "X-Backup-Revision": "1",
        "X-Backup-Filename": "plat.sav",
        "X-Backup-Format": "gen4-sav",
        "X-Backup-Encoding": "identity",
        "X-Backup-Original-Bytes": String(raw.byteLength),
        "X-Backup-Sha256": `  ${digest.toUpperCase()}  `,
      },
    }));
    expect(backupRes.status).toBe(200);
  });

  it("isolates preview deploy credentials and applies migrations before deploying in GitHub Actions", () => {
    const workflow = readFileSync(path.join(REPO_ROOT, ".github/workflows/deploy.yml"), "utf8");
    expect(workflow).toContain("environment: production");
    expect(workflow).toContain("environment: preview");
    expect(workflow).toContain("CLOUDFLARE_PREVIEW_API_TOKEN");
    const [beforePreview, preview] = workflow.split("  deploy-preview:");
    const production = beforePreview.split("  deploy-production:")[1]!;
    expect(preview).toContain("github.ref == 'refs/heads/dev'");
    expect(production).toContain("github.ref == 'refs/heads/main'");
    expect(preview).not.toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(production).not.toContain("CLOUDFLARE_PREVIEW_");
    expect(workflow).toContain("push:\n    branches: [main, dev]");
    expect(preview).not.toContain("refs/heads/test");
    expect(preview).toContain("github.event_name != 'pull_request'");
    expect(preview).toContain("PREVIEW_NAME: ${{ github.ref_name }}");
    expect(preview).toContain('node scripts/deploy_config.mjs "$PREVIEW_NAME"');
    expect(preview).toContain('config="wrangler.${PREVIEW_NAME}.generated.json"');
    expect(preview).toContain("'.previews.vars.CLOUD_ENABLED'");
    expect(preview).toContain('preview secret list --name "$PREVIEW_NAME"');
    expect(preview).not.toContain("wrangler.static.jsonc");
    for (const [job, target, publish] of [
      [production, "", "deploy"],
      [preview!, " --env preview", 'preview --name "$PREVIEW_NAME" --config "$config"'],
    ] as const) {
      const cli = "node node_modules/wrangler/bin/wrangler.js ";
      const start = job.indexOf(cli + publish);
      expect(start).toBeGreaterThan(0);
      expect(job).toContain("actions/download-artifact@");
      for (const binding of ["DB", "BACKUPS"]) {
        const migration = job.indexOf(cli + "d1 migrations apply " + binding + " --remote" + target + " --force");
        expect(migration).toBeGreaterThan(0);
        expect(migration).toBeLessThan(start);
        if (job === production) {
          expect(migration).toBeLessThan(job.lastIndexOf('if [ "$VITE_CLOUD_ENABLED" = true ]'));
        }
      }
    }
  });
});
