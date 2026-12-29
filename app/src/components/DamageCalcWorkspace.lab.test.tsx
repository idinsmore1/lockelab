// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SettingsProvider } from "../state/settingsStore";
import type { EncounterRecord, RunState } from "../types/run";
import { DamageCalcWorkspace, type CalcTrainerQueue } from "./DamageCalcWorkspace";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let storage: Map<string, string>;

beforeEach(() => {
  storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => { storage.clear(); },
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    get length() { return storage.size; },
  } satisfies Storage);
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

const rnbBundle = loadTestBundle("run-and-bun");
const rnbIndex = buildDerivedDexIndex(rnbBundle);

function makeEncounter(
  overrides: Partial<EncounterRecord> & Pick<EncounterRecord, "locationId" | "pokemonSlug" | "status">,
): EncounterRecord {
  return {
    encounterId: `enc-${overrides.locationId}`,
    outcome: "caught",
    nickname: "",
    level: 25,
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeTestRun(): RunState {
  const base = createNewRun(rnbBundle.meta.id, "Lab Calc Test", []);
  return {
    ...base,
    encounters: {
      "route-101": makeEncounter({
        locationId: "route-101",
        pokemonSlug: "surskit",
        nickname: "Skitter",
        level: 24,
        nature: "jolly", // +Spe, -SpA
        moves: ["bubble", "quick-attack", "bug-bite", "water-sport"],
        status: "party",
      }),
      "route-102": makeEncounter({
        locationId: "route-102",
        pokemonSlug: "aron",
        nickname: "Ironclad",
        level: 26,
        nature: "adamant", // +Atk, -SpA
        moves: ["metal-claw", "headbutt", "iron-defense", "mud-slap"],
        status: "party",
      }),
      "route-103": makeEncounter({
        locationId: "route-103",
        pokemonSlug: "masquerain",
        nickname: "",
        level: 28,
        nature: "timid",
        status: "box",
      }),
    },
    partyOrder: ["route-101", "route-102"],
  };
}

function mountCalcWithStyle(
  uiStyle: "lab" | "original",
  run: RunState,
  extraProps?: Partial<Parameters<typeof DamageCalcWorkspace>[0]>,
  settingsOverrides?: Record<string, unknown>,
) {
  storage.set("lockelab:settings:v1", JSON.stringify({ version: 1, uiStyle, ...settingsOverrides }));
  document.documentElement.dataset.uiStyle = uiStyle;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <SettingsProvider>
        <DamageCalcWorkspace
          bundle={rnbBundle}
          dexIndex={rnbIndex}
          run={run}
          isActive
          {...extraProps}
        />
      </SettingsProvider>,
    );
  });
  return container;
}

