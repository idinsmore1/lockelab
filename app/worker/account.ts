import { deleteAccountBackupsBatch as defaultDeleteAccountBackupsBatch } from "./backup";
import { errorResponse, jsonResponse, readBoundedJson } from "./http";
import {
  ACCOUNT_DELETION_TOMBSTONE_TTL_MS,
  type AccountDeleteResponse,
  type BackupModule,
  DEFAULT_ACCOUNT_DELETE_BATCH_SIZE,
  DEFAULT_ACCOUNT_DELETE_MAX_ROUNDS,
  type Env,
  MAX_CONTROL_BODY_BYTES,
} from "./types";
import { validateAccountDeleteBody } from "./validate";

const HTTPS_SESSION_COOKIE = "__Host-lockelab_session";
const DEV_SESSION_COOKIE = "lockelab_session";
const HTTPS_OAUTH_COOKIE = "__Host-lockelab_oauth";
const DEV_OAUTH_COOKIE = "lockelab_oauth";

const MAX_ROW_BATCH_SIZE = 100;
const MAX_DELETE_ROUNDS = 10;
// Two queues, each with up to two accounts at three D1 calls apiece.
const MAX_CLEANUP_ACCOUNTS_PER_TICK = 2;

export interface DeleteAccountOptions {
  now: number;
  batchSize?: number;
  maxRounds?: number;
  deleteAccountBackupsBatch?: BackupModule["deleteAccountBackupsBatch"];
}

export interface AccountDbCleanupResult {
  deletedRuns: number;
  deletedRequests: number;
  deletedSessions: number;
  hasMore: boolean;
}

export interface AccountDeletionsCleanupSummary {
  processed: number;
  completed: number;
  failed: number;
  pruned: number;
}

interface AccountDbRemainingRow {
  has_runs: number;
  has_requests: number;
  has_usage: number;
  has_sessions: number;
  has_identities: number;
  has_oauth_states: number;
  has_account: number;
}

interface PendingAccountRow {
  account_id: string;
}

function clampRowBatchSize(batchSize?: number): number {
  return Math.max(1, Math.min(Math.floor(batchSize ?? DEFAULT_ACCOUNT_DELETE_BATCH_SIZE), MAX_ROW_BATCH_SIZE));
}

function clampMaxRounds(maxRounds?: number): number {
  return Math.max(1, Math.min(Math.floor(maxRounds ?? DEFAULT_ACCOUNT_DELETE_MAX_ROUNDS), MAX_DELETE_ROUNDS));
}

