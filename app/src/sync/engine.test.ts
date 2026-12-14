import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EncounterRecord, RunState } from "../types/run";
import { RUN_RECORDS_STORE, getDefaultSyncDb, resetDefaultSyncDb } from "./db";
import {
  ACCOUNT_HEADER,
  SyncConflictResolutionError,
  SyncHttpError,
  deleteSynced,
  enroll,
  filterLiveConflicts,
  loadEnrolled,
  purgeSynced,
  resolveConflict,
  restoreSynced,
  saveEdits,
  syncRuns,
  unenroll,
} from "./engine";

function createMockIdbFactory() {
  let failPutAt = 0;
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
          const before = new Map(storeEntry.rows);
          const txObj: Record<string, unknown> = {
            abort() { storeEntry.rows = before; },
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
                  if (failPutAt && --failPutAt === 0) throw new Error("Failed put");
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
  return { factory, failPut: (index: number) => { failPutAt = index; } };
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

  it("preserves an undo after losing the reply to an upload", async () => {
    const base = makeRun("run-1", { name: "Original" });
    const signal = new AbortController().signal;
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], signal);
    server.setDropResponseAfterCommit(true);
    const edited = { ...base, name: "Temporary" };
    await expect(syncRuns("acct-1", [edited], signal)).rejects.toThrow(TypeError);
    expect(server.getRow("acct-1", base.id)?.run.name).toBe("Temporary");
    await saveEdits("acct-1", [base]);
    expect((await getDefaultSyncDb().get("acct-1", base.id))?.pendingRequest).toBeNull();
    resetDefaultSyncDb();
    const retry = await syncRuns("acct-1", [], signal);
    expect(retry.runs[0].name).toBe("Original");
    expect(retry.conflicts).toEqual([]);
    expect(server.getRow("acct-1", base.id)?.run.name).toBe("Original");
  });

  it("clears undo uncertainty when a failed upload never reached the server", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    server.setOnBeforeRequest(({ method }) => {
      if (method === "PUT") throw new TypeError("Offline");
    });
    await expect(syncRuns("acct-1", [{ ...run, name: "Temporary" }])).rejects.toThrow(TypeError);
    server.setOnBeforeRequest(null);
    await saveEdits("acct-1", [run]);
    await syncRuns("acct-1", []);
    server.seedRow("acct-1", { ...run, name: "Unrelated change" }, 3);
    const result = await syncRuns("acct-1", []);
    expect(result.conflicts).toEqual([]);
    expect(result.runs[0].name).toBe("Unrelated change");
  });

  it("asks for review if another device edited a lost upload before the undo synced", async () => {
    const base = makeRun("run-1", { name: "Original" });
    const signal = new AbortController().signal;
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], signal);
    const edited = { ...base, name: "Temporary" };
    server.setDropResponseAfterCommit(true);
    await expect(syncRuns("acct-1", [edited], signal)).rejects.toThrow(TypeError);
    await saveEdits("acct-1", [base]);
    server.seedRow("acct-1", { ...edited, rules: ["dupes-clause"] }, 3);
    const retry = await syncRuns("acct-1", [], signal);
    expect(retry.conflicts[0]?.local.name).toBe("Original");
    expect(retry.conflicts[0]?.remote?.rules).toEqual(["dupes-clause"]);
  });

  it("reopens review when a newer remote edit returns a field to its original value", async () => {
    const base = makeRun("run-1", { name: "Original" });
    const signal = new AbortController().signal;
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], signal);
    server.seedRow("acct-1", { ...base, name: "Cloud" }, 2);
    const local = { ...base, name: "Here" };
    const [dialog] = (await syncRuns("acct-1", [local], signal)).conflicts;
    server.setOnBeforeRequest(({ method }) => {
      if (method === "PUT") {
        server.setOnBeforeRequest(null);
        server.seedRow("acct-1", base, 3);
      }
    });
    const result = await resolveConflict("acct-1", dialog, "local");
    expect(result.status).toBe("conflict");
    // The hook immediately syncs again after the choice.
    const retry = await syncRuns("acct-1", [], signal);
    expect(retry.conflicts[0]?.remoteRevision).toBe(3);
    expect(retry.conflicts[0]?.local.name).toBe("Here");
    expect(server.getRow("acct-1", base.id)?.run.name).toBe("Original");
  });

  it.each([["restore", restoreSynced], ["purge", purgeSynced]] as const)(
    "keeps offline edits when %s targets an expired run", async (_, action) => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    const local = { ...run, name: "Offline progress" };
    await saveEdits("acct-1", [local]);
    server.seedRow("acct-1", run, 2, 1_700_000_000_000);
    server.advanceTimeMs(8 * 24 * 60 * 60 * 1000);
    const review = await syncRuns("acct-1", []);
    expect(review.deleted[0].id).toBe(run.id);
    const requests = server.requests.length;
    const error = await action("acct-1", run.id).catch(error => error);
    expect(await loadEnrolled("acct-1")).toEqual([local]);
    expect(error).toBeInstanceOf(SyncConflictResolutionError);
    expect(server.requests).toHaveLength(requests);
    expect(await filterLiveConflicts("acct-1", review.conflicts)).toEqual(review.conflicts);
  });

  it("refuses an old deletion conflict after identical re-enrollment at edit sequence one", async () => {
    const run = makeRun("run-1");
    server.seedRow("acct-1", run, 2, 1_700_000_000_000);
    await enroll("acct-1", run);
    const [old] = (await syncRuns("acct-1", [])).conflicts;
    await unenroll("acct-1", run.id);
    await enroll("acct-1", run);
    const [current] = (await syncRuns("acct-1", [])).conflicts;
    expect(current.localEditSeq).toBe(1);
    expect(old.localEditSeq).toBe(1);
    const resolution = await resolveConflict("acct-1", old, "remote");
    expect(await loadEnrolled("acct-1")).toEqual([run]);
    expect(resolution.status).toBe("stale");
    expect(await filterLiveConflicts("acct-1", [old, current])).toEqual([current]);
  });

  it("refuses a stale purge after the run was re-enrolled and synced", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    await deleteSynced("acct-1", run.id);
    await purgeSynced("acct-1", run.id);
    const replacement = { ...run, name: "New enrollment" };
    await enroll("acct-1", replacement);
    await syncRuns("acct-1", []);
    const count = server.requests.length;
    const error = await purgeSynced("acct-1", run.id).catch(error => error);
    expect(await loadEnrolled("acct-1")).toEqual([replacement]);
    expect(error).toBeInstanceOf(SyncConflictResolutionError);
    expect(server.requests).toHaveLength(count);
  });

  it("does not finalize a reviewed delete over a replacement enrollment", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    server.setOffline(true);
    await deleteSynced("acct-1", run.id);
    server.setOffline(false);
    server.seedRow("acct-1", { ...run, name: "Changed" }, 2);
    const [dialog] = (await syncRuns("acct-1", [])).conflicts;
    const replacement = { ...run, name: "Replacement" };
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "DELETE") await enroll("acct-1", replacement);
    });
    const result = await resolveConflict("acct-1", dialog, "local");
    expect(await loadEnrolled("acct-1")).toEqual([replacement]);
    expect(result.status).toBe("stale");
  });

  it("does not apply a delete reply to a replacement enrollment", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    const replacement = { ...run, name: "Replacement" };
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "DELETE") await enroll("acct-1", replacement);
    });
    await deleteSynced("acct-1", run.id);
    expect(await loadEnrolled("acct-1")).toEqual([replacement]);
  });

  it("saves later edits after the server rejects a stale deletion", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    server.seedRow("acct-1", { ...run, rules: ["dupes-clause"] }, 2);
    await expect(deleteSynced("acct-1", run.id)).rejects.toMatchObject({ status: 409 });
    const local = { ...run, name: "After rejection" };
    await saveEdits("acct-1", [local], new Map([[run.id, run]]));
    expect(await loadEnrolled("acct-1")).toEqual([local]);
    expect((await syncRuns("acct-1", [])).runs).toEqual([{ ...local, rules: ["dupes-clause"] }]);
  });

  it("keeps typing while a stale delete is awaiting rejection", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    server.seedRow("acct-1", { ...run, name: "Remote" }, 2);
    const local = { ...run, name: "Typed before rejection" };
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "DELETE") await saveEdits("acct-1", [local], new Map([[run.id, run]]));
    });
    await expect(deleteSynced("acct-1", run.id)).rejects.toMatchObject({ status: 409 });
    expect(await loadEnrolled("acct-1")).toEqual([local]);
    expect((await syncRuns("acct-1", [])).conflicts[0]?.local.name).toBe(local.name);
  });

  it("keeps another tab's typing when an offline deletion finishes", async () => {
    const run = makeRun("run-1");
    await enroll("acct-1", run);
    await syncRuns("acct-1", []);
    server.setOffline(true);
    await deleteSynced("acct-1", run.id);
    server.setOffline(false);
    const local = { ...run, name: "Other tab" };
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "DELETE") await saveEdits("acct-1", [local], new Map([[run.id, run]]));
    });
    await syncRuns("acct-1", []);
    expect((await syncRuns("acct-1", [])).conflicts[0]?.local.name).toBe(local.name);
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

  it.each([503, 429])("reuses the exact same requestId across a transient %i failure", async (status) => {
    const run = makeRun("run-1", { name: "Initial" });
    await enroll("acct-1", run);
    await syncRuns("acct-1", [run], new AbortController().signal);

    const v2 = { ...run, name: "Edited" };
    await saveEdits("acct-1", [v2]);

    // Fail the first PUT.
    let failFirstPut = true;
    const origFetch = server.fetchMock;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if ((init?.method ?? "GET") === "PUT" && failFirstPut) {
          failFirstPut = false;
          // Still log request via server? Record directly via inspecting mock calls.
          return new Response(JSON.stringify({ error: "Service unavailable" }), {
            status,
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
    expect(await filterLiveConflicts("acct-1", [c1, res.conflict])).toEqual([res.conflict]);
    expect((await resolveConflict("acct-1", c1, "copy")).status).toBe("stale");
    expect((await resolveConflict("acct-1", res.conflict, "remote")).status).toBe("resolved");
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

  it("rebases stale tab edits cleanly when two tabs edit different fields online", async () => {
    const base = makeRun("run-1", { name: "Platinum" });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Tab 1 logs a catch and syncs to the server.
    const tab1Edit: RunState = {
      ...structuredClone(base),
      encounters: {
        "route-201": makeEncounter({
          locationId: "route-201",
          pokemonSlug: "starly",
          encounterId: "enc-route-201",
        }),
      },
    };
    const save1 = await saveEdits("acct-1", [tab1Edit], new Map([["run-1", base]]));
    expect(save1.rebased).toEqual([]);
    expect(save1.displaced).toEqual([]);
    expect(save1.changed).toBe(true);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Stale Tab 2 (still rendering `base`) marks Roark beaten and saves with its adopted base.
    const tab2Edit: RunState = {
      ...structuredClone(base),
      beatenTrainers: { roark: { beaten: true, beatenAt: "2026-01-01T01:00:00.000Z" } },
    };
    const save2 = await saveEdits("acct-1", [tab2Edit], new Map([["run-1", base]]));
    expect(save2.changed).toBe(true);
    expect(save2.displaced).toEqual([]);
    expect(save2.rebased).toHaveLength(1);
    expect(save2.rebased[0].encounters["route-201"]?.pokemonSlug).toBe("starly");
    expect(save2.rebased[0].beatenTrainers.roark?.beaten).toBe(true);

    const synced = await syncRuns("acct-1", [], new AbortController().signal);
    expect(synced.conflicts).toEqual([]);
    expect(synced.runs[0].encounters["route-201"]?.pokemonSlug).toBe("starly");
    expect(synced.runs[0].beatenTrainers.roark?.beaten).toBe(true);
    expect(server.getRow("acct-1", "run-1")?.run.encounters["route-201"]?.pokemonSlug).toBe("starly");
    expect(server.getRow("acct-1", "run-1")?.run.beatenTrainers.roark?.beaten).toBe(true);
  });

  it("rebases mid-PUT UI edits onto the pulled merged snapshot instead of dropping another device's changes", async () => {
    const base = makeRun("run-1", { name: "Platinum" });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Device B pushes a catch at route-202 to the server (rev 2).
    const remoteV2: RunState = {
      ...structuredClone(base),
      encounters: {
        "route-202": makeEncounter({
          locationId: "route-202",
          pokemonSlug: "shinx",
          status: "box",
          encounterId: "enc-route-202",
        }),
      },
    };
    server.seedRow("acct-1", remoteV2, 2);

    // Device A logs a catch at route-201 locally before syncing.
    const uiV1: RunState = {
      ...structuredClone(base),
      encounters: {
        "route-201": makeEncounter({
          locationId: "route-201",
          pokemonSlug: "starly",
          status: "box",
          encounterId: "enc-route-201",
        }),
      },
    };
    await saveEdits("acct-1", [uiV1], new Map([["run-1", base]]));

    // While Device A's merged PUT is in flight, the UI (still showing uiV1) beats Roark.
    let savedMidPut = false;
    let midPutResult: Awaited<ReturnType<typeof saveEdits>> | null = null;
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "PUT" && !savedMidPut) {
        savedMidPut = true;
        const uiV2: RunState = {
          ...structuredClone(uiV1),
          beatenTrainers: { roark: { beaten: true } },
        };
        midPutResult = await saveEdits("acct-1", [uiV2], new Map([["run-1", uiV1]]));
      }
    });

    const sync1 = await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);

    expect(savedMidPut).toBe(true);
    expect(midPutResult!.displaced).toEqual([]);
    expect(midPutResult!.rebased).toHaveLength(1);
    expect(midPutResult!.rebased[0].encounters["route-202"]?.pokemonSlug).toBe("shinx");
    expect(sync1.conflicts).toEqual([]);
    expect(sync1.runs[0].encounters["route-201"]?.pokemonSlug).toBe("starly");
    expect(sync1.runs[0].encounters["route-202"]?.pokemonSlug).toBe("shinx");
    expect(sync1.runs[0].beatenTrainers.roark?.beaten).toBe(true);

    // Next sync uploads the mid-PUT Roark beat while preserving both catches.
    const sync2 = await syncRuns("acct-1", [], new AbortController().signal);
    expect(sync2.conflicts).toEqual([]);
    const serverRun = server.getRow("acct-1", "run-1")?.run;
    expect(serverRun?.encounters["route-201"]?.pokemonSlug).toBe("starly");
    expect(serverRun?.encounters["route-202"]?.pokemonSlug).toBe("shinx");
    expect(serverRun?.beatenTrainers.roark?.beaten).toBe(true);
  });

  it("rebases concurrent stale edits across two tabs offline and uploads both on reconnect", async () => {
    const base = makeRun("run-1", { name: "Offline Run" });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    server.setOffline(true);

    // Offline Tab 1 adds an encounter; stale offline Tab 2 beats a trainer.
    const tab1Edit: RunState = {
      ...structuredClone(base),
      encounters: {
        "route-201": makeEncounter({
          locationId: "route-201",
          pokemonSlug: "bidoof",
          encounterId: "enc-route-201",
        }),
      },
    };
    const tab2Edit: RunState = {
      ...structuredClone(base),
      beatenTrainers: { gardenia: { beaten: true } },
    };

    await saveEdits("acct-1", [tab1Edit], new Map([["run-1", base]]));
    const save2 = await saveEdits("acct-1", [tab2Edit], new Map([["run-1", base]]));
    expect(save2.changed).toBe(true);
    expect(save2.displaced).toEqual([]);
    expect(save2.rebased).toHaveLength(1);
    expect(save2.rebased[0].encounters["route-201"]?.pokemonSlug).toBe("bidoof");
    expect(save2.rebased[0].beatenTrainers.gardenia?.beaten).toBe(true);

    // Reconnect and sync -> both edits survive locally and on the server.
    server.setOffline(false);
    const res = await syncRuns("acct-1", [], new AbortController().signal);
    expect(res.conflicts).toEqual([]);
    expect(res.runs[0].encounters["route-201"]?.pokemonSlug).toBe("bidoof");
    expect(res.runs[0].beatenTrainers.gardenia?.beaten).toBe(true);
    expect(server.getRow("acct-1", "run-1")?.run.encounters["route-201"]?.pokemonSlug).toBe("bidoof");
    expect(server.getRow("acct-1", "run-1")?.run.beatenTrainers.gardenia?.beaten).toBe(true);
  });

  it("enrolls a clash once, including on retry, and uploads it as a create", async () => {
    const base = makeRun("original");
    const stored = { ...base, name: "Other tab" };
    const edit = { ...base, name: "My tab" };
    await enroll("acct-1", stored);
    await syncRuns("acct-1", []);
    const db = getDefaultSyncDb();
    const before = await db.get("acct-1", base.id);
    const save = () => saveEdits("acct-1", [edit], new Map([[base.id, base]]));
    const { displaced: [{ copy }] } = await save();
    expect(copy.id).not.toBe(base.id);
    expect(copy).toEqual({ ...edit, id: copy.id, name: "My tab (conflicting edits from another tab)" });
    expect(await db.get("acct-1", copy.id)).toMatchObject({
      state: "pending-create", dirty: true, serverRevision: 0, localSnapshot: copy,
      pendingRequest: null, baseSnapshot: null, localEditSeq: 1,
    });
    const retry = await save();
    expect(retry.changed).toBe(false);
    expect(retry.displaced[0].copy).toEqual(copy);
    expect(await db.getAllForAccount("acct-1")).toHaveLength(2);
    expect(await db.get("acct-1", base.id)).toEqual(before);
    await syncRuns("acct-1", []);
    expect(server.requests.filter(r => r.url.endsWith("/" + copy.id))).toMatchObject([
      { method: "PUT", body: { revision: 0, run: copy } },
    ]);
    expect(server.getRow("acct-1", copy.id)?.run).toEqual(copy);
  });

  it("queues simultaneous saves so the second sees the first and neither edit is lost", async () => {
    const base = makeRun("original");
    await enroll("acct-1", base);
    await syncRuns("acct-1", []);
    const bases = new Map([[base.id, base]]);
    const [first, second] = await Promise.all([
      saveEdits("acct-1", [{ ...base, name: "Tab one" }], bases),
      saveEdits("acct-1", [{ ...base, name: "Tab two" }], bases),
    ]);
    expect(first.displaced).toHaveLength(0);
    expect(second.displaced).toHaveLength(1);
    expect(second.displaced[0].copy.name).toBe("Tab two (conflicting edits from another tab)");
    const db = getDefaultSyncDb();
    expect((await db.get("acct-1", base.id))?.localSnapshot).toMatchObject({ name: "Tab one" });
    expect((await db.getAllForAccount("acct-1")).map(r => (r.localSnapshot as RunState).name).sort()).toEqual([
      "Tab one", "Tab two (conflicting edits from another tab)",
    ]);
  });

  it("rolls back the entire save when putting the clashing copy fails", async () => {
    const base = makeRun("original");
    const other = makeRun("other");
    await enroll("acct-1", { ...base, name: "Stored" });
    await enroll("acct-1", other);
    const db = getDefaultSyncDb();
    const before = await db.getAllForAccount("acct-1");
    const save = () => saveEdits("acct-1", [
      { ...other, name: "Also edited" }, { ...base, name: "Clash" },
    ], new Map([[base.id, base], [other.id, other]]));
    idbMock.failPut(2);
    await expect(save()).rejects.toThrow("Failed put");
    expect(await db.getAllForAccount("acct-1")).toEqual(before);
    expect((await save()).displaced).toHaveLength(1);
    expect(await db.getAllForAccount("acct-1")).toHaveLength(3);
  });

  it("displaces clashing edits into fresh enrolled copies without touching the stored record", async () => {
    const base = makeRun("run-1", {
      name: "Platinum",
      encounters: { "route-1": makeEncounter({ nickname: "Sparky" }) },
    });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Tab 1 renames the encounter and queues an in-flight pending PUT (PUT fails with 503).
    const tab1Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Volt" }) },
    };
    await saveEdits("acct-1", [tab1Edit], new Map([["run-1", base]]));
    server.setOnBeforeRequest(async ({ method }) => {
      if (method === "PUT") {
        server.setOffline(true);
      }
    });
    await expect(syncRuns("acct-1", [], new AbortController().signal)).rejects.toThrow(TypeError);
    server.setOnBeforeRequest(null);

    // Snapshot the stored record (including non-null pendingRequest, dirty, localEditSeq, updatedAt).
    const beforeClash = await getDefaultSyncDb().get("acct-1", "run-1");
    expect(beforeClash).not.toBeNull();
    expect(beforeClash!.dirty).toBe(true);
    expect(beforeClash!.pendingRequest).not.toBeNull();

    // First, second, and third clashing edits from stale tabs (plus a missing-base null edit).
    const clash1Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Bolt" }) },
    };
    const clash2Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Zap" }) },
    };
    const clash3Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Flash" }) },
    };

    const res1 = await saveEdits("acct-1", [clash1Edit], new Map([["run-1", base]]));
    const res2 = await saveEdits("acct-1", [clash2Edit], new Map([["run-1", base]]));
    const res3 = await saveEdits("acct-1", [clash3Edit], new Map([["run-1", null]]));

    // Stored record must be byte-for-byte unchanged after all three clashes.
    const afterClashes = await getDefaultSyncDb().get("acct-1", "run-1");
    expect(afterClashes).toEqual(beforeClash);

    for (const [res, expectedNick] of [
      [res1, "Bolt"],
      [res2, "Zap"],
      [res3, "Flash"],
    ] as const) {
      expect(res.changed).toBe(true);
      expect(res.rebased).toEqual([]);
      expect(res.displaced).toHaveLength(1);
      expect(res.displaced[0].runId).toBe("run-1");
      expect(res.displaced[0].kept).toEqual(beforeClash!.localSnapshot);
      expect(res.displaced[0].copy.id).not.toBe("run-1");
      expect(res.displaced[0].copy.name).toBe("Platinum (conflicting edits from another tab)");
      expect(res.displaced[0].copy.encounters["route-1"].nickname).toBe(expectedNick);
    }

    // All three copies have distinct fresh IDs.
    const copyIds = new Set([
      res1.displaced[0].copy.id,
      res2.displaced[0].copy.id,
      res3.displaced[0].copy.id,
    ]);
    expect(copyIds.size).toBe(3);

    // Sync proceeds normally afterwards; stored version and all three copies upload.
    server.setOffline(false);
    const synced = await syncRuns(
      "acct-1",
      [res1.displaced[0].copy, res2.displaced[0].copy, res3.displaced[0].copy],
      new AbortController().signal,
    );
    expect(synced.conflicts).toEqual([]);
    expect(synced.runs).toHaveLength(4);
    expect(synced.runs[0].encounters["route-1"].nickname).toBe("Volt");
    expect(server.getRow("acct-1", "run-1")?.run.encounters["route-1"].nickname).toBe("Volt");
    for (const copyId of copyIds) {
      expect(server.getRow("acct-1", copyId)?.run).toEqual(synced.runs.find(r => r.id === copyId));
    }
  });

  it("keeps displaced copies independent across remote deletion, unenroll/re-enroll, and delete/restore", async () => {
    const base = makeRun("run-1", {
      name: "Emerald",
      encounters: { "route-1": makeEncounter({ nickname: "Treecko" }) },
    });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Tab 1 changes nickname; Tab 2 clashes and gets an independent copy.
    const tab1Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Leaf" }) },
    };
    const tab2Edit: RunState = {
      ...structuredClone(base),
      encounters: { "route-1": makeEncounter({ nickname: "Sprout" }) },
    };
    await saveEdits("acct-1", [tab1Edit], new Map([["run-1", base]]));
    const clash = await saveEdits("acct-1", [tab2Edit], new Map([["run-1", base]]));
    const copy = clash.displaced[0].copy;
    expect(copy.encounters["route-1"].nickname).toBe("Sprout");
    await syncRuns("acct-1", [], new AbortController().signal);

    // 1. Delete and restore the enrolled run -> works cleanly without touching the copy.
    await deleteSynced("acct-1", "run-1");
    expect(await loadEnrolled("acct-1")).toEqual([copy]);
    const restored = await restoreSynced("acct-1", "run-1");
    expect(restored.run.encounters["route-1"].nickname).toBe("Leaf");

    // 2. Unenroll and re-enroll the enrolled run -> works cleanly; copy stays enrolled.
    await unenroll("acct-1", "run-1");
    expect(await loadEnrolled("acct-1")).toEqual([copy]);
    await enroll("acct-1", restored.run);
    const afterReenroll = await syncRuns("acct-1", [copy], new AbortController().signal);
    expect(afterReenroll.conflicts).toEqual([]);
    expect(afterReenroll.runs.map((r) => r.id)).toEqual(["run-1", copy.id]);
    expect(server.getRow("acct-1", copy.id)?.run).toEqual(copy);

    // 3. Remote soft-deletion and permanent expiry/purge -> copy stays completely untouched.
    server.seedRow("acct-1", restored.run, (server.getRow("acct-1", "run-1")?.revision ?? 1) + 1, 1_700_000_000_000);
    const afterRemoteDel = await syncRuns("acct-1", [copy], new AbortController().signal);
    expect(afterRemoteDel.conflicts).toEqual([]);
    expect(afterRemoteDel.runs).toEqual([copy]);
    expect(afterRemoteDel.deleted.map((d) => d.id)).toEqual(["run-1"]);
    expect(copy.encounters["route-1"].nickname).toBe("Sprout");

    // Advance past 7-day expiry so server permanently purges run-1 -> still zero errors, copy untouched.
    server.advanceTimeMs(8 * 24 * 60 * 60 * 1000);
    const afterPurge = await syncRuns("acct-1", [copy], new AbortController().signal);
    expect(afterPurge.conflicts).toEqual([]);
    expect(afterPurge.runs).toEqual([copy]);
    expect(afterPurge.deleted).toEqual([]);
    expect(copy.encounters["route-1"].nickname).toBe("Sprout");
  });

  it("preserves edits saved during GET /api/runs and during PUT for pending-create and synced runs", async () => {
    // 1. Pending-create: save B during GET /api/runs and save C during PUT.
    const createA = makeRun("run-create", { name: "Create A" });
    const createB = makeRun("run-create", { name: "Create B" });
    const createC = makeRun("run-create", { name: "Create C" });
    await enroll("acct-1", createA);

    let savedDuringCreateGet = false;
    let savedDuringCreatePut = false;
    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs" && !savedDuringCreateGet) {
        savedDuringCreateGet = true;
        await saveEdits("acct-1", [createB], new Map([["run-create", createA]]));
      } else if (method === "PUT" && url === "/api/runs/run-create" && !savedDuringCreatePut) {
        savedDuringCreatePut = true;
        await saveEdits("acct-1", [createC], new Map([["run-create", createB]]));
      }
    });

    const createSync1 = await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);
    expect(savedDuringCreateGet).toBe(true);
    expect(savedDuringCreatePut).toBe(true);
    // PUT uploaded B (captured live after GET), and local kept C (landed during PUT).
    expect(server.getRow("acct-1", "run-create")?.run.name).toBe("Create B");
    expect(createSync1.runs.find((r) => r.id === "run-create")?.name).toBe("Create C");
    expect((await loadEnrolled("acct-1")).find((r) => r.id === "run-create")?.name).toBe("Create C");

    const createSync2 = await syncRuns("acct-1", [], new AbortController().signal);
    expect(createSync2.conflicts).toEqual([]);
    expect(server.getRow("acct-1", "run-create")?.run.name).toBe("Create C");

    // 2. Pending-create with ONLY a save during GET /api/runs (no mid-PUT edit): B is kept locally and uploaded!
    const getOnlyA = makeRun("run-create-get", { name: "GetOnly A" });
    const getOnlyB = makeRun("run-create-get", { name: "GetOnly B" });
    await enroll("acct-1", getOnlyA);
    let savedGetOnly = false;
    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs" && !savedGetOnly) {
        savedGetOnly = true;
        await saveEdits("acct-1", [getOnlyB], new Map([["run-create-get", getOnlyA]]));
      }
    });
    const getOnlySync = await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);
    expect(getOnlySync.runs.find((r) => r.id === "run-create-get")?.name).toBe("GetOnly B");
    expect(server.getRow("acct-1", "run-create-get")?.run.name).toBe("GetOnly B");

    // 3. Already-synced run: save A, start sync, save B during GET /api/runs and save C during PUT.
    const syncedBase = makeRun("run-synced", { name: "Synced V0" });
    await enroll("acct-1", syncedBase);
    await syncRuns("acct-1", [], new AbortController().signal);

    const syncedA = makeRun("run-synced", { name: "Synced A" });
    const syncedB = makeRun("run-synced", { name: "Synced B" });
    const syncedC = makeRun("run-synced", { name: "Synced C" });
    await saveEdits("acct-1", [syncedA], new Map([["run-synced", syncedBase]]));

    let savedDuringUpdateGet = false;
    let savedDuringUpdatePut = false;
    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs" && !savedDuringUpdateGet) {
        savedDuringUpdateGet = true;
        await saveEdits("acct-1", [syncedB], new Map([["run-synced", syncedA]]));
      } else if (method === "PUT" && url === "/api/runs/run-synced" && !savedDuringUpdatePut) {
        savedDuringUpdatePut = true;
        await saveEdits("acct-1", [syncedC], new Map([["run-synced", syncedB]]));
      }
    });

    const updateSync1 = await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);
    expect(savedDuringUpdateGet).toBe(true);
    expect(savedDuringUpdatePut).toBe(true);
    expect(server.getRow("acct-1", "run-synced")?.run.name).toBe("Synced B");
    expect(updateSync1.runs.find((r) => r.id === "run-synced")?.name).toBe("Synced C");

    const updateSync2 = await syncRuns("acct-1", [], new AbortController().signal);
    expect(updateSync2.conflicts).toEqual([]);
    expect(server.getRow("acct-1", "run-synced")?.run.name).toBe("Synced C");

    // 3b. Already-synced run with ONLY a save B during GET /api/runs (no mid-PUT edit):
    // must keep B locally and upload B instead of pairing stale A with B's localEditSeq.
    const syncedGetA = makeRun("run-synced", { name: "Synced Get A" });
    const syncedGetB = makeRun("run-synced", { name: "Synced Get B" });
    await saveEdits("acct-1", [syncedGetA], new Map([["run-synced", syncedC]]));
    let savedSyncedGetOnly = false;
    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs" && !savedSyncedGetOnly) {
        savedSyncedGetOnly = true;
        await saveEdits("acct-1", [syncedGetB], new Map([["run-synced", syncedGetA]]));
      }
    });
    const syncedGetRes = await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);
    expect(savedSyncedGetOnly).toBe(true);
    expect(syncedGetRes.runs.find((r) => r.id === "run-synced")?.name).toBe("Synced Get B");
    expect((await loadEnrolled("acct-1")).find((r) => r.id === "run-synced")?.name).toBe("Synced Get B");
    expect(server.getRow("acct-1", "run-synced")?.run.name).toBe("Synced Get B");

    // 4. Unenrolling during GET /api/runs prevents uploading the unenrolled run.
    const toUnenroll = makeRun("run-unenroll-race", { name: "Will Unenroll" });
    await enroll("acct-1", toUnenroll);
    let unenrolledDuringGet = false;
    server.setOnBeforeRequest(async ({ method, url }) => {
      if (method === "GET" && url === "/api/runs" && !unenrolledDuringGet) {
        unenrolledDuringGet = true;
        await unenroll("acct-1", "run-unenroll-race");
      }
    });
    await syncRuns("acct-1", [], new AbortController().signal);
    server.setOnBeforeRequest(null);
    expect(unenrolledDuringGet).toBe(true);
    expect(server.getRow("acct-1", "run-unenroll-race")).toBeNull();
  });

  it("leaves an already actively enrolled run untouched on stale enroll", async () => {
    const staleSnapshot = makeRun("run-1", { name: "Original" });
    const newerSnapshot = makeRun("run-1", {
      name: "Edited In Tab 1",
      encounters: { "route-1": makeEncounter({ nickname: "Ace" }) },
    });

    await enroll("acct-1", staleSnapshot);
    await saveEdits("acct-1", [newerSnapshot], new Map([["run-1", staleSnapshot]]));
    const before = await getDefaultSyncDb().get("acct-1", "run-1");

    // Stale Tab 2 enables sync for the same run with its older snapshot.
    const returned = await enroll("acct-1", staleSnapshot);
    const after = await getDefaultSyncDb().get("acct-1", "run-1");

    expect(returned).toEqual(before!.localSnapshot);
    expect(after).toEqual(before);
  });

  it.each(["local", "remote", "copy"] as const)(
    "resolves a re-enrolled run at the deletion revision with %s", async choice => {
      const base = makeRun("re-enrolled");
      const offline = { ...base, name: "Offline progress" };
      await enroll("acct-1", base);
      await syncRuns("acct-1", []);
      const deletion = await deleteSynced("acct-1", base.id);
      expect(deletion.revision).toBe(2);
      await enroll("acct-1", offline);
      const { conflicts } = await syncRuns("acct-1", []);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({ local: offline, reason: "deleted-remotely", remoteRevision: 2 });
      expect((await getDefaultSyncDb().get("acct-1", base.id))?.serverRevision).toBe(2);
      expect(await filterLiveConflicts("acct-1", conflicts)).toEqual(conflicts);
      const result = await resolveConflict("acct-1", conflicts[0], choice);
      if (result.status !== "resolved") throw new Error("Fresh conflict was rejected");
      const row = server.getRow("acct-1", base.id)!;
      if (choice === "local") {
        expect(row.deletedAt).toBeNull();
        expect(row.run).toEqual(offline);
        expect(result.run).toEqual(offline);
      } else {
        expect(row.deletedAt).toBe(deletion.deletedAt);
        expect(result.deleted).toBe(true);
        expect(result.run).toBeNull();
      }
      if (choice === "copy") {
        expect(result.copyRun?.id).not.toBe(base.id);
        expect(result.copyRun).toEqual({ ...offline, id: result.copyRun!.id, name: "Offline progress (Copy)" });
      } else expect(result.copyRun).toBeUndefined();
      expect(await filterLiveConflicts("acct-1", conflicts)).toEqual([]);
      const again = await syncRuns("acct-1", []);
      expect(again.conflicts).toEqual([]);
      expect(again.runs).toEqual(choice === "local" ? [offline] : []);
    },
  );

  it("matches the dialog by lifecycle, local contents and exact conflicting remote, not edit counters", async () => {
    const base = makeRun("content");
    const local = { ...base, name: "Local" };
    await enroll("acct-1", base);
    await syncRuns("acct-1", []);
    server.seedRow("acct-1", { ...base, name: "Remote" }, 2);
    const { conflicts } = await syncRuns("acct-1", [local]);
    const db = getDefaultSyncDb();
    const live = (await db.get("acct-1", base.id))!;
    for (const change of [
      { localSnapshot: { ...local, name: "Edited" } },
      { state: "pending-create" as const },
      { conflictRemoteRevision: 1 },
    ]) {
      const changed = { ...live, ...change };
      await db.put(changed);
      const requests = server.requests.length;
      expect(await filterLiveConflicts("acct-1", conflicts)).toEqual([]);
      expect((await resolveConflict("acct-1", conflicts[0], "remote")).status).toBe("stale");
      expect(await db.get("acct-1", base.id)).toEqual(changed);
      expect(server.requests).toHaveLength(requests);
    }
    await db.put({ ...live, localEditSeq: live.localEditSeq + 1 });
    expect(await filterLiveConflicts("acct-1", conflicts)).toEqual(conflicts);
    expect((await resolveConflict("acct-1", conflicts[0], "remote")).status).toBe("resolved");
  });

  it("ignores a stale 'use cloud version' conflict choice after another tab resolved 'keep this device' and added a catch", async () => {
    const base = makeRun("run-1", {
      name: "Platinum",
      encounters: { "route-1": makeEncounter({ nickname: "BasePip" }) },
    });
    await enroll("acct-1", base);
    await syncRuns("acct-1", [], new AbortController().signal);

    // Another device edits route-1 nickname on server (rev 2); this browser edits it locally -> conflict shown in Tab A and Tab B.
    server.seedRow(
      "acct-1",
      makeRun("run-1", {
        name: "Platinum",
        encounters: { "route-1": makeEncounter({ nickname: "CloudPip" }) },
      }),
      2,
    );
    const localEdit = makeRun("run-1", {
      name: "Platinum",
      encounters: { "route-1": makeEncounter({ nickname: "DevicePip" }) },
    });
    await saveEdits("acct-1", [localEdit], new Map([["run-1", base]]));
    const syncWithConflict = await syncRuns("acct-1", [], new AbortController().signal);
    expect(syncWithConflict.conflicts).toHaveLength(1);
    const shownConflict = syncWithConflict.conflicts[0];
    expect(await filterLiveConflicts("acct-1", [shownConflict])).toHaveLength(1);

    // Tab A resolves "keep this device" -> server advances to rev 3, then Tab A adds a new catch locally (not synced yet).
    const tabAResolve = await resolveConflict("acct-1", shownConflict, "local");
    expect(tabAResolve.status).toBe("resolved");
    expect(await filterLiveConflicts("acct-1", [shownConflict])).toEqual([]);

    const withNewCatch: RunState = {
      ...structuredClone(localEdit),
      encounters: {
        ...structuredClone(localEdit.encounters),
        "route-202": makeEncounter({
          locationId: "route-202",
          pokemonSlug: "shinx",
          nickname: "Lux",
          status: "box",
          encounterId: "enc-route-202",
        }),
      },
    };
    await saveEdits("acct-1", [withNewCatch], new Map([["run-1", localEdit]]));
    const recordBeforeStaleChoice = await getDefaultSyncDb().get("acct-1", "run-1");

    // Tab B clicks "use cloud version" (or "copy") from its now-stale conflict dialog -> must apply nothing and preserve A's catch!
    const tabBStaleRemote = await resolveConflict("acct-1", shownConflict, "remote");
    expect(tabBStaleRemote.status).toBe("stale");
    if (tabBStaleRemote.status !== "stale") throw new Error("Accepted stale choice");
    expect(tabBStaleRemote.run?.encounters["route-1"]?.nickname).toBe("DevicePip");
    expect(tabBStaleRemote.run?.encounters["route-202"]?.pokemonSlug).toBe("shinx");
    expect(tabBStaleRemote).not.toHaveProperty("copyRun");
    expect(await getDefaultSyncDb().get("acct-1", "run-1")).toEqual(recordBeforeStaleChoice);

    const tabBStaleCopy = await resolveConflict("acct-1", shownConflict, "copy");
    expect(tabBStaleCopy.status).toBe("stale");
    if (tabBStaleCopy.status !== "stale") throw new Error("Accepted stale choice");
    expect(tabBStaleCopy).not.toHaveProperty("copyRun");
    expect(await getDefaultSyncDb().get("acct-1", "run-1")).toEqual(recordBeforeStaleChoice);

    // Subsequent sync uploads A's catch cleanly to the server.
    const afterSync = await syncRuns("acct-1", [], new AbortController().signal);
    expect(afterSync.conflicts).toEqual([]);
    expect(afterSync.runs[0].encounters["route-202"]?.pokemonSlug).toBe("shinx");
    expect(server.getRow("acct-1", "run-1")?.run.encounters["route-202"]?.pokemonSlug).toBe("shinx");
  });

  it("ignores a stale 'deleted remotely' conflict choice after the run was restored", async () => {
    // 1. Restored via resolveConflict('local') in Tab A, then Tab B clicks 'remote' on its stale deleted-remotely dialog.
    const base1 = makeRun("run-del-1", { name: "Before Delete" });
    await enroll("acct-1", base1);
    await syncRuns("acct-1", [], new AbortController().signal);
    server.seedRow("acct-1", base1, 2, 1_700_000_000_000);
    const unsynced1 = makeRun("run-del-1", { name: "Keep Me Alive" });
    await saveEdits("acct-1", [unsynced1], new Map([["run-del-1", base1]]));

    const sync1 = await syncRuns("acct-1", [], new AbortController().signal);
    expect(sync1.conflicts).toHaveLength(1);
    const deletedConflict1 = sync1.conflicts[0];
    expect(deletedConflict1.reason).toBe("deleted-remotely");

    const restoredByTabA = await resolveConflict("acct-1", deletedConflict1, "local");
    expect(restoredByTabA.status).toBe("resolved");
    const afterRestore1 = await getDefaultSyncDb().get("acct-1", "run-del-1");
    expect(afterRestore1?.state).toBe("synced");

    const staleAccept1 = await resolveConflict("acct-1", deletedConflict1, "remote");
    expect(staleAccept1.status).toBe("stale");
    if (staleAccept1.status !== "stale") throw new Error("Accepted stale choice");
    expect(staleAccept1).not.toHaveProperty("deleted");
    expect(staleAccept1.run?.name).toBe("Keep Me Alive");
    expect(await getDefaultSyncDb().get("acct-1", "run-del-1")).toEqual(afterRestore1);

    // 2. Restored on another device and synced by Tab A, then Tab B clicks 'remote' or 'copy' on its stale deleted-remotely dialog.
    const base2 = makeRun("run-del-2", { name: "Restored Run" });
    await enroll("acct-1", base2);
    await syncRuns("acct-1", [], new AbortController().signal);
    server.seedRow("acct-1", base2, 2, 1_700_000_000_000);
    const unsynced2 = makeRun("run-del-2", { name: "Offline Edit" });
    await saveEdits("acct-1", [unsynced2], new Map([["run-del-2", base2]]));

    const sync2 = await syncRuns("acct-1", [], new AbortController().signal);
    expect(sync2.conflicts).toHaveLength(1);
    const deletedConflict2 = sync2.conflicts[0];

    // Another device restores run-del-2 on the server (rev 3, active) and Tab A syncs cleanly to rev 4.
    server.seedRow("acct-1", base2, 3, null);
    const syncedAfterRestore = await syncRuns("acct-1", [], new AbortController().signal);
    expect(syncedAfterRestore.conflicts).toEqual([]);
    expect(syncedAfterRestore.runs.find((r) => r.id === "run-del-2")?.name).toBe("Offline Edit");
    const afterRestore2 = await getDefaultSyncDb().get("acct-1", "run-del-2");
    expect(afterRestore2?.state).toBe("synced");
    expect(afterRestore2?.serverRevision).toBe(4);
    expect(await filterLiveConflicts("acct-1", [deletedConflict2])).toEqual([]);

    const staleAccept2 = await resolveConflict("acct-1", deletedConflict2, "remote");
    expect(staleAccept2.status).toBe("stale");
    if (staleAccept2.status !== "stale") throw new Error("Accepted stale choice");
    expect(staleAccept2).not.toHaveProperty("deleted");
    expect(staleAccept2.run?.name).toBe("Offline Edit");
    expect(await getDefaultSyncDb().get("acct-1", "run-del-2")).toEqual(afterRestore2);

    const staleCopy2 = await resolveConflict("acct-1", deletedConflict2, "copy");
    expect(staleCopy2.status).toBe("stale");
    if (staleCopy2.status !== "stale") throw new Error("Accepted stale choice");
    expect(staleCopy2).not.toHaveProperty("copyRun");
    expect(await getDefaultSyncDb().get("acct-1", "run-del-2")).toEqual(afterRestore2);
  });
});
