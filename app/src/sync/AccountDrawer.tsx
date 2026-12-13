import { ModalShell } from "../components/ModalShell";
import { useRunStore } from "../state/runStore";
import { isSyncEligible } from "../data/catalog";
import { BackupSettingsDrawer, CloudPanel } from "./CloudPanel";
import { useCloud } from "./context";

export function AccountDrawer({ backups, onClose }: { backups?: boolean; onClose: () => void }) {
  const cloud = useCloud();
  const { runs, activeRun } = useRunStore();
  const ids = runs.filter(r => isSyncEligible(r.gameId)).map(r => r.id);
  const activeIndex = ids.indexOf(activeRun?.id ?? "");
  if (activeIndex > 0) ids.unshift(...ids.splice(activeIndex, 1));
  if (backups && cloud?.accountId && ids.length) return <BackupSettingsDrawer runIds={ids} onClose={onClose} />;
  return (
    <ModalShell variant="drawer" title={cloud?.accountId ? "Manage account" : "Sign in to LockeLab"}
      titleId="manage-account-title" onClose={onClose}>
      {backups && !ids.length && <p className="text-sm">Emulator backups require an eligible Gen 1–7 run.</p>}
      <CloudPanel />
    </ModalShell>
  );
}
