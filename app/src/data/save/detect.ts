import { detectGen1Layout, parseGen1Save } from "./gen1";
import { detectGen2Layout, parseGen2Save } from "./gen2";
import { parseGen3Save } from "./gen3";
import { detectGen4Layout, parseGen4Save } from "./gen4";
import { detectGen5Variant, parseGen5Save } from "./gen5";
import { detectGen67Layout, parseGen67Save } from "./gen67";
import { isBdspSaveBuffer, parseBdspSave, tryParseSwishCryptoSave } from "./gen89";
import { SaveParseError, type ParsedSaveFile } from "./types";

const DESMUME_FOOTER = "|-DESMUME SAVE-|";
const SAVE_STATE_EXTENSIONS = new Set([
  ".ss0",
  ".ss1",
  ".ss2",
  ".dst",
  ".sgm",
  ".state",
  ".savestate",
]);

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
  // BGB / Gambatte / VBA / mGBA GB/GBC saves sometimes append a 44- or 48-byte RTC footer after 32 KB (or 64 KB JPN)
  if (raw.length === 0x802c || raw.length === 0x8030) {
    return raw.subarray(0, 0x8000);
  }
  if (raw.length === 0x1002c || raw.length === 0x10030) {
    return raw.subarray(0, 0x10000);
  }
  return raw;
}

/**
 * Detect the generation/format of a raw Pokémon save buffer and parse it into
 * a normalized `ParsedSaveFile`. Supports Gen 1–9 battery / decrypted saves.
 */
export function parseSaveBuffer(buffer: ArrayBuffer, fileName: string): ParsedSaveFile {
  const lowerName = fileName.toLowerCase();
  for (const ext of SAVE_STATE_EXTENSIONS) {
    if (lowerName.endsWith(ext)) {
      throw new SaveParseError(
        `"${fileName}" looks like an emulator save state (${ext}), not an in-game battery save. Save in-game and import the battery save file instead.`,
      );
    }
  }

  const raw = new Uint8Array(buffer);
  const bytes = stripEmulatorFooters(raw);

  // Gen 1–2 (32 KB GB/GBC save)
  if (bytes.length === 0x8000) {
    if (detectGen2Layout(bytes)) {
      return parseGen2Save(bytes, fileName);
    }
    if (detectGen1Layout(bytes)) {
      return parseGen1Save(bytes, fileName);
    }
    throw new SaveParseError(
      `Could not validate "${fileName}" as a Gen 1 (Red/Blue/Yellow) or Gen 2 (Gold/Silver/Crystal) save file.`,
    );
  }

  // Gen 2 Japanese (64 KB GBC save)
  if (bytes.length === 0x10000 && detectGen2Layout(bytes)) {
    return parseGen2Save(bytes, fileName);
  }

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

  // Gen 6 / Gen 7 (3DS decrypted `main` save: XY, ORAS, SM, USUM)
  if (detectGen67Layout(bytes)) {
    return parseGen67Save(bytes, fileName);
  }

  // Gen 8 BDSP (Switch decrypted `SaveData.bin`)
  if (isBdspSaveBuffer(bytes)) {
    return parseBdspSave(bytes, fileName);
  }

  // Gen 8 SwSh / Gen 9 SV (Switch decrypted SwishCrypto `main` save)
  const swish = tryParseSwishCryptoSave(bytes, fileName);
  if (swish) {
    return swish;
  }

  throw new SaveParseError(
    `Unsupported or unrecognized save format (${raw.length.toLocaleString()} bytes) for "${fileName}". Expected a Gen 1–5 battery save (.sav/.srm/.dsv), decrypted 3DS Gen 6–7 main save, or decrypted Switch Gen 8–9 save (main / SaveData.bin).`,
  );
}
