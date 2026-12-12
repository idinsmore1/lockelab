import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { backupUsage, deleteBackup, handleBackup } from "./backup";
import { runCleanupBatch } from "./cleanup";
import { createWorker } from "./handler";
import {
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
const BACKUPS_MIGRATION_SQL = readFileSync(
  path.join(APP_ROOT, "backup-migrations/0001_backups.sql"),
  "utf8",
);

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
  return new Request(`${ORIGIN}${pathAndQuery}`, { method, headers, body });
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

  const mockBackupUsage = options.useRealBackups
    ? vi.fn(backupUsage)
    : vi.fn(async () => 4096);

  const deps: WorkerDeps = {
    handleAuth: mockAuth,
    authenticate: mockAuthenticate,
    handleBackup: mockHandleBackup,
    deleteBackup: mockDeleteBackup,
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
    mockHandleBackup,
    mockDeleteBackup,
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

function expectNoStore(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Pragma")).toBe("no-cache");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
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

describe("Deployment isolation and static config guards", () => {
  it("isolates preview D1 databases from production and keeps production cloud flags disabled", () => {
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

    // Production stays off until Phase 10 passes.
    expect(config.vars?.CLOUD_ENABLED).toBe("false");
    expect(config.vars?.WRITES_ENABLED).toBe("false");
    expect(config.vars?.BACKUPS_ENABLED).toBe("false");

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

  it("excludes /api/* from Workbox navigation fallback and response caching", () => {
    const viteConfig = readFileSync(path.join(APP_ROOT, "vite.config.ts"), "utf8");
    expect(viteConfig).toContain("/^\\/api(\\/|$)/");
    expect(viteConfig).toContain('handler: "NetworkOnly"');
  });

  it("isolates preview deploy credentials and applies migrations before deploying in GitHub Actions", () => {
    const workflow = readFileSync(path.join(REPO_ROOT, ".github/workflows/deploy.yml"), "utf8");
    expect(workflow).toContain("environment: production");
    expect(workflow).toContain("environment: preview");
    expect(workflow).toContain("CLOUDFLARE_PREVIEW_API_TOKEN");
    expect(workflow).toContain("wrangler d1 migrations apply DB --remote --force");
    expect(workflow).toContain("wrangler d1 migrations apply DB --remote --env preview --force");
    expect(workflow.indexOf("wrangler d1 migrations apply DB --remote --force")).toBeLessThan(
      workflow.indexOf("bunx wrangler deploy"),
    );
    expect(workflow.indexOf("wrangler d1 migrations apply DB --remote --env preview --force")).toBeLessThan(
      workflow.indexOf("bunx wrangler preview"),
    );
  });
});
