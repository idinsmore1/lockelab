import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import { AlertTriangle, Award, Check, FileUp, HardDrive, Info, Lock, RefreshCw, ShieldCheck, Skull, Upload } from "lucide-react";
import type {
  MissingPokemonResolution,
  ParsedSaveFile,
  SaveRollbackDecision,
  SaveSyncPlan,
} from "../data/save";
import { computeSha256Hex, toExactArrayBuffer } from "../data/save/hash";
import type { AcceptedSaveRecord } from "../data/save/lifecycle";
import { titleCaseSlug } from "../data/format";
import type { FileSystemFileHandleLike, StagedPickedSaveFile } from "../hooks/useSaveFileHandle";
import type { GameBundle } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonSprite } from "./PokemonSprite";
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

const DIFF_BADGE_CLS: Record<string, string> = {
  added: "bg-emerald-100 text-emerald-800",
  updated: "bg-indigo-100 text-indigo-800",
  unchanged: "bg-slate-100 text-slate-500",
};
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export function SaveImportModal({
  isOpen,
  bundle,
  run,
  acceptedSave,
  currentRevision,
  initialFile = null,
  initialHandle = null,
  initialCandidate = null,
  canUseNativePicker,
  onPickNativeCandidate,
  onDropSaveCandidate,
  hasDraft, onDownloadDraft, onDiscardDraft,
  onAcceptSave,
  onCreateSeparateRun,
  onClose,
}: SaveImportModalProps): ReactElement | null {
  const [staged, setStaged] = useState<InternalStagedCandidate | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [syncBadges, setSyncBadges] = useState(true);
  const [includeBoxes, setIncludeBoxes] = useState(true);
  const [graveBoxIndex, setGraveBoxIndex] = useState<number | null>(null);
  const [locationOverrides, setLocationOverrides] = useState<Record<string, string>>({});
  const [rollbackAction, setRollbackAction] = useState<SaveRollbackDecision>("accept-save");
  const [separateRunName, setSeparateRunName] = useState("");
  const [matchChoices, setMatchChoices] = useState<Record<string, string | "new">>({});
  const [missingChoices, setMissingChoices] = useState<Record<string, MissingPokemonResolution>>({});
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
      setStaged(candidate);
      setError(null);
      setLocationOverrides({});
      setMatchChoices({});
      setMissingChoices({});
      setRollbackAction("accept-save");
      setSeparateRunName("");
      const grave = candidate.parsed.boxMeta.find((b) =>
        /\b(dead|grave|graveyard|rip|fainted|fallen)\b/i.test(b.name),
      );
      setGraveBoxIndex(grave ? grave.index : null);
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
    if (!isOpen) {
      setStaged(null);
      setIsParsing(false);
      setError(null);
      setLocationOverrides({});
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

  const availableLocations = useMemo(
    () =>
      Object.entries(bundle.locations)
        .filter(([id]) => id !== BUNDLE_STARTER_LOCATION_ID)
        .sort(([, a], [, b]) => (a.story_order ?? 9999) - (b.story_order ?? 9999) || a.name.localeCompare(b.name))
        .map(([id, loc]) => ({ id, name: loc.name })),
    [bundle.locations],
  );

  const handleChooseFileClick = async (): Promise<void> => {
    if (canUseNativePicker) {
      try {
        const picked = await onPickNativeCandidate();
        if (picked) await handleCandidateFile(picked.file, picked.handle);
        return;
      } catch {
        // fallback to input
      }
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

  const hasRollbackPrompt = Boolean(
    syncPlan &&
      (syncPlan.assessment.isPossibleRollback ||
        syncPlan.assessment.hasConflictingSignals ||
        syncPlan.assessment.isTrainerMismatch),
  );

  // Initialize review defaults when a new syncPlan arrives with rollback/ambiguous/missing prompts.
  useEffect(() => {
    if (!syncPlan) return;
    if (hasRollbackPrompt) {
      setRollbackAction("keep-current");
    } else {
      setRollbackAction("accept-save");
    }
    if (syncPlan.ambiguousMatches.length > 0) {
      setMatchChoices((prev) => {
        const next = { ...prev };
        for (const m of syncPlan.ambiguousMatches) {
          if (!(m.saveItemId in next)) next[m.saveItemId] = m.suggestedTarget;
        }
        return next;
      });
    }
    if (syncPlan.missingPokemon.length > 0) {
      setMissingChoices((prev) => {
        const next = { ...prev };
        for (const m of syncPlan.missingPokemon) {
          if (!(m.locationId in next)) next[m.locationId] = m.defaultResolution;
        }
        return next;
      });
    }
  }, [hasRollbackPrompt, syncPlan]);

  const hasTrackerChanges = Boolean(
    syncPlan &&
      (syncPlan.addedCount > 0 ||
        syncPlan.updatedCount > 0 ||
        syncPlan.badgesToMark.length > 0 ||
        syncPlan.storyBossesToMark.length > 0 ||
        syncPlan.ambiguousMatches.length > 0 ||
        syncPlan.missingPokemon.length > 0),
  );

  const currentKnownHash = acceptedSave?.sha256 ?? run.lastSave?.hash ?? null;
  const isChangedFile = Boolean(
    staged && (!currentKnownHash || staged.sha256 !== currentKnownHash),
  );
  const effectiveRollbackAction: SaveRollbackDecision = hasRollbackPrompt ? rollbackAction : "accept-save";
  const canConfirm = Boolean(
    staged &&
      syncPlan &&
      !hasDraft &&
      (effectiveRollbackAction === "keep-current" ||
        effectiveRollbackAction === "create-separate-run" ||
        hasTrackerChanges ||
        isChangedFile ||
        !acceptedSave ||
        syncPlan.requiresReview),
  );
  const isRevisionSuperseded = Boolean(staged && staged.baseRevision !== currentRevision);

  const handleConfirmSync = (): void => {
    const mod = saveModuleRef.current;
    if (!syncPlan || !mod || !staged || staged.runId !== run.id || !canConfirm) return;

    const fingerprint = {
      hash: staged.sha256,
      byteLength: staged.bytes.byteLength,
      fileName: staged.fileName,
    };

    const result = mod.applySaveSyncDecisions(
      run,
      syncPlan,
      {
        rollbackAction: effectiveRollbackAction,
        separateRunName: separateRunName.trim() || undefined,
        matchChoices,
        missingChoices,
        locationOverrides,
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
        <div className="flex w-full items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>Parsed 100% locally in your browser</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className={`rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Cancel
            </button>
            {syncPlan && staged && (
              <button
                type="button"
                disabled={!canConfirm}
                onClick={handleConfirmSync}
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

      {hasDraft && <div role="alert" className="mb-3 space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p>Sync paused. Your save editor has unsaved edits. Cancel to keep editing, or save a copy before discarding the draft.</p>
        <div className="flex gap-3 font-semibold">
          <button type="button" onClick={onDownloadDraft}>Download draft copy</button>
          <button type="button" onClick={onDiscardDraft}>Discard draft and review import</button>
        </div>
      </div>}
      {!parsed || !staged ? (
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
              {isParsing ? "Reading save file…" : "Drop your save file here"}
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Supports Gen 1–2 (RBY, GSC), Gen 3–5 (GBA/DS .sav/.dsv/.srm &amp; Drayano hacks), Gen 6–7 (3DS decrypted{" "}
              <code>main</code>), and Gen 8–9 (Switch SwSh, BDSP <code>SaveData.bin</code>, SV <code>main</code>).
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={isParsing}
                onClick={() => void handleChooseFileClick()}
                className={`inline-flex items-center gap-2 rounded-xl bg-[var(--ce-accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Choose Save File</span>
              </button>
              <SaveFileGuide game={bundle} />
            </div>
            {canUseNativePicker && (
              <p className="mt-2.5 text-[11px] text-slate-400">
                Your previous linked file stays untouched until you confirm. Accepting links this file for Re-sync &amp; editing.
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
                  {!staged.handle ? " · No persistent file link" : ""}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleChooseFileClick()}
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
                Another save revision was accepted while this preview was open. Review the updated diff below before confirming.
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

          {!hasTrackerChanges && !isChangedFile && (
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span>This file matches your currently accepted save byte for byte.</span>
            </div>
          )}

          <div className="grid gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3">
            {[
              { checked: syncBadges, set: setSyncBadges, label: `Sync Badges & Prior Bosses (${parsed.badgeCount})` },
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
                onChange={(e) => setGraveBoxIndex(e.target.value === "" ? null : Number(e.target.value))}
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

          {syncPlan && hasRollbackPrompt && (
            <div
              role="alert"
              className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>Possible older or different save detected</span>
              </div>
              {syncPlan.assessment.comparisons.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-amber-200 bg-white/80">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-amber-100 text-slate-500">
                        <th className="px-2.5 py-1 font-medium">Signal</th>
                        <th className="px-2.5 py-1 font-medium">Current</th>
                        <th className="px-2.5 py-1 font-medium">Incoming</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100/70">
                      {syncPlan.assessment.comparisons.map((row) => (
                        <tr key={row.signal}>
                          <td className="px-2.5 py-1 font-medium text-slate-700">{row.label}</td>
                          <td className="px-2.5 py-1 text-slate-600">{row.previous ?? "—"}</td>
                          <td className={`px-2.5 py-1 font-semibold ${row.status === "older" || row.status === "mismatch" ? "text-amber-800" : "text-slate-800"}`}>
                            {row.incoming ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "keep-current", label: "Keep current progress" },
                    { id: "accept-save", label: "Accept incoming save" },
                    ...(onCreateSeparateRun ? [{ id: "create-separate-run", label: "Create separate run" }] : []),
                  ] as Array<{ id: SaveRollbackDecision; label: string }>
                ).map((choice) => (
                  <label
                    key={choice.id}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      rollbackAction === choice.id
                        ? "border-amber-500 bg-white text-amber-950 shadow-2xs"
                        : "border-amber-200 bg-amber-100/50 text-amber-900 hover:bg-white/70"
                    }`}
                  >
                    <input
                      type="radio"
                      name="save-rollback-action"
                      checked={rollbackAction === choice.id}
                      onChange={() => setRollbackAction(choice.id)}
                      className="h-3.5 w-3.5 text-amber-600 focus:ring-amber-500"
                    />
                    <span>{choice.label}</span>
                  </label>
                ))}
              </div>
              {rollbackAction === "create-separate-run" && (
                <input
                  type="text"
                  value={separateRunName}
                  onChange={(e) => setSeparateRunName(e.target.value)}
                  placeholder={`${run.name} (${parsed.trainerName || parsed.fileName})`}
                  aria-label="New run name"
                  className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              )}
            </div>
          )}

          {syncPlan && syncPlan.ambiguousMatches.length > 0 && effectiveRollbackAction === "accept-save" && (
            <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs">
              <div className="font-semibold text-indigo-950">
                Confirm Pokémon matches ({syncPlan.ambiguousMatches.length})
              </div>
              <div className="space-y-2">
                {syncPlan.ambiguousMatches.map((m) => (
                  <div
                    key={m.saveItemId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-white px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {m.nickname || m.displayName} {m.level !== null ? `Lv. ${m.level}` : ""}
                      </div>
                      <div className="text-[11px] text-slate-500">{m.reason}</div>
                    </div>
                    <select
                      aria-label={`Match target for ${m.nickname || m.displayName}`}
                      value={matchChoices[m.saveItemId] ?? m.suggestedTarget}
                      onChange={(e) =>
                        setMatchChoices((prev) => ({ ...prev, [m.saveItemId]: e.target.value }))
                      }
                      className="max-w-[220px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
                    >
                      {m.candidates.map((cand) => (
                        <option key={cand.locationId} value={cand.locationId}>
                          Match: {cand.nickname || cand.pokemonSlug || cand.locationId} ({cand.status})
                        </option>
                      ))}
                      <option value="new">Create new encounter</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {syncPlan && syncPlan.missingPokemon.length > 0 && effectiveRollbackAction === "accept-save" && (
            <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-xs">
              <div className="font-semibold text-rose-950">
                Previously matched Pokémon missing from this save ({syncPlan.missingPokemon.length})
              </div>
              <div className="space-y-2">
                {syncPlan.missingPokemon.map((m) => (
                  <div
                    key={m.locationId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-100 bg-white px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900">
                        {m.record.nickname || m.record.pokemonSlug || m.locationId}
                      </span>
                      {m.record.level !== null && (
                        <span className="ml-1.5 text-[11px] text-slate-500">Lv. {m.record.level}</span>
                      )}
                    </div>
                    <select
                      aria-label={`Missing status for ${m.record.nickname || m.record.pokemonSlug || m.locationId}`}
                      value={missingChoices[m.locationId] ?? m.defaultResolution}
                      onChange={(e) =>
                        setMissingChoices((prev) => ({
                          ...prev,
                          [m.locationId]: e.target.value as MissingPokemonResolution,
                        }))
                      }
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="keep">Keep in tracker</option>
                      <option value="dead">Mark dead</option>
                      <option value="released">Mark released</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {syncPlan && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-800">
                  +{syncPlan.addedCount} new
                </span>
                <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-indigo-800">
                  ~{syncPlan.updatedCount} updated
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-600">
                  {syncPlan.unchangedCount} unchanged
                </span>
                {syncPlan.lockedFieldsPreservedCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    <span>{plural(syncPlan.lockedFieldsPreservedCount, "locked field")} preserved</span>
                  </span>
                )}
                {syncPlan.badgesToMark.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-900">
                    <Award className="h-3 w-3" aria-hidden="true" />
                    <span>+{plural(syncPlan.badgesToMark.length, "badge")}</span>
                  </span>
                )}
                {syncPlan.storyBossesToMark.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100/80 px-2.5 py-0.5 text-amber-900">
                    <span>
                      +{syncPlan.storyBossesToMark.length} prior{" "}
                      {syncPlan.storyBossesToMark.length === 1 ? "boss" : "bosses"}
                    </span>
                  </span>
                )}
              </div>

              {syncPlan.items.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                  No matching Pokémon found in this save file.
                </div>
              ) : (
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                  {syncPlan.items.map((item) => {
                    const pokemon = item.record.pokemonSlug ? bundle.pokemon[item.record.pokemonSlug] : null;
                    if (!pokemon) return null;
                    const currentLocId = locationOverrides[item.id] ?? item.record.locationId;
                    const locLabel =
                      currentLocId === STARTER_LOCATION_ID
                        ? "Starter"
                        : bundle.locations[currentLocId]?.name ?? item.customLocationName ?? titleCaseSlug(currentLocId);
                    return (
                      <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={36} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-slate-900">
                                {item.record.nickname || pokemon.display_name}
                              </span>
                              {item.record.nickname && (
                                <span className="text-[11px] text-slate-400">({pokemon.display_name})</span>
                              )}
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  DIFF_BADGE_CLS[item.kind] ?? DIFF_BADGE_CLS.unchanged
                                }`}
                              >
                                {item.kind}
                              </span>
                              {item.record.status === "dead" && (
                                <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 uppercase">
                                  Dead
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              Lv. {item.record.level ?? "?"}
                              {item.record.nature ? ` · ${titleCaseSlug(item.record.nature)}` : ""}
                              {item.record.ability ? ` · ${titleCaseSlug(item.record.ability)}` : ""}
                              {item.changes.length > 0 && item.kind === "updated" ? ` · ${item.changes.join(", ")}` : ""}
                            </div>
                          </div>
                        </div>
                        {item.kind === "added" ? (
                          <select
                            aria-label={`Location for ${item.record.nickname || pokemon.display_name}`}
                            value={currentLocId}
                            onChange={(e) => setLocationOverrides((p) => ({ ...p, [item.id]: e.target.value }))}
                            className="max-w-[170px] truncate rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 focus:border-indigo-500 focus:outline-none"
                          >
                            {item.needsCustomLocation && (
                              <option value={item.record.locationId}>
                                {item.customLocationName ?? "Custom location"}
                              </option>
                            )}
                            <option value={STARTER_LOCATION_ID}>Starter</option>
                            {availableLocations.map((loc) => (
                              <option key={loc.id} value={loc.id}>
                                {loc.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="shrink-0 text-[11px] text-slate-400">{locLabel}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
}
