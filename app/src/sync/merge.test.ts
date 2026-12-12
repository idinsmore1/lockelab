import { describe, expect, it } from "vitest";
import type { AcceptedSaveFingerprint, EncounterRecord, RunState } from "../types/run";
import { mergeRun, validateRunState } from "./merge";

function makeEncounter(overrides: Partial<EncounterRecord> = {}): EncounterRecord {
  return {
    locationId: "route-1",
    outcome: "caught",
    pokemonSlug: "pidgey",
    nickname: "Pip",
    level: 5,
    status: "party",
    deathNote: "",
    caughtAt: "2026-01-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-1",
    name: "Platinum Nuzlocke",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: ["first-encounter", "dupes-clause"],
    encounters: {},
    beatenTrainers: {},
    ...overrides,
  };
}

function makeFingerprint(hash: string, acceptedAt = "2026-01-02T00:00:00.000Z"): AcceptedSaveFingerprint {
  return {
    hash,
    fileName: "platinum.dsv",
    byteLength: 524410,
    acceptedAt,
    generation: 4,
    gameHint: "platinum",
    gameHintLabel: "Gen 4 · Platinum",
    trainerName: "Lucas",
    trainerId: 12345,
    badgeCount: 2,
    pcBoxesComplete: true,
  };
}

describe("validateRunState", () => {
  it("validates a RunState while preserving its exact id, createdAt, and Phase 2 fields", () => {
    const input = makeRun({
      id: "run-keep-exact-id",
      createdAt: "2025-12-25T12:34:56.000Z",
      schemaVersion: 2,
      encounters: {
        "route-1": makeEncounter({
          encounterId: "enc-1",
          status: "released",
          lockedFields: { ability: true },
          ability: "intimidate",
        }),
      },
      confirmedSaveMatches: {
        "g4:123:456": {
          saveIdentity: "g4:123:456",
          encounterId: "enc-1",
          pokemonSlug: "pidgey",
          confirmedAt: "2026-01-02T00:00:00.000Z",
        },
      },
      lastSave: makeFingerprint("abc123"),
    });

    const res = validateRunState(input);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.run.id).toBe("run-keep-exact-id");
    expect(res.run.createdAt).toBe("2025-12-25T12:34:56.000Z");
    expect(res.run.schemaVersion).toBe(2);
    expect(res.run.encounters["route-1"]?.encounterId).toBe("enc-1");
    expect(res.run.encounters["route-1"]?.lockedFields).toEqual({ ability: true });
    expect(res.run.encounters["route-1"]?.status).toBe("released");
    expect(res.run.confirmedSaveMatches?.["g4:123:456"]?.encounterId).toBe("enc-1");
    expect(res.run.lastSave?.hash).toBe("abc123");
  });

  it("rejects prototype-polluting keys and malformed encounter fields", () => {
    const badKey = JSON.parse(
      '{"id":"run-1","name":"Test","gameId":"platinum","createdAt":"2026-01-01T00:00:00Z","rules":[],"encounters":{"__proto__":{}},"beatenTrainers":{}}',
    );
    expect(validateRunState(badKey).ok).toBe(false);

    const badStatus = makeRun({
      encounters: {
        "route-1": { ...makeEncounter(), status: "fainted" as unknown as EncounterRecord["status"] },
      },
    });
    expect(validateRunState(badStatus).ok).toBe(false);
  });
});

