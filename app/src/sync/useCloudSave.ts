import { useLayoutEffect, useState } from "react";
import { saveLifecycleStore } from "../data/save/lifecycle";
import { isSyncEligible } from "../data/catalog";
import type { RunState } from "../types/run";
import { adoptBackupRevision } from "./pendingBackup";
import type { CloudState } from "./context";

export type CloudSaveState = "loading" | "missing" | "different" | "failed" | null;

export const cloudSaveMessages = {
  loading: "Loading your cloud save…",
  missing: "Your tracker is synced, but there’s no emulator backup for this run.",
  different: "The cloud backup differs from the tracker’s last save. Check the file in Account → Manage backups before importing it.",
  failed: "Couldn’t load a verified cloud save. Reopen to retry or choose a local file.",
};

// Restore only the bytes. Replaying a tracker import here could undo manual edits.
export async function loadCloudSave(owner: string, id: string, hash: string, signal: AbortSignal): Promise<CloudSaveState> {
  const revision = saveLifecycleStore.getRevision(id);
  const stale = () => signal.aborted || saveLifecycleStore.getRevision(id) !== revision ||
    !!saveLifecycleStore.getAcceptedSave(id);
  if (stale()) return null;
  try {
    const { downloadBackup, BackupTransferError } = await import("./backup");
    const { transfer } = await import("./backupSession");
    if (stale()) return null;
    const file = await downloadBackup(id, transfer(owner, signal)).catch(error => {
      if (error instanceof BackupTransferError && error.status === 404) return null;
      throw error;
    });
    if (stale()) return null;
    if (!file) return "missing";
    const { info, bytes } = file;
    if (!info.isCurrent || info.acceptedHash !== hash || info.sha256 !== hash) return "different";
    const { parseSaveBuffer } = await import("../data/save/detect");
    if (stale()) return null;
    const parsed = parseSaveBuffer(bytes.slice().buffer, info.fileName);
    adoptBackupRevision(owner, id, info.revision);
    saveLifecycleStore.acceptSave({
      runId: id, fileName: info.fileName, bytes, parsed, sha256: hash,
      source: "cloud-backup", hasPersistentLink: false,
    });
    return null;
  } catch {
    return stale() ? null : "failed";
  }
}

export function useCloudSave(cloud: CloudState | undefined, run: RunState, requested: boolean) {
  const [state, setState] = useState<CloudSaveState>(null);
  const id = run.id;
  const hash = run.lastSave?.hash;
  const owner = requested && import.meta.env.VITE_BACKUPS_ENABLED === "true" &&
    cloud?.accountId && cloud.enrolled.includes(id) && isSyncEligible(run.gameId) &&
    !cloud.conflicts.some(c => c.id === id) ? cloud.accountId : null;

  // Cancel synchronously on account, run, or accepted hash changes.
  useLayoutEffect(() => {
    if (!owner || !hash) {
      setState(null);
      return;
    }
    const controller = new AbortController();
    setState("loading");
    const timeout = window.setTimeout(() => {
      controller.abort();
      setState("failed");
    }, 15000);
    void loadCloudSave(owner, id, hash, controller.signal).then(result => {
      window.clearTimeout(timeout);
      if (!controller.signal.aborted) setState(result);
    });
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [owner, id, hash]);
  return owner && hash ? state : null;
}
