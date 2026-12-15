// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RUNS_STORAGE_KEY, RunProvider, useRunStore } from "../state/runStore";
import type { RunState } from "../types/run";
import { AccountDataControls } from "./AccountActions";
import { CloudContext, useCloud } from "./context";
import { getDefaultSyncDb, resetDefaultSyncDb } from "./db";
import * as engine from "./engine";
import * as pendingBackup from "./pendingBackup";
import { SYNC_NOTICE_EVENT, SYNC_RUNS_CHANNEL } from "./useCloudRuns";

vi.mock("./context", async importActual => ({
  ...await importActual<typeof import("./context")>(), cloudEnabled: true,
}));

const original: RunState = {
  id: "run-1", name: "Original", gameId: "platinum", createdAt: "2026-01-01T00:00:00.000Z",
  rules: [], encounters: {}, beatenTrainers: {},
};
const copyName = "Tab B (conflicting edits from another tab)";
const roots: Root[] = [];
const channels: HeldChannel[] = [];
const notices = vi.fn();

// Hold broadcasts until both tabs have finished editing.
class HeldChannel {
  constructor(readonly name: string) { channels.push(this); }
  onmessage?: (event: { data: unknown }) => void;
  postMessage = vi.fn();
  close() {}
}

async function mountTab(accountId = "acct-a") {
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  let store!: ReturnType<typeof useRunStore>;
  let cloud!: NonNullable<ReturnType<typeof useCloud>>;
  function Probe() {
    store = useRunStore();
    cloud = useCloud()!;
    return null;
  }
  await act(async () => root.render(<RunProvider><Probe /></RunProvider>));
  expect(cloud.accountId).toBe(accountId);
  expect(cloud.busy).toBe(false);
  return { get store() { return store; }, get cloud() { return cloud; } };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal("BroadcastChannel", HeldChannel);
  vi.stubGlobal("fetch", async () => Response.json({ accountId: "acct-a", providers: [] }));
  vi.spyOn(engine, "syncRuns").mockImplementation(async id => ({
    runs: await engine.loadEnrolled(id), conflicts: [], deleted: [],
  }));
  window.addEventListener(SYNC_NOTICE_EVENT, notices);
});

afterEach(async () => {
  await act(async () => { for (const root of roots) root.unmount(); });
  roots.length = channels.length = 0;
  window.removeEventListener(SYNC_NOTICE_EVENT, notices);
  notices.mockClear();
  resetDefaultSyncDb();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("lets players cancel discarding persisted edits, then clears only the signed-out account", async () => {
  const guest = { ...original, schemaVersion: 2, id: "local", name: "Local only" };
  const raw = JSON.stringify({ version: 1, activeRunId: guest.id, runs: [guest] });
  localStorage.setItem(RUNS_STORAGE_KEY, raw);
  await engine.enroll("acct-a", original);
  await engine.enroll("acct-b", original);
  const db = getDefaultSyncDb();
  const record = (await db.get("acct-a", original.id))!;
  await db.put({ ...record, state: "unenrolled", runId: guest.id, localSnapshot: guest, dirty: false });
  const prefixes = ["lockelab:tabs:v1:", "catchem:tabs:v1:", "lockelab:calc-drafts:v1:"];
  for (const prefix of prefixes) {
    localStorage.setItem(prefix + original.id, "private");
    localStorage.setItem(prefix + guest.id, "guest");
  }
  for (const owner of ["acct-a", "acct-b"]) {
    localStorage.setItem("lockelab:cloud:" + owner + ":asked", "1");
    pendingBackup.setBackupPreference(owner, original.id, 3);
  }
  const tab = await mountTab();
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  const logout = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", logout);
  await act(async () => tab.cloud.logout());
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/unsynced.*this device/i));
  expect(logout).not.toHaveBeenCalled();
  expect(tab.cloud.accountId).toBe("acct-a");
  expect(await db.get("acct-a", original.id)).toEqual(record);
  expect(pendingBackup.backupPreference("acct-a", original.id)).toBe(3);
  await act(async () => tab.cloud.logout());
  expect(logout).toHaveBeenCalledTimes(1);
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.store.runs).toEqual([guest]);
  expect(await db.getAllForAccount("acct-a")).toEqual([]);
  expect(await engine.loadEnrolled("acct-b")).toEqual([original]);
  expect(localStorage.getItem("lockelab:cloud:acct-a:asked")).toBeNull();
  expect(localStorage.getItem("lockelab:cloud:acct-b:asked")).toBe("1");
  expect(pendingBackup.backupPreference("acct-a", original.id)).toBeNull();
  expect(pendingBackup.backupPreference("acct-b", original.id)).toBe(3);
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
  for (const prefix of prefixes) {
    expect(localStorage.getItem(prefix + original.id)).toBeNull();
    expect(localStorage.getItem(prefix + guest.id)).toBe("guest");
  }
});

