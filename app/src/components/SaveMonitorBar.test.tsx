import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import type { PendingMonitorCandidate } from "../hooks/useSaveMonitor";
import { SettingsProvider } from "../state/settingsStore";
import type { RunState } from "../types/run";
import { SaveEditorWorkspace } from "./SaveEditorWorkspace";
import { SaveImportModal } from "./SaveImportModal";
import { isSaveMonitorAttentionStatus, SaveMonitorBar, SaveMonitorPill } from "./SaveMonitorBar";

const platinumBundle = loadTestBundle("platinum");
const platinumDex = buildDerivedDexIndex(platinumBundle);

const testRun: RunState = {
  id: "run-ui-1",
  name: "Platinum Run",
  gameId: "platinum",
  createdAt: "2026-01-01T00:00:00.000Z",
  rules: [],
  encounters: {},
  beatenTrainers: {},
};

const noop = () => {};

const fakePendingCandidate: PendingMonitorCandidate = {
  runId: testRun.id,
  fileName: "platinum.dsv",
  bytes: new Uint8Array([1, 2, 3]),
  sha256: "abc123",
  parsed: {
    generation: 4,
    gameHint: "platinum",
    gameHintLabel: "Gen 4 · Platinum",
    trainerName: "DAWN",
    trainerId: 12345,
    badgeCount: 3,
    party: [],
    boxes: [],
    boxMeta: [],
    fileName: "platinum.dsv",
  },
  lastModified: 1000,
  handle: null,
  reason: "draft",
  reviewReasons: [],
  baseRevision: 1,
  detectedAt: 1000,
};

