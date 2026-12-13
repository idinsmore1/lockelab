import { readFileSync, readdirSync } from "node:fs";

export async function migrateLocal(db, files) {
  for (const [folder, binding] of [["migrations",db],["backup-migrations",files]]) {
    for (const name of readdirSync(folder).filter(f => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(folder + "/" + name,"utf8").replace(/--[^\n]*/g,"");
      const statements = sql.match(/CREATE TRIGGER[\s\S]*?END;|(?:CREATE|INSERT|ALTER|DROP TRIGGER)[\s\S]*?;/gi);
      await binding.batch(statements.map(s => binding.prepare(s)));
    }
  }
}
