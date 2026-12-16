// Local-only checks. Sequential by default so builds, Chrome and workerd don't compete for memory.
// Pass --parallel on multi-core CI runners to overlap independent build and browser lanes.
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.chdir(join(import.meta.dir, ".."));
const integrationOnly = process.argv.includes("--integration-only");
const headersOnly = process.argv.includes("--headers-only");
const parallel = process.argv.includes("--parallel");
const modesArg = process.argv.find((arg) => arg.startsWith("--modes="));
const modes = modesArg
  ? modesArg.slice("--modes=".length).split(",").filter(Boolean)
  : ["cloud", "static"];
for (const mode of modes) {
  if (mode !== "cloud" && mode !== "static") {
    throw new Error(`Unsupported build mode: ${mode}`);
  }
}

const hasDemoFixture =
  existsSync("../dist/test-games/renegade-platinum-demo.json") ||
  existsSync("../dist/games/renegade-platinum-demo.json");
if (!existsSync("../dist/games/index.json") || (!integrationOnly && !hasDemoFixture)) {
  throw new Error("Build game data and the test fixture first. See docs/sync-verification.md.");
}
const temp = mkdtempSync(join(tmpdir(), "lockelab-release-"));
const passed: string[] = [];

async function check(
  label: string,
  args: string[],
  env: Record<string, string> = {},
  runtime = process.execPath,
  buffered = false,
) {
  if (!buffered) {
    console.log("\n→ " + label);
    const child = Bun.spawn([runtime, ...args], {
      env: { ...process.env, ...env }, stdout: "inherit", stderr: "inherit",
    });
    if (await child.exited !== 0) throw new Error("Failed release check: " + label);
    passed.push(label);
    return;
  }
  const child = Bun.spawn([runtime, ...args], {
    env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  console.log("\n→ " + label);
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (code !== 0) throw new Error("Failed release check: " + label);
  passed.push(label);
}

function buildMode(mode: string, buffered: boolean) {
  const flag = String(mode === "cloud");
  const out = join(temp, mode);
  return check(
    mode + " production build",
    ["x", "vite", "build", "--outDir", out, "--logLevel", "warn"],
    {
      VITE_CLOUD_ENABLED: flag,
      VITE_BACKUPS_ENABLED: flag,
      VITE_AUTH_PROVIDERS: "google,discord,github",
      // Even accidental test-login configuration must never expose a production PIN form.
      VITE_LOCAL_TEST_LOGIN: "true",
      LOCKELAB_DISPOSABLE_BUILD: "0",
      NODE_ENV: "production",
    },
    process.execPath,
    buffered,
  );
}

function stageArtifacts(mode: string, artifacts: string | undefined) {
  if (!artifacts) return;
  const out = join(temp, mode);
  if (existsSync(join(out, "games/renegade-platinum-demo.json"))) {
    throw new Error("Test fixture in release build");
  }
  cpSync(out, join(artifacts, mode), { recursive: true, force: false, errorOnExist: true });
}

try {
  if (!integrationOnly) {
    await check("App types", ["run", "typecheck"]);
    await check("Worker types", ["run", "typecheck:worker"]);
    await check("Unit and integration tests", ["run", "test"]);
  }
  const artifacts = process.env.LOCKELAB_RELEASE_DIR;

  if (parallel) {
    // Stage 1: overlap synthetic save sweep with Vite production build(s).
    await Promise.all([
      check("Synthetic imports, edits and backups", ["scripts/synthetic_saves.ts"], {}, process.execPath, true),
      ...modes.map((mode) => buildMode(mode, true)),
    ]);
    for (const mode of modes) stageArtifacts(mode, artifacts);

    // Stage 2: run E2E browser suite in parallel with Worker CSP + IndexedDB sync + cloud editor.
    const e2eLane = async () => {
      for (const mode of modes) {
        const e2eFlag = mode === "cloud" ? "--cloud" : "--static-smoke";
        await check(mode + " guest UI and PWA", ["scripts/e2e_verify.ts", e2eFlag], {
          LOCKELAB_E2E_DIST: join(temp, mode),
        }, process.execPath, true);
      }
    };
    const runtimeLane = async () => {
      if (modes.includes("cloud")) {
        const cloudOut = join(temp, "cloud");
        const workerArgs = headersOnly
          ? ["scripts/worker_smoke.mjs", "--headers-only", cloudOut]
          : ["scripts/worker_smoke.mjs", cloudOut];
        await check(
          headersOnly ? "Preview headers and CSP" : "Test preview headers, Worker and two D1 databases",
          workerArgs,
          {},
          "node",
          true,
        );
        await check("Offline browser profiles", ["scripts/sync_devices.ts"], {}, process.execPath, true);
        await check("Live linked save and recovery", ["scripts/cloud_editor_check.ts", cloudOut], {}, process.execPath, true);
      } else {
        await check("Offline browser profiles", ["scripts/sync_devices.ts"], {}, process.execPath, true);
      }
    };
    await Promise.all([e2eLane(), runtimeLane()]);
  } else {
    await check("Synthetic imports, edits and backups", ["scripts/synthetic_saves.ts"]);
    for (const mode of modes) {
      await buildMode(mode, false);
      const e2eFlag = mode === "cloud" ? "--cloud" : "--static-smoke";
      await check(mode + " guest UI and PWA", ["scripts/e2e_verify.ts", e2eFlag], {
        LOCKELAB_E2E_DIST: join(temp, mode),
      });
      stageArtifacts(mode, artifacts);
    }
    if (modes.includes("cloud")) {
      const cloudOut = join(temp, "cloud");
      // Miniflare's dispatchFetch relies on Node's local request dispatcher.
      const workerArgs = headersOnly
        ? ["scripts/worker_smoke.mjs", "--headers-only", cloudOut]
        : ["scripts/worker_smoke.mjs", cloudOut];
      await check(
        headersOnly ? "Preview headers and CSP" : "Test preview headers, Worker and two D1 databases",
        workerArgs,
        {},
        "node",
      );
      await check("Offline browser profiles", ["scripts/sync_devices.ts"]);
      await check("Live linked save and recovery", ["scripts/cloud_editor_check.ts", cloudOut]);
    } else {
      await check("Offline browser profiles", ["scripts/sync_devices.ts"]);
    }
  }
  console.log("\nAll " + passed.length + " local checks passed. Live OAuth, emulator compatibility and hosted resource use still require verification.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
