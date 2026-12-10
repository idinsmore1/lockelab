import { countSetBits, crc16Ccitt, readBoxMeta, readPartyAndBoxes, readPk45Mon } from "./crypto";
import { decodeGen5String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile } from "./types";

const GEN5_PARTY_BLOCK = 0x18e00;
const GEN5_PARTY_SIZE = 0x534;
const GEN5_TRAINER_BLOCK = 0x19400;

export function detectGen5Variant(bytes: Uint8Array): "bw" | "b2w2" | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const validCrc = (off: number, len: number) =>
    view.getUint16(off + len + 2, true) === crc16Ccitt(bytes, off, len);

  if (!validCrc(GEN5_PARTY_BLOCK, GEN5_PARTY_SIZE)) return null;
  if (validCrc(0x25f00, 0x94)) return "b2w2";
  if (validCrc(0x23f00, 0x8c)) return "bw";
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

  return {
    generation: 5,
    gameHint: variant === "b2w2" ? "black-2" : "black",
    gameHintLabel: variant === "b2w2" ? "Gen 5 · Black 2 / White 2" : "Gen 5 · Black / White",
    trainerName: decodeGen5String(view, GEN5_TRAINER_BLOCK + 0x04, 8),
    trainerId: view.getUint16(GEN5_TRAINER_BLOCK + 0x14, true),
    trainerGender: parseGenderByte(view.getUint8(GEN5_TRAINER_BLOCK + 0x21)),
    badgeCount: countSetBits(view.getUint8(variant === "b2w2" ? 0x21e04 : 0x21d04)),
    party,
    boxes,
    boxMeta: readBoxMeta(24, (i) => decodeGen5String(view, 0x00004 + i * 40, 20)),
    fileName,
  };
}
