import { describe, expect, it } from "vitest";
import { CURRENT_RUN_SCHEMA_VERSION, type RunState } from "../types/run";
import { validateRunData } from "./runValidation";

function makeBaseRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-1",
    name: "Platinum Run",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: ["Permadeath"],
    encounters: {
      "route-201": {
        encounterId: "enc-1",
        locationId: "route-201",
        outcome: "caught",
        pokemonSlug: "turtwig",
        nickname: "Twig",
        level: 5,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:00:00.000Z",
        lockedFields: { nickname: true },
      },
    },
    beatenTrainers: {
      "gym-1": {
        beaten: true,
        teamLocationIds: ["route-201"],
        fallenLocationIds: [],
      },
    },
    schemaVersion: CURRENT_RUN_SCHEMA_VERSION,
    ...overrides,
  };
}

describe("runValidation", () => {
  it("enforces strict schemaVersion and lockedFields in strict-local mode while allowing forward fields in forward-sync mode", () => {
    const futureRun = {
      ...makeBaseRun(),
      schemaVersion: CURRENT_RUN_SCHEMA_VERSION + 2,
      futureTopLevel: { flag: true },
      encounters: {
        "route-201": {
          ...makeBaseRun().encounters["route-201"],
          lockedFields: { nickname: true, futureField: true },
          fieldLocks: ["ability"],
          futureEncKey: "kept",
        },
      },
    };

    const strictRes = validateRunData(futureRun, "strict-local");
    expect(strictRes.ok).toBe(false);

    const forwardRes = validateRunData(futureRun, "forward-sync");
    expect(forwardRes.ok).toBe(true);
    if (forwardRes.ok) {
      expect(forwardRes.run.schemaVersion).toBe(CURRENT_RUN_SCHEMA_VERSION + 2);
      expect((forwardRes.run as unknown as Record<string, unknown>).futureTopLevel).toEqual({ flag: true });
      expect((forwardRes.run.encounters["route-201"] as unknown as Record<string, unknown>).futureEncKey).toBe("kept");
    }
  });

  it("enforces 17-field lastSave in strict-local mode vs 4-field lastSave in forward-sync mode", () => {
    const minimalLastSave = {
      ...makeBaseRun(),
      lastSave: {
        hash: "a".repeat(64),
        fileName: "platinum.dsv",
        byteLength: 524410,
        acceptedAt: "2026-01-02T00:00:00.000Z",
      },
    };

    expect(validateRunData(minimalLastSave, "strict-local").ok).toBe(false);
    const forwardRes = validateRunData(minimalLastSave, "forward-sync");
    expect(forwardRes.ok).toBe(true);
    if (forwardRes.ok) {
      expect(forwardRes.run.lastSave?.hash).toBe("a".repeat(64));
    }
  });

  it("keeps schemaVersion last in strict-local key order", () => {
    const res = validateRunData(makeBaseRun(), "strict-local");
    expect(res.ok).toBe(true);
    if (res.ok) {
      const keys = Object.keys(res.data);
      expect(keys[keys.length - 1]).toBe("schemaVersion");
    }
  });

  it("rejects invalid fallenLocationIds in both strict-local and forward-sync modes", () => {
    const badTrainer = {
      ...makeBaseRun(),
      beatenTrainers: {
        "gym-1": {
          beaten: true,
          fallenLocationIds: [123],
        },
      },
    };

    expect(validateRunData(badTrainer, "strict-local").ok).toBe(false);
    expect(validateRunData(badTrainer, "forward-sync").ok).toBe(false);
  });
});
