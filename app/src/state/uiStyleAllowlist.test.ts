import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.resolve(__dirname, "..");

/**
 * Explicit allowlist of production files permitted to call `useUiStyle()` or `useIsLab()`
 * for structural JSX chrome or style-aware metadata previews (ADR 0001 & Spec #56 §1):
 * 1. Settings store definition itself (`src/state/settingsStore.tsx`)
 * 2. App shell chrome (`TopBar`, `TabBar`, `OmnisearchModal`, `MobileOmniPillDock`, `MobileTabSwitcherSheet`)
 * 3. Settings metadata/previews (`SettingsDrawer`)
 * 4. Flagship structural chrome headers where DOM layout genuinely differs
 *    (`RunWorkspaceHeader`, `RunView`, `BossesView`, `BossesSection`, `RosterView`,
 *     `DamageCalcWorkspace`, `CalcCompactFieldBar`, `PokemonView`, `EvolutionTree`,
 *     `SaveEditorWorkspace`)
 *
 * Secondary views (`LocationView`, `TrainerView`, `ReferenceViews`, `HallOfFameView`,
 * `NewTabView`), `ModalShell`, and shared `ui.tsx` primitives MUST NEVER appear here.
 */
export const UI_STYLE_BRANCHING_ALLOWLIST = new Set<string>([
  "state/settingsStore.tsx",
  // 1. App shell chrome
  "components/TopBar.tsx",
  "components/TabBar.tsx",
  "components/OmnisearchModal.tsx",
  "components/MobileOmniPillDock.tsx",
  "components/MobileTabSwitcherSheet.tsx",
  // 2. Settings metadata & previews
  "components/SettingsDrawer.tsx",
  // 3. Approved flagship structural chrome
  "components/RunWorkspaceHeader.tsx",
  "views/RunView.tsx",
  "views/BossesView.tsx",
  "components/BossesSection.tsx",
  "views/RosterView.tsx",
  "components/DamageCalcWorkspace.tsx",
  "components/CalcCompactFieldBar.tsx",
  "views/PokemonView.tsx",
  "components/EvolutionTree.tsx",
  "components/SaveEditorWorkspace.tsx",
]);

const FORBIDDEN_SINGLE_JSX_FILES = [
  "components/ui.tsx",
  "components/ModalShell.tsx",
  "components/SaveSyncReviewModal.tsx",
  "views/LocationView.tsx",
  "views/TrainerView.tsx",
  "views/ReferenceViews.tsx",
  "views/HallOfFameView.tsx",
  "views/NewTabView.tsx",
];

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

describe("useUiStyle() / useIsLab() JSX branching allowlist guard (ADR 0001)", () => {
  it("keeps secondary views, ModalShell, and ui.tsx primitives excluded from the branching allowlist", () => {
    for (const forbidden of FORBIDDEN_SINGLE_JSX_FILES) {
      expect(UI_STYLE_BRANCHING_ALLOWLIST.has(forbidden)).toBe(false);
    }
  });

  it("forbids useUiStyle() or useIsLab() outside the approved chrome & flagship allowlist", () => {
    const hookRe = /\b(?:useUiStyle|useIsLab)\b/;
    const violations: string[] = [];

    for (const file of walkSourceFiles(SRC_DIR)) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join("/");
      const content = readFileSync(file, "utf8");
      if (hookRe.test(content) && !UI_STYLE_BRANCHING_ALLOWLIST.has(rel)) {
        violations.push(rel);
      }
    }

    expect(
      violations,
      `Unauthorized useUiStyle()/useIsLab() branching found in: ${violations.join(", ")}. Migrate to .ce-* @layer components primitives or lab:* CSS utilities instead.`,
    ).toEqual([]);
  });
});
