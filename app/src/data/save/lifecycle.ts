import type { FileSystemFileHandleLike } from "../../hooks/useSaveFileHandle";
import type { ParsedSaveFile } from "./types";

export type AcceptedSaveSource =
  | "cloud-backup"
  | "manual-import"
  | "auto-sync"
  | "editor-write"
  | "editor-download-active"
  | "editor-open";

export interface AcceptedSaveRecord {
  readonly runId: string;
  readonly revision: number;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly byteLength: number;
  readonly acceptedAt: number;
  readonly source: AcceptedSaveSource;
  readonly hasPersistentLink: boolean;
  readonly generation?: number;
  readonly trainerName?: string;
  readonly trainerId?: number;
  readonly badgeCount?: number;
}

/** Lightweight per-run metadata kept even when raw save bytes are evicted from the LRU cache. */
export interface AcceptedSaveSummary {
  readonly runId: string;
  readonly revision: number;
  readonly fileName: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly acceptedAt: number;
  readonly source: AcceptedSaveSource;
  readonly generation?: number;
  readonly trainerName?: string;
  readonly trainerId?: number;
  readonly badgeCount?: number;
}

/** Staged save candidate held before acceptance; never mutates the active link until accepted. */
export interface StagedSaveCandidate {
  readonly runId: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly byteLength: number;
  readonly handle: FileSystemFileHandleLike | null;
  readonly parsed?: ParsedSaveFile;
  readonly stagedAt: number;
  readonly lastModified?: number;
}

export interface AcceptSaveInput {
  runId: string;
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  source: AcceptedSaveSource;
  hasPersistentLink: boolean;
  parsed?: Pick<ParsedSaveFile, "generation" | "trainerName" | "trainerId" | "badgeCount">;
  acceptedAt?: number;
  /** When true, marks the accepted bytes' sha256 as editor-handled so auto-sync skips them. */
  markEditorHandled?: boolean;
}

export interface SaveLifecycleStoreOptions {
  /** Maximum number of runs whose full raw save bytes are kept in memory simultaneously. */
  maxEntries?: number;
  /** Maximum combined byte size of raw save buffers retained in memory across inactive runs. */
  maxTotalBytes?: number;
  /** Maximum number of per-run metadata summaries retained. */
  maxMetadataEntries?: number;
  /** Maximum editor-handled SHA-256 digests remembered per run. */
  maxHandledHashesPerRun?: number;
  /** Maximum dismissed auto-sync candidate SHA-256 digests remembered per run. */
  maxDismissedHashesPerRun?: number;
}

const DEFAULT_MAX_ENTRIES = 4;
const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024; // 8 MiB
const DEFAULT_MAX_METADATA_ENTRIES = 64;
const DEFAULT_MAX_HANDLED_HASHES = 16;
const DEFAULT_MAX_DISMISSED_HASHES = 8;

function addBoundedHash(map: Map<string, string[]>, runId: string, sha256: string, limit: number): void {
  const existing = map.get(runId) ?? [];
  const filtered = existing.filter((h) => h !== sha256);
  filtered.push(sha256);
  if (filtered.length > limit) {
    filtered.splice(0, filtered.length - limit);
  }
  map.set(runId, filtered);
}

function hasBoundedHash(map: Map<string, string[]>, runId: string, sha256: string): boolean {
  const list = map.get(runId);
  return Boolean(list && list.includes(sha256));
}

export class SaveLifecycleStore {
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxMetadataEntries: number;
  private readonly maxHandledHashesPerRun: number;
  private readonly maxDismissedHashesPerRun: number;

  /** LRU-ordered map (oldest first, most-recently-used last) of full accepted save records. */
  private readonly acceptedBytes = new Map<string, AcceptedSaveRecord>();
  /** Lightweight metadata map so revisions and last-accepted hashes survive LRU byte eviction. */
  private readonly summaries = new Map<string, AcceptedSaveSummary>();
  private readonly revisions = new Map<string, number>();
  private readonly editorHandledHashes = new Map<string, string[]>();
  private readonly dismissedHashes = new Map<string, string[]>();

  private readonly runListeners = new Map<string, Set<() => void>>();
  private readonly globalListeners = new Set<() => void>();

  private activeRunId: string | null = null;
  private totalStoredBytes = 0;

