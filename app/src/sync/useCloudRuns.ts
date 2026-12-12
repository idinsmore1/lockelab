import { useCallback, useEffect, useRef, useState } from "react";
import { isSyncEligible } from "../data/catalog";
import { readWithLegacyMigration, saveRaw } from "../state/storage";
import type { PersistedRunsV1, RunState } from "../types/run";
import { cloudEnabled, type CloudState } from "./context";
import { clearLinkedSaveFileForRun } from "../hooks/useSaveFileHandle";
import { saveLifecycleStore } from "../data/save/lifecycle";
import { accountFetch } from "./accountFetch";
import { queueBackup, flushBackup, cancelBackup } from "./pendingBackup";
import { guests, replaceAccount, separateGuests } from "./projection";

type Engine = typeof import("./engine");
type SyncResult = Awaited<ReturnType<Engine["syncRuns"]>>;
type Session = { accountId: string | null; providers: string[] };
const guest: Session = { accountId: null, providers: [] };
const preference = (id: string, key: string) => `lockelab:cloud:${id}:${key}`;
const emptyResult: SyncResult = { runs: [], conflicts: [], deleted: [] };

export function useCloudRuns(state: PersistedRunsV1, adopt: (state: PersistedRunsV1) => void) {
  const latest = useRef(state);
  latest.current = state;
  const owned = useRef(new Set<string>());
  const account = useRef<string | null>(null);
  const [session, setSession] = useState<Session>(guest);
  const [result, setResult] = useState(emptyResult);
  const [status, setStatus] = useState("Local only");
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<RunState[] | null>(null);
  const [first, setFirst] = useState(false);
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const delay = useRef(2000);
  const lastCheck = useRef(0);
  const baseline = useRef<RunState[]>([]);
  const dirty = useRef(new Map<string, RunState>());
  const writes = useRef(Promise.resolve());
  const [failed, setFailed] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);

  const publish = useCallback((runs: RunState[]) => {
    const incoming = new Set(runs.map(r => r.id));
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
    const current = new Map(latest.current.runs.map(r => [r.id, r]));
    for (const run of runs) {
      const previous = current.get(run.id);
      if (!previous || previous.lastSave?.hash === run.lastSave?.hash) continue;
      const active = saveLifecycleStore.getAcceptedSummary(run.id);
      if (active && active.sha256 !== run.lastSave?.hash) {
        saveLifecycleStore.deleteRun(run.id);
        saveLifecycleStore.markDismissedCandidate(run.id, active.sha256);
      }
    }
    const next = replaceAccount(latest.current, owned.current, runs);
    const ids = new Set(runs.map(r => r.id));
    for (const key of owned.current) {
      if (ids.has(key)) continue;
      clearLinkedSaveFileForRun(key);
      saveLifecycleStore.deleteRun(key);
    }
    owned.current = ids;
    baseline.current = runs;
    latest.current = next;
    adopt(next);
  }, [adopt]);

  const reset = useCallback(() => {
    controller.current?.abort();
    window.clearTimeout(timer.current);
    account.current = null;
    dirty.current.clear();
    pending.current = false;
    publish([]);
    setSession(guest);
    setPrompt(null);
    setResult(emptyResult);
    setStatus("Local only");
    setBusy(false);
  }, [publish]);

  const schedule = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void refreshRef.current(), ms);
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
    try {
      if (!account.current) {
        const response = await fetch("/api/auth/session", { signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const info: Session = await response.json();
        if (!info.accountId || signal.aborted) return;
        const cached = await (await import("./engine")).loadEnrolled(info.accountId);
        if (signal.aborted) return;
        publish(cached);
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
      if (signal.aborted) return;
      const start = latest.current.runs;
      // saveEdits already committed this tab's changes. Re-submitting an older
      // snapshot here would undo another tab's edits while waiting for its lock.
      lastCheck.current = Date.now();
      const updated = await engine.syncRuns(id, [], signal);
      if (signal.aborted) return;
      // An in-flight response must never replace edits made after this request started.
      if (latest.current.runs !== start || dirty.current.size) {
        schedule(1000);
        return;
      }
      publish(updated.runs);
      setResult(updated);
      delay.current = 2000;
      setStatus(updated.conflicts.length ? "Review changes" : "Synced");
      for (const run of updated.runs) {
        if (signal.aborted) break;
        if (updated.conflicts.some(c => c.runId === run.id)) continue;
        try { await flushBackup(id, run, signal); }
        catch { if (!signal.aborted) setStatus("Backup pending. Review storage and file versions in settings."); }
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      if ((error as {status?: number})?.status === 401) {
        reset();
        return;
      }
      const statusCode = (error as {status?: number})?.status;
      if (statusCode && statusCode < 500 && statusCode !== 429) {
        setStatus(statusCode === 413 ? "Tracker storage full. Export or remove runs to free space." : "Sync needs review. Your changes remain on this device.");
        return;
      }
      setStatus("Sync paused. Check your connection and try again.");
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
  }, [publish, reset, schedule]);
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
    if (events) events.onmessage = () => reset();
    window.addEventListener("lockelab-session-expired", reset);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    void refresh();
    return () => {
      window.removeEventListener("lockelab-session-expired", reset);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      events?.close();
      controller.current?.abort();
      pending.current = false;
      window.clearTimeout(timer.current);
    };
  }, [refresh, reset, schedule]);
  const statusRef = useRef(false);
  statusRef.current = status.startsWith("Sync paused");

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
    const queue = dirty.current;
    writes.current = writes.current.then(async () => {
      if (!queue.size || account.current !== id) return;
      const changes = [...queue.values()];
      await (await import("./engine")).saveEdits(id, changes);
      for (const run of changes) {
        if (account.current !== id) return;
        try { if (previous.get(run.id)?.lastSave?.hash !== run.lastSave?.hash) await queueBackup(id, run); }
        catch { setStatus("Could not store this backup locally. Keep your original file."); }
      }
      for (const run of changes) if (queue.get(run.id) === run) queue.delete(run.id);
      setFailed(false);
      if (account.current === id) schedule(1500);
    }).catch(() => { setFailed(true); setStatus("Local storage failed. Export your runs now."); });
  }, [state.runs, schedule]);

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
    if (window.confirm("Delete this run on all devices? You can restore it for seven days.")) {
      void refresh(async (engine, id) => {
        await engine.deleteSynced(id, runId, controller.current?.signal);
        if (account.current === id) publish(latest.current.runs.filter(r => owned.current.has(r.id) && r.id !== runId));
      });
    }
    return true;
  }, [publish, refresh]);
  function dismiss(suppress: boolean) {
    const id = account.current;
    if (id && first) saveRaw(preference(id, "asked"), "1");
    if (id && suppress) saveRaw(preference(id, "quiet"), "1");
    setPrompt(null);
  }
  const cloud: CloudState | undefined = !cloudEnabled ? undefined : {
    ...session, status, busy, enrolled: [...owned.current], deleted: result.deleted,
    conflicts: result.conflicts.map(c => ({...c, id: c.runId})), prompt, first, dismiss,
    refresh: () => void refresh(),
    enable: ids => {
      dismiss(false);
      void refresh(async (engine, id) => {
        for (const key of new Set(ids)) {
          const run = latest.current.runs.find(r => r.id === key);
          if (!run || owned.current.has(key) || !isSyncEligible(run.gameId)) continue;
          await engine.enroll(id, run);
          if (account.current !== id) return;
          owned.current.add(key);
          const current = latest.current.runs.find(r => r.id === key);
          if (current && current !== run) await engine.saveEdits(id, [current]);
        }
        publish(latest.current.runs.filter(r => owned.current.has(r.id)));
      });
    },
    disable: key => void refresh(async (engine, id) => {
      await cancelBackup(id, key);
      await engine.unenroll(id, key);
      if (account.current !== id) return;
      owned.current.delete(key);
      publish(latest.current.runs.filter(r => owned.current.has(r.id)));
    }),
    resolve: (key, choice) => void refresh(async (engine, id) => {
      const conflict = result.conflicts.find(c => c.runId === key);
      if (!conflict) return;
      const resolution = await engine.resolveConflict(id, conflict, choice);
      if (resolution.status === "resolved" && resolution.copyRun && account.current === id) {
        const copy = resolution.copyRun;
        latest.current = {...latest.current, runs: [...latest.current.runs, copy], activeRunId: copy.id};
        adopt(latest.current);
      }
    }),
    restore: key => void refresh(async (engine, id) => { await engine.restoreSynced(id, key); }),
    purge: key => void refresh(async (engine, id) => { await engine.purgeSynced(id, key); await cancelBackup(id, key); }),
    logout: async () => {
      await writes.current;
      if (dirty.current.size && !window.confirm("Local storage failed. Sign out and lose unsaved edits?")) return;
      try {
        if (!account.current) return;
        const response = await accountFetch(account.current, "/api/auth/logout", { method: "POST" });
        if (!response.ok) throw new Error();
        channel.current?.postMessage("logout");
        reset();
      } catch { setStatus("Sign-out failed. Reconnect and try again."); }
    },
  };
  return { cloud, owned, created, remove, failed };
}
