import { parseGen3Save } from "./gen3";
import { detectGen4Layout, parseGen4Save } from "./gen4";
import { detectGen5Variant, parseGen5Save } from "./gen5";
import { SaveParseError, type ParsedSaveFile } from "./types";

const DESMUME_FOOTER = "|-DESMUME SAVE-|";
const SAVE_STATE_EXTENSIONS = new Set([".ss0", ".ss1", ".ss2", ".dst", ".sgm", ".state", ".savestate"]);

function stripEmulatorFooters(raw: Uint8Array): Uint8Array {
  // DeSmuME .dsv appends a 122-byte footer ending with "|-DESMUME SAVE-|"
  if (raw.length > 0x80000) {
    const tail = new TextDecoder("ascii").decode(raw.subarray(raw.length - DESMUME_FOOTER.length));
    if (tail === DESMUME_FOOTER && raw.length >= 0x80000 + 122) {
      return raw.subarray(0, 0x80000);
    }
  }
  // VBA / mGBA GBA saves sometimes append a 16-byte RTC footer after 128 KB
  if (raw.length === 0x20010) {
    return raw.subarray(0, 0x20000);
  }
  return raw;
}

/**
 * Detect the generation/format of a raw Pokémon save buffer and parse it into
 * a normalized `ParsedSaveFile`. Supports Gen 3–5 (.sav, .dsv, .srm).
 */
export function parseSaveBuffer(buffer: ArrayBuffer, fileName: string): ParsedSaveFile {
  const lowerName = fileName.toLowerCase();
  for (const ext of SAVE_STATE_EXTENSIONS) {
    if (lowerName.endsWith(ext)) {
      throw new SaveParseError(
        `"${fileName}" looks like an emulator save state (${ext}), not an in-game battery save. Save in-game and import the .sav or .dsv file instead.`,
      );
    }
  }

  const raw = new Uint8Array(buffer);
  const bytes = stripEmulatorFooters(raw);

  // Gen 3 (128 KB GBA save)
  if (bytes.length === 0x20000) {
    return parseGen3Save(bytes, fileName);
  }

  // Gen 4 / Gen 5 (512 KB DS save)
  if (bytes.length === 0x80000) {
    if (detectGen4Layout(bytes)) {
      return parseGen4Save(bytes, fileName);
    }
    if (detectGen5Variant(bytes)) {
      return parseGen5Save(bytes, fileName);
    }
    throw new SaveParseError(
      `Could not recognize "${fileName}" as a valid Gen 4 (DP/Pt/HGSS) or Gen 5 (BW/B2W2) save file.`,
    );
  }

  if (bytes.length === 0x8000 || bytes.length === 0x802c || bytes.length === 0x8030) {
    throw new SaveParseError(
      `"${fileName}" looks like a Gen 1–2 (32 KB) save file. Gen 3–5 (.sav / .dsv) are currently supported; Gen 1–2 support is coming next!`,
    );
  }

  throw new SaveParseError(
    `Unsupported save file size (${raw.length.toLocaleString()} bytes) for "${fileName}". Expected a 128 KB Gen 3 (.sav/.srm) or 512 KB Gen 4–5 (.sav/.dsv/.srm) battery save.`,
  );
}