it("does not silently discard another tab’s edits made during the logout request", async () => {
  await engine.enroll("acct-a", original);
  const db = getDefaultSyncDb();
  const record = (await db.get("acct-a", original.id))!;
  await db.put({ ...record, state: "synced", dirty: false, serverRevision: 1, baseSnapshot: original });
  const tab = await mountTab();
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const changed = { ...original, name: "Edited during logout" };
  vi.stubGlobal("fetch", async () => {
    expect(confirm).not.toHaveBeenCalled();
    await engine.saveEdits("acct-a", [changed]);
    return Response.json({ ok: true });
  });
  await act(async () => tab.cloud.logout());
  expect(tab.cloud.accountId).toBeNull();
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(await engine.loadEnrolled("acct-a")).toEqual([changed]);
});

it("checks for pending backups even with clean tracker data and no open runs", async () => {
  const tab = await mountTab();
  const pending = vi.spyOn(pendingBackup, "hasPendingBackups").mockResolvedValueOnce(true);
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const logout = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", logout);
  await act(async () => tab.cloud.logout());
  expect(pending).toHaveBeenCalledWith("acct-a");
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/pending backups.*this device/i));
  expect(logout).not.toHaveBeenCalled();
  expect(tab.cloud.accountId).toBe("acct-a");
  await act(async () => tab.cloud.logout());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(logout).toHaveBeenCalledTimes(1);
  expect(tab.cloud.accountId).toBeNull();
});

it("still lets the player sign out when this device's storage cannot be checked", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  vi.spyOn(pendingBackup, "hasPendingBackups").mockRejectedValueOnce(new Error("IndexedDB unavailable"));
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
  const logout = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", logout);
  await act(async () => tab.cloud.logout());
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/could not check this device/i));
  expect(logout).not.toHaveBeenCalled();
  expect(tab.cloud.accountId).toBe("acct-a");
  vi.spyOn(pendingBackup, "hasPendingBackups").mockRejectedValueOnce(new Error("IndexedDB unavailable"));
  await act(async () => tab.cloud.logout());
  expect(logout).toHaveBeenCalledTimes(1);
  expect(tab.cloud.accountId).toBeNull();
});

it("keeps local data if logout fails or the session expires during sign-out", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  vi.stubGlobal("confirm", vi.fn(() => true));
  const key = "lockelab:tabs:v1:" + original.id;
  localStorage.setItem(key, "private");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({}, { status: 401 })));
  for (let failed = 0; failed < 2; failed += 1) { // Offline, then a server error.
    await act(async () => tab.cloud.logout());
    expect(tab.cloud.accountId).toBe("acct-a");
    expect(tab.cloud.status).toContain("Sign-out failed");
    expect(await engine.loadEnrolled("acct-a")).toEqual([original]);
    expect(localStorage.getItem(key)).toBe("private");
  }
  await act(async () => tab.cloud.logout());
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.cloud.status).toContain("Sign in again");
  expect(await engine.loadEnrolled("acct-a")).toEqual([original]);
  expect(localStorage.getItem(key)).toBe("private");
});

