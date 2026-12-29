// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threeDS } from "../../scripts/synthetic/three_ds";
import { gba } from "../../scripts/synthetic/gba";
import { WorkspaceShell } from "../App";
import { buildDerivedDexIndex } from "../data/dex";
import { buildSaveSyncPlan, edgeExpForLevel, parseSaveBuffer } from "../data/save";
import { computeSha256Hex } from "../data/save/hash";
import { saveLifecycleStore, type AcceptedSaveRecord } from "../data/save/lifecycle";
import { buildYellowSave } from "../data/save/yellowFixture";
import { loadTestBundle } from "../data/testBundle";
import {
  resetInMemorySaveHandlesForTests,
  writeVerifiedSaveFileHandle,
  type FileSystemFileHandleLike,
  type SaveWriteLockManager,
  type StagedPickedSaveFile,
  type WriteLinkedSaveFileFailureReason,
  type WriteLinkedSaveFileOptions,
  type WriteLinkedSaveFileResult,
} from "../hooks/useSaveFileHandle";
import { RunProvider, runReducer } from "../state/runStore";
import { SettingsProvider } from "../state/settingsStore";
import { TabProvider } from "../state/tabStore";
import type { RunState } from "../types/run";
import {
  computeEditorExportGuards,
  EmulatorCloseConfirmation,
  formatLinkedWriteFailureMessage,
  formatLinkedWriteUnpublishedMessage,
  SaveEditorExportFooter,
  SaveEditorMismatchBanner,
  SaveEditorWorkspace,
  type SaveEditorWorkspaceProps,
} from "./SaveEditorWorkspace";
import {
  createInitialSaveSyncDecisions,
  SaveSyncReviewPanel,
} from "./SaveSyncReviewModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const yellowBundle = loadTestBundle("yellow");
const yellowDex = buildDerivedDexIndex(yellowBundle);
const yellowBytes = buildYellowSave({ pikachuLevel: 18, potionCount: 12, moneyHundreds: 42 });
const yellowSha256 = await computeSha256Hex(yellowBytes);

const testRun: RunState = {
  id: "run-editor-test-1",
  name: "Yellow Run",
  gameId: "yellow",
  createdAt: "2026-01-01T00:00:00.000Z",
  rules: [],
  encounters: {},
  beatenTrainers: {},
};

function makeAcceptedSave(overrides: Partial<AcceptedSaveRecord> = {}): AcceptedSaveRecord {
  const bytes = overrides.bytes ?? yellowBytes.slice();
  return {
    runId: testRun.id,
    revision: 1,
    fileName: "yellow.sav",
    bytes,
    byteLength: bytes.byteLength,
    sha256: yellowSha256,
    source: "manual-import",
    acceptedAt: Date.UTC(2026, 0, 1),
    hasPersistentLink: true,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function findButton(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(
    (btn) => btn.textContent?.trim() === text,
  );
}

function findEmulatorCheckbox(dialog: ParentNode): HTMLInputElement | null {
  const label = Array.from(dialog.querySelectorAll<HTMLLabelElement>("label")).find((el) =>
    el.textContent?.includes("I have closed the game in my emulator"),
  );
  return label?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
}

function createSerializingLockManager(): SaveWriteLockManager {
  const chains = new Map<string, Promise<void>>();
  return {
    async request<T>(name: string, callback: () => Promise<T> | T): Promise<T> {
      const prev = chains.get(name) ?? Promise.resolve();
      let release!: () => void;
      const current = new Promise<void>((resolve) => {
        release = resolve;
      });
      const tail = prev.then(() => current);
      chains.set(name, tail);

      await prev;
      try {
        return await callback();
      } finally {
        release();
        if (chains.get(name) === tail) {
          chains.delete(name);
        }
      }
    },
  };
}

function createDeferredCloseHandle(
  initialDisk: Uint8Array,
  name = "yellow.sav",
) {
  let disk = initialDisk.slice();
  const closeStarted = createDeferred<void>();
  const closeGate = createDeferred<void>();

  const handle: FileSystemFileHandleLike = {
    kind: "file",
    name,
    async requestPermission() {
      return "granted";
    },
    async queryPermission() {
      return "granted";
    },
    async getFile() {
      return new File([disk.slice()], name);
    },
    async createWritable() {
      let staged: Uint8Array | null = null;
      return {
        async write(data) {
          staged =
            data instanceof Uint8Array
              ? data.slice()
              : data instanceof ArrayBuffer
                ? new Uint8Array(data).slice()
                : new Uint8Array(await data.arrayBuffer());
        },
        async close() {
          closeStarted.resolve();
          await closeGate.promise;
          if (staged) {
            disk = staged.slice();
          }
        },
        async abort() {
          staged = null;
        },
      };
    },
  };

  return {
    handle,
    closeStarted,
    closeGate,
    getDisk: () => disk.slice(),
  };
}

async function flushAsync(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("EmulatorCloseConfirmation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("explains why the game must be closed, wires aria-describedby, and toggles on click", () => {
    const onChange = vi.fn();
    act(() => {
      root.render(<EmulatorCloseConfirmation checked={false} onChange={onChange} />);
    });

    expect(container.textContent).toContain("Close the game in your emulator first");
    expect(container.textContent).toContain("later in-game saves to be lost");
    expect(container.textContent).toContain("Download a copy");
    expect(container.textContent).toContain("I have closed the game in my emulator");

    const warning = container.querySelector("#linked-write-emulator-warning");
    const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(warning).not.toBeNull();
    expect(checkbox).not.toBeNull();
    expect(checkbox?.getAttribute("aria-describedby")).toBe("linked-write-emulator-warning");
    expect(checkbox?.checked).toBe(false);
    expect(checkbox?.disabled).toBe(false);

    act(() => {
      checkbox?.click();
    });
    expect(onChange).toHaveBeenCalledWith(true);

    act(() => {
      root.render(<EmulatorCloseConfirmation checked disabled onChange={onChange} />);
    });
    expect(checkbox?.checked).toBe(true);
    expect(checkbox?.disabled).toBe(true);
  });
});

describe("formatLinkedWriteFailureMessage", () => {
  const allReasons: WriteLinkedSaveFileFailureReason[] = [
    "no-handle",
    "unsupported",
    "permission-denied",
    "file-locked",
    "stale-save",
    "read-failed",
    "changed-before-write",
    "changed-during-write",
    "write-failed",
    "write-uncertain",
    "verification-unreadable",
    "verification-mismatch",
  ];

  it("produces a distinct, literally truthful message for every refusal reason", () => {
    const messages = allReasons.map((reason) =>
      formatLinkedWriteFailureMessage(
        { ok: false, reason, fileName: "emerald.sav" },
        { backupFileName: "emerald.sav.2026-01-01T00-00-00.bak" },
      ),
    );
    expect(new Set(messages).size).toBe(allReasons.length);

    expect(messages[allReasons.indexOf("permission-denied")]).toContain("Write permission");
    expect(messages[allReasons.indexOf("file-locked")]).toContain("Nothing was written");
    expect(messages[allReasons.indexOf("stale-save")]).toContain("Nothing was written");
    expect(messages[allReasons.indexOf("changed-before-write")]).toContain("changed on disk before writing");
    expect(messages[allReasons.indexOf("changed-during-write")]).toContain("nothing was written");
    const writeFailedMsg = messages[allReasons.indexOf("write-failed")]!;
    expect(writeFailedMsg).toContain("LockeLab's write did not go through");
    expect(writeFailedMsg).toContain("did not change the file");
    expect(writeFailedMsg).not.toContain("original file is unchanged");
    expect(messages[allReasons.indexOf("write-uncertain")]).toContain("may have been changed or damaged");
    expect(messages[allReasons.indexOf("verification-unreadable")]).toContain("could not re-read");
    expect(messages[allReasons.indexOf("verification-unreadable")]).not.toContain("does not match");
    expect(messages[allReasons.indexOf("verification-mismatch")]).toContain("does not match");
    expect(messages[allReasons.indexOf("verification-mismatch")]).not.toContain("could not re-read");
  });

  it("distinguishes unreadable vs mismatched post-close verification even when an error has no message", () => {
    for (const reason of ["write-uncertain", "verification-unreadable", "verification-mismatch"] as const) {
      const withBackup = formatLinkedWriteFailureMessage(
        { ok: false, reason, fileName: "emerald.sav", message: reason === "write-uncertain" ? "I/O error" : undefined },
        { backupFileName: "emerald.sav.2026-01-01T00-00-00.bak" },
      );
      expect(withBackup).toContain("may have been changed or damaged");
      expect(withBackup).toContain("backup download");
      expect(withBackup).toContain("requested");
      expect(withBackup).toContain("downloads folder");
      expect(withBackup).toContain("emerald.sav.2026-01-01T00-00-00.bak");
      expect(withBackup).toContain("verify the file before playing");

      const withoutBackup = formatLinkedWriteFailureMessage(
        { ok: false, reason, fileName: "emerald.sav" },
        { backupFileName: null },
      );
      expect(withoutBackup).toContain("may have been changed or damaged");
      expect(withoutBackup).toContain("Backup .bak");
      expect(withoutBackup).toContain("verify the file before playing");
    }

    // A read exception without a message still reports unreadable, never a content mismatch.
    const unreadableNoMessage = formatLinkedWriteFailureMessage(
      { ok: false, reason: "verification-unreadable", fileName: "emerald.sav" },
      { backupFileName: "emerald.sav.2026-01-01T00-00-00.bak" },
    );
    expect(unreadableNoMessage).toContain("could not re-read");
    expect(unreadableNoMessage).not.toContain("does not match");

    const withReadError = formatLinkedWriteFailureMessage(
      { ok: false, reason: "verification-unreadable", fileName: "emerald.sav", message: "NotReadableError" },
      { backupFileName: "emerald.sav.2026-01-01T00-00-00.bak" },
    );
    expect(withReadError).toContain("could not re-read");
    expect(withReadError).toContain("NotReadableError");
    expect(withReadError).toContain("requested");
    expect(withReadError).toContain("downloads folder");

    const mismatch = formatLinkedWriteFailureMessage(
      { ok: false, reason: "verification-mismatch", fileName: "emerald.sav" },
      { backupFileName: null },
    );
    expect(mismatch).toContain("does not match");
    expect(mismatch).not.toContain("could not re-read");
  });

  it("reports unreadable (not mismatch) end-to-end when post-close getFile throws an exception without a message", async () => {
    const original = new Uint8Array([1, 2, 3, 4]);
    const edited = new Uint8Array([1, 9, 3, 4]);
    let disk = original.slice();
    let getFileCalls = 0;
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "emerald.sav",
      async requestPermission() {
        return "granted";
      },
      async getFile() {
        getFileCalls += 1;
        if (getFileCalls === 3) throw new Error("");
        return new File([disk.slice()], "emerald.sav");
      },
      async createWritable() {
        let staged: Uint8Array | null = null;
        return {
          async write(data) {
            staged =
              data instanceof Uint8Array
                ? data.slice()
                : data instanceof ArrayBuffer
                  ? new Uint8Array(data).slice()
                  : new Uint8Array(await data.arrayBuffer());
          },
          async close() {
            if (staged) disk = staged.slice();
          },
          async abort() {
            staged = null;
          },
        };
      },
    };

    const result = await writeVerifiedSaveFileHandle(handle, original, edited, {
      runId: "run-1",
      locks: createSerializingLockManager(),
    });
    expect(result).toEqual({
      ok: false,
      reason: "verification-unreadable",
      fileName: "emerald.sav",
    });
    if (!result.ok) {
      const msg = formatLinkedWriteFailureMessage(result, { backupFileName: null });
      expect(msg).toContain("could not re-read");
      expect(msg).not.toContain("does not match");
    }
  });
});

