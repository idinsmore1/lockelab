// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SettingsProvider } from "../state/settingsStore";
import { PokemonView } from "./PokemonView";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function mountPokemon(slug: string) {
  const onOpenTab = vi.fn();
  const run = createNewRun(rnbBundle.meta.id, "Run & Bun Test", []);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <SettingsProvider>
        <PokemonView
          bundle={rnbBundle}
          dexIndex={rnbIndex}
          run={run}
          pokemonSlug={slug}
          onOpenTab={onOpenTab}
        />
      </SettingsProvider>,
    );
  });
  return { container, onOpenTab };
}

function getLocationRows(el: HTMLElement): HTMLTableRowElement[] {
  const heading = Array.from(el.querySelectorAll("h2")).find((h) => h.textContent === "Where to find it");
  if (!heading) throw new Error("Where to find it heading not found");
  const card = heading.closest("section, div");
  if (!card) throw new Error("Where to find it card not found");
  return Array.from(card.querySelectorAll("tbody tr"));
}

const rnbBundle = loadTestBundle("run-and-bun");
const rnbIndex = buildDerivedDexIndex(rnbBundle);

describe("PokemonView Where to find it", () => {
  it("shows pre-evolution locations with clickable via badges for masquerain", () => {
    const { container: el, onOpenTab } = mountPokemon("masquerain");
    const rows = getLocationRows(el);
    const byLocation = new Map(
      rows.map((row) => [row.querySelector("td:first-child")?.textContent?.trim() ?? "", row]),
    );

    for (const locName of ["Littleroot Town", "Route 102", "Petalburg City"]) {
      const row = byLocation.get(locName);
      expect(row, `Expected row for ${locName}`).toBeDefined();
      const methodCell = row?.querySelector("td:nth-child(2)");
      expect(methodCell?.textContent).toContain("via");
      expect(methodCell?.textContent).toContain("Surskit");
    }

    const littlerootBtn = byLocation
      .get("Littleroot Town")
      ?.querySelector("td:nth-child(2) button") as HTMLButtonElement | null;
    expect(littlerootBtn).not.toBeNull();
    act(() => {
      littlerootBtn?.click();
    });
    expect(onOpenTab).toHaveBeenCalledWith("pokemon", "surskit", "Surskit");
  });

  it("shows mixed pre-evolution and direct locations for aggron", () => {
    const { container: el } = mountPokemon("aggron");
    const rows = getLocationRows(el);
    const byLocation = new Map(
      rows.map((row) => [row.querySelector("td:first-child")?.textContent?.trim() ?? "", row]),
    );

    const graniteCaveMethod = byLocation.get("Granite Cave")?.querySelector("td:nth-child(2)")?.textContent ?? "";
    expect(graniteCaveMethod).toContain("via");
    expect(graniteCaveMethod).toContain("Aron");

    const mirageTowerMethod = byLocation.get("Mirage Tower")?.querySelector("td:nth-child(2)")?.textContent ?? "";
    expect(mirageTowerMethod).toContain("via");
    expect(mirageTowerMethod).toContain("Lairon");

    const victoryRoadMethod = byLocation.get("Victory Road")?.querySelector("td:nth-child(2)")?.textContent ?? "";
    expect(victoryRoadMethod).not.toBe("");
    expect(victoryRoadMethod).not.toContain("via");
  });

  it("shows direct locations without via badges for surskit", () => {
    const { container: el } = mountPokemon("surskit");
    const rows = getLocationRows(el);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const methodText = row.querySelector("td:nth-child(2)")?.textContent ?? "";
      expect(methodText).not.toContain("via");
    }
  });
});
