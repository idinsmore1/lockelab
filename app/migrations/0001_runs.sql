-- Main D1 database schema for synced Nuzlocke runs, idempotent writes, and deferred purge cleanup.
-- Additive migration; safe to apply before deploying dependent Worker code.

CREATE TABLE IF NOT EXISTS runs (
  owner_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  run_json TEXT NOT NULL,
  accepted_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  purging_at INTEGER,
  last_request_id TEXT NOT NULL,
  PRIMARY KEY (owner_id, run_id)
);

-- Covering index for per-account listing (GET /api/runs) without sorting or reading run_json.
CREATE INDEX IF NOT EXISTS idx_runs_owner_listing
  ON runs (owner_id, purging_at, run_id, revision, deleted_at, accepted_hash);

-- Partial index for scheduled cleanup of expired soft-deleted runs (0 rows read when none exist).
CREATE INDEX IF NOT EXISTS idx_runs_cleanup_deleted
  ON runs (deleted_at)
  WHERE deleted_at IS NOT NULL AND purging_at IS NULL;

-- Partial index for scheduled retries of pending permanent purges across DB and BACKUPS.
CREATE INDEX IF NOT EXISTS idx_runs_cleanup_purging
  ON runs (purging_at)
  WHERE purging_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS run_requests (
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('put', 'delete', 'restore', 'purge')),
  payload_hash TEXT,
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  result_revision INTEGER NOT NULL CHECK (result_revision >= 1),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, request_id)
);

-- Supports bounded batched pruning of expired idempotency entries.
CREATE INDEX IF NOT EXISTS idx_run_requests_created_at
  ON run_requests (created_at);
