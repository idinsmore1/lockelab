import type { RunState } from "../types/run";

export const SYNC_DB_NAME = "lockelab-sync-v1";
export const SYNC_DB_VERSION = 1;
export const RUN_RECORDS_STORE = "runRecords";
export const ACCOUNT_INDEX = "byAccount";

export type SyncedRunLifecycleState =
  | "pending-create"
  | "synced"
  | "deleted"
  | "unenrolled";

export type PendingOpKind = "create" | "update" | "delete" | "restore" | "purge";

export interface PendingRequest {
  requestId: string;
  op: PendingOpKind;
  /** Server revision targeted by this request (0 for create-only). */
  baseRevision: number;
  /** Exact run payload bound to `requestId` for create/update retries. */
  run?: RunState;
  /** Epoch milliseconds when the request was first queued. */
  createdAt: number;
}

export interface SyncedRunRecord {
  /** Composite key `[accountId, runId]` prevents cross-account collisions. */
  accountId: string;
  runId: string;
  state: SyncedRunLifecycleState;
  /** Distinguishes new enrollments even when the run ID, contents and edit count repeat. */
  enrollmentId?: string;
  /** Original account run for a conflict copy, used to recognize identical save retries. */
  displacedFrom?: string;
  /** Last server revision known for this run (0 if never created remotely). */
  serverRevision: number;
  /** Last shared snapshot agreed upon with the server (3-way merge base). */
  baseSnapshot: RunState | null;
  /** Latest local snapshot persisted for this account (null only for remote-only deleted stubs). */
  localSnapshot: RunState | null;
  /** True when `localSnapshot` has unsynced edits relative to `baseSnapshot`. */
  dirty: boolean;
  /** Monotonic local edit counter used as a stale guard across async I/O. */
  localEditSeq: number;
  /** In-flight/retryable idempotent request for deduplication across retries and reloads. */
  pendingRequest: PendingRequest | null;
  /** A superseded PUT may have landed before its reply was lost. Never retry this payload. */
  supersededUpload?: { revision: number; run: RunState };
  /** Remote soft-deletion timestamp (ms) when soft-deleted, otherwise null. */
  deletedAt: number | null;
  /** Remote accepted save hash from server metadata, if present. */
  acceptedHash: string | null;
  /** Last server revision that produced an unresolved conflict, if any. */
  conflictRemoteRevision?: number | "missing" | null;
  /** Epoch milliseconds of the last local record update. */
  updatedAt: number;
}

export class SyncStorageError extends Error {
  override readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "SyncStorageError";
    this.cause = cause;
  }
}

export interface SyncDb {
  get(accountId: string, runId: string): Promise<SyncedRunRecord | null>;
  getAllForAccount(accountId: string): Promise<SyncedRunRecord[]>;
  put(record: SyncedRunRecord): Promise<void>;
  putMany(records: SyncedRunRecord[]): Promise<void>;
  delete(accountId: string, runId: string): Promise<void>;
  clearAccount(accountId: string): Promise<void>;
  close(): void;
}

function assertAccountId(accountId: string): void {
  if (typeof accountId !== "string" || accountId.trim().length === 0) {
    throw new SyncStorageError("accountId must be a non-empty string.");
  }
}

function assertRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0) {
    throw new SyncStorageError("runId must be a non-empty string.");
  }
}

function cloneRecord<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new SyncStorageError("IndexedDB request failed.", req.error));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new SyncStorageError("IndexedDB transaction failed.", tx.error));
    tx.onabort = () => reject(new SyncStorageError("IndexedDB transaction aborted.", tx.error));
  });
}

function openIndexedDb(idb: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(dbName, SYNC_DB_VERSION);
    } catch (err) {
      reject(new SyncStorageError("Failed to open IndexedDB.", err));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RUN_RECORDS_STORE)) {
        const store = db.createObjectStore(RUN_RECORDS_STORE, {
          keyPath: ["accountId", "runId"],
        });
        store.createIndex(ACCOUNT_INDEX, "accountId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new SyncStorageError("Failed to open IndexedDB.", req.error));
    req.onblocked = () => reject(new SyncStorageError("IndexedDB open was blocked."));
  });
}

