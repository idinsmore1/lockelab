import { countSetBits, readBoxMeta, readPartyAndBoxes, readPk6789Mon } from "./crypto";
import { readSwishCryptoBlocks, SCTypeCode, type DecodedSCBlock } from "./swishCrypto";
import { GEN9_INTERNAL_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen5String } from "./tables/text";
import { SaveParseError, type ParsedSaveFile } from "./types";

const PK89_PARTY_SIZE = 0x158;
const BOX_NAME_STRIDE = 0x22;

export const BDSP_SAVE_SIZES = new Set<number>([0xe9828, 0xedc20, 0xeed8c, 0xef0a4]);

const BDSP_PARTY_OFFSET = 0x14098;
const BDSP_BOX_LAYOUT_OFFSET = 0x148aa;
const BDSP_BOX_DATA_OFFSET = 0x14ef4;
const BDSP_MY_STATUS_OFFSET = 0x79bb4;

const SWSH_K_BOX = 0x0d66012c;
const SWSH_K_PARTY = 0x2985fe5d;
const SWSH_K_BOX_LAYOUT = 0x19722c89;
const SWSH_K_MY_STATUS = 0xf25c070e;
const SWSH_K_MISC = 0x1b882b09;

const SV_K_PARTY = 0x3aa1a9ad;
const SV_K_MY_STATUS = 0xe3e89bd1;
const SV_GYM_CLEAR_KEYS: readonly [number, number][] = [
  [1, 0x8485ac3a], [2, 0x26216312], [3, 0x815f4601], [4, 0x16452421],
  [5, 0x9457390d], [6, 0x1c5c88a5], [7, 0xd0249a05], [8, 0x0a9299bc],
];

const SWISH_WANTED_KEYS = new Set<number>([
  SWSH_K_BOX, SWSH_K_PARTY, SWSH_K_BOX_LAYOUT, SWSH_K_MY_STATUS, SWSH_K_MISC,
  SV_K_PARTY, SV_K_MY_STATUS, ...SV_GYM_CLEAR_KEYS.map(([, k]) => k),
]);

function parsePk89SaveSections(
  partyBytes: Uint8Array,
  partyOffset: number,
  boxBytes: Uint8Array | undefined,
  boxOffset: number,
  generation: 8 | 9,
  maxSpeciesId: number,
  boxCount: number,
  boxLayoutView: DataView | null,
  boxLayoutOffset: number,
) {
  const countOff = partyOffset + 6 * PK89_PARTY_SIZE;
  const partyCount = countOff < partyBytes.length ? Math.min(6, partyBytes[countOff]) : 6;
  const remap = generation === 9 ? GEN9_INTERNAL_SPECIES_TO_NATIONAL_ID : undefined;
  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => readPk6789Mon(partyBytes, partyOffset + i * PK89_PARTY_SIZE, generation, maxSpeciesId, true, { partySlot: i }, remap),
    boxBytes ? boxCount : 0,
    (b, s) => readPk6789Mon(boxBytes!, boxOffset + (b * 30 + s) * PK89_PARTY_SIZE, generation, maxSpeciesId, false, { boxIndex: b, boxSlot: s }, remap),
  );
  const boxMeta = readBoxMeta(boxCount, (i) => {
    const off = boxLayoutOffset + i * BOX_NAME_STRIDE;
    return boxLayoutView && off + BOX_NAME_STRIDE <= boxLayoutView.byteLength ? decodeGen5String(boxLayoutView, off, 16) : "";
  });
  return { party, boxes, boxMeta };
}

export function isBdspSaveBuffer(bytes: Uint8Array): boolean {
  if (!BDSP_SAVE_SIZES.has(bytes.length)) return false;
  const revision = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const partyCount = bytes[BDSP_PARTY_OFFSET + 6 * PK89_PARTY_SIZE];
  const romCode = bytes[BDSP_MY_STATUS_OFFSET + 0x2b];
  return revision >= 0x20 && revision <= 0x40 && partyCount <= 6 && (romCode === 0 || romCode === 1);
}

