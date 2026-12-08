import { useCallback, useState } from "react";

interface SaveFilePickerOptions {
  multiple?: boolean;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  excludeAcceptAllOption?: boolean;
}

interface FileSystemFileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
}

interface WindowWithFilePicker extends Window {
  showOpenFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandleLike[]>;
}

const linkedHandles = new Map<string, FileSystemFileHandleLike>();

export function supportsFileSystemAccess(
  win: WindowWithFilePicker | undefined = typeof window !== "undefined"
    ? (window as WindowWithFilePicker)
    : undefined,
): boolean {
  return typeof win?.showOpenFilePicker === "function";
}

export interface UseSaveFileHandleResult {
  canUseNativePicker: boolean;
  linkedFileName: string | null;
  pickAndLinkSaveFile: () => Promise<File | null>;
  readLinkedSaveFile: () => Promise<File | null>;
  clearLinkedSaveFile: () => void;
}

export function useSaveFileHandle(runId: string | null): UseSaveFileHandleResult {
  const [, setVersion] = useState(0);
  const canUseNativePicker = supportsFileSystemAccess();
  const linkedHandle = runId ? (linkedHandles.get(runId) ?? null) : null;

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

  const clearLinkedSaveFile = useCallback((): void => {
    if (!runId) return;
    linkedHandles.delete(runId);
    setVersion((v) => v + 1);
  }, [runId]);

  return {
    canUseNativePicker,
    linkedFileName: linkedHandle?.name ?? null,
    pickAndLinkSaveFile,
    readLinkedSaveFile,
    clearLinkedSaveFile,
  };
}
