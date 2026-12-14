import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { loadTestBundle } from "../data/testBundle";
import { SettingsProvider } from "../state/settingsStore";
import { createNewRun, runReducer } from "../state/runStore";
import { BossVictoryModal } from "./BossVictoryModal";

const platinumBundle = loadTestBundle("platinum");

function makeRunWithPartyAndBox() {
  const base = createNewRun("platinum", "Queue Test", []);
  return {
    ...base,
    partyOrder: ["starter"],
    encounters: {
      starter: {
        locationId: "starter",
        outcome: "caught" as const,
        pokemonSlug: "infernape",
        nickname: "Blaze",
        level: 48,
        status: "party" as const,
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
      },
      "route-201": {
        locationId: "route-201",
        outcome: "caught" as const,
        pokemonSlug: "staraptor",
        nickname: "Wing",
        level: 42,
        status: "box" as const,
        deathNote: "",
        caughtAt: "2026-01-02T00:00:00.000Z",
      },
    },
  };
}

describe("BossVictoryModal stacked queue mode", () => {
  it("renders queue progress, up-next hint, Skip All, Save & Next, and boxed/fallen swap drawer", () => {
    const [trainerId, trainer] = Object.entries(platinumBundle.trainers).find(([, t]) => t.badge_number === 7)!;
    const html = renderToStaticMarkup(
      <SettingsProvider>
        <BossVictoryModal
          bundle={platinumBundle}
          run={makeRunWithPartyAndBox()}
          trainerId={trainerId}
          trainer={trainer}
          queue={{
            current: 1,
            total: 3,
            nextTrainerName: "Leader Volkner",
            onSkipAll: vi.fn(),
          }}
          onSave={vi.fn()}
          onClose={vi.fn()}
        />
      </SettingsProvider>,
    );

    expect(html).toContain("1 of 3");
    expect(html).not.toContain("Boss 1 of 3");
    expect(html).toContain("Up next:");
    expect(html).toContain("Leader Volkner");
    expect(html).toContain("Skip All (3)");
    expect(html).toContain("Save &amp; Next");
    expect(html).not.toContain("Go Back");
    expect(html).toContain(">Team</h3>");
    expect(html).not.toContain("1 / 6");
    expect(html).toContain("Swap in Boxed &amp; Fallen Pokémon (1)");
  });

  it("renders Go Back and Save Winning Team on the last card without Final boss text", () => {
    const [trainerId, trainer] = Object.entries(platinumBundle.trainers).find(([, t]) => t.badge_number === 8)!;
    const html = renderToStaticMarkup(
      <SettingsProvider>
        <BossVictoryModal
          bundle={platinumBundle}
          run={makeRunWithPartyAndBox()}
          trainerId={trainerId}
          trainer={trainer}
          queue={{
            current: 3,
            total: 3,
            nextTrainerName: null,
            onGoBack: vi.fn(),
            onSkipAll: vi.fn(),
          }}
          onSave={vi.fn()}
          onClose={vi.fn()}
        />
      </SettingsProvider>,
    );

    expect(html).toContain("3 of 3");
    expect(html).not.toContain("Final boss in queue");
    expect(html).toContain("Go Back");
    expect(html).toContain("Save Winning Team");
    expect(html).not.toContain("Skip All");
  });

  it("renders the fainted toggle button and highlights pre-marked fallen team members", () => {
    const [trainerId, trainer] = Object.entries(platinumBundle.trainers).find(([, t]) => t.badge_number === 7)!;
    const run = makeRunWithPartyAndBox();
    run.beatenTrainers[trainerId] = {
      beaten: true,
      teamLocationIds: ["starter"],
      fallenLocationIds: ["starter"],
    };

    const html = renderToStaticMarkup(
      <SettingsProvider>
        <BossVictoryModal
          bundle={platinumBundle}
          run={run}
          trainerId={trainerId}
          trainer={trainer}
          isEditing
          onSave={vi.fn()}
          onClose={vi.fn()}
        />
      </SettingsProvider>,
    );

    expect(html).toContain("Unmark Blaze as fainted");
    expect(html).toContain("border-rose-400");
  });

  it("persists fallenLocationIds in runReducer and filters out deselected members", () => {
    const run = makeRunWithPartyAndBox();
    const initial = { version: 1 as const, activeRunId: run.id, runs: [run] };
    const next = runReducer(initial, {
      type: "SET_TRAINER_VICTORY_DETAILS",
      trainerId: "gym-7",
      teamLocationIds: ["starter"],
      mvpLocationId: null,
      fallenLocationIds: ["starter", "route-201"],
      notes: "",
    });

    expect(next.runs[0].beatenTrainers["gym-7"]?.fallenLocationIds).toEqual(["starter"]);
  });
});
