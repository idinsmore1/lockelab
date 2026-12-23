import { useCallback, useEffect, useMemo, useState } from "react";
import { bytesEqual, toArrayBuffer } from "../data/save/hash";
import { requestPersistentStorage } from "../state/storage";

interface SaveFilePickerOptions {
  multiple?: boolean;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  excludeAcceptAllOption?: boolean;
}

export interface FileSystemWritableFileStreamLike {
  write(data: Uint8Array | ArrayBuffer | Blob): Promise<void>;
  close(): Promise<void>;
  abort?: (reason?: unknown) => Promise<void>;
}

export type FilePermissionState = "granted" | "denied" | "prompt";

export interface FileSystemCreateWritableOptionsLike {
  keepExistingData?: boolean;
  mode?: "exclusive" | "siloed";
}

export interface FileSystemFileHandleLike {
  readonly kind?: "file" | "directory";
  readonly name: string;
  getFile(): Promise<File>;
  createWritable?: (
    options?: FileSystemCreateWritableOptionsLike,
  ) => Promise<FileSystemWritableFileStreamLike>;
  queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FilePermissionState>;
  requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FilePermissionState>;
}

export type WriteLinkedSaveFileFailureReason =
  | "no-handle"
  | "unsupported"
  | "permission-denied"
  | "file-locked"
  | "stale-save"
  | "read-failed"
  | "changed-before-write"
  | "changed-during-write"
  | "write-failed"
  | "write-uncertain"
  | "verification-unreadable"
  | "verification-mismatch";

export type WriteLinkedSaveFileResult =
  | { ok: true; fileName: string }
  | { ok: false; reason: WriteLinkedSaveFileFailureReason; fileName?: string; message?: string };

export interface WriteLinkedSaveFileOptions {
  /** Called right after disk bytes are verified equal to `expectedBytes` (under lock) and before `createWritable()`. */
  onBeforeWrite?: (verifiedDiskBytes: Uint8Array) => void;
  /**
   * Optional synchronous predicate confirming the caller's draft/revision is still current.
   * Evaluated under lock before writing and again immediately before `close()` with no intervening `await`.
   */
  isStillCurrent?: () => boolean;
}

export interface SaveWriteLockManager {
  request<T>(name: string, callback: () => Promise<T> | T): Promise<T>;
}

export interface StagedPickedSaveFile {
  file: File;
  fileName: string;
  handle: FileSystemFileHandleLike | null;
}

interface DataTransferItemWithHandle {
  readonly kind: string;
  getAsFileSystemHandle?: () => Promise<FileSystemFileHandleLike | null>;
}

interface DataTransferLike {
  readonly files?: ArrayLike<File> | null;
  readonly items?: ArrayLike<DataTransferItemWithHandle> | null;
}

interface WindowWithFilePicker extends Window {
  showOpenFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandleLike[]>;
}

const MAX_IN_MEMORY_HANDLES = 32;
const linkedHandles = new Map<string, FileSystemFileHandleLike>();
const restorableHandles = new Map<string, FileSystemFileHandleLike>();

const HANDLE_DB_NAME = "lockelab-save-handles-v1";
const HANDLE_STORE_NAME = "handles";

