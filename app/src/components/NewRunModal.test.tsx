import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GameCatalog, GameCatalogEntry } from "../types/bundle";
import { NewRunModal } from "./NewRunModal";

function loadCompiledCatalog(): GameCatalogEntry[] {
  const indexPath = path.resolve(__dirname, "../../../dist/games/index.json");
  return (JSON.parse(readFileSync(indexPath, "utf8")) as GameCatalog).games;
}

describe("NewRunModal Gen 1-7 filtering", () => {
  it("shows Gen I through Gen VII tabs and hides Gen VIII and Gen IX", () => {
    const catalog = loadCompiledCatalog();
    const html = renderToStaticMarkup(
      <NewRunModal
        isOpen
        catalog={catalog}
        existingRuns={[]}
        canClose
        onCreateRun={() => {}}
        onImportRunFile={() => {}}
        onClose={() => {}}
      />,
    );

    for (const label of ["Gen I", "Gen II", "Gen III", "Gen IV", "Gen V", "Gen VI", "Gen VII"]) {
      expect(html).toContain(`>${label}<`);
    }
    expect(html).not.toContain("Gen VIII");
    expect(html).not.toContain("Gen IX");
    expect(html).not.toContain("Sword");
    expect(html).not.toContain("Shield");
    expect(html).not.toContain("Scarlet");
    expect(html).not.toContain("Violet");
  });

  it("keeps supported Gen 3 and Gen 4 ROM hacks selectable even with Gen 8/9 mechanics", () => {
    const catalog = loadCompiledCatalog();

    const gen3AndLaterOnly = catalog.filter((g) => g.generation === 3 || g.generation >= 8);
    const gen3Html = renderToStaticMarkup(
      <NewRunModal
        isOpen
        catalog={gen3AndLaterOnly}
        existingRuns={[]}
        canClose
        onCreateRun={() => {}}
        onImportRunFile={() => {}}
        onClose={() => {}}
      />,
    );
    expect(gen3Html).toContain("Radical Red (v4.1)");
    expect(gen3Html).toContain("Run &amp; Bun");
    expect(gen3Html).not.toContain("Gen VIII");
    expect(gen3Html).not.toContain("Gen IX");

    const gen4AndLaterOnly = catalog.filter((g) => g.generation === 4 || g.generation >= 8);
    const gen4Html = renderToStaticMarkup(
      <NewRunModal
        isOpen
        catalog={gen4AndLaterOnly}
        existingRuns={[]}
        canClose
        onCreateRun={() => {}}
        onImportRunFile={() => {}}
        onClose={() => {}}
      />,
    );
    expect(gen4Html).toContain("Renegade Platinum");
    expect(gen4Html).not.toContain("Brilliant Diamond");
    expect(gen4Html).not.toContain("Scarlet");
  });

  it("shows an empty-catalog message when only ineligible Gen 8-9 entries are supplied", () => {
    const catalog = loadCompiledCatalog().filter((g) => g.generation >= 8);
    const html = renderToStaticMarkup(
      <NewRunModal
        isOpen
        catalog={catalog}
        existingRuns={[]}
        canClose
        onCreateRun={() => {}}
        onImportRunFile={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("No games found in the catalog.");
    expect(html).not.toContain("Sword");
    expect(html).not.toContain("Scarlet");
  });
});
