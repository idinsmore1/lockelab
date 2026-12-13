import { authenticate, authenticateFresh, handleAuth } from "./auth";
import { backupUsage, deleteAccountBackupsBatch, deleteBackup, handleBackup } from "./backup";
import { createWorker } from "./handler";

export default createWorker({
  handleAuth,
  authenticate,
  authenticateFresh,
  handleBackup,
  deleteBackup,
  deleteAccountBackupsBatch,
  backupUsage,
});