it("pins sign-out elsewhere to this account and preserves cached runs when the session is revoked", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  const container = document.createElement("div");
  const root = createRoot(container);
  roots.push(root);
  const verify = vi.fn();
  const request = vi.fn().mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", request);
  const render = (freshUntil: number) => act(async () => root.render(
    <CloudContext.Provider value={{ ...tab.cloud, providers: ["github"], freshUntil }}>
      <AccountDataControls verify={verify} />
    </CloudContext.Provider>,
  ));
  const click = () => act(async () => {
    const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Sign out other devices");
    button!.click();
  });
  await render(0);
  await click();
  expect(verify).toHaveBeenCalledWith("logout-others");
  expect(request).not.toHaveBeenCalled();
  await render(Date.now() + 60000);
  await click();
  expect(request.mock.calls[0][0]).toBe("/api/auth/logout-others");
  expect(request.mock.calls[0][1].headers.get("X-LockeLab-Account")).toBe("acct-a");
  expect(container.textContent).toContain("Signed out other devices");
  expect(tab.cloud.accountId).toBe("acct-a");
  await click();
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.cloud.status).toBe("Sign in again to resume cloud sync.");
  expect(await engine.loadEnrolled("acct-a")).toEqual([original]);
});
it.each(["Original", "New enrollment"])("declines a stale delete after another tab re-enrolls the ID as %s", async name => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  await engine.unenroll("acct-a", original.id);
  const replacement = { ...original, name };
  await engine.enroll("acct-a", replacement);
  vi.stubGlobal("confirm", () => true);
  await act(async () => tab.store.deleteRun(original.id));
  expect(await engine.loadEnrolled("acct-a")).toEqual([replacement]);
});

it("saves queued typing to the original account when the session expires before the write starts", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  act(() => tab.store.renameRun(original.id, "Last edit"));
  await act(async () => { window.dispatchEvent(new Event("lockelab-session-expired")); });
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.store.runs).toEqual([]);
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBeNull();
  expect(await engine.loadEnrolled("acct-b")).toEqual([]);
  expect(await engine.loadEnrolled("acct-a")).toEqual([{ ...original, name: "Last edit" }]);
});

async function mountCopyConflict() {
  await engine.enroll("acct-a", original);
  const db = getDefaultSyncDb();
  const record = (await db.get("acct-a", original.id))!;
  const conflict: engine.Conflict = {
    id: "copy", runId: original.id, localState: record.state, enrollmentId: record.enrollmentId,
    local: original, remote: null, base: null, reason: "deleted-remotely", deletedAt: null,
    fields: [], remoteRevision: null, localEditSeq: record.localEditSeq, remoteAcceptedHash: null,
  };
  await db.put({ ...record, conflictRemoteRevision: "missing" });
  vi.mocked(engine.syncRuns).mockResolvedValueOnce({ runs: [], conflicts: [conflict], deleted: [] });
  return mountTab();
}

it("keeps the requested local copy if expiry follows conflict resolution immediately", async () => {
  const tab = await mountCopyConflict();
  const resolve = engine.resolveConflict;
  vi.spyOn(engine, "resolveConflict").mockImplementationOnce(async (...args) => {
    const result = await resolve(...args);
    window.dispatchEvent(new Event("lockelab-session-expired"));
    return result;
  });
  await act(async () => tab.cloud.resolve(original.id, "copy"));
  expect(tab.cloud.accountId).toBeNull();
  expect(await engine.loadEnrolled("acct-a")).toEqual([]);
  const saved = JSON.parse(localStorage.getItem(RUNS_STORAGE_KEY) ?? "{}");
  expect(saved.runs).toEqual([expect.objectContaining({ name: "Original (Copy)" })]);
  expect(tab.store.runs.map(r => r.name)).toEqual(["Original (Copy)"]);
});

it("keeps the conflict intact if storage refuses the separate copy", async () => {
  const tab = await mountCopyConflict();
  vi.stubGlobal("localStorage", {
    getItem: () => null, setItem: () => { throw new Error("full"); }, clear: () => {},
  });
  await act(async () => tab.cloud.resolve(original.id, "copy"));
  expect(await engine.loadEnrolled("acct-a")).toEqual([original]);
  expect(tab.cloud.conflicts).toHaveLength(1);
});