describe("formatLinkedWriteUnpublishedMessage", () => {
  it("reports disk write verification and skipped tracker update as separate facts, with and without a backup", () => {
    const withBackup = formatLinkedWriteUnpublishedMessage("yellow.sav", {
      backupFileName: "yellow.sav.2026-01-01T00-00-00.bak",
    });
    expect(withBackup).toContain('Wrote and verified your edited save on disk ("yellow.sav")');
    expect(withBackup).toContain('backup download ("yellow.sav.2026-01-01T00-00-00.bak") was requested');
    expect(withBackup).toContain("downloads folder");
    expect(withBackup).toContain("did not update your tracker");
    expect(withBackup).toContain("newer save was accepted");
    expect(withBackup).toContain('Reload or sync "yellow.sav"');

    const withoutBackup = formatLinkedWriteUnpublishedMessage("yellow.sav", { backupFileName: null });
    expect(withoutBackup).toContain('Wrote and verified your edited save on disk ("yellow.sav")');
    expect(withoutBackup).not.toContain("backup download");
    expect(withoutBackup).toContain("did not update your tracker");
    expect(withoutBackup).toContain("newer save was accepted");
    expect(withoutBackup).toContain('Reload or sync "yellow.sav"');
  });
});

describe("SaveEditorWorkspace linked write interactions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let anchorClickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, String(value)),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-save");
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    createObjectUrlSpy?.mockRestore();
    revokeObjectUrlSpy?.mockRestore();
    anchorClickSpy?.mockRestore();
    vi.unstubAllGlobals();
  });

  async function mountWorkspace(overrides: Partial<SaveEditorWorkspaceProps> = {}) {
    const props: SaveEditorWorkspaceProps = {
      bundle: yellowBundle,
      dexIndex: yellowDex,
      run: testRun,
      acceptedSave: makeAcceptedSave(),
      canUseNativePicker: true,
      canWriteLinkedFile: true,
      linkedFileName: "yellow.sav",
      onPickNativeCandidate: vi.fn(async () => null),
      onDropSaveCandidate: vi.fn(async () => null),
      onReadLinkedFile: vi.fn(async () => null),
      onWriteLinkedFile: vi.fn(async () => ({ ok: true as const, fileName: "yellow.sav" })),
      onCommitEditorSave: vi.fn(),
      onOpenTab: vi.fn(),
      ...overrides,
    };

    const renderWith = (nextProps: SaveEditorWorkspaceProps) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace {...nextProps} />
          </SettingsProvider>,
        );
      });
    };

    renderWith(props);
    await flushAsync();

    const exportBtn = findButton(container, "Export .sav");
    expect(exportBtn).toBeDefined();
    expect(exportBtn?.disabled).toBe(false);

    return {
      props,
      rerender: (nextOverrides: Partial<SaveEditorWorkspaceProps>) => {
        Object.assign(props, nextOverrides);
        renderWith(props);
      },
      openExportDialog: () => {
        const btn = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Export .sav"),
        );
        expect(btn).toBeDefined();
        act(() => {
          btn?.click();
        });
        const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
        expect(dialog).not.toBeNull();
        return dialog!;
      },
    };
  }

  async function mountEdited3DS(game: "sun" | "ultra-sun" | "x") {
    const bytes = threeDS(game);
    const bundle = loadTestBundle(game);
    const draftControllerRef: SaveEditorWorkspaceProps["draftControllerRef"] = { current: null };
    const workspace = await mountWorkspace({
      bundle,
      dexIndex: buildDerivedDexIndex(bundle),
      run: { ...testRun, gameId: game },
      acceptedSave: makeAcceptedSave({ fileName: "main", bytes, sha256: await computeSha256Hex(bytes) }),
      linkedFileName: "main",
      draftControllerRef,
    });
    act(() => findButton(container, "Trainer")!.click());
    act(() => findButton(container, "Max")!.click());
    expect(container.querySelector('aside[aria-label="Live Patch & Safety"]')?.textContent).toContain("Live Patch1");
    return { ...workspace, draftControllerRef };
  }

  it.each(["sun", "ultra-sun"] as const)("only downloads a clearly marked unsigned %s copy", async (game) => {
    const { props, openExportDialog, draftControllerRef } = await mountEdited3DS(game);
    const warning = "Gen 7 edits are copy-only. LockeLab updates checksums but does not re-sign the save. " +
      "Keep your original. Before playing, open the copy in PKHeX and export it again under the save's original file name to re-sign it.";
    expect(container.querySelector('[role="note"]')?.textContent).toContain(warning);
    const dialog = openExportDialog();
    expect(dialog.textContent).toContain(warning);
    expect(dialog.textContent).not.toMatch(/Write to Linked File|use as active save|Also sync edits/);
    const downloads = () => anchorClickSpy.mock.contexts.map((a: HTMLAnchorElement) => a.download);
    act(() => findButton(dialog, "Download a copy")!.click());
    await vi.waitFor(() => expect(downloads()).toEqual([
      expect.stringMatching(/^main\.\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.bak$/),
      "main.lockelab-unsigned",
    ]));
    const status = container.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("main.lockelab-unsigned");
    expect(status).toContain(warning);

    act(() => { expect(draftControllerRef.current!.downloadDraftCopy()).toBe(true); });
    expect(downloads().at(-1)).toBe("main.draft.lockelab-unsigned");
    expect(container.querySelector('[role="status"]')?.textContent).toContain(warning);
    expect(props.onWriteLinkedFile).not.toHaveBeenCalled();
    expect(props.onCommitEditorSave).not.toHaveBeenCalled();
  });

  it("keeps Gen 6 exports normal and blocks an unsigned result even with normal controls", async () => {
    const { props, openExportDialog } = await mountEdited3DS("x");
    const backup = Array.from(container.querySelectorAll("label")).find(l => l.textContent?.includes("Auto-backup"));
    act(() => backup!.querySelector("input")!.click());
    const dialog = openExportDialog();
    expect(dialog.textContent).not.toContain("PKHeX");
    expect(dialog.textContent).toContain("Write to Linked File");
    expect(dialog.textContent).toContain("use as active save");
    const sync = Array.from(dialog.querySelectorAll("label")).find(l => l.textContent?.includes("Also sync edits"));
    expect(sync).toBeDefined();
    // Isolate the write handlers from the separate run-sync guard.
    act(() => sync!.querySelector("input")!.click());
    act(() => findButton(dialog, "Download a copy")!.click());
    expect((anchorClickSpy.mock.contexts[0] as HTMLAnchorElement).download).toBe("main");

    // Simulate a future UI regression that offers normal actions for an unsigned preview.
    const save = await import("../data/save");
    const ctx = save.buildSaveWriteContext(loadTestBundle("sun"));
    const snap = save.inspectSaveBufferForEditor(threeDS("sun"), "main", ctx);
    const unsigned = save.applySaveEdits(snap, { trainerEdit: { money: 123 } }, { ...ctx, allowUnsignedGen7Copy: true });
    const writer = vi.spyOn(save, "applySaveEdits").mockReturnValueOnce(unsigned);
    try {
      const unsafe = openExportDialog();
      expect(writer.mock.calls[0][2].allowUnsignedGen7Copy).toBeUndefined();
      act(() => findEmulatorCheckbox(unsafe)!.click());
      expect(findButton(unsafe, "Write to Linked File")!.disabled).toBe(false);
      expect(findButton(unsafe, "Download & use as active save")!.disabled).toBe(false);
      act(() => findButton(unsafe, "Download & use as active save")!.click());
      act(() => findButton(unsafe, "Write to Linked File")!.click());
      await flushAsync();
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(props.onWriteLinkedFile).not.toHaveBeenCalled();
      expect(props.onCommitEditorSave).not.toHaveBeenCalled();
    } finally {
      writer.mockRestore();
    }
  });

  it("keeps Write to Linked File disabled until the emulator-closed box is ticked", async () => {
    const onWriteLinkedFile = vi.fn(async () => ({ ok: true as const, fileName: "yellow.sav" }));
    const { openExportDialog } = await mountWorkspace({ onWriteLinkedFile });

    const dialog = openExportDialog();
    const writeBtn = findButton(dialog, "Write to Linked File");
    const checkbox = findEmulatorCheckbox(dialog);
    expect(writeBtn).toBeDefined();
    expect(checkbox).not.toBeNull();

    // Disabled by default; clicking cannot trigger a write.
    expect(checkbox?.checked).toBe(false);
    expect(writeBtn?.disabled).toBe(true);
    act(() => {
      writeBtn?.click();
    });
    expect(onWriteLinkedFile).not.toHaveBeenCalled();

    // Ticking enables the write button; unticking disables it again.
    act(() => {
      checkbox?.focus();
      checkbox?.click();
    });
    expect(checkbox?.checked).toBe(true);
    expect(writeBtn?.disabled).toBe(false);

    act(() => {
      checkbox?.click();
    });
    expect(checkbox?.checked).toBe(false);
    expect(writeBtn?.disabled).toBe(true);
  });

  it("unticks the confirmation checkbox and re-disables the write button after every failed write", async () => {
    const failures: Array<{
      result: WriteLinkedSaveFileResult;
      invokeBackup?: boolean;
      expectedText: string[];
    }> = [
      {
        result: { ok: false, reason: "permission-denied", fileName: "yellow.sav" },
        expectedText: ["Write permission", "Nothing was written"],
      },
      {
        result: { ok: false, reason: "file-locked", fileName: "yellow.sav", message: "Locked elsewhere" },
        expectedText: ["currently open for writing", "Nothing was written"],
      },
      {
        result: { ok: false, reason: "write-failed", fileName: "yellow.sav", message: "I/O error" },
        expectedText: ["LockeLab's write did not go through", "did not change the file", "I/O error"],
      },
      {
        result: { ok: false, reason: "read-failed", fileName: "yellow.sav", message: "Unreadable" },
        expectedText: ["Could not read", "Nothing was written"],
      },
      {
        result: { ok: false, reason: "write-uncertain", fileName: "yellow.sav", message: "swap failed" },
        invokeBackup: true,
        expectedText: [
          "may have been changed or damaged",
          "backup download",
          "requested",
          "downloads folder",
          "verify the file before playing",
        ],
      },
    ];

    let currentCase = failures[0]!;
    const onWriteLinkedFile = vi.fn(
      async (expectedBytes: Uint8Array, _newBytes: Uint8Array, options?: WriteLinkedSaveFileOptions) => {
        if (currentCase.invokeBackup) {
          options?.onBeforeWrite?.(expectedBytes);
        }
        return currentCase.result;
      },
    );

    const { openExportDialog } = await mountWorkspace({ onWriteLinkedFile });
    const dialog = openExportDialog();

    for (const testCase of failures) {
      currentCase = testCase;
      const checkbox = findEmulatorCheckbox(dialog)!;
      const writeBtn = findButton(dialog, "Write to Linked File")!;

      expect(checkbox.checked).toBe(false);
      expect(writeBtn.disabled).toBe(true);

      act(() => {
        checkbox.click();
      });
      expect(checkbox.checked).toBe(true);
      expect(writeBtn.disabled).toBe(false);

      await act(async () => {
        writeBtn.click();
        await Promise.resolve();
      });
      await flushAsync(2);

      // Every failure unticks the checkbox, disables the write button, and shows the alert.
      expect(findEmulatorCheckbox(dialog)?.checked).toBe(false);
      expect(findButton(dialog, "Write to Linked File")?.disabled).toBe(true);
      const alertText = dialog.querySelector('[role="alert"]')?.textContent ?? "";
      for (const expected of testCase.expectedText) {
        expect(alertText).toContain(expected);
      }
    }

    // Also verify unexpected rejections from onWriteLinkedFile clear the checkbox and re-disable Write.
    onWriteLinkedFile.mockRejectedValueOnce(new Error("unexpected stream error"));
    act(() => {
      findEmulatorCheckbox(dialog)?.click();
    });
    expect(findButton(dialog, "Write to Linked File")?.disabled).toBe(false);
    await act(async () => {
      findButton(dialog, "Write to Linked File")?.click();
      await Promise.resolve();
    });
    await flushAsync(2);
    expect(findEmulatorCheckbox(dialog)?.checked).toBe(false);
    expect(findButton(dialog, "Write to Linked File")?.disabled).toBe(true);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("unexpected stream error");
  });

  it("blocks Cancel, Escape, and backdrop dismissal while a linked write is pending, keeps focus inside the dialog, shows the result, and allows dismissal once settled", async () => {
    const deferred = createDeferred<WriteLinkedSaveFileResult>();
    const onWriteLinkedFile = vi.fn(() => deferred.promise);
    const { openExportDialog } = await mountWorkspace({ onWriteLinkedFile });

    const dialog = openExportDialog();
    const checkbox = findEmulatorCheckbox(dialog)!;
    const writeBtn = findButton(dialog, "Write to Linked File")!;

    act(() => {
      checkbox.click();
    });
    act(() => {
      writeBtn.focus();
      writeBtn.click();
    });

    // While pending: obvious Writing state, Cancel disabled, close X absent, focus moves to an
    // active (non-disabled) element inside the dialog instead of dropping to body or a disabled button.
    const writingBtn = findButton(dialog, "Writing…");
    const statusBanner = dialog.querySelector<HTMLElement>('[role="status"]');
    expect(writingBtn?.disabled).toBe(true);
    expect(statusBanner?.textContent).toContain("Writing to");
    expect(findButton(dialog, "Cancel")?.disabled).toBe(true);
    expect(dialog.querySelector('button[aria-label="Close modal"]')).toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(statusBanner);
    expect((document.activeElement as HTMLButtonElement | null)?.disabled).not.toBe(true);

    // Tab while all interactive controls are disabled keeps focus trapped inside the dialog.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(dialog.contains(document.activeElement)).toBe(true);

    // 1. Clicking Cancel while pending does not close the dialog.
    act(() => {
      findButton(dialog, "Cancel")?.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    // 2. Pressing Escape while pending does not close the dialog.
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    // 3. Clicking the backdrop while pending does not close the dialog.
    act(() => {
      dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    // Settle the pending write with a failure -> result is shown in the still-open dialog.
    await act(async () => {
      deferred.resolve({
        ok: false,
        reason: "write-failed",
        fileName: "yellow.sav",
        message: "file busy",
      });
      await deferred.promise;
    });
    await flushAsync(2);

    const openDialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
    expect(openDialog).not.toBeNull();
    const alertEl = openDialog?.querySelector<HTMLElement>('[role="alert"]');
    expect(alertEl?.textContent).toContain("file busy");
    expect(openDialog?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(alertEl);
    expect(findEmulatorCheckbox(openDialog!)?.checked).toBe(false);
    expect(findButton(openDialog!, "Cancel")?.disabled).toBe(false);
    expect(openDialog?.querySelector('button[aria-label="Close modal"]')).not.toBeNull();

    // After settling, Escape dismisses normally.
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // Cancel and backdrop dismissal also work normally when idle.
    const dialogForCancel = openExportDialog();
    act(() => {
      findButton(dialogForCancel, "Cancel")?.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    const dialogForBackdrop = openExportDialog();
    act(() => {
      dialogForBackdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      dialogForBackdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("reports that the backup download was requested (and to check the downloads folder) after a successful linked write", async () => {
    const deferred = createDeferred<WriteLinkedSaveFileResult>();
    const onCommitEditorSave = vi.fn();
    const onWriteLinkedFile = vi.fn(
      (expectedBytes: Uint8Array, _newBytes: Uint8Array, options?: WriteLinkedSaveFileOptions) => {
        options?.onBeforeWrite?.(expectedBytes);
        return deferred.promise;
      },
    );
    const { openExportDialog } = await mountWorkspace({ onWriteLinkedFile, onCommitEditorSave });

    const dialog = openExportDialog();
    act(() => {
      findEmulatorCheckbox(dialog)?.click();
    });
    act(() => {
      findButton(dialog, "Write to Linked File")?.click();
    });

    await act(async () => {
      deferred.resolve({ ok: true, fileName: "yellow.sav" });
      await deferred.promise;
    });
    await flushAsync(4);

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(onCommitEditorSave).toHaveBeenCalledTimes(1);
    expect(onCommitEditorSave.mock.calls[0]?.[0]).toMatchObject({ mode: "write-linked" });

    const statusText = container.querySelector('[role="status"]')?.textContent ?? "";
    expect(statusText).toContain('Wrote verified changes directly to "yellow.sav"');
    expect(statusText).toContain("backup download");
    expect(statusText).toContain("requested");
    expect(statusText).toContain("downloads folder");
    expect(statusText).not.toContain("Downloaded backup");
  });

  it("passes an isStillCurrent revision predicate to onWriteLinkedFile that turns false if a newer save arrives mid-write", async () => {
    const deferred = createDeferred<WriteLinkedSaveFileResult>();
    let capturedIsStillCurrent: (() => boolean) | undefined;
    const onWriteLinkedFile = vi.fn(
      (_expected: Uint8Array, _next: Uint8Array, options?: WriteLinkedSaveFileOptions) => {
        capturedIsStillCurrent = options?.isStillCurrent;
        return deferred.promise;
      },
    );

    const { openExportDialog, rerender } = await mountWorkspace({ onWriteLinkedFile });
    const dialog = openExportDialog();

    act(() => {
      findEmulatorCheckbox(dialog)?.click();
    });
    act(() => {
      findButton(dialog, "Write to Linked File")?.click();
    });

    expect(capturedIsStillCurrent).toBeTypeOf("function");
    expect(capturedIsStillCurrent?.()).toBe(true);

    // Simulate a newer save revision arriving while the write is in flight.
    const newerBytes = buildYellowSave({ pikachuLevel: 19, potionCount: 11, moneyHundreds: 50 });
    const newerSha = await computeSha256Hex(newerBytes);
    rerender({
      acceptedSave: makeAcceptedSave({
        revision: 2,
        bytes: newerBytes,
        sha256: newerSha,
      }),
    });

    // Dialog stays visible while in flight, and the predicate now reports stale.
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(capturedIsStillCurrent?.()).toBe(false);

    await act(async () => {
      deferred.resolve({ ok: false, reason: "stale-save", fileName: "yellow.sav" });
      await deferred.promise;
    });
    await flushAsync(6);

    // Once the failed write settles, the deferred rev-2 acceptance is applied:
    // the stale rev-1 export dialog closes, the editor refreshes to Lv 19, and the alert stays visible.
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Lv 19");
    const alertTexts = Array.from(container.querySelectorAll('[role="alert"]')).map(
      (el) => el.textContent ?? "",
    );
    expect(alertTexts.some((t) => t.includes("newer save was accepted") && t.includes("Nothing was written"))).toBe(true);
  });

  it("does not revert a cloud rename while writing to a linked file", async () => {
    const write = createDeferred<WriteLinkedSaveFileResult>();
    const onWriteLinkedFile = vi.fn(() => write.promise);
    const cloud = { ...testRun, name: "Cloud rename" };
    let tracker = { version: 1 as const, activeRunId: testRun.id, runs: [cloud] };
    const { openExportDialog, rerender } = await mountWorkspace({
      onWriteLinkedFile,
      onCommitEditorSave: ({ updatedRun, summaryLabel }) => {
        if (!updatedRun || !summaryLabel) return;
        const next = runReducer(tracker, { type: "SYNC_FROM_SAVE", updatedRun, summaryLabel });
        tracker = { ...tracker, runs: next.runs };
      },
    });
    const dialog = openExportDialog();
    act(() => findEmulatorCheckbox(dialog)!.click());
    act(() => findButton(dialog, "Write to Linked File")!.click());
    expect(onWriteLinkedFile).toHaveBeenCalledOnce();
    // The accepted file and its trainer are unchanged. Only the tracker changed.
    rerender({ run: cloud });
    await act(async () => {
      write.resolve({ ok: true, fileName: "yellow.sav" });
      await write.promise;
    });
    await flushAsync(6);
    expect(tracker.runs[0].name).toBe("Cloud rename");
  });

  it("turns the isStillCurrent predicate false when the run's last save changes to a different trainer mid-write", async () => {
    const deferred = createDeferred<WriteLinkedSaveFileResult>();
    let capturedIsStillCurrent: (() => boolean) | undefined;
    const onWriteLinkedFile = vi.fn(
      (_expected: Uint8Array, _next: Uint8Array, options?: WriteLinkedSaveFileOptions) => {
        capturedIsStillCurrent = options?.isStillCurrent;
        return deferred.promise;
      },
    );
    const onCommitEditorSave = vi.fn();

    const { openExportDialog, rerender } = await mountWorkspace({ onWriteLinkedFile, onCommitEditorSave });
    const dialog = openExportDialog();
    act(() => {
      findEmulatorCheckbox(dialog)?.click();
    });
    act(() => {
      findButton(dialog, "Write to Linked File")?.click();
    });
    expect(capturedIsStillCurrent?.()).toBe(true);

    // Another tab or device syncs a different trainer's save into this run; the accepted
    // save revision this export was built on is unchanged.
    rerender({
      run: {
        ...testRun,
        lastSave: {
          fileName: "blue.sav",
          hash: "f".repeat(64),
          byteLength: yellowBytes.byteLength,
          acceptedAt: "2026-01-02T00:00:00.000Z",
          generation: 1 as const,
          gameHint: "yellow",
          gameHintLabel: "Gen 1 · Yellow",
          trainerName: "BLUE",
          trainerId: 65535,
          badgeCount: 2,
          pcBoxesComplete: true,
        },
      },
    });
    expect(capturedIsStillCurrent?.()).toBe(false);

    await act(async () => {
      deferred.resolve({ ok: true, fileName: "yellow.sav" });
      await deferred.promise;
    });
    await flushAsync(6);

    // The disk write finished, but ASH's edits must not be published into a run that now
    // belongs to BLUE's save.
    expect(onCommitEditorSave).not.toHaveBeenCalled();
  });

  it("ignores a file picked before a linked write started when its picker resolves mid-write", async () => {
    const pickerDeferred = createDeferred<StagedPickedSaveFile | null>();
    const onPickNativeCandidate = vi.fn(() => pickerDeferred.promise);
    const writeDeferred = createDeferred<WriteLinkedSaveFileResult>();
    const onWriteLinkedFile = vi.fn(() => writeDeferred.promise);
    const onCommitEditorSave = vi.fn();

    const baseProps: SaveEditorWorkspaceProps = {
      bundle: yellowBundle,
      dexIndex: yellowDex,
      run: {
        ...testRun,
        lastSave: {
          fileName: "yellow.sav",
          hash: yellowSha256,
          byteLength: yellowBytes.byteLength,
          acceptedAt: "2026-01-01T00:00:00.000Z",
          generation: 1 as const,
          gameHint: "yellow",
          gameHintLabel: "Gen 1 · Yellow",
          trainerName: "ASH",
          trainerId: 13579,
          badgeCount: 2,
          pcBoxesComplete: true,
        },
      },
      acceptedSave: null,
      canUseNativePicker: true,
      canWriteLinkedFile: true,
      linkedFileName: "yellow.sav",
      onPickNativeCandidate,
      onDropSaveCandidate: vi.fn(async () => null),
      onReadLinkedFile: vi.fn(async () => null),
      onWriteLinkedFile,
      onCommitEditorSave,
      onOpenTab: vi.fn(),
    };

    const renderWith = (nextProps: SaveEditorWorkspaceProps) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace {...nextProps} />
          </SettingsProvider>,
        );
      });
    };

    renderWith(baseProps);
    await flushAsync();

    act(() => {
      findButton(container, "Choose Save File")?.click();
    });
    expect(onPickNativeCandidate).toHaveBeenCalledTimes(1);

    renderWith({ ...baseProps, acceptedSave: makeAcceptedSave() });
    await flushAsync();
    expect(findButton(container, "Switch File")).toBeUndefined();

    const exportBtn = findButton(container, "Export .sav");
    expect(exportBtn).toBeDefined();
    act(() => {
      exportBtn?.click();
    });
    const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    act(() => {
      findEmulatorCheckbox(dialog!)?.click();
    });
    act(() => {
      findButton(dialog!, "Write to Linked File")?.click();
    });
    expect(onWriteLinkedFile).toHaveBeenCalledTimes(1);

    // The earlier pick (a different trainer's file) lands while the write is still pending.
    const blueBytes = buildYellowSave({ pikachuLevel: 12, potionCount: 3, moneyHundreds: 10, trainerName: "BLUE" });
    await act(async () => {
      pickerDeferred.resolve({ file: new File([blueBytes.slice()], "blue.sav"), fileName: "blue.sav", handle: null });
      await pickerDeferred.promise;
    });
    await flushAsync(8);

    // The locked write dialog stays up and the editor still shows the save being written.
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Different trainer than this run");
    expect(container.textContent).toContain("Lv 18");

    await act(async () => {
      writeDeferred.resolve({ ok: true, fileName: "yellow.sav" });
      await writeDeferred.promise;
    });
    await flushAsync(6);
    expect(onCommitEditorSave).toHaveBeenCalledTimes(1);
    expect(onCommitEditorSave.mock.calls[0][0].mode).toBe("write-linked");
  });

  it("does not publish stale edits to the tracker if a newer save is accepted during a deferred close(), and reports disk success separately from the skipped tracker update", async () => {
    const mock = createDeferredCloseHandle(yellowBytes, "yellow.sav");
    const locks = createSerializingLockManager();
    const onCommitEditorSave = vi.fn();
    const onWriteLinkedFile = vi.fn(
      (expectedBytes: Uint8Array, newBytes: Uint8Array, options?: WriteLinkedSaveFileOptions) =>
        writeVerifiedSaveFileHandle(mock.handle, expectedBytes, newBytes, {
          ...options,
          runId: testRun.id,
          locks,
        }),
    );

    const { openExportDialog, rerender } = await mountWorkspace({
      onWriteLinkedFile,
      onCommitEditorSave,
    });

    // Make a real edit so the bytes written to disk differ from rev 1.
    act(() => {
      findButton(container, "Trainer")?.click();
    });
    act(() => {
      findButton(container, "Max")?.click();
    });
    expect(container.querySelector('aside[aria-label="Live Patch & Safety"]')?.textContent).toContain("Live Patch1");

    const dialog = openExportDialog();
    act(() => {
      findEmulatorCheckbox(dialog)?.click();
    });
    act(() => {
      findButton(dialog, "Write to Linked File")?.click();
    });

    // Wait until writeVerifiedSaveFileHandle has passed its pre-close isStillCurrent() check and entered close().
    await act(async () => {
      await mock.closeStarted.promise;
    });

    // A newer save is accepted for the run while close() is still in flight.
    const newerBytes = buildYellowSave({ pikachuLevel: 21, potionCount: 9, moneyHundreds: 75 });
    const newerSha = await computeSha256Hex(newerBytes);
    rerender({
      acceptedSave: makeAcceptedSave({
        revision: 2,
        bytes: newerBytes,
        sha256: newerSha,
      }),
    });

    // Let close() finish committing to disk and post-close verification succeed.
    await act(async () => {
      mock.closeGate.resolve();
      await Promise.resolve();
    });
    await flushAsync(8);

    // Disk WAS written with the edited bytes, but the stale revision MUST NOT be published to the tracker.
    expect(Array.from(mock.getDisk())).not.toEqual(Array.from(yellowBytes));
    expect(onCommitEditorSave).not.toHaveBeenCalled();

    // The player is clearly told both facts separately: disk written & verified (+ requested backup)
    // AND tracker not updated because a newer save was accepted, with reload/sync guidance.
    const alertTexts = Array.from(container.querySelectorAll('[role="alert"]')).map(
      (el) => el.textContent ?? "",
    );
    const combinedAlerts = alertTexts.join(" ");
    expect(combinedAlerts).toContain('Wrote and verified your edited save on disk ("yellow.sav")');
    expect(combinedAlerts).toContain("backup download");
    expect(combinedAlerts).toContain("requested");
    expect(combinedAlerts).toContain("did not update your tracker");
    expect(combinedAlerts).toContain("newer save was accepted");
    expect(combinedAlerts).toContain('Reload or sync "yellow.sav"');
  });

  it("does not publish stale edits if a newer save is accepted while finalizeAfterCommit is hashing after onWriteLinkedFile resolves", async () => {
    const hashStarted = createDeferred<void>();
    const hashGate = createDeferred<ArrayBuffer>();
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    let interceptNextDigest = false;
    const digestSpy = vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      if (interceptNextDigest) {
        interceptNextDigest = false;
        hashStarted.resolve();
        return hashGate.promise;
      }
      return origDigest(algorithm, data);
    });

    try {
      const onCommitEditorSave = vi.fn();
      const onWriteLinkedFile = vi.fn(async () => ({ ok: true as const, fileName: "yellow.sav" }));
      const { openExportDialog, rerender } = await mountWorkspace({
        onWriteLinkedFile,
        onCommitEditorSave,
      });

      // Turn off auto-backup to also cover the no-backup unpublished message branch.
      const autoBackupCheckbox = Array.from(container.querySelectorAll<HTMLLabelElement>("label"))
        .find((el) => el.textContent?.includes("Auto-backup"))
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      expect(autoBackupCheckbox?.checked).toBe(true);
      act(() => {
        autoBackupCheckbox?.click();
      });
      expect(autoBackupCheckbox?.checked).toBe(false);

      const dialog = openExportDialog();
      act(() => {
        findEmulatorCheckbox(dialog)?.click();
      });

      const newerBytes = buildYellowSave({ pikachuLevel: 23, potionCount: 7, moneyHundreds: 80 });
      const newerSha = await computeSha256Hex(newerBytes);

      interceptNextDigest = true;
      act(() => {
        findButton(dialog, "Write to Linked File")?.click();
      });
      await act(async () => {
        await hashStarted.promise;
      });

      // Newer save arrives after onWriteLinkedFile succeeded, while finalizeAfterCommit awaits computeSha256Hex.
      rerender({
        acceptedSave: makeAcceptedSave({
          revision: 2,
          bytes: newerBytes,
          sha256: newerSha,
        }),
      });

      await act(async () => {
        hashGate.resolve(new Uint8Array(32).buffer);
        await Promise.resolve();
      });
      await flushAsync(8);

      expect(onCommitEditorSave).not.toHaveBeenCalled();
      const combinedAlerts = Array.from(container.querySelectorAll('[role="alert"]'))
        .map((el) => el.textContent ?? "")
        .join(" ");
      expect(combinedAlerts).toContain('Wrote and verified your edited save on disk ("yellow.sav")');
      expect(combinedAlerts).not.toContain("backup download");
      expect(combinedAlerts).toContain("did not update your tracker");
      expect(combinedAlerts).toContain('Reload or sync "yellow.sav"');
    } finally {
      digestSpy.mockRestore();
    }
  });

  it("applies a deferred accepted-save update after a failed write without clobbering post-commit state after a successful write", async () => {
    // Part 1: Failed write -> deferred accepted save is applied once the write settles.
    const failedDeferred = createDeferred<WriteLinkedSaveFileResult>();
    const failedWriteSpy = vi.fn(() => failedDeferred.promise);
    const first = await mountWorkspace({ onWriteLinkedFile: failedWriteSpy });
    expect(container.textContent).toContain("Lv 18");

    const dialog1 = first.openExportDialog();
    act(() => {
      findEmulatorCheckbox(dialog1)?.click();
    });
    act(() => {
      findButton(dialog1, "Write to Linked File")?.click();
    });

    const newerBytes = buildYellowSave({ pikachuLevel: 22, potionCount: 8, moneyHundreds: 60 });
    const newerSha = await computeSha256Hex(newerBytes);
    first.rerender({
      acceptedSave: makeAcceptedSave({
        revision: 2,
        bytes: newerBytes,
        sha256: newerSha,
      }),
    });

    // While pending, dialog stays open and screen still shows rev 1 (Lv 18).
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.textContent).toContain("Lv 18");

    await act(async () => {
      failedDeferred.resolve({
        ok: false,
        reason: "write-failed",
        fileName: "yellow.sav",
        message: "disk busy",
      });
      await failedDeferred.promise;
    });
    await flushAsync(6);

    // After the failed write settles, the deferred rev-2 save replaces the stale preview and snapshot,
    // while keeping the write failure alert visible.
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Lv 22");
    expect(container.textContent).not.toContain("Lv 18");
    const failureAlerts = Array.from(container.querySelectorAll('[role="alert"]')).map(
      (el) => el.textContent ?? "",
    );
    expect(failureAlerts.some((t) => t.includes("disk busy") && t.includes("LockeLab's write did not go through"))).toBe(true);

    // Part 2: Successful write-and-publish -> post-commit state wins even if acceptedSave prop still holds rev 1.
    act(() => {
      root.unmount();
    });
    root = createRoot(container);

    const successDeferred = createDeferred<WriteLinkedSaveFileResult>();
    const onCommitEditorSave = vi.fn();
    const successWriteSpy = vi.fn(() => successDeferred.promise);
    const second = await mountWorkspace({
      onWriteLinkedFile: successWriteSpy,
      onCommitEditorSave,
    });

    act(() => {
      findButton(container, "Trainer")?.click();
    });
    act(() => {
      findButton(container, "Max")?.click();
    });
    expect(container.querySelector('aside[aria-label="Live Patch & Safety"]')?.textContent).toContain("Live Patch1");

    const dialog2 = second.openExportDialog();
    act(() => {
      findEmulatorCheckbox(dialog2)?.click();
    });
    act(() => {
      findButton(dialog2, "Write to Linked File")?.click();
    });

    await act(async () => {
      successDeferred.resolve({ ok: true, fileName: "yellow.sav" });
      await successDeferred.promise;
    });
    await flushAsync(6);

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(onCommitEditorSave).toHaveBeenCalledTimes(1);
    const moneyInput = container.querySelector<HTMLInputElement>('input[type="number"]');
    expect(moneyInput?.value).toBe("999999");
    expect(container.textContent).not.toContain("pending edit");
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Wrote verified changes directly to "yellow.sav"',
    );
  });

  it("disables sync review controls inside the export dialog while a linked write is pending and re-enables them after failure", async () => {
    // Use a matching trainer so the save is eligible for linked write + run sync, while triggering
    // SaveSyncReviewPanel via a missing previously-matched Pokémon and an ambiguous species match.
    const reviewRun: RunState = {
      ...testRun,
      lastSave: {
        fileName: "yellow.sav",
        hash: "different-hash",
        byteLength: yellowBytes.byteLength,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        generation: 1,
        gameHint: "yellow",
        gameHintLabel: "Gen 1 · Yellow",
        trainerName: "ASH",
        trainerId: 13579,
        badgeCount: 2,
        pcBoxesComplete: true,
      },
      encounters: {
        starter: {
          locationId: "starter",
          outcome: "missed",
          pokemonSlug: null,
          nickname: "",
          level: null,
          status: "party",
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
        "route-1": {
          locationId: "route-1",
          outcome: "caught",
          pokemonSlug: "pidgey",
          nickname: "BIRB",
          level: 5,
          status: "party",
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
          saveIdentity: "g1:12345:1234:test",
        },
        "viridian-forest": {
          locationId: "viridian-forest",
          outcome: "caught",
          pokemonSlug: "pikachu",
          nickname: "ZAP",
          level: 10,
          status: "box",
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
    };

    const deferred = createDeferred<WriteLinkedSaveFileResult>();
    const onWriteLinkedFile = vi.fn(() => deferred.promise);
    const { openExportDialog } = await mountWorkspace({
      run: reviewRun,
      onWriteLinkedFile,
    });

    const dialog = openExportDialog();
    const matchSelect = dialog.querySelector<HTMLSelectElement>('select[aria-label^="Match for "]')!;
    const keepMissingBtn = findButton(dialog, "Keep")!;
    const markDeadBtn = findButton(dialog, "Mark Dead")!;
    const locationSelect = dialog.querySelector<HTMLSelectElement>('select[aria-label^="Location for "]')!;
    expect(matchSelect).not.toBeNull();
    expect(keepMissingBtn).toBeDefined();
    expect(markDeadBtn).toBeDefined();
    expect(locationSelect).not.toBeNull();
    expect(matchSelect.disabled).toBe(false);
    expect(keepMissingBtn.disabled).toBe(false);
    expect(locationSelect.disabled).toBe(false);

    // Resolve the ambiguous match as a new encounter and pick a missing-Pokémon resolution so Write unlocks.
    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      valueSetter?.call(matchSelect, "new");
      matchSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => {
      keepMissingBtn.click();
      findEmulatorCheckbox(dialog)?.click();
    });
    const writeBtn = findButton(dialog, "Write to Linked File")!;
    expect(writeBtn.disabled).toBe(false);

    act(() => {
      writeBtn.click();
    });

    // While the write is pending, every sync review control is disabled and cannot mutate decisions.
    expect(dialog.querySelector<HTMLSelectElement>('select[aria-label^="Match for "]')?.disabled).toBe(true);
    expect(findButton(dialog, "Keep")?.disabled).toBe(true);
    expect(findButton(dialog, "Mark Dead")?.disabled).toBe(true);
    expect(findButton(dialog, "Released")?.disabled).toBe(true);
    expect(dialog.querySelector<HTMLSelectElement>('select[aria-label^="Location for "]')?.disabled).toBe(true);

    act(() => {
      markDeadBtn.click();
    });
    expect(keepMissingBtn.getAttribute("aria-pressed")).toBe("true");
    expect(markDeadBtn.getAttribute("aria-pressed")).toBe("false");

    // Once the write settles with a failure, the review controls re-enable.
    await act(async () => {
      deferred.resolve({
        ok: false,
        reason: "write-failed",
        fileName: "yellow.sav",
        message: "busy",
      });
      await deferred.promise;
    });
    await flushAsync(4);

    expect(dialog.querySelector<HTMLSelectElement>('select[aria-label^="Match for "]')?.disabled).toBe(false);
    expect(findButton(dialog, "Keep")?.disabled).toBe(false);
    expect(dialog.querySelector<HTMLSelectElement>('select[aria-label^="Location for "]')?.disabled).toBe(false);
  });

  it("disables rollback radio controls in SaveSyncReviewPanel when disabled={true} and restricts mismatched saves in the export dialog to plain copy download", async () => {
    const mismatchedRun: RunState = {
      ...testRun,
      lastSave: {
        fileName: "yellow.sav",
        hash: "different-hash",
        byteLength: yellowBytes.byteLength,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        generation: 1,
        gameHint: "yellow",
        gameHintLabel: "Gen 1 · Yellow",
        trainerName: "BLUE",
        trainerId: 65535,
        badgeCount: 0,
        pcBoxesComplete: true,
      },
    };

    // 1. In the Save Editor export dialog, a mismatched trainer restricts export to Download a copy only.
    const { openExportDialog } = await mountWorkspace({ run: mismatchedRun });
    const dialog = openExportDialog();
    expect(findButton(dialog, "Download a copy")).toBeDefined();
    expect(findButton(dialog, "Write to Linked File")).toBeUndefined();
    expect(findButton(dialog, "Download & use as active save")).toBeUndefined();
    expect(findEmulatorCheckbox(dialog)).toBeNull();
    expect(dialog.textContent).toContain("Different trainer than this run");
    act(() => {
      findButton(dialog, "Cancel")?.click();
    });

    // 2. SaveSyncReviewPanel itself still disables rollback radios when disabled={true}.
    const parsedYellow = parseSaveBuffer(yellowBytes.slice().buffer, "yellow.sav");
    const plan = buildSaveSyncPlan(parsedYellow, yellowBundle, mismatchedRun);
    const decisions = createInitialSaveSyncDecisions(plan, mismatchedRun.name);
    const onChangeDecisions = vi.fn();
    const panelContainer = document.createElement("div");
    document.body.appendChild(panelContainer);
    const panelRoot = createRoot(panelContainer);
    try {
      act(() => {
        panelRoot.render(
          <SaveSyncReviewPanel
            bundle={yellowBundle}
            run={mismatchedRun}
            plan={plan}
            decisions={decisions}
            disabled
            onChangeDecisions={onChangeDecisions}
          />,
        );
      });
      const radios = Array.from(panelContainer.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      expect(radios).toHaveLength(3);
      expect(radios.every((r) => r.disabled)).toBe(true);
      act(() => {
        radios[1]?.click();
      });
      expect(onChangeDecisions).not.toHaveBeenCalled();
    } finally {
      act(() => {
        panelRoot.unmount();
      });
      panelContainer.remove();
    }
  });

  it("keeps global app shortcuts (including Escape) inactive while the export dialog is open and during a pending linked write", async () => {
    saveLifecycleStore.clearAll();
    resetInMemorySaveHandlesForTests();
    localStorage.setItem("lockelab:shortcuts-tour-seen:v1", "true");

    const mock = createDeferredCloseHandle(yellowBytes, "yellow.sav");
    const locks = createSerializingLockManager();
    const win = window as Window & {
      showOpenFilePicker?: () => Promise<FileSystemFileHandleLike[]>;
    };
    const origPicker = win.showOpenFilePicker;
    const origLocks = navigator.locks;
    win.showOpenFilePicker = vi.fn(async () => [mock.handle]);
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

    try {
      await import("./KeyboardShortcutsModal");
      await import("../data/save");
      await act(async () => {
        root.render(
          <SettingsProvider>
            <RunProvider>
              <TabProvider runId={testRun.id} gameId="yellow">
                <WorkspaceShell
                  bundle={yellowBundle}
                  dexIndex={yellowDex}
                  activeRun={testRun}
                  isLegalModalOpen={false}
                  isNewRunOpen={false}
                  onOpenNewRun={vi.fn()}
                  onImportRunFile={vi.fn()}
                  onExportRun={vi.fn()}
                  onExportAllRuns={vi.fn()}
                  onOpenLegal={vi.fn()}
                  onShowToast={vi.fn()}
                />
              </TabProvider>
            </RunProvider>
          </SettingsProvider>,
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      // Switch to Save Editor via global shortcut `s` and load/link yellow.sav via native picker.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      const chooseBtn = findButton(container, "Choose Save File");
      expect(chooseBtn).toBeDefined();
      await act(async () => {
        chooseBtn?.click();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      const exportBtn = findButton(container, "Export .sav");
      expect(exportBtn).toBeDefined();
      await act(async () => {
        exportBtn?.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
      expect(dialog).not.toBeNull();
      expect(dialog?.textContent).toContain("Verified Save Patch Preview");

      // While the export dialog is open and idle, Escape closes the dialog without triggering global shortcuts.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(document.body.textContent).not.toContain("Keyboard Shortcuts");

      // Re-open and start a linked write so Escape is blocked from closing the export dialog.
      await act(async () => {
        findButton(container, "Export .sav")?.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      const pendingDialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
      expect(pendingDialog).not.toBeNull();

      await act(async () => {
        findEmulatorCheckbox(pendingDialog!)?.click();
      });
      await act(async () => {
        findButton(pendingDialog!, "Write to Linked File")?.click();
        await mock.closeStarted.promise;
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      // Pressing Escape (or other global shortcuts) during the pending write must NOT open
      // Keyboard Shortcuts or trigger navigation, and the export dialog stays open.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const dialogsDuringWrite = Array.from(document.body.querySelectorAll('[role="dialog"]'));
      expect(dialogsDuringWrite).toHaveLength(1);
      expect(dialogsDuringWrite[0]?.textContent).toContain("Verified Save Patch Preview");
      expect(document.body.textContent).not.toContain("Keyboard Shortcuts");

      // Finish the write; once the export dialog closes, global Escape opens Keyboard Shortcuts again.
      await act(async () => {
        mock.closeGate.resolve();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      expect(document.body.textContent).toContain("Keyboard Shortcuts");
      await act(async () => {
        root.unmount();
      });
    } finally {
      if (origPicker === undefined) {
        delete win.showOpenFilePicker;
      } else {
        win.showOpenFilePicker = origPicker;
      }
      Object.defineProperty(navigator, "locks", {
        value: origLocks,
        configurable: true,
      });
      saveLifecycleStore.clearAll();
      resetInMemorySaveHandlesForTests();
    }
  });
});

const noop = () => {};

describe("SaveEditorWorkspace mismatch export controls", () => {
  it("offers only plain Download a copy when a save is in the mismatch state, even with syncToRunOnSave enabled", () => {
    const guards = computeEditorExportGuards({
      copyOnly: false,
      canWriteLinkedFile: true,
      isDraftStaleAgainstActive: false,
      hasIdentityMismatch: true,
      isUnlinkedLoad: true,
      syncToRunOnSave: true,
      reviewBlocked: false,
      createSeparateRunSelected: false,
    });

    const footerHtml = renderToStaticMarkup(
      <SaveEditorExportFooter
        copyOnly={false}
        mismatchCopyOnly
        canWriteLinkedFile
        isDraftStaleAgainstActive={false}
        isWritingDisk={false}
        syncToRunOnSave
        exportGuards={guards}
        onToggleSyncToRun={noop}
        onCancel={noop}
        onWriteLinked={noop}
        onDownloadCopy={noop}
        onDownloadActive={noop}
      />,
    );

    expect(footerHtml).toContain("Download a copy");
    expect(footerHtml).not.toContain("Write to Linked File");
    expect(footerHtml).not.toContain("Download &amp; use as active save");
    expect(footerHtml).not.toContain("Also sync edits to LockeLab run");

    const bannerHtml = renderToStaticMarkup(
      <SaveEditorMismatchBanner
        mismatch={{
          isGameMismatch: false,
          isTrainerMismatch: true,
          reasons: [
            "Different trainer detected: incoming save is BRENDAN (ID 12345 / SID 54321), previous was MAY (ID 12345 / SID 54321).",
          ],
        }}
        detailNote="Writing to the linked file and syncing edits into this run are disabled on a mismatch. Only Download a copy is available."
      />,
    );
    expect(bannerHtml).toContain("Different trainer than this run");
    expect(bannerHtml).toContain("Writing to the linked file and syncing edits into this run are disabled");
    expect(bannerHtml).toContain("Download a copy");
  });

  it("offers linked write, active-save download, and run sync when the save matches the run", () => {
    const guards = computeEditorExportGuards({
      copyOnly: false,
      canWriteLinkedFile: true,
      isDraftStaleAgainstActive: false,
      hasIdentityMismatch: false,
      isUnlinkedLoad: false,
      syncToRunOnSave: true,
      reviewBlocked: false,
      createSeparateRunSelected: false,
    });

    const footerHtml = renderToStaticMarkup(
      <SaveEditorExportFooter
        copyOnly={false}
        mismatchCopyOnly={false}
        canWriteLinkedFile
        isDraftStaleAgainstActive={false}
        isWritingDisk={false}
        syncToRunOnSave
        exportGuards={guards}
        onToggleSyncToRun={noop}
        onCancel={noop}
        onWriteLinked={noop}
        onDownloadCopy={noop}
        onDownloadActive={noop}
      />,
    );

    expect(footerHtml).toContain("Write to Linked File");
    expect(footerHtml).toContain("Download a copy");
    expect(footerHtml).toContain("Download &amp; use as active save");
    expect(footerHtml).toContain("Also sync edits to LockeLab run");
  });
});

describe("SaveEditorWorkspace async identity and revision re-validation", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, String(value)),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    vi.unstubAllGlobals();
  });

  const ashLastSave = {
    fileName: "yellow.sav",
    hash: yellowSha256,
    byteLength: yellowBytes.byteLength,
    acceptedAt: "2026-01-01T00:00:00.000Z",
    generation: 1 as const,
    gameHint: "yellow",
    gameHintLabel: "Gen 1 · Yellow",
    trainerName: "ASH",
    trainerId: 13579,
    badgeCount: 2,
    pcBoxesComplete: true,
  };

  it("re-checks current run.lastSave and acceptedSave after a deferred native picker resolves so an acceptance arriving mid-pick blocks a different-trainer file from replacing the link", async () => {
    const pickerDeferred = createDeferred<StagedPickedSaveFile | null>();
    const onPickNativeCandidate = vi.fn(() => pickerDeferred.promise);
    const onCommitEditorSave = vi.fn();

    const props: SaveEditorWorkspaceProps = {
      bundle: yellowBundle,
      dexIndex: yellowDex,
      run: testRun, // No lastSave yet when the picker opens
      acceptedSave: null,
      canUseNativePicker: true,
      canWriteLinkedFile: false,
      linkedFileName: null,
      onPickNativeCandidate,
      onDropSaveCandidate: vi.fn(async () => null),
      onReadLinkedFile: vi.fn(async () => null),
      onWriteLinkedFile: vi.fn(async () => ({ ok: true as const, fileName: "yellow.sav" })),
      onCommitEditorSave,
      onOpenTab: vi.fn(),
    };

    const renderWith = (nextProps: SaveEditorWorkspaceProps) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace {...nextProps} />
          </SettingsProvider>,
        );
      });
    };

    renderWith(props);
    await flushAsync();

    // Open the native picker while run.lastSave is still undefined and acceptedSave is null.
    const chooseBtn = findButton(container, "Choose Save File");
    expect(chooseBtn).toBeDefined();
    act(() => {
      chooseBtn?.click();
    });
    expect(onPickNativeCandidate).toHaveBeenCalledTimes(1);

    // While the native picker is open, the first auto-sync for the run completes with Trainer ASH.
    Object.assign(props, {
      run: { ...testRun, lastSave: ashLastSave },
      acceptedSave: makeAcceptedSave({ revision: 1, bytes: yellowBytes.slice(), sha256: yellowSha256 }),
      linkedFileName: "yellow.sav",
      canWriteLinkedFile: true,
    });
    renderWith(props);
    await flushAsync();
    expect(container.textContent).toContain("Lv 18");

    // User finishes picking a save from a different trainer (BLUE) with a writable handle.
    const blueBytes = buildYellowSave({ pikachuLevel: 12, potionCount: 3, moneyHundreds: 10, trainerName: "BLUE" });
    const blueHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "blue.sav",
      async getFile() {
        return new File([blueBytes.slice()], "blue.sav");
      },
    };
    await act(async () => {
      pickerDeferred.resolve({
        file: new File([blueBytes.slice()], "blue.sav"),
        fileName: "blue.sav",
        handle: blueHandle,
      });
      await pickerDeferred.promise;
    });
    await flushAsync(8);

    // Must NOT replace the newly accepted link or commit BLUE as active save.
    expect(onCommitEditorSave).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Different trainer than this run");

    // Opened unlinked: Export Preview must offer only plain Download a copy.
    const exportBtn = findButton(container, "Export .sav");
    expect(exportBtn).toBeDefined();
    act(() => {
      exportBtn?.click();
    });
    const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(findButton(dialog!, "Download a copy")).toBeDefined();
    expect(findButton(dialog!, "Write to Linked File")).toBeUndefined();
    expect(findButton(dialog!, "Download & use as active save")).toBeUndefined();
    expect(dialog?.textContent).not.toContain("Also sync edits to LockeLab run");
  });

  it("aborts a deferred linked-file read when an acceptance arrives before the read resolves and re-validates hash/identity against current run.lastSave", async () => {
    const readDeferred = createDeferred<File | null>();
    let readCallCount = 0;
    const onReadLinkedFile = vi.fn(() => {
      readCallCount += 1;
      // First call is mount fallback (return null so empty state stays visible); second is button click.
      return readCallCount === 1 ? Promise.resolve(null) : readDeferred.promise;
    });
    const onCommitEditorSave = vi.fn();

    const props: SaveEditorWorkspaceProps = {
      bundle: yellowBundle,
      dexIndex: yellowDex,
      run: testRun,
      acceptedSave: null,
      canUseNativePicker: true,
      canWriteLinkedFile: true,
      linkedFileName: "yellow.sav",
      onPickNativeCandidate: vi.fn(async () => null),
      onDropSaveCandidate: vi.fn(async () => null),
      onReadLinkedFile,
      onWriteLinkedFile: vi.fn(async () => ({ ok: true as const, fileName: "yellow.sav" })),
      onCommitEditorSave,
      onOpenTab: vi.fn(),
    };

    const renderWith = (nextProps: SaveEditorWorkspaceProps) => {
      act(() => {
        root.render(
          <SettingsProvider>
            <SaveEditorWorkspace {...nextProps} />
          </SettingsProvider>,
        );
      });
    };

    renderWith(props);
    await flushAsync();

    // Trigger manual linked-file read while acceptedSave is null.
    const loadLinkedBtn = findButton(container, "Load Linked (yellow.sav)");
    expect(loadLinkedBtn).toBeDefined();
    act(() => {
      loadLinkedBtn?.click();
    });
    expect(onReadLinkedFile).toHaveBeenCalledTimes(2);

    // An acceptance arrives while the linked-file read is still pending.
    Object.assign(props, {
      run: { ...testRun, lastSave: ashLastSave },
      acceptedSave: makeAcceptedSave({ revision: 1, bytes: yellowBytes.slice(), sha256: yellowSha256 }),
    });
    renderWith(props);
    await flushAsync();
    expect(container.textContent).toContain("Lv 18");

    // Stale linked-file read now resolves with a different trainer's save (BLUE, Lv 12).
    const blueBytes = buildYellowSave({ pikachuLevel: 12, potionCount: 3, moneyHundreds: 10, trainerName: "BLUE" });
    await act(async () => {
      readDeferred.resolve(new File([blueBytes.slice()], "yellow.sav"));
      await readDeferred.promise;
    });
    await flushAsync(8);

    // Must abort without committing or clobbering the accepted Lv 18 save.
    expect(onCommitEditorSave).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Lv 18");
    expect(container.textContent).not.toContain("Lv 12");

    // Part 2: Even when acceptedSave stays null, if run.lastSave updates mid-read, the changed file is rejected.
    act(() => {
      root.unmount();
    });
    root = createRoot(container);

    const readDeferred2 = createDeferred<File | null>();
    let readCallCount2 = 0;
    const onReadLinkedFile2 = vi.fn(() => {
      readCallCount2 += 1;
      return readCallCount2 === 1 ? Promise.resolve(null) : readDeferred2.promise;
    });
    const onCommitEditorSave2 = vi.fn();
    const props2: SaveEditorWorkspaceProps = {
      ...props,
      run: testRun,
      acceptedSave: null,
      onReadLinkedFile: onReadLinkedFile2,
      onCommitEditorSave: onCommitEditorSave2,
    };
    renderWith(props2);
    await flushAsync();

    act(() => {
      findButton(container, "Load Linked (yellow.sav)")?.click();
    });
    expect(onReadLinkedFile2).toHaveBeenCalledTimes(2);

    // run.lastSave is populated while onReadLinkedFile2 is pending (still acceptedSave = null).
    Object.assign(props2, { run: { ...testRun, lastSave: ashLastSave } });
    renderWith(props2);
    await flushAsync(2);

    await act(async () => {
      readDeferred2.resolve(new File([blueBytes.slice()], "yellow.sav"));
      await readDeferred2.promise;
    });
    await flushAsync(8);

    expect(onCommitEditorSave2).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Your linked file has changed. Review it in Link Save before editing.");
  });

  it("opens a matching-trainer Emerald save unlinked and copy-only in SaveEditorWorkspace when the run's last accepted save was from a different generation (Gold)", async () => {
    const emeraldBundle = loadTestBundle("emerald");
    const emeraldDex = buildDerivedDexIndex(emeraldBundle);
    const emeraldBytes = gba("emerald"); // trainer TEST, ID 4242, SID 4660
    const emeraldRunWithGoldLastSave: RunState = {
      id: "run-emerald-gold-last",
      name: "Emerald Run",
      gameId: "emerald",
      createdAt: "2026-01-01T00:00:00.000Z",
      rules: [],
      encounters: {},
      beatenTrainers: {},
      lastSave: {
        fileName: "gold.sav",
        hash: "b".repeat(64),
        byteLength: 0x8000,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        generation: 2,
        gameHint: "gold",
        gameHintLabel: "Gen 2 · Gold / Silver",
        trainerName: "TEST",
        trainerId: 4242,
        secretId: null,
        badgeCount: 1,
        pcBoxesComplete: true,
      },
    };
    const onCommitEditorSave = vi.fn();
    const emeraldHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "emerald.sav",
      async getFile() {
        return new File([emeraldBytes.slice()], "emerald.sav");
      },
    };

    act(() => {
      root.render(
        <SettingsProvider>
          <SaveEditorWorkspace
            bundle={emeraldBundle}
            dexIndex={emeraldDex}
            run={emeraldRunWithGoldLastSave}
            acceptedSave={null}
            canUseNativePicker
            canWriteLinkedFile
            linkedFileName="gold.sav"
            onPickNativeCandidate={vi.fn(async () => ({
              file: new File([emeraldBytes.slice()], "emerald.sav"),
              fileName: "emerald.sav",
              handle: emeraldHandle,
            }))}
            onDropSaveCandidate={vi.fn(async () => null)}
            onReadLinkedFile={vi.fn(async () => null)}
            onWriteLinkedFile={vi.fn(async () => ({ ok: true as const, fileName: "emerald.sav" }))}
            onCommitEditorSave={onCommitEditorSave}
            onOpenTab={vi.fn()}
          />
        </SettingsProvider>,
      );
    });
    await flushAsync();

    act(() => {
      findButton(container, "Choose Save File")?.click();
    });
    await flushAsync(8);

    expect(onCommitEditorSave).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Save does not match this run's game");
    expect(container.textContent).toContain("Save game changed from Gen 2 · Gold / Silver to Gen 3 · Emerald.");

    act(() => {
      findButton(container, "Export .sav")?.click();
    });
    const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(findButton(dialog!, "Download a copy")).toBeDefined();
    expect(findButton(dialog!, "Write to Linked File")).toBeUndefined();
    expect(findButton(dialog!, "Download & use as active save")).toBeUndefined();
    expect(dialog?.textContent).not.toContain("Also sync edits to LockeLab run");
  });
});

describe("Lab Surgical Workbench Save Editor workspace (#64)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    const store = new Map<string, string>();
    store.set(
      "lockelab:settings:v1",
      JSON.stringify({
        uiStyle: "lab",
        theme: "classic",
        accent: "default",
        density: "comfortable",
      }),
    );
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, String(value)),
    });
    document.documentElement.dataset.uiStyle = "lab";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.uiStyle;
  });

  async function mountLabEmerald(overrides: Partial<SaveEditorWorkspaceProps> = {}) {
    const emeraldBytes = gba("emerald");
    const emeraldBundle = loadTestBundle("emerald");
    const emeraldDex = buildDerivedDexIndex(emeraldBundle);
    const sha256 = await computeSha256Hex(emeraldBytes);
    const run: RunState = {
      ...testRun,
      id: "run-lab-emerald",
      gameId: "emerald",
    };
    const accepted: AcceptedSaveRecord = {
      runId: run.id,
      revision: 1,
      fileName: "emerald.sav",
      bytes: emeraldBytes,
      byteLength: emeraldBytes.byteLength,
      sha256,
      source: "manual-import",
      acceptedAt: Date.UTC(2026, 0, 1),
      hasPersistentLink: true,
    };

    act(() => {
      root.render(
        <SettingsProvider>
          <SaveEditorWorkspace
            bundle={emeraldBundle}
            dexIndex={emeraldDex}
            run={run}
            acceptedSave={accepted}
            canUseNativePicker
            canWriteLinkedFile
            linkedFileName="emerald.sav"
            onPickNativeCandidate={vi.fn(async () => null)}
            onDropSaveCandidate={vi.fn(async () => null)}
            onReadLinkedFile={vi.fn(async () => null)}
            onWriteLinkedFile={vi.fn(async () => ({ ok: true as const, fileName: "emerald.sav" }))}
            onCommitEditorSave={vi.fn()}
            onOpenTab={vi.fn()}
            {...overrides}
          />
        </SettingsProvider>,
      );
    });
    await flushAsync();
    return { emeraldBundle, emeraldDex, emeraldBytes, run };
  }

  it("renders fused .ce-sheet-lab command header (desktop Export .sav + mobile inline Revert & omitted top Export .sav), safety banners above the grid, and sticky 272px xl Live Patch rail", async () => {
    const mismatchedRun: RunState = {
      ...testRun,
      id: "run-lab-emerald",
      gameId: "emerald",
      lastSave: {
        fileName: "emerald.sav",
        hash: "other-hash",
        byteLength: 131072,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        generation: 3,
        gameHint: "emerald",
        gameHintLabel: "Gen 3 · Emerald",
        trainerName: "OTHER",
        trainerId: 99999,
        badgeCount: 0,
        pcBoxesComplete: true,
      },
    };
    await mountLabEmerald({ run: mismatchedRun });

    const header = container.querySelector("header.ce-sheet-lab");
    expect(header).not.toBeNull();
    expect(header?.textContent).toContain("emerald.sav");
    expect(header?.textContent).toContain("Checksums OK");

    // Mobile-only inline Revert button sits beside sub-tabs; desktop right actions wrapper (containing top Export .sav) is hidden on <sm.
    const mobileRevertBtn = header?.querySelector<HTMLButtonElement>('button[aria-label="Revert all pending edits"]');
    expect(mobileRevertBtn?.className).toContain("sm:hidden");
    const desktopExportBtn = Array.from(header?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Export .sav"),
    );
    expect(desktopExportBtn?.parentElement?.className).toContain("hidden");
    expect(desktopExportBtn?.parentElement?.className).toContain("sm:flex");

    // Safety banner renders above the workbench grid.
    const grid = container.querySelector('[class*="xl:grid-cols-[minmax(0,1fr)_272px]"]');
    expect(grid).not.toBeNull();
    const mismatchBanner = container.querySelector('[role="alert"]');
    expect(mismatchBanner).not.toBeNull();
    expect(mismatchBanner!.compareDocumentPosition(grid!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Docked Live Patch & Safety rail is sticky at xl and contains backup + Verify & Export .sav controls.
    const rail = container.querySelector('aside[aria-label="Live Patch & Safety"]');
    expect(rail).not.toBeNull();
    expect(rail?.className).toContain("xl:sticky");
    expect(rail?.textContent).toContain("Auto-backup .bak");
    expect(rail?.textContent).toContain("Download untouched .bak");
    expect(rail?.textContent).toContain("Verify & Export .sav");
  });

  it("renders horizontal Party/Boxes/Grave strip with dirty dot, 2-col Specimen Desk, non-wrapping Evolve/Edge Level/Shiny actions without Deposit/Grave clutter, and clears edged EXP on manual level change", async () => {
    const { emeraldBundle } = await mountLabEmerald();

    // Horizontal roster strip
    const rosterSection = container.querySelector('section[aria-label="Party and boxes roster"]');
    expect(rosterSection).not.toBeNull();
    expect(rosterSection?.textContent).toContain("Party (");
    expect(rosterSection?.textContent).toContain("Boxes (");
    expect(rosterSection?.textContent).toContain("Grave (");
    expect(container.querySelector('[data-testid="dirty-dot"]')).toBeNull();

    // Specimen header omits Deposit / Move to Grave clutter in Lab
    expect(findButton(container, "Deposit to Box")).toBeUndefined();
    expect(findButton(container, "Move to Party")).toBeUndefined();
    expect(findButton(container, "Move to Grave")).toBeUndefined();
    expect(findButton(container, "Restore to Box")).toBeUndefined();

    // Evolve button omits "→ <name>" suffix and keeps formatted target & conditions in title (never "[object Object]")
    const evolveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Evolve",
    );
    expect(evolveBtn).toBeDefined();
    expect(evolveBtn!.textContent?.trim()).toBe("Evolve");
    expect(evolveBtn!.textContent).not.toContain("→");
    expect(evolveBtn!.getAttribute("title") ?? "").toContain("Evolve into");
    expect(evolveBtn!.getAttribute("title") ?? "").not.toContain("[object Object]");

    // 2-column Specimen Desk split (lg:col-span-6 / lg:col-span-6)
    const twoColGrid = container.querySelector(".lg\\:grid-cols-12");
    expect(twoColGrid).not.toBeNull();
    expect(twoColGrid?.querySelectorAll(".lg\\:col-span-6").length).toBe(2);

    // Edge Level sets EXP to expForLevel(level + 1, growthRate) - 1 for the current level and lights up dirty-dot
    const edgeBtn = findButton(container, "Edge Level");
    expect(edgeBtn).toBeDefined();
    expect(edgeBtn?.disabled).toBe(false);
    const parsed = parseSaveBuffer(gba("emerald").slice().buffer, "emerald.sav");
    const firstMon = parsed.party[0];
    const spEntry = Object.values(emeraldBundle.pokemon).find((p) => p.species_id === firstMon.speciesNationalId);
    const growthRate = spEntry?.growth_rate ?? "medium";
    const initialLevel = firstMon.level ?? 1;
    const expectedInitialEdged = edgeExpForLevel(initialLevel, growthRate);
    act(() => {
      edgeBtn!.click();
    });
    expect(edgeBtn?.disabled).toBe(true);
    expect(container.querySelector('[data-testid="dirty-dot"]')).not.toBeNull();

    const rail = container.querySelector('aside[aria-label="Live Patch & Safety"]');
    expect(rail?.textContent).toContain(`${expectedInitialEdged.toLocaleString()} (edged to Lv ${initialLevel})`);

    // Manual level edit clears the edged EXP override and re-enables Edge Level for the new level
    const lvInput = container.querySelector<HTMLInputElement>("#save-ed-level");
    expect(lvInput).not.toBeNull();
    const setLevel = (value: string) => {
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(lvInput, value);
        lvInput!.dispatchEvent(new Event("input", { bubbles: true }));
        lvInput!.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    setLevel("26");
    expect(rail?.textContent).toContain("→ Lv 26");
    expect(rail?.textContent).not.toContain("edged");
    expect(edgeBtn?.disabled).toBe(false);

    // Clicking Edge Level after adjusting level edges to 1 short of Lv 27
    const expectedLv26Edged = edgeExpForLevel(26, growthRate);
    act(() => {
      edgeBtn!.click();
    });
    expect(edgeBtn?.disabled).toBe(true);
    expect(rail?.textContent).toContain(`Lv 26 (EXP ${expectedLv26Edged.toLocaleString()} · edged)`);

    // At Lv 100, Edge Level is disabled because there is no next level
    setLevel("100");
    expect(edgeBtn?.disabled).toBe(true);
    expect(edgeBtn?.getAttribute("title")).toContain("max level");
  });

  it("renders 2-pane Bag & QoL with subtitle-free +50 quick-injects + steppers, 2-col Trainer & Badges, and .ce-floating Verified Save Patch Preview modal", async () => {
    await mountLabEmerald();

    // Switch to Bag & QoL
    const bagTab = findButton(container, "Bag & QoL");
    expect(bagTab).toBeDefined();
    act(() => {
      bagTab!.click();
    });

    const quickInject = container.querySelector('section[aria-label="Nuzlocke Quick Inject"]');
    expect(quickInject).not.toBeNull();
    expect(quickInject?.textContent).toContain("+50 Rare Candies");
    expect(quickInject?.textContent).toContain("+50 Max Repels");
    expect(quickInject?.textContent).toContain("+50 Heart Scales");
    expect(quickInject?.textContent).toContain("+50 EV Berries");
    expect(quickInject?.textContent).not.toContain("Skip wild");
    expect(quickInject?.textContent).not.toContain("Unlimited Move Reminder");

    // Clicking +50 Rare Candies adds 50 to the bag and renders − / qty / + stepper buttons
    const rareCandyBtn = findButton(quickInject!, "+50 Rare Candies");
    act(() => {
      rareCandyBtn!.click();
    });
    const rareCandyQty = container.querySelector<HTMLInputElement>('input[aria-label="Rare Candy quantity"]');
    expect(rareCandyQty).not.toBeNull();
    expect(Number(rareCandyQty!.value)).toBeGreaterThanOrEqual(50);

    const incBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Increase Rare Candy quantity"]');
    const beforeQty = Number(rareCandyQty!.value);
    act(() => {
      incBtn!.click();
    });
    expect(Number(rareCandyQty!.value)).toBe(beforeQty + 1);

    // Switch to Trainer tab and verify 2-col Trainer Profile + Gym Badges grid
    act(() => {
      findButton(container, "Trainer")!.click();
    });
    expect(container.textContent).toContain("Trainer Profile");
    expect(container.textContent).toContain("Gym Badges");
    expect(container.textContent).toContain("Badge 1");
    expect(container.textContent).toContain("Badge 8");

    // Open Verified Save Patch Preview modal via Live Patch rail
    act(() => {
      findButton(container, "Verify & Export .sav")!.click();
    });
    const dialog = document.body.querySelector<HTMLDivElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector(".ce-floating")).not.toBeNull();
    expect(dialog?.textContent).toContain("Verified Save Patch Preview");
    expect(dialog?.textContent).toContain("Integrity Verified:");
    expect(dialog?.textContent).toContain("Recalculated Checksums");
    expect(dialog?.textContent).toContain("→");

    // EmulatorCloseConfirmation gates Write to Linked File
    const writeBtn = findButton(dialog!, "Write to Linked File");
    expect(writeBtn?.disabled).toBe(true);
    act(() => {
      findEmulatorCheckbox(dialog!)?.click();
    });
    expect(writeBtn?.disabled).toBe(false);
  });
});
