import {
  countSetBits,
  crc16Ccitt,
  crc16Invert,
  decryptPk6789,
  makeSaveIdentity,
  unpackIvWord,
} from "./crypto";
import { decodeGen5String } from "./tables/text";
import {
  SaveParseError,
  type ParsedSaveBox,
  type ParsedSaveFile,
  type ParsedSavePokemon,
} from "./types";

const PK67_STORED_SIZE = 0xe8; // 232
const PK67_PARTY_SIZE = 0x104; // 260
const PK67_BLOCK_SIZE = 56;
const BOX_NAME_STRIDE = 0x22; // 17 UTF-16LE chars

export const GEN6_XY_SIZE = 0x65600;
export const GEN6_ORAS_SIZE = 0x76000;
export const GEN7_SM_SIZE = 0x6be00;
export const GEN7_USUM_SIZE = 0x6cc00;

interface BlockSpec {
  id: number;
  offset: number;
  length: number;
}

interface Gen67Layout {
  generation: 6 | 7;
  variant: "xy" | "oras" | "sm" | "usum";
  fileSize: number;
  blockInfoOffset: number;
  maxSpeciesId: number;
  boxCount: number;
  statusOtOffset: number;
  myStatus: BlockSpec;
  party: BlockSpec;
  misc: BlockSpec;
  boxLayout: BlockSpec;
  boxData: BlockSpec;
}

