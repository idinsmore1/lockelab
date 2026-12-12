import { Cloud } from "lucide-react";
import { isSyncEligible } from "../data/catalog";
import type { RunState } from "../types/run";
import { useCloud } from "./context";
import { backupPreference } from "./pendingBackup";

export function BackupNotice({ run, onOpen }: { run?: RunState; onOpen: () => void }) {
  const cloud = useCloud();
  if (!cloud?.accountId || import.meta.env.VITE_BACKUPS_ENABLED !== "true") return null;
  if (run && !isSyncEligible(run.gameId)) return null;
  if (run && cloud.enrolled.includes(run.id)) {
    try {
      if (backupPreference(cloud.accountId, run.id) !== null) return null;
    } catch {
      // Unavailable browser storage must never block a manual save import.
      return null;
    }
  }
  return (
    <p className="mb-3 flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs leading-relaxed text-slate-800">
      <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
      <span>Synced saves can be backed up to the cloud with your permission. Enable this option in <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className="cursor-pointer rounded-sm font-semibold text-indigo-700 underline underline-offset-2 focus-visible:outline-2"
      >Settings</button> under Runs &amp; Emulator Backups.</span>
    </p>
  );
}