it("exports this account's offline progress alongside the cloud version", async () => {
  const db = getDefaultSyncDb();
  await engine.enroll("acct-a", original);
  const record = (await db.get("acct-a", original.id))!;
  await db.put({ ...record, state: "synced", baseSnapshot: original, serverRevision: 1, dirty: false });
  await engine.enroll("acct-a", { ...original, id: "offline", name: "New offline run" });
  await engine.enroll("acct-b", { ...original, id: "private", name: "Other account" });
  const tab = await mountTab();
  await act(async () => tab.store.renameRun(original.id, "Offline progress"));
  const { AccountDataControls } = await import("./AccountActions");
  const { CloudContext } = await import("./context");
  const controls = document.createElement("div");
  const view = createRoot(controls);
  roots.push(view);
  await act(async () => view.render(<CloudContext.Provider value={tab.cloud}>
    <AccountDataControls verify={() => {}} />
  </CloudContext.Provider>));
  const request = vi.fn().mockResolvedValueOnce(Response.json({ runs: [
    { id: original.id, revision: 1, deletedAt: null },
  ] }));
  vi.stubGlobal("fetch", request);
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await act(async () => {
    controls.querySelector("button")!.click();
    await vi.dynamicImportSettled();
  });
  expect(controls.textContent).toContain("Export ready");
  expect(download).toHaveBeenCalledTimes(1);
  const exported = JSON.parse(await (download.mock.calls[0][0] as Blob).text());
  expect(exported.runs.map((r: RunState) => r.name).sort()).toEqual(["New offline run", "Offline progress", "Original"]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("pauses account deletion before it clears unuploaded runs", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  const request = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("alert", () => {});
  let result: unknown;
  await act(async () => { result = await tab.cloud.deleteAccount!().catch(() => {}); });
  expect(result).toEqual({ pending: ["Original"] });
  expect(await engine.loadEnrolled("acct-a")).toEqual([original]);
  expect(request).not.toHaveBeenCalled();
  expect(tab.cloud.accountId).toBe("acct-a");
});

it.each([
  ["an upload whose reply was lost", { supersededUpload: { revision: 1, run: original } }],
  ["an open review", { conflictRemoteRevision: 2 }],
])("counts a run with %s as not yet in the cloud", async (_, extra) => {
  await engine.enroll("acct-a", original);
  const db = getDefaultSyncDb();
  const record = (await db.get("acct-a", original.id))!;
  const clean = { ...record, state: "synced" as const, baseSnapshot: original, serverRevision: 1, dirty: false };
  await db.put(clean);
  expect(await engine.unsyncedRuns("acct-a")).toEqual([]);
  await db.put({ ...clean, ...extra });
  expect(await engine.unsyncedRuns("acct-a")).toEqual([original]);
});

it("preserves edits written by another tab during account deletion", async () => {
  await engine.enroll("acct-a", original);
  const db = getDefaultSyncDb();
  const record = (await db.get("acct-a", original.id))!;
  await db.put({ ...record, state: "synced", baseSnapshot: original, serverRevision: 1, dirty: false });
  const clean = { ...original, id: "other", name: "Already uploaded" };
  await db.put({ ...record, runId: clean.id, state: "synced", baseSnapshot: clean, localSnapshot: clean,
    serverRevision: 1, dirty: false });
  const tab = await mountTab();
  const local = { ...original, name: "Late edit" };
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => {
    await engine.saveEdits("acct-a", [local]);
    return Response.json({ ok: true });
  });
  vi.stubGlobal("alert", () => {});
  await act(async () => { await tab.cloud.deleteAccount!(); });
  expect(await engine.loadEnrolled("acct-a")).toEqual([local]);
  expect(tab.cloud.accountId).toBeNull();
  expect(download).toHaveBeenCalledTimes(1);
  expect(JSON.parse(await (download.mock.calls[0][0] as Blob).text()).runs).toEqual([local]);
});

it("keeps the clash in its account when the session expires during save", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  await engine.saveEdits("acct-a", [{ ...original, name: "Tab A" }]);
  const save = engine.saveEdits;
  vi.spyOn(engine, "saveEdits").mockImplementationOnce(async (...args) => {
    const saved = await save(...args);
    expect(saved.displaced).toHaveLength(1);
    window.dispatchEvent(new Event("lockelab-session-expired"));
    return saved;
  });
  const writes = vi.spyOn(Storage.prototype, "setItem");
  await act(async () => tab.store.renameRun(original.id, "Tab B"));
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.store.runs).toEqual([]);
  expect(notices).not.toHaveBeenCalled();
  expect(writes.mock.calls.filter(([key]) => key.startsWith(RUNS_STORAGE_KEY))).toEqual([]);
  expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Tab A", copyName]);
  expect(await engine.loadEnrolled("acct-b")).toEqual([]);
  vi.stubGlobal("fetch", async () => Response.json({ accountId: "acct-b", providers: [] }));
  const other = await mountTab("acct-b");
  expect(other.store.runs).toEqual([]);
  expect(other.cloud.prompt).toBeNull();
  expect(writes.mock.calls.filter(([key]) => key.startsWith(RUNS_STORAGE_KEY))).toEqual([]);
});

