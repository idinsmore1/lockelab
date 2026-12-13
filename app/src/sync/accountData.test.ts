import { afterEach, expect, it, vi } from "vitest";
import { deleteCloudAccount, exportCloudRuns } from "./accountData";
import { getDefaultSyncDb, resetDefaultSyncDb } from "./db";
import { parseImportedRunsJson } from "../state/runStore";

afterEach(() => {
  vi.unstubAllGlobals();
  resetDefaultSyncDb();
});

const run = { id: "test.1", name: "Test", gameId: "platinum", createdAt: "2026-01-01T00:00:00Z",
  rules: [], encounters: {}, beatenTrainers: {} };

it("exports active cloud revisions including paused runs, skipping private edits, other owners and deleted runs", async () => {
  const db = getDefaultSyncDb();
  const rec = { accountId: "one", runId: run.id, state: "synced" as const, serverRevision: 2, baseSnapshot: run,
    localSnapshot: { ...run, name: "Private edit" }, dirty: true, localEditSeq: 2, pendingRequest: null,
    deletedAt: null, acceptedHash: null, updatedAt: 1 };
  await db.put(rec);
  await db.put({ ...rec, accountId: "other", baseSnapshot: { ...run, name: "Other owner" } });
  const request = vi.fn().mockResolvedValueOnce(Response.json({ runs: [
    { id: run.id, revision: 2, deletedAt: null }, { id: "paused", revision: 3, deletedAt: null },
    { id: "removed", revision: 1, deletedAt: 1 },
  ] })).mockResolvedValueOnce(Response.json({ run: { ...run, id: "paused", name: "Paused" }, revision: 3 }));
  vi.stubGlobal("fetch", request);
  const blob = await exportCloudRuns("one", new AbortController().signal);
  const parsed = parseImportedRunsJson(await blob!.text());
  expect(parsed.ok && parsed.runs.map(r => r.name)).toEqual(["Test", "Paused"]);
  expect(request.mock.calls.map(([url]) => url)).toEqual(["/api/runs", "/api/runs/paused"]);
  for (const [, init] of request.mock.calls) expect(init.headers.get("X-LockeLab-Account")).toBe("one");
});

it("never delivers a partial export if a run changes during download", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ runs: [{ id: run.id, revision: 1, deletedAt: null }] }))
    .mockResolvedValueOnce(Response.json({ run, revision: 2 })));
  await expect(exportCloudRuns("one", new AbortController().signal)).rejects.toThrow("changed");
});

it("requires an explicit successful deletion response and pins the account", async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({code:"REAUTH_REQUIRED"}, {status:403}))
    .mockResolvedValueOnce(Response.json({ok:false})).mockResolvedValueOnce(Response.json({ok:true}));
  vi.stubGlobal("fetch", request);
  expect(await deleteCloudAccount("one")).toBe("reauth");
  await expect(deleteCloudAccount("one")).rejects.toThrow();
  expect(await deleteCloudAccount("one")).toBe("deleted");
  for (const [path, init] of request.mock.calls) {
    expect(path).toBe("/api/account/delete");
    expect(init.headers.get("X-LockeLab-Account")).toBe("one");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({confirm:"DELETE"});
  }
});