function createIndexedDbAdapter(idb: IDBFactory, dbName = SYNC_DB_NAME): SyncDb {
  let dbPromise: Promise<IDBDatabase> | null = null;
  let openDb: IDBDatabase | null = null;

  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openIndexedDb(idb, dbName)
        .then((db) => {
          openDb = db;
          db.onversionchange = () => {
            db.close();
            if (openDb === db) openDb = null;
            dbPromise = null;
          };
          db.onclose = () => {
            if (openDb === db) openDb = null;
            dbPromise = null;
          };
          return db;
        })
        .catch((err) => {
          dbPromise = null;
          throw err;
        });
    }
    return dbPromise;
  };

  return {
    async get(accountId: string, runId: string): Promise<SyncedRunRecord | null> {
      assertAccountId(accountId);
      assertRunId(runId);
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readonly");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      const result = await requestToPromise<SyncedRunRecord | undefined>(
        store.get([accountId, runId]),
      );
      await transactionDone(tx);
      return result ? cloneRecord(result) : null;
    },

    async getAllForAccount(accountId: string): Promise<SyncedRunRecord[]> {
      assertAccountId(accountId);
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readonly");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      const index = store.index(ACCOUNT_INDEX);
      const results = await requestToPromise<SyncedRunRecord[]>(index.getAll(accountId));
      await transactionDone(tx);
      return results.map(cloneRecord);
    },

    async put(record: SyncedRunRecord): Promise<void> {
      assertAccountId(record.accountId);
      assertRunId(record.runId);
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readwrite");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      store.put(cloneRecord(record));
      await transactionDone(tx);
    },

    async putMany(records: SyncedRunRecord[]): Promise<void> {
      if (records.length === 0) return;
      for (const record of records) {
        assertAccountId(record.accountId);
        assertRunId(record.runId);
      }
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readwrite");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      try {
        for (const record of records) store.put(cloneRecord(record));
      } catch (error) {
        // Synchronous put errors do not automatically roll back earlier requests.
        tx.abort();
        throw error;
      }
      await transactionDone(tx);
    },

    async delete(accountId: string, runId: string): Promise<void> {
      assertAccountId(accountId);
      assertRunId(runId);
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readwrite");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      store.delete([accountId, runId]);
      await transactionDone(tx);
    },

    async clearAccount(accountId: string): Promise<void> {
      assertAccountId(accountId);
      const db = await getDb();
      const tx = db.transaction(RUN_RECORDS_STORE, "readwrite");
      const store = tx.objectStore(RUN_RECORDS_STORE);
      const index = store.index(ACCOUNT_INDEX);
      // Snapshots may each contain several copies of a run. Read only keys.
      const keys = await requestToPromise(index.getAllKeys(accountId));
      for (const key of keys) store.delete(key);
      await transactionDone(tx);
    },

    close(): void {
      if (openDb) {
        openDb.close();
        openDb = null;
      }
      dbPromise = null;
    },
  };
}

/**
 * In-memory fallback used only when `globalThis.indexedDB` is unavailable
 * (e.g., SSR or non-browser test environments that do not mock IndexedDB).
 */
export function createMemorySyncDb(): SyncDb {
  const accounts = new Map<string, Map<string, SyncedRunRecord>>();

  const getAccountMap = (accountId: string): Map<string, SyncedRunRecord> => {
    let map = accounts.get(accountId);
    if (!map) {
      map = new Map();
      accounts.set(accountId, map);
    }
    return map;
  };

  return {
    async get(accountId: string, runId: string): Promise<SyncedRunRecord | null> {
      assertAccountId(accountId);
      assertRunId(runId);
      const rec = accounts.get(accountId)?.get(runId);
      return rec ? cloneRecord(rec) : null;
    },

    async getAllForAccount(accountId: string): Promise<SyncedRunRecord[]> {
      assertAccountId(accountId);
      const map = accounts.get(accountId);
      if (!map) return [];
      return Array.from(map.values(), cloneRecord);
    },

    async put(record: SyncedRunRecord): Promise<void> {
      assertAccountId(record.accountId);
      assertRunId(record.runId);
      getAccountMap(record.accountId).set(record.runId, cloneRecord(record));
    },

    async putMany(records: SyncedRunRecord[]): Promise<void> {
      for (const record of records) {
        assertAccountId(record.accountId);
        assertRunId(record.runId);
      }
      for (const record of records) {
        getAccountMap(record.accountId).set(record.runId, cloneRecord(record));
      }
    },

    async delete(accountId: string, runId: string): Promise<void> {
      assertAccountId(accountId);
      assertRunId(runId);
      accounts.get(accountId)?.delete(runId);
    },

    async clearAccount(accountId: string): Promise<void> {
      assertAccountId(accountId);
      accounts.delete(accountId);
    },

    close(): void {
      accounts.clear();
    },
  };
}

/** Create a SyncDb backed by an explicit IDBFactory (or default global `indexedDB`). */
export function createSyncDb(idbFactory?: IDBFactory, dbName = SYNC_DB_NAME): SyncDb {
  const factory =
    idbFactory ?? (typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined);
  if (factory && typeof factory.open === "function") {
    return createIndexedDbAdapter(factory, dbName);
  }
  return createMemorySyncDb();
}

let defaultDb: SyncDb | null = null;
let defaultIdbFactory: IDBFactory | undefined = undefined;

/**
 * Returns the shared default SyncDb instance, automatically recreating it if
 * `globalThis.indexedDB` changes (useful in tests that install/swap an IDB mock).
 */
export function getDefaultSyncDb(): SyncDb {
  const currentFactory = typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
  if (!defaultDb || defaultIdbFactory !== currentFactory) {
    defaultDb?.close();
    defaultIdbFactory = currentFactory;
    defaultDb = createSyncDb(currentFactory);
  }
  return defaultDb;
}

/** Reset the cached default SyncDb instance (for test isolation). */
export function resetDefaultSyncDb(): void {
  defaultDb?.close();
  defaultDb = null;
  defaultIdbFactory = undefined;
}
