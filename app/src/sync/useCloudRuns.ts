import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSyncEligible } from "../data/catalog";
import { deleteMonitorPref } from "../data/save/monitorPrefs";
import { CALC_DRAFTS_STORAGE_PREFIX } from "../state/calcDrafts";
import { downloadJsonFile, exportAllRunsToJson, removeStorageKeys, readWithLegacyMigration, saveRaw } from "../state/storage";
import type { PersistedRunsV1, RunState } from "../types/run";
import { cloudEnabled, type CloudState } from "./context";
import { clearLinkedSaveFileForRun } from "../hooks/useSaveFileHandle";
import { saveLifecycleStore } from "../data/save/lifecycle";
import { forgetProvider } from "./ProviderBrand";
import { accountFetch } from "./accountFetch";
import { deepEqual } from "./merge";
import { queueBackup, flushBackup, cancelBackup, clearAccountBackups, hasPendingBackups } from "./pendingBackup";
import { guests, replaceAccount, separateGuests } from "./projection";

type Engine = typeof import("./engine");
type SyncResult = Awaited<ReturnType<Engine["syncRuns"]>>;
type SaveEditsResult = Awaited<ReturnType<Engine["saveEdits"]>>;
type DisplacedEdit = SaveEditsResult["displaced"][number];
type Session = { accountId: string | null; providers: string[]; freshUntil?: number };
const guest: Session = { accountId: null, providers: [] };
const preference = (id: string, key: string) => `lockelab:cloud:${id}:${key}`;
const emptyResult: SyncResult = { runs: [], conflicts: [], deleted: [] };
export const SYNC_RUNS_CHANNEL = "lockelab-sync";
export const SYNC_NOTICE_EVENT = "lockelab-sync-notice";
export const DISPLACED_NOTICE_DURATION_MS = 12_000;

export interface SyncNoticeDetail {
  message: string;
  durationMs?: number;
}

export interface SyncBroadcastMessage {
  accountId: string;
  /** Run IDs whose conflicts were resolved, restored, or purged by the broadcasting tab. */
  resolvedRunIds?: string[];
}

/** Drop any displayed conflicts whose runId appears in `resolvedRunIds`. */
export function dropResolvedConflicts<T extends { runId: string }>(
  conflicts: readonly T[],
  resolvedRunIds: readonly string[],
): T[] {
  if (!conflicts.length || !resolvedRunIds.length) return conflicts as T[];
  const dropped = new Set(resolvedRunIds);
  const next = conflicts.filter(c => !dropped.has(c.runId));
  return next.length === conflicts.length ? (conflicts as T[]) : next;
}

/** Compare two enrolled run lists by ID and structure, ignoring array order. */
export function sameRunSets(
  a: readonly RunState[],
  b: readonly RunState[],
  equal: (x: unknown, y: unknown) => boolean,
): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map(r => [r.id, r]));
  for (const run of b) {
    const prev = byId.get(run.id);
    if (!prev || !equal(prev, run)) return false;
  }
  return true;
}

/** Append enrolled copies once, retaining the active run. */
function appendCopiesToState(state: PersistedRunsV1, copies: readonly RunState[]): PersistedRunsV1 {
  if (!copies.length) return state;
  const ids = new Set(state.runs.map(r => r.id));
  const fresh = copies.filter(copy => {
    if (ids.has(copy.id)) return false;
    ids.add(copy.id);
    return true;
  });
  return fresh.length
    ? { ...state, activeRunId: state.activeRunId ?? fresh[0].id, runs: [...state.runs, ...fresh] }
    : state;
}

/** Adopt stored snapshots only if both the queue and the screen still show the saved edit. */
export function reconcileSaveEdits({
  state, changes, saved, queue, committed,
}: {
  state: PersistedRunsV1;
  changes: readonly RunState[];
  saved: Pick<SaveEditsResult, "rebased" | "displaced">;
  queue: Map<string, RunState>;
  committed: Map<string, RunState>;
}) {
  const replacements = new Map(saved.rebased.map(r => [r.id, r]));
  for (const { runId, kept } of saved.displaced) replacements.set(runId, kept);
  const expected = new Map(changes.map(r => [r.id, r]));
  const adopted = new Map<string, RunState>();
  const runs = state.runs.map(run => {
    const target = replacements.get(run.id);
    if (!target || expected.get(run.id) !== run || queue.get(run.id) !== run) return run;
    adopted.set(run.id, target);
    return target;
  });
  for (const run of changes) {
    // Newer typing must rebase from the edit that was just saved.
    committed.set(run.id, adopted.get(run.id) ?? run);
    if (queue.get(run.id) === run) queue.delete(run.id);
  }
  const replaced = adopted.size ? { ...state, runs } : state;
  return { next: appendCopiesToState(replaced, saved.displaced.map(d => d.copy)), adopted };
}

