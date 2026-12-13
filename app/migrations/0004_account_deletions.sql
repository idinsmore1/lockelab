-- Durable queue and race-prevention guards for complete account deletion.
-- Additive migration; safe to apply before deploying dependent Worker code.

CREATE TABLE IF NOT EXISTS account_deletions (
  account_id TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL CHECK (requested_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at > 0),
  completed_at INTEGER
);

-- Partial index for scheduled cleanup of incomplete account deletions.
CREATE INDEX IF NOT EXISTS idx_account_deletions_pending
  ON account_deletions (updated_at)
  WHERE completed_at IS NULL;

-- Partial index for pruning completed deletion tombstones after the grace window.
CREATE INDEX IF NOT EXISTS idx_account_deletions_completed
  ON account_deletions (completed_at)
  WHERE completed_at IS NOT NULL;

-- Index OAuth link/reauth states by account_id so account deletion never scans the table.
CREATE INDEX IF NOT EXISTS idx_auth_oauth_states_account
  ON auth_oauth_states (account_id)
  WHERE account_id IS NOT NULL;

-- Prevent any in-flight request from creating or reviving data for a deleting/deleted account.
CREATE TRIGGER IF NOT EXISTS trg_runs_block_deleted_account_insert
BEFORE INSERT ON runs
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;

CREATE TRIGGER IF NOT EXISTS trg_runs_block_deleted_account_update
BEFORE UPDATE ON runs
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.owner_id)
  AND NEW.purging_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;

CREATE TRIGGER IF NOT EXISTS trg_run_requests_block_deleted_account_insert
BEFORE INSERT ON run_requests
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;

CREATE TRIGGER IF NOT EXISTS trg_auth_sessions_block_deleted_account_insert
BEFORE INSERT ON auth_sessions
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.account_id)
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;

CREATE TRIGGER IF NOT EXISTS trg_auth_identities_block_deleted_account_insert
BEFORE INSERT ON auth_identities
WHEN EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.account_id)
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;

CREATE TRIGGER IF NOT EXISTS trg_auth_oauth_states_block_deleted_account_insert
BEFORE INSERT ON auth_oauth_states
WHEN NEW.account_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM account_deletions WHERE account_id = NEW.account_id)
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_DELETED');
END;
