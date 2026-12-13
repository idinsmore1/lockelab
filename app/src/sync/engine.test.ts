import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EncounterRecord, RunState } from "../types/run";
import { RUN_RECORDS_STORE, resetDefaultSyncDb } from "./db";
import {
  ACCOUNT_HEADER,
  SyncConflictResolutionError,
  SyncHttpError,
  deleteSynced,
  enroll,
  loadEnrolled,
  purgeSynced,
  resolveConflict,
  restoreSynced,
  saveEdits,
  syncRuns,
  unenroll,
} from "./engine";

function createMockIdbFactory(): { factory: IDBFactory } {
  const databases = new Map<
    string,
    {
      version: number;
      stores: Map<
        string,
        {
          keyPath: string | string[];
          indexes: Map<string, string>;
          rows: Map<string, unknown>;
        }
      >;
    }
  >();

  const encodeKey = (key: unknown): string => JSON.stringify(key);
  const extractKey = (record: unknown, keyPath: string | string[]): unknown => {
    const obj = record as Record<string, unknown>;
    return Array.isArray(keyPath) ? keyPath.map((k) => obj[k]) : obj[keyPath];
  };
  const makeRequest = <T>(): { req: IDBRequest<T>; succeed: (val: T) => void } => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    return {
      req: req as unknown as IDBRequest<T>,
      succeed(val: T) {
        req.result = val;
        queueMicrotask(() => (req.onsuccess as ((ev: Event) => void) | null)?.({} as Event));
      },
    };
  };

  const factory = {
    open(name: string, version = 1): IDBOpenDBRequest {
      let dbEntry = databases.get(name);
      const needsUpgrade = !dbEntry || dbEntry.version < version;
      if (!dbEntry) {
        dbEntry = { version, stores: new Map() };
        databases.set(name, dbEntry);
      }
      const dbObj: Record<string, unknown> = {
        name,
        version: dbEntry.version,
        onversionchange: null,
        onclose: null,
        objectStoreNames: { contains: (s: string) => dbEntry!.stores.has(s) },
        createObjectStore(storeName: string, opts?: { keyPath?: string | string[] }) {
          const storeEntry = {
            keyPath: opts?.keyPath ?? "id",
            indexes: new Map<string, string>(),
            rows: new Map<string, unknown>(),
          };
          dbEntry!.stores.set(storeName, storeEntry);
          return {
            createIndex(indexName: string, keyPath: string) {
              storeEntry.indexes.set(indexName, keyPath);
              return {};
            },
          };
        },
        transaction(storeName: string) {
          const storeEntry = dbEntry!.stores.get(storeName)!;
          const txObj: Record<string, unknown> = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                get(key: unknown) {
                  const { req, succeed } = makeRequest<unknown>();
                  const raw = storeEntry.rows.get(encodeKey(key));
                  succeed(raw !== undefined ? structuredClone(raw) : undefined);
                  return req;
                },
                put(value: unknown) {
                  const { req, succeed } = makeRequest<unknown>();
                  const key = extractKey(value, storeEntry.keyPath);
                  storeEntry.rows.set(encodeKey(key), structuredClone(value));
                  succeed(key);
                  return req;
                },
                delete(key: unknown) {
                  const { req, succeed } = makeRequest<undefined>();
                  storeEntry.rows.delete(encodeKey(key));
                  succeed(undefined);
                  return req;
                },
                index(indexName: string) {
                  const indexKeyPath = storeEntry.indexes.get(indexName)!;
                  return {
                    getAll(query: unknown) {
                      const { req, succeed } = makeRequest<unknown[]>();
                      const matches: unknown[] = [];
                      for (const row of storeEntry.rows.values()) {
                        if ((row as Record<string, unknown>)[indexKeyPath] === query) {
                          matches.push(structuredClone(row));
                        }
                      }
                      succeed(matches);
                      return req;
                    },
                  };
                },
              };
            },
          };
          setTimeout(() => (txObj.oncomplete as ((ev: Event) => void) | null)?.({} as Event), 0);
          return txObj;
        },
        close() {
          (dbObj.onclose as ((ev: Event) => void) | null)?.({} as Event);
        },
      };
      const openReq: Record<string, unknown> = {
        result: dbObj,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (needsUpgrade) {
          dbEntry!.version = version;
          dbObj.version = version;
          (openReq.onupgradeneeded as ((ev: Event) => void) | null)?.({} as Event);
        }
        (openReq.onsuccess as ((ev: Event) => void) | null)?.({} as Event);
      });
      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  void RUN_RECORDS_STORE;
  return { factory };
}

