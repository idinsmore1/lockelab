import { describe, expect, it, vi } from "vitest";
import {
  extractDroppedSaveFile,
  extractSaveFileCandidateFromDropData,
  LINKED_SAVE_WRITE_LOCK_NAME,
  pickSaveFileCandidateFromWindow,
  supportsFileSystemAccess,
  writeVerifiedSaveFileHandle,
  type FilePermissionState,
  type FileSystemCreateWritableOptionsLike,
  type FileSystemFileHandleLike,
  type FileSystemWritableFileStreamLike,
  type SaveWriteLockManager,
} from "./useSaveFileHandle";

describe("extractDroppedSaveFile", () => {
  it("extracts a FileSystemFileHandle synchronously when getAsFileSystemHandle is available", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "emerald.sav");
    const mockHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "emerald.sav",
      getFile: async () => file,
    };

    let calledSync = false;
    const { handlePromise, fallbackFile } = extractDroppedSaveFile({
      files: [file],
      items: [
        {
          kind: "file",
          getAsFileSystemHandle: () => {
            calledSync = true;
            return Promise.resolve(mockHandle);
          },
        },
      ],
    });

    expect(calledSync).toBe(true);
    expect(fallbackFile).toBe(file);
    expect(handlePromise).not.toBeNull();
    expect(await handlePromise).toBe(mockHandle);
  });

  it("ignores dropped directory handles and falls back cleanly", async () => {
    const dirHandle: FileSystemFileHandleLike = {
      kind: "directory",
      name: "saves",
      getFile: async () => new File([], "unused"),
    };

    const { handlePromise } = extractDroppedSaveFile({
      files: [],
      items: [
        {
          kind: "file",
          getAsFileSystemHandle: () => Promise.resolve(dirHandle),
        },
      ],
    });

    expect(await handlePromise).toBeNull();
  });

  it("falls back to dataTransfer.files when getAsFileSystemHandle is unavailable", () => {
    const file = new File([new Uint8Array([4, 5])], "platinum.dsv");
    const { handlePromise, fallbackFile } = extractDroppedSaveFile({
      files: [file],
      items: [{ kind: "file" }],
    });

    expect(handlePromise).toBeNull();
    expect(fallbackFile).toBe(file);
  });

  it("handles getAsFileSystemHandle rejection without throwing", async () => {
    const file = new File([new Uint8Array([6, 7])], "yellow.sav");
    const { handlePromise, fallbackFile } = extractDroppedSaveFile({
      files: [file],
      items: [
        {
          kind: "file",
          getAsFileSystemHandle: () => Promise.reject(new Error("permission denied")),
        },
      ],
    });

    expect(fallbackFile).toBe(file);
    expect(await handlePromise).toBeNull();
  });
});

