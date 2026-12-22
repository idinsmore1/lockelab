// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SettingsProvider } from "../state/settingsStore";
import type { EncounterRecord, RunState } from "../types/run";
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

function makeCaughtEncounter(overrides: Partial<EncounterRecord> & { locationId: string; pokemonSlug: string }): EncounterRecord {
  return {
    outcome: "caught",
    nickname: "",
    status: "box",
    level: null,
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ability: "",
    nature: "",
    heldItem: "",
    moves: [],
    ivs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    ...overrides,
  };
}

function mountPokemon(
  slug: string,
  options?: {
    run?: RunState;
    onOpenInRoster?: (locationId: string) => void;
    onEditPokemonSet?: (locationId: string) => void;
  },
) {
  const onOpenTab = vi.fn();
  const run = options?.run ?? createNewRun(rnbBundle.meta.id, "Run & Bun Test", []);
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
          onOpenInRoster={options?.onOpenInRoster}
          onEditPokemonSet={options?.onEditPokemonSet}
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

describe("PokemonView In your run banner", () => {
  it("hides the banner when the Pokémon or its family has not been caught", () => {
    const { container: el } = mountPokemon("aggron");
    expect(el.textContent).not.toContain("In your run");
  });

  it("shows the banner on desktop and mobile for a caught family member and jumps to Roster", () => {
    const onOpenInRoster = vi.fn();
    const onEditPokemonSet = vi.fn();
    const run = createNewRun(rnbBundle.meta.id, "Run & Bun Test", []);
    run.encounters["granite-cave"] = makeCaughtEncounter({
      locationId: "granite-cave",
      pokemonSlug: "aron",
      nickname: "Ironclad",
      level: 14,
      status: "party",
    });

    const { container: el } = mountPokemon("aggron", { run, onOpenInRoster, onEditPokemonSet });
    const heading = Array.from(el.querySelectorAll("div")).find((d) => d.textContent?.trim() === "In your run");
    expect(heading).toBeDefined();
    const banner = heading?.parentElement;
    expect(banner).not.toBeNull();
    expect(banner?.className).not.toContain("lg:hidden");
    expect(banner?.textContent).toContain("Ironclad");
    expect(banner?.textContent).toContain("Aron");
    expect(banner?.textContent).toContain("Lv. 14");
    expect(banner?.textContent).toContain("Party");
    expect(banner?.textContent).toContain("Granite Cave");

    const viewBtn = Array.from(banner?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("View in Roster"),
    );
    expect(viewBtn).toBeDefined();
    act(() => {
      viewBtn?.click();
    });
    expect(onOpenInRoster).toHaveBeenCalledWith("granite-cave");

    const editBtn = Array.from(banner?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Edit set"),
    );
    expect(editBtn).toBeDefined();
    act(() => {
      editBtn?.click();
    });
    expect(onEditPokemonSet).toHaveBeenCalledWith("granite-cave");
  });

  it("lists all caught Pokémon in the same family sorted by exact match then status priority", () => {
    const onOpenInRoster = vi.fn();
    const run = createNewRun(rnbBundle.meta.id, "Run & Bun Test", []);
    run.encounters["granite-cave"] = makeCaughtEncounter({
      locationId: "granite-cave",
      pokemonSlug: "aron",
      nickname: "Pebble",
      level: 12,
      status: "party",
    });
    run.encounters["victory-road"] = makeCaughtEncounter({
      locationId: "victory-road",
      pokemonSlug: "aggron",
      nickname: "Titan",
      level: 50,
      status: "dead",
    });
    run.encounters["mirage-tower"] = makeCaughtEncounter({
      locationId: "mirage-tower",
      pokemonSlug: "lairon",
      nickname: "",
      level: 32,
      status: "box",
    });

    const { container: el } = mountPokemon("aggron", { run, onOpenInRoster });
    expect(el.textContent).toContain("In your run (3)");

    const viewButtons = Array.from(el.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("View in Roster"),
    );
    expect(viewButtons).toHaveLength(3);

    // Exact match (aggron, dead) first, then family sorted by status (party before box)
    act(() => {
      viewButtons[0].click();
      viewButtons[1].click();
      viewButtons[2].click();
    });
    expect(onOpenInRoster.mock.calls).toEqual([
      ["victory-road"],
      ["granite-cave"],
      ["mirage-tower"],
    ]);
  });
});
