import { afterEach, describe, expect, it } from "vitest";
import type { EncounterRecord, PersistedRunsV1, RunState } from "../types/run";
import { resetDefaultSyncDb } from "./db";
import {
  DISPLACED_COPY_SUFFIX,
  enroll,
  loadEnrolled,
  makeDisplacedCopy,
  saveEdits,
  type DisplacedEdit,
} from "./engine";
import { deepEqual } from "./merge";
import {
  applyEnabledRuns,
  dropResolvedConflicts,
  formatDisplacedNotice,
  planPostEnroll,
  reconcileSaveEdits,
  sameRunSets,
} from "./useCloudRuns";

function makeEncounter(locationId: string, nickname: string): EncounterRecord {
  return {
    locationId,
    outcome: "caught",
    pokemonSlug: "starly",
    nickname,
    level: 5,
    status: "party",
    deathNote: "",
    caughtAt: "2026-01-01T10:00:00.000Z",
    encounterId: `enc-${locationId}`,
  };
}

function makeRun(id: string, name: string): RunState {
  return {
    id,
    name,
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: {},
    beatenTrainers: {},
  };
}

describe("useCloudRuns rebase, displaced, and cross-tab helpers", () => {
  it("adopts rebased runs only when their on-screen snapshot still matches the saved request", () => {
    const guest = makeRun("guest-1", "Local Only");
    const run1Saved = makeRun("run-1", "Tab Edit");
    const run1Merged = makeRun("run-1", "Merged With Other Tab");
    const run2Saved = makeRun("run-2", "Saved Earlier");
    const run2NewerEdit = makeRun("run-2", "Edited While Saving");
    const run2Merged = makeRun("run-2", "Stale Merge");

    const state: PersistedRunsV1 = {
      version: 1,
      activeRunId: "run-1",
      runs: [guest, run1Saved, run2NewerEdit],
    };
    const { next, adopted } = reconcileSaveEdits({
      state, changes: [run1Saved, run2Saved], saved: { rebased: [run1Merged, run2Merged], displaced: [] },
      queue: new Map([["run-1", run1Saved], ["run-2", run2Saved]]), committed: new Map(),
    });
    expect(adopted.size).toBe(1);
    expect(adopted.get("run-1")).toBe(run1Merged);
    expect(next.activeRunId).toBe("run-1");
    expect(next.runs[0]).toBe(guest);
    expect(next.runs[1]).toBe(run1Merged);
    // run-2 was edited again while saveEdits was in flight -> never overwritten!
    expect(next.runs[2]).toBe(run2NewerEdit);

    // When nothing is eligible to adopt, returns the exact same state reference.
    const unchanged = reconcileSaveEdits({
      state, changes: [run2Saved], saved: { rebased: [run2Merged], displaced: [] },
      queue: new Map([["run-2", run2Saved]]), committed: new Map(),
    });
    expect(unchanged.adopted.size).toBe(0);
    expect(unchanged.next).toBe(state);
  });

  it("adopts kept runs for displaced edits and appends copies without changing the active run", () => {
    const guest = makeRun("guest-1", "Local Only");
    const run1Saved = makeRun("run-1", "Tab 2 Version");
    const run1Kept = makeRun("run-1", "Tab 1 Version");
    const run1Copy = makeRun("run-copy-1", "Tab 2 Version (Copy)");

    const state: PersistedRunsV1 = {
      version: 1,
      activeRunId: "run-1",
      runs: [guest, run1Saved],
    };
    const displaced: DisplacedEdit[] = [{ runId: "run-1", kept: run1Kept, copy: run1Copy }];
    const { next, adopted } = reconcileSaveEdits({
      state, changes: [run1Saved], saved: { rebased: [], displaced },
      queue: new Map([["run-1", run1Saved]]), committed: new Map(),
    });
    expect(adopted.size).toBe(1);
    expect(adopted.get("run-1")).toBe(run1Kept);
    // Active run stays on run-1 (copy is not made active).
    expect(next.activeRunId).toBe("run-1");
    expect(next.runs).toEqual([guest, run1Kept, run1Copy]);

    // A second clash appends another copy without replacing earlier copies or changing activeRunId.
    const run1SecondSaved = makeRun("run-1", "Tab 2 Third Edit");
    const run1SecondCopy = makeRun("run-copy-2", "Tab 2 Third Edit (Copy)");
    const secondState: PersistedRunsV1 = { ...next, runs: [guest, run1SecondSaved, run1Copy] };
    const second = reconcileSaveEdits({
      state: secondState, changes: [run1SecondSaved],
      saved: { rebased: [], displaced: [{ runId: "run-1", kept: run1Kept, copy: run1SecondCopy }] },
      queue: new Map([["run-1", run1SecondSaved]]), committed: new Map(),
    });
    expect(second.next.activeRunId).toBe("run-1");
    expect(second.next.runs).toEqual([guest, run1Kept, run1Copy, run1SecondCopy]);
  });

  it("leaves the on-screen run alone when the player typed again mid-save, while still preserving the displaced copy", () => {
    const run1Saved = makeRun("run-1", "Clashing Edit");
    const run1NewerTyping = makeRun("run-1", "Clashing Edit + Further Typing");
    const run1Kept = makeRun("run-1", "Other Tab Version");
    const run1Copy = makeRun("run-copy-1", "Clashing Edit (Copy)");

    const state: PersistedRunsV1 = {
      version: 1,
      activeRunId: "run-1",
      runs: [run1NewerTyping],
    };
    const { next, adopted } = reconcileSaveEdits({
      state, changes: [run1Saved],
      saved: { rebased: [], displaced: [{ runId: "run-1", kept: run1Kept, copy: run1Copy }] },
      queue: new Map([["run-1", run1Saved]]), committed: new Map(),
    });

    expect(adopted.size).toBe(0);
    expect(next.activeRunId).toBe("run-1");
    expect(next.runs[0]).toBe(run1NewerTyping);
    expect(next.runs[1]).toBe(run1Copy);
  });

  it("formats accurate player notices for adopted, left-on-screen, and mixed displacements", () => {
    const kept = makeRun("run-1", "Platinum");
    const copy1 = makeDisplacedCopy(kept);
    const copy2 = makeDisplacedCopy(makeRun("run-2", "Emerald"));

    expect(copy1.name).toBe(`Platinum ${DISPLACED_COPY_SUFFIX}`);

    const adoptedSingle = formatDisplacedNotice([{ runId: "run-1", kept, copy: copy1 }], {
      adoptedRunIds: new Set(["run-1"]),
    });
    expect(adoptedSingle).toContain("The other version is now on screen");
    expect(adoptedSingle).toContain(`"${copy1.name}"`);

    const leftAloneSingle = formatDisplacedNotice([{ runId: "run-1", kept, copy: copy1 }], {
      adoptedRunIds: new Set(),
    });
    expect(leftAloneSingle).toContain("Your newer edits were left on screen");
    expect(leftAloneSingle).toContain(`"${copy1.name}"`);

    const multi = [
      { runId: "run-1", kept, copy: copy1 },
      { runId: "run-2", kept: makeRun("run-2", "Emerald"), copy: copy2 },
    ];
    for (const [adoptedRunIds, wording] of [
      [new Set(["run-1", "run-2"]), "The other versions are now on screen"],
      [new Set<string>(), "Your newer edits were left on screen"],
      [new Set(["run-1"]), "Runs you were still editing were left on screen"],
    ] as const) {
      const message = formatDisplacedNotice(multi, { adoptedRunIds });
      expect(message).toContain(wording);
      expect(message).toContain('"Platinum (conflicting edits from another tab)"');
      expect(message).toContain('"Emerald (conflicting edits from another tab)"');
    }
  });

  it("compares enrolled run sets structurally regardless of array order", () => {
    const a = makeRun("run-a", "Alpha");
    const b = makeRun("run-b", "Beta");
    expect(sameRunSets([a, b], [structuredClone(b), structuredClone(a)], deepEqual)).toBe(true);
    expect(sameRunSets([a, b], [a, makeRun("run-b", "Changed")], deepEqual)).toBe(false);
    expect(sameRunSets([a], [a, b], deepEqual)).toBe(false);
  });

  it("treats a differing already-enrolled run during enable as a displacement without discarding guest edits", async () => {
    const guestVersion: RunState = {
      ...makeRun("run-1", "Platinum"),
      encounters: { "route-1": makeEncounter("route-1", "BidoofGuest") },
    };
    const otherTabStored: RunState = {
      ...makeRun("run-1", "Platinum"),
      encounters: { "route-1": makeEncounter("route-1", "StarlyCloud") },
    };

    // 1. No mid-enroll edit: guest version differs from already-enrolled stored snapshot -> displaced copy!
    const plan = planPostEnroll(guestVersion, otherTabStored, guestVersion, deepEqual);
    expect(plan).toEqual({ kind: "save-edited", current: guestVersion, base: null });
    if (plan.kind !== "save-edited") throw new Error("Expected a save");
    const stored = await enroll("acct-1", otherTabStored);
    const { displaced: [displaced] } = await saveEdits("acct-1", [plan.current], new Map([["run-1", plan.base]]));
    expect(displaced.runId).toBe("run-1");
    expect(displaced.kept).toEqual(stored);
    expect(displaced.copy.id).not.toBe("run-1");
    expect(displaced.copy.name).toBe(`Platinum ${DISPLACED_COPY_SUFFIX}`);
    expect(displaced.copy.encounters["route-1"].nickname).toBe("BidoofGuest");
    expect(await loadEnrolled("acct-1")).toEqual([stored, displaced.copy]);

    // 2. Player also edited mid-enroll while stored already diverged -> save with base: null so guest edits are never dropped.
    const editedMidEnroll: RunState = {
      ...guestVersion,
      beatenTrainers: { roark: { beaten: true } },
    };
    const divergedEditPlan = planPostEnroll(
      guestVersion,
      otherTabStored,
      editedMidEnroll,
      deepEqual,
    );
    expect(divergedEditPlan).toEqual({
      kind: "save-edited",
      current: editedMidEnroll,
      base: null,
    });

    // 3. Normal enroll where stored matches run and player edited mid-enroll -> save with base: run.
    const normalEditPlan = planPostEnroll(
      guestVersion,
      structuredClone(guestVersion),
      editedMidEnroll,
      deepEqual,
    );
    expect(normalEditPlan).toEqual({
      kind: "save-edited",
      current: editedMidEnroll,
      base: guestVersion,
    });
  });

  it("guards enable's final adoption so edits made while enroll/saveEdits awaited are deferred instead of overwritten", () => {
    const run1Original = makeRun("run-1", "Run 1 Guest");
    const run1Stored = makeRun("run-1", "Run 1 Stored");
    const run1Copy = makeDisplacedCopy(run1Original);
    const run2Original = makeRun("run-2", "Run 2 Original");
    const run2EditedMidEnable = makeRun("run-2", "Run 2 Typed Mid-Enable");

    const state: PersistedRunsV1 = {
      version: 1,
      activeRunId: "run-2",
      runs: [run1Original, run2EditedMidEnable],
    };
    const updates = new Map([
      ["run-1", { expected: run1Original, target: run1Stored, committedBase: run1Original }],
      ["run-2", { expected: run2Original, target: run2Original, committedBase: run2Original }],
    ]);

    const { next, adopted, deferred } = applyEnabledRuns(state, updates, [run1Copy]);
    // run-1 was still unchanged on screen -> adopts stored snapshot and appends displaced copy.
    expect(adopted.get("run-1")).toBe(run1Stored);
    expect(next.runs[0]).toBe(run1Stored);
    // run-2 was edited while enable awaited -> left untouched on screen and deferred for save!
    expect(adopted.has("run-2")).toBe(false);
    expect(next.runs[1]).toBe(run2EditedMidEnable);
    expect(deferred.get("run-2")).toEqual({ live: run2EditedMidEnable, base: run2Original });
    expect(next.runs[2]).toBe(run1Copy);
    expect(next.activeRunId).toBe("run-2");

    // Re-appending an already-present copy produces no duplicates; null activeRunId falls back to copy.
    expect(applyEnabledRuns(next, new Map(), [run1Copy]).next).toBe(next);
    const empty = applyEnabledRuns({ version: 1, activeRunId: null, runs: [] }, new Map(), [run1Copy]).next;
    expect(empty.activeRunId).toBe(run1Copy.id);
    expect(empty.runs).toEqual([run1Copy]);
  });

  it("produces exactly one displaced copy and cleanly rebases subsequent typing made during save", async () => {
    try {
      const base: RunState = {
        ...makeRun("run-1", "Platinum"),
        encounters: { "route-1": makeEncounter("route-1", "Sparky") },
      };
      await enroll("acct-1", base);

      // Tab 1 writes a clashing nickname to IndexedDB.
      const tab1Stored: RunState = {
        ...structuredClone(base),
        encounters: { "route-1": makeEncounter("route-1", "Volt") },
      };
      await saveEdits("acct-1", [tab1Stored], new Map([["run-1", base]]));

      // Tab 2 edits nickname to "Bolt" (edit1) and starts saveEdits.
      const edit1: RunState = {
        ...structuredClone(base),
        encounters: { "route-1": makeEncounter("route-1", "Bolt") },
      };
      // While saveEdits(edit1) is in flight, player in Tab 2 also marks Roark beaten (edit2).
      const edit2: RunState = {
        ...structuredClone(edit1),
        beatenTrainers: { roark: { beaten: true, beatenAt: "2026-01-01T02:00:00.000Z" } },
      };

      const committed = new Map<string, RunState>([["run-1", base]]);
      const queue = new Map<string, RunState>([["run-1", edit2]]);
      const stateDuringSave: PersistedRunsV1 = {
        version: 1,
        activeRunId: "run-1",
        runs: [edit2],
      };

      const save1 = await saveEdits("acct-1", [edit1], new Map([["run-1", committed.get("run-1") ?? null]]));
      expect(save1.displaced).toHaveLength(1);

      const rec1 = reconcileSaveEdits({
        state: stateDuringSave,
        changes: [edit1],
        saved: save1,
        queue,
        committed,
      });
      // Screen keeps edit2, copy1 is appended, committed advances to edit1, edit2 stays queued.
      expect(rec1.adopted.size).toBe(0);
      expect(rec1.next.runs[0]).toBe(edit2);
      expect(rec1.next.runs).toHaveLength(2);
      expect(rec1.next.runs[1].id).toBe(save1.displaced[0].copy.id);
      expect(committed.get("run-1")).toBe(edit1);
      expect(queue.get("run-1")).toBe(edit2);

      // Second queued save for edit2 rebases its delta (Roark) cleanly onto stored ("Volt") with ZERO second copy!
      const save2 = await saveEdits("acct-1", [edit2], new Map([["run-1", committed.get("run-1") ?? null]]));
      expect(save2.displaced).toEqual([]);
      expect(save2.rebased).toHaveLength(1);
      expect(save2.rebased[0].encounters["route-1"].nickname).toBe("Volt");
      expect(save2.rebased[0].beatenTrainers.roark?.beaten).toBe(true);

      const rec2 = reconcileSaveEdits({
        state: rec1.next,
        changes: [edit2],
        saved: save2,
        queue,
        committed,
      });
      expect(queue.size).toBe(0);
      expect(committed.get("run-1")).toEqual(save2.rebased[0]);
      // Exactly ONE copy in the run list, and the enrolled run has both Tab 1's Volt and Tab 2's Roark!
      expect(rec2.next.runs).toHaveLength(2);
      expect(rec2.next.runs[0].encounters["route-1"].nickname).toBe("Volt");
      expect(rec2.next.runs[0].beatenTrainers.roark?.beaten).toBe(true);
      expect(rec2.next.runs[1].encounters["route-1"].nickname).toBe("Bolt");
      expect((await loadEnrolled("acct-1"))[0].beatenTrainers.roark?.beaten).toBe(true);
    } finally {
      resetDefaultSyncDb();
    }
  });

  it("drops broadcast-resolved conflicts without touching unrelated conflicts", () => {
    const conflicts = [
      { id: "c1", runId: "run-1" },
      { id: "c2", runId: "run-2" },
    ];
    expect(dropResolvedConflicts(conflicts, ["run-1"])).toEqual([{ id: "c2", runId: "run-2" }]);
    expect(dropResolvedConflicts(conflicts, ["run-3"])).toBe(conflicts);
  });
});

afterEach(() => {
  resetDefaultSyncDb();
});
