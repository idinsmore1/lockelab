-- LockeLab Phase 8: Separate D1 database schema for compressed emulator save backups.
-- Enforces atomic per-account (2 MiB) and global (400 MB) storage budgets,
-- O(1) usage counters without table scans, and monotonic revision watermarks
-- to reject stale retries even after backup removal.

CREATE TABLE IF NOT EXISTS backup_global_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total_bytes INTEGER NOT NULL DEFAULT 0 CHECK (total_bytes >= 0 AND total_bytes <= 400000000)
);

INSERT OR IGNORE INTO backup_global_usage (id, total_bytes) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS backup_account_usage (
  owner_id TEXT PRIMARY KEY,
  used_bytes INTEGER NOT NULL DEFAULT 0 CHECK (used_bytes >= 0 AND used_bytes <= 2097152)
);

CREATE TABLE IF NOT EXISTS backup_revisions (
  owner_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  last_revision INTEGER NOT NULL CHECK (last_revision >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, run_id)
);

CREATE TABLE IF NOT EXISTS run_backups (
  owner_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  file_name TEXT NOT NULL,
  format TEXT NOT NULL,
  encoding TEXT NOT NULL CHECK (encoding IN ('gzip', 'identity')),
  original_bytes INTEGER NOT NULL CHECK (original_bytes > 0 AND original_bytes <= 528384),
  stored_bytes INTEGER NOT NULL CHECK (stored_bytes > 0 AND stored_bytes <= 528384),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  uploaded_at INTEGER NOT NULL,
  data BLOB NOT NULL CHECK (length(data) = stored_bytes),
  PRIMARY KEY (owner_id, run_id)
);

-- Explicit quota error signals before CHECK constraints so the Worker can
-- distinguish account vs global limit exhaustion cleanly and roll back atomically.
CREATE TRIGGER IF NOT EXISTS trg_backup_account_usage_limit_ins
BEFORE INSERT ON backup_account_usage
WHEN NEW.used_bytes > 2097152
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_QUOTA_EXCEEDED');
END;

CREATE TRIGGER IF NOT EXISTS trg_backup_account_usage_limit_upd
BEFORE UPDATE ON backup_account_usage
WHEN NEW.used_bytes > 2097152
BEGIN
  SELECT RAISE(ABORT, 'ACCOUNT_QUOTA_EXCEEDED');
END;

CREATE TRIGGER IF NOT EXISTS trg_backup_global_usage_limit_upd
BEFORE UPDATE ON backup_global_usage
WHEN NEW.total_bytes > 400000000
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_QUOTA_EXCEEDED');
END;

-- Revision watermark monotonicity: DELETE or PUT can never move last_revision backward.
CREATE TRIGGER IF NOT EXISTS trg_backup_revisions_monotonic
BEFORE UPDATE ON backup_revisions
WHEN NEW.last_revision < OLD.last_revision
BEGIN
  SELECT RAISE(ABORT, 'STALE_REVISION');
END;

-- Prevent stale PUTs (including retries after DELETE) from inserting or overwriting
-- a backup with an equal or older revision.
CREATE TRIGGER IF NOT EXISTS trg_run_backups_before_insert
BEFORE INSERT ON run_backups
WHEN EXISTS (
  SELECT 1 FROM backup_revisions
  WHERE owner_id = NEW.owner_id
    AND run_id = NEW.run_id
    AND last_revision >= NEW.revision
)
BEGIN
  SELECT RAISE(ABORT, 'STALE_REVISION');
END;

CREATE TRIGGER IF NOT EXISTS trg_run_backups_before_update
BEFORE UPDATE ON run_backups
WHEN NEW.revision <= OLD.revision
  OR EXISTS (
    SELECT 1 FROM backup_revisions
    WHERE owner_id = NEW.owner_id
      AND run_id = NEW.run_id
      AND last_revision >= NEW.revision
  )
BEGIN
  SELECT RAISE(ABORT, 'STALE_REVISION');
END;

-- Atomic O(1) quota counter maintenance driven directly from committed row changes.
CREATE TRIGGER IF NOT EXISTS trg_run_backups_after_insert
AFTER INSERT ON run_backups
BEGIN
  INSERT INTO backup_account_usage (owner_id, used_bytes)
  VALUES (NEW.owner_id, NEW.stored_bytes)
  ON CONFLICT(owner_id) DO UPDATE SET used_bytes = used_bytes + NEW.stored_bytes;

  UPDATE backup_global_usage
  SET total_bytes = total_bytes + NEW.stored_bytes
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_run_backups_after_update
AFTER UPDATE OF stored_bytes ON run_backups
BEGIN
  INSERT INTO backup_account_usage (owner_id, used_bytes)
  VALUES (NEW.owner_id, NEW.stored_bytes)
  ON CONFLICT(owner_id) DO UPDATE SET used_bytes = used_bytes - OLD.stored_bytes + NEW.stored_bytes;

  UPDATE backup_global_usage
  SET total_bytes = total_bytes - OLD.stored_bytes + NEW.stored_bytes
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_run_backups_after_delete
AFTER DELETE ON run_backups
BEGIN
  UPDATE backup_account_usage
  SET used_bytes = used_bytes - OLD.stored_bytes
  WHERE owner_id = OLD.owner_id;

  DELETE FROM backup_account_usage
  WHERE owner_id = OLD.owner_id AND used_bytes = 0;

  UPDATE backup_global_usage
  SET total_bytes = total_bytes - OLD.stored_bytes
  WHERE id = 1;
END;
