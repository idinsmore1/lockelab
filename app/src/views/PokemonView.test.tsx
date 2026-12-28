// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import type { EncounterRecord, RunState } from "../types/run";
import { PokemonView } from "./PokemonView";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setStoredUiStyle(uiStyle: "original" | "lab"): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
  document.documentElement.setAttribute("data-ui-style", uiStyle);
}

beforeEach(() => {
  vi.stubGlobal("localStorage", new Storage());
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  document.documentElement.removeAttribute("data-ui-style");
  vi.unstubAllGlobals();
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
    uiStyle?: "original" | "lab";
    onOpenInRoster?: (locationId: string) => void;
    onEditPokemonSet?: (locationId: string) => void;
  },
) {
  if (options?.uiStyle) {
    setStoredUiStyle(options.uiStyle);
  }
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

describe("PokemonView Lab 3-Column Specimen Desk (#63)", () => {
  it("renders simultaneous 3-column Specimen Desk grid classes on lg and xl", () => {
    const { container: el } = mountPokemon("aggron", { uiStyle: "lab" });
    const desk = el.querySelector('[data-testid="pokemon-specimen-desk"]');
    expect(desk).not.toBeNull();
    expect(desk?.className).toContain("lg:grid-cols-[244px_minmax(0,1fr)_minmax(0,1.08fr)]");
    expect(desk?.className).toContain("xl:grid-cols-[288px_minmax(0,1fr)_minmax(0,1.08fr)]");

    // Original parity: no Specimen Desk test id or Lab leaf fan
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    const { container: origEl } = mountPokemon("aggron", { uiStyle: "original" });
    expect(origEl.querySelector('[data-testid="pokemon-specimen-desk"]')).toBeNull();
    expect(origEl.querySelector('[data-evo-leaf-fan="true"]')).toBeNull();
  });

  it("renders mobile <lg 3-way Overview | Moves (N) | Locations (N) tabs and switches sections", () => {
    const { container: el } = mountPokemon("aggron", { uiStyle: "lab" });
    const tabGroup = el.querySelector('[role="group"][aria-label="Pokémon detail sections"]');
    expect(tabGroup).not.toBeNull();
    const buttons = Array.from(tabGroup?.querySelectorAll("button") ?? []);
    expect(buttons).toHaveLength(3);
    expect(buttons[0].textContent?.trim()).toBe("Overview");
    expect(buttons[1].textContent?.trim()).toMatch(/^Moves \(\d+\)$/);
    expect(buttons[2].textContent?.trim()).toMatch(/^Locations \(\d+\)$/);
    expect(tabGroup?.textContent).not.toContain("Wild Locations");
    expect(tabGroup?.textContent).not.toContain("Routes");

    const evoCard = el.querySelector('[data-testid="lab-evolution-card"]');
    const locCard = el.querySelector('[data-testid="lab-locations-card"]');
    const movesCard = el.querySelector('[data-testid="lab-moves-card"]');
    expect(evoCard?.className).toContain("block");
    expect(locCard?.className).toContain("hidden lg:block");
    expect(movesCard?.className).toContain("hidden lg:flex");

    act(() => buttons[1].click());
    expect(buttons[1].getAttribute("aria-pressed")).toBe("true");
    expect(movesCard?.className).toContain("flex");
    expect(movesCard?.className).not.toContain("hidden lg:flex");
    expect(evoCard?.className).toContain("hidden lg:block");

    act(() => buttons[2].click());
    expect(buttons[2].getAttribute("aria-pressed")).toBe("true");
    expect(locCard?.className).toContain("block");
    expect(locCard?.className).not.toContain("hidden lg:block");
  });

  it("places single-line In Your Run bookmark in Evolution Line header and Locations directly below", () => {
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

    const { container: el, onOpenTab } = mountPokemon("aggron", {
      uiStyle: "lab",
      run,
      onOpenInRoster,
      onEditPokemonSet,
    });

    const evoCard = el.querySelector('[data-testid="lab-evolution-card"]');
    const locCard = el.querySelector('[data-testid="lab-locations-card"]');
    expect(evoCard).not.toBeNull();
    expect(locCard).not.toBeNull();
    expect(evoCard?.parentElement).toBe(locCard?.parentElement);
    expect(evoCard?.nextElementSibling).toBe(locCard);

    const locHeading = locCard?.querySelector("h2");
    expect(locHeading?.textContent?.trim()).toBe("Locations");
    expect(el.textContent).not.toContain("Where to find it");
    expect(el.textContent).not.toContain("Wild Locations");

    const bookmark = evoCard?.querySelector('[data-testid="lab-in-your-run"]');
    expect(bookmark).not.toBeNull();
    expect(bookmark?.textContent).toContain("In Your Run");
    expect(bookmark?.textContent).toContain("Ironclad · Lv.14");
    expect(bookmark?.textContent).toContain("Roster →");

    const rosterBtn = Array.from(bookmark?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Roster →"),
    );
    const editBtn = Array.from(bookmark?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.trim() === "Edit",
    );
    act(() => {
      editBtn?.click();
      rosterBtn?.click();
    });
    expect(onEditPokemonSet).toHaveBeenCalledWith("granite-cave");
    expect(onOpenInRoster).toHaveBeenCalledWith("granite-cave");

    // Pre-evolution via badge links remain clickable in Locations
    const viaBtn = Array.from(locCard?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.trim() === "Aron",
    );
    expect(viaBtn).toBeDefined();
    act(() => viaBtn?.click());
    expect(onOpenTab).toHaveBeenCalledWith("pokemon", "aron", "Aron");
  });

  it("supports move search, category filtering, and preserves E2E tab labels in Lab", () => {
    const { container: el } = mountPokemon("aggron", { uiStyle: "lab" });
    expect(el.textContent).toContain("Base stats");
    expect(el.textContent).toContain("Level up");
    expect(el.textContent).toContain("TM and HM");

    const movesCard = el.querySelector('[data-testid="lab-moves-card"]');
    const searchInput = movesCard?.querySelector('input[aria-label="Filter moves"]') as HTMLInputElement | null;
    const catSelect = movesCard?.querySelector('select[aria-label="Filter moves by category"]') as HTMLSelectElement | null;
    expect(searchInput).not.toBeNull();
    expect(catSelect).not.toBeNull();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      setter?.call(searchInput, "definitely-not-a-move-xyz");
      searchInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(movesCard?.textContent).toContain("No moves match the current filter.");
    const clearBtn = Array.from(movesCard?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.trim() === "Clear filters",
    );
    expect(clearBtn).toBeDefined();
    act(() => clearBtn?.click());
    expect(movesCard?.textContent).not.toContain("No moves match the current filter.");
  });

  it("renders Lab EvolutionTree flat without double-nested slate boxes and uses a 2-col grid for wide branching fans (Eevee)", () => {
    const { container: eeveeEl, onOpenTab } = mountPokemon("eevee", { uiStyle: "lab" });
    const evoCard = eeveeEl.querySelector('[data-testid="lab-evolution-card"]');
    expect(evoCard).not.toBeNull();

    const well = evoCard?.querySelector(".ce-well");
    expect(well).not.toBeNull();
    expect(evoCard?.querySelector(".border-slate-200")).toBeNull();

    const fanGrid = evoCard?.querySelector('[data-evo-leaf-fan="true"]');
    expect(fanGrid).not.toBeNull();
    expect(fanGrid?.className).toContain("grid-cols-2");
    expect(fanGrid?.children.length).toBeGreaterThanOrEqual(4);

    // No nested <button> elements inside evolution tiles
    expect(evoCard?.querySelector("button button")).toBeNull();

    // Clicking an Eeveelution tile opens its Pokémon tab
    const vaporeonBtn = Array.from(fanGrid?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Vaporeon"),
    );
    expect(vaporeonBtn).toBeDefined();
    act(() => vaporeonBtn?.click());
    expect(onOpenTab).toHaveBeenCalledWith("pokemon", "vaporeon", "Vaporeon");

    // Linear evolution chain (Surskit -> Masquerain) does NOT use leaf-fan 2-col grid
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    const { container: surskitEl } = mountPokemon("surskit", { uiStyle: "lab" });
    expect(surskitEl.querySelector('[data-evo-leaf-fan="true"]')).toBeNull();
    expect(surskitEl.querySelector('[data-testid="lab-evolution-card"] .ce-well')).not.toBeNull();
    expect(surskitEl.textContent).toContain("Masquerain");
  });
});