export function parseBdspSave(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  if (!isBdspSaveBuffer(bytes)) {
    throw new SaveParseError("Could not validate BDSP SaveData.bin layout. Make sure this is a decrypted Switch Brilliant Diamond / Shining Pearl save file.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isShiningPearl = bytes[BDSP_MY_STATUS_OFFSET + 0x2b] === 1;
  return {
    generation: 8,
    gameHint: isShiningPearl ? "shining-pearl" : "brilliant-diamond",
    gameHintLabel: isShiningPearl ? "Gen 8 · Shining Pearl" : "Gen 8 · Brilliant Diamond",
    locationTable: "gen8bdsp",
    trainerName: decodeGen5String(view, BDSP_MY_STATUS_OFFSET, 12),
    trainerId: view.getUint16(BDSP_MY_STATUS_OFFSET + 0x1c, true),
    secretId: null,
    badgeCount: Math.min(8, bytes[BDSP_MY_STATUS_OFFSET + 0x29]),
    saveCounter: null,
    playtimeSeconds: null,
    pcBoxesComplete: true,
    ...parsePk89SaveSections(bytes, BDSP_PARTY_OFFSET, bytes, BDSP_BOX_DATA_OFFSET, 8, 493, 40, view, BDSP_BOX_LAYOUT_OFFSET),
    fileName,
  };
}

function viewOf(blk: DecodedSCBlock | undefined): DataView | null {
  return blk ? new DataView(blk.data.buffer, blk.data.byteOffset, blk.data.byteLength) : null;
}

export function tryParseSwishCryptoSave(bytes: Uint8Array, fileName: string): ParsedSaveFile | null {
  const blocks = readSwishCryptoBlocks(bytes, SWISH_WANTED_KEYS);
  if (!blocks) return null;

  const swshStatus = blocks.get(SWSH_K_MY_STATUS);
  const swshParty = blocks.get(SWSH_K_PARTY);
  const layoutView = viewOf(blocks.get(SWSH_K_BOX_LAYOUT));

  if (swshStatus && swshParty && swshStatus.data.length >= 0xca) {
    const sv = viewOf(swshStatus)!;
    const gameByte = sv.getUint8(0xa4);
    const misc = blocks.get(SWSH_K_MISC);
    return {
      generation: 8,
      gameHint: gameByte === 45 ? "shield" : "sword",
      gameHintLabel: gameByte === 45 ? "Gen 8 · Shield" : gameByte === 44 ? "Gen 8 · Sword" : "Gen 8 · Sword / Shield",
      locationTable: "gen8swsh",
      trainerName: decodeGen5String(sv, 0xb0, 12),
      trainerId: sv.getUint16(0xa0, true),
      secretId: null,
      badgeCount: misc && misc.data.length > 0 ? countSetBits(misc.data[0]) : 0,
      saveCounter: null,
      playtimeSeconds: null,
      pcBoxesComplete: Boolean(blocks.get(SWSH_K_BOX)?.data),
      ...parsePk89SaveSections(swshParty.data, 0, blocks.get(SWSH_K_BOX)?.data, 0, 8, 898, 32, layoutView, 0),
      fileName,
    };
  }

  const svStatus = blocks.get(SV_K_MY_STATUS);
  const svParty = blocks.get(SV_K_PARTY);
  if (svStatus && svParty && svStatus.data.length >= 0x2a) {
    const sv = viewOf(svStatus)!;
    const gameByte = sv.getUint8(0x04);
    const badgeNumbers = SV_GYM_CLEAR_KEYS.filter(([, k]) => blocks.get(k)?.type === SCTypeCode.Bool2).map(([n]) => n);
    return {
      generation: 9,
      gameHint: gameByte === 51 ? "violet" : "scarlet",
      gameHintLabel: gameByte === 51 ? "Gen 9 · Violet" : gameByte === 50 ? "Gen 9 · Scarlet" : "Gen 9 · Scarlet / Violet",
      locationTable: "gen9",
      trainerName: decodeGen5String(sv, 0x10, 12),
      trainerId: sv.getUint16(0x00, true),
      secretId: null,
      badgeCount: badgeNumbers.length,
      badgeNumbers,
      saveCounter: null,
      playtimeSeconds: null,
      pcBoxesComplete: Boolean(blocks.get(SWSH_K_BOX)?.data),
      ...parsePk89SaveSections(svParty.data, 0, blocks.get(SWSH_K_BOX)?.data, 0, 9, 1025, 32, layoutView, 0),
      fileName,
    };
  }

  return null;
}
