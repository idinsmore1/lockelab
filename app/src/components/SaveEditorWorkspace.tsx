import { detectGraveBoxIndex } from "../data/save/types";
import { deepEqual } from "../sync/merge";
import { cloudSaveMessages, type CloudSaveState } from "../sync/useCloudSave";
import { SaveSyncReviewPanel, createInitialSaveSyncDecisions, validateSaveSyncDecisions } from "./SaveSyncReviewModal";
import type { SaveSyncDecisions } from "../data/save";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MutableRefObject,
  type ReactElement,
  type Ref,
} from "react";
import {
  AlertTriangle,
  Award,
  Backpack,
  Check,
  Download,
  HardDrive,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Skull,
  Sparkles,
  User,
} from "lucide-react";
import type { DerivedDexIndex } from "../data/dex";
import { getNextEvolutions, type EvolutionConditionBadge } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import {
  assessSaveIdentityMismatch,
  type BagItemSaveEdit,
  type EditableSavePokemon,
  type NonVanillaSaveSlot,
  type ParsedSaveFile,
  type PokemonSaveEdit,
  type SaveChecksumChange,
  type SaveEditorSnapshot,
  type SaveEditPatch,
  type SaveWriteResult,
  type SupportedSaveGeneration,
  type TrainerSaveEdit,
} from "../data/save";
import {
  clampEditableBagItemTotal,
  countBagItemSlots,
  countPocketSlotsUsed,
  edgeExpForLevel,
  expForLevel,
  getAbilityIdToSlugMap,
  getMaxEditableBagItemTotal,
  getMoveIdToSlugMap,
  SLUG_TO_ABILITY_ID,
} from "../data/save/editorHelpers";
import { belongsInPocket, isMail } from "../data/save/itemRules";
import { computeSha256Hex } from "../data/save/hash";
import { saveLifecycleStore, type AcceptedSaveRecord } from "../data/save/lifecycle";
import { NATURE_INDEX_TO_SLUG, savedPokemonLevel } from "../data/save/tables/text";
import { STAT_KEYS, STAT_SHORT_LABELS, type StatKey } from "../data/stats";
import {
  downloadBinarySaveFile,
  makeBackupSaveFileName,
  makeSaveCopyFileName,
  pickerFailureMessage,
  type FileSystemFileHandleLike,
  type StagedPickedSaveFile,
  type WriteLinkedSaveFileOptions,
  type WriteLinkedSaveFileResult,
} from "../hooks/useSaveFileHandle";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { useIsLab, useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry, StatSpread } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";
import { ModalShell } from "./ModalShell";
import { ItemSprite } from "./ItemSprite";
import { PokemonSprite } from "./PokemonSprite";
import { SaveFileDropzone } from "./SaveFileGuide";
import { TypeBadge } from "./TypeBadge";
import { Card, FOCUS_RING, HoverTooltip } from "./ui";

export interface EditorDraftController {
  downloadDraftCopy: () => boolean;
  discardDraftAndLoadLatest: () => void;
}

export type EditorLinkAction =
  | { kind: "keep" }
  | { kind: "clear" }
  | { kind: "set"; handle: FileSystemFileHandleLike };

export interface EditorCommitPayload {
  separateRun?: RunState;
  mode: "write-linked" | "download-active" | "open-file";
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  linkAction: EditorLinkAction;
  updatedRun: RunState | null;
  summaryLabel: string | null;
  markEditorHandled: boolean;
}

export interface SaveEditorWorkspaceProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  acceptedSave: AcceptedSaveRecord | null;
  cloudSave?: CloudSaveState;
  gameHint?: string;
  levelCap: number | null;
  levelCapTrainerName: string | null;
  canUseNativePicker: boolean;
  canWriteLinkedFile: boolean;
  linkedFileName: string | null;
  onPickNativeCandidate: () => Promise<StagedPickedSaveFile | null>;
  onDropSaveCandidate: (dataTransfer: DataTransfer | null | undefined) => Promise<StagedPickedSaveFile | null>;
  onReadLinkedFile: () => Promise<File | null>;
  onWriteLinkedFile: (
    expectedBytes: Uint8Array,
    newBytes: Uint8Array,
    options?: WriteLinkedSaveFileOptions,
  ) => Promise<WriteLinkedSaveFileResult>;
  onCommitEditorSave: (payload: EditorCommitPayload) => void;
  onDraftStateChange?: (hasDraft: boolean) => void;
  onExportDialogOpenChange?: (isOpen: boolean) => void;
  draftControllerRef?: MutableRefObject<EditorDraftController | null>;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  /** Whether the Save Editor tab is currently visible. Defaults to `true`. */
  isActive?: boolean;
}

type EditorSubTab = "pokemon" | "bag" | "trainer";
type RosterFilter = "party" | "boxes" | "grave";

const GEN7_COPY_WARNING =
  "Gen 7 edits are copy-only. LockeLab updates checksums but does not re-sign the save. " +
  "Keep your original. Before playing, open the copy in PKHeX and export it again under the save's original file name to re-sign it.";

const NATURE_MOD_STATS: ReadonlyArray<StatKey> = [
  "attack",
  "defense",
  "speed",
  "sp_atk",
  "sp_def",
];

const EV_BERRIES = [
  "pomeg-berry",
  "kelpsy-berry",
  "qualot-berry",
  "hondew-berry",
  "grepa-berry",
  "tamato-berry",
] as const;

interface PendingIncomingSaveBannerProps {
  fileName: string;
  disabled?: boolean;
  onDownloadDraft: () => void;
  onDiscardAndLoad: () => void;
  onDismiss: () => void;
}

function PendingIncomingSaveBanner({
  fileName,
  disabled = false,
  onDownloadDraft,
  onDiscardAndLoad,
  onDismiss,
}: PendingIncomingSaveBannerProps): ReactElement {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 lab:rounded-[14px] lab:border-amber-300 lab:bg-amber-50 lab:text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100"
    >
      <div className="flex items-start gap-2 min-w-0">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 lab:dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0">
          <div className="font-semibold">
            Newer active save accepted ({fileName}) while you have unsaved edits
          </div>
          <p className="mt-0.5 text-[11px] text-amber-900 lab:dark:text-amber-200">
            Your draft is preserved and direct linked writes are blocked until you load the incoming save.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={onDownloadDraft}
          className={`ce-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
        >
          <Download className="h-3 w-3" aria-hidden="true" />
          <span>Download draft copy</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onDiscardAndLoad}
          className={`ce-btn-primary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
        >
          <span>Discard edits &amp; load incoming</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onDismiss}
          className={`ce-btn-secondary cursor-pointer px-2.5 py-1 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
        >
          Keep editing draft
        </button>
      </div>
    </div>
  );
}

interface BufferedRangeSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  onCommit: (next: number) => void;
  onPreview?: (next: number | null) => void;
}

function BufferedRangeSlider({
  value,
  min,
  max,
  step,
  disabled,
  className,
  onCommit,
  onPreview,
}: BufferedRangeSliderProps): ReactElement {
  const [draft, setDraft] = useState<number | null>(null);
  const draftRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const commitDraft = (): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const pending = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    onPreview?.(null);
    if (pending !== null && pending !== value) {
      onCommit(pending);
    }
  };

  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft ?? value}
      onPointerDown={() => {
        draggingRef.current = true;
      }}
      onChange={(e) => {
        const next = Number(e.target.value);
        if (draggingRef.current) {
          draftRef.current = next;
          setDraft(next);
          onPreview?.(next);
        } else {
          onCommit(next);
        }
      }}
      onPointerUp={commitDraft}
      onPointerCancel={commitDraft}
      onBlur={commitDraft}
      className={className}
    />
  );
}

function formatEvolutionConditions(conditions: readonly EvolutionConditionBadge[]): string {
  return conditions
    .map((c) => (c.sublabel ? `${c.label} · ${c.sublabel}` : c.label))
    .join(" / ");
}

function getNatureStatSummary(natureIdx: number): {
  label: string;
  up: StatKey | null;
  down: StatKey | null;
} {
  const slug = NATURE_INDEX_TO_SLUG[natureIdx] ?? "hardy";
  const name = titleCaseSlug(slug);
  const inc = Math.floor(natureIdx / 5);
  const dec = natureIdx % 5;
  if (inc === dec) return { label: `${name} (Neutral)`, up: null, down: null };
  const up = NATURE_MOD_STATS[inc] ?? null;
  const down = NATURE_MOD_STATS[dec] ?? null;
  return {
    label: `${name} (+${up ? STAT_SHORT_LABELS[up] : ""}/-${down ? STAT_SHORT_LABELS[down] : ""})`,
    up,
    down,
  };
}

function sumEvs(evs: StatSpread): number {
  return evs.hp + evs.attack + evs.defense + evs.sp_atk + evs.sp_def + evs.speed;
}

function computeDisplayStat(
  gen: SupportedSaveGeneration,
  base: PokemonEntry["base_stats"] | undefined,
  ivs: StatSpread,
  evs: StatSpread,
  level: number,
  natureIdx: number | null,
  stat: StatKey,
  speciesNationalId: number,
): number | null {
  if (!base) return null;
  const lv = Math.max(1, Math.min(100, Math.round(level)));
  if (gen <= 2) {
    const dv = Math.max(0, Math.min(15, Math.floor(ivs[stat] / 2)));
    const evBonus = Math.min(63, Math.floor(evs[stat] / 4));
    if (stat === "hp") {
      return Math.floor((((base.hp + dv) * 2 + evBonus) * lv) / 100) + lv + 10;
    }
    return Math.floor((((base[stat] + dv) * 2 + evBonus) * lv) / 100) + 5;
  }
  if (stat === "hp") {
    if (speciesNationalId === 292) return 1;
    return Math.floor(((2 * base.hp + ivs.hp + Math.floor(evs.hp / 4)) * lv) / 100) + lv + 10;
  }
  const raw =
    Math.floor(((2 * base[stat] + ivs[stat] + Math.floor(evs[stat] / 4)) * lv) / 100) + 5;
  if (natureIdx === null || natureIdx < 0 || natureIdx >= 25) return raw;
  const { up, down } = getNatureStatSummary(natureIdx);
  if (up === stat) return Math.floor(raw * 1.1);
  if (down === stat) return Math.floor(raw * 0.9);
  return raw;
}

function isSameAcceptedSaveIdentity(
  a: AcceptedSaveRecord | null,
  b: AcceptedSaveRecord | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.runId === b.runId &&
    a.revision === b.revision &&
    a.sha256 === b.sha256 &&
    a.fileName === b.fileName
  );
}

export interface EditorExportGuards {
  /** Whether picking/opening this save may commit or replace the run's active file link. */
  canCommitAsLinkedSave: boolean;
  /** Whether "Also sync edits to LockeLab run" is allowed in the Export Preview modal. */
  canSyncToRun: boolean;
  /** Whether "Write to Linked File" is allowed for the currently loaded save. */
  canWriteLinked: boolean;
  /** Whether "Download & use as active save" is allowed in the Export Preview modal. */
  canDownloadAsActive: boolean;
  /** Whether "Download a copy" is allowed (remains available on mismatch with warning shown). */
  canDownloadCopy: boolean;
}

export function computeEditorExportGuards(params: {
  copyOnly: boolean;
  canWriteLinkedFile: boolean;
  isDraftStaleAgainstActive: boolean;
  hasIdentityMismatch: boolean;
  isUnlinkedLoad: boolean;
  syncToRunOnSave: boolean;
  reviewBlocked: boolean;
  createSeparateRunSelected: boolean;
}): EditorExportGuards {
  const mismatchCopyOnly = params.hasIdentityMismatch || params.isUnlinkedLoad;
  return {
    canCommitAsLinkedSave: !params.hasIdentityMismatch,
    canSyncToRun: !params.copyOnly && !mismatchCopyOnly,
    canWriteLinked:
      !params.copyOnly &&
      !mismatchCopyOnly &&
      params.canWriteLinkedFile &&
      !params.isDraftStaleAgainstActive &&
      !params.reviewBlocked &&
      !params.createSeparateRunSelected,
    canDownloadAsActive:
      !params.copyOnly &&
      !mismatchCopyOnly &&
      !params.isDraftStaleAgainstActive &&
      !params.reviewBlocked,
    canDownloadCopy: true,
  };
}

export function SaveEditorMismatchBanner({
  mismatch,
  detailNote,
  className = "",
}: {
  mismatch: {
    isGameMismatch: boolean;
    isTrainerMismatch: boolean;
    reasons: string[];
  } | null;
  detailNote?: string | null;
  className?: string;
}): ReactElement {
  return (
    <div
      role="alert"
      className={`flex items-start gap-2.5 bg-amber-50 text-xs text-amber-950 lab:border-amber-300 lab:bg-amber-50 lab:text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100 ${className}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 lab:dark:text-amber-300" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <div className="font-semibold">
          {!mismatch
            ? "Opened unlinked"
            : mismatch.isGameMismatch && mismatch.isTrainerMismatch
              ? "Game and trainer mismatch"
              : mismatch.isTrainerMismatch
                ? "Different trainer than this run"
                : "Save does not match this run's game"}
        </div>
        {mismatch?.reasons.map((reason) => (
          <p key={reason} className="wrap-anywhere text-amber-900 lab:dark:text-amber-200">
            {reason}
          </p>
        ))}
        {detailNote && <p className="font-medium text-amber-900 lab:dark:text-amber-200">{detailNote}</p>}
      </div>
    </div>
  );
}

export interface SaveEditorExportFooterProps {
  copyOnly: boolean;
  mismatchCopyOnly: boolean;
  canWriteLinkedFile: boolean;
  isDraftStaleAgainstActive: boolean;
  isWritingDisk: boolean;
  emulatorClosedAck?: boolean;
  cancelButtonRef?: Ref<HTMLButtonElement>;
  syncToRunOnSave: boolean;
  exportGuards: EditorExportGuards;
  onToggleSyncToRun: (checked: boolean) => void;
  onCancel: () => void;
  onWriteLinked: () => void;
  onDownloadCopy: () => void;
  onDownloadActive: () => void;
}

