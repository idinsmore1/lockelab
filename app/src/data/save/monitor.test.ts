import { describe, expect, it, vi } from "vitest";
import type { FileSystemFileHandleLike } from "../../hooks/useSaveFileHandle";
import { loadTestBundle } from "../testBundle";
import type { RunState } from "../../types/run";
import { computeSha256Hex } from "./hash";
import { evaluateAutoSyncReview, readStableSaveFile, loadMonitorPref, rememberLinkedSave, resolveGraveBoxIndex, saveMonitorPref } from "./monitor";
import { buildSaveSyncPlan, type SaveSyncPlan } from "./reconcile";
import type { ParsedSaveFile } from "./types";

const yellowBundle = loadTestBundle("yellow");
const platinumBundle = loadTestBundle("platinum");

function makeParsedSave(overrides: Partial<ParsedSaveFile> = {}): ParsedSaveFile {
  return {
    generation: 1,
    gameHint: "yellow",
    gameHintLabel: "Gen 1 · Yellow",
    trainerName: "ASH",
    trainerId: 13579,
    badgeCount: 2,
    party: [],
    boxes: [],
    boxMeta: [],
    fileName: "yellow.sav",
    ...overrides,
  };
}

function makeEmptyPlan(parsed: ParsedSaveFile, overrides: Partial<SaveSyncPlan> = {}): SaveSyncPlan {
  return {
    parsed,
    items: [],
    badgesToMark: [],
    badgesToUnmark: [],
    storyBossesToMark: [],
    partyOrder: [],
    warnings: [],
    addedCount: 0,
    updatedCount: 0,
    unchangedCount: 0,
    assessment: {
      isDuplicateFile: false,
      isTrainerMismatch: false,
      isGameMismatch: false,
      isPossibleRollback: false,
      hasConflictingSignals: false,
      severity: "none",
      reasons: [],
      comparisons: [],
    },
    ambiguousMatches: [],
    missingPokemon: [],
    pcBoxesComplete: true,
    requiresReview: false,
    lockedFieldsPreservedCount: 0,
    options: { syncBadges: true, includeBoxes: true, graveBoxIndex: null },
    ...overrides,
  };
}

function makeMinimalRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-test-1",
    name: "Yellow Test",
    gameId: "yellow",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: {},
    beatenTrainers: {},
    ...overrides,
  };
}

