import { cleanupAccountDeletions } from "./account";
import {
  type BackupModule,
  isFlagEnabled,
  MAX_CLEANUP_BATCH_SIZE,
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

// Free allows 50 D1 calls: 3 expiry batches, 4 queue reads, up to 14 calls
// for account deletion (including failure handling), 24 for purges and 3
// for orphan checks. Expiry alone costs at most 2,496 writes with indexes.
const AUTH_BATCH = 56;
const REQUEST_BATCH = 128;

// These three indexed queues hold only expired metadata. Keep draining them
// during a write pause, without purging any runs, accounts or backup files.
async function pruneExpired(db: D1Database, now: number): Promise<number> {
  let pruned = 0;
  let active = [
    { table: "run_requests", column: "created_at", cutoff: now - REQUEST_ID_TTL_MS, limit: REQUEST_BATCH },
    { table: "auth_sessions", column: "expires_at", cutoff: now, limit: AUTH_BATCH },
    { table: "auth_oauth_states", column: "expires_at", cutoff: now, limit: AUTH_BATCH },
  ];
  for (let round = 0; round < 3 && active.length; round++) {
    const results = await db.batch(active.map(({ table, column, cutoff, limit }) =>
      db.prepare(`DELETE FROM ${table} WHERE rowid IN (
        SELECT rowid FROM ${table} WHERE ${column} <= ? ORDER BY ${column} LIMIT ?
      )`).bind(cutoff, limit)
    ));
    active = active.filter(({ table, limit }, index) => {
      const count = results[index].meta.changes;
      if (table === "run_requests") pruned += count;
      return count === limit;
    });
  }
  return pruned;
}

// An upload can land after purge removes the file, then lose its compensating
// delete to an outage. Check a page of metadata per tick, never the save bytes.
async function sweepOrphanBackups(env: Env) {
  const limit = 16;
  const { results: files } = await env.BACKUPS.prepare(`
    SELECT rowid, owner_id, run_id, revision, uploaded_at FROM run_backups
    WHERE rowid > (SELECT last_row FROM backup_sweep WHERE id = 1)
    ORDER BY rowid LIMIT ?`).bind(limit).all<{
      rowid: number; owner_id: string; run_id: string; revision: number; uploaded_at: number;
    }>();
  const runs = files.length ? await env.DB.batch(files.map(file =>
    env.DB.prepare("SELECT 1 FROM runs WHERE owner_id = ? AND run_id = ?")
      .bind(file.owner_id, file.run_id)
  )) : [];
  const changes: D1PreparedStatement[] = [];
  for (const [index, file] of files.entries()) {
    // Soft-deleted runs retain their backups. Only an actual missing row qualifies.
    if (runs[index].results.length) continue;
    // A recreated run may have uploaded another version since the lookup.
    // Match the observed version in both deletes, in one backup transaction.
    const key = [file.owner_id, file.run_id, file.revision, file.uploaded_at];
    changes.push(
      env.BACKUPS.prepare(`DELETE FROM run_backups
        WHERE owner_id = ? AND run_id = ? AND revision = ? AND uploaded_at = ? AND rowid = ?`)
        .bind(...key, file.rowid),
      env.BACKUPS.prepare(`DELETE FROM backup_revisions
        WHERE owner_id = ? AND run_id = ? AND last_revision = ? AND updated_at = ?
        AND NOT EXISTS (SELECT 1 FROM run_backups WHERE owner_id = ? AND run_id = ?)`)
        .bind(...key, file.owner_id, file.run_id),
    );
  }
  const next = files.length === limit ? files[limit - 1].rowid : 0;
  changes.push(env.BACKUPS.prepare("UPDATE backup_sweep SET last_row = ? WHERE id = 1 AND last_row <> ?")
    .bind(next, next));
  await env.BACKUPS.batch(changes);
}

/**
 * Runs one small bounded cleanup batch across `env.DB` and `env.BACKUPS`:
 *
 * 1. Prunes expired auth and idempotency records. Stops here if writes are paused.
 * 2. Retries pending permanent purges (`purging_at IS NOT NULL`) whose backup or DB row deletion
 *    previously failed mid-flight.
 * 3. Claims expired soft-deleted runs (`deleted_at <= now - 7 days`) by atomically setting
 *    `purging_at` with a revision & expiry guard BEFORE touching `env.BACKUPS`. If a run was
 *    restored concurrently, the claim updates 0 rows and the restored run/backup is never touched.
 */
export async function runCleanupBatch(
  env: Env,
  deleteBackup: BackupModule["deleteBackup"],
  options?: CleanupOptions,
): Promise<CleanupResult> {
  const now = options?.now ?? Date.now();
  const batchSize = Math.max(1, Math.min(options?.batchSize ?? MAX_CLEANUP_BATCH_SIZE, MAX_CLEANUP_BATCH_SIZE));
  const recoveryCutoff = now - RECOVERY_WINDOW_MS;

  const result: CleanupResult = {
    scanned: 0,
    claimed: 0,
    deleted: 0,
    skippedRestored: 0,
    failed: 0,
    prunedRequests: await pruneExpired(env.DB, now),
    accountDeletionsProcessed: 0,
    accountDeletionsCompleted: 0,
    accountDeletionsFailed: 0,
    prunedAccountDeletions: 0,
  };

  if (!isFlagEnabled(env.WRITES_ENABLED)) return result;

  // Phase 0: Advance pending durable account deletions and prune expired tombstones.
  const accountCleanup = await cleanupAccountDeletions(env, {
    now,
    accountBatchSize: batchSize,
    // Each account batch can delete from six high-volume tables plus indexes and counters.
    // Keep the hourly job bounded independently of foreground account deletion.
    rowBatchSize: Math.min(options?.accountDeleteBatchSize ?? 8, 8),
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

  if (env.BACKUPS) await sweepOrphanBackups(env);
  return result;
}
