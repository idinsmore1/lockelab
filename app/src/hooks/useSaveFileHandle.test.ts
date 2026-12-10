import { describe, expect, it } from "vitest";
import { extractDroppedSaveFile, type FileSystemFileHandleLike } from "./useSaveFileHandle";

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
