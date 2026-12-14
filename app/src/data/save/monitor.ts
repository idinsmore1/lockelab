import type { FileSystemFileHandleLike } from "../../hooks/useSaveFileHandle";
import { loadJson, saveJson } from "../../state/storage";
import type { GameBundle } from "../../types/bundle";
import type { RunState } from "../../types/run";
import { getSaveFileSizeError, parseSaveBuffer } from "./detect";
import { computeSha256Hex, toExactArrayBuffer } from "./hash";
import type { AcceptedSaveSummary } from "./lifecycle";
import { isTrainerNameMismatch, type SaveSyncPlan } from "./reconcile";
import type { ParsedSaveFile } from "./types";

export const SAVE_MONITOR_PREFS_STORAGE_KEY = "lockelab:save-monitor-prefs:v1";
const MAX_MONITOR_PREF_ENTRIES = 64;

export type SaveMonitorStatus =
  | "unsupported"
  | "off"
  | "paused_no_file"
  | "paused_reconnect"
  | "paused_permission"
  | "paused_draft"
  | "paused_review"
  | "watching"
  | "reading"
  | "other_tab"
  | "error";

export interface SaveMonitorPref {
  enabled: boolean;
  disabledByUser?: boolean;
  lastLinkedFileName: string | null;
  pausedAfterActiveDownload?: boolean;
  /** User-selected grave box index for this run (`null` = explicitly None, `undefined` = auto-detect). */
  graveBoxIndex?: number | null;
  updatedAt: number;
}

type PersistedMonitorPrefs = Record<string, SaveMonitorPref>;

function loadAllMonitorPrefs(): PersistedMonitorPrefs {
  return loadJson<PersistedMonitorPrefs>(SAVE_MONITOR_PREFS_STORAGE_KEY, (raw) => {
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: PersistedMonitorPrefs = {};
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (!val || typeof val !== "object") continue;
        const v = val as Record<string, unknown>;
        if (typeof v.enabled !== "boolean") continue;
        out[key] = {
          enabled: v.enabled,
          // Old records did not distinguish a disabled switch from the default.
          disabledByUser: v.disabledByUser === true ||
            (v.disabledByUser === undefined && !v.enabled && Boolean(v.lastLinkedFileName)),
          lastLinkedFileName: typeof v.lastLinkedFileName === "string" ? v.lastLinkedFileName : null,
          pausedAfterActiveDownload: v.pausedAfterActiveDownload === true,
          ...(v.graveBoxIndex === null || (typeof v.graveBoxIndex === "number" && Number.isInteger(v.graveBoxIndex) && v.graveBoxIndex >= 0)
            ? { graveBoxIndex: v.graveBoxIndex }
            : {}),
          updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
        };
      }
      return out;
    } catch {
      return {};
    }
  });
}

function persistAllMonitorPrefs(prefs: PersistedMonitorPrefs, keepRunId?: string): void {
  const entries = Object.entries(prefs);
  if (entries.length > MAX_MONITOR_PREF_ENTRIES) {
    entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const excess = entries.length - MAX_MONITOR_PREF_ENTRIES;
    let removed = 0;
    for (const [key] of entries) {
      if (removed >= excess) break;
      if (key === keepRunId) continue;
      delete prefs[key];
      removed += 1;
    }
  }
  saveJson(SAVE_MONITOR_PREFS_STORAGE_KEY, prefs);
}

export function loadMonitorPref(runId: string): SaveMonitorPref {
  const all = loadAllMonitorPrefs();
  return (
    all[runId] ?? {
      enabled: false,
      lastLinkedFileName: null,
      pausedAfterActiveDownload: false,
      updatedAt: 0,
    }
  );
}

