import { saveLifecycleStore } from "../data/save/lifecycle";
import { listStorageKeys, readWithLegacyMigration, removeStorageKeys, saveRaw } from "../state/storage";
import type { RunState } from "../types/run";
import { MAX_BACKUP_RAW_BYTES } from "./backup";

export interface PendingBackup {
  revision: number;
  hash: string;
  name: string;
  bytes: Uint8Array;
  generation?: number;
  gameHint?: string;
}
export const backupsEnabled = import.meta.env.VITE_BACKUPS_ENABLED === "true";
const pref = (owner: string, id: string) => JSON.stringify(["lockelab-backup", owner, id]);
export const backupPreference = (owner: string, id: string) => {
  const value = readWithLegacyMigration(pref(owner, id));
  if (value === null || !/^\d+$/.test(value)) return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) ? revision : null;
};
export function setBackupPreference(owner: string, id: string, revision: number | null) {
  saveRaw(pref(owner, id), revision === null ? "paused" : String(revision));
}

// A verified existing backup carries the run's consent to a new device.
// Keep explicit device pauses and never move a known revision backwards.
export function adoptBackupRevision(owner: string, id: string, revision: number) {
  try {
    const previous = backupPreference(owner, id);
    if (previous === null && readWithLegacyMigration(pref(owner, id)) !== null) return;
    if (previous === null || revision > previous) setBackupPreference(owner, id, revision);
  } catch {
    // Reading an existing save still works when preferences cannot be stored.
  }
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;
let cachedOpenDb: IDBDatabase | null = null;
let cachedIdbFactory: IDBFactory | undefined = undefined;

function resetBackupDb(): void {
  if (cachedOpenDb) {
    try { cachedOpenDb.close(); } catch { /* ignore */ }
    cachedOpenDb = null;
  }
  cachedDbPromise = null;
}

function getBackupDb(): Promise<IDBDatabase> {
  const currentFactory = typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
  if (!currentFactory || typeof currentFactory.open !== "function") {
    return Promise.reject(new Error("IndexedDB is unavailable."));
  }
  if (cachedIdbFactory !== currentFactory) {
    resetBackupDb();
    cachedIdbFactory = currentFactory;
  }
  if (!cachedDbPromise) {
    cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const open = currentFactory.open("lockelab-backup-queue", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("files");
      open.onerror = () => {
        cachedDbPromise = null;
        reject(open.error);
      };
      open.onsuccess = () => {
        const db = open.result;
        cachedOpenDb = db;
        db.onversionchange = () => {
          db.close();
          if (cachedOpenDb === db) cachedOpenDb = null;
          cachedDbPromise = null;
        };
        db.onclose = () => {
          if (cachedOpenDb === db) cachedOpenDb = null;
          cachedDbPromise = null;
        };
        resolve(db);
      };
    });
  }
  return cachedDbPromise;
}