function makeEncounter(overrides: Partial<EncounterRecord> = {}): EncounterRecord {
  return {
    locationId: "route-1",
    outcome: "caught",
    pokemonSlug: "pidgey",
    nickname: "Pip",
    level: 5,
    status: "party",
    deathNote: "",
    caughtAt: "2026-01-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeRun(id: string, overrides: Partial<RunState> = {}): RunState {
  return {
    id,
    name: `Run ${id}`,
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: ["first-encounter"],
    encounters: {},
    beatenTrainers: {},
    ...overrides,
  };
}

interface ServerRow {
  run: RunState;
  revision: number;
  deletedAt: number | null;
  acceptedHash: string | null;
  requestRevisions: Map<string, number>;
}

/**
 * Stateful mock implementing the exact Worker `/api/runs` HTTP contract:
 * - Account isolation via `X-LockeLab-Account`
 * - `GET /api/runs` (including recoverable soft-deleted runs)
 * - `GET /api/runs/:id`
 * - `PUT /api/runs/:id` (`revision: 0` create-only, conditional updates, requestId dedup, 409 stale)
 * - `DELETE /api/runs/:id` (soft delete with 7-day retention)
 * - `POST /api/runs/:id/restore` & `POST /api/runs/:id/purge`
 */
function createMockCloudServer() {
  const accounts = new Map<string, Map<string, ServerRow>>();
  const requests: Array<{
    method: string;
    url: string;
    accountHeader: string | null;
    credentials: RequestCredentials | undefined;
    body: unknown;
  }> = [];

  let nowMs = 1_700_000_000_000;
  let forceOffline = false;
  let dropResponseAfterCommit = false;
  let returnHtmlFallback = false;
  let onBeforeRequest:
    | ((info: { method: string; url: string; body: unknown }) => Promise<void> | void)
    | null = null;

  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

  const getAccountMap = (accountId: string): Map<string, ServerRow> => {
    let map = accounts.get(accountId);
    if (!map) {
      map = new Map();
      accounts.set(accountId, map);
    }
    return map;
  };

  const jsonRes = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const accountHeader = headers.get(ACCOUNT_HEADER);
    const parsedBody = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

    requests.push({
      method,
      url,
      accountHeader,
      credentials: init?.credentials,
      body: parsedBody,
    });

    if (init?.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }

    if (onBeforeRequest) {
      await onBeforeRequest({ method, url, body: parsedBody });
    }

    if (init?.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }

    if (forceOffline) {
      throw new TypeError("Failed to fetch");
    }

    if (returnHtmlFallback) {
      return new Response("<!doctype html><html><body>LockeLab</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (!accountHeader) {
      return jsonRes(401, { error: "Missing account header" });
    }

    const store = getAccountMap(accountHeader);

    // Enforce 7-day expiry automatically on access.
    const isExpired = (row: ServerRow): boolean =>
      row.deletedAt !== null && nowMs - row.deletedAt >= SEVEN_DAYS_MS;

    // GET /api/runs
    if (method === "GET" && url === "/api/runs") {
      const runs = [];
      for (const [id, row] of store.entries()) {
        if (isExpired(row)) {
          store.delete(id);
          continue;
        }
        runs.push({
          id,
          revision: row.revision,
          deletedAt: row.deletedAt,
          acceptedHash: row.acceptedHash,
        });
      }
      return jsonRes(200, { runs });
    }

    // Match /api/runs/:id(/restore|/purge)?
    const match = /^\/api\/runs\/([^/]+?)(?:\/(restore|purge))?$/.exec(url);
    if (!match) {
      return jsonRes(404, { error: "Unknown route" });
    }
    const id = decodeURIComponent(match[1]);
    const subAction = match[2];
    const existing = store.get(id);
    if (existing && isExpired(existing)) {
      store.delete(id);
    }
    const row = store.get(id);

    // GET /api/runs/:id
    if (method === "GET" && !subAction) {
      if (!row || row.deletedAt !== null) {
        return jsonRes(row ? 410 : 404, {
          error: "Not found",
          deletedAt: row?.deletedAt ?? null,
          revision: row?.revision,
        });
      }
      return jsonRes(200, { run: structuredClone(row.run), revision: row.revision });
    }

    // PUT /api/runs/:id
    if (method === "PUT" && !subAction) {
      const { run, revision, requestId } = parsedBody as {
        run: RunState;
        revision: number;
        requestId: string;
      };
      if (row && row.requestRevisions.has(requestId)) {
        return jsonRes(200, { revision: row.requestRevisions.get(requestId)! });
      }
      if (revision === 0) {
        // Create-only!
        if (row) {
          return jsonRes(409, {
            error: "Run already exists",
            revision: row.revision,
            deletedAt: row.deletedAt,
          });
        }
        const created: ServerRow = {
          run: structuredClone(run),
          revision: 1,
          deletedAt: null,
          acceptedHash: null,
          requestRevisions: new Map([[requestId, 1]]),
        };
        store.set(id, created);
        if (dropResponseAfterCommit) {
          dropResponseAfterCommit = false;
          throw new TypeError("Network dropped after server commit");
        }
        return jsonRes(200, { revision: 1 });
      }

      if (!row) {
        return jsonRes(404, { error: "Run not found" });
      }
      if (row.deletedAt !== null) {
        return jsonRes(410, {
          error: "Run is deleted",
          revision: row.revision,
          deletedAt: row.deletedAt,
        });
      }
      if (row.revision !== revision) {
        return jsonRes(409, { error: "Stale revision", revision: row.revision, deletedAt: null });
      }
      row.run = structuredClone(run);
      row.revision += 1;
      row.requestRevisions.set(requestId, row.revision);
      if (dropResponseAfterCommit) {
        dropResponseAfterCommit = false;
        throw new TypeError("Network dropped after server commit");
      }
      return jsonRes(200, { revision: row.revision });
    }

    // DELETE /api/runs/:id (soft delete)
    if (method === "DELETE" && !subAction) {
      const { revision, requestId } = parsedBody as { revision: number; requestId: string };
      if (!row) return jsonRes(404, { error: "Not found" });
      if (row.requestRevisions.has(requestId)) {
        return jsonRes(200, { revision: row.requestRevisions.get(requestId)!, deletedAt: row.deletedAt });
      }
      if (row.deletedAt !== null) {
        return jsonRes(409, { error: "Already deleted", revision: row.revision, deletedAt: row.deletedAt });
      }
      if (row.revision !== revision) {
        return jsonRes(409, { error: "Stale revision", revision: row.revision, deletedAt: null });
      }
      row.deletedAt = nowMs;
      row.revision += 1;
      row.requestRevisions.set(requestId, row.revision);
      return jsonRes(200, { revision: row.revision, deletedAt: row.deletedAt });
    }

    // POST /api/runs/:id/restore
    if (method === "POST" && subAction === "restore") {
      const { revision, requestId } = parsedBody as { revision: number; requestId: string };
      if (!row) return jsonRes(410, { error: "Run expired or not found" });
      if (row.requestRevisions.has(requestId)) {
        return jsonRes(200, { revision: row.requestRevisions.get(requestId)! });
      }
      if (row.deletedAt === null) {
        return jsonRes(409, { error: "Not deleted", revision: row.revision });
      }
      if (row.revision !== revision) {
        return jsonRes(409, { error: "Stale revision", revision: row.revision, deletedAt: row.deletedAt });
      }
      row.deletedAt = null;
      row.revision += 1;
      row.requestRevisions.set(requestId, row.revision);
      return jsonRes(200, { revision: row.revision });
    }

    // POST /api/runs/:id/purge
    if (method === "POST" && subAction === "purge") {
      const { revision } = parsedBody as { revision: number; requestId: string };
      if (!row) return jsonRes(404, { error: "Not found" });
      if (row.revision !== revision) {
        return jsonRes(409, { error: "Stale revision", revision: row.revision });
      }
      const nextRev = row.revision + 1;
      store.delete(id);
      return jsonRes(200, { revision: nextRev });
    }

    return jsonRes(400, { error: "Unhandled route" });
  });

  return {
    fetchMock,
    requests,
    getRow: (accountId: string, id: string) => accounts.get(accountId)?.get(id) ?? null,
    seedRow: (accountId: string, run: RunState, revision = 1, deletedAt: number | null = null) => {
      getAccountMap(accountId).set(run.id, {
        run: structuredClone(run),
        revision,
        deletedAt,
        acceptedHash: null,
        requestRevisions: new Map(),
      });
    },
    advanceTimeMs: (deltaMs: number) => {
      nowMs += deltaMs;
    },
    setOffline: (val: boolean) => {
      forceOffline = val;
    },
    setDropResponseAfterCommit: (val: boolean) => {
      dropResponseAfterCommit = val;
    },
    setReturnHtmlFallback: (val: boolean) => {
      returnHtmlFallback = val;
    },
    setOnBeforeRequest: (
      fn: ((info: { method: string; url: string; body: unknown }) => Promise<void> | void) | null,
    ) => {
      onBeforeRequest = fn;
    },
  };
}