export function saveMonitorPref(runId: string, patch: Partial<Omit<SaveMonitorPref, "updatedAt">>): SaveMonitorPref {
  const all = loadAllMonitorPrefs();
  const prev = all[runId] ?? {
    enabled: false,
    lastLinkedFileName: null,
    pausedAfterActiveDownload: false,
    updatedAt: 0,
  };
  const next: SaveMonitorPref = {
    enabled: patch.enabled ?? prev.enabled,
    disabledByUser: patch.enabled === undefined ? prev.disabledByUser === true : !patch.enabled,
    lastLinkedFileName:
      patch.lastLinkedFileName !== undefined ? patch.lastLinkedFileName : prev.lastLinkedFileName,
    pausedAfterActiveDownload:
      patch.pausedAfterActiveDownload !== undefined
        ? patch.pausedAfterActiveDownload
        : prev.pausedAfterActiveDownload,
    ...(patch.graveBoxIndex !== undefined
      ? { graveBoxIndex: patch.graveBoxIndex }
      : prev.graveBoxIndex !== undefined
        ? { graveBoxIndex: prev.graveBoxIndex }
        : {}),
    updatedAt: Date.now(),
  };
  all[runId] = next;
  persistAllMonitorPrefs(all, runId);
  return next;
}

/** Called only after a readable handle is committed, never on file selection. */
export function rememberLinkedSave(runId: string, fileName: string, supported: boolean): SaveMonitorPref {
  const prev = loadMonitorPref(runId);
  const start = supported && !prev.disabledByUser && !prev.pausedAfterActiveDownload;
  return saveMonitorPref(runId, { lastLinkedFileName: fileName, ...(start ? { enabled: true } : {}) });
}

export function deleteMonitorPref(runId: string): void {
  const all = loadAllMonitorPrefs();
  if (!(runId in all)) return;
  delete all[runId];
  persistAllMonitorPrefs(all);
}

/** Resolves the grave box index for a run, preferring the saved user choice before name auto-detection. */
export function resolveGraveBoxIndex(runId: string, parsed: Pick<ParsedSaveFile, "boxMeta">): number | null {
  const saved = loadMonitorPref(runId).graveBoxIndex;
  if (saved === null) return null;
  if (typeof saved === "number" && parsed.boxMeta.some((b) => b.index === saved)) return saved;
  const detected = parsed.boxMeta.find((b) => /\b(dead|grave|graveyard|rip|fainted|fallen)\b/i.test(b.name));
  return detected ? detected.index : null;
}

export type StableReadResult =
  | { kind: "unchanged"; sha256: string }
  | { kind: "editor-handled"; sha256: string }
  | { kind: "dismissed"; sha256: string }
  | {
      kind: "ready";
      fileName: string;
      bytes: Uint8Array;
      sha256: string;
      parsed: ParsedSaveFile;
      lastModified: number;
    }
  | { kind: "permission-lost"; message: string }
  | { kind: "file-missing"; message: string }
  | { kind: "error"; message: string }
  | { kind: "aborted" };

export interface StableReadOptions {
  handle: FileSystemFileHandleLike;
  lastAcceptedSha256: string | null;
  isEditorHandled?: (sha256: string) => boolean;
  isDismissed?: (sha256: string) => boolean;
  /** Delay between consecutive reads to confirm the emulator finished writing. */
  settleMs?: number;
  /** Maximum attempts to obtain two consecutive identical reads and a valid parse. */
  maxAttempts?: number;
  /** Optional custom sleep function (for deterministic tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Optional custom parser (defaults to parseSaveBuffer). */
  parseBuffer?: (buffer: ArrayBuffer, fileName: string) => ParsedSaveFile;
  /** Optional custom hash function (defaults to computeSha256Hex). */
  hashBytes?: (bytes: Uint8Array) => Promise<string>;
  /** Checked before and after every async step to discard stale checks. */
  isStale?: () => boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function classifyHandleError(err: unknown, fileName: string): { kind: "permission-lost" | "file-missing" | "transient"; message: string } {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      kind: "permission-lost",
      message: `Permission to read "${fileName}" was revoked. Reconnect the save file or import manually.`,
    };
  }
  if (name === "NotFoundError") {
    return {
      kind: "file-missing",
      message: `Could not find "${fileName}". It may have been moved or renamed — reconnect or import manually.`,
    };
  }
  return {
    kind: "transient",
    message: err instanceof Error ? err.message : `Could not read "${fileName}".`,
  };
}

/**
 * Reads a linked save file safely while an emulator may be mid-write:
 * - Verifies read permission when supported.
 * - Skips identical, editor-handled, or already-dismissed file hashes.
 * - Waits for two consecutive byte-identical reads (confirming multi-step writes settled).
 * - Validates save format & checksums via `parseSaveBuffer`, retrying bounded times on incomplete writes.
 * - Guards every async boundary with `isStale()` so superseded checks abort cleanly.
 */
