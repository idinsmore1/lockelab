/**
 * Cross-tab coordination for local save file monitoring and review.
 * Ensures that when two tabs have the same run open, a save file change produces
 * at most one review prompt and one accepted revision.
 */

export const SAVE_SYNC_CHANNEL_NAME = "lockelab:save-sync:v1";
export const SAVE_CLAIM_KEY_PREFIX = "lockelab:save-sync-claim:v1:";
export const SAVE_EVENT_STORAGE_KEY = "lockelab:save-sync-event:v1";

const DEFAULT_LEASE_MS = 20_000;
const MAX_CLAIM_KEYS = 32;

export type SaveTabClaimStatus = "reviewing" | "applying" | "accepted" | "dismissed";

export interface SaveTabClaimRecord {
  tabId: string;
  runId: string;
  sha256: string;
  status: SaveTabClaimStatus;
  revision?: number;
  fileName?: string;
  updatedAt: number;
  expiresAt: number;
}

export type SaveTabEvent =
  | { type: "claim"; tabId: string; runId: string; sha256: string; status: "reviewing" | "applying"; expiresAt: number }
  | { type: "release"; tabId: string; runId: string; sha256: string }
  | { type: "accepted"; tabId: string; runId: string; sha256: string; revision: number; fileName: string }
  | { type: "dismissed"; tabId: string; runId: string; sha256: string }
  | { type: "editor-handled"; tabId: string; runId: string; sha256: string };

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onmessage: ((event: any) => void) | null;
}

export interface SaveTabCoordinatorOptions {
  tabId?: string;
  leaseMs?: number;
  storage?: Storage | null;
  channelFactory?: (name: string) => BroadcastChannelLike | null;
  now?: () => number;
  addWindowStorageListener?: (listener: (ev: StorageEvent) => void) => () => void;
}

export interface ClaimCandidateResult {
  acquired: boolean;
  ownerTabId: string | null;
  alreadyAccepted: boolean;
  alreadyDismissed: boolean;
}

function makeDefaultTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `tab-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function defaultChannelFactory(name: string): BroadcastChannelLike | null {
  try {
    if (typeof globalThis !== "undefined" && typeof globalThis.BroadcastChannel === "function") {
      return new globalThis.BroadcastChannel(name);
    }
  } catch {
    // Ignore restricted environments
  }
  return null;
}

function defaultWindowStorageListener(listener: (ev: StorageEvent) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function isSaveTabEvent(value: unknown): value is SaveTabEvent {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.type === "string" &&
    typeof v.tabId === "string" &&
    typeof v.runId === "string" &&
    typeof v.sha256 === "string"
  );
}

function isClaimRecord(value: unknown): value is SaveTabClaimRecord {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.tabId === "string" &&
    typeof v.runId === "string" &&
    typeof v.sha256 === "string" &&
    typeof v.status === "string" &&
    typeof v.updatedAt === "number" &&
    typeof v.expiresAt === "number"
  );
}

export class SaveTabCoordinator {
  readonly tabId: string;
  private readonly leaseMs: number;
  private readonly storage: Storage | null;
  private readonly now: () => number;
  private readonly channel: BroadcastChannelLike | null;
  private readonly removeStorageListener: () => void;
  private readonly listeners = new Set<(event: SaveTabEvent) => void>();
  private disposed = false;

  constructor(options: SaveTabCoordinatorOptions = {}) {
    this.tabId = options.tabId ?? makeDefaultTabId();
    this.leaseMs = Math.max(1000, options.leaseMs ?? DEFAULT_LEASE_MS);
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.now = options.now ?? (() => Date.now());
    const channelFactory = options.channelFactory ?? defaultChannelFactory;
    this.channel = channelFactory(SAVE_SYNC_CHANNEL_NAME);

    if (this.channel) {
      this.channel.onmessage = (event) => {
        if (this.disposed) return;
        if (isSaveTabEvent(event.data) && event.data.tabId !== this.tabId) {
          this.emit(event.data);
        }
      };
    }

    const addListener = options.addWindowStorageListener ?? defaultWindowStorageListener;
    this.removeStorageListener = addListener((ev) => {
      if (this.disposed || ev.key !== SAVE_EVENT_STORAGE_KEY || !ev.newValue) return;
      try {
        const parsed: unknown = JSON.parse(ev.newValue);
        if (isSaveTabEvent(parsed) && parsed.tabId !== this.tabId) {
          this.emit(parsed);
        }
      } catch {
        // Ignore malformed cross-tab payloads
      }
    });
  }

  readClaim(runId: string): SaveTabClaimRecord | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(`${SAVE_CLAIM_KEY_PREFIX}${runId}`);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isClaimRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Attempts to claim exclusive responsibility for reviewing or auto-applying `(runId, sha256)`.
   * If another tab already holds a live lease for the same hash, or already accepted/dismissed it,
   * returns `acquired: false` so this tab suppresses duplicate prompts and writes.
   */
  tryClaimCandidate(
    runId: string,
    sha256: string,
    status: "reviewing" | "applying",
  ): ClaimCandidateResult {
    const now = this.now();
    const existing = this.readClaim(runId);

    if (existing && existing.sha256 === sha256) {
      if (existing.status === "accepted") {
        return {
          acquired: false,
          ownerTabId: existing.tabId,
          alreadyAccepted: true,
          alreadyDismissed: false,
        };
      }
      if (existing.status === "dismissed" && existing.tabId !== this.tabId) {
        return {
          acquired: false,
          ownerTabId: existing.tabId,
          alreadyAccepted: false,
          alreadyDismissed: true,
        };
      }
      if (
        (existing.status === "reviewing" || existing.status === "applying") &&
        existing.tabId !== this.tabId &&
        existing.expiresAt > now
      ) {
        return {
          acquired: false,
          ownerTabId: existing.tabId,
          alreadyAccepted: false,
          alreadyDismissed: false,
        };
      }
    }

    const expiresAt = now + this.leaseMs;
    this.writeClaim({
      tabId: this.tabId,
      runId,
      sha256,
      status,
      updatedAt: now,
      expiresAt,
    });
    this.broadcast({ type: "claim", tabId: this.tabId, runId, sha256, status, expiresAt });
    return {
      acquired: true,
      ownerTabId: this.tabId,
      alreadyAccepted: false,
      alreadyDismissed: false,
    };
  }

  refreshClaim(runId: string, sha256: string, status: "reviewing" | "applying" = "reviewing"): void {
    const existing = this.readClaim(runId);
    if (existing && existing.tabId !== this.tabId && existing.expiresAt > this.now()) {
      return;
    }
    const now = this.now();
    const expiresAt = now + this.leaseMs;
    this.writeClaim({
      tabId: this.tabId,
      runId,
      sha256,
      status,
      updatedAt: now,
      expiresAt,
    });
  }

  releaseClaim(runId: string, sha256: string): void {
    const existing = this.readClaim(runId);
    if (
      existing &&
      existing.tabId === this.tabId &&
      existing.sha256 === sha256 &&
      (existing.status === "reviewing" || existing.status === "applying")
    ) {
      this.removeClaim(runId);
      this.broadcast({ type: "release", tabId: this.tabId, runId, sha256 });
    }
  }

  notifyAccepted(runId: string, sha256: string, revision: number, fileName: string): void {
    const now = this.now();
    this.writeClaim({
      tabId: this.tabId,
      runId,
      sha256,
      status: "accepted",
      revision,
      fileName,
      updatedAt: now,
      expiresAt: now + this.leaseMs,
    });
    this.broadcast({ type: "accepted", tabId: this.tabId, runId, sha256, revision, fileName });
  }

  notifyDismissed(runId: string, sha256: string): void {
    const now = this.now();
    this.writeClaim({
      tabId: this.tabId,
      runId,
      sha256,
      status: "dismissed",
      updatedAt: now,
      expiresAt: now + this.leaseMs,
    });
    this.broadcast({ type: "dismissed", tabId: this.tabId, runId, sha256 });
  }

  notifyEditorHandled(runId: string, sha256: string): void {
    this.broadcast({ type: "editor-handled", tabId: this.tabId, runId, sha256 });
  }

  clearRun(runId: string): void {
    this.removeClaim(runId);
  }

  subscribe(listener: (event: SaveTabEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.removeStorageListener();
    if (this.channel) {
      this.channel.onmessage = null;
      try {
        this.channel.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  private emit(event: SaveTabEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private broadcast(event: SaveTabEvent): void {
    if (this.disposed) return;
    if (this.channel) {
      try {
        this.channel.postMessage(event);
        return;
      } catch {
        // Ignore BroadcastChannel posting errors
      }
    }
    if (this.storage) {
      try {
        this.storage.setItem(
          SAVE_EVENT_STORAGE_KEY,
          JSON.stringify({ ...event, _ts: this.now(), _nonce: Math.random().toString(36).slice(2, 7) }),
        );
      } catch {
        // Ignore quota/security errors
      }
    }
  }

  private writeClaim(record: SaveTabClaimRecord): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(`${SAVE_CLAIM_KEY_PREFIX}${record.runId}`, JSON.stringify(record));
      this.pruneExcessClaims(record.runId);
    } catch {
      // Ignore quota/security errors
    }
  }

  private removeClaim(runId: string): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(`${SAVE_CLAIM_KEY_PREFIX}${runId}`);
    } catch {
      // Ignore restricted storage errors
    }
  }

  private pruneExcessClaims(keepRunId: string): void {
    if (!this.storage) return;
    try {
      const claimEntries: Array<{ key: string; updatedAt: number }> = [];
      for (let i = 0; i < this.storage.length; i += 1) {
        const key = this.storage.key(i);
        if (!key || !key.startsWith(SAVE_CLAIM_KEY_PREFIX)) continue;
        if (key === `${SAVE_CLAIM_KEY_PREFIX}${keepRunId}`) continue;
        const raw = this.storage.getItem(key);
        let updatedAt = 0;
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { updatedAt?: number };
            if (typeof parsed.updatedAt === "number") updatedAt = parsed.updatedAt;
          } catch {
            // Treat malformed entry as oldest
          }
        }
        claimEntries.push({ key, updatedAt });
      }
      if (claimEntries.length + 1 <= MAX_CLAIM_KEYS) return;
      claimEntries.sort((a, b) => a.updatedAt - b.updatedAt);
      const toRemove = claimEntries.length + 1 - MAX_CLAIM_KEYS;
      for (let i = 0; i < toRemove; i += 1) {
        this.storage.removeItem(claimEntries[i]!.key);
      }
    } catch {
      // Ignore storage iteration errors
    }
  }
}

export function createSaveTabCoordinator(options?: SaveTabCoordinatorOptions): SaveTabCoordinator {
  return new SaveTabCoordinator(options);
}
