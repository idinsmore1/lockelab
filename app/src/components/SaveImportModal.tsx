import { cloudSaveMessages, type CloudSaveState } from "../sync/useCloudSave";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import { AlertTriangle, Check, FileUp, HardDrive, Info, RefreshCw, ShieldCheck, Skull, Upload } from "lucide-react";
import type {
  SaveSyncDecisions,
  ParsedSaveFile,
  SaveSyncPlan,
} from "../data/save";
import { computeSha256Hex, toExactArrayBuffer } from "../data/save/hash";
import type { AcceptedSaveRecord } from "../data/save/lifecycle";
import { resolveGraveBoxIndex, saveMonitorPref } from "../data/save/monitor";
import { pickerFailureMessage, type FileSystemFileHandleLike, type StagedPickedSaveFile } from "../hooks/useSaveFileHandle";
import type { GameBundle } from "../types/bundle";
import type { RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { SaveSyncReviewPanel, createInitialSaveSyncDecisions, validateSaveSyncDecisions } from "./SaveSyncReviewModal";
import { useCloud } from "../sync/context";
import { BackupSettingsDrawer } from "../sync/CloudPanel";
import { BackupNotice } from "../sync/BackupNotice";
import { SaveFileGuide } from "./SaveFileGuide";
import { FOCUS_RING } from "./ui";

export interface StagedImportCandidate {
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  handle: FileSystemFileHandleLike | null;
  reviewReasons?: string[];
  baseRevision?: number;
}

export interface AcceptedImportPayload {
  /** Null when the file bytes changed (e.g. bag/money only) but tracker fields did not. */
  updatedRun: RunState | null;
  summaryLabel: string;
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  handle: FileSystemFileHandleLike | null;
}

export interface SaveImportModalProps {
  isOpen: boolean;
  bundle: GameBundle;
  run: RunState;
  acceptedSave: AcceptedSaveRecord | null;
  cloudSave?: CloudSaveState;
  onOpenEditor?: () => void;
  currentRevision: number;
  initialFile?: File | null;
  initialHandle?: FileSystemFileHandleLike | null;
  initialCandidate?: StagedImportCandidate | null;
  canUseNativePicker: boolean;
  onPickNativeCandidate: () => Promise<StagedPickedSaveFile | null>;
  onDropSaveCandidate: (dataTransfer: DataTransfer | null | undefined) => Promise<StagedPickedSaveFile | null>;
  hasDraft?: boolean;
  onDownloadDraft?: () => void;
  onDiscardDraft?: () => void;
  onLinkMatchingFile?: (handle: FileSystemFileHandleLike) => void;
  onAcceptSave: (payload: AcceptedImportPayload) => void;
  onCreateSeparateRun?: (separateRun: RunState, payload: AcceptedImportPayload) => void;
  onClose: () => void;
}

interface InternalStagedCandidate {
  runId: string;
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  handle: FileSystemFileHandleLike | null;
  reviewReasons: string[];
  baseRevision: number;
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export function SaveImportModal({
  isOpen,
  bundle,
  run,
  acceptedSave,
  cloudSave,
  onOpenEditor,
  currentRevision,
  initialFile = null,
  initialHandle = null,
  initialCandidate = null,
  canUseNativePicker,
  onPickNativeCandidate,
  onDropSaveCandidate,
  hasDraft, onDownloadDraft, onDiscardDraft,
  onLinkMatchingFile,
  onAcceptSave,
  onCreateSeparateRun,
  onClose,
}: SaveImportModalProps): ReactElement | null {
  const cloud = useCloud();
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [showBackups, setShowBackups] = useState(false);
  const [staged, setStaged] = useState<InternalStagedCandidate | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [syncBadges, setSyncBadges] = useState(true);
  const [includeBoxes, setIncludeBoxes] = useState(true);
  const [graveBoxIndex, setGraveBoxIndex] = useState<number | null>(null);
  const [decisions, setDecisions] = useState<SaveSyncDecisions>({});
  const [saveModLoaded, setSaveModLoaded] = useState(false);

  const saveModuleRef = useRef<typeof import("../data/save") | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const parseRequestIdRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const runIdRef = useRef(run.id);
  runIdRef.current = run.id;
  const currentRevisionRef = useRef(currentRevision);
  currentRevisionRef.current = currentRevision;

  const ensureSaveModule = useCallback(async () => {
    if (!saveModuleRef.current) {
      saveModuleRef.current = await import("../data/save");
      setSaveModLoaded(true);
    }
    return saveModuleRef.current;
  }, []);

  const stageParsedCandidate = useCallback(
    (candidate: InternalStagedCandidate) => {
      setPickerError(null);
      setStaged(candidate);
      setError(null);
      setGraveBoxIndex(resolveGraveBoxIndex(candidate.runId, candidate.parsed));
    },
    [],
  );

  const handleCandidateFile = useCallback(
    async (file: File, handle: FileSystemFileHandleLike | null): Promise<void> => {
      const reqId = (parseRequestIdRef.current += 1);
      const targetRunId = runIdRef.current;
      const isStale = (): boolean =>
        reqId !== parseRequestIdRef.current || !isOpenRef.current || runIdRef.current !== targetRunId;

      setIsParsing(true);
      setError(null);
      try {
        const mod = await ensureSaveModule();
        if (isStale()) return;

        // Reject oversized/empty files before reading them fully into memory.
        const sizeError = mod.getSaveFileSizeError(file.size, file.name);
        if (sizeError) throw new Error(sizeError);

        const rawBuf = await file.arrayBuffer();
        if (isStale()) return;

        const bytes = new Uint8Array(rawBuf);
        const result = mod.parseSaveBuffer(toExactArrayBuffer(bytes), file.name);
        const sha256 = await computeSha256Hex(bytes);
        if (isStale()) return;

        stageParsedCandidate({
          runId: targetRunId,
          fileName: file.name,
          bytes,
          sha256,
          parsed: result,
          handle,
          reviewReasons: [],
          baseRevision: currentRevisionRef.current,
        });
      } catch (err: unknown) {
        if (isStale()) return;
        setStaged(null);
        setError(
          err instanceof Error
            ? err.message
            : "Failed to parse save file. Make sure this is a valid Gen 1–9 battery or decrypted save file.",
        );
      } finally {
        if (reqId === parseRequestIdRef.current) {
          setIsParsing(false);
        }
      }
    },
    [ensureSaveModule, stageParsedCandidate],
  );

  // Reset or hydrate staged candidate when modal opens/closes or run changes.
  useEffect(() => {
    parseRequestIdRef.current += 1;
    setIsParsing(false);
    if (!isOpen) {
      setShowBackups(false);
      setStaged(null);
      setError(null);
      setDecisions({});
      setGraveBoxIndex(null);
      setIsDragging(false);
      return;
    }

    if (initialCandidate) {
      let cancelled = false;
      void ensureSaveModule().then(() => {
        if (cancelled || !isOpenRef.current || runIdRef.current !== run.id) return;
        stageParsedCandidate({
          runId: run.id,
          fileName: initialCandidate.fileName,
          bytes: initialCandidate.bytes,
          sha256: initialCandidate.sha256,
          parsed: initialCandidate.parsed,
          handle: initialCandidate.handle,
          reviewReasons: initialCandidate.reviewReasons ?? [],
          baseRevision: initialCandidate.baseRevision ?? currentRevisionRef.current,
        });
      });
      return () => {
        cancelled = true;
      };
    }

    if (initialFile) {
      void handleCandidateFile(initialFile, initialHandle);
    } else {
      setStaged(null);
      setError(null);
    }
  }, [ensureSaveModule, handleCandidateFile, initialCandidate, initialFile, initialHandle, isOpen, run.id, stageParsedCandidate]);

  const parsed = staged && staged.runId === run.id ? staged.parsed : null;

  const syncPlan: SaveSyncPlan | null = useMemo(() => {
    if (!parsed || !saveModuleRef.current) return null;
    return saveModuleRef.current.buildSaveSyncPlan(parsed, bundle, run, {
      syncBadges,
      includeBoxes,
      graveBoxIndex,
      fingerprint: staged ? {hash: staged.sha256, byteLength: staged.bytes.byteLength, fileName: staged.fileName} : undefined,
    });
  }, [staged, parsed, bundle, run, syncBadges, includeBoxes, graveBoxIndex, saveModLoaded]);

  const handleChooseFileClick = async (): Promise<void> => {
    if (isParsing) return;
    if (canUseNativePicker) {
      // The previous preview stays visible during selection. Freeze it until the
      // picker cancels or handleCandidateFile takes ownership of the next request.
      const requestId = ++parseRequestIdRef.current;
      const targetRunId = runIdRef.current;
      const active = () => requestId === parseRequestIdRef.current &&
        isOpenRef.current && runIdRef.current === targetRunId;
      setIsParsing(true);
      try {
        const picked = await onPickNativeCandidate();
        if (picked && active()) await handleCandidateFile(picked.file, picked.handle);
      } catch (err) {
        if (active()) setPickerError(pickerFailureMessage(err));
      } finally {
        if (active()) setIsParsing(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    const reqId = parseRequestIdRef.current;
    const targetRunId = runIdRef.current;
    void onDropSaveCandidate(e.dataTransfer).then((picked) => {
      if (!picked || reqId !== parseRequestIdRef.current || !isOpenRef.current || runIdRef.current !== targetRunId) {
        return;
      }
      void handleCandidateFile(picked.file, picked.handle);
    });
  };

  useEffect(() => {
    if (syncPlan) setDecisions(createInitialSaveSyncDecisions(syncPlan, run.name));
  }, [syncPlan, run.name]);

  const hasTrackerChanges = Boolean(
    syncPlan &&
      (syncPlan.addedCount > 0 ||
        syncPlan.updatedCount > 0 ||
        syncPlan.badgesToMark.length > 0 ||
        syncPlan.badgesToUnmark.length > 0 ||
        syncPlan.storyBossesToMark.length > 0 ||
        syncPlan.ambiguousMatches.length > 0 ||
        syncPlan.missingPokemon.length > 0),
  );

  const currentKnownHash = acceptedSave?.sha256 ?? run.lastSave?.hash ?? null;
  const isChangedFile = Boolean(
    staged && (!currentKnownHash || staged.sha256 !== currentKnownHash),
  );
  // Linking an identical file grants local access without replaying tracker changes.
  const matchingHandle = staged?.handle && !isChangedFile && staged.sha256 === run.lastSave?.hash &&
    !initialFile && onLinkMatchingFile ? staged.handle : null;
  const effectiveRollbackAction = decisions.rollbackAction;
  const validation = syncPlan ? validateSaveSyncDecisions(syncPlan, decisions) : { valid:false, error:null };
  const canConfirm = Boolean(
    staged &&
      syncPlan &&
      !hasDraft && !isParsing && staged.baseRevision === currentRevision &&
      validation.valid && effectiveRollbackAction &&
      (effectiveRollbackAction === "keep-current" ||
        effectiveRollbackAction === "create-separate-run" ||
        hasTrackerChanges ||
        isChangedFile ||
        !acceptedSave ||
        syncPlan.requiresReview),
  );
  const isRevisionSuperseded = Boolean(staged && staged.baseRevision !== currentRevision);

  const latestPlan = useRef(syncPlan);
  latestPlan.current = syncPlan;
  const handleConfirmSync = async (linkOnly = false): Promise<void> => {
    const mod = saveModuleRef.current;
    if (!syncPlan || !mod || !staged || staged.runId !== run.id || hasDraft || isParsing ||
        staged.baseRevision !== currentRevision || (linkOnly ? !matchingHandle : !canConfirm)) return;

    if (staged.handle && (linkOnly || effectiveRollbackAction !== "keep-current")) {
      const requestId = parseRequestIdRef.current;
      setIsParsing(true);
      try {
        const file = await staged.handle.getFile();
        if (file.size !== staged.bytes.byteLength || await computeSha256Hex(new Uint8Array(await file.arrayBuffer())) !== staged.sha256) {
          throw new Error("File changed");
        }
        if (!isOpenRef.current || latestPlan.current !== syncPlan || requestId !== parseRequestIdRef.current ||
            currentRevisionRef.current !== staged.baseRevision) return;
      } catch {
        setError("The linked file changed or became unavailable. Choose it again to review the latest save.");
        return;
      } finally { setIsParsing(false); }
    }
    if (linkOnly && matchingHandle && onLinkMatchingFile) {
      if (acceptedSave) {
        onLinkMatchingFile(matchingHandle);
      } else {
        onAcceptSave({
          ...staged, updatedRun: null, summaryLabel: `Linked ${staged.fileName} on this device.`,
        });
      }
      onClose();
      return;
    }
    const fingerprint = {
      hash: staged.sha256,
      byteLength: staged.bytes.byteLength,
      fileName: staged.fileName,
    };

    const result = mod.applySaveSyncDecisions(
      run,
      syncPlan,
      {
        ...decisions,
        fingerprint,
      },
      bundle,
    );

    if (result.action === "kept-current") {
      onClose();
      return;
    }

    const payload: AcceptedImportPayload = {
      updatedRun:
        result.action === "applied" && (hasTrackerChanges || isChangedFile || Boolean(result.updatedRun.lastSave))
          ? result.updatedRun
          : null,
      summaryLabel:
        result.summaryLabel ||
        (!hasTrackerChanges
          ? `Updated active save (${staged.fileName}) — no tracker changes`
          : `Synced ${staged.fileName}`),
      fileName: staged.fileName,
      bytes: staged.bytes,
      sha256: staged.sha256,
      parsed: staged.parsed,
      handle: staged.handle,
    };

    if (result.action === "created-separate-run" && result.separateRun && onCreateSeparateRun) {
      onCreateSeparateRun(result.separateRun, payload);
      onClose();
      return;
    }

    onAcceptSave(payload);
    onClose();
  };

  const restored = acceptedSave?.source === "cloud-backup" && acceptedSave.sha256 === run.lastSave?.hash;
  if (isOpen && showBackups && cloud?.accountId) {
    return <BackupSettingsDrawer runIds={[run.id]} onClose={() => setShowBackups(false)} />;
  }

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      titleId="save-import-modal-title"
      title="Sync Native Save File"
      subtitle="Import Gen 1–9 battery or decrypted save files directly into your run & damage calculator."
      maxWidthClass="max-w-2xl"
      escapeOptions={{ exclusive: true }}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>Parsed 100% locally in your browser</span>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className={`rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Cancel
            </button>
            {matchingHandle && (
              <button
                type="button"
                disabled={hasDraft || isParsing || isRevisionSuperseded}
                onClick={() => void handleConfirmSync(true)}
                className={`rounded-lg bg-[var(--ce-accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                Link Local File
              </button>
            )}
            {syncPlan && staged && (!matchingHandle || hasTrackerChanges || syncPlan.requiresReview) && (
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => void handleConfirmSync()}
                className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {effectiveRollbackAction === "keep-current"
                    ? "Keep Current Progress"
                    : effectiveRollbackAction === "create-separate-run"
                      ? "Create Separate Run"
                      : hasTrackerChanges
                        ? "Apply Sync"
                        : "Accept Save"}
                </span>
              </button>
            )}
          </div>
        </div>
      }
    >
      {cloudSave && <p role="status" className="mb-3 text-sm text-slate-700">{cloudSaveMessages[cloudSave]}</p>}
      {pickerError && (
        <p role="alert" className="mb-3 text-sm text-amber-900">
          {pickerError}{" "}
          <button type="button" className="cursor-pointer font-semibold text-indigo-700 hover:text-indigo-900" onClick={() => fileInputRef.current?.click()}>
            Import a copy
          </button>
        </p>
      )}
      <BackupNotice run={run} onOpen={() => setShowBackups(true)} />
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handleCandidateFile(f, null);
        }}
      />

      {parsed && error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {hasDraft && <div role="alert" className="mb-3 space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p>Sync paused. Your save editor has unsaved edits. Cancel to keep editing, or save a copy before discarding the draft.</p>
        <div className="flex gap-3 font-semibold">
          <button type="button" onClick={onDownloadDraft}>Download draft copy</button>
          <button type="button" onClick={onDiscardDraft}>Discard draft and review import</button>
        </div>
      </div>}
      {cloudSave === "loading" ? null : !parsed || !staged ? (
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
              isDragging
                ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
                : "border-slate-300 bg-slate-50/70 hover:border-slate-400"
            }`}
          >
            <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ce-accent-soft)] text-[var(--ce-accent)]">
              {isParsing ? (
                <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
              ) : (
                <FileUp className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <p className="text-sm font-semibold text-slate-900">
              {isParsing ? "Reading save file…" : restored ? "Cloud save loaded" : "Drop your save file here"}
            </p>
            {restored ? (
              <p className="mt-1 max-w-md wrap-anywhere text-xs text-slate-600">
                {acceptedSave.fileName} matches this run. {canUseNativePicker ? "Choose your local copy to watch it for changes, or import a newer save." : "You can also import a newer save."}
              </p>
            ) : <p className="mt-1 max-w-md text-xs text-slate-500">
              Supports Gen 1–2 (RBY, GSC), Gen 3–5 (GBA/DS .sav/.dsv/.srm &amp; Drayano hacks), Gen 6–7 (3DS decrypted{" "}
              <code>main</code>), and Gen 8–9 (Switch SwSh, BDSP <code>SaveData.bin</code>, SV <code>main</code>).
            </p>}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {restored && onOpenEditor && (
                <button type="button" onClick={onOpenEditor} className={`rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-semibold cursor-pointer ${FOCUS_RING}`}>
                  Open in Editor
                </button>
              )}
              <button
                type="button"
                disabled={isParsing}
                onClick={() => void handleChooseFileClick()}
                className={`inline-flex items-center gap-2 rounded-xl bg-[var(--ce-accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{restored ? "Choose Local Save" : "Choose Save File"}</span>
              </button>
              <SaveFileGuide game={bundle} />
            </div>
            {canUseNativePicker && !restored && (
              <p className="mt-2.5 text-[11px] text-slate-400">
                Confirming links the file for editing and watches it for changes on this device unless you’ve turned Auto-sync off.
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {parsed.gameHintLabel}
                  {parsed.trainerName ? ` · ${parsed.trainerName}` : ""}
                </div>
                <div className="text-[11px] text-slate-500">
                  {parsed.fileName} · {parsed.party.length} party · {parsed.boxes.length} boxed ·{" "}
                  {plural(parsed.badgeCount, "badge")}
                  {!staged.handle ? " · Manual import only · Auto-sync unavailable" : ""}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleChooseFileClick()}
              disabled={isParsing}
              className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Pick another</span>
            </button>
          </div>

          {isRevisionSuperseded && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>
                A newer save was accepted. Choose the file again to refresh this preview.
              </span>
            </div>
          )}

          {staged.reviewReasons.length > 0 && (
            <div
              role="alert"
              className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>Review required before applying</span>
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-[11px]">
                {staged.reviewReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {parsed.generation !== bundle.meta.generation && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>
                This save looks like <strong>Gen {parsed.generation}</strong>, while your active run is{" "}
                <strong>{bundle.meta.name}</strong> (Gen {bundle.meta.generation}). You can still review and sync matching species.
              </span>
            </div>
          )}

          {syncPlan?.warnings.map((warning) => (
            <div
              key={warning}
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>{warning}</span>
            </div>
          ))}

          {!hasTrackerChanges && isChangedFile && (
            <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-900">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
              <span>
                Tracker fields are unchanged, but the save file bytes differ (e.g., bag items, money, or save data). Accepting will update the active save and refresh the Save Editor.
              </span>
            </div>
          )}

          {(matchingHandle || (!hasTrackerChanges && !isChangedFile)) && (
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span>This file matches your current save. {matchingHandle ? "Link Local File keeps your tracker unchanged." : canUseNativePicker && !staged.handle ? "This copy can’t be watched for changes." : ""}</span>
            </div>
          )}

          <div className="grid gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3">
            {[
              { checked: syncBadges, set: setSyncBadges, label: `Sync Badges (${parsed.badgeCount})` },
              { checked: includeBoxes, set: setIncludeBoxes, label: `Include PC Boxes (${parsed.boxes.length})` },
            ].map((opt) => (
              <label key={opt.label} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={opt.checked}
                  onChange={(e) => opt.set(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="font-medium">{opt.label}</span>
              </label>
            ))}
            <div className="flex items-center gap-1.5 text-xs text-slate-700">
              <Skull className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <select
                aria-label="Grave Box"
                value={graveBoxIndex === null ? "" : String(graveBoxIndex)}
                onChange={(e) => {
                  const next = e.target.value === "" ? null : Number(e.target.value);
                  setGraveBoxIndex(next);
                  saveMonitorPref(run.id, { graveBoxIndex: next });
                }}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Grave Box: None</option>
                {parsed.boxMeta.map((b) => (
                  <option key={b.index} value={b.index}>
                    Grave: {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {syncPlan && <SaveSyncReviewPanel bundle={bundle} run={run} plan={syncPlan}
            decisions={decisions} onChangeDecisions={setDecisions} validationError={validation.error} />}
        </div>
      )}
    </ModalShell>
  );
}