function setBoundedHandle(map: Map<string, FileSystemFileHandleLike>, runId: string, handle: FileSystemFileHandleLike): void {
  map.delete(runId);
  map.set(runId, handle);
  while (map.size > MAX_IN_MEMORY_HANDLES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

let cachedHandleDbPromise: Promise<IDBDatabase | null> | null = null;
let cachedHandleDbInstance: IDBDatabase | null = null;
let cachedHandleIdbRef: IDBFactory | undefined;

function resetCachedHandleDb(): void {
  const db = cachedHandleDbInstance;
  cachedHandleDbInstance = null;
  cachedHandleDbPromise = null;
  if (db) {
    try {
      db.close();
    } catch {
      // Ignore close errors during teardown
    }
  }
}

function openHandleDb(): Promise<IDBDatabase | null> {
  const idb = typeof indexedDB !== "undefined" ? indexedDB : undefined;
  if (!idb) {
    resetCachedHandleDb();
    cachedHandleIdbRef = undefined;
    return Promise.resolve(null);
  }
  if (cachedHandleIdbRef !== idb) {
    resetCachedHandleDb();
    cachedHandleIdbRef = idb;
  }
  if (cachedHandleDbPromise) return cachedHandleDbPromise;

  const promise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = idb.open(HANDLE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
          db.createObjectStore(HANDLE_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (cachedHandleDbPromise !== promise) {
          try {
            db.close();
          } catch {
            // Ignore
          }
          resolve(null);
          return;
        }
        cachedHandleDbInstance = db;
        db.onversionchange = () => {
          if (cachedHandleDbInstance === db) resetCachedHandleDb();
        };
        db.onclose = () => {
          if (cachedHandleDbInstance === db) {
            cachedHandleDbInstance = null;
            cachedHandleDbPromise = null;
          }
        };
        resolve(db);
      };
      request.onerror = () => {
        if (cachedHandleDbPromise === promise) cachedHandleDbPromise = null;
        resolve(null);
      };
    } catch {
      if (cachedHandleDbPromise === promise) cachedHandleDbPromise = null;
      resolve(null);
    }
  });
  cachedHandleDbPromise = promise;
  return promise;
}

async function withHandleStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void,
  fallback: T,
): Promise<T> {
  const db = await openHandleDb();
  if (!db) return fallback;
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (value: T): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, mode);
      const req = fn(tx.objectStore(HANDLE_STORE_NAME));
      let reqResult: T = fallback;
      if (req) {
        req.onsuccess = () => {
          reqResult = req.result;
        };
        req.onerror = () => finish(fallback);
      }
      tx.oncomplete = () => finish(req ? reqResult : fallback);
      tx.onerror = () => finish(fallback);
      tx.onabort = () => finish(fallback);
    } catch {
      if (cachedHandleDbInstance === db) resetCachedHandleDb();
      finish(fallback);
    }
  });
}

async function readPersistedHandle(runId: string): Promise<FileSystemFileHandleLike | null> {
  const val = await withHandleStore<FileSystemFileHandleLike | undefined>(
    "readonly",
    (store) => store.get(runId) as IDBRequest<FileSystemFileHandleLike | undefined>,
    undefined,
  );
  return val && typeof val.getFile === "function" ? val : null;
}

async function writePersistedHandle(runId: string, handle: FileSystemFileHandleLike): Promise<void> {
  requestPersistentStorage();
  await withHandleStore<void>(
    "readwrite",
    (store) => {
      store.put(handle, runId);
    },
    undefined,
  );
}

async function deletePersistedHandle(runId: string): Promise<void> {
  await withHandleStore<void>(
    "readwrite",
    (store) => {
      store.delete(runId);
    },
    undefined,
  );
}

/**
 * Removes any in-memory or locally persisted file handle for `runId` (e.g. when a run is deleted).
 */
export function clearLinkedSaveFileForRun(runId: string): void {
  linkedHandles.delete(runId);
  restorableHandles.delete(runId);
  void deletePersistedHandle(runId);
}

/** Test-only helper to clear module-level handle maps between test runs. */
export function resetInMemorySaveHandlesForTests(): void {
  linkedHandles.clear();
  restorableHandles.clear();
  resetCachedHandleDb();
}

/**
 * Synchronously extracts a FileSystemFileHandle promise (when supported by the
 * browser's File System Access API) and fallback File from a drop event's
 * DataTransfer before the browser clears it at the end of the event tick.
 */
export function extractDroppedSaveFile(
  dataTransfer: DataTransferLike | null | undefined,
): { handlePromise: Promise<FileSystemFileHandleLike | null> | null; fallbackFile: File | null } {
  const fallbackFile = dataTransfer?.files?.[0] ?? null;
  const items = dataTransfer?.items;
  if (items) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item?.kind === "file" && typeof item.getAsFileSystemHandle === "function") {
        try {
          const handlePromise = item.getAsFileSystemHandle().then(
            (handle) => (handle && (!handle.kind || handle.kind === "file") ? handle : null),
            () => null,
          );
          return { handlePromise, fallbackFile };
        } catch {
          break;
        }
      }
    }
  }
  return { handlePromise: null, fallbackFile };
}