it("does not put the saved edit back on screen when the session expires while its backup is queued", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  const lastSave: NonNullable<RunState["lastSave"]> = {
    hash: "a".repeat(64), fileName: "platinum.sav", byteLength: 524288, acceptedAt: "2026-01-02T00:00:00.000Z",
    generation: 4, gameHint: "platinum", gameHintLabel: "Gen 4 · Platinum", trainerName: "LUCAS", trainerId: 1,
    badgeCount: 0, pcBoxesComplete: true,
  };
  const backup = vi.spyOn(pendingBackup, "queueBackup").mockImplementationOnce(async () => {
    window.dispatchEvent(new Event("lockelab-session-expired"));
  });
  await act(async () => tab.store.syncRunFromSave({ ...original, name: "Synced", lastSave }, "Synced"));
  expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Synced"]);
  expect(backup).toHaveBeenCalledTimes(1);
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.store.runs).toEqual([]);
  expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Synced"]);
});

it("does not show or own the clash copy when the session expires while a run is being enabled", async () => {
  const run = { ...original, name: "Tab B" };
  localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: run.id, runs: [run] }));
  const tab = await mountTab();
  await engine.enroll("acct-a", original);
  const save = engine.saveEdits;
  vi.spyOn(engine, "saveEdits").mockImplementationOnce(async (...args) => {
    const saved = await save(...args);
    expect(saved.displaced).toHaveLength(1);
    window.dispatchEvent(new Event("lockelab-session-expired"));
    return saved;
  });
  await act(async () => tab.cloud.enable([run.id]));
  expect(tab.cloud.accountId).toBeNull();
  expect(tab.store.runs.map(r => r.name)).toEqual(["Tab B"]);
  expect(tab.cloud.enrolled).toEqual([]);
  expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Original", copyName]);
});

it("preserves a synced copy and untouched raw guest entries across two tabs before events arrive", async () => {
  await engine.enroll("acct-a", original);
  const a = await mountTab();
  const b = await mountTab();
  await act(async () => a.store.renameRun(original.id, "Tab A"));
  const guest = { ...original, id: "guest" };
  const raw = JSON.stringify({ version: 1, activeRunId: guest.id, runs: [guest, { id: "future", schemaVersion: 999 }] });
  localStorage.setItem(RUNS_STORAGE_KEY, raw);
  await act(async () => b.store.renameRun(original.id, "Tab B"));
  await act(async () => a.store.renameRun(original.id, "Tab A again"));
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
  const copy = b.store.runs.find(r => r.name === copyName)!;
  expect(b.cloud.enrolled).toContain(copy.id);
  expect(b.store.activeRun?.name).toBe("Tab A");
  expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Tab A again", copyName]);
  expect(notices.mock.calls[0][0].detail).toEqual({ durationMs: 12000, message: expect.stringContaining(copyName) });
  const [first, second] = channels.filter(c => c.name === SYNC_RUNS_CHANNEL);
  expect(second.postMessage).toHaveBeenCalledWith({ accountId: "acct-a" });
  await act(async () => first.onmessage!({ data: second.postMessage.mock.calls[0][0] }));
  expect(a.cloud.enrolled).toContain(copy.id);
  expect(a.store.runs).toContainEqual(copy);
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
});

it("enrolls the displaced guest version when enabling an ID already enrolled elsewhere", async () => {
  const run = { ...original, name: "Tab B" };
  localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: run.id, runs: [run] }));
  const tab = await mountTab();
  await engine.enroll("acct-a", original);
  await act(async () => tab.cloud.enable([run.id]));
  const stored = await engine.loadEnrolled("acct-a");
  expect(stored.map(r => r.name)).toEqual(["Original", copyName]);
  expect(tab.store.runs).toEqual(stored);
  expect(tab.cloud.enrolled).toEqual(stored.map(r => r.id));
  expect(tab.store.activeRun?.id).toBe(run.id);
  expect(JSON.parse(localStorage.getItem(RUNS_STORAGE_KEY)!).runs).toEqual([]);
});

