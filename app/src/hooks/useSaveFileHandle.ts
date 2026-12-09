import { useCallback, useState } from "react";

interface SaveFilePickerOptions {
  multiple?: boolean;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  excludeAcceptAllOption?: boolean;
}

interface FileSystemWritableFileStreamLike {
  write(data: Uint8Array | ArrayBuffer | Blob): Promise<void>;
  close(): Promise<void>;
}

interface FileSystemFileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable?: () => Promise<FileSystemWritableFileStreamLike>;
}

interface WindowWithFilePicker extends Window {
  showOpenFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandleLike[]>;
}

const linkedHandles = new Map<string, FileSystemFileHandleLike>();

export function downloadBinarySaveFile(fileName: string, bytes: Uint8Array): void {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const blob = new Blob([copy], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function makeBackupSaveFileName(fileName: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `${fileName}.${stamp}.bak`;
}

export function supportsFileSystemAccess(
  win: WindowWithFilePicker | undefined = typeof window !== "undefined"
    ? (window as WindowWithFilePicker)
    : undefined,
): boolean {
  return typeof win?.showOpenFilePicker === "function";
}

export interface UseSaveFileHandleResult {
  canUseNativePicker: boolean;
  canWriteLinkedFile: boolean;
  linkedFileName: string | null;
  pickAndLinkSaveFile: () => Promise<File | null>;
  readLinkedSaveFile: () => Promise<File | null>;
  writeLinkedSaveFile: (bytes: Uint8Array) => Promise<boolean>;
  clearLinkedSaveFile: () => void;
}

export function useSaveFileHandle(runId: string | null): UseSaveFileHandleResult {
  const [, setVersion] = useState(0);
  const canUseNativePicker = supportsFileSystemAccess();
  const linkedHandle = runId ? (linkedHandles.get(runId) ?? null) : null;
  const canWriteLinkedFile = Boolean(linkedHandle && typeof linkedHandle.createWritable === "function");

  const pickAndLinkSaveFile = useCallback(async (): Promise<File | null> => {
    const picker = supportsFileSystemAccess()
      ? (window as WindowWithFilePicker).showOpenFilePicker
      : undefined;
    if (!runId || !picker) return null;
    try {
      const [handle] = await picker({
        multiple: false,
        types: [
          {
            description: "Pokémon Save Files (.sav, .dsv, .srm, .bin, .dat, main)",
            accept: { "application/octet-stream": [".sav", ".dsv", ".srm", ".bin", ".dat"] },
          },
        ],
        excludeAcceptAllOption: false,
      });
      if (!handle) return null;
      linkedHandles.set(runId, handle);
      setVersion((v) => v + 1);
      return await handle.getFile();
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") return null;
      throw error;
    }
  }, [runId]);

  const readLinkedSaveFile = useCallback(async (): Promise<File | null> => {
    const handle = runId ? linkedHandles.get(runId) : undefined;
    return handle ? handle.getFile() : null;
  }, [runId]);

  const writeLinkedSaveFile = useCallback(async (bytes: Uint8Array): Promise<boolean> => {
    const handle = runId ? linkedHandles.get(runId) : undefined;
    if (!handle?.createWritable) return false;
    const writable = await handle.createWritable();
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    await writable.write(copy);
    await writable.close();
    return true;
  }, [runId]);

  const clearLinkedSaveFile = useCallback((): void => {
    if (!runId) return;
    linkedHandles.delete(runId);
    setVersion((v) => v + 1);
  }, [runId]);

  return {
    canUseNativePicker,
    canWriteLinkedFile,
    linkedFileName: linkedHandle?.name ?? null,
    pickAndLinkSaveFile,
    readLinkedSaveFile,
    writeLinkedSaveFile,
    clearLinkedSaveFile,
  };
}
