import { readTrackerJson, storeTrackerJson } from "./trackerStorage";
import { errorResponse, jsonResponse, readBoundedJson } from "./http";
import {
  type BackupModule,
  type Env,
  MAX_CONTROL_BODY_BYTES,
  MAX_RUN_BODY_BYTES,
  MAX_RUNS_PER_ACCOUNT,
  RECOVERY_WINDOW_MS,
  type RunDetailResponse,
  type RunListResponse,
  type RunSummary,
  type RunWriteResponse,
} from "./types";
import { validateControlBody, validatePutBody } from "./validate";

type MutationOp = "put" | "delete" | "restore" | "purge";

interface RunListRow {
  run_id: string;
  revision: number;
  deleted_at: number | null;
  accepted_hash: string | null;
}

interface RunStateRow {
  run_json: unknown;
  revision: number;
  deleted_at: number | null;
  purging_at: number | null;
  accepted_hash: string | null;
}

interface RunMetaRow {
  revision: number;
  deleted_at: number | null;
  purging_at: number | null;
}

interface BackupGateRow {
  accepted_hash: string | null;
  deleted_at: number | null;
  purging_at: number | null;
}

interface RequestRecordRow {
  payload_hash: string | null;
  run_id: string;
  op: MutationOp;
  expected_revision: number;
  result_revision: number;
}

function isExpired(deletedAt: number | null, now: number): boolean {
  return deletedAt !== null && Number(deletedAt) <= now - RECOVERY_WINDOW_MS;
}

function isConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /constraint|unique/i.test(message);
}

function isAccountDeletedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("ACCOUNT_DELETED");
}

async function lookupRequestRecord(
  env: Env,
  ownerId: string,
  requestId: string,
): Promise<RequestRecordRow | null> {
  return env.DB.prepare(
    `SELECT run_id, op, expected_revision, result_revision, payload_hash
     FROM run_requests
     WHERE owner_id = ? AND request_id = ?`,
  )
    .bind(ownerId, requestId)
    .first<RequestRecordRow>();
}

function checkIdempotentReplay(
  record: RequestRecordRow,
  runId: string,
  op: MutationOp,
  expectedRevision: number,
  digest?: string,
): { matched: true; resultRevision: number } | { matched: false; response: Response } {
  if (
    record.run_id !== runId ||
    record.op !== op ||
    (op === "put" && record.payload_hash !== digest) ||
    Number(record.expected_revision) !== expectedRevision
  ) {
    return {
      matched: false,
      response: errorResponse(
        409,
        "requestId was already used for a different run or operation.",
        "REQUEST_ID_CONFLICT",
      ),
    };
  }
  return { matched: true, resultRevision: Number(record.result_revision) };
}

async function lookupRunMeta(env: Env, ownerId: string, runId: string): Promise<RunMetaRow | null> {
  return env.DB.prepare(
    `SELECT revision, deleted_at, purging_at
     FROM runs
     WHERE owner_id = ? AND run_id = ?`,
  )
    .bind(ownerId, runId)
    .first<RunMetaRow>();
}

function unchanged(tag: string): Response {
  return new Response(null, { status: 304, headers: { ETag: tag } });
}

export async function listRuns(env: Env, ownerId: string, now: number, validator: string | null): Promise<Response> {
  // Expiration changes visibility before the cleanup cron physically removes a run.
  const match = validator?.match(/^W\/"runs1-([A-F0-9]{32})-([0-9]{1,16})"$/);
  const expected = match && (match[2] === "0" || Number(match[2]) > now) ? match[1] : null;

  // One snapshot, including when the token changes. A matching token makes the
  // indexed owner key NULL, so the LEFT JOIN returns only the version row.
  const result = await env.DB.prepare(
    `SELECT token, run_id, revision, deleted_at, accepted_hash
     FROM (SELECT (SELECT token FROM run_list_versions WHERE owner_id = ?1) AS token) AS stamp
     LEFT JOIN runs ON runs.owner_id = iif(stamp.token = ?2, NULL, ?1)
       AND purging_at IS NULL AND (deleted_at IS NULL OR deleted_at > ?3)
     LIMIT ?4`,
  ).bind(ownerId, expected, now - RECOVERY_WINDOW_MS, MAX_RUNS_PER_ACCOUNT)
    .all<RunListRow & { token: string | null }>();

  const token = result.results[0]?.token;
  if (token && token === expected && match) {
    return unchanged(match[0]);
  }
  const rows = result.results[0]?.run_id === null ? [] : result.results;
  const runs: RunSummary[] = rows.map((row) => ({
    id: row.run_id,
    revision: Number(row.revision),
    deletedAt: row.deleted_at === null ? null : Number(row.deleted_at),
    acceptedHash: row.accepted_hash ?? null,
  }));

  // D1 otherwise sorts the outer join into a temporary table. Run IDs are ASCII.
  runs.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const body: RunListResponse = { runs };
  if (!token) {
    // Empty or single-run accounts already cost at most one row read. Avoid a
    // persistent version write, but still suppress unchanged response bodies.
    const bytes = new TextEncoder().encode(JSON.stringify([ownerId, runs]));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const tag = `W/"small1-${btoa(String.fromCharCode(...hash))}"`;
    return validator === tag ? unchanged(tag) : jsonResponse(200, body, { ETag: tag });
  }
  let expires = 0;
  for (const { deletedAt } of runs) {
    if (deletedAt !== null) {
      const deadline = deletedAt + RECOVERY_WINDOW_MS;
      if (!expires || deadline < expires) expires = deadline;
    }
  }
  return jsonResponse(200, body, { ETag: `W/"runs1-${token}-${expires}"` });
}

