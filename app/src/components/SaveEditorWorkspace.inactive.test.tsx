// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex } from "../data/dex";
import { MINI_BUNDLE } from "../data/fixtures/miniBundle";
import { computeSha256Hex } from "../data/save/hash";
import type { AcceptedSaveRecord } from "../data/save/lifecycle";
import { buildYellowSave } from "../data/save/yellowFixture";
import { SettingsProvider } from "../state/settingsStore";
import type { RunState } from "../types/run";
import { SaveEditorWorkspace, type EditorDraftController } from "./SaveEditorWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const miniDex = buildDerivedDexIndex(MINI_BUNDLE);
const yellowBytes = buildYellowSave({ pikachuLevel: 18, potionCount: 12, moneyHundreds: 42 });
const yellowSha256 = await computeSha256Hex(yellowBytes);

const testRun: RunState = {
  id: "run-inactive-editor-test",
  name: "Inactive Editor Test",
  gameId: MINI_BUNDLE.meta.id,
  createdAt: "2026-01-01T00:00:00.000Z",
  rules: [],
  encounters: {},
  beatenTrainers: {},
};

const acceptedSave: AcceptedSaveRecord = {
  runId: testRun.id,
  revision: 1,
  fileName: "yellow.sav",
  bytes: yellowBytes,
  byteLength: yellowBytes.byteLength,
  sha256: yellowSha256,
  source: "manual-import",
  acceptedAt: Date.UTC(2026, 0, 1),
  hasPersistentLink: true,
};

async function flushAsync(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("SaveEditorWorkspace inactive gating", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
  });

  it("skips heavy DOM rendering when isActive is false while preserving pending draft state", async () => {
    const draftControllerRef: { current: EditorDraftController | null } = { current: null };
    const onDraftStateChange = vi.fn();

    const renderWithActive = (isActive: boolean) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace
              bundle={MINI_BUNDLE}
              dexIndex={miniDex}
              run={testRun}
              acceptedSave={acceptedSave}
              levelCap={null}
              levelCapTrainerName={null}
              canUseNativePicker
              canWriteLinkedFile={false}
              linkedFileName="yellow.sav"
              onPickNativeCandidate={vi.fn(async () => null)}
              onDropSaveCandidate={vi.fn(async () => null)}
              onReadLinkedFile={vi.fn(async () => null)}
              onWriteLinkedFile={vi.fn(async () => ({ ok: false as const, reason: "no-handle" as const }))}
              onCommitEditorSave={vi.fn()}
              onDraftStateChange={onDraftStateChange}
              draftControllerRef={draftControllerRef}
              onOpenTab={vi.fn()}
              isActive={isActive}
            />
          </SettingsProvider>,
        );
      });
    };

    renderWithActive(true);
    await flushAsync();

    expect(container.textContent).toContain("Export .sav");
    const trainerBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Trainer",
    );
    expect(trainerBtn).toBeDefined();
    act(() => {
      trainerBtn!.click();
    });
    const maxBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Max",
    );
    expect(maxBtn).toBeDefined();
    act(() => {
      maxBtn!.click();
    });
    expect(container.querySelector('aside[aria-label="Live Patch & Safety"]')?.textContent).toContain("Live Patch1");
    expect(onDraftStateChange).toHaveBeenLastCalledWith(true);

    // Switch away (isActive = false): editor DOM is skipped, draft controller & pending state stay intact.
    renderWithActive(false);
    expect(container.textContent).toBe("");
    expect(draftControllerRef.current).not.toBeNull();
    expect(onDraftStateChange).toHaveBeenLastCalledWith(true);

    // Switch back (isActive = true): pending edit is still intact and visible.
    renderWithActive(true);
    expect(container.textContent).toContain("1 pending edit");
  });

  it("refreshes a clean editor automatically when a newer auto-synced acceptedSave arrives while inactive", async () => {
    const draftControllerRef: { current: EditorDraftController | null } = { current: null };
    const lv26Bytes = buildYellowSave({ pikachuLevel: 26, potionCount: 12, moneyHundreds: 42 });
    const lv26Sha256 = await computeSha256Hex(lv26Bytes);
    const syncedSave: AcceptedSaveRecord = {
      runId: testRun.id,
      revision: 2,
      fileName: "yellow.sav",
      bytes: lv26Bytes,
      byteLength: lv26Bytes.byteLength,
      sha256: lv26Sha256,
      source: "auto-sync",
      acceptedAt: Date.UTC(2026, 0, 2),
      hasPersistentLink: true,
    };

    const renderWith = (isActive: boolean, save: AcceptedSaveRecord) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace
              bundle={MINI_BUNDLE}
              dexIndex={miniDex}
              run={testRun}
              acceptedSave={save}
              levelCap={null}
              levelCapTrainerName={null}
              canUseNativePicker
              canWriteLinkedFile={false}
              linkedFileName="yellow.sav"
              onPickNativeCandidate={vi.fn(async () => null)}
              onDropSaveCandidate={vi.fn(async () => null)}
              onReadLinkedFile={vi.fn(async () => null)}
              onWriteLinkedFile={vi.fn(async () => ({ ok: false as const, reason: "no-handle" as const }))}
              onCommitEditorSave={vi.fn()}
              draftControllerRef={draftControllerRef}
              onOpenTab={vi.fn()}
              isActive={isActive}
            />
          </SettingsProvider>,
        );
      });
    };

    // Start on Save Editor with Pikachu Lv. 18 loaded cleanly.
    renderWith(true, acceptedSave);
    await flushAsync();
    expect(container.textContent).toContain("Lv 18");
    expect(container.textContent).not.toContain("Lv 26");
    expect(container.querySelector<HTMLInputElement>("#save-ed-level")?.value).toBe("18");

    // Switch to another tab (isActive = false), then receive a newer auto-synced save (Pikachu Lv. 26).
    renderWith(false, acceptedSave);
    expect(container.textContent).toBe("");
    renderWith(false, syncedSave);
    await flushAsync();
    expect(container.textContent).toBe("");

    // Switch back to Save Editor: the newer save is loaded automatically without losing state.
    renderWith(true, syncedSave);
    await flushAsync();
    expect(container.textContent).toContain("Lv 26");
    expect(container.textContent).not.toContain("Lv 18");
    expect(container.querySelector<HTMLInputElement>("#save-ed-level")?.value).toBe("26");
    expect(container.textContent).toContain('Refreshed Save Editor to "yellow.sav" (rev 2).');
  });
});
