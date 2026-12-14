import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveLifecycleStore as store } from "../data/save/lifecycle";
import { buildYellowSave } from "../data/save/yellowFixture";
import { sha256Hex } from "./backup";
import { backupPreference, setBackupPreference } from "./pendingBackup";
import { loadCloudSave } from "./useCloudSave";

const bytes = buildYellowSave({pikachuLevel:18, potionCount:12, moneyHundreds:42});
const hash = await sha256Hex(bytes);
const other = "0".repeat(64);
const id = "test-run";
const load = (signal = new AbortController().signal) => loadCloudSave("alice", id, hash, signal);

function response(overrides: Record<string,string> = {}, data = bytes) {
  return new Response(data.slice(), {headers: {
    "X-Backup-Revision":"1", "X-Backup-Filename":"yellow.sav", "X-Backup-Format":"gen1-sav",
    "X-Backup-Encoding":"identity", "X-Backup-Original-Bytes":String(bytes.length),
    "X-Backup-Stored-Bytes":String(bytes.length), "X-Backup-Sha256":hash,
    "X-Backup-Uploaded-At":"123456789", "X-Backup-Current":"true", "X-Backup-Accepted-Hash":hash,
    ...overrides,
  }});
}
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => {
  store.clearAll();
  vi.unstubAllGlobals();
});

it("loads only an account-pinned matching save and shares the unlinked bytes", async () => {
  const fetch = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetch);
  expect(await load()).toBeNull();
  expect(backupPreference("alice", id)).toBe(1);
  expect(backupPreference("bob", id)).toBeNull();
  expect(backupPreference("alice", "another-run")).toBeNull();
  expect(store.getAcceptedSave(id)).toMatchObject({source:"cloud-backup",sha256:hash,hasPersistentLink:false});
  await load();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("/api/runs/test-run/backup", expect.objectContaining({
    cache:"no-store",headers:expect.any(Headers),
  }));
  const options = vi.mocked(globalThis.fetch).mock.calls[0][1];
  expect(new Headers(options?.headers).get("X-LockeLab-Account")).toBe("alice");
});

it("refuses a cloud file when either the server or this device has a different tracker hash", async () => {
  vi.stubGlobal("fetch", async () => response({"X-Backup-Current":"false","X-Backup-Accepted-Hash":other}));
  expect(await load()).toBe("different");
  vi.stubGlobal("fetch", async () => response());
  expect(await loadCloudSave("alice",id,other,new AbortController().signal)).toBe("different");
  expect(store.getAcceptedSave(id)).toBeNull();
  expect(backupPreference("alice", id)).toBeNull();
});

it("keeps the manual picker available for missing or corrupt saves", async () => {
  vi.stubGlobal("fetch", async () => Response.json({error:"not_found"}, {status:404}));
  expect(await load()).toBe("missing");
  vi.stubGlobal("fetch", async () => response({}, new Uint8Array(bytes.length)));
  expect(await load()).toBe("failed");
  expect(store.getAcceptedSave(id)).toBeNull();
  expect(backupPreference("alice", id)).toBeNull();
});

it("discards late responses after cancellation or a local import", async () => {
  const controller = new AbortController();
  vi.stubGlobal("fetch", async () => { controller.abort(); return response(); });
  await load(controller.signal);
  expect(store.getAcceptedSave(id)).toBeNull();
  expect(backupPreference("alice", id)).toBeNull();
  vi.stubGlobal("fetch", async () => {
    store.acceptSave({runId:id, fileName:"local.sav", bytes, sha256:other, source:"manual-import", hasPersistentLink:true});
    return response();
  });
  await load();
  expect(store.getAcceptedSave(id)?.fileName).toBe("local.sav");
});

it("honors device pauses when reopening a cloud file and never rolls back a newer revision", async () => {
  vi.stubGlobal("fetch", async () => response());
  setBackupPreference("alice", id, null);
  await load();
  expect(store.getAcceptedSave(id)?.source).toBe("cloud-backup");
  expect(backupPreference("alice", id)).toBeNull();
  store.clearAll();
  setBackupPreference("alice", id, 3);
  await load();
  expect(backupPreference("alice", id)).toBe(3);
  store.clearAll();
  vi.stubGlobal("fetch", async () => response({"X-Backup-Revision":"4"}));
  await load();
  expect(backupPreference("alice", id)).toBe(4);
});
