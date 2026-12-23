import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RunState } from "../types/run";
import { BackupTransferError, MAX_BACKUP_RAW_BYTES } from "./backup";

const upload = vi.hoisted(() => vi.fn());
const inspect = vi.hoisted(() => vi.fn());
vi.mock("./backup", async original => ({ ...await original<typeof import("./backup")>(), uploadBackup: upload }));
vi.mock("./backupSession", () => ({ inspectBackup: inspect, transfer: () => ({}) }));

const owner = "alice";
const hash = "a".repeat(64);
const run = { id: "run-1", lastSave: { hash } } as RunState;
const other = { id: "run-2", lastSave: { hash } } as RunState;
const signal = new AbortController().signal;
const full = (code: "account_quota_exceeded" | "global_quota_exceeded") =>
  new BackupTransferError(code, "Backup storage is full.", { status: 507 });

let files: Map<string, unknown>;
let api: typeof import("./pendingBackup");

// Just enough IndexedDB for one get, put or delete per transaction.
function fakeIndexedDb() {
  return {
    open() {
      const open: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        open.result = {
          close() {},
          transaction() {
            const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
              objectStore: () => ({
                get(key: unknown) {
                  const request: { result?: unknown; onsuccess?: () => void } = {};
                  queueMicrotask(() => { request.result = files.get(JSON.stringify(key)); request.onsuccess?.(); });
                  return request;
                },
                put(value: unknown, key: unknown) { files.set(JSON.stringify(key), value); },
                delete(key: unknown) { files.delete(JSON.stringify(key)); },
              }),
            };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
        };
        open.onsuccess?.();
      });
      return open;
    },
  };
}

beforeEach(async () => {
  files = new Map();
  for (const { id } of [run, other]) {
    files.set(JSON.stringify([owner, id]), { revision: 3, hash, name: "red.sav", bytes: new Uint8Array(8) });
  }
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("indexedDB", fakeIndexedDb());
  vi.stubEnv("VITE_BACKUPS_ENABLED", "true");
  vi.resetModules();
  api = await import("./pendingBackup");
  api.setBackupPreference(owner, run.id, 3);
  api.setBackupPreference(owner, other.id, 3);
  inspect.mockReset().mockResolvedValue({ info: null, revision: 3, used: 0 });
  upload.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["account_quota_exceeded", "global_quota_exceeded"] as const)(
  "stops re-sending a file the server refused for %s until space may be free",
  async code => {
    vi.useFakeTimers({ toFake: ["Date"] });
    upload.mockRejectedValue(full(code));
    await expect(api.flushBackup(owner, run, signal)).rejects.toMatchObject({ code });
    // Later syncs keep the file queued without another request.
    await expect(api.flushBackup(owner, run, signal)).rejects.toThrow("Backup storage is full.");
    await expect(api.flushBackup(owner, run, signal)).rejects.toThrow("Backup storage is full.");
    expect(upload).toHaveBeenCalledOnce();
    expect(inspect).toHaveBeenCalledOnce();
    expect(files.has(JSON.stringify([owner, run.id]))).toBe(true);

    // Another run's file has not been refused yet.
    await expect(api.flushBackup(owner, other, signal)).rejects.toMatchObject({ code });
    expect(upload).toHaveBeenCalledTimes(2);

    // Space may have been freed on another device.
    vi.setSystemTime(Date.now() + 900000);
    upload.mockResolvedValue({ backup: { revision: 4 } });
    await api.flushBackup(owner, run, signal);
    expect(upload).toHaveBeenCalledTimes(3);
    expect(api.backupPreference(owner, run.id)).toBe(4);
    expect(files.has(JSON.stringify([owner, run.id]))).toBe(false);
  },
);

it("tries a refused file again as soon as a backup is paused or removed on this device", async () => {
  upload.mockRejectedValue(full("account_quota_exceeded"));
  await expect(api.flushBackup(owner, run, signal)).rejects.toMatchObject({ code: "account_quota_exceeded" });
  await api.cancelBackup(owner, other.id);
  upload.mockResolvedValue({ backup: { revision: 4 } });
  await api.flushBackup(owner, run, signal);
  expect(upload).toHaveBeenCalledTimes(2);
  expect(api.backupPreference(owner, run.id)).toBe(4);
});

it("keeps retrying a file that failed for a passing reason", async () => {
  upload.mockRejectedValue(new BackupTransferError("network_error", "Offline.", { retryable: true }));
  await expect(api.flushBackup(owner, run, signal)).rejects.toMatchObject({ code: "network_error" });
  await expect(api.flushBackup(owner, run, signal)).rejects.toMatchObject({ code: "network_error" });
  expect(upload).toHaveBeenCalledTimes(2);
});

it("queues saves up to MAX_BACKUP_RAW_BYTES including .dsv footers and rejects larger files", async () => {
  const { saveLifecycleStore } = await import("../data/save/lifecycle");
  const saveBytes = new Uint8Array(MAX_BACKUP_RAW_BYTES);
  const dsvHash = "b".repeat(64);
  const dsvRun = { id: "run-dsv", lastSave: { hash: dsvHash, generation: 4, gameHint: "platinum" } } as RunState;
  api.setBackupPreference(owner, dsvRun.id, 0);
  saveLifecycleStore.acceptSave({
    runId: dsvRun.id,
    fileName: "platinum.dsv",
    bytes: saveBytes,
    sha256: dsvHash,
    source: "manual-import",
    hasPersistentLink: false,
    parsed: { generation: 4, trainerName: "Lucas", trainerId: 12345, badgeCount: 0 },
  });
  await expect(api.queueBackup(owner, dsvRun)).resolves.toBeUndefined();
  expect(files.get(JSON.stringify([owner, dsvRun.id]))).toMatchObject({
    hash: dsvHash,
    name: "platinum.dsv",
    revision: 0,
  });

  const oversizeHash = "c".repeat(64);
  const oversizeRun = { id: "run-oversize", lastSave: { hash: oversizeHash, generation: 4, gameHint: "platinum" } } as RunState;
  api.setBackupPreference(owner, oversizeRun.id, 0);
  saveLifecycleStore.acceptSave({
    runId: oversizeRun.id,
    fileName: "huge.dsv",
    bytes: new Uint8Array(MAX_BACKUP_RAW_BYTES + 1),
    sha256: oversizeHash,
    source: "manual-import",
    hasPersistentLink: false,
    parsed: { generation: 4, trainerName: "Lucas", trainerId: 12345, badgeCount: 0 },
  });
  await expect(api.queueBackup(owner, oversizeRun)).rejects.toThrow("Save exceeds the backup size limit.");
  expect(files.has(JSON.stringify([owner, oversizeRun.id]))).toBe(false);

  saveLifecycleStore.deleteRun(dsvRun.id);
  saveLifecycleStore.deleteRun(oversizeRun.id);
});
