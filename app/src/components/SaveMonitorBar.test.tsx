import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import type { PendingMonitorCandidate } from "../hooks/useSaveMonitor";
import { SettingsProvider } from "../state/settingsStore";
import type { RunState } from "../types/run";
import { SaveEditorWorkspace } from "./SaveEditorWorkspace";
import { SaveImportModal } from "./SaveImportModal";
import { SaveMonitorBar } from "./SaveMonitorBar";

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
          onWriteLinkedFile={vi.fn(async () => false)}
          onCommitEditorSave={noop}
          onOpenTab={noop}
        />
      </SettingsProvider>,
    );
    expect(editorHtml).toContain("Choose Save File");
    expect(editorHtml).toContain("Where’s my save file?");
  });
});
