// Generate a branch-specific config beside wrangler.jsonc so all relative paths still resolve.
// Other named previews keep the disabled defaults in the checked-in config.
import { readFileSync, writeFileSync } from "node:fs";
import { deepStrictEqual, ok } from "node:assert/strict";

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
const target = process.argv[2];
const dev = target === "dev";
const test = target === "test";
const production = process.argv[2] === "main";
ok(dev || test || production, "Unknown deployment target");
ok(config.name === "lockelab" && config.assets.directory === "./dist");
const preview = config.previews.d1_databases;
deepStrictEqual(preview, config.env.preview.d1_databases, "Deployment and migration targets differ");
const ids = new Set();
for (const [dbs, suffix] of [[preview, "-preview"], [config.env.test.d1_databases, "-test"], [config.d1_databases, ""]]) {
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
  const enabled = String(dev || process.env.LOCKELAB_TEST_CLOUD_ENABLED === "true");
  // Wrangler preview reads previews, while d1 migrations apply reads env.preview.
  const databases = test ? config.env.test.d1_databases : preview;
  config.previews.d1_databases = config.env.preview.d1_databases = databases;
  const offset = test ? 20 : 10;
  config.previews.ratelimits = config.ratelimits.map(binding => ({
    ...binding, namespace_id: String(Number(binding.namespace_id) + offset),
  }));
  config.previews.vars = {
    CLOUD_ENABLED: enabled, AUTH_ENABLED: enabled, WRITES_ENABLED: enabled,
    BACKUPS_ENABLED: enabled, APP_ORIGIN: `https://${target}.lockelab.app`,
  };
  // Build-specific preview aliases inherit the wider dev policy. Serve test only
  // at its owner-protected origin, including static files and SPA navigation.
  if (test) {
    config.assets.run_worker_first = true;
    config.previews.vars.RESTRICT_TO_APP_ORIGIN = "true";
  }
  writeFileSync(`wrangler.${target}.generated.json`, JSON.stringify(config, null, 2));
} else {
  ok(config.vars.CLOUD_ENABLED === "true" && config.vars.AUTH_ENABLED === "true" &&
    config.vars.WRITES_ENABLED === "true" && config.vars.RESTRICT_TO_APP_ORIGIN === "true" &&
    config.vars.APP_ORIGIN === "https://lockelab.app" && config.vars.BACKUPS_ENABLED === process.env.VITE_BACKUPS_ENABLED,
    "Provision the production Worker and align its flags before enabling cloud deployment");
}
