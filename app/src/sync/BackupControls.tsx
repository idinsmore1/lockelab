import { BetaLabel, backupReminder } from "./CloudBeta";
import { useEffect, useState } from "react";
import type { RunState } from "../types/run";
import { downloadBinarySaveFile } from "../hooks/useSaveFileHandle";
import { inspectBackup, transfer } from "./backupSession";
import { useCloud } from "./context";
import { backupInfo, downloadBackup, removeBackup } from "./backup";
import { backupPreference, backupsEnabled, cancelBackup, queueBackup, setBackupPreference } from "./pendingBackup";

const limit = 2 * 1024 * 1024;
const button = "rounded-md border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-100 disabled:opacity-50";

export function BackupControls({ accountId, run, initiallyOpen = false }: {accountId: string; run: RunState; initiallyOpen?: boolean}) {
  const cloud = useCloud();
  const [open, setOpen] = useState(initiallyOpen);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [used, setUsed] = useState<number>();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof backupInfo>>>();
  const [revision, setRevision] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [version, setVersion] = useState(0);
  const id = run.id;
  useEffect(() => {
    if (!open || !backupsEnabled) return;
    let cancelled = false;
    setBusy(true);
    inspectBackup(accountId, id).then(({info: meta, revision, used}) => {
      if (cancelled) return;
      setEnabled(backupPreference(accountId, id) !== null);
      setInfo(meta);
      setUsed(used);
      setRevision(revision);
    }).catch(() => { if (!cancelled) setMessage("Could not read backup storage."); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [accountId, id, open, version, cloud?.status]);
  if (!backupsEnabled) return null;
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setVersion(n => n + 1);
    } catch { setMessage("Could not complete this action. Check your connection and the current save version."); }
    finally { setBusy(false); }
  };
  return <details open={open} className="mt-2 text-xs text-slate-600" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Emulator backup <BetaLabel /></summary>
    {open && <div className="mt-2 space-y-2">
      <p className="font-medium text-slate-800">{backupReminder}</p>
      {used !== undefined && <div>
        <p>{(used / 1048576).toFixed(2)} of 2 MiB used across your account</p>
        <meter className="w-full" min={0} max={limit} value={used} aria-label="Backup storage used" />
      </div>}
      {info && <p>Last backup · {new Date(info.uploadedAt).toLocaleString()} · {info.sha256 === run.lastSave?.hash ? "Current" : "Different save"}</p>}
      <p>Opening a current cloud backup enables updates on that device unless paused. New saves you accept replace the cloud copy. Your local file stays untouched.</p>
      <fieldset disabled={busy || cloud?.busy || used === undefined} className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => void perform(async () => {
          if (enabled) await cancelBackup(accountId, id);
          else {
            if (info && info.sha256 !== run.lastSave?.hash && !window.confirm("Replace the different cloud backup with your next accepted save?")) return;
            setBackupPreference(accountId, id, revision);
            await queueBackup(accountId, run);
            cloud?.refresh();
          }
        })}>{enabled ? "Pause on this device" : "Enable backups"}</button>
        {info && <>
          <button type="button" className={button} onClick={() => void perform(async () => { const file = await downloadBackup(id, transfer(accountId)); downloadBinarySaveFile(file.info.fileName, file.bytes); })}>Download</button>
          <button type="button" className={button} onClick={() => void perform(async () => {
            if (!window.confirm("Remove the cloud backup on all devices? Your run and emulator files will stay intact.")) return;
            await cancelBackup(accountId, id);
            await removeBackup(id, info.revision, transfer(accountId));
          })}>Remove backup</button>
        </>}
      </fieldset>
      {message && <p role="alert">{message}</p>}
    </div>}
  </details>;
}
