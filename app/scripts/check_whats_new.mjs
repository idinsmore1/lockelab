import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const pkgPath = path.join(repoRoot, "app/package.json");
const whatsNewPath = path.join(repoRoot, "app/src/data/whatsNew.ts");

const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const pkgVersion = String(pkg.version ?? "").trim();

const whatsNewSrc = readFileSync(whatsNewPath, "utf8");
const releasesMatch = whatsNewSrc.match(
  /export\s+const\s+WHATS_NEW_RELEASES[\s\S]*?=\s*\[([\s\S]*?)\n\];/,
);
const firstVersionMatch = releasesMatch?.[1]?.match(/version:\s*["']([^"']+)["']/);
const whatsNewVersion = firstVersionMatch?.[1]?.trim() ?? null;

const strict = process.argv.includes("--strict");
const prBody = process.env.PR_BODY ?? "";
const skipRequested =
  process.env.SKIP_WHATS_NEW === "1" || /\[skip whats-new\]/i.test(prBody);

function writeSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n`, "utf8");
}

if (!pkgVersion) {
  console.error("::error::Could not read version from app/package.json");
  process.exit(1);
}

if (!whatsNewVersion) {
  console.error("::error::Could not find latest release version in app/src/data/whatsNew.ts");
  process.exit(1);
}

if (whatsNewVersion === pkgVersion) {
  const msg = `What's New entry matches app/package.json (v${pkgVersion}).`;
  console.log(`✓ ${msg}`);
  writeSummary(`### What's New Check\n\n- ✅ ${msg}`);
  process.exit(0);
}

if (skipRequested) {
  const msg = `Skipping What's New check for v${pkgVersion} (latest entry remains v${whatsNewVersion}).`;
  console.log(`↷ ${msg}`);
  writeSummary(`### What's New Check\n\n- ⏭️ ${msg}`);
  process.exit(0);
}

const guidance = [
  `app/package.json is v${pkgVersion}, but app/src/data/whatsNew.ts is still at v${whatsNewVersion}.`,
  `Add a curated v${pkgVersion} entry at the top of WHATS_NEW_RELEASES in app/src/data/whatsNew.ts before merging,`,
  `or add "[skip whats-new]" to the PR description if this is a minor patch that should not show a popup.`,
].join(" ");

if (strict) {
  console.error(`::error file=app/src/data/whatsNew.ts::${guidance}`);
  writeSummary(
    [
      `### What's New Check`,
      ``,
      `- ❌ **Missing release notes for \`v${pkgVersion}\`** (current latest in \`app/src/data/whatsNew.ts\`: \`v${whatsNewVersion}\`).`,
      `- Prepend a user-facing \`v${pkgVersion}\` entry to \`WHATS_NEW_RELEASES\` in \`app/src/data/whatsNew.ts\`.`,
      `- For minor hotfixes that shouldn't pop up the modal, add \`[skip whats-new]\` to the PR description.`,
    ].join("\n"),
  );
  process.exit(1);
}

console.warn(`::warning file=app/src/data/whatsNew.ts::${guidance}`);
writeSummary(`### What's New Check\n\n- ⚠️ ${guidance}`);