export async function getRun(
  env: Env,
  ownerId: string,
  runId: string,
  now: number,
): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT run_json, revision, deleted_at, purging_at, accepted_hash
     FROM runs
     WHERE owner_id = ? AND run_id = ?`,
  )
    .bind(ownerId, runId)
    .first<RunStateRow>();

  if (!row || row.purging_at !== null || isExpired(row.deleted_at, now)) {
    return errorResponse(404, "Run not found.", "RUN_NOT_FOUND");
  }

  let parsedRun: Record<string, unknown>;
  try {
    parsedRun = JSON.parse(await readTrackerJson(row.run_json)) as Record<string, unknown>;
  } catch {
    return errorResponse(500, "Stored run data is corrupted.", "CORRUPT_RUN_DATA");
  }

  const body: RunDetailResponse = {
    run: parsedRun,
    revision: Number(row.revision),
  };
  return jsonResponse(200, body);
}

/**
 * Gates `/api/runs/:id/backup` against missing, soft-deleted, expired, purging, or foreign runs.
 * Returns the active run's `acceptedHash` without reading `run_json`.
 */
export async function getActiveRunForBackup(
  env: Env,
  ownerId: string,
  runId: string,
): Promise<{ active: true; acceptedHash: string | null } | { active: false }> {
  const row = await env.DB.prepare(
    `SELECT accepted_hash, deleted_at, purging_at
     FROM runs
     WHERE owner_id = ? AND run_id = ?`,
  )
    .bind(ownerId, runId)
    .first<BackupGateRow>();

  if (!row || row.deleted_at !== null || row.purging_at !== null) {
    return { active: false };
  }
  return { active: true, acceptedHash: row.accepted_hash ?? null };
}

export async function putRun(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  now: number,
): Promise<Response> {
  const parsed = await readBoundedJson(request, MAX_RUN_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const validated = validatePutBody(parsed.value, runId);
  if (!validated.ok) return errorResponse(400, validated.error, "INVALID_RUN_PAYLOAD");

  const { revision, requestId, runJson, runBytes, acceptedHash } = validated;
  const hashBytes = await crypto.subtle.digest("SHA-256", runBytes);
  const digest = Array.from(new Uint8Array(hashBytes), b => b.toString(16).padStart(2, "0")).join("");

  // D1 batches are atomic. The unique request key rolls back any colliding
  // mutation. Only fetch the replay record on a collision or failed condition.
  const stored = await storeTrackerJson(runJson, runBytes);
  const replayPut = async () => {
    const prior = await lookupRequestRecord(env, ownerId, requestId);
    if (!prior) return null;
    const replay = checkIdempotentReplay(prior, runId, "put", revision, digest);
    return replay.matched ? jsonResponse(200, { revision: replay.resultRevision }) : replay.response;
  };

  const cloudFull = () => errorResponse(413, "Cloud storage is full.", "CLOUD_STORAGE_FULL");

  // The quota triggers atomically enforce all limits, including concurrent creates.
  if (revision === 0) {
    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO runs
            (owner_id, run_id, revision, run_json, accepted_hash, created_at, updated_at, deleted_at, purging_at, last_request_id)
           VALUES (?, ?, 1, ?, ?, ?, ?, NULL, NULL, ?)`,
        ).bind(ownerId, runId, stored, acceptedHash, now, now, requestId),
        env.DB.prepare(
          `INSERT INTO run_requests
            (owner_id, request_id, run_id, op, expected_revision, result_revision, created_at, payload_hash)
           VALUES (?, ?, ?, 'put', 0, 1, ?, ?)`,
        ).bind(ownerId, requestId, runId, now, digest),
      ]);
      const body: RunWriteResponse = { revision: 1 };
      return jsonResponse(200, body);
    } catch (err) {
      if (isAccountDeletedError(err)) return errorResponse(401, "Account has been deleted.", "ACCOUNT_DELETED");
      if (String(err).includes("CLOUD_STORAGE_FULL")) return (await replayPut()) ?? cloudFull();
      const full = String(err).includes("TRACKER_CAPACITY");
      if (!full && !isConstraintError(err)) throw err;
      const replay = await replayPut();
      if (replay) return replay;
      if (full) {
        const usage = await env.DB.prepare("SELECT runs FROM tracker_usage WHERE owner_id = ?")
          .bind(ownerId).first<{ runs: number }>();
        if (usage && usage.runs >= MAX_RUNS_PER_ACCOUNT) {
          return errorResponse(403, `Account run limit (${MAX_RUNS_PER_ACCOUNT}) reached.`, "RUN_LIMIT_REACHED");
        }
        return errorResponse(413, "Tracker storage is full.", "TRACKER_CAPACITY");
      }

      const existing = await lookupRunMeta(env, ownerId, runId);
      if (existing) {
        if (existing.purging_at !== null || isExpired(existing.deleted_at, now)) {
          return errorResponse(
            409,
            "Run ID is awaiting cleanup; create a new run with a fresh ID.",
            "RUN_ID_UNAVAILABLE",
          );
        }
        if (existing.deleted_at !== null) {
          return errorResponse(409, "Run is deleted; restore it or use a new ID.", "RUN_DELETED", {
            revision: Number(existing.revision),
            deletedAt: Number(existing.deleted_at),
          });
        }
        return errorResponse(409, "Run already exists.", "REVISION_CONFLICT", {
          revision: Number(existing.revision),
        });
      }
      throw err;
    }
  }

  // revision >= 1 is conditional update-only against an active (non-deleted) run.
  const nextRevision = revision + 1;
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE runs
         SET run_json = ?, accepted_hash = ?, revision = ?, updated_at = ?, last_request_id = ?
         WHERE owner_id = ? AND run_id = ? AND revision = ?
           AND deleted_at IS NULL AND purging_at IS NULL`,
      ).bind(stored, acceptedHash, nextRevision, now, requestId, ownerId, runId, revision),
      env.DB.prepare(
        `INSERT INTO run_requests
          (owner_id, request_id, run_id, op, expected_revision, result_revision, created_at, payload_hash)
         SELECT owner_id, ?, run_id, 'put', ?, ?, ?, ?
         FROM runs
         WHERE owner_id = ? AND run_id = ? AND revision = ? AND last_request_id = ?`,
      ).bind(requestId, revision, nextRevision, now, digest, ownerId, runId, nextRevision, requestId),
    ]);

    if ((results[0]?.meta?.changes ?? 0) > 0) {
      const body: RunWriteResponse = { revision: nextRevision };
      return jsonResponse(200, body);
    }
  } catch (err) {
    if (isAccountDeletedError(err)) return errorResponse(401, "Account has been deleted.", "ACCOUNT_DELETED");
    if (String(err).includes("CLOUD_STORAGE_FULL")) return (await replayPut()) ?? cloudFull();
    if (String(err).includes("TRACKER_CAPACITY")) {
      return (await replayPut()) ?? errorResponse(413, "Tracker storage is full.", "TRACKER_CAPACITY");
    }
    if (!isConstraintError(err)) throw err;
  }

  const replay = await replayPut();
  if (replay) return replay;

  const existing = await lookupRunMeta(env, ownerId, runId);
  if (!existing || existing.purging_at !== null || isExpired(existing.deleted_at, now)) {
    return errorResponse(404, "Run not found.", "RUN_NOT_FOUND");
  }
  if (existing.deleted_at !== null) {
    return errorResponse(409, "Cannot update a deleted run.", "RUN_DELETED", {
      revision: Number(existing.revision),
      deletedAt: Number(existing.deleted_at),
    });
  }
  return errorResponse(409, "Revision conflict.", "REVISION_CONFLICT", {
    revision: Number(existing.revision),
  });
}

export async function deleteRun(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  now: number,
): Promise<Response> {
  const parsed = await readBoundedJson(request, MAX_CONTROL_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const validated = validateControlBody(parsed.value);
  if (!validated.ok) return errorResponse(400, validated.error, "INVALID_REQUEST");

  const { revision, requestId } = validated;

  const nextRevision = revision + 1;
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE runs
         SET deleted_at = ?, revision = ?, updated_at = ?, last_request_id = ?
         WHERE owner_id = ? AND run_id = ? AND revision = ?
           AND deleted_at IS NULL AND purging_at IS NULL`,
      ).bind(now, nextRevision, now, requestId, ownerId, runId, revision),
      env.DB.prepare(
        `INSERT INTO run_requests
          (owner_id, request_id, run_id, op, expected_revision, result_revision, created_at)
         SELECT owner_id, ?, run_id, 'delete', ?, ?, ?
         FROM runs
         WHERE owner_id = ? AND run_id = ? AND revision = ? AND last_request_id = ?`,
      ).bind(requestId, revision, nextRevision, now, ownerId, runId, nextRevision, requestId),
    ]);

    if ((results[0]?.meta?.changes ?? 0) > 0) {
      const body: RunWriteResponse = { revision: nextRevision };
      return jsonResponse(200, body);
    }
  } catch (err) {
    if (isAccountDeletedError(err)) return errorResponse(401, "Account has been deleted.", "ACCOUNT_DELETED");
    if (!isConstraintError(err)) throw err;
  }

  const racedRequest = await lookupRequestRecord(env, ownerId, requestId);
  if (racedRequest) {
    const replay = checkIdempotentReplay(racedRequest, runId, "delete", revision);
    if (!replay.matched) return replay.response;
    const body: RunWriteResponse = { revision: replay.resultRevision };
    return jsonResponse(200, body);
  }

  const existing = await lookupRunMeta(env, ownerId, runId);
  if (!existing || existing.purging_at !== null || isExpired(existing.deleted_at, now)) {
    return errorResponse(404, "Run not found.", "RUN_NOT_FOUND");
  }
  if (existing.deleted_at !== null) {
    return errorResponse(409, "Run is already deleted.", "RUN_DELETED", {
      revision: Number(existing.revision),
      deletedAt: Number(existing.deleted_at),
    });
  }
  return errorResponse(409, "Revision conflict.", "REVISION_CONFLICT", {
    revision: Number(existing.revision),
  });
}

