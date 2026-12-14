// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RUNS_STORAGE_KEY, RunProvider, useRunStore } from "../state/runStore";
import type { RunState } from "../types/run";
import { useCloud } from "./context";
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