/**
 * Picks a save file via the native File System Access picker WITHOUT mutating any linked handle.
 * Call `commitLinkedSaveFile` only after the user accepts the staged file.
 */
export async function pickSaveFileCandidateFromWindow(
  win: WindowWithFilePicker | undefined = typeof window !== "undefined"
    ? (window as WindowWithFilePicker)
    : undefined,
): Promise<StagedPickedSaveFile | null> {
  const picker = supportsFileSystemAccess(win) ? win?.showOpenFilePicker : undefined;
  if (!picker) return null;
  try {
    const [handle] = await picker.call(win, {
      multiple: false,
      types: [
        {
          description: "Pokémon Save Files (.sav, .dsv, .srm, .bin, .dat, main)",
          accept: { "application/octet-stream": [".sav", ".dsv", ".srm", ".bin", ".dat"] },
        },
      ],
      excludeAcceptAllOption: false,
    });
    if (!handle) return null;
    // Embedded browsers may expose only a one-time File.
    if (handle instanceof File) return { file: handle, fileName: handle.name, handle: null };
    const file = await handle.getFile();
    return {
      file,
      fileName: file.name || handle.name,
      handle,
    };
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/**
 * Extracts a dropped save file and optional FileSystemFileHandle WITHOUT mutating any linked handle.
 * Call `commitLinkedSaveFile` only after the user accepts the staged file.
 */
export async function extractSaveFileCandidateFromDropData(
  dataTransfer: DataTransferLike | null | undefined,
): Promise<StagedPickedSaveFile | null> {
  const { handlePromise, fallbackFile } = extractDroppedSaveFile(dataTransfer);
  if (handlePromise) {
    const handle = await handlePromise;
    if (handle) {
      try {
        const file = await handle.getFile();
        return {
          file,
          fileName: file.name || handle.name,
          handle,
        };
      } catch {
        // Fall back to DataTransfer.files if reading the handle fails
      }
    }
  }
  if (!fallbackFile) return null;
  return {
    file: fallbackFile,
    fileName: fallbackFile.name,
    handle: null,
  };
}

export function downloadBinarySaveFile(fileName: string, bytes: Uint8Array): void {
  const blob = new Blob([toArrayBuffer(bytes)], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function makeSaveCopyFileName(fileName: string, unsignedGen7Copy: boolean, draft = false): string {
  if (draft) {
    const draftName = fileName.replace(/(\.[^.]+)$/, ".draft$1");
    fileName = draftName === fileName ? `${fileName}.draft` : draftName;
  }
  return unsignedGen7Copy ? `${fileName}.lockelab-unsigned` : fileName;
}

export function makeBackupSaveFileName(fileName: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `${fileName}.${stamp}.bak`;
}

export function pickerFailureMessage(error: unknown): string {
  const reason = error instanceof Error ? error.name : "";
  return reason === "NotAllowedError" || reason === "SecurityError"
    ? "This browser blocked file access. Allow access or import a copy without Auto-sync."
    : "Couldn’t open a persistent file link. Try again or import a copy without Auto-sync.";
}

export const LINKED_SAVE_WRITE_LOCK_NAME = "lockelab-save-write";

function errorName(err: unknown): string {
  if (err instanceof Error) return err.name;
  if (typeof err === "object" && err !== null && "name" in err && typeof err.name === "string") {
    return err.name;
  }
  return "";
}

function errorDetail(err: unknown): string | undefined {
  if (err instanceof Error && err.message) return err.message;
  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof err.message === "string" &&
    err.message
  ) {
    return err.message;
  }
  return undefined;
}

function isPermissionError(err: unknown): boolean {
  const name = errorName(err);
  return name === "NotAllowedError" || name === "SecurityError";
}

async function readHandleBytesIfSameSize(
  handle: FileSystemFileHandleLike,
  expectedLength: number,
): Promise<Uint8Array | null> {
  const file = await handle.getFile();
  if (typeof file.size === "number" && file.size !== expectedLength) {
    return null;
  }
  return new Uint8Array(await file.arrayBuffer());
}

async function safeAbortWritable(writable: FileSystemWritableFileStreamLike): Promise<void> {
  if (typeof writable.abort !== "function") return;
  try {
    await writable.abort();
  } catch {
    // Best-effort cleanup so abort failures never mask the primary failure reason.
  }
}

/**
 * Verifies and writes `newBytes` to a single `FileSystemFileHandleLike` only if
 * the file on disk still equals `expectedBytes` byte-for-byte.
 *
 * Order of operations (all on one handle object):
 * 1. Require `createWritable` and the Web Locks API (`navigator.locks`), refusing with `unsupported` otherwise.
 * 2. Request `readwrite` permission first (still inside the user's click gesture).
 * 3. Under one origin-wide Web Lock (`lockelab-save-write`):
 *    a. Check handle and caller revision are still current, read the file via `handle.getFile()`,
 *       and require exact equality with `expectedBytes`.
 *    b. Run optional `onBeforeWrite(verifiedDiskBytes)` (e.g. `.bak` backup from verified bytes).
 *    c. `createWritable({ mode: "exclusive" })` (with `keepExistingData` left at default `false`) and `write(newBytes)`.
 *    d. Re-read via `handle.getFile()` immediately before `close()` and synchronously re-check
 *       handle + revision currency with no `await` before `close()`; `abort()` if anything fails or changed.
 *    e. `close()`: if `close()` rejects, re-read disk to distinguish committed (`ok: true`),
 *       unchanged (`write-failed`), or altered/unreadable (`write-uncertain`).
 *    f. After a clean `close()`, re-read via `handle.getFile()` and confirm disk contents equal `newBytes`.
 */
export async function writeVerifiedSaveFileHandle(
  handle: FileSystemFileHandleLike | null | undefined,
  expectedBytes: Uint8Array,
  newBytes: Uint8Array,
  options?: WriteLinkedSaveFileOptions & {
    runId?: string | null;
    locks?: SaveWriteLockManager | null;
    isHandleCurrent?: () => boolean;
  },
): Promise<WriteLinkedSaveFileResult> {
  if (!handle) {
    return { ok: false, reason: "no-handle" };
  }
  const createWritable = handle.createWritable;
  if (typeof createWritable !== "function") {
    return { ok: false, reason: "unsupported", fileName: handle.name };
  }
  const locksApi =
    options && "locks" in options
      ? options.locks
      : typeof globalThis !== "undefined"
        ? globalThis.navigator?.locks
        : undefined;
  if (!locksApi || typeof locksApi.request !== "function") {
    return { ok: false, reason: "unsupported", fileName: handle.name };
  }

  // 1. Request readwrite permission first while still inside the click gesture.
  if (typeof handle.requestPermission === "function") {
    try {
      const perm = await handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        return { ok: false, reason: "permission-denied", fileName: handle.name };
      }
    } catch (err: unknown) {
      if (isPermissionError(err) || errorName(err) === "AbortError") {
        return {
          ok: false,
          reason: "permission-denied",
          fileName: handle.name,
          message: errorDetail(err),
        };
      }
      return {
        ok: false,
        reason: "write-failed",
        fileName: handle.name,
        message: errorDetail(err),
      };
    }
  }

  const checkCurrent = (): WriteLinkedSaveFileResult | null => {
    if (options?.isHandleCurrent && !options.isHandleCurrent()) {
      return { ok: false, reason: "no-handle", fileName: handle.name };
    }
    if (options?.isStillCurrent && !options.isStillCurrent()) {
      return { ok: false, reason: "stale-save", fileName: handle.name };
    }
    return null;
  };

  // 2–5. Serialize all linked-file writes origin-wide so two runs or tabs targeting the same file cannot race.
  let callbackStarted = false;
  try {
    return await locksApi.request(LINKED_SAVE_WRITE_LOCK_NAME, async (): Promise<WriteLinkedSaveFileResult> => {
      callbackStarted = true;
      const initialStale = checkCurrent();
      if (initialStale) return initialStale;

      // 2. Read through the same handle and require exact equality with expectedBytes.
      let diskBytes: Uint8Array | null;
      try {
        diskBytes = await readHandleBytesIfSameSize(handle, expectedBytes.byteLength);
      } catch (err: unknown) {
        return {
          ok: false,
          reason: isPermissionError(err) ? "permission-denied" : "read-failed",
          fileName: handle.name,
          message: errorDetail(err),
        };
      }
      if (!diskBytes || !bytesEqual(diskBytes, expectedBytes)) {
        return { ok: false, reason: "changed-before-write", fileName: handle.name };
      }

      const postReadStale = checkCurrent();
      if (postReadStale) return postReadStale;

      // Run optional pre-write hook (e.g. .bak download) with bytes just verified against disk.
      options?.onBeforeWrite?.(diskBytes);

      let writable: FileSystemWritableFileStreamLike | null = null;
      let closeAttempted = false;
      let aborted = false;

      const abortIfNeeded = async (): Promise<void> => {
        if (writable && !closeAttempted && !aborted) {
          aborted = true;
          await safeAbortWritable(writable);
        }
      };

      // 3. Open an exclusive writable stream (keepExistingData remains at its default: false).
      try {
        writable = await createWritable.call(handle, { mode: "exclusive" });
      } catch (err: unknown) {
        if (isPermissionError(err)) {
          return {
            ok: false,
            reason: "permission-denied",
            fileName: handle.name,
            message: errorDetail(err),
          };
        }
        if (errorName(err) === "NoModificationAllowedError") {
          return {
            ok: false,
            reason: "file-locked",
            fileName: handle.name,
            message: errorDetail(err),
          };
        }
        return {
          ok: false,
          reason: "write-failed",
          fileName: handle.name,
          message: errorDetail(err),
        };
      }

      // 3b–4. Write to temp file and verify disk + caller currency before committing.
      try {
        await writable.write(toArrayBuffer(newBytes));

        const beforePreCloseReadStale = checkCurrent();
        if (beforePreCloseReadStale) {
          await abortIfNeeded();
          return beforePreCloseReadStale;
        }

        let preCloseBytes: Uint8Array | null;
        try {
          preCloseBytes = await readHandleBytesIfSameSize(handle, expectedBytes.byteLength);
        } catch (err: unknown) {
          await abortIfNeeded();
          return {
            ok: false,
            reason: isPermissionError(err) ? "permission-denied" : "read-failed",
            fileName: handle.name,
            message: errorDetail(err),
          };
        }
        if (!preCloseBytes || !bytesEqual(preCloseBytes, expectedBytes)) {
          await abortIfNeeded();
          return { ok: false, reason: "changed-during-write", fileName: handle.name };
        }

        // Final synchronous currency checks immediately after the pre-close read,
        // so there is no `await` between the last validation and `close()`.
        const finalStale = checkCurrent();
        if (finalStale) {
          await abortIfNeeded();
          return finalStale;
        }

        closeAttempted = true;
      } catch (err: unknown) {
        await abortIfNeeded();
        return {
          ok: false,
          reason: "write-failed",
          fileName: handle.name,
          message: errorDetail(err),
        };
      }

      // 5a. Commit the swap. Chromium can reject close() after replacing the target file,
      // so inspect the actual file on disk before deciding whether the write failed cleanly.
      try {
        await writable.close();
      } catch (closeErr: unknown) {
        let diskAfterCloseError: Uint8Array | null = null;
        let rereadErr: unknown = null;
        try {
          const file = await handle.getFile();
          if (
            typeof file.size !== "number" ||
            file.size === newBytes.byteLength ||
            file.size === expectedBytes.byteLength
          ) {
            diskAfterCloseError = new Uint8Array(await file.arrayBuffer());
          }
        } catch (err: unknown) {
          rereadErr = err;
        }

        if (diskAfterCloseError && bytesEqual(diskAfterCloseError, newBytes)) {
          return { ok: true, fileName: handle.name };
        }
        if (diskAfterCloseError && bytesEqual(diskAfterCloseError, expectedBytes)) {
          return {
            ok: false,
            reason: "write-failed",
            fileName: handle.name,
            message: errorDetail(closeErr),
          };
        }
        const closeDetail = errorDetail(closeErr);
        const readDetail = errorDetail(rereadErr);
        const message =
          closeDetail && readDetail
            ? `${closeDetail}; re-read failed: ${readDetail}`
            : closeDetail ?? readDetail;
        return {
          ok: false,
          reason: "write-uncertain",
          fileName: handle.name,
          ...(message ? { message } : {}),
        };
      }

      // 5b. Re-read after close() and confirm the file on disk now equals newBytes.
      try {
        const postCloseBytes = await readHandleBytesIfSameSize(handle, newBytes.byteLength);
        if (!postCloseBytes || !bytesEqual(postCloseBytes, newBytes)) {
          return { ok: false, reason: "verification-mismatch", fileName: handle.name };
        }
      } catch (err: unknown) {
        const detail = errorDetail(err);
        return {
          ok: false,
          reason: "verification-unreadable",
          fileName: handle.name,
          ...(detail ? { message: detail } : {}),
        };
      }

      return { ok: true, fileName: handle.name };
    });
  } catch (err: unknown) {
    if (!callbackStarted) {
      const name = errorName(err);
      return {
        ok: false,
        reason: name === "SecurityError" || name === "NotSupportedError" ? "unsupported" : "write-failed",
        fileName: handle.name,
        message: errorDetail(err),
      };
    }
    throw err;
  }
}

export function supportsFileSystemAccess(
  win: WindowWithFilePicker | undefined = typeof window !== "undefined"
    ? (window as WindowWithFilePicker)
    : undefined,
): boolean {
  return typeof win?.showOpenFilePicker === "function";
}

export type SaveHandlePermissionStatus = FilePermissionState | "missing" | "unsupported";

export interface UseSaveFileHandleResult {
  canUseNativePicker: boolean;
  canWriteLinkedFile: boolean;
  linkedFileName: string | null;
  linkedHandle: FileSystemFileHandleLike | null;
  /** File name of a locally stored handle that needs permission re-grant after reload. */
  storedHandleFileName: string | null;
  permissionStatus: SaveHandlePermissionStatus;
  /** Picks a candidate file without altering the active link until acceptance. */
  pickSaveFileCandidate: () => Promise<StagedPickedSaveFile | null>;
  /** Extracts a dropped candidate file without altering the active link until acceptance. */
  extractSaveFileCandidateFromDrop: (
    dataTransfer: DataTransfer | null | undefined,
  ) => Promise<StagedPickedSaveFile | null>;
  /** Commits a new linked handle on acceptance (or clears the link when `null`). */
  commitLinkedSaveFile: (handle: FileSystemFileHandleLike | null) => void;
  /** Requests read permission on a previously stored handle (must be called in a user gesture). */
  reconnectStoredHandle: () => Promise<FileSystemFileHandleLike | null>;
  /** Re-checks read permission on the current handle. */
  queryLinkedPermission: () => Promise<SaveHandlePermissionStatus>;
  /** Legacy helper: picks and immediately links. Prefer `pickSaveFileCandidate` + `commitLinkedSaveFile`. */
  pickAndLinkSaveFile: () => Promise<File | null>;
  /** Legacy helper: drops and immediately links. Prefer `extractSaveFileCandidateFromDrop` + `commitLinkedSaveFile`. */
  linkSaveFileFromDrop: (dataTransfer: DataTransfer | null | undefined) => Promise<File | null>;
  readLinkedSaveFile: () => Promise<File | null>;
  writeLinkedSaveFile: (
    expectedBytes: Uint8Array,
    newBytes: Uint8Array,
    options?: WriteLinkedSaveFileOptions,
  ) => Promise<WriteLinkedSaveFileResult>;
  clearLinkedSaveFile: () => void;
}

export function useSaveFileHandle(runId: string | null): UseSaveFileHandleResult {
  const [, setVersion] = useState(0);
  const [permissionStatus, setPermissionStatus] = useState<SaveHandlePermissionStatus>(() =>
    supportsFileSystemAccess() ? "missing" : "unsupported",
  );
  const canUseNativePicker = supportsFileSystemAccess();
  const linkedHandle = runId ? (linkedHandles.get(runId) ?? null) : null;
  const restorableHandle = runId ? (restorableHandles.get(runId) ?? null) : null;
  const canWriteLinkedFile = Boolean(linkedHandle && typeof linkedHandle.createWritable === "function");

  // Restore locally persisted handle (device-local IndexedDB) after reload, checking permission without prompting.
  useEffect(() => {
    if (!runId) {
      setPermissionStatus(canUseNativePicker ? "missing" : "unsupported");
      return;
    }
    if (!canUseNativePicker) {
      setPermissionStatus("unsupported");
      return;
    }

    let cancelled = false;
    const currentInMem = linkedHandles.get(runId);

    const checkHandle = async (): Promise<void> => {
      if (currentInMem) {
        if (typeof currentInMem.queryPermission === "function") {
          try {
            const state = await currentInMem.queryPermission({ mode: "read" });
            if (cancelled) return;
            setPermissionStatus(state);
            if (state !== "granted") {
              setBoundedHandle(restorableHandles, runId, currentInMem);
              linkedHandles.delete(runId);
              setVersion((v) => v + 1);
            }
            return;
          } catch {
            if (cancelled) return;
          }
        }
        setPermissionStatus("granted");
        return;
      }

      const persisted = await readPersistedHandle(runId);
      if (cancelled) return;
      if (!persisted) {
        restorableHandles.delete(runId);
        setPermissionStatus("missing");
        return;
      }

      if (typeof persisted.queryPermission === "function") {
        try {
          const state = await persisted.queryPermission({ mode: "read" });
          if (cancelled) return;
          if (state === "granted") {
            setBoundedHandle(linkedHandles, runId, persisted);
            restorableHandles.delete(runId);
            setPermissionStatus("granted");
            setVersion((v) => v + 1);
          } else {
            setBoundedHandle(restorableHandles, runId, persisted);
            setPermissionStatus(state);
            setVersion((v) => v + 1);
          }
          return;
        } catch {
          if (cancelled) return;
        }
      }

      setBoundedHandle(restorableHandles, runId, persisted);
      setPermissionStatus("prompt");
      setVersion((v) => v + 1);
    };

    void checkHandle();
    return () => {
      cancelled = true;
    };
  }, [canUseNativePicker, runId]);

  const commitLinkedSaveFile = useCallback(
    (handle: FileSystemFileHandleLike | null): void => {
      if (!runId) return;
      if (handle) {
        setBoundedHandle(linkedHandles, runId, handle);
        restorableHandles.delete(runId);
        setPermissionStatus("granted");
        void writePersistedHandle(runId, handle);
      } else {
        linkedHandles.delete(runId);
        restorableHandles.delete(runId);
        setPermissionStatus(canUseNativePicker ? "missing" : "unsupported");
        void deletePersistedHandle(runId);
      }
      setVersion((v) => v + 1);
    },
    [canUseNativePicker, runId],
  );

  const pickSaveFileCandidate = useCallback(async (): Promise<StagedPickedSaveFile | null> => {
    if (!runId) return null;
    return pickSaveFileCandidateFromWindow();
  }, [runId]);

  const extractSaveFileCandidateFromDrop = useCallback(
    async (dataTransfer: DataTransfer | null | undefined): Promise<StagedPickedSaveFile | null> => {
      return extractSaveFileCandidateFromDropData(dataTransfer);
    },
    [],
  );

  const reconnectStoredHandle = useCallback(async (): Promise<FileSystemFileHandleLike | null> => {
    if (!runId) return null;
    const candidate = linkedHandles.get(runId) ?? restorableHandles.get(runId) ?? (await readPersistedHandle(runId));
    if (!candidate) return null;
    try {
      if (typeof candidate.requestPermission === "function") {
        const res = await candidate.requestPermission({ mode: "read" });
        setPermissionStatus(res);
        if (res !== "granted") {
          setBoundedHandle(restorableHandles, runId, candidate);
          linkedHandles.delete(runId);
          setVersion((v) => v + 1);
          return null;
        }
      }
      // Verify file is actually readable before restoring link.
      await candidate.getFile();
      setBoundedHandle(linkedHandles, runId, candidate);
      restorableHandles.delete(runId);
      setPermissionStatus("granted");
      void writePersistedHandle(runId, candidate);
      setVersion((v) => v + 1);
      return candidate;
    } catch {
      return null;
    }
  }, [runId]);

  const queryLinkedPermission = useCallback(async (): Promise<SaveHandlePermissionStatus> => {
    if (!canUseNativePicker) {
      setPermissionStatus("unsupported");
      return "unsupported";
    }
    if (!runId) {
      setPermissionStatus("missing");
      return "missing";
    }
    const handle = linkedHandles.get(runId) ?? restorableHandles.get(runId);
    if (!handle) {
      setPermissionStatus("missing");
      return "missing";
    }
    if (typeof handle.queryPermission !== "function") {
      const status: SaveHandlePermissionStatus = linkedHandles.has(runId) ? "granted" : "prompt";
      setPermissionStatus(status);
      return status;
    }
    try {
      const state = await handle.queryPermission({ mode: "read" });
      setPermissionStatus(state);
      if (state !== "granted" && linkedHandles.has(runId)) {
        setBoundedHandle(restorableHandles, runId, handle);
        linkedHandles.delete(runId);
        setVersion((v) => v + 1);
      }
      return state;
    } catch {
      setPermissionStatus("denied");
      return "denied";
    }
  }, [canUseNativePicker, runId]);

  const pickAndLinkSaveFile = useCallback(async (): Promise<File | null> => {
    const picked = await pickSaveFileCandidate();
    if (!picked) return null;
    commitLinkedSaveFile(picked.handle);
    return picked.file;
  }, [commitLinkedSaveFile, pickSaveFileCandidate]);

  const linkSaveFileFromDrop = useCallback(
    async (dataTransfer: DataTransfer | null | undefined): Promise<File | null> => {
      const dropped = await extractSaveFileCandidateFromDrop(dataTransfer);
      if (!dropped) return null;
      if (dropped.handle) {
        commitLinkedSaveFile(dropped.handle);
      }
      return dropped.file;
    },
    [commitLinkedSaveFile, extractSaveFileCandidateFromDrop],
  );

  const readLinkedSaveFile = useCallback(async (): Promise<File | null> => {
    const handle = runId ? linkedHandles.get(runId) : undefined;
    if (!handle) return null;
    try {
      return await handle.getFile();
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setBoundedHandle(restorableHandles, runId!, handle);
        linkedHandles.delete(runId!);
        setPermissionStatus("denied");
        setVersion((v) => v + 1);
      }
      throw err;
    }
  }, [runId]);

  const writeLinkedSaveFile = useCallback(
    async (
      expectedBytes: Uint8Array,
      newBytes: Uint8Array,
      options?: WriteLinkedSaveFileOptions,
    ): Promise<WriteLinkedSaveFileResult> => {
      const handle = runId ? linkedHandles.get(runId) : undefined;
      return writeVerifiedSaveFileHandle(handle, expectedBytes, newBytes, {
        ...options,
        runId,
        isHandleCurrent: runId ? () => linkedHandles.get(runId) === handle : undefined,
      });
    },
    [runId],
  );

  const clearLinkedSaveFile = useCallback((): void => {
    if (!runId) return;
    linkedHandles.delete(runId);
    restorableHandles.delete(runId);
    setPermissionStatus(canUseNativePicker ? "missing" : "unsupported");
    void deletePersistedHandle(runId);
    setVersion((v) => v + 1);
  }, [canUseNativePicker, runId]);

  const linkedFileName = linkedHandle?.name ?? null;
  const storedHandleFileName = restorableHandle?.name ?? null;
  return useMemo(
    () => ({
      canUseNativePicker,
      canWriteLinkedFile,
      linkedFileName,
      linkedHandle,
      storedHandleFileName,
      permissionStatus,
      pickSaveFileCandidate,
      extractSaveFileCandidateFromDrop,
      commitLinkedSaveFile,
      reconnectStoredHandle,
      queryLinkedPermission,
      pickAndLinkSaveFile,
      linkSaveFileFromDrop,
      readLinkedSaveFile,
      writeLinkedSaveFile,
      clearLinkedSaveFile,
    }),
    [
      canUseNativePicker,
      canWriteLinkedFile,
      linkedFileName,
      linkedHandle,
      storedHandleFileName,
      permissionStatus,
      pickSaveFileCandidate,
      extractSaveFileCandidateFromDrop,
      commitLinkedSaveFile,
      reconnectStoredHandle,
      queryLinkedPermission,
      pickAndLinkSaveFile,
      linkSaveFileFromDrop,
      readLinkedSaveFile,
      writeLinkedSaveFile,
      clearLinkedSaveFile,
    ],
  );
}
