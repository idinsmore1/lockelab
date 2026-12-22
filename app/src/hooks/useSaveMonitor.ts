import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeSha256Hex, toArrayBuffer } from "../data/save/hash";
import {
  loadMonitorPref,
  rememberLinkedSave,
  resolveGraveBoxIndex,
  saveMonitorPref,
  type SaveMonitorPref,
  type SaveMonitorStatus,
} from "../data/save/monitorPrefs";
import { saveLifecycleStore, type SaveLifecycleStore } from "../data/save/lifecycle";
import { createSaveTabCoordinator, type SaveTabCoordinator } from "../data/save/tabCoordinator";
import type { ParsedSaveFile } from "../data/save/types";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { pickerFailureMessage } from "./useSaveFileHandle";
import type {
  FileSystemFileHandleLike,
  SaveHandlePermissionStatus,
  StagedPickedSaveFile,
} from "./useSaveFileHandle";

const DEFAULT_POLL_INTERVAL_MS = 3000;
const LEASE_REFRESH_INTERVAL_MS = 10_000;

export interface PendingMonitorCandidate {
  readonly runId: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly parsed: ParsedSaveFile;
  readonly lastModified: number;
  readonly handle: FileSystemFileHandleLike | null;
  readonly reason: "draft" | "review";
  readonly reviewReasons: string[];
  readonly baseRevision: number;
  readonly detectedAt: number;
}

export interface AutoSyncCommitPayload {
  updatedRun: RunState | null;
  summaryLabel: string | null;
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  handle: FileSystemFileHandleLike | null;
}

export interface UseSaveMonitorParams {
  run: RunState;
  bundle: GameBundle;
  badgesEarned: number;
  canUseNativePicker: boolean;
  linkedHandle: FileSystemFileHandleLike | null;
  linkedFileName: string | null;
  storedHandleFileName: string | null;
  permissionStatus: SaveHandlePermissionStatus;
  hasEditorDraft: boolean;
  onCommitAutoSync: (payload: AutoSyncCommitPayload) => number;
  onReconnectStoredHandle: () => Promise<FileSystemFileHandleLike | null>;
  onPickCandidateFile: () => Promise<StagedPickedSaveFile | null>;
  onOpenImportWithCandidate: (candidate: {
    fileName: string;
    bytes: Uint8Array;
    sha256: string;
    parsed: ParsedSaveFile;
    handle: FileSystemFileHandleLike | null;
    reviewReasons?: string[];
    baseRevision?: number;
  }) => void;
  onCommitLinkedHandle: (handle: FileSystemFileHandleLike | null) => void;
  onNotify?: (kind: "info" | "error", text: string) => void;
  lifecycleStore?: SaveLifecycleStore;
  pollIntervalMs?: number;
}

export type SaveReconnectResult = "reconnected" | "cancelled" | "failed";

export interface UseSaveMonitorResult {
  enabled: boolean;
  status: SaveMonitorStatus;
  statusDetail: string | null;
  lastLinkedFileName: string | null;
  lastCheckedAt: number | null;
  lastSyncedAt: number | null;
  pendingCandidate: PendingMonitorCandidate | null;
  pausedAfterActiveDownload: boolean;
  setEnabled: (next: boolean) => void;
  checkNow: () => Promise<void>;
  reconnect: () => Promise<SaveReconnectResult>;
  resumeWatchingCurrentHandle: () => void;
  pauseAfterActiveDownload: (downloadedFileName: string) => void;
  cancelPendingCandidate: () => void;
  openPendingReview: () => void;
  continuePendingAfterDraftDiscarded: () => Promise<void>;
  notifyAcceptedAcrossTabs: (runId: string, sha256: string, revision: number, fileName: string) => void;
  notifyEditorHandledAcrossTabs: (runId: string, sha256: string) => void;
}