describe("Phase 7 offline sync engine", () => {
  let server: ReturnType<typeof createMockCloudServer>;
  let idbMock: ReturnType<typeof createMockIdbFactory>;

  beforeEach(() => {
    server = createMockCloudServer();
    idbMock = createMockIdbFactory();
    vi.stubGlobal("fetch", server.fetchMock);
    vi.stubGlobal("indexedDB", idbMock.factory);
    resetDefaultSyncDb();
  });

  afterEach(() => {
    resetDefaultSyncDb();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reuses only a confirmed list for the same account and still uploads local edits on 304", async () => {
    const run = makeRun("etag");
    server.seedRow("owner", run);
    const tag = 'W/"runs1-1234567890ABCDEF1234567890ABCDEF-0"';
    const seen: Array<string | null> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url !== "/api/runs") return server.fetchMock(url, init);
      const headers = new Headers(init.headers);
      const validator = headers.get("If-None-Match");
      seen.push(validator);
      if (validator) return new Response(null, { status: 304, headers: { ETag: tag } });
      const response = await server.fetchMock(url, init);
      response.headers.set("ETag", tag);
      return response;
    });
    await syncRuns("owner", []);
    const unchanged = await syncRuns("owner", []);
    expect(unchanged.runs).toEqual([run]);
    await syncRuns("owner", [{ ...run, name: "Edited offline" }]);
    expect(server.getRow("owner", run.id)?.run.name).toBe("Edited offline");
    await syncRuns("owner", []);
    expect((await syncRuns("other", [])).runs).toEqual([]);
    expect(seen).toEqual([null, tag, tag, null, null]);
  });

  it("refetches once when a 304 loses its validator and never treats a failed refresh as an empty list", async () => {
    server.seedRow("owner", makeRun("one"));
    const seen: Array<string | null> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url !== "/api/runs") return server.fetchMock(url, init);
      const validator = new Headers(init.headers).get("If-None-Match");
      seen.push(validator);
      if (validator) return new Response(null, { status: 304 });
      const response = await server.fetchMock(url, init);
      response.headers.set("ETag", '"version"');
      return response;
    });
    await syncRuns("owner", []);
    server.seedRow("owner", makeRun("two"));
    expect((await syncRuns("owner", [])).runs.map(r => r.id).sort()).toEqual(["one", "two"]);
    expect(seen).toEqual([null, '"version"', null]);
    server.setOffline(true);
    await expect(syncRuns("owner", [])).rejects.toThrow();
    expect(await loadEnrolled("owner")).toHaveLength(2);
  });

  it("enrolls explicitly, never uploads or returns non-enrolled runs, and sends X-LockeLab-Account on all requests", async () => {
    const enrolledRun = makeRun("run-enrolled");
    const localOnlyRun = makeRun("run-local-only");

    await enroll("acct-1", enrolledRun);

    // saveEdits must only persist currently enrolled runs.
    const editedEnrolled = { ...enrolledRun, name: "Edited Enrolled" };
    const editedLocalOnly = { ...localOnlyRun, name: "Edited Local Only" };
    await saveEdits("acct-1", [editedEnrolled, editedLocalOnly]);

    const loaded = await loadEnrolled("acct-1");
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("run-enrolled");
    expect(loaded[0].name).toBe("Edited Enrolled");

    // syncRuns must upload ONLY enrolledRun (PUT rev 0), ignore localOnlyRun, and return ONLY enrolled runs.
    const ac = new AbortController();
    const res = await syncRuns("acct-1", [editedEnrolled, editedLocalOnly], ac.signal);

    expect(res.conflicts).toEqual([]);
    expect(res.deleted).toEqual([]);
    expect(res.runs.map((r) => r.id)).toEqual(["run-enrolled"]);
    expect(res.runs[0].name).toBe("Edited Enrolled");
    expect(server.getRow("acct-1", "run-enrolled")?.revision).toBe(1);
    expect(server.getRow("acct-1", "run-local-only")).toBeNull();

    // Every HTTP request must carry X-LockeLab-Account and same-origin credentials.
    expect(server.requests.length).toBeGreaterThanOrEqual(2);
    for (const req of server.requests) {
      expect(req.accountHeader).toBe("acct-1");
      expect(req.credentials).toBe("same-origin");
    }
    const putReq = server.requests.find((r) => r.method === "PUT");
    expect(putReq?.url).toBe("/api/runs/run-enrolled");
    expect((putReq?.body as { revision: number; requestId: string }).revision).toBe(0);
    expect(typeof (putReq?.body as { requestId: string }).requestId).toBe("string");
  });

  it("isolates persisted offline edits by accountId and survives simulated browser reloads", async () => {
    const runA = makeRun("shared-id", { name: "Account A Version" });
    const runB = makeRun("shared-id", { name: "Account B Version" });

    await enroll("acct-a", runA);
    await enroll("acct-b", runB);
    await saveEdits("acct-a", [{ ...runA, name: "Account A Offline Edit" }]);

    // Simulate page reload by closing/resetting the cached SyncDb connection against the same IDB.
    resetDefaultSyncDb();

    expect((await loadEnrolled("acct-a"))[0].name).toBe("Account A Offline Edit");
    expect((await loadEnrolled("acct-b"))[0].name).toBe("Account B Version");
  });

  it("stops syncing after unenroll and does not re-download the unenrolled run", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(1);

    await unenroll("acct-1", "run-1");
    expect(await loadEnrolled("acct-1")).toEqual([]);

    // Edits after unenroll are ignored and not pushed; server run is not re-pulled.
    const edited = { ...run, name: "Local Only Now" };
    await saveEdits("acct-1", [edited]);
    const res = await syncRuns("acct-1", [edited], new AbortController().signal);
    expect(res.runs).toEqual([]);
    expect(server.getRow("acct-1", "run-1")?.run.name).toBe("Run run-1");
  });

  it("merges independent offline edits from two devices (catch on desktop + death note on phone)", async () => {
    const starter = makeEncounter({
      locationId: "__starter__",
      pokemonSlug: "chimchar",
      nickname: "Blaze",
      status: "party",
      caughtAt: "2026-01-01T01:00:00.000Z",
    });
    const initial = makeRun("run-1", {
      encounters: { __starter__: starter },
      partyOrder: ["__starter__"],
    });

    // Device A (idbMock) enrolls & syncs rev 1.
    await enroll("acct-1", initial);
    await syncRuns("acct-1", [initial], new AbortController().signal);

    // Device B (separate browser profile -> separate IDB) pulls rev 1.
    const idbDeviceB = createMockIdbFactory();
    vi.stubGlobal("indexedDB", idbDeviceB.factory);
    resetDefaultSyncDb();

    const pulledB = await syncRuns("acct-1", [], new AbortController().signal);
    expect(pulledB.runs).toHaveLength(1);

    // Device B goes offline and records a death note on starter.
    const phoneEdited: RunState = {
      ...pulledB.runs[0],
      encounters: {
        __starter__: { ...starter, status: "dead", deathNote: "Died to Mars's Purugly" },
      },
      partyOrder: [],
    };
    await saveEdits("acct-1", [phoneEdited]);

    // Meanwhile Device A adds a catch on route-202 and syncs online -> server advances to rev 2!
    vi.stubGlobal("indexedDB", idbMock.factory);
    resetDefaultSyncDb();
    const desktopCatch = makeEncounter({
      locationId: "route-202",
      pokemonSlug: "shinx",
      nickname: "Spark",
      status: "party",
      caughtAt: "2026-01-01T03:00:00.000Z",
    });
    const desktopEdited: RunState = {
      ...initial,
      encounters: { __starter__: starter, "route-202": desktopCatch },
      partyOrder: ["__starter__", "route-202"],
    };
    const resA1 = await syncRuns("acct-1", [desktopEdited], new AbortController().signal);
    expect(resA1.conflicts).toEqual([]);
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(2);

    // Device B reconnects -> pulls rev 2, 3-way merges cleanly, pushes rev 3!
    vi.stubGlobal("indexedDB", idbDeviceB.factory);
    resetDefaultSyncDb();
    const resB = await syncRuns("acct-1", [phoneEdited], new AbortController().signal);
    expect(resB.conflicts).toEqual([]);
    expect(resB.runs[0].encounters.__starter__.status).toBe("dead");
    expect(resB.runs[0].encounters.__starter__.deathNote).toBe("Died to Mars's Purugly");
    expect(resB.runs[0].encounters["route-202"].nickname).toBe("Spark");
    expect(resB.runs[0].partyOrder).toEqual(["route-202"]);
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(3);

    // Device A syncs again -> fast-forwards to rev 3 with identical state!
    vi.stubGlobal("indexedDB", idbMock.factory);
    resetDefaultSyncDb();
    const resA2 = await syncRuns("acct-1", resA1.runs, new AbortController().signal);
    expect(resA2.runs[0]).toEqual(resB.runs[0]);
  });

  it("surfaces conflicting edits and resolves with 'local', 'remote', and 'copy' (plus re-comparing when server advances during review)", async () => {
    const base = makeRun("run-1", {
      encounters: { "route-1": makeEncounter({ nickname: "Pip" }) },
    });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [base], new AbortController().signal);

    // Server advances to rev 2 with nickname "RemoteBolt".
    server.seedRow(
      "acct-1",
      makeRun("run-1", { encounters: { "route-1": makeEncounter({ nickname: "RemoteBolt" }) } }),
      2,
    );

    // Local edits nickname to "LocalSparky".
    const localEdit = makeRun("run-1", {
      encounters: { "route-1": makeEncounter({ nickname: "LocalSparky" }) },
    });
    const syncRes = await syncRuns("acct-1", [localEdit], new AbortController().signal);
    expect(syncRes.conflicts).toHaveLength(1);
    const conflict = syncRes.conflicts[0];
    expect(conflict.reason).toBe("concurrent-edit");
    expect(conflict.remoteRevision).toBe(2);
    expect(conflict.fields[0].path).toBe("encounters.route-1.nickname");
    // Tracker keeps local snapshot intact until resolved.
    expect(syncRes.runs[0].encounters["route-1"].nickname).toBe("LocalSparky");

    // 1. Server advances AGAIN to rev 3 while user is reviewing -> choosing 'local' gets 409 & re-compares!
    server.seedRow(
      "acct-1",
      makeRun("run-1", { encounters: { "route-1": makeEncounter({ nickname: "RemoteV3" }) } }),
      3,
    );
    const staleResolve = await resolveConflict("acct-1", conflict, "local");
    expect(staleResolve.status).toBe("conflict");
    if (staleResolve.status !== "conflict") return;
    expect(staleResolve.conflict.remoteRevision).toBe(3);
    expect(staleResolve.conflict.remote?.encounters["route-1"].nickname).toBe("RemoteV3");

    // 2. Now resolve the refreshed rev-3 conflict with 'copy' -> keeps remote as synced run + fresh local copy!
    const copyRes = await resolveConflict("acct-1", staleResolve.conflict, "copy");
    expect(copyRes.status).toBe("resolved");
    if (copyRes.status !== "resolved") return;
    expect(copyRes.run?.encounters["route-1"].nickname).toBe("RemoteV3");
    expect(copyRes.copyRun).toBeDefined();
    expect(copyRes.copyRun!.id).not.toBe("run-1");
    expect(copyRes.copyRun!.encounters["route-1"].nickname).toBe("LocalSparky");
    // The copy MUST NOT be auto-enrolled!
    expect((await loadEnrolled("acct-1")).map((r) => r.id)).toEqual(["run-1"]);

    // 3. Create another conflict and resolve with 'local' (succeeds cleanly when server hasn't moved).
    server.seedRow(
      "acct-1",
      makeRun("run-1", { encounters: { "route-1": makeEncounter({ nickname: "RemoteV4" }) } }),
      4,
    );
    const localV4 = makeRun("run-1", {
      encounters: { "route-1": makeEncounter({ nickname: "LocalWins" }) },
    });
    const c2 = (await syncRuns("acct-1", [localV4], new AbortController().signal)).conflicts[0];
    const winLocal = await resolveConflict("acct-1", c2, "local");
    expect(winLocal.status).toBe("resolved");
    if (winLocal.status !== "resolved") return;
    expect(winLocal.run?.encounters["route-1"].nickname).toBe("LocalWins");
    expect(winLocal.revision).toBe(5);
    expect(server.getRow("acct-1", "run-1")?.run.encounters["route-1"].nickname).toBe("LocalWins");

    // 4. Create another conflict and resolve with 'remote'.
    server.seedRow(
      "acct-1",
      makeRun("run-1", { encounters: { "route-1": makeEncounter({ nickname: "RemoteWins" }) } }),
      6,
    );
    const localV6 = makeRun("run-1", {
      encounters: { "route-1": makeEncounter({ nickname: "LocalDiscarded" }) },
    });
    const c3 = (await syncRuns("acct-1", [localV6], new AbortController().signal)).conflicts[0];
    const winRemote = await resolveConflict("acct-1", c3, "remote");
    expect(winRemote.status).toBe("resolved");
    if (winRemote.status !== "resolved") return;
    expect(winRemote.run?.encounters["route-1"].nickname).toBe("RemoteWins");
    expect((await loadEnrolled("acct-1"))[0].encounters["route-1"].nickname).toBe("RemoteWins");
  });

  it("recovers cleanly from an interrupted upload (network drops after server commit) with requestId deduplication", async () => {
    const run = makeRun("run-1", { name: "V1" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    // Edit locally and simulate network dropping right AFTER server commits rev 2!
    const v2 = { ...run, name: "V2" };
    await saveEdits("acct-1", [v2]);
    server.setDropResponseAfterCommit(true);

    await expect(syncRuns("acct-1", [v2], new AbortController().signal)).rejects.toThrow(TypeError);
    // Server actually committed rev 2!
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(2);
    expect(server.getRow("acct-1", "run-1")?.run.name).toBe("V2");

    // Simulate reload and retry syncRuns -> must recognize our pendingRequest landed, with ZERO conflicts and NO rev 3!
    resetDefaultSyncDb();
    const retry = await syncRuns("acct-1", [v2], new AbortController().signal);
    expect(retry.conflicts).toEqual([]);
    expect(retry.runs[0].name).toBe("V2");
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(2);
  });

  it("reuses the exact same requestId across transient retry failures until the payload changes", async () => {
    const run = makeRun("run-1", { name: "Initial" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    const v2 = { ...run, name: "Edited" };
    await saveEdits("acct-1", [v2]);

    // Fail the first PUT with 503.
    let failFirstPut = true;
    const origFetch = server.fetchMock;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if ((init?.method ?? "GET") === "PUT" && failFirstPut) {
          failFirstPut = false;
          // Still log request via server? Record directly via inspecting mock calls.
          return new Response(JSON.stringify({ error: "Service unavailable" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        return origFetch(input, init);
      }),
    );

    await expect(syncRuns("acct-1", [v2], new AbortController().signal)).rejects.toBeInstanceOf(
      SyncHttpError,
    );

    const retry = await syncRuns("acct-1", [v2], new AbortController().signal);
    expect(retry.conflicts).toEqual([]);

    const fetchSpy = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const putCalls = fetchSpy.mock.calls.filter(
      ([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") === "PUT",
    );
    expect(putCalls).toHaveLength(2);
    const firstBody = JSON.parse((putCalls[0][1] as RequestInit).body as string);
    const secondBody = JSON.parse((putCalls[1][1] as RequestInit).body as string);
    expect(firstBody.requestId).toBe(secondBody.requestId);
  });

  it("guards against stale writes when saveEdits occurs concurrently during an in-flight PUT", async () => {
    const run = makeRun("run-1", { name: "V1" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    const v2 = { ...run, name: "V2" };
    const v3 = { ...run, name: "V3 Concurrent Edit" };
    await saveEdits("acct-1", [v2]);

    // While PUT(V2) is in flight, user saves V3 locally!
    let injectedConcurrentEdit = false;
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "PUT" && !injectedConcurrentEdit) {
        injectedConcurrentEdit = true;
        await saveEdits("acct-1", [v3]);
      }
    });

    const firstSync = await syncRuns("acct-1", [v2], new AbortController().signal);
    // Stale guard MUST keep V3 intact in local DB and returned runs (never reverting to V2!).
    expect(firstSync.runs[0].name).toBe("V3 Concurrent Edit");
    expect((await loadEnrolled("acct-1"))[0].name).toBe("V3 Concurrent Edit");
    // Server has V2 at rev 2; next sync immediately pushes V3 to rev 3!
    expect(server.getRow("acct-1", "run-1")?.run.name).toBe("V2");

    server.setOnBeforeRequest(null);
    const secondSync = await syncRuns("acct-1", firstSync.runs, new AbortController().signal);
    expect(secondSync.runs[0].name).toBe("V3 Concurrent Edit");
    expect(server.getRow("acct-1", "run-1")?.run.name).toBe("V3 Concurrent Edit");
    expect(server.getRow("acct-1", "run-1")?.revision).toBe(3);
  });

  it("coordinates concurrent syncRuns via Web Locks API using account-scoped lock names", async () => {
    const activeLocks = new Set<string>();
    const requestedLockNames: string[] = [];
    const queues = new Map<string, Promise<void>>();
    let maxConcurrentSyncs = 0;
    let currentSyncs = 0;

    const mockLocks: LockManager = {
      request: (async (
        name: string,
        optionsOrCb: LockOptions | LockGrantedCallback<unknown>,
        maybeCb?: LockGrantedCallback<unknown>,
      ) => {
        const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb!;
        requestedLockNames.push(name);
        const prev = queues.get(name) ?? Promise.resolve();
        let release!: () => void;
        const gate = new Promise<void>((r) => {
          release = r;
        });
        const chain = prev.then(() => gate);
        queues.set(name, chain);
        await prev;
        activeLocks.add(name);
        try {
          return await cb({ name, mode: "exclusive" } as Lock);
        } finally {
          activeLocks.delete(name);
          release();
        }
      }) as LockManager["request"],
      query: async () => ({ held: [], pending: [] }),
    };

    vi.stubGlobal("navigator", { locks: mockLocks });

    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs") {
        currentSyncs += 1;
        maxConcurrentSyncs = Math.max(maxConcurrentSyncs, currentSyncs);
        await new Promise((r) => setTimeout(r, 15));
        currentSyncs -= 1;
      }
    });

    const run = makeRun("run-1");
    await enroll("acct-1", run);

    await Promise.all([
      syncRuns("acct-1", [run], new AbortController().signal),
      syncRuns("acct-1", [run], new AbortController().signal),
    ]);

    expect(maxConcurrentSyncs).toBe(1);
    expect(requestedLockNames).toContain("lockelab:sync:net:v1:acct-1");
    expect(requestedLockNames).toContain("lockelab:sync:db:v1:acct-1");
  });

  it("handles deletion, offline deletion flush, 7-day restore, expiry rejection, and permanent purge", async () => {
    const run = makeRun("run-1", { name: "Main Run" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    // 1. Offline delete queues locally, hides run immediately, and flushes with same requestId on reconnect.
    server.setOffline(true);
    const offlineDel = await deleteSynced("acct-1", "run-1");
    expect(offlineDel.synced).toBe(false);
    expect(await loadEnrolled("acct-1")).toEqual([]);

    // Reconnect and sync -> DELETE /api/runs/run-1 flushes!
    server.setOffline(false);
    const afterReconnect = await syncRuns("acct-1", [], new AbortController().signal);
    expect(afterReconnect.runs).toEqual([]);
    expect(afterReconnect.deleted).toHaveLength(1);
    expect(afterReconnect.deleted[0].id).toBe("run-1");
    expect(afterReconnect.deleted[0].deletedAt).not.toBeNull();
    expect(server.getRow("acct-1", "run-1")?.deletedAt).not.toBeNull();

    // 2. Restore just before 7-day expiry succeeds!
    server.advanceTimeMs(6 * 24 * 60 * 60 * 1000);
    const restored = await restoreSynced("acct-1", "run-1");
    expect(restored.run.id).toBe("run-1");
    expect(restored.run.name).toBe("Main Run");
    expect((await loadEnrolled("acct-1")).map((r) => r.id)).toEqual(["run-1"]);

    // 3. Soft-delete online, then advance past 7 days -> restoreSynced MUST reject (expired!).
    const onlineDel = await deleteSynced("acct-1", "run-1");
    expect(onlineDel.synced).toBe(true);
    server.advanceTimeMs(8 * 24 * 60 * 60 * 1000);
    await expect(restoreSynced("acct-1", "run-1")).rejects.toBeInstanceOf(SyncHttpError);

    // 4. Permanent purge before expiry removes run from server & local DB.
    const run2 = makeRun("run-2");
    await enroll("acct-1", run2);
    await syncRuns("acct-1", [run2], new AbortController().signal);
    await deleteSynced("acct-1", "run-2");
    await purgeSynced("acct-1", "run-2");
    expect(server.getRow("acct-1", "run-2")).toBeNull();
    expect(await loadEnrolled("acct-1")).toEqual([]);
  });

  it("never auto-recreates a remotely deleted or expired run; offers unsynced edits as a copy", async () => {
    const run = makeRun("run-1", { name: "Original" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    // Another device deletes AND purges run-1 on the server!
    server.seedRow("acct-1", run, 2, 1_700_000_000_000);
    server.advanceTimeMs(8 * 24 * 60 * 60 * 1000); // Expired & gone from GET /api/runs!

    // Case A: Offline device made edits before reconnecting.
    const offlineEdited = { ...run, name: "Unsynced Progress" };
    await saveEdits("acct-1", [offlineEdited]);

    const res = await syncRuns("acct-1", [offlineEdited], new AbortController().signal);
    // MUST NOT auto-create run-1 on server!
    expect(server.getRow("acct-1", "run-1")).toBeNull();
    expect(res.runs).toEqual([]);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0].reason).toBe("deleted-remotely");
    expect(res.conflicts[0].deletedAt).toBeNull();

    // Choosing 'local' on an expired run is rejected (cannot overwrite expired ID).
    await expect(resolveConflict("acct-1", res.conflicts[0], "local")).rejects.toBeInstanceOf(
      SyncConflictResolutionError,
    );

    // Choosing 'copy' saves unsynced progress as a new local run with a fresh ID!
    const copyRes = await resolveConflict("acct-1", res.conflicts[0], "copy");
    expect(copyRes.status).toBe("resolved");
    if (copyRes.status !== "resolved") return;
    expect(copyRes.deleted).toBe(true);
    expect(copyRes.copyRun).toBeDefined();
    expect(copyRes.copyRun!.id).not.toBe("run-1");
    expect(copyRes.copyRun!.name).toBe("Unsynced Progress (Copy)");
    expect(server.getRow("acct-1", "run-1")).toBeNull();
    expect(await loadEnrolled("acct-1")).toEqual([]);
  });

  it("re-compares when choosing 'remote' if the server advanced during review", async () => {
    const base = makeRun("run-1", { name: "Base" });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [base], new AbortController().signal);

    server.seedRow("acct-1", makeRun("run-1", { name: "Remote V2" }), 2);
    const localEdit = makeRun("run-1", { name: "Local Edit" });
    const c1 = (await syncRuns("acct-1", [localEdit], new AbortController().signal)).conflicts[0];
    expect(c1.remoteRevision).toBe(2);

    // Server advances to V3 before user clicks 'remote'.
    server.seedRow("acct-1", makeRun("run-1", { name: "Remote V3 Unseen" }), 3);
    const res = await resolveConflict("acct-1", c1, "remote");
    expect(res.status).toBe("conflict");
    if (res.status !== "conflict") return;
    expect(res.conflict.remoteRevision).toBe(3);
    expect(res.conflict.remote?.name).toBe("Remote V3 Unseen");
  });

  it("surfaces deleted-locally-edited-remotely conflict when an offline delete races with a remote edit", async () => {
    const base = makeRun("run-1", { name: "V1" });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [base], new AbortController().signal);

    // Device A deletes offline at rev 1.
    server.setOffline(true);
    await deleteSynced("acct-1", "run-1");

    // Meanwhile Device B edited the run on the server to rev 2!
    server.setOffline(false);
    server.seedRow("acct-1", makeRun("run-1", { name: "Edited on Device B" }), 2);

    const syncRes = await syncRuns("acct-1", [], new AbortController().signal);
    expect(syncRes.conflicts).toHaveLength(1);
    expect(syncRes.conflicts[0].reason).toBe("deleted-locally-edited-remotely");
    expect(syncRes.conflicts[0].remote?.name).toBe("Edited on Device B");

    // Resolving with 'remote' cancels the local deletion and adopts Device B's edited run!
    const kept = await resolveConflict("acct-1", syncRes.conflicts[0], "remote");
    expect(kept.status).toBe("resolved");
    if (kept.status !== "resolved") return;
    expect(kept.run?.name).toBe("Edited on Device B");
    expect((await loadEnrolled("acct-1"))[0].name).toBe("Edited on Device B");
  });

  it("recovers missing-base runs without overwriting and restores recoverable soft-deleted runs on 'local' resolution", async () => {
    // Missing base: server already has run-1 while local passes run-1 without prior IDB tracking.
    server.seedRow("acct-1", makeRun("run-1", { name: "Cloud Copy" }), 4);
    const localRun = makeRun("run-1", { name: "Local Copy" });
    const missingBaseRes = await syncRuns("acct-1", [localRun], new AbortController().signal);
    expect(missingBaseRes.conflicts).toHaveLength(1);
    expect(missingBaseRes.conflicts[0].reason).toBe("missing-base");
    expect(missingBaseRes.conflicts[0].base).toBeNull();

    // Soft-deleted recoverable run with unsynced local edits: choosing 'local' restores & uploads!
    const run2 = makeRun("run-2", { name: "Before Delete" });
    await enroll("acct-1", run2);
    await syncRuns("acct-1", [run2], new AbortController().signal);
    server.seedRow("acct-1", run2, 2, 1_700_000_000_000); // soft-deleted remotely
    const localUnsynced = makeRun("run-2", { name: "Local Progress Saved" });
    await saveEdits("acct-1", [localUnsynced]);

    const delConflictRes = await syncRuns("acct-1", [localUnsynced], new AbortController().signal);
    expect(delConflictRes.conflicts).toHaveLength(1);
    expect(delConflictRes.conflicts[0].reason).toBe("deleted-remotely");
    expect(delConflictRes.conflicts[0].deletedAt).not.toBeNull();

    const restoredLocal = await resolveConflict("acct-1", delConflictRes.conflicts[0], "local");
    expect(restoredLocal.status).toBe("resolved");
    if (restoredLocal.status !== "resolved") return;
    expect(restoredLocal.run?.name).toBe("Local Progress Saved");
    expect(server.getRow("acct-1", "run-2")?.deletedAt).toBeNull();
    expect(server.getRow("acct-1", "run-2")?.run.name).toBe("Local Progress Saved");
  });

  it("rejects HTML SPA fallback responses and respects AbortSignal", async () => {
    server.setReturnHtmlFallback(true);
    await expect(syncRuns("acct-1", [], new AbortController().signal)).rejects.toBeInstanceOf(
      SyncHttpError,
    );

    server.setReturnHtmlFallback(false);
    const ac = new AbortController();
    ac.abort();
    await expect(syncRuns("acct-1", [], ac.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
