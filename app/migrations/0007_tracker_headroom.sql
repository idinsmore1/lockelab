-- Count stored UTF-8 or compressed bytes, plus room for indexes and page slack.
-- Keep 200 MB of the Free database outside the run budget for auth, request
-- history and other overhead. Existing over-budget databases may still shrink.
CREATE TABLE IF NOT EXISTS tracker_global_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total_bytes INTEGER NOT NULL CHECK (total_bytes >= 0)
);
INSERT OR IGNORE INTO tracker_global_usage (id, total_bytes)
SELECT 1, COALESCE(SUM(length(CAST(run_json AS BLOB)) + 4096), 0) FROM runs;

CREATE TRIGGER IF NOT EXISTS tracker_global_insert AFTER INSERT ON runs BEGIN
  UPDATE tracker_global_usage
  SET total_bytes = total_bytes + length(CAST(NEW.run_json AS BLOB)) + 4096 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS tracker_global_update AFTER UPDATE OF run_json ON runs
WHEN length(CAST(NEW.run_json AS BLOB)) <> length(CAST(OLD.run_json AS BLOB))
BEGIN
  UPDATE tracker_global_usage
  SET total_bytes = total_bytes + length(CAST(NEW.run_json AS BLOB)) - length(CAST(OLD.run_json AS BLOB))
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS tracker_global_delete AFTER DELETE ON runs BEGIN
  UPDATE tracker_global_usage
  SET total_bytes = total_bytes - length(CAST(OLD.run_json AS BLOB)) - 4096 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS tracker_global_limit BEFORE UPDATE ON tracker_global_usage
WHEN NEW.total_bytes > 300000000 AND NEW.total_bytes > OLD.total_bytes
BEGIN
  SELECT RAISE(ABORT, 'CLOUD_STORAGE_FULL');
END;