function formatClearedCookie(name: string, isHttps: boolean): string {
  const parts = [
    `${name}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function buildClearAuthCookieHeaders(requestUrl: URL): Headers {
  const isHttps = requestUrl.protocol === "https:";
  const headers = new Headers();
  headers.append(
    "Set-Cookie",
    formatClearedCookie(isHttps ? HTTPS_SESSION_COOKIE : DEV_SESSION_COOKIE, isHttps),
  );
  headers.append(
    "Set-Cookie",
    formatClearedCookie(isHttps ? HTTPS_OAUTH_COOKIE : DEV_OAUTH_COOKIE, isHttps),
  );
  return headers;
}

/**
 * Deletes one strictly bounded batch of tracker and auth rows for a deleted account in `env.DB`.
 * Triggers on `runs` automatically decrement and remove `tracker_usage` as runs are deleted.
 */
export async function deleteAccountDbBatch(
  env: Env,
  accountId: string,
  batchSize?: number,
): Promise<AccountDbCleanupResult> {
  const limit = clampRowBatchSize(batchSize);
  const results = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM runs
       WHERE rowid IN (
         SELECT rowid FROM runs
         WHERE owner_id = ?
         LIMIT ?
       )`,
    ).bind(accountId, limit),
    env.DB.prepare(
      `DELETE FROM run_requests
       WHERE rowid IN (
         SELECT rowid FROM run_requests
         WHERE owner_id = ?
         LIMIT ?
       )`,
    ).bind(accountId, limit),
    env.DB.prepare(
      `DELETE FROM tracker_usage
       WHERE owner_id = ?
         AND NOT EXISTS (SELECT 1 FROM runs WHERE owner_id = ?)`,
    ).bind(accountId, accountId),
    env.DB.prepare(`DELETE FROM auth_identities WHERE account_id = ?`).bind(accountId),
    env.DB.prepare(`DELETE FROM auth_oauth_states WHERE rowid IN (
      SELECT rowid FROM auth_oauth_states WHERE account_id = ? LIMIT ?
    )`).bind(accountId, limit),
    env.DB.prepare(
      `DELETE FROM auth_sessions
       WHERE rowid IN (
         SELECT rowid FROM auth_sessions
         WHERE account_id = ?
         LIMIT ?
       )`,
    ).bind(accountId, limit),
    // Avoid bypassing the row limits through ON DELETE CASCADE.
    env.DB.prepare(`DELETE FROM accounts WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM auth_sessions WHERE account_id = ?)
      AND NOT EXISTS (SELECT 1 FROM auth_oauth_states WHERE account_id = ?)`).bind(accountId, accountId, accountId),
    env.DB.prepare(
      `SELECT
         EXISTS(SELECT 1 FROM runs WHERE owner_id = ?) AS has_runs,
         EXISTS(SELECT 1 FROM run_requests WHERE owner_id = ?) AS has_requests,
         EXISTS(SELECT 1 FROM tracker_usage WHERE owner_id = ?) AS has_usage,
         EXISTS(SELECT 1 FROM auth_sessions WHERE account_id = ?) AS has_sessions,
         EXISTS(SELECT 1 FROM auth_identities WHERE account_id = ?) AS has_identities,
         EXISTS(SELECT 1 FROM auth_oauth_states WHERE account_id = ?) AS has_oauth_states,
         EXISTS(SELECT 1 FROM accounts WHERE id = ?) AS has_account`,
    ).bind(accountId, accountId, accountId, accountId, accountId, accountId, accountId),
  ]);

  const deletedRuns = Number(results[0]?.meta?.changes ?? 0);
  const deletedRequests = Number(results[1]?.meta?.changes ?? 0);
  const deletedSessions = Number(results[5]?.meta?.changes ?? 0);
  const remaining = (results[7]?.results?.[0] as AccountDbRemainingRow | undefined) ?? undefined;
  const hasMore =
    Boolean(remaining?.has_runs) ||
    Boolean(remaining?.has_requests) ||
    Boolean(remaining?.has_usage) ||
    Boolean(remaining?.has_sessions) ||
    Boolean(remaining?.has_identities) ||
    Boolean(remaining?.has_oauth_states) ||
    Boolean(remaining?.has_account);

  return { deletedRuns, deletedRequests, deletedSessions, hasMore };
}

/**
 * Handles `POST /api/account/delete` after CSRF, kill switches, mandatory `X-LockeLab-Account`,
 * and fresh-session authentication have already been verified.
 *
 * Step 1 (atomic in `env.DB`):
 *   - Records a durable `account_deletions` tombstone (activating DB triggers that block any
 *     concurrent writes, session creation, identity links, or OAuth link/reauth flows).
 *   - Invalidates every session and deletes the linked provider identities.
 *   - Freezes and wipes all `runs` (`purging_at = now`, `run_json = '{}'`, `accepted_hash = NULL`)
 *     so any concurrent backup upload fails its post-upload recheck and deletes itself.
 *
 * Step 2 (bounded synchronous cleanup):
 *   - Deletes `env.BACKUPS` (`run_backups`, `backup_revisions`, releasing account + global quota
 *     and headroom) and `env.DB` (`runs`, `run_requests`, `tracker_usage`) in bounded batches.
 *   - Marks `completed_at = now` if all data is removed; otherwise leaves `completed_at = NULL`
 *     so scheduled cleanup (`runCleanupBatch`) finishes the remaining rows durably.
 *
 * Step 3:
 *   - Clears session and OAuth browser cookies and returns `200 { ok: true }`.
 */
