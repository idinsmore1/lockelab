-- Keep the 4 MiB quota in uncompressed UTF-8 bytes. Existing TEXT is unchanged.
-- BLOBs start with gz1: followed by the six ASCII digits of the original byte count.
-- Older writers and purge jobs can still replace either format with plain TEXT.
DROP TRIGGER IF EXISTS tracker_budget_insert;
DROP TRIGGER IF EXISTS tracker_budget_update;
DROP TRIGGER IF EXISTS tracker_budget_delete;

CREATE TRIGGER tracker_budget_insert AFTER INSERT ON runs BEGIN
  INSERT INTO tracker_usage (owner_id, bytes, runs)
  VALUES (NEW.owner_id,
    iif(typeof(NEW.run_json) = 'blob', CAST(substr(NEW.run_json, 5, 6) AS INTEGER), length(CAST(NEW.run_json AS BLOB))), 1)
  ON CONFLICT(owner_id) DO UPDATE SET bytes = bytes + excluded.bytes, runs = runs + 1;
END;

-- Skip the counter write entirely for edits of equal logical size.
CREATE TRIGGER tracker_budget_update AFTER UPDATE OF run_json ON runs
WHEN iif(typeof(OLD.run_json) = 'blob', CAST(substr(OLD.run_json, 5, 6) AS INTEGER), length(CAST(OLD.run_json AS BLOB)))
  <> iif(typeof(NEW.run_json) = 'blob', CAST(substr(NEW.run_json, 5, 6) AS INTEGER), length(CAST(NEW.run_json AS BLOB)))
BEGIN
  UPDATE tracker_usage SET bytes = bytes
    - iif(typeof(OLD.run_json) = 'blob', CAST(substr(OLD.run_json, 5, 6) AS INTEGER), length(CAST(OLD.run_json AS BLOB)))
    + iif(typeof(NEW.run_json) = 'blob', CAST(substr(NEW.run_json, 5, 6) AS INTEGER), length(CAST(NEW.run_json AS BLOB)))
  WHERE owner_id = NEW.owner_id;
END;

CREATE TRIGGER tracker_budget_delete AFTER DELETE ON runs BEGIN
  UPDATE tracker_usage SET bytes = bytes
    - iif(typeof(OLD.run_json) = 'blob', CAST(substr(OLD.run_json, 5, 6) AS INTEGER), length(CAST(OLD.run_json AS BLOB))),
    runs = runs - 1
  WHERE owner_id = OLD.owner_id;
  DELETE FROM tracker_usage WHERE owner_id = OLD.owner_id AND runs = 0;
END;