describe("SaveMonitorBar and picker guide UI", () => {
  it("renders draft conflict choices when paused_draft", () => {
    const html = renderToStaticMarkup(
      <SaveMonitorBar
        enabled
        status="paused_draft"
        statusDetail="New save detected while editor has unsaved edits."
        canUseNativePicker
        linkedFileName="platinum.dsv"
        pausedAfterActiveDownload={false}
        pendingCandidate={fakePendingCandidate}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
        onDownloadDraftCopy={noop}
        onDiscardDraftAndLoadIncoming={noop}
      />,
    );

    expect(html).toContain("Paused · Unsaved editor draft");
    expect(html).toContain("Download draft copy");
    expect(html).toContain("Discard edits &amp; load incoming");
    expect(html).toContain("Cancel sync");
  });

  it("renders reconnect and manual import options after reload or active download pause", () => {
    const reloadHtml = renderToStaticMarkup(
      <SaveMonitorBar
        enabled
        status="paused_reconnect"
        statusDetail="Auto-sync paused after reload."
        canUseNativePicker
        linkedFileName={null}
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(reloadHtml).toContain("Reconnect");
    expect(reloadHtml).toContain("Import Manually");

    const afterDownloadHtml = renderToStaticMarkup(
      <SaveMonitorBar
        enabled
        status="paused_reconnect"
        statusDetail="Auto-sync paused after downloading a new active save."
        canUseNativePicker
        linkedFileName="platinum.dsv"
        pausedAfterActiveDownload
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(afterDownloadHtml).toContain("Link New Copy");
    expect(afterDownloadHtml).toContain("Follow platinum.dsv");
  });

  it("renders manual-sync-only status cleanly on browsers without File System Access", () => {
    const html = renderToStaticMarkup(
      <SaveMonitorBar
        enabled={false}
        status="unsupported"
        statusDetail="This browser doesn't support persistent local save access."
        canUseNativePicker={false}
        linkedFileName={null}
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(html).toContain("Manual sync only");
    expect(html).not.toContain("Auto-sync");
  });

  it("renders SaveFileGuide beside Choose Save File in both SaveImportModal and SaveEditorWorkspace", () => {
    const importHtml = renderToStaticMarkup(
      <SaveImportModal
        isOpen
        bundle={platinumBundle}
        run={testRun}
        acceptedSave={null}
        currentRevision={0}
        canUseNativePicker
        onPickNativeCandidate={vi.fn(async () => null)}
        onDropSaveCandidate={vi.fn(async () => null)}
        onAcceptSave={noop}
        onClose={noop}
      />,
    );
    expect(importHtml).toContain("Choose Save File");
    expect(importHtml).toContain("Where’s my save file?");

    const editorHtml = renderToStaticMarkup(
      <SettingsProvider>
        <SaveEditorWorkspace
          bundle={platinumBundle}
          dexIndex={platinumDex}
          run={testRun}
          acceptedSave={null}
          levelCap={null}
          levelCapTrainerName={null}
          canUseNativePicker
          canWriteLinkedFile={false}
          linkedFileName={null}
          onPickNativeCandidate={vi.fn(async () => null)}
          onDropSaveCandidate={vi.fn(async () => null)}
          onReadLinkedFile={vi.fn(async () => null)}
          onWriteLinkedFile={vi.fn(async () => ({ ok: false as const, reason: "no-handle" as const }))}
          onCommitEditorSave={noop}
          onOpenTab={noop}
        />
      </SettingsProvider>,
    );
    expect(editorHtml).toContain("Choose Save File");
    expect(editorHtml).toContain("Where’s my save file?");
  });

  it("hides the Auto-sync toggle until a save file is linked and renders SaveMonitorPill", () => {
    const unlinkedBarHtml = renderToStaticMarkup(
      <SaveMonitorBar
        enabled={false}
        status="off"
        statusDetail="Automatic save watching is off for this run."
        canUseNativePicker
        linkedFileName={null}
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(unlinkedBarHtml).toContain("Link Save File");
    expect(unlinkedBarHtml).not.toContain('aria-label="Auto-sync"');

    const linkedBarHtml = renderToStaticMarkup(
      <SaveMonitorBar
        enabled
        status="watching"
        statusDetail="Watching for changes."
        canUseNativePicker
        linkedFileName="platinum.sav"
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(linkedBarHtml).toContain('aria-label="Auto-sync"');
    expect(linkedBarHtml).toContain("platinum.sav");

    const unlinkedPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        enabled={false}
        status="off"
        statusDetail="Automatic save watching is off for this run."
        canUseNativePicker
        linkedFileName={null}
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenSaveImport={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(unlinkedPillHtml).toContain("Link Save");
    expect(unlinkedPillHtml).not.toContain('aria-haspopup="dialog"');

    const unsupportedPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        enabled={false}
        status="unsupported"
        statusDetail="This browser doesn't support persistent local save access. Use manual Link Save."
        canUseNativePicker={false}
        linkedFileName={null}
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenSaveImport={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(unsupportedPillHtml).toContain("Link Save");
    expect(unsupportedPillHtml).not.toContain('aria-haspopup="dialog"');

    const watchingPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        enabled
        status="watching"
        statusDetail="Watching for changes."
        canUseNativePicker
        linkedFileName="platinum.sav"
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenSaveImport={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(watchingPillHtml).toContain('class="sr-only">Watching</span>');
    expect(watchingPillHtml).toContain("Sync platinum.sav now");
    expect(watchingPillHtml).toContain('aria-haspopup="dialog"');

    const attentionPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        enabled
        status="paused_permission"
        statusDetail="Permission needed to watch platinum.sav."
        canUseNativePicker
        linkedFileName="platinum.sav"
        pausedAfterActiveDownload={false}
        pendingCandidate={null}
        onToggleEnabled={noop}
        onCheckNow={noop}
        onReconnect={noop}
        onResumePreviousFile={noop}
        onOpenSaveImport={noop}
        onOpenManualImport={noop}
        onUnlink={noop}
        onOpenPendingReview={noop}
        onCancelPending={noop}
      />,
    );
    expect(attentionPillHtml).toContain('class="sr-only">Paused · Access needed</span>');
    expect(attentionPillHtml).toContain("lucide-circle-pause");

    expect(isSaveMonitorAttentionStatus("off")).toBe(false);
    expect(isSaveMonitorAttentionStatus("watching")).toBe(false);
    expect(isSaveMonitorAttentionStatus("paused_review")).toBe(true);
    expect(isSaveMonitorAttentionStatus("paused_reconnect")).toBe(true);
    expect(isSaveMonitorAttentionStatus("error")).toBe(true);
  });

  it("keeps SaveMonitorBar and SaveMonitorPill visually identical between watching and reading polls and uses theme-mapped chip classes", () => {
    const commonProps = {
      enabled: true,
      canUseNativePicker: true,
      linkedFileName: "platinum.sav",
      pausedAfterActiveDownload: false,
      pendingCandidate: null,
      onToggleEnabled: noop,
      onCheckNow: noop,
      onReconnect: noop,
      onResumePreviousFile: noop,
      onOpenSaveImport: noop,
      onOpenManualImport: noop,
      onUnlink: noop,
      onOpenPendingReview: noop,
      onCancelPending: noop,
    };

    const watchingBarHtml = renderToStaticMarkup(
      <SaveMonitorBar
        {...commonProps}
        status="watching"
        statusDetail={null}
      />,
    );
    const readingBarHtml = renderToStaticMarkup(
      <SaveMonitorBar
        {...commonProps}
        status="reading"
        statusDetail='Checking "platinum.sav"…'
      />,
    );

    expect(readingBarHtml).toBe(watchingBarHtml);
    expect(readingBarHtml).toContain("Watching");
    expect(readingBarHtml).not.toContain("Watching save");
    expect(readingBarHtml).not.toContain("locally while LockeLab is open");
    expect(readingBarHtml).toContain("Check Now");
    expect(readingBarHtml).toContain("bg-white/80");
    expect(readingBarHtml).toContain("border-slate-200");
    expect(readingBarHtml).not.toContain("bg-white/75");
    expect(readingBarHtml).not.toContain("border-black/10");

    const watchingPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        {...commonProps}
        status="watching"
        statusDetail='Watching "platinum.sav" locally while LockeLab is open.'
      />,
    );
    const readingPillHtml = renderToStaticMarkup(
      <SaveMonitorPill
        {...commonProps}
        status="reading"
        statusDetail='Checking "platinum.sav"…'
      />,
    );

    expect(readingPillHtml).toContain("animate-spin");
    expect(watchingPillHtml).not.toContain("animate-spin");
    expect(readingPillHtml.replace(" animate-spin", "")).toBe(watchingPillHtml);
    expect(readingPillHtml).toContain("Watching");
    expect(readingPillHtml).not.toContain("Checking save");
  });
});
