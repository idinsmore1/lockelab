import type { RunState } from "../types/run";
import { isFiniteNum, isPlainObject, isSafeKey } from "../state/guards";
import {
  getDefaultSyncDb,
  type PendingRequest,
  type SyncDb,
  type SyncedRunRecord,
} from "./db";
import {
  deepClone,
  deepEqual,
  mergeRun,
  validateRunState,
  type ConflictField,
  type ConflictReason,
} from "./merge";

export type { ConflictField, ConflictReason } from "./merge";
export { deepEqual } from "./merge";
export type { PendingOpKind, PendingRequest, SyncDb, SyncedRunLifecycleState, SyncedRunRecord } from "./db";
export { SyncStorageError } from "./db";

export const ACCOUNT_HEADER = "X-LockeLab-Account";
const MAX_MERGE_RETRY_ATTEMPTS = 3;

export interface RemoteMeta {
  id: string;
  revision: number;
  deletedAt: number | null;
  acceptedHash: string | null;
}

export interface Conflict {
  /** Deterministic identifier for this conflict instance. */
  id: string;
  runId: string;
  reason: ConflictReason;
  /** Last shared snapshot, or null when missing-base recovery is needed. */
  base: RunState | null;
  /** Local version of the run at the time the conflict was detected. */
  local: RunState;
  /** Remote server version, or null when the run was deleted/purged remotely. */
  remote: RunState | null;
  /** Server revision this conflict was computed against, or null if purged/missing on server. */
  remoteRevision: number | null;
  /** Server soft-deletion timestamp (ms) if recoverable, or null if active or permanently purged. */
  deletedAt: number | null;
  /** Field-level / constraint-level differences for UI review. */
  fields: ConflictField[];
  /** Lifecycle and edit sequence when the dialog was built. */
  localState: SyncedRunRecord["state"];
  enrollmentId?: string;
  localEditSeq: number;
  /** Remote accepted save hash if known. */
  remoteAcceptedHash: string | null;
}

export type ConflictChoice = "local" | "remote" | "copy";

export interface SyncResult {
  enrollmentIds?: Map<string, string | undefined>;
  /** Updated actively enrolled runs ONLY (never non-enrolled local runs or deleted runs). */
  runs: RunState[];
  /** Conflicts requiring explicit user review via `resolveConflict`. */
  conflicts: Conflict[];
  /** Recoverable soft-deleted runs (`deletedAt !== null`) and remotely purged enrolled runs (`deletedAt === null`). */
  deleted: RemoteMeta[];
}

export interface DisplacedEdit {
  runId: string;
  /** Clone of the stored snapshot that was kept intact in IndexedDB. */
  kept: RunState;
  /** The caller's clashing edit packaged as a separate enrolled run. */
  copy: RunState;
}

export interface SaveEditsResult {
  /** Runs whose saved snapshot includes newer stored changes the caller did not have. */
  rebased: RunState[];
  /** Clashing edits preserved as separate enrolled runs without touching the originals. */
  displaced: DisplacedEdit[];
  /** True when at least one IndexedDB record was updated. */
  changed: boolean;
}

export type ResolveConflictResult =
  | { status: "stale"; run: RunState | null }
  | {
      status: "resolved";
      /** Updated synced run for `conflict.runId`, or `null` if the run is now deleted. */
      run: RunState | null;
      /** Populated when `choice === "copy"` with a fresh run ID (not auto-enrolled in cloud sync). */
      copyRun?: RunState;
      revision: number | null;
      deleted?: boolean;
    }
  | {
      /** Returned when the server revision or local edits advanced during review and still conflict. */
      status: "conflict";
      conflict: Conflict;
    };

export interface DeleteSyncedResult {
  id: string;
  revision: number;
  deletedAt: number | null;
  /** False when the delete was persisted offline and queued for the next `syncRuns`. */
  synced: boolean;
}

export interface RestoreSyncedResult {
  run: RunState;
  revision: number;
}

export interface PurgeSyncedResult {
  id: string;
  revision: number;
}

export class SyncHttpError extends Error {
  readonly status: number;
  readonly revision?: number;
  readonly deletedAt?: number | null;
  readonly body?: unknown;

  constructor(
    message: string,
    status: number,
    options?: { revision?: number; deletedAt?: number | null; body?: unknown },
  ) {
    super(message);
    this.name = "SyncHttpError";
    this.status = status;
    this.revision = options?.revision;
    this.deletedAt = options?.deletedAt;
    this.body = options?.body;
  }
}

export class SyncConflictResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncConflictResolutionError";
  }
}

export class SyncValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncValidationError";
  }
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error("Sync operation aborted.");
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
}

function assertAccountId(accountId: string): void {
  if (typeof accountId !== "string" || accountId.trim().length === 0) {
    throw new SyncValidationError("accountId must be a non-empty string.");
  }
}

function assertRunId(id: string): void {
  if (typeof id !== "string" || id.trim().length === 0 || !isSafeKey(id)) {
    throw new SyncValidationError("run id must be a non-empty safe string.");
  }
}

function generateRequestId(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function generateFreshRunId(): string {
  const suffix =
    typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `run-${Date.now()}-${suffix}`;
}

export const DISPLACED_COPY_SUFFIX = "(conflicting edits from another tab)";

function makeCopyRunName(name: string): string {
  const trimmed = name.trim() || "Run";
  return `${trimmed} (Copy)`;
}

function makeDisplacedCopyRunName(name: string): string {
  const trimmed = name.trim() || "Run";
  return `${trimmed} ${DISPLACED_COPY_SUFFIX}`;
}

export function makeDisplacedCopy(source: RunState): RunState {
  return {
    ...deepClone(source),
    id: generateFreshRunId(),
    name: makeDisplacedCopyRunName(source.name),
  };
}

function requireValidRun(raw: unknown, context: string): RunState {
  const res = validateRunState(raw);
  if (!res.ok) {
    throw new SyncValidationError(`${context}: ${res.error}`);
  }
  return res.run;
}

function makeConflict(params: Omit<Conflict, "id">): Conflict {
  return {
    id: `${params.enrollmentId ?? ""}:${params.runId}:${params.remoteRevision ?? "missing"}:${params.localEditSeq}`,
    ...params,
    base: params.base ? deepClone(params.base) : null,
    local: deepClone(params.local),
    remote: params.remote ? deepClone(params.remote) : null,
  };
}

// ---------------------------------------------------------------------------
// Web Locks coordination with in-process fallback mutex
// ---------------------------------------------------------------------------

const fallbackLocks = new Map<string, Promise<void>>();

async function withFallbackLock<T>(
  lockName: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  throwIfAborted(signal);
  const prev = fallbackLocks.get(lockName) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  fallbackLocks.set(lockName, chained);

  try {
    if (signal) {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(createAbortError(signal));
          return;
        }
        const onAbort = (): void => reject(createAbortError(signal));
        signal.addEventListener("abort", onAbort, { once: true });
        prev.then(
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
        );
      });
    } else {
      await prev;
    }
    throwIfAborted(signal);
    return await fn();
  } finally {
    release();
    if (fallbackLocks.get(lockName) === chained) {
      fallbackLocks.delete(lockName);
    }
  }
}

async function withNamedLock<T>(
  lockName: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  throwIfAborted(signal);
  const nav = typeof globalThis !== "undefined" ? globalThis.navigator : undefined;
  const locks = nav?.locks;
  if (locks && typeof locks.request === "function") {
    const options: LockOptions = signal ? { mode: "exclusive", signal } : { mode: "exclusive" };
    return locks.request(lockName, options, async () => {
      throwIfAborted(signal);
      return fn();
    });
  }
  return withFallbackLock(lockName, signal, fn);
}

function withAccountNetLock<T>(
  accountId: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  return withNamedLock(`lockelab:sync:net:v1:${accountId}`, signal, fn);
}

function withAccountDbLock<T>(
  accountId: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  return withNamedLock(`lockelab:sync:db:v1:${accountId}`, signal, fn);
}

// ---------------------------------------------------------------------------
// Same-origin HTTP API client
// ---------------------------------------------------------------------------

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof SyncHttpError) {
    return err.status >= 500 || err.status === 429 || err.status === 408;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return false;
  }
  return err instanceof TypeError;
}

async function parseJsonResponse(res: Response, endpoint: string): Promise<unknown> {
  if (res.status === 204) return {};
  const contentType = res.headers.get("content-type") ?? "";
  const text = await res.text();
  if (!text.trim()) return {};
  // Guard against SPA HTML fallback responses masquerading as API payloads.
  if (contentType && !contentType.toLowerCase().includes("json")) {
    throw new SyncHttpError(
      `Expected JSON from ${endpoint}, received '${contentType}'.`,
      res.status,
      { body: text.slice(0, 200) },
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SyncHttpError(`Invalid JSON response from ${endpoint}.`, res.status, {
      body: text.slice(0, 200),
    });
  }
}

// One tab-local snapshot per open sync DB. Never use a cached list without
// authenticated server confirmation, including after an account switch.
const runLists = new WeakMap<SyncDb, { accountId: string; tag: string; runs: RemoteMeta[] }>();

async function apiRequest(
  accountId: string,
  path: string,
  init: {
    method: "GET" | "PUT" | "DELETE" | "POST";
    body?: Record<string, unknown>;
    signal?: AbortSignal;
    ifNoneMatch?: string;
  },
): Promise<{ status: number; data: unknown; tag: string | null }> {
  throwIfAborted(init.signal);
  const headers: Record<string, string> = {
    Accept: "application/json",
    [ACCOUNT_HEADER]: accountId,
  };
  if (init.ifNoneMatch) headers["If-None-Match"] = init.ifNoneMatch;
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }

  const res = await fetch(path, {
    method: init.method,
    headers,
    body,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    mode: "same-origin",
    signal: init.signal,
  });

  const tag = res.headers.get("ETag");
  if (res.status === 304 && init.ifNoneMatch) {
    if (tag === init.ifNoneMatch) return { status: 304, data: null, tag };
    // An intermediary may strip or rewrite the validator. Retry unconditionally once.
    return apiRequest(accountId, path, { ...init, ifNoneMatch: undefined });
  }
  const data = await parseJsonResponse(res, `${init.method} ${path}`);

  if (!res.ok) {
    const obj = isPlainObject(data) ? data : {};
    const rev = isFiniteNum(obj.revision)
      ? obj.revision
      : isFiniteNum(obj.currentRevision)
        ? obj.currentRevision
        : undefined;
    const deletedAt =
      obj.deletedAt === null || isFiniteNum(obj.deletedAt) ? obj.deletedAt : undefined;
    const msg =
      typeof obj.error === "string" && obj.error.trim()
        ? obj.error
        : `${init.method} ${path} failed with HTTP ${res.status}.`;
    throw new SyncHttpError(msg, res.status, { revision: rev, deletedAt, body: data });
  }

  // Avoid a guaranteed conditional miss after our own successful mutation.
  if (init.method !== "GET") runLists.delete(getDb());
  return { status: res.status, data, tag };
}

