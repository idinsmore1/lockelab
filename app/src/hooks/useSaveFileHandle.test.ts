import { describe, expect, it } from "vitest";
import {
  extractDroppedSaveFile,
  extractSaveFileCandidateFromDropData,
  pickSaveFileCandidateFromWindow,
  supportsFileSystemAccess,
  type FileSystemFileHandleLike,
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
