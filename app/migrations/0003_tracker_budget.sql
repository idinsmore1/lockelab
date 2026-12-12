-- Bound the total tracker JSON a device can pull and merge per account.
-- Deleted runs remain charged until purged. Emulator bytes have their own budget.
CREATE TABLE IF NOT EXISTS tracker_usage (
  owner_id TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  runs INTEGER NOT NULL CHECK (runs >= 0)
);
INSERT OR IGNORE INTO tracker_usage (owner_id, bytes, runs)
SELECT owner_id, SUM(length(CAST(run_json AS BLOB))), count(*) FROM runs GROUP BY owner_id;

CREATE TRIGGER IF NOT EXISTS tracker_budget_insert AFTER INSERT ON runs BEGIN
  INSERT INTO tracker_usage (owner_id, bytes, runs)
  VALUES (NEW.owner_id, length(CAST(NEW.run_json AS BLOB)), 1)
  ON CONFLICT(owner_id) DO UPDATE SET bytes = bytes + excluded.bytes, runs = runs + 1;
END;
CREATE TRIGGER IF NOT EXISTS tracker_budget_update AFTER UPDATE OF run_json ON runs BEGIN
  UPDATE tracker_usage SET bytes = bytes - length(CAST(OLD.run_json AS BLOB)) + length(CAST(NEW.run_json AS BLOB))
  WHERE owner_id = NEW.owner_id;
END;
CREATE TRIGGER IF NOT EXISTS tracker_budget_delete AFTER DELETE ON runs BEGIN
  UPDATE tracker_usage SET bytes = bytes - length(CAST(OLD.run_json AS BLOB)), runs = runs - 1
  WHERE owner_id = OLD.owner_id;
  DELETE FROM tracker_usage WHERE owner_id = OLD.owner_id AND runs = 0;
END;
CREATE TRIGGER IF NOT EXISTS tracker_budget_limit BEFORE UPDATE ON tracker_usage
WHEN (NEW.bytes > 4194304 AND NEW.bytes > OLD.bytes) OR (NEW.runs > 200 AND NEW.runs > OLD.runs)
BEGIN
  SELECT RAISE(ABORT, 'TRACKER_CAPACITY');
END;