describe("mergeRun (three-way merge)", () => {
  it("merges desktop catch and offline phone death note cleanly in EITHER order", () => {
    const starter = makeEncounter({
      locationId: "__starter__",
      pokemonSlug: "turtwig",
      nickname: "Twiggy",
      level: 12,
      status: "party",
      caughtAt: "2026-01-01T01:00:00.000Z",
    });
    const base = makeRun({
      encounters: { __starter__: starter },
      partyOrder: ["__starter__"],
    });

    // Desktop adds a new catch on route-201 into the party.
    const routeCatch = makeEncounter({
      locationId: "route-201",
      pokemonSlug: "starly",
      nickname: "Birb",
      level: 4,
      status: "party",
      caughtAt: "2026-01-01T02:00:00.000Z",
    });
    const desktop = makeRun({
      encounters: { __starter__: starter, "route-201": routeCatch },
      partyOrder: ["__starter__", "route-201"],
    });

    // Offline phone records a death + deathNote on the starter.
    const phone = makeRun({
      encounters: {
        __starter__: { ...starter, status: "dead", deathNote: "Crit by Roark's Cranidos" },
      },
      partyOrder: [],
    });

    const mergeAB = mergeRun(base, desktop, phone);
    const mergeBA = mergeRun(base, phone, desktop);

    expect(mergeAB.status).toBe("merged");
    expect(mergeBA.status).toBe("merged");
    if (mergeAB.status !== "merged" || mergeBA.status !== "merged") return;

    expect(mergeAB.merged).toEqual(mergeBA.merged);
    expect(mergeAB.merged.encounters.__starter__.status).toBe("dead");
    expect(mergeAB.merged.encounters.__starter__.deathNote).toBe("Crit by Roark's Cranidos");
    expect(mergeAB.merged.encounters["route-201"].nickname).toBe("Birb");
    // Dead starter is removed from partyOrder while the new catch remains!
    expect(mergeAB.merged.partyOrder).toEqual(["route-201"]);
  });

  it("applies identical edits once (including concurrent identical trainer beats with differing beatenAt)", () => {
    const base = makeRun();
    const local = makeRun({
      rules: ["first-encounter", "dupes-clause", "set-mode"],
      beatenTrainers: {
        roark: { beaten: true, beatenAt: "2026-01-02T10:00:05.000Z" },
      },
    });
    const remote = makeRun({
      rules: ["first-encounter", "dupes-clause", "set-mode"],
      beatenTrainers: {
        roark: { beaten: true, beatenAt: "2026-01-02T10:00:01.000Z" },
      },
    });

    const res = mergeRun(base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status !== "merged") return;
    expect(res.merged.rules).toEqual(["first-encounter", "dupes-clause", "set-mode"]);
    expect(res.merged.beatenTrainers.roark).toEqual({
      beaten: true,
      beatenAt: "2026-01-02T10:00:01.000Z",
    });
  });

  it("preserves conflicting nicknames on the same Pokémon for review", () => {
    const base = makeRun({ encounters: { "route-1": makeEncounter({ nickname: "Pip" }) } });
    const local = makeRun({ encounters: { "route-1": makeEncounter({ nickname: "Sparky" }) } });
    const remote = makeRun({ encounters: { "route-1": makeEncounter({ nickname: "Bolt" }) } });

    const res = mergeRun(base, local, remote);
    expect(res.status).toBe("conflict");
    if (res.status !== "conflict") return;
    expect(res.reason).toBe("concurrent-edit");
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]).toMatchObject({
      path: "encounters.route-1.nickname",
      base: "Pip",
      local: "Sparky",
      remote: "Bolt",
    });
  });

  it("merges independent edits on the same Pokémon (evolution + held item + split EVs)", () => {
    const baseEnc = makeEncounter({
      pokemonSlug: "pidgey",
      level: 17,
      heldItem: null,
      evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    });
    const base = makeRun({ encounters: { "route-1": baseEnc } });
    const local = makeRun({
      encounters: {
        "route-1": {
          ...baseEnc,
          pokemonSlug: "pidgeotto",
          level: 18,
          evs: { hp: 0, attack: 12, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
        },
      },
    });
    const remote = makeRun({
      encounters: {
        "route-1": {
          ...baseEnc,
          heldItem: "oran-berry",
          evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 20 },
        },
      },
    });

    const res = mergeRun(base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status !== "merged") return;
    expect(res.merged.encounters["route-1"]).toMatchObject({
      pokemonSlug: "pidgeotto",
      level: 18,
      heldItem: "oran-berry",
      evs: { hp: 0, attack: 12, defense: 0, sp_atk: 0, sp_def: 0, speed: 20 },
    });
  });

  it("keeps field locks coupled with their values and conflicts when lock vs value diverge", () => {
    const baseEnc = makeEncounter({ ability: "static", level: 10 });
    const base = makeRun({ encounters: { "route-1": baseEnc } });

    // Case 1: local overrides & locks ability; remote only updates level -> clean merge!
    const localLocked = makeRun({
      encounters: {
        "route-1": {
          ...baseEnc,
          ability: "lightning-rod",
          lockedFields: { ability: true },
        },
      },
    });
    const remoteLevelUp = makeRun({
      encounters: { "route-1": { ...baseEnc, level: 15 } },
    });

    const cleanRes = mergeRun(base, localLocked, remoteLevelUp);
    expect(cleanRes.status).toBe("merged");
    if (cleanRes.status !== "merged") return;
    expect(cleanRes.merged.encounters["route-1"].ability).toBe("lightning-rod");
    expect(cleanRes.merged.encounters["route-1"].lockedFields).toEqual({ ability: true });
    expect(cleanRes.merged.encounters["route-1"].level).toBe(15);

    // Case 2: local locks ability (same value "static") while remote changes ability to "motor-drive" -> CONFLICT!
    const localLockOnly = makeRun({
      encounters: {
        "route-1": { ...baseEnc, lockedFields: { ability: true } },
      },
    });
    const remoteAbilityChange = makeRun({
      encounters: {
        "route-1": { ...baseEnc, ability: "motor-drive" },
      },
    });

    const conflictRes = mergeRun(base, localLockOnly, remoteAbilityChange);
    expect(conflictRes.status).toBe("conflict");
    if (conflictRes.status !== "conflict") return;
    expect(conflictRes.conflicts[0]?.path).toBe("encounters.route-1.ability");
  });

  it("flags conflicting identities (same location replacement & cross-location duplicate saveIdentity)", () => {
    const base = makeRun({
      encounters: {
        "route-1": makeEncounter({ locationId: "route-1", saveIdentity: "g4:111:1" }),
      },
    });

    // Local replaces encounter identity while remote edits nickname on old Pokémon.
    const localReplaced = makeRun({
      encounters: {
        "route-1": makeEncounter({
          locationId: "route-1",
          pokemonSlug: "shinx",
          saveIdentity: "g4:222:1",
          caughtAt: "2026-01-03T00:00:00.000Z",
        }),
      },
    });
    const remoteNick = makeRun({
      encounters: {
        "route-1": makeEncounter({
          locationId: "route-1",
          saveIdentity: "g4:111:1",
          nickname: "UpdatedPip",
        }),
      },
    });
    const idConflict = mergeRun(base, localReplaced, remoteNick);
    expect(idConflict.status).toBe("conflict");
    if (idConflict.status !== "conflict") return;
    expect(idConflict.reason).toBe("conflicting-identity");

    // Cross-location duplicate saveIdentity assigned concurrently on two different routes.
    const dupLocal = makeRun({
      encounters: {
        "route-1": base.encounters["route-1"],
        "route-2": makeEncounter({
          locationId: "route-2",
          pokemonSlug: "bidoof",
          saveIdentity: "g4:999:1",
        }),
      },
    });
    const dupRemote = makeRun({
      encounters: {
        "route-1": base.encounters["route-1"],
        "route-3": makeEncounter({
          locationId: "route-3",
          pokemonSlug: "bidoof",
          saveIdentity: "g4:999:1",
        }),
      },
    });
    const dupRes = mergeRun(base, dupLocal, dupRemote);
    expect(dupRes.status).toBe("conflict");
    if (dupRes.status !== "conflict") return;
    expect(dupRes.reason).toBe("conflicting-identity");
  });

  it("handles concurrent party membership: merges <= 6 commutatively, conflicts on > 6 overflow & conflicting reorders", () => {
    const fiveParty: Record<string, EncounterRecord> = {};
    for (let i = 1; i <= 5; i += 1) {
      fiveParty[`r-${i}`] = makeEncounter({
        locationId: `r-${i}`,
        pokemonSlug: "pidgey",
        nickname: `Mon${i}`,
        status: "party",
        caughtAt: `2026-01-01T0${i}:00:00.000Z`,
      });
    }
    const base5 = makeRun({
      encounters: fiveParty,
      partyOrder: ["r-1", "r-2", "r-3", "r-4", "r-5"],
    });

    // Local adds 6th party member, remote adds a different 6th party member -> total 7 -> party-overflow!
    const local6 = makeRun({
      encounters: {
        ...fiveParty,
        "r-6a": makeEncounter({ locationId: "r-6a", status: "party", caughtAt: "2026-01-02T01:00:00.000Z" }),
      },
      partyOrder: ["r-1", "r-2", "r-3", "r-4", "r-5", "r-6a"],
    });
    const remote6 = makeRun({
      encounters: {
        ...fiveParty,
        "r-6b": makeEncounter({ locationId: "r-6b", status: "party", caughtAt: "2026-01-02T02:00:00.000Z" }),
      },
      partyOrder: ["r-1", "r-2", "r-3", "r-4", "r-5", "r-6b"],
    });

    const overflow = mergeRun(base5, local6, remote6);
    expect(overflow.status).toBe("conflict");
    if (overflow.status !== "conflict") return;
    expect(overflow.reason).toBe("party-overflow");
    expect(overflow.conflicts[0]?.path).toBe("partyOrder");

    // Concurrent incompatible party reorders -> conflict!
    const reorderA = makeRun({ ...base5, partyOrder: ["r-2", "r-1", "r-3", "r-4", "r-5"] });
    const reorderB = makeRun({ ...base5, partyOrder: ["r-5", "r-4", "r-3", "r-2", "r-1"] });
    const reorderConflict = mergeRun(base5, reorderA, reorderB);
    expect(reorderConflict.status).toBe("conflict");
    if (reorderConflict.status !== "conflict") return;
    expect(reorderConflict.conflicts[0]?.path).toBe("partyOrder");

    // Independent party additions totaling <= 6 -> clean deterministic merge in either order!
    const base2 = makeRun({
      encounters: { "r-1": fiveParty["r-1"], "r-2": fiveParty["r-2"] },
      partyOrder: ["r-1", "r-2"],
    });
    const addA = makeRun({
      encounters: {
        ...base2.encounters,
        "r-a": makeEncounter({ locationId: "r-a", status: "party", caughtAt: "2026-01-02T01:00:00.000Z" }),
      },
      partyOrder: ["r-1", "r-2", "r-a"],
    });
    const addB = makeRun({
      encounters: {
        ...base2.encounters,
        "r-b": makeEncounter({ locationId: "r-b", status: "party", caughtAt: "2026-01-02T02:00:00.000Z" }),
      },
      partyOrder: ["r-1", "r-2", "r-b"],
    });
    const m1 = mergeRun(base2, addA, addB);
    const m2 = mergeRun(base2, addB, addA);
    expect(m1.status).toBe("merged");
    expect(m2.status).toBe("merged");
    if (m1.status !== "merged" || m2.status !== "merged") return;
    expect(m1.merged.partyOrder).toEqual(["r-1", "r-2", "r-a", "r-b"]);
    expect(m2.merged.partyOrder).toEqual(m1.merged.partyOrder);
  });

  it("flags diverged emulator save fingerprints and never combines them", () => {
    const base = makeRun({ lastSave: makeFingerprint("hash-base") });
    const local = makeRun({ lastSave: makeFingerprint("hash-device-a") });
    const remote = makeRun({ lastSave: makeFingerprint("hash-device-b") });

    const res = mergeRun(base, local, remote);
    expect(res.status).toBe("conflict");
    if (res.status !== "conflict") return;
    expect(res.reason).toBe("diverged-save");
    expect(res.conflicts[0]?.path).toBe("lastSave");
  });

  it("supports missing-base recovery: identical merges cleanly, differences produce missing-base conflict", () => {
    const a = makeRun({ name: "Run A" });
    const same = makeRun({ name: "Run A" });
    const diff = makeRun({ name: "Run B" });

    const ok = mergeRun(null, a, same);
    expect(ok.status).toBe("merged");

    const conflict = mergeRun(null, a, diff);
    expect(conflict.status).toBe("conflict");
    if (conflict.status !== "conflict") return;
    expect(conflict.reason).toBe("missing-base");
    expect(conflict.conflicts.map((c) => c.path)).toEqual(["name"]);
  });

  it("conflicts when one device deletes a custom location while the other adds an encounter to it", () => {
    const base = makeRun({
      customLocations: [{ id: "custom-egg", name: "Egg Hatch" }],
    });
    const localDeletedLoc = makeRun({ customLocations: [] });
    const remoteAddedEnc = makeRun({
      customLocations: [{ id: "custom-egg", name: "Egg Hatch" }],
      encounters: {
        "custom-egg": makeEncounter({ locationId: "custom-egg", pokemonSlug: "togepi" }),
      },
    });

    const res = mergeRun(base, localDeletedLoc, remoteAddedEnc);
    expect(res.status).toBe("conflict");
    if (res.status !== "conflict") return;
    expect(res.conflicts[0]?.path).toBe("customLocations.custom-egg");
  });
});
