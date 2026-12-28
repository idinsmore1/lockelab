// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveSyncReviewPanel } from "../components/SaveSyncReviewModal";
import { buildDerivedDexIndex } from "../data/dex";
import { MINI_BUNDLE } from "../data/fixtures/miniBundle";
import type { SaveSyncPlan } from "../data/save";
import { buildOmnisearchIndex } from "../data/search";
import { RunProvider } from "../state/runStore";
import { SETTINGS_STORAGE_KEY, SettingsProvider } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { HallOfFameView } from "./HallOfFameView";
import { LocationView } from "./LocationView";
import { NewTabView } from "./NewTabView";
import { AbilityView, ItemView, MoveView, TypeView } from "./ReferenceViews";
import { TrainerView } from "./TrainerView";

const RAW_FORBIDDEN_RE = /\b(?:bg-white(?:\/\d+)?|bg-slate-50(?:\/\d+)?|border-slate-200(?:\/\d+)?|shadow-(?:2xs|xs|sm|md|lg|xl|2xl))\b/;

function setStoredUiStyle(uiStyle: "original" | "lab"): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
  document.documentElement.setAttribute("data-ui-style", uiStyle);
}

function makeRichBundle(): GameBundle {
  return {
    ...MINI_BUNDLE,
    pokemon: {
      ...MINI_BUNDLE.pokemon,
      bulbasaur: {
        ...MINI_BUNDLE.pokemon.bulbasaur,
        evolutions: [
          { to_species: "ivysaur", trigger: "use-item", min_level: null, item: "choice-scarf", condition_text: "Use Choice Scarf" },
        ],
      },
    },
    trainers: {
      ...MINI_BUNDLE.trainers,
      "leader-brock": {
        ...MINI_BUNDLE.trainers["leader-brock"],
        notes: "Pewter Gym — Boulder Badge",
        party: [
          {
            pokemon_id: "excadrill",
            level: 14,
            ability: "sand-rush",
            held_item: "choice-scarf",
            moves: ["earthquake", "tackle"],
            nature: "adamant",
            ivs: { hp: 31, attack: 31, defense: 31, sp_atk: 0, sp_def: 31, speed: 31 },
            evs: { hp: 0, attack: 252, defense: 0, sp_atk: 0, sp_def: 4, speed: 252 },
          },
        ],
      },
    },
  };
}

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-1",
    gameId: MINI_BUNDLE.meta.id,
    name: "Nuzlocke #1",
    rules: ["first-encounter", "dupes-clause", "level-caps"],
    createdAt: "2026-01-01T00:00:00.000Z",
    encounters: {
      starter: {
        locationId: "starter",
        outcome: "caught",
        pokemonSlug: "bulbasaur",
        nickname: "Sprout",
        level: 16,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
        ability: "overgrow",
        nature: "modest",
        heldItem: "choice-scarf",
        moves: ["tackle", "growl"],
      },
      "route-1": {
        locationId: "route-1",
        outcome: "caught",
        pokemonSlug: "flabebe",
        nickname: "Petal",
        level: 10,
        status: "dead",
        deathNote: "Crit on Route 1",
        caughtAt: "2026-01-01T01:00:00.000Z",
      },
    },
    beatenTrainers: {
      "leader-brock": {
        beaten: true,
        beatenAt: "2026-01-01T12:00:00.000Z",
        teamLocationIds: ["starter"],
        notes: "Clean sweep",
      },
    },
    ...overrides,
  };
}

function assertNoRawUtilitiesOnPrimitives(rootEl: HTMLElement): void {
  const primitives = rootEl.querySelectorAll(
    ".ce-sheet, .ce-sheet-lab, .ce-well, .ce-floating, .ce-input, .ce-btn-primary, .ce-btn-secondary, .ce-btn-ghost",
  );
  expect(primitives.length).toBeGreaterThan(0);
  for (const el of Array.from(primitives)) {
    expect(el.className, `Conflicting raw utility on ${el.tagName}.${el.className}`).not.toMatch(RAW_FORBIDDEN_RE);
  }
}