export function useSaveMonitor({
  run,
  bundle,
  badgesEarned,
  canUseNativePicker,
  linkedHandle,
  linkedFileName,
  storedHandleFileName,
  permissionStatus,
  hasEditorDraft,
  onCommitAutoSync,
  onReconnectStoredHandle,
  onPickCandidateFile,
  onOpenImportWithCandidate,
  onCommitLinkedHandle,
  onNotify,
  lifecycleStore = saveLifecycleStore,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}: UseSaveMonitorParams): UseSaveMonitorResult {
  const initialPrefRef = useRef<SaveMonitorPref | null>(null);
  if (initialPrefRef.current === null) {
    initialPrefRef.current = loadMonitorPref(run.id);
  }
  const [enabled, setEnabledState] = useState<boolean>(() => initialPrefRef.current!.enabled);
  const [lastLinkedFileName, setLastLinkedFileName] = useState<string | null>(
    () => initialPrefRef.current!.lastLinkedFileName,
  );
  const [pausedAfterActiveDownload, setPausedAfterActiveDownload] = useState<boolean>(() =>
    Boolean(initialPrefRef.current!.pausedAfterActiveDownload),
  );
  const [isReading, setIsReading] = useState(false);
  const [otherTabSyncing, setOtherTabSyncing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [permissionLostMessage, setPermissionLostMessage] = useState<string | null>(null);
  const [fileMissingMessage, setFileMissingMessage] = useState<string | null>(null);
  const lastCheckedAtRef = useRef<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingCandidate, setPendingCandidate] = useState<PendingMonitorCandidate | null>(null);

  const coordinatorRef = useRef<SaveTabCoordinator | null>(null);
  const ensureCoordinator = useCallback((): SaveTabCoordinator => {
    if (!coordinatorRef.current) {
      coordinatorRef.current = createSaveTabCoordinator();
    }
    return coordinatorRef.current;
  }, []);

  const checkEpochRef = useRef(0);
  const inFlightRef = useRef(false);
  const recheckQueuedRef = useRef(false);
  const saveModRef = useRef<typeof import("../data/save") | null>(null);

  // Latest mutable refs for async callbacks (avoids stale closures across awaits)
  const latestRef = useRef({
    run,
    bundle,
    badgesEarned,
    linkedHandle,
    hasEditorDraft,
    enabled,
    pausedAfterActiveDownload,
    pendingCandidate,
    onCommitAutoSync,
    onOpenImportWithCandidate,
    onNotify,
  });
  latestRef.current = {
    run,
    bundle,
    badgesEarned,
    linkedHandle,
    hasEditorDraft,
    enabled,
    pausedAfterActiveDownload,
    pendingCandidate,
    onCommitAutoSync,
    onOpenImportWithCandidate,
    onNotify,
  };

  // Dispose coordinator on unmount
  useEffect(() => {
    return () => {
      checkEpochRef.current += 1;
      coordinatorRef.current?.dispose();
      coordinatorRef.current = null;
    };
  }, []);

  // Reset transient monitor state and reload per-run prefs when active run changes.
  useEffect(() => {
    checkEpochRef.current += 1;
    inFlightRef.current = false;
    recheckQueuedRef.current = false;
    const pref = loadMonitorPref(run.id);
    setEnabledState(pref.enabled);
    setLastLinkedFileName(pref.lastLinkedFileName);
    setPausedAfterActiveDownload(Boolean(pref.pausedAfterActiveDownload));
    setIsReading(false);
    setOtherTabSyncing(false);
    setErrorMessage(null);
    setPermissionLostMessage(null);
    setFileMissingMessage(null);
    setPendingCandidate(null);
  }, [run.id]);

  // Remember the most recently linked file name locally so reload can explain what to reconnect.
  useEffect(() => {
    if (!linkedHandle || !linkedFileName) return;
    setLastLinkedFileName(linkedFileName);
    setErrorMessage(null);
    setPermissionLostMessage(null);
    setFileMissingMessage(null);
    const pref = rememberLinkedSave(run.id, linkedFileName, canUseNativePicker);
    setEnabledState(pref.enabled);
  }, [canUseNativePicker, linkedHandle, linkedFileName, run.id]);

  // Subscribe to cross-tab save events for this run (skipped on mobile/unsupported browsers until needed).
  useEffect(() => {
    if (!canUseNativePicker) return;
    const coord = ensureCoordinator();
    return coord.subscribe((ev) => {
      if (ev.runId !== latestRef.current.run.id) return;
      if (ev.type === "accepted") {
        lifecycleStore.recordExternalAcceptance(ev.runId, ev.sha256, ev.revision, ev.fileName);
        setOtherTabSyncing(false);
        setPendingCandidate((prev) => (prev && prev.sha256 === ev.sha256 ? null : prev));
      } else if (ev.type === "dismissed") {
        lifecycleStore.markDismissedCandidate(ev.runId, ev.sha256);
        setOtherTabSyncing(false);
        setPendingCandidate((prev) => (prev && prev.sha256 === ev.sha256 ? null : prev));
      } else if (ev.type === "editor-handled") {
        lifecycleStore.markEditorHandled(ev.runId, ev.sha256);
      } else if (ev.type === "release") {
        setOtherTabSyncing(false);
      }
    });
  }, [canUseNativePicker, ensureCoordinator, lifecycleStore]);

  // Keep cross-tab review claim alive while a pending candidate is waiting on the player.
  useEffect(() => {
    if (!pendingCandidate) return;
    const coord = coordinatorRef.current;
    if (!coord) return;
    const id = window.setInterval(() => {
      coord.refreshClaim(pendingCandidate.runId, pendingCandidate.sha256, "reviewing");
    }, LEASE_REFRESH_INTERVAL_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [pendingCandidate]);

  const applyOrStageReadyCandidate = useCallback(
    async (candidate: {
      runId: string;
      fileName: string;
      bytes: Uint8Array;
      sha256: string;
      parsed: ParsedSaveFile;
      lastModified: number;
      handle: FileSystemFileHandleLike | null;
      baseRevision: number;
      manualTrigger?: boolean;
      isSameAcceptedFile?: boolean;
    }, ignoreDraftCheck = false): Promise<void> => {
      const coord = coordinatorRef.current;
      const cur = latestRef.current;
      if (cur.run.id !== candidate.runId) return;

      // Protect unsaved Save Editor drafts BEFORE applying or mutating anything.
      if (!ignoreDraftCheck && cur.hasEditorDraft) {
        coord?.refreshClaim(candidate.runId, candidate.sha256, "reviewing");
        setPendingCandidate({
          ...candidate,
          reason: "draft",
          reviewReasons: [],
          detectedAt: Date.now(),
        });
        return;
      }

      const mod = (saveModRef.current ??= await import("../data/save"));
      // Re-check staleness after dynamic import.
      if (latestRef.current.run.id !== candidate.runId) return;
      if (lifecycleStore.getRevision(candidate.runId) !== candidate.baseRevision) {
        coord?.releaseClaim(candidate.runId, candidate.sha256);
        return;
      }

      const activeRun = latestRef.current.run;
      const activeBundle = latestRef.current.bundle;
      const graveBoxIndex = resolveGraveBoxIndex(candidate.runId, candidate.parsed);
      const syncPlan = mod.buildSaveSyncPlan(candidate.parsed, activeBundle, activeRun, {
        syncBadges: true,
        includeBoxes: true,
        graveBoxIndex,
        source: "auto",
        fingerprint: {hash: candidate.sha256, fileName: candidate.fileName, byteLength: candidate.bytes.byteLength},
      });

      const evaluation = mod.evaluateAutoSyncReview(
        candidate.parsed,
        syncPlan,
        activeBundle,
        activeRun,
        latestRef.current.badgesEarned,
        lifecycleStore.getAcceptedSummary(candidate.runId),
      );

      if (evaluation.requiresReview || syncPlan.requiresReview) {
        const reviewReasons = [...new Set([...evaluation.reasons, ...syncPlan.assessment.reasons])];
        coord?.refreshClaim(candidate.runId, candidate.sha256, "reviewing");
        setPendingCandidate({
          ...candidate,
          reason: "review",
          reviewReasons,
          detectedAt: Date.now(),
        });
        if (candidate.manualTrigger) {
          latestRef.current.onOpenImportWithCandidate({
            fileName: candidate.fileName,
            bytes: candidate.bytes,
            sha256: candidate.sha256,
            parsed: candidate.parsed,
            handle: candidate.handle,
            reviewReasons,
            baseRevision: candidate.baseRevision,
          });
        }
        return;
      }

      // Manual Check Now on an unchanged file with no conflicts and no tracker differences.
      if (candidate.isSameAcceptedFile && !evaluation.hasTrackerChanges) {
        if (!lifecycleStore.getAcceptedSave(candidate.runId)) {
          latestRef.current.onCommitAutoSync({
            updatedRun: null,
            summaryLabel: null,
            fileName: candidate.fileName,
            bytes: candidate.bytes,
            sha256: candidate.sha256,
            parsed: candidate.parsed,
            handle: candidate.handle,
          });
        }
        setPendingCandidate(null);
        setErrorMessage(null);
        latestRef.current.onNotify?.("info", `"${candidate.fileName}" is already up to date.`);
        return;
      }

      // Clean forward progress or bag-only/inventory-only change: apply automatically.
      const updatedRun = mod.applySaveSyncPlan(activeRun, syncPlan, {fingerprint: syncPlan.options.fingerprint}, activeBundle);
      let summaryLabel = "Updated active save from " + candidate.fileName;
      if (evaluation.hasTrackerChanges) {
        const totalSynced = syncPlan.addedCount + syncPlan.updatedCount;
        const progressParts: string[] = [];
        if (syncPlan.badgesToMark.length > 0) {
          progressParts.push(`${syncPlan.badgesToMark.length} badge(s)`);
        }
        if (syncPlan.storyBossesToMark.length > 0) {
          progressParts.push(`${syncPlan.storyBossesToMark.length} prior boss(es)`);
        }
        const suffix = progressParts.length > 0 ? ` + ${progressParts.join(", ")}` : "";
        summaryLabel =
          totalSynced > 0
            ? `Auto-synced ${totalSynced} Pokémon${suffix} from ${candidate.fileName}`
            : `Auto-synced ${progressParts.join(" & ")} from ${candidate.fileName}`;
      }

      const nextRev = latestRef.current.onCommitAutoSync({
        updatedRun,
        summaryLabel,
        fileName: candidate.fileName,
        bytes: candidate.bytes,
        sha256: candidate.sha256,
        parsed: candidate.parsed,
        handle: candidate.handle,
      });
      coord?.notifyAccepted(candidate.runId, candidate.sha256, nextRev, candidate.fileName);
      setPendingCandidate(null);
      setLastSyncedAt(Date.now());
      setErrorMessage(null);
      if (summaryLabel) {
        latestRef.current.onNotify?.("info", summaryLabel);
      } else {
        latestRef.current.onNotify?.(
          "info",
          `Auto-synced "${candidate.fileName}" (inventory/save updated — no tracker changes).`,
        );
      }
    },
    [lifecycleStore],
  );

  const runCheck = useCallback(
    async (manualTrigger = false, handleOverride?: FileSystemFileHandleLike | null): Promise<void> => {
      const cur = latestRef.current;
      if (!canUseNativePicker) return;
      if (!manualTrigger && (!cur.enabled || cur.pausedAfterActiveDownload || cur.pendingCandidate)) {
        return;
      }
      const handle = handleOverride ?? cur.linkedHandle;
      if (!handle) return;

      if (inFlightRef.current) {
        recheckQueuedRef.current = true;
        return;
      }

      inFlightRef.current = true;
      const runId = cur.run.id;
      const epoch = checkEpochRef.current;
      const isStale = (): boolean =>
        epoch !== checkEpochRef.current ||
        latestRef.current.run.id !== runId ||
        (!handleOverride && latestRef.current.linkedHandle !== handle) ||
        (!manualTrigger && !latestRef.current.enabled);

      if (manualTrigger) {
        setIsReading(true);
        lifecycleStore.clearDismissedCandidates(runId);
        setErrorMessage(null);
      }

      try {
        const baseRevision = lifecycleStore.getRevision(runId);
        const lastAcceptedSha256 =
          lifecycleStore.getAcceptedSave(runId)?.sha256 ??
          lifecycleStore.getAcceptedSummary(runId)?.sha256 ??
          cur.run.lastSave?.hash ??
          null;

        const mod = (saveModRef.current ??= await import("../data/save"));
        if (isStale()) return;

        const res = await mod.readStableSaveFile({
          handle,
          lastAcceptedSha256: manualTrigger ? null : lastAcceptedSha256,
          isEditorHandled: (sha) => !manualTrigger && lifecycleStore.isEditorHandled(runId, sha),
          isDismissed: (sha) => !manualTrigger && lifecycleStore.isDismissedCandidate(runId, sha),
          parseBuffer: mod.parseSaveBuffer,
          isStale,
        });

        if (isStale() || res.kind === "aborted") return;
        lastCheckedAtRef.current = Date.now();

        if (res.kind === "unchanged" || res.kind === "editor-handled" || res.kind === "dismissed") {
          setErrorMessage(null);
          setOtherTabSyncing(false);
          if (manualTrigger && res.kind === "unchanged") {
            latestRef.current.onNotify?.("info", `"${handle.name}" is already up to date.`);
          }
          return;
        }

        if (res.kind === "permission-lost") {
          setPermissionLostMessage(res.message);
          setErrorMessage(null);
          return;
        }

        if (res.kind === "file-missing") {
          setFileMissingMessage(res.message);
          setErrorMessage(null);
          return;
        }

        if (res.kind === "error") {
          // Leave current accepted save intact on read/parse failure.
          setErrorMessage(res.message);
          return;
        }

        // Verify revision didn't advance while we were reading.
        if (lifecycleStore.getRevision(runId) !== baseRevision) return;

        const isSameAcceptedFile = lastAcceptedSha256 !== null && res.sha256 === lastAcceptedSha256;

        // Cross-tab coordination: ensure two tabs produce one review & one accepted revision.
        const coord = coordinatorRef.current;
        if (coord && !(manualTrigger && isSameAcceptedFile)) {
          const claimCandidate = () => coord.tryClaimCandidate(
            runId,
            res.sha256,
            latestRef.current.hasEditorDraft ? "reviewing" : "applying",
          );
          const claim = typeof navigator !== "undefined" && navigator.locks
            ? await navigator.locks.request("lockelab-save-claim:" + runId, claimCandidate)
            : claimCandidate();
          if (isStale()) return;
          if (claim.alreadyAccepted) {
            lifecycleStore.recordExternalAcceptance(runId, res.sha256, baseRevision + 1, res.fileName);
            setOtherTabSyncing(false);
            return;
          }
          if (claim.alreadyDismissed && !manualTrigger) {
            lifecycleStore.markDismissedCandidate(runId, res.sha256);
            setOtherTabSyncing(false);
            return;
          }
          if (!claim.acquired) {
            setOtherTabSyncing(true);
            return;
          }
        }

        setOtherTabSyncing(false);
        await applyOrStageReadyCandidate({
          runId,
          fileName: res.fileName,
          bytes: res.bytes,
          sha256: res.sha256,
          parsed: res.parsed,
          lastModified: res.lastModified,
          handle,
          baseRevision,
          manualTrigger,
          isSameAcceptedFile,
        });
      } finally {
        inFlightRef.current = false;
        if (manualTrigger) {
          setIsReading(false);
        }
        if (recheckQueuedRef.current) {
          recheckQueuedRef.current = false;
          if (!isStale()) {
            void runCheck(false);
          }
        }
      }
    },
    [applyOrStageReadyCandidate, canUseNativePicker, lifecycleStore],
  );

  // Poll while visible + recheck on window focus and visibilitychange.
  useEffect(() => {
    if (
      !canUseNativePicker ||
      !enabled ||
      !linkedHandle ||
      pausedAfterActiveDownload ||
      pendingCandidate !== null ||
      permissionLostMessage !== null ||
      fileMissingMessage !== null
    ) {
      return;
    }

    const triggerIfVisible = (): void => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void runCheck(false);
    };

    // Initial check on arm/link
    triggerIfVisible();

    const intervalId = window.setInterval(triggerIfVisible, pollIntervalMs);
    const onFocus = (): void => triggerIfVisible();
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") {
        void runCheck(false);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    canUseNativePicker,
    enabled,
    fileMissingMessage,
    linkedHandle,
    pausedAfterActiveDownload,
    pendingCandidate,
    permissionLostMessage,
    pollIntervalMs,
    runCheck,
  ]);

  const setEnabled = useCallback(
    (next: boolean): void => {
      checkEpochRef.current += 1;
      setEnabledState(next);
      setErrorMessage(null);
      setOtherTabSyncing(false);
      if (!next && pendingCandidate) {
        coordinatorRef.current?.releaseClaim(pendingCandidate.runId, pendingCandidate.sha256);
        setPendingCandidate(null);
      }
      saveMonitorPref(run.id, { enabled: next });
    },
    [pendingCandidate, run.id],
  );

  const checkNow = useCallback(async (): Promise<void> => {
    setPermissionLostMessage(null);
    setFileMissingMessage(null);
    await runCheck(true);
  }, [runCheck]);

  const reconnect = useCallback(async (): Promise<SaveReconnectResult> => {
    setErrorMessage(null);
    const revision = lifecycleStore.getRevision(run.id);
    const epoch = ++checkEpochRef.current;
    const stale = () => checkEpochRef.current !== epoch || latestRef.current.run.id !== run.id ||
      latestRef.current.run.lastSave?.hash !== run.lastSave?.hash ||
      lifecycleStore.getRevision(run.id) !== revision || latestRef.current.linkedHandle !== linkedHandle;
    const resume = (name: string) => {
      setPermissionLostMessage(null);
      setFileMissingMessage(null);
      setPausedAfterActiveDownload(false);
      setEnabledState(true);
      saveMonitorPref(run.id, { enabled: true, lastLinkedFileName: name, pausedAfterActiveDownload: false });
      latestRef.current.onNotify?.("info", `Linked "${name}" on this device.`);
    };

    // Never follow a failed permission request with a second, unsolicited picker.
    if (!pausedAfterActiveDownload && storedHandleFileName && permissionStatus !== "denied") {
      const restored = await onReconnectStoredHandle();
      if (latestRef.current.run.id !== run.id) return "cancelled";
      if (restored) {
        resume(restored.name);
        void runCheck(true, restored);
        return "reconnected";
      }
      setPermissionLostMessage("Access wasn’t granted. Reconnect to try again or import manually.");
      return "failed";
    }

    let picked: StagedPickedSaveFile | null;
    try {
      picked = await onPickCandidateFile();
    } catch (err) {
      if (!stale()) setErrorMessage(pickerFailureMessage(err));
      return "failed";
    }
    if (!picked || stale()) return "cancelled";
    try {
      const mod = (saveModRef.current ??= await import("../data/save"));
      if (stale()) return "cancelled";
      const sizeError = mod.getSaveFileSizeError(picked.file.size, picked.fileName);
      if (sizeError) throw new Error(sizeError);
      const bytes = new Uint8Array(await picked.file.arrayBuffer());
      const sha256 = await computeSha256Hex(bytes);
      if (stale()) return "cancelled";
      const parsed = mod.parseSaveBuffer(toArrayBuffer(bytes), picked.fileName);
      const current = lifecycleStore.getAcceptedSave(run.id);
      const matches = (current?.sha256 ?? run.lastSave?.hash) === sha256 &&
        (!run.lastSave || run.lastSave.hash === sha256);
      const { handle, fileName } = picked;
      if (matches && handle && !latestRef.current.hasEditorDraft) {
        // Re-read through the handle to catch emulator writes during selection.
        const fresh = await handle.getFile();
        if (fresh.size !== bytes.byteLength ||
            await computeSha256Hex(new Uint8Array(await fresh.arrayBuffer())) !== sha256) {
          throw new Error("The file changed while linking. Choose it again to review the latest save.");
        }
        if (stale() || latestRef.current.hasEditorDraft) return "cancelled";
        if (!current) {
          latestRef.current.onCommitAutoSync({
            fileName, bytes, sha256, parsed, handle, updatedRun: null, summaryLabel: null,
          });
        }
        onCommitLinkedHandle(handle);
        resume(fileName);
        return "reconnected";
      }
      latestRef.current.onOpenImportWithCandidate({
        fileName, bytes, sha256, parsed, handle, baseRevision: revision,
      });
      return "reconnected";
    } catch (err) {
      if (!stale()) setErrorMessage(err instanceof Error ? err.message : "Could not read this save.");
      return "failed";
    }
  }, [
    lifecycleStore, linkedHandle, onCommitLinkedHandle, onPickCandidateFile, onReconnectStoredHandle,
    pausedAfterActiveDownload, permissionStatus, run.id, run.lastSave?.hash, runCheck, storedHandleFileName,
  ]);

  const resumeWatchingCurrentHandle = useCallback((): void => {
    setPausedAfterActiveDownload(false);
    setPermissionLostMessage(null);
    setFileMissingMessage(null);
    setErrorMessage(null);
    saveMonitorPref(run.id, { pausedAfterActiveDownload: false });
  }, [run.id]);

  const pauseAfterActiveDownload = useCallback(
    (downloadedFileName: string): void => {
      checkEpochRef.current += 1;
      setPausedAfterActiveDownload(true);
      setPendingCandidate(null);
      saveMonitorPref(run.id, {
        pausedAfterActiveDownload: true,
        lastLinkedFileName: downloadedFileName,
      });
    },
    [run.id],
  );

  const cancelPendingCandidate = useCallback((): void => {
    if (!pendingCandidate) return;
    lifecycleStore.markDismissedCandidate(pendingCandidate.runId, pendingCandidate.sha256);
    coordinatorRef.current?.notifyDismissed(pendingCandidate.runId, pendingCandidate.sha256);
    setPendingCandidate(null);
  }, [lifecycleStore, pendingCandidate]);

  const openPendingReview = useCallback((): void => {
    if (!pendingCandidate) return;
    // Confirm the pending candidate is still for the current run and revision before reviewing.
    if (
      pendingCandidate.runId !== latestRef.current.run.id ||
      lifecycleStore.getRevision(pendingCandidate.runId) !== pendingCandidate.baseRevision
    ) {
      setPendingCandidate(null);
      void runCheck(true);
      return;
    }
    latestRef.current.onOpenImportWithCandidate({
      fileName: pendingCandidate.fileName,
      bytes: pendingCandidate.bytes,
      sha256: pendingCandidate.sha256,
      parsed: pendingCandidate.parsed,
      handle: pendingCandidate.handle,
      reviewReasons: pendingCandidate.reviewReasons,
      baseRevision: pendingCandidate.baseRevision,
    });
  }, [lifecycleStore, pendingCandidate, runCheck]);

  const continuePendingAfterDraftDiscarded = useCallback(async (): Promise<void> => {
    const candidate = latestRef.current.pendingCandidate;
    if (!candidate) return;
    if (
      candidate.runId !== latestRef.current.run.id ||
      lifecycleStore.getRevision(candidate.runId) !== candidate.baseRevision
    ) {
      setPendingCandidate(null);
      return;
    }
    await applyOrStageReadyCandidate(candidate, true);
  }, [applyOrStageReadyCandidate, lifecycleStore]);

  const notifyAcceptedAcrossTabs = useCallback(
    (runId: string, sha256: string, revision: number, fileName: string): void => {
      coordinatorRef.current?.notifyAccepted(runId, sha256, revision, fileName);
      setPendingCandidate((prev) => (prev && prev.runId === runId ? null : prev));
      setPausedAfterActiveDownload(false);
      setPermissionLostMessage(null);
      setFileMissingMessage(null);
      setErrorMessage(null);
      saveMonitorPref(runId, { pausedAfterActiveDownload: false });
    },
    [],
  );

  const notifyEditorHandledAcrossTabs = useCallback((runId: string, sha256: string): void => {
    coordinatorRef.current?.notifyEditorHandled(runId, sha256);
  }, []);

  // Derive single visible status + detail text for the UI.
  let status: SaveMonitorStatus;
  let statusDetail: string | null = null;

  if (!canUseNativePicker) {
    status = "unsupported";
    statusDetail = "This browser doesn't support persistent local save access. Use manual Link Save.";
  } else if (errorMessage && !linkedHandle) {
    status = "error";
    statusDetail = errorMessage;
  } else if (!enabled && !permissionLostMessage) {
    status = "off";
    statusDetail = linkedFileName
      ? `Linked to ${linkedFileName} (manual re-sync only).`
      : "Automatic save watching is off for this run.";
  } else if (pendingCandidate?.reason === "draft") {
    status = "paused_draft";
    statusDetail = `New save detected in "${pendingCandidate.fileName}", paused to protect your unsaved Save Editor draft.`;
  } else if (pendingCandidate?.reason === "review") {
    status = "paused_review";
    statusDetail =
      pendingCandidate.reviewReasons[0] ??
      `Changes in "${pendingCandidate.fileName}" need review before applying.`;
  } else if (pausedAfterActiveDownload) {
    status = "paused_reconnect";
    statusDetail =
      "Auto-sync paused after downloading a new active save. Link the downloaded copy or resume watching your previous file.";
  } else if (permissionLostMessage || permissionStatus === "denied" || (permissionStatus === "prompt" && !linkedHandle)) {
    status = "paused_permission";
    statusDetail =
      permissionLostMessage ??
      `Auto-sync paused — grant read access to "${storedHandleFileName ?? lastLinkedFileName ?? "your save file"}" or import manually.`;
  } else if (fileMissingMessage) {
    status = "paused_reconnect";
    statusDetail = fileMissingMessage;
  } else if (!linkedHandle) {
    if (lastLinkedFileName) {
      status = "paused_reconnect";
      statusDetail = `Auto-sync paused after reload — reconnect "${lastLinkedFileName}" or import manually.`;
    } else {
      status = "paused_no_file";
      statusDetail = run.lastSave
        ? "Save synced. Choose the local file once to let this browser watch for changes."
        : "Choose a local save to start Auto-sync.";
    }
  } else if (otherTabSyncing) {
    status = "other_tab";
    statusDetail = `Syncing "${linkedFileName ?? "save"}" in another open tab…`;
  } else if (errorMessage) {
    status = "error";
    statusDetail = errorMessage;
  } else if (isReading) {
    status = "reading";
    statusDetail = `Checking "${linkedFileName}"…`;
  } else {
    status = "watching";
    statusDetail = `Watching "${linkedFileName}" locally while LockeLab is open.`;
  }

  const lastCheckedAt = lastCheckedAtRef.current;
  return useMemo(
    () => ({
      enabled,
      status,
      statusDetail,
      lastLinkedFileName,
      lastCheckedAt,
      lastSyncedAt,
      pendingCandidate,
      pausedAfterActiveDownload,
      setEnabled,
      checkNow,
      reconnect,
      resumeWatchingCurrentHandle,
      pauseAfterActiveDownload,
      cancelPendingCandidate,
      openPendingReview,
      continuePendingAfterDraftDiscarded,
      notifyAcceptedAcrossTabs,
      notifyEditorHandledAcrossTabs,
    }),
    [
      enabled,
      status,
      statusDetail,
      lastLinkedFileName,
      lastCheckedAt,
      lastSyncedAt,
      pendingCandidate,
      pausedAfterActiveDownload,
      setEnabled,
      checkNow,
      reconnect,
      resumeWatchingCurrentHandle,
      pauseAfterActiveDownload,
      cancelPendingCandidate,
      openPendingReview,
      continuePendingAfterDraftDiscarded,
      notifyAcceptedAcrossTabs,
      notifyEditorHandledAcrossTabs,
    ],
  );
}
