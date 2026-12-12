import { countSetBits, crc16Ccitt, readBoxMeta, readPartyAndBoxes, readPk45Mon } from "./crypto";
import { decodeGen5String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile } from "./types";

const GEN5_PARTY_BLOCK = 0x18e00;
const GEN5_PARTY_SIZE = 0x534;
const GEN5_TRAINER_BLOCK = 0x19400;

/**
 * Per-variant block geometry (matches PKHeX SaveBlockAccessor5BW / 5B2W2). Every block stores its
 * CRC-16 at offset + length + 2 and mirrors it in the checksum table at tableOffset + index * 2;
 * the checksum table's own CRC is stored at tableOffset + tableLength + 0x0E.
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
export const gen5ChecksumTableCrcOffset = (layout: Gen5Layout): number =>
  layout.checksumTableOffset + layout.checksumTableLength + 0x0e;

export function detectGen5Variant(bytes: Uint8Array): "bw" | "b2w2" | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const validCrc = (off: number, len: number) =>
    view.getUint16(off + len + 2, true) === crc16Ccitt(bytes, off, len);
  const validTable = (layout: Gen5Layout) =>
    view.getUint16(gen5ChecksumTableCrcOffset(layout), true) ===
    crc16Ccitt(bytes, layout.checksumTableOffset, layout.checksumTableLength);

  if (!validCrc(GEN5_PARTY_BLOCK, GEN5_PARTY_SIZE)) return null;
  if (validTable(GEN5_LAYOUTS.b2w2)) return "b2w2";
  if (validTable(GEN5_LAYOUTS.bw)) return "bw";
  return "bw";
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

  const ptHours = view.getUint16(GEN5_TRAINER_BLOCK + 0x24, true);
  const ptMinutes = view.getUint8(GEN5_TRAINER_BLOCK + 0x26);
  const ptSeconds = view.getUint8(GEN5_TRAINER_BLOCK + 0x27);
  const playtimeSeconds = ptMinutes < 60 && ptSeconds < 60 ? ptHours * 3600 + ptMinutes * 60 + ptSeconds : null;

  return {
    generation: 5,
    gameHint: variant === "b2w2" ? "black-2" : "black",
    gameHintLabel: variant === "b2w2" ? "Gen 5 · Black 2 / White 2" : "Gen 5 · Black / White",
    trainerName: decodeGen5String(view, GEN5_TRAINER_BLOCK + 0x04, 8),
    trainerId: view.getUint16(GEN5_TRAINER_BLOCK + 0x14, true),
    secretId: view.getUint16(GEN5_TRAINER_BLOCK + 0x16, true),
    trainerGender: parseGenderByte(view.getUint8(GEN5_TRAINER_BLOCK + 0x21)),
    badgeCount: countSetBits(view.getUint8(GEN5_LAYOUTS[variant].miscOffset + 0x04)),
    saveCounter: null,
    playtimeSeconds,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: readBoxMeta(24, (i) => decodeGen5String(view, 0x00004 + i * 40, 20)),
    fileName,
  };
}