export async function restoreRun(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  now: number,
): Promise<Response> {
  const parsed = await readBoundedJson(request, MAX_CONTROL_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const validated = validateControlBody(parsed.value);
  if (!validated.ok) return errorResponse(400, validated.error, "INVALID_REQUEST");

  const { revision, requestId } = validated;

  const cutoff = now - RECOVERY_WINDOW_MS;
  const nextRevision = revision + 1;
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE runs
         SET deleted_at = NULL, revision = ?, updated_at = ?, last_request_id = ?
         WHERE owner_id = ? AND run_id = ? AND revision = ?
           AND deleted_at IS NOT NULL AND deleted_at > ?
           AND purging_at IS NULL`,
      ).bind(nextRevision, now, requestId, ownerId, runId, revision, cutoff),
      env.DB.prepare(
        `INSERT INTO run_requests
          (owner_id, request_id, run_id, op, expected_revision, result_revision, created_at)
         SELECT owner_id, ?, run_id, 'restore', ?, ?, ?
         FROM runs
         WHERE owner_id = ? AND run_id = ? AND revision = ? AND last_request_id = ?`,
      ).bind(requestId, revision, nextRevision, now, ownerId, runId, nextRevision, requestId),
    ]);

    if ((results[0]?.meta?.changes ?? 0) > 0) {
      const body: RunWriteResponse = { revision: nextRevision };
      return jsonResponse(200, body);
    }
  } catch (err) {
    if (isAccountDeletedError(err)) return errorResponse(401, "Account has been deleted.", "ACCOUNT_DELETED");
    if (!isConstraintError(err)) throw err;
  }

  const racedRequest = await lookupRequestRecord(env, ownerId, requestId);
  if (racedRequest) {
    const replay = checkIdempotentReplay(racedRequest, runId, "restore", revision);
    if (!replay.matched) return replay.response;
    const body: RunWriteResponse = { revision: replay.resultRevision };
    return jsonResponse(200, body);
  }

  const existing = await lookupRunMeta(env, ownerId, runId);
  if (!existing || existing.purging_at !== null || isExpired(existing.deleted_at, now)) {
    return errorResponse(404, "Run not found or recovery window expired.", "RUN_NOT_FOUND");
  }
  if (existing.deleted_at === null) {
    return errorResponse(409, "Run is not deleted.", "RUN_NOT_DELETED", {
      revision: Number(existing.revision),
    });
  }
  return errorResponse(409, "Revision conflict.", "REVISION_CONFLICT", {
    revision: Number(existing.revision),
  });
}

async function finishPurgeBackupAndRow(
  env: Env,
  ownerId: string,
  runId: string,
  resultRevision: number,
  deleteBackup: BackupModule["deleteBackup"],
): Promise<Response> {
  try {
    await deleteBackup(env, ownerId, runId);
  } catch {
    return errorResponse(
      503,
      "Run marked for permanent deletion, but backup removal failed. Retry or wait for cleanup.",
      "PURGE_INCOMPLETE",
    );
  }

  await env.DB.prepare(
    `DELETE FROM runs
     WHERE owner_id = ? AND run_id = ? AND purging_at IS NOT NULL`,
  )
    .bind(ownerId, runId)
    .run();

  const body: RunWriteResponse = { revision: resultRevision };
  return jsonResponse(200, body);
}

export async function purgeRun(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  now: number,
  deleteBackup: BackupModule["deleteBackup"],
): Promise<Response> {
  const parsed = await readBoundedJson(request, MAX_CONTROL_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const validated = validateControlBody(parsed.value);
  if (!validated.ok) return errorResponse(400, validated.error, "INVALID_REQUEST");

  const { revision, requestId } = validated;

  const priorRequest = await lookupRequestRecord(env, ownerId, requestId);
  if (priorRequest) {
    const replay = checkIdempotentReplay(priorRequest, runId, "purge", revision);
    if (!replay.matched) return replay.response;
    // If a previous purge failed while deleting the backup, finish it now on retry.
    const pendingRow = await lookupRunMeta(env, ownerId, runId);
    if (pendingRow && pendingRow.purging_at !== null) {
      return finishPurgeBackupAndRow(env, ownerId, runId, replay.resultRevision, deleteBackup);
    }
    const body: RunWriteResponse = { revision: replay.resultRevision };
    return jsonResponse(200, body);
  }

  const cutoff = now - RECOVERY_WINDOW_MS;
  const nextRevision = revision + 1;
  let claimed = false;

  try {
    // Allow permanent purge of active runs or recoverable (non-expired) soft-deleted runs.
    // Atomically mark `purging_at`, wipe tracker JSON, and record idempotency in one transaction
    // before touching the separate BACKUPS database.
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE runs
         SET purging_at = ?,
             deleted_at = COALESCE(deleted_at, ?),
             run_json = '{}',
             accepted_hash = NULL,
             revision = ?,
             updated_at = ?,
             last_request_id = ?
         WHERE owner_id = ? AND run_id = ? AND revision = ?
           AND purging_at IS NULL
           AND (deleted_at IS NULL OR deleted_at > ?)`,
      ).bind(now, now, nextRevision, now, requestId, ownerId, runId, revision, cutoff),
      env.DB.prepare(
        `INSERT INTO run_requests
          (owner_id, request_id, run_id, op, expected_revision, result_revision, created_at)
         SELECT owner_id, ?, run_id, 'purge', ?, ?, ?
         FROM runs
         WHERE owner_id = ? AND run_id = ? AND revision = ? AND last_request_id = ?`,
      ).bind(requestId, revision, nextRevision, now, ownerId, runId, nextRevision, requestId),
    ]);

    claimed = (results[0]?.meta?.changes ?? 0) > 0;
  } catch (err) {
    if (isAccountDeletedError(err)) return errorResponse(401, "Account has been deleted.", "ACCOUNT_DELETED");
    if (!isConstraintError(err)) throw err;
  }

  if (claimed) {
    return finishPurgeBackupAndRow(env, ownerId, runId, nextRevision, deleteBackup);
  }

  const racedRequest = await lookupRequestRecord(env, ownerId, requestId);
  if (racedRequest) {
    const replay = checkIdempotentReplay(racedRequest, runId, "purge", revision);
    if (!replay.matched) return replay.response;
    const pendingRow = await lookupRunMeta(env, ownerId, runId);
    if (pendingRow && pendingRow.purging_at !== null) {
      return finishPurgeBackupAndRow(env, ownerId, runId, replay.resultRevision, deleteBackup);
    }
    const body: RunWriteResponse = { revision: replay.resultRevision };
    return jsonResponse(200, body);
  }

  const existing = await lookupRunMeta(env, ownerId, runId);
  if (!existing || existing.purging_at !== null || isExpired(existing.deleted_at, now)) {
    return errorResponse(404, "Run not found.", "RUN_NOT_FOUND");
  }
  return errorResponse(409, "Revision conflict.", "REVISION_CONFLICT", {
    revision: Number(existing.revision),
  });
}