// Keep binaries out of run JSON. Only read a single run at a time, even after a long outage.
async function pending(owner: string, id: string, change?: (previous?: PendingBackup) => PendingBackup | undefined) {
  const db = await getBackupDb();
  return new Promise<PendingBackup | undefined>((resolve, reject) => {
    const tx = db.transaction("files", change ? "readwrite" : "readonly");
    const store = tx.objectStore("files");
    const key = [owner, id];
    const get = store.get(key);
    let result: PendingBackup | undefined;
    get.onsuccess = () => {
      result = get.result;
      if (!change) return;
      const next = change(result);
      if (next === result) return;
      if (next) store.put(next, key);
      else store.delete(key);
      result = next;
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}

// Full storage stays full until the player frees space. Re-sending the same file
// on every sync would only spend bandwidth and the account's request allowance.
// Pausing or removing any backup on this device may free space, so that tries again;
// the wait also ends on its own in case space was freed on another device.
const refused = new Map<string, number>();
const refusedKey = (owner: string, id: string, hash: string) => JSON.stringify([owner, id, hash]);

export async function cancelBackup(owner: string, id: string) {
  refused.clear();
  setBackupPreference(owner, id, null);
  await pending(owner, id, () => undefined);
}

export async function queueBackup(owner: string, run: RunState) {
  if (!backupsEnabled) return;
  const revision = backupPreference(owner, run.id);
  if (revision === null) return;
  const file = saveLifecycleStore.getAcceptedSave(run.id);
  if (!file || file.sha256 !== run.lastSave?.hash || file.source === "editor-open" || file.source === "cloud-backup") return;
  if (file.byteLength > MAX_BACKUP_RAW_BYTES) throw new Error("Save exceeds the backup size limit.");
  refused.delete(refusedKey(owner, run.id, file.sha256));
  const generation = file.generation ?? run.lastSave?.generation;
  const gameHint = run.lastSave?.gameHint;
  await pending(owner, run.id, old => old?.hash === file.sha256 ? old : {
    name: file.fileName,
    hash: file.sha256,
    bytes: file.bytes,
    revision,
    ...(generation !== undefined ? { generation } : {}),
    ...(gameHint !== undefined ? { gameHint } : {}),
  });
}

export async function flushBackup(owner: string, run: RunState, signal: AbortSignal) {
  if (!backupsEnabled || backupPreference(owner, run.id) === null) return;
  const item = await pending(owner, run.id);
  if (!item || signal.aborted) return;
  if (item.hash !== run.lastSave?.hash) throw new Error("Save changed on another device. Review the backup.");
  const key = refusedKey(owner, run.id, item.hash);
  if (Date.now() < (refused.get(key) ?? 0)) throw new Error("Backup storage is full.");
  const { uploadBackup } = await import("./backup");
  const { inspectBackup, transfer } = await import("./backupSession");
  const inspected = await inspectBackup(owner, run.id, signal);
  if (signal.aborted || backupPreference(owner, run.id) === null) return;
  let revision = inspected.revision;
  if (inspected.info?.sha256 !== item.hash) {
    if (revision !== item.revision) throw new Error("The backup changed on another device.");
    const verified =
      item.generation !== undefined &&
      Number.isInteger(item.generation) &&
      item.generation >= 1 &&
      item.generation <= 7 &&
      typeof item.gameHint === "string" &&
      item.gameHint.length > 0
        ? {
            generation: item.generation as 1 | 2 | 3 | 4 | 5 | 6 | 7,
            gameHint: item.gameHint,
            sha256: item.hash,
          }
        : undefined;
    const updated = await uploadBackup(run.id, item.bytes, item.name, revision + 1, {
      ...transfer(owner, signal),
      ...(verified ? { verified } : {}),
    })
      .catch((error: unknown) => {
        const code = (error as {code?: string} | null)?.code;
        if (code === "account_quota_exceeded" || code === "global_quota_exceeded") refused.set(key, Date.now() + 900000);
        throw error;
      });
    revision = updated.backup.revision;
  }
  if (signal.aborted || backupPreference(owner, run.id) === null) return;
  setBackupPreference(owner, run.id, revision);
  await pending(owner, run.id, old => old?.hash === item.hash ? undefined : old);
}

// Check or delete only this owner's composite keys without loading any save bytes.
async function accountBackupKeys(owner: string, action: "count" | "delete"): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  const db = await getBackupDb();
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction("files", action === "delete" ? "readwrite" : "readonly");
    const store = tx.objectStore("files");
    const range = IDBKeyRange.bound([owner], [owner, []], false, true);
    const count = action === "count" ? store.count(range) : null;
    if (action === "delete") store.delete(range);
    tx.oncomplete = () => resolve(count?.result ?? 0);
    tx.onabort = () => reject(tx.error);
  });
}

export async function hasPendingBackups(owner: string) {
  return (await accountBackupKeys(owner, "count")) > 0;
}

export async function clearAccountBackups(owner: string) {
  await accountBackupKeys(owner, "delete");
  const prefix = JSON.stringify(["lockelab-backup", owner]).slice(0, -1) + ",";
  removeStorageKeys(
    ...listStorageKeys(prefix),
    ...listStorageKeys("lockelab:cloud:" + owner + ":"),
  );
}