  constructor(options: SaveLifecycleStoreOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.maxTotalBytes = Math.max(0, options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);
    this.maxMetadataEntries = Math.max(1, options.maxMetadataEntries ?? DEFAULT_MAX_METADATA_ENTRIES);
    this.maxHandledHashesPerRun = Math.max(1, options.maxHandledHashesPerRun ?? DEFAULT_MAX_HANDLED_HASHES);
    this.maxDismissedHashesPerRun = Math.max(1, options.maxDismissedHashesPerRun ?? DEFAULT_MAX_DISMISSED_HASHES);
  }

  setActiveRunId(runId: string | null): void {
    this.activeRunId = runId;
    if (runId && this.acceptedBytes.has(runId)) {
      const rec = this.acceptedBytes.get(runId)!;
      this.acceptedBytes.delete(runId);
      this.acceptedBytes.set(runId, rec);
    }
    this.evictIfNeeded();
  }

  getAcceptedSave(runId: string | null): AcceptedSaveRecord | null {
    if (!runId) return null;
    return this.acceptedBytes.get(runId) ?? null;
  }

  getAcceptedSummary(runId: string | null): AcceptedSaveSummary | null {
    if (!runId) return null;
    return this.summaries.get(runId) ?? null;
  }

  getRevision(runId: string | null): number {
    if (!runId) return 0;
    return this.revisions.get(runId) ?? 0;
  }

  getTotalStoredBytes(): number {
    return this.totalStoredBytes;
  }

  getStoredRunCount(): number {
    return this.acceptedBytes.size;
  }

  acceptSave(input: AcceptSaveInput): AcceptedSaveRecord {
    const { runId, fileName, sha256, source, hasPersistentLink, parsed } = input;
    const acceptedAt = input.acceptedAt ?? Date.now();
    // Always store an isolated copy so external mutations cannot corrupt the accepted snapshot.
    const bytesCopy = input.bytes.slice();
    const nextRevision = (this.revisions.get(runId) ?? 0) + 1;
    this.revisions.set(runId, nextRevision);

    const record: AcceptedSaveRecord = {
      runId,
      revision: nextRevision,
      fileName,
      bytes: bytesCopy,
      sha256,
      byteLength: bytesCopy.byteLength,
      acceptedAt,
      source,
      hasPersistentLink,
      ...(parsed
        ? {
            generation: parsed.generation,
            trainerName: parsed.trainerName,
            trainerId: parsed.trainerId,
            badgeCount: parsed.badgeCount,
          }
        : {}),
    };

    const previous = this.acceptedBytes.get(runId);
    if (previous) {
      this.totalStoredBytes = Math.max(0, this.totalStoredBytes - previous.byteLength);
      this.acceptedBytes.delete(runId);
    }
    this.acceptedBytes.set(runId, record);
    this.totalStoredBytes += record.byteLength;

    const summary: AcceptedSaveSummary = {
      runId,
      revision: nextRevision,
      fileName,
      sha256,
      byteLength: bytesCopy.byteLength,
      acceptedAt,
      source,
      ...(parsed
        ? {
            generation: parsed.generation,
            trainerName: parsed.trainerName,
            trainerId: parsed.trainerId,
            badgeCount: parsed.badgeCount,
          }
        : {}),
    };
    this.summaries.delete(runId);
    this.summaries.set(runId, summary);

    // Accepting a save clears any previous auto-sync dismissals for this run.
    this.dismissedHashes.delete(runId);
    if (input.markEditorHandled) {
      this.markEditorHandled(runId, sha256);
    }

    this.evictIfNeeded();
    this.pruneMetadataIfNeeded();
    this.notify(runId);
    return record;
  }

  /**
   * Records that another tab accepted a save hash for `runId`.
   * Keeps revision & last-known hash aligned without storing duplicate bytes in this tab.
   */
  recordExternalAcceptance(runId: string, sha256: string, revision: number, fileName: string): void {
    const currentRev = this.revisions.get(runId) ?? 0;
    if (this.summaries.get(runId)?.sha256 === sha256 && currentRev >= revision) return;
    const cached = this.acceptedBytes.get(runId);
    if (cached && cached.sha256 !== sha256) {
      this.acceptedBytes.delete(runId);
      this.totalStoredBytes -= cached.byteLength;
    }
    const nextRev = Math.max(currentRev + 1, revision);
    this.revisions.set(runId, nextRev);
    const prevSummary = this.summaries.get(runId);
    this.summaries.delete(runId);
    this.summaries.set(runId, {
      runId,
      revision: nextRev,
      fileName,
      sha256,
      byteLength: prevSummary?.byteLength ?? 0,
      acceptedAt: Date.now(),
      source: "auto-sync",
      generation: prevSummary?.generation,
      trainerName: prevSummary?.trainerName,
      trainerId: prevSummary?.trainerId,
      badgeCount: prevSummary?.badgeCount,
    });
    this.dismissedHashes.delete(runId);
    this.pruneMetadataIfNeeded();
    this.notify(runId);
  }

