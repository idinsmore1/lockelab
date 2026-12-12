import { countSetBits, crc16Ccitt, readBoxMeta, readPartyAndBoxes, readPk45Mon } from "./crypto";
import { decodeGen4String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile } from "./types";

interface Gen4Layout {
  variant: "dp" | "platinum" | "hgss";
  gameHint: string;
  gameHintLabel: string;
  generalSize: number;
  footerSize: number;
  storageOffset: number;
  storageSize: number;
  trainerNameOffset: number;
  trainerIdOffset: number;
  badgesOffset: number;
  kantoBadgesOffset: number | null;
  partyCountOffset: number;
  partyDataOffset: number;
  boxDataOffset: number;
  boxStride: number;
  boxNamesOffset: number;
}

const GEN4_LAYOUTS: readonly Gen4Layout[] = [
  { variant: "platinum", gameHint: "platinum", gameHintLabel: "Gen 4 · Platinum", generalSize: 0xcf2c, footerSize: 20, storageOffset: 0xcf2c, storageSize: 0x121e4, trainerNameOffset: 0x0068, trainerIdOffset: 0x0078, badgesOffset: 0x0082, kantoBadgesOffset: null, partyCountOffset: 0x009c, partyDataOffset: 0x00a0, boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4 },
  { variant: "hgss", gameHint: "heartgold", gameHintLabel: "Gen 4 · HeartGold / SoulSilver", generalSize: 0xf628, footerSize: 16, storageOffset: 0xf700, storageSize: 0x12310, trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: 0x0083, partyCountOffset: 0x0094, partyDataOffset: 0x0098, boxDataOffset: 0x0000, boxStride: 0x1000, boxNamesOffset: 0x12008 },
  { variant: "dp", gameHint: "diamond", gameHintLabel: "Gen 4 · Diamond / Pearl", generalSize: 0xc100, footerSize: 20, storageOffset: 0xc100, storageSize: 0x121e0, trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: null, partyCountOffset: 0x0094, partyDataOffset: 0x0098, boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4 },
];

function pickActiveGen4Block(
  bytes: Uint8Array,
  view: DataView,
  relOffset: number,
  blockSize: number,
  footerSize: number,
): { off: number; count: number } | null {
  const check = (off: number) => {
    if (off + blockSize > bytes.length) return null;
    const dataLen = blockSize - footerSize;
    if (view.getUint16(off + blockSize - 2, true) !== crc16Ccitt(bytes, off, dataLen)) return null;
    return { off, count: view.getUint32(off + dataLen + (footerSize === 20 ? 4 : 0), true) };
  };
  const a = check(relOffset);
  const b = check(0x40000 + relOffset);
  if (a && b) return b.count > a.count ? b : a;
  return a ?? b ?? null;
}

export function detectGen4Layout(bytes: Uint8Array): { layout: Gen4Layout; generalOffset: number; storageOffset: number; saveCounter: number } | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const layout of GEN4_LAYOUTS) {
    const general = pickActiveGen4Block(bytes, view, 0, layout.generalSize, layout.footerSize);
    if (general === null) continue;
    const storage = pickActiveGen4Block(bytes, view, layout.storageOffset, layout.storageSize, layout.footerSize);
    if (storage !== null) {
      return { layout, generalOffset: general.off, storageOffset: storage.off, saveCounter: general.count };
    }
  }
  return null;
}

export function parseGen4Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const detected = detectGen4Layout(bytes);
  if (!detected) {
    throw new SaveParseError("Could not validate Gen 4 save checksums. Make sure this is a valid DP, Platinum, or HGSS .sav/.dsv file.");
  }

  const { layout, generalOffset, storageOffset, saveCounter } = detected;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const primaryBadges = countSetBits(view.getUint8(generalOffset + layout.badgesOffset));
  const kantoBadges = layout.kantoBadgesOffset !== null ? countSetBits(view.getUint8(generalOffset + layout.kantoBadgesOffset)) : 0;
  const partyCount = Math.min(6, view.getUint32(generalOffset + layout.partyCountOffset, true));

  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => readPk45Mon(bytes, generalOffset + layout.partyDataOffset + i * 236, 4, true, { partySlot: i }),
    18,
    (b, s) => readPk45Mon(bytes, storageOffset + layout.boxDataOffset + b * layout.boxStride + s * 136, 4, false, { boxIndex: b, boxSlot: s }),
  );

  const ptOff = generalOffset + layout.trainerIdOffset + 0x12;
  const ptHours = view.getUint16(ptOff, true);
  const ptMinutes = view.getUint8(ptOff + 2);
  const ptSeconds = view.getUint8(ptOff + 3);
  const playtimeSeconds = ptMinutes < 60 && ptSeconds < 60 ? ptHours * 3600 + ptMinutes * 60 + ptSeconds : null;

  return {
    generation: 4,
    gameHint: layout.gameHint,
    gameHintLabel: layout.gameHintLabel,
    trainerName: decodeGen4String(view, generalOffset + layout.trainerNameOffset, 8),
    trainerId: view.getUint16(generalOffset + layout.trainerIdOffset, true),
    secretId: view.getUint16(generalOffset + layout.trainerIdOffset + 2, true),
    trainerGender: parseGenderByte(view.getUint8(generalOffset + layout.trainerIdOffset + 8)),
    badgeCount: primaryBadges + kantoBadges,
    saveCounter,
    playtimeSeconds,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: readBoxMeta(18, (i) => decodeGen4String(view, storageOffset + layout.boxNamesOffset + i * 40, 20)),
    fileName,
  };
}
