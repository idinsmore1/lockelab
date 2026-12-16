// Generate a branch-specific config beside wrangler.jsonc so all relative paths still resolve.
// Other named previews keep the disabled defaults in the checked-in config.
import { readFileSync, writeFileSync } from "node:fs";
import { deepStrictEqual, ok } from "node:assert/strict";

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
const target = process.argv[2];
const dev = target === "dev";
const production = target === "main";
ok(dev || production, "Unknown deployment target");
ok(config.name === "lockelab" && config.assets.directory === "./dist");
const preview = config.previews.d1_databases;
deepStrictEqual(preview, config.env.preview.d1_databases, "Deployment and migration targets differ");
const ids = new Set();
for (const [dbs, suffix] of [[preview, "-preview"], [config.d1_databases, ""]]) {
  ok(dbs.length === 2);
  for (const [binding, name, dir] of [["DB", "lockelab-db", "./migrations"], ["BACKUPS", "lockelab-backups", "./backup-migrations"]]) {
    const db = dbs.find(d => d.binding === binding);
    ok(db?.database_name === name + suffix && db.migrations_dir === dir, "Unexpected D1 target for " + binding);
    if (!db.database_id && !suffix && !production) continue;
    ok(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(db.database_id) && !ids.has(db.database_id),
      "Missing, invalid or shared D1 ID for " + db.database_name);
    ids.add(db.database_id);
  }
}
if (!production) {
  // Wrangler preview reads previews, while d1 migrations apply reads env.preview.
  config.previews.d1_databases = config.env.preview.d1_databases = preview;
  config.previews.ratelimits = config.ratelimits.map(binding => ({
    ...binding, namespace_id: String(Number(binding.namespace_id) + 10),
  }));
  config.previews.vars = {
    CLOUD_ENABLED: "true", AUTH_ENABLED: "true", WRITES_ENABLED: "true",
    BACKUPS_ENABLED: "true", APP_ORIGIN: `https://${target}.lockelab.app`,
  };
  writeFileSync(`wrangler.${target}.generated.json`, JSON.stringify(config, null, 2));
} else {
  ok(config.vars.CLOUD_ENABLED === "true" && config.vars.AUTH_ENABLED === "true" &&
    config.vars.WRITES_ENABLED === "true" && config.vars.RESTRICT_TO_APP_ORIGIN === "true" &&
    config.vars.APP_ORIGIN === "https://lockelab.app" && config.vars.BACKUPS_ENABLED === process.env.VITE_BACKUPS_ENABLED,
    "Provision the production Worker and align its flags before enabling cloud deployment");
}