export async function deleteAccount(
  request: Request,
  env: Env,
  ownerId: string,
  options: DeleteAccountOptions,
): Promise<Response> {
  const parsed = await readBoundedJson(request, MAX_CONTROL_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const validated = validateAccountDeleteBody(parsed.value);
  if (!validated.ok) {
    return errorResponse(400, validated.error, "CONFIRMATION_REQUIRED");
  }

  const now = options.now;
  const rowBatchSize = clampRowBatchSize(options.batchSize);
  const maxRounds = clampMaxRounds(options.maxRounds);
  const deleteBackupsBatch = options.deleteAccountBackupsBatch ?? defaultDeleteAccountBackupsBatch;

  // Step 1: Atomically lock the account, revoke all sessions & linked identities,
  // and freeze the at-most 200 runs (4 MiB total) before touching BACKUPS.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO account_deletions (account_id, requested_at, updated_at, completed_at)
       VALUES (?, ?, ?, NULL)
       ON CONFLICT(account_id) DO UPDATE SET
         updated_at = excluded.updated_at`,
    ).bind(ownerId, now, now),
    env.DB.prepare(`DELETE FROM auth_identities WHERE account_id = ?`).bind(ownerId),
    // Session lookup rejects tombstoned accounts immediately. Bounded batches
    // below remove sessions and OAuth states, even after interrupted cleanup.
    env.DB.prepare(
      `UPDATE runs
       SET purging_at = COALESCE(purging_at, ?),
           deleted_at = COALESCE(deleted_at, ?),
           run_json = CASE WHEN length(CAST(run_json AS BLOB)) > 2 THEN '{}' ELSE run_json END,
           accepted_hash = NULL,
           updated_at = ?
       WHERE owner_id = ? AND purging_at IS NULL`,
    ).bind(now, now, now, ownerId),
  ]);

  // Step 2: Run bounded cleanup rounds across BACKUPS and DB.
  // If BACKUPS transiently fails or more rows remain beyond the bounded request budget,
  // `account_deletions.completed_at` stays NULL so scheduled cleanup finishes durably.
  let backupsDone = false;
  let backupsFailed = false;
  let dbDone = false;

  for (let round = 0; round < maxRounds; round += 1) {
    if (!backupsDone && !backupsFailed) {
      try {
        const backupRes = await deleteBackupsBatch(env, ownerId, rowBatchSize);
        backupsDone = !backupRes.hasMore;
      } catch {
        backupsFailed = true;
      }
    }

    if (!dbDone) {
      const dbRes = await deleteAccountDbBatch(env, ownerId, rowBatchSize);
      dbDone = !dbRes.hasMore;
    }

    if ((backupsDone || backupsFailed) && dbDone) {
      break;
    }
  }

  if (backupsDone && !backupsFailed && dbDone) {
    await env.DB.prepare(
      `UPDATE account_deletions
       SET completed_at = COALESCE(completed_at, ?),
           updated_at = ?
       WHERE account_id = ?`,
    )
      .bind(now, now, ownerId)
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE account_deletions
       SET updated_at = ?
       WHERE account_id = ? AND completed_at IS NULL`,
    )
      .bind(now, ownerId)
      .run();
  }

  const clearHeaders = buildClearAuthCookieHeaders(new URL(request.url));
  const body: AccountDeleteResponse = { ok: true };
  return jsonResponse(200, body, clearHeaders);
}

/**
 * Bounded scheduled-cleanup pass for durable account deletions:
 * 1. Advances pending (`completed_at IS NULL`) deletions across `env.BACKUPS` and `env.DB`.
 * 2. Performs a final verification sweep before pruning expired completed tombstones
 *    (`completed_at <= now - ACCOUNT_DELETION_TOMBSTONE_TTL_MS`), ensuring even a crashed
 *    in-flight backup upload cannot leave orphaned bytes or quota.
 */
