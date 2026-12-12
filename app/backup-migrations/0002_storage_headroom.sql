-- Payload size alone misses SQLite page slack, indexes and retained revision keys.
-- Reserve one page per live file and 512 bytes per watermark. Keep account
-- allowances byte-exact. A single migration-time count seeds populated previews.
CREATE TABLE IF NOT EXISTS backup_overhead (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  reserved INTEGER NOT NULL CHECK (reserved >= 0)
);
INSERT OR IGNORE INTO backup_overhead (id, reserved)
SELECT 1, 4096 * (SELECT count(*) FROM run_backups) + 512 * (SELECT count(*) FROM backup_revisions);

CREATE TRIGGER IF NOT EXISTS backup_reserve_file AFTER INSERT ON run_backups BEGIN
  UPDATE backup_overhead SET reserved = reserved + 4096 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS backup_release_file AFTER DELETE ON run_backups BEGIN
  UPDATE backup_overhead SET reserved = reserved - 4096 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS backup_reserve_key AFTER INSERT ON backup_revisions BEGIN
  UPDATE backup_overhead SET reserved = reserved + 512 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS backup_release_key AFTER DELETE ON backup_revisions BEGIN
  UPDATE backup_overhead SET reserved = reserved - 512 WHERE id = 1;
END;

-- Check both directions so correctness doesn't depend on trigger execution order.
CREATE TRIGGER IF NOT EXISTS backup_limit_reserved BEFORE UPDATE ON backup_overhead
WHEN NEW.reserved > OLD.reserved AND NEW.reserved + (SELECT total_bytes FROM backup_global_usage WHERE id = 1) > 400000000
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_QUOTA_EXCEEDED');
END;
CREATE TRIGGER IF NOT EXISTS backup_limit_payload BEFORE UPDATE ON backup_global_usage
WHEN NEW.total_bytes > OLD.total_bytes AND NEW.total_bytes + (SELECT reserved FROM backup_overhead WHERE id = 1) > 400000000
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_QUOTA_EXCEEDED');
END;