const GEN67_LAYOUTS: readonly Gen67Layout[] = [
  {
    generation: 6,
    variant: "xy",
    fileSize: GEN6_XY_SIZE,
    blockInfoOffset: GEN6_XY_SIZE - 0x200,
    maxSpeciesId: 721,
    boxCount: 31,
    statusOtOffset: 0x48,
    misc: { id: 11, offset: 0x04200, length: 0x00140 },
    boxLayout: { id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { id: 17, offset: 0x14000, length: 0x00170 },
    party: { id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { id: 53, offset: 0x22600, length: 0x34ad0 },
  },
  {
    generation: 6,
    variant: "oras",
    fileSize: GEN6_ORAS_SIZE,
    blockInfoOffset: GEN6_ORAS_SIZE - 0x200,
    maxSpeciesId: 721,
    boxCount: 31,
    statusOtOffset: 0x48,
    misc: { id: 11, offset: 0x04200, length: 0x00130 },
    boxLayout: { id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { id: 17, offset: 0x14000, length: 0x00170 },
    party: { id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { id: 56, offset: 0x33000, length: 0x34ad0 },
  },
  {
    generation: 7,
    variant: "sm",
    fileSize: GEN7_SM_SIZE,
    blockInfoOffset: GEN7_SM_SIZE - 0x200,
    maxSpeciesId: 802,
    boxCount: 32,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01200, length: 0x000c0 },
    party: { id: 4, offset: 0x01400, length: 0x0061c },
    misc: { id: 9, offset: 0x04000, length: 0x00200 },
    boxLayout: { id: 13, offset: 0x04800, length: 0x005e6 },
    boxData: { id: 14, offset: 0x04e00, length: 0x36600 },
  },
  {
    generation: 7,
    variant: "usum",
    fileSize: GEN7_USUM_SIZE,
    blockInfoOffset: GEN7_USUM_SIZE - 0x200,
    maxSpeciesId: 807,
    boxCount: 32,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01400, length: 0x000c0 },
    party: { id: 4, offset: 0x01600, length: 0x0061c },
    misc: { id: 9, offset: 0x04400, length: 0x001fc },
    boxLayout: { id: 13, offset: 0x04c00, length: 0x005e6 },
    boxData: { id: 14, offset: 0x05200, length: 0x36600 },
  },
];

function validateBlockChecksum(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
  block: BlockSpec,
): boolean {
  const crcOffset = layout.blockInfoOffset + 0x14 + block.id * 8 + 6;
  if (crcOffset + 2 > bytes.length || block.offset + block.length > bytes.length) {
    return false;
  }
  const stored = view.getUint16(crcOffset, true);
  const computed =
    layout.generation === 6
      ? crc16Ccitt(bytes, block.offset, block.length)
      : crc16Invert(bytes, block.offset, block.length);
  return stored === computed;
}

export function detectGen67Layout(bytes: Uint8Array): Gen67Layout | null {
  const layout = GEN67_LAYOUTS.find((l) => l.fileSize === bytes.length);
  if (!layout) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const partyOk = validateBlockChecksum(bytes, view, layout, layout.party);
  const statusOk = validateBlockChecksum(bytes, view, layout, layout.myStatus);
  return partyOk && statusOk ? layout : null;
}

function resolveGen67GameHint(
  layout: Gen67Layout,
  gameByte: number,
): { gameHint: string; gameHintLabel: string } {
  if (layout.variant === "xy") {
    if (gameByte === 24) return { gameHint: "x", gameHintLabel: "Gen 6 · X" };
    if (gameByte === 25) return { gameHint: "y", gameHintLabel: "Gen 6 · Y" };
    return { gameHint: "x", gameHintLabel: "Gen 6 · X / Y" };
  }
  if (layout.variant === "oras") {
    if (gameByte === 27) return { gameHint: "omega-ruby", gameHintLabel: "Gen 6 · Omega Ruby" };
    if (gameByte === 26) return { gameHint: "alpha-sapphire", gameHintLabel: "Gen 6 · Alpha Sapphire" };
    return { gameHint: "omega-ruby", gameHintLabel: "Gen 6 · Omega Ruby / Alpha Sapphire" };
  }
  if (layout.variant === "sm") {
    if (gameByte === 30) return { gameHint: "sun", gameHintLabel: "Gen 7 · Sun" };
    if (gameByte === 31) return { gameHint: "moon", gameHintLabel: "Gen 7 · Moon" };
    return { gameHint: "sun", gameHintLabel: "Gen 7 · Sun / Moon" };
  }
  if (gameByte === 32) return { gameHint: "ultra-sun", gameHintLabel: "Gen 7 · Ultra Sun" };
  if (gameByte === 33) return { gameHint: "ultra-moon", gameHintLabel: "Gen 7 · Ultra Moon" };
  return { gameHint: "ultra-sun", gameHintLabel: "Gen 7 · Ultra Sun / Ultra Moon" };
}

function parsePk67(
  bytes: Uint8Array,
  offset: number,
  generation: 6 | 7,
  maxSpeciesId: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): ParsedSavePokemon | null {
  const size = isParty ? PK67_PARTY_SIZE : PK67_STORED_SIZE;
  const dec = decryptPk6789(bytes, offset, size, PK67_STORED_SIZE, PK67_BLOCK_SIZE);
  if (!dec) return null;

  const { view, ec, blockOffsets } = dec;
  const [aOff, bOff, , dOff] = blockOffsets;

  const speciesNationalId = view.getUint16(aOff + 0x00, true);
  if (speciesNationalId < 1 || speciesNationalId > maxSpeciesId) return null;

  const heldItemId = view.getUint16(aOff + 0x02, true);
  const otid = view.getUint32(aOff + 0x04, true);
  const exp = view.getUint32(aOff + 0x08, true);
  const abilityId = view.getUint8(aOff + 0x0c);
  const pid = view.getUint32(aOff + 0x10, true);
  const rawNature = view.getUint8(aOff + 0x14);
  const natureIndex = rawNature < 25 ? rawNature : pid % 25;
  const formIndex = (view.getUint8(aOff + 0x15) >>> 3) & 0x1f;

  const evs = {
    hp: view.getUint8(aOff + 0x16),
    attack: view.getUint8(aOff + 0x17),
    defense: view.getUint8(aOff + 0x18),
    speed: view.getUint8(aOff + 0x19),
    sp_atk: view.getUint8(aOff + 0x1a),
    sp_def: view.getUint8(aOff + 0x1b),
  };

  const nickname = decodeGen5String(view, bOff + 0x00, 12);
  const moveIds: number[] = [];
  for (let m = 0; m < 4; m += 1) {
    const moveId = view.getUint16(bOff + 0x1a + m * 2, true);
    if (moveId > 0) moveIds.push(moveId);
  }

  const ivWord = view.getUint32(bOff + 0x34, true);
  const { ivs, isEgg } = unpackIvWord(ivWord);

  // Gen 7 Hyper Training flags at 0xDE (dOff + 0x2E) override effective IVs to 31
  if (generation === 7) {
    const ht = view.getUint8(dOff + 0x2e);
    if ((ht & 0x01) !== 0) ivs.hp = 31;
    if ((ht & 0x02) !== 0) ivs.attack = 31;
    if ((ht & 0x04) !== 0) ivs.defense = 31;
    if ((ht & 0x08) !== 0) ivs.sp_atk = 31;
    if ((ht & 0x10) !== 0) ivs.sp_def = 31;
    if ((ht & 0x20) !== 0) ivs.speed = 31;
  }

  const metLocationId = view.getUint16(dOff + 0x2a, true);
  const rawLevel = isParty ? view.getUint8(0xec) : null;

  return {
    saveIdentity: makeSaveIdentity(generation, ec, otid),
    speciesNationalId,
    formIndex,
    nickname,
    level: rawLevel !== null && rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null,
    exp,
    abilityId: abilityId > 0 ? abilityId : null,
    abilitySlot: null,
    natureIndex,
    heldItemId,
    moveIds,
    ivs,
    evs,
    metLocationId,
    isEgg,
    isParty,
    ...slotInfo,
  };
}

/**
 * Parse a decrypted 3DS Gen 6 (XY / ORAS) or Gen 7 (SM / USUM) `main` save buffer.
 */
export function parseGen67Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen67Layout(bytes);
  if (!layout) {
    throw new SaveParseError(
      "Could not validate Gen 6/7 save block checksums. Make sure this is a decrypted 3DS 'main' save file from Citra, Azahar, or Checkpoint.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const statusOff = layout.myStatus.offset;
  const trainerId = view.getUint16(statusOff + 0x00, true);
  const gameByte = view.getUint8(statusOff + 0x04);
  const trainerName = decodeGen5String(view, statusOff + layout.statusOtOffset, 12);
  const { gameHint, gameHintLabel } = resolveGen67GameHint(layout, gameByte);

  let badgeCount = 0;
  let badgeNumbers: number[] | undefined;
  if (layout.generation === 6) {
    badgeCount = countSetBits(view.getUint8(layout.misc.offset + 0x0c));
  } else {
    // Gen 7 Misc7.Stamps: bits 1..4 correspond to Melemele/Akala/Ula'ula/Poni Grand Trials
    const stamps = (view.getUint32(layout.misc.offset + 0x08, true) >>> 4) & 0x7fff;
    const clearedTrials: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      if (((stamps >>> (i + 1)) & 1) === 1) {
        clearedTrials.push(i + 1);
      }
    }
    badgeCount = clearedTrials.length;
    badgeNumbers = clearedTrials;
  }

  const partyOff = layout.party.offset;
  const partyCount = Math.min(6, view.getUint8(partyOff + 6 * PK67_PARTY_SIZE));
  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parsePk67(
      bytes,
      partyOff + i * PK67_PARTY_SIZE,
      layout.generation,
      layout.maxSpeciesId,
      true,
      { partySlot: i },
    );
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  const boxes: ParsedSavePokemon[] = [];
  const boxDataOff = layout.boxData.offset;
  for (let boxIdx = 0; boxIdx < layout.boxCount; boxIdx += 1) {
    const boxStart = boxDataOff + boxIdx * 30 * PK67_STORED_SIZE;
    for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
      const mon = parsePk67(
        bytes,
        boxStart + slotIdx * PK67_STORED_SIZE,
        layout.generation,
        layout.maxSpeciesId,
        false,
        { boxIndex: boxIdx, boxSlot: slotIdx },
      );
      if (mon && !mon.isEgg) {
        boxes.push(mon);
      }
    }
  }

  const boxMeta: ParsedSaveBox[] = [];
  const boxLayoutOff = layout.boxLayout.offset;
  for (let boxIdx = 0; boxIdx < layout.boxCount; boxIdx += 1) {
    const decoded = decodeGen5String(view, boxLayoutOff + boxIdx * BOX_NAME_STRIDE, 16);
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }

  return {
    generation: layout.generation,
    gameHint,
    gameHintLabel,
    locationTable: layout.generation === 6 ? "gen6" : "gen7",
    trainerName,
    trainerId,
    badgeCount,
    badgeNumbers,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