describe("Milestone 3.2: Secondary views & SaveSyncReviewPanel Lab primitive inheritance", () => {
  let container: HTMLDivElement;
  let root: Root;
  const bundle = makeRichBundle();
  const dexIndex = buildDerivedDexIndex(bundle);

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.documentElement.removeAttribute("data-ui-style");
    vi.unstubAllGlobals();
  });

  it("migrates LocationView with open-canvas masthead, .ce-sheet-lab wild ledger, .ce-well filter bar, and .ce-sheet gauntlet & empty state", () => {
    setStoredUiStyle("lab");
    const run = makeRun();

    act(() => {
      root.render(
        <SettingsProvider>
          <LocationView
            bundle={bundle}
            dexIndex={dexIndex}
            run={run}
            locationId="route-1"
            onOpenTab={vi.fn()}
            onOpenEncounterModal={vi.fn()}
            onToggleTrainerBeaten={vi.fn()}
            onOpenCalcForRoute={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    // Open-canvas masthead (NOT wrapped in .ce-sheet)
    const masthead = container.querySelector("header")!;
    expect(masthead).not.toBeNull();
    expect(masthead.className).not.toContain("ce-sheet");

    // TrainerGauntletStrip is .ce-sheet
    const trainersSection = container.querySelector<HTMLElement>('section[aria-label="Trainers"]')!;
    expect(trainersSection.className).toContain("ce-sheet");

    // Wild Pokémon ledger is .ce-sheet-lab with a .ce-well filter bar inside
    const wildSection = container.querySelector<HTMLElement>('section[aria-label="Wild Pokémon"]')!;
    expect(wildSection.className).toContain("ce-sheet-lab");
    const filterWell = wildSection.querySelector<HTMLElement>(".ce-well")!;
    expect(filterWell).not.toBeNull();
    expect(filterWell.querySelector('[role="group"][aria-label="Filter by encounter method"]')).not.toBeNull();

    // Trigger empty state via Dupes "New (0)" filter (flabebe is already caught)
    const newBtn = Array.from(wildSection.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("New"),
    )!;
    act(() => {
      newBtn.click();
    });

    const emptyState = Array.from(wildSection.querySelectorAll("div")).find(
      (d) => d.children.length === 0 && d.textContent?.trim() === "No wild Pokémon match the current filters.",
    )!;
    expect(emptyState).not.toBeNull();
    expect(emptyState.className).toContain("ce-sheet");
    expect(emptyState.className).toContain("lab:[box-shadow:none]");

    assertNoRawUtilitiesOnPrimitives(container);
  });

  it("migrates NewTabView to a .ce-sheet card paired with a .ce-well search input container", () => {
    setStoredUiStyle("lab");
    const index = buildOmnisearchIndex(bundle);

    act(() => {
      root.render(
        <SettingsProvider>
          <NewTabView
            gameName={bundle.meta.name}
            omnisearchIndex={index}
            nextBossId="leader-brock"
            autoFocus={false}
            onSelect={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    const sheet = container.querySelector<HTMLElement>(".ce-sheet")!;
    expect(sheet).not.toBeNull();
    const input = sheet.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input.parentElement?.className).toContain("ce-well");

    // No nested .ce-sheet inside .ce-sheet
    expect(sheet.querySelector(".ce-sheet")).toBeNull();
    assertNoRawUtilitiesOnPrimitives(container);
  });

  it("migrates TrainerView and ReferenceViews (Move, Type, Item, Ability) to .ce-sheet outer shells and .ce-well nested tiles/boxes", () => {
    setStoredUiStyle("lab");
    const run = makeRun();

    act(() => {
      root.render(
        <SettingsProvider>
          <RunProvider>
            <TrainerView
              bundle={bundle}
              dexIndex={dexIndex}
              run={run}
              trainerId="leader-brock"
              onOpenTab={vi.fn()}
              onToggleTrainerBeaten={vi.fn()}
              onOpenCalcForTrainer={vi.fn()}
            />
          </RunProvider>
        </SettingsProvider>,
      );
    });

    const trainerCard = container.querySelector("article.ce-sheet")!;
    expect(trainerCard).not.toBeNull();
    // Move button & IV/EV spread box inside PartyPokemonCard use .ce-well
    const eqMoveBtn = Array.from(trainerCard.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Earthquake"),
    )!;
    expect(eqMoveBtn.className).toContain("ce-well");
    const spreadWell = Array.from(trainerCard.querySelectorAll(".ce-well")).find((el) =>
      el.textContent?.includes("IVs:") && el.textContent?.includes("EVs:"),
    );
    expect(spreadWell).toBeDefined();
    expect(trainerCard.querySelector(".ce-sheet")).toBeNull();
    assertNoRawUtilitiesOnPrimitives(container);

    // MoveView: stat tiles use .ce-well
    act(() => {
      root.render(
        <SettingsProvider>
          <RunProvider>
            <MoveView bundle={bundle} dexIndex={dexIndex} slug="earthquake" onOpenTab={vi.fn()} />
          </RunProvider>
        </SettingsProvider>,
      );
    });
    const moveHeader = container.querySelector("header.ce-sheet")!;
    const statWells = moveHeader.querySelectorAll(".ce-well");
    expect(statWells.length).toBe(4);
    expect(container.querySelector(".ce-sheet .ce-sheet")).toBeNull();
    assertNoRawUtilitiesOnPrimitives(container);

    // ItemView: evolution cards and trainer list use .ce-well
    act(() => {
      root.render(
        <SettingsProvider>
          <RunProvider>
            <ItemView bundle={bundle} dexIndex={dexIndex} slug="choice-scarf" onOpenTab={vi.fn()} />
          </RunProvider>
        </SettingsProvider>,
      );
    });
    const itemWells = container.querySelectorAll(".ce-sheet .ce-well");
    expect(itemWells.length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".ce-sheet .ce-sheet")).toBeNull();
    assertNoRawUtilitiesOnPrimitives(container);

    // TypeView & AbilityView: outer .ce-sheet cards and .ce-well grid items with zero nested .ce-sheet
    for (const viewEl of [
      <TypeView key="t" bundle={bundle} dexIndex={dexIndex} slug="water" onOpenTab={vi.fn()} />,
      <AbilityView key="a" bundle={bundle} dexIndex={dexIndex} slug="overgrow" onOpenTab={vi.fn()} />,
    ]) {
      act(() => {
        root.render(
          <SettingsProvider>
            <RunProvider>{viewEl}</RunProvider>
          </SettingsProvider>,
        );
      });
      expect(container.querySelector("header.ce-sheet")).not.toBeNull();
      expect(container.querySelector(".ce-sheet .ce-well")).not.toBeNull();
      expect(container.querySelector(".ce-sheet .ce-sheet")).toBeNull();
      assertNoRawUtilitiesOnPrimitives(container);
    }
  });

  it("migrates HallOfFameView across gold (champion), rose (whiteout), and slate (abandoned) heroes, SummaryMemberCard, callouts, and JSON <pre>", () => {
    setStoredUiStyle("lab");

    const cases: Array<{ label: string; expectedHeroClass: string; run: RunState }> = [
      {
        label: "champion",
        expectedHeroClass: "ce-hof-hero-gold",
        run: makeRun({
          hallOfFame: {
            completedAt: "2026-01-03T00:00:00.000Z",
            championTrainerId: "champion-blue-bulbasaur",
            notes: "Never gave up!",
            team: [
              {
                locationId: "starter",
                pokemonSlug: "bulbasaur",
                nickname: "Sprout",
                level: 63,
                survivedGauntlet: true,
                ability: "overgrow",
                nature: "modest",
                heldItem: "choice-scarf",
                moves: ["tackle", "growl"],
              },
            ],
          },
        }),
      },
      {
        label: "whiteout",
        expectedHeroClass: "ce-hof-hero-rose",
        run: makeRun({
          endedRun: {
            outcome: "whiteout",
            endedAt: "2026-01-03T00:00:00.000Z",
            causeType: "trainer",
            trainerId: "leader-brock",
            trainerName: "Leader Brock",
            killerPokemon: "Excadrill",
            killerMove: "Earthquake",
            notes: "Tough fight",
            team: [
              {
                locationId: "starter",
                pokemonSlug: "bulbasaur",
                nickname: "Sprout",
                level: 14,
                faintedInFinalBattle: true,
              },
            ],
          },
        }),
      },
      {
        label: "abandoned",
        expectedHeroClass: "ce-hof-hero-slate",
        run: makeRun({
          endedRun: {
            outcome: "abandoned",
            causeType: "abandoned",
            endedAt: "2026-01-03T00:00:00.000Z",
            reason: "Restarting with hardcore rules",
            team: [],
          },
        }),
      },
    ];

    for (const c of cases) {
      act(() => {
        root.render(
          <SettingsProvider>
            <HallOfFameView
              bundle={bundle}
              dexIndex={dexIndex}
              run={c.run}
              onOpenTab={vi.fn()}
              onEditHallOfFame={vi.fn()}
              onEditEndedRun={vi.fn()}
              onResumeRun={vi.fn()}
              onStartNextAttempt={vi.fn()}
              onEditBossTeam={vi.fn()}
              onExportWinningRun={vi.fn()}
            />
          </SettingsProvider>,
        );
      });

      const hero = container.querySelector<HTMLElement>(`section.ce-sheet.${c.expectedHeroClass}`)!;
      expect(hero, `Missing ${c.expectedHeroClass} for ${c.label}`).not.toBeNull();
      expect(hero.querySelector(".ce-hof-hero-body")).not.toBeNull();

      if (c.label !== "abandoned") {
        const memberCard = container.querySelector("article.ce-sheet")!;
        expect(memberCard).not.toBeNull();
        expect(memberCard.querySelector(".ce-well")).not.toBeNull();
      }

      // Expand JSON preview (if collapsed) and verify <pre> uses .ce-well
      if (!container.querySelector("pre")) {
        const inspectBtn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Inspect JSON"),
        )!;
        act(() => {
          inspectBtn.click();
        });
      }
      const pre = container.querySelector("pre")!;
      expect(pre.className).toContain("ce-well");

      expect(container.querySelector(".ce-sheet .ce-sheet")).toBeNull();
      assertNoRawUtilitiesOnPrimitives(container);
    }
  });

  it("migrates SaveSyncReviewPanel so outer panels use .ce-sheet and nested diff/review rows use .ce-well with zero box-in-box nesting", () => {
    setStoredUiStyle("lab");
    const run = makeRun();
    const plan: SaveSyncPlan = {
      items: [
        {
          id: "save-mon-1",
          kind: "updated",
          record: {
            locationId: "starter",
            outcome: "caught",
            pokemonSlug: "bulbasaur",
            nickname: "Sprout",
            level: 18,
            status: "party",
            deathNote: "",
          },
          changes: ["Lv. 16 → 18"],
          lockedFieldsPreserved: [],
          needsCustomLocation: false,
        },
      ],
      addedCount: 0,
      updatedCount: 1,
      unchangedCount: 0,
      lockedFieldsPreservedCount: 0,
      badgesToMark: [],
      badgesToUnmark: [],
      storyBossesToMark: [],
      ambiguousMatches: [
        {
          saveItemId: "save-amb-1",
          pokemonSlug: "flabebe",
          displayName: "Flabébé",
          nickname: "Petal",
          level: 10,
          reason: "Same species in tracker",
          isIdentityCollision: false,
          candidates: [
            { locationId: "route-1", pokemonSlug: "flabebe", nickname: "Petal", level: 10, reason: "Species match" },
          ],
        },
      ],
      missingPokemon: [
        {
          locationId: "route-1",
          record: run.encounters["route-1"],
        },
      ],
      pcBoxesComplete: true,
      requiresReview: true,
      assessment: {
        isDuplicateFile: false,
        isPossibleRollback: true,
        isTrainerMismatch: false,
        isGameMismatch: false,
        hasConflictingSignals: false,
        reasons: ["Playtime went backwards"],
        comparisons: [
          { signal: "playtime", label: "Playtime", previous: "10h", incoming: "8h", status: "older" },
        ],
      },
    } as unknown as SaveSyncPlan;

    act(() => {
      root.render(
        <SettingsProvider>
          <SaveSyncReviewPanel
            bundle={bundle}
            run={run}
            plan={plan}
            decisions={{ rollbackAction: "accept-save" }}
            onChangeDecisions={vi.fn()}
          />
        </SettingsProvider>,
      );
    });

    // Outer rollback, ambiguous, missing, and diff containers are .ce-sheet
    expect(container.querySelector('section[aria-label="Save progress review"]')?.className).toContain("ce-sheet");
    expect(container.querySelector('section[aria-label="Confirm Pokémon matches"]')?.className).toContain("ce-sheet");
    expect(container.querySelector('section[aria-label="Missing Pokémon review"]')?.className).toContain("ce-sheet");

    // Inner comparison table, match cards, missing cards, and diff rows are .ce-well with ZERO .ce-sheet inside .ce-sheet
    expect(container.querySelector(".ce-sheet .ce-sheet")).toBeNull();
    const diffRow = Array.from(container.querySelectorAll(".ce-sheet .ce-well")).find((el) =>
      el.textContent?.includes("Lv. 16 → 18"),
    );
    expect(diffRow).toBeDefined();
    assertNoRawUtilitiesOnPrimitives(container);
  });
});