describe("readStableSaveFile", () => {
  it("waits for a multi-step emulator write to settle and returns one ready result", async () => {
    const partial1 = new Uint8Array([1, 2, 3, 4]);
    const partial2 = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const finalBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const reads = [partial1, partial2, finalBytes, finalBytes];
    let idx = 0;

    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "yellow.sav",
      queryPermission: async () => "granted",
      getFile: async () => {
        const chunk = reads[Math.min(idx, reads.length - 1)]!;
        idx += 1;
        return new File([chunk], "yellow.sav", { lastModified: 1000 + idx });
      },
    };

    const parseBuffer = vi.fn(() => makeParsedSave());
    const sleep = vi.fn(async () => {});

    const res = await readStableSaveFile({
      handle,
      lastAcceptedSha256: null,
      settleMs: 10,
      maxAttempts: 4,
      sleep,
      parseBuffer,
    });

    expect(res.kind).toBe("ready");
    if (res.kind === "ready") {
      expect(res.bytes).toEqual(finalBytes);
      expect(res.sha256).toBe(await computeSha256Hex(finalBytes));
    }
    expect(parseBuffer).toHaveBeenCalledTimes(1);
    expect(idx).toBe(4);
  });

  it("retries incomplete/corrupt checksum writes up to maxAttempts and fails cleanly without mutating state", async () => {
    const corrupt = new Uint8Array([0, 0, 0, 0]);
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "broken.sav",
      queryPermission: async () => "granted",
      getFile: async () => new File([corrupt], "broken.sav"),
    };

    const parseBuffer = vi.fn(() => {
      throw new Error("Invalid checksum");
    });

    const res = await readStableSaveFile({
      handle,
      lastAcceptedSha256: null,
      settleMs: 5,
      maxAttempts: 3,
      sleep: async () => {},
      parseBuffer,
    });

    expect(res).toEqual({ kind: "error", message: "Invalid checksum" });
    expect(parseBuffer).toHaveBeenCalledTimes(3);
  });

  it("skips identical, editor-handled, and dismissed hashes without parsing", async () => {
    const bytes = new Uint8Array([42, 43, 44, 45]);
    const hash = await computeSha256Hex(bytes);
    const parseBuffer = vi.fn(() => makeParsedSave());
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "yellow.sav",
      getFile: async () => new File([bytes], "yellow.sav"),
    };

    const unchanged = await readStableSaveFile({
      handle,
      lastAcceptedSha256: hash,
      parseBuffer,
      sleep: async () => {},
    });
    expect(unchanged).toEqual({ kind: "unchanged", sha256: hash });

    const handled = await readStableSaveFile({
      handle,
      lastAcceptedSha256: "other-hash",
      isEditorHandled: (h) => h === hash,
      parseBuffer,
      sleep: async () => {},
    });
    expect(handled).toEqual({ kind: "editor-handled", sha256: hash });

    const dismissed = await readStableSaveFile({
      handle,
      lastAcceptedSha256: "other-hash",
      isDismissed: (h) => h === hash,
      parseBuffer,
      sleep: async () => {},
    });
    expect(dismissed).toEqual({ kind: "dismissed", sha256: hash });
    expect(parseBuffer).not.toHaveBeenCalled();
  });

  it("stops with permission-lost when permission is revoked or getFile throws NotAllowedError", async () => {
    const promptHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "platinum.dsv",
      queryPermission: async () => "prompt",
      getFile: async () => new File([new Uint8Array([1])], "platinum.dsv"),
    };
    const res1 = await readStableSaveFile({
      handle: promptHandle,
      lastAcceptedSha256: null,
      sleep: async () => {},
    });
    expect(res1.kind).toBe("permission-lost");

    const revokedHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "platinum.dsv",
      getFile: async () => {
        throw new DOMException("Permission revoked", "NotAllowedError");
      },
    };
    const res2 = await readStableSaveFile({
      handle: revokedHandle,
      lastAcceptedSha256: null,
      sleep: async () => {},
    });
    expect(res2.kind).toBe("permission-lost");
  });

  it("aborts immediately when isStale becomes true mid-read", async () => {
    let stale = false;
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "yellow.sav",
      getFile: async () => new File([new Uint8Array([1, 2, 3])], "yellow.sav"),
    };

    const res = await readStableSaveFile({
      handle,
      lastAcceptedSha256: null,
      settleMs: 10,
      sleep: async () => {
        stale = true;
      },
      isStale: () => stale,
    });

    expect(res).toEqual({ kind: "aborted" });
  });
});

