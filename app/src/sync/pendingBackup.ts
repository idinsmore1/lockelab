import { saveLifecycleStore } from "../data/save/lifecycle";
import type { RunState } from "../types/run";

export interface PendingBackup {
  revision: number;
  hash: string;
  name: string;
  bytes: Uint8Array;
}
export const backupsEnabled = import.meta.env.VITE_BACKUPS_ENABLED === "true";
const pref = (owner: string, id: string) => JSON.stringify(["lockelab-backup", owner, id]);
export const backupPreference = (owner: string, id: string) => {
  const value = localStorage.getItem(pref(owner, id));
  if (value === null || !/^\d+$/.test(value)) return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) ? revision : null;
};
export function setBackupPreference(owner: string, id: string, revision: number | null) {
  localStorage.setItem(pref(owner, id), revision === null ? "paused" : String(revision));
}

// A verified existing backup carries the run's consent to a new device.
// Keep explicit device pauses and never move a known revision backwards.
export function adoptBackupRevision(owner: string, id: string, revision: number) {
  try {
    const previous = backupPreference(owner, id);
    if (previous === null && localStorage.getItem(pref(owner, id)) !== null) return;
    if (previous === null || revision > previous) setBackupPreference(owner, id, revision);
  } catch {
    // Reading an existing save still works when preferences cannot be stored.
  }
}

// Keep binaries out of run JSON. Only read a single run at a time, even after a long outage.
function pending(owner: string, id: string, change?: (previous?: PendingBackup) => PendingBackup | undefined) {
  return new Promise<PendingBackup | undefined>((resolve, reject) => {
    const open = indexedDB.open("lockelab-backup-queue", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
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
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export async function cancelBackup(owner: string, id: string) {
  setBackupPreference(owner, id, null);
  await pending(owner, id, () => undefined);
}

export async function queueBackup(owner: string, run: RunState) {
  if (!backupsEnabled) return;
  const revision = backupPreference(owner, run.id);
  if (revision === null) return;
  const file = saveLifecycleStore.getAcceptedSave(run.id);
  if (!file || file.sha256 !== run.lastSave?.hash || file.source === "editor-open" || file.source === "cloud-backup") return;
  if (file.byteLength > 524410) throw new Error("Save exceeds the backup size limit.");
  await pending(owner, run.id, old => old?.hash === file.sha256 ? old :
    { name: file.fileName, hash: file.sha256, bytes: file.bytes, revision });
}

export async function flushBackup(owner: string, run: RunState, signal: AbortSignal) {
  if (!backupsEnabled || backupPreference(owner, run.id) === null) return;
  const item = await pending(owner, run.id);
  if (!item || signal.aborted) return;
  if (item.hash !== run.lastSave?.hash) throw new Error("Save changed on another device. Review the backup.");
  const { uploadBackup } = await import("./backup");
  const { inspectBackup, transfer } = await import("./backupSession");
  const inspected = await inspectBackup(owner, run.id, signal);
  if (signal.aborted || backupPreference(owner, run.id) === null) return;
  let revision = inspected.revision;
  if (inspected.info?.sha256 !== item.hash) {
    if (revision !== item.revision) throw new Error("The backup changed on another device.");
    const updated = await uploadBackup(run.id, item.bytes, item.name, revision + 1, transfer(owner, signal));
    revision = updated.backup.revision;
  }
  if (signal.aborted || backupPreference(owner, run.id) === null) return;
  setBackupPreference(owner, run.id, revision);
  await pending(owner, run.id, old => old?.hash === item.hash ? undefined : old);
}

// Delete only this owner's composite keys without loading any save bytes.
export async function clearAccountBackups(owner: string) {
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("lockelab-backup-queue", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("files", "readwrite");
      tx.objectStore("files").delete(IDBKeyRange.bound([owner], [owner, []], false, true));
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
  const prefix = JSON.stringify(["lockelab-backup", owner]).slice(0, -1) + ",";
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix) || key?.startsWith("lockelab:cloud:" + owner + ":")) localStorage.removeItem(key);
  }
}