export async function readStableSaveFile(options: StableReadOptions): Promise<StableReadResult> {
  const {
    handle,
    lastAcceptedSha256,
    isEditorHandled,
    isDismissed,
    settleMs = 350,
    maxAttempts = 4,
    sleep = defaultSleep,
    parseBuffer = parseSaveBuffer,
    hashBytes = computeSha256Hex,
    isStale = () => false,
  } = options;

  const fileName = handle.name || "save.sav";

  if (isStale()) return { kind: "aborted" };

  if (typeof handle.queryPermission === "function") {
    try {
      const perm = await handle.queryPermission({ mode: "read" });
      if (isStale()) return { kind: "aborted" };
      if (perm !== "granted") {
        return {
          kind: "permission-lost",
          message: `Read access to "${fileName}" is required to resume automatic sync.`,
        };
      }
    } catch (err: unknown) {
      if (isStale()) return { kind: "aborted" };
      const classified = classifyHandleError(err, fileName);
      if (classified.kind === "permission-lost") {
        return { kind: "permission-lost", message: classified.message };
      }
    }
  }

  let lastErrorMessage = `Could not read a valid save from "${fileName}".`;

  for (let attempt = 0; attempt < Math.max(1, maxAttempts); attempt += 1) {
    if (isStale()) return { kind: "aborted" };

    // Read 1
    let file1: File;
    let bytes1: Uint8Array;
    let hash1: string;
    try {
      file1 = await handle.getFile();
      if (isStale()) return { kind: "aborted" };
      const sizeErr = getSaveFileSizeError(file1.size, file1.name || fileName);
      if (sizeErr) {
        lastErrorMessage = sizeErr;
        if (attempt + 1 < maxAttempts) {
          await sleep(settleMs * (attempt + 1));
          continue;
        }
        return { kind: "error", message: sizeErr };
      }
      bytes1 = new Uint8Array(await file1.arrayBuffer());
      if (isStale()) return { kind: "aborted" };
      hash1 = await hashBytes(bytes1);
      if (isStale()) return { kind: "aborted" };
    } catch (err: unknown) {
      if (isStale()) return { kind: "aborted" };
      const classified = classifyHandleError(err, fileName);
      if (classified.kind === "permission-lost") return { kind: "permission-lost", message: classified.message };
      if (classified.kind === "file-missing") return { kind: "file-missing", message: classified.message };
      lastErrorMessage = classified.message;
      if (attempt + 1 < maxAttempts) {
        await sleep(settleMs * (attempt + 1));
        continue;
      }
      return { kind: "error", message: lastErrorMessage };
    }

    // Fast path: skip unchanged / editor-handled / dismissed hashes immediately without extra read.
    if (lastAcceptedSha256 && hash1 === lastAcceptedSha256) {
      return { kind: "unchanged", sha256: hash1 };
    }
    if (isEditorHandled?.(hash1)) {
      return { kind: "editor-handled", sha256: hash1 };
    }
    if (isDismissed?.(hash1)) {
      return { kind: "dismissed", sha256: hash1 };
    }

    // Wait briefly and re-read to confirm the emulator finished writing.
    await sleep(settleMs);
    if (isStale()) return { kind: "aborted" };

    let file2: File;
    let bytes2: Uint8Array;
    let hash2: string;
    try {
      file2 = await handle.getFile();
      if (isStale()) return { kind: "aborted" };
      const sizeErr = getSaveFileSizeError(file2.size, file2.name || fileName);
      if (sizeErr) {
        lastErrorMessage = sizeErr;
        if (attempt + 1 < maxAttempts) {
          await sleep(settleMs * (attempt + 1));
          continue;
        }
        return { kind: "error", message: sizeErr };
      }
      bytes2 = new Uint8Array(await file2.arrayBuffer());
      if (isStale()) return { kind: "aborted" };
      hash2 = await hashBytes(bytes2);
      if (isStale()) return { kind: "aborted" };
    } catch (err: unknown) {
      if (isStale()) return { kind: "aborted" };
      const classified = classifyHandleError(err, fileName);
      if (classified.kind === "permission-lost") return { kind: "permission-lost", message: classified.message };
      if (classified.kind === "file-missing") return { kind: "file-missing", message: classified.message };
      lastErrorMessage = classified.message;
      if (attempt + 1 < maxAttempts) {
        await sleep(settleMs * (attempt + 1));
        continue;
      }
      return { kind: "error", message: lastErrorMessage };
    }

    // Re-check deduplication after second read in case file settled back to an accepted/handled hash.
    if (lastAcceptedSha256 && hash2 === lastAcceptedSha256) {
      return { kind: "unchanged", sha256: hash2 };
    }
    if (isEditorHandled?.(hash2)) {
      return { kind: "editor-handled", sha256: hash2 };
    }
    if (isDismissed?.(hash2)) {
      return { kind: "dismissed", sha256: hash2 };
    }

    if (hash1 !== hash2 || bytes1.byteLength !== bytes2.byteLength) {
      // Emulator is still writing; retry with bounded backoff.
      lastErrorMessage = `Save file "${fileName}" was still being modified by the emulator.`;
      if (attempt + 1 < maxAttempts) {
        await sleep(settleMs * (attempt + 1));
        continue;
      }
      return { kind: "error", message: lastErrorMessage };
    }

    // Validate save structure and checksums.
    try {
      const parsed = parseBuffer(toExactArrayBuffer(bytes2), file2.name || fileName);
      return {
        kind: "ready",
        fileName: file2.name || fileName,
        bytes: bytes2,
        sha256: hash2,
        parsed,
        lastModified: file2.lastModified,
      };
    } catch (err: unknown) {
      lastErrorMessage =
        err instanceof Error
          ? err.message
          : `"${fileName}" could not be parsed as a valid save file.`;
      if (attempt + 1 < maxAttempts) {
        await sleep(settleMs * (attempt + 1));
        continue;
      }
      return { kind: "error", message: lastErrorMessage };
    }
  }

  return { kind: "error", message: lastErrorMessage };
}