  markEditorHandled(runId: string, sha256: string): void {
    addBoundedHash(this.editorHandledHashes, runId, sha256, this.maxHandledHashesPerRun);
  }

  isEditorHandled(runId: string, sha256: string): boolean {
    return hasBoundedHash(this.editorHandledHashes, runId, sha256);
  }

  markDismissedCandidate(runId: string, sha256: string): void {
    addBoundedHash(this.dismissedHashes, runId, sha256, this.maxDismissedHashesPerRun);
  }

  isDismissedCandidate(runId: string, sha256: string): boolean {
    return hasBoundedHash(this.dismissedHashes, runId, sha256);
  }

  clearDismissedCandidates(runId: string): void {
    this.dismissedHashes.delete(runId);
  }

  deleteRun(runId: string): void {
    const existing = this.acceptedBytes.get(runId);
    if (existing) {
      this.totalStoredBytes = Math.max(0, this.totalStoredBytes - existing.byteLength);
      this.acceptedBytes.delete(runId);
    }
    this.summaries.delete(runId);
    this.revisions.delete(runId);
    this.editorHandledHashes.delete(runId);
    this.dismissedHashes.delete(runId);
    if (this.activeRunId === runId) {
      this.activeRunId = null;
    }
    this.notify(runId);
  }

  clearAll(): void {
    const affectedRuns = new Set<string>([
      ...this.acceptedBytes.keys(),
      ...this.summaries.keys(),
      ...this.runListeners.keys(),
    ]);
    this.acceptedBytes.clear();
    this.summaries.clear();
    this.revisions.clear();
    this.editorHandledHashes.clear();
    this.dismissedHashes.clear();
    this.totalStoredBytes = 0;
    this.activeRunId = null;
    for (const runId of affectedRuns) {
      this.notifyRunOnly(runId);
    }
    for (const listener of this.globalListeners) {
      listener();
    }
  }

  subscribe(runId: string, listener: () => void): () => void {
    let set = this.runListeners.get(runId);
    if (!set) {
      set = new Set();
      this.runListeners.set(runId, set);
    }
    set.add(listener);
    return () => {
      const current = this.runListeners.get(runId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.runListeners.delete(runId);
      }
    };
  }

  subscribeAll(listener: () => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  private evictIfNeeded(): void {
    if (this.acceptedBytes.size <= this.maxEntries && this.totalStoredBytes <= this.maxTotalBytes) {
      return;
    }
    for (const [candidateRunId, record] of this.acceptedBytes) {
      if (this.acceptedBytes.size <= this.maxEntries && this.totalStoredBytes <= this.maxTotalBytes) {
        break;
      }
      // Never evict the currently active run's accepted save while it is in use.
      if (candidateRunId === this.activeRunId) continue;
      this.acceptedBytes.delete(candidateRunId);
      this.totalStoredBytes = Math.max(0, this.totalStoredBytes - record.byteLength);
      this.notifyRunOnly(candidateRunId);
    }
  }

  private pruneMetadataIfNeeded(): void {
    if (this.summaries.size <= this.maxMetadataEntries) return;
    for (const candidateRunId of this.summaries.keys()) {
      if (this.summaries.size <= this.maxMetadataEntries) break;
      if (candidateRunId === this.activeRunId || this.acceptedBytes.has(candidateRunId)) continue;
      this.summaries.delete(candidateRunId);
      this.revisions.delete(candidateRunId);
      this.editorHandledHashes.delete(candidateRunId);
      this.dismissedHashes.delete(candidateRunId);
    }
  }

  private notifyRunOnly(runId: string): void {
    const listeners = this.runListeners.get(runId);
    if (!listeners) return;
    for (const listener of listeners) {
      listener();
    }
  }

  private notify(runId: string): void {
    this.notifyRunOnly(runId);
    for (const listener of this.globalListeners) {
      listener();
    }
  }
}

export function createSaveLifecycleStore(options?: SaveLifecycleStoreOptions): SaveLifecycleStore {
  return new SaveLifecycleStore(options);
}

/** Shared browser-session accepted-save store used by App, SaveImportModal, SaveEditorWorkspace, and SaveMonitor. */
export const saveLifecycleStore = createSaveLifecycleStore();