export function SaveEditorExportFooter({
  copyOnly,
  mismatchCopyOnly,
  canWriteLinkedFile,
  isDraftStaleAgainstActive,
  isWritingDisk,
  emulatorClosedAck = false,
  cancelButtonRef,
  syncToRunOnSave,
  exportGuards,
  onToggleSyncToRun,
  onCancel,
  onWriteLinked,
  onDownloadCopy,
  onDownloadActive,
}: SaveEditorExportFooterProps): ReactElement {
  const plainCopyOnly = copyOnly || mismatchCopyOnly;
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      {exportGuards.canSyncToRun && (
        <label
          className={`inline-flex items-center gap-1.5 text-xs text-slate-700 select-none lab:text-[var(--ce-text)] ${
            isWritingDisk ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          }`}
        >
          <input
            type="checkbox"
            checked={syncToRunOnSave}
            disabled={isWritingDisk}
            onChange={(e) => onToggleSyncToRun(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 accent-[var(--ce-accent)] focus:ring-indigo-500 disabled:cursor-not-allowed"
          />
          <span>Also sync edits to LockeLab run</span>
        </label>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          ref={cancelButtonRef}
          type="button"
          disabled={isWritingDisk}
          onClick={() => {
            if (!isWritingDisk) onCancel();
          }}
          className={`ce-btn-secondary cursor-pointer px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
        >
          Cancel
        </button>
        {!plainCopyOnly && canWriteLinkedFile && !isDraftStaleAgainstActive && (
          <button
            type="button"
            disabled={isWritingDisk || !exportGuards.canWriteLinked || !emulatorClosedAck}
            title={
              !emulatorClosedAck
                ? "Confirm that the game is closed in your emulator before writing to the linked file"
                : undefined
            }
            onClick={() => {
              if (!isWritingDisk && exportGuards.canWriteLinked && emulatorClosedAck) onWriteLinked();
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)] lab:hover:opacity-90 ${FOCUS_RING}`}
          >
            {isWritingDisk ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isWritingDisk ? "Writing…" : "Write to Linked File"}</span>
          </button>
        )}
        <button
          type="button"
          disabled={isWritingDisk}
          onClick={onDownloadCopy}
          title="Download a separate patched file without changing your active run, linked file, or monitoring"
          className={
            plainCopyOnly
              ? `ce-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`
              : `ce-btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`
          }
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Download a copy</span>
        </button>
        {!plainCopyOnly && (
          <button
            type="button"
            disabled={isWritingDisk || !exportGuards.canDownloadAsActive}
            onClick={() => {
              if (!isWritingDisk && exportGuards.canDownloadAsActive) onDownloadActive();
            }}
            title="Download the patched save, update your active save/run, and pause watching the old linked file"
            className={`ce-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download &amp; use as active save</span>
          </button>
        )}
      </div>
    </div>
  );
}

function formatUnrepresentedSlotSummary(slot: NonVanillaSaveSlot): string {
  const loc = slot.isParty
    ? `Party slot ${(slot.partySlot ?? 0) + 1}`
    : `Box ${(slot.boxIndex ?? 0) + 1}, slot ${(slot.boxSlot ?? 0) + 1}`;
  if (slot.reason === "unsupported-species") {
    const idHex = slot.rawId !== undefined ? `0x${slot.rawId.toString(16).toUpperCase().padStart(4, "0")}` : "?";
    const nickPart = slot.nickname ? `${slot.nickname} · ` : "";
    return `${loc}: ${nickPart}species ID ${slot.rawId ?? "?"} (${idHex})`;
  }
  return `${loc}: failed Pokémon checksum`;
}

function formatBytesSize(len: number): string {
  if (len >= 1024 * 1024) return `${(len / (1024 * 1024)).toFixed(2)} MB`;
  return `${(len / 1024).toFixed(len % 1024 === 0 ? 0 : 1)} KB`;
}

export function formatLinkedWriteFailureMessage(
  result: Extract<WriteLinkedSaveFileResult, { ok: false }>,
  options: { fallbackFileName?: string | null; backupFileName?: string | null } = {},
): string {
  const name = result.fileName || options.fallbackFileName || "save file";
  const detail = result.message ? ` (${result.message})` : "";
  const backupGuidance = options.backupFileName
    ? `A backup download ("${options.backupFileName}") was requested — check your downloads folder to make sure your browser saved it, keep it safe, close your emulator, and verify the file before playing.`
    : 'Keep a backup of your original save (you can still download one with "Backup .bak"), close your emulator, and verify the file before playing.';

  switch (result.reason) {
    case "no-handle":
      return 'No linked save file is connected for this run. Nothing was written — re-link the file or use "Download a copy" instead.';
    case "unsupported":
      return `This browser cannot write directly to "${name}". Nothing was written — use "Download a copy" instead.`;
    case "permission-denied":
      return `Write permission for "${name}" was not granted. Nothing was written — try again and allow editing, or use "Download a copy" instead.`;
    case "file-locked":
      return `"${name}" is currently open for writing in another tab or app${detail}. Nothing was written — close other editors or your emulator, or use "Download a copy" instead.`;
    case "stale-save":
      return `The tracker changed or a newer save was accepted while preparing to write "${name}". Nothing was written — download a draft copy or reload the incoming save first.`;
    case "read-failed":
      return `Could not read "${name}" to verify it before writing${detail}. Nothing was written — check that the file is accessible, or use "Download a copy" instead.`;
    case "changed-before-write":
      return `"${name}" changed on disk before writing (for example, an in-game save, another tab, or a different linked file). Nothing was written — close your emulator, reload the linked file, or use "Download a copy" instead.`;
    case "changed-during-write":
      return `"${name}" changed on disk while preparing the write, so the write was aborted and nothing was written to protect your newer save. Close your emulator, reload the linked file, or use "Download a copy" instead.`;
    case "write-failed":
      return `Could not finish writing to "${name}"${detail}. LockeLab's write did not go through and it did not change the file — check that the file is not locked by your emulator, or use "Download a copy" instead.`;
    case "write-uncertain":
      return `Closing "${name}" failed${detail}, and LockeLab could not confirm the file is intact. The file may have been changed or damaged. ${backupGuidance}`;
    case "verification-unreadable":
      return `Finished writing to "${name}", but LockeLab could not re-read the file to confirm the write took${detail}. The file may have been changed or damaged. ${backupGuidance}`;
    case "verification-mismatch":
      return `After writing to "${name}", the file on disk does not match the edited save${detail}. The file may have been changed or damaged. ${backupGuidance}`;
    default: {
      const _exhaustive: never = result.reason;
      return `Could not write directly to "${name}" (${String(_exhaustive)}) — use "Download a copy" instead.`;
    }
  }
}

export function formatLinkedWriteUnpublishedMessage(
  fileName: string,
  options: { backupFileName?: string | null } = {},
): string {
  const name = fileName || "save file";
  const diskFact = options.backupFileName
    ? `Wrote and verified your edited save on disk ("${name}"), and a backup download ("${options.backupFileName}") was requested — check your downloads folder to make sure your browser saved it.`
    : `Wrote and verified your edited save on disk ("${name}").`;
  const trackerFact =
    `However, LockeLab did not update your tracker because the tracker changed or a newer save was accepted while the write was finishing. Reload or sync "${name}" to bring your tracker in line with the file on disk.`;
  return `${diskFact} ${trackerFact}`;
}

export function EmulatorCloseConfirmation({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}): ReactElement {
  const warningId = "linked-write-emulator-warning";
  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 lab:rounded-[14px] lab:border-amber-300 lab:bg-amber-50 lab:text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 lab:dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <div className="font-semibold">Close the game in your emulator first</div>
          <p id={warningId} className="leading-relaxed text-amber-900 lab:dark:text-amber-200">
            Overwriting a linked save while the game is open can cause later in-game saves to be
            lost or revert these edits. Close the game first, or use &ldquo;Download a copy&rdquo;
            instead.
          </p>
        </div>
      </div>
      <label
        className={`ce-sheet flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-900 select-none lab:text-[var(--ce-text)] ${
          disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer"
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={warningId}
          onChange={(e) => onChange(e.target.checked)}
          className={`mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-[var(--ce-accent)] cursor-pointer disabled:cursor-not-allowed ${FOCUS_RING}`}
        />
        <span className="min-w-0 leading-snug">I have closed the game in my emulator</span>
      </label>
    </div>
  );
}

export const SaveEditorWorkspace = memo(function SaveEditorWorkspace({
  bundle,
  dexIndex,
  run,
  acceptedSave,
  cloudSave,
  levelCap,
  levelCapTrainerName,
  canUseNativePicker,
  canWriteLinkedFile,
  linkedFileName,
  onPickNativeCandidate,
  onDropSaveCandidate,
  onReadLinkedFile,
  onWriteLinkedFile,
  onCommitEditorSave,
  onDraftStateChange,
  onExportDialogOpenChange,
  draftControllerRef,
  onOpenTab,
  isActive = true,
}: SaveEditorWorkspaceProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const isLab = useIsLab();
  const saveModRef = useRef<typeof import("../data/save") | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadRequestIdRef = useRef(0);
  const runIdRef = useRef(run.id);
  runIdRef.current = run.id;
  const latestRunRef = useRef(run);
  latestRunRef.current = run;
  const bundleRef = useRef(bundle);
  bundleRef.current = bundle;
  const acceptedSaveRef = useRef(acceptedSave);
  acceptedSaveRef.current = acceptedSave;
  const onCommitEditorSaveRef = useRef(onCommitEditorSave);
  onCommitEditorSaveRef.current = onCommitEditorSave;

  const [snapshot, setSnapshot] = useState<SaveEditorSnapshot | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{
    runId: string;
    revision: number;
    sha256: string;
    unlinked?: boolean;
  } | null>(null);
  const loadedMetaRef = useRef(loadedMeta);
  loadedMetaRef.current = loadedMeta;
  const [pendingIncomingSave, setPendingIncomingSave] = useState<AcceptedSaveRecord | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const [subTab, setSubTab] = useState<EditorSubTab>("pokemon");
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>("party");
  const [selectedBoxIndex, setSelectedBoxIndex] = useState<number | "all">("all");
  const [graveBoxIndex, setGraveBoxIndex] = useState<number>(0);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [activePocketId, setActivePocketId] = useState<string>("");
  const [addItemId, setAddItemId] = useState(0);

  // Pending surgical edits
  const [pokemonEdits, setPokemonEdits] = useState<Record<string, PokemonSaveEdit>>({});
  const [bagCounts, setBagCounts] = useState<Record<string, Record<number, number>>>({});
  const [trainerEdit, setTrainerEdit] = useState<TrainerSaveEdit>({});

  // Export & Safety Modal state
  const [autoBackup, setAutoBackup] = useState(true);
  const [syncToRunOnSave, setSyncToRunOnSave] = useState(true);
  const [exportPreview, setExportPreview] = useState<{
    result: SaveWriteResult;
    diffs: string[];
    baseRevision: number;
    baseSha256: string;
  } | null>(null);
  const [emulatorClosedAck, setEmulatorClosedAck] = useState(false);
  const [isWritingDisk, setIsWritingDisk] = useState(false);
  const isWritingDiskRef = useRef(false);
  isWritingDiskRef.current = isWritingDisk;
  const mountedRef = useRef(true);
  const writingStatusRef = useRef<HTMLDivElement | null>(null);
  const exportErrorRef = useRef<HTMLDivElement | null>(null);
  const exportCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasWritingDiskRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const ensureSaveMod = useCallback(
    async () => (saveModRef.current ??= await import("../data/save")),
    [],
  );

  // Map National Dex ID -> Bundle PokemonEntry (default form)
  const speciesMap = useMemo(() => {
    const byId = new Map<number, { slug: string; entry: PokemonEntry }>();
    for (const [slug, entry] of Object.entries(bundle.pokemon)) {
      if (entry.is_default_form || !byId.has(entry.species_id)) {
        byId.set(entry.species_id, { slug, entry });
      }
    }
    return byId;
  }, [bundle.pokemon]);

  const resetDraftEdits = useCallback(
    (snap: SaveEditorSnapshot, options: { preserveSelection?: boolean } = {}) => {
      setPokemonEdits({});
      const initialBag: Record<string, Record<number, number>> = {};
      for (const p of snap.bag.pockets) {
        initialBag[p.id] = {};
        for (const it of p.items) initialBag[p.id][it.itemId] = it.count;
      }
      setBagCounts(initialBag);
      setTrainerEdit({});
      setActivePocketId((prev) =>
        options.preserveSelection && snap.bag.pockets.some((p) => p.id === prev)
          ? prev
          : (snap.bag.pockets[0]?.id ?? ""),
      );
      setGraveBoxIndex(detectGraveBoxIndex(snap.parsed) ?? -1);
      setSelectedSlotKey((prev) =>
        options.preserveSelection && prev && snap.pokemon.some((m) => m.slotKey === prev)
          ? prev
          : (snap.pokemon[0]?.slotKey ?? null),
      );
      setRosterFilter((prev) => {
        if (options.preserveSelection) {
          if (prev === "party" && snap.parsed.party.length > 0) return prev;
          if (prev === "boxes" && snap.parsed.boxes.length > 0) return prev;
          if (prev === "grave") return prev;
        }
        return snap.parsed.party.length > 0 ? "party" : "boxes";
      });
    },
    [],
  );

  const loadAcceptedSaveRecord = useCallback(
    async (
      record: AcceptedSaveRecord,
      notice?: string,
      options: { preserveError?: boolean } = {},
    ) => {
      const reqId = (loadRequestIdRef.current += 1);
      const targetRunId = record.runId;
      const isStale = (): boolean =>
        !mountedRef.current ||
        reqId !== loadRequestIdRef.current ||
        runIdRef.current !== targetRunId ||
        !isSameAcceptedSaveIdentity(acceptedSaveRef.current, record);

      setIsLoading(true);
      if (!options.preserveError) {
        setError(null);
      }
      try {
        const mod = await ensureSaveMod();
        if (isStale()) return;
        const ctx = mod.buildSaveWriteContext(bundleRef.current);
        const snap = mod.inspectSaveBufferForEditor(record.bytes, record.fileName, ctx);
        if (isStale()) return;
        const nextLoadedMeta = {
          runId: record.runId,
          revision: record.revision,
          sha256: record.sha256,
        };
        const sameRunRefresh = loadedMetaRef.current?.runId === targetRunId;
        loadedMetaRef.current = nextLoadedMeta;
        setSnapshot(snap);
        setLoadedMeta(nextLoadedMeta);
        setPendingIncomingSave(null);
        setExportPreview(null);
        resetDraftEdits(snap, { preserveSelection: sameRunRefresh });
        if (notice) setStatusNotice(notice);
      } catch (err: unknown) {
        if (isStale()) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not inspect accepted save file for editing.",
        );
      } finally {
        if (reqId === loadRequestIdRef.current && mountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [ensureSaveMod, resetDraftEdits],
  );

  const loadPickedSaveFile = useCallback(
    async (
      file: File,
      linkAction: EditorLinkAction,
      restore?: {
        getExpectedHash?: () => string | undefined;
        cancelled: () => boolean;
      },
    ) => {
      if (isWritingDiskRef.current) return;
      const reqId = (loadRequestIdRef.current += 1);
      const targetRunId = runIdRef.current;
      // A linked write in flight owns the snapshot and the export dialog; a file picked before it
      // started must not replace either when its read finishes late.
      const isStale = (): boolean =>
        !mountedRef.current ||
        isWritingDiskRef.current ||
        reqId !== loadRequestIdRef.current ||
        runIdRef.current !== targetRunId ||
        Boolean(restore?.cancelled());

      setIsLoading(true);
      setError(null);
      setStatusNotice(null);
      try {
        const mod = await ensureSaveMod();
        if (isStale()) return;
        const sizeError = mod.getSaveFileSizeError(file.size, file.name);
        if (sizeError) throw new Error(sizeError);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isStale()) return;
        const ctx = mod.buildSaveWriteContext(bundleRef.current);
        const snap = mod.inspectSaveBufferForEditor(bytes, file.name, ctx);
        const sha256 = await computeSha256Hex(bytes);
        if (isStale()) return;

        // Re-read current run/accepted-save refs after all async boundaries before validating or committing.
        const latestBundle = bundleRef.current;
        const latestLastSave = latestRunRef.current.lastSave;
        const latestAccepted =
          acceptedSaveRef.current?.runId === targetRunId ? acceptedSaveRef.current : null;
        const expectedHash = restore?.getExpectedHash?.();
        if (expectedHash && expectedHash !== sha256) {
          setError("Your linked file has changed. Review it in Link Save before editing.");
          return;
        }
        const mismatch = assessSaveIdentityMismatch(snap.parsed, latestBundle, latestLastSave, {
          checkLastSaveGenerationMismatch: true,
        });
        if (mismatch.hasMismatch) {
          // Open locally so the player can inspect or download a separate copy with warnings shown,
          // without replacing the run's linked file handle or accepted save.
          const nextLoadedMeta = {
            runId: targetRunId,
            revision: latestAccepted?.revision ?? 0,
            sha256,
            unlinked: true,
          };
          loadedMetaRef.current = nextLoadedMeta;
          setSnapshot(snap);
          setLoadedMeta(nextLoadedMeta);
          setPendingIncomingSave(null);
          setExportPreview(null);
          resetDraftEdits(snap);
          return;
        }
        const finishLoad = () => {
          if (isStale()) return;
          const finalBundle = bundleRef.current;
          const finalLastSave = latestRunRef.current.lastSave;
          const finalAccepted =
            acceptedSaveRef.current?.runId === targetRunId ? acceptedSaveRef.current : null;
          if (
            assessSaveIdentityMismatch(snap.parsed, finalBundle, finalLastSave, {
              checkLastSaveGenerationMismatch: true,
            }).hasMismatch
          ) {
            const nextLoadedMeta = {
              runId: targetRunId,
              revision: finalAccepted?.revision ?? 0,
              sha256,
              unlinked: true,
            };
            loadedMetaRef.current = nextLoadedMeta;
            setSnapshot(snap);
            setLoadedMeta(nextLoadedMeta);
            setPendingIncomingSave(null);
            setExportPreview(null);
            resetDraftEdits(snap);
            return;
          }
          const nextLoadedMeta = {
            runId: targetRunId,
            revision: (finalAccepted?.revision ?? 0) + 1,
            sha256,
          };
          const sameRunRefresh = loadedMetaRef.current?.runId === targetRunId;
          loadedMetaRef.current = nextLoadedMeta;
          setSnapshot(snap);
          setLoadedMeta(nextLoadedMeta);
          setPendingIncomingSave(null);
          setExportPreview(null);
          resetDraftEdits(snap, { preserveSelection: sameRunRefresh });
          onCommitEditorSaveRef.current({
            mode: "open-file",
            fileName: file.name,
            bytes,
            sha256,
            parsed: snap.parsed,
            linkAction,
            updatedRun: null,
            summaryLabel: null,
            markEditorHandled: false,
          });
        };
        if (latestAccepted && latestAccepted.sha256 !== sha256) {
          setConfirmDialog({
            title: "Replace Active Save Link?",
            message:
              "Use this save in the editor? This replaces the active file link. Unsaved editor changes will be discarded.",
            confirmLabel: "Use This Save",
            onConfirm: finishLoad,
          });
          return;
        }
        finishLoad();
      } catch (err: unknown) {
        if (isStale()) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not parse save file. Make sure this is an in-game battery or decrypted save file.",
        );
      } finally {
        if (reqId === loadRequestIdRef.current && mountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [ensureSaveMod, resetDraftEdits],
  );

  const hasPendingEditsRef = useRef(false);
  const lastHandledAcceptedRef = useRef<{
    runId: string;
    acceptedSave: AcceptedSaveRecord | null;
  } | null>(null);
  const deferredAcceptedUpdateRef = useRef(false);
  const preserveErrorOnNextAcceptedRefreshRef = useRef(false);

  // Subscribe to accepted-save revision changes for the active run.
  useEffect(() => {
    const prevHandled = lastHandledAcceptedRef.current;
    const acceptedChanged =
      prevHandled === null ||
      prevHandled.runId !== run.id ||
      !isSameAcceptedSaveIdentity(prevHandled.acceptedSave, acceptedSave);

    // Do not dismiss the export dialog or clobber the snapshot while a linked write is in flight;
    // remember that an update arrived so this effect applies it once the write settles.
    if (isWritingDisk || isWritingDiskRef.current) {
      if (acceptedChanged) {
        deferredAcceptedUpdateRef.current = true;
        const loaded = loadedMetaRef.current;
        if (
          acceptedSave &&
          acceptedSave.runId === run.id &&
          loaded &&
          loaded.runId === acceptedSave.runId &&
          (loaded.revision !== acceptedSave.revision || loaded.sha256 !== acceptedSave.sha256)
        ) {
          setPendingIncomingSave(acceptedSave);
        }
      }
      return;
    }

    const wasDeferred = deferredAcceptedUpdateRef.current;
    if (!acceptedChanged && !wasDeferred) {
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      return;
    }
    deferredAcceptedUpdateRef.current = false;
    lastHandledAcceptedRef.current = { runId: run.id, acceptedSave };

    if (!acceptedSave && loadedMetaRef.current) {
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      if (loadedMetaRef.current.unlinked && loadedMetaRef.current.runId === run.id) {
        return;
      }
      setExportPreview(null);
      if (!hasPendingEditsRef.current) {
        setSnapshot(null);
        setLoadedMeta(null);
      }
      return;
    }
    if (!acceptedSave || acceptedSave.runId !== run.id) return;
    const loaded = loadedMetaRef.current;
    const alreadyMatches =
      loaded !== null &&
      loaded.runId === acceptedSave.runId &&
      loaded.revision === acceptedSave.revision &&
      loaded.sha256 === acceptedSave.sha256;
    if (alreadyMatches) {
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      setPendingIncomingSave(null);
      return;
    }
    if (loaded?.unlinked && loaded.runId === acceptedSave.runId && loaded.revision === acceptedSave.revision) {
      return;
    }

    // Invalidate any export preview built from an older revision immediately.
    setExportPreview((prev) =>
      prev && (prev.baseRevision !== acceptedSave.revision || prev.baseSha256 !== acceptedSave.sha256)
        ? null
        : prev,
    );

    // Preserve unsaved drafts instead of silently clobbering user edits.
    if (hasPendingEditsRef.current && loaded && loaded.runId === acceptedSave.runId) {
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      setPendingIncomingSave(acceptedSave);
      return;
    }

    // Refresh clean editor to the exact accepted save bytes.
    const sameBytesAsLoaded = Boolean(loaded && loaded.runId === acceptedSave.runId && loaded.sha256 === acceptedSave.sha256);
    if (sameBytesAsLoaded) {
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      setLoadedMeta({
        runId: acceptedSave.runId,
        revision: acceptedSave.revision,
        sha256: acceptedSave.sha256,
      });
      setPendingIncomingSave(null);
      return;
    }

    const preserveError = preserveErrorOnNextAcceptedRefreshRef.current;
    preserveErrorOnNextAcceptedRefreshRef.current = false;
    void loadAcceptedSaveRecord(
      acceptedSave,
      loaded && !preserveError
        ? `Refreshed Save Editor to "${acceptedSave.fileName}" (rev ${acceptedSave.revision}).`
        : undefined,
      { preserveError },
    );
  }, [acceptedSave, isWritingDisk, loadAcceptedSaveRecord, run.id]);

  // If no accepted save exists in memory yet, fall back to reading the linked file once on mount.
  useEffect(() => {
    if (acceptedSave || !linkedFileName || snapshot) return;
    let cancelled = false;
    const targetRunId = run.id;
    const initialAccepted = acceptedSaveRef.current;
    const isReadCancelled = (): boolean =>
      cancelled ||
      !mountedRef.current ||
      runIdRef.current !== targetRunId ||
      !isSameAcceptedSaveIdentity(acceptedSaveRef.current, initialAccepted);

    void onReadLinkedFile().then(
      (file) => {
        if (!isReadCancelled() && file) {
          void loadPickedSaveFile(file, { kind: "keep" }, {
            getExpectedHash: () =>
              saveLifecycleStore.getAcceptedSummary(targetRunId)?.sha256 ??
              latestRunRef.current.lastSave?.hash,
            cancelled: isReadCancelled,
          });
        }
      },
      (err: unknown) => {
        if (!isReadCancelled()) {
          setError(`Could not read the linked save file${err instanceof Error ? `: ${err.message}` : "."}`);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [acceptedSave, linkedFileName, loadPickedSaveFile, onReadLinkedFile, run.id, run.lastSave?.hash, snapshot]);

  useEffect(() => {
    if (!statusNotice) return;
    const t = window.setTimeout(() => setStatusNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [statusNotice]);

  const handleLoadLinkedFile = (): void => {
    const targetRunId = runIdRef.current;
    const initialAccepted = acceptedSaveRef.current;
    const isReadStale = (): boolean =>
      !mountedRef.current ||
      runIdRef.current !== targetRunId ||
      !isSameAcceptedSaveIdentity(acceptedSaveRef.current, initialAccepted);

    void onReadLinkedFile().then(
      (file) => {
        if (!isReadStale() && file) {
          void loadPickedSaveFile(file, { kind: "keep" }, {
            getExpectedHash: () => latestRunRef.current.lastSave?.hash,
            cancelled: isReadStale,
          });
        }
      },
      (err: unknown) => {
        if (!isReadStale()) {
          setError(`Could not read the linked save file${err instanceof Error ? `: ${err.message}` : "."}`);
        }
      },
    );
  };

  const proceedChooseFile = async (manual = false): Promise<void> => {
    setPickerError(null);
    if (canUseNativePicker && !manual) {
      const targetRunId = runIdRef.current;
      try {
        const picked = await onPickNativeCandidate();
        if (!mountedRef.current || runIdRef.current !== targetRunId) return;
        if (picked) {
          await loadPickedSaveFile(
            picked.file,
            picked.handle ? { kind: "set", handle: picked.handle } : { kind: "clear" },
          );
        }
        // null = user cancelled the native picker; don't pop a second file dialog.
        return;
      } catch (err) {
        if (mountedRef.current && runIdRef.current === targetRunId) {
          setPickerError(pickerFailureMessage(err));
        }
        return;
      }
    }
    fileInputRef.current?.click();
  };

  const handleChooseFile = (manual = false): void => {
    if (diffLines.length > 0) {
      setConfirmDialog({
        title: "Discard Pending Edits?",
        message: "Discard your pending save edits and open a different file?",
        confirmLabel: "Discard & Open",
        onConfirm: () => {
          void proceedChooseFile(manual);
        },
      });
      return;
    }
    void proceedChooseFile(manual);
  };

  const handleDropDataTransfer = (dataTransfer: DataTransfer): void => {
    const targetRunId = runIdRef.current;
    const hasPending = diffLines.length > 0;
    void onDropSaveCandidate(dataTransfer).then((picked) => {
      if (!picked || !mountedRef.current || runIdRef.current !== targetRunId) return;
      const openDropped = () => {
        if (mountedRef.current && runIdRef.current === targetRunId) {
          void loadPickedSaveFile(
            picked.file,
            picked.handle ? { kind: "set", handle: picked.handle } : { kind: "clear" },
          );
        }
      };
      if (hasPending) {
        setConfirmDialog({
          title: "Discard Pending Edits?",
          message: "Discard your pending save edits and open the dropped file?",
          confirmLabel: "Discard & Open",
          onConfirm: openDropped,
        });
        return;
      }
      openDropped();
    });
  };

  // Resolve effective state of a Pokemon combining base snapshot + pending edit
  const getEffectiveMon = useCallback(
    (mon: EditableSavePokemon) => {
      const edit = pokemonEdits[mon.slotKey];
      const effectiveSpeciesId = edit?.speciesId ?? mon.speciesNationalId;
      const formEntry =
        edit?.speciesId === undefined && mon.speciesSlug
          ? bundle.pokemon[mon.speciesSlug]
          : undefined;
      const sp = formEntry
        ? { slug: mon.speciesSlug!, entry: formEntry }
        : speciesMap.get(effectiveSpeciesId);
      const baseLevel = savedPokemonLevel(mon, sp?.entry);
      const targetContainer = edit?.moveTo
        ? edit.moveTo.isParty
          ? { isParty: true as const, boxIndex: undefined }
          : { isParty: false as const, boxIndex: edit.moveTo.boxIndex }
        : { isParty: mon.isParty, boxIndex: mon.boxIndex };

      return {
        mon,
        edit,
        speciesNationalId: effectiveSpeciesId,
        speciesSlug: sp?.slug ?? null,
        speciesEntry: sp?.entry ?? null,
        spriteTarget: sp?.entry ?? {
          id: effectiveSpeciesId,
          species_slug: `pokemon-${effectiveSpeciesId}`,
          display_name: `#${effectiveSpeciesId}`,
        },
        displaySpeciesName: sp?.entry.display_name ?? `Pokémon #${effectiveSpeciesId}`,
        nickname: edit?.nickname ?? mon.nickname,
        level: edit?.level ?? baseLevel,
        exp: edit?.exp ?? mon.exp,
        natureIndex: edit?.natureIndex ?? mon.natureIndex,
        abilityId: edit?.abilityId !== undefined ? edit.abilityId : mon.abilityId,
        abilitySlot: edit?.abilitySlot !== undefined ? edit.abilitySlot : mon.abilitySlot,
        heldItemId: edit?.heldItemId ?? mon.heldItemId,
        moveIds: edit?.moveIds ?? mon.moveIds,
        ivs: edit?.ivs ?? mon.ivs,
        evs: edit?.evs ?? mon.evs,
        shiny: edit?.shiny ?? mon.shiny,
        friendship: edit?.friendship ?? mon.friendship,
        isParty: targetContainer.isParty,
        boxIndex: targetContainer.boxIndex,
        isDirty: Boolean(edit && Object.keys(edit).length > 0),
      };
    },
    [bundle.pokemon, pokemonEdits, speciesMap],
  );

  const effectivePokemon = useMemo(
    () => (snapshot ? snapshot.pokemon.map(getEffectiveMon) : []),
    [getEffectiveMon, snapshot],
  );

  const gen = snapshot?.parsed.generation ?? 4;
  const writable = Boolean(snapshot?.writable);
  const saveMismatch = useMemo(
    () =>
      snapshot
        ? assessSaveIdentityMismatch(snapshot.parsed, bundle, run.lastSave, {
            checkLastSaveGenerationMismatch: true,
          })
        : null,
    [bundle, run.lastSave, snapshot],
  );
  const hasIdentityMismatch = Boolean(saveMismatch?.hasMismatch);
  const unrepresentedSlots = snapshot?.parsed.nonVanillaLayout?.unrepresentedSlots ?? [];

  const itemMaps = useMemo(() => {
    const mod = saveModRef.current;
    if (!mod || !snapshot) {
      return {
        idToSlug: {} as Readonly<Record<number, string>>,
        slugToId: {} as Readonly<Record<string, number>>,
      };
    }
    return {
      idToSlug: mod.getItemIdToSlugMap(snapshot.parsed.generation, snapshot.parsed.gameHint, bundle.meta.id),
      slugToId: mod.getSlugToItemIdMap(snapshot.parsed.generation, snapshot.parsed.gameHint, bundle.meta.id),
    };
  }, [bundle.meta.id, snapshot]);

  const getItemDisplayName = useCallback(
    (itemId: number): string => {
      if (itemId <= 0) return "None";
      const slug = itemMaps.idToSlug[itemId];
      if (!slug) return `Item #${itemId}`;
      return bundle.items[slug]?.name ?? titleCaseSlug(slug);
    },
    [bundle.items, itemMaps.idToSlug],
  );

  // Build sorted option catalogs for Held Items, Moves, and Abilities valid in this save game
  const editorCatalogs = useMemo(() => {
    const mod = saveModRef.current;
    if (!isActive || !mod || !snapshot) {
      return {
        bagItems: [] as Array<{ id: number; slug: string; name: string }>,
        heldItems: [] as Array<{ id: number; slug: string; name: string }>,
        moves: [] as Array<{ id: number; slug: string; name: string }>,
        abilities: [] as Array<{ id: number; slug: string; name: string }>,
      };
    }
    return mod.buildSaveEditorCatalogs(
      gen,
      { items: bundle.items, moves: bundle.moves, abilities: bundle.abilities },
      snapshot.parsed.gen67Variant,
      snapshot.parsed.gameHint,
      bundle.meta.id,
    );
  }, [bundle.abilities, bundle.items, bundle.meta.id, bundle.moves, gen, isActive, snapshot]);

  const maxSpeciesId = useMemo(() => {
    const mod = saveModRef.current;
    if (!mod || !snapshot) return 1025;
    return mod.getSaveEditorMaxSpeciesId(gen, snapshot.parsed.gen67Variant);
  }, [gen, snapshot]);

  // Build full SaveEditPatch and human-readable diff summary
  const { currentPatch, diffLines } = useMemo(() => {
    if (!snapshot) return { currentPatch: {} as SaveEditPatch, diffLines: [] as string[] };
    const diffs: string[] = [];
    const cleanedMonEdits: Record<string, PokemonSaveEdit> = {};

    if (Object.keys(pokemonEdits).length > 0) for (const eff of effectivePokemon) {
      const { mon, edit } = eff;
      if (!edit || Object.keys(edit).length === 0) continue;
      const origLv = savedPokemonLevel(mon, eff.speciesEntry);
      // Only send fields that actually differ from the save: e.g. dragging the level slider
      // away and back must not rewrite EXP to the level floor or recompute stats.
      const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const changedEdit: PokemonSaveEdit = { ...edit };
      if (changedEdit.speciesId === mon.speciesNationalId) delete changedEdit.speciesId;
      if (changedEdit.nickname === mon.nickname) delete changedEdit.nickname;
      if (changedEdit.level === origLv) delete changedEdit.level;
      if (changedEdit.exp === mon.exp) delete changedEdit.exp;
      if (changedEdit.natureIndex === mon.natureIndex) delete changedEdit.natureIndex;
      if (changedEdit.abilityId === mon.abilityId) delete changedEdit.abilityId;
      if (changedEdit.abilitySlot === mon.abilitySlot) delete changedEdit.abilitySlot;
      if (changedEdit.heldItemId === mon.heldItemId) delete changedEdit.heldItemId;
      if (changedEdit.shiny === mon.shiny) delete changedEdit.shiny;
      if (changedEdit.friendship === mon.friendship) delete changedEdit.friendship;
      if (changedEdit.moveIds !== undefined && sameJson(changedEdit.moveIds, mon.moveIds)) delete changedEdit.moveIds;
      if (changedEdit.ivs !== undefined && sameJson(changedEdit.ivs, mon.ivs)) delete changedEdit.ivs;
      if (changedEdit.evs !== undefined && sameJson(changedEdit.evs, mon.evs)) delete changedEdit.evs;
      if (Object.keys(changedEdit).length === 0) continue;
      cleanedMonEdits[mon.slotKey] = changedEdit;
      const label = `${mon.nickname || eff.displaySpeciesName} (${eff.displaySpeciesName})`;
      if (edit.speciesId !== undefined && edit.speciesId !== mon.speciesNationalId) {
        const fromSp = speciesMap.get(mon.speciesNationalId)?.entry.display_name ?? `#${mon.speciesNationalId}`;
        diffs.push(`${mon.nickname || fromSp}: Evolve ${fromSp} → ${eff.displaySpeciesName}`);
      }
      if (edit.nickname !== undefined && edit.nickname !== mon.nickname) {
        diffs.push(`${label}: Nickname "${mon.nickname}" → "${edit.nickname}"`);
      }
      const monGrowthRate = eff.speciesEntry?.growth_rate ?? "medium";
      if (edit.level !== undefined && edit.level !== origLv) {
        const isEdged =
          edit.exp !== undefined &&
          edit.exp !== mon.exp &&
          edit.level < 100 &&
          edit.exp === edgeExpForLevel(edit.level, monGrowthRate);
        diffs.push(
          isEdged
            ? `${label}: Lv ${origLv} → Lv ${edit.level} (EXP ${edit.exp!.toLocaleString()} · edged)`
            : `${label}: Lv ${origLv} → Lv ${edit.level}`,
        );
      } else if (edit.exp !== undefined && edit.exp !== mon.exp) {
        const isEdged = origLv < 100 && edit.exp === edgeExpForLevel(origLv, monGrowthRate);
        diffs.push(
          isEdged
            ? `${label}: EXP ${mon.exp.toLocaleString()} → ${edit.exp.toLocaleString()} (edged to Lv ${origLv})`
            : `${label}: EXP ${mon.exp.toLocaleString()} → ${edit.exp.toLocaleString()}`,
        );
      }
      if (edit.natureIndex !== undefined && edit.natureIndex !== mon.natureIndex) {
        const fromNat = mon.natureIndex !== null ? titleCaseSlug(NATURE_INDEX_TO_SLUG[mon.natureIndex] ?? "") : "—";
        const toNat = titleCaseSlug(NATURE_INDEX_TO_SLUG[edit.natureIndex] ?? "");
        diffs.push(`${label}: Nature ${fromNat} → ${toNat}`);
      }
      if (edit.abilityId !== undefined && edit.abilityId !== mon.abilityId && edit.abilityId !== null) {
        const abSlug = getAbilityIdToSlugMap(gen, snapshot.parsed.gameHint)[edit.abilityId];
        const toAb = abSlug ? titleCaseSlug(abSlug) : `#${edit.abilityId}`;
        diffs.push(`${label}: Ability → ${toAb}`);
      }
      if (edit.abilitySlot !== undefined && edit.abilitySlot !== mon.abilitySlot && edit.abilitySlot !== null) {
        const abSlug = eff.speciesEntry?.abilities[edit.abilitySlot];
        diffs.push(`${label}: Ability → ${abSlug ? (bundle.abilities[abSlug]?.name ?? titleCaseSlug(abSlug)) : `Slot ${edit.abilitySlot + 1}`}`);
      }
      if (edit.heldItemId !== undefined && edit.heldItemId !== mon.heldItemId) {
        diffs.push(`${label}: Held Item ${getItemDisplayName(mon.heldItemId)} → ${getItemDisplayName(edit.heldItemId)}`);
      }
      if (edit.shiny !== undefined && edit.shiny !== mon.shiny) {
        diffs.push(`${label}: Shiny → ${edit.shiny ? "Yes ★" : "Normal"}`);
      }
      if (edit.friendship !== undefined && edit.friendship !== mon.friendship) {
        diffs.push(`${label}: Friendship ${mon.friendship ?? "—"} → ${edit.friendship}`);
      }
      if (edit.moveIds !== undefined && JSON.stringify(edit.moveIds) !== JSON.stringify(mon.moveIds)) {
        const moveIdToSlug = getMoveIdToSlugMap(gen, bundle.meta.id, snapshot.parsed.gameHint);
        const mvNames = edit.moveIds.map((id) => {
          const s = moveIdToSlug[id];
          return s ? (bundle.moves[s]?.name ?? titleCaseSlug(s)) : `#${id}`;
        });
        diffs.push(`${label}: Moves → ${mvNames.join(", ") || "—"}`);
      }
      if (edit.ivs !== undefined && JSON.stringify(edit.ivs) !== JSON.stringify(mon.ivs)) {
        diffs.push(`${label}: IVs updated (${STAT_KEYS.map((k) => edit.ivs![k]).join("/")})`);
      }
      if (edit.evs !== undefined && JSON.stringify(edit.evs) !== JSON.stringify(mon.evs)) {
        diffs.push(`${label}: EVs updated (${sumEvs(edit.evs)} total)`);
      }
      if (edit.moveTo !== undefined) {
        const dest = edit.moveTo.isParty
          ? "Active Party"
          : (snapshot.parsed.boxMeta[edit.moveTo.boxIndex]?.name ?? `Box ${edit.moveTo.boxIndex + 1}`);
        diffs.push(`${label}: Relocated → ${dest}`);
      }
    }

    const bagEdits: BagItemSaveEdit[] = [];
    for (const pocket of snapshot.bag.pockets) {
      if (pocket.readOnlyReason) continue;
      const origById = new Map(pocket.items.map((i) => [i.itemId, i]));
      const curPocket = bagCounts[pocket.id] ?? {};
      const allIds = new Set<number>([...origById.keys(), ...Object.keys(curPocket).map(Number)]);
      for (const itemId of allIds) {
        const origEntry = origById.get(itemId);
        const before = origEntry?.count ?? 0;
        const after = curPocket[itemId] ?? 0;
        if (origEntry?.readOnlyReason && !(origEntry.removable && after === 0)) continue;
        if (before !== after) {
          bagEdits.push({ pocketId: pocket.id, itemId, count: after });
          diffs.push(`Bag (${pocket.label}): ${getItemDisplayName(itemId)} ×${before} → ×${after}`);
        }
      }
    }

    const cleanedTrainer: TrainerSaveEdit = {};
    if (trainerEdit.name !== undefined && trainerEdit.name !== snapshot.trainer.name) {
      cleanedTrainer.name = trainerEdit.name;
      diffs.push(`Trainer Name: "${snapshot.trainer.name}" → "${trainerEdit.name}"`);
    }
    if (trainerEdit.money !== undefined && trainerEdit.money !== snapshot.trainer.money) {
      cleanedTrainer.money = trainerEdit.money;
      diffs.push(`Money: ₽${(snapshot.trainer.money ?? 0).toLocaleString()} → ₽${trainerEdit.money.toLocaleString()}`);
    }
    if (trainerEdit.coins !== undefined && trainerEdit.coins !== snapshot.trainer.coins) {
      cleanedTrainer.coins = trainerEdit.coins;
      diffs.push(`Coins: ${(snapshot.trainer.coins ?? 0).toLocaleString()} → ${trainerEdit.coins.toLocaleString()}`);
    }
    if (
      trainerEdit.badges !== undefined &&
      JSON.stringify(trainerEdit.badges) !== JSON.stringify(snapshot.trainer.badges)
    ) {
      cleanedTrainer.badges = trainerEdit.badges;
      diffs.push(`Badges: ${trainerEdit.badges.filter(Boolean).length}/${trainerEdit.badges.length} active`);
    }
    if (
      trainerEdit.kantoBadges !== undefined &&
      JSON.stringify(trainerEdit.kantoBadges) !== JSON.stringify(snapshot.trainer.kantoBadges)
    ) {
      cleanedTrainer.kantoBadges = trainerEdit.kantoBadges;
      diffs.push(`Kanto Badges: ${trainerEdit.kantoBadges.filter(Boolean).length}/8 active`);
    }

    const patch: SaveEditPatch = {
      ...(Object.keys(cleanedMonEdits).length > 0 ? { pokemonEdits: cleanedMonEdits } : {}),
      ...(bagEdits.length > 0 ? { bagEdits } : {}),
      ...(Object.keys(cleanedTrainer).length > 0 ? { trainerEdit: cleanedTrainer } : {}),
    };
    return { currentPatch: patch, diffLines: diffs };
  }, [
    bagCounts,
    bundle.abilities,
    bundle.moves,
    effectivePokemon,
    getItemDisplayName,
    snapshot,
    trainerEdit,
  ]);

  const updateMonEdit = useCallback(
    (slotKey: string, updater: (prev: PokemonSaveEdit) => PokemonSaveEdit) => {
      setPokemonEdits((prev) => {
        const next = updater(prev[slotKey] ?? {});
        return { ...prev, [slotKey]: next };
      });
    },
    [],
  );

  // Find next unoccupied slot in target PC box (accounting for snapshot boxes + pending moveTo targets)
  const findFreeBoxSlot = useCallback(
    (targetBoxIdx: number): number | null => {
      if (!snapshot) return null;
      const boxCap = snapshot.parsed.generation <= 2 ? 20 : 30;
      const used = new Set<number>();
      for (const eff of effectivePokemon) {
        if (!eff.isParty && eff.boxIndex === targetBoxIdx) {
          const slot = eff.edit?.moveTo && !eff.edit.moveTo.isParty
            ? eff.edit.moveTo.boxSlot
            : (eff.mon.boxSlot ?? 0);
          used.add(slot);
        }
      }
      for (let s = 0; s < boxCap; s += 1) {
        if (!used.has(s)) return s;
      }
      return null;
    },
    [effectivePokemon, snapshot],
  );

  const partyEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => p.isParty).length,
    [effectivePokemon],
  );
  const graveEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => !p.isParty && p.boxIndex === graveBoxIndex).length,
    [effectivePokemon, graveBoxIndex],
  );
  const boxesEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => !p.isParty && p.boxIndex !== graveBoxIndex).length,
    [effectivePokemon, graveBoxIndex],
  );

  const visibleRoster = useMemo(() => {
    if (rosterFilter === "party") return effectivePokemon.filter((p) => p.isParty);
    if (rosterFilter === "grave") {
      return effectivePokemon.filter((p) => !p.isParty && p.boxIndex === graveBoxIndex);
    }
    return effectivePokemon.filter(
      (p) =>
        !p.isParty &&
        p.boxIndex !== graveBoxIndex &&
        (selectedBoxIndex === "all" || p.boxIndex === selectedBoxIndex),
    );
  }, [effectivePokemon, graveBoxIndex, rosterFilter, selectedBoxIndex]);

  const unrepresentedInView = useMemo(() => {
    if (unrepresentedSlots.length === 0) return [];
    if (rosterFilter === "party") return unrepresentedSlots.filter((s) => s.isParty);
    if (rosterFilter === "grave") {
      return unrepresentedSlots.filter((s) => !s.isParty && s.boxIndex === graveBoxIndex);
    }
    return unrepresentedSlots.filter(
      (s) =>
        !s.isParty &&
        s.boxIndex !== graveBoxIndex &&
        (selectedBoxIndex === "all" || s.boxIndex === selectedBoxIndex),
    );
  }, [graveBoxIndex, rosterFilter, selectedBoxIndex, unrepresentedSlots]);

  const selectedEff = useMemo(
    () =>
      effectivePokemon.find((p) => p.mon.slotKey === selectedSlotKey) ??
      visibleRoster[0] ??
      effectivePokemon[0] ??
      null,
    [effectivePokemon, selectedSlotKey, visibleRoster],
  );

  const handleMoveToGraveOrRestore = (eff: ReturnType<typeof getEffectiveMon>): void => {
    if (!snapshot || !writable) return;
    setError(null);
    const inGrave = !eff.isParty && eff.boxIndex === graveBoxIndex;
    if (inGrave) {
      // Restore to Box 1 (or first non-grave box with space)
      const fallbackBox = snapshot.parsed.boxMeta.find((b) => b.index !== graveBoxIndex)?.index ?? 0;
      const freeSlot = findFreeBoxSlot(fallbackBox);
      if (freeSlot === null) {
        setError(`Target box is full.`);
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: false, boxIndex: fallbackBox, boxSlot: freeSlot },
      }));
      setStatusNotice(`Queued ${eff.nickname || eff.displaySpeciesName} to restore to ${snapshot.parsed.boxMeta[fallbackBox]?.name ?? "Box 1"}.`);
      return;
    }
    if (eff.isParty && partyEffectiveCount <= 1) {
      setError("Your party must keep at least 1 Pokémon.");
      return;
    }
    if (graveBoxIndex < 0) {
      setError("Select a grave box in the Grave tab before moving a Pokémon there.");
      return;
    }
    const freeSlot = findFreeBoxSlot(graveBoxIndex);
    if (freeSlot === null) {
      setError("Selected Grave box is full.");
      return;
    }
    updateMonEdit(eff.mon.slotKey, (prev) => ({
      ...prev,
      moveTo: { isParty: false, boxIndex: graveBoxIndex, boxSlot: freeSlot },
    }));
    setStatusNotice(
      `Queued ${eff.nickname || eff.displaySpeciesName} to move to ${snapshot.parsed.boxMeta[graveBoxIndex]?.name ?? "Grave"}.`,
    );
  };

  const handleTogglePartyDeposit = (eff: ReturnType<typeof getEffectiveMon>): void => {
    if (!snapshot || !writable) return;
    setError(null);
    if (eff.isParty) {
      if (partyEffectiveCount <= 1) {
        setError("Your party must keep at least 1 Pokémon.");
        return;
      }
      const targetBox = snapshot.parsed.boxMeta.find((b) => b.index !== graveBoxIndex)?.index ?? 0;
      const freeSlot = findFreeBoxSlot(targetBox);
      if (freeSlot === null) {
        setError("Target PC box is full.");
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: false, boxIndex: targetBox, boxSlot: freeSlot },
      }));
    } else {
      if (partyEffectiveCount >= 6) {
        setError("Your party already has 6 Pokémon — deposit one first.");
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: true, partySlot: partyEffectiveCount },
      }));
    }
  };

  // Smart Nuzlocke QoL Bag injector across Gen 1-7
  const injectBagSlugs = useCallback(
    (slugs: readonly string[], delta: number) => {
      if (!snapshot || !writable || !snapshot.bag.supported || slugs.length === 0) return;

      const workingCounts: Record<string, Record<number, number>> = {};
      const getPocketCounts = (pocketId: string): Record<number, number> => {
        if (!workingCounts[pocketId]) {
          workingCounts[pocketId] = { ...(bagCounts[pocketId] ?? {}) };
        }
        return workingCounts[pocketId];
      };

      let addedItems = 0;
      let totalAddedQty = 0;
      let fullPocketLabel: string | null = null;
      let fullPocketCapacity = 0;
      let lastPocketId: string | null = null;
      let lastPocketLabel = "";
      let lastItemId = 0;
      let firstError: string | null = null;

      for (const slug of slugs) {
        const itemId = itemMaps.slugToId[slug];
        if (!itemId) {
          firstError ??= `"${titleCaseSlug(slug)}" is not available in Generation ${snapshot.parsed.generation}.`;
          continue;
        }
        const targetPocket = snapshot.bag.pockets.find(
          (p) => p.itemGame && belongsInPocket(p.itemGame, p.id, itemId),
        );
        if (!targetPocket || targetPocket.readOnlyReason) {
          firstError ??= targetPocket?.readOnlyReason ??
            `Obtain ${getItemDisplayName(itemId)} in-game before adjusting its quantity.`;
          continue;
        }

        const existingEntry = targetPocket.items.find((i) => i.itemId === itemId);
        if (!existingEntry && targetPocket.insertDisabledReason) {
          firstError ??= targetPocket.insertDisabledReason;
          continue;
        }
        if (existingEntry?.readOnlyReason) {
          firstError ??= `${getItemDisplayName(itemId)} cannot be edited: ${existingEntry.readOnlyReason}.`;
          continue;
        }

        const pocketCounts = getPocketCounts(targetPocket.id);
        const cur = pocketCounts[itemId] ?? 0;
        const maxTotal = getMaxEditableBagItemTotal(targetPocket, pocketCounts, itemId);
        lastPocketId = targetPocket.id;
        lastPocketLabel = targetPocket.label;
        lastItemId = itemId;

        if (maxTotal <= 0) {
          fullPocketLabel = targetPocket.label;
          fullPocketCapacity = targetPocket.capacity;
          continue;
        }
        if (cur >= maxTotal) {
          continue;
        }
        const next = clampEditableBagItemTotal(
          targetPocket,
          pocketCounts,
          itemId,
          cur + delta,
          !targetPocket.canInsertNew ? 1 : 0,
        );
        if (next <= cur) {
          continue;
        }
        pocketCounts[itemId] = next;
        addedItems += 1;
        totalAddedQty += next - cur;
      }

      if (addedItems === 0) {
        if (firstError) {
          setError(firstError);
        } else if (fullPocketLabel) {
          setError(
            `"${fullPocketLabel}" pocket is full (${fullPocketCapacity}/${fullPocketCapacity} slots).`,
          );
        } else if (lastPocketId && lastItemId) {
          setError(null);
          setActivePocketId(lastPocketId);
          setStatusNotice(
            slugs.length === 1
              ? `${getItemDisplayName(lastItemId)} is already at the maximum in ${lastPocketLabel}.`
              : `Those items are already at the maximum in ${lastPocketLabel}.`,
          );
        }
        return;
      }

      setError(null);
      setBagCounts((prev) => {
        const next = { ...prev };
        for (const [pocketId, counts] of Object.entries(workingCounts)) {
          next[pocketId] = counts;
        }
        return next;
      });
      if (lastPocketId) setActivePocketId(lastPocketId);
      if (slugs.length === 1) {
        setStatusNotice(
          `Added +${totalAddedQty} ${getItemDisplayName(lastItemId)} to ${lastPocketLabel}.`,
        );
      } else if (fullPocketLabel) {
        setStatusNotice(
          `Added ${addedItems} of ${slugs.length} items to ${lastPocketLabel} (pocket is full).`,
        );
      } else {
        setStatusNotice(
          totalAddedQty === delta * addedItems
            ? `Added +${delta} to ${addedItems} items in ${lastPocketLabel}.`
            : `Added ${totalAddedQty} in total across ${addedItems} items in ${lastPocketLabel} (some were already near their maximum).`,
        );
      }
    },
    [bagCounts, getItemDisplayName, itemMaps.slugToId, snapshot, writable],
  );

  const injectBagSlug = useCallback(
    (slug: string, delta: number) => {
      injectBagSlugs([slug], delta);
    },
    [injectBagSlugs],
  );

  const hasPendingEdits = Boolean(snapshot && diffLines.length > 0);
  hasPendingEditsRef.current = hasPendingEdits;

  useEffect(() => {
    onDraftStateChange?.(hasPendingEdits);
  }, [hasPendingEdits, onDraftStateChange]);

  // Invalidate any stale export preview whenever the underlying snapshot or pending patch changes.
  useEffect(() => {
    setExportPreview(null);
  }, [currentPatch, snapshot]);

  const isExportDialogOpen = exportPreview !== null;

  useEffect(() => {
    onExportDialogOpenChange?.(isExportDialogOpen);
  }, [isExportDialogOpen, onExportDialogOpenChange]);

  useEffect(() => {
    return () => {
      onExportDialogOpenChange?.(false);
    };
  }, [onExportDialogOpenChange]);

  // Require a fresh emulator-closed confirmation every time the export preview opens.
  useEffect(() => {
    if (!exportPreview) setEmulatorClosedAck(false);
  }, [exportPreview]);

  // Keep keyboard focus inside the export dialog when buttons disable during a linked write
  // and restore focus to the error alert or Cancel button if the write fails and the dialog stays open.
  useEffect(() => {
    const wasWriting = wasWritingDiskRef.current;
    wasWritingDiskRef.current = isWritingDisk;
    if (isWritingDisk && exportPreview) {
      writingStatusRef.current?.focus({ preventScroll: true });
    } else if (wasWriting && !isWritingDisk && exportPreview) {
      (exportErrorRef.current ?? exportCancelBtnRef.current)?.focus({ preventScroll: true });
    }
  }, [exportPreview, isWritingDisk]);

  const isDraftStaleAgainstActive = Boolean(
    loadedMeta &&
      !loadedMeta.unlinked &&
      (!acceptedSave ||
        (loadedMeta.runId === acceptedSave.runId &&
          (loadedMeta.revision !== acceptedSave.revision || loadedMeta.sha256 !== acceptedSave.sha256))),
  );

  const copyOnly = snapshot?.parsed.generation === 7;
  const prepareExport = useCallback(() => {
    const mod = saveModRef.current;
    if (!snapshot || !mod) return null;
    const ctx = mod.buildSaveWriteContext(bundle);
    return mod.applySaveEdits(snapshot, currentPatch, copyOnly ? { ...ctx, allowUnsignedGen7Copy: true } : ctx);
  }, [bundle, copyOnly, currentPatch, snapshot]);

  const handleDownloadDraftCopy = useCallback((): boolean => {
    if (!snapshot) return false;
    setError(null);
    try {
      const result = prepareExport();
      if (!result) return false;
      const draftName = makeSaveCopyFileName(snapshot.parsed.fileName, result.unsignedGen7Copy, true);
      downloadBinarySaveFile(draftName, result.bytes);
      setStatusNotice(
        `Downloaded draft copy "${draftName}". Active run, incoming save, and linked file were left unchanged.` +
          (result.unsignedGen7Copy ? ` ${GEN7_COPY_WARNING}` : ""),
      );
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not export draft copy.");
      return false;
    }
  }, [prepareExport, snapshot]);

  const handleDiscardDraftAndLoadLatest = useCallback((): void => {
    const target =
      (acceptedSaveRef.current?.runId === runIdRef.current ? acceptedSaveRef.current : null) ??
      pendingIncomingSave;
    if (target && target.runId === runIdRef.current) {
      void loadAcceptedSaveRecord(
        target,
        `Discarded draft edits and loaded "${target.fileName}" (rev ${target.revision}).`,
      );
      return;
    }
    if (snapshot) {
      resetDraftEdits(snapshot);
      setPendingIncomingSave(null);
      setExportPreview(null);
    }
  }, [loadAcceptedSaveRecord, pendingIncomingSave, resetDraftEdits, snapshot]);

  useEffect(() => {
    if (!draftControllerRef) return;
    draftControllerRef.current = {
      downloadDraftCopy: handleDownloadDraftCopy,
      discardDraftAndLoadLatest: handleDiscardDraftAndLoadLatest,
    };
    return () => {
      draftControllerRef.current = null;
    };
  }, [draftControllerRef, handleDiscardDraftAndLoadLatest, handleDownloadDraftCopy]);

  const handleOpenExportPreview = (): void => {
    setError(null);
    setEmulatorClosedAck(false);
    try {
      const result = prepareExport();
      if (!result) return;
      setExportPreview({
        result,
        diffs: diffLines,
        baseRevision: loadedMeta?.revision ?? acceptedSave?.revision ?? 0,
        baseSha256: loadedMeta?.sha256 ?? "",
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Save verification failed — write aborted.");
    }
  };

  const handleDownloadOriginalBackup = (): void => {
    if (!snapshot) return;
    const bakName = makeBackupSaveFileName(snapshot.parsed.fileName);
    downloadBinarySaveFile(bakName, snapshot.rawBytes);
    setStatusNotice(`Downloaded untouched backup "${bakName}".`);
  };

  const mismatchCopyOnly = hasIdentityMismatch || Boolean(loadedMeta?.unlinked);
  // The preview is shared. Never hand unsigned bytes to sync, active download or
  // linked write, even if those actions become available in the UI.
  const publishablePreview = exportPreview?.result.unsignedGen7Copy === false ? exportPreview : null;
  const review = useMemo(() => {
    if (copyOnly || mismatchCopyOnly || !publishablePreview || !syncToRunOnSave) return null;
    return saveModRef.current?.syncEditedSaveToRun(run, publishablePreview.result, bundle, {
      graveBoxIndex: graveBoxIndex < 0 ? null : graveBoxIndex,
    }) ?? null;
  }, [copyOnly, mismatchCopyOnly, publishablePreview, run, bundle, graveBoxIndex, syncToRunOnSave]);
  const [selection, setSelection] = useState<{review: typeof review; decisions: SaveSyncDecisions}>();
  const decisions = selection && selection.review === review ? selection.decisions :
    review ? createInitialSaveSyncDecisions(review.plan, run.name) : {};
  const validation = review ? validateSaveSyncDecisions(review.plan, decisions) : {valid:true,error:null};
  const blocked = !validation.valid || decisions.rollbackAction === "keep-current";
  const exportGuards = computeEditorExportGuards({
    copyOnly,
    canWriteLinkedFile,
    isDraftStaleAgainstActive,
    hasIdentityMismatch,
    isUnlinkedLoad: Boolean(loadedMeta?.unlinked),
    syncToRunOnSave,
    reviewBlocked: blocked,
    createSeparateRunSelected: decisions.rollbackAction === "create-separate-run",
  });
  const finalizeAfterCommit = useCallback(
    async (
      result: SaveWriteResult,
      mode: "write-linked" | "download-active",
      actionLabel: string,
      isStillCurrent?: () => boolean,
    ): Promise<boolean> => {
      const mod = saveModRef.current;
      if (!mod || !snapshot) return false;
      const sha256 = await computeSha256Hex(result.bytes);
      if (isStillCurrent && !isStillCurrent()) {
        return false;
      }
      let updatedRun: RunState | null = null;
      let summaryLabel: string | null = null;

      const resolved = review ? mod.applySaveSyncDecisions(review.baseRun, review.plan, decisions, bundle) : null;
      if (resolved) {
        updatedRun = resolved.action === "applied" ? resolved.updatedRun : null;
        summaryLabel = resolved.summaryLabel || "Synced edited save";
      }

      const ctx = mod.buildSaveWriteContext(bundle);
      const refreshed = mod.inspectSaveBufferForEditor(
        result.bytes,
        snapshot.parsed.fileName,
        ctx,
        result.reparsed,
      );
      const nextLoadedMeta = {
        runId: run.id,
        revision: (acceptedSave?.revision ?? 0) + 1,
        sha256,
      };
      loadedMetaRef.current = nextLoadedMeta;
      deferredAcceptedUpdateRef.current = false;
      preserveErrorOnNextAcceptedRefreshRef.current = false;
      setSnapshot(refreshed);
      setLoadedMeta(nextLoadedMeta);
      setPendingIncomingSave(null);
      resetDraftEdits(refreshed);
      setExportPreview(null);
      setStatusNotice(actionLabel);

      onCommitEditorSave({
        mode,
        separateRun: resolved?.separateRun,
        fileName: snapshot.parsed.fileName,
        bytes: result.bytes,
        sha256,
        parsed: result.reparsed,
        linkAction: mode === "download-active" && loadedMeta?.unlinked ? { kind: "clear" } : { kind: "keep" },
        updatedRun,
        summaryLabel,
        markEditorHandled: true,
      });
      return true;
    },
    [acceptedSave?.revision, bundle, review, decisions, loadedMeta?.unlinked, onCommitEditorSave, resetDraftEdits, run, snapshot],
  );

  /**
   * True while the export preview built from `parsed` may still be published: same run, same
   * accepted revision it was built on, and the file still matches the run's game and trainer
   * (the run's last save can change from another tab or device while an export is in flight).
   */
  const makeExportCurrencyCheck = (
    targetRunId: string,
    previewBaseRevision: number,
    previewBaseSha256: string,
    parsed: ParsedSaveFile,
  ) => (): boolean => {
    if (!mountedRef.current || runIdRef.current !== targetRunId) return false;
    // Applying the reviewed save replaces the entire tracker snapshot. A
    // cloud edit can change that snapshot without changing the accepted file.
    if (review && !deepEqual(latestRunRef.current, run)) return false;
    const latestAccepted = acceptedSaveRef.current;
    const latestLoaded = loadedMetaRef.current;
    if (!latestAccepted && latestLoaded) return false;
    if (latestAccepted) {
      if (latestAccepted.runId !== targetRunId) return false;
      if (
        latestLoaded &&
        latestLoaded.runId === latestAccepted.runId &&
        (latestLoaded.revision !== latestAccepted.revision ||
          latestLoaded.sha256 !== latestAccepted.sha256)
      ) {
        return false;
      }
      if (
        previewBaseRevision !== latestAccepted.revision ||
        previewBaseSha256 !== latestAccepted.sha256
      ) {
        return false;
      }
    }
    return !assessSaveIdentityMismatch(parsed, bundleRef.current, latestRunRef.current.lastSave, {
      checkLastSaveGenerationMismatch: true,
    }).hasMismatch;
  };

  /** "Download a copy": leaves active run, accepted save, linked file, monitoring, and backup unchanged. */
  const handleConfirmDownloadCopy = (): void => {
    if (!snapshot || !exportPreview) return;
    const { bytes, unsignedGen7Copy } = exportPreview.result;
    const fileName = makeSaveCopyFileName(snapshot.parsed.fileName, unsignedGen7Copy);
    if (autoBackup) {
      downloadBinarySaveFile(
        makeBackupSaveFileName(snapshot.parsed.fileName),
        snapshot.rawBytes,
      );
      window.setTimeout(() => {
        downloadBinarySaveFile(fileName, bytes);
      }, 150);
    } else {
      downloadBinarySaveFile(fileName, bytes);
    }
    setExportPreview(null);
    setStatusNotice(
      unsignedGen7Copy
        ? `Downloaded "${fileName}". ${GEN7_COPY_WARNING}`
        : `Downloaded a separate copy of "${fileName}". Active run and linked file were left unchanged.`,
    );
  };

  /** "Download and use as active save": updates tracker/accepted save and pauses watching the old linked file. */
  const handleConfirmDownloadActive = async (): Promise<void> => {
    if (!exportGuards.canDownloadAsActive || !snapshot || !publishablePreview) return;
    if (autoBackup) {
      downloadBinarySaveFile(
        makeBackupSaveFileName(snapshot.parsed.fileName),
        snapshot.rawBytes,
      );
      window.setTimeout(() => {
        downloadBinarySaveFile(snapshot.parsed.fileName, publishablePreview.result.bytes);
      }, 150);
    } else {
      downloadBinarySaveFile(snapshot.parsed.fileName, publishablePreview.result.bytes);
    }
    const targetRunId = run.id;
    const fileName = snapshot.parsed.fileName;
    const committed = await finalizeAfterCommit(
      publishablePreview.result,
      "download-active",
      autoBackup
        ? `Downloaded backup .bak + active save "${fileName}".`
        : `Downloaded "${fileName}" and set it as active save.`,
      makeExportCurrencyCheck(
        targetRunId,
        publishablePreview.baseRevision,
        publishablePreview.baseSha256,
        snapshot.parsed,
      ),
    );
    if (!committed && mountedRef.current && runIdRef.current === targetRunId) {
      setError(
        `Downloaded "${fileName}", but the tracker or active save changed in the meantime, so the download was not set as the active save and the tracker was not updated.`,
      );
    }
  };

  const handleConfirmWriteLinked = async (): Promise<void> => {
    if (
      copyOnly ||
      mismatchCopyOnly ||
      !exportGuards.canWriteLinked ||
      !snapshot ||
      !publishablePreview ||
      !canWriteLinkedFile ||
      !emulatorClosedAck ||
      isWritingDisk ||
      isWritingDiskRef.current
    ) {
      return;
    }
    const targetRunId = run.id;
    const previewBaseRevision = publishablePreview.baseRevision;
    const previewBaseSha256 = publishablePreview.baseSha256;
    const fallbackFileName = linkedFileName ?? snapshot.parsed.fileName;

    const isRevisionStillCurrent = makeExportCurrencyCheck(
      targetRunId,
      previewBaseRevision,
      previewBaseSha256,
      snapshot.parsed,
    );

    isWritingDiskRef.current = true;
    // Invalidate any file read still in flight; it must not land on top of this write.
    loadRequestIdRef.current += 1;
    setIsLoading(false);
    preserveErrorOnNextAcceptedRefreshRef.current = false;
    setIsWritingDisk(true);
    setError(null);
    let backupFileName: string | null = null;
    try {
      // Block stale writes if a newer accepted save revision arrived while editing/previewing.
      if (isDraftStaleAgainstActive || !isRevisionStillCurrent()) {
        throw new Error(
          formatLinkedWriteFailureMessage(
            { ok: false, reason: "stale-save", fileName: fallbackFileName },
            { fallbackFileName, backupFileName },
          ),
        );
      }

      // Permission, origin-wide locking, freshness verification, backup request, pre-close
      // re-check (including revision currency right before close()), and post-close verification
      // are all enforced on a single handle in the hook.
      const writeResult = await onWriteLinkedFile(
        snapshot.rawBytes,
        publishablePreview.result.bytes,
        {
          isStillCurrent: isRevisionStillCurrent,
          ...(autoBackup
            ? {
                onBeforeWrite: (verifiedDiskBytes) => {
                  backupFileName = makeBackupSaveFileName(snapshot.parsed.fileName);
                  downloadBinarySaveFile(backupFileName, verifiedDiskBytes);
                },
              }
            : {}),
        },
      );
      if (!writeResult.ok) {
        throw new Error(
          formatLinkedWriteFailureMessage(writeResult, {
            fallbackFileName,
            backupFileName,
          }),
        );
      }
      const targetName = writeResult.fileName || fallbackFileName;
      const committed = isRevisionStillCurrent()
        ? await finalizeAfterCommit(
            publishablePreview.result,
            "write-linked",
            backupFileName
              ? `Wrote verified changes directly to "${targetName}". A backup download ("${backupFileName}") was requested — check your downloads folder to make sure your browser saved it.`
              : `Wrote verified changes directly to "${targetName}".`,
            isRevisionStillCurrent,
          )
        : false;
      if (!committed && !isRevisionStillCurrent()) {
        if (mountedRef.current && runIdRef.current === targetRunId) {
          preserveErrorOnNextAcceptedRefreshRef.current = true;
          setEmulatorClosedAck(false);
          setError(formatLinkedWriteUnpublishedMessage(targetName, { backupFileName }));
        }
      }
    } catch (err: unknown) {
      // Clear the emulator-closed confirmation after every failed attempt so each retry requires a fresh tick.
      preserveErrorOnNextAcceptedRefreshRef.current = true;
      setEmulatorClosedAck(false);
      setError(err instanceof Error ? err.message : "Failed to write to linked save file.");
    } finally {
      isWritingDiskRef.current = false;
      setIsWritingDisk(false);
    }
  };

  const fileInputEl = (
    <>
      {pickerError && (
        <p role="alert" className="text-sm text-amber-900">
          {pickerError}{" "}
          <button type="button" className="cursor-pointer font-semibold text-indigo-700 hover:text-indigo-900" onClick={() => void handleChooseFile(true)}>
            Import a copy
          </button>
        </p>
      )}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void loadPickedSaveFile(f, { kind: "clear" });
        }}
      />
    </>
  );

  if (!isActive && !exportPreview) {
    return <div className="hidden" aria-hidden="true">{fileInputEl}</div>;
  }

  if (!snapshot && cloudSave === "loading") {
    return <p role="status" className="py-8 text-center text-sm text-slate-600">{cloudSaveMessages.loading}</p>;
  }

  // Empty state before a save is loaded
  if (!snapshot) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {fileInputEl}
        {cloudSave && <p role="status" className="text-sm text-slate-700">{cloudSaveMessages[cloudSave]}</p>}
        <Card compact={isCompact} className="space-y-4">
          <SaveFileDropzone
            game={bundle}
            isBusy={isLoading}
            paddingClass="py-12"
            title={
              <h1 className="text-base font-bold text-slate-900">
                {isLoading ? "Validating save checksums…" : "Open a Save File in the Save Editor"}
              </h1>
            }
            description={
              <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
                Surgically edit Party &amp; PC Box Pokémon, Rare Candies, Bag items, EVs/IVs, movesets, and badges across{" "}
                <strong className="font-semibold text-slate-700">Generations 1–7</strong> (RBY, GSC, GBA, DS/Drayano hacks, and decrypted 3DS{" "}
                <code className="rounded bg-slate-200/70 px-1 py-0.5">main</code> saves). All edits run 100% locally with pre-write checksum &amp; re-parse verification.
              </p>
            }
            chooseLabel="Choose Save File"
            onChooseFile={() => void handleChooseFile()}
            onDropFile={handleDropDataTransfer}
            afterGuideAction={
              linkedFileName ? (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleLoadLinkedFile}
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
                >
                  <HardDrive className="h-4 w-4 text-[var(--ce-accent)]" aria-hidden="true" />
                  <span>Load Linked ({linkedFileName})</span>
                </button>
              ) : undefined
            }
          />

          {pendingIncomingSave && (
            <PendingIncomingSaveBanner
              fileName={pendingIncomingSave.fileName}
              onDownloadDraft={() => handleDownloadDraftCopy()}
              onDiscardAndLoad={handleDiscardDraftAndLoadLatest}
              onDismiss={() => setPendingIncomingSave(null)}
            />
          )}

      {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </Card>
      </div>
    );
  }

  const activePocket =
    snapshot.bag.pockets.find((p) => p.id === activePocketId) ?? snapshot.bag.pockets[0] ?? null;
  const addOptions = activePocket?.canInsertNew && activePocket.itemGame
    ? editorCatalogs.bagItems.filter(item => belongsInPocket(activePocket.itemGame!, activePocket.id, item.id))
    : [];
  // Derive the selection on every pocket change so a stale ID can never be submitted.
  const selectedItem = addOptions.find(item => item.id === addItemId)
    ?? addOptions.find(item => item.slug === "leftovers") ?? addOptions[0];
  const activeTrainerName = trainerEdit.name ?? snapshot.trainer.name;
  const activeTrainerMoney = trainerEdit.money ?? snapshot.trainer.money;
  const activeTrainerCoins = trainerEdit.coins ?? snapshot.trainer.coins;
  const activeBadges = trainerEdit.badges ?? snapshot.trainer.badges;
  const activeKantoBadges = trainerEdit.kantoBadges ?? snapshot.trainer.kantoBadges;

  const isBagQuickInjectDisabled =
    !writable || !snapshot.bag.supported || snapshot.bag.pockets.every((p) => Boolean(p.readOnlyReason));
  const isGen3PlusBagQuickInjectDisabled = isBagQuickInjectDisabled || gen <= 2;

  const statusBadgeText = snapshot.parsed.nonVanillaLayout
    ? snapshot.parsed.nonVanillaLayout.hasOutOfRangeIds
      ? "Non-vanilla · Read-only"
      : "Unverified data · Read-only"
    : "Checksums OK";

  const statusBadgeEl = snapshot.parsed.nonVanillaLayout ? (
    <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-200">
      <ShieldAlert className="h-3.5 w-3.5 text-amber-600 lab:dark:text-amber-300" aria-hidden="true" />
      <span>{statusBadgeText}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 lab:border-emerald-300/80 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200">
      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 lab:dark:text-emerald-300" aria-hidden="true" />
      <span>{statusBadgeText}</span>
    </span>
  );

  const handleAddItemToActivePocket = (): void => {
    if (!activePocket || !selectedItem) return;
    const itemId = selectedItem.id;
    const curPocket = bagCounts[activePocket.id] ?? {};
    const curQty = curPocket[itemId] ?? 0;
    const maxTotal = getMaxEditableBagItemTotal(activePocket, curPocket, itemId);
    if (maxTotal <= 0) {
      setError(`"${activePocket.label}" pocket is full (${activePocket.capacity}/${activePocket.capacity} slots).`);
      return;
    }
    if (curQty >= maxTotal) {
      setStatusNotice(
        `${getItemDisplayName(itemId)} is already at the maximum (${maxTotal.toLocaleString()}) in ${activePocket.label}.`,
      );
      return;
    }
    setError(null);
    setBagCounts((prev) => {
      const prevPocket = prev[activePocket.id] ?? {};
      const prevQty = prevPocket[itemId] ?? 0;
      const nextQty = clampEditableBagItemTotal(activePocket, prevPocket, itemId, prevQty + 1, 0);
      if (nextQty <= prevQty) return prev;
      return {
        ...prev,
        [activePocket.id]: {
          ...prevPocket,
          [itemId]: nextQty,
        },
      };
    });
  };

  const setBagItemQty = (pocket: SaveEditorSnapshot["bag"]["pockets"][number], itemId: number, rawNext: number, minVal: number): void => {
    setBagCounts((prev) => {
      const prevPocket = prev[pocket.id] ?? {};
      const nextQty = clampEditableBagItemTotal(pocket, prevPocket, itemId, rawNext, minVal);
      return {
        ...prev,
        [pocket.id]: {
          ...prevPocket,
          [itemId]: nextQty,
        },
      };
    });
  };

  const saveMetaSummary = `${acceptedSave?.source === "cloud-backup" && loadedMeta?.sha256 === acceptedSave.sha256 ? "Cloud backup · " : ""}${formatBytesSize(snapshot.rawBytes.length)} · ${snapshot.parsed.gameHintLabel}`;

  const safetyBannersEl = (
    <>
      {copyOnly && (
        <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 lab:rounded-[14px] lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100">
          {GEN7_COPY_WARNING}
        </p>
      )}
      {!writable && snapshot.readOnlyReason && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 lab:rounded-[14px] lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 lab:dark:text-amber-300" aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">{snapshot.readOnlyReason}</span>
        </div>
      )}
      {saveMismatch?.hasMismatch && (
        <SaveEditorMismatchBanner
          mismatch={saveMismatch}
          detailNote={
            writable
              ? "Writing to the linked file and syncing edits into this run are disabled while this file does not match the run. You can still download a separate copy."
              : null
          }
          className="rounded-xl border border-amber-300 px-3.5 py-2.5 lab:rounded-[14px]"
        />
      )}
      {pendingIncomingSave && (
        <PendingIncomingSaveBanner
          fileName={pendingIncomingSave.fileName}
          onDownloadDraft={() => handleDownloadDraftCopy()}
          onDiscardAndLoad={handleDiscardDraftAndLoadLatest}
          onDismiss={() => setPendingIncomingSave(null)}
        />
      )}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 lab:rounded-[14px] lab:border-rose-300/80 lab:bg-rose-50 lab:text-rose-900 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 lab:text-rose-600 lab:dark:text-rose-300" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="shrink-0 cursor-pointer font-semibold text-red-700 hover:text-red-900 lab:text-rose-700 lab:dark:text-rose-200"
          >
            Dismiss
          </button>
        </div>
      )}
      {statusNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 lab:rounded-[14px] lab:border-emerald-300/80 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-600 lab:dark:text-emerald-300" aria-hidden="true" />
          <span className="min-w-0 break-words">{statusNotice}</span>
        </div>
      )}
    </>
  );

  const exportModalsEl = (
    <>
      {/* Export & Checksum Verification Modal */}
      <ModalShell
        isOpen={exportPreview !== null}
        canClose={!isWritingDisk}
        closeOnEscape={!isWritingDisk}
        swipeToDismiss={!isWritingDisk}
        onClose={() => {
          if (!isWritingDisk) setExportPreview(null);
        }}
        titleId="save-editor-export-title"
        title={copyOnly ? "Unsigned Gen 7 copy preview" : "Verified Save Patch Preview"}
        subtitle={
          isWritingDisk
            ? "Writing to linked save file — please wait until this finishes."
            : copyOnly
              ? "Re-sign the copy in PKHeX before playing."
              : mismatchCopyOnly
                ? "Only a separate copy is available."
                : "Review your changes before saving."
        }
        maxWidthClass="max-w-xl"
        footer={
          <SaveEditorExportFooter
            copyOnly={copyOnly}
            mismatchCopyOnly={mismatchCopyOnly}
            canWriteLinkedFile={canWriteLinkedFile}
            isDraftStaleAgainstActive={isDraftStaleAgainstActive}
            isWritingDisk={isWritingDisk}
            emulatorClosedAck={emulatorClosedAck}
            cancelButtonRef={exportCancelBtnRef}
            syncToRunOnSave={syncToRunOnSave}
            exportGuards={exportGuards}
            onToggleSyncToRun={setSyncToRunOnSave}
            onCancel={() => {
              if (!isWritingDisk) setExportPreview(null);
            }}
            onWriteLinked={() => void handleConfirmWriteLinked()}
            onDownloadCopy={handleConfirmDownloadCopy}
            onDownloadActive={() => void handleConfirmDownloadActive()}
          />
        }
      >
        {review?.plan.requiresReview && <SaveSyncReviewPanel bundle={bundle} run={review.baseRun} plan={review.plan}
          decisions={decisions} onChangeDecisions={next => { if (!isWritingDisk) setSelection({ review, decisions: next }); }}
          disabled={isWritingDisk}
          validationError={validation.error} />}
        {(saveMismatch?.hasMismatch || mismatchCopyOnly) && (
          <SaveEditorMismatchBanner
            mismatch={saveMismatch?.hasMismatch ? saveMismatch : null}
            detailNote="Writing to the linked file and syncing edits into this run are disabled on a mismatch. Only Download a copy is available."
            className={`${review?.plan.requiresReview ? "mt-3 " : ""}mb-3 rounded-xl border border-amber-300 px-3 py-2.5`}
          />
        )}
        {exportPreview && (
          <div className="space-y-4 text-xs" aria-busy={isWritingDisk || undefined}>
            {isWritingDisk && (
              <div
                ref={writingStatusRef}
                tabIndex={-1}
                role="status"
                aria-live="polite"
                className={`flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-indigo-900 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-text)] ${FOCUS_RING}`}
              >
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
                <span className="min-w-0 break-words">
                  <strong>Writing to &ldquo;{linkedFileName ?? snapshot.parsed.fileName}&rdquo;…</strong>{" "}
                  Waiting for browser permission, write lock, and verification. Keep this dialog open until writing finishes.
                </span>
              </div>
            )}
            {pendingIncomingSave && (
              <PendingIncomingSaveBanner
                fileName={pendingIncomingSave.fileName}
                disabled={isWritingDisk}
                onDownloadDraft={() => handleDownloadDraftCopy()}
                onDiscardAndLoad={handleDiscardDraftAndLoadLatest}
                onDismiss={() => setPendingIncomingSave(null)}
              />
            )}

            {error && (
              <div
                ref={exportErrorRef}
                tabIndex={-1}
                role="alert"
                className={`flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-red-800 lab:border-rose-300/80 lab:bg-rose-50 lab:text-rose-900 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-200 ${FOCUS_RING}`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 lab:text-rose-600 lab:dark:text-rose-300" aria-hidden="true" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            )}
            {copyOnly ? (
              <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-100">
                {GEN7_COPY_WARNING}
              </p>
            ) : <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900 lab:rounded-lg lab:border-emerald-300/80 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 lab:dark:text-emerald-300" aria-hidden="true" />
              <span>
                <strong>Integrity Verified:</strong> Output size (
                {exportPreview.result.bytes.length.toLocaleString()} bytes),{" "}
                {exportPreview.result.reparsed.party.length +
                  exportPreview.result.reparsed.boxes.length}{" "}
                Pokémon structs, emulator footers, and all block checksums re-parsed cleanly.
              </span>
            </div>}

            {!copyOnly &&
              !mismatchCopyOnly &&
              canWriteLinkedFile &&
              !isDraftStaleAgainstActive &&
              decisions.rollbackAction !== "create-separate-run" && (
                <EmulatorCloseConfirmation
                  checked={emulatorClosedAck}
                  disabled={isWritingDisk}
                  onChange={setEmulatorClosedAck}
                />
              )}

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700 lab:text-[var(--ce-text)] tabular-nums">
                Pending Surgical Edits ({exportPreview.diffs.length})
              </div>
              {exportPreview.diffs.length === 0 ? (
                <p className="ce-well rounded-lg px-3 py-2 text-slate-500 lab:text-[var(--ce-text-muted)]">
                  No field changes — exporting produces an unmodified, checksum-verified copy.
                </p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                  {exportPreview.diffs.map((line, idx) => (
                    <div
                      key={idx}
                      className="ce-well flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-slate-800 lab:text-[var(--ce-text)] tabular-nums"
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600 lab:bg-[var(--ce-accent)]" />
                      <span>{line}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {exportPreview.result.checksums.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-700 lab:text-[var(--ce-text)]">Recalculated Checksums</div>
                <div className="ce-well space-y-1 rounded-xl p-2.5 font-mono text-[11px] text-slate-800 lab:text-[var(--ce-text)] tabular-nums">
                  {exportPreview.result.checksums.map((c: SaveChecksumChange, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-500 lab:text-[var(--ce-text-muted)]">{c.block}</span>
                      <span className="shrink-0 font-semibold text-emerald-700 lab:dark:text-emerald-300">
                        {c.before} → {c.after}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </ModalShell>

      <ModalShell
        isOpen={confirmDialog !== null}
        onClose={() => setConfirmDialog(null)}
        titleId="save-editor-confirm-title"
        title={confirmDialog?.title ?? "Confirm"}
        maxWidthClass="max-w-md"
        escapeOptions={{ exclusive: true }}
        footer={
          <div className="flex w-full justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDialog(null)}
              className={`ce-btn-secondary cursor-pointer px-3.5 py-2 text-xs font-semibold ${FOCUS_RING}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const action = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                action?.();
              }}
              className={`cursor-pointer rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 ${FOCUS_RING}`}
            >
              {confirmDialog?.confirmLabel ?? "Continue"}
            </button>
          </div>
        }
      >
        <p className="text-sm text-slate-700 lab:text-[var(--ce-text)]">{confirmDialog?.message}</p>
      </ModalShell>
    </>
  );

  if (isLab) {
    return (
      <div className="space-y-3.5">
        {fileInputEl}

        {/* Fused Lab Command Header (.ce-sheet-lab): single row on sm+, 2-row on <sm with inline Revert & omitted top Export .sav */}
        <header className="ce-sheet-lab flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs sm:px-3.5 sm:py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${writable ? "bg-emerald-500" : "bg-amber-500"}`}
              aria-hidden="true"
            />
            <span
              title={`${snapshot.parsed.fileName} (${saveMetaSummary})`}
              className="max-w-[170px] truncate font-mono font-bold text-[var(--ce-text)] sm:max-w-[210px]"
            >
              {snapshot.parsed.fileName}
            </span>
            <span className="hidden text-[11px] text-[var(--ce-text-muted)] lg:inline">
              {saveMetaSummary}
            </span>
            {statusBadgeEl}
            {diffLines.length > 0 && (
              <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 tabular-nums dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200">
                {diffLines.length} pending {diffLines.length === 1 ? "edit" : "edits"}
              </span>
            )}
          </div>

          {/* Center segmented sub-tabs + mobile-only inline Revert */}
          <div className="flex w-full items-center justify-between gap-1.5 sm:w-auto sm:justify-start">
            <div className="ce-well inline-flex min-w-0 items-center gap-0.5 overflow-x-auto p-0.5">
              {(
                [
                  ["pokemon", "Party & Boxes", Sparkles],
                  ["bag", "Bag & QoL", Backpack],
                  ["trainer", "Trainer", User],
                ] as const
              ).map(([id, label, Icon]) => {
                const active = subTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSubTab(id)}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-2.5 sm:text-xs ${FOCUS_RING} ${
                      active
                        ? "ce-btn-primary"
                        : "text-[var(--ce-text-muted)] hover:text-[var(--ce-text)]"
                    }`}
                  >
                    <Icon className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={diffLines.length === 0}
              onClick={() => resetDraftEdits(snapshot)}
              title="Revert all pending edits"
              aria-label="Revert all pending edits"
              className={`ce-btn-secondary inline-flex shrink-0 cursor-pointer items-center justify-center px-2 py-1.5 font-semibold disabled:cursor-not-allowed disabled:opacity-40 sm:hidden ${FOCUS_RING}`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Desktop-only right actions (mobile omits top Export .sav since Verify & Export .sav is in staging sheet below) */}
          <div className="hidden items-center gap-1.5 sm:flex">
            <button
              type="button"
              disabled={diffLines.length === 0}
              onClick={() => resetDraftEdits(snapshot)}
              className={`ce-btn-secondary inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Revert</span>
            </button>
            <button
              type="button"
              disabled={!writable}
              onClick={handleOpenExportPreview}
              className={`ce-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">
                Export .sav{diffLines.length > 0 ? ` (${diffLines.length})` : ""}
              </span>
            </button>
          </div>
        </header>

        {/* All safety banners render above the workbench grid */}
        {safetyBannersEl}

        {/* Surgical Workbench Grid: Main column + sticky 272px Live Patch & Safety Rail at xl */}
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_272px]">
          <div className="min-w-0 space-y-3.5">
            {subTab === "pokemon" && (
              <>
                {/* Horizontal Party | Boxes | Grave Sprite Strip */}
                <section aria-label="Party and boxes roster" className={`ce-sheet space-y-2.5 ${isCompact ? "p-2.5" : "p-3"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex flex-wrap items-center gap-1">
                      {(
                        [
                          ["party", `Party (${partyEffectiveCount})`],
                          ["boxes", `Boxes (${boxesEffectiveCount})`],
                          ["grave", `Grave (${graveEffectiveCount})`],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={rosterFilter === id}
                          onClick={() => setRosterFilter(id)}
                          className={`cursor-pointer px-2.5 py-1 text-xs font-semibold tabular-nums transition ${FOCUS_RING} ${
                            rosterFilter === id ? "ce-btn-primary" : "ce-btn-secondary"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {rosterFilter === "boxes" && snapshot.parsed.boxMeta.length > 0 && (
                        <select
                          aria-label="Filter Box"
                          value={selectedBoxIndex}
                          onChange={(e) =>
                            setSelectedBoxIndex(e.target.value === "all" ? "all" : Number(e.target.value))
                          }
                          className="ce-input w-auto max-w-[200px] px-2.5 py-1 text-base sm:text-xs"
                        >
                          <option value="all">All Non-Grave Boxes</option>
                          {snapshot.parsed.boxMeta
                            .filter((b) => b.index !== graveBoxIndex)
                            .map((b) => (
                              <option key={b.index} value={b.index}>
                                {b.name}
                              </option>
                            ))}
                        </select>
                      )}
                      {rosterFilter === "grave" && snapshot.parsed.boxMeta.length > 0 && (
                        <label className="inline-flex items-center gap-1.5 text-[var(--ce-text-muted)]">
                          <Skull className="h-3.5 w-3.5" aria-hidden="true" />
                          <select
                            aria-label="Grave Box"
                            value={graveBoxIndex}
                            onChange={(e) => setGraveBoxIndex(Number(e.target.value))}
                            className="ce-input w-auto max-w-[180px] px-2.5 py-1 text-base sm:text-xs"
                          >
                            <option value={-1}>None</option>
                            {snapshot.parsed.boxMeta.map((b) => (
                              <option key={b.index} value={b.index}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  </div>

                  {unrepresentedInView.length > 0 && (
                    <div
                      role="note"
                      className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-100"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                        <span>
                          {unrepresentedInView.length} unrepresented{" "}
                          {unrepresentedInView.length === 1 ? "slot" : "slots"} in this view
                        </span>
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4 text-amber-900 dark:text-amber-200">
                        {unrepresentedInView.slice(0, 5).map((slot, idx) => (
                          <li key={idx} className="wrap-anywhere">
                            {formatUnrepresentedSlotSummary(slot)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {visibleRoster.length === 0 && unrepresentedInView.length === 0 ? (
                    <p className="ce-well rounded-lg px-3 py-5 text-center text-xs text-[var(--ce-text-muted)]">
                      No Pokémon in this section.
                    </p>
                  ) : (
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {visibleRoster.map((eff) => {
                        const active = eff.mon.slotKey === selectedEff?.mon.slotKey;
                        const natName =
                          eff.natureIndex !== null
                            ? titleCaseSlug(NATURE_INDEX_TO_SLUG[eff.natureIndex] ?? "")
                            : null;
                        return (
                          <button
                            key={eff.mon.slotKey}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedSlotKey(eff.mon.slotKey)}
                            className={`flex w-[148px] shrink-0 cursor-pointer items-center gap-2 rounded-lg border p-2 text-left transition ${FOCUS_RING} ${
                              active
                                ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
                                : "border-[var(--ce-border)] bg-[var(--ce-well)]/50 hover:bg-[var(--ce-well)]"
                            }`}
                          >
                            <div className="shrink-0">
                              <PokemonSprite
                                meta={bundle.meta}
                                pokemon={eff.spriteTarget}
                                size={36}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-xs font-bold text-[var(--ce-text)]">
                                  {eff.nickname || eff.displaySpeciesName}
                                </span>
                                {eff.shiny && (
                                  <span className="shrink-0 text-[10px] text-amber-500" title="Shiny">
                                    ★
                                  </span>
                                )}
                                {eff.isDirty && (
                                  <span
                                    data-testid="dirty-dot"
                                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ce-accent)]"
                                    title="Modified"
                                  />
                                )}
                              </div>
                              <div className="truncate text-[10px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                                Lv {eff.level}
                                {natName ? ` · ${natName}` : ""}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* 2-Column Non-Scrolling Specimen Desk */}
                {!selectedEff ? (
                  <Card compact={isCompact}>
                    <p className="py-8 text-center text-sm text-[var(--ce-text-muted)]">
                      {unrepresentedSlots.length > 0
                        ? "This save contains Pokémon data that LockeLab cannot verify or safely edit."
                        : "No Pokémon found in this save file."}
                    </p>
                  </Card>
                ) : (
                  <PokemonEditorPanel
                    key={selectedEff.mon.slotKey}
                    bundle={bundle}
                    gen={gen}
                    gameHint={snapshot.parsed.gameHint}
                    writable={writable}
                    eff={selectedEff}
                    levelCap={levelCap}
                    levelCapTrainerName={levelCapTrainerName}
                    graveBoxIndex={graveBoxIndex}
                    graveBoxName={snapshot.parsed.boxMeta[graveBoxIndex]?.name ?? "Grave"}
                    boxMeta={snapshot.parsed.boxMeta}
                    catalogs={editorCatalogs}
                    maxSpeciesId={maxSpeciesId}
                    getItemDisplayName={getItemDisplayName}
                    onUpdateEdit={(updater) => updateMonEdit(selectedEff.mon.slotKey, updater)}
                    onTogglePartyDeposit={() => handleTogglePartyDeposit(selectedEff)}
                    onMoveToGraveOrRestore={() => handleMoveToGraveOrRestore(selectedEff)}
                    onOpenTab={onOpenTab}
                  />
                )}
              </>
            )}

            {/* Bag & Nuzlocke QoL (4/8 2-Pane Split at lg+) */}
            {subTab === "bag" && (
              <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-4">
                  {/* Bag Pockets Directory */}
                  <section aria-label="Bag pockets" className={`ce-sheet space-y-2 ${isCompact ? "p-2.5" : "p-3"}`}>
                    <h2 className="text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                      Bag Pockets
                    </h2>
                    {!snapshot.bag.supported ? (
                      <p className="text-xs text-[var(--ce-text-muted)]">
                        {snapshot.bag.reason ?? "Bag pocket editing is not available."}
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {snapshot.bag.pockets.map((p) => {
                          const usedSlots = countPocketSlotsUsed(p, bagCounts[p.id] ?? {});
                          const active = activePocket?.id === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setActivePocketId(p.id)}
                              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition ${FOCUS_RING} ${
                                active
                                  ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]"
                                  : "border-transparent text-[var(--ce-text)] hover:bg-[var(--ce-well)]"
                              }`}
                            >
                              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                                {p.readOnlyReason && (
                                  <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-label="Read-only pocket" />
                                )}
                                <span className="truncate">{p.label}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-[var(--ce-text-muted)] tabular-nums">
                                {usedSlots}/{p.capacity}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Compact Subtitle-Free Single-Line Quick Injects */}
                  <section aria-label="Nuzlocke Quick Inject" className={`ce-sheet space-y-2 ${isCompact ? "p-2.5" : "p-3"}`}>
                    <h2 className="text-[11px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                      Quick Inject
                    </h2>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={isBagQuickInjectDisabled}
                        onClick={() => injectBagSlug("rare-candy", 50)}
                        className={`ce-btn-secondary flex w-full cursor-pointer items-center justify-start gap-2 px-2.5 py-2 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
                      >
                        <ItemSprite itemSlug="rare-candy" itemName="Rare Candy" size={20} />
                        <span>+50 Rare Candies</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBagQuickInjectDisabled}
                        onClick={() => injectBagSlug("max-repel", 50)}
                        className={`ce-btn-secondary flex w-full cursor-pointer items-center justify-start gap-2 px-2.5 py-2 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
                      >
                        <ItemSprite itemSlug="max-repel" itemName="Max Repel" size={20} />
                        <span>+50 Max Repels</span>
                      </button>
                      <button
                        type="button"
                        disabled={isGen3PlusBagQuickInjectDisabled}
                        onClick={() => injectBagSlug("heart-scale", 50)}
                        title={gen <= 2 ? "Introduced in Gen 3" : undefined}
                        className={`ce-btn-secondary flex w-full cursor-pointer items-center justify-start gap-2 px-2.5 py-2 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
                      >
                        <ItemSprite itemSlug="heart-scale" itemName="Heart Scale" size={20} />
                        <span>+50 Heart Scales</span>
                      </button>
                      <button
                        type="button"
                        disabled={isGen3PlusBagQuickInjectDisabled}
                        onClick={() => injectBagSlugs(EV_BERRIES, 50)}
                        title={gen <= 2 ? "Introduced in Gen 3" : "Pomeg through Tamato EV reset set"}
                        className={`ce-btn-secondary flex w-full cursor-pointer items-center justify-start gap-2 px-2.5 py-2 text-xs font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
                      >
                        <ItemSprite itemSlug="pomeg-berry" itemName="EV Berries" size={20} />
                        <span>+50 EV Berries</span>
                      </button>
                    </div>
                  </section>
                </div>

                {/* Right Active Pocket Sheet: Add Item + − / qty / + Stepper Ledger */}
                <section className={`ce-sheet min-w-0 space-y-3 lg:col-span-8 ${isCompact ? "p-3" : "p-4"}`}>
                  {!snapshot.bag.supported || !activePocket ? (
                    <p className="py-6 text-center text-xs text-[var(--ce-text-muted)]">
                      {snapshot.bag.reason ?? "Bag pocket editing is not available for this save layout."}
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ce-border)] pb-2.5">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-bold text-[var(--ce-text)]">{activePocket.label}</h2>
                          <span className="ce-well rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                            {countPocketSlotsUsed(activePocket, bagCounts[activePocket.id] ?? {})}/{activePocket.capacity}
                          </span>
                        </div>

                        {activePocket.canInsertNew && !activePocket.readOnlyReason && writable && (
                          <div className="flex w-full items-center gap-1.5 sm:w-auto">
                            <select
                              aria-label={`Item to add to ${activePocket.label}`}
                              value={selectedItem?.id ?? ""}
                              onChange={(e) => setAddItemId(Number(e.target.value))}
                              className="ce-input min-w-0 flex-1 px-2.5 py-1.5 text-base sm:w-[200px] sm:flex-none sm:text-xs"
                            >
                              {addOptions.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={handleAddItemToActivePocket}
                              className={`ce-btn-primary shrink-0 cursor-pointer px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${FOCUS_RING}`}
                            >
                              + Add Item
                            </button>
                          </div>
                        )}
                      </div>

                      {activePocket.readOnlyReason && (
                        <div
                          role="note"
                          className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-100"
                        >
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                          <span>
                            <strong>{activePocket.label} is read-only:</strong> {activePocket.readOnlyReason} Editing is disabled for this pocket to protect unrecognized save data.
                          </span>
                        </div>
                      )}

                      {!activePocket.canInsertNew && !activePocket.readOnlyReason && (
                        <p className="text-[11px] text-[var(--ce-text-muted)]">
                          {activePocket.insertDisabledReason ?? "You can change quantities of existing stacks in this bag. Obtain new items in-game first."}
                        </p>
                      )}

                      {(() => {
                        const activePocketCounts = bagCounts[activePocket.id] ?? {};
                        const pocketReadOnlyReason = activePocket.readOnlyReason ?? null;
                        const rows = Object.entries(activePocketCounts)
                          .map(([idStr, qty]) => ({ itemId: Number(idStr), qty }))
                          .filter(({ itemId, qty }) => qty > 0 || activePocket.items.some((i) => i.itemId === itemId));
                        if (rows.length === 0) {
                          return (
                            <p className="ce-well rounded-lg px-3 py-6 text-center text-xs text-[var(--ce-text-muted)]">
                              This pocket is empty.
                            </p>
                          );
                        }
                        return (
                          <div className="divide-y divide-[var(--ce-border)]">
                            {rows.map(({ itemId, qty }) => {
                              const itemName = getItemDisplayName(itemId);
                              const itemSlug = itemMaps.idToSlug[itemId];
                              const origEntry = activePocket.items.find((i) => i.itemId === itemId);
                              const itemReadOnlyReason = origEntry?.readOnlyReason ?? null;
                              const effectiveReadOnlyReason = pocketReadOnlyReason ?? itemReadOnlyReason;
                              const itemMax = getMaxEditableBagItemTotal(activePocket, activePocketCounts, itemId);
                              const itemStacks = countBagItemSlots(activePocket, itemId, qty);
                              const minVal = !activePocket.canInsertNew && activePocket.id !== "berries" && activePocket.id !== "tms" ? 1 : 0;
                              const stepDisabled = !writable || Boolean(effectiveReadOnlyReason);
                              return (
                                <div key={itemId} className="flex items-center justify-between gap-2 py-2 text-xs">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <ItemSprite itemSlug={itemSlug} itemName={itemName} size={24} reserveSpace />
                                    <div className="min-w-0">
                                      <div className="truncate font-semibold text-[var(--ce-text)]">{itemName}</div>
                                      {itemReadOnlyReason ? (
                                        <div className="truncate text-[10px] leading-tight text-amber-700 dark:text-amber-300" title={itemReadOnlyReason}>
                                          {itemReadOnlyReason}
                                        </div>
                                      ) : itemStacks > 1 ? (
                                        <div className="truncate text-[10px] leading-tight text-[var(--ce-text-muted)] tabular-nums">
                                          {itemStacks} slots · max {activePocket.maxQty}/slot
                                        </div>
                                      ) : null}
                                    </div>
                                  </div>

                                  {origEntry?.removable && !pocketReadOnlyReason ? (
                                    <div className="flex shrink-0 items-center gap-2">
                                      <span className="font-semibold text-[var(--ce-text)] tabular-nums">×{origEntry.count}</span>
                                      <button
                                        type="button"
                                        disabled={!writable}
                                        aria-pressed={qty === 0}
                                        aria-label={`${qty === 0 ? "Keep" : "Remove"} ${itemName}`}
                                        onClick={() => setBagItemQty(activePocket, itemId, qty === 0 ? origEntry.count : 0, 0)}
                                        className="ce-btn-secondary cursor-pointer px-2.5 py-1 text-xs font-medium disabled:opacity-60"
                                      >
                                        {qty === 0 ? "Keep" : "Remove"}
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={stepDisabled || qty <= minVal}
                                        aria-label={`Decrease ${itemName} quantity`}
                                        onClick={() => setBagItemQty(activePocket, itemId, qty - 1, minVal)}
                                        className="ce-btn-secondary inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center p-0 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[30px] sm:min-w-[30px]"
                                      >
                                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                      <input
                                        type="number"
                                        min={minVal}
                                        max={itemMax}
                                        aria-label={`${itemName} quantity`}
                                        disabled={stepDisabled}
                                        title={effectiveReadOnlyReason ?? undefined}
                                        value={qty}
                                        onChange={(e) => {
                                          if (effectiveReadOnlyReason) return;
                                          const parsedVal = Number(e.target.value);
                                          const rawNext = Number.isFinite(parsedVal) ? Math.floor(parsedVal) : minVal;
                                          setBagItemQty(activePocket, itemId, rawNext, minVal);
                                        }}
                                        className="ce-input w-16 px-1.5 py-1 text-center text-base font-semibold tabular-nums disabled:opacity-60 sm:text-xs"
                                      />
                                      <button
                                        type="button"
                                        disabled={stepDisabled || qty >= itemMax}
                                        aria-label={`Increase ${itemName} quantity`}
                                        onClick={() => setBagItemQty(activePocket, itemId, qty + 1, minVal)}
                                        className="ce-btn-secondary inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center p-0 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[30px] sm:min-w-[30px]"
                                      >
                                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </>
                  )}
                </section>
              </div>
            )}

            {/* Trainer & Badges (2-Column .ce-sheet Split) */}
            {subTab === "trainer" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <section className={`ce-sheet space-y-3 ${isCompact ? "p-3" : "p-4"}`}>
                  <h2 className="text-sm font-bold text-[var(--ce-text)]">Trainer Profile</h2>
                  <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="font-medium text-[var(--ce-text-muted)]">
                        Trainer Name (max {snapshot.trainer.maxNameLength})
                      </span>
                      <input
                        type="text"
                        maxLength={snapshot.trainer.maxNameLength}
                        disabled={!writable}
                        value={activeTrainerName}
                        onChange={(e) => setTrainerEdit((prev) => ({ ...prev, name: e.target.value }))}
                        className="ce-input px-2.5 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-[var(--ce-text-muted)]">Trainer ID / Secret ID</span>
                      <input
                        type="text"
                        disabled
                        value={
                          snapshot.trainer.secretId !== null
                            ? `${snapshot.trainer.trainerId} / ${snapshot.trainer.secretId}`
                            : String(snapshot.trainer.trainerId)
                        }
                        className="ce-well px-2.5 py-1.5 font-mono text-base text-[var(--ce-text-muted)] sm:text-xs"
                      />
                    </label>
                    {activeTrainerMoney !== null && (
                      <label className="space-y-1">
                        <span className="font-medium text-[var(--ce-text-muted)]">Money (₽)</span>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={snapshot.trainer.maxMoney}
                            disabled={!writable}
                            value={activeTrainerMoney}
                            onChange={(e) =>
                              setTrainerEdit((prev) => ({
                                ...prev,
                                money: Math.max(0, Math.min(snapshot.trainer.maxMoney, Number(e.target.value) || 0)),
                              }))
                            }
                            className="ce-input px-2.5 py-1.5 text-base font-medium tabular-nums sm:text-xs disabled:opacity-60"
                          />
                          <button
                            type="button"
                            disabled={!writable}
                            onClick={() => setTrainerEdit((prev) => ({ ...prev, money: snapshot.trainer.maxMoney }))}
                            className={`ce-btn-secondary shrink-0 cursor-pointer px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Max
                          </button>
                        </div>
                      </label>
                    )}
                    {activeTrainerCoins !== null && (
                      <label className="space-y-1">
                        <span className="font-medium text-[var(--ce-text-muted)]">Game Corner Coins</span>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={snapshot.trainer.maxCoins}
                            disabled={!writable}
                            value={activeTrainerCoins}
                            onChange={(e) =>
                              setTrainerEdit((prev) => ({
                                ...prev,
                                coins: Math.max(0, Math.min(snapshot.trainer.maxCoins, Number(e.target.value) || 0)),
                              }))
                            }
                            className="ce-input px-2.5 py-1.5 text-base font-medium tabular-nums sm:text-xs disabled:opacity-60"
                          />
                          <button
                            type="button"
                            disabled={!writable}
                            onClick={() => setTrainerEdit((prev) => ({ ...prev, coins: snapshot.trainer.maxCoins }))}
                            className={`ce-btn-secondary shrink-0 cursor-pointer px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Max
                          </button>
                        </div>
                      </label>
                    )}
                  </div>
                </section>

                <section className={`ce-sheet space-y-3 ${isCompact ? "p-3" : "p-4"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[var(--ce-text)]">
                      {gen === 7 ? "Island Grand Trial Stamps" : "Gym Badges"}
                    </h2>
                    <span className="text-xs font-semibold text-[var(--ce-text-muted)] tabular-nums">
                      {activeBadges.filter(Boolean).length} / {activeBadges.length} earned
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {activeBadges.map((earned, idx) => {
                      const matchingLeader =
                        gen === bundle.meta.generation
                          ? (dexIndex.gymLeaders.find((g) => g.trainer.badge_number === idx + 1)?.trainer ??
                            dexIndex.gymLeaders[idx]?.trainer)
                          : undefined;
                      const badgeTitle = gen === 7 ? `Grand Trial ${idx + 1}` : `Badge ${idx + 1}`;
                      return (
                        <button
                          key={idx}
                          type="button"
                          aria-pressed={earned}
                          disabled={!writable}
                          onClick={() => {
                            const next = [...activeBadges];
                            next[idx] = !next[idx];
                            setTrainerEdit((prev) => ({ ...prev, badges: next }));
                          }}
                          className={`cursor-pointer rounded-lg border p-2.5 text-left transition disabled:cursor-not-allowed ${FOCUS_RING} ${
                            earned
                              ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]"
                              : "border-[var(--ce-border)] bg-[var(--ce-well)]/50 text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)]"
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span>{badgeTitle}</span>
                            <Award className={`h-3.5 w-3.5 ${earned ? "text-amber-500" : "opacity-40"}`} aria-hidden="true" />
                          </div>
                          {matchingLeader && (
                            <div className="mt-0.5 truncate text-[11px] opacity-80">{matchingLeader.name}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {activeKantoBadges && (
                    <div className="space-y-2 border-t border-[var(--ce-border)] pt-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[var(--ce-text)]">Kanto Badges</span>
                        <span className="text-[var(--ce-text-muted)] tabular-nums">
                          {activeKantoBadges.filter(Boolean).length} / 8 earned
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {activeKantoBadges.map((earned, idx) => (
                          <button
                            key={idx}
                            type="button"
                            aria-pressed={earned}
                            disabled={!writable}
                            onClick={() => {
                              const next = [...activeKantoBadges];
                              next[idx] = !next[idx];
                              setTrainerEdit((prev) => ({ ...prev, kantoBadges: next }));
                            }}
                            className={`cursor-pointer rounded-lg border p-2 text-left text-xs font-semibold transition disabled:cursor-not-allowed ${FOCUS_RING} ${
                              earned
                                ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-[var(--ce-accent-text)]"
                                : "border-[var(--ce-border)] bg-[var(--ce-well)]/50 text-[var(--ce-text-muted)] hover:bg-[var(--ce-well)]"
                            }`}
                          >
                            Kanto #{idx + 1} {earned ? "✓" : ""}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>

          {/* Docked Live Patch & Safety Rail (sticky 272px right rail at xl; full-width staging sheet below xl) */}
          <aside aria-label="Live Patch & Safety" className="ce-sheet space-y-3 p-3.5 text-xs xl:sticky xl:top-24">
            <div className="flex items-center justify-between border-b border-[var(--ce-border)] pb-2">
              <span className="font-bold text-[var(--ce-text)]">Live Patch</span>
              <span className="ce-well rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ce-text-muted)] tabular-nums">
                {diffLines.length}
              </span>
            </div>

            {diffLines.length === 0 ? (
              <p className="ce-well rounded-lg px-2.5 py-3 text-[11px] text-[var(--ce-text-muted)]">
                No staged edits yet. Changes appear here before export.
              </p>
            ) : (
              <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                {diffLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="ce-well flex items-start gap-1.5 rounded-md px-2 py-1.5 text-[11px] text-[var(--ce-text)] tabular-nums"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ce-accent)]" />
                    <span className="min-w-0 wrap-anywhere">{line}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 border-t border-[var(--ce-border)] pt-2.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--ce-text)] select-none">
                <input
                  type="checkbox"
                  checked={autoBackup}
                  onChange={(e) => setAutoBackup(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[var(--ce-accent)]"
                />
                <span>
                  Auto-backup <code className="font-mono text-[11px]">.bak</code>
                </span>
              </label>

              <button
                type="button"
                onClick={handleDownloadOriginalBackup}
                title="Download an untouched copy of the loaded save file"
                className={`ce-btn-secondary flex w-full cursor-pointer items-center justify-center gap-1.5 px-3 py-2 font-semibold ${FOCUS_RING}`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download untouched .bak</span>
              </button>

              <button
                type="button"
                disabled={!writable}
                onClick={handleOpenExportPreview}
                className={`ce-btn-primary flex w-full cursor-pointer items-center justify-center gap-1.5 px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verify &amp; Export .sav</span>
              </button>
            </div>

            {writable && (
              <p role="note" className="text-[11px] leading-snug text-[var(--ce-text-muted)]">
                LockeLab keeps edits readable by the game but does not check legality. An edited save may not pass PKHeX’s legality check.
              </p>
            )}
          </aside>
        </div>

        {exportModalsEl}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {fileInputEl}

      {/* Save File Context & Safety Action Strip */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-800">
              <span
                className={`h-2 w-2 rounded-full ${writable ? "bg-emerald-500" : "bg-amber-500"}`}
              />
              <span className="font-mono font-semibold truncate max-w-[180px] sm:max-w-[240px]">
                {snapshot.parsed.fileName}
              </span>
              <span className="text-slate-500">
                {acceptedSave?.source === "cloud-backup" && loadedMeta?.sha256 === acceptedSave.sha256 && "Cloud backup · "}{formatBytesSize(snapshot.rawBytes.length)} · {snapshot.parsed.gameHintLabel}
              </span>
            </span>

            {snapshot.parsed.nonVanillaLayout ? (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 font-medium text-amber-900">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                <span>
                  {snapshot.parsed.nonVanillaLayout.hasOutOfRangeIds
                    ? "Non-vanilla · Read-only"
                    : "Unverified data · Read-only"}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Checksums OK</span>
              </span>
            )}

            {diffLines.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 tabular-nums">
                {diffLines.length} pending {diffLines.length === 1 ? "edit" : "edits"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoBackup}
                onChange={(e) => setAutoBackup(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                Auto-backup <code className="font-mono text-[11px]">.bak</code>
              </span>
            </label>

            <button
              type="button"
              onClick={handleDownloadOriginalBackup}
              title="Download an untouched copy of the loaded save file"
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span className="hidden sm:inline">Backup .bak</span>
            </button>

            <button
              type="button"
              disabled={diffLines.length === 0}
              onClick={() => resetDraftEdits(snapshot)}
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Revert</span>
            </button>

            <button
              type="button"
              disabled={!writable}
              onClick={handleOpenExportPreview}
              className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export .sav</span>
            </button>
          </div>
        </div>

        {copyOnly && (
          <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            {GEN7_COPY_WARNING}
          </p>
        )}
        {writable && (
          <p role="note" className="border-t border-slate-200 px-3.5 py-2 text-[11px] font-bold text-slate-700 sm:px-4">
            LockeLab keeps edits readable by the game but does not check legality. An edited save may not pass PKHeX’s legality check.
          </p>
        )}
        {/* ROM Hack Save Guard / Read-Only Protection Banner */}
        {!writable && snapshot.readOnlyReason && (
          <div role="alert" className="flex items-start gap-2.5 border-t border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 sm:px-4">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{snapshot.readOnlyReason}</span>
          </div>
        )}

        {saveMismatch?.hasMismatch && (
          <SaveEditorMismatchBanner
            mismatch={saveMismatch}
            detailNote={
              writable
                ? "Writing to the linked file and syncing edits into this run are disabled while this file does not match the run. You can still download a separate copy."
                : null
            }
            className="border-t border-amber-200 px-3.5 py-2.5 sm:px-4"
          />
        )}
      </div>

      {pendingIncomingSave && (
        <PendingIncomingSaveBanner
          fileName={pendingIncomingSave.fileName}
          onDownloadDraft={() => handleDownloadDraftCopy()}
          onDiscardAndLoad={handleDiscardDraftAndLoadLatest}
          onDismiss={() => setPendingIncomingSave(null)}
        />
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-semibold text-red-700 hover:text-red-900 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span className="min-w-0 break-words">{statusNotice}</span>
        </div>
      )}

      {/* Sub-Navigation: Party & Boxes | Bag & Nuzlocke QoL | Trainer & Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
          {(
            [
              ["pokemon", "Party & Boxes", Sparkles],
              ["bag", "Bag & Nuzlocke QoL", Backpack],
              ["trainer", "Trainer & Badges", User],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                  active
                    ? "bg-[var(--ce-accent)] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SUB-TAB 1: PARTY & BOXES */}
      {subTab === "pokemon" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          {/* Left Roster Column */}
          <aside className="space-y-3 lg:col-span-4">
            <Card compact={isCompact} className="space-y-3">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ["party", `Party (${partyEffectiveCount})`],
                    ["boxes", `Boxes (${boxesEffectiveCount})`],
                    ["grave", `Grave (${graveEffectiveCount})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRosterFilter(id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                      rosterFilter === id
                        ? "bg-[var(--ce-accent)] text-white"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {rosterFilter === "boxes" && snapshot.parsed.boxMeta.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Filter Box</span>
                  <select
                    value={selectedBoxIndex}
                    onChange={(e) =>
                      setSelectedBoxIndex(e.target.value === "all" ? "all" : Number(e.target.value))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-xs text-slate-800"
                  >
                    <option value="all">All Non-Grave Boxes</option>
                    {snapshot.parsed.boxMeta
                      .filter((b) => b.index !== graveBoxIndex)
                      .map((b) => (
                        <option key={b.index} value={b.index}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {rosterFilter === "grave" && snapshot.parsed.boxMeta.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                    <Skull className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>Grave Box</span>
                  </span>
                  <select
                    value={graveBoxIndex}
                    onChange={(e) => setGraveBoxIndex(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-xs text-slate-800"
                  >
                    <option value={-1}>None</option>
                    {snapshot.parsed.boxMeta.map((b) => (
                      <option key={b.index} value={b.index}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-0.5">
                {unrepresentedInView.length > 0 && (
                  <div
                    role="note"
                    className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950"
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                      <span>
                        {unrepresentedInView.length} unrepresented{" "}
                        {unrepresentedInView.length === 1 ? "slot" : "slots"} in this view
                      </span>
                    </div>
                    <ul className="space-y-0.5 pl-4 list-disc text-amber-900">
                      {unrepresentedInView.slice(0, 5).map((slot, idx) => (
                        <li key={idx} className="wrap-anywhere">
                          {formatUnrepresentedSlotSummary(slot)}
                        </li>
                      ))}
                    </ul>
                    {unrepresentedInView.length > 5 && (
                      <p className="text-amber-800">
                        +{unrepresentedInView.length - 5} more unreadable{" "}
                        {unrepresentedInView.length - 5 === 1 ? "slot" : "slots"}
                      </p>
                    )}
                  </div>
                )}
                {visibleRoster.length === 0 && unrepresentedInView.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
                    No Pokémon in this section.
                  </p>
                ) : (
                  visibleRoster.map((eff) => {
                    const active = eff.mon.slotKey === selectedEff?.mon.slotKey;
                    const natName =
                      eff.natureIndex !== null
                        ? titleCaseSlug(NATURE_INDEX_TO_SLUG[eff.natureIndex] ?? "")
                        : null;
                    const itemLabel =
                      eff.heldItemId > 0 ? getItemDisplayName(eff.heldItemId) : "No item";
                    const boxLabel =
                      !eff.isParty && eff.boxIndex !== undefined
                        ? (snapshot.parsed.boxMeta[eff.boxIndex]?.name ?? `Box ${eff.boxIndex + 1}`)
                        : null;

                    return (
                      <button
                        key={eff.mon.slotKey}
                        type="button"
                        onClick={() => setSelectedSlotKey(eff.mon.slotKey)}
                        style={{ contentVisibility: "auto", containIntrinsicSize: "auto 52px" }}
                        className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition cursor-pointer ${FOCUS_RING} ${
                          active
                            ? "border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600/20"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100/80">
                          <PokemonSprite
                            meta={bundle.meta}
                            pokemon={eff.spriteTarget}
                            size={40}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-slate-900">
                              {eff.nickname || eff.displaySpeciesName}
                            </span>
                            {eff.nickname && eff.nickname !== eff.displaySpeciesName && (
                              <span className="truncate text-[11px] text-slate-500">
                                {eff.displaySpeciesName}
                              </span>
                            )}
                            {eff.shiny && (
                              <span className="text-xs text-amber-500" title="Shiny">
                                ★
                              </span>
                            )}
                            {eff.isDirty && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-indigo-600"
                                title="Modified"
                              />
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">
                            {[natName, gen >= 2 ? itemLabel : null, boxLabel]
                              .filter(Boolean)
                              .join(" · ") || "Gen 1 Stat EXP"}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                          Lv {eff.level}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </Card>

            <Card compact className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-slate-800">
                <span>Tracker &amp; Calc Sync</span>
                <span className="text-emerald-600">Undoable</span>
              </div>
              <p className="leading-relaxed text-slate-500">
                When you export or write your <code className="font-mono">.sav</code>, LockeLab can sync edited levels, natures, items, moves, IVs/EVs, and Grave deaths straight into your run.
              </p>
            </Card>
          </aside>

          {/* Right Selected Pokémon Editor */}
          <div className="lg:col-span-8">
            {!selectedEff ? (
              <Card>
                <p className="py-8 text-center text-sm text-slate-500">
                  {unrepresentedSlots.length > 0
                    ? "This save contains Pokémon data that LockeLab cannot verify or safely edit."
                    : "No Pokémon found in this save file."}
                </p>
              </Card>
            ) : (
              <PokemonEditorPanel
                key={selectedEff.mon.slotKey}
                bundle={bundle}
                gen={gen}
                gameHint={snapshot.parsed.gameHint}
                writable={writable}
                eff={selectedEff}
                levelCap={levelCap}
                levelCapTrainerName={levelCapTrainerName}
                graveBoxIndex={graveBoxIndex}
                graveBoxName={snapshot.parsed.boxMeta[graveBoxIndex]?.name ?? "Grave"}
                boxMeta={snapshot.parsed.boxMeta}
                catalogs={editorCatalogs}
                maxSpeciesId={maxSpeciesId}
                getItemDisplayName={getItemDisplayName}
                onUpdateEdit={(updater) => updateMonEdit(selectedEff.mon.slotKey, updater)}
                onTogglePartyDeposit={() => handleTogglePartyDeposit(selectedEff)}
                onMoveToGraveOrRestore={() => handleMoveToGraveOrRestore(selectedEff)}
                onOpenTab={onOpenTab}
              />
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: BAG & NUZLOCKE QOL */}
      {subTab === "bag" && (
        <div className="space-y-4">
          <Card compact={isCompact} className="space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Nuzlocke QoL Quick Inject</h2>
              <p className="text-xs text-slate-500">
                Common hardcore Nuzlocke time-savers — modifies bag pocket quantities in place and recalculates block checksums.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || snapshot.bag.pockets.every((p) => Boolean(p.readOnlyReason))}
                onClick={() => injectBagSlug("rare-candy", 50)}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="rare-candy" itemName="Rare Candy" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 Rare Candies</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {levelCap ? `Skip wild grinding to Lv ${levelCap} cap` : "Skip wild level grinding"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || snapshot.bag.pockets.every((p) => Boolean(p.readOnlyReason))}
                onClick={() => injectBagSlug("max-repel", 50)}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="max-repel" itemName="Max Repel" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 Max Repels</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Clean repel manipulation &amp; routing
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || gen <= 2 || snapshot.bag.pockets.every((p) => Boolean(p.readOnlyReason))}
                onClick={() => injectBagSlug("heart-scale", 50)}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="heart-scale" itemName="Heart Scale" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 Heart Scales</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {gen <= 2 ? "Introduced in Gen 3" : "Unlimited Move Reminder access"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || gen <= 2 || snapshot.bag.pockets.every((p) => Boolean(p.readOnlyReason))}
                onClick={() => injectBagSlugs(EV_BERRIES, 50)}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="pomeg-berry" itemName="EV-Reducing Berries" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 EV-Reducing Berries</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {gen <= 2 ? "Introduced in Gen 3" : "Pomeg through Tamato EV reset set"}
                  </div>
                </div>
              </button>
            </div>
          </Card>

          <Card compact={isCompact} className="space-y-3">
            {!snapshot.bag.supported ? (
              <p className="py-4 text-center text-xs text-slate-500">
                {snapshot.bag.reason ?? "Bag pocket editing is not available for this save layout."}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
                    {snapshot.bag.pockets.map((p) => {
                      const usedSlots = countPocketSlotsUsed(p, bagCounts[p.id] ?? {});
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setActivePocketId(p.id)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                            activePocket?.id === p.id
                              ? "bg-[var(--ce-accent)] text-white"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                        >
                          {p.label} ({usedSlots}/{p.capacity}){p.readOnlyReason ? " · Read-only" : ""}
                        </button>
                      );
                    })}
                  </div>

                  {activePocket?.canInsertNew && !activePocket.readOnlyReason && writable && (
                    <div className="flex w-full items-center gap-1.5 sm:w-auto">
                      <select
                        aria-label={`Item to add to ${activePocket.label}`}
                        value={selectedItem?.id ?? ""}
                        onChange={(e) => setAddItemId(Number(e.target.value))}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs text-slate-800 sm:max-w-[210px] sm:flex-none"
                      >
                        {addOptions.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (!selectedItem) return;
                          const itemId = selectedItem.id;
                          const curPocket = bagCounts[activePocket.id] ?? {};
                          const curQty = curPocket[itemId] ?? 0;
                          const maxTotal = getMaxEditableBagItemTotal(
                            activePocket,
                            curPocket,
                            itemId,
                          );
                          if (maxTotal <= 0) {
                            setError(
                              `"${activePocket.label}" pocket is full (${activePocket.capacity}/${activePocket.capacity} slots).`,
                            );
                            return;
                          }
                          if (curQty >= maxTotal) {
                            setStatusNotice(
                              `${getItemDisplayName(itemId)} is already at the maximum (${maxTotal.toLocaleString()}) in ${activePocket.label}.`,
                            );
                            return;
                          }
                          setError(null);
                          setBagCounts((prev) => {
                            const prevPocket = prev[activePocket.id] ?? {};
                            const prevQty = prevPocket[itemId] ?? 0;
                            const nextQty = clampEditableBagItemTotal(
                              activePocket,
                              prevPocket,
                              itemId,
                              prevQty + 1,
                              0,
                            );
                            if (nextQty <= prevQty) return prev;
                            return {
                              ...prev,
                              [activePocket.id]: {
                                ...prevPocket,
                                [itemId]: nextQty,
                              },
                            };
                          });
                        }}
                        className={`shrink-0 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] cursor-pointer ${FOCUS_RING}`}
                      >
                        + Add to {activePocket.label}
                      </button>
                    </div>
                  )}
                </div>

                {activePocket?.readOnlyReason && (
                  <div
                    role="note"
                    className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                    <span>
                      <strong>{activePocket.label} is read-only:</strong> {activePocket.readOnlyReason} Editing is disabled for this pocket to protect unrecognized save data.
                    </span>
                  </div>
                )}

                {activePocket && !activePocket.canInsertNew && !activePocket.readOnlyReason && (
                  <p className="text-[11px] text-slate-500">
                    {activePocket.insertDisabledReason ?? "You can change quantities of existing stacks in this bag. Obtain new items in-game first."}
                  </p>
                )}

                {activePocket && (() => {
                  const activePocketCounts = bagCounts[activePocket.id] ?? {};
                  const pocketReadOnlyReason = activePocket.readOnlyReason ?? null;
                  return (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {Object.entries(activePocketCounts)
                        .map(([idStr, qty]) => ({ itemId: Number(idStr), qty }))
                        .filter(
                          ({ itemId, qty }) =>
                            qty > 0 || activePocket.items.some((i) => i.itemId === itemId),
                        )
                        .map(({ itemId, qty }) => {
                          const itemName = getItemDisplayName(itemId);
                          const itemSlug = itemMaps.idToSlug[itemId];
                          const origEntry = activePocket.items.find((i) => i.itemId === itemId);
                          const itemReadOnlyReason = origEntry?.readOnlyReason ?? null;
                          const effectiveReadOnlyReason = pocketReadOnlyReason ?? itemReadOnlyReason;
                          const itemMax = getMaxEditableBagItemTotal(
                            activePocket,
                            activePocketCounts,
                            itemId,
                          );
                          const itemStacks = countBagItemSlots(activePocket, itemId, qty);
                          const minVal = !activePocket.canInsertNew && activePocket.id !== "berries" && activePocket.id !== "tms" ? 1 : 0;
                          return (
                            <div
                              key={itemId}
                              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <ItemSprite
                                  itemSlug={itemSlug}
                                  itemName={itemName}
                                  size={24}
                                  reserveSpace
                                />
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-slate-800">
                                    {itemName}
                                  </div>
                                  {itemReadOnlyReason ? (
                                    <div className="truncate text-[10px] leading-tight text-amber-700" title={itemReadOnlyReason}>
                                      {itemReadOnlyReason}
                                    </div>
                                  ) : itemStacks > 1 ? (
                                    <div className="truncate text-[10px] leading-tight text-slate-500">
                                      {itemStacks} slots · max {activePocket.maxQty}/slot
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                              {origEntry?.removable && !pocketReadOnlyReason ? (
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="font-semibold text-slate-900 tabular-nums">×{origEntry.count}</span>
                                  <button
                                    type="button"
                                    disabled={!writable}
                                    aria-pressed={qty === 0}
                                    aria-label={`${qty === 0 ? "Keep" : "Remove"} ${itemName}`}
                                    onClick={() => setBagCounts((prev) => ({
                                      ...prev,
                                      [activePocket.id]: {
                                        ...prev[activePocket.id],
                                        [itemId]: qty === 0 ? origEntry.count : 0,
                                      },
                                    }))}
                                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 disabled:opacity-60"
                                  >
                                    {qty === 0 ? "Keep" : "Remove"}
                                  </button>
                                </div>
                              ) : (
                              <div className="flex shrink-0 items-center gap-1">
                                <span className="text-slate-400">×</span>
                                <input
                                  type="number"
                                  min={minVal}
                                  max={itemMax}
                                  disabled={!writable || Boolean(effectiveReadOnlyReason)}
                                  title={effectiveReadOnlyReason ?? undefined}
                                  value={qty}
                                  onChange={(e) => {
                                    if (effectiveReadOnlyReason) return;
                                    const parsedVal = Number(e.target.value);
                                    const rawNext = Number.isFinite(parsedVal)
                                      ? Math.floor(parsedVal)
                                      : minVal;
                                    setBagCounts((prev) => {
                                      const prevPocket = prev[activePocket.id] ?? {};
                                      const nextQty = clampEditableBagItemTotal(
                                        activePocket,
                                        prevPocket,
                                        itemId,
                                        rawNext,
                                        minVal,
                                      );
                                      return {
                                        ...prev,
                                        [activePocket.id]: {
                                          ...prevPocket,
                                          [itemId]: nextQty,
                                        },
                                      };
                                    });
                                  }}
                                  className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-base sm:text-xs font-semibold text-slate-900 tabular-nums disabled:opacity-60"
                                />
                              </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  );
                })()}
              </>
            )}
          </Card>
        </div>
      )}

      {/* SUB-TAB 3: TRAINER & BADGES */}
      {subTab === "trainer" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card compact={isCompact} title="Trainer Profile" className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-600">
                  Trainer Name (max {snapshot.trainer.maxNameLength})
                </span>
                <input
                  type="text"
                  maxLength={snapshot.trainer.maxNameLength}
                  disabled={!writable}
                  value={activeTrainerName}
                  onChange={(e) =>
                    setTrainerEdit((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-600">Trainer ID / Secret ID</span>
                <input
                  type="text"
                  disabled
                  value={
                    snapshot.trainer.secretId !== null
                      ? `${snapshot.trainer.trainerId} / ${snapshot.trainer.secretId}`
                      : String(snapshot.trainer.trainerId)
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-base sm:text-xs text-slate-500"
                />
              </label>

              {activeTrainerMoney !== null && (
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Money (₽)</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={snapshot.trainer.maxMoney}
                      disabled={!writable}
                      value={activeTrainerMoney}
                      onChange={(e) =>
                        setTrainerEdit((prev) => ({
                          ...prev,
                          money: Math.max(
                            0,
                            Math.min(snapshot.trainer.maxMoney, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() =>
                        setTrainerEdit((prev) => ({ ...prev, money: snapshot.trainer.maxMoney }))
                      }
                      className={`shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    >
                      Max
                    </button>
                  </div>
                </label>
              )}

              {activeTrainerCoins !== null && (
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Game Corner Coins</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={snapshot.trainer.maxCoins}
                      disabled={!writable}
                      value={activeTrainerCoins}
                      onChange={(e) =>
                        setTrainerEdit((prev) => ({
                          ...prev,
                          coins: Math.max(
                            0,
                            Math.min(snapshot.trainer.maxCoins, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() =>
                        setTrainerEdit((prev) => ({ ...prev, coins: snapshot.trainer.maxCoins }))
                      }
                      className={`shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    >
                      Max
                    </button>
                  </div>
                </label>
              )}
            </div>
          </Card>

          <Card
            compact={isCompact}
            title={gen === 7 ? "Island Grand Trial Stamps" : "Gym Badges"}
            headerRight={
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {activeBadges.filter(Boolean).length} / {activeBadges.length} earned
              </span>
            }
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {activeBadges.map((earned, idx) => {
                const matchingLeader =
                  gen === bundle.meta.generation
                    ? (dexIndex.gymLeaders.find((g) => g.trainer.badge_number === idx + 1)?.trainer ??
                      dexIndex.gymLeaders[idx]?.trainer)
                    : undefined;
                const badgeTitle =
                  gen === 7 ? `Grand Trial ${idx + 1}` : `Badge ${idx + 1}`;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!writable}
                    onClick={() => {
                      const next = [...activeBadges];
                      next[idx] = !next[idx];
                      setTrainerEdit((prev) => ({ ...prev, badges: next }));
                    }}
                    className={`rounded-xl border p-2.5 text-left transition cursor-pointer disabled:cursor-not-allowed ${FOCUS_RING} ${
                      earned
                        ? "border-indigo-600 bg-indigo-50/70 text-indigo-950"
                        : "border-slate-200 bg-slate-50/60 text-slate-500 hover:bg-slate-100"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span>{badgeTitle}</span>
                      <Award
                        className={`h-3.5 w-3.5 ${earned ? "text-amber-500" : "text-slate-300"}`}
                        aria-hidden="true"
                      />
                    </div>
                    {matchingLeader && (
                      <div className="mt-0.5 truncate text-[11px] opacity-80">
                        {matchingLeader.name}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {activeKantoBadges && (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">Kanto Badges</span>
                  <span className="text-slate-500 tabular-nums">
                    {activeKantoBadges.filter(Boolean).length} / 8 earned
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {activeKantoBadges.map((earned, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={!writable}
                      onClick={() => {
                        const next = [...activeKantoBadges];
                        next[idx] = !next[idx];
                        setTrainerEdit((prev) => ({ ...prev, kantoBadges: next }));
                      }}
                      className={`rounded-xl border p-2 text-left text-xs font-semibold transition cursor-pointer disabled:cursor-not-allowed ${FOCUS_RING} ${
                        earned
                          ? "border-indigo-600 bg-indigo-50/70 text-indigo-950"
                          : "border-slate-200 bg-slate-50/60 text-slate-500 hover:bg-slate-100"
                      }`}
                    >
                      Kanto #{idx + 1} {earned ? "✓" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {exportModalsEl}
    </div>
  );
});

interface PokemonEditorPanelProps {
  bundle: GameBundle;
  gen: SupportedSaveGeneration;
  writable: boolean;
  eff: {
    mon: EditableSavePokemon;
    edit: PokemonSaveEdit | undefined;
    speciesNationalId: number;
    speciesSlug: string | null;
    speciesEntry: PokemonEntry | null;
    spriteTarget: Pick<PokemonEntry, "id" | "species_slug" | "display_name">;
    displaySpeciesName: string;
    nickname: string;
    level: number;
    exp: number;
    natureIndex: number | null;
    abilityId: number | null;
    abilitySlot: 0 | 1 | null;
    heldItemId: number;
    moveIds: number[];
    ivs: StatSpread;
    evs: StatSpread;
    shiny: boolean;
    friendship: number | null;
    isParty: boolean;
    boxIndex: number | undefined;
  };
  gameHint?: string;
  levelCap: number | null;
  levelCapTrainerName: string | null;
  graveBoxIndex: number;
  graveBoxName: string;
  boxMeta: Array<{ index: number; name: string }>;
  catalogs: {
    heldItems: Array<{ id: number; slug: string; name: string }>;
    moves: Array<{ id: number; slug: string; name: string }>;
    abilities: Array<{ id: number; slug: string; name: string }>;
  };
  maxSpeciesId: number;
  getItemDisplayName: (id: number) => string;
  onUpdateEdit: (updater: (prev: PokemonSaveEdit) => PokemonSaveEdit) => void;
  onTogglePartyDeposit: () => void;
  onMoveToGraveOrRestore: () => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

function PokemonEditorPanel({
  bundle,
  gen,
  gameHint,
  writable,
  eff,
  levelCap,
  levelCapTrainerName,
  graveBoxIndex,
  graveBoxName,
  boxMeta,
  catalogs,
  maxSpeciesId,
  getItemDisplayName,
  onUpdateEdit,
  onTogglePartyDeposit,
  onMoveToGraveOrRestore,
  onOpenTab,
}: PokemonEditorPanelProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const isLab = useIsLab();
  const maxNickLen = gen >= 6 ? 12 : 10;
  const totalEvs = sumEvs(eff.evs);
  const inGrave = !eff.isParty && eff.boxIndex === graveBoxIndex;
  const containerLabel = eff.isParty
    ? "Active Party"
    : inGrave
      ? `Graveyard (${graveBoxName})`
      : (boxMeta[eff.boxIndex ?? 0]?.name ?? `Box ${(eff.boxIndex ?? 0) + 1}`);

  const natSummary =
    eff.natureIndex !== null ? getNatureStatSummary(eff.natureIndex) : { label: "Neutral", up: null, down: null };

  // Build prioritized move list (species learnset first, then all generation moves)
  const { learnsetMoves, otherMoves } = useMemo(() => {
    const ls = eff.speciesEntry?.learnset;
    const learnSlugs = new Set<string>(
      ls
        ? [
            ...ls.level_up.map((m) => m.move),
            ...ls.machine,
            ...ls.tutor,
            ...ls.egg,
          ]
        : [],
    );
    const learn: Array<{ id: number; name: string }> = [];
    const other: Array<{ id: number; name: string }> = [];
    for (const mv of catalogs.moves) {
      if (learnSlugs.has(mv.slug)) learn.push({ id: mv.id, name: mv.name });
      else other.push({ id: mv.id, name: mv.name });
    }
    return { learnsetMoves: learn, otherMoves: other };
  }, [catalogs.moves, eff.speciesEntry]);

  const speciesAbilitySlugs = useMemo(
    () => new Set(eff.speciesEntry?.abilities ?? []),
    [eff.speciesEntry],
  );

  const natureOptions = useMemo(
    () =>
      NATURE_INDEX_TO_SLUG.map((_, idx) => (
        <option key={idx} value={idx}>
          {getNatureStatSummary(idx).label}
        </option>
      )),
    [],
  );

  const heldItemOptions = useMemo(
    () =>
      catalogs.heldItems.map((it) => (
        <option key={it.id} value={it.id}>
          {it.name}
        </option>
      )),
    [catalogs.heldItems],
  );

  const { speciesAbilityOptions, otherAbilityOptions } = useMemo(() => {
    const species: ReactElement[] = [];
    const other: ReactElement[] = [];
    for (const a of catalogs.abilities) {
      const opt = (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      );
      if (speciesAbilitySlugs.has(a.slug)) species.push(opt);
      else other.push(opt);
    }
    return { speciesAbilityOptions: species, otherAbilityOptions: other };
  }, [catalogs.abilities, speciesAbilitySlugs]);

  const learnsetMoveOptions = useMemo(
    () =>
      learnsetMoves.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      )),
    [learnsetMoves],
  );

  const otherMoveOptions = useMemo(
    () =>
      otherMoves.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      )),
    [otherMoves],
  );

  const [previewLevel, setPreviewLevel] = useState<number | null>(null);
  const [previewFriendship, setPreviewFriendship] = useState<number | null>(null);
  const [previewEvs, setPreviewEvs] = useState<Partial<Record<StatKey, number>>>({});

  const handleIvChange = (stat: StatKey, rawVal: number): void => {
    const maxIv = gen <= 2 ? 30 : 31;
    const stepVal = gen <= 2 ? Math.floor(Math.max(0, Math.min(maxIv, rawVal)) / 2) * 2 : Math.max(0, Math.min(31, Math.round(rawVal)));
    const nextIvs: StatSpread = { ...eff.ivs, [stat]: stepVal };
    if (gen <= 2 && (stat === "sp_atk" || stat === "sp_def")) {
      nextIvs.sp_atk = stepVal;
      nextIvs.sp_def = stepVal;
    }
    onUpdateEdit((prev) => ({ ...prev, ivs: nextIvs }));
  };

  const handleEvChange = (stat: StatKey, rawVal: number): void => {
    const clamped = Math.max(0, Math.min(252, Math.round(rawVal)));
    if (gen <= 2) {
      const nextEvs: StatSpread = { ...eff.evs, [stat]: clamped };
      if (stat === "sp_atk" || stat === "sp_def") {
        nextEvs.sp_atk = clamped;
        nextEvs.sp_def = clamped;
      }
      onUpdateEdit((prev) => ({ ...prev, evs: nextEvs }));
      return;
    }
    const others = totalEvs - eff.evs[stat];
    const allowed = Math.min(clamped, Math.max(0, 510 - others));
    onUpdateEdit((prev) => ({ ...prev, evs: { ...eff.evs, [stat]: allowed } }));
  };

  const handleMoveSlotChange = (slotIdx: number, moveId: number): void => {
    const slots: [number, number, number, number] = [
      eff.moveIds[0] ?? 0,
      eff.moveIds[1] ?? 0,
      eff.moveIds[2] ?? 0,
      eff.moveIds[3] ?? 0,
    ];
    slots[slotIdx] = moveId;
    const compacted = slots.filter((id) => id > 0);
    onUpdateEdit((prev) => ({ ...prev, moveIds: compacted }));
  };

  const [evolveMenuOpen, setEvolveMenuOpen] = useState(false);
  const evolveMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEvolveMenuOpen(false);
  }, [eff.mon.slotKey, eff.speciesNationalId]);

  usePopoverDismiss(evolveMenuOpen, evolveMenuRef, () => setEvolveMenuOpen(false));

  const availableEvolutions = useMemo(() => {
    if (!eff.speciesSlug) return [];
    return getNextEvolutions(bundle, eff.speciesSlug).filter(
      (opt) => opt.pokemon.species_id >= 1 && opt.pokemon.species_id <= maxSpeciesId,
    );
  }, [bundle, eff.speciesSlug, maxSpeciesId]);
  // The Gen 6–7 writer refuses species changes on alternate forms (e.g. Alolan forms): it cannot
  // verify that the form index and ability are valid for the evolved species.
  const evolutionBlockedByForm =
    (gen === 6 || gen === 7) && eff.mon.formIndex > 0 && availableEvolutions.length > 0;
  const nextEvolutions = evolutionBlockedByForm ? [] : availableEvolutions;

  const handleEvolveTo = (target: PokemonEntry): void => {
    setEvolveMenuOpen(false);
    const prevSpecies = eff.speciesEntry;
    const prevName = prevSpecies?.display_name ?? "";
    const curNick = eff.nickname.trim();
    const matchesPreEvoName =
      curNick.length > 0 &&
      prevName.length > 0 &&
      curNick.toLowerCase() === prevName.toLowerCase();
    const isAllCaps = matchesPreEvoName && curNick === curNick.toUpperCase();
    const nextNick = matchesPreEvoName
      ? (isAllCaps ? target.display_name.toUpperCase() : target.display_name).slice(0, maxNickLen)
      : undefined;

    let nextAbilityId: number | undefined;
    if (gen >= 4 && target.abilities.length > 0) {
      let slotIdx = eff.abilitySlot ?? 0;
      if (prevSpecies && eff.abilityId != null) {
        const curAbSlug = getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId];
        const foundIdx = curAbSlug ? prevSpecies.abilities.indexOf(curAbSlug) : -1;
        if (foundIdx >= 0) slotIdx = foundIdx as 0 | 1;
      }
      const targetAbSlug = target.abilities[slotIdx] ?? target.abilities[0];
      const mappedId = targetAbSlug ? SLUG_TO_ABILITY_ID[targetAbSlug] : undefined;
      if (
        mappedId !== undefined &&
        ((gen !== 6 && gen !== 7) || catalogs.abilities.some((a) => a.id === mappedId))
      ) {
        nextAbilityId = mappedId;
      }
    }

    onUpdateEdit((prev) => {
      const next: PokemonSaveEdit = {
        ...prev,
        speciesId: target.species_id,
        ...(nextNick !== undefined ? { nickname: nextNick } : {}),
        ...(nextAbilityId !== undefined ? { abilityId: nextAbilityId } : {}),
      };
      if (prev.exp !== undefined && prev.level !== undefined) {
        const prevRate = prevSpecies?.growth_rate ?? "medium";
        const nextRate = target.growth_rate ?? "medium";
        if (prevRate !== nextRate) {
          next.exp = prev.exp === edgeExpForLevel(prev.level, prevRate)
            ? edgeExpForLevel(prev.level, nextRate)
            : expForLevel(prev.level, nextRate);
        }
      }
      return next;
    });
  };

  const growthRate = eff.speciesEntry?.growth_rate ?? "medium";
  const clampedCap = levelCap !== null ? Math.max(1, Math.min(100, Math.round(levelCap))) : null;
  const edgedCapExp = clampedCap !== null ? edgeExpForLevel(clampedCap, growthRate) : null;
  const isAlreadyEdgedAtCap = clampedCap !== null && eff.level === clampedCap && eff.exp === edgedCapExp;
  const handleEdgeCap = (): void => {
    if (clampedCap === null || edgedCapExp === null) return;
    onUpdateEdit((prev) => ({ ...prev, level: clampedCap, exp: edgedCapExp }));
  };
  const setManualLevel = (rawLevel: number): void => {
    const nextLv = Math.max(1, Math.min(100, Math.round(rawLevel) || 1));
    onUpdateEdit((prev) => {
      const { exp: _dropExp, ...rest } = prev;
      return { ...rest, level: nextLv };
    });
  };

  if (isLab) {
    const singleEvo = nextEvolutions.length === 1 ? nextEvolutions[0] : null;
    const singleEvoCondText = singleEvo ? formatEvolutionConditions(singleEvo.conditions) : "";
    const singleEvoTitle = singleEvo
      ? singleEvoCondText
        ? `Evolve into ${singleEvo.pokemon.display_name} (${singleEvoCondText})`
        : `Evolve into ${singleEvo.pokemon.display_name}`
      : undefined;

    return (
      <Card compact={isCompact} className="space-y-4">
        {/* Specimen Header with single-line non-wrapping quick actions (Deposit/Grave omitted in Lab) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ce-border)] pb-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              disabled={!eff.speciesSlug}
              onClick={() =>
                eff.speciesSlug &&
                onOpenTab("pokemon", eff.speciesSlug, eff.displaySpeciesName)
              }
              title={
                eff.speciesSlug
                  ? `View ${eff.displaySpeciesName} Pokédex entry`
                  : eff.displaySpeciesName
              }
              className={`ce-well flex h-14 w-14 shrink-0 items-center justify-center rounded-xl transition ${
                eff.speciesSlug ? "cursor-pointer hover:border-[var(--ce-accent)]" : ""
              } ${FOCUS_RING}`}
            >
              <PokemonSprite meta={bundle.meta} pokemon={eff.spriteTarget} size={50} />
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-base font-extrabold tracking-tight text-[var(--ce-text)]">
                  {eff.nickname || eff.displaySpeciesName}
                </h2>
                <span className="text-xs font-medium text-[var(--ce-text-muted)] tabular-nums">
                  {eff.displaySpeciesName} · #{eff.speciesNationalId}
                </span>
                {eff.speciesEntry?.types.map((t) => (
                  <TypeBadge key={t} type={t} />
                ))}
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ce-text-muted)]">
                {containerLabel} ·{" "}
                <span className="font-mono">
                  {gen <= 2
                    ? `DV 0x${eff.mon.pid.toString(16).toUpperCase().padStart(4, "0")}`
                    : `PID 0x${(eff.mon.pid >>> 0).toString(16).toUpperCase().padStart(8, "0")}`}
                </span>{" "}
                · OTID <span className="tabular-nums">{eff.mon.otid & 0xffff}</span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
            {singleEvo && (
              <HoverTooltip
                heading={`Evolve into ${singleEvo.pokemon.display_name}`}
                text={singleEvoCondText || "Updates species (and matching nickname/ability)."}
                className="shrink-0"
              >
                <button
                  type="button"
                  disabled={!writable}
                  onClick={() => handleEvolveTo(singleEvo.pokemon)}
                  title={singleEvoTitle}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200 ${FOCUS_RING}`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Evolve</span>
                </button>
              </HoverTooltip>
            )}
            {nextEvolutions.length > 1 && (
              <div ref={evolveMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  disabled={!writable}
                  aria-expanded={evolveMenuOpen}
                  aria-haspopup="menu"
                  title="Choose evolution target"
                  onClick={() => setEvolveMenuOpen((o) => !o)}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200 ${FOCUS_RING}`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Evolve</span>
                </button>
                {evolveMenuOpen && (
                  <div role="menu" className="ce-floating absolute right-0 z-30 mt-1.5 w-56 overflow-hidden py-1">
                    <div className="px-3 py-1.5 text-[10px] font-semibold tracking-wider text-[var(--ce-text-muted)] uppercase">
                      Choose Evolution
                    </div>
                    {nextEvolutions.map((opt) => (
                      <button
                        key={opt.slug}
                        type="button"
                        role="menuitem"
                        onClick={() => handleEvolveTo(opt.pokemon)}
                        className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left text-xs text-[var(--ce-text)] transition hover:bg-[var(--ce-well)]"
                      >
                        <PokemonSprite meta={bundle.meta} pokemon={opt.pokemon} size={24} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">{opt.pokemon.display_name}</div>
                          {opt.conditions.length > 0 && (
                            <div className="truncate text-[10px] text-[var(--ce-text-muted)]">
                              {formatEvolutionConditions(opt.conditions)}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {levelCap !== null && (
              <button
                type="button"
                disabled={!writable || isAlreadyEdgedAtCap}
                onClick={handleEdgeCap}
                title={
                  levelCapTrainerName
                    ? `Edge EXP to 1 short of Lv ${(clampedCap ?? levelCap) + 1} (${levelCapTrainerName}'s cap)`
                    : `Edge EXP to 1 short of Lv ${(clampedCap ?? levelCap) + 1}`
                }
                className={`shrink-0 cursor-pointer rounded-lg border border-[var(--ce-accent-border)] bg-[var(--ce-accent-soft)] px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-[var(--ce-accent-text)] tabular-nums transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
              >
                Edge Cap ({levelCap})
              </button>
            )}

            {gen >= 2 && (
              <button
                type="button"
                disabled={!writable}
                onClick={() => onUpdateEdit((prev) => ({ ...prev, shiny: !eff.shiny }))}
                className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING} ${
                  eff.shiny
                    ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200"
                    : "ce-btn-secondary"
                }`}
              >
                ★ {eff.shiny ? "Shiny" : "Normal"}
              </button>
            )}
          </div>
        </div>

        {evolutionBlockedByForm && (
          <p className="text-[11px] text-[var(--ce-text-muted)]">
            Alternate forms can&apos;t be evolved here — evolve this Pokémon in-game.
          </p>
        )}

        {/* 2-Column Non-Scrolling Specimen Desk (6/6 split at lg+, stacked on mobile) */}
        <div className="grid grid-cols-1 gap-5 text-xs lg:grid-cols-12">
          {/* Left Column (6/12): Identity, Level, Nature, Held Item, Ability, Friendship, 4-slot Moveset */}
          <div className="min-w-0 space-y-3.5 lg:col-span-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-medium text-[var(--ce-text-muted)]">Nickname (max {maxNickLen})</span>
                <input
                  type="text"
                  maxLength={maxNickLen}
                  disabled={!writable}
                  value={eff.nickname}
                  onChange={(e) => onUpdateEdit((prev) => ({ ...prev, nickname: e.target.value }))}
                  className="ce-input px-2.5 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                />
              </label>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="save-ed-level" className="font-medium text-[var(--ce-text-muted)]">
                    Level
                  </label>
                  <input
                    id="save-ed-level"
                    type="number"
                    min={1}
                    max={100}
                    disabled={!writable}
                    value={previewLevel ?? eff.level}
                    onChange={(e) => setManualLevel(Number(e.target.value))}
                    className="ce-input w-16 px-1.5 py-0.5 text-right text-base font-bold tabular-nums sm:text-xs"
                  />
                </div>
                <BufferedRangeSlider
                  min={1}
                  max={100}
                  disabled={!writable}
                  value={eff.level}
                  onPreview={setPreviewLevel}
                  onCommit={setManualLevel}
                  className="w-full accent-[var(--ce-accent)]"
                />
              </div>

              <label className="space-y-1">
                <span className="font-medium text-[var(--ce-text-muted)]">Nature</span>
                {gen <= 2 ? (
                  <input type="text" disabled value="None (Gen 1–2)" className="ce-well px-2.5 py-1.5 text-xs text-[var(--ce-text-muted)]" />
                ) : (
                  <select
                    disabled={!writable}
                    value={eff.natureIndex ?? 0}
                    onChange={(e) => onUpdateEdit((prev) => ({ ...prev, natureIndex: Number(e.target.value) }))}
                    className="ce-input px-2 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                  >
                    {natureOptions}
                  </select>
                )}
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[var(--ce-text-muted)]">Held Item</span>
                {gen === 1 ? (
                  <input type="text" disabled value="None (Gen 1)" className="ce-well px-2.5 py-1.5 text-xs text-[var(--ce-text-muted)]" />
                ) : (
                  <select
                    disabled={!writable || isMail(gen, eff.heldItemId)}
                    value={eff.heldItemId}
                    onChange={(e) => onUpdateEdit((prev) => ({ ...prev, heldItemId: Number(e.target.value) }))}
                    className="ce-input px-2 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                  >
                    <option value={0}>None</option>
                    {eff.mon.heldItemId > 0 && !catalogs.heldItems.some((i) => i.id === eff.mon.heldItemId) && (
                      <option value={eff.mon.heldItemId}>{getItemDisplayName(eff.mon.heldItemId)}</option>
                    )}
                    {heldItemOptions}
                  </select>
                )}
                {isMail(gen, eff.heldItemId) && <span className="block text-[11px] text-amber-700 dark:text-amber-300">Take Mail in-game to change this item.</span>}
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[var(--ce-text-muted)]">Ability</span>
                {gen <= 2 ? (
                  <input type="text" disabled value="None (Gen 1–2)" className="ce-well px-2.5 py-1.5 text-base text-[var(--ce-text-muted)] sm:text-xs" />
                ) : gen === 3 && eff.abilityId == null ? (
                  <select
                    disabled={!writable}
                    value={eff.abilitySlot ?? 0}
                    onChange={(e) => onUpdateEdit((prev) => ({ ...prev, abilitySlot: Number(e.target.value) as 0 | 1 }))}
                    className="ce-input px-2 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                  >
                    {[0, 1].map((slot) => {
                      const slug = eff.speciesEntry?.abilities[slot] ?? eff.speciesEntry?.abilities[0];
                      const label = slug
                        ? `${bundle.abilities[slug]?.name ?? titleCaseSlug(slug)} (Slot ${slot + 1})`
                        : `Ability Slot ${slot + 1}`;
                      return (
                        <option key={slot} value={slot}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <select
                    disabled={!writable}
                    value={eff.abilityId ?? ""}
                    onChange={(e) => onUpdateEdit((prev) => ({ ...prev, abilityId: e.target.value ? Number(e.target.value) : null }))}
                    className="ce-input px-2 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                  >
                    {eff.abilityId != null && eff.abilityId > 0 && !catalogs.abilities.some((a) => a.id === eff.abilityId) && (
                      <option value={eff.abilityId}>
                        {getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]
                          ? (bundle.abilities[getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]]?.name ??
                            titleCaseSlug(getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]))
                          : `Ability #${eff.abilityId}`}
                      </option>
                    )}
                    {speciesAbilityOptions.length > 0 && (
                      <optgroup label="Species Abilities">{speciesAbilityOptions}</optgroup>
                    )}
                    <optgroup label="All Abilities">{otherAbilityOptions}</optgroup>
                  </select>
                )}
              </label>

              {gen >= 2 && eff.friendship !== null && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--ce-text-muted)]">Friendship</span>
                    <span className="font-semibold text-[var(--ce-text)] tabular-nums">
                      {previewFriendship ?? eff.friendship} / 255
                    </span>
                  </div>
                  <BufferedRangeSlider
                    min={0}
                    max={255}
                    disabled={!writable}
                    value={eff.friendship}
                    onPreview={setPreviewFriendship}
                    onCommit={(next) => onUpdateEdit((prev) => ({ ...prev, friendship: next }))}
                    className="w-full accent-[var(--ce-accent)]"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5 border-t border-[var(--ce-border)] pt-3">
              <span className="block font-semibold text-[var(--ce-text)]">Moveset (4 slots)</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map((slotIdx) => {
                  const curMoveId = eff.moveIds[slotIdx] ?? 0;
                  const curMoveKnown =
                    curMoveId === 0 ||
                    learnsetMoves.some((m) => m.id === curMoveId) ||
                    otherMoves.some((m) => m.id === curMoveId);
                  return (
                    <select
                      key={slotIdx}
                      aria-label={`Move slot ${slotIdx + 1}`}
                      disabled={!writable}
                      value={curMoveId}
                      onChange={(e) => handleMoveSlotChange(slotIdx, Number(e.target.value))}
                      className="ce-input px-2.5 py-1.5 text-base font-medium sm:text-xs disabled:opacity-60"
                    >
                      <option value={0}>— Empty —</option>
                      {!curMoveKnown && (
                        <option value={curMoveId}>
                          {getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]
                            ? (bundle.moves[getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]]?.name ??
                              titleCaseSlug(getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]))
                            : `Move #${curMoveId}`}
                        </option>
                      )}
                      {learnsetMoveOptions.length > 0 && (
                        <optgroup label="Species Learnset">{learnsetMoveOptions}</optgroup>
                      )}
                      <optgroup label="All Moves">{otherMoveOptions}</optgroup>
                    </select>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column (6/12): IVs, EVs, EV Budget Meter, Presets, and Calculated Final Stats */}
          <div className="min-w-0 space-y-2.5 border-t border-[var(--ce-border)] pt-3 lg:col-span-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[var(--ce-text)]">
                {gen <= 2 ? "DVs (IVs) & Stat EXP" : "IVs & EVs"}
              </span>
              {gen >= 3 ? (
                <span className="text-[var(--ce-text-muted)] tabular-nums">
                  EV Total:{" "}
                  <strong className={totalEvs >= 510 ? "text-amber-700 dark:text-amber-300" : "text-[var(--ce-text)]"}>
                    {totalEvs}
                  </strong>{" "}
                  / 510
                </span>
              ) : (
                <span className="text-[11px] text-[var(--ce-text-muted)]">Even DVs (0–30)</span>
              )}
            </div>

            {gen >= 3 && (
              <div className="ce-well h-1.5 w-full overflow-hidden rounded-full">
                <div
                  className="h-full bg-[var(--ce-accent)] transition-all"
                  style={{ width: `${Math.min(100, (totalEvs / 510) * 100)}%` }}
                />
              </div>
            )}

            {writable && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const maxIv = gen <= 2 ? 30 : 31;
                    onUpdateEdit((prev) => ({
                      ...prev,
                      ivs: { hp: maxIv, attack: maxIv, defense: maxIv, sp_atk: maxIv, sp_def: maxIv, speed: maxIv },
                    }));
                  }}
                  className={`ce-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-medium ${FOCUS_RING}`}
                >
                  {gen <= 2 ? "Max DVs (30)" : "31 IVs"}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateEdit((prev) => ({ ...prev, evs: { hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 } }))}
                  className={`ce-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-medium ${FOCUS_RING}`}
                >
                  252 Atk/Spe
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateEdit((prev) => ({ ...prev, evs: { hp: 4, attack: 0, defense: 0, sp_atk: 252, sp_def: gen <= 2 ? 252 : 0, speed: 252 } }))}
                  className={`ce-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-medium ${FOCUS_RING}`}
                >
                  252 SpA/Spe
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateEdit((prev) => ({ ...prev, evs: { hp: 252, attack: 0, defense: 128, sp_atk: 0, sp_def: 128, speed: 0 } }))}
                  className={`ce-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-medium ${FOCUS_RING}`}
                >
                  252 HP/Bulk
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateEdit((prev) => ({ ...prev, evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 } }))}
                  className={`ce-btn-secondary cursor-pointer px-2 py-0.5 text-[11px] font-medium ${FOCUS_RING}`}
                >
                  Clear EVs
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--ce-border)] text-left text-[var(--ce-text-muted)]">
                    <th className="py-1.5 pr-1.5 font-medium">Stat</th>
                    <th className="py-1.5 px-1.5 text-right font-medium">Base</th>
                    <th className="py-1.5 px-1.5 font-medium">IV</th>
                    <th className="py-1.5 px-1.5 font-medium">EV</th>
                    <th className="py-1.5 pl-1.5 text-right font-medium">Final</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ce-border)]">
                  {STAT_KEYS.map((stat) => {
                    const isUp = natSummary.up === stat;
                    const isDown = natSummary.down === stat;
                    const finalStat = computeDisplayStat(
                      gen,
                      eff.speciesEntry?.base_stats,
                      eff.ivs,
                      eff.evs,
                      eff.level,
                      eff.natureIndex,
                      stat,
                      eff.mon.speciesNationalId,
                    );
                    const gen12DerivedHpIv = gen <= 2 && stat === "hp";
                    return (
                      <tr key={stat}>
                        <td
                          className={`py-1.5 pr-1.5 font-semibold whitespace-nowrap ${
                            isUp
                              ? "text-emerald-700 dark:text-emerald-300"
                              : isDown
                                ? "text-rose-700 dark:text-rose-300"
                                : "text-[var(--ce-text)]"
                          }`}
                        >
                          {STAT_SHORT_LABELS[stat]}
                          {isUp ? " +" : isDown ? " −" : ""}
                        </td>
                        <td className="py-1.5 px-1.5 text-right text-[var(--ce-text-muted)] tabular-nums">
                          {eff.speciesEntry?.base_stats[stat] ?? "—"}
                        </td>
                        <td className="py-1.5 px-1.5">
                          <input
                            type="number"
                            min={0}
                            max={gen <= 2 ? 30 : 31}
                            step={gen <= 2 ? 2 : 1}
                            disabled={!writable || gen12DerivedHpIv}
                            title={
                              gen12DerivedHpIv
                                ? "In Gen 1–2, HP DV is derived from the lowest bit of Atk/Def/Spe/Spc DVs"
                                : undefined
                            }
                            value={eff.ivs[stat]}
                            onChange={(e) => handleIvChange(stat, Number(e.target.value))}
                            className="ce-input w-14 px-1.5 py-1 text-base font-medium tabular-nums disabled:opacity-50 sm:text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-1.5">
                          <div className="flex items-center gap-1.5">
                            <BufferedRangeSlider
                              min={0}
                              max={252}
                              step={4}
                              disabled={!writable}
                              value={eff.evs[stat]}
                              onPreview={(next) =>
                                setPreviewEvs((prev) => {
                                  if (next === null) {
                                    if (!(stat in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[stat];
                                    return copy;
                                  }
                                  return { ...prev, [stat]: next };
                                })
                              }
                              onCommit={(next) => handleEvChange(stat, next)}
                              className="w-16 accent-[var(--ce-accent)] sm:w-20"
                            />
                            <input
                              type="number"
                              min={0}
                              max={252}
                              disabled={!writable}
                              value={previewEvs[stat] ?? eff.evs[stat]}
                              onChange={(e) => handleEvChange(stat, Number(e.target.value))}
                              className="ce-input w-14 px-1.5 py-1 text-base font-medium tabular-nums disabled:opacity-50 sm:text-xs"
                            />
                          </div>
                        </td>
                        <td className="py-1.5 pl-1.5 text-right font-bold text-[var(--ce-text)] tabular-nums">
                          {finalStat ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card compact={isCompact} className="space-y-5">
      {/* Header with prominent Pokémon Sprite */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            disabled={!eff.speciesSlug}
            onClick={() =>
              eff.speciesSlug &&
              onOpenTab("pokemon", eff.speciesSlug, eff.displaySpeciesName)
            }
            title={
              eff.speciesSlug
                ? `View ${eff.displaySpeciesName} Pokédex entry`
                : eff.displaySpeciesName
            }
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 shadow-2xs transition ${
              eff.speciesSlug ? "hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer" : ""
            } ${FOCUS_RING}`}
          >
            <PokemonSprite
              meta={bundle.meta}
              pokemon={eff.spriteTarget}
              size={56}
            />
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-lg font-extrabold tracking-tight text-slate-900">
                {eff.nickname || eff.displaySpeciesName}
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {eff.displaySpeciesName} · #{eff.speciesNationalId}
              </span>
              {eff.speciesEntry?.types.map((t) => (
                <TypeBadge key={t} type={t} />
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {containerLabel} ·{" "}
              <span className="font-mono">
                {gen <= 2
                  ? `DV 0x${eff.mon.pid.toString(16).toUpperCase().padStart(4, "0")}`
                  : `PID 0x${(eff.mon.pid >>> 0).toString(16).toUpperCase().padStart(8, "0")}`}
              </span>{" "}
              · OTID {eff.mon.otid & 0xffff}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {evolutionBlockedByForm && (
            <span className="text-[11px] text-slate-500">
              Alternate forms can't be evolved here — evolve this Pokémon in-game.
            </span>
          )}
          {nextEvolutions.length === 1 && (
            <button
              type="button"
              disabled={!writable}
              onClick={() => handleEvolveTo(nextEvolutions[0].pokemon)}
              title={
                nextEvolutions[0].conditions.length > 0
                  ? `Evolve into ${nextEvolutions[0].pokemon.display_name} (${formatEvolutionConditions(nextEvolutions[0].conditions)})`
                  : `Evolve into ${nextEvolutions[0].pokemon.display_name}`
              }
              className={`inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Evolve → {nextEvolutions[0].pokemon.display_name}</span>
            </button>
          )}
          {nextEvolutions.length > 1 && (
            <div ref={evolveMenuRef} className="relative">
              <button
                type="button"
                disabled={!writable}
                aria-expanded={evolveMenuOpen}
                aria-haspopup="menu"
                onClick={() => setEvolveMenuOpen((o) => !o)}
                className={`inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Evolve</span>
              </button>
              {evolveMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-1.5 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
                >
                  <div className="px-3 py-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Choose Evolution
                  </div>
                  {nextEvolutions.map((opt) => (
                    <button
                      key={opt.slug}
                      type="button"
                      role="menuitem"
                      onClick={() => handleEvolveTo(opt.pokemon)}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left text-xs text-slate-700 transition hover:bg-amber-50 hover:text-slate-900"
                    >
                      <PokemonSprite meta={bundle.meta} pokemon={opt.pokemon} size={24} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{opt.pokemon.display_name}</div>
                        {opt.conditions.length > 0 && (
                          <div className="truncate text-[10px] text-slate-500">
                            {formatEvolutionConditions(opt.conditions)}
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {levelCap !== null && (
            <button
              type="button"
              disabled={!writable || isAlreadyEdgedAtCap}
              onClick={handleEdgeCap}
              title={
                levelCapTrainerName
                  ? `Edge EXP to 1 short of Lv ${(clampedCap ?? levelCap) + 1} (${levelCapTrainerName}'s cap)`
                  : `Edge EXP to 1 short of Lv ${(clampedCap ?? levelCap) + 1}`
              }
              className={`rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Edge Cap (Lv {levelCap})
            </button>
          )}

          {gen >= 2 && (
            <button
              type="button"
              disabled={!writable}
              onClick={() => onUpdateEdit((prev) => ({ ...prev, shiny: !eff.shiny }))}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING} ${
                eff.shiny
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              ★ {eff.shiny ? "Shiny" : "Normal"}
            </button>
          )}

          <button
            type="button"
            disabled={!writable}
            onClick={onTogglePartyDeposit}
            className={`rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
          >
            {eff.isParty ? "Deposit to Box" : "Move to Party"}
          </button>

          <button
            type="button"
            disabled={!writable}
            onClick={onMoveToGraveOrRestore}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING} ${
              inGrave
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
            }`}
          >
            <Skull className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{inGrave ? "Restore to Box" : "Move to Grave"}</span>
          </button>
        </div>
      </div>

      {/* Core Fields: Nickname, Level, Nature, Held Item */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <label className="space-y-1">
          <span className="font-medium text-slate-600">Nickname (max {maxNickLen})</span>
          <input
            type="text"
            maxLength={maxNickLen}
            disabled={!writable}
            value={eff.nickname}
            onChange={(e) => onUpdateEdit((prev) => ({ ...prev, nickname: e.target.value }))}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
          />
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="save-ed-level" className="font-medium text-slate-600">
              Level
            </label>
            <input
              id="save-ed-level"
              type="number"
              min={1}
              max={100}
              disabled={!writable}
              value={previewLevel ?? eff.level}
              onChange={(e) => setManualLevel(Number(e.target.value))}
              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-right text-base sm:text-xs font-bold text-slate-900 tabular-nums"
            />
          </div>
          <BufferedRangeSlider
            min={1}
            max={100}
            disabled={!writable}
            value={eff.level}
            onPreview={setPreviewLevel}
            onCommit={setManualLevel}
            className="w-full accent-indigo-600"
          />
        </div>

        <label className="space-y-1">
          <span className="font-medium text-slate-600">Nature</span>
          {gen <= 2 ? (
            <input
              type="text"
              disabled
              value="None (Gen 1–2)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400"
            />
          ) : (
            <select
              disabled={!writable}
              value={eff.natureIndex ?? 0}
              onChange={(e) =>
                onUpdateEdit((prev) => ({ ...prev, natureIndex: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
            >
              {natureOptions}
            </select>
          )}
        </label>

        <label className="space-y-1">
          <span className="font-medium text-slate-600">Held Item</span>
          {gen === 1 ? (
            <input
              type="text"
              disabled
              value="None (Gen 1)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400"
            />
          ) : (
            <select
              disabled={!writable || isMail(gen, eff.heldItemId)}
              value={eff.heldItemId}
              onChange={(e) =>
                onUpdateEdit((prev) => ({ ...prev, heldItemId: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
            >
              <option value={0}>None</option>
              {/* Keep the save's own item selectable after trying another one. */}
              {eff.mon.heldItemId > 0 &&
                !catalogs.heldItems.some((i) => i.id === eff.mon.heldItemId) && (
                  <option value={eff.mon.heldItemId}>
                    {getItemDisplayName(eff.mon.heldItemId)}
                  </option>
                )}
              {heldItemOptions}
            </select>
          )}
          {isMail(gen, eff.heldItemId) && <span className="block">Take Mail in-game to change this item.</span>}
        </label>
      </div>

      {/* Ability, Friendship, and 4 Moves */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-12 text-xs">
        <div className="space-y-3 md:col-span-4">
          <label className="block space-y-1">
            <span className="font-medium text-slate-600">Ability</span>
            {gen <= 2 ? (
              <input
                type="text"
                disabled
                value="None (Gen 1–2)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-base sm:text-xs text-slate-400"
              />
            ) : gen === 3 && eff.abilityId == null ? (
              <select
                disabled={!writable}
                value={eff.abilitySlot ?? 0}
                onChange={(e) =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    abilitySlot: Number(e.target.value) as 0 | 1,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
              >
                {[0, 1].map((slot) => {
                  const slug = eff.speciesEntry?.abilities[slot] ?? eff.speciesEntry?.abilities[0];
                  const label = slug
                    ? `${bundle.abilities[slug]?.name ?? titleCaseSlug(slug)} (Slot ${slot + 1})`
                    : `Ability Slot ${slot + 1}`;
                  return (
                    <option key={slot} value={slot}>
                      {label}
                    </option>
                  );
                })}
              </select>
            ) : (
              <select
                disabled={!writable}
                value={eff.abilityId ?? ""}
                onChange={(e) =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    abilityId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
              >
                {eff.abilityId != null &&
                  eff.abilityId > 0 &&
                  !catalogs.abilities.some((a) => a.id === eff.abilityId) && (
                    <option value={eff.abilityId}>
                      {getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]
                        ? (bundle.abilities[getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]]?.name ??
                          titleCaseSlug(getAbilityIdToSlugMap(gen, gameHint)[eff.abilityId]))
                        : `Ability #${eff.abilityId}`}
                    </option>
                  )}
                {speciesAbilityOptions.length > 0 && (
                  <optgroup label="Species Abilities">{speciesAbilityOptions}</optgroup>
                )}
                <optgroup label="All Abilities">{otherAbilityOptions}</optgroup>
              </select>
            )}
          </label>

          {gen >= 2 && eff.friendship !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-600">Friendship</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {previewFriendship ?? eff.friendship} / 255
                </span>
              </div>
              <BufferedRangeSlider
                min={0}
                max={255}
                disabled={!writable}
                value={eff.friendship}
                onPreview={setPreviewFriendship}
                onCommit={(next) => onUpdateEdit((prev) => ({ ...prev, friendship: next }))}
                className="w-full accent-indigo-600"
              />
            </div>
          )}
        </div>

        <div className="space-y-1 md:col-span-8">
          <span className="block font-medium text-slate-600">Moveset (4 slots)</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map((slotIdx) => {
              const curMoveId = eff.moveIds[slotIdx] ?? 0;
              const curMoveKnown =
                curMoveId === 0 ||
                learnsetMoves.some((m) => m.id === curMoveId) ||
                otherMoves.some((m) => m.id === curMoveId);
              return (
                <select
                  key={slotIdx}
                  aria-label={`Move slot ${slotIdx + 1}`}
                  disabled={!writable}
                  value={curMoveId}
                  onChange={(e) => handleMoveSlotChange(slotIdx, Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-medium text-slate-900 disabled:opacity-60"
                >
                  <option value={0}>— Empty —</option>
                  {!curMoveKnown && (
                    <option value={curMoveId}>
                      {getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]
                        ? (bundle.moves[getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]]?.name ??
                          titleCaseSlug(getMoveIdToSlugMap(gen, bundle.meta.id, gameHint)[curMoveId]))
                        : `Move #${curMoveId}`}
                    </option>
                  )}
                  {learnsetMoveOptions.length > 0 && (
                    <optgroup label="Species Learnset">{learnsetMoveOptions}</optgroup>
                  )}
                  <optgroup label="All Moves">{otherMoveOptions}</optgroup>
                </select>
              );
            })}
          </div>
        </div>
      </div>

      {/* IVs, EVs & Live Calculated Stats */}
      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-900">
              {gen <= 2 ? "DVs (IVs) & Stat EXP" : "IVs & EVs"}
            </span>
            {gen >= 3 ? (
              <span className="text-slate-500 tabular-nums">
                EV Total:{" "}
                <strong className={totalEvs >= 510 ? "text-amber-700" : "text-slate-900"}>
                  {totalEvs}
                </strong>{" "}
                / 510
              </span>
            ) : (
              <span className="text-[11px] text-slate-500">
                Gen {gen} DVs map to even IVs (0–30); Special links SpA &amp; SpD
              </span>
            )}
          </div>

          {writable && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const maxIv = gen <= 2 ? 30 : 31;
                  onUpdateEdit((prev) => ({
                    ...prev,
                    ivs: {
                      hp: maxIv,
                      attack: maxIv,
                      defense: maxIv,
                      sp_atk: maxIv,
                      sp_def: maxIv,
                      speed: maxIv,
                    },
                  }));
                }}
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                {gen <= 2 ? "Max DVs (30)" : "31 IVs"}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 Atk/Spe
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: {
                      hp: 4,
                      attack: 0,
                      defense: 0,
                      sp_atk: 252,
                      sp_def: gen <= 2 ? 252 : 0,
                      speed: 252,
                    },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 SpA/Spe
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 252, attack: 0, defense: 128, sp_atk: 0, sp_def: 128, speed: 0 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 HP/Bulk
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                Clear EVs
              </button>
            </div>
          )}
        </div>

        {gen >= 3 && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full bg-[var(--ce-accent)] transition-all"
              style={{ width: `${Math.min(100, (totalEvs / 510) * 100)}%` }}
            />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-1.5 pr-2 font-medium">Stat</th>
                <th className="py-1.5 px-2 text-right font-medium">Base</th>
                <th className="py-1.5 px-2 font-medium">
                  {gen <= 2 ? "IV (0–30 even)" : "IV (0–31)"}
                </th>
                <th className="py-1.5 px-2 font-medium">EV (0–252)</th>
                <th className="py-1.5 pl-2 text-right font-medium">Final</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STAT_KEYS.map((stat) => {
                const isUp = natSummary.up === stat;
                const isDown = natSummary.down === stat;
                const finalStat = computeDisplayStat(
                  gen,
                  eff.speciesEntry?.base_stats,
                  eff.ivs,
                  eff.evs,
                  eff.level,
                  eff.natureIndex,
                  stat,
                  eff.mon.speciesNationalId,
                );
                const gen12DerivedHpIv = gen <= 2 && stat === "hp";
                return (
                  <tr key={stat}>
                    <td
                      className={`py-1.5 pr-2 font-semibold ${
                        isUp
                          ? "text-emerald-700"
                          : isDown
                            ? "text-rose-700"
                            : "text-slate-800"
                      }`}
                    >
                      {STAT_SHORT_LABELS[stat]}
                      {isUp ? " +" : isDown ? " −" : ""}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-500 tabular-nums">
                      {eff.speciesEntry?.base_stats[stat] ?? "—"}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        max={gen <= 2 ? 30 : 31}
                        step={gen <= 2 ? 2 : 1}
                        disabled={!writable || gen12DerivedHpIv}
                        title={
                          gen12DerivedHpIv
                            ? "In Gen 1–2, HP DV is derived from the lowest bit of Atk/Def/Spe/Spc DVs"
                            : undefined
                        }
                        value={eff.ivs[stat]}
                        onChange={(e) => handleIvChange(stat, Number(e.target.value))}
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-xs font-medium text-slate-900 tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-2">
                        <BufferedRangeSlider
                          min={0}
                          max={252}
                          step={4}
                          disabled={!writable}
                          value={eff.evs[stat]}
                          onPreview={(next) =>
                            setPreviewEvs((prev) => {
                              if (next === null) {
                                if (!(stat in prev)) return prev;
                                const copy = { ...prev };
                                delete copy[stat];
                                return copy;
                              }
                              return { ...prev, [stat]: next };
                            })
                          }
                          onCommit={(next) => handleEvChange(stat, next)}
                          className="w-24 sm:w-32 accent-indigo-600"
                        />
                        <input
                          type="number"
                          min={0}
                          max={252}
                          disabled={!writable}
                          value={previewEvs[stat] ?? eff.evs[stat]}
                          onChange={(e) => handleEvChange(stat, Number(e.target.value))}
                          className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                        />
                      </div>
                    </td>
                    <td className="py-1.5 pl-2 text-right font-bold text-slate-900 tabular-nums">
                      {finalStat ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