it("reloads a stale dialog from the account store without announcing a resolution, even offline", async () => {
  await engine.enroll("acct-a", original);
  const record = (await getDefaultSyncDb().get("acct-a", original.id))!;
  const conflict: engine.Conflict = {
    id: "dialog", runId: original.id, localState: record.state, local: original, remote: null,
    base: null, reason: "deleted-remotely", deletedAt: 123, fields: [],
    remoteRevision: 2, localEditSeq: record.localEditSeq, remoteAcceptedHash: null,
  };
  await getDefaultSyncDb().put({ ...record, conflictRemoteRevision: 2 });
  vi.mocked(engine.syncRuns).mockResolvedValueOnce({ runs: [original], conflicts: [conflict], deleted: [] });
  const tab = await mountTab();
  expect(tab.cloud.conflicts).toHaveLength(1);
  const edited = { ...original, name: "Edited elsewhere" };
  await engine.saveEdits("acct-a", [edited]);
  vi.mocked(engine.syncRuns).mockRejectedValueOnce(new TypeError("Offline"));
  await act(async () => tab.cloud.resolve(original.id, "remote"));
  expect(tab.cloud.conflicts).toEqual([]);
  expect(tab.store.runs).toEqual([edited]);
  const sync = channels.find(c => c.name === SYNC_RUNS_CHANNEL)!;
  expect(sync.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ resolvedRunIds: expect.anything() }));
});

it("waits out the full minute after the server says too many requests, whatever the player does", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const sync = vi.mocked(engine.syncRuns);
    sync.mockClear();
    sync.mockRejectedValueOnce(Object.assign(new Error("Too many requests"), { status: 429 }));
    await act(async () => { tab.cloud.refresh(); await vi.advanceTimersByTimeAsync(0); });
    expect(tab.cloud.status).toBe("Sync paused. Retrying in a minute. Your changes remain on this device.");
    expect(sync).toHaveBeenCalledTimes(1);

    // An edit is kept on this device, and neither it nor returning to the tab sends a request early.
    await act(async () => { tab.store.renameRun(original.id, "Edited"); await vi.advanceTimersByTimeAsync(40000); });
    expect((await engine.loadEnrolled("acct-a")).map(r => r.name)).toEqual(["Edited"]);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(19000); });
    expect(sync).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(tab.cloud.status).toBe("Synced");
  } finally {
    vi.useRealTimers();
  }
});

it("tells the player to try again when a button press is refused for too many requests", async () => {
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  const sync = vi.mocked(engine.syncRuns);
  sync.mockClear();
  vi.spyOn(engine, "restoreSynced").mockRejectedValueOnce(Object.assign(new Error("Too many requests"), { status: 429 }));
  await act(async () => tab.cloud.restore(original.id));
  expect(tab.cloud.status).toBe("Cloud is busy. Wait a minute, then try that again.");
  expect(sync).not.toHaveBeenCalled();
});

it("preserves activeRun object reference across no-op syncs and keeps CloudContext stable across guest edits", async () => {
  const guest = { ...original, id: "guest-stable", name: "Guest Run" };
  localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify({ version: 1, activeRunId: guest.id, runs: [guest] }));
  await engine.enroll("acct-a", original);
  const tab = await mountTab();
  await act(async () => tab.store.selectRun(original.id));
  const activeBefore = tab.store.activeRun!;
  expect(activeBefore.id).toBe(original.id);

  // A no-op refresh returning a freshly cloned equal RunState preserves activeRun reference.
  vi.mocked(engine.syncRuns).mockResolvedValueOnce({
    runs: [structuredClone(original)],
    conflicts: [],
    deleted: [],
  });
  await act(async () => tab.cloud.refresh());
  expect(tab.store.activeRun).toBe(activeBefore);

  // Editing an unenrolled guest run must not invalidate the memoized CloudContext object.
  const cloudAfterSync = tab.cloud;
  await act(async () => tab.store.renameRun(guest.id, "Guest Renamed"));
  expect(tab.cloud).toBe(cloudAfterSync);
});
