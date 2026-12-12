// bun scripts/backup_capacity.ts — offline synthetic SQLite page allocation probe.
// One bounded sample at a time. Never touch a deployed D1 or read player files.
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const folder = join(import.meta.dir, "../backup-migrations");
const schema = readdirSync(folder).filter(name => name.endsWith(".sql")).sort()
  .map(name => readFileSync(join(folder, name), "utf8")).join("\n");

for (const size of [512, 2048, 4100, 16384, 32768, 32769, 131072, 524410]) {
  const db = new Database(":memory:");
  try {
    db.exec(schema);
    const pages = () => (db.query("SELECT page_count * page_size AS bytes FROM pragma_page_count, pragma_page_size").get() as {bytes:number}).bytes;
    const initial = pages();
    const count = Math.min(1024, Math.floor(8388608 / size));
    const insert = db.prepare(`INSERT INTO run_backups
      (owner_id,run_id,revision,file_name,format,encoding,original_bytes,stored_bytes,sha256,uploaded_at,data)
      VALUES (?,?,1,'Pokemon Platinum.dsv','dsv','gzip',524410,?, ?, ?, zeroblob(?))`);
    const revision = db.prepare("INSERT INTO backup_revisions (owner_id,run_id,last_revision,updated_at) VALUES (?,?,1,?)");
    const now = Date.now();
    for (let i = 0; i < count; i++) {
      const owner = crypto.randomUUID(), run = crypto.randomUUID();
      insert.run(owner, run, size, "0".repeat(64), now, size);
      revision.run(owner, run, now);
    }
    const total = (db.query("SELECT total_bytes FROM backup_global_usage").get() as {total_bytes:number}).total_bytes;
    if (total !== size * count) throw new Error("Global quota counter mismatch");
    const allocated = pages() - initial;
    console.log({ size, count, total, allocated, overheadPercent: Math.round(100 * (allocated / total - 1)) });
  } finally { db.close(); }
}

// Make a near-full pool without allocating hundreds of megabytes.
const db = new Database(":memory:");
try {
  db.exec(schema);
  db.exec("UPDATE backup_global_usage SET total_bytes = 399998000 WHERE id = 1");
  const insert = db.prepare(`INSERT INTO run_backups
    (owner_id,run_id,revision,file_name,format,encoding,original_bytes,stored_bytes,sha256,uploaded_at,data)
    VALUES ('a','r',1,'red.sav','sav','gzip',32768,512,?,1,zeroblob(512))`);
  try {
    insert.run("a".repeat(64));
    throw new Error("Headroom guard did not fire");
  } catch (e) {
    if (!(e instanceof Error && e.message.includes("GLOBAL_QUOTA_EXCEEDED"))) throw e;
  }
  if (db.query("SELECT * FROM backup_account_usage").get()) throw new Error("Quota failure left a partial write");
  db.exec("UPDATE backup_global_usage SET total_bytes = 0 WHERE id = 1");
  insert.run("b".repeat(64));
  db.exec("DELETE FROM run_backups");
  const row = db.query("SELECT reserved FROM backup_overhead WHERE id=1").get() as {reserved:number};
  if (row.reserved !== 0) throw new Error("Overhead reservation leaked");
} finally { db.close(); }