export interface AutoSyncReviewEvaluation {
  requiresReview: boolean;
  reasons: string[];
  hasTrackerChanges: boolean;
}

/**
 * Inspects a parsed save + sync plan to decide whether automatic sync can apply cleanly
 * or must pause for explicit player review.
 * Compatible with both Phase 1 plans and Phase 2 review extensions (when available).
 * Never uses file timestamps to infer newer progress.
 */
export function evaluateAutoSyncReview(
  parsed: ParsedSaveFile,
  syncPlan: SaveSyncPlan,
  bundle: GameBundle,
  run: RunState,
  currentBadgesEarned: number,
  previousSummary: AcceptedSaveSummary | null,
): AutoSyncReviewEvaluation {
  const reasons: string[] = [];

  if (parsed.generation !== bundle.meta.generation) {
    reasons.push(
      `Save looks like Gen ${parsed.generation}, while this run is ${bundle.meta.name} (Gen ${bundle.meta.generation}).`,
    );
  }

  if (syncPlan.warnings.length > 0) {
    reasons.push(...syncPlan.warnings);
  }

  // Detect trainer identity & progress regressions against persisted run.lastSave or in-memory summary.
  const prevTrainerId = previousSummary?.trainerId ?? run.lastSave?.trainerId;
  const prevTrainerName = previousSummary?.trainerName ?? run.lastSave?.trainerName;
  const prevBadgeCount = previousSummary?.badgeCount ?? run.lastSave?.badgeCount;
  const prevSaveCounter = run.lastSave?.saveCounter ?? null;
  const prevPlaytimeSeconds = run.lastSave?.playtimeSeconds ?? null;

  if (
    prevTrainerId !== undefined &&
    parsed.trainerId !== 0 &&
    prevTrainerId !== 0 &&
    prevTrainerId !== parsed.trainerId
  ) {
    reasons.push(
      `Trainer ID changed (${prevTrainerId} → ${parsed.trainerId}). Confirm this save belongs to this run.`,
    );
  } else if (isTrainerNameMismatch(prevTrainerName, parsed.trainerName, parsed.generation)) {
    reasons.push(
      `Trainer name changed ("${prevTrainerName}" → "${parsed.trainerName}"). Confirm this is the right save.`,
    );
  }

  if (
    prevSaveCounter !== null &&
    typeof parsed.saveCounter === "number" &&
    parsed.saveCounter < prevSaveCounter
  ) {
    reasons.push(
      `In-game save counter went backwards (${prevSaveCounter} → ${parsed.saveCounter}) — this may be an older save.`,
    );
  }

  if (
    prevPlaytimeSeconds !== null &&
    typeof parsed.playtimeSeconds === "number" &&
    parsed.playtimeSeconds < prevPlaytimeSeconds
  ) {
    reasons.push(
      `In-game playtime is shorter than your last accepted save — this may be an older save.`,
    );
  }

  if (prevBadgeCount !== undefined && parsed.badgeCount < prevBadgeCount) {
    reasons.push(
      `This save has fewer badges (${parsed.badgeCount}) than your last accepted save (${prevBadgeCount}) — it may be an older save.`,
    );
  }

  if (currentBadgesEarned > 0 && parsed.badgeCount < currentBadgesEarned) {
    const msg = `This save has ${parsed.badgeCount} badge(s), while your tracker records ${currentBadgesEarned} — it may be an older save.`;
    if (!reasons.some((r) => r.includes("fewer badges"))) {
      reasons.push(msg);
    }
  }

  // Integrate Phase 2 SaveSyncPlan review signals directly.
  const { assessment, ambiguousMatches, missingPokemon } = syncPlan;

  if (
    assessment.isTrainerMismatch ||
    assessment.isGameMismatch ||
    assessment.isPossibleRollback ||
    assessment.hasConflictingSignals ||
    assessment.severity === "warning" ||
    assessment.severity === "conflict"
  ) {
    if (assessment.reasons.length > 0) {
      reasons.push(...assessment.reasons);
    } else {
      reasons.push("This save triggered progress verification checks and needs review.");
    }
  }

  if (ambiguousMatches.length > 0) {
    reasons.push(
      `${ambiguousMatches.length} Pokémon match${ambiguousMatches.length === 1 ? "" : "es"} need confirmation.`,
    );
  }
  if (missingPokemon.length > 0) {
    reasons.push(
      `${missingPokemon.length} previously matched Pokémon ${missingPokemon.length === 1 ? "is" : "are"} missing from this save.`,
    );
  }
  if (syncPlan.requiresReview && reasons.length === 0) {
    reasons.push("This save contains changes that require review before applying.");
  }

  // Also check if new Pokémon need manual custom location assignment.
  const needsLocationReview = syncPlan.items.some((item) => item.kind === "added" && item.needsCustomLocation);
  if (needsLocationReview) {
    reasons.push("New Pokémon found with an unrecognized met location — review before adding.");
  }

  // Also check if any existing caught non-dead Pokémon dropped in level (sign of possible older save).
  const levelDrop = syncPlan.items.some((item) => {
    if (item.kind !== "updated" || !item.previousRecord) return false;
    const prevLv = item.previousRecord.level;
    const nextLv = item.record.level;
    return prevLv !== null && nextLv !== null && nextLv < prevLv;
  });
  if (levelDrop) {
    reasons.push("One or more Pokémon have a lower level than your current tracker — this may be an older save.");
  }

  // Check if run has encounters and this save has zero Pokémon (suspicious empty/new save).
  const trackedCaughtCount = Object.values(run.encounters).filter(
    (e) => e.outcome === "caught" && Boolean(e.pokemonSlug),
  ).length;
  if (trackedCaughtCount > 0 && parsed.party.length === 0 && parsed.boxes.length === 0) {
    reasons.push("This save has no Pokémon while your tracker already has caught encounters.");
  }

  const hasTrackerChanges =
    syncPlan.addedCount > 0 ||
    syncPlan.updatedCount > 0 ||
    syncPlan.badgesToMark.length > 0 ||
    syncPlan.storyBossesToMark.length > 0 ||
    ambiguousMatches.length > 0 ||
    missingPokemon.length > 0;

  // Deduplicate reasons while preserving order.
  const uniqueReasons = Array.from(new Set(reasons));
  return {
    requiresReview: uniqueReasons.length > 0,
    reasons: uniqueReasons,
    hasTrackerChanges,
  };
}
