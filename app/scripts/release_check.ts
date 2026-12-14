// Local-only checks. Sequential so builds, Chrome and workerd don't compete for memory.
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.chdir(join(import.meta.dir, ".."));
const integrationOnly = process.argv.includes("--integration-only");
if (!existsSync("../dist/games/index.json") ||
    (!integrationOnly && !existsSync("../dist/games/renegade-platinum-demo.json"))) {
  throw new Error("Build game data and the test fixture first. See docs/sync-verification.md.");
}
const temp = mkdtempSync(join(tmpdir(), "lockelab-release-"));
const passed: string[] = [];

async function check(label: string, args: string[], env: Record<string, string> = {}, runtime = process.execPath) {
  console.log("\n→ " + label);
  const child = Bun.spawn([runtime, ...args], {
    env: { ...process.env, ...env }, stdout: "inherit", stderr: "inherit",
  });
  if (await child.exited !== 0) throw new Error("Failed release check: " + label);
  passed.push(label);
}

try {
  if (!integrationOnly) {
    await check("App types", ["run", "typecheck"]);
    await check("Worker types", ["run", "typecheck:worker"]);
    await check("Unit and integration tests", ["run", "test"]);
  }
  await check("Synthetic imports, edits and backups", ["scripts/synthetic_saves.ts"]);
  const artifacts = process.env.LOCKELAB_RELEASE_DIR;
  for (const mode of ["static", "cloud"]) {
    const flag = String(mode === "cloud");
    const out = join(temp, mode);
    await check(mode + " production build", ["x", "vite", "build", "--outDir", out, "--logLevel", "warn"], {
      VITE_CLOUD_ENABLED: flag, VITE_BACKUPS_ENABLED: flag, VITE_AUTH_PROVIDERS: "google,discord,github",
      // Even accidental test-login configuration must never expose a production PIN form.
      VITE_LOCAL_TEST_LOGIN: "true", LOCKELAB_DISPOSABLE_BUILD: "0", NODE_ENV: "production",
    });
    await check(mode + " guest UI and PWA", ["scripts/e2e_verify.ts", "--" + mode], { LOCKELAB_E2E_DIST: out });
    if (artifacts) {
      if (existsSync(join(out, "games/renegade-platinum-demo.json"))) throw new Error("Test fixture in release build");
      cpSync(out, join(artifacts, mode), { recursive: true, force: false, errorOnExist: true });
    }
  }
  await check("Backup quota and allocation", ["scripts/backup_capacity.ts"]);
  // Miniflare's dispatchFetch relies on Node's local request dispatcher.
  await check("Test preview headers, Worker and two D1 databases", ["scripts/worker_smoke.mjs", join(temp, "cloud")], {}, "node");
  await check("Offline browser profiles", ["scripts/sync_devices.ts"]);
  await check("Live linked save and recovery", ["scripts/dev_cloud_smoke.mjs", "--editor"]);
  console.log("\nAll " + passed.length + " local checks passed. Live OAuth, emulator compatibility and hosted resource use still require verification.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
