import { authenticate, handleAuth } from "./auth";
import { backupUsage, deleteBackup, handleBackup } from "./backup";
import { createWorker } from "./handler";

export default createWorker({
  handleAuth,
  authenticate,
  handleBackup,
  deleteBackup,
  backupUsage,
});
