import { useCallback, useEffect, useState } from "react";

interface SaveFilePickerOptions {
  multiple?: boolean;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  excludeAcceptAllOption?: boolean;
}

interface FileSystemWritableFileStreamLike {
  write(data: Uint8Array | ArrayBuffer | Blob): Promise<void>;
  close(): Promise<void>;
}

export type FilePermissionState = "granted" | "denied" | "prompt";

export interface FileSystemFileHandleLike {
  readonly kind?: "file" | "directory";
  readonly name: string;
  getFile(): Promise<File>;
  createWritable?: () => Promise<FileSystemWritableFileStreamLike>;
  queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FilePermissionState>;
  requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<FilePermissionState>;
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

function openHandleDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const request = indexedDB.open(HANDLE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
          db.createObjectStore(HANDLE_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readPersistedHandle(runId: string): Promise<FileSystemFileHandleLike | null> {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, "readonly");
      const req = tx.objectStore(HANDLE_STORE_NAME).get(runId);
      req.onsuccess = () => {
        const val = req.result as FileSystemFileHandleLike | undefined;
        resolve(val && typeof val.getFile === "function" ? val : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writePersistedHandle(runId: string, handle: FileSystemFileHandleLike): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, "readwrite");
      tx.objectStore(HANDLE_STORE_NAME).put(handle, runId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function deletePersistedHandle(runId: string): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, "readwrite");
      tx.objectStore(HANDLE_STORE_NAME).delete(runId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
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
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const blob = new Blob([copy], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  writeLinkedSaveFile: (bytes: Uint8Array) => Promise<boolean>;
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

  const writeLinkedSaveFile = useCallback(async (bytes: Uint8Array): Promise<boolean> => {
    const handle = runId ? linkedHandles.get(runId) : undefined;
    if (!handle?.createWritable) return false;
    if (typeof handle.requestPermission === "function") {
      try {
        const perm = await handle.requestPermission({ mode: "readwrite" });
        if (perm !== "granted") return false;
      } catch {
        // Proceed to createWritable which will surface any permission error
      }
    }
    const writable = await handle.createWritable();
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    await writable.write(copy);
    await writable.close();
    return true;
  }, [runId]);

  const clearLinkedSaveFile = useCallback((): void => {
    if (!runId) return;
    linkedHandles.delete(runId);
    restorableHandles.delete(runId);
    setPermissionStatus(canUseNativePicker ? "missing" : "unsupported");
    void deletePersistedHandle(runId);
    setVersion((v) => v + 1);
  }, [canUseNativePicker, runId]);

  return {
    canUseNativePicker,
    canWriteLinkedFile,
    linkedFileName: linkedHandle?.name ?? null,
    linkedHandle,
    storedHandleFileName: restorableHandle?.name ?? null,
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
  };
}