export async function cleanupAccountDeletions(
  env: Env,
  options: {
    now: number;
    accountBatchSize: number;
    rowBatchSize: number;
    deleteAccountBackupsBatch?: BackupModule["deleteAccountBackupsBatch"];
  },
): Promise<AccountDeletionsCleanupSummary> {
  const { now } = options;
  const maxAccounts = Math.max(1, Math.min(Math.floor(options.accountBatchSize), MAX_CLEANUP_ACCOUNTS_PER_TICK));
  const rowBatchSize = clampRowBatchSize(options.rowBatchSize);
  const deleteBackupsBatch = options.deleteAccountBackupsBatch ?? defaultDeleteAccountBackupsBatch;

  const summary: AccountDeletionsCleanupSummary = {
    processed: 0,
    completed: 0,
    failed: 0,
    pruned: 0,
  };

  // Phase A: Continue any incomplete account deletions in fair updated_at order.
  const pendingQuery = await env.DB.prepare(
    `SELECT account_id
     FROM account_deletions
     WHERE completed_at IS NULL
     ORDER BY updated_at ASC
     LIMIT ?`,
  )
    .bind(maxAccounts)
    .all<PendingAccountRow>();

  for (const row of pendingQuery.results ?? []) {
    summary.processed += 1;
    let backupsHasMore = false;
    let backupsFailed = false;

    if (!env.BACKUPS) {
      backupsFailed = true;
    } else {
      try {
        const backupRes = await deleteBackupsBatch(env, row.account_id, rowBatchSize);
        backupsHasMore = backupRes.hasMore;
      } catch {
        backupsFailed = true;
      }
    }

    let dbHasMore = true;
    try {
      const dbRes = await deleteAccountDbBatch(env, row.account_id, rowBatchSize);
      dbHasMore = dbRes.hasMore;
    } catch {
      backupsFailed = true;
    }

    if (backupsFailed) {
      summary.failed += 1;
      await env.DB.prepare(
        `UPDATE account_deletions
         SET updated_at = ?
         WHERE account_id = ? AND completed_at IS NULL`,
      )
        .bind(now, row.account_id)
        .run();
      continue;
    }

    if (!backupsHasMore && !dbHasMore) {
      await env.DB.prepare(
        `UPDATE account_deletions
         SET completed_at = ?, updated_at = ?
         WHERE account_id = ? AND completed_at IS NULL`,
      )
        .bind(now, now, row.account_id)
        .run();
      summary.completed += 1;
    } else {
      await env.DB.prepare(
        `UPDATE account_deletions
         SET updated_at = ?
         WHERE account_id = ? AND completed_at IS NULL`,
      )
        .bind(now, row.account_id)
        .run();
    }
  }

  // Phase B: Final sweep & prune of expired completed tombstones.
  const tombstoneCutoff = now - ACCOUNT_DELETION_TOMBSTONE_TTL_MS;
  const expiredQuery = await env.DB.prepare(
    `SELECT account_id
     FROM account_deletions
     WHERE completed_at IS NOT NULL
       AND completed_at <= ?
     ORDER BY completed_at ASC
     LIMIT ?`,
  )
    .bind(tombstoneCutoff, maxAccounts)
    .all<PendingAccountRow>();

  for (const row of expiredQuery.results ?? []) {
    if (!env.BACKUPS) {
      summary.failed += 1;
      continue;
    }
    try {
      const backupRes = await deleteBackupsBatch(env, row.account_id, rowBatchSize);
      const dbRes = await deleteAccountDbBatch(env, row.account_id, rowBatchSize);
      if (backupRes.hasMore || dbRes.hasMore) {
        await env.DB.prepare(
          `UPDATE account_deletions
           SET completed_at = NULL, updated_at = ?
           WHERE account_id = ?`,
        )
          .bind(now, row.account_id)
          .run();
        continue;
      }
      const del = await env.DB.prepare(
        `DELETE FROM account_deletions
         WHERE account_id = ?
           AND completed_at IS NOT NULL
           AND completed_at <= ?`,
      )
        .bind(row.account_id, tombstoneCutoff)
        .run();
      if ((del.meta?.changes ?? 0) > 0) {
        summary.pruned += 1;
      }
    } catch {
      summary.failed += 1;
      // Move failed final sweeps behind pending work to avoid starving other owners.
      await env.DB.prepare(`UPDATE account_deletions SET completed_at = NULL, updated_at = ?
        WHERE account_id = ? AND completed_at <= ?`).bind(now, row.account_id, tombstoneCutoff).run();
    }
  }

  return summary;
}