function parseRemoteMeta(raw: unknown): RemoteMeta {
  if (!isPlainObject(raw)) {
    throw new SyncValidationError("Invalid remote run metadata entry.");
  }
  if (typeof raw.id !== "string" || !raw.id.trim() || !isSafeKey(raw.id)) {
    throw new SyncValidationError("Invalid 'id' in remote run metadata.");
  }
  if (!isFiniteNum(raw.revision) || raw.revision < 0) {
    throw new SyncValidationError(`Invalid 'revision' for remote run '${raw.id}'.`);
  }
  if (raw.deletedAt !== null && !isFiniteNum(raw.deletedAt)) {
    throw new SyncValidationError(`Invalid 'deletedAt' for remote run '${raw.id}'.`);
  }
  if (raw.acceptedHash !== null && raw.acceptedHash !== undefined && typeof raw.acceptedHash !== "string") {
    throw new SyncValidationError(`Invalid 'acceptedHash' for remote run '${raw.id}'.`);
  }
  return {
    id: raw.id,
    revision: raw.revision,
    deletedAt: raw.deletedAt,
    acceptedHash: raw.acceptedHash ?? null,
  };
}

async function apiListRuns(accountId: string, signal?: AbortSignal): Promise<RemoteMeta[]> {
  const db = getDb();
  const previous = runLists.get(db);
  const cached = previous?.accountId === accountId ? previous : undefined;
  const { status, data, tag } = await apiRequest(accountId, "/api/runs", {
    method: "GET", signal, ifNoneMatch: cached?.tag,
  });
  // Reuse metadata only. The merge loop must still process pending local edits.
  if (status === 304 && cached) return deepClone(cached.runs);
  if (!isPlainObject(data) || !Array.isArray(data.runs)) {
    throw new SyncValidationError("GET /api/runs returned invalid payload shape.");
  }
  const runs = data.runs.map(parseRemoteMeta);
  if (tag) runLists.set(db, { accountId, tag, runs: deepClone(runs) });
  else runLists.delete(db);
  return runs;
}

async function apiGetRun(
  accountId: string,
  id: string,
  signal?: AbortSignal,
): Promise<{ run: RunState; revision: number; acceptedHash: string | null }> {
  const { data } = await apiRequest(accountId, `/api/runs/${encodeURIComponent(id)}`, {
    method: "GET",
    signal,
  });
  if (!isPlainObject(data) || !isFiniteNum(data.revision)) {
    throw new SyncValidationError(`GET /api/runs/${id} returned invalid payload shape.`);
  }
  const run = requireValidRun(data.run, `Remote run '${id}'`);
  if (run.id !== id) {
    throw new SyncValidationError(`Remote run id mismatch: expected '${id}', got '${run.id}'.`);
  }
  const acceptedHash =
    typeof data.acceptedHash === "string" ? data.acceptedHash : null;
  return { run, revision: data.revision, acceptedHash };
}

async function apiPutRun(
  accountId: string,
  id: string,
  payload: { run: RunState; revision: number; requestId: string },
  signal?: AbortSignal,
): Promise<{ revision: number }> {
  const { data } = await apiRequest(accountId, `/api/runs/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: payload,
    signal,
  });
  if (!isPlainObject(data) || !isFiniteNum(data.revision)) {
    throw new SyncValidationError(`PUT /api/runs/${id} returned invalid revision.`);
  }
  return { revision: data.revision };
}

async function apiDeleteRun(
  accountId: string,
  id: string,
  payload: { revision: number; requestId: string },
  signal?: AbortSignal,
): Promise<{ revision: number; deletedAt?: number }> {
  const { data } = await apiRequest(accountId, `/api/runs/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: payload,
    signal,
  });
  if (!isPlainObject(data) || !isFiniteNum(data.revision)) {
    throw new SyncValidationError(`DELETE /api/runs/${id} returned invalid revision.`);
  }
  return {
    revision: data.revision,
    ...(isFiniteNum(data.deletedAt) ? { deletedAt: data.deletedAt } : {}),
  };
}

async function apiRestoreRun(
  accountId: string,
  id: string,
  payload: { revision: number; requestId: string },
  signal?: AbortSignal,
): Promise<{ revision: number; run?: RunState }> {
  const { data } = await apiRequest(accountId, `/api/runs/${encodeURIComponent(id)}/restore`, {
    method: "POST",
    body: payload,
    signal,
  });
  if (!isPlainObject(data) || !isFiniteNum(data.revision)) {
    throw new SyncValidationError(`POST /api/runs/${id}/restore returned invalid revision.`);
  }
  const run = data.run !== undefined ? requireValidRun(data.run, `Restored run '${id}'`) : undefined;
  return { revision: data.revision, ...(run ? { run } : {}) };
}

async function apiPurgeRun(
  accountId: string,
  id: string,
  payload: { revision: number; requestId: string },
  signal?: AbortSignal,
): Promise<{ revision: number }> {
  const { status, data } = await apiRequest(
    accountId,
    `/api/runs/${encodeURIComponent(id)}/purge`,
    {
      method: "POST",
      body: payload,
      signal,
    },
  );
  if (status === 204) return { revision: payload.revision };
  if (!isPlainObject(data) || !isFiniteNum(data.revision)) {
    throw new SyncValidationError(`POST /api/runs/${id}/purge returned invalid revision.`);
  }
  return { revision: data.revision };
}

// ---------------------------------------------------------------------------
// Internal record helpers
// ---------------------------------------------------------------------------

function isActivelyEnrolled(rec: SyncedRunRecord | null | undefined): rec is SyncedRunRecord {
  return rec != null && (rec.state === "pending-create" || rec.state === "synced") && rec.localSnapshot !== null;
}

function getDb(db?: SyncDb): SyncDb {
  return db ?? getDefaultSyncDb();
}

async function ensurePendingRequest(
  db: SyncDb,
  accountId: string,
  runId: string,
  op: PendingRequest["op"],
  baseRevision: number,
  run: RunState | undefined,
  signal?: AbortSignal,
): Promise<{ request: PendingRequest; editSeq: number } | null> {
  return withAccountDbLock(accountId, signal, async () => {
    const live = await db.get(accountId, runId);
    if (!live) return null;
    const existing = live.pendingRequest;
    if (
      existing &&
      existing.op === op &&
      existing.baseRevision === baseRevision &&
      (run === undefined || deepEqual(existing.run, run))
    ) {
      return { request: deepClone(existing), editSeq: live.localEditSeq };
    }
    const next: PendingRequest = {
      requestId: generateRequestId(),
      op,
      baseRevision,
      ...(run !== undefined ? { run: deepClone(run) } : {}),
      createdAt: Date.now(),
    };
    await db.put({ ...live, pendingRequest: next, updatedAt: Date.now() });
    return { request: deepClone(next), editSeq: live.localEditSeq };
  });
}

async function prepareLiveUploadRequest(
  db: SyncDb,
  accountId: string,
  runId: string,
  expectedState: "pending-create" | "synced",
  baseRevision: number,
  signal?: AbortSignal,
): Promise<{ request: PendingRequest; uploaded: RunState; editSeq: number } | null> {
  return withAccountDbLock(accountId, signal, async () => {
    const live = await db.get(accountId, runId);
    if (!isActivelyEnrolled(live) || live.state !== expectedState) return null;
    if (expectedState === "synced" && (live.serverRevision !== baseRevision || !live.dirty)) {
      return null;
    }
    const op: PendingRequest["op"] = expectedState === "pending-create" ? "create" : "update";
    const payload = live.localSnapshot as RunState;
    const existing = live.pendingRequest;
    if (
      existing &&
      existing.op === op &&
      existing.baseRevision === baseRevision &&
      deepEqual(existing.run, payload)
    ) {
      return {
        request: deepClone(existing),
        uploaded: deepClone(payload),
        editSeq: live.localEditSeq,
      };
    }
    const next: PendingRequest = {
      requestId: generateRequestId(),
      op,
      baseRevision,
      run: deepClone(payload),
      createdAt: Date.now(),
    };
    await db.put({ ...live, pendingRequest: next, updatedAt: Date.now() });
    return {
      request: deepClone(next),
      uploaded: deepClone(payload),
      editSeq: live.localEditSeq,
    };
  });
}

function newEnrollment(accountId: string, run: RunState): SyncedRunRecord {
  return {
    accountId,
    runId: run.id,
    state: "pending-create",
    enrollmentId: generateRequestId(),
    serverRevision: 0,
    baseSnapshot: null,
    localSnapshot: run,
    dirty: true,
    localEditSeq: 1,
    pendingRequest: null,
    deletedAt: null,
    acceptedHash: null,
    updatedAt: Date.now(),
  };
}

interface ApplyEditsResult {
  byId: Map<string, SyncedRunRecord>;
  rebased: RunState[];
  displaced: DisplacedEdit[];
  changed: boolean;
}