describe("staged save file picking without mutating active links", () => {
  it("picks a staged candidate from window.showOpenFilePicker and returns null on AbortError", async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], "platinum.dsv");
    const mockHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "platinum.dsv",
      getFile: async () => file,
    };

    const fakeWin = {
      showOpenFilePicker: async () => [mockHandle],
    } as unknown as Window & { showOpenFilePicker?: () => Promise<FileSystemFileHandleLike[]> };

    expect(supportsFileSystemAccess(fakeWin)).toBe(true);
    const candidate = await pickSaveFileCandidateFromWindow(fakeWin);
    expect(candidate).toEqual({ file, fileName: "platinum.dsv", handle: mockHandle });

    const abortWin = {
      showOpenFilePicker: async () => {
        throw new DOMException("User cancelled", "AbortError");
      },
    } as unknown as Window & { showOpenFilePicker?: () => Promise<FileSystemFileHandleLike[]> };
    expect(await pickSaveFileCandidateFromWindow(abortWin)).toBeNull();
  });

  it("preserves the picker receiver and accepts a one-time File without claiming a link", async () => {
    const file = new File(["test"], "platinum.dsv");
    const win = {
      async showOpenFilePicker() {
        expect(this).toBe(win);
        return [file];
      },
    };
    expect(await pickSaveFileCandidateFromWindow(win as unknown as Window)).toEqual({
      file, fileName: file.name, handle: null,
    });
  });

  it("reports supportsFileSystemAccess=false on browsers without persistent file access", () => {
    const safariLikeWin = {} as unknown as Window;
    expect(supportsFileSystemAccess(safariLikeWin)).toBe(false);
  });

  it("stages dropped files with or without a persistent handle", async () => {
    const file = new File([new Uint8Array([9, 8, 7])], "emerald.sav");
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "emerald.sav",
      getFile: async () => file,
    };

    const withHandle = await extractSaveFileCandidateFromDropData({
      files: [file],
      items: [{ kind: "file", getAsFileSystemHandle: () => Promise.resolve(handle) }],
    });
    expect(withHandle).toEqual({ file, fileName: "emerald.sav", handle });

    const withoutHandle = await extractSaveFileCandidateFromDropData({
      files: [file],
      items: [{ kind: "file" }],
    });
    expect(withoutHandle).toEqual({ file, fileName: "emerald.sav", handle: null });
  });
});

interface MockSaveHandleOptions {
  name?: string;
  initialDisk: Uint8Array;
  onRequestPermission?: (
    mode: "read" | "readwrite" | undefined,
    mutateDisk: (next: Uint8Array) => void,
  ) => Promise<FilePermissionState> | FilePermissionState;
  onGetFile?: (
    callNumber: number,
    disk: Uint8Array,
    mutateDisk: (next: Uint8Array) => void,
  ) => Promise<File> | File;
  onCreateWritable?: (options?: FileSystemCreateWritableOptionsLike) => Promise<void> | void;
  onWrite?: (data: Uint8Array, mutateDisk: (next: Uint8Array) => void) => Promise<void> | void;
  onClose?: (staged: Uint8Array, mutateDisk: (next: Uint8Array) => void) => Promise<void> | void;
  onAbort?: () => Promise<void> | void;
}

function createMockSaveFileHandle(opts: MockSaveHandleOptions) {
  const name = opts.name ?? "emerald.sav";
  let disk = opts.initialDisk.slice();
  const events: string[] = [];
  const createWritableOptions: Array<FileSystemCreateWritableOptionsLike | undefined> = [];
  let getFileCalls = 0;
  let createWritableCalls = 0;
  let writeCalls = 0;
  let closeCalls = 0;
  let abortCalls = 0;

  const mutateDisk = (next: Uint8Array): void => {
    disk = next.slice();
  };

  const handle: FileSystemFileHandleLike = {
    kind: "file",
    name,
    async requestPermission(descriptor) {
      events.push(`requestPermission:${descriptor?.mode ?? ""}`);
      if (opts.onRequestPermission) {
        return opts.onRequestPermission(descriptor?.mode, mutateDisk);
      }
      return "granted";
    },
    async getFile() {
      getFileCalls += 1;
      events.push(`getFile:#${getFileCalls}`);
      if (opts.onGetFile) {
        return opts.onGetFile(getFileCalls, disk.slice(), mutateDisk);
      }
      return new File([disk.slice()], name);
    },
    async createWritable(options): Promise<FileSystemWritableFileStreamLike> {
      expect(this).toBe(handle);
      createWritableCalls += 1;
      createWritableOptions.push(options);
      events.push(`createWritable:#${createWritableCalls}`);
      if (opts.onCreateWritable) await opts.onCreateWritable(options);

      let staged: Uint8Array | null = null;
      let streamAborted = false;
      let streamClosed = false;

      return {
        async write(data) {
          writeCalls += 1;
          events.push(`write:#${writeCalls}`);
          const bytes =
            data instanceof Uint8Array
              ? data.slice()
              : data instanceof ArrayBuffer
                ? new Uint8Array(data).slice()
                : new Uint8Array(await data.arrayBuffer());
          if (opts.onWrite) await opts.onWrite(bytes, mutateDisk);
          staged = bytes;
        },
        async close() {
          closeCalls += 1;
          events.push(`close:#${closeCalls}`);
          if (streamAborted || streamClosed) {
            throw new Error("Stream is no longer writable");
          }
          streamClosed = true;
          const toCommit = staged ?? new Uint8Array(0);
          if (opts.onClose) {
            await opts.onClose(toCommit, mutateDisk);
          } else {
            disk = toCommit.slice();
          }
        },
        async abort() {
          abortCalls += 1;
          events.push(`abort:#${abortCalls}`);
          streamAborted = true;
          staged = null;
          if (opts.onAbort) await opts.onAbort();
        },
      };
    },
  };

  return {
    handle,
    events,
    createWritableOptions,
    getDisk: () => disk.slice(),
    setDisk: mutateDisk,
    counts: () => ({ getFileCalls, createWritableCalls, writeCalls, closeCalls, abortCalls }),
  };
}

