import { detectGen1Layout, parseGen1Save } from "./gen1";
import { detectGen2Layout, parseGen2Save } from "./gen2";
import { parseGen3Save } from "./gen3";
import { detectGen4Layout, parseGen4Save } from "./gen4";
import { detectGen5Variant, parseGen5Save } from "./gen5";
import { detectGen67Layout, parseGen67Save } from "./gen67";
import { isBdspSaveBuffer, parseBdspSave, tryParseSwishCryptoSave } from "./gen89";
import { SaveParseError, type ParsedSaveFile } from "./types";

/**
 * Largest file we will read. The biggest supported format (decrypted Scarlet/Violet main) is a few
 * MiB; anything far beyond that is not a save and would only stall or OOM the tab while decoding.
 */
export const MAX_SAVE_FILE_BYTES = 32 * 1024 * 1024;

export function getSaveFileSizeError(byteLength: number, fileName: string): string | null {
  if (byteLength === 0) return `"${fileName}" is empty (0 bytes), so it can't be a save file.`;
  if (byteLength > MAX_SAVE_FILE_BYTES) {
    return `"${fileName}" is too large (${byteLength.toLocaleString()} bytes) to be a Pokémon save file. Supported saves are at most ${MAX_SAVE_FILE_BYTES / (1024 * 1024)} MiB.`;
  }
  return null;
}

const SAVE_STATE_EXTENSIONS = [".ss0", ".ss1", ".ss2", ".dst", ".sgm", ".state", ".savestate"];

export function inspectSaveContainer(raw: Uint8Array): { payload: Uint8Array; footer: Uint8Array } {
  let payloadLen = raw.length;
  if (raw.length >= 0x80000 + 122) {
    const tail = new TextDecoder("ascii").decode(raw.subarray(raw.length - 16));
    if (tail === "|-DESMUME SAVE-|") payloadLen = 0x80000;
  } else if (raw.length === 0x20010) {
    payloadLen = 0x20000;
  } else if (raw.length === 0x802c || raw.length === 0x8030) {
    payloadLen = 0x8000;
  } else if (raw.length === 0x1002c || raw.length === 0x10030) {
    payloadLen = 0x10000;
  }
  return {
    payload: raw.subarray(0, payloadLen),
    footer: raw.subarray(payloadLen),
  };
}

export function parseSaveBuffer(buffer: ArrayBuffer, fileName: string): ParsedSaveFile {
  const lower = fileName.toLowerCase();
  const stateExt = SAVE_STATE_EXTENSIONS.find((ext) => lower.endsWith(ext));
  if (stateExt) {
    throw new SaveParseError(
      `"${fileName}" looks like an emulator save state (${stateExt}), not an in-game battery save. Save in-game and import the battery save file instead.`,
    );
  }

  const sizeError = getSaveFileSizeError(buffer.byteLength, fileName);
  if (sizeError) throw new SaveParseError(sizeError);

  const raw = new Uint8Array(buffer);
  const { payload: bytes } = inspectSaveContainer(raw);

  if (bytes.length === 0x8000) {
    if (detectGen2Layout(bytes)) return parseGen2Save(bytes, fileName);
    if (detectGen1Layout(bytes)) return parseGen1Save(bytes, fileName);
    throw new SaveParseError(`Could not validate "${fileName}" as a Gen 1 (Red/Blue/Yellow) or Gen 2 (Gold/Silver/Crystal) save file.`);
  }
  if (bytes.length === 0x10000 && detectGen2Layout(bytes)) return parseGen2Save(bytes, fileName);
  if (bytes.length === 0x20000) return parseGen3Save(bytes, fileName);
  if (bytes.length === 0x80000) {
    if (detectGen4Layout(bytes)) return parseGen4Save(bytes, fileName);
    if (detectGen5Variant(bytes)) return parseGen5Save(bytes, fileName);
    throw new SaveParseError(`Could not recognize "${fileName}" as a valid Gen 4 (DP/Pt/HGSS) or Gen 5 (BW/B2W2) save file.`);
  }
  if (detectGen67Layout(bytes)) return parseGen67Save(bytes, fileName);
  if (isBdspSaveBuffer(bytes)) return parseBdspSave(bytes, fileName);

  const swish = tryParseSwishCryptoSave(bytes, fileName);
  if (swish) return swish;

  throw new SaveParseError(
    `Unsupported or unrecognized save format (${raw.length.toLocaleString()} bytes) for "${fileName}". Expected a Gen 1–5 battery save (.sav/.srm/.dsv), decrypted 3DS Gen 6–7 main save, or decrypted Switch Gen 8–9 save (main / SaveData.bin).`,
  );
}