describe("DamageCalcWorkspace — Lab Classic (#62)", () => {
  it("renders symmetrical 50/50 Indigo/Rose pickers, 3-col type-barred slot cards, and recessed >5 trainer queue rail with overflow popover", () => {
    const trainerIds = Object.keys(rnbBundle.trainers).slice(0, 7);
    const queue: CalcTrainerQueue = { title: "Gauntlet Queue", trainerIds };
    const baseRun = makeTestRun();
    const run: RunState = {
      ...baseRun,
      beatenTrainers: {
        [trainerIds[0]]: { beaten: true, beatenAt: "2026-01-01T00:00:00.000Z" },
      },
    };
    const onToggleTrainerBeaten = vi.fn();
    const el = mountCalcWithStyle("lab", run, {
      initialTrainerId: trainerIds[1],
      trainerQueue: queue,
      onToggleTrainerBeaten,
    });

    const teamSection = el.querySelector('section[aria-label="Your team selector"]');
    const oppSection = el.querySelector('section[aria-label="Opponent trainer selector"]');
    expect(teamSection).not.toBeNull();
    expect(oppSection).not.toBeNull();

    // Symmetrical .ce-sheet pickers with fixed 3px Indigo (Player) / Rose (Opponent) left spines
    expect(teamSection!.className).toContain("ce-sheet");
    expect(teamSection!.className).toContain("border-l-[3px]");
    expect(teamSection!.className).toContain("#4f46e5");
    expect(oppSection!.className).toContain("ce-sheet");
    expect(oppSection!.className).toContain("border-l-[3px]");
    expect(oppSection!.className).toContain("#e11d48");

    // 3-col slot cards with 3px bottom type-color bars
    const typeBars = teamSection!.querySelectorAll('[data-testid="calc-roster-scroll"] .h-\\[3px\\]');
    expect(typeBars.length).toBeGreaterThanOrEqual(3);

    // Stepper & Mark defeated controls
    expect(oppSection!.querySelector('button[aria-label="Previous trainer"]')).not.toBeNull();
    expect(oppSection!.querySelector('button[aria-label="Next trainer"]')).not.toBeNull();
    expect(oppSection!.textContent).toContain("Mark defeated");

    // Recessed .ce-well Multi-Trainer Queue Rail with beaten checkmark
    const queueRail = oppSection!.querySelector(`[aria-label="${queue.title} trainers"]`);
    expect(queueRail).not.toBeNull();
    expect(queueRail!.className).toContain("ce-well");
    expect(queueRail!.querySelector('[aria-current="true"]')).not.toBeNull();
    expect(queueRail!.querySelectorAll("svg").length).toBeGreaterThanOrEqual(1);

    // >5 trainers overflow trigger shows N/M and opens .ce-floating rounded-xl listbox popover
    const overflowBtn = oppSection!.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement | null;
    expect(overflowBtn).not.toBeNull();
    expect(overflowBtn!.textContent).toContain("2/7");
    act(() => {
      overflowBtn!.click();
    });

    const listbox = oppSection!.querySelector(`[role="listbox"][aria-label="${queue.title} trainer list"]`);
    expect(listbox).not.toBeNull();
    expect(listbox!.className).toContain("ce-floating");
    expect(listbox!.className).toContain("rounded-xl");
    const options = Array.from(listbox!.querySelectorAll('[role="option"]'));
    expect(options).toHaveLength(7);

    // Select 6th trainer via overflow popover
    act(() => {
      (options[5] as HTMLButtonElement).click();
    });
    expect(overflowBtn!.textContent).toContain("6/7");
    expect(oppSection!.querySelector(`[role="listbox"][aria-label="${queue.title} trainer list"]`)).toBeNull();
  });

  it("renders Unified Matchup Ledger with shared Speed Check, proportional damage bars, rectangular KO badges, and tonal Roll Ledger footer", () => {
    const trainerId = Object.keys(rnbBundle.trainers)[0];
    const onPinCalcNote = vi.fn();
    const el = mountCalcWithStyle("lab", makeTestRun(), {
      initialTrainerId: trainerId,
      onPinCalcNote,
    });

    const ledger = el.querySelector('section[aria-label="Matchup ledger"]');
    expect(ledger).not.toBeNull();
    expect(ledger!.className).toContain("ce-sheet");

    // Shared header contains Speed Check (accessible full text + compact mobile span); redundant HP labels removed from header & columns
    expect(ledger!.textContent).toContain("Speed Check:");
    expect(ledger!.textContent).toMatch(/Spe\s+\d+/);
    expect(ledger!.firstElementChild!.textContent).not.toMatch(/\bHP\b/);
    expect(ledger!.textContent).not.toContain("Target HP:");

    // Inline proportional damage bars (min fill + max range + 50% tick)
    const damageBars = ledger!.querySelectorAll('[data-testid="damage-bar"]');
    expect(damageBars.length).toBeGreaterThan(0);
    expect(damageBars[0].querySelector('[data-testid="damage-bar-min"]')).not.toBeNull();
    expect(damageBars[0].querySelector('[data-testid="damage-bar-max"]')).not.toBeNull();
    expect(damageBars[0].querySelector('[data-testid="damage-bar-half-tick"]')).not.toBeNull();

    // Attached recessed tonal Roll Ledger footer (defaults to Compact Drawer with expandable 16 Rolls)
    const rollLedger = ledger!.querySelector('[data-testid="roll-ledger"]');
    expect(rollLedger).not.toBeNull();
    expect(rollLedger!.className).toContain("bg-ce-well");
    expect(rollLedger!.className).not.toContain("bg-[var(--ce-header-bg)]");
    expect(rollLedger!.getAttribute("data-roll-ledger-style")).toBe("compact");
    expect(rollLedger!.textContent).toMatch(/Your Roll|Opp Roll/);
    const rollsToggle = Array.from(rollLedger!.querySelectorAll("button")).find((b) => b.textContent?.includes("16 Rolls"));
    expect(rollsToggle).toBeDefined();
    expect(rollsToggle!.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      rollsToggle!.click();
    });
    expect(rollsToggle!.getAttribute("aria-expanded")).toBe("true");
    expect(rollLedger!.textContent).toContain("Rolls");
    expect(rollLedger!.textContent).toContain("Copy");

    // Pin to Prep works
    const pinBtn = Array.from(rollLedger!.querySelectorAll("button")).find((b) => b.textContent?.includes("Pin to Prep"));
    expect(pinBtn).toBeDefined();
    act(() => {
      pinBtn!.click();
    });
    expect(onPinCalcNote).toHaveBeenCalledTimes(1);
    expect(onPinCalcNote.mock.calls[0][0]).toBe(trainerId);
  });

  it("renders Split Distribution Roll Ledger on desktop while keeping Compact Drawer for mobile when configured in settings", () => {
    const trainerId = Object.keys(rnbBundle.trainers)[0];
    const el = mountCalcWithStyle("lab", makeTestRun(), { initialTrainerId: trainerId }, { calcRollLedgerStyle: "distribution" });
    const rollLedger = el.querySelector('[data-testid="roll-ledger"]');
    expect(rollLedger).not.toBeNull();
    expect(rollLedger!.getAttribute("data-roll-ledger-style")).toBe("distribution");
    expect(rollLedger!.querySelector('[data-testid="roll-ledger-compact"]')).not.toBeNull();
    const dist = rollLedger!.querySelector('[data-testid="roll-ledger-distribution"]');
    expect(dist).not.toBeNull();
    expect(dist!.textContent).toContain("Roll distribution");

    const calcTextBtn = Array.from(dist!.querySelectorAll("button")).find((b) => b.textContent?.includes("Calc text"));
    expect(calcTextBtn).toBeDefined();
    expect(calcTextBtn!.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      calcTextBtn!.click();
    });
    expect(calcTextBtn!.getAttribute("aria-expanded")).toBe("true");
    expect(dist!.textContent).toContain("Copy");
  });

  it("expands Field Modifiers strictly inline (never a modal or backdrop) with colored Weather, Terrain, and violet Gravity icons and live damage updates", () => {
    const trainerId = Object.keys(rnbBundle.trainers)[0];
    const el = mountCalcWithStyle("lab", makeTestRun(), { initialTrainerId: trainerId });

    // xl center aside holds purely Field Modifiers (no Speed Check inside it)
    const xlAside = el.querySelector('aside[aria-label="Field conditions"]');
    expect(xlAside).not.toBeNull();
    expect(xlAside!.textContent).toContain("Field Modifiers");
    expect(xlAside!.textContent).not.toContain("Speed Check");

    // <xl inline bar starts collapsed with single left-anchored trigger and zero modals/dialogs
    const inlineSection = el.querySelector('section[aria-label="Field modifiers"]');
    expect(inlineSection).not.toBeNull();
    const trigger = Array.from(inlineSection!.querySelectorAll("button")).find((b) => b.textContent?.includes("Field Modifiers"))!;
    expect(trigger).toBeDefined();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // Expanding opens inline directly beneath the bar — ZERO dialog/modal/backdrop opened!
    act(() => {
      trigger.click();
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.querySelector('[aria-modal="true"]')).toBeNull();

    // Toggle violet Gravity inside the inline drawer and confirm matching chip + count appear
    const gravityBtn = Array.from(inlineSection!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Gravity")!;
    expect(gravityBtn).toBeDefined();
    act(() => {
      gravityBtn.click();
    });
    expect(gravityBtn.getAttribute("aria-pressed")).toBe("true");
    expect(gravityBtn.getAttribute("style")).toContain("#a855f7");
    expect(inlineSection!.textContent).toContain("Gravity");
    expect(trigger.textContent).toContain("1");

    // Select Bubble (Water move) explicitly so Sun halves its damage live
    const bubbleBtn = Array.from(el.querySelectorAll('section[aria-label="Matchup ledger"] button')).find(
      (b) => b.textContent?.includes("Bubble"),
    ) as HTMLButtonElement | undefined;
    expect(bubbleBtn).toBeDefined();
    act(() => {
      bubbleBtn!.click();
    });

    // Open Weather icon dropdown, check all colored options, select Sun and watch live damage update
    const getRollText = () => el.querySelector('[data-testid="roll-ledger"]')?.textContent ?? "";
    const beforeSunRoll = getRollText();
    expect(beforeSunRoll).toContain("Bubble");
    const weatherBtn = inlineSection!.querySelector('button[aria-label="Weather"]') as HTMLButtonElement;
    expect(weatherBtn).not.toBeNull();
    act(() => {
      weatherBtn.click();
    });
    const weatherList = inlineSection!.querySelector('[role="listbox"][aria-label="Weather options"]');
    expect(weatherList).not.toBeNull();
    const weatherLabels = Array.from(weatherList!.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim());
    expect(weatherLabels).toEqual([
      "Weather: None",
      "Sun",
      "Rain",
      "Sand",
      "Hail",
      "Snow",
      "Harsh Sun",
      "Heavy Rain",
      "Strong Winds",
    ]);
    const sunOpt = Array.from(weatherList!.querySelectorAll('[role="option"]')).find((o) => o.textContent?.trim() === "Sun") as HTMLButtonElement;
    act(() => {
      sunOpt.click();
    });
    // Active weather chip appears with Sun label and trigger badge increments to 2
    expect(trigger.textContent).toContain("2");
    expect(inlineSection!.querySelector('button[aria-label="Remove Weather Sun"]')).not.toBeNull();
    // Bubble damage under Sun drops live immediately
    expect(getRollText()).not.toBe(beforeSunRoll);

    // Terrain icon dropdown has Electric / Grassy / Misty / Psychic
    const terrainBtn = inlineSection!.querySelector('button[aria-label="Terrain"]') as HTMLButtonElement;
    expect(terrainBtn).not.toBeNull();
    act(() => {
      terrainBtn.click();
    });
    const terrainList = inlineSection!.querySelector('[role="listbox"][aria-label="Terrain options"]');
    expect(terrainList).not.toBeNull();
    expect(Array.from(terrainList!.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim())).toEqual([
      "Terrain: None",
      "Electric",
      "Grassy",
      "Misty",
      "Psychic",
    ]);

    // Phone (<sm) 3-tab switcher exists inside the inline drawer
    const mobileTabs = inlineSection!.querySelector('[role="tablist"][aria-label="Field modifier section"]');
    expect(mobileTabs).not.toBeNull();
    const tabBtns = Array.from(mobileTabs!.querySelectorAll('[role="tab"]'));
    expect(tabBtns.map((b) => b.textContent?.replace(/\(\d+\)/, "").trim())).toEqual(["Global", "Your Side", "Opp Side"]);

    // Clear resets all modifiers
    const clearBtn = Array.from(inlineSection!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Clear")!;
    expect(clearBtn).toBeDefined();
    act(() => {
      clearBtn.click();
    });
    expect(inlineSection!.textContent).toContain("No active modifiers");
  });

  it("config desks omit redundant top-right header name, use nickname-titled Pokédex links, and tint nature stats emerald/rose", () => {
    const onOpenTab = vi.fn();
    const el = mountCalcWithStyle("lab", makeTestRun(), { onOpenTab });

    const playerStats = el.querySelector('[aria-label="player calculated stats"]');
    expect(playerStats).not.toBeNull();
    // Skitter has Jolly (+Spe, -SpA) -> emerald boosted, rose decreased
    const statValues = Array.from(playerStats!.querySelectorAll("span.font-mono"));
    expect(statValues.some((s) => s.className.includes("text-emerald-600") && s.className.includes("dark:text-emerald-400"))).toBe(true);
    expect(statValues.some((s) => s.className.includes("text-rose-600") && s.className.includes("dark:text-rose-400"))).toBe(true);

    // Nickname-titled Pokédex link opens the species Pokédex tab
    const playerDesk = playerStats!.closest("section")!;
    const dexLink = playerDesk.querySelector('button[title="Open Surskit Pokédex entry"]') as HTMLButtonElement | null;
    expect(dexLink).not.toBeNull();
    expect(dexLink!.textContent?.trim()).toBe("Skitter");
    act(() => {
      dexLink!.click();
    });
    expect(onOpenTab).toHaveBeenCalledWith("pokemon", "surskit", "Surskit");

    // Card header row omits redundant right-aligned nickname label
    const headerRow = playerDesk.firstElementChild!;
    expect(headerRow.textContent).toContain("Your Pokémon");
    expect(headerRow.textContent).not.toContain("Skitter");

    // Zero rounded-full text pills inside DamageCalcWorkspace
    const pillTextBadges = Array.from(el.querySelectorAll(".rounded-full")).filter(
      (node) => (node.textContent ?? "").trim().length > 0,
    );
    expect(pillTextBadges).toEqual([]);
  });

  it("renders inline segmented hit controls for multi-hit moves and updates damage live", () => {
    const run = makeTestRun();
    run.encounters["route-101"] = {
      ...run.encounters["route-101"],
      moves: ["bullet-seed", "quick-attack", "bug-bite", "water-sport"],
    };
    const el = mountCalcWithStyle("lab", run);
    const ledger = el.querySelector('section[aria-label="Matchup ledger"]')!;

    const hitGroup = ledger.querySelector('[role="group"][aria-label="Bullet Seed hit count"]');
    expect(hitGroup).not.toBeNull();
    const hitButtons = Array.from(hitGroup!.querySelectorAll("button")) as HTMLButtonElement[];
    expect(hitButtons.map((b) => b.textContent?.trim())).toEqual(["2", "3", "4", "5"]);
    // Default is 3 hits
    expect(hitButtons[1].getAttribute("aria-pressed")).toBe("true");

    // Select Bullet Seed first (Bug Bite has higher default damage vs Carvanha)
    const bulletSeedBtn = Array.from(ledger.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Bullet Seed"),
    ) as HTMLButtonElement;
    expect(bulletSeedBtn).toBeDefined();
    act(() => {
      bulletSeedBtn.click();
    });

    const rollLedger = el.querySelector('[data-testid="roll-ledger"]')!;
    const hit3Roll = rollLedger.textContent ?? "";
    expect(hit3Roll).toContain("3-hit");

    act(() => {
      hitButtons[3].click();
    });
    expect(hitButtons[3].getAttribute("aria-pressed")).toBe("true");
    expect(rollLedger.textContent).toContain("5-hit");
    expect(rollLedger.textContent).not.toBe(hit3Roll);
  });
});