export interface EnableRunUpdate {
  /** Exact on-screen snapshot passed to `enroll` / `saveEdits`. */
  expected: RunState;
  /** Snapshot to adopt on screen if the run is still `expected`. */
  target: RunState;
  /** Base to record in `committed` if the player edited the run before adoption. */
  committedBase: RunState;
}

/** A differing enrollment has no shared base. Let saveEdits preserve it under the DB lock. */
export function planPostEnroll(
  run: RunState,
  stored: RunState,
  current: RunState,
  equal: (a: unknown, b: unknown) => boolean,
) {
  const diverged = !equal(stored, run);
  return diverged || current !== run
    ? { kind: "save-edited" as const, current, base: diverged ? null : run }
    : { kind: "adopted" as const, update: { expected: run, target: stored, committedBase: stored } };
}

export function applyEnabledRuns(
  state: PersistedRunsV1,
  updates: ReadonlyMap<string, EnableRunUpdate>,
  copies: readonly RunState[],
): {
  next: PersistedRunsV1;
  adopted: Map<string, RunState>;
  deferred: Map<string, { live: RunState; base: RunState }>;
} {
  const adopted = new Map<string, RunState>();
  const deferred = new Map<string, { live: RunState; base: RunState }>();
  let changed = false;
  const runs = state.runs.map(run => {
    const update = updates.get(run.id);
    if (!update) return run;
    if (run !== update.expected) {
      deferred.set(run.id, { live: run, base: update.committedBase });
      return run;
    }
    adopted.set(run.id, update.target);
    if (update.target !== run) changed = true;
    return update.target;
  });
  const replaced = changed ? { ...state, runs } : state;
  return {
    next: appendCopiesToState(replaced, copies),
    adopted,
    deferred,
  };
}

/**
 * Format a plain player-facing notice when clashing edits were saved as separate copies.
 * Wording distinguishes whether the stored version was put on screen (`adoptedRunIds`)
 * or the player typed again so the screen was left alone.
 */
export function formatDisplacedNotice(
  displaced: readonly DisplacedEdit[],
  options: { adoptedRunIds: ReadonlySet<string> },
): string {
  if (displaced.length === 1) {
    const name = displaced[0].copy.name;
    const adopted = options.adoptedRunIds.has(displaced[0].runId);
    if (adopted) {
      return `This run was changed elsewhere at the same time. The other version is now on screen, and this tab's version was saved as a separate run named "${name}".`;
    }
    return `This run was changed elsewhere at the same time. Your newer edits were left on screen, and this tab's earlier version was saved as a separate run named "${name}".`;
  }
  const names = displaced.map(d => `"${d.copy.name}"`).join(", ");
  const adoptedCount = displaced.filter(d => options.adoptedRunIds.has(d.runId)).length;
  if (adoptedCount === displaced.length) {
    return `Some runs were changed elsewhere at the same time. The other versions are now on screen, and this tab's versions were saved as separate runs: ${names}.`;
  }
  if (adoptedCount === 0) {
    return `Some runs were changed elsewhere at the same time. Your newer edits were left on screen, and this tab's earlier versions were saved as separate runs: ${names}.`;
  }
  return `Some runs were changed elsewhere at the same time. Runs you were still editing were left on screen, and this tab's conflicting versions were saved as separate runs: ${names}.`;
}

function announceSyncNotice(message: string, durationMs?: number): void {
  if (typeof window === "undefined") return;
  const detail: SyncNoticeDetail = durationMs !== undefined ? { message, durationMs } : { message };
  window.dispatchEvent(new CustomEvent<SyncNoticeDetail>(SYNC_NOTICE_EVENT, { detail }));
}

function invalidateChangedSaves(previous: readonly RunState[], incoming: ReadonlyMap<string, RunState>) {
  for (const run of previous) {
    const next = incoming.get(run.id);
    if (!next || run.lastSave?.hash === next.lastSave?.hash) continue;
    const active = saveLifecycleStore.getAcceptedSummary(run.id);
    if (active && active.sha256 !== next.lastSave?.hash) {
      saveLifecycleStore.deleteRun(run.id);
      saveLifecycleStore.markDismissedCandidate(run.id, active.sha256);
    }
  }
}

function clearRunPreferences(keys: Iterable<string>) {
  for (const key of keys) {
    deleteMonitorPref(key);
    removeStorageKeys("lockelab:tabs:v1:" + key, "catchem:tabs:v1:" + key, CALC_DRAFTS_STORAGE_PREFIX + key);
  }
}

