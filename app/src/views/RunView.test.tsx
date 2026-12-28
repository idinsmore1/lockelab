// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun, RunProvider } from "../state/runStore";
import { SETTINGS_STORAGE_KEY, SettingsProvider, type UiStyle } from "../state/settingsStore";
import type { EncounterRecord, RunState } from "../types/run";
import { RunView, type RunViewProps } from "./RunView";

const platinumBundle = loadTestBundle("platinum");
const platinumIndex = buildDerivedDexIndex(platinumBundle);

function makeEncounter(overrides: Partial<EncounterRecord> & { locationId: string }): EncounterRecord {
  return {
    outcome: "caught",
    pokemonSlug: "starly",
    nickname: "",
    level: 4,
    status: "party",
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

function makeSampleRun(): RunState {
  const run = createNewRun(platinumBundle.meta.id, "Platinum Encounters Test", ["level-caps"]);
  run.encounters["sinnoh-route-201"] = makeEncounter({
    locationId: "sinnoh-route-201",
    pokemonSlug: "starly",
    nickname: "Jet",
    level: 5,
    status: "party",
  });
  run.encounters["sinnoh-route-202"] = makeEncounter({
    locationId: "sinnoh-route-202",
    pokemonSlug: "bidoof",
    nickname: "HM",
    level: 6,
    status: "box",
  });
  run.encounters["sinnoh-route-203"] = makeEncounter({
    locationId: "sinnoh-route-203",
    pokemonSlug: "shinx",
    nickname: "Spark",
    level: 8,
    status: "dead",
    deathNote: "Crit Tackle",
  });
  run.encounters["sinnoh-route-204"] = makeEncounter({
    locationId: "sinnoh-route-204",
    outcome: "missed",
    pokemonSlug: "abra",
    level: null,
  });
  return run;
}

describe("RunView Original vs Lab archival ledger", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width: 640px"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  function renderRunView(uiStyle: UiStyle, overrides: Partial<RunViewProps> = {}) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    const run = overrides.run ?? makeSampleRun();
    const props: RunViewProps = {
      bundle: platinumBundle,
      dexIndex: platinumIndex,
      run,
      onOpenTab: vi.fn(),
      onOpenInRoster: vi.fn(),
      onOpenEncounterModal: vi.fn(),
      onEditPokemonSet: vi.fn(),
      onSetPokemonStatus: vi.fn(),
      onAddCustomLocation: vi.fn(),
      onRemoveCustomLocation: vi.fn(),
      onOpenSaveImport: vi.fn(),
      onQuickResyncSave: vi.fn(),
      linkedSaveFileName: "platinum.sav",
      ...overrides,
    };
    act(() => {
      root.render(
        <SettingsProvider>
          <RunProvider>
            <RunView {...props} />
          </RunProvider>
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("keeps Original RunView untouched without Lab ledger section", () => {
    renderRunView("original");
    expect(container.querySelector('section[aria-label="Encounters ledger"]')).toBeNull();
    const rows = Array.from(container.querySelectorAll("table tbody tr"));
    expect(rows.length).toBeGreaterThan(0);
    const r201 = rows.find((r) => r.textContent?.includes("Route 201"))!;
    expect(r201.textContent).toContain("In party");
  });

  it("renders Lab single-sheet archival ledger with recessed .ce-well toolbar and rectangular status chips", () => {
    const props = renderRunView("lab");
    const ledger = container.querySelector('section[aria-label="Encounters ledger"]');
    expect(ledger).not.toBeNull();
    expect(ledger?.className).toContain("ce-sheet");
    expect(ledger?.querySelector(".ce-well")).not.toBeNull();

    // No rounded-full text chips inside the encounters ledger
    const roundedFullSpans = Array.from(ledger!.querySelectorAll("span.rounded-full")).filter(
      (el) => (el.textContent?.trim() ?? "").length > 0,
    );
    expect(roundedFullSpans).toEqual([]);

    const rows = Array.from(ledger!.querySelectorAll("table tbody tr"));
    const findRow = (name: string) => rows.find((r) => r.querySelector("td")?.textContent?.includes(name));

    const r201 = findRow("Route 201")!;
    expect(r201.textContent).toContain("Starly");
    // Preserves E2E regex `/In party|In box/` via sr-only "In " prefix
    expect(r201.textContent).toMatch(/In party/);

    const r202 = findRow("Route 202")!;
    expect(r202.textContent).toMatch(/In box/);

    const r203 = findRow("Route 203")!;
    expect(r203.textContent).toContain("Dead");
    expect(r203.textContent).toContain("Crit Tackle");

    const r204 = findRow("Route 204")!;
    expect(r204.textContent).toContain("Missed");

    const starterRow = findRow("Starter")!;
    expect(starterRow.textContent).toContain("Open");

    // Quick-resync button is wired when linked save exists
    const resyncBtn = ledger!.querySelector<HTMLButtonElement>('button[aria-label="Quick-resync linked save"]')!;
    expect(resyncBtn).not.toBeNull();
    act(() => {
      resyncBtn.click();
    });
    expect(props.onQuickResyncSave).toHaveBeenCalledTimes(1);
  });

  it("supports filtering Open only, searching, and toggling Add location panel in Lab", () => {
    const props = renderRunView("lab");
    const ledger = container.querySelector('section[aria-label="Encounters ledger"]')!;

    // Click "Open only"
    const openOnlyBtn = Array.from(ledger.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Open only",
    )!;
    act(() => {
      openOnlyBtn.click();
    });
    const openRows = Array.from(ledger.querySelectorAll("table tbody tr"));
    expect(openRows.some((r) => r.textContent?.includes("Route 201"))).toBe(false);
    expect(openRows.some((r) => r.textContent?.includes("Starter"))).toBe(true);

    // Search for Starter
    const searchInput = ledger.querySelector<HTMLInputElement>('input[aria-label="Search locations"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchInput, "Starter");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const filteredRows = Array.from(ledger.querySelectorAll("table tbody tr"));
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0].textContent).toContain("Starter");

    // Click Log encounter on Starter
    const logBtn = Array.from(filteredRows[0].querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Log encounter",
    )!;
    act(() => {
      logBtn.click();
    });
    expect(props.onOpenEncounterModal).toHaveBeenCalled();

    // Toggle Add location panel (.ce-well)
    const addLocBtn = ledger.querySelector<HTMLButtonElement>('button[aria-label="Add location"]')!;
    act(() => {
      addLocBtn.click();
    });
    expect(ledger.textContent).toContain("Add encounter location");
  });
});
