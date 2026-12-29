import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.resolve(__dirname, "..");

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkSourceFiles(full));
    } else if (
      (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx")
    ) {
      results.push(full);
    }
  }
  return results;
}

describe("Single UI style guard (Original removed)", () => {
  it("forbids reintroducing useUiStyle(), useIsLab(), or uiStyle branching in production code", () => {
    const hookRe = /\b(?:useUiStyle|useIsLab|uiStyle)\b/;
    const violations: string[] = [];

    for (const file of walkSourceFiles(SRC_DIR)) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      const content = readFileSync(file, "utf8");
      if (hookRe.test(content)) {
        violations.push(rel);
      }
    }

    expect(
      violations,
      `Found removed UI style branching in: ${violations.join(", ")}. LockeLab uses a single unified UI style.`,
    ).toEqual([]);
  });
});