describe("evaluateAutoSyncReview", () => {
  it("allows clean bag-only / inventory-only updates without requiring review", () => {
    const parsed = makeParsedSave({ badgeCount: 2, trainerId: 13579, trainerName: "ASH" });
    const plan = makeEmptyPlan(parsed, { unchangedCount: 2 });
    const evalRes = evaluateAutoSyncReview(parsed, plan, yellowBundle, makeMinimalRun(), 2, {
      runId: "run-test-1",
      revision: 1,
      fileName: "yellow.sav",
      sha256: "old-hash",
      byteLength: 32768,
      acceptedAt: 1000,
      source: "manual-import",
      generation: 1,
      trainerName: "ASH",
      trainerId: 13579,
      badgeCount: 2,
    });

    expect(evalRes.requiresReview).toBe(false);
    expect(evalRes.hasTrackerChanges).toBe(false);
  });

  it("flags trainer mismatch, generation mismatch, and older badge count for review", () => {
    const parsed = makeParsedSave({
      generation: 3,
      badgeCount: 1,
      trainerName: "MAY",
      trainerId: 54321,
    });
    const plan = makeEmptyPlan(parsed, { warnings: ["Different game family"] });

    const evalRes = evaluateAutoSyncReview(parsed, plan, yellowBundle, makeMinimalRun(), 3, {
      runId: "run-test-1",
      revision: 1,
      fileName: "yellow.sav",
      sha256: "old-hash",
      byteLength: 32768,
      acceptedAt: 1000,
      source: "manual-import",
      generation: 1,
      trainerName: "ASH",
      trainerId: 13579,
      badgeCount: 3,
    });

    expect(evalRes.requiresReview).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("Gen 3"))).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("Trainer ID changed"))).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("fewer badges"))).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("Different game family"))).toBe(true);
  });

  it("flags Phase 2 rollback assessment, ambiguous matches, and missing Pokémon for review", () => {
    const parsed = makeParsedSave({ badgeCount: 2, trainerId: 13579, trainerName: "ASH" });
    const plan = makeEmptyPlan(parsed, {
      requiresReview: true,
      assessment: {
        isDuplicateFile: false,
        isTrainerMismatch: false,
        isGameMismatch: false,
        isPossibleRollback: true,
        hasConflictingSignals: false,
        severity: "warning",
        reasons: ["Save counter decreased (42 → 39)."],
        comparisons: [],
      },
      missingPokemon: [
        {
          encounterId: "enc-1",
          locationId: "route-1",
          record: {
            encounterId: "enc-1",
            locationId: "route-1",
            outcome: "caught",
            pokemonSlug: "pidgey",
            nickname: "Birdie",
            level: 10,
            status: "box",
            deathNote: "",
            caughtAt: "2026-01-01T00:00:00.000Z",
          },
          defaultResolution: "keep",
        },
      ],
    });

    const evalRes = evaluateAutoSyncReview(parsed, plan, yellowBundle, makeMinimalRun(), 2, null);
    expect(evalRes.requiresReview).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("Save counter decreased"))).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("missing from this save"))).toBe(true);
  });

  it("flags manual Check Now conflict when tracker has more badges than unchanged save file", () => {
    const parsed = makeParsedSave({ badgeCount: 7, trainerId: 13579, trainerName: "ASH" });
    const plan = makeEmptyPlan(parsed, {
      requiresReview: true,
      assessment: {
        isDuplicateFile: true,
        isTrainerMismatch: false,
        isGameMismatch: false,
        isPossibleRollback: true,
        hasConflictingSignals: false,
        severity: "conflict",
        reasons: ["Badge count decreased (8 → 7)."],
        comparisons: [],
      },
    });

    const evalRes = evaluateAutoSyncReview(parsed, plan, yellowBundle, makeMinimalRun(), 8, {
      runId: "run-test-1",
      revision: 1,
      fileName: "yellow.sav",
      sha256: "same-hash",
      byteLength: 32768,
      acceptedAt: 1000,
      source: "manual-import",
      generation: 1,
      trainerName: "ASH",
      trainerId: 13579,
      badgeCount: 7,
    });

    expect(evalRes.requiresReview).toBe(true);
    expect(evalRes.reasons.some((r) => r.includes("while your tracker records 8"))).toBe(true);
  });

  it("treats a Gen 4 legacy-decoded trainer name as equal to the corrected name without triggering review", () => {
    const parsed = makeParsedSave({
      generation: 4,
      gameHint: "platinum",
      gameHintLabel: "Gen 4 · Platinum",
      locationTable: "gen4",
      trainerName: "Élea",
      trainerId: 54321,
      secretId: 12345,
      badgeCount: 2,
      saveCounter: 12,
      playtimeSeconds: 4000,
      fileName: "platinum.dsv",
    });
    const run = makeMinimalRun({
      gameId: "platinum",
      lastSave: {
        hash: "old-hash",
        fileName: "platinum.dsv",
        byteLength: 524410,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        generation: 4,
        gameHint: "platinum",
        gameHintLabel: "Gen 4 · Platinum",
        trainerName: "lea",
        trainerId: 54321,
        secretId: 12345,
        saveCounter: 10,
        playtimeSeconds: 3600,
        badgeCount: 2,
        totalPokemonCount: 0,
        maxLevel: null,
        totalExp: null,
        pcBoxesComplete: true,
      },
    });
    const prevSummary = {
      runId: "run-test-1",
      revision: 1,
      fileName: "platinum.dsv",
      sha256: "old-hash",
      byteLength: 524410,
      acceptedAt: 1000,
      source: "manual-import" as const,
      generation: 4 as const,
      trainerName: "lea",
      trainerId: 54321,
      badgeCount: 2,
    };

    // Isolate monitor.ts's own trainer-name comparison
    const directEval = evaluateAutoSyncReview(parsed, makeEmptyPlan(parsed), platinumBundle, run, 2, prevSummary);
    expect(directEval.requiresReview).toBe(false);
    expect(directEval.reasons.some((r) => r.includes("Trainer name changed"))).toBe(false);

    // End-to-end with buildSaveSyncPlan
    const syncPlan = buildSaveSyncPlan(parsed, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const fullEval = evaluateAutoSyncReview(parsed, syncPlan, platinumBundle, run, 2, prevSummary);
    expect(fullEval.requiresReview).toBe(false);
    expect(fullEval.reasons).toEqual([]);
  });

  it("still flags a genuinely different Gen 4 name, a changed TID with legacy name, and non-Gen-4 legacy-looking pairs", () => {
    const gen4PrevSummary = {
      runId: "run-test-1",
      revision: 1,
      fileName: "platinum.dsv",
      sha256: "old-hash",
      byteLength: 524410,
      acceptedAt: 1000,
      source: "manual-import" as const,
      generation: 4 as const,
      trainerName: "lea",
      trainerId: 54321,
      badgeCount: 2,
    };
    const gen4Base = makeParsedSave({
      generation: 4,
      gameHint: "platinum",
      gameHintLabel: "Gen 4 · Platinum",
      trainerId: 54321,
      badgeCount: 2,
      fileName: "platinum.dsv",
    });
    const gen4Run = makeMinimalRun({ gameId: "platinum" });

    const diffNameSave = { ...gen4Base, trainerName: "Lucas" };
    const diffNameEval = evaluateAutoSyncReview(diffNameSave, makeEmptyPlan(diffNameSave), platinumBundle, gen4Run, 2, gen4PrevSummary);
    expect(diffNameEval.requiresReview).toBe(true);
    expect(diffNameEval.reasons.some((r) => r.includes("Trainer name changed"))).toBe(true);

    const diffTidSave = { ...gen4Base, trainerName: "Élea", trainerId: 99999 };
    const diffTidEval = evaluateAutoSyncReview(diffTidSave, makeEmptyPlan(diffTidSave), platinumBundle, gen4Run, 2, gen4PrevSummary);
    expect(diffTidEval.requiresReview).toBe(true);
    expect(diffTidEval.reasons.some((r) => r.includes("Trainer ID changed"))).toBe(true);

    const g1Save = makeParsedSave({ generation: 1, trainerName: "Élea", trainerId: 13579, badgeCount: 2 });
    const g1Eval = evaluateAutoSyncReview(g1Save, makeEmptyPlan(g1Save), yellowBundle, makeMinimalRun(), 2, {
      ...gen4PrevSummary,
      fileName: "yellow.sav",
      byteLength: 32768,
      generation: 1,
      trainerName: "lea",
      trainerId: 13579,
    });
    expect(g1Eval.requiresReview).toBe(true);
    expect(g1Eval.reasons.some((r) => r.includes("Trainer name changed"))).toBe(true);
  });
});

