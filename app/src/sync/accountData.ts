import type { RunState } from "../types/run";
import { accountFetch } from "./accountFetch";
import { getDefaultSyncDb } from "./db";
import { deepEqual, validateRunState } from "./merge";

// Export the server's active revisions, including runs paused on this device.
// Reuse exact cached revisions and fetch any missing snapshots one at a time.
export async function exportCloudRuns(owner: string, signal: AbortSignal, offline: RunState[] = []): Promise<Blob | null> {
  const index = await accountFetch(owner, "/api/runs", { signal });
  if (!index.ok) throw new Error("Run list unavailable");
  const { runs } = await index.json();
  if (!Array.isArray(runs) || runs.length > 200) throw new Error("Invalid run list");
  const parts: BlobPart[] = [];
  const pending = new Map(offline.map(run => [run.id, run]));
  let size = 0;
  for (const { id, revision, deletedAt } of runs) {
    signal.throwIfAborted();
    if (deletedAt !== null) continue;
    if (typeof id !== "string" || id === "." || id === ".." || !/^[\w.-]{1,128}$/.test(id) || !Number.isSafeInteger(revision)) throw new Error("Invalid run");
    const cached = await getDefaultSyncDb().get(owner, id);
    let run = cached?.serverRevision === revision ? cached?.baseSnapshot : null;
    if (!run) {
      const response = await accountFetch(owner, "/api/runs/" + encodeURIComponent(id), { signal });
      if (!response.ok) throw new Error("Run unavailable");
      const detail = await response.json();
      if (detail.revision !== revision) throw new Error("Run changed during export");
      run = detail.run;
    }
    if (run?.id !== id || !validateRunState(run).ok) throw new Error("Invalid cloud data");
    if (deepEqual(run, pending.get(id))) pending.delete(id);
    const part = new Blob([JSON.stringify(run)]);
    size += part.size;
    if (size > 4 * 1024 * 1024) throw new Error("Tracker export exceeds account limit");
    if (parts.length) parts.push(",");
    parts.push(part);
  }
  // Preserve both versions on divergence. Import assigns each a fresh ID.
  for (const run of pending.values()) {
    if (!validateRunState(run).ok) throw new Error("Invalid offline run");
    if (parts.length) parts.push(",");
    parts.push(JSON.stringify(run));
  }
  signal.throwIfAborted();
  return parts.length ? new Blob(['{"format":"lockelab-runs-v1","exportedAt":', JSON.stringify(new Date().toISOString()),
    ',"activeRunId":null,"runs":[', ...parts, "]}"], { type: "application/json" }) : null;
}

export async function deleteCloudAccount(owner: string) {
  const response = await accountFetch(owner, "/api/account/delete", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "DELETE" }),
  });
  const body = await response.json();
  if (response.status === 403 && body.code === "REAUTH_REQUIRED") return "reauth";
  if (!response.ok || body.ok !== true) throw new Error("Deletion not confirmed");
  return "deleted";
}
