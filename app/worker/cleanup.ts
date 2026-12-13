import { cleanupAccountDeletions } from "./account";
import {
  type BackupModule,
  DEFAULT_ACCOUNT_DELETE_BATCH_SIZE,
  DEFAULT_CLEANUP_BATCH_SIZE,
  type Env,
  RECOVERY_WINDOW_MS,
  REQUEST_ID_TTL_MS,
} from "./types";

export interface CleanupOptions {
  now?: number;
  batchSize?: number;
  accountDeleteBatchSize?: number;
  deleteAccountBackupsBatch?: BackupModule["deleteAccountBackupsBatch"];
}

export interface CleanupResult {
  scanned: number;
  claimed: number;
  deleted: number;
  skippedRestored: number;
  failed: number;
  prunedRequests: number;
  accountDeletionsProcessed: number;
  accountDeletionsCompleted: number;
  accountDeletionsFailed: number;
  prunedAccountDeletions: number;
}

interface PurgingCandidateRow {
  owner_id: string;
  run_id: string;
}

interface ExpiredCandidateRow {
  owner_id: string;
  run_id: string;
  revision: number;
  deleted_at: number;
}

// Workers Free allows 50 D1 calls. Budget six fixed queries (including auth
// pruning), twelve account cleanup calls and at most three per expired run.
const MAX_BATCH_SIZE = 10;

/**
 * Runs one small bounded cleanup batch across `env.DB` and `env.BACKUPS`:
 *
 * 1. Retries pending permanent purges (`purging_at IS NOT NULL`) whose backup or DB row deletion
 *    previously failed mid-flight.
 * 2. Claims expired soft-deleted runs (`deleted_at <= now - 7 days`) by atomically setting
 *    `purging_at` with a revision & expiry guard BEFORE touching `env.BACKUPS`. If a run was
 *    restored concurrently, the claim updates 0 rows and the restored run/backup is never touched.
 * 3. Prunes expired `run_requests` idempotency rows in a bounded batch.
 */
export async function runCleanupBatch(
  env: Env,
  deleteBackup: BackupModule["deleteBackup"],
  options?: CleanupOptions,
): Promise<CleanupResult> {
  const now = options?.now ?? Date.now();
  const batchSize = Math.max(1, Math.min(options?.batchSize ?? DEFAULT_CLEANUP_BATCH_SIZE, MAX_BATCH_SIZE));
  const recoveryCutoff = now - RECOVERY_WINDOW_MS;
  const requestCutoff = now - REQUEST_ID_TTL_MS;

  const result: CleanupResult = {
    scanned: 0,
    claimed: 0,
    deleted: 0,
    skippedRestored: 0,
    failed: 0,
    prunedRequests: 0,
    accountDeletionsProcessed: 0,
    accountDeletionsCompleted: 0,
    accountDeletionsFailed: 0,
    prunedAccountDeletions: 0,
  };

  // Phase 0: Advance pending durable account deletions and prune expired tombstones.
  const accountCleanup = await cleanupAccountDeletions(env, {
    now,
    accountBatchSize: batchSize,
    rowBatchSize: options?.accountDeleteBatchSize ?? DEFAULT_ACCOUNT_DELETE_BATCH_SIZE,
    deleteAccountBackupsBatch: options?.deleteAccountBackupsBatch,
  });
  result.accountDeletionsProcessed = accountCleanup.processed;
  result.accountDeletionsCompleted = accountCleanup.completed;
  result.accountDeletionsFailed = accountCleanup.failed;
  result.prunedAccountDeletions = accountCleanup.pruned;

  // Phase 1: Retry rows already durably frozen in `purging_at IS NOT NULL`.
  const purgingQuery = await env.DB.prepare(
    `SELECT owner_id, run_id
     FROM runs
     WHERE purging_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE account_id = runs.owner_id)
     ORDER BY purging_at ASC
     LIMIT ?`,
  )
    .bind(Math.max(1, Math.floor(batchSize / 2)))
    .all<PurgingCandidateRow>();

  const purgingRows = purgingQuery.results ?? [];
  result.scanned += purgingRows.length;

  for (const row of purgingRows) {
    try {
      await deleteBackup(env, row.owner_id, row.run_id);
      const del = await env.DB.prepare(
        `DELETE FROM runs
         WHERE owner_id = ? AND run_id = ? AND purging_at IS NOT NULL`,
      )
        .bind(row.owner_id, row.run_id)
        .run();
      if ((del.meta?.changes ?? 0) > 0) {
        result.deleted += 1;
      }
    } catch {
      await env.DB.prepare("UPDATE runs SET purging_at = ? WHERE owner_id = ? AND run_id = ? AND purging_at IS NOT NULL")
        .bind(now, row.owner_id, row.run_id).run();
      result.failed += 1;
    }
  }

  // Phase 2: Claim and delete expired soft-deleted runs with remaining batch budget.
  const remaining = batchSize - purgingRows.length;
  if (remaining > 0) {
    const expiredQuery = await env.DB.prepare(
      `SELECT owner_id, run_id, revision, deleted_at
       FROM runs
       WHERE deleted_at IS NOT NULL
         AND deleted_at <= ?
         AND purging_at IS NULL
       ORDER BY deleted_at ASC
       LIMIT ?`,
    )
      .bind(recoveryCutoff, remaining)
      .all<ExpiredCandidateRow>();

    const expiredRows = expiredQuery.results ?? [];
    result.scanned += expiredRows.length;

    for (const row of expiredRows) {
      // Atomically freeze the row in DB BEFORE touching BACKUPS.
      // Any concurrent restore changes `deleted_at` to NULL and bumps `revision`,
      // causing this guard to match 0 rows and protecting the restored run.
      const claim = await env.DB.prepare(
        `UPDATE runs
         SET purging_at = ?,
             run_json = '{}',
             accepted_hash = NULL,
             updated_at = ?
         WHERE owner_id = ?
           AND run_id = ?
           AND revision = ?
           AND deleted_at IS NOT NULL
           AND deleted_at <= ?
           AND purging_at IS NULL`,
      )
        .bind(now, now, row.owner_id, row.run_id, Number(row.revision), recoveryCutoff)
        .run();

      if ((claim.meta?.changes ?? 0) === 0) {
        result.skippedRestored += 1;
        continue;
      }
      result.claimed += 1;

      try {
        await deleteBackup(env, row.owner_id, row.run_id);
        const del = await env.DB.prepare(
          `DELETE FROM runs
           WHERE owner_id = ? AND run_id = ? AND purging_at IS NOT NULL`,
        )
          .bind(row.owner_id, row.run_id)
          .run();
        if ((del.meta?.changes ?? 0) > 0) {
          result.deleted += 1;
        }
      } catch {
        // Row stays durably frozen (`purging_at IS NOT NULL`) and will be retried on next tick.
        result.failed += 1;
      }
    }
  }

  // Phase 3: Prune old idempotency entries in a bounded indexed batch.
  const prune = await env.DB.prepare(
    `DELETE FROM run_requests
     WHERE rowid IN (
       SELECT rowid FROM run_requests
       WHERE created_at <= ?
       ORDER BY created_at ASC
       LIMIT ?
     )`,
  )
    .bind(requestCutoff, batchSize * 4)
    .run();

  result.prunedRequests = prune.meta?.changes ?? 0;
  return result;
}