it("starts monitoring supported links locally, respecting the device switch and download pause", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  try {
    expect(loadMonitorPref("new").enabled).toBe(false);
    // Accepting an import records this flag before React applies the handle.
    saveMonitorPref("new", { pausedAfterActiveDownload: false });
    expect(rememberLinkedSave("new", "game.dsv", true).enabled).toBe(true);
    saveMonitorPref("new", { enabled: false });
    expect(rememberLinkedSave("new", "another.dsv", true).enabled).toBe(false);
    saveMonitorPref("new", { enabled: true });
    expect(rememberLinkedSave("new", "another.dsv", true).enabled).toBe(true);
    expect(rememberLinkedSave("unsupported", "game.sav", false).enabled).toBe(false);
    saveMonitorPref("download", { pausedAfterActiveDownload: true });
    expect(rememberLinkedSave("download", "old.sav", true).pausedAfterActiveDownload).toBe(true);
    expect([...storage.keys()]).toEqual(["lockelab:save-monitor-prefs:v1"]);

    // Grave box preference persists custom box indices and explicit None (`null`), falling back to auto-detect only when unset.
    const boxMeta = [
      { index: 0, name: "BOX 1", count: 5 },
      { index: 1, name: "6 FEET", count: 2 },
      { index: 2, name: "GRAVE", count: 0 },
    ];
    expect(resolveGraveBoxIndex("grave-run", { boxMeta })).toBe(2);
    saveMonitorPref("grave-run", { graveBoxIndex: 1 });
    expect(resolveGraveBoxIndex("grave-run", { boxMeta })).toBe(1);
    saveMonitorPref("grave-run", { graveBoxIndex: null });
    expect(resolveGraveBoxIndex("grave-run", { boxMeta })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