export function useCloudRuns(
  state: PersistedRunsV1, adopt: (state: PersistedRunsV1) => void, saveCopy: (copy: RunState) => RunState | null,
) {
  const latest = useRef(state);
  latest.current = state;
  const saveCopyRef = useRef(saveCopy);
  saveCopyRef.current = saveCopy;
  const owned = useRef(new Set<string>());
  const [enrolled, setEnrolled] = useState<string[]>([]);
  const syncEnrolled = useCallback((nextOwned: ReadonlySet<string>) => {
    setEnrolled(prev =>
      prev.length === nextOwned.size && prev.every(id => nextOwned.has(id))
        ? prev
        : [...nextOwned],
    );
  }, []);
  const enrollmentIds = useRef(new Map<string, string | undefined>());
  const account = useRef<string | null>(null);
  const [session, setSession] = useState<Session>(guest);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [result, setResult] = useState(emptyResult);
  const conflictsRef = useRef(result.conflicts);
  conflictsRef.current = result.conflicts;
  const [status, setStatus] = useState("Local only");
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<RunState[] | null>(null);
  const [first, setFirst] = useState(false);
  const firstRef = useRef(first);
  firstRef.current = first;
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const delay = useRef(2000);
  const lastCheck = useRef(0);
  const baseline = useRef<RunState[]>([]);
  // Snapshot per enrolled run last adopted from IndexedDB or committed via saveEdits.
  const committed = useRef(new Map<string, RunState>());
  const dirty = useRef(new Map<string, RunState>());
  const writes = useRef(Promise.resolve());
  const [failed, setFailed] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const syncChannel = useRef<BroadcastChannel | null>(null);
  const reloadPending = useRef(false);

  const notifyTabs = useCallback((accountId: string, resolvedRunIds?: string[]) => {
    try {
      const message: SyncBroadcastMessage = resolvedRunIds?.length
        ? { accountId, resolvedRunIds }
        : { accountId };
      syncChannel.current?.postMessage(message);
    } catch { /* BroadcastChannel may already be closed during unmount. */ }
  }, []);

  const publish = useCallback((runs: RunState[], forceAdopt = false) => {
    const prevLatest = latest.current;
    const prevOwned = owned.current;
    const prevById = new Map(prevLatest.runs.map(r => [r.id, r]));
    const canonical = runs.map(r => {
      const cur = prevById.get(r.id);
      return cur && deepEqual(cur, r) ? cur : r;
    });
    const incoming = new Set(canonical.map(r => r.id));
    const collisions = new Set(guests(latest.current, owned.current).runs.filter(r => incoming.has(r.id)).map(r => r.id));
    if (collisions.size) {
      if (!window.confirm("A local run shares an ID with a cloud run. Keep both by giving the local copy a new ID? You’ll need to reconnect its emulator file. Cancel to pause sync.")) {
        setStatus("Sync needs review. Local runs are unchanged.");
        throw new DOMException("Local run conflict", "AbortError");
      }
      latest.current = separateGuests(latest.current, collisions);
      for (const key of collisions) {
        clearLinkedSaveFileForRun(key);
        saveLifecycleStore.deleteRun(key);
      }
    }
    const snapshots = new Map(canonical.map(r => [r.id, r]));
    invalidateChangedSaves(latest.current.runs, snapshots);
    const next = replaceAccount(latest.current, owned.current, canonical);
    for (const key of owned.current) {
      if (incoming.has(key)) continue;
      clearLinkedSaveFileForRun(key);
      saveLifecycleStore.deleteRun(key);
    }
    owned.current = incoming;
    syncEnrolled(incoming);
    baseline.current = canonical;
    committed.current = snapshots;
    const sameOwned =
      prevOwned.size === incoming.size &&
      [...prevOwned].every(id => incoming.has(id));
    const sameState =
      !forceAdopt &&
      sameOwned &&
      next.activeRunId === prevLatest.activeRunId &&
      next.runs.length === prevLatest.runs.length &&
      next.runs.every((r, i) => r === prevLatest.runs[i]);
    if (!sameState) {
      latest.current = next;
      adopt(next);
    }
  }, [adopt, syncEnrolled]);

  const applyPendingReload = useCallback(async (id: string, engine: Engine) => {
    if (account.current !== id) return;
    if (dirty.current.size) {
      reloadPending.current = true;
      return;
    }
    reloadPending.current = false;
    const start = latest.current.runs;
    const { runs: cached, enrollmentIds: ids } = await engine.loadAccountRuns(id);
    const displayedConflicts = conflictsRef.current;
    const liveConflicts = displayedConflicts.length
      ? await engine.filterLiveConflicts(id, displayedConflicts)
      : displayedConflicts;
    if (account.current !== id) return;
    // Never overwrite edits started in this tab while reloading IndexedDB.
    if (latest.current.runs !== start || dirty.current.size) {
      reloadPending.current = true;
      return;
    }
    const currentOwned = latest.current.runs.filter(r => owned.current.has(r.id));
    if (!sameRunSets(currentOwned, cached, engine.deepEqual) ||
        cached.some(r => ids.get(r.id) !== enrollmentIds.current.get(r.id))) {
      try {
        publish(cached);
        enrollmentIds.current = ids;
      } catch {
        return;
      }
    }
    const liveConflictIds = new Set(liveConflicts.map(c => c.id));
    const staleIds = new Set(
      displayedConflicts.filter(c => !liveConflictIds.has(c.id)).map(c => c.id),
    );
    setResult(prev => {
      if (!staleIds.size) return { ...prev, runs: cached };
      const conflicts = prev.conflicts.filter(c => !staleIds.has(c.id));
      return {
        ...prev,
        runs: cached,
        conflicts: conflicts.length === prev.conflicts.length ? prev.conflicts : conflicts,
      };
    });
  }, [publish]);

  const reset = useCallback(() => {
    controller.current?.abort();
    window.clearTimeout(timer.current);
    account.current = null;
    blockedUntil.current = 0;
    dirty.current.clear();
    reloadPending.current = false;
    pending.current = false;
    publish([]);
    setSession(guest);
    setPrompt(null);
    setResult(emptyResult);
    setStatus("Local only");
    setBusy(false);
  }, [publish]);

  const expire = useCallback(() => {
    if (!account.current) return;
    // Already queued writes own the old map and their account's merge bases.
    // Detach it so reset can hide the account immediately without erasing edits.
    dirty.current = new Map();
    reset();
    setStatus("Sign in again to resume cloud sync.");
  }, [reset]);

  // After the server says "too many requests", later edits and focus changes
  // must not pull the next sync forward into the same window.
  const blockedUntil = useRef(0);
  const schedule = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void refreshRef.current(), Math.max(ms, blockedUntil.current - Date.now()));
  }, []);

  type Action = (engine: Engine, id: string) => Promise<void>;
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(async (action?: Action) => {
    if (!cloudEnabled) return;
    if (pending.current) {
      if (!action) schedule(1500);
      return;
    }
    pending.current = true;
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    const { signal } = abort;
    let acted = !action;
    try {
      if (!account.current) {
        const response = await fetch("/api/auth/session", { signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const info: Session = await response.json();
        if (!info.accountId || signal.aborted) return;
        await writes.current; // Finish any detached edits before reloading the same account.
        const { runs: cached, enrollmentIds: ids } = await (await import("./engine")).loadAccountRuns(info.accountId);
        if (signal.aborted) return;
        publish(cached);
        enrollmentIds.current = ids;
        account.current = info.accountId;
        setSession(info);
        const local = guests(latest.current, owned.current).runs.filter(r => isSyncEligible(r.gameId));
        if (!readWithLegacyMigration(preference(info.accountId, "asked"))) {
          if (local.length) {
            setFirst(true);
            setPrompt(local);
          } else saveRaw(preference(info.accountId, "asked"), "1");
        }
      }
      const id = account.current;
      const engine = await import("./engine");
      await writes.current;
      if (!id || signal.aborted) return;
      if (dirty.current.size) throw new Error();
      if (action) await action(engine, id);
      acted = true;
      if (signal.aborted) return;
      const start = latest.current.runs;
      const startOwned = baseline.current;
      // saveEdits already committed this tab's changes. Re-submitting an older
      // snapshot here would undo another tab's edits while waiting for its lock.
      lastCheck.current = Date.now();
      const updated = await engine.syncRuns(id, [], signal);
      if (signal.aborted) return;
      if (!sameRunSets(startOwned, updated.runs, engine.deepEqual)) {
        notifyTabs(id);
      }
      // An in-flight response must never replace edits made after this request started.
      if (latest.current.runs !== start || dirty.current.size) {
        schedule(1000);
        return;
      }
      reloadPending.current = false;
      publish(updated.runs);
      if (updated.enrollmentIds) enrollmentIds.current = updated.enrollmentIds;
      setResult(prev => {
        const sameDeleted = prev.deleted.length === 0 && updated.deleted.length === 0
          ? true
          : deepEqual(prev.deleted, updated.deleted);
        const sameConflicts = prev.conflicts.length === 0 && updated.conflicts.length === 0
          ? true
          : deepEqual(prev.conflicts, updated.conflicts);
        if (sameDeleted && sameConflicts) return prev;
        return {
          ...updated,
          deleted: sameDeleted ? prev.deleted : updated.deleted,
          conflicts: sameConflicts ? prev.conflicts : updated.conflicts,
        };
      });
      delay.current = 2000;
      setStatus(updated.conflicts.length ? "Review changes" : "Synced");
      if (await hasPendingBackups(id)) {
        for (const run of updated.runs) {
          if (signal.aborted) break;
          if (updated.conflicts.some(c => c.runId === run.id)) continue;
          try { await flushBackup(id, run, signal); }
          catch (error) {
            // Leave the file queued and stop sending more uploads into a full window.
            if ((error as {status?: number})?.status === 429) throw error;
            if (!signal.aborted) setStatus("Backup pending. Review storage and file versions in Account → Manage backups.");
          }
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      if ((error as {status?: number})?.status === 401) {
        expire();
        return;
      }
      const statusCode = (error as {status?: number})?.status;
      if (statusCode === 429) {
        blockedUntil.current = Date.now() + 60000;
        // A refused button press is not retried for the player, so say so.
        setStatus(acted
          ? "Sync paused. Retrying in a minute. Your changes remain on this device."
          : "Cloud is busy. Wait a minute, then try that again.");
        if (account.current) schedule(60000);
        return;
      }
      if (statusCode === 413 && (error as {body?: {code?: string}}).body?.code === "CLOUD_STORAGE_FULL") {
        setStatus("Cloud storage is full. Your changes remain on this device.");
        return;
      }
      if (statusCode && statusCode < 500) {
        setStatus(statusCode === 413 ? "Tracker storage full. Export or remove runs to free space." : "Sync needs review. Your changes remain on this device.");
        return;
      }
      setStatus(!navigator.onLine && account.current && !dirty.current.size
        ? "Offline. Changes saved on this device. Sync will resume when you’re online."
        : "Sync paused. Check your connection and try again.");
      if (account.current && delay.current <= 60000) {
        schedule(delay.current);
        delay.current *= 2;
      }
    } finally {
      if (!signal.aborted) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [publish, expire, schedule, notifyTabs]);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!cloudEnabled) return;
    const resume = (event: Event) => {
      if (event.type === "focus" && Date.now() - lastCheck.current < 30000) return;
      if (account.current || statusRef.current) {
        delay.current = 2000;
        schedule(300);
      }
    };
    const events = typeof BroadcastChannel === "function" ? new BroadcastChannel("lockelab-session") : null;
    channel.current = events;
    if (events) events.onmessage = async ({ data }) => {
      if (data !== "recheck") return reset();
      const previous = account.current;
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", redirect: "error" });
        if (!response.ok) return;
        const info: Session = await response.json();
        if (events !== channel.current || previous !== account.current) return;
        if (previous && previous === info.accountId) setSession(info);
        else {
          if (previous) reset();
          if (info.accountId) schedule(100);
        }
      } catch { /* The next pinned request also checks the account. */ }
    };
    const syncEvents = typeof BroadcastChannel === "function" ? new BroadcastChannel(SYNC_RUNS_CHANNEL) : null;
    syncChannel.current = syncEvents;
    if (syncEvents) syncEvents.onmessage = ({ data }) => {
      if (!data || typeof data !== "object") return;
      const msg = data as Partial<SyncBroadcastMessage>;
      const id = account.current;
      if (!id || msg.accountId !== id) return;
      if (Array.isArray(msg.resolvedRunIds) && msg.resolvedRunIds.length > 0) {
        const resolvedIds = msg.resolvedRunIds.filter((r): r is string => typeof r === "string");
        if (resolvedIds.length > 0) {
          setResult(prev => {
            const conflicts = dropResolvedConflicts(prev.conflicts, resolvedIds);
            return conflicts === prev.conflicts ? prev : { ...prev, conflicts };
          });
        }
      }
      if (dirty.current.size) {
        reloadPending.current = true;
        return;
      }
      // Serialize cross-tab reloads with local saves so back-to-back broadcasts
      // never trip each other's in-flight edit guard.
      writes.current = writes.current.then(async () => {
        if (syncEvents !== syncChannel.current || account.current !== id) return;
        await applyPendingReload(id, await import("./engine"));
      }).catch(() => { /* Keep the write queue usable if a background reload fails. */ });
    };
    window.addEventListener("lockelab-session-expired", expire);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    void refresh();
    return () => {
      window.removeEventListener("lockelab-session-expired", expire);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      channel.current = null;
      events?.close();
      syncChannel.current = null;
      syncEvents?.close();
      reloadPending.current = false;
      controller.current?.abort();
      pending.current = false;
      window.clearTimeout(timer.current);
    };
  }, [refresh, reset, expire, schedule, applyPendingReload]);
  const statusRef = useRef(false);
  statusRef.current = status.startsWith("Sync paused");

  const adoptSaved = useCallback((
    next: PersistedRunsV1, adopted: Map<string, RunState>, displaced: readonly DisplacedEdit[],
  ) => {
    invalidateChangedSaves(latest.current.runs, adopted);
    for (const { copy } of displaced) {
      owned.current.add(copy.id);
      committed.current.set(copy.id, copy);
    }
    if (displaced.length) syncEnrolled(owned.current);
    baseline.current = next.runs.filter(r => owned.current.has(r.id));
    if (next !== latest.current) {
      latest.current = next;
      adopt(next);
    }
    if (displaced.length) {
      const notice = formatDisplacedNotice(displaced, { adoptedRunIds: new Set(adopted.keys()) });
      setStatus(notice);
      announceSyncNotice(notice, DISPLACED_NOTICE_DURATION_MS);
    }
  }, [adopt, syncEnrolled]);

  const flushDirtyWrites = useCallback((id: string) => {
    const queue = dirty.current;
    const basesAtStart = committed.current;
    const stillSignedIn = () => account.current === id && dirty.current === queue;
    writes.current = writes.current.then(async () => {
      if (!queue.size || (dirty.current === queue && account.current !== id)) return;
      const changes = [...queue.values()];
      // Always supply a base (null if somehow missing) so the hook never blindly overwrites.
      const bases = new Map<string, RunState | null>();
      for (const run of changes) {
        bases.set(run.id, basesAtStart.get(run.id) ?? null);
      }
      const engine = await import("./engine");
      const saved = await engine.saveEdits(id, changes, bases);
      if (saved.changed) notifyTabs(id);
      const rebasedById = new Map(saved.rebased.map(r => [r.id, r]));
      const displacedIds = new Set(saved.displaced.map(d => d.runId));

      for (const run of changes) {
        if (!stillSignedIn()) break;
        if (displacedIds.has(run.id)) continue;
        const effective = rebasedById.get(run.id) ?? run;
        try {
          if (bases.get(run.id)?.lastSave?.hash !== effective.lastSave?.hash) await queueBackup(id, effective);
        } catch {
          setStatus("Could not store this backup locally. Keep your original file.");
        }
      }
      // Advance the old queue's bases even if expiry interrupted the backup.
      const { next, adopted } = reconcileSaveEdits({
        state: latest.current, changes, saved, queue, committed: basesAtStart,
      });
      if (!stillSignedIn()) return;
      adoptSaved(next, adopted, saved.displaced);
      setFailed(false);

      if (account.current === id && queue.size === 0 && reloadPending.current) {
        await applyPendingReload(id, engine);
      }
      if (account.current === id) schedule(1500);
    }).catch(() => { setFailed(true); setStatus("Local storage failed. Export your runs now."); });
  }, [schedule, adoptSaved, notifyTabs, applyPendingReload]);

  useEffect(() => {
    const id = account.current;
    if (!id) return;
    const previous = new Map(baseline.current.map(r => [r.id, r]));
    const current = state.runs.filter(r => owned.current.has(r.id));
    for (const run of current) if (run !== previous.get(run.id)) dirty.current.set(run.id, run);
    baseline.current = current;
    if (!dirty.current.size) return;
    setStatus("Pending");
    // Coalesce rapid edits. Queue only a reference to the newest snapshot per run.
    flushDirtyWrites(id);
  }, [state.runs, flushDirtyWrites]);

  const created = useCallback((run: RunState) => {
    const id = account.current;
    if (id && isSyncEligible(run.gameId) && !readWithLegacyMigration(preference(id, "quiet"))) {
      setFirst(false);
      setPrompt([run]);
    }
  }, []);
  const remove = useCallback((runId: string) => {
    if (!owned.current.has(runId)) return false;
    if (pending.current) { window.alert("Sync in progress. Try deleting again when it finishes."); return true; }
    const run = latest.current.runs.find(r => r.id === runId);
    if (!run) return true;
    const enrollmentId = enrollmentIds.current.get(runId);
    if (window.confirm("Delete this run on all devices? You can restore it for seven days.")) {
      void refresh(async (engine, id) => {
        try {
          await engine.deleteSynced(id, runId, controller.current?.signal, { run, enrollmentId });
        } catch (error) {
          if (error instanceof engine.SyncConflictResolutionError) return applyPendingReload(id, engine);
          throw error;
        }
        if (account.current === id) {
          publish(latest.current.runs.filter(r => owned.current.has(r.id) && r.id !== runId));
          notifyTabs(id);
        }
      });
    }
    return true;
  }, [publish, refresh, notifyTabs, applyPendingReload]);
  const dismiss = useCallback((suppress: boolean) => {
    const id = account.current;
    if (id && firstRef.current) saveRaw(preference(id, "asked"), "1");
    if (id && suppress) saveRaw(preference(id, "quiet"), "1");
    setPrompt(null);
  }, []);

  const triggerRefresh = useCallback(() => {
    void refresh();
  }, [refresh]);

  const enable = useCallback((ids: string[]) => {
    dismiss(false);
    void refresh(async (engine, id) => {
      const updates = new Map<string, EnableRunUpdate>();
      const allDisplaced: DisplacedEdit[] = [];
      for (const key of new Set(ids)) {
        const run = latest.current.runs.find(r => r.id === key);
        if (!run || owned.current.has(key) || !isSyncEligible(run.gameId)) continue;
        const stored = await engine.enroll(id, run);
        if (account.current !== id) return;
        const current = latest.current.runs.find(r => r.id === key);
        if (!current) continue;
        const plan = planPostEnroll(run, stored, current, engine.deepEqual);
        if (plan.kind === "save-edited") {
          const saved = await engine.saveEdits(id, [plan.current], new Map([[key, plan.base]]));
          if (account.current !== id) return;
          allDisplaced.push(...saved.displaced);
          const displaced = saved.displaced.find(d => d.runId === key);
          const rebased = saved.rebased.find(r => r.id === key);
          updates.set(key, {
            expected: plan.current,
            target: displaced ? displaced.kept : (rebased ?? plan.current),
            committedBase: plan.current,
          });
        } else {
          updates.set(key, plan.update);
        }
      }
      if (!updates.size) return;

      const { next, adopted, deferred } = applyEnabledRuns(
        latest.current,
        updates,
        allDisplaced.map(d => d.copy),
      );
      for (const [key, nextRun] of adopted) {
        owned.current.add(key);
        committed.current.set(key, nextRun);
      }
      for (const [key, { live, base }] of deferred) {
        owned.current.add(key);
        committed.current.set(key, base);
        dirty.current.set(key, live);
      }
      syncEnrolled(owned.current);
      adoptSaved(next === latest.current ? { ...next } : next, adopted, allDisplaced);
      if (deferred.size > 0) {
        flushDirtyWrites(id);
        await writes.current;
      }
      window.setTimeout(() => { if (account.current === id) notifyTabs(id); }, 0);
    });
  }, [dismiss, refresh, syncEnrolled, adoptSaved, flushDirtyWrites, notifyTabs]);

  const disable = useCallback((key: string) => {
    void refresh(async (engine, id) => {
      await cancelBackup(id, key);
      await engine.unenroll(id, key);
      if (account.current !== id) return;
      owned.current.delete(key);
      publish(latest.current.runs.filter(r => owned.current.has(r.id)), true);
      notifyTabs(id);
    });
  }, [refresh, publish, notifyTabs]);

  const removeFromCloud = useCallback(async (key: string): Promise<boolean> => {
    if (!owned.current.has(key) || !account.current || pending.current) return false;
    let removed = false;
    await refresh(async (engine, id) => {
      await cancelBackup(id, key);
      await engine.deleteSynced(id, key, controller.current?.signal);
      if (account.current !== id) return;
      removed = true;
      publish(latest.current.runs.filter(r => owned.current.has(r.id) && r.id !== key));
      notifyTabs(id);
    });
    return removed;
  }, [refresh, publish, notifyTabs]);

  const resolve = useCallback((key: string, choice: Parameters<CloudState["resolve"]>[1]) => {
    void refresh(async (engine, id) => {
      const conflict = conflictsRef.current.find(c => c.runId === key);
      if (!conflict) return;
      const resolution = await engine.resolveConflict(id, conflict, choice, controller.current?.signal, run => {
        if (account.current !== id) throw new DOMException("Session changed", "AbortError");
        const copy = saveCopyRef.current(run);
        if (!copy) {
          setStatus("Could not save a separate run. Free up local storage and try again.");
          throw new DOMException("Copy failed", "AbortError");
        }
        latest.current = { ...latest.current, runs: [...latest.current.runs, copy], activeRunId: copy.id };
        adopt(latest.current);
      });
      if (account.current !== id) return;
      if (resolution.status === "stale") {
        await applyPendingReload(id, engine);
      } else if (resolution.status === "resolved") {
        notifyTabs(id, [key]);
      }
    });
  }, [refresh, adopt, applyPendingReload, notifyTabs]);

  const restore = useCallback((key: string) => {
    void refresh(async (engine, id) => {
      await engine.restoreSynced(id, key);
      if (account.current === id) notifyTabs(id, [key]);
    });
  }, [refresh, notifyTabs]);

  const purge = useCallback((key: string) => {
    void refresh(async (engine, id) => {
      await engine.purgeSynced(id, key);
      await cancelBackup(id, key);
      if (account.current === id) notifyTabs(id, [key]);
    });
  }, [refresh, notifyTabs]);

  const pendingRuns = useCallback(async () => {
    const id = sessionRef.current.accountId;
    await writes.current;
    if (!id || account.current !== id || dirty.current.size) throw new Error("Edits not saved");
    return (await import("./engine")).unsyncedRuns(id);
  }, []);

  const deleteAccount = useCallback(async () => {
    const id = account.current;
    if (!id || pending.current) throw new Error("Sync in progress");
    pending.current = true;
    setBusy(true);
    try {
      await writes.current;
      if (account.current !== id || dirty.current.size) throw new Error("Account changed");
      const { unsyncedRuns } = await import("./engine");
      const { deleteCloudAccount } = await import("./accountData");
      const waiting = await unsyncedRuns(id);
      if (waiting.length || dirty.current.size) return { pending: waiting.map(run => run.name) };
      if (account.current !== id) throw new Error("Account changed");
      const outcome = await deleteCloudAccount(id);
      if (outcome === "reauth") return outcome;
      await writes.current;
      const sameSession = account.current === id;
      if (sameSession) {
        forgetProvider();
        clearRunPreferences(owned.current);
        channel.current?.postMessage("logout");
        reset();
      }
      try {
        await writes.current;
        const late = await unsyncedRuns(id, { clearOtherRuns: true });
        // Nothing in the app can open a deleted account's runs again, so the file is the way back.
        if (late.length) {
          downloadJsonFile("lockelab-offline-edits.json", exportAllRunsToJson({ version: 1, activeRunId: null, runs: late }));
        }
        await clearAccountBackups(id);
        window.alert(late.length
          ? "Cloud account deleted. Edits made during deletion were downloaded as lockelab-offline-edits.json. Import that file to keep them."
          : "Cloud account deleted. Local-only runs and emulator files are unchanged.");
      } catch {
        window.alert("Cloud account deleted. Some offline data could not be cleared. Export local runs before clearing site data.");
      }
      return outcome;
    } finally {
      if (account.current === id) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [reset]);

  const logout = useCallback(async () => {
    const id = account.current;
    if (!id || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await writes.current;
      if (account.current !== id) return;
      const openDb = async () => (await import("./db")).getDefaultSyncDb();
      // The in-memory queue empties once edits reach IndexedDB, even offline.
      const inspect = async () => {
        const db = await openDb();
        const [records, backup] = await Promise.all([db.getAllForAccount(id), hasPendingBackups(id)]);
        const unsynced = backup || dirty.current.size > 0 ||
          records.some(r => r.dirty || r.pendingRequest || r.state === "pending-create" || r.conflictRemoteRevision != null);
        return { records, unsynced };
      };
      // If this device's storage cannot be read, the player must still be able to sign out.
      const unsynced = await inspect().then(found => found.unsynced, () => null);
      if (account.current !== id) return;
      if (unsynced === null ? !window.confirm(
        "LockeLab could not check this device for unsynced edits. Sign out anyway? Anything not yet synced may be removed from this device.",
      ) : unsynced && !window.confirm(
        "Sign out and remove unsynced edits and pending backups from this device? Cancel to stay signed in and sync first. Local-only runs and emulator files will stay.",
      )) return;
      const response = await accountFetch(id, "/api/auth/logout", { method: "POST" });
      if (!response.ok || (await response.json()).ok !== true) throw new Error();
      await writes.current;
      if (account.current !== id) return;
      const local = new Set(guests(latest.current, owned.current).runs.map(r => r.id));
      const keys = new Set(owned.current);
      channel.current?.postMessage("logout");
      reset();
      try {
        // A different tab may have queued work while the server was signing us out.
        const after = await inspect();
        if (unsynced === false && after.unsynced && !window.confirm(
          "You’re signed out. New edits or backups arrived during sign-out. Remove them from this device? Cancel to keep them for your next sign-in.",
        )) return;
        // Unenrolled runs now belong to the guest. Their per-run keys must stay.
        for (const record of after.records) {
          if (record.state !== "unenrolled" && !local.has(record.runId)) keys.add(record.runId);
        }
        clearRunPreferences(keys);
        await Promise.all([(await openDb()).clearAccount(id), clearAccountBackups(id)]);
      } catch {
        window.alert("Signed out, but some offline data could not be removed. Export local runs before clearing site data.");
      }
    } catch {
      if (account.current === id) setStatus("Sign-out failed. Reconnect and try again.");
    } finally {
      if (account.current === id) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [reset]);

  const deleted = useMemo(
    () => result.deleted.filter(run => !result.conflicts.some(c => c.runId === run.id)),
    [result.deleted, result.conflicts],
  );
  const conflicts = useMemo(
    () => result.conflicts.map(c => ({ ...c, id: c.runId })),
    [result.conflicts],
  );

  const cloud = useMemo<CloudState | undefined>(() => {
    if (!cloudEnabled) return undefined;
    return {
      ...session,
      status,
      busy,
      enrolled,
      deleted,
      conflicts,
      prompt,
      first,
      dismiss,
      refresh: triggerRefresh,
      enable,
      disable,
      removeFromCloud,
      resolve,
      restore,
      purge,
      pendingRuns,
      deleteAccount,
      logout,
    };
  }, [
    session,
    status,
    busy,
    enrolled,
    deleted,
    conflicts,
    prompt,
    first,
    dismiss,
    triggerRefresh,
    enable,
    disable,
    removeFromCloud,
    resolve,
    restore,
    purge,
    pendingRuns,
    deleteAccount,
    logout,
  ]);
  return { cloud, owned, created, remove, failed };
}
