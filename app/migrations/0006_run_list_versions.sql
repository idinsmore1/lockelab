-- One point lookup replaces a listing only when there is more than one run.
-- Rotate an opaque token even for same-size edits and same-millisecond writes.
CREATE TABLE IF NOT EXISTS run_list_versions (
  owner_id TEXT PRIMARY KEY,
  token TEXT NOT NULL
) WITHOUT ROWID;

INSERT OR IGNORE INTO run_list_versions (owner_id, token)
SELECT owner_id, hex(randomblob(16)) FROM tracker_usage WHERE runs >= 2;

-- The existing quota triggers update the count on insert and physical delete.
CREATE TRIGGER IF NOT EXISTS run_list_count AFTER UPDATE OF runs ON tracker_usage
WHEN NEW.runs >= 2
BEGIN
  INSERT INTO run_list_versions (owner_id, token) VALUES (NEW.owner_id, hex(randomblob(16)))
  ON CONFLICT(owner_id) DO UPDATE SET token = excluded.token;
END;

CREATE TRIGGER IF NOT EXISTS run_list_shrink AFTER UPDATE OF runs ON tracker_usage
WHEN NEW.runs = 1
BEGIN
  DELETE FROM run_list_versions WHERE owner_id = NEW.owner_id;
END;

CREATE TRIGGER IF NOT EXISTS run_list_remove AFTER DELETE ON tracker_usage BEGIN
  DELETE FROM run_list_versions WHERE owner_id = OLD.owner_id;
END;

CREATE TRIGGER IF NOT EXISTS run_list_edit
AFTER UPDATE OF revision, deleted_at, purging_at, accepted_hash ON runs
WHEN OLD.revision <> NEW.revision OR OLD.deleted_at IS NOT NEW.deleted_at
  OR (OLD.purging_at IS NULL) <> (NEW.purging_at IS NULL)
  OR OLD.accepted_hash IS NOT NEW.accepted_hash
BEGIN
  UPDATE run_list_versions SET token = hex(randomblob(16)) WHERE owner_id = NEW.owner_id;
END;
