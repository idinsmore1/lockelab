-- Preserve the 2 MiB payload allowance, but bound page reservations for tiny
-- files. AFTER INSERT lets replacements work even for existing larger collections.
-- The owner/run primary key bounds the check to at most 33 index entries.
CREATE TRIGGER IF NOT EXISTS backup_file_limit AFTER INSERT ON run_backups
WHEN EXISTS (SELECT 1 FROM run_backups WHERE owner_id = NEW.owner_id LIMIT 1 OFFSET 32)
BEGIN
  SELECT RAISE(ABORT, 'BACKUP_FILE_LIMIT');
END;

-- Walk file metadata by rowid without a new per-upload index or a full scan.
CREATE TABLE IF NOT EXISTS backup_sweep (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_row INTEGER NOT NULL
);
INSERT OR IGNORE INTO backup_sweep (id, last_row) VALUES (1, 0);
