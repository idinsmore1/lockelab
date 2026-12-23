// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import type { AcceptedSaveFingerprint, EncounterRecord, RunState } from "../types/run";
import { DamageCalcWorkspace } from "./DamageCalcWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const platinumBundle = loadTestBundle("platinum");
const platinumDex = buildDerivedDexIndex(platinumBundle);

function makeLastSave(hash: string): AcceptedSaveFingerprint {
  return {
    hash,
    fileName: "platinum.sav",
    byteLength: 524288,
    acceptedAt: "2026-01-01T00:00:00.000Z",
    generation: 4,
    gameHint: "platinum",
    gameHintLabel: "Gen 4 · Platinum",
    trainerName: "Lucas",
    trainerId: 12345,
    badgeCount: 0,
    pcBoxesComplete: true,
  };
}

function makeEncounter(
  overrides: Partial<EncounterRecord> & { locationId: string; pokemonSlug: string },
): EncounterRecord {
  return {
    outcome: "caught",
    status: "party",
    nickname: "",
    level: 12,
    ability: "keen-eye",
    nature: "jolly",
    heldItem: null,
    moves: ["tackle", "growl"],
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRun(encounters: Record<string, EncounterRecord>, saveHash = "hash-1"): RunState {
  return {
    id: "run-calc-sync-test",
    name: "Calc Sync Test",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters,
    beatenTrainers: {},
    lastSave: makeLastSave(saveHash),
  };
}

describe("DamageCalcWorkspace auto-sync reconciliation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, String(value)),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    vi.unstubAllGlobals();
  });

  it("auto-resyncs the displayed player Pokémon when run updates via auto-sync", () => {
    const starly = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12 });
    const initialRun = makeRun({ "route-201": starly }, "hash-1");
    const syncedRun = makeRun(
      { "route-201": { ...starly, level: 18, moves: ["quick-attack", "wing-attack"] } },
      "hash-2",
    );

    const renderWith = (run: RunState, isActive: boolean) => {
      act(() => {
        root.render(
          <DamageCalcWorkspace
            bundle={platinumBundle}
            dexIndex={platinumDex}
            run={run}
            isActive={isActive}
          />,
        );
      });
    };

    const getPlayerLevel = () =>
      container.querySelector<HTMLInputElement>('input[aria-label="player level"]')?.value;

    renderWith(initialRun, true);
    expect(getPlayerLevel()).toBe("12");

    // Simulate switching away, receiving an auto-sync update, then returning.
    renderWith(initialRun, false);
    renderWith(syncedRun, false);
    renderWith(syncedRun, true);

    expect(getPlayerLevel()).toBe("18");
  });

  it("clears a stale local calc draft and refreshes when auto-sync updates that Pokémon", () => {
    const starly = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12 });
    const initialRun = makeRun({ "route-201": starly }, "hash-1");
    const syncedRun = makeRun({ "route-201": { ...starly, level: 19 } }, "hash-2");

    const renderWith = (run: RunState) => {
      act(() => {
        root.render(
          <DamageCalcWorkspace
            bundle={platinumBundle}
            dexIndex={platinumDex}
            run={run}
            isActive
          />,
        );
      });
    };

    renderWith(initialRun);
    const levelInput = () => container.querySelector<HTMLInputElement>('input[aria-label="player level"]');
    expect(levelInput()?.value).toBe("12");

    // Make a local theorycraft edit (Lv. 12 -> Lv. 25) so a draft is created.
    act(() => {
      const input = levelInput()!;
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "25");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.blur();
    });
    expect(levelInput()?.value).toBe("25");
    expect(container.querySelector('[aria-label="This Pokémon differs from loaded save"]')).not.toBeNull();

    // Auto-sync updates Starly underneath to Lv. 19 -> stale draft clears and UI follows Lv. 19.
    renderWith(syncedRun);
    expect(levelInput()?.value).toBe("19");
    expect(container.querySelector('[aria-label="This Pokémon differs from loaded save"]')).toBeNull();
  });

  it("shows 'Re-sync run' and 'Differs from run' when no save file is loaded", () => {
    const starly = makeEncounter({ locationId: "route-201", pokemonSlug: "starly", level: 12 });
    const manualRun: RunState = {
      ...makeRun({ "route-201": starly }),
      lastSave: undefined,
    };

    act(() => {
      root.render(
        <DamageCalcWorkspace
          bundle={platinumBundle}
          dexIndex={platinumDex}
          run={manualRun}
          isActive
        />,
      );
    });

    expect(container.textContent).toContain("Re-sync run");
    expect(container.textContent).not.toContain("Re-sync save");

    const levelInput = container.querySelector<HTMLInputElement>('input[aria-label="player level"]')!;
    act(() => {
      levelInput.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(levelInput, "25");
      levelInput.dispatchEvent(new Event("input", { bubbles: true }));
      levelInput.blur();
    });

    expect(container.textContent).toContain("Differs from run");
    expect(container.textContent).not.toContain("Differs from save");
    expect(container.querySelector('[aria-label="Calc does not match your run"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="This Pokémon differs from your run"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="This Pokémon differs from loaded save"]')).toBeNull();
  });
});
