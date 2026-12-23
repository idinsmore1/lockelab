import {
  crc16Ccitt,
  extractSetBadgeNumbers,
  parsePlaytimeHms,
  readBoxMeta,
  readPartyAndBoxes,
  readPk45Mon,
} from "./crypto";
import { decodeGen5String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile } from "./types";

const GEN5_PARTY_BLOCK = 0x18e00;
const GEN5_PARTY_SIZE = 0x534;
const GEN5_PARTY_BLOCK_INDEX = 26;
const GEN5_TRAINER_BLOCK = 0x19400;
const GEN5_TRAINER_BLOCK_INDEX = 27;

/**
 * 16-byte SaveFooter immediately following the checksum table (`SaveFooter` in BW `backup_system.c`
 * and B2W2 `save_backup_system.c`; `WriteFooter51` in PKHeX `SAV5.cs`):
 * +0x00 u32 save_count, +0x04 u32 data_size (0x23F9C BW / 0x25FA4 B2W2),
 * +0x08 u32 magic_id (0x31053527), +0x0C u16 pad, +0x0E u16 crc.
 */
export const GEN5_FOOTER_SIZE = 0x10;
export const GEN5_FOOTER_MAGIC = 0x31053527;

/**
 * Per-variant block geometry (matches PKHeX SaveBlockAccessor5BW / 5B2W2). Every block stores its
 * CRC-16 at offset + length + 2 and mirrors it in the checksum table at tableOffset + index * 2;
 * the 16-byte SaveFooter follows at tableOffset + tableLength with the table's CRC at +0x0E.
 */
export interface Gen5Layout {
  checksumTableOffset: number;
  checksumTableLength: number;
  inventoryLength: number;
  trainerLength: number;
  miscOffset: number;
  miscLength: number;
}

export const GEN5_LAYOUTS: Readonly<Record<"bw" | "b2w2", Gen5Layout>> = {
  bw: { checksumTableOffset: 0x23f00, checksumTableLength: 0x8c, inventoryLength: 0x09c0, trainerLength: 0x68, miscOffset: 0x21200, miscLength: 0xec },
  b2w2: { checksumTableOffset: 0x25f00, checksumTableLength: 0x94, inventoryLength: 0x09ec, trainerLength: 0xb0, miscOffset: 0x21100, miscLength: 0xf0 },
};
export const GEN5_MISC_BLOCK_INDEX = 52;
export const gen5FooterOffset = (layout: Gen5Layout): number =>
  layout.checksumTableOffset + layout.checksumTableLength;
export const gen5SaveDataSize = (layout: Gen5Layout): number =>
  gen5FooterOffset(layout) + GEN5_FOOTER_SIZE;
export const gen5ChecksumTableCrcOffset = (layout: Gen5Layout): number =>
  gen5FooterOffset(layout) + 0x0e;

export function detectGen5Variant(bytes: Uint8Array): "bw" | "b2w2" | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const partyCrc = crc16Ccitt(bytes, GEN5_PARTY_BLOCK, GEN5_PARTY_SIZE);
  if (view.getUint16(GEN5_PARTY_BLOCK + GEN5_PARTY_SIZE + 2, true) !== partyCrc) {
    return null;
  }

  const validVariant = (layout: Gen5Layout): boolean => {
    const footerOff = gen5FooterOffset(layout);
    const expectedDataSize = gen5SaveDataSize(layout);

    // Match retail BACKUP_SYSTEM_CheckFooter / SaveData_CheckFooter: size, magic, and table CRC.
    if (view.getUint32(footerOff + 0x04, true) !== expectedDataSize) return false;
    if (view.getUint32(footerOff + 0x08, true) !== GEN5_FOOTER_MAGIC) return false;
    if (
      view.getUint16(footerOff + 0x0e, true) !==
      crc16Ccitt(bytes, layout.checksumTableOffset, layout.checksumTableLength)
    ) {
      return false;
    }

    // Party block (index 26) CRC mirror must agree with the primary Party block CRC.
    if (view.getUint16(layout.checksumTableOffset + GEN5_PARTY_BLOCK_INDEX * 2, true) !== partyCrc) {
      return false;
    }

    // Trainer block (index 27: 0x68 in BW vs 0xB0 in B2W2) inline CRC and table mirror must agree.
    const trainerCrc = crc16Ccitt(bytes, GEN5_TRAINER_BLOCK, layout.trainerLength);
    if (view.getUint16(GEN5_TRAINER_BLOCK + layout.trainerLength + 2, true) !== trainerCrc) {
      return false;
    }
    if (view.getUint16(layout.checksumTableOffset + GEN5_TRAINER_BLOCK_INDEX * 2, true) !== trainerCrc) {
      return false;
    }

    return true;
  };

  // Deliberately strict: a save interrupted mid-write (primary block newer than its table entry)
  // is refused here even though the game itself would recover it from the backup copy, which
  // this parser does not read. Loading it in the game and saving again makes it readable.
  const bwValid = validVariant(GEN5_LAYOUTS.bw);
  const b2w2Valid = validVariant(GEN5_LAYOUTS.b2w2);
  if (bwValid && b2w2Valid) return null;
  if (bwValid) return "bw";
  if (b2w2Valid) return "b2w2";
  return null;
}

export function parseGen5Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const variant = detectGen5Variant(bytes);
  if (!variant) {
    throw new SaveParseError("Could not validate Gen 5 save checksums. Make sure this is a valid Black, White, Black 2, or White 2 .sav/.dsv file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const partyCount = Math.min(6, view.getUint32(GEN5_PARTY_BLOCK + 0x04, true));
  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => readPk45Mon(bytes, GEN5_PARTY_BLOCK + 0x08 + i * 220, 5, true, { partySlot: i }),
    24,
    (b, s) => readPk45Mon(bytes, 0x00400 + b * 0x1000 + s * 136, 5, false, { boxIndex: b, boxSlot: s }),
  );

  const playtimeSeconds = parsePlaytimeHms(
    view.getUint16(GEN5_TRAINER_BLOCK + 0x24, true),
    view.getUint8(GEN5_TRAINER_BLOCK + 0x26),
    view.getUint8(GEN5_TRAINER_BLOCK + 0x27),
  );

  const badgeNumbers = extractSetBadgeNumbers(view.getUint8(GEN5_LAYOUTS[variant].miscOffset + 0x04));
  return {
    generation: 5,
    gameHint: variant === "b2w2" ? "black-2" : "black",
    gameHintLabel: variant === "b2w2" ? "Gen 5 · Black 2 / White 2" : "Gen 5 · Black / White",
    trainerName: decodeGen5String(view, GEN5_TRAINER_BLOCK + 0x04, 8),
    trainerId: view.getUint16(GEN5_TRAINER_BLOCK + 0x14, true),
    secretId: view.getUint16(GEN5_TRAINER_BLOCK + 0x16, true),
    trainerGender: parseGenderByte(view.getUint8(GEN5_TRAINER_BLOCK + 0x21)),
    badgeCount: badgeNumbers.length,
    badgeNumbers,
    saveCounter: null,
    playtimeSeconds,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: readBoxMeta(24, (i) => decodeGen5String(view, 0x00004 + i * 40, 20)),
    fileName,
  };
}
