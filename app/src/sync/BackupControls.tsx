import { backupReminder } from "./CloudBeta";
import { useEffect, useState } from "react";
import type { RunState } from "../types/run";
import { downloadBinarySaveFile } from "../hooks/useSaveFileHandle";
import { inspectBackup, transfer } from "./backupSession";
import { useCloud } from "./context";
import { BackupTransferError, backupInfo, downloadBackup, removeBackup } from "./backup";
import { backupPreference, backupsEnabled, cancelBackup, queueBackup, setBackupPreference } from "./pendingBackup";

const limit = 2 * 1024 * 1024;
const button = "min-h-9 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 cursor-pointer";

export function BackupControls({ accountId, run, initiallyOpen = false }: {accountId: string; run: RunState; initiallyOpen?: boolean}) {
  const cloud = useCloud();
  const [open, setOpen] = useState(initiallyOpen);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<"replace" | "remove" | null>(null);
  const [used, setUsed] = useState<number>();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof backupInfo>>>();
  const [revision, setRevision] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [version, setVersion] = useState(0);
  const id = run.id;
  useEffect(() => {
    setPendingConfirm(null);
  }, [accountId, id, open]);
  useEffect(() => {
    if (!open || !backupsEnabled) return;
    let cancelled = false;
    setBusy(true);
    setLoadError(false);
    inspectBackup(accountId, id).then(({info: meta, revision, used}) => {
      if (cancelled) return;
      setEnabled(backupPreference(accountId, id) !== null);
      setInfo(meta);
      setUsed(used);
      setRevision(revision);
    }).catch(() => {
      if (!cancelled) {
        setLoadError(true);
        setMessage("Could not read backup storage.");
      }
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [accountId, id, open, version, cloud?.status]);
  if (!backupsEnabled) return null;
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    setPendingConfirm(null);
    try {
      await action();
      setVersion(n => n + 1);
    } catch (err) {
      if (err instanceof BackupTransferError && err.message) {
        setMessage(err.message);
      } else {
        setMessage("Could not complete this action. Check your connection and the current save version.");
      }
    } finally { setBusy(false); }
  };
  const enableBackups = () => void perform(async () => {
    setBackupPreference(accountId, id, revision);
    await queueBackup(accountId, run);
    cloud?.refresh();
  });
  const confirmRemoveBackup = () => void perform(async () => {
    if (!info) return;
    await cancelBackup(accountId, id);
    await removeBackup(id, info.revision, transfer(accountId));
  });
  return <details open={open} className="mt-2 text-xs text-slate-600" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Emulator backup</summary>
    {open && <div className="mt-2 space-y-2">
      <p className="font-medium text-slate-800">{backupReminder}</p>
      {used !== undefined && <div>
        <p>{(used / 1048576).toFixed(2)} of 2 MiB used across your account</p>
        <meter className="w-full" min={0} max={limit} value={used} aria-label="Backup storage used" />
      </div>}
      {info && <p>Last backup · {new Date(info.uploadedAt).toLocaleString()} · {info.sha256 === run.lastSave?.hash ? "Current" : "Different save"}</p>}
      <p>Opening a current cloud backup enables updates on that device unless paused. New saves you accept replace the cloud copy. Your local file stays untouched.</p>
      <fieldset disabled={busy || cloud?.busy || used === undefined} className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => {
          if (enabled) {
            void perform(async () => { await cancelBackup(accountId, id); });
          } else if (info && info.sha256 !== run.lastSave?.hash) {
            setPendingConfirm("replace");
          } else {
            enableBackups();
          }
        }}>{enabled ? "Pause on this device" : "Enable backups"}</button>
        {info && <>
          <button type="button" className={button} onClick={() => void perform(async () => { const file = await downloadBackup(id, transfer(accountId)); downloadBinarySaveFile(file.info.fileName, file.bytes); })}>Download</button>
          <button type="button" className={button} onClick={() => setPendingConfirm("remove")}>Remove backup</button>
        </>}
      </fieldset>
      {pendingConfirm === "replace" && (
        <div role="alert" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-900">
          <p className="leading-relaxed">Replace the different cloud backup with your next accepted save?</p>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button type="button" className={button} onClick={() => setPendingConfirm(null)}>Cancel</button>
            <button type="button" disabled={busy || cloud?.busy} className="min-h-9 cursor-pointer rounded-md bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50" onClick={enableBackups}>Replace backup</button>
          </div>
        </div>
      )}
      {pendingConfirm === "remove" && info && (
        <div role="alert" className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-[11px] text-rose-800">
          <p className="leading-relaxed">Remove the cloud backup on all devices? Your run and emulator files will stay intact.</p>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button type="button" className={button} onClick={() => setPendingConfirm(null)}>Cancel</button>
            <button type="button" disabled={busy || cloud?.busy} className="min-h-9 cursor-pointer rounded-md bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50" onClick={confirmRemoveBackup}>Remove backup</button>
          </div>
        </div>
      )}
      {loadError && used === undefined && !busy && (
        <button
          type="button"
          className={button}
          onClick={() => {
            setMessage("");
            setLoadError(false);
            setVersion(n => n + 1);
          }}
        >
          Retry
        </button>
      )}
      {message && <p role="alert">{message}</p>}
    </div>}
  </details>;
}