function createSerializingLockManager(events?: string[]): SaveWriteLockManager {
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
      events?.push(`lock:acquire:${name}`);
      try {
        return await callback();
      } finally {
        events?.push(`lock:release:${name}`);
        release();
        if (chains.get(name) === tail) {
          chains.delete(name);
        }
      }
    },
  };
}

describe("writeVerifiedSaveFileHandle", () => {
  const original = new Uint8Array([1, 1, 1, 1]);
  const edited = new Uint8Array([1, 9, 1, 1]);
  const emulatorSave = new Uint8Array([2, 2, 2, 2]);

  it("requests permission first, takes the origin-wide lock, uses exclusive createWritable, verifies before/during/after write, backs up verified bytes, and commits on success", async () => {
    const mock = createMockSaveFileHandle({ initialDisk: original });
    const locks = createSerializingLockManager(mock.events);
    let backupBytes: Uint8Array | null = null;

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
      onBeforeWrite: (verifiedDiskBytes) => {
        mock.events.push("onBeforeWrite");
        backupBytes = verifiedDiskBytes.slice();
      },
    });

    expect(result).toEqual({ ok: true, fileName: "emerald.sav" });
    expect(Array.from(mock.getDisk())).toEqual(Array.from(edited));
    expect(backupBytes ? Array.from(backupBytes) : null).toEqual(Array.from(original));
    expect(mock.createWritableOptions).toEqual([{ mode: "exclusive" }]);
    expect(mock.createWritableOptions[0]?.keepExistingData).toBeUndefined();
    expect(mock.counts()).toEqual({
      getFileCalls: 3,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 1,
      abortCalls: 0,
    });
    expect(mock.events).toEqual([
      "requestPermission:readwrite",
      `lock:acquire:${LINKED_SAVE_WRITE_LOCK_NAME}`,
      "getFile:#1",
      "onBeforeWrite",
      "createWritable:#1",
      "write:#1",
      "getFile:#2",
      "close:#1",
      "getFile:#3",
      `lock:release:${LINKED_SAVE_WRITE_LOCK_NAME}`,
    ]);
  });

  it("refuses with unsupported and never calls createWritable when Web Locks are unavailable", async () => {
    const mock = createMockSaveFileHandle({ initialDisk: original });
    let backupCalled = false;

    for (const opts of [{ runId: "run-1", locks: null }, { runId: "run-1", locks: undefined }]) {
      const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
        ...opts,
        onBeforeWrite: () => {
          backupCalled = true;
        },
      });
      expect(result).toEqual({ ok: false, reason: "unsupported", fileName: "emerald.sav" });
    }

    // Also verify when options.locks is omitted and global navigator.locks is absent.
    vi.stubGlobal("navigator", {});
    try {
      const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
        runId: "run-1",
        onBeforeWrite: () => {
          backupCalled = true;
        },
      });
      expect(result).toEqual({ ok: false, reason: "unsupported", fileName: "emerald.sav" });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(backupCalled).toBe(false);
    expect(mock.counts()).toEqual({
      getFileCalls: 0,
      createWritableCalls: 0,
      writeCalls: 0,
      closeCalls: 0,
      abortCalls: 0,
    });
    expect(mock.events).toEqual([]);
    expect(Array.from(mock.getDisk())).toEqual(Array.from(original));
  });

  it("returns file-locked without writing when createWritable rejects with NoModificationAllowedError", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onCreateWritable: (options) => {
        expect(options).toEqual({ mode: "exclusive" });
        throw new DOMException("Another writable stream is open", "NoModificationAllowedError");
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
    });

    expect(result).toEqual({
      ok: false,
      reason: "file-locked",
      fileName: "emerald.sav",
      message: "Another writable stream is open",
    });
    expect(mock.counts()).toEqual({
      getFileCalls: 1,
      createWritableCalls: 1,
      writeCalls: 0,
      closeCalls: 0,
      abortCalls: 0,
    });
    expect(Array.from(mock.getDisk())).toEqual(Array.from(original));
  });

  it("refuses when the file changed on disk before the check and writes nothing", async () => {
    const mock = createMockSaveFileHandle({ initialDisk: emulatorSave });
    const locks = createSerializingLockManager();
    let backupCalled = false;

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
      onBeforeWrite: () => {
        backupCalled = true;
      },
    });

    expect(result).toEqual({ ok: false, reason: "changed-before-write", fileName: "emerald.sav" });
    expect(backupCalled).toBe(false);
    expect(mock.counts().createWritableCalls).toBe(0);
    expect(mock.counts().writeCalls).toBe(0);
    expect(mock.counts().closeCalls).toBe(0);
    expect(Array.from(mock.getDisk())).toEqual(Array.from(emulatorSave));
  });

  it("refuses when an emulator writes during the readwrite permission prompt", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onRequestPermission: (mode, mutateDisk) => {
        if (mode === "readwrite") {
          mutateDisk(emulatorSave);
        }
        return "granted";
      },
    });
    const locks = createSerializingLockManager();
    let backupCalled = false;

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
      onBeforeWrite: () => {
        backupCalled = true;
      },
    });

    expect(result).toEqual({ ok: false, reason: "changed-before-write", fileName: "emerald.sav" });
    expect(backupCalled).toBe(false);
    expect(mock.counts().createWritableCalls).toBe(0);
    expect(Array.from(mock.getDisk())).toEqual(Array.from(emulatorSave));
  });

  it("aborts the stream and leaves disk intact when the file changes between write() and close()", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onWrite: (_bytes, mutateDisk) => {
        // Emulator saves right after write() buffers temp bytes, before close() swaps it in.
        mutateDisk(emulatorSave);
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
    });

    expect(result).toEqual({ ok: false, reason: "changed-during-write", fileName: "emerald.sav" });
    expect(mock.counts()).toEqual({
      getFileCalls: 2,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 0,
      abortCalls: 1,
    });
    expect(Array.from(mock.getDisk())).toEqual(Array.from(emulatorSave));
  });

  it("aborts the stream when write() throws and leaves disk intact", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onWrite: () => {
        throw new Error("disk full");
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
    });

    expect(result).toEqual({
      ok: false,
      reason: "write-failed",
      fileName: "emerald.sav",
      message: "disk full",
    });
    expect(mock.counts()).toEqual({
      getFileCalls: 1,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 0,
      abortCalls: 1,
    });
    expect(Array.from(mock.getDisk())).toEqual(Array.from(original));
  });

  it("preserves the primary failure reason even if stream.abort() also throws", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onWrite: (_bytes, mutateDisk) => {
        mutateDisk(emulatorSave);
      },
      onAbort: () => {
        throw new Error("abort failed");
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
    });

    expect(result).toEqual({ ok: false, reason: "changed-during-write", fileName: "emerald.sav" });
    expect(mock.counts().abortCalls).toBe(1);
    expect(mock.counts().closeCalls).toBe(0);
  });

  it("reports verification-mismatch when post-close disk bytes do not match newBytes", async () => {
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onClose: (_staged, mutateDisk) => {
        // Simulate an emulator overwriting the save from memory immediately on close.
        mutateDisk(original);
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
    });

    expect(result).toEqual({ ok: false, reason: "verification-mismatch", fileName: "emerald.sav" });
    expect(mock.counts()).toEqual({
      getFileCalls: 3,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 1,
      abortCalls: 0,
    });
  });

  it("reports verification-unreadable when post-close re-read throws, even without an error message", async () => {
    const locks = createSerializingLockManager();

    const withMessageMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (callNumber, disk) => {
        if (callNumber === 3) throw new Error("handle invalidated");
        return new File([disk.slice()], "emerald.sav");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(withMessageMock.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({
      ok: false,
      reason: "verification-unreadable",
      fileName: "emerald.sav",
      message: "handle invalidated",
    });

    const withoutMessageMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (callNumber, disk) => {
        if (callNumber === 3) throw new Error("");
        return new File([disk.slice()], "emerald.sav");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(withoutMessageMock.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({
      ok: false,
      reason: "verification-unreadable",
      fileName: "emerald.sav",
    });
  });

  it("refuses with permission-denied without reading or backing up when readwrite permission is denied or throws", async () => {
    const locks = createSerializingLockManager();
    const deniedMock = createMockSaveFileHandle({
      initialDisk: original,
      onRequestPermission: () => "denied",
    });
    let backupCalled = false;

    const deniedResult = await writeVerifiedSaveFileHandle(deniedMock.handle, original, edited, {
      runId: "run-1",
      locks,
      onBeforeWrite: () => {
        backupCalled = true;
      },
    });

    expect(deniedResult).toEqual({
      ok: false,
      reason: "permission-denied",
      fileName: "emerald.sav",
    });
    expect(backupCalled).toBe(false);
    expect(deniedMock.counts().getFileCalls).toBe(0);
    expect(deniedMock.counts().createWritableCalls).toBe(0);

    const throwingMock = createMockSaveFileHandle({
      initialDisk: original,
      onRequestPermission: () => {
        throw new DOMException("User gesture required", "NotAllowedError");
      },
    });
    const thrownResult = await writeVerifiedSaveFileHandle(throwingMock.handle, original, edited, {
      runId: "run-1",
      locks,
    });
    expect(thrownResult).toEqual({
      ok: false,
      reason: "permission-denied",
      fileName: "emerald.sav",
      message: "User gesture required",
    });
    expect(throwingMock.counts().getFileCalls).toBe(0);
    expect(throwingMock.counts().createWritableCalls).toBe(0);
  });

  it("aborts the stream when pre-close getFile() throws", async () => {
    const locks = createSerializingLockManager();
    const preCloseReadErrorMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (callNumber, disk) => {
        if (callNumber === 2) throw new Error("file disappeared");
        return new File([disk.slice()], "emerald.sav");
      },
    });
    const preCloseResult = await writeVerifiedSaveFileHandle(
      preCloseReadErrorMock.handle,
      original,
      edited,
      { runId: "run-1", locks },
    );
    expect(preCloseResult).toEqual({
      ok: false,
      reason: "read-failed",
      fileName: "emerald.sav",
      message: "file disappeared",
    });
    expect(preCloseReadErrorMock.counts().abortCalls).toBe(1);
    expect(preCloseReadErrorMock.counts().closeCalls).toBe(0);
  });

  it("re-reads disk when close() rejects and reports ok, write-failed, or write-uncertain truthfully", async () => {
    const locks = createSerializingLockManager();

    // 1. close() rejected AFTER Chromium already replaced the target file with newBytes -> success.
    const committedThenThrew = createMockSaveFileHandle({
      initialDisk: original,
      onClose: (staged, mutateDisk) => {
        mutateDisk(staged);
        throw new Error("post-swap cleanup failed");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(committedThenThrew.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({ ok: true, fileName: "emerald.sav" });
    expect(committedThenThrew.counts()).toEqual({
      getFileCalls: 3,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 1,
      abortCalls: 0,
    });

    // 2. close() rejected and disk still equals original bytes -> write-failed (nothing changed).
    const untouchedOnCloseThrow = createMockSaveFileHandle({
      initialDisk: original,
      onClose: () => {
        throw new Error("sharing violation");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(untouchedOnCloseThrow.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({
      ok: false,
      reason: "write-failed",
      fileName: "emerald.sav",
      message: "sharing violation",
    });
    expect(untouchedOnCloseThrow.counts()).toEqual({
      getFileCalls: 3,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 1,
      abortCalls: 0,
    });
    expect(Array.from(untouchedOnCloseThrow.getDisk())).toEqual(Array.from(original));

    // 3. close() rejected and disk holds other/damaged bytes (different contents or truncated) -> write-uncertain.
    const corruptedOnCloseThrow = createMockSaveFileHandle({
      initialDisk: original,
      onClose: (_staged, mutateDisk) => {
        mutateDisk(new Uint8Array([9, 9]));
        throw new Error("I/O error");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(corruptedOnCloseThrow.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({
      ok: false,
      reason: "write-uncertain",
      fileName: "emerald.sav",
      message: "I/O error",
    });
    expect(corruptedOnCloseThrow.counts().abortCalls).toBe(0);

    // 4. close() rejected and disk cannot be re-read -> write-uncertain with both details.
    const unreadableOnCloseThrow = createMockSaveFileHandle({
      initialDisk: original,
      onClose: () => {
        throw new Error("disk disconnected");
      },
      onGetFile: (callNumber, disk) => {
        if (callNumber === 3) throw new Error("NotReadableError");
        return new File([disk.slice()], "emerald.sav");
      },
    });
    expect(
      await writeVerifiedSaveFileHandle(unreadableOnCloseThrow.handle, original, edited, {
        runId: "run-1",
        locks,
      }),
    ).toEqual({
      ok: false,
      reason: "write-uncertain",
      fileName: "emerald.sav",
      message: "disk disconnected; re-read failed: NotReadableError",
    });
    expect(unreadableOnCloseThrow.counts().abortCalls).toBe(0);
  });

  it("reports no-handle and unsupported handles cleanly", async () => {
    expect(await writeVerifiedSaveFileHandle(null, original, edited)).toEqual({
      ok: false,
      reason: "no-handle",
    });

    const readOnlyHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "readonly.sav",
      getFile: async () => new File([original], "readonly.sav"),
    };
    expect(await writeVerifiedSaveFileHandle(readOnlyHandle, original, edited)).toEqual({
      ok: false,
      reason: "unsupported",
      fileName: "readonly.sav",
    });
  });

  it("refuses if the handle is unlinked while awaiting permission", async () => {
    let stillLinked = true;
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onRequestPermission: () => {
        stillLinked = false;
        return "granted";
      },
    });
    const locks = createSerializingLockManager();

    const result = await writeVerifiedSaveFileHandle(mock.handle, original, edited, {
      runId: "run-1",
      locks,
      isHandleCurrent: () => stillLinked,
    });

    expect(result).toEqual({ ok: false, reason: "no-handle", fileName: "emerald.sav" });
    expect(mock.counts().getFileCalls).toBe(0);
    expect(mock.counts().createWritableCalls).toBe(0);
  });

  it("aborts and writes nothing if the handle or caller revision becomes stale during the pre-close read", async () => {
    const locks = createSerializingLockManager();

    let handleStillCurrent = true;
    const handleStaleMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (callNumber, disk) => {
        if (callNumber === 2) {
          // Unlink happens while the final pre-close getFile() is in flight.
          handleStillCurrent = false;
        }
        return new File([disk.slice()], "emerald.sav");
      },
    });
    const handleStaleResult = await writeVerifiedSaveFileHandle(
      handleStaleMock.handle,
      original,
      edited,
      {
        runId: "run-1",
        locks,
        isHandleCurrent: () => handleStillCurrent,
      },
    );
    expect(handleStaleResult).toEqual({
      ok: false,
      reason: "no-handle",
      fileName: "emerald.sav",
    });
    expect(handleStaleMock.counts()).toEqual({
      getFileCalls: 2,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 0,
      abortCalls: 1,
    });
    expect(Array.from(handleStaleMock.getDisk())).toEqual(Array.from(original));

    let revisionStillCurrent = true;
    const revisionStaleMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (callNumber, disk) => {
        if (callNumber === 2) {
          // A newer accepted save revision arrives during the final pre-close getFile().
          revisionStillCurrent = false;
        }
        return new File([disk.slice()], "emerald.sav");
      },
    });
    const revisionStaleResult = await writeVerifiedSaveFileHandle(
      revisionStaleMock.handle,
      original,
      edited,
      {
        runId: "run-1",
        locks,
        isStillCurrent: () => revisionStillCurrent,
      },
    );
    expect(revisionStaleResult).toEqual({
      ok: false,
      reason: "stale-save",
      fileName: "emerald.sav",
    });
    expect(revisionStaleMock.counts()).toEqual({
      getFileCalls: 2,
      createWritableCalls: 1,
      writeCalls: 1,
      closeCalls: 0,
      abortCalls: 1,
    });
    expect(Array.from(revisionStaleMock.getDisk())).toEqual(Array.from(original));

    // Also verify isStillCurrent failing before createWritable skips backup and createWritable completely.
    let preWriteCurrent = true;
    let backupCalled = false;
    const preWriteStaleMock = createMockSaveFileHandle({
      initialDisk: original,
      onGetFile: (_callNumber, disk) => {
        preWriteCurrent = false;
        return new File([disk.slice()], "emerald.sav");
      },
    });
    const preWriteStaleResult = await writeVerifiedSaveFileHandle(
      preWriteStaleMock.handle,
      original,
      edited,
      {
        runId: "run-1",
        locks,
        isStillCurrent: () => preWriteCurrent,
        onBeforeWrite: () => {
          backupCalled = true;
        },
      },
    );
    expect(preWriteStaleResult).toEqual({
      ok: false,
      reason: "stale-save",
      fileName: "emerald.sav",
    });
    expect(backupCalled).toBe(false);
    expect(preWriteStaleMock.counts()).toEqual({
      getFileCalls: 1,
      createWritableCalls: 0,
      writeCalls: 0,
      closeCalls: 0,
      abortCalls: 0,
    });
  });

  it("serializes concurrent writes across different runs targeting the same file so the second gets changed-before-write", async () => {
    const editA = new Uint8Array([1, 7, 1, 1]);
    const editB = new Uint8Array([1, 8, 1, 1]);
    const mock = createMockSaveFileHandle({
      initialDisk: original,
      onWrite: async () => {
        // Yield across a macrotask so a concurrent write would interleave without an origin-wide lock.
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
    });
    const locks = createSerializingLockManager();

    const [resA, resB] = await Promise.all([
      writeVerifiedSaveFileHandle(mock.handle, original, editA, { runId: "run-1", locks }),
      writeVerifiedSaveFileHandle(mock.handle, original, editB, { runId: "run-2", locks }),
    ]);

    expect(resA).toEqual({ ok: true, fileName: "emerald.sav" });
    expect(resB).toEqual({ ok: false, reason: "changed-before-write", fileName: "emerald.sav" });
    expect(mock.counts().createWritableCalls).toBe(1);
    expect(Array.from(mock.getDisk())).toEqual(Array.from(editA));
  });
});