async function applyLocalEditsToEnrolledLocked(
  db: SyncDb,
  accountId: string,
  runs: RunState[],
  editsOnly = false,
  bases?: ReadonlyMap<string, RunState | null>,
): Promise<ApplyEditsResult> {
  const existing: SyncedRunRecord[] = [];
  if (editsOnly) {
    for (const id of new Set(runs.map(r => r.id))) {
      const record = await db.get(accountId, id);
      if (record) existing.push(record);
    }
  } else {
    existing.push(...await db.getAllForAccount(accountId));
  }
  const byId = new Map(existing.map((r) => [r.runId, r]));
  const toSave = new Map<string, SyncedRunRecord>();
  const rebased: RunState[] = [];
  const displaced: DisplacedEdit[] = [];
  let accountRecords: SyncedRunRecord[] | undefined;
  const now = Date.now();

  const writeSnapshot = (rec: SyncedRunRecord, nextSnapshot: RunState): void => {
    const dirty =
      rec.state === "pending-create" ||
      rec.baseSnapshot === null ||
      !deepEqual(nextSnapshot, rec.baseSnapshot);
    // Keep pendingRequest only while its payload still matches the new snapshot.
    const pendingStillMatches =
      rec.pendingRequest !== null &&
      (rec.pendingRequest.op === "create" || rec.pendingRequest.op === "update") &&
      deepEqual(rec.pendingRequest.run, nextSnapshot);
    const updated: SyncedRunRecord = {
      ...rec,
      localSnapshot: nextSnapshot,
      dirty,
      localEditSeq: rec.localEditSeq + 1,
      pendingRequest: pendingStillMatches ? rec.pendingRequest : null,
      supersededUpload: !pendingStillMatches && rec.pendingRequest?.run
        ? { revision: rec.pendingRequest.baseRevision + 1, run: rec.pendingRequest.run }
        : rec.supersededUpload,
      updatedAt: now,
    };
    byId.set(rec.runId, updated);
    toSave.set(rec.runId, updated);
  };

  for (const rawRun of runs) {
    let rec = byId.get(rawRun.id);
    // A tab may still be showing the run while DELETE is in flight. A
    // subsequent edit supersedes that intent. If the server did delete it,
    // normal reconciliation offers the offline edit as a separate run.
    if (editsOnly && bases?.has(rawRun.id) && rec?.pendingRequest?.op === "delete" && rec.localSnapshot) {
      rec = { ...rec, state: "synced", deletedAt: null, pendingRequest: null };
    }
    if (!isActivelyEnrolled(rec)) continue;
    const cloned = requireValidRun(rawRun, `Local run '${rawRun.id}'`);
    const stored = rec.localSnapshot as RunState;

    if (deepEqual(cloned, stored)) continue;

    if (!bases || !bases.has(rawRun.id)) {
      writeSnapshot(rec, cloned);
      continue;
    }

    const rawBase = bases.get(rawRun.id) ?? null;
    if (rawBase !== null && deepEqual(rawBase, stored)) {
      writeSnapshot(rec, cloned);
      continue;
    }

    const adoptedBase =
      rawBase === null ? null : requireValidRun(rawBase, `Base run '${rawRun.id}'`);
    if (adoptedBase !== null && adoptedBase.id !== rawRun.id) {
      throw new SyncValidationError(
        `Base run id mismatch: expected '${rawRun.id}', got '${adoptedBase.id}'.`,
      );
    }

    const mergeRes = mergeRun(adoptedBase, cloned, stored);
    if (mergeRes.status === "merged") {
      if (!deepEqual(mergeRes.merged, stored)) {
        writeSnapshot(rec, mergeRes.merged);
      }
      if (!deepEqual(mergeRes.merged, cloned)) {
        rebased.push(deepClone(mergeRes.merged));
      }
      continue;
    }

    // Only clashes need an account scan. Reuse an unchanged copy on retry,
    // even if another tab has already uploaded it.
    accountRecords ??= await db.getAllForAccount(accountId);
    const candidate = makeDisplacedCopy(cloned);
    const existingCopy = accountRecords.find(r =>
      r.displacedFrom === rec.runId && isActivelyEnrolled(r) &&
      deepEqual(r.localSnapshot, { ...candidate, id: r.runId }),
    );
    const copy = existingCopy?.localSnapshot ?? candidate;
    if (!existingCopy) {
      if (accountRecords.some(r => r.runId === copy.id)) {
        throw new SyncValidationError("Conflict copy ID already in use.");
      }
      const record = { ...newEnrollment(accountId, copy), displacedFrom: rec.runId };
      accountRecords.push(record);
      toSave.set(copy.id, record);
    }
    displaced.push({ runId: rec.runId, kept: deepClone(stored), copy });
  }

  if (toSave.size > 0) {
    await db.putMany(Array.from(toSave.values()));
  }
  return { byId, rebased, displaced, changed: toSave.size > 0 };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Explicitly enroll a local run for cloud sync under `accountId`.
 * Only explicitly enrolled runs will ever be created (`PUT revision: 0`) on the server.
 */
export async function enroll(accountId: string, run: RunState): Promise<RunState> {
  assertAccountId(accountId);
  const valid = requireValidRun(run, "enroll");
  const db = getDb();

  return withAccountDbLock(accountId, undefined, async () => {
    const existing = await db.get(accountId, valid.id);
    const now = Date.now();

    if (!existing) {
      await db.put(newEnrollment(accountId, valid));
      return deepClone(valid);
    }

    if (existing.state === "unenrolled") {
      const nextState = existing.serverRevision > 0 ? "synced" : "pending-create";
      const dirty =
        nextState === "pending-create" ||
        existing.baseSnapshot === null ||
        !deepEqual(valid, existing.baseSnapshot);
      await db.put({
        ...existing,
        state: nextState,
        enrollmentId: generateRequestId(),
        localSnapshot: valid,
        dirty,
        localEditSeq: existing.localEditSeq + 1,
        pendingRequest: null,
        updatedAt: now,
      });
      return deepClone(valid);
    }

    if (existing.state === "deleted") {
      // Never auto-create with revision 0 if the run previously existed on server.
      const nextState = existing.serverRevision > 0 ? "synced" : "pending-create";
      await db.put({
        ...existing,
        state: nextState,
        enrollmentId: generateRequestId(),
        localSnapshot: valid,
        dirty: true,
        localEditSeq: existing.localEditSeq + 1,
        pendingRequest: null,
        updatedAt: now,
      });
      return deepClone(valid);
    }

    // Already actively enrolled: never let a stale tab overwrite the stored snapshot.
    if (existing.localSnapshot !== null) {
      return deepClone(existing.localSnapshot);
    }
    await db.put({
      ...existing,
      localSnapshot: valid,
      dirty: true,
      localEditSeq: existing.localEditSeq + 1,
      pendingRequest: null,
      updatedAt: now,
    });
    return deepClone(valid);
  });
}

/**
 * Unenroll a run from cloud sync on this device without deleting the local run.
 */
export async function unenroll(accountId: string, id: string): Promise<void> {
  assertAccountId(accountId);
  assertRunId(id);
  const db = getDb();

  await withAccountDbLock(accountId, undefined, async () => {
    const existing = await db.get(accountId, id);
    if (!existing) return;
    if (existing.serverRevision === 0) {
      await db.delete(accountId, id);
      return;
    }
    await db.put({
      ...existing,
      state: "unenrolled",
      dirty: false,
      pendingRequest: null,
      updatedAt: Date.now(),
    });
  });
}

/**
 * Load all currently enrolled runs (including persisted offline edits) for `accountId`.
 */
export async function loadEnrolled(accountId: string): Promise<RunState[]> {
  return (await loadAccountRuns(accountId)).runs;
}

// Include offline runs hidden for conflict review as well as visible edits.
// Recheck under the write lock before clearing a deleted account: another
// tab can edit while the server is processing the deletion.
export async function unsyncedRuns(accountId: string, options?: { clearOtherRuns: boolean }) {
  return withAccountDbLock(accountId, undefined, async () => {
    const db = getDb();
    const records = await db.getAllForAccount(accountId);
    const runs = records.filter(r => isActivelyEnrolled(r) &&
      (r.dirty || r.supersededUpload || r.conflictRemoteRevision != null))
      .map(r => r.localSnapshot!);
    if (options?.clearOtherRuns) {
      if (!runs.length) await db.clearAccount(accountId);
      else {
        const keep = new Set(runs.map(run => run.id));
        for (const record of records) {
          if (!keep.has(record.runId)) await db.delete(accountId, record.runId);
        }
      }
    }
    return runs;
  });
}

export async function loadAccountRuns(accountId: string) {
  assertAccountId(accountId);
  const db = getDb();
  const records = await db.getAllForAccount(accountId);
  return {
    runs: records.filter(isActivelyEnrolled).map(rec => deepClone(rec.localSnapshot as RunState)),
    enrollmentIds: new Map(records.map(rec => [rec.runId, rec.enrollmentId])),
  };
}

/**
 * Persist local edits to account-scoped IndexedDB for ONLY currently enrolled runs.
 * Non-enrolled runs in `runs` are ignored and never enrolled or persisted.
 *
 * When `bases` supplies the snapshot the caller last adopted for a run, edits are
 * three-way rebased onto the stored snapshot; clashing edits leave the stored
 * record untouched and are returned in `displaced` as new enrollments in the same transaction.
 */
export async function saveEdits(
  accountId: string,
  runs: RunState[],
  bases?: ReadonlyMap<string, RunState | null>,
): Promise<SaveEditsResult> {
  assertAccountId(accountId);
  const db = getDb();
  return withAccountDbLock(accountId, undefined, async () => {
    const { rebased, displaced, changed } = await applyLocalEditsToEnrolledLocked(
      db,
      accountId,
      runs,
      true,
      bases,
    );
    return { rebased, displaced, changed };
  });
}

// ---------------------------------------------------------------------------
// Internal pull/merge/push helpers for syncRuns
// ---------------------------------------------------------------------------

async function pullAndMergeRun(
  db: SyncDb,
  accountId: string,
  id: string,
  remoteAcceptedHash: string | null,
  signal: AbortSignal | undefined,
  conflicts: Conflict[],
): Promise<void> {
  for (let attempt = 0; attempt < MAX_MERGE_RETRY_ATTEMPTS; attempt += 1) {
    throwIfAborted(signal);
    let remoteRes: { run: RunState; revision: number; acceptedHash: string | null };
    try {
      remoteRes = await apiGetRun(accountId, id, signal);
    } catch (err) {
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        const live = await db.get(accountId, id);
        if (isActivelyEnrolled(live)) {
          conflicts.push(
            makeConflict({
              runId: id,
              localState: live.state,
              enrollmentId: live.enrollmentId,
              reason: "deleted-remotely",
              base: live.baseSnapshot,
              local: live.localSnapshot as RunState,
              remote: null,
              remoteRevision: err.revision ?? null,
              deletedAt: err.deletedAt ?? null,
              fields: [
                {
                  path: "",
                  reason: "deleted-remotely",
                  base: live.baseSnapshot,
                  local: live.localSnapshot,
                  remote: null,
                  message: "Run was deleted on the server while local edits were pending.",
                },
              ],
              localEditSeq: live.localEditSeq,
              remoteAcceptedHash: null,
            }),
          );
        }
        return;
      }
      throw err;
    }

    const remoteRun = remoteRes.run;
    const remoteRev = remoteRes.revision;
    const effectiveHash = remoteRes.acceptedHash ?? remoteAcceptedHash;

    // Inspect live record under DB lock to avoid racing with concurrent saveEdits.
    const decision = await withAccountDbLock(accountId, signal, async () => {
      const live = await db.get(accountId, id);
      if (!isActivelyEnrolled(live)) return { action: "skip" as const };

      const localRun = live.localSnapshot as RunState;
      const startSeq = live.localEditSeq;

      // An undo can look clean against the old base. Only an exact match at
      // the expected revision confirms that our superseded upload landed.
      // Known trade-off: an upload that plainly failed is recorded the same way as one
      // whose reply was lost. If another device then moves the run two or more revisions
      // on, this asks for a review that a merge could have settled. Nothing is lost, and
      // telling the two apart would cost an extra request to replay the old upload.
      const upload = live.supersededUpload;
      const landed = upload?.revision === remoteRev && deepEqual(upload.run, remoteRun);
      const uncertain = upload && remoteRev > upload.revision;

      // Fast-forward when local has no unsynced changes.
      if (!live.dirty && live.state === "synced" && !landed && !uncertain) {
        await db.put({
          ...live,
          serverRevision: remoteRev,
          baseSnapshot: deepClone(remoteRun),
          supersededUpload: undefined,
          localSnapshot: deepClone(remoteRun),
          dirty: false,
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: effectiveHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
        return { action: "done" as const };
      }

      // Interrupted-upload recovery, including a PUT superseded by an undo.
      const pending = live.pendingRequest;
      if (landed || (pending?.run && (pending.op === "create" || pending.op === "update") &&
          deepEqual(remoteRun, pending.run))) {
        const stillDirty = !deepEqual(localRun, remoteRun);
        await db.put({
          ...live,
          state: "synced",
          serverRevision: remoteRev,
          baseSnapshot: deepClone(remoteRun),
          supersededUpload: undefined,
          localSnapshot: stillDirty ? localRun : deepClone(remoteRun),
          dirty: stillDirty,
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: effectiveHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
        if (!stillDirty) return { action: "done" as const };
        return {
          action: "push" as const,
          merged: localRun,
          remoteRev,
          startSeq,
        };
      }

      // A later revision leaves two possible bases. Ask for review.
      const mergeBase = uncertain ? null : live.baseSnapshot;
      const mergeRes = mergeRun(mergeBase, localRun, remoteRun);
      if (mergeRes.status === "conflict") {
        await db.put({
          ...live,
          pendingRequest: null,
          acceptedHash: effectiveHash,
          conflictRemoteRevision: remoteRev,
          updatedAt: Date.now(),
        });
        return {
          action: "conflict" as const,
          conflict: makeConflict({
            runId: id,
            localState: live.state,
            enrollmentId: live.enrollmentId,
            reason: mergeRes.reason,
            base: mergeBase,
            local: localRun,
            remote: remoteRun,
            remoteRevision: remoteRev,
            deletedAt: null,
            fields: mergeRes.conflicts,
            localEditSeq: startSeq,
            remoteAcceptedHash: effectiveHash,
          }),
        };
      }

      // Clean merge that equals remoteRun (e.g. identical edits on both devices): no PUT needed!
      if (deepEqual(mergeRes.merged, remoteRun)) {
        await db.put({
          ...live,
          state: "synced",
          serverRevision: remoteRev,
          baseSnapshot: deepClone(remoteRun),
          supersededUpload: undefined,
          localSnapshot: deepClone(remoteRun),
          dirty: false,
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: effectiveHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
        return { action: "done" as const };
      }

      // Clean merge containing local + remote changes -> persist pendingRequest and push!
      const nextReq: PendingRequest =
        live.pendingRequest &&
        live.pendingRequest.op === "update" &&
        live.pendingRequest.baseRevision === remoteRev &&
        deepEqual(live.pendingRequest.run, mergeRes.merged)
          ? live.pendingRequest
          : {
              requestId: generateRequestId(),
              op: "update",
              baseRevision: remoteRev,
              run: deepClone(mergeRes.merged),
              createdAt: Date.now(),
            };

      await db.put({
        ...live,
        state: "synced",
        serverRevision: remoteRev,
        baseSnapshot: deepClone(remoteRun),
        supersededUpload: undefined,
        // Persist the merged snapshot immediately so concurrent edits during the PUT rebase onto it.
        localSnapshot: deepClone(mergeRes.merged),
        dirty: true,
        pendingRequest: nextReq,
        acceptedHash: effectiveHash,
        conflictRemoteRevision: null,
        updatedAt: Date.now(),
      });

      return {
        action: "push" as const,
        merged: mergeRes.merged,
        remoteRev,
        startSeq,
        requestId: nextReq.requestId,
      };
    });

    if (decision.action === "skip" || decision.action === "done") return;
    if (decision.action === "conflict") {
      conflicts.push(decision.conflict);
      return;
    }

    // Push merged payload with deduplicated requestId.
    const reqInfo = decision.requestId
      ? { requestId: decision.requestId, editSeq: decision.startSeq }
      : await ensurePendingRequest(
          db,
          accountId,
          id,
          "update",
          decision.remoteRev,
          decision.merged,
          signal,
        ).then((r) => (r ? { requestId: r.request.requestId, editSeq: r.editSeq } : null));

    if (!reqInfo) return;

    try {
      const putRes = await apiPutRun(
        accountId,
        id,
        {
          run: decision.merged,
          revision: decision.remoteRev,
          requestId: reqInfo.requestId,
        },
        signal,
      );

      await withAccountDbLock(accountId, signal, async () => {
        const live = await db.get(accountId, id);
        if (!isActivelyEnrolled(live)) return;
        const stale = live.localEditSeq !== decision.startSeq;
        const nextLocal =
          stale && live.localSnapshot ? live.localSnapshot : deepClone(decision.merged);
        await db.put({
          ...live,
          state: "synced",
          serverRevision: putRes.revision,
          baseSnapshot: deepClone(decision.merged),
          supersededUpload: undefined,
          localSnapshot: nextLocal,
          dirty: stale && !deepEqual(nextLocal, decision.merged),
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: effectiveHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
      });
      return;
    } catch (err) {
      if (err instanceof SyncHttpError && err.status === 409) {
        // Server advanced again during merge+PUT: loop and re-pull!
        continue;
      }
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        const live = await db.get(accountId, id);
        if (isActivelyEnrolled(live)) {
          conflicts.push(
            makeConflict({
              runId: id,
              localState: live.state,
              enrollmentId: live.enrollmentId,
              reason: "deleted-remotely",
              base: live.baseSnapshot,
              local: live.localSnapshot as RunState,
              remote: null,
              remoteRevision: err.revision ?? null,
              deletedAt: err.deletedAt ?? null,
              fields: [
                {
                  path: "",
                  reason: "deleted-remotely",
                  base: live.baseSnapshot,
                  local: live.localSnapshot,
                  remote: null,
                  message: "Run was deleted on the server while merging changes.",
                },
              ],
              localEditSeq: live.localEditSeq,
              remoteAcceptedHash: null,
            }),
          );
        }
        return;
      }
      throw err;
    }
  }
}

/**
 * Synchronize enrolled runs for `accountId` against `/api/runs`.
 *
 * - Persists incoming edits ONLY for currently enrolled runs.
 * - Never auto-creates missing cloud runs without explicit `enroll()`.
 * - Coordinates across tabs/callers via account-scoped Web Locks.
 * - Guards against stale writes with `localEditSeq`, `AbortSignal`, and `X-LockeLab-Account`.
 * - Returns updated actively enrolled runs ONLY, plus any conflicts and recoverable/purged deletions.
 */
const COLD_PULL_CONCURRENCY = 3;

type ColdPullOutcome =
  | { ok: true; value: Awaited<ReturnType<typeof apiGetRun>> }
  | { ok: false; error: unknown };

async function prefetchColdRuns(
  accountId: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, ColdPullOutcome>> {
  const outcomes = new Map<string, ColdPullOutcome>();
  let nextIdx = 0;
  let stopped = false;
  const worker = async (): Promise<void> => {
    while (!stopped && !signal?.aborted) {
      const idx = nextIdx;
      if (idx >= ids.length) return;
      nextIdx += 1;
      const id = ids[idx];
      try {
        const value = await apiGetRun(accountId, id, signal);
        outcomes.set(id, { ok: true, value });
      } catch (error) {
        outcomes.set(id, { ok: false, error });
        stopped = true;
        return;
      }
    }
  };
  const workers = Array.from({ length: Math.min(COLD_PULL_CONCURRENCY, ids.length) }, () => worker());
  await Promise.all(workers);
  return outcomes;
}

export async function syncRuns(
  accountId: string,
  runs: RunState[],
  signal?: AbortSignal,
): Promise<SyncResult> {
  assertAccountId(accountId);
  throwIfAborted(signal);
  const rawDb = getDb();
  let dbMutated = false;
  const db: SyncDb = {
    get: (acc, id) => rawDb.get(acc, id),
    getAllForAccount: (acc) => rawDb.getAllForAccount(acc),
    put: (record) => { dbMutated = true; return rawDb.put(record); },
    putMany: (records) => { if (records.length) dbMutated = true; return rawDb.putMany(records); },
    delete: (acc, id) => { dbMutated = true; return rawDb.delete(acc, id); },
    clearAccount: (acc) => { dbMutated = true; return rawDb.clearAccount(acc); },
    close: () => rawDb.close(),
  };

  return withAccountNetLock(accountId, signal, async () => {
    throwIfAborted(signal);

    // 1. Persist edits for currently enrolled runs only, and snapshot local DB state.
    const localRecords = await withAccountDbLock(accountId, signal, async () => {
      if (runs.length === 0) {
        return new Map((await db.getAllForAccount(accountId)).map((r) => [r.runId, r]));
      }
      return (await applyLocalEditsToEnrolledLocked(db, accountId, runs)).byId;
    });
    // `localRecords` already reflects Step 1; only mutations during reconciliation invalidate it.
    dbMutated = false;

    const untrackedLocalById = new Map<string, RunState>();
    for (const r of runs) {
      if (!localRecords.has(r.id)) {
        untrackedLocalById.set(r.id, r);
      }
    }

    // 2. Fetch remote metadata list (includes recoverable soft-deleted runs).
    const remoteList = await apiListRuns(accountId, signal);
    const remoteById = new Map(remoteList.map((m) => [m.id, m]));

    const conflicts: Conflict[] = [];
    const deleted: RemoteMeta[] = [];
    const deletedConflictRunIds = new Set<string>();

    const allIds = Array.from(new Set([...remoteById.keys(), ...localRecords.keys()])).sort();
    const coldPullIds = allIds.filter((id) => {
      const remoteMeta = remoteById.get(id);
      return !localRecords.has(id) && remoteMeta !== undefined && remoteMeta.deletedAt === null;
    });
    const coldPulls = coldPullIds.length > 1
      ? await prefetchColdRuns(accountId, coldPullIds, signal)
      : null;

    for (const id of allIds) {
      throwIfAborted(signal);
      const remoteMeta = remoteById.get(id) ?? null;
      const rec = localRecords.get(id) ?? null;

      // Case 1: Explicitly unenrolled on this device.
      if (rec?.state === "unenrolled") {
        if (!remoteMeta) {
          await withAccountDbLock(accountId, signal, () => db.delete(accountId, id));
        } else if (remoteMeta.deletedAt !== null) {
          deleted.push(remoteMeta);
        }
        continue;
      }

      // Case 2: Not tracked in IDB yet, present on server.
      if (!rec && remoteMeta) {
        if (remoteMeta.deletedAt !== null) {
          deleted.push(remoteMeta);
          await withAccountDbLock(accountId, signal, async () => {
            const live = await db.get(accountId, id);
            if (live) return;
            await db.put({
              accountId,
              runId: id,
              state: "deleted",
              serverRevision: remoteMeta.revision,
              baseSnapshot: null,
              localSnapshot: null,
              dirty: false,
              localEditSeq: 0,
              pendingRequest: null,
              deletedAt: remoteMeta.deletedAt,
              acceptedHash: remoteMeta.acceptedHash,
              updatedAt: Date.now(),
            });
          });
          continue;
        }

        // Active remote run not yet on this device -> pull it!
        const prefetched = coldPulls?.get(id);
        let remoteRes: Awaited<ReturnType<typeof apiGetRun>>;
        if (prefetched) {
          if (!prefetched.ok) throw prefetched.error;
          remoteRes = prefetched.value;
        } else {
          remoteRes = await apiGetRun(accountId, id, signal);
        }
        const untrackedLocal = untrackedLocalById.get(id);

        if (untrackedLocal) {
          const validLocal = requireValidRun(untrackedLocal, `Local run '${id}'`);
          const mergeRes = mergeRun(null, validLocal, remoteRes.run);
          if (mergeRes.status === "conflict") {
            const editSeq = await withAccountDbLock(accountId, signal, async () => {
              const live = await db.get(accountId, id);
              if (live) return live.localEditSeq;
              await db.put({
                accountId,
                runId: id,
                state: "synced",
                serverRevision: remoteRes.revision,
                baseSnapshot: null,
                localSnapshot: validLocal,
                dirty: true,
                localEditSeq: 1,
                pendingRequest: null,
                deletedAt: null,
                acceptedHash: remoteMeta.acceptedHash,
                conflictRemoteRevision: remoteRes.revision,
                updatedAt: Date.now(),
              });
              return 1;
            });
            conflicts.push(
              makeConflict({
                runId: id,
                localState: "synced",
                reason: "missing-base",
                base: null,
                local: validLocal,
                remote: remoteRes.run,
                remoteRevision: remoteRes.revision,
                deletedAt: null,
                fields: mergeRes.conflicts,
                localEditSeq: editSeq,
                remoteAcceptedHash: remoteMeta.acceptedHash,
              }),
            );
            continue;
          }
        }

        await withAccountDbLock(accountId, signal, async () => {
          const live = await db.get(accountId, id);
          // Stale guard: if enrolled/unenrolled concurrently while GET was in flight, do not clobber.
          if (live) return;
          await db.put({
            accountId,
            runId: id,
            state: "synced",
            serverRevision: remoteRes.revision,
            baseSnapshot: deepClone(remoteRes.run),
            localSnapshot: deepClone(remoteRes.run),
            dirty: false,
            localEditSeq: 0,
            pendingRequest: null,
            deletedAt: null,
            acceptedHash: remoteMeta.acceptedHash,
            updatedAt: Date.now(),
          });
        });
        continue;
      }

      if (!rec) continue;

      // Case 3: Explicitly enrolled locally, never created on server (`pending-create`).
      if (rec.state === "pending-create" && rec.localSnapshot) {
        if (!remoteMeta) {
          const reqInfo = await prepareLiveUploadRequest(
            db,
            accountId,
            id,
            "pending-create",
            0,
            signal,
          );
          if (!reqInfo) continue;

          try {
            const putRes = await apiPutRun(
              accountId,
              id,
              {
                run: reqInfo.uploaded,
                revision: 0,
                requestId: reqInfo.request.requestId,
              },
              signal,
            );
            await withAccountDbLock(accountId, signal, async () => {
              const live = await db.get(accountId, id);
              if (!isActivelyEnrolled(live)) return;
              const stale = live.localEditSeq !== reqInfo.editSeq;
              const nextLocal =
                stale && live.localSnapshot ? live.localSnapshot : deepClone(reqInfo.uploaded);
              await db.put({
                ...live,
                state: "synced",
                serverRevision: putRes.revision,
                baseSnapshot: deepClone(reqInfo.uploaded),
                supersededUpload: undefined,
                localSnapshot: nextLocal,
                dirty: stale && !deepEqual(nextLocal, reqInfo.uploaded),
                pendingRequest: null,
                deletedAt: null,
                updatedAt: Date.now(),
              });
            });
          } catch (err) {
            if (err instanceof SyncHttpError && err.status === 409) {
              // Run already exists on server: pull and missing-base merge / recover!
              await pullAndMergeRun(db, accountId, id, null, signal, conflicts);
            } else {
              throw err;
            }
          }
          continue;
        }

        if (remoteMeta.deletedAt !== null) {
          deleted.push(remoteMeta);
          const live = await db.get(accountId, id);
          if (!isActivelyEnrolled(live)) continue;
          const liveLocal = live.localSnapshot as RunState;
          deletedConflictRunIds.add(id);
          conflicts.push(
            makeConflict({
              runId: id,
              localState: live.state,
              enrollmentId: live.enrollmentId,
              reason: "deleted-remotely",
              base: null,
              local: liveLocal,
              remote: null,
              remoteRevision: remoteMeta.revision,
              deletedAt: remoteMeta.deletedAt,
              fields: [
                {
                  path: "",
                  reason: "deleted-remotely",
                  base: null,
                  local: liveLocal,
                  remote: null,
                  message: "A deleted cloud run with this ID already exists.",
                },
              ],
              localEditSeq: live.localEditSeq,
              remoteAcceptedHash: remoteMeta.acceptedHash,
            }),
          );
          continue;
        }

        // Run already exists actively on server -> pull & recover (either interrupted create or missing-base merge).
        await pullAndMergeRun(db, accountId, id, remoteMeta.acceptedHash, signal, conflicts);
        continue;
      }

      // Case 4: Previously synced run (`state === "synced"`).
      if (rec.state === "synced" && rec.localSnapshot) {
        // 4a. Missing from server (expired/purged remotely): NEVER auto-create!
        if (!remoteMeta) {
          const purgedMeta: RemoteMeta = {
            id,
            revision: rec.serverRevision,
            deletedAt: null,
            acceptedHash: rec.acceptedHash,
          };
          deleted.push(purgedMeta);

          const liveAfterCheck = await withAccountDbLock(accountId, signal, async () => {
            const live = await db.get(accountId, id);
            if (!isActivelyEnrolled(live)) return null;
            if (!live.dirty) {
              await db.delete(accountId, id);
              return null;
            }
            // Preserve unsynced offline edits, clear stale pendingRequest.
            const updated: SyncedRunRecord = {
              ...live,
              pendingRequest: null,
              updatedAt: Date.now(),
            };
            await db.put(updated);
            return updated;
          });

          if (liveAfterCheck && liveAfterCheck.localSnapshot) {
            deletedConflictRunIds.add(id);
            conflicts.push(
              makeConflict({
                runId: id,
                localState: liveAfterCheck.state,
                enrollmentId: liveAfterCheck.enrollmentId,
                reason: "deleted-remotely",
                base: liveAfterCheck.baseSnapshot,
                local: liveAfterCheck.localSnapshot,
                remote: null,
                remoteRevision: null,
                deletedAt: null,
                fields: [
                  {
                    path: "",
                    reason: "deleted-remotely",
                    base: liveAfterCheck.baseSnapshot,
                    local: liveAfterCheck.localSnapshot,
                    remote: null,
                    message:
                      "This run was permanently deleted on the server. Save your offline edits as a new run or discard them.",
                  },
                ],
                localEditSeq: liveAfterCheck.localEditSeq,
                remoteAcceptedHash: null,
              }),
            );
          }
          continue;
        }

        // 4b. Soft-deleted on server.
        if (remoteMeta.deletedAt !== null) {
          deleted.push(remoteMeta);
          const dirtyConflictRec = await withAccountDbLock(accountId, signal, async () => {
            const live = await db.get(accountId, id);
            if (!isActivelyEnrolled(live)) return null;
            if (!live.dirty) {
              await db.put({
                ...live,
                state: "deleted",
                serverRevision: remoteMeta.revision,
                deletedAt: remoteMeta.deletedAt,
                acceptedHash: remoteMeta.acceptedHash,
                pendingRequest: null,
                updatedAt: Date.now(),
              });
              return null;
            }
            const updated: SyncedRunRecord = {
              ...live,
              pendingRequest: null,
              acceptedHash: remoteMeta.acceptedHash,
              updatedAt: Date.now(),
            };
            await db.put(updated);
            return updated;
          });

          if (dirtyConflictRec && dirtyConflictRec.localSnapshot) {
            deletedConflictRunIds.add(id);
            conflicts.push(
              makeConflict({
                runId: id,
                localState: dirtyConflictRec.state,
                enrollmentId: dirtyConflictRec.enrollmentId,
                reason: "deleted-remotely",
                base: dirtyConflictRec.baseSnapshot,
                local: dirtyConflictRec.localSnapshot,
                remote: null,
                remoteRevision: remoteMeta.revision,
                deletedAt: remoteMeta.deletedAt,
                fields: [
                  {
                    path: "",
                    reason: "deleted-remotely",
                    base: dirtyConflictRec.baseSnapshot,
                    local: dirtyConflictRec.localSnapshot,
                    remote: null,
                    message:
                      "This run was deleted on another device while you had unsynced offline edits.",
                  },
                ],
                localEditSeq: dirtyConflictRec.localEditSeq,
                remoteAcceptedHash: remoteMeta.acceptedHash,
              }),
            );
          }
          continue;
        }

        // 4c. Active on both client and server!
        // Up-to-date and clean -> no extra requests needed.
        if (remoteMeta.revision === rec.serverRevision && !rec.dirty) {
          if (remoteMeta.acceptedHash !== rec.acceptedHash || rec.supersededUpload) {
            await withAccountDbLock(accountId, signal, async () => {
              const live = await db.get(accountId, id);
              if (live && live.localEditSeq === rec.localEditSeq) {
                // The server is still at the old base. The undone PUT did not land.
                await db.put({ ...live, acceptedHash: remoteMeta.acceptedHash, supersededUpload: undefined });
              }
            });
          }
          continue;
        }

        // Server at same revision, local has dirty edits -> push conditional PUT!
        if (remoteMeta.revision === rec.serverRevision && rec.dirty) {
          const reqInfo = await prepareLiveUploadRequest(
            db,
            accountId,
            id,
            "synced",
            rec.serverRevision,
            signal,
          );
          if (!reqInfo) continue;

          try {
            const putRes = await apiPutRun(
              accountId,
              id,
              {
                run: reqInfo.uploaded,
                revision: rec.serverRevision,
                requestId: reqInfo.request.requestId,
              },
              signal,
            );
            await withAccountDbLock(accountId, signal, async () => {
              const live = await db.get(accountId, id);
              if (!isActivelyEnrolled(live)) return;
              const stale = live.localEditSeq !== reqInfo.editSeq;
              const nextLocal =
                stale && live.localSnapshot ? live.localSnapshot : deepClone(reqInfo.uploaded);
              await db.put({
                ...live,
                serverRevision: putRes.revision,
                baseSnapshot: deepClone(reqInfo.uploaded),
                supersededUpload: undefined,
                localSnapshot: nextLocal,
                dirty: stale && !deepEqual(nextLocal, reqInfo.uploaded),
                pendingRequest: null,
                deletedAt: null,
                acceptedHash: remoteMeta.acceptedHash,
                conflictRemoteRevision: null,
                updatedAt: Date.now(),
              });
            });
            continue;
          } catch (err) {
            if (err instanceof SyncHttpError && err.status === 409) {
              // Server raced ahead between list and PUT -> pull and 3-way merge!
              await pullAndMergeRun(db, accountId, id, remoteMeta.acceptedHash, signal, conflicts);
              continue;
            }
            if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
              const live = await db.get(accountId, id);
              if (isActivelyEnrolled(live)) {
                const liveLocal = live.localSnapshot as RunState;
                deletedConflictRunIds.add(id);
                deleted.push({
                  id,
                  revision: err.revision ?? live.serverRevision,
                  deletedAt: err.deletedAt ?? null,
                  acceptedHash: remoteMeta.acceptedHash,
                });
                conflicts.push(
                  makeConflict({
                    runId: id,
                    localState: live.state,
                    enrollmentId: live.enrollmentId,
                    reason: "deleted-remotely",
                    base: live.baseSnapshot,
                    local: liveLocal,
                    remote: null,
                    remoteRevision: err.revision ?? null,
                    deletedAt: err.deletedAt ?? null,
                    fields: [
                      {
                        path: "",
                        reason: "deleted-remotely",
                        base: live.baseSnapshot,
                        local: liveLocal,
                        remote: null,
                        message: "Run was deleted on the server while uploading local edits.",
                      },
                    ],
                    localEditSeq: live.localEditSeq,
                    remoteAcceptedHash: remoteMeta.acceptedHash,
                  }),
                );
              }
              continue;
            }
            throw err;
          }
        }

        // Server revision advanced (or diverged) -> pull and fast-forward or 3-way merge.
        await pullAndMergeRun(db, accountId, id, remoteMeta.acceptedHash, signal, conflicts);
        continue;
      }

      // Case 5: Locally deleted record (either offline pending delete or previously confirmed deleted).
      if (rec.state === "deleted") {
        if (rec.pendingRequest?.op === "delete") {
          const pending = rec.pendingRequest;
          const removePendingDelete = () => withAccountDbLock(accountId, signal, async () => {
            const live = await db.get(accountId, id);
            if (live?.pendingRequest?.requestId === pending.requestId) await db.delete(accountId, id);
          });
          if (!remoteMeta) {
            await removePendingDelete();
            continue;
          }
          if (remoteMeta.deletedAt !== null) {
            deleted.push(remoteMeta);
            await withAccountDbLock(accountId, signal, async () => {
              const live = await db.get(accountId, id);
              if (live?.pendingRequest?.requestId === pending.requestId) {
                await db.put({
                  ...live,
                  state: "deleted",
                  serverRevision: remoteMeta.revision,
                  deletedAt: remoteMeta.deletedAt,
                  acceptedHash: remoteMeta.acceptedHash,
                  pendingRequest: null,
                  updatedAt: Date.now(),
                });
              }
            });
            continue;
          }

          if (remoteMeta.revision === pending.baseRevision) {
            try {
              const delRes = await apiDeleteRun(
                accountId,
                id,
                { revision: pending.baseRevision, requestId: pending.requestId },
                signal,
              );
              const deletedAt = delRes.deletedAt ?? Date.now();
              await withAccountDbLock(accountId, signal, async () => {
                const live = await db.get(accountId, id);
                if (live?.pendingRequest?.requestId === pending.requestId) {
                  await db.put({
                    ...live,
                    state: "deleted",
                    serverRevision: delRes.revision,
                    deletedAt,
                    pendingRequest: null,
                    updatedAt: Date.now(),
                  });
                }
              });
              deleted.push({
                id,
                revision: delRes.revision,
                deletedAt,
                acceptedHash: remoteMeta.acceptedHash,
              });
              continue;
            } catch (err) {
              if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
                await removePendingDelete();
                continue;
              }
              if (!(err instanceof SyncHttpError && err.status === 409)) {
                throw err;
              }
              // Fall through on 409: remote was edited while we deleted offline!
            }
          }

          // Server was edited concurrently while this device deleted offline -> surface conflict!
          const remoteRes = await apiGetRun(accountId, id, signal);
          if (rec.localSnapshot) {
            conflicts.push(
              makeConflict({
                runId: id,
                localState: rec.state,
                enrollmentId: rec.enrollmentId,
                reason: "deleted-locally-edited-remotely",
                base: rec.baseSnapshot,
                local: rec.localSnapshot,
                remote: remoteRes.run,
                remoteRevision: remoteRes.revision,
                deletedAt: null,
                fields: [
                  {
                    path: "",
                    reason: "deleted-locally-edited-remotely",
                    base: rec.baseSnapshot,
                    local: rec.localSnapshot,
                    remote: remoteRes.run,
                    message: "This run was deleted offline here, but updated on another device.",
                  },
                ],
                localEditSeq: rec.localEditSeq,
                remoteAcceptedHash: remoteMeta.acceptedHash,
              }),
            );
          }
          continue;
        }

        // Confirmed deleted locally (no pending delete op).
        if (!remoteMeta) {
          // Expired & purged on server -> clean up local stub.
          await withAccountDbLock(accountId, signal, () => db.delete(accountId, id));
          continue;
        }
        if (remoteMeta.deletedAt !== null) {
          deleted.push(remoteMeta);
          if (rec.serverRevision === remoteMeta.revision && rec.deletedAt === remoteMeta.deletedAt &&
              rec.acceptedHash === remoteMeta.acceptedHash) continue;
          await withAccountDbLock(accountId, signal, async () => {
            const live = await db.get(accountId, id);
            if (live) {
              await db.put({
                ...live,
                serverRevision: remoteMeta.revision,
                deletedAt: remoteMeta.deletedAt,
                acceptedHash: remoteMeta.acceptedHash,
                updatedAt: Date.now(),
              });
            }
          });
          continue;
        }

        // Restored on another device (`remoteMeta.deletedAt === null`) -> pull and re-activate!
        const remoteRes = await apiGetRun(accountId, id, signal);
        await withAccountDbLock(accountId, signal, async () => {
          const live = await db.get(accountId, id);
          if (!live || live.state !== "deleted" || live.pendingRequest !== null) return;
          await db.put({
            ...live,
            state: "synced",
            serverRevision: remoteRes.revision,
            baseSnapshot: deepClone(remoteRes.run),
            localSnapshot: deepClone(remoteRes.run),
            dirty: false,
            deletedAt: null,
            acceptedHash: remoteMeta.acceptedHash,
            pendingRequest: null,
            updatedAt: Date.now(),
          });
        });
      }
    }

    // Deletions can conflict at the same revision as the last shared snapshot.
    // Remember the remote under review separately, including a purged remote.
    const needsConflictUpdate =
      conflicts.length > 0 ||
      Array.from(localRecords.values()).some((r) => (r.conflictRemoteRevision ?? null) !== null);
    const finalRecords = !dbMutated && !needsConflictUpdate
      ? Array.from(localRecords.values())
      : await withAccountDbLock(accountId, signal, async () => {
          const records = await db.getAllForAccount(accountId);
          const byId = new Map(conflicts.map(c => [c.runId, c]));
          const changed: SyncedRunRecord[] = [];
          for (const record of records) {
            const conflict = byId.get(record.runId);
            const revision = conflict ? conflict.remoteRevision ?? "missing" : null;
            if ((record.conflictRemoteRevision ?? null) !== revision) {
              changed.push({ ...record, conflictRemoteRevision: revision });
            }
          }
          if (changed.length) await db.putMany(changed);
          return records;
        });
    const updatedRuns = finalRecords
      .filter((r) => isActivelyEnrolled(r) && !deletedConflictRunIds.has(r.runId))
      .map((r) => deepClone(r.localSnapshot as RunState));

    return { runs: updatedRuns, conflicts, deleted, enrollmentIds: new Map(finalRecords.map(r => [r.runId, r.enrollmentId])) };
  });
}

function isConflictStale(live: SyncedRunRecord | null, conflict: Conflict): boolean {
  return !live || live.state !== conflict.localState || live.enrollmentId !== conflict.enrollmentId ||
    (live.state === "deleted" && live.pendingRequest?.op !== "delete") ||
    !deepEqual(live.localSnapshot, conflict.local) ||
    live.conflictRemoteRevision !== (conflict.remoteRevision ?? "missing");
}

function staleResolveResult(live: SyncedRunRecord | null): ResolveConflictResult {
  return { status: "stale", run: isActivelyEnrolled(live) ? live.localSnapshot : null };
}

/** Filter displayed conflicts down to those whose stored record still matches. */
export async function filterLiveConflicts(
  accountId: string,
  conflicts: readonly Conflict[],
): Promise<Conflict[]> {
  if (conflicts.length === 0) return [];
  assertAccountId(accountId);
  const db = getDb();
  const kept: Conflict[] = [];
  for (const conflict of conflicts) {
    const live = await db.get(accountId, conflict.runId);
    if (!isConflictStale(live, conflict)) kept.push(conflict);
  }
  return kept;
}

/**
 * Resolve a sync conflict with `'local'`, `'remote'`, or `'copy'`.
 * Re-compares automatically if the server revision advanced while the user was reviewing.
 */
export async function resolveConflict(
  accountId: string,
  conflict: Conflict,
  choice: ConflictChoice,
  signal?: AbortSignal,
  persistCopy?: (run: RunState) => void,
): Promise<ResolveConflictResult> {
  assertAccountId(accountId);
  assertRunId(conflict.runId);
  throwIfAborted(signal);
  const db = getDb();

  return withAccountNetLock(accountId, signal, async () => {
    throwIfAborted(signal);
    const id = conflict.runId;

    const initial = await withAccountDbLock(accountId, signal, () => db.get(accountId, id));
    if (isConflictStale(initial, conflict)) return staleResolveResult(initial);

    // A re-prompt replaces the remote under review. Invalidate the previous dialog
    // without touching an edit made while the response was in flight.
    const refreshConflict = (params: Omit<Conflict, "id" | "localState">, reviewedRevision?: number) =>
      withAccountDbLock(accountId, signal, async (): Promise<ResolveConflictResult> => {
        const live = await db.get(accountId, id);
        if (!live || isConflictStale(live, conflict)) return staleResolveResult(live);
        await db.put({
          ...live,
          // Keep the same comparison on the immediate follow-up sync and after reload.
          ...(reviewedRevision !== undefined && {
            serverRevision: reviewedRevision,
            baseSnapshot: params.base,
            dirty: !deepEqual(live.localSnapshot, params.base),
            pendingRequest: null,
            supersededUpload: undefined,
          }),
          conflictRemoteRevision: params.remoteRevision ?? "missing",
        });
        return { status: "conflict", conflict: makeConflict({ ...params, localState: live.state, enrollmentId: live.enrollmentId }) };
      });

    // Helper to build a fresh copy run with a new unique ID (never auto-enrolled).
    const buildCopyRun = (source: RunState): RunState => {
      const copy = { ...deepClone(source), id: generateFreshRunId(), name: makeCopyRunName(source.name) };
      // Run after the final stale check, before discarding the account's only
      // local version. If storage refuses the copy the conflict stays intact.
      persistCopy?.(copy);
      return copy;
    };

    // Special case: conflict against a run deleted/purged remotely.
    if (conflict.reason === "deleted-remotely") {
      if (choice === "remote" || choice === "copy") {
        return withAccountDbLock(accountId, signal, async () => {
          const cur = await db.get(accountId, id);
          if (isConflictStale(cur, conflict)) return staleResolveResult(cur);
          const curLocal = cur?.localSnapshot ?? conflict.local;
          const copyRun = choice === "copy" ? buildCopyRun(curLocal) : undefined;
          if (conflict.deletedAt !== null && conflict.remoteRevision !== null) {
            await db.put({
              accountId,
              runId: id,
              enrollmentId: cur?.enrollmentId,
              state: "deleted",
              serverRevision: conflict.remoteRevision,
              baseSnapshot: cur?.baseSnapshot ?? conflict.base,
              localSnapshot: curLocal,
              dirty: false,
              localEditSeq: (cur?.localEditSeq ?? conflict.localEditSeq) + 1,
              pendingRequest: null,
              deletedAt: conflict.deletedAt,
              acceptedHash: conflict.remoteAcceptedHash,
              updatedAt: Date.now(),
            });
          } else {
            await db.delete(accountId, id);
          }
          return {
            status: "resolved",
            run: null,
            ...(copyRun ? { copyRun } : {}),
            revision: conflict.remoteRevision,
            deleted: true,
          };
        });
      }

      const live = await db.get(accountId, id);
      const latestLocal = live?.localSnapshot ?? conflict.local;

      // choice === "local" on deleted-remotely:
      if (conflict.deletedAt === null || conflict.remoteRevision === null) {
        throw new SyncConflictResolutionError(
          "This run has expired and been permanently deleted on the server. Choose 'copy' to save your edits as a new run or 'remote' to accept deletion.",
        );
      }

      // Recoverable soft-deleted run: restore first, then push local snapshot.
      let restoredRev: number;
      try {
        const restoreRes = await apiRestoreRun(
          accountId,
          id,
          { revision: conflict.remoteRevision, requestId: generateRequestId() },
          signal,
        );
        restoredRev = restoreRes.revision;
      } catch (err) {
        if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
          return refreshConflict({
            runId: id,
            reason: "deleted-remotely",
            base: conflict.base,
            local: latestLocal,
            remote: null,
            remoteRevision: null,
            deletedAt: null,
            fields: [
              {
                path: "",
                reason: "deleted-remotely",
                base: conflict.base,
                local: latestLocal,
                remote: null,
                message: "The deleted run expired before it could be restored.",
              },
            ],
            localEditSeq: live?.localEditSeq ?? conflict.localEditSeq,
            remoteAcceptedHash: null,
          });
        }
        throw err;
      }

      const startSeq = live?.localEditSeq ?? conflict.localEditSeq;
      const putRes = await apiPutRun(
        accountId,
        id,
        { run: latestLocal, revision: restoredRev, requestId: generateRequestId() },
        signal,
      );
      const finalLocal = await withAccountDbLock(accountId, signal, async () => {
        const cur = await db.get(accountId, id);
        const stale = cur !== null && cur.localEditSeq !== startSeq;
        const chosenLocal = stale && cur?.localSnapshot ? cur.localSnapshot : latestLocal;
        await db.put({
          accountId,
          runId: id,
          enrollmentId: cur?.enrollmentId,
          state: "synced",
          serverRevision: putRes.revision,
          baseSnapshot: deepClone(latestLocal),
          localSnapshot: deepClone(chosenLocal),
          dirty: stale,
          localEditSeq: cur?.localEditSeq ?? startSeq,
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: conflict.remoteAcceptedHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
        return deepClone(chosenLocal);
      });
      return { status: "resolved", run: finalLocal, revision: putRes.revision };
    }

    // Special case: deleted locally while edited remotely.
    if (conflict.reason === "deleted-locally-edited-remotely" && choice === "local") {
      if (conflict.remoteRevision === null) {
        throw new SyncConflictResolutionError("Missing remote revision to confirm deletion.");
      }
      const reqId = generateRequestId();
      try {
        const delRes = await apiDeleteRun(
          accountId,
          id,
          { revision: conflict.remoteRevision, requestId: reqId },
          signal,
        );
        const deletedAt = delRes.deletedAt ?? Date.now();
        return await withAccountDbLock(accountId, signal, async (): Promise<ResolveConflictResult> => {
          const cur = await db.get(accountId, id);
          if (isConflictStale(cur, conflict)) return staleResolveResult(cur);
          await db.put({
            accountId,
            runId: id,
            enrollmentId: cur?.enrollmentId,
            state: "deleted",
            serverRevision: delRes.revision,
            baseSnapshot: cur?.baseSnapshot ?? conflict.base,
            localSnapshot: cur?.localSnapshot ?? conflict.local,
            dirty: false,
            localEditSeq: (cur?.localEditSeq ?? conflict.localEditSeq) + 1,
            pendingRequest: null,
            deletedAt,
            acceptedHash: conflict.remoteAcceptedHash,
            updatedAt: Date.now(),
          });
          return { status: "resolved", run: null, revision: delRes.revision, deleted: true };
        });
      } catch (err) {
        if (err instanceof SyncHttpError && err.status === 409) {
          const latestRemote = await apiGetRun(accountId, id, signal);
          return refreshConflict({
            runId: id,
            reason: "deleted-locally-edited-remotely",
            base: conflict.base,
            local: conflict.local,
            remote: latestRemote.run,
            remoteRevision: latestRemote.revision,
            deletedAt: null,
            fields: [
              {
                path: "",
                reason: "deleted-locally-edited-remotely",
                base: conflict.base,
                local: conflict.local,
                remote: latestRemote.run,
                message: "The server run was updated again while you were reviewing deletion.",
              },
            ],
            localEditSeq: conflict.localEditSeq,
            remoteAcceptedHash: latestRemote.acceptedHash ?? conflict.remoteAcceptedHash,
          });
        }
        throw err;
      }
    }

    // Standard conflict: local vs remote (both exist on server at `conflict.remoteRevision`).
    if (choice === "local") {
      if (conflict.remoteRevision === null) {
        throw new SyncConflictResolutionError("Cannot overwrite remote without a target revision.");
      }
      const live = await db.get(accountId, id);
      const localRun = requireValidRun(live?.localSnapshot ?? conflict.local, `Resolve '${id}'`);
      const startSeq = live?.localEditSeq ?? conflict.localEditSeq;

      const reqInfo = await ensurePendingRequest(
        db,
        accountId,
        id,
        "update",
        conflict.remoteRevision,
        localRun,
        signal,
      );
      const requestId = reqInfo?.request.requestId ?? generateRequestId();

      try {
        const putRes = await apiPutRun(
          accountId,
          id,
          { run: localRun, revision: conflict.remoteRevision, requestId },
          signal,
        );
        const finalLocal = await withAccountDbLock(accountId, signal, async () => {
          const cur = await db.get(accountId, id);
          const stale = cur !== null && cur.localEditSeq !== startSeq;
          const keptLocal = stale && cur?.localSnapshot ? cur.localSnapshot : localRun;
          await db.put({
            accountId,
            runId: id,
            enrollmentId: cur?.enrollmentId,
            state: "synced",
            serverRevision: putRes.revision,
            baseSnapshot: deepClone(localRun),
            localSnapshot: deepClone(keptLocal),
            dirty: stale,
            localEditSeq: cur?.localEditSeq ?? startSeq,
            pendingRequest: null,
            deletedAt: null,
            acceptedHash: conflict.remoteAcceptedHash,
            conflictRemoteRevision: null,
            updatedAt: Date.now(),
          });
          return deepClone(keptLocal);
        });
        return { status: "resolved", run: finalLocal, revision: putRes.revision };
      } catch (err) {
        if (err instanceof SyncHttpError && err.status === 409) {
          // Server revision advanced during review -> fetch latest and compare again!
          let latestRemote: { run: RunState; revision: number; acceptedHash: string | null };
          try {
            latestRemote = await apiGetRun(accountId, id, signal);
          } catch (getErr) {
            if (getErr instanceof SyncHttpError && (getErr.status === 404 || getErr.status === 410)) {
              return refreshConflict({
                runId: id,
                reason: "deleted-remotely",
                base: conflict.base,
                local: localRun,
                remote: null,
                remoteRevision: getErr.revision ?? null,
                deletedAt: getErr.deletedAt ?? null,
                fields: [
                  {
                    path: "",
                    reason: "deleted-remotely",
                    base: conflict.base,
                    local: localRun,
                    remote: null,
                    message: "Run was deleted on the server during conflict review.",
                  },
                ],
                localEditSeq: startSeq,
                remoteAcceptedHash: null,
              });
            }
            throw getErr;
          }

          // The player chose local over the version they reviewed. A change
          // back to the old base since then is still a new remote edit.
          const remerge = mergeRun(conflict.remote, localRun, latestRemote.run);
          if (remerge.status === "merged") {
            if (deepEqual(remerge.merged, latestRemote.run)) {
              await withAccountDbLock(accountId, signal, async () => {
                const cur = await db.get(accountId, id);
                const stale = cur !== null && cur.localEditSeq !== startSeq;
                await db.put({
                  accountId,
                  runId: id,
                  enrollmentId: cur?.enrollmentId,
                  state: "synced",
                  serverRevision: latestRemote.revision,
                  baseSnapshot: deepClone(latestRemote.run),
                  localSnapshot: stale && cur?.localSnapshot ? cur.localSnapshot : deepClone(latestRemote.run),
                  dirty: stale,
                  localEditSeq: cur?.localEditSeq ?? startSeq,
                  pendingRequest: null,
                  deletedAt: null,
                  acceptedHash: latestRemote.acceptedHash ?? conflict.remoteAcceptedHash,
                  conflictRemoteRevision: null,
                  updatedAt: Date.now(),
                });
              });
              return {
                status: "resolved",
                run: deepClone(latestRemote.run),
                revision: latestRemote.revision,
              };
            }
            const pushMerged = await apiPutRun(
              accountId,
              id,
              {
                run: remerge.merged,
                revision: latestRemote.revision,
                requestId: generateRequestId(),
              },
              signal,
            );
            await withAccountDbLock(accountId, signal, async () => {
              const cur = await db.get(accountId, id);
              const stale = cur !== null && cur.localEditSeq !== startSeq;
              await db.put({
                accountId,
                runId: id,
                enrollmentId: cur?.enrollmentId,
                state: "synced",
                serverRevision: pushMerged.revision,
                baseSnapshot: deepClone(remerge.merged),
                localSnapshot: stale && cur?.localSnapshot ? cur.localSnapshot : deepClone(remerge.merged),
                dirty: stale,
                localEditSeq: cur?.localEditSeq ?? startSeq,
                pendingRequest: null,
                deletedAt: null,
                acceptedHash: latestRemote.acceptedHash ?? conflict.remoteAcceptedHash,
                conflictRemoteRevision: null,
                updatedAt: Date.now(),
              });
            });
            return {
              status: "resolved",
              run: deepClone(remerge.merged),
              revision: pushMerged.revision,
            };
          }

          // Still conflicts against newer server revision -> return refreshed conflict!
          return refreshConflict({
            runId: id,
            reason: remerge.reason,
            base: conflict.remote,
            local: localRun,
            remote: latestRemote.run,
            remoteRevision: latestRemote.revision,
            deletedAt: null,
            fields: remerge.conflicts,
            localEditSeq: startSeq,
            remoteAcceptedHash: latestRemote.acceptedHash ?? conflict.remoteAcceptedHash,
          }, conflict.remoteRevision);
        }
        if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
          return refreshConflict({
            runId: id,
            reason: "deleted-remotely",
            base: conflict.base,
            local: localRun,
            remote: null,
            remoteRevision: err.revision ?? null,
            deletedAt: err.deletedAt ?? null,
            fields: [
              {
                path: "",
                reason: "deleted-remotely",
                base: conflict.base,
                local: localRun,
                remote: null,
                message: "Run was deleted on the server during conflict review.",
              },
            ],
            localEditSeq: startSeq,
            remoteAcceptedHash: null,
          });
        }
        throw err;
      }
    }

    // choice === "remote" or choice === "copy" on an active server run.
    // Re-check latest server revision so we compare again if the server advanced during review!
    let latestRemote: { run: RunState; revision: number; acceptedHash: string | null } | null = null;
    try {
      latestRemote = await apiGetRun(accountId, id, signal);
    } catch (err) {
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        const live = await db.get(accountId, id);
        const latestLocal = live?.localSnapshot ?? conflict.local;
        if (choice === "copy") {
          return withAccountDbLock(accountId, signal, async () => {
            const cur = await db.get(accountId, id);
            if (isConflictStale(cur, conflict)) return staleResolveResult(cur);
            const copyRun = buildCopyRun(cur?.localSnapshot ?? conflict.local);
            await db.delete(accountId, id);
            return {
              status: "resolved",
              run: null,
              copyRun,
              revision: err.revision ?? null,
              deleted: true,
            };
          });
        }
        return refreshConflict({
          runId: id,
          reason: "deleted-remotely",
          base: conflict.base,
          local: latestLocal,
          remote: null,
          remoteRevision: err.revision ?? null,
          deletedAt: err.deletedAt ?? null,
          fields: [
            {
              path: "",
              reason: "deleted-remotely",
              base: conflict.base,
              local: latestLocal,
              remote: null,
              message: "Run was deleted on the server during conflict review.",
            },
          ],
          localEditSeq: live?.localEditSeq ?? conflict.localEditSeq,
          remoteAcceptedHash: null,
        });
      }
      throw err;
    }

    const live = await db.get(accountId, id);
    const latestLocal = live?.localSnapshot ?? conflict.local;
    const latestSeq = live?.localEditSeq ?? conflict.localEditSeq;

    if (choice === "remote") {
      // If server advanced during review to a different snapshot, compare again instead of blindly accepting unseen data!
      if (
        conflict.remoteRevision !== null &&
        latestRemote.revision > conflict.remoteRevision &&
        !deepEqual(latestRemote.run, conflict.remote)
      ) {
        const remerge = mergeRun(conflict.base, latestLocal, latestRemote.run);
        if (remerge.status === "conflict") {
          return refreshConflict({
            runId: id,
            reason: remerge.reason,
            base: conflict.base,
            local: latestLocal,
            remote: latestRemote.run,
            remoteRevision: latestRemote.revision,
            deletedAt: null,
            fields: remerge.conflicts,
            localEditSeq: latestSeq,
            remoteAcceptedHash: latestRemote.acceptedHash ?? conflict.remoteAcceptedHash,
          });
        }
      }

      return withAccountDbLock(accountId, signal, async () => {
        const cur = await db.get(accountId, id);
        if (isConflictStale(cur, conflict)) return staleResolveResult(cur);
        await db.put({
          accountId,
          runId: id,
          enrollmentId: cur?.enrollmentId,
          state: "synced",
          serverRevision: latestRemote!.revision,
          baseSnapshot: deepClone(latestRemote!.run),
          localSnapshot: deepClone(latestRemote!.run),
          dirty: false,
          localEditSeq: (cur?.localEditSeq ?? latestSeq) + 1,
          pendingRequest: null,
          deletedAt: null,
          acceptedHash: latestRemote!.acceptedHash ?? conflict.remoteAcceptedHash,
          conflictRemoteRevision: null,
          updatedAt: Date.now(),
        });
        return {
          status: "resolved",
          run: deepClone(latestRemote!.run),
          revision: latestRemote!.revision,
        };
      });
    }

    // choice === "copy": preserve all local work in a fresh local run, adopt latest remote for the synced slot.
    return withAccountDbLock(accountId, signal, async () => {
      const cur = await db.get(accountId, id);
      if (isConflictStale(cur, conflict)) return staleResolveResult(cur);
      const copyRun = buildCopyRun(cur?.localSnapshot ?? conflict.local);
      await db.put({
        accountId,
        runId: id,
        enrollmentId: cur?.enrollmentId,
        state: "synced",
        serverRevision: latestRemote!.revision,
        baseSnapshot: deepClone(latestRemote!.run),
        localSnapshot: deepClone(latestRemote!.run),
        dirty: false,
        localEditSeq: (cur?.localEditSeq ?? latestSeq) + 1,
        pendingRequest: null,
        deletedAt: null,
        acceptedHash: latestRemote!.acceptedHash ?? conflict.remoteAcceptedHash,
        conflictRemoteRevision: null,
        updatedAt: Date.now(),
      });
      return {
        status: "resolved",
        run: deepClone(latestRemote!.run),
        copyRun,
        revision: latestRemote!.revision,
      };
    });
  });
}

/**
 * Soft-delete a synced run (7-day recovery window on server).
 * Persists the deletion intent locally first so offline deletions survive reloads and flush with
 * the same `requestId` on the next `syncRuns`.
 */
export async function deleteSynced(
  accountId: string,
  id: string,
  signal?: AbortSignal,
  expected?: { run: RunState; enrollmentId?: string },
): Promise<DeleteSyncedResult> {
  assertAccountId(accountId);
  assertRunId(id);
  throwIfAborted(signal);
  const db = getDb();

  return withAccountNetLock(accountId, signal, async () => {
    throwIfAborted(signal);

    const prep = await withAccountDbLock(accountId, signal, async () => {
      const rec = await db.get(accountId, id);
      if (expected && (!isActivelyEnrolled(rec) || rec.enrollmentId !== expected.enrollmentId ||
          !deepEqual(rec.localSnapshot, expected.run))) {
        throw new SyncConflictResolutionError("The run changed. Review it before deleting.");
      }
      if (!rec) return { kind: "missing" as const };
      if (rec.state === "pending-create" && rec.serverRevision === 0) {
        await db.delete(accountId, id);
        return { kind: "local-only" as const };
      }

      const existingPending =
        rec.pendingRequest?.op === "delete" &&
        rec.pendingRequest.baseRevision === rec.serverRevision
          ? rec.pendingRequest
          : null;
      const pending: PendingRequest = existingPending ?? {
        requestId: generateRequestId(),
        op: "delete",
        baseRevision: rec.serverRevision,
        createdAt: Date.now(),
      };
      const localDeletedAt = rec.deletedAt ?? Date.now();
      await db.put({
        ...rec,
        state: "deleted",
        dirty: false,
        deletedAt: localDeletedAt,
        pendingRequest: pending,
        updatedAt: Date.now(),
      });
      return {
        kind: "remote" as const,
        revision: rec.serverRevision,
        requestId: pending.requestId,
        localDeletedAt,
      };
    });

    if (prep.kind === "missing") {
      return { id, revision: 0, deletedAt: null, synced: true };
    }
    if (prep.kind === "local-only") {
      return { id, revision: 0, deletedAt: Date.now(), synced: true };
    }

    try {
      const res = await apiDeleteRun(
        accountId,
        id,
        { revision: prep.revision, requestId: prep.requestId },
        signal,
      );
      const deletedAt = res.deletedAt ?? prep.localDeletedAt;
      await withAccountDbLock(accountId, signal, async () => {
        const live = await db.get(accountId, id);
        if (live?.pendingRequest?.requestId !== prep.requestId) return;
        await db.put({
          ...live,
          state: "deleted",
          serverRevision: res.revision,
          deletedAt,
          pendingRequest: null,
          updatedAt: Date.now(),
        });
      });
      return { id, revision: res.revision, deletedAt, synced: true };
    } catch (err) {
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        await withAccountDbLock(accountId, signal, async () => {
          const live = await db.get(accountId, id);
          if (live?.pendingRequest?.requestId === prep.requestId) await db.delete(accountId, id);
        });
        return { id, revision: err.revision ?? prep.revision, deletedAt: null, synced: true };
      }
      if (err instanceof SyncHttpError && err.status === 409 && err.deletedAt != null) {
        const rev = err.revision ?? prep.revision;
        await withAccountDbLock(accountId, signal, async () => {
          const live = await db.get(accountId, id);
          if (live?.pendingRequest?.requestId !== prep.requestId) return;
          await db.put({
            ...live,
            state: "deleted",
            serverRevision: rev,
            deletedAt: err.deletedAt ?? prep.localDeletedAt,
            pendingRequest: null,
            updatedAt: Date.now(),
          });
        });
        return { id, revision: rev, deletedAt: err.deletedAt, synced: true };
      }
      if (isTransientNetworkError(err)) {
        // Offline / transient failure: pending delete remains durably queued in IDB.
        return { id, revision: prep.revision, deletedAt: prep.localDeletedAt, synced: false };
      }
      // A rejected deletion stays queued for review. An edit made in the
      // meantime replaces it (see saveEdits), so nothing typed is lost.
      throw err;
    }
  });
}

// The recovery list can include a deleted run whose offline edits still
// need a decision. Only conflict review can discard those edits.
async function recoveryRecord(db: SyncDb, accountId: string, id: string) {
  const record = await db.get(accountId, id);
  if (record?.dirty || record?.state === "synced" || record?.state === "pending-create") {
    throw new SyncConflictResolutionError("Review this run’s offline edits first.");
  }
  return record;
}

async function removeRecoveryRecord(db: SyncDb, accountId: string, id: string, signal?: AbortSignal) {
  await withAccountDbLock(accountId, signal, async () => {
    // An edit may have arrived during the server request, including a 404.
    if (await recoveryRecord(db, accountId, id)) await db.delete(accountId, id);
  });
}

/**
 * Restore a soft-deleted synced run before its 7-day expiry.
 * Throws `SyncHttpError` if expired (404/410), stale (409), or unauthorized (401/403).
 */
export async function restoreSynced(
  accountId: string,
  id: string,
  signal?: AbortSignal,
): Promise<RestoreSyncedResult> {
  assertAccountId(accountId);
  assertRunId(id);
  throwIfAborted(signal);
  const db = getDb();

  return withAccountNetLock(accountId, signal, async () => {
    throwIfAborted(signal);

    const record = await recoveryRecord(db, accountId, id);
    let targetRevision: number;
    let acceptedHash: string | null = record?.acceptedHash ?? null;

    if (record && record.serverRevision > 0) {
      targetRevision = record.serverRevision;
    } else {
      const list = await apiListRuns(accountId, signal);
      const meta = list.find((m) => m.id === id);
      if (!meta) {
        throw new SyncHttpError(`Run '${id}' not found or has expired.`, 404);
      }
      targetRevision = meta.revision;
      acceptedHash = meta.acceptedHash;
    }

    const requestId =
      record?.pendingRequest?.op === "restore" &&
      record.pendingRequest.baseRevision === targetRevision
        ? record.pendingRequest.requestId
        : generateRequestId();

    if (record) {
      await withAccountDbLock(accountId, signal, async () => {
        const live = await recoveryRecord(db, accountId, id);
        if (!live) return;
        await db.put({
          ...live,
          pendingRequest: {
            requestId,
            op: "restore",
            baseRevision: targetRevision,
            createdAt: Date.now(),
          },
          updatedAt: Date.now(),
        });
      });
    }

    let restoreRes: { revision: number; run?: RunState };
    try {
      restoreRes = await apiRestoreRun(
        accountId,
        id,
        { revision: targetRevision, requestId },
        signal,
      );
    } catch (err) {
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        // Expired on server -> clean up dead local stub.
        await removeRecoveryRecord(db, accountId, id, signal);
      }
      throw err;
    }

    let restoredRun = restoreRes.run;
    let finalRevision = restoreRes.revision;
    if (!restoredRun) {
      const fetched = await apiGetRun(accountId, id, signal);
      restoredRun = fetched.run;
      finalRevision = fetched.revision;
      acceptedHash = fetched.acceptedHash ?? acceptedHash;
    }

    await withAccountDbLock(accountId, signal, async () => {
      const cur = await recoveryRecord(db, accountId, id);
      await db.put({
        accountId,
        runId: id,
        enrollmentId: cur?.enrollmentId,
        state: "synced",
        serverRevision: finalRevision,
        baseSnapshot: deepClone(restoredRun!),
        localSnapshot: deepClone(restoredRun!),
        dirty: false,
        localEditSeq: (cur?.localEditSeq ?? 0) + 1,
        pendingRequest: null,
        deletedAt: null,
        acceptedHash,
        conflictRemoteRevision: null,
        updatedAt: Date.now(),
      });
    });

    return { run: deepClone(restoredRun), revision: finalRevision };
  });
}

/**
 * Permanently purge a soft-deleted synced run before the 7-day expiry.
 */
export async function purgeSynced(
  accountId: string,
  id: string,
  signal?: AbortSignal,
): Promise<PurgeSyncedResult> {
  assertAccountId(accountId);
  assertRunId(id);
  throwIfAborted(signal);
  const db = getDb();

  return withAccountNetLock(accountId, signal, async () => {
    throwIfAborted(signal);

    const record = await recoveryRecord(db, accountId, id);
    let targetRevision: number;

    if (record && record.serverRevision > 0) {
      targetRevision = record.serverRevision;
    } else {
      const list = await apiListRuns(accountId, signal);
      const meta = list.find((m) => m.id === id);
      if (!meta) {
        if (record) {
          await removeRecoveryRecord(db, accountId, id, signal);
        }
        return { id, revision: 0 };
      }
      targetRevision = meta.revision;
    }

    const requestId =
      record?.pendingRequest?.op === "purge" &&
      record.pendingRequest.baseRevision === targetRevision
        ? record.pendingRequest.requestId
        : generateRequestId();

    if (record) {
      await withAccountDbLock(accountId, signal, async () => {
        const live = await recoveryRecord(db, accountId, id);
        if (!live) return;
        await db.put({
          ...live,
          pendingRequest: {
            requestId,
            op: "purge",
            baseRevision: targetRevision,
            createdAt: Date.now(),
          },
          updatedAt: Date.now(),
        });
      });
    }

    try {
      const res = await apiPurgeRun(
        accountId,
        id,
        { revision: targetRevision, requestId },
        signal,
      );
      await removeRecoveryRecord(db, accountId, id, signal);
      return { id, revision: res.revision };
    } catch (err) {
      if (err instanceof SyncHttpError && (err.status === 404 || err.status === 410)) {
        await removeRecoveryRecord(db, accountId, id, signal);
        return { id, revision: err.revision ?? targetRevision };
      }
      throw err;
    }
  });
}
