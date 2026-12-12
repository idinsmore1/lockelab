import { describe, expect, it, vi } from "vitest";
import type { FileSystemFileHandleLike } from "../../hooks/useSaveFileHandle";
import { loadTestBundle } from "../testBundle";
import type { RunState } from "../../types/run";
import { computeSha256Hex } from "./hash";
import { evaluateAutoSyncReview, readStableSaveFile, loadMonitorPref, rememberLinkedSave, saveMonitorPref } from "./monitor";
import type { SaveSyncPlan } from "./reconcile";
import type { ParsedSaveFile } from "./types";

const yellowBundle = loadTestBundle("yellow");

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
  } finally {
    vi.unstubAllGlobals();
  }
});
