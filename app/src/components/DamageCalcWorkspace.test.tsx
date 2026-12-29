// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import type { EncounterRecord, RunState } from "../types/run";
import { DamageCalcWorkspace } from "./DamageCalcWorkspace";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() { return store.size; },
  } satisfies Storage);
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

const rnbBundle = loadTestBundle("run-and-bun");
const rnbIndex = buildDerivedDexIndex(rnbBundle);

function makeEncounter(overrides: Partial<EncounterRecord> & Pick<EncounterRecord, "locationId" | "pokemonSlug" | "status">): EncounterRecord {
  return {
    encounterId: `enc-${overrides.locationId}`,
    outcome: "caught",
    nickname: "",
    level: 20,
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRunWithRoster(): RunState {
  const base = createNewRun(rnbBundle.meta.id, "Calc Roster Test", []);
  return {
    ...base,
    encounters: {
      "route-101": makeEncounter({ locationId: "route-101", pokemonSlug: "surskit", nickname: "Skitter", level: 18, status: "party" }),
      "route-102": makeEncounter({ locationId: "route-102", pokemonSlug: "aron", nickname: "Ironclad", level: 22, status: "party" }),
      "route-103": makeEncounter({ locationId: "route-103", pokemonSlug: "masquerain", nickname: "Mothra", level: 25, status: "box" }),
      "route-104": makeEncounter({ locationId: "route-104", pokemonSlug: "aggron", nickname: "Titan", level: 42, status: "box" }),
    },
    partyOrder: ["route-101", "route-102"],
  };
}

function mountCalc(
  run: RunState,
  extraProps?: Partial<Parameters<typeof DamageCalcWorkspace>[0]>,
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <DamageCalcWorkspace
        bundle={rnbBundle}
        dexIndex={rnbIndex}
        run={run}
        isActive
        {...extraProps}
      />,
    );
  });
  return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Unable to locate HTMLInputElement value setter");
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("DamageCalcWorkspace Team & Box selector", () => {
  it("renders Party and Box as separate sections inside one scrollable container with a 2-tab switcher", () => {
    const el = mountCalc(makeRunWithRoster());

    const tablist = el.querySelector('[role="tablist"][aria-label="Team source"]');
    expect(tablist).not.toBeNull();
    const tabs = Array.from(tablist?.querySelectorAll('[role="tab"]') ?? []);
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Team & Box (4)", "Custom"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");

    const scrollContainer = el.querySelector('[data-testid="calc-roster-scroll"]');
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.className).toContain("overflow-y-auto");

    const partyGroup = scrollContainer?.querySelector('[role="group"][aria-label="Party"]');
    const boxGroup = scrollContainer?.querySelector('[role="group"][aria-label="Box"]');
    expect(partyGroup).not.toBeNull();
    expect(boxGroup).not.toBeNull();
    expect(boxGroup?.className).toContain("border-t");

    expect(partyGroup?.textContent).toContain("Skitter");
    expect(partyGroup?.textContent).toContain("Ironclad");
    expect(boxGroup?.textContent).toContain("Mothra");
    expect(boxGroup?.textContent).toContain("Titan");
  });

  it("selects both a Box Pokémon and a Party Pokémon directly from the combined list", () => {
    const el = mountCalc(makeRunWithRoster());
    const playerTab = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Calculator side"] [role="tab"]'))[0];

    const findCard = (text: string) =>
      Array.from(el.querySelectorAll('[data-testid="calc-roster-scroll"] button')).find((btn) =>
        btn.textContent?.includes(text),
      ) as HTMLButtonElement | undefined;

    const mothraBtn = findCard("Mothra");
    expect(mothraBtn).toBeDefined();
    act(() => {
      mothraBtn?.click();
    });
    expect(playerTab?.textContent).toContain("Mothra");
    expect(playerTab?.textContent).toContain("Lv.25");

    const ironcladBtn = findCard("Ironclad");
    expect(ironcladBtn).toBeDefined();
    act(() => {
      ironcladBtn?.click();
    });
    expect(playerTab?.textContent).toContain("Ironclad");
    expect(playerTab?.textContent).toContain("Lv.22");
  });

  it("filters both Party and Box together and supports clearing via button or Escape", () => {
    const el = mountCalc(makeRunWithRoster());
    const filterInput = el.querySelector('input[aria-label="Filter team and box Pokémon"]') as HTMLInputElement | null;
    expect(filterInput).not.toBeNull();

    // "steel" matches Aron (Party) and Aggron (Box)
    setInputValue(filterInput!, "steel");
    const scrollAfterSteel = el.querySelector('[data-testid="calc-roster-scroll"]');
    expect(scrollAfterSteel?.textContent).toContain("Ironclad");
    expect(scrollAfterSteel?.textContent).toContain("Titan");
    expect(scrollAfterSteel?.textContent).not.toContain("Skitter");
    expect(scrollAfterSteel?.textContent).not.toContain("Mothra");

    // Clear with Escape
    act(() => {
      filterInput!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(filterInput!.value).toBe("");
    expect(el.querySelector('[data-testid="calc-roster-scroll"]')?.textContent).toContain("Skitter");

    // Query matching nothing shows empty-search message
    setInputValue(filterInput!, "zzzz-nonexistent");
    expect(el.querySelector('[data-testid="calc-roster-scroll"]')).toBeNull();
    expect(el.textContent).toContain("No Pokémon in your team or box match");

    // Clear button restores both sections
    const clearBtn = el.querySelector('button[aria-label="Clear team and box filter"]') as HTMLButtonElement | null;
    expect(clearBtn).not.toBeNull();
    act(() => {
      clearBtn?.click();
    });
    expect(el.querySelector('[data-testid="calc-roster-scroll"]')?.textContent).toContain("Mothra");
  });

  it("switches to the Custom tab and shows an indicator dot for the active roster Pokémon", () => {
    const el = mountCalc(makeRunWithRoster());
    const tabs = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Team source"] [role="tab"]')) as HTMLButtonElement[];
    const customTab = tabs[1];
    expect(customTab?.textContent?.trim()).toBe("Custom");

    act(() => {
      customTab.click();
    });

    expect(customTab.getAttribute("aria-selected")).toBe("true");
    expect(el.querySelector('[data-testid="calc-roster-scroll"]')).toBeNull();
    expect(el.querySelector('[aria-label="Custom player Pokémon"]')).not.toBeNull();
    expect(tabs[0].querySelector('[title="Active Pokémon is in this tab"]')).not.toBeNull();
  });

  it("shows empty roster message when no Pokémon are caught yet", () => {
    const emptyRun = createNewRun(rnbBundle.meta.id, "Empty Run", []);
    const el = mountCalc(emptyRun);

    const tabs = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Team source"] [role="tab"]')) as HTMLButtonElement[];
    expect(tabs[0]?.textContent?.trim()).toBe("Team & Box (0)");
    act(() => {
      tabs[0].click();
    });
    expect(el.textContent).toContain("No caught Pokémon in this run yet — switch to Custom above.");
  });

  it("selects the requested Pokémon when opened from Roster Inspector via playerRequest", () => {
    const run = makeRunWithRoster();
    const onConsume = vi.fn();
    const el = mountCalc(run, {
      playerRequest: { locationId: "route-104", nonce: 1 },
      onConsumePlayerRequest: onConsume,
    });

    expect(onConsume).toHaveBeenCalledTimes(1);
    const playerTab = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Calculator side"] [role="tab"]'))[0];
    expect(playerTab?.textContent).toContain("Titan");
    expect(playerTab?.textContent).toContain("Lv.42");

    // Re-rendering with a new playerRequest switches directly to that Pokémon too
    act(() => {
      root?.render(
        <DamageCalcWorkspace
          bundle={rnbBundle}
          dexIndex={rnbIndex}
          run={run}
          isActive
          playerRequest={{ locationId: "route-102", nonce: 2 }}
          onConsumePlayerRequest={onConsume}
        />,
      );
    });

    expect(onConsume).toHaveBeenCalledTimes(2);
    expect(playerTab?.textContent).toContain("Ironclad");
    expect(playerTab?.textContent).toContain("Lv.22");
  });

  it("loads a Graveyard Pokémon into Custom mode when requested via playerRequest", () => {
    const base = makeRunWithRoster();
    const run: RunState = {
      ...base,
      encounters: {
        ...base.encounters,
        "route-105": makeEncounter({ locationId: "route-105", pokemonSlug: "aggron", nickname: "Fallen", level: 36, status: "dead" }),
      },
    };
    const onConsume = vi.fn();
    const el = mountCalc(run, {
      playerRequest: { locationId: "route-105", nonce: 3 },
      onConsumePlayerRequest: onConsume,
    });

    expect(onConsume).toHaveBeenCalledTimes(1);
    const tabs = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Team source"] [role="tab"]')) as HTMLButtonElement[];
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    const playerTab = Array.from(el.querySelectorAll('[role="tablist"][aria-label="Calculator side"] [role="tab"]'))[0];
    expect(playerTab?.textContent).toContain("Fallen");
    expect(playerTab?.textContent).toContain("Lv.36");
  });

  it("auto-sets and resets extreme weather for Primal transformations and preserves manual weather overrides", () => {
    const radRedHcBundle = loadTestBundle("radical-red-hardcore");
    const radRedHcIndex = buildDerivedDexIndex(radRedHcBundle);
    const run: RunState = {
      ...createNewRun(radRedHcBundle.meta.id, "Primal Weather Test", []),
      encounters: {
        "route-1": makeEncounter({
          locationId: "route-1",
          pokemonSlug: "kyogre",
          nickname: "Tide",
          level: 85,
          status: "party",
          ability: "drizzle",
          heldItem: "blue-orb",
        }),
        "route-2": makeEncounter({
          locationId: "route-2",
          pokemonSlug: "pikachu",
          nickname: "Spark",
          level: 85,
          status: "party",
        }),
      },
      partyOrder: ["route-1", "route-2"],
    };

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <DamageCalcWorkspace
          bundle={radRedHcBundle}
          dexIndex={radRedHcIndex}
          run={run}
          isActive
          initialTrainerId="champion-blue-1"
          initialPartyIndex={0}
        />,
      );
    });

    const weatherTrigger = () =>
      container!.querySelector<HTMLButtonElement>('button[aria-label="Weather"]');
    const weatherValue = () => {
      const text = weatherTrigger()?.textContent?.trim() ?? "";
      return text === "Weather: None" || text === "None" ? "" : text;
    };
    const pickWeather = (label: string) => {
      act(() => {
        weatherTrigger()!.click();
      });
      const opt = Array.from(
        container!.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="Weather options"] [role="option"]'),
      ).find((b) => b.textContent?.trim() === label);
      expect(opt, `Expected weather option "${label}"`).toBeDefined();
      act(() => {
        opt!.click();
      });
    };

    // Champion Blue's lead transforms into Kyogre-Primal -> auto-sets Heavy Rain
    expect(weatherValue()).toBe("Heavy Rain");

    // Switching away from Primal Kyogre via opponent party button to a non-Primal resets weather to ""
    const partyButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[aria-label="Opponent trainer selector"] button'),
    );
    const nonPrimalBtn = partyButtons.find((b) => b.textContent?.includes("Lv.") && !b.textContent?.includes("Kyogre"));
    expect(nonPrimalBtn).toBeDefined();
    act(() => {
      nonPrimalBtn?.click();
    });
    expect(weatherValue()).toBe("");

    // Clicking Mega / Form on player Kyogre holding Blue Orb transforms to Kyogre-Primal and sets Heavy Rain
    const megaBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Mega / Form",
    );
    expect(megaBtn).toBeDefined();
    act(() => {
      megaBtn?.click();
    });
    expect(weatherValue()).toBe("Heavy Rain");

    // Manual override to Sun is preserved when switching away to Pikachu
    pickWeather("Sun");
    expect(weatherValue()).toBe("Sun");

    const sparkBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="calc-roster-scroll"] button')).find(
      (b) => b.textContent?.includes("Spark"),
    );
    expect(sparkBtn).toBeDefined();
    act(() => {
      sparkBtn?.click();
    });
    expect(weatherValue()).toBe("Sun");

    // Clicking Base Form after auto-inferred weather resets back to ""
    const tideBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="calc-roster-scroll"] button')).find(
      (b) => b.textContent?.includes("Tide"),
    );
    act(() => {
      tideBtn?.click();
    });
    expect(weatherValue()).toBe("Heavy Rain");
    const baseBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Base Form",
    );
    expect(baseBtn).toBeDefined();
    act(() => {
      baseBtn?.click();
    });
    expect(weatherValue()).toBe("");
  });

  it("toggles inline CalcCompactFieldBar with 3-tab mobile switcher and Weather/Terrain icon dropdowns", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    try {
      const el = mountCalc(makeRunWithRoster());

      const fieldSection = el.querySelector<HTMLElement>('section[aria-label="Field modifiers"]');
      expect(fieldSection).not.toBeNull();
      const expandBtn = fieldSection!.querySelector<HTMLButtonElement>('button[aria-expanded]');
      expect(expandBtn).not.toBeNull();
      expect(expandBtn!.getAttribute("aria-expanded")).toBe("false");

      act(() => {
        expandBtn!.click();
      });
      expect(expandBtn!.getAttribute("aria-expanded")).toBe("true");

      // Phone 3-tab segmented switcher (Global | Your Side | Opp Side)
      const tablist = fieldSection!.querySelector<HTMLElement>('[role="tablist"][aria-label="Field modifier section"]');
      expect(tablist).not.toBeNull();
      expect(Array.from(tablist!.querySelectorAll("button")).map((b) => b.textContent?.trim())).toEqual([
        expect.stringContaining("Global"),
        expect.stringContaining("Your Side"),
        expect.stringContaining("Opp Side"),
      ]);

      // Weather & Terrain icon dropdowns are accessible buttons
      expect(fieldSection!.querySelector('button[aria-label="Weather"]')).not.toBeNull();
      expect(fieldSection!.querySelector('button[aria-label="Terrain"]')).not.toBeNull();

      // Collapsing hides the drawer again
      act(() => {
        expandBtn!.click();
      });
      expect(expandBtn!.getAttribute("aria-expanded")).toBe("false");
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it("shows ability and held item hover tooltips for both player and opponent and hides them while open", () => {
    const firstBossEntry = Object.entries(rnbBundle.trainers).find(([, t]) =>
      t.party.some((p) => p.ability && p.held_item && rnbBundle.abilities[p.ability]?.short_effect && rnbBundle.items[p.held_item]?.short_effect),
    );
    expect(firstBossEntry).toBeDefined();
    const [trainerId, trainer] = firstBossEntry!;
    const partyIndex = trainer.party.findIndex((p) => p.ability && p.held_item && rnbBundle.abilities[p.ability]?.short_effect && rnbBundle.items[p.held_item]?.short_effect);
    const oppMon = trainer.party[partyIndex]!;

    const base = createNewRun(rnbBundle.meta.id, "Tooltip Test", []);
    const run: RunState = {
      ...base,
      encounters: {
        "route-101": makeEncounter({
          locationId: "route-101",
          pokemonSlug: "aggron",
          nickname: "Titan",
          level: 42,
          status: "party",
          ability: "sturdy",
          heldItem: "sitrus-berry",
        }),
      },
      partyOrder: ["route-101"],
    };

    const el = mountCalc(run, { initialTrainerId: trainerId, initialPartyIndex: partyIndex });

    const cases: Array<{ ariaLabel: string; heading: string; text: string }> = [
      {
        ariaLabel: "player ability",
        heading: rnbBundle.abilities.sturdy.name,
        text: rnbBundle.abilities.sturdy.short_effect,
      },
      {
        ariaLabel: "player held item",
        heading: rnbBundle.items["sitrus-berry"].name,
        text: rnbBundle.items["sitrus-berry"].short_effect,
      },
      {
        ariaLabel: "opponent ability",
        heading: rnbBundle.abilities[oppMon.ability!].name,
        text: rnbBundle.abilities[oppMon.ability!].short_effect,
      },
      {
        ariaLabel: "opponent held item",
        heading: rnbBundle.items[oppMon.held_item!].name,
        text: rnbBundle.items[oppMon.held_item!].short_effect,
      },
    ];

    for (const c of cases) {
      const input = el.querySelector<HTMLInputElement>(`input[aria-label="${c.ariaLabel}"]`);
      expect(input).not.toBeNull();
      const trigger = input!.closest("[data-tooltip-trigger]");
      expect(trigger).not.toBeNull();

      act(() => {
        trigger!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      });
      const tip = document.body.querySelector('[role="tooltip"]');
      expect(tip).not.toBeNull();
      expect(tip!.textContent).toContain(c.heading);
      expect(tip!.textContent).toContain(c.text.trim());

      // Opening the combobox hides the tooltip
      act(() => {
        input!.click();
      });
      expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

      // Escape closes the combobox
      act(() => {
        input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        trigger!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      });
    }
  });
});
