import { describe, expect, it } from "vitest";
import type { RunState } from "../types/run";
import {
  ACCOUNT_INDEX,
  RUN_RECORDS_STORE,
  SYNC_DB_VERSION,
  SyncStorageError,
  createMemorySyncDb,
  createSyncDb,
  type SyncedRunRecord,
} from "./db";

/**
 * Spec-faithful in-memory mock of IndexedDB (`IDBFactory`) so `db.ts`'s real
 * IndexedDB code path (open, upgrade, composite keyPath, index queries, transactions,
 * and error propagation) is exercised in Vitest's Node runtime.
 */
export function createMockIdbFactory(options?: { failNextPut?: boolean }): {
  factory: IDBFactory;
  getStoreSnapshot: (dbName?: string) => Map<string, unknown>;
  setFailNextPut: (fail: boolean) => void;
} {
  let failNextPut = options?.failNextPut ?? false;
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
    if (Array.isArray(keyPath)) {
      return keyPath.map((k) => obj[k]);
    }
    return obj[keyPath];
  };

  const makeRequest = <T>(): {
    req: IDBRequest<T>;
    succeed: (val: T) => void;
    fail: (err: Error) => void;
  } => {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    return {
      req: req as unknown as IDBRequest<T>,
      succeed(val: T) {
        req.result = val;
        queueMicrotask(() => {
          const handler = req.onsuccess as ((ev: Event) => void) | null;
          handler?.({} as Event);
        });
      },
      fail(err: Error) {
        req.error = err;
        queueMicrotask(() => {
          const handler = req.onerror as ((ev: Event) => void) | null;
          handler?.({} as Event);
        });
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
        objectStoreNames: {
          contains: (storeName: string) => dbEntry!.stores.has(storeName),
        },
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
        transaction(storeName: string, _mode: IDBTransactionMode) {
          const storeEntry = dbEntry!.stores.get(storeName);
          if (!storeEntry) throw new Error(`Store '${storeName}' not found.`);
          let txFailed: Error | null = null;
          const txObj: Record<string, unknown> = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore(reqStoreName: string) {
              if (reqStoreName !== storeName) throw new Error("Unknown store");
              return {
                get(key: unknown) {
                  const { req, succeed } = makeRequest<unknown>();
                  const raw = storeEntry.rows.get(encodeKey(key));
                  succeed(raw !== undefined ? structuredClone(raw) : undefined);
                  return req;
                },
                put(value: unknown) {
                  const { req, succeed, fail } = makeRequest<unknown>();
                  if (failNextPut) {
                    failNextPut = false;
                    const err = new Error("QuotaExceededError");
                    txFailed = err;
                    fail(err);
                    return req;
                  }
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
                  const indexKeyPath = storeEntry.indexes.get(indexName);
                  if (!indexKeyPath) throw new Error(`Index '${indexName}' not found.`);
                  return {
                    getAllKeys(query: unknown) {
                      const { req, succeed } = makeRequest<unknown[]>();
                      const keys = [];
                      for (const row of storeEntry.rows.values()) {
                        const record = row as Record<string, unknown>;
                        if (record[indexKeyPath] === query) keys.push([record.accountId, record.runId]);
                      }
                      succeed(keys);
                      return req;
                    },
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

          // Complete or error transaction on next macrotask/microtask turn after requests fire.
          setTimeout(() => {
            if (txFailed) {
              txObj.error = txFailed;
              const onerr = txObj.onerror as ((ev: Event) => void) | null;
              onerr?.({} as Event);
            } else {
              const oncomp = txObj.oncomplete as ((ev: Event) => void) | null;
              oncomp?.({} as Event);
            }
          }, 0);

          return txObj;
        },
        close() {
          const onclose = dbObj.onclose as ((ev: Event) => void) | null;
          onclose?.({} as Event);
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
          const onupgrade = openReq.onupgradeneeded as ((ev: Event) => void) | null;
          onupgrade?.({} as Event);
        }
        const onsuccess = openReq.onsuccess as ((ev: Event) => void) | null;
        onsuccess?.({} as Event);
      });

      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    getStoreSnapshot(dbName = "lockelab-sync-v1") {
      return new Map(databases.get(dbName)?.stores.get(RUN_RECORDS_STORE)?.rows ?? []);
    },
    setFailNextPut(fail: boolean) {
      failNextPut = fail;
    },
  };
}

function makeRun(id: string, name = "Platinum Run"): RunState {
  return {
    id,
    name,
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: ["first-encounter", "dupes-clause"],
    encounters: {},
    beatenTrainers: {},
  };
}

function makeRecord(accountId: string, runId: string, name = "Run"): SyncedRunRecord {
  const run = makeRun(runId, name);
  return {
    accountId,
    runId,
    state: "synced",
    serverRevision: 1,
    baseSnapshot: run,
    localSnapshot: run,
    dirty: false,
    localEditSeq: 1,
    pendingRequest: null,
    deletedAt: null,
    acceptedHash: null,
    updatedAt: 1000,
  };
}

describe("SyncDb (IndexedDB & memory fallback)", () => {
  it("opens IndexedDB, runs schema upgrade, and isolates records by accountId", async () => {
    const mock = createMockIdbFactory();
    const db = createSyncDb(mock.factory);

    await db.put(makeRecord("acct-1", "run-shared", "Account 1 Run"));
    await db.put(makeRecord("acct-2", "run-shared", "Account 2 Run"));
    await db.put(makeRecord("acct-1", "run-only-1", "Only 1"));

    const a1 = await db.get("acct-1", "run-shared");
    const a2 = await db.get("acct-2", "run-shared");
    expect(a1?.localSnapshot?.name).toBe("Account 1 Run");
    expect(a2?.localSnapshot?.name).toBe("Account 2 Run");

    const allA1 = await db.getAllForAccount("acct-1");
    expect(allA1.map((r) => r.runId).sort()).toEqual(["run-only-1", "run-shared"]);

    const allA2 = await db.getAllForAccount("acct-2");
    expect(allA2.map((r) => r.runId)).toEqual(["run-shared"]);

    // Clearing acct-1 must not touch acct-2.
    await db.clearAccount("acct-1");
    expect(await db.getAllForAccount("acct-1")).toEqual([]);
    expect((await db.get("acct-2", "run-shared"))?.localSnapshot?.name).toBe("Account 2 Run");

    // Verify expected store constants.
    expect(SYNC_DB_VERSION).toBe(1);
    expect(ACCOUNT_INDEX).toBe("byAccount");
    expect(mock.getStoreSnapshot().size).toBe(1);

    db.close();
  });

  it("deep-clones stored and retrieved records so external mutations cannot corrupt DB state", async () => {
    const mock = createMockIdbFactory();
    const db = createSyncDb(mock.factory);

    const rec = makeRecord("acct-1", "run-1", "Original");
    await db.put(rec);
    rec.localSnapshot!.name = "Mutated After Put";

    const loaded = await db.get("acct-1", "run-1");
    expect(loaded?.localSnapshot?.name).toBe("Original");
    loaded!.localSnapshot!.name = "Mutated After Get";

    const loadedAgain = await db.get("acct-1", "run-1");
    expect(loadedAgain?.localSnapshot?.name).toBe("Original");

    db.close();
  });

  it("supports putMany and delete across IndexedDB reopen (simulated reload)", async () => {
    const mock = createMockIdbFactory();
    const db1 = createSyncDb(mock.factory);

    await db1.putMany([
      makeRecord("acct-1", "run-a", "Run A"),
      makeRecord("acct-1", "run-b", "Run B"),
    ]);
    await db1.delete("acct-1", "run-a");
    db1.close();

    // New SyncDb instance against the same underlying IDBFactory simulates a page reload.
    const db2 = createSyncDb(mock.factory);
    expect(await db2.get("acct-1", "run-a")).toBeNull();
    expect((await db2.get("acct-1", "run-b"))?.localSnapshot?.name).toBe("Run B");
    db2.close();
  });

  it("propagates IndexedDB write failures as SyncStorageError", async () => {
    const mock = createMockIdbFactory({ failNextPut: true });
    const db = createSyncDb(mock.factory);

    await expect(db.put(makeRecord("acct-1", "run-1"))).rejects.toBeInstanceOf(SyncStorageError);
    db.close();
  });

  it("rejects empty accountId or runId in both IndexedDB and memory adapters", async () => {
    const mock = createMockIdbFactory();
    for (const db of [createSyncDb(mock.factory), createMemorySyncDb()]) {
      await expect(db.get("", "run-1")).rejects.toBeInstanceOf(SyncStorageError);
      await expect(db.get("acct-1", "  ")).rejects.toBeInstanceOf(SyncStorageError);
      await expect(db.getAllForAccount("")).rejects.toBeInstanceOf(SyncStorageError);
      db.close();
    }
  });
});
